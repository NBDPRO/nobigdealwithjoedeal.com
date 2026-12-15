/**
 * tests/analytics-crm-filter-2026-12-10.test.js — a stage or source bar on Analytics opens the CRM filtered to
 * it, and the CRM's "N in stage" / "N from source" label counts the customers the board shows.
 *
 * This is the PR's headline (PR #3432): tap a stage bar on Analytics, see the list, tap "Open CRM", and the
 * Pipeline opens showing only that stage. The review found nothing tested that path, and found the "N from
 * source" label counted leads the board hides (prospects, snoozed leads, leads on another pipeline tab).
 *
 * One vm "page" runs the real code end to end:
 *   - docs/pro/js/analytics-kpi.js (its bars, its list sheet, its click delegate and the "Open CRM" button);
 *   - docs/pro/js/lead-filter-registry.js (window.NBDLeadFilters, which owns the board's filter);
 *   - the stage-filter block of docs/pro/js/crm.js (window.filterByStage and its count label);
 *   - the part of renderLeads() in docs/pro/js/crm-pipeline.js that decides which cards the board shows and
 *     writes its count (everything up to the stat helpers; the rest only draws those cards).
 * Also: the CRM file can still be loading when "Open CRM" is tapped; the filter is applied once it arrives.
 * The Leaderboard's click handler is covered by tests/leaderboard-rep-tap-lazy-2026-12-10.test.js.
 * Made-up names and amounts only.
 *
 * Zero deps. Run: node tests/analytics-crm-filter-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./lib/nbd-os-home-harness');
const T = K.suite('ANALYTICS -> CRM: a stage or source bar opens the board filtered, and the label counts the cards');
const { ok, section } = T;

const AK_SRC = K.read('docs/pro/js/analytics-kpi.js');
const REG_SRC = K.read('docs/pro/js/lead-filter-registry.js');
const CRM_SRC = K.read('docs/pro/js/crm.js');
const PIPE_SRC = K.read('docs/pro/js/crm-pipeline.js');
const HOOK = '  window.AnalyticsKPI = {';
const AK_RUN = AK_SRC.split(HOOK).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n' + HOOK);
const CRM_BLOCK = CRM_SRC.slice(CRM_SRC.indexOf('let _stageFilterKey'), CRM_SRC.indexOf('window.handleCardClick'));
// renderLeads up to its stat helpers: the board's own card choice and count. It hands the cards to the test.
const PIPE_RUN = K.sliceFn(PIPE_SRC, '_expandJobCards') + '\n' +
  // CRM-022 (2026-12-14): renderLeads takes its tab and header counts from _pipelineCounts, just above it.
  PIPE_SRC.slice(PIPE_SRC.indexOf('const _TRACKS'), PIPE_SRC.indexOf('function renderLeads(')) +
  PIPE_SRC.slice(PIPE_SRC.indexOf('function renderLeads('), PIPE_SRC.indexOf('  // ── stat helpers ──')) +
  '  window.__board = list;\n}';

const ISO = new Date().toISOString();
// The insurance tab is open. On the board: Ann and Eve. Hidden: Bo (a prospect), Cy (snoozed), Fay (a cash job,
// another pipeline tab). Gus is in another stage and from another source.
const LEADS = [
  { id: 'A', userId: 'me', firstName: 'Ann', lastName: 'Sample', stage: 'new', source: 'Referral', jobValue: 9000, createdAt: ISO },
  { id: 'B', userId: 'me', firstName: 'Bo', lastName: 'Prospect', stage: 'new', source: 'Referral', isProspect: true, createdAt: ISO },
  { id: 'C', userId: 'me', firstName: 'Cy', lastName: 'Snoozed', stage: 'new', source: 'Referral', snoozed: true, createdAt: ISO },
  { id: 'E', userId: 'me', firstName: 'Eve', lastName: 'Example', stage: 'new', source: 'Website', createdAt: ISO },
  { id: 'F', userId: 'me', firstName: 'Fay', lastName: 'Cashjob', stage: 'new', source: 'Referral', jobType: 'cash', createdAt: ISO },
  { id: 'G', userId: 'me', firstName: 'Gus', lastName: 'Other', stage: 'contacted', source: 'Yard sign', createdAt: ISO },
  // No source (blank, and only spaces): the "Leads with no source" bar.
  { id: 'H', userId: 'me', firstName: 'Hal', lastName: 'Nosource', stage: 'contacted', createdAt: ISO },
  { id: 'I', userId: 'me', firstName: 'Ida', lastName: 'Spaces', stage: 'contacted', source: '   ', createdAt: ISO },
];
const HID = (n) => ' · ' + n + ' hidden (prospects, snoozed, or another pipeline tab)';

function makePage(opts) {
  const o = opts || {};
  const dom = H.makeDom();
  const { document } = dom;
  const El = dom.El;
  const kebab = (k) => String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  Object.defineProperty(El.prototype, 'dataset', { configurable: true, get() {
    const el = this;
    return new Proxy({}, {
      get: (_, k) => { const v = el.getAttribute('data-' + kebab(k)); return v == null ? undefined : v; },
      set: (_, k, v) => { el.setAttribute('data-' + kebab(k), v); return true; },
    });
  } });
  const timers = [];
  const W = {
    document, console: { log() {}, info() {}, warn() {}, error() {} },
    Date, Math, JSON, Object, Set, Map, Promise, Array, String, Number,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {},
    location: { pathname: '/pro/dashboard' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    addEventListener() {}, removeEventListener() {},
    _user: { uid: 'me' }, _userClaims: {},
    _leads: JSON.parse(JSON.stringify(LEADS)),
    _currentViewKey: 'insurance',
    LeadSnooze: { isSnoozed: (l) => !!l.snoozed },
    goTos: [],
  };
  W.goTo = (v) => { W.goTos.push(v); };
  const ctx = vm.createContext(W);
  ctx.window = ctx;
  ['crmSearch', 'crmSearchCount'].forEach((id) => { const e = document.createElement(id === 'crmSearch' ? 'input' : 'span'); e.setAttribute('id', id); document.body.appendChild(e); });
  const view = document.createElement('div'); view.setAttribute('id', 'analyticsContainer'); document.body.appendChild(view);
  vm.runInContext(AK_RUN, ctx, { filename: 'analytics-kpi.js' });
  vm.runInContext(REG_SRC, ctx, { filename: 'lead-filter-registry.js' });
  vm.runInContext(PIPE_RUN, ctx, { filename: 'crm-pipeline.js (renderLeads head)' });
  const loadCrm = () => vm.runInContext(CRM_BLOCK, ctx, { filename: 'crm.js (stage filter)' });
  if (!o.crmLate) loadCrm();
  const m = ctx.AnalyticsKPI._test.computeFullAnalytics({ leads: ctx._leads, invoices: [], expenses: [], knocks: [], photos: [], estimates: [] });
  ctx.__setDrill(m.drill);
  ctx.__renderDashboardHTML(view, m);
  const click = (el) => H.fire(dom, el, 'click');
  const label = () => document.getElementById('crmSearchCount').textContent;
  const board = () => (ctx.__board || []).map((c) => c.id);
  const fireTimers = () => { const due = timers.splice(0); due.forEach((t) => t.fn()); };
  return { ctx, document, view, m, click, label, board, loadCrm, fireTimers, timers };
}
const bar = (p, key) => p.view.querySelector('[data-ak-drill="' + key + '"]');
const goBtn = (p) => p.document.querySelector('#akDrill [data-ak-dr="go"]');
// Customers on the board: a customer with two open jobs is two cards but one customer, as the board counts.
const customers = (ids) => new Set(ids).size;

section('A stage bar opens the CRM filtered to that stage');
{
  const p = makePage();
  const b = bar(p, 'stage:new');
  ok('the "new" stage bar is a button with its list', !!b && b.getAttribute('role') === 'button');
  p.click(b);
  const go = goBtn(p);
  ok('its sheet opens with an "Open CRM" button', !!go && /Open CRM/.test(go.textContent));
  p.click(go);
  ok('"Open CRM" goes to the Pipeline view', p.ctx.goTos.join(',') === 'crm', p.ctx.goTos.join(','));
  ok('...and the sheet closes', !p.document.getElementById('akDrill'));
  ok('the board shows only that stage\'s customers that are on this tab (Ann, Eve)', p.board().slice().sort().join(',') === 'A,E', p.board().join(','));
  ok('the label counts the cards on the board and keeps the board\'s note on the 3 it hides: "2 in stage · 3 hidden (…)"', p.label() === customers(p.board()) + ' in stage' + HID(3), p.label());
  ok('the CRM\'s filter is the one that is on (it survives a refresh)', p.ctx.NBDLeadFilters.isActive('stage'));
  p.ctx.NBDLeadFilters.refresh();
  ok('after a refresh the board and label still agree', p.board().slice().sort().join(',') === 'A,E' && p.label() === '2 in stage' + HID(3), p.label());
}

section('A source bar opens the CRM filtered to that source; the label counts the cards');
{
  const p = makePage();
  const b = bar(p, 'source:Referral');
  ok('the "Referral" source bar is a button; its list holds the four Referral leads', !!b && p.m.drill['source:Referral'].rows.length === 4, b && p.m.drill['source:Referral'].rows.length);
  p.click(b);
  p.click(goBtn(p));
  ok('"Open CRM" goes to the Pipeline view', p.ctx.goTos.join(',') === 'crm');
  ok('the board shows only Referral customers on this tab (Ann)', p.board().join(',') === 'A', p.board().join(','));
  ok('the label counts the cards on the board, and says why the list\'s other 3 are not on it: "1 from source · 3 hidden (…)"', p.label() === customers(p.board()) + ' from source' + HID(3), p.label());
  p.ctx._currentViewKey = 'simple';
  p.ctx.NBDLeadFilters.refresh();
  ok('on the All tab the cash job shows too, and the label follows: "2 from source · 2 hidden (…)"', p.board().slice().sort().join(',') === 'A,F' && p.label() === '2 from source' + HID(2), p.board().join(',') + ' / ' + p.label());
  p.ctx.NBDLeadFilters.deactivate('stage');
  ok('turning the filter off clears the label', p.label() === '', p.label());
}

section('"Leads with no source" opens the CRM showing those leads (a blank source and one of only spaces)');
{
  const p = makePage();
  const b = bar(p, 'source:Unknown');
  ok('there is one "no source" bar, holding both leads', !!b && p.m.drill['source:Unknown'].rows.length === 2 && p.m.drill['source:Unknown'].title === 'Leads with no source', b && JSON.stringify(p.m.sourceMap));
  p.click(b);
  p.click(goBtn(p));
  ok('"Open CRM" shows both on the board, not an empty board', p.board().slice().sort().join(',') === 'H,I' && p.label() === '2 from source', p.board().join(',') + ' / ' + p.label());
}

section('D4: the page the sheet\'s button opens starts at the top (phone and desktop)');
{
  // Jo's D4 (2026-12-10): phone screens open at the top. A phone scrolls the document; a desktop
  // scrolls the view's .view-scroll. Analytics was scrolled down to its bars when the bar was tapped.
  const p = makePage();
  const scrolls = [];
  p.ctx.scrollTo = (x, y) => { scrolls.push([x, y]); };
  const se = p.document.documentElement;
  p.document.scrollingElement = se;
  const mk = (id) => {
    const v = p.document.createElement('div'); v.setAttribute('id', id);
    const s = p.document.createElement('div'); s.setAttribute('class', 'view-scroll');
    v.appendChild(s); p.document.body.appendChild(v); return s;
  };
  const crmScroll = mk('view-crm');
  const moneyScroll = mk('view-money');
  const down = () => { se.scrollTop = 962; p.document.body.scrollTop = 962; crmScroll.scrollTop = 700; moneyScroll.scrollTop = 700; scrolls.length = 0; };
  const atTop = () => (se.scrollTop === 0 || scrolls.some((xy) => xy[0] === 0 && xy[1] === 0)) && p.document.body.scrollTop === 0;
  down();
  p.click(bar(p, 'stage:new'));
  p.click(goBtn(p));
  ok('"Open CRM" from a stage list opens the CRM at the top of the page', p.ctx.goTos.join(',') === 'crm' && atTop(), JSON.stringify({ se: se.scrollTop, body: p.document.body.scrollTop, scrolls }));
  ok('...and at the top of the CRM view\'s own scroller', crmScroll.scrollTop === 0, String(crmScroll.scrollTop));
  down();
  p.click(bar(p, 'unpaid'));
  const go = goBtn(p);
  ok('the Unpaid list\'s button is "Open Money"', !!go && /Open Money/.test(go.textContent));
  p.click(go);
  ok('"Open Money" opens Money at the top', p.ctx.goTos.slice(-1)[0] === 'money' && atTop() && moneyScroll.scrollTop === 0, JSON.stringify({ se: se.scrollTop, money: moneyScroll.scrollTop }));
}

section('The CRM file is still loading when "Open CRM" is tapped');
{
  const p = makePage({ crmLate: true });
  p.click(bar(p, 'stage:contacted'));
  p.click(goBtn(p));
  ok('the Pipeline view opens at once', p.ctx.goTos.join(',') === 'crm');
  ok('nothing is filtered yet, and a retry is waiting', p.board().length === 0 && p.timers.length === 1);
  p.loadCrm();
  p.fireTimers();
  ok('once the CRM file is in, the board is filtered to that stage (Gus, Hal, Ida)', p.board().slice().sort().join(',') === 'G,H,I' && p.label() === '3 in stage', p.board().join(',') + ' / ' + p.label());
  ok('...and it stops retrying', p.timers.length === 0);
}

T.done();
