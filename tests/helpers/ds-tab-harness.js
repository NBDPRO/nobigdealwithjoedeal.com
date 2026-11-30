/**
 * tests/helpers/ds-tab-harness.js — several Daily Success "windows" over ONE shared localStorage, for the tab guard
 * (docs/pro/daily-success/js/ds-tab-guard.js). Not a test itself (no .test.js suffix).
 *
 * Each window is a vm context that runs the REAL code:
 *   - js/ds-sync-logic.js                         (the merge and the stamping)
 *   - the page store out of js/app.js itself      (STORE, pages / cur / dirty, mkPage, loadPages, savePages, dsTombstone,
 *                                                  dsRefreshView), cut from the file by name, so the windows save exactly
 *                                                  as the app does. A declaration this helper cannot find throws.
 *   - js/ds-tab-guard.js                          (unless opened with { guard: false }: a window still on the old code)
 * renderTabs / renderDash / renderPage are counters. A write in one window queues a 'storage' event for every OTHER window,
 * delivered only by net.deliver() (a frozen background tab gets none). The clock is virtual and shared.
 *
 *   const net = makeNet({ nbd_dsp_v1: [...] });
 *   const A = net.open(), B = net.open({ guard: false });
 *   A.edit(1, 'l-win', 'x'); A.save(); await net.deliver(); await net.advance(3000);
 *   net.stored() / B.pages() / B.cur() / B.redraws() / B.focus('TEXTAREA') / B.blur() / net.writes('nbd_dsp_v1')
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const DS = path.join(ROOT, 'docs', 'pro', 'daily-success');
const text = (rel) => fs.readFileSync(path.join(DS, rel), 'utf8').replace(/\r\n/g, '\n');

// One top-level statement of app.js, by how its line starts.
function lineOf(app, start) {
  const hit = app.split('\n').filter((l) => l.startsWith(start));
  if (hit.length !== 1) throw new Error('ds-tab-harness: expected one app.js line starting "' + start + '", found ' + hit.length);
  return hit[0];
}
// One top-level function of app.js, by name, to its closing brace.
function fnOf(app, name) {
  const at = app.indexOf('\nfunction ' + name + '(');
  if (at < 0) throw new Error('ds-tab-harness: app.js has no top-level function ' + name + '()');
  let i = app.indexOf('{', at), depth = 0;
  for (; i < app.length; i++) { if (app[i] === '{') depth++; else if (app[i] === '}' && --depth === 0) break; }
  return app.slice(at + 1, i + 1);
}
function appCore() {
  const app = text('js/app.js');
  return [
    lineOf(app, 'const STORE='),
    lineOf(app, 'let pages=[],cur='),
    fnOf(app, 'todayKey'), fnOf(app, 'mkPage'),
    lineOf(app, 'const _dsSnap='), lineOf(app, 'const DS_TOMB='),
    fnOf(app, 'loadPages'), lineOf(app, 'let _saveErrAt='), fnOf(app, 'savePages'),
    fnOf(app, 'dsTombstone'), lineOf(app, 'const DS_RESTORED='), fnOf(app, 'dsRestoredMark'),
    fnOf(app, 'dsRefreshView'),
  ].join('\n');
}

function makeNet(initial, opts) {
  const o = opts || {};
  const store = new Map(Object.entries(initial || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const windows = [], pending = [], log = [];
  let now = o.now || 1764400000000, nextId = 1;   // 2026-11-29
  const timers = new Map();
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      let pick = null;
      for (const [id, t] of timers) if (t.at <= end && (!pick || t.at < pick.t.at)) pick = { id, t };
      if (!pick) break;
      timers.delete(pick.id); now = Math.max(now, pick.t.at); pick.t.fn(); await flush();
    }
    now = end; await flush();
  };
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  const CORE = appCore(), LOGIC = text('js/ds-sync-logic.js'), GUARD = text('js/ds-tab-guard.js');

  function open(wopts) {
    const w = Object.assign({ guard: true }, wopts || {});
    const me = { id: windows.length, listeners: [] };
    const tell = (key, oldValue, newValue) => { for (const other of windows) if (other !== me) pending.push({ to: other, ev: { key, oldValue, newValue } }); };
    const localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        if (o.refuse && o.refuse(k, String(v), me.id)) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
        const old = store.has(k) ? store.get(k) : null;
        store.set(k, String(v)); log.push({ win: me.id, key: k });
        if (old !== String(v)) tell(k, old, String(v));
      },
      removeItem: (k) => { if (!store.has(k)) return; const old = store.get(k); store.delete(k); log.push({ win: me.id, key: k }); tell(k, old, null); },
    };
    const document = { activeElement: null, addEventListener() {}, getElementById: () => null };
    const sandbox = {
      localStorage, document, console: { log() {}, warn() {}, error() {} }, JSON, Math, Map, Set, Object, Array, String, Number, Error, Date: FakeDate,
      setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { at: now + (ms || 0), fn }); return id; },
      clearTimeout: (id) => { timers.delete(id); },
      addEventListener: (t, fn) => { if (t === 'storage') me.listeners.push(fn); },
      toastErr() {}, __draws: 0,
    };
    sandbox.window = sandbox;
    const ctx = vm.createContext(sandbox);
    const run = (code, name) => vm.runInContext(code, ctx, { filename: name || 'ds-tab-harness' });
    run(LOGIC, 'ds-sync-logic.js');
    if (w.workoutApp) {
      // the standalone Workout app: no pages in memory, and savePages() is a stub that reports nothing written (workout-shell.js)
      run('function savePages(){return false;}');
    } else {
      run('function renderTabs(){}\nfunction renderDash(){__draws++;}\nfunction renderPage(){__draws++;}\n' + CORE, 'app.js (page store)');
      run('loadPages();cur=-1;');                      // app.js boot
    }
    if (w.guard) run(GUARD, 'ds-tab-guard.js');
    Object.assign(me, {
      run,
      pages: () => JSON.parse(run('JSON.stringify(pages)')),
      page: (id) => JSON.parse(run('JSON.stringify(pages.find(function(p){return String(p.id)===' + JSON.stringify(String(id)) + ';})||null)')),
      cur: () => run('cur'),
      show: (id) => run('cur=pages.findIndex(function(p){return String(p.id)===' + JSON.stringify(String(id)) + ';})'),
      shownId: () => run('cur>=0&&pages[cur]?String(pages[cur].id):null'),
      redraws: () => run('__draws'),
      // an edit as app.js makes it: the field on the page in memory, then savePages()
      edit: (id, key, value) => run('(function(){var p=pages.find(function(x){return String(x.id)===' + JSON.stringify(String(id)) + ';});p.data=p.data||{};p.data[' + JSON.stringify(key) + ']=' + JSON.stringify(value) + ';})()'),
      save: () => run('savePages()'),
      newPage: (dk) => run('(function(){var p=mkPage(' + JSON.stringify(dk) + ');pages.push(p);savePages();return String(p.id);})()'),
      // app.js deletePageAt, without the trash and the redraw
      del: (id) => run('(function(){var i=pages.findIndex(function(x){return String(x.id)===' + JSON.stringify(String(id)) + ';});dsTombstone(pages[i].id);_dsSnap.delete(String(pages[i].id));pages.splice(i,1);savePages();})()'),
      setDirty: (b) => run('dirty=' + (b ? 'true' : 'false')),
      focus: (tag) => { document.activeElement = { tagName: tag || 'TEXTAREA' }; },
      blur: () => { document.activeElement = null; },
      guard: () => sandbox.NBDDsTabGuard || null,
      sandbox,
    });
    windows.push(me);
    return me;
  }

  return {
    open, advance, flush, store,
    tick: (ms) => { now += ms; },
    now: () => now,
    stored: (k) => { const v = store.get(k || 'nbd_dsp_v1'); return v == null ? null : JSON.parse(v); },
    storedPage: (id) => (JSON.parse(store.get('nbd_dsp_v1') || '[]').find((p) => String(p.id) === String(id)) || null),
    writes: (k) => log.filter((x) => !k || x.key === k).length,
    waiting: () => pending.length,
    // Deliver the queued 'storage' events (and whatever those cause), a bounded number of rounds. Returns how many were delivered.
    deliver: async (rounds) => {
      let n = 0;
      for (let r = 0; r < (rounds || 20) && pending.length; r++) {
        const batch = pending.splice(0);
        for (const x of batch) { n++; x.to.listeners.forEach((fn) => fn(x.ev)); }
        await flush();
      }
      return n;
    },
  };
}

module.exports = { makeNet };
