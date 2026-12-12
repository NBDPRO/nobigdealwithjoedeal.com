/**
 * tests/analytics-sheet-access-2026-12-10.test.js — the Analytics list sheet behaves like the app's other
 * dialogs, and only the owner and managers can open the team-wide and cost lists.
 *
 * 1. THE SHEET'S DIALOG CONTRACT (review finding, PR #3426). The list sheet that a tile, a bar or a Leaderboard
 *    row opens now uses the shared keyboard contract every self-built CRM dialog uses (window.nbdOverlay,
 *    overlay-a11y.js): focus moves into the sheet, Tab and Shift+Tab stay inside it, Escape and the close
 *    button close it and hand focus back to what opened it. While it is open the page behind it is locked
 *    (html.ak-dr-open: no scrolling behind the sheet on a phone).
 *
 * 2. WHO MAY OPEN WHICH LIST (owner decision D6, 2026-12-10). Lists with cost detail (direct job costs, gross
 *    margin per job, spend this month, overhead, spend by supplier) and other reps' door knocks open for the
 *    owner and managers only: the solo owner (no role claim), the company owner, company_admin, manager (and the
 *    platform admin). A sales rep or a viewer still sees the numbers and opens their own customers' lists, but
 *    the cost tiles and supplier bars do not look tappable, and the lists are never built for them.
 *
 * Runs the REAL docs/pro/js/overlay-a11y.js and docs/pro/js/analytics-kpi.js in one vm over the small fake DOM
 * in tests/lib/nbd-os-home-harness.js. The fake browser moves focus on an un-prevented Tab the way a browser
 * does (to the next tab stop in the whole page), so a missing Tab trap shows up as focus leaving the sheet.
 * Made-up names and amounts only.
 *
 * Zero deps. Run: node tests/analytics-sheet-access-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const H = require('./lib/nbd-os-home-harness');
const T = K.suite('ANALYTICS SHEET: dialog contract, and who may open which list (D6)');
const { ok, section } = T;

const ANALYTICS = K.read('docs/pro/js/analytics-kpi.js');
const OVERLAY = K.read('docs/pro/js/overlay-a11y.js');
const HOOK = '  window.AnalyticsKPI = {';
const hooked = ANALYTICS.split(HOOK).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n' + HOOK);

const ISO = new Date().toISOString();
const DATA = {
  leads: [
    { id: 'L1', userId: 'me', firstName: 'Ann', lastName: 'Sample', stage: 'new', source: 'referral', jobValue: 8000, createdAt: ISO },
    { id: 'L2', userId: 'me', firstName: 'Bo', lastName: 'Example', stage: 'closed', source: 'website', jobValue: 10000, createdAt: ISO },
  ],
  invoices: [
    { id: 'I1', invoiceNumber: '1001', leadId: 'L1', customerName: 'Ann Sample', status: 'sent', total: 500, balanceDue: 500 },
  ],
  expenses: [
    { id: 'E1', supplier: 'Sample Supply', amountCents: 40000, costType: 'direct', leadId: 'L2', date: ISO },
    { id: 'E2', supplier: 'Office Rent Co', amountCents: 10000, costType: 'overhead', date: ISO },
  ],
  knocks: [
    { id: 'K1', userId: 'me', address: '1 Test Rd', disposition: 'appointment_set' },
    { id: 'K2', userId: 'other-rep', address: '2 Fake Ln', disposition: 'not_home', repName: 'Other Rep' },
  ],
  photos: [], estimates: [],
};

function makeWorld(claims) {
  const dom = H.makeDom();
  const { document } = dom;
  const El = dom.El;
  // What overlay-a11y.js reads off an element that the harness does not model.
  Object.defineProperty(El.prototype, 'tabIndex', { configurable: true, get() { const v = this.getAttribute('tabindex'); return v == null ? 0 : Number(v); } });
  El.prototype.getClientRects = function () { return this.isConnected && !this.hidden ? [{}] : []; };
  Object.defineProperty(El.prototype, 'dataset', { configurable: true, get() {
    const out = {};
    Object.keys(this.attrs).forEach((a) => { if (/^data-/.test(a)) out[a.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = this.attrs[a]; });
    return out;
  } });
  const observers = [];
  class MO {
    constructor(cb) { this.cb = cb; this.on = false; observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  const winL = {};
  const W = {
    document, console: { log() {}, info() {}, warn() {}, error() {} },
    Date, Math, JSON, Object, Set, Map, Promise,
    setTimeout: () => 0, clearTimeout() {},
    location: { pathname: '/pro/dashboard' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    getComputedStyle: (el) => ({ display: el && el.hidden ? 'none' : 'block', visibility: 'visible' }),
    MutationObserver: MO,
    addEventListener: (t, f) => { (winL[t] = winL[t] || []).push(f); },
    removeEventListener: (t, f) => { winL[t] = (winL[t] || []).filter((x) => x !== f); },
    _user: { uid: 'me' },
    _userClaims: claims,
    goTos: [],
  };
  W.goTo = (v) => { W.goTos.push(v); };
  const ctx = vm.createContext(W);
  ctx.window = ctx;
  vm.runInContext(OVERLAY, ctx, { filename: 'overlay-a11y.js' });
  vm.runInContext(hooked, ctx, { filename: 'analytics-kpi.js' });

  // The page behind the sheet: a button before the Analytics view and one after it.
  const before = document.createElement('button'); before.setAttribute('id', 'pageBefore'); document.body.appendChild(before);
  const view = document.createElement('div'); view.setAttribute('id', 'analyticsContainer'); document.body.appendChild(view);
  const after = document.createElement('button'); after.setAttribute('id', 'pageAfter'); document.body.appendChild(after);

  const flush = () => observers.forEach((o) => { if (o.on) o.cb([]); });
  const tabStops = () => document.documentElement.querySelectorAll('a[href], button, input, select, textarea, summary, [tabindex]')
    .filter((n) => n.getClientRects().length && n.tabIndex >= 0);
  // A key press: document capture -> element -> document bubble (the harness), then window; then the browser's
  // own default for an un-prevented Tab: the next (or previous) tab stop in the whole page.
  function press(k, shift) {
    const target = document.activeElement || document.body;
    const ev = H.fire(dom, target, 'keydown', { key: k, shiftKey: !!shift });
    if (!ev.stopped) (winL.keydown || []).slice().forEach((f) => f(ev));
    if (k === 'Tab' && !ev.defaultPrevented) {
      const list = tabStops();
      const i = list.indexOf(document.activeElement);
      const next = list[(i + (shift ? -1 : 1) + list.length) % list.length];
      if (next) next.focus();
    }
    flush();
    return ev;
  }
  function click(el) { el.focus(); const ev = H.fire(dom, el, 'click'); flush(); return ev; }
  const m = ctx.AnalyticsKPI._test.computeFullAnalytics(JSON.parse(JSON.stringify(DATA)));
  // As the render path does: the lists the tiles were drawn from are the ones the sheet opens.
  ctx.__setDrill(m.drill);
  ctx.__renderDashboardHTML(view, m);
  return { ctx, dom, document, view, before, after, press, click, flush, m, tabStops };
}

const sheetOf = (w) => w.document.getElementById('akDrill');
const htmlLocked = (w) => w.document.documentElement.classList.contains('ak-dr-open');
const tile = (w, key) => w.view.querySelector('[data-ak-drill="' + key + '"]');

section('1. The list sheet keeps the dialog contract');
{
  const w = makeWorld({ role: 'company_admin', companyId: 'c1' });
  const opener = tile(w, 'unpaid');
  ok('(the Unpaid Invoices tile is a keyboard control)', !!opener && opener.getAttribute('role') === 'button' && opener.getAttribute('tabindex') === '0');
  opener.focus();
  w.press('Enter');
  const sheet = sheetOf(w);
  ok('Enter on a tile opens its sheet', !!sheet && !!sheet.querySelector('[role="dialog"]'));
  ok('focus moves into the sheet', !!sheet && sheet.contains(w.document.activeElement), w.document.activeElement && w.document.activeElement.tagName);
  ok('the page behind is locked while it is open (html.ak-dr-open)', htmlLocked(w));
  const inside = sheet ? w.tabStops().filter((n) => sheet.contains(n)) : [];
  ok('(the sheet has more than one tab stop: close, the customer link, the bottom button)', inside.length >= 3, String(inside.length));
  let stayed = true;
  for (let i = 0; i < inside.length + 2; i++) { w.press('Tab'); if (!sheet.contains(w.document.activeElement)) stayed = false; }
  ok('Tab never leaves the sheet (it wraps from the last stop to the first)', stayed, w.document.activeElement && w.document.activeElement.getAttribute('id'));
  inside[0].focus();
  w.press('Tab', true);
  ok('Shift+Tab on the first stop goes to the last stop, inside the sheet', w.document.activeElement === inside[inside.length - 1]);
  stayed = true;
  for (let i = 0; i < inside.length + 2; i++) { w.press('Tab', true); if (!sheet.contains(w.document.activeElement)) stayed = false; }
  ok('Shift+Tab never leaves the sheet', stayed);
  w.press('Escape');
  ok('Escape closes the sheet', !sheetOf(w));
  ok('...and focus goes back to the tile that opened it', w.document.activeElement === opener, w.document.activeElement && (w.document.activeElement.getAttribute('data-ak-drill') || w.document.activeElement.tagName));
  ok('...and the page behind is unlocked', !htmlLocked(w));

  const bar = tile(w, 'stage:new');
  w.click(bar);
  const s2 = sheetOf(w);
  ok('a tap on a stage bar opens its sheet, focus inside, page locked', !!s2 && s2.contains(w.document.activeElement) && htmlLocked(w));
  w.click(s2.querySelector('[data-ak-dr="close"]'));
  ok('the close button closes it and focus goes back to the bar', !sheetOf(w) && w.document.activeElement === bar && !htmlLocked(w));

  w.click(opener);
  const s3 = sheetOf(w);
  const back = H.fire(w.dom, s3, 'click'); w.flush();
  ok('a tap on the dimmed backdrop closes it too, page unlocked', !!back && !sheetOf(w) && !htmlLocked(w));

  // One sheet replacing another (open a second list while one is open) still returns to the first opener.
  opener.focus();
  vm.runInContext('AnalyticsKPI.openDrill("unpaid"); AnalyticsKPI.openDrill("pipeline");', w.ctx); w.flush();
  ok('opening a second list over the first leaves one sheet', w.document.documentElement.querySelectorAll('#akDrill').length === 1);
  w.press('Escape');
  ok('...and Escape hands focus back to the original opener', !sheetOf(w) && w.document.activeElement === opener && !htmlLocked(w));
}

section('2. Who may open which list (D6)');
const COST = ['cogs', 'margin', 'spendmonth', 'overhead'];
const ROLES = [
  { name: 'solo owner (no role claim)', claims: {}, boss: true },
  { name: 'company owner (owner claim)', claims: { owner: true, companyId: 'c1' }, boss: true },
  { name: 'company_admin', claims: { role: 'company_admin', companyId: 'c1' }, boss: true },
  { name: 'manager', claims: { role: 'manager', companyId: 'c1' }, boss: true },
  { name: 'sales_rep', claims: { role: 'sales_rep', companyId: 'c1' }, boss: false },
  { name: 'viewer', claims: { role: 'viewer', companyId: 'c1' }, boss: false },
];
for (const R of ROLES) {
  const w = makeWorld(R.claims);
  const D = w.m.drill;
  const supplierKeys = Object.keys(D).filter((k) => /^supplier:/.test(k));
  // Found by their labels: a tile that opens no list carries no list key.
  const costTiles = w.view.querySelectorAll('.ak-card').filter((c) => /^(Total COGS|Gross Margin|Spend This Month|Overhead)/.test(H.text(c.querySelector('.ak-lbl'))));
  const tappableCost = costTiles.filter((t) => t.getAttribute('role') === 'button' || t.hasAttribute('tabindex') || t.classList.contains('ak-tap'));
  const supplierBars = w.view.querySelectorAll('.ak-bar-row').filter((b) => /Supply|Rent/.test(b.textContent));
  const tappableBars = supplierBars.filter((b) => b.hasAttribute('data-ak-drill') || b.getAttribute('role') === 'button' || b.classList.contains('ak-tap'));
  const knockRows = (D.knocks && D.knocks.rows) || [];
  if (R.boss) {
    ok(R.name + ': the cost lists are built (costs, margin per job, spend, overhead, each supplier)',
      COST.every((k) => D[k] && D[k].rows.length >= 0) && supplierKeys.length === 2, Object.keys(D).join(','));
    ok(R.name + ': the cost tiles and supplier bars are tappable', costTiles.length === 4 && tappableCost.length === 4 && supplierBars.length === 2 && tappableBars.length === 2,
      costTiles.length + '/' + tappableCost.length + ' tiles, ' + supplierBars.length + '/' + tappableBars.length + ' bars');
    ok(R.name + ': the door-knock list holds every knock the tile counts', knockRows.length === 2, JSON.stringify(knockRows));
  } else {
    ok(R.name + ': no cost list is built (no costs, no margin per job, no spend, no overhead, no supplier)',
      COST.every((k) => !D[k]) && supplierKeys.length === 0, Object.keys(D).join(','));
    ok(R.name + ': the cost tiles and the supplier bars still show their numbers', costTiles.length === 4 && supplierBars.length === 2, costTiles.length + ' tiles, ' + supplierBars.length + ' bars');
    ok(R.name + ': ...but do not look tappable (no button role, no tab stop, no tap style, no list key)', tappableCost.length === 0 && tappableBars.length === 0,
      tappableCost.map((t) => t.getAttribute('data-ak-drill')).join(','));
    vm.runInContext('AnalyticsKPI.openDrill("margin"); AnalyticsKPI.openDrill("supplier:sample supply");', w.ctx);
    ok(R.name + ': asking for the margin or a supplier list opens nothing', !sheetOf(w));
    ok(R.name + ': the door-knock list holds their own knocks only', knockRows.length === 1 && knockRows[0].t === '1 Test Rd', JSON.stringify(knockRows));
  }
  ok(R.name + ': their own customers\' lists still open (pipeline, a stage, a source, unpaid)',
    ['pipeline', 'stage:new', 'source:referral', 'unpaid', 'revenue', 'conversion'].every((k) => D[k] && Array.isArray(D[k].rows)) && !!tile(w, 'pipeline') && tile(w, 'pipeline').getAttribute('role') === 'button');
  ok(R.name + ': the totals are the same for every role (Total COGS $400)', w.m.expDirectDollars === 400 && w.m.expOverheadDollars === 100);
}

section('3. Home\'s Avg Margin number card opens Analytics, like the other number cards (D8)');
{
  const w = makeWorld({});
  w.ctx._leads = [
    { id: 'J1', userId: 'me', name: 'Jo Example', stage: 'closed', jobValue: 10000, materialCost: 4000, laborCost: 2000 },
    { id: 'J2', userId: 'me', name: 'Kim Sample', stage: 'new', jobValue: 5000 },
  ];
  vm.runInContext(K.read('docs/pro/js/profit-tracker.js'), w.ctx, { filename: 'profit-tracker.js' });
  // The Home KPI row, painted the way loadLeads() paints it: renderKPIRow(), then the margin card appended.
  const row = w.document.createElement('div'); row.setAttribute('id', 'kpiRow'); w.document.body.appendChild(row);
  w.ctx.renderKPIRow();
  const grid = row.querySelector('.kpi-grid');
  const html = w.ctx.ProfitTracker.getMarginKPICard();
  if (grid && html) grid.insertAdjacentHTML ? grid.insertAdjacentHTML('beforeend', html) : (grid.innerHTML = grid.innerHTML + html);
  const cards = grid ? grid.querySelectorAll('.kpi-card') : [];
  const margin = cards.filter((c) => /Avg Margin/.test(H.text(c)))[0];
  const analyticsCard = cards.filter((c) => c.getAttribute('data-ak-target') === 'board' && c !== margin)[0];
  ok('(the KPI row painted, with the Close Rate card that opens Analytics)', !!analyticsCard, cards.map((c) => H.text(c).slice(0, 30)).join(' | '));
  ok('the Avg Margin card is on the row when costs are tracked', !!margin);
  ok('it is wired like the other number cards: a button that opens Analytics, with a title',
    !!margin && margin.getAttribute('data-ak-action') === 'goTo' && margin.getAttribute('data-ak-target') === 'board' && margin.getAttribute('role') === 'button' && !!margin.getAttribute('title'),
    margin && JSON.stringify(margin.attrs));
  ok('...and looks tappable like them (pointer cursor)', !!margin && /cursor:\s*pointer/.test(margin.getAttribute('style') || ''), margin && margin.getAttribute('style'));
  if (margin) H.fire(w.dom, margin, 'click');
  ok('a tap on it opens Analytics', w.ctx.goTos.join(',') === 'board', w.ctx.goTos.join(','));
  w.ctx._leads = [{ id: 'J3', userId: 'me', name: 'No Costs', stage: 'closed', jobValue: 7000 }];
  ok('with no tracked costs it still does not show (its visibility is unchanged)', w.ctx.ProfitTracker.getMarginKPICard() === '');
}

T.done();
