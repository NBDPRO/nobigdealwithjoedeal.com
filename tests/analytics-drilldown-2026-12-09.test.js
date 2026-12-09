/**
 * tests/analytics-drilldown-2026-12-09.test.js
 *
 * Analytics & Leaderboard (docs/pro/js/analytics-kpi.js): every number tile and
 * the stage / source / supplier bars open a full list of the records behind
 * them, with a button to the page that owns them (Joe, 2026-12-09).
 *
 * The lists are built from the SAME sets the tiles count, so each list's total
 * must equal the number printed on its tile. Runs the REAL file in a vm.
 *
 * Zero deps. Run: node tests/analytics-drilldown-2026-12-09.test.js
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

let src = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/analytics-kpi.js'), 'utf8');
const hook = '  window.AnalyticsKPI = {';
src = src.split(hook).join('  window.__renderDashboardHTML = renderDashboardHTML;\n  window.__setDrill = function (d) { _lastDrill = d; };\n' + hook);
const mounted = [];
const noop = () => ({ style: {}, appendChild() {}, addEventListener() {}, remove() {}, classList: { add() {}, remove() {}, contains() { return false; } }, dataset: {}, querySelector() { return null; } });
const win = { addEventListener() {}, removeEventListener() {}, location: { pathname: '/pro/dashboard' } };
win.window = win;
vm.runInNewContext(src, {
  window: win,
  document: {
    addEventListener() {}, removeEventListener() {}, getElementById() { return null; }, querySelector() { return null; },
    createElement() { return noop(); },
    body: { appendChild(el) { mounted.push(el); } },
    head: noop(), readyState: 'complete',
  },
  console: { log() {}, warn() {}, error() {} },
  setTimeout, clearTimeout, Date, Math, JSON, Object, Set,
}, { filename: 'analytics-kpi.js' });

const now = new Date();
const iso = now.toISOString();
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
const sum = (rows) => rows.reduce((s, r) => s + (r.a || 0), 0);
const D = m.drill;

console.log('EVERY LIST ADDS UP TO ITS TILE');
ok('unpaid list = the Unpaid Invoices tile (paid and draft left out)', Math.abs(sum(D.unpaid.rows) - m.unpaidAmount) < 0.005 && D.unpaid.rows.length === m.unpaidCount, JSON.stringify(D.unpaid.rows));
ok('revenue list = the Total Revenue tile', Math.abs(sum(D.revenue.rows) - m.totalRevenue) < 0.005, String(sum(D.revenue.rows)) + ' vs ' + m.totalRevenue);
ok('pipeline list = the Pipeline Value tile', Math.abs(sum(D.pipeline.rows) - m.pipelineValue) < 0.005 && D.pipeline.rows.length === m.activeLeadCount);
ok('cost lists = the cost tiles', Math.abs(sum(D.cogs.rows) - m.expDirectDollars) < 0.005 && Math.abs(sum(D.overhead.rows) - m.expOverheadDollars) < 0.005 && Math.abs(sum(D.spendmonth.rows) - m.expMonthDollars) < 0.005);
ok('a supplier list = that supplier\'s bar', Math.abs(sum(D['supplier:ABC Supply'].rows) - 2600) < 0.005);
ok('a stage and a source list hold that group\'s leads', D['stage:new'].rows.length === 2 && D['source:referral'].rows.length === 2);
ok('each list names the page that owns it', ['unpaid', 'revenue', 'pipeline', 'cogs', 'estimates'].every((k) => D[k].go && D[k].goLabel));

console.log('\nTAPPABLE, AND THE SHEET OPENS');
const el = { innerHTML: '' };
win.__renderDashboardHTML(el, m);
const tiles = (el.innerHTML.match(/data-ak-drill="[^"]+"/g) || []);
ok('the twelve number tiles plus the bars are tappable', tiles.length >= 12 + 3, String(tiles.length));
ok('tappable things are real buttons for a keyboard (role and tabindex)', (el.innerHTML.match(/data-ak-drill="[^"]+" role="button" tabindex="0"/g) || []).length >= 12);
win.__setDrill(D);
win.AnalyticsKPI.openDrill('unpaid');
const sheet = mounted[mounted.length - 1];
ok('opening a tile mounts a dialog with the customers and the button', !!sheet && /Unpaid invoices/.test(sheet.innerHTML) && /Ann Ames/.test(sheet.innerHTML) && /data-ak-target="money"/.test(sheet.innerHTML), sheet && sheet.innerHTML.slice(0, 200));
ok('a paid invoice is not on the unpaid sheet', !!sheet && !/Done Deal/.test(sheet.innerHTML));

win.AnalyticsKPI.openDrillData('rep:u1', { title: 'Sam · won jobs', go: 'crm', goLabel: 'Open CRM', rows: [{ t: 'Zed Zane', s: '1 Main St', a: 5000 }] });
const repSheet = mounted[mounted.length - 1];
ok('a Leaderboard rep opens the same sheet with that rep\'s won jobs', !!repSheet && /Sam/.test(repSheet.innerHTML) && /Zed Zane/.test(repSheet.innerHTML) && /data-ak-target="crm"/.test(repSheet.innerHTML));

ok('a stage list carries its stage so the CRM opens filtered', D['stage:new'] ? D['stage:new'].stage === 'new' : Object.keys(D).some((k) => /^stage:/.test(k) && D[k].stage === k.slice(6)));

console.log('\n──────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
