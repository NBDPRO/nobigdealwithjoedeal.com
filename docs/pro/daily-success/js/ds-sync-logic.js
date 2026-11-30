/**
 * ds-sync-logic.js — the pure half of the Daily Success cloud sync.
 *
 * No DOM, no Firebase: ds-firebase-sync.js (module) and js/app.js (classic
 * script) both call into this, and tests/daily-success-sync-2026-09-29.test.js
 * drives it directly.
 *
 * What it fixes (2026-09-29, Phase 0 of the tracker revamp —
 * documentation/projects/DAILY-TRACKER-REVAMP-PLAN-2026-09-29.md):
 *
 *   1. Deleted pages came back. The pull merged cloud pages into local ones
 *      and nothing ever told the cloud a page was deleted, so the next sign-in
 *      restored it. Deletes are now tombstones: the cloud doc is soft-deleted
 *      ({deleted:true}) and a merge drops any page the cloud or this device
 *      has tombstoned.
 *   2. The cloud copy always won. A page edited on this phone while offline
 *      was overwritten by the older cloud copy on the next load. Each page now
 *      carries `mt` (ms of its last change, stamped by stampChanged) and the
 *      newer copy wins; a tie or two unstamped copies keeps the old behaviour
 *      (cloud wins) so nothing that worked before changes.
 *   3. Every save rewrote EVERY page in one writeBatch. A batch holds at most
 *      500 writes, so after ~16 months of daily pages every sync failed, and
 *      until then each keystroke-save cost N writes. Only pages whose `mt`
 *      differs from what the cloud last saw are pushed, in chunks of 400.
 *   4. Settings (floors, bodyweight, North Star) and the goal targets lived
 *      only in `nbd_` localStorage, which purgeAccountStorage wipes on every
 *      sign-out. They now ride on userSettings/{uid} with a timestamp each, and
 *      pickSettings decides which copy is newer.
 */
(function (root) {
  'use strict';

  const CHUNK = 400;

  const idOf = (p) => String(p && p.id);
  const mtOf = (p) => (p && typeof p.mt === 'number' && isFinite(p.mt) ? p.mt : 0);
  const byDay = (a, b) => (a.dk > b.dk ? 1 : a.dk < b.dk ? -1 : 0);

  // The page as a comparable string, without the stamps themselves — so stamping
  // a page does not make it look changed again.
  function snapshotOf(p) {
    const copy = Object.assign({}, p);
    delete copy.mt;
    delete copy.fm;
    return JSON.stringify(copy);
  }

  // ── Per-field merge (audit 2026-11-29, big upgrade 2) ──────────────────────
  // Whole-page newest-wins lost edits: lunch logged on the phone and priorities typed on the laptop before either pulled meant
  // one device's whole page replaced the other's, decided by the two clocks. A page now also carries
  //     fm = { d: { <data key>: ms }, p: { <other page property>: ms }, f: ms }
  // d / p: when THIS field was last changed (stampChanged writes it for exactly the fields a save changed). f, the floor: every
  // field with no stamp of its own is "as of f". A page whose mt is past all of its stamps was last written by code that does not
  // track fields (the old code, or a page from before this): its whole page is as of mt, which is the old rule, kept as the
  // fallback. Two copies with no fm at all are merged exactly as before (the whole newer page; a tie goes to the cloud).
  //
  // One rule goes further than the clocks: a typed field that carries its own stamp never loses to nothing typed, unless that
  // field was cleared on purpose (its own stamp) after it was typed. A whole-page claim cannot blank a STAMPED field. A typed
  // field with no stamp of its own (typed before stamps existed, or on the old code) does lose to a later whole-page claim: that
  // is how a clear made on a device still running the old code arrives, and it must not be undone (review 2026-11-29).
  //
  // Old code reading a page with fm carries it along untouched (it is one more property), so nothing new breaks it.
  const num = (x) => (typeof x === 'number' && isFinite(x) && x > 0 ? x : 0);
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  // Not fields: the page's identity, the stamps, and the cloud's delete flag. `data` is merged key by key.
  const META = { id: 1, mt: 1, fm: 1, data: 1, deleted: 1 };
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  // A value as it is compared. "Nothing typed" is one thing however it is stored ('' / missing / a table of blank rows / a counter
  // at 0), and an object's key order does not matter (the cloud returns keys sorted).
  function isBlank(c) {
    if (c === '' || c === 0 || c === false || c == null) return true;
    if (Array.isArray(c)) return c.length === 0;
    return typeof c === 'object' && Object.keys(c).length === 0;
  }
  function canon(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v.trim() === '' ? '' : v;
    if (typeof v !== 'object') return v;
    if (Array.isArray(v)) {
      const out = [];
      for (const x of v) {
        const c = canon(x);
        if (x !== null && typeof x === 'object' ? !isBlank(c) : x != null) out.push(c);   // blank rows are dropped; plain values stay as they are
      }
      return out;
    }
    const out = {};
    for (const k of Object.keys(v).sort()) { const c = canon(v[k]); if (!isBlank(c)) out[k] = c; }
    return out;
  }
  const blank = (v) => isBlank(canon(v));
  function same(a, b) {
    if (a === b) return true;
    const ca = canon(a), cb = canon(b);
    if (isBlank(ca) && isBlank(cb)) return true;
    if (typeof ca !== 'object' && typeof cb !== 'object') return ca === cb;
    return JSON.stringify(ca) === JSON.stringify(cb);
  }
  // Anything else (data that is not a plain map, stamps that are not a map) is left to the whole-page rule.
  const understood = (p) => isObj(p) && (p.data == null || isObj(p.data)) && (p.fm == null || isObj(p.fm));

  // What a page says about when its fields were last changed.
  function claims(p) {
    const fm = isObj(p.fm) ? p.fm : null;
    const d = fm && isObj(fm.d) ? fm.d : {};
    const pr = fm && isObj(fm.p) ? fm.p : {};
    let top = num(fm && fm.f);
    for (const k of Object.keys(d)) if (num(d[k]) > top) top = num(d[k]);
    for (const k of Object.keys(pr)) if (num(pr[k]) > top) top = num(pr[k]);
    const mt = mtOf(p);
    // mt past every stamp: the last writer did not track fields, so its whole page is as of mt.
    return { d, p: pr, floor: mt > top ? mt : num(fm && fm.f), top: Math.max(top, mt) };
  }

  // Which side's value stands for one field: 'l' (local), 'c' (cloud) or '=' (the same on both).
  function pick(lv, cv, lc, cc, part, k) {
    if (same(lv, cv)) return '=';
    const lx = num(lc[part][k]), cx = num(cc[part][k]);                // the field's own stamp
    const le = Math.max(lx, lc.floor), ce = Math.max(cx, cc.floor);     // ...or the whole page's claim, whichever is later
    const lb = blank(lv), cb = blank(cv);
    // Typed beats blank only where the typed field carries its own stamp. With none, a later whole-page claim (a page written by
    // code that does not stamp fields: a clear made on a device still on the old code) wins, as the whole-page rule always did.
    if (lb && !cb) return lx > ce || (!cx && lc.floor > ce) ? 'l' : 'c';
    if (cb && !lb) return cx > le || (!lx && cc.floor > le) ? 'c' : 'l';
    return ce >= le ? 'c' : 'l';                                        // both typed: the newer; a tie goes to the cloud, as it always has
  }
  const emptyLike = (other) => (Array.isArray(other) ? [] : isObj(other) ? {} : '');

  /**
   * Merge two copies of one page, field by field. Returns { page, fromLocal, fromCloud }:
   *   page       the cloud's own object when the local copy adds nothing to it, the local one when the cloud adds nothing,
   *              otherwise a new object (neither input is changed)
   *   fromLocal  the merged page holds a value the cloud copy does not (it needs pushing)
   *   fromCloud  the merged page holds a value the local copy does not
   */
  function mergePage(local, cloud) {
    if (!understood(local) || !understood(cloud) || (!isObj(local.fm) && !isObj(cloud.fm))) {
      const cloudWins = mtOf(cloud) >= mtOf(local);
      return { page: cloudWins ? cloud : local, fromLocal: false, fromCloud: cloudWins };
    }
    const lc = claims(local), cc = claims(cloud);
    const floor = Math.max(lc.floor, cc.floor), mt = Math.max(mtOf(local), mtOf(cloud));
    const fm = { d: {}, p: {} };
    let fromLocal = 0, fromCloud = 0;
    let lAhead = floor > cc.floor || mt > mtOf(cloud), cAhead = floor > lc.floor || mt > mtOf(local);
    const settle = (part, k, lv, cv) => {
      const w = pick(lv, cv, lc, cc, part, k);
      const lx = num(lc[part][k]), cx = num(cc[part][k]);
      const x = w === '=' ? Math.max(lx, cx) : w === 'l' ? lx : cx;
      if (x) fm[part][k] = x;
      if (w === 'l') fromLocal++; else if (w === 'c') fromCloud++;
      if (x > cx) lAhead = true;
      if (x > lx) cAhead = true;
      if (w === 'l') return lv === undefined ? emptyLike(cv) : lv;      // a clear has to be a value, or a push could not send it
      if (w === 'c') return cv === undefined ? emptyLike(lv) : cv;
      return lv !== undefined ? lv : cv;
    };
    const out = {};
    const ld = local.data || {}, cd = cloud.data || {};
    const data = {};
    const dKeys = Object.keys(ld);
    for (const src of [cd, lc.d, cc.d]) for (const k of Object.keys(src)) if (!own(ld, k)) dKeys.push(k);
    const seenD = new Set();
    for (const k of dKeys) {
      if (seenD.has(k)) continue;
      seenD.add(k);
      const v = settle('d', k, ld[k], cd[k]);
      if (v !== undefined) data[k] = v;
    }
    const pKeys = Object.keys(local);
    for (const src of [cloud, lc.p, cc.p]) for (const k of Object.keys(src)) if (!own(local, k)) pKeys.push(k);
    const seenP = new Set();
    for (const k of pKeys) {
      if (seenP.has(k)) continue;
      seenP.add(k);
      if (k === 'id') out.id = local.id;
      else if (k === 'data') out.data = data;
      else if (k === 'deleted') out.deleted = own(local, k) ? local.deleted : cloud.deleted;
      else if (k === 'mt' || k === 'fm') out[k] = undefined;            // placed here, filled below
      else { const v = settle('p', k, local[k], cloud[k]); if (v !== undefined) out[k] = v; }
    }
    fromLocal = fromLocal > 0; fromCloud = fromCloud > 0;
    if (!lAhead && !fromLocal) return { page: cloud, fromLocal, fromCloud };
    if (!cAhead && !fromCloud) return { page: local, fromLocal, fromCloud };
    if (!own(out, 'data')) out.data = data;
    out.mt = mt;
    out.fm = {};
    if (floor) out.fm.f = floor;
    if (Object.keys(fm.d).length) out.fm.d = fm.d;
    if (Object.keys(fm.p).length) out.fm.p = fm.p;
    return { page: out, fromLocal, fromCloud };
  }

  /**
   * What to write to the cloud for a page: only what this device holds that the cloud copy it last saw (`seen`) does not. It is
   * written with set(merge), which leaves every field that is not in it as the cloud has it, so another device's newer field is
   * never overwritten by this device's older copy of the same page. With no `seen` (the cloud has never had the page), or two
   * copies without field stamps, it is the whole page, as before.
   */
  function pushPatch(page, seen) {
    if (!understood(page) || !understood(seen) || (!isObj(page.fm) && !isObj(seen.fm))) return page;
    const m = mergePage(page, seen).page;
    const mc = claims(m), sc = claims(seen);
    const patch = { id: page.id, mt: Math.max(mtOf(m), mtOf(seen)) };
    const fm = {};
    const md = m.data || {}, sd = seen.data || {};
    // A field cleared here can be missing altogether (only its stamp is left): it is sent as an empty value, or it would never clear.
    const dKeys = Object.keys(md), pKeys = Object.keys(m);
    for (const k of Object.keys(mc.d)) if (!own(md, k)) dKeys.push(k);
    for (const k of Object.keys(mc.p)) if (!own(m, k)) pKeys.push(k);
    for (const k of dKeys) if (!same(md[k], sd[k])) (patch.data = patch.data || {})[k] = md[k] == null ? '' : md[k];
    for (const k of pKeys) if (!META[k] && !same(m[k], seen[k])) patch[k] = m[k] == null ? emptyLike(seen[k]) : m[k];
    for (const k of Object.keys(mc.d)) if (num(mc.d[k]) > num(sc.d[k])) (fm.d = fm.d || {})[k] = mc.d[k];
    for (const k of Object.keys(mc.p)) if (num(mc.p[k]) > num(sc.p[k])) (fm.p = fm.p || {})[k] = mc.p[k];
    const mf = num(isObj(m.fm) && m.fm.f);
    if (mf > num(isObj(seen.fm) && seen.fm.f)) fm.f = mf;
    if (Object.keys(fm).length) patch.fm = fm;
    return patch;
  }

  // Stamp the fields a save changed since `prevText` (the page's snapshot before it). Returns false when nothing typed changed:
  // the first collect of a page writes '' into every field and four blank rows into the Exercise Log, and that must not make
  // this device's copy look newer than what another device really typed.
  function stampFields(p, prevText, now) {
    let prev = null;
    try { prev = JSON.parse(prevText); } catch (_) { prev = null; }
    const c = isObj(p) && (p.fm == null || isObj(p.fm)) ? claims(p) : { floor: 0, top: mtOf(p) };
    const t = Math.max(now, c.top + 1);   // never behind a stamp this device has already seen: a slow clock cannot make a new edit look old
    if (!understood(p) || !isObj(prev) || !(prev.data == null || isObj(prev.data))) { p.mt = t; return true; }   // not understood: the whole page is newer, as before
    const pd = p.data || {}, qd = prev.data || {};
    const dKeys = [], pKeys = [];
    for (const k of Object.keys(pd)) if (!same(pd[k], qd[k])) dKeys.push(k);
    for (const k of Object.keys(qd)) if (!own(pd, k) && !blank(qd[k])) dKeys.push(k);
    for (const k of Object.keys(p)) if (!META[k] && !same(p[k], prev[k])) pKeys.push(k);
    for (const k of Object.keys(prev)) if (!META[k] && !own(p, k) && !blank(prev[k])) pKeys.push(k);
    if (!dKeys.length && !pKeys.length) return false;
    const fm = isObj(p.fm) ? p.fm : {};
    if (c.floor > num(fm.f)) fm.f = c.floor;   // the whole-page claim an old writer left becomes the floor
    if (dKeys.length) { if (!isObj(fm.d)) fm.d = {}; for (const k of dKeys) fm.d[k] = t; }
    if (pKeys.length) { if (!isObj(fm.p)) fm.p = {}; for (const k of pKeys) fm.p[k] = t; }
    p.fm = fm;
    p.mt = t;
    return true;
  }

  /**
   * Stamp every page whose content differs from `snap` (a Map id → snapshot
   * string) and record the new snapshots: `mt`, and `fm` for the fields that
   * changed (stampFields). A page not in `snap` counts as changed only if it
   * has no stamp yet — so seeding `snap` at load (seedSnapshots) and then
   * saving stamps nothing that was untouched. Returns the ids it stamped.
   */
  function stampChanged(pages, snap, now) {
    const stamped = [];
    for (const p of pages || []) {
      if (!p) continue;
      const k = idOf(p);
      const s = snapshotOf(p);
      const had = snap.has(k);
      if (had && snap.get(k) !== s) { if (stampFields(p, snap.get(k), now)) stamped.push(k); }
      else if (!had && !mtOf(p)) { p.mt = now; stamped.push(k); }
      snap.set(k, s);
    }
    return stamped;
  }

  function seedSnapshots(pages, snap) {
    snap.clear();
    for (const p of pages || []) if (p) snap.set(idOf(p), snapshotOf(p));
    return snap;
  }

  /**
   * Merge local pages with the cloud's.
   *   - a cloud doc with deleted:true, or an id in `tombstones`, is dropped
   *   - same id on both sides: merged field by field (mergePage); two copies
   *     without field stamps: the higher `mt` wins, a tie goes to the cloud
   *   - one side only: kept
   * Returns { pages (sorted by day), removed: ids dropped from local,
   *           cloudDeleted: ids the cloud has tombstoned,
   *           push: ids whose merged page holds a value the cloud copy lacks }.
   */
  // The page app.js loadPages() creates when localStorage is empty — the state
  // after every sign-out. Untouched: no name, first entry of its day, nothing
  // typed, no KPI counted.
  function isBlankAutoPage(p) {
    if (!p || p.name || (p.suf && p.suf !== 1)) return false;
    const vals = Object.values(p.data || {});
    if (vals.some((v) => v != null && String(v).trim() !== '')) return false;
    if (Object.values(p.kpi || {}).some((v) => Number(v) > 0)) return false;
    const rows = [].concat(p.exercises || [], p.objections || [], p.commissions || []);
    return !rows.some((r) => r && Object.values(r).some((v) => v != null && String(v).trim() !== ''));
  }

  // `restored`: ids of pages Jo brought back from Undo / Recently deleted whose deleted:false has not reached the cloud yet. A cloud copy that
  // still reads deleted:true must not drop them again (the marker is cleared after a push succeeds).
  function mergePages(local, cloud, tombstones, restored) {
    const tomb = new Set((tombstones || []).map(String));
    const back = new Set((restored || []).map(String));
    const cloudDeleted = [];
    const push = [];   // ids whose merged page holds a field the cloud copy does not, even where the two mt are equal
    const map = new Map();
    const cloudIds = new Set();
    const cloudDays = new Set();
    for (const cp of cloud || []) if (cp && !cp.deleted) { cloudIds.add(idOf(cp)); cloudDays.add(cp.dk); }
    for (const p of local || []) {
      if (!p || tomb.has(idOf(p))) continue;
      // Every sign-in used to add a second, empty "today": the blank page
      // loadPages() makes for an empty device, next to the real one from the
      // cloud. A blank local-only page loses to a cloud page on the same day.
      if (!cloudIds.has(idOf(p)) && cloudDays.has(p.dk) && isBlankAutoPage(p)) continue;
      map.set(idOf(p), p);
    }
    for (const cp of cloud || []) {
      if (!cp) continue;
      const k = idOf(cp);
      if (cp.deleted && back.has(k) && map.has(k)) continue;
      if (cp.deleted) { cloudDeleted.push(k); tomb.add(k); map.delete(k); continue; }
      if (tomb.has(k)) continue;
      const lp = map.get(k);
      if (!lp) { map.set(k, cp); continue; }
      // Field by field (mergePage). Two copies without field stamps come out exactly as before: the newer page, a tie to the cloud.
      const m = mergePage(lp, cp);
      map.set(k, m.page);
      if (m.fromLocal) push.push(k);
    }
    const removed = (local || []).filter((p) => p && !map.has(idOf(p))).map(idOf);
    return { pages: [...map.values()].sort(byDay), removed, cloudDeleted, push };
  }

  /**
   * Pages the cloud has not seen at their current `mt`. `ledger` is a Map
   * id → mt the cloud last held (seeded from the pull, updated after a push).
   * A page with no stamp that the ledger has never seen is pushed (a brand-new
   * cloud backup); one with no stamp that the ledger already holds at 0 is not.
   */
  function changedSince(pages, ledger) {
    return (pages || []).filter((p) => {
      if (!p) return false;
      const k = idOf(p);
      return !ledger.has(k) || ledger.get(k) !== mtOf(p);
    });
  }

  function chunk(arr, size) {
    const n = Math.max(1, Math.min(size || CHUNK, 499));
    const out = [];
    for (let i = 0; i < (arr || []).length; i += n) out.push(arr.slice(i, i + n));
    return out;
  }

  function parseJson(str) {
    if (str == null || str === '') return null;
    try { const v = JSON.parse(str); return v && typeof v === 'object' ? v : null; } catch (_) { return null; }
  }

  /**
   * Decide which copy of a synced setting is current.
   *   local: { value, at }   cloud: { value, at }   (at = ms, 0/absent = unknown)
   * Returns 'local' | 'cloud' | 'none'.
   *   - only one side has a value → that side
   *   - both → the newer `at`; a tie (incl. both unknown) keeps local, because
   *     it is what this device is showing right now and pushing it is harmless
   */
  /**
   * First sync of a list that used to be device-only (audit 2026-11-14 #2): the local copy has never been stamped,
   * so newest-wins would replace this device's routines / measurements / check-ins with another device's. Union them
   * instead; on a clash the cloud copy wins. kind: 'id' (array keyed by .id), 'dateSite' (measurements: one value per
   * site per day), 'map' (object keyed by date). Later syncs are newest-wins again, so deletes still travel.
   */
  function mergeFirstSync(kind, local, cloud) {
    if (kind === 'map') {
      const l = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
      const c = cloud && typeof cloud === 'object' && !Array.isArray(cloud) ? cloud : {};
      return Object.assign({}, l, c);
    }
    const keyOf = kind === 'dateSite' ? (x) => (x && x.date) + '|' + (x && x.site) : (x) => String(x && x.id);
    const out = [], seen = new Set();
    for (const x of [].concat(Array.isArray(cloud) ? cloud : [], Array.isArray(local) ? local : [])) {
      if (!x || typeof x !== 'object') continue;
      const k = keyOf(x);
      if (seen.has(k)) continue;
      seen.add(k); out.push(x);
    }
    return out;
  }

  function pickSettings(local, cloud) {
    const lv = local && local.value != null;
    const cv = cloud && cloud.value != null;
    if (!lv && !cv) return 'none';
    if (lv && !cv) return 'local';
    if (!lv && cv) return 'cloud';
    return (Number(cloud.at) || 0) > (Number(local.at) || 0) ? 'cloud' : 'local';
  }

  /**
   * The Home widgets read `nbd_ds_config`, a derived shape. Same transform as
   * app.js syncToWidgetKeys() and dashboard-actions.js saveDsSettings(), kept
   * here so a restored config can rebuild it without either page open.
   */
  function widgetCfgFrom(config, floors) {
    const cfg = config || {};
    const fl = floors || cfg.floors || [];
    return {
      northStar: (cfg.northStar && (cfg.northStar.target || cfg.northStar.category)) || '',
      northStarDeadline: (cfg.northStar && cfg.northStar.deadline) || '',
      floors: fl.map((f) => ({ label: f.label, target: parseFloat(f.targetValue) || 1, unit: f.unit || '' })),
      goldenGoose: cfg.goose || '',
    };
  }

  /**
   * Did a DIFFERENT account sign in on this phone since the last one? lastUid is the nbd_last_uid the dashboard records (a string),
   * uid the account signing in now. Only two real, different ids count: no record (first sign-in on this phone) or the same account
   * is not a switch, so a person's own local pages are never wiped.
   */
  function accountSwitched(lastUid, uid) {
    return typeof lastUid === 'string' && lastUid !== '' && typeof uid === 'string' && uid !== '' && lastUid !== uid;
  }

  const api = { accountSwitched, CHUNK, isBlankAutoPage, snapshotOf, stampChanged, seedSnapshots, mergePages, mergePage, pushPatch, sameValue: same, changedSince, chunk, parseJson, pickSettings, mergeFirstSync, widgetCfgFrom, mtOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDDsSync = api;
})(typeof window !== 'undefined' ? window : null);
