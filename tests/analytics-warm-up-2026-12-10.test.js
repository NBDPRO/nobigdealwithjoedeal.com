/**
 * tests/analytics-warm-up-2026-12-10.test.js — the Analytics bundle is fetched once, after start-up, when the
 * browser is idle and online (follow-up to the analytics lazy load, PR #3435).
 *
 * analytics-kpi.js left the start-up <script> tags and became the ScriptLoader 'analytics' bundle, so a device
 * that never opened Analytics before going offline had no copy of it. The dashboard now asks for the bundle once,
 * after the page has loaded and gone idle, unless the device is offline or has Data Saver on. Opening Analytics
 * later finds the file already in (no second request); a failed warm-up is silent and the normal on-demand load
 * still works afterwards.
 *
 * Every check runs the real script-loader.js and the real dashboard-main.js in one vm "page" with a fake
 * document, a fake idle callback, a fake navigator and a fake network that answers only when the test says so.
 * "Opening Analytics" is ScriptLoader.preloadForView('board') / ('dash'), which is what goTo() calls.
 *
 * Zero deps. Run: node tests/analytics-warm-up-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('ANALYTICS WARM-UP: the bundle is fetched once, when idle and online');
const { ok, section } = T;

const BASE = 'https://app.test/pro/dashboard';
const FILE = '/pro/js/analytics-kpi.js';
const pathOf = (src) => new URL(src, BASE).pathname;

const LOADER = K.read('docs/pro/js/script-loader.js');
const MAIN = K.read('docs/pro/js/dashboard-main.js');
const pageTags = K.parseTags(K.read('docs/pro/dashboard.html')).$$('script[src]');

const escaped = [];
process.on('unhandledRejection', (e) => { escaped.push(String((e && e.message) || e)); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// opts: readyState, onLine, saveData (undefined = the browser has no connection API), idleCallback (false = none),
//       loader ('real' | 'none' | a stand-in object).
function makePage(opts) {
  const o = Object.assign({ readyState: 'interactive', onLine: true, saveData: false, idleCallback: true, loader: 'real' }, opts);
  const clock = K.fakeClock(Date.now());
  const listeners = Object.create(null);
  const idleQueue = [];
  const injected = [];   // every <script> the loader appended for the file, in order
  const inflight = [];   // appended, not answered yet
  const warns = [];

  const tagEl = (tag) => {
    const e = {
      tagName: String(tag).toUpperCase(), style: {}, dataset: {},
      setAttribute() {}, appendChild(c) { return c; }, remove() { e.removed = true; },
    };
    e.getAttribute = (k) => (e[k] == null ? null : String(e[k]));
    return e;
  };
  const document = {
    readyState: o.readyState, baseURI: BASE,
    head: { appendChild(c) { if (c.tagName === 'SCRIPT' && pathOf(c.src) === FILE) { injected.push(c); inflight.push(c); } return c; } },
    createElement: tagEl,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === 'script[src]') return pageTags.map((t) => ({ getAttribute: () => t.attr('src') })).concat(injected.filter((s) => !s.removed));
      return [];
    },
    addEventListener() {}, removeEventListener() {},
  };
  const win = {
    document, URL, console: { log() {}, info() {}, debug() {}, error() {}, warn: (...a) => warns.push(a.map(String).join(' ')) },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    // { once: true } is honoured, as a browser does: the listener goes after its first call.
    addEventListener: (t, f, opt) => { (listeners[t] = listeners[t] || []).push(opt && opt.once ? function onceOnly(ev) { listeners[t] = listeners[t].filter((x) => x !== onceOnly); return f(ev); } : f); },
    removeEventListener() {},
    navigator: { onLine: o.onLine },
    location: { hash: '', pathname: '/pro/dashboard', search: '' },
  };
  if (o.saveData !== undefined) win.navigator.connection = { saveData: o.saveData };
  if (o.idleCallback) win.requestIdleCallback = (cb, opt) => { idleQueue.push({ cb, opt }); return idleQueue.length; };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);

  vm.runInContext(LOADER, ctx, { filename: 'script-loader.js' });
  if (o.loader === 'none') delete win.ScriptLoader;
  else if (o.loader !== 'real') win.ScriptLoader = o.loader;
  vm.runInContext(MAIN, ctx, { filename: 'dashboard-main.js' });

  return {
    win, clock, warns, idleQueue,
    asked: () => injected.map((s) => pathOf(s.src)),
    waiting: () => inflight.map((s) => pathOf(s.src)),
    fire: (type) => { (listeners[type] || []).slice().forEach((f) => f({ type })); },
    listenerCount: (type) => (listeners[type] || []).length,
    // The browser runs the oldest idle callback it was handed.
    runIdle() {
      const job = idleQueue.shift();
      if (job) job.cb({ didTimeout: false, timeRemaining: () => 40 });
      return !!job;
    },
    // The network answers the oldest waiting request for the file, with the file or with a failure.
    async answer(fail) {
      const el = inflight.shift();
      if (!el) return false;
      if (fail) el.onerror(); else el.onload();
      await settle();
      return true;
    },
    // Opening the Analytics view, or the Dashboard view, as goTo() does it. Does not wait for the network: an
    // unanswered request must not hang the suite.
    open(view) { win.ScriptLoader.preloadForView(view || 'board'); return settle(); },
  };
}

// A promise that never settles would end the process quietly with exit 0 and a short report: say so and fail.
let finished = false;
process.on('exit', (code) => {
  if (!finished && code === 0) { console.error('\nSUITE ENDED BEFORE ITS LAST CHECK (a request nobody answered?)'); process.exitCode = 1; }
});

(async () => {
  section('1. start-up is untouched');
  {
    const p = makePage();
    ok('dashboard.html ships dashboard-main.js as a deferred tag (the warm-up rides on it)',
      pageTags.some((t) => /(^|\/)dashboard-main\.js(\?|$)/.test(t.attr('src') || '') && t.has('defer')));
    ok('running the file asks for nothing', p.asked().length === 0, JSON.stringify(p.asked()));
    ok('it registers no idle callback and no timer while the page is still loading', p.idleQueue.length === 0 && p.clock.pending() === 0, p.idleQueue.length + ' ' + p.clock.pending());
    ok('it waits for the page "load" event instead', p.listenerCount('load') === 1, String(p.listenerCount('load')));
    ok('and the page\'s own listeners are still there (hashchange, DOMContentLoaded)', p.listenerCount('hashchange') === 1 && p.listenerCount('DOMContentLoaded') === 1, [p.listenerCount('hashchange'), p.listenerCount('DOMContentLoaded')].join());
    p.fire('load');
    ok('a page that has loaded but not gone idle has not asked for the bundle', p.asked().length === 0, JSON.stringify(p.asked()));
  }

  section('2. idle and online: warm once, and opening Analytics later asks for nothing more');
  {
    const p = makePage();
    p.fire('load');
    ok('after load it hands the browser one idle callback', p.idleQueue.length === 1, String(p.idleQueue.length));
    const t = p.idleQueue[0] && p.idleQueue[0].opt && p.idleQueue[0].opt.timeout;
    ok('with a timeout, so a busy page cannot starve it forever', typeof t === 'number' && t > 0 && t <= 30000, String(t));
    ok('and it has asked for nothing yet', p.asked().length === 0, JSON.stringify(p.asked()));
    p.runIdle();
    await settle();
    ok('when the browser is idle it asks the loader for analytics-kpi.js, once', p.asked().join() === FILE, JSON.stringify(p.asked()));
    ok('the file is not in until the network answers', p.win.ScriptLoader.isLoaded('analytics') === false);
    await p.answer();
    ok('then the bundle is loaded', p.win.ScriptLoader.isLoaded('analytics') === true);
    await p.open('board');
    ok('opening Analytics & Leaderboard makes no second request', p.asked().length === 1 && p.waiting().length === 0, JSON.stringify(p.asked()));
    await p.open('dash');
    ok('opening the Dashboard view (its KPI row) makes none either', p.asked().length === 1 && p.waiting().length === 0, JSON.stringify(p.asked()));
    p.fire('load');
    p.runIdle();
    await settle();
    ok('nothing runs a second time (load again, idle again)', p.asked().length === 1 && p.idleQueue.length === 0, p.asked().length + ' ' + p.idleQueue.length);
  }
  {
    // The browser hands the same idle callback over twice (a retry, a double fire): still one request.
    const p = makePage();
    p.fire('load');
    const job = p.idleQueue[0] || { cb() {} };
    job.cb({}); job.cb({});
    await settle();
    ok('a callback fired twice asks once', p.asked().length === 1, JSON.stringify(p.asked()));
  }
  {
    // The real loader would dedupe a second ask itself; a counting stand-in shows the warm-up never makes it.
    const asks = [];
    const p = makePage({ loader: { loadBundle: (n) => { asks.push(n); return Promise.resolve(); } } });
    p.fire('load');
    const job = p.idleQueue[0] || { cb() {} };
    job.cb({}); job.cb({});
    await settle();
    ok('and never asks the loader a second time', asks.length === 1, JSON.stringify(asks));
  }
  {
    // Warm-up and a view opened in the same breath share one request.
    const p = makePage();
    p.fire('load');
    p.runIdle();
    const opening = p.win.ScriptLoader.preloadForView('board');
    await settle();
    ok('opening Analytics while the warm-up is still downloading joins it (one request)', p.asked().length === 1, JSON.stringify(p.asked()));
    await p.answer();
    await opening;
    ok('and both are satisfied by the one file', p.win.ScriptLoader.isLoaded('analytics') === true);
  }

  section('3. the page had already loaded when the file ran');
  {
    const p = makePage({ readyState: 'complete' });
    ok('it goes straight to waiting for idle (no load event to wait for)', p.idleQueue.length === 1, String(p.idleQueue.length));
    ok('and still asks for nothing until idle', p.asked().length === 0);
    p.runIdle();
    await settle();
    ok('then asks once', p.asked().join() === FILE, JSON.stringify(p.asked()));
  }

  section('4. a browser without requestIdleCallback (Safari): a timer, not a hurry');
  {
    const p = makePage({ idleCallback: false });
    p.fire('load');
    ok('it sets one timer', p.clock.pending() === 1, String(p.clock.pending()));
    p.clock.tick(500);
    await settle();
    ok('which has not fired half a second after load', p.asked().length === 0, JSON.stringify(p.asked()));
    p.clock.tick(10000);
    await settle();
    ok('and fires within ten seconds, asking once', p.asked().join() === FILE, JSON.stringify(p.asked()));
    p.clock.tick(60000);
    await settle();
    ok('later ticks add nothing', p.asked().length === 1, JSON.stringify(p.asked()));
  }

  section('5. offline, or Data Saver on: nothing is fetched');
  {
    const p = makePage({ onLine: false });
    p.fire('load');
    p.runIdle();
    await settle();
    ok('offline at idle time: no request', p.asked().length === 0, JSON.stringify(p.asked()));
    ok('and no error', escaped.length === 0 && p.warns.length === 0, escaped.join() + p.warns.join());
    p.win.navigator.onLine = true;
    p.fire('load');
    p.runIdle();
    await settle();
    ok('coming back online later does not start it (it ran once, this session)', p.asked().length === 0, JSON.stringify(p.asked()));
  }
  {
    // The check is made when the browser goes idle, not when the file ran.
    const p = makePage();
    p.fire('load');
    p.win.navigator.onLine = false;
    p.runIdle();
    await settle();
    ok('online at load, offline by the time it is idle: no request', p.asked().length === 0, JSON.stringify(p.asked()));
  }
  {
    const p = makePage({ onLine: false });
    p.fire('load');
    p.win.navigator.onLine = true;
    p.runIdle();
    await settle();
    ok('offline at load, online by the time it is idle: it warms', p.asked().join() === FILE, JSON.stringify(p.asked()));
  }
  {
    const p = makePage({ saveData: true });
    p.fire('load');
    p.runIdle();
    await settle();
    ok('Data Saver on: no request', p.asked().length === 0, JSON.stringify(p.asked()));
    await p.open('board');
    ok('but opening Analytics still loads it on demand', p.waiting().join() === FILE, JSON.stringify(p.waiting()));
  }
  {
    const p = makePage({ saveData: undefined });
    p.fire('load');
    p.runIdle();
    await settle();
    ok('a browser with no connection API (Safari, Firefox) counts as saveData off: it warms', p.asked().join() === FILE, JSON.stringify(p.asked()));
  }

  section('6. a failure is silent, and the normal on-demand load still works');
  {
    const p = makePage();
    p.fire('load');
    p.runIdle();
    await settle();
    let threw = null;
    try { await p.answer(true); } catch (e) { threw = e; }
    ok('a failed download does not throw', threw === null, threw && threw.message);
    ok('and does not reject', escaped.length === 0, escaped.join(' | '));
    ok('the bundle is not marked loaded', p.win.ScriptLoader.isLoaded('analytics') === false);
    await p.open('board');
    ok('opening Analytics afterwards asks for the file again', p.waiting().join() === FILE && p.asked().length === 2, JSON.stringify(p.asked()));
    await p.answer();
    ok('and gets it', p.win.ScriptLoader.isLoaded('analytics') === true);
    await p.open('board');
    ok('with no further request', p.asked().length === 2 && p.waiting().length === 0, JSON.stringify(p.asked()));
  }
  {
    const boom = { loadBundle() { throw new Error('loader broke'); } };
    const p = makePage({ loader: boom });
    p.fire('load');
    let threw = null;
    try { p.runIdle(); await settle(); } catch (e) { threw = e; }
    ok('a loader that throws is swallowed', threw === null, threw && threw.message);
  }
  {
    const rejects = { loadBundle() { return Promise.reject(new Error('loader rejected')); } };
    const p = makePage({ loader: rejects });
    p.fire('load');
    p.runIdle();
    await settle();
    ok('a loader that rejects is swallowed (no unhandled rejection)', escaped.length === 0, escaped.join(' | '));
  }
  {
    const p = makePage({ loader: 'none' });
    let threw = null;
    try { p.fire('load'); p.runIdle(); await settle(); } catch (e) { threw = e; }
    ok('a page where ScriptLoader never arrived does not throw', threw === null, threw && threw.message);
  }
  {
    // The stand-in loader records what it is asked for: the bundle name, nothing else.
    const asks = [];
    const p = makePage({ loader: { loadBundle: (n) => { asks.push(n); return Promise.resolve(); } } });
    p.fire('load');
    p.runIdle();
    await settle();
    ok('it asks the loader for the "analytics" bundle by name', asks.join() === 'analytics', JSON.stringify(asks));
  }

  ok('no promise rejection escaped the page code', escaped.length === 0, escaped.join(' | '));
  finished = true;
  T.done();
})().catch((e) => { console.error('\nSUITE CRASHED: ' + ((e && e.stack) || e)); process.exitCode = 1; });
