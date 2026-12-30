/**
 * tests/money-display-consumers.test.js — leaderboard + customer-tab money
 * display agree with the Money dashboard's cash basis.
 *
 * Both files are browser modules (Firebase CDN imports / window globals), so
 * these are source-contract guards per house style:
 *
 * 1. leaderboard.js — period revenue must sum payment entries by their own
 *    date (paymentsOf, incl. the transition-reconciliation synthetic), NOT
 *    gate on status==='paid' && isInPeriod(paidAt). The old gate hid every
 *    open-job deposit from the period, then dumped the FULL total into the
 *    payoff period — disagreeing with Money/Analytics Collected.
 *
 * 2. customer-tasks-ui.js loadInvoices — pipeline invoices carry `total`
 *    (never `amount`), and paid cash = the payment lines net of reversals
 *    (2026-11-16; it was total − balanceDue). The old code read
 *    inv.amount (always undefined → $0.00 rows) and counted cash only at
 *    status==='paid' (deposits invisible in Total Paid).
 *
 * Zero deps. Run: node tests/money-display-consumers.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const LB = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/pages/leaderboard.js'), 'utf8');
const CT = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/customer-tasks-ui.js'), 'utf8');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name); }
}

console.log('MONEY DISPLAY CONSUMERS — leaderboard + customer tab');

// ── leaderboard.js ──
ok('leaderboard defines paymentsOf (ledger + legacy lump + reconciliation)',
  /function paymentsOf\(inv\)/.test(LB)
  && /remainderCents/.test(LB)
  && /synthetic: true/.test(LB));

ok('leaderboard revenue sums payments in-period (per payment date)',
  /paymentsOf\(inv\)\.forEach/.test(LB)
  && /isInPeriod\(p\.at\)/.test(LB));

ok('leaderboard revenue no longer computed from status===paid invoice totals',
  !/paidInvoices\.reduce\([^)]*inv\.total/.test(LB));

// Reversed 2026-09-28 (Jo: "Revenue is always collected only"): $0 collected
// reads $0 — never a won-jobValue stand-in labelled revenue.
ok('leaderboard has NO jobValue fallback when no invoice cash',
  !/totalRevenue > 0 \? totalRevenue : wonLeads\.reduce/.test(LB) && /const revenueFallback = totalRevenue;/.test(LB));

// ── customer-tasks-ui.js loadInvoices ──
ok('customer tab reads inv.total (amount only as legacy fallback)',
  /inv\.total != null \? inv\.total : inv\.amount/.test(CT));

// Changed 2026-11-16: total − balanceDue capped an overpayment at the total and ignored reversals; paid cash is now the
// payment lines net of reversals and refunds (paidCentsOf), behaviour-tested in invoice-card-void-2026-11-16.test.js.
ok('customer tab paid cash = payment lines net of reversals (not status gate)',
  /paidCash = paidCentsOf\(inv\) \/ 100/.test(CT)
  && /totalPaid \+= paidCash/.test(CT));

ok('customer tab old inv.amount-only read is gone',
  !/parseFloat\(inv\.amount \|\| 0\)/.test(CT));

ok('customer tab no longer gates Total Paid on status===paid',
  !/if \(isPaid\) totalPaid/.test(CT));

// ── leaderboard.js: a deleted invoice is not revenue (2026-12-28) ──
// The page's own load and its own math, run on a fake read of three invoices.
async function leaderboardSkipsDeleted() {
  const grab = (name) => {
    const m = new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm').exec(LB);
    return m ? m[0] : '';
  };
  const at = new Date().toISOString();
  const rows = [
    { id: 'I1', status: 'paid', total: 3000, balanceDue: 0, paidAt: at, payments: [{ amount: 3000, at }] },
    { id: 'I2', status: 'partial', total: 4000, balanceDue: 1500, payments: [{ amount: 2500, at }] },
    { id: 'I3', status: 'paid', total: 2000, balanceDue: 0, paidAt: at, payments: [{ amount: 2000, at }], deleted: true },
  ];
  const snap = (list) => ({ docs: list.map((r) => ({ id: r.id, data: () => r, ref: {} })) });
  const ctx = vm.createContext({
    window: {}, console: { log() {}, warn() {}, error() {} },
    db: {}, currentUser: { uid: 'u1' }, currentPeriod: 'month', WON_STAGES: [],
    rawData: { leads: [], knocks: [], invoices: [], jobsByLead: {} },
    collection: (_db, c) => c, collectionGroup: (_db, c) => c, where: () => null, query: (c) => c,
    getDocs: async (c) => snap(c === 'invoices' ? rows : []),
  });
  vm.runInContext(['toDate', 'periodStart', 'isInPeriod', 'noCreatorInvoices', 'loadRaw', 'reopenedOf', 'paymentsOnlyOf', 'refundsOf', 'paymentsOf',
    'jobRecords', 'salesInPeriod', 'saleDate', 'computeMetrics'].map(grab).join('\n'), ctx);
  await vm.runInContext('loadRaw()', ctx);
  const m = vm.runInContext('computeMetrics()', ctx);
  ok('leaderboard revenue leaves a deleted invoice out ($5,500 of $7,500), and so does its paid count (got ' + m.totalRevenue + ' / ' + m.paidInvoices.length + ')',
    m.totalRevenue === 5500 && m.paidInvoices.length === 1);
}

// An invoice with no createdBy names its owner in userId only: the page counts it for that person (2026-12-29).
// The fake reads honour the where()s.
async function leaderboardCountsNoCreator() {
  const grab = (name) => {
    const m = new RegExp('^(?:async )?function ' + name + '\\([\\s\\S]*?^}', 'm').exec(LB);
    return m ? m[0] : '';
  };
  const at = new Date().toISOString();
  const paid = (id, amount, who) => Object.assign({ id, status: 'paid', total: amount, balanceDue: 0, paidAt: at, payments: [{ amount, at }], companyId: 'co-a' }, who);
  const rows = [
    paid('A', 1000, { createdBy: 'u1' }), paid('B', 750, { userId: 'u1' }), paid('C', 300, { createdBy: 'u2', userId: 'u1' }),
    paid('D', 400, { userId: 'u2' }), paid('E', 500, { createdBy: 'u1', userId: 'u1' }), paid('F', 600, { userId: 'u1', deleted: true }),
    paid('G', 700, { userId: 'u1', companyId: 'co-b' }),
  ];
  const load = async (claims, refuse) => {
    const asked = [];
    const ctx = vm.createContext({
      window: {}, console: { log() {}, warn() {}, error() {} },
      db: {}, currentUser: { uid: 'u1', getIdTokenResult: async () => ({ claims }) }, currentPeriod: 'month', WON_STAGES: [],
      rawData: { leads: [], knocks: [], invoices: [], jobsByLead: {} },
      collection: (_db, c) => c, collectionGroup: (_db, c) => 'group:' + c, where: (f, op, v) => [f, v], query: (name, ...w) => ({ name, w }),
      getDocs: async (q) => {
        if (q.name !== 'invoices') return { docs: [] };
        asked.push(q.w.map((x) => x[0]).join('+'));
        if (refuse && q.w.some((x) => x[0] === 'companyId')) throw new Error('permission-denied');
        return { docs: rows.filter((r) => q.w.every((x) => r[x[0]] === x[1])).map((r) => ({ id: r.id, data: () => r, ref: {} })) };
      },
    });
    vm.runInContext(['toDate', 'periodStart', 'isInPeriod', 'noCreatorInvoices', 'loadRaw', 'reopenedOf', 'paymentsOnlyOf', 'refundsOf', 'paymentsOf',
      'jobRecords', 'salesInPeriod', 'saleDate', 'computeMetrics'].map(grab).join('\n'), ctx);
    await vm.runInContext('loadRaw()', ctx);
    return { total: vm.runInContext('computeMetrics()', ctx).totalRevenue, asked };
  };
  const owner = await load({ role: 'company_admin', companyId: 'co-a' });
  ok('leaderboard revenue counts a paid invoice with no creator for the person it names, and no teammate\'s or other company\'s (got ' + owner.total + ')', owner.total === 2250);
  const rep = await load({ role: 'sales_rep', companyId: 'co-a' });
  ok('a rep\'s leaderboard never asks for company invoices and keeps its total (got ' + rep.total + ', ' + rep.asked + ')', rep.total === 1500 && rep.asked.join() === 'createdBy');
  const refused = await load({ role: 'manager', companyId: 'co-a' }, true);
  ok('a refused second read leaves the leaderboard the invoices they made (got ' + refused.total + ')', refused.total === 1500);
}

leaderboardSkipsDeleted().catch((e) => ok('leaderboard deleted-invoice check ran: ' + e.message, false))
  .then(leaderboardCountsNoCreator).catch((e) => ok('leaderboard no-creator check ran: ' + e.message, false)).then(() => {
console.log('\n──────────────────────────────────────────────────');
console.log(`${passed} passed, ${failed} failed`);
if (failed) {
  console.log('\nFailures:');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
});
