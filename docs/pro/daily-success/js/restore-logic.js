/**
 * restore-logic.js — "Restore from a backup file", the pure half (2026-11-29).
 *
 * Reads the JSON that "Download my data" writes (export-logic.js, format 2, and the format 1 files made before
 * 2026-11-29) and works out what a restore WOULD do before anything is written. No DOM, no storage, no network:
 * restore-ui.js hands in the file's text and the device's raw localStorage strings, and writes back only the list this
 * file returns. The tests drive it directly.
 *
 *   readBackup(text)             { ok, data, format, exportedAt, older } or { ok: false, reason }: a damaged or foreign
 *                                file is refused here, with a reason a person can act on
 *   plan(backup, raw, opts)      the dry run: one row per data set (counts of what would be added, replaced, kept
 *                                because this device's copy is newer, already the same), notes, and `writes`
 *   lines(plan, done)            the summary as sentences (the dry run, or what was done)
 *   snapshot(plan, raw)          what the written keys held before, for Undo
 *   undo(snapshot, raw, opts)    the writes that put it back; a data set that changed since the restore is left alone.
 *                                Signed in (opts.cloud) the undo is written so the cloud sync carries it too
 *   routeSessions(...)           THE one place workout sessions are merged: the Workout Coach's own restore (coach-restore-logic.js,
 *                                opts.coachRestore) when it is loaded, which also keeps out workouts deleted on this device whose
 *                                delete has not reached the cloud yet (nbd_ds_workouts_tomb); else the coach's mergeSessions; when
 *                                neither is loaded they are left untouched with a note
 *
 * The rules, per data set, are the `merge` column of NBDExport.DATASETS. What they have in common: nothing on this
 * device is ever replaced unless the backup's copy is provably newer (a page's or session's `mt`, a note's `at`, a
 * setting's sync stamp) or the person ticked "Use the backup's copy" for that data set. A tie keeps this device's.
 *
 * window.NBDRestore + module.exports (tests).
 */
(function (root) {
  'use strict';

  const need = (name, file) => (root && root[name]) || (typeof require === 'function' ? require(file) : null);
  const X = need('NBDExport', './export-logic.js');
  const syncLogic = () => need('NBDDsSync', './ds-sync-logic.js');

  const APP = 'No Big Deal Daily Success';
  // The Workout app's Full backup (workout/js/workout-export.js): the same data set names, workout stores only, no day pages (2026-11-30)
  const WORKOUT_APP = 'No Big Deal Workout';
  const MAX_CHARS = 40 * 1024 * 1024;
  const RESTORED_KEY = 'nbd_dsp_restored';   // pages brought back, until a push has told the cloud (app.js dsRestoredMark)
  const TRASH_KEY = 'nbd_ds_deleted';        // Recently deleted (notebook-logic.js)
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TEXT_RE = /^[\w .-]{1,60}$/;
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
  const FILE_HINT = 'Pick the file whose name starts with "daily-success-everything" and ends in ".json".';

  const parse = (raw, fallback) => {
    if (raw == null || raw === '') return fallback;
    try { const v = JSON.parse(raw); return v == null ? fallback : v; } catch (_) { return fallback; }
  };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const asArray = (v) => (Array.isArray(v) ? v : []);
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : 0);
  const isEmpty = (v) => v == null || v === '' || (Array.isArray(v) ? v.length === 0 : isObj(v) && Object.keys(v).length === 0);
  const safeKeys = (o) => Object.keys(o).filter((k) => !UNSAFE.has(k));
  const copyOf = (o) => { const out = {}; safeKeys(o).forEach((k) => { out[k] = o[k]; }); return out; };
  /** Key order does not make two values different (two devices can store the same record in a different order). */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  const zero = () => ({ add: 0, replace: 0, newer: 0, kept: 0, same: 0, back: 0, skipped: 0 });

  // ── reading the file ───────────────────────────────────────────────────
  function shapeOk(d, v) {
    if (d.shape === 'array') return Array.isArray(v);
    if (d.shape === 'object') return isObj(v);
    if (d.shape === 'text') return typeof v === 'string';
    return typeof v === 'number' && isFinite(v);
  }

  /** The file's text → a checked backup, or the plain reason it is refused. Reads only; nothing is changed either way. */
  function readBackup(text) {
    const no = (reason) => ({ ok: false, reason });
    if (typeof text !== 'string' || !text.trim()) return no('That file is empty.');
    if (text.length > MAX_CHARS) return no('That file is too big to be a Daily Success backup.');
    const body = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
    let data;
    try { data = JSON.parse(body); } catch (_) {
      if (/^\s*"?date"?\s*,/.test(body)) return no('That is one of the CSV files, not the backup. ' + FILE_HINT);
      return no('That file is damaged or is not a backup: it could not be read. ' + FILE_HINT);
    }
    if (!isObj(data) || (data.app !== APP && data.app !== WORKOUT_APP)) return no('That file is not a Daily Success backup. ' + FILE_HINT);
    const format = data.format;
    if (typeof format !== 'number' || !(format >= 1) || Math.floor(format) !== format) return no('That backup is damaged: it does not say which version made it.');
    if (format > X.FORMAT) return no('That backup was made by a newer version of Daily Success. Close the app, open it again to update it, then restore.');
    if (data.app === APP && !Array.isArray(data.pages)) return no('That backup is damaged: its day pages are missing.');
    for (const d of X.DATASETS) {
      const v = data[d.id];
      if (v == null) continue;   // an older file has no such data set, or nothing was stored
      if (!shapeOk(d, v)) return no('That backup is damaged: the part named "' + d.label + '" cannot be read.');
    }
    if (data.stamps != null && !isObj(data.stamps)) return no('That backup is damaged: the part that says when things changed cannot be read.');
    const when = typeof data.exportedAt === 'string' ? Date.parse(data.exportedAt) : NaN;
    return { ok: true, data, format, exportedAt: isFinite(when) ? when : 0, older: format < X.FORMAT };
  }

  // ── merging one data set ───────────────────────────────────────────────
  const idKey = (x) => (x.id != null && String(x.id) !== '' ? String(x.id) : null);
  const dateSiteKey = (x) => (typeof x.date === 'string' && DAY_RE.test(x.date) && typeof x.site === 'string' && x.site ? x.date + '|' + x.site : null);

  /** A list keyed by keyOf: missing entries are added; one already here is kept (or replaced when `force`). */
  function mergeList(local, incoming, keyOf, force) {
    const out = local.slice(), at = new Map(), c = zero();
    out.forEach((x, i) => { if (isObj(x)) { const k = keyOf(x); if (k != null) at.set(k, i); } });
    for (const x of incoming) {
      const k = isObj(x) ? keyOf(x) : null;
      if (k == null) { c.skipped++; continue; }
      if (!at.has(k)) { at.set(k, out.length); out.push(x); c.add++; }
      else if (canon(out[at.get(k)]) === canon(x)) c.same++;
      else if (force) { out[at.get(k)] = x; c.replace++; }
      else c.kept++;
    }
    return { value: out, c };
  }

  /** { 'YYYY-MM-DD': record }. A day on both sides keeps the record with the newer `at`; no `at`, or a tie: this device's. */
  function mergeDays(local, incoming, force) {
    const out = copyOf(local), c = zero();
    for (const day of safeKeys(incoming)) {
      const b = incoming[day];
      if (!DAY_RE.test(day) || !isObj(b)) { c.skipped++; continue; }
      if (!(day in out) || out[day] == null) { out[day] = b; c.add++; continue; }
      if (canon(out[day]) === canon(b)) { c.same++; continue; }
      const la = num(isObj(out[day]) ? out[day].at : 0), ba = num(b.at);
      if (force || ba > la) { out[day] = b; c.replace++; }
      else if (la > ba) c.newer++;
      else c.kept++;
    }
    return { value: out, c };
  }

  /**
   * { 'YYYY-MM-DD': number } (imported weigh-ins, weight-import-logic.js): missing days are added; a day on both sides keeps
   * this device's number (there is no per-day time to compare) unless the person chose the backup's copy.
   */
  function mergeDayValues(local, incoming, force) {
    const out = copyOf(local), c = zero();
    for (const day of safeKeys(incoming)) {
      const b = incoming[day];
      if (!DAY_RE.test(day) || typeof b !== 'number' || !isFinite(b)) { c.skipped++; continue; }
      if (!(day in out) || out[day] == null) { out[day] = b; c.add++; continue; }
      if (out[day] === b) { c.same++; continue; }
      if (force) { out[day] = b; c.replace++; }
      else c.kept++;
    }
    return { value: out, c };
  }

  /** { liftId: { 'YYYY-MM-DD': text } }: missing notes are added; a note already here is kept. */
  function mergeLiftDays(local, incoming, force) {
    const out = copyOf(local), c = zero();
    for (const lift of safeKeys(incoming)) {
      const b = incoming[lift];
      if (!isObj(b)) { c.skipped++; continue; }
      const mine = isObj(out[lift]) ? copyOf(out[lift]) : {};
      for (const day of safeKeys(b)) {
        if (!DAY_RE.test(day) || typeof b[day] !== 'string') { c.skipped++; continue; }
        if (!(day in mine) || mine[day] == null) { mine[day] = b[day]; c.add++; }
        else if (mine[day] === b[day]) c.same++;
        else if (force) { mine[day] = b[day]; c.replace++; }
        else c.kept++;
      }
      if (Object.keys(mine).length) out[lift] = mine;
    }
    return { value: out, c };
  }

  /** One value that is only ever added: this device has none → add; otherwise keep (or replace when `force`). */
  function mergeFill(local, incoming, force) {
    const c = zero();
    if (isEmpty(incoming)) return { value: local, c };
    if (isEmpty(local)) { c.add++; return { value: incoming, c }; }
    if (canon(local) === canon(incoming)) { c.same++; return { value: local, c }; }
    if (force) { c.replace++; return { value: incoming, c }; }
    c.kept++;
    return { value: local, c };
  }

  /**
   * One value with a sync stamp. Added when this device has none. Replaced only when BOTH copies carry a stamp and the
   * backup's is later. `newer`: this device's copy is provably later (its stamp beats the backup's, or, for an older
   * file with no stamps, it changed after the backup was made). Anything else is kept as "cannot tell".
   */
  function mergeWhole(local, incoming, ctx, force) {
    const c = zero();
    if (isEmpty(incoming)) return { value: local, c };
    if (isEmpty(local)) { c.add++; return { value: incoming, c }; }
    if (canon(local) === canon(incoming)) { c.same++; return { value: local, c }; }
    if (force) { c.replace++; return { value: incoming, c }; }
    if (ctx.backupAt > 0 && ctx.localAt > 0 && ctx.backupAt > ctx.localAt) { c.replace++; return { value: incoming, c, byStamp: true }; }
    if (ctx.localAt > 0 && ctx.localAt > (ctx.backupAt || ctx.exportedAt || Infinity)) c.newer++;
    else c.kept++;
    return { value: local, c };
  }

  const addCounts = (a, b) => { Object.keys(a).forEach((k) => { a[k] += b[k] || 0; }); return a; };
  function mergeByRule(rule, local, incoming, ctx, force) {
    if (rule === 'byId') return mergeList(asArray(local), asArray(incoming), idKey, force);
    if (rule === 'dateSite') return mergeList(asArray(local), asArray(incoming), dateSiteKey, force);
    if (rule === 'byDay') return mergeDays(isObj(local) ? local : {}, isObj(incoming) ? incoming : {}, force);
    if (rule === 'byLiftDay') return mergeLiftDays(isObj(local) ? local : {}, isObj(incoming) ? incoming : {}, force);
    if (rule === 'dayValue') return mergeDayValues(isObj(local) ? local : {}, isObj(incoming) ? incoming : {}, force);
    if (rule === 'fill') return mergeFill(local, incoming, force);
    return mergeWhole(local, incoming, ctx, force);
  }
  /** An object merged field by field: the named parts by their own rule, any other field only when this device lacks it. */
  function mergeParts(parts, local, incoming, ctx, force) {
    const out = isObj(local) ? copyOf(local) : {}, c = zero();
    for (const field of safeKeys(incoming)) {
      const r = mergeByRule(parts[field] || 'fill', out[field], incoming[field], ctx, force);
      addCounts(c, r.c);
      if (!isEmpty(r.value) || field in out) out[field] = r.value;
    }
    return { value: out, c };
  }

  // ── day pages ──────────────────────────────────────────────────────────
  const KPI = () => ({ doors: 0, contacts: 0, appts: 0, closes: 0, noshow: 0 });
  /** A page the app can draw (app.js mkPage's shape), or null when the entry is not a page at all. */
  function normPage(p) {
    if (!isObj(p) || p.id == null || String(p.id) === '' || typeof p.dk !== 'string' || !DAY_RE.test(p.dk) || !isObj(p.data)) return null;
    if (isObj(p.kpi) && Array.isArray(p.exercises) && Array.isArray(p.objections) && Array.isArray(p.commissions)) return p;
    return Object.assign({}, p, { kpi: isObj(p.kpi) ? p.kpi : KPI(), exercises: asArray(p.exercises), objections: asArray(p.objections), commissions: asArray(p.commissions) });
  }
  const pageCanon = (p) => { const q = Object.assign({}, p); delete q.mt; return canon(q); };
  const byDay = (a, b) => { const x = (a && a.dk) || '', y = (b && b.dk) || ''; return x > y ? 1 : x < y ? -1 : 0; };

  /**
   * Day pages, by id. Not here → added (one that was deleted on this device since the backup comes back, and is counted
   * as such). Here and different → the newer `mt` wins; a tie keeps this device's. The empty page the app makes for
   * today on a fresh device gives way to the backup's page for that day (the same rule the cloud merge uses).
   * Returns { value, c, extra: [{ key, value }] } — extra holds the delete bookkeeping that must change with the pages.
   */
  function planPages(d, incoming, raw) {
    const S = syncLogic() || {};
    const mtOf = S.mtOf || ((p) => num(p && p.mt));
    const isBlank = S.isBlankAutoPage || (() => false);
    const local = asArray(parse(raw[d.key], []));
    const tomb = asArray(parse(raw[X.TOMB_KEY], [])).map(String);
    const marks = asArray(parse(raw[RESTORED_KEY], [])).map(String);
    const trash = asArray(parse(raw[TRASH_KEY], []));
    const gone = new Set(tomb.concat(trash.filter((e) => isObj(e) && e.id != null).map((e) => String(e.id))));
    const out = local.slice(), at = new Map(), c = zero(), added = [], backIds = [], seen = new Set(), notes = [];
    out.forEach((p, i) => { if (isObj(p) && p.id != null) at.set(String(p.id), i); });
    for (const entry of incoming) {
      if (isObj(entry) && entry.deleted) continue;   // a deleted page never leaves a device; one in a file stays out
      const p = normPage(entry);
      if (!p || seen.has(String(p.id))) { c.skipped++; continue; }
      const k = String(p.id);
      seen.add(k);
      if (!at.has(k)) { added.push(p); if (gone.has(k)) backIds.push(k); continue; }
      const mine = out[at.get(k)];
      if (pageCanon(mine) === pageCanon(p)) c.same++;
      else if (mtOf(p) > mtOf(mine)) { out[at.get(k)] = p; c.replace++; }
      else if (mtOf(mine) > mtOf(p)) c.newer++;
      else c.kept++;
    }
    c.back = backIds.length;
    c.add = added.length - backIds.length;
    if (!added.length && !c.replace) return { value: local, c, extra: [], notes };

    const days = new Set(added.map((p) => p.dk));
    const dropped = [];
    const kept = out.filter((p) => { if (isObj(p) && days.has(p.dk) && isBlank(p)) { dropped.push(String(p.id)); return false; } return true; });
    if (dropped.length) notes.push('The empty page this device made for ' + (dropped.length === 1 ? 'that day' : 'those days') + ' makes way for the backup\'s.');
    // A restored page that lands on a day this device already has a page for takes the next number, like a page added by hand.
    const top = new Map();
    kept.forEach((p) => { if (isObj(p)) top.set(p.dk, Math.max(top.get(p.dk) || 0, Number(p.suf) || 1)); });
    const fresh = added.map((p) => {
      if (!top.has(p.dk)) return p;
      const n = top.get(p.dk) + 1;
      top.set(p.dk, n);
      return Object.assign({}, p, { suf: n });
    });
    const addedIds = added.map((p) => String(p.id));
    const extra = [];
    const tombNext = tomb.filter((id) => !backIds.includes(id)).concat(dropped.filter((id) => !tomb.includes(id)));
    if (canon(tombNext) !== canon(tomb)) extra.push({ key: X.TOMB_KEY, value: tombNext.length ? JSON.stringify(tombNext) : null });
    // Every page put back is marked "restored" so a cloud copy that still says deleted does not remove it again on the next sync.
    const marksNext = marks.concat(addedIds.filter((id) => !marks.includes(id)));
    if (marksNext.length !== marks.length) extra.push({ key: RESTORED_KEY, value: JSON.stringify(marksNext) });
    const trashNext = trash.filter((e) => !(isObj(e) && e.id != null && backIds.includes(String(e.id))));
    if (trashNext.length !== trash.length) extra.push({ key: TRASH_KEY, value: JSON.stringify(trashNext) });
    return { value: kept.concat(fresh).sort(byDay), c, extra, notes };
  }

  // ── workout sessions ───────────────────────────────────────────────────
  /**
   * THE one place workout sessions from a backup meet the ones on this device. The Workout Coach owns that merge
   * (NBDCoach.mergeSessions: the higher `mt` wins, a deleted copy stays deleted), so when it is loaded this calls it,
   * with the device's copy as the side that wins a tie. When it is not loaded the sessions are left exactly as they
   * are and the note says so. A "Restore workouts" inside the Workout app replaces nothing here: point this at it.
   */
  function routeSessions(local, incoming, coach, o) {
    if (!coach || typeof coach.mergeSessions !== 'function') {
      return { handled: false, sessions: local, note: 'Workouts in this backup were left alone: the Workout Coach is not loaded on this screen. Restore them from the Workout app.' };
    }
    // 2026-11-30: the Workout Coach's own restore, the same one its settings screen uses (a deleted-here workout stays deleted,
    // a restored one is never copied into a day page's Exercise Log again, later workouts' PRs are redone without a new mt)
    const CR = o && o.coachRestore;
    const dead = new Set(asArray(o && o.tomb).map((t) => String(isObj(t) ? t.id : t)));
    if (CR && typeof CR.planRestore === 'function' && typeof CR.applyRestore === 'function') {
      const p = CR.planRestore(JSON.stringify(asArray(incoming)), local, { coach, tomb: asArray(o.tomb), now: o.now });
      if (p && p.ok) {
        const r = CR.applyRestore(local, p, { coach, edit: o.edit, now: o.now });
        const deleted = local.filter((x) => isObj(x) && x.deleted);
        const ids = (list) => new Set(asArray(list).filter(isObj).map((x) => String(x.id)));
        return { handled: true, sessions: asArray(r && r.sessions).concat(deleted), deletedHere: p.deletedHere || 0, added: ids(p.add), newer: ids(p.newer), dead };
      }
    }
    // the coach's merge (its restore is not loaded, or the file is over its size limits): this device's deletes are still kept out
    const fromFile = incoming.filter((s) => isObj(s) && s.id != null && !s.deleted && !dead.has(String(s.id)));
    const merged = coach.mergeSessions(fromFile, local);
    const deleted = local.filter((s) => isObj(s) && s.deleted);   // the coach's merge drops delete markers; this device keeps its own
    return { handled: true, sessions: asArray(merged).concat(deleted), dead, deletedHere: incoming.filter((x) => isObj(x) && x.id != null && !x.deleted && dead.has(String(x.id)) && !local.some((l) => isObj(l) && String(l.id) === String(x.id))).length };
  }

  function planSessions(d, incoming, raw, coach, opts) {
    const local = asArray(parse(raw[d.key], []));
    const c = zero();
    const o = opts || {};
    const routed = routeSessions(local, incoming, coach, { coachRestore: o.coachRestore, edit: o.edit, now: o.now, tomb: asArray(parse(raw[WORKOUT_TOMB], [])) });
    if (!routed.handled) return { value: local, c, notes: incoming.length ? [routed.note] : [] };
    const mine = new Map(), now = new Map();
    local.forEach((s) => { if (isObj(s) && s.id != null) mine.set(String(s.id), s); });
    routed.sessions.forEach((s) => { if (isObj(s) && s.id != null) now.set(String(s.id), s); });
    const seen = new Set();
    for (const s of incoming) {
      if (!isObj(s) || s.id == null || s.deleted || seen.has(String(s.id))) { c.skipped++; continue; }
      const k = String(s.id), was = mine.get(k), is = now.get(k);
      seen.add(k);
      if (routed.dead && routed.dead.has(k) && !was) continue;   // deleted on this device: said once in the note below
      if (routed.added) { if (routed.added.has(k)) { c.add++; continue; } if (routed.newer.has(k)) { c.replace++; continue; } }
      if (!was) { if (is) c.add++; else c.skipped++; }
      else if (canon(was) === canon(s)) c.same++;
      else if (is && canon(is) === canon(s)) c.replace++;
      else if (was.deleted) c.kept++;
      else if (num(was.mt) > num(s.mt)) c.newer++;
      else c.kept++;
    }
    const notes = routed.deletedHere ? [routed.deletedHere === 1 ? '1 workout you deleted on this device stays deleted.' : routed.deletedHere + ' workouts you deleted on this device stay deleted.'] : [];
    return { value: c.add || c.replace ? routed.sessions : local, c, notes };
  }

  // ── the dry run ────────────────────────────────────────────────────────
  const UNITS = {
    pages: ['day page', 'day pages'], sessions: ['workout', 'workouts'], measurements: ['reading', 'readings'], routines: ['routine', 'routines'],
    customLifts: ['lift', 'lifts'], checkins: ['check-in', 'check-ins'], exerciseNotes: ['note', 'notes'], eod: ['note', 'notes'],
    customThemes: ['theme', 'themes'], reviews: ['entry', 'entries'],   // a week's review, or the goal weight
    importedWeights: ['weigh-in', 'weigh-ins'],
  };
  const KEPT_AS = { reviews: 'weekly reviews', checkins: 'check-ins', eod: 'notes' };
  /**
   * The module that owns some stores keeps only the newest N entries (the `keeps` column of DATASETS) and drops the rest
   * the next time it saves. A restore writes everything in the file, so when the merged value is over that, the row says
   * what will happen instead of letting "added" turn false at the next save. '' when the row is within its cap.
   */
  function capNote(d, value) {
    const n = d.keeps;
    if (!(n > 0) || !isObj(value)) return '';
    const tail = ' Older ones will drop off this device the next time one is saved. They stay in the backup file.';
    if (d.merge === 'byLiftDay') {
      const over = safeKeys(value).filter((lift) => isObj(value[lift]) && Object.keys(value[lift]).length > n).length;
      return over ? 'The app keeps only the newest ' + n + ' notes for each lift (' + count(over, ['lift has', 'lifts have']) + ' more).' + tail : '';
    }
    const map = d.merge === 'parts' ? value[d.keepsPart] : value;
    const have = isObj(map) ? Object.keys(map).length : 0;
    return have > n ? 'The app keeps only the newest ' + n + ' ' + (KEPT_AS[d.id] || 'of these') + ', and with this backup there are ' + have + '.' + tail : '';
  }
  const NOT_RESTORED = { liveWorkout: 'A workout that was in progress when this backup was made is not restored.' };
  const SINGLE = { whole: true, fill: true };

  /**
   * @param {object} backup  readBackup()'s result (ok: true)
   * @param {object} raw     { localStorageKey: raw string | null } for every key in localKeys()
   * @param {object} opts    { now, coach: NBDCoach, customTheme: NBDCustomTheme, useBackup: { [data set id]: true } }
   */
  function plan(backup, raw, opts) {
    raw = raw || {};
    opts = opts || {};
    const now = opts.now || Date.now();
    const data = backup.data, stamps = isObj(data.stamps) ? data.stamps : {};
    const useBackup = opts.useBackup || {};
    const rows = [], writes = [], notes = [];
    if (backup.older) notes.push('This is an older backup: it was made before end-of-day notes, the theme, custom themes, layout and font were saved in the file.');

    for (const d of X.DATASETS) {
      let incoming = data[d.id];
      const row = { id: d.id, key: d.key, label: d.label, merge: d.merge, single: !!SINGLE[d.merge], unit: UNITS[d.id] || ['item', 'items'], c: zero(), canForce: false, forced: false, notes: [] };
      if (d.merge === 'none') { if (!isEmpty(incoming) && NOT_RESTORED[d.id]) notes.push(NOT_RESTORED[d.id]); continue; }
      if (incoming == null) continue;
      const localRaw = raw[d.key] == null ? null : raw[d.key];
      const local = X.valueOf(d, localRaw);
      let r, extra = [];
      if (d.merge === 'pages') { r = planPages(d, incoming, raw); extra = r.extra || []; }
      else if (d.merge === 'sessions') r = planSessions(d, incoming, raw, opts.coach, opts);
      else {
        if (d.id === 'customThemes') {
          // A theme's colours are drawn into the page: only a definition custom-theme-logic.js accepts is restored, in the shape app.js stores.
          const T = opts.customTheme;
          if (!T || typeof T.normCustom !== 'function') { if (incoming.length) notes.push('Custom themes in this backup were left alone: the theme checker is not loaded on this screen.'); continue; }
          incoming = incoming.map((t) => T.normCustom(t)).filter(Boolean).map((t) => ({ id: t.id, name: t.name, cat: 'custom', plan: 'command', accent: t.accent, bg: t.bg, s: t.s, tc: t.tc, m: t.m }));
        }
        if (d.shape === 'text' && !TEXT_RE.test(incoming)) continue;
        const force = !!useBackup[d.id];
        const ctx = { backupAt: num(stamps[d.key]), localAt: Number(raw[X.stampKey(d.key)]) || 0, exportedAt: backup.exportedAt };
        r = d.merge === 'parts' ? mergeParts(d.parts || {}, local, incoming, ctx, force) : mergeByRule(d.merge, local, incoming, ctx, force);
        row.forced = force && r.c.replace > 0;
        row.canForce = force || r.c.newer + r.c.kept > 0;
        if (d.synced && canon(r.value) !== canon(local)) {
          // The stamp the cloud sync compares. A copy taken whole from the backup keeps the backup's age, so it cannot beat a newer
          // cloud copy at the next sign-in; a merge of both sides, or a copy the person chose, is new as of now.
          const at = row.forced ? now : isEmpty(local) || r.byStamp ? ctx.backupAt : now;
          extra.push({ key: X.stampKey(d.key), value: at > 0 ? String(at) : null });
        }
      }
      row.c = r.c;
      row.notes = r.notes || [];
      const changed = d.shape === 'text' ? r.value !== local : canon(r.value) !== canon(local);
      if (changed && d.keeps) { const cap = capNote(d, r.value); if (cap) row.notes = row.notes.concat([cap]); }
      if (changed) {
        writes.push({ set: d.id, key: d.key, value: d.shape === 'text' ? String(r.value) : JSON.stringify(r.value) });
        extra.forEach((w) => { if ((raw[w.key] == null ? null : raw[w.key]) !== w.value) writes.push({ set: d.id, key: w.key, value: w.value }); });
      }
      if (row.c.add + row.c.replace + row.c.newer + row.c.kept + row.c.same + row.c.back + row.c.skipped > 0 || row.notes.length) rows.push(row);
    }

    const totals = rows.reduce((t, r) => addCounts(t, r.c), zero());
    const changes = totals.add + totals.replace + totals.back;
    return { rows, writes, notes, totals, changes, nothing: writes.length === 0, sig: canon(rows.map((r) => [r.id, r.c, r.forced])) + '|' + writes.length };
  }

  /** Every raw localStorage key plan() reads. */
  const WORKOUT_TOMB = 'nbd_ds_workouts_tomb';   // the Workout Coach's not-yet-synced deletes (workout-coach.js TOMB); read only
  function localKeys() { return X.rawKeys().concat([RESTORED_KEY, TRASH_KEY, WORKOUT_TOMB]); }

  // ── the summary, as sentences ──────────────────────────────────────────
  const count = (n, unit) => n + ' ' + unit[n === 1 ? 0 : 1];
  /** One data set's line. done=false: what a restore would do; done=true: what it did. */
  function rowLine(r, done) {
    const c = r.c, parts = [];
    if (r.single) {
      if (c.add) parts.push(done ? 'added' : 'will be added');
      else if (c.replace) parts.push((done ? 'replaced' : 'will be replaced') + (r.forced ? ' with the backup\'s copy, as you chose' : ': the backup\'s copy is newer'));
      else if (c.newer) parts.push('newer on this device, kept');
      else if (c.kept) parts.push('different on this device, kept');
      else if (c.same) parts.push('already the same');
    } else {
      if (c.add) parts.push(count(c.add, r.unit) + (done ? ' added' : ' to add'));
      if (c.back) parts.push(count(c.back, r.unit) + ' deleted on this device since the backup ' + (done ? 'brought back' : 'will come back'));
      if (c.replace) parts.push(count(c.replace, r.unit) + (done ? ' replaced' : ' to replace') + (r.forced ? ' with the backup\'s copy, as you chose' : ' (newer in the backup)'));
      if (c.newer) parts.push(count(c.newer, r.unit) + ' newer on this device, kept');
      if (c.kept) parts.push(count(c.kept, r.unit) + ' different on this device, kept');
      if (c.same) parts.push(count(c.same, r.unit) + ' already here');
      if (c.skipped) parts.push(count(c.skipped, r.unit) + ' could not be read, skipped');
    }
    return parts.concat(r.notes).join(' · ');
  }
  /** { head, rows: [{ id, label, text, canForce, forced }], notes } for the dry run (done=false) or the result (done=true). */
  function lines(p, done) {
    const t = p.totals;
    let head;
    if (p.nothing) {
      // Nothing to write is not always "identical": what differs may be newer here, and a row may still be overridden by hand.
      const differ = t.newer + t.kept;
      head = done ? 'Nothing was changed.'
        : !differ ? 'Everything in this backup is already on this device. There is nothing to restore.'
        : 'Nothing would change: ' + differ + (differ === 1 ? ' thing differs, and this device\'s copy is kept.' : ' things differ, and this device\'s copies are kept.') +
          (p.rows.some((r) => r.canForce) ? ' To use the backup\'s copy of one, tick it below.' : '');
    } else {
      const bits = [];
      if (t.add + t.back) bits.push((t.add + t.back) + (done ? ' added' : ' to add'));
      if (t.replace) bits.push(t.replace + (done ? ' replaced' : ' to replace'));
      if (t.newer + t.kept) bits.push((t.newer + t.kept) + ' kept as they are on this device');
      head = (done ? 'Restored: ' : 'This restore would change: ') + bits.join(', ') + '.';
    }
    return { head, rows: p.rows.map((r) => ({ id: r.id, label: r.label, text: rowLine(r, done), canForce: r.canForce, forced: r.forced })), notes: p.notes.slice() };
  }

  // ── undo ───────────────────────────────────────────────────────────────
  /** What every key the plan writes held before: { at, sets: { id: { label, main, keys: { key: { before, after } } } } }. */
  function snapshot(p, raw, now) {
    const sets = {};
    p.writes.forEach((w) => {
      const row = p.rows.find((r) => r.id === w.set) || { label: w.set, key: w.key };
      const s = sets[w.set] || (sets[w.set] = { label: row.label, main: row.key, keys: {} });
      s.keys[w.key] = { before: raw[w.key] == null ? null : raw[w.key], after: w.value };
    });
    return { at: now || Date.now(), sets };
  }
  const sameStored = (a, b) => {
    if (a === b) return true;
    if (a == null || b == null) return false;
    try { return canon(JSON.parse(a)) === canon(JSON.parse(b)); } catch (_) { return false; }
  };
  /**
   * The writes that put the device back. A data set whose value changed after the restore (an edit, a sync) is left as it
   * is now, so undoing never throws away something newer. Returns { writes, put: [labels], left: [labels], stays: [labels] }.
   *
   * opts.cloud: this device is signed in, so the restore may already have been sent to the account. Putting only this
   * device back would not last: the next sync would merge the account's copy in again. So the undo is written as a change
   * the sync carries: a page the restore added is deleted the way the app deletes one (its id joins the tombstones), a
   * page it replaced comes back as the newest copy (`mt` = opts.now), and a setting put back is stamped opts.now so it
   * beats the copy the account was sent. `stays` names what the account cannot be told to take back from here (workouts,
   * and a setting this device did not have before): those are put back on this device and return at the next sync.
   */
  function undo(snap, raw, opts) {
    opts = opts || {};
    const cloud = !!opts.cloud, now = opts.now || Date.now();
    const writes = [], put = [], left = [], stays = [];
    Object.keys((snap && snap.sets) || {}).forEach((id) => {
      const s = snap.sets[id], main = s.keys[s.main];
      if (main && !sameStored(raw[s.main] == null ? null : raw[s.main], main.after)) { left.push(s.label); return; }
      const back = {};
      Object.keys(s.keys).forEach((key) => { back[key] = s.keys[key].before; });
      const d = X.DATASETS.find((x) => x.id === id);
      if (cloud && main && d) {
        if (d.merge === 'pages') undoPagesForCloud(back, s, raw, now);
        else if (d.merge === 'sessions') stays.push(s.label);
        else if (d.synced && main.before == null) stays.push(s.label);
        else if (d.synced) back[X.stampKey(d.key)] = String(now);
      }
      Object.keys(back).forEach((key) => writes.push({ set: id, key, value: back[key] }));
      put.push(s.label);
    });
    return { writes, put, left, stays };
  }
  /** Signed in: turn "put the pages back" into deletes and edits the cloud sync will carry (see undo). Changes `back` in place. */
  function undoPagesForCloud(back, s, raw, now) {
    const main = s.keys[s.main];
    const list = (key) => asArray(parse(key in s.keys ? s.keys[key].before : raw[key], [])).map(String);
    const before = asArray(parse(main.before, [])), after = asArray(parse(main.after, []));
    const idsOf = (pages) => new Map(pages.filter((p) => isObj(p) && p.id != null).map((p) => [String(p.id), p]));
    const was = idsOf(before), is = idsOf(after);
    const added = [...is.keys()].filter((k) => !was.has(k));     // the restore put these here: delete them in the account too
    const dropped = [...was.keys()].filter((k) => !is.has(k));   // the empty page that made way: it is back, the account must not delete it
    const tomb = list(X.TOMB_KEY).filter((k) => !dropped.includes(k));
    added.forEach((k) => { if (!tomb.includes(k)) tomb.push(k); });
    const marks = list(RESTORED_KEY).filter((k) => !added.includes(k));
    dropped.forEach((k) => { if (!marks.includes(k)) marks.push(k); });
    back[X.TOMB_KEY] = tomb.length ? JSON.stringify(tomb) : null;
    back[RESTORED_KEY] = marks.length ? JSON.stringify(marks) : null;
    // A page the restore replaced returns as the newest copy, or the account's copy of the restored one would win the next merge.
    back[s.main] = JSON.stringify(before.map((p) => {
      const k = isObj(p) && p.id != null ? String(p.id) : null;
      if (k == null || !is.has(k) || pageCanon(is.get(k)) === pageCanon(p)) return p;
      return Object.assign({}, p, { mt: Math.max(now, num(is.get(k).mt) + 1) });
    }));
  }

  const api = { APP, readBackup, plan, lines, rowLine, capNote, localKeys, snapshot, undo, routeSessions, canon, mergeList, mergeDays, mergeLiftDays, mergeFill, mergeWhole, mergeParts, planPages, RESTORED_KEY, TRASH_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDRestore = api;
})(typeof window !== 'undefined' ? window : null);
