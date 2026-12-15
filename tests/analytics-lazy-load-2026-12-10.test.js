/**
 * tests/analytics-lazy-load-2026-12-10.test.js — analytics-kpi.js loads on first use, not at start-up.
 *
 * analytics-kpi.js left the dashboard's start-up scripts on 2026-12-10. It is the ScriptLoader 'analytics'
 * bundle now, and two things ask for it:
 *   - the Analytics & Leaderboard view (goTo('board')), which renders once the file is in;
 *   - the Dashboard view (goTo('dash')). The same file paints that view's KPI row (#kpiRow, renderKPIRow), so
 *     loadLeads() waits for the file before it paints the row, and only while the row is mounted.
 * Nothing else reads it at start-up, so a normal start (Home) never downloads it.
 *
 * Every check runs the real code in one vm "page": the real script-loader.js, the whole real
 * dashboard-actions.js (goTo and its leads-refresh listener), the real KPI-row step cut out of loadLeads() in
 * dashboard-bootstrap.module.js, and the real analytics-kpi.js when the page asks for it. A <script> tag in the
 * real dashboard.html runs at start-up here, as it does in a browser. The fake network hands a file over only
 * when the test says so, so "the file arrives late" is a real sequence.
 *
 * Zero deps. Run: node tests/analytics-lazy-load-2026-12-10.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('ANALYTICS LAZY LOAD: analytics-kpi.js loads on first use, not at start-up');
const { ok, section } = T;

const PRO = path.join(K.ROOT, 'docs', 'pro');
const BASE = 'https://app.test/pro/dashboard';
const FILE = '/pro/js/analytics-kpi.js';
const pathOf = (src) => new URL(src, BASE).pathname;

const pageTags = K.parseTags(K.read('docs/pro/dashboard.html')).$$('script[src]').map((s) => s.attr('src'));
const LOADER = K.read('docs/pro/js/script-loader.js');
const ACTIONS = K.read('docs/pro/js/dashboard-actions.js');
const BOOT = K.read('docs/pro/js/dashboard-bootstrap.module.js');
// The KPI-row step of loadLeads(): from its comment to the next step's comment.
const stepStart = BOOT.indexOf('    // Render KPI analytics row on home dashboard');
const stepEnd = BOOT.indexOf('    // Auto-check for review requests', stepStart);
const KPI_STEP = stepStart > 0 && stepEnd > stepStart ? BOOT.slice(stepStart, stepEnd) : '';

const escaped = [];
process.on('unhandledRejection', (e) => { escaped.push(String((e && e.message) || e)); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

function makePage() {
  const els = Object.create(null);
  const views = [];
  // The <script> tags the loader appended for analytics-kpi.js. dashboard-actions.js lazy-loads other
  // bundles too (the onboarding tour, the kanban menu); those requests are left unanswered and uncounted.
  const injected = [];   // in order
  const inflight = [];   // appended, not answered yet
  const listeners = Object.create(null);
  const calls = { order: [], leaderboard: 0, errors: [] };
  const clock = K.fakeClock(Date.now());

  function mount(id) {
    const cls = new Set();
    const e = {
      id, tagName: 'DIV', _html: '', style: {}, dataset: {}, children: [], textContent: '',
      get innerHTML() { return this._html; },
      set innerHTML(v) { this._html = String(v); },
      insertAdjacentHTML(pos, h) { this._html += String(h); },
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle() {} },
      querySelector() { return null; }, querySelectorAll() { return []; },
      appendChild(c) { this.children.push(c); return c; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      remove() {}, closest() { return null; },
    };
    els[id] = e;
    if (id.indexOf('view-') === 0) views.push(e);
    return e;
  }
  const tagEl = (tag) => {
    const e = mount('');
    e.tagName = String(tag).toUpperCase();
    e.getAttribute = (k) => (e[k] == null ? null : String(e[k]));
    e.remove = () => { e.removed = true; };
    return e;
  };
  const document = {
    readyState: 'complete', baseURI: BASE,
    body: mount('body'), documentElement: mount('html'),
    head: { appendChild(c) { if (c.tagName === 'SCRIPT' && pathOf(c.src) === FILE) { injected.push(c); inflight.push(c); } return c; } },
    getElementById: (id) => els[id] || null,
    createElement: tagEl,
    querySelector: () => null,
    querySelectorAll(sel) {
      if (sel === 'script[src]') return pageTags.map((src) => ({ getAttribute: () => src })).concat(injected.filter((s) => !s.removed));
      if (sel === '.view') return views;
      return [];
    },
    addEventListener() {}, removeEventListener() {},
  };
  const win = {
    document, URL, console: { log() {}, warn() {}, info() {}, debug() {}, error: (...a) => calls.errors.push(a.map(String).join(' ')) },
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    requestAnimationFrame: () => 0,
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    removeEventListener() {},
    dispatchEvent: (ev) => { (listeners[ev.type] || []).forEach((f) => f(ev)); return true; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: {}, location: { hash: '', pathname: '/pro/dashboard', search: '' },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    _leads: [], _estimates: [],
  };
  win.window = win; win.self = win; win.globalThis = win;
  const ctx = vm.createContext(win);

  // Count the real module's renders without changing what they do.
  function watch() {
    const AK = win.AnalyticsKPI;
    if (!AK || AK.__watched) return;
    const real = AK.render;
    AK.render = function (id) { calls.order.push('analytics:' + id); return real.apply(this, arguments); };
    AK.__watched = true;
  }
  const run = (rel) => vm.runInContext(K.read('docs' + rel), ctx, { filename: rel });

  // Start-up, in page order: the loader, then every eager tag this suite follows, then the router.
  vm.runInContext(LOADER, ctx, { filename: 'script-loader.js' });
  const eager = pageTags.filter((src) => pathOf(src) === FILE);
  eager.forEach(() => run(FILE));
  watch();
  vm.runInContext(ACTIONS, ctx, { filename: 'dashboard-actions.js' });
  // What the rest of the page supplies to goTo().
  Object.assign(win, {
    PRO_ONLY_VIEWS: [], showToast() {}, _hydrateViewTemplate() {}, updateBreadcrumb() {},
    renderLeaderboard: () => { calls.leaderboard++; },
    AiTextingStatsCard: { render: () => calls.order.push('ai-card') },
    AdjusterTacticCard: { render: () => calls.order.push('adjuster-card') },
  });
  ['view-board', 'view-crm', 'view-home', 'view-dash'].forEach(mount);

  return {
    win, els, calls, injected, clock, mount, eager,
    asked: () => injected.map((s) => pathOf(s.src)),
    waiting: () => inflight.map((s) => pathOf(s.src)),
    // The network answers the oldest waiting request for the file: with the real file, or with a failure.
    async answer(opts) {
      const el = inflight.shift();
      if (!el) return false;
      if (opts && opts.fail) el.onerror();
      else { run(pathOf(el.src)); watch(); el.onload(); }
      await settle();
      return true;
    },
    leadsRefreshed() { win.dispatchEvent(new win.CustomEvent('nbd:data-refreshed', { detail: { source: 'leads' } })); },
    // The KPI-row step, as loadLeads() runs it after every leads load, with its timer run out.
    async kpiStep() {
      vm.runInContext('(function () {\n' + KPI_STEP + '\n})();', ctx, { filename: 'dashboard-bootstrap.module.js (KPI-row step)' });
      await settle();
      clock.tick(1000);
      await settle();
    },
  };
}
const renders = (p) => p.calls.order.filter((c) => c === 'analytics:analyticsContainer').length;

(async () => {
  section('1. start-up');
  {
    const p = makePage();
    ok('dashboard.html has no start-up <script> tag for analytics-kpi.js', p.eager.length === 0, JSON.stringify(p.eager));
    ok('so nothing from the file exists at start-up', p.win.AnalyticsKPI === undefined && typeof p.win.renderKPIRow === 'undefined');
    const views = p.win.ScriptLoader.views.board || [];
    const files = views.reduce((a, b) => a.concat(p.win.ScriptLoader.bundles[b] || []), []);
    ok('the Analytics view (board) has a ScriptLoader bundle that holds the file', files.some((src) => pathOf(src) === FILE), JSON.stringify(views) + ' ' + JSON.stringify(files));
    ok('every file in that bundle exists', files.length > 0 && files.every((src) => fs.existsSync(path.join(PRO, '..', pathOf(src)))), JSON.stringify(files));
    ok('control: the KPI-row step of loadLeads() was found', KPI_STEP.length > 0, stepStart + ' ' + stepEnd);
  }

  section('2. opening Analytics & Leaderboard loads the file, then renders');
  {
    const p = makePage();
    const box = p.mount('analyticsContainer');
    p.win.goTo('board');
    await settle();
    ok('goTo("board") asks ScriptLoader for the file, once', p.asked().join() === FILE, JSON.stringify(p.asked()));
    ok('the view is shown at once (it does not wait for the file)', p.els['view-board'].classList.contains('active'));
    ok('the leaderboard paints at once (it does not need the file)', p.calls.leaderboard === 1, String(p.calls.leaderboard));
    ok('before the file is in, Analytics is not rendered and #analyticsContainer says it is loading (not a blank page)', renders(p) === 0 && /Loading analytics/.test(box.innerHTML), JSON.stringify(p.calls.order) + ' ' + box.innerHTML);
    await p.answer();
    ok('once the file is in, Analytics renders into #analyticsContainer, once', renders(p) === 1, JSON.stringify(p.calls.order));
    ok('the real module drew its cards there', /ak-card/.test(box.innerHTML), box.innerHTML.slice(0, 200));
    ok('the AI texting and adjuster cards render after it, in today\'s order',
      p.calls.order.slice(0, 3).join() === 'analytics:analyticsContainer,ai-card,adjuster-card', JSON.stringify(p.calls.order));

    p.win.goTo('crm');
    p.win.goTo('board');
    await settle();
    ok('leaving and coming back does not load the file again', p.asked().length === 1, JSON.stringify(p.asked()));
    ok('coming back renders again, once', renders(p) === 2, JSON.stringify(p.calls.order));
    ok('and paints the leaderboard again', p.calls.leaderboard === 2, String(p.calls.leaderboard));

    p.leadsRefreshed();
    await settle();
    ok('a leads refresh while Analytics is open re-renders it', renders(p) === 3 && p.calls.leaderboard === 3, JSON.stringify([renders(p), p.calls.leaderboard]));
    p.win.goTo('crm');
    p.leadsRefreshed();
    await settle();
    ok('a leads refresh on another view leaves Analytics alone', renders(p) === 3, String(renders(p)));
  }

  section('3. a leads refresh never loads the file by itself');
  {
    const p = makePage();
    let threw = null;
    try { p.leadsRefreshed(); await p.kpiStep(); } catch (e) { threw = e; }
    ok('Analytics never opened, Dashboard view never opened: a leads load does not throw', threw === null, threw && threw.message);
    ok('and asks for no file', p.asked().length === 0, JSON.stringify(p.asked()));
  }

  section('4. the file arrives late');
  {
    const p = makePage();
    const box = p.mount('analyticsContainer');
    p.win.goTo('board');
    await settle();
    let threw = null;
    try { p.leadsRefreshed(); } catch (e) { threw = e; }
    await settle();
    ok('a leads refresh while the file is still on its way does not throw', threw === null, threw && threw.message);
    ok('and does not render yet', renders(p) === 0, JSON.stringify(p.calls.order));
    await p.answer();
    ok('when the file lands Analytics renders once, not twice', renders(p) === 1 && /ak-card/.test(box.innerHTML), JSON.stringify(p.calls.order));
  }
  {
    const p = makePage();
    const box = p.mount('analyticsContainer');
    p.win.goTo('board');
    await settle();
    let threw = null;
    try { await p.answer({ fail: true }); } catch (e) { threw = e; }
    ok('a failed download (offline, never cached) does not throw', threw === null, threw && threw.message);
    ok('the two cards still render', p.calls.order.join() === 'ai-card,adjuster-card', JSON.stringify(p.calls.order));
    ok('and #analyticsContainer says it could not load and what to do (not an empty account)', /Could not load Analytics/.test(box.innerHTML) && /Check your signal and try again/.test(box.innerHTML) && !/Loading analytics/.test(box.innerHTML), box.innerHTML);
    p.win.goTo('crm');
    p.win.goTo('board');
    await settle();
    ok('opening Analytics again asks for the file again', p.waiting().join() === FILE, JSON.stringify(p.asked()));
    await p.answer();
    ok('and renders when it lands', renders(p) === 1, JSON.stringify(p.calls.order));
  }

  section('5. the Dashboard view\'s KPI row (painted by the same file)');
  const LEADS = [{ id: 'a', stage: 'new', jobValue: '12000', source: 'Referral', createdAt: new Date().toISOString() }];
  const painted = (row) => /kpi-card/.test(row.innerHTML) && /Active Pipeline/.test(row.innerHTML);
  {
    const p = makePage();
    const row = p.mount('kpiRow');
    p.win._leads = LEADS;
    let threw = null;
    try { p.win.goTo('dash'); } catch (e) { threw = e; }
    await settle();
    ok('opening the Dashboard view asks ScriptLoader for the file, once', threw === null && p.asked().join() === FILE, (threw && threw.message) + ' ' + JSON.stringify(p.asked()));
    await p.kpiStep();
    ok('a leads load while the file is still on its way paints nothing and asks for nothing more', row.innerHTML === '' && p.asked().length === 1, JSON.stringify(p.asked()));
    await p.answer();
    ok('once the file is in, that leads load paints the row', painted(row), row.innerHTML.slice(0, 200));
    row.innerHTML = '';
    await p.kpiStep();
    ok('the next leads load paints it again with no second download', painted(row) && p.asked().length === 1, JSON.stringify(p.asked()));
    p.mount('analyticsContainer');
    p.win.goTo('board');
    await settle();
    ok('Analytics then opens without another download', p.asked().length === 1 && renders(p) === 1, JSON.stringify([p.asked(), p.calls.order]));
  }
  {
    // The row can be mounted without goTo('dash') having run (a failed first download, a hydrated template).
    const p = makePage();
    const row = p.mount('kpiRow');
    p.win._leads = LEADS;
    await p.kpiStep();
    ok('with the row mounted, a leads load asks ScriptLoader for the file by itself', p.asked().join() === FILE, JSON.stringify(p.asked()));
    await p.answer();
    ok('and paints the row once the file is in', painted(row), row.innerHTML.slice(0, 200));
  }

  ok('no promise rejection escaped the page code', escaped.length === 0, escaped.join(' | '));
  T.done();
})();
