/**
 * ds-tab-guard.js - a second window must not overwrite pages (audit 2026-11-29, quick win 6).
 *
 * Every Daily Success window keeps its own copy of ALL pages in memory (app.js `pages`) and savePages() writes the whole list.
 * So a window opened earlier (a second tab, or this one while the installed Workout app's sync wrote the pages it pulled) saved
 * its older list over whatever another window had saved since. Signed out, that change was gone for good.
 *
 * Two parts, both by wrapping app.js's own savePages / loadPages (no edit there):
 *   - at save time: if the stored list is not the one this window last read or wrote, another window has saved. This window's
 *     save is merged with theirs (ds-sync-logic.js mergePages, the same rules as the cloud merge: the newer copy wins, a page
 *     only one side has is kept, a deleted page stays deleted), so nothing saved more recently elsewhere is discarded. It does
 *     not depend on the 'storage' event arriving: a frozen background tab may never get one.
 *   - when another window saves (the 'storage' event): this window loads the merged list and redraws, but never under a field
 *     that is being typed in (it waits and tries again, as the cloud merge does). The screen and the pages in memory always
 *     change together, so a redraw can never be overwritten by an older screen.
 *
 * Classic script, loaded after app.js (defer). Not loaded by the Workout app: it has no pages in memory, and the sync there
 * reads the stored list immediately before it writes.
 */
(function () {
  'use strict';
  /* global pages, cur:writable, dirty */
  if (window.NBDDsTabGuard) return;

  const STORE = 'nbd_dsp_v1', TOMB = 'nbd_dsp_tomb', RESTORED = 'nbd_dsp_restored';
  // Pages deleted on this phone, { id: ms }. The delete list (TOMB) is cleared once the cloud push answers, about 2 s after a
  // delete, and a window that could not catch up in that time (a field has focus, and focus stays in a background tab) still holds
  // the page: with only TOMB to go on, it put the page back, the deleting window loaded it, and its next save pushed it to the
  // cloud as not deleted. This record outlives the push. It only ever drops a page this window holds that the store no longer has;
  // a page the store has (restored here or on another device) is never dropped by it.
  const GONE = 'nbd_dsp_gone', GONE_MS = 90 * 864e5;
  const RETRY_MS = 3000;
  const L = () => window.NBDDsSync;
  const raw = () => { try { return localStorage.getItem(STORE); } catch (_) { return null; } };
  const parse = (text) => { try { const v = JSON.parse(text); return Array.isArray(v) ? v : null; } catch (_) { return null; } };
  const list = (k) => { try { const v = JSON.parse(localStorage.getItem(k)); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
  // app.js declares pages / cur / dirty with top-level let: global lexical scope, not window properties, so they are read by name.
  const memory = () => { try { return typeof pages !== 'undefined' && Array.isArray(pages) ? pages : null; } catch (_) { return null; } };

  const goneMap = () => { try { const v = JSON.parse(localStorage.getItem(GONE)); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (_) { return {}; } };
  // Record (on) or forget a delete; records older than GONE_MS are dropped on the way. Best-effort: a full phone keeps what it has.
  function markGone(id, on) {
    try {
      const g = goneMap(), now = Date.now(), k = String(id);
      for (const x of Object.keys(g)) if (!(now - Number(g[x]) < GONE_MS)) delete g[x];
      if (on) g[k] = now; else delete g[k];
      if (Object.keys(g).length) localStorage.setItem(GONE, JSON.stringify(g)); else localStorage.removeItem(GONE);
    } catch (_) { /* the delete list still covers the first seconds */ }
  }

  let mine = null;      // the stored text as this window last read or wrote it
  let behind = false;   // the store holds pages (or newer copies) this window has not loaded yet
  let timer = null;

  // Same pages with the same content, whatever the order (the merge sorts by day; a window's own list is in the order it was made).
  function sameList(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    const byId = new Map();
    for (const p of b) if (p) byId.set(String(p.id), p);
    for (const p of a) {
      const q = p && byId.get(String(p.id));
      if (!q || (p !== q && JSON.stringify(p) !== JSON.stringify(q))) return false;
    }
    return true;
  }

  // Merge this window's pages with another window's list (`theirText`). `storedText` is what the store holds right now: this
  // window's own list just after a save (`oursStored`), otherwise theirs. The merged list is written only when the store does
  // not already hold it. Returns false when a needed write was refused.
  function settle(theirText, storedText, oursStored) {
    const theirs = parse(theirText), ours = memory();
    if (!theirs || !ours || !L() || typeof L().mergePages !== 'function') { mine = storedText; return true; }
    // A page deleted on this phone that the other list no longer has is not this window's to keep, whatever TOMB still says.
    const gone = goneMap(), theirIds = new Set(theirs.map((p) => String(p && p.id)));
    const kept = ours.filter((p) => !(p && Object.prototype.hasOwnProperty.call(gone, String(p.id)) && !theirIds.has(String(p.id))));
    const merged = L().mergePages(kept, theirs, list(TOMB), list(RESTORED)).pages;
    behind = !sameList(merged, ours);
    if (oursStored ? !behind : sameList(merged, theirs)) { mine = storedText; return true; }
    const text = JSON.stringify(merged);
    try { localStorage.setItem(STORE, text); mine = text; return true; }
    catch (_) { mine = storedText; return false; }   // a full phone: what is stored stays as it is, and the next save tries again
  }

  // A field has focus, or app.js holds edits it has not collected yet: the same test the cloud merge uses (ds-firebase-sync.js).
  function busy() {
    try {
      if (typeof dirty !== 'undefined' && dirty) return true;
      const a = typeof document !== 'undefined' ? document.activeElement : null;
      return !!(a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable));
    } catch (_) { return false; }
  }
  function later(ms) { clearTimeout(timer); timer = setTimeout(catchUp, ms); }

  // Load what another window saved into this one and redraw. Never under a field that is being typed in.
  function catchUp() {
    clearTimeout(timer); timer = null;
    if (!behind) return;
    if (busy()) { later(RETRY_MS); return; }
    const text = raw();
    if (text === null) { behind = false; return; }       // the pages were removed (another window signed out): nothing to load
    // Merge once more before loading: the store may have changed again, and a save this phone refused earlier (full storage)
    // is still only in memory. If it cannot be written now either, loading would throw it away: wait instead.
    if (!settle(text, text, false)) { later(RETRY_MS); return; }
    if (!behind) return;
    const m = memory();
    // cur is an index, and the merged list can be in another order: stay on the same page by its id (the Dashboard if it is gone).
    let open = null;
    try { open = typeof cur === 'number' && cur >= 0 && m && m[cur] ? String(m[cur].id) : null; } catch (_) { open = null; }
    window.loadPages();                                  // wrapped below: this window is level with the store again
    try { if (open !== null) cur = memory().findIndex((p) => p && String(p.id) === open); } catch (_) { /* dsRefreshView clamps cur */ }
    if (typeof window.dsRefreshView === 'function') window.dsRefreshView();
  }

  function install() {
    const save = window.savePages, load = window.loadPages;
    if (typeof save !== 'function' || typeof load !== 'function' || !memory()) return false;   // not the Daily Success page
    // What this window holds now, as it would be written. If the store already differs (another window saved between this page's
    // boot and this script), the first save merges instead of overwriting.
    try { mine = JSON.stringify(memory()); } catch (_) { mine = raw(); }

    // app.js deletePageAt / restoreDeleted call these by name (top-level functions: properties of window), so wrapping them here
    // records a delete, and forgets it when the page is brought back.
    const tomb = window.dsTombstone, mark = window.dsRestoredMark;
    if (typeof tomb === 'function') window.dsTombstone = function (id) { markGone(id, true); return tomb.apply(this, arguments); };
    if (typeof mark === 'function') window.dsRestoredMark = function (id, on) { if (on) markGone(id, false); return mark.apply(this, arguments); };

    window.loadPages = function () {
      const r = load.apply(this, arguments);
      mine = raw(); behind = false;
      return r;
    };
    window.savePages = function () {
      const before = raw();
      const wrote = save.apply(this, arguments);         // app.js stamps what changed and writes this window's whole list
      if (wrote === false) return wrote;
      const after = raw();
      // before === null: no stored list at all (first run, or another window signed out and cleared it): nothing of theirs to keep.
      if (before !== null && (behind || before !== mine)) {
        settle(before, after, true);
        // Not loaded here: the caller still holds its own page objects. A moment later, and only when nothing is being typed.
        if (behind) later(0);
      } else mine = after;
      return wrote;
    };

    window.addEventListener('storage', (e) => {
      if (!e || (e.key !== STORE && e.key !== null)) return;   // key null: the whole storage was cleared
      const text = raw();
      if (text === null || text === mine) return;
      behind = true;
      catchUp();
    });
    return true;
  }

  const on = install();
  window.NBDDsTabGuard = { on, behind: () => behind };
})();
