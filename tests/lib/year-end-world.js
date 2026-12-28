/**
 * tests/lib/year-end-world.js: one made-up roofing company and a year of made-up money, for the CPA year-end
 * package (cpa-year-end-package-2026-12-27 and its -ui- twin) and for the sample spreadsheet.
 * Every company, customer, payee and amount is invented. Nothing here is real data.
 *
 *   node tests/lib/year-end-world.js sample.xlsx      writes the sample spreadsheet
 */
'use strict';
const OWNER = 'owner-1', YEAR = 2026, NOW = Date.UTC(2026, 11, 27, 22);
const at = (ymd) => new Date(ymd + 'T17:00:00Z');                       // midday Eastern
const own = { companyId: OWNER, userId: OWNER };

const LEADS = [
  ['pat', 'Pat', 'Example', 'closed'], ['sam', 'Sam', 'Sample', 'install_complete'], ['ana', 'Ana', 'Placeholder', 'closed'],
  ['lee', 'Lee', 'Testcase', 'final_payment'], ['kit', 'Kit', 'Madeup', 'install_in_progress'], ['ray', 'Ray', 'Invented', 'contract_signed'],
  ['old', 'Olive', 'Lastyear', 'closed'],
].map(([id, firstName, lastName, stage]) => Object.assign({ id, firstName, lastName, stage, address: '1 Example Street', phone: '555-010-0100', email: id + '@example.com' }, own));

const inv = (id, leadId, total, balanceDue, payments, o) => Object.assign({ id, leadId, total, balanceDue, invoiceNumber: 'EX-' + id, status: balanceDue ? 'partial' : 'paid', companyId: OWNER, createdBy: OWNER, payments: payments.map(([amount, day]) => ({ amount, at: at(day) })) }, o);
const INVOICES = [
  inv('101', 'pat', 14200, 0, [[7100, '2026-03-02'], [7100, '2026-03-20']]),
  inv('102', 'sam', 9850, 0, [[4925, '2026-05-04'], [4925, '2026-05-22']]),
  inv('103', 'ana', 1850, 0, [[1850, '2026-06-11']]),
  inv('104', 'lee', 11600, 0, [[5800, '2026-08-03'], [5800, '2026-08-27']], { refunds: [{ amount: 250, at: at('2026-09-04'), status: 'succeeded' }] }),
  inv('105', 'kit', 12400, 6200, [[6200, '2026-12-08']]),
  inv('106', 'old', 8000, 0, [[4000, '2025-12-15'], [4000, '2026-01-09']]),
  inv('107', '', 300, 0, [[300, '2026-10-02']], { customerName: 'Walk in' }),
  { id: '108', leadId: 'ray', total: 900, balanceDue: 0, status: 'paid', companyId: OWNER, createdBy: OWNER },   // paid, and nobody wrote down when
  { id: '109', leadId: 'ray', total: 5000, balanceDue: 5000, status: 'draft', companyId: OWNER, createdBy: OWNER },
];

let n = 0;
const cost = (day, supplier, category, dollars, o) => {
  const direct = ['materials', 'subcontractor', 'direct_labor', 'equipment_dumpster', 'permits_fees', 'disposal', 'other_direct', 'lead_acquisition'].includes(category);
  return Object.assign({ id: 'c' + String(++n).padStart(3, '0'), date: at(day), supplier, category, costType: direct ? 'direct' : 'overhead', amountCents: Math.round(dollars * 100), taxCents: 0, leadId: null, paidFrom: 'business_debit_card', receiptUrl: 'https://example.com/r', source: 'manual' }, own, o);
};
const EXPENSES = [
  // jobs
  cost('2026-01-06', 'Sample Roofing Supply', 'materials', 640.25, { leadId: 'old', taxCents: 3842 }),
  cost('2026-03-05', 'Sample Roofing Supply', 'materials', 4120.4, { leadId: 'pat', taxCents: 26783 }),
  cost('2026-03-12', 'Example Crew LLC', 'subcontractor', 2850, { leadId: 'pat', paidFrom: 'check', paymentMethod: 'check' }),
  cost('2026-03-13', 'Sample Dumpsters', 'equipment_dumpster', 385, { leadId: 'pat' }),
  cost('2026-03-16', 'Sample Roofing Supply', 'materials', 212.6, { leadId: 'pat', entryType: 'credit', taxCents: 1382 }),
  cost('2026-03-18', 'Sampletown Permits', 'permits_fees', 90, { leadId: 'pat' }),
  cost('2026-05-06', 'Sample Roofing Supply', 'materials', 2985.1, { leadId: 'sam', taxCents: 19403 }),
  cost('2026-05-14', 'Example Crew', 'subcontractor', 1900, { leadId: 'sam', paidFrom: 'cash', paymentMethod: 'cash' }),
  cost('2026-05-15', 'Sample Dump Site', 'disposal', 142, { leadId: 'sam', paidFrom: 'cash' }),
  cost('2026-06-09', 'Made Up Drywall', 'subcontractor', 700, { leadId: 'ana', paidFrom: '', paymentMethod: '', receiptUrl: '' }),
  cost('2026-06-09', 'Sample Hardware', 'materials', 118.42, { leadId: 'ana', taxCents: 770, paidFrom: 'personal_card' }),
  cost('2026-08-05', 'Sample Roofing Supply', 'materials', 3610.9, { leadId: 'lee', taxCents: 23471 }),                   // no crew cost on this job
  cost('2026-10-14', 'Sample Lead Service', 'lead_acquisition', 46, { leadId: 'kit', paidFrom: 'business_credit_card' }),
  cost('2026-12-10', 'Sample Roofing Supply', 'materials', 3890.75, { leadId: 'kit', taxCents: 25290 }),
  cost('2026-12-14', 'Example Crew LLC', 'subcontractor', 1300, { leadId: 'kit', paidFrom: 'business_credit_card' }),
  cost('2026-12-15', 'Placeholder Gutters', 'subcontractor', 2400, { leadId: 'kit', paidFrom: 'check', paymentMethod: 'zelle' }),
  cost('2026-10-20', 'Robin Pretend', 'direct_labor', 400, { leadId: 'kit', paidFrom: 'cash' }),
  // not tied to anything yet
  cost('2026-04-11', 'Sample Hardware', 'materials', 57.91, { taxCents: 376, paidFrom: 'personal_card' }),
  cost('2026-09-02', 'Cash withdrawal (payee unknown)', 'subcontractor', 300, { paidFrom: 'atm', receiptUrl: '' }),
  cost('2026-09-18', 'Sample Marketplace', '', 74.5, { paidFrom: 'other', receiptUrl: '' }),
  // overhead
  ...['01', '02', '03', '04', '05', '06', '08', '09', '10', '11', '12'].flatMap((m) => [
    cost('2026-' + m + '-05', 'Sample Software Co', 'software', 49, { paidFrom: 'business_credit_card' }),
    cost('2026-' + m + '-12', 'Sample Phone Co', 'phone_internet', 85.5, { paidFrom: 'business_credit_card' }),
  ]),
  cost('2026-02-01', 'Sample Insurance Group', 'insurance', 1240, { paidFrom: 'check' }),
  cost('2026-04-20', 'Sample Print Shop', 'marketing', 260, { taxCents: 1690 }),
  cost('2026-05-28', 'Sample Fuel Stop', 'vehicle_fuel', 61.4),
  cost('2026-09-25', 'Sample Fuel Stop', 'vehicle_fuel', 58.15, { receiptUrl: '' }),
  cost('2026-06-22', 'Sample Tools', 'tools_small_equipment', 349, { taxCents: 2269 }),
  cost('2026-11-03', 'Sample Law Office', 'professional_admin', 150, { paidFrom: 'business_credit_card' }),
  cost('2026-11-19', 'Sample Office Store', 'office_supplies', 63.27, { taxCents: 411 }),
  cost('2026-10-30', '', 'mileage', 87, { miles: 120, paidFrom: 'other' }),
  // never in the totals: an estimate, a voided row, another year
  cost('2026-12-20', 'Example Crew', 'subcontractor', 1500, { leadId: 'kit', estimated: true }),
  cost('2026-07-07', 'Sample Roofing Supply', 'materials', 999, { leadId: 'pat', deleted: true }),
  cost('2025-12-18', 'Sample Roofing Supply', 'materials', 2210, { leadId: 'old', taxCents: 14365 }),
  cost('2025-12-20', 'Example Crew LLC', 'subcontractor', 1700, { leadId: 'old', paidFrom: 'check' }),
];
const SUBS = [
  { id: 's1', name: 'Example Crew', legalName: 'Example Crew LLC', entityType: 'LLC', w9Status: 'on_file' },
  { id: 's2', name: 'Placeholder Gutters', w9Status: 'requested' },
];
const SUPPLIERS = [Object.assign({ id: 'v1', displayName: 'Sample Roofing Supply', taxClassification: 'c_corp', w9Status: 'not_requested' }, own)];

const charge = (day, dollars, fee, o) => Object.assign({ companyId: OWNER, userId: OWNER, kind: 'charge', status: 'succeeded', amountCents: dollars * 100, feeCents: fee, netCents: fee == null ? null : dollars * 100 - fee, atMs: at(day).getTime() }, o);
const STRIPE = [
  charge('2026-03-02', 7100, 20620), charge('2026-05-22', 4925, 500, { method: 'us_bank_account' }), charge('2026-08-03', 5800, 16850), charge('2026-10-02', 300, 900, { needsReview: true }),
  charge('2026-12-08', 6200, null), charge('2026-06-02', 80, 0, { status: 'failed', amountCents: 0 }),
  { companyId: OWNER, kind: 'refund', status: 'succeeded', amountCents: -25000, atMs: at('2026-09-04').getTime() },
  { companyId: OWNER, kind: 'payout', status: 'paid', amountCents: 689380, atMs: at('2026-03-04').getTime() },
  { companyId: OWNER, kind: 'payout', status: 'paid', amountCents: 1055150, atMs: at('2026-08-06').getTime() },
  { companyId: OWNER, kind: 'platform_subscription', status: 'succeeded', amountCents: 9900, atMs: at('2026-05-01').getTime() },
];
const IMPORTS = [{ companyId: OWNER, batchId: 'b1', fileName: 'sample-costs.csv', status: 'done', count: 12, netCents: 148020, createdAt: at('2026-11-02') }];
const SPEND = { months: { '2026-04': { yelp: 31000 }, '2026-10': { thumbtack: 24000 } } };

/** Puts the made-up year into the in-memory Firestore, under any company id. */
function seed(db, companyId, o) {
  const id = companyId || OWNER, pre = id === OWNER ? '' : id + '-', put = (p, d) => db.store.set(p, d);
  const mine = (x) => { const d = Object.assign({}, x); ['companyId', 'userId', 'createdBy'].forEach((k) => { if (d[k]) d[k] = id; }); if (d.leadId) d.leadId = pre + d.leadId; delete d.id; return d; };
  LEADS.forEach((x) => put('leads/' + pre + x.id, mine(x)));
  INVOICES.forEach((x) => put('invoices/' + pre + x.id, mine(x)));
  EXPENSES.forEach((x) => put('expenses/' + pre + x.id, mine(x)));
  SUBS.forEach((x) => put('companies/' + id + '/subs/' + x.id, mine(x)));
  SUPPLIERS.forEach((x) => put('suppliers/' + pre + x.id, mine(x)));
  STRIPE.forEach((x, i) => put('stripeLedger/' + pre + 'st' + i, mine(x)));
  IMPORTS.forEach((x) => put('expenseImports/' + id + '_' + x.batchId, mine(x)));
  put('companies/' + id + '/owner_numbers/lead_spend', SPEND);
  put('companies/' + id, Object.assign({ name: 'Sample Roofing Co', ownerId: id }, o));
  put('companyProfile/' + id, { brand: { displayName: 'Sample Roofing Co', legalName: 'Sample Roofing Co LLC' }, timezone: 'America/New_York' });
}

/** functions/year-end-package.js with Firebase stood in for. W: { db, flags, logs, limits, disabled } */
function loadServer(W) {
  const Module = require('module'), real = Module._load, { HttpsError } = require('./expense-import-world.js');
  Module._load = function (id) {
    if (id === 'firebase-functions/v2/https') return { onCall: (o, h) => Object.assign(h, { opts: o }), HttpsError };
    if (id === 'firebase-functions/v2') { const f = (m, d) => W.logs.push(m + ' ' + JSON.stringify(d)); return { logger: { info: f, warn: f, error: f } }; }
    if (id === 'firebase-functions/logger') return { info() {}, warn() {}, error() {} };
    if (id === 'firebase-admin/firestore') return { getFirestore: () => W.db, FieldValue: {}, Timestamp: {} };
    if (id === 'firebase-admin/auth') return { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: (W.disabled || []).includes(uid) }) }) };
    if (id === './shared') return { callableRateLimit: async (r, name) => { (W.limits = W.limits || []).push(name); }, assertNotViewer: (c) => { if (c.role === 'viewer') throw new HttpsError('permission-denied', 'view only'); } };
    if (id === './doc-evidence') return { flagForUid: async (d, u, o) => W.flags[o.flag] === true };
    return real.apply(this, arguments);
  };
  return require('../../functions/year-end-package.js'); // the stand-ins stay: the server loads some modules on the first call
}

module.exports = { OWNER, YEAR, NOW, LEADS, INVOICES, EXPENSES, SUBS, SUPPLIERS, STRIPE, SPEND, IMPORTS, at, seed, loadServer };

if (require.main === module) {
  const db = require('./expense-import-world.js').fakeDb(), W = { db, flags: {}, logs: [] };
  seed(db);
  loadServer(W)._test.make({ db, companyId: OWNER, year: YEAR, nowMs: NOW }).then((r) => {
    require('fs').writeFileSync(process.argv[2], Buffer.from(r.base64, 'base64'));
    console.log(r.filename + ' ' + JSON.stringify(r.summary, null, 1));
  });
}
