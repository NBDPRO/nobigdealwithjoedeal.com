/**
 * tests/analytics-drilldown-2026-12-09.test.js
 *
 * Analytics & Leaderboard (docs/pro/js/analytics-kpi.js): every number tile and
 * the stage / source / supplier bars open a full list of the records behind
 * them, with a button to the page that owns them (Joe, 2026-12-09).
 *
 * The lists are built from the SAME sets the tiles count. For EVERY tile that
 * opens a list, this suite checks that the list's count and total equal what
 * the tile shows, on one fixture that holds the hard cases: refunds (part,
 * full and failed), payments with no date, voided payouts, deleted leads and
 * invoices, prospects, leads with no stage or source, records with no date,
 * supplier names that differ only by case or ", LLC", and names like
 * Object.prototype members (__proto__, constructor, toString, hasOwnProperty).
 * (Archived leads never reach Analytics: the CRM splits them out of
 * window._leads when it loads them.)
 *
 * Costs follow the Expenses screen (decision D3, 2026-12-10): sales tax in,
 * voided payouts out, one supplier per normalised name. The same ledger is fed
 * to the real expenses.js aggregate() and to Analytics, and the totals and the
 * supplier grouping must match.
 *
 * Runs the REAL files in a vm. Zero deps.
 * Run: node tests/analytics-drilldown-2026-12-09.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const JS = path.join(__dirname, '..', 'docs/pro/js');
let src = fs.readFileSync(path.join(JS, 'analytics-kpi.js'), 'utf8');
const hook = '  window.AnalyticsKPI = {';
src = src.split(hook).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n  window.__fetchAllData = fetchAllData;\n' + hook);

function makePage() {
  const mounted = [];
  const noop = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, focus() {}, classList: { add() {}, remove() {}, contains() { return false; } }, dataset: {}, querySelector() { return null; } });
  const win = { addEventListener() {}, removeEventListener() {}, location: { pathname: '/pro/dashboard' } };
  win.window = win;
  const ctx = vm.createContext({
    window: win,
    document: {
      addEventListener() {}, removeEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; },
      createElement() { return noop(); },
      body: { appendChild(el) { mounted.push(el); } },
      head: noop(), documentElement: noop(), readyState: 'complete',
    },
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Date, Math, JSON, Object, Set,
  });
  return { win, ctx, mounted };
}
function run(page, file, code) { vm.runInContext(code || fs.readFileSync(path.join(JS, file), 'utf8'), page.ctx, { filename: file }); }

const sum = (rows) => rows.reduce((s, r) => s + (r.a || 0), 0);
const near = (a, b) => Math.abs(a - b) < 0.005;
const text = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ─────────────────────────────────────────────────────────────────────────────
// 1. The original small fixture (no close-rate module: a failed script load).
// ─────────────────────────────────────────────────────────────────────────────
{
  const P = makePage();
  run(P, 'analytics-kpi.js', src);
  const win = P.win;
  const iso = new Date().toISOString();
  const leads = [
    { id: 'A', firstName: 'Ann', lastName: 'Ames', stage: 'new', source: 'referral', jobValue: 8000, createdAt: iso },
    { id: 'B', firstName: 'Bo', lastName: 'Bell', stage: 'estimate_sent_cash', source: 'referral', jobValue: 12000, createdAt: iso },
    { id: 'C', name: 'Cy Cole', stage: 'new', source: 'website', jobValue: 0, createdAt: iso },
  ];
  const invoices = [
    { id: 'I1', invoiceNumber: '1001', customerName: 'Ann Ames', status: 'sent', total: 5000, balanceDue: 5000 },
    { id: 'I2', invoiceNumber: '1002', customerName: 'Bo Bell', status: 'partial', total: 4000, balanceDue: 1500, payments: [{ amount: 2500, at: iso }] },
    { id: 'I3', invoiceNumber: '1003', customerName: 'Done Deal', status: 'paid', total: 3000, balanceDue: 0, payments: [{ amount: 3000, at: iso }] },
    { id: 'I4', invoiceNumber: '1004', customerName: 'Draft Dan', status: 'draft', total: 900, balanceDue: 900 },
  ];
  const expenses = [
    { id: 'E1', supplier: 'ABC Supply', amountCents: 250000, costType: 'direct', leadId: 'A', date: iso },
    { id: 'E2', supplier: 'ABC Supply', amountCents: 10000, costType: 'direct', leadId: 'B', date: iso },
    { id: 'E3', supplier: 'Insurance Co', amountCents: 40000, costType: 'overhead', date: iso },
  ];
  const CFA = win.AnalyticsKPI._test.computeFullAnalytics;
  const m = CFA({ leads, invoices, expenses, knocks: [], photos: [], estimates: [{ id: 'S1', customerName: 'Ann Ames', total: 9000 }] });
  const D = m.drill;

  console.log('SMALL FIXTURE: EVERY LIST ADDS UP TO ITS TILE');
  ok('unpaid list = the Unpaid Invoices tile (paid and draft left out)', near(sum(D.unpaid.rows), m.unpaidAmount) && D.unpaid.rows.length === m.unpaidCount, JSON.stringify(D.unpaid.rows));
  ok('revenue list = the Total Revenue tile', near(sum(D.revenue.rows), m.totalRevenue), String(sum(D.revenue.rows)) + ' vs ' + m.totalRevenue);
  ok('pipeline list = the Pipeline Value tile', near(sum(D.pipeline.rows), m.pipelineValue) && D.pipeline.rows.length === m.activeLeadCount);
  ok('cost lists = the cost tiles', near(sum(D.cogs.rows), m.expDirectDollars) && near(sum(D.overhead.rows), m.expOverheadDollars) && near(sum(D.spendmonth.rows), m.expMonthDollars));
  const abc = m.expSupplierLeaderboard.find((s) => s.supplier === 'ABC Supply');
  ok('a supplier list = that supplier\'s bar', !!abc && !!D['supplier:' + abc.key] && near(sum(D['supplier:' + abc.key].rows), 2600));
  ok('a stage and a source list hold that group\'s leads', D['stage:new'].rows.length === 2 && D['source:referral'].rows.length === 2);
  ok('each list names the page that owns it', ['unpaid', 'revenue', 'pipeline', 'cogs', 'estimates'].every((k) => D[k].go && D[k].goLabel));
  ok('with no close-rate module the rate reads "—" and the Conversion list is empty (no home-made rate)', m.conversionRate == null && D.conversion.rows.length === 0);

  console.log('\nTAPPABLE, AND THE SHEET OPENS');
  const el = { innerHTML: '' };
  win.__renderDashboardHTML(el, m);
  const tiles = (el.innerHTML.match(/data-ak-drill="[^"]+"/g) || []);
  ok('the twelve number tiles plus the bars are tappable', tiles.length >= 12 + 3, String(tiles.length));
  ok('tappable things are real buttons for a keyboard (role and tabindex)', (el.innerHTML.match(/data-ak-drill="[^"]+" role="button" tabindex="0"/g) || []).length >= 12);
  win.__setDrill(D);
  win.AnalyticsKPI.openDrill('unpaid');
  const sheet = P.mounted[P.mounted.length - 1];
  ok('opening a tile mounts a dialog with the customers and the button', !!sheet && /Unpaid invoices/.test(sheet.innerHTML) && /Ann Ames/.test(sheet.innerHTML) && /data-ak-target="money"/.test(sheet.innerHTML), sheet && sheet.innerHTML.slice(0, 200));
  ok('a paid invoice is not on the unpaid sheet', !!sheet && !/Done Deal/.test(sheet.innerHTML));

  win.AnalyticsKPI.openDrillData('rep:u1', { title: 'Sam · won jobs', go: 'crm', goLabel: 'Open CRM', rows: [{ t: 'Zed Zane', s: '1 Main St', a: 5000 }] });
  const repSheet = P.mounted[P.mounted.length - 1];
  ok('a Leaderboard rep opens the same sheet with that rep\'s won jobs', !!repSheet && /Sam/.test(repSheet.innerHTML) && /Zed Zane/.test(repSheet.innerHTML) && /data-ak-target="crm"/.test(repSheet.innerHTML));

  ok('a stage list carries its stage so the CRM opens filtered', D['stage:new'] ? D['stage:new'].stage === 'new' : Object.keys(D).some((k) => /^stage:/.test(k) && D[k].stage === k.slice(6)));
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. The hard fixture, with the real close-rate module (numbers-logic.js).
// ─────────────────────────────────────────────────────────────────────────────
const P = makePage();
run(P, 'numbers-logic.js');
run(P, 'analytics-kpi.js', src);
const win = P.win;
const now = new Date();
const iso = now.toISOString();
const old = new Date(now.getFullYear() - 1, 0, 15).toISOString();

const LEADS = [
  { id: 'A', firstName: 'Ann', lastName: 'Ames', address: '1 Oak St', stage: 'new', source: 'referral', jobValue: 8000, createdAt: iso },
  { id: 'B', firstName: 'Bo', lastName: 'Bell', stage: 'estimate_sent_cash', source: 'Referral', jobValue: 12000, createdAt: iso },
  { id: 'C', name: 'Cy Cole', stage: 'new', source: 'website', jobValue: 0 },
  { id: 'W1', name: 'Wes Won', _stageRole: 'won', stage: 'closed', source: 'website', jobValue: 20000, createdAt: iso },
  { id: 'W2', name: 'Wil Nought', _stageRole: 'won', stage: 'closed', source: 'website', jobValue: 0, createdAt: iso },
  { id: 'W3', name: 'Del Eted', _stageRole: 'won', stage: 'closed', source: 'website', jobValue: 50000, deleted: true },
  { id: 'P1', name: 'Pro Spect', _stageRole: 'won', stage: 'closed', source: 'website', jobValue: 30000, isProspect: true },
  { id: 'L1', name: 'Lou Lost', _stageRole: 'lost', stage: 'lost', source: 'website', jobValue: 9000 },
  { id: 'L2', name: 'Lee Gone', _stageRole: 'lost', stage: 'lost', source: 'website', jobValue: 7000, deleted: true },
  { id: 'N1', name: 'No Stage' },
  { id: 'X1', name: 'Proto One', stage: 'toString', source: '__proto__', jobValue: 1000 },
  { id: 'X2', name: 'Proto Two', stage: 'constructor', source: 'constructor', jobValue: 2000 },
  { id: 'X3', name: 'Proto Three', stage: 'hasOwnProperty', source: 'hasOwnProperty' },
];
const INVOICES = [
  { id: 'I1', invoiceNumber: '1001', customerName: 'Ann Ames', status: 'sent', total: 5000, balanceDue: 5000 },
  { id: 'I2', invoiceNumber: '1002', customerName: 'Bo Bell', status: 'partial', total: 4000, balanceDue: 1500, payments: [{ amount: 2500, at: iso }] },
  { id: 'I3', invoiceNumber: '1003', customerName: 'Wes Won', status: 'paid', total: 3000, balanceDue: 0, payments: [{ amount: 3000, at: iso }], refunds: [{ amount: 500, at: iso, status: 'succeeded' }] },
  { id: 'I4', invoiceNumber: '1004', customerName: 'Draft Dan', status: 'draft', total: 900, balanceDue: 900 },
  { id: 'I5', invoiceNumber: '1005', customerName: 'Fully Back', status: 'paid', total: 1000, balanceDue: 0, payments: [{ amount: 1000, at: old }], refunds: [{ amount: 1000, at: iso, status: 'succeeded' }] },
  { id: 'I6', invoiceNumber: '1006', customerName: 'No Date', status: 'paid', total: 700, balanceDue: 0, payments: [] },
  { id: 'I7', invoiceNumber: '1007', customerName: 'Gone Invoice', status: 'sent', total: 800, balanceDue: 800, deleted: true },
  { id: 'I8', invoiceNumber: '1008', customerName: 'Failed Refund', status: 'paid', total: 400, balanceDue: 0, payments: [{ amount: 400, at: iso }], refunds: [{ amount: 400, at: iso, status: 'failed' }] },
  { id: 'I9', invoiceNumber: '1009', customerName: 'Deleted Copy', status: 'paid', total: 2000, balanceDue: 0, payments: [{ amount: 2000, at: iso }], deleted: true },
];
const EXPENSES = [
  { id: 'E1', supplier: 'ABC Supply', amountCents: 250000, taxCents: 15000, costType: 'direct', category: 'materials', leadId: 'W1', date: iso },
  { id: 'E2', supplier: 'ABC Supply, LLC', amountCents: 10000, costType: 'direct', category: 'materials', leadId: 'W1', date: iso },
  { id: 'E3', supplier: 'abc supply ', amountCents: 5000, taxCents: 300, costType: 'direct', category: 'materials', leadId: 'W1', entryType: 'credit', date: iso },
  { id: 'E4', supplier: 'Insurance Co', amountCents: 40000, costType: 'overhead', category: 'insurance', date: iso },
  { id: 'E5', supplier: 'Crew Cash', amountCents: 90000, costType: 'direct', category: 'direct_labor', leadId: 'W1', deleted: true, date: iso },
  { id: 'E6', supplier: 'Home Depot', amountCents: 3000, costType: 'direct', category: 'materials', leadId: 'B' },
  { id: 'E7', supplier: 'hasOwnProperty', amountCents: 1200, costType: 'overhead', category: 'office', date: old },
  { id: 'E8', supplier: '__proto__', amountCents: 800, costType: 'overhead', category: 'office', date: iso },
  { id: 'E9', supplier: 'constructor', amountCents: 500, taxCents: 35, costType: 'direct', category: 'materials', leadId: 'A', date: iso },
  { id: 'E10', amountCents: 100, costType: 'overhead', category: 'office', date: iso },
];
const KNOCKS = [
  { id: 'K1', address: '9 Elm St', disposition: 'appointment', repName: 'Sam' },
  { id: 'K2', address: '11 Elm St', disposition: 'not_home', repName: 'Sam' },
  { id: 'K3', address: '13 Elm St' },
  { id: 'K4', address: '15 Elm St', stage: 'appointment' },
];
const PHOTOS = [
  { id: 'p1', leadId: 'A' }, { id: 'p2', leadId: 'A' }, { id: 'p3', leadId: 'W3' }, { id: 'p4' }, { id: 'p5', leadId: 'ghost' }, { id: 'p6', leadId: 'B' },
];
const ESTIMATES = [{ id: 'S1', customerName: 'Ann Ames', total: 9000 }, { id: 'S2', customerName: 'Bo Bell' }];

let m = null, threw = null;
try { m = win.AnalyticsKPI._test.computeFullAnalytics({ leads: LEADS, invoices: INVOICES, expenses: EXPENSES, knocks: KNOCKS, photos: PHOTOS, estimates: ESTIMATES }); }
catch (e) { threw = e; }

console.log('\nHARD FIXTURE: NAMES LIKE Object.prototype MEMBERS');
ok('a supplier, source or stage named __proto__ / constructor / toString / hasOwnProperty does not break Analytics', !threw && !!m, threw && threw.message);
if (!m) {
  console.log('\n──────────────────────');
  console.log(passed + ' passed, ' + failed + ' failed');
  console.log('FAILED: ' + fails.join(', '));
  process.exit(1);
}
const D = m.drill;
ok('each odd source gets its own bar with its own count', m.sourceMap['__proto__'] === 1 && m.sourceMap.constructor === 1 && m.sourceMap.hasOwnProperty === 1, JSON.stringify(Object.entries(m.sourceMap)));
ok('each odd stage gets its own bar with its own count', m.stageMap.toString === 1 && m.stageMap.constructor === 1 && m.stageMap.hasOwnProperty === 1);
ok('each odd stage and source opens its own list', ['stage:toString', 'stage:constructor', 'source:__proto__', 'source:constructor', 'source:hasOwnProperty'].every((k) => D[k] && D[k].rows.length === 1));
ok('each odd supplier gets its own bar and list', ['hasownproperty', '__proto__', 'constructor'].every((k) => D['supplier:' + k] && D['supplier:' + k].rows.length === 1));
ok('a list key that is not a list opens nothing (no inherited member)', (() => { win.__setDrill(D); const before = P.mounted.length; try { win.AnalyticsKPI.openDrill('constructor'); win.AnalyticsKPI.openDrill('toString'); } catch (e) { return false; } return P.mounted.length === before; })());
ok('the Home number row counts an odd source name too ("constructor" ×3 is the top source)', (() => {
  win._leads = [{ id: 'h1', source: 'constructor' }, { id: 'h2', source: 'constructor' }, { id: 'h3', source: 'constructor' }, { id: 'h4', source: '__proto__' }, { id: 'h5', source: 'website' }];
  try { const k = win.computeKPIs(); return k.topSource === 'constructor' && k.topSourceCount === 3; } catch (e) { return false; } finally { delete win._leads; }
})());


async function doorsCard() {
  // Home's Doors Verified card dedupes knocks per address; an address typed as "constructor" is a door too.
  let card = '';
  const grid = { insertAdjacentHTML(_w, h) { card += h; } };
  const doc = P.ctx.document, qs = doc.querySelector;
  doc.querySelector = (sel) => (sel === '#kpiRow .kpi-grid' ? grid : null);
  win._knocks = [{ address: 'constructor', addrConfidence: 'verified' }, { address: '__proto__' }, { address: '7 Ash St', addrConfidence: 'verified' }];
  try { await win.__NBD_CALL_REGISTRY.renderDoorsVerifiedCard(); } finally { doc.querySelector = qs; delete win._knocks; }
  return text(card);
}

console.log('\nHARD FIXTURE: EVERY TILE\'S LIST MATCHES THE TILE');
const el = { innerHTML: '' };
win.__renderDashboardHTML(el, m);
const html = el.innerHTML;
// The visible text of one tile: from its data-ak-drill attribute to the next one.
function tile(key) {
  const i = html.indexOf('data-ak-drill="' + key + '"');
  if (i < 0) return '';
  const j = html.indexOf('data-ak-drill=', i + 10);
  return text(html.slice(i, j > 0 ? j : html.length));
}
function num(s, re) { const x = re.exec(s); return x ? Number(x[1].replace(/,/g, '')) : NaN; }

// Total Revenue: refunds come off, a refunded invoice still shows, a payment with no date is no revenue.
ok('Revenue tile = $5,400 (2,500 + 3,000 − 500 refund + 1,000 − 1,000 full refund + 400; failed refund and undated payment left out)', near(m.totalRevenue, 5400), String(m.totalRevenue));
ok('Revenue list total = Revenue tile', near(sum(D.revenue.rows), m.totalRevenue), JSON.stringify(D.revenue.rows));
ok('Revenue list count = the tile\'s "from N invoices"', D.revenue.rows.length === num(tile('revenue'), /from (\d+) invoices?/) && D.revenue.rows.length === 4, tile('revenue') + ' / ' + D.revenue.rows.length);
const fullBack = D.revenue.rows.find((r) => /1005/.test(r.t));
ok('a fully refunded invoice shows, at $0, and says it was refunded', !!fullBack && near(fullBack.a, 0) && /refund/i.test(fullBack.s), JSON.stringify(fullBack));
const partBack = D.revenue.rows.find((r) => /1003/.test(r.t));
ok('a part refund shows on its invoice and comes off it', !!partBack && near(partBack.a, 2500) && /refund/i.test(partBack.s) && /-\$500/.test(partBack.s), JSON.stringify(partBack));

// A deleted invoice keeps its payments (it is usually a cleaned-up duplicate) but is not money collected, as on Money.
ok('a deleted invoice is on no revenue list and in no invoice count', !D.revenue.rows.some((r) => /1009/.test(r.t)) && m.invoiceCount === 7 && m.paidCount === 4, m.invoiceCount + ' / ' + m.paidCount);
ok('This month and the monthly trend leave the deleted invoice out too', near(m.monthRevenue, 4400) && near(Object.values(m.monthlyTrend).reduce((t, x) => t + x.revenue, 0), 4400), m.monthRevenue + ' / ' + JSON.stringify(m.monthlyTrend));

// Unpaid: draft and deleted out.
ok('Unpaid list = Unpaid tile (count and total; draft and deleted invoices out)', D.unpaid.rows.length === m.unpaidCount && near(sum(D.unpaid.rows), m.unpaidAmount) && m.unpaidCount === num(tile('unpaid'), /(\d+) outstanding/) && m.unpaidCount === 2, tile('unpaid'));

// Pipeline
ok('Pipeline list = Pipeline tile (count and total; deleted leads out)', D.pipeline.rows.length === m.activeLeadCount && near(sum(D.pipeline.rows), m.pipelineValue) && m.activeLeadCount === num(tile('pipeline'), /(\d+) active leads?/), tile('pipeline'));

// Conversion: exactly the rate's population (no deleted, no prospects), the won ones marked.
const won = D.conversion.rows.filter((r) => /^Won\b/.test(r.s)).length;
const lost = D.conversion.rows.filter((r) => /^Lost\b/.test(r.s)).length;
ok('Conversion list = the rate\'s own jobs: 2 won (W1, W2) and 1 lost (L1); deleted and prospect left out', won === m.wonCount && lost === m.lostCount && D.conversion.rows.length === m.wonCount + m.lostCount && won === 2 && lost === 1, JSON.stringify(D.conversion.rows));
ok('Conversion tile caption counts the same jobs ("2 won / 3 decided")', num(tile('conversion'), /(\d+) won/) === won && num(tile('conversion'), /\/ (\d+) decided/) === won + lost, tile('conversion'));
ok('Conversion list says which are converted (each row starts Won or Lost)', D.conversion.rows.every((r) => /^(Won|Lost)\b/.test(r.s)));

// Avg Deal: the caption's deals = the list = the average's set.
ok('Avg Deal list = the deals the average is taken over (W1 only: priced, not deleted, not a prospect)', D.avgdeal.rows.length === 1 && near(sum(D.avgdeal.rows) / D.avgdeal.rows.length, m.avgDealSize) && near(m.avgDealSize, 20000), JSON.stringify(D.avgdeal.rows) + ' avg ' + m.avgDealSize);
ok('Avg Deal tile caption counts the list ("1 closed deal")', num(tile('avgdeal'), /(\d+) closed deals?/) === D.avgdeal.rows.length, tile('avgdeal'));

// Estimates
ok('Estimates list = Estimates tile (count; average = total ÷ count)', D.estimates.rows.length === m.totalEstimates && near(sum(D.estimates.rows) / D.estimates.rows.length, m.avgEstimateValue));

// Knocks: the tile counts every knock; the list holds every knock and marks the appointments.
ok('Knocks list count = D2D Knocks tile', D.knocks.rows.length === m.totalKnocks && m.totalKnocks === 4, String(D.knocks.rows.length));
ok('Knocks list marks the appointments the caption counts', D.knocks.rows.filter((r) => /^Appointment/.test(r.s)).length === m.appointments && m.appointments === num(tile('knocks'), /(\d+) appointments?/) && m.appointments === 2, tile('knocks'));

// Photos: every photo is in the list, on its customer or in a "no customer" row.
const photoN = D.photos.rows.reduce((s, r) => s + (r.n || 0), 0);
ok('Photos list holds every photo the tile counts (on a customer, or not on one)', photoN === m.totalPhotos && m.totalPhotos === 6, photoN + ' vs ' + m.totalPhotos + ' ' + JSON.stringify(D.photos.rows));
ok('Photos caption "N leads documented" = the customers in the list (deleted and unknown leads not counted)', m.leadsWithPhotos === D.photos.rows.filter((r) => !r.none).length && m.leadsWithPhotos === 2 && num(tile('photos'), /(\d+) leads? documented/) === 2, tile('photos'));
ok('a customer with one photo reads "1 photo"', D.photos.rows.some((r) => r.s === '1 photo'), JSON.stringify(D.photos.rows));

// Costs (D3: tax in, voided payout out, credits net).
ok('Total COGS tile = direct costs with tax, credits netted, voided payout left out', near(m.expDirectDollars, (250000 + 15000 + 10000 - 5300 + 3000 + 535) / 100), String(m.expDirectDollars));
ok('COGS list = COGS tile', near(sum(D.cogs.rows), m.expDirectDollars));
ok('Overhead list = Overhead tile', near(sum(D.overhead.rows), m.expOverheadDollars) && near(m.expOverheadDollars, (40000 + 1200 + 800 + 100) / 100));
ok('Spend This Month list = tile (a cost with no date and last year\'s cost left out of both)', near(sum(D.spendmonth.rows), m.expMonthDollars) && near(m.expMonthDollars, m.expTotalDollars - 30 - 12), m.expMonthDollars + ' of ' + m.expTotalDollars);
const abc = m.expSupplierLeaderboard.filter((s) => /abc/i.test(s.supplier));
ok('"ABC Supply", "ABC Supply, LLC" and "abc supply " are one supplier', abc.length === 1 && abc[0].cents === 250000 + 15000 + 10000 - 5300, JSON.stringify(m.expSupplierLeaderboard));
ok('each supplier bar = its list', m.expSupplierLeaderboard.every((s) => D['supplier:' + s.key] && near(sum(D['supplier:' + s.key].rows), s.cents / 100)));
ok('a voided payout is in no list', !Object.keys(D).some((k) => D[k].rows.some((r) => /Crew Cash/.test(r.t))));

// Gross Margin: the caption's jobs = the list's jobs; the list's money gives the tile's margin.
const mJobs = D.margin.rows.reduce((s, r) => s + (r.n || 0), 0);
const mRev = D.margin.rows.reduce((s, r) => s + (r.rev || 0), 0), mCost = D.margin.rows.reduce((s, r) => s + (r.cost || 0), 0);
ok('Gross Margin list jobs = the caption\'s "N of M won jobs costed"', mJobs === m.expCostedJobs && num(tile('margin'), /(\d+) of \d+ won jobs? costed/) === mJobs, tile('margin') + ' list jobs ' + mJobs);
ok('Gross Margin list money gives the tile\'s margin, and the list total is the profit', mRev > 0 && Math.round((mRev - mCost) / mRev * 100) === m.expGrossMargin && near(sum(D.margin.rows), mRev - mCost), JSON.stringify(D.margin.rows) + ' ' + m.expGrossMargin);

// Bars
ok('each stage bar = its list (count)', Object.keys(m.stageMap).every((k) => D['stage:' + k] && D['stage:' + k].rows.length === m.stageMap[k]));
ok('each source bar = its list (count)', Object.keys(m.sourceMap).every((k) => D['source:' + k] && D['source:' + k].rows.length === m.sourceMap[k]));
ok('a lead with no stage is in New, one with no source in Unknown, and deleted leads in no bar', m.stageMap.new === 3 && m.sourceMap.Unknown === 1 && !Object.keys(D).some((k) => /^(stage|source):/.test(k) && D[k].rows.some((r) => /Del Eted|Lee Gone/.test(r.t))));

console.log('\nCOSTS: ANALYTICS = EXPENSES (decision D3)');
{
  // expenses.js groups suppliers in a plain object, so its own list drops a supplier named
  // __proto__ or constructor (reported, not fixed here). Compare on the ledger without those two.
  const LEDGER = EXPENSES.filter((e) => !/^(__proto__|constructor)$/.test(e.supplier || ''));
  const E = makePage();
  run(E, 'expense-config.js');
  run(E, 'expenses.js');
  // The Expenses screen leaves voided rows out when it loads them (fetchExpenses), then totals with aggregate().
  const agg = E.win.Expenses.aggregate(LEDGER.filter((e) => e.deleted !== true));
  const A = makePage();
  run(A, 'analytics-kpi.js', src);
  const am = A.win.AnalyticsKPI._test.computeFullAnalytics({ leads: [], invoices: [], knocks: [], photos: [], estimates: [], expenses: LEDGER });
  ok('total spend matches', near(agg.totalCents / 100, am.expTotalDollars), agg.totalCents + ' vs ' + am.expTotalDollars);
  ok('direct (COGS) matches', near(agg.directCents / 100, am.expDirectDollars), agg.directCents + ' vs ' + am.expDirectDollars);
  ok('overhead matches', near(agg.overheadCents / 100, am.expOverheadDollars), agg.overheadCents + ' vs ' + am.expOverheadDollars);
  const a = agg.suppliers.map((s) => s.supplier + '=' + s.cents).sort().join('|');
  const b = Object.keys(am.drill).filter((k) => /^supplier:/.test(k)).map((k) => am.drill[k].label + '=' + Math.round(sum(am.drill[k].rows) * 100)).sort().join('|');
  ok('the suppliers are grouped the same, with the same names and totals', a === b, a + '  vs  ' + b);
}

// An invoice written without createdBy (a server or script write) names its owner in userId only. Money, which reads
// the company's invoices, counted it; Reports, which reads createdBy, did not (2026-12-29). Fake reads honour the where()s.
async function noCreatorInvoices() {
  const paid = (id, amount, who) => Object.assign({ id, status: 'paid', total: amount, balanceDue: 0, payments: [{ amount, at: new Date().toISOString() }], companyId: 'co-a' }, who);
  const INV = [
    paid('A', 1000, { createdBy: 'u1' }),
    paid('B', 750, { userId: 'u1' }),                       // no creator: mine by userId
    paid('C', 300, { createdBy: 'u2', userId: 'u1' }),      // a teammate made it
    paid('D', 400, { userId: 'u2' }),                       // no creator: a teammate's
    paid('E', 500, { createdBy: 'u1', userId: 'u1' }),      // in both reads, counted once
    paid('F', 600, { userId: 'u1', deleted: true }),
    paid('G', 700, { userId: 'u1', companyId: 'co-b' }),    // another company's
    paid('H', 50, { createdBy: 'u1', companyId: null }),    // an old invoice with no company on it stays counted
  ];
  const load = async (claims, refuse) => {
    const P = makePage();
    const asked = [];
    Object.assign(P.win, {
      _db: {}, _user: { uid: 'u1' }, _userClaims: claims,
      collection: (_d, name) => name, where: (f, op, v) => [f, v], query: (name, ...w) => ({ name, w }),
      getDocs: async (q) => {
        if (q.name !== 'invoices') return { docs: [] };
        asked.push(q.w.map((x) => x[0]).join('+'));
        if (refuse && q.w.some((x) => x[0] === 'companyId')) throw new Error('permission-denied');
        return { docs: INV.filter((r) => q.w.every((x) => r[x[0]] === x[1])).map((r) => ({ id: r.id, data: () => r })) };
      },
    });
    run(P, 'analytics-kpi.js', src);
    const m = P.win.AnalyticsKPI._test.computeFullAnalytics(await P.win.__fetchAllData());
    return { total: m.totalRevenue, count: m.invoiceCount, asked };
  };
  const owner = await load({ role: 'company_admin', companyId: 'co-a' });
  ok('Reports counts a paid invoice with no creator on it for the person it names, once, and no teammate\'s or other company\'s', near(owner.total, 2300) && owner.count === 4, JSON.stringify(owner));
  const rep = await load({ role: 'sales_rep', companyId: 'co-a' });
  ok('a rep never asks for company invoices (the rules refuse them) and sees the same total as before', near(rep.total, 1550) && rep.asked.join() === 'createdBy', JSON.stringify(rep));
  const refused = await load({ role: 'manager', companyId: 'co-a' }, true);
  ok('a refused second read leaves the invoices they made, not $0', near(refused.total, 1550), JSON.stringify(refused));
}

console.log('\nTHE SHEET READS PLAINLY');
win.__setDrill(D);
function open(key) { win.AnalyticsKPI.openDrill(key); return P.mounted[P.mounted.length - 1].innerHTML; }
const supKey = (m.expSupplierLeaderboard.find((s) => /abc/i.test(s.supplier)) || {}).key;
const sup = open('supplier:' + supKey);
ok('a single record shows its exact amount (no K rounding)', /\$2,650(?![\d.])/.test(sup) && /\$100(?![\d.,])/.test(sup), text(sup));
ok('a credit reads -$53, never $-53', /-\$53(?![\d,])/.test(sup) && !/\$-/.test(sup), text(sup));
ok('the sheet total is exact too', /\$2,697(?![\d,])/.test(text(sup)), text(sup));
const ov = open('overhead');
ok('a cost with no description does not start with " · "', !/ak-dr-s">\s*·/.test(ov), ov);
const st = open('stage:estimate_sent_cash');
ok('a stage list is named with words, not the stage key', !/estimate_sent_cash/.test(text(st)), text(st).slice(0, 120));
const conv = open('conversion');
ok('the Conversion sheet says how many were won of those decided', /2 won of 3 decided/.test(text(conv)), text(conv).slice(0, 160));
const kn = open('knocks');
ok('the Knocks sheet counts knocks and appointments', /4 knocks · 2 appointments/.test(text(kn)), text(kn).slice(0, 160));
const ph = open('photos');
ok('the Photos sheet counts photos and customers', /6 photos · 2 customers/.test(text(ph)), text(ph).slice(0, 160));

// Decision D7: the AI Texting and Adjuster Tactics cards open no list yet, so nothing on them may look tappable.
async function d7Cards() {
  const out = {};
  for (const [file, name, data] of [
    ['ai-texting-stats-card.js', 'AiTextingStatsCard', { total: 10, windowDays: 90, acceptRate: 0.5, sent: 5, acted: 8, editRate: 0.2, dismissRate: 0.1, dismissed: 1, avgMinutesToAction: 30, pending: 2, failed: 0 }],
    ['adjuster-tactic-card.js', 'AdjusterTacticCard', { totalCalls: 3, withInsurance: 2, windowDays: 365, byCarrier: [{ name: 'Sample Mutual', calls: 2, adjusterCount: 1, topObjections: [{ text: 'wear and tear', count: 2 }] }] }],
  ]) {
    const C = makePage();
    const host = { innerHTML: '' };
    C.ctx.document.getElementById = (id) => (id === 'analyticsContainer' ? { appendChild() {} } : host);
    C.win._functions = {};
    C.win._httpsCallable = () => () => Promise.resolve({ data });
    run(C, file);
    await C.win[name].render();
    out[name] = host.innerHTML;
  }
  return out;
}

d7Cards().then((cards) => {
  ['AiTextingStatsCard', 'AdjusterTacticCard'].forEach((n) => {
    const h = cards[n] || '';
    ok('D7: the ' + n + ' card shows its figures and nothing on it looks tappable (no button role, no pointer, no list key, no chevron class)',
      h.length > 200 && !/role="button"|tabindex|cursor:\s*pointer|data-ak-|ak-tap|<button|<a\s/i.test(h), h.slice(0, 160));
  });
}, (e) => ok('D7 cards render in the sandbox', false, e && e.message)).then(doorsCard).then((card) => {
  ok('Home\'s Doors Verified card counts doors at addresses typed like "constructor" and "__proto__"', /2 of 3 addresses/.test(card), card);
}, (e) => ok('Home\'s Doors Verified card counts doors at odd addresses', false, e && e.message)).then(noCreatorInvoices, noCreatorInvoices).catch((e) => ok('the invoice with no creator check ran: ' + (e && e.message), false)).then(() => {
  console.log('\n──────────────────────');
  console.log(passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
});
