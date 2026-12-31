#!/usr/bin/env node
/*
 * expense-edit-zero-spend-2026-12-28.test.js (J-094)
 *
 *   A. Edit on a saved cost (docs/pro/js/expense-edit.js): what it writes, what it keeps, what it refuses
 *   B. an edited cost is still found by the CSV import, in the browser's rules and in the server's save
 *   C. the expense list reaches every loaded cost (expenses.js filterExpenses)
 *   D. an amount of 0 in the lead spend CSV sets that month to $0 (numbers-logic.js)
 *
 * The screens themselves are walked in expense-edit-ui-2026-12-28.test.js (needs a browser).
 * Every customer, payee and amount is made up. Run: node tests/expense-edit-zero-spend-2026-12-28.test.js
 */
'use strict';
const { read, loadInVm, suite } = require('./lib/src-kit');
const World = require('./lib/expense-import-world.js');
const { ok, section, done } = suite('Edit an expense, find any expense, a $0 spend month');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const LEADS = [
  { id: 'lead-1', customerId: 'NBD-0101', firstName: 'Pat', lastName: 'Example', activeJobId: 'job-1', jobValue: 10000 },
  { id: 'lead-2', customerId: 'NBD-0102', name: 'Sam Sample', activeJobId: 'job-2', jobValue: 10000 },
];
const w = loadInVm(['docs/pro/js/expense-config.js', 'docs/pro/js/profit-tracker.js', 'docs/pro/js/expenses.js', 'docs/pro/js/expense-edit.js', 'docs/pro/js/numbers-logic.js'],
  { _leads: LEADS, _user: { uid: 'owner-1' }, _userClaims: {}, document: { addEventListener() {}, querySelector: () => null, getElementById: () => null }, addEventListener() {}, setTimeout, Intl }, {});
const C = w.ExpenseConfig, X = w.Expenses, E = w.NBDExpenseEdit, N = w.NBDNumbers;
const day = (s) => new Date(s + 'T00:00:00');
const row = (o) => Object.assign({ id: 'e1', userId: 'owner-1', companyId: 'owner-1', leadId: null, jobId: null, category: 'materials', costType: 'direct', supplier: 'Sample Hardware',
  amountCents: 11000, taxCents: 0, date: day('2026-03-10'), paidFrom: 'business_debit_card', note: '', source: 'manual' }, o);
// The form exactly as it opens, then what a person types over it.
function typed(r, o) {
  const f = E.read(r);
  return Object.assign({ amount: (f.amountCents / 100).toFixed(2), tax: f.taxCents ? (f.taxCents / 100).toFixed(2) : '', date: f.date, category: f.category, supplier: f.supplier, paidFrom: f.paidFrom, job: f.job, note: f.note, miles: f.miles, why: '' }, o);
}
const ctx = { by: 'owner-1', nowMs: 1000, jobName: (id) => (LEADS.find((l) => l.id === id) || {}).name || 'Pat Example', jobIdFor: (id) => (LEADS.find((l) => l.id === id) || {}).activeJobId || null };
const edit = (r, o) => E.buildPatch(r, typed(r, o), ctx);
const after = (r, o) => Object.assign({}, r, edit(r, o).patch);

section('A. What an edit writes');
{
  const r = row({ externalRef: 'T-1', source: 'import', importBatchId: 'b1', receiptStoragePath: 'receipts/x' }), p = edit(r, { amount: '$1,234.50', tax: '' });
  ok('a mistyped amount is refused, not guessed', !!edit(r, { amount: '12o' }).error && !!edit(r, { amount: '1.005' }).error && !p.error && p.patch.amountCents === 123450);
  const q = edit(r, { amount: '120.00', tax: '8.40', why: 'Receipt says 128.40' });
  const cut = row({ splitId: 'sp_1', splitCents: 50000 });
  ok('one part of a payment over several jobs: its amount, day and name stay, its note can change', !!edit(cut, { amount: '5' }).error && !!edit(cut, { date: '2026-03-11' }).error && !!edit(cut, { supplier: 'Other' }).error && !!edit(cut, { note: 'x' }).patch);
  ok('amount and tax are corrected in cents', q.patch.amountCents === 12000 && q.patch.taxCents === 840);
  const h = q.patch.editLog;
  ok('one history entry: who, when, why, and every old and new value', h.length === 1 && h[0].by === 'owner-1' && h[0].at === 1000 && h[0].what === 'edit' && h[0].note === 'Receipt says 128.40' &&
    same(h[0].changes, [{ field: 'Amount', from: '$110.00', to: '$120.00' }, { field: 'Sales tax', from: '$0.00', to: '$8.40' }]), h);
  ok('only what changed is written; the bank reference, receipt, import and job are left alone', same(Object.keys(q.patch).sort(), ['amountCents', 'editLog', 'firstSaved', 'taxCents']), Object.keys(q.patch));
  ok('nothing typed: nothing to save', edit(r, {}).same === true);
  const twice = edit(Object.assign({}, r, q.patch), { amount: '130.00' });
  ok('a second edit adds to the history and keeps the values it was FIRST saved with', twice.patch.editLog.length === 2 && !('firstSaved' in twice.patch) && q.patch.firstSaved.amountCents === 11000, twice.patch);
  const long = edit(row({ editLog: Array.from({ length: 25 }, (_, i) => ({ at: i, what: 'edit' })) }), { note: 'x' }).patch.editLog;
  ok("the history stays inside the rules' 25 entries, newest kept", long.length === 25 && long[24].at === 1000 && long[0].at === 1);
  ok('$0 and too much are refused', /greater than \$0/.test(edit(r, { amount: '0' }).error) && /too large/.test(edit(r, { amount: '10000000' }).error));
  ok('a date that is not a day is refused', !!edit(r, { date: '' }).error && !!edit(r, { date: '2026-02-31' }).error);
  ok('it never writes the fields the rules freeze, nor un-voids a row', ['userId', 'companyId', 'createdAt', 'createdBy', 'entryType', 'relatedExpenseId', 'deleted'].every((k) => !(k in edit(row({ entryType: 'credit', relatedExpenseId: 'z' }), { amount: '5', job: 'lead-1', category: 'disposal', supplier: 'A', note: 'n', date: '2026-04-01' }).patch)));
}
{
  const r = row({});
  let p = edit(r, { job: 'lead-1' }).patch;
  ok('a job is linked with the job on that card, and counts as a job cost', p.leadId === 'lead-1' && p.jobId === 'job-1' && !('costType' in p));
  p = edit(row({ leadId: 'lead-1', jobId: 'old-job' }), { note: 'x' }).patch;
  ok('fixing a note does not move the cost to the customer’s newest job', !('jobId' in p) && !('leadId' in p));
  p = edit(row({ leadId: 'lead-1', jobId: 'job-1' }), { job: E.OVERHEAD }).patch;
  ok('job to overhead: no job, costType overhead, the sorter’s word for it', p.leadId === null && p.jobId === null && p.costType === 'overhead' && p.reviewState === 'overhead');
  p = edit(row({ costType: 'overhead', reviewState: 'overhead' }), { job: 'lead-2' }).patch;
  ok('overhead to a job: it becomes a job cost again', p.costType === 'direct' && p.leadId === 'lead-2' && p.reviewState === 'assigned');
  const forced = row({ costType: 'overhead', reviewState: 'overhead' });
  ok('materials booked as overhead stay overhead when the amount is fixed', !('costType' in edit(forced, { amount: '5' }).patch) && E.read(forced).job === E.OVERHEAD);
  p = edit(r, { category: 'software' }).patch;
  ok('category to software: overhead', p.category === 'software' && p.costType === 'overhead');
  ok('a fee sorted by the job auditor loses the old label with the old category', edit(row({ auditKind: 'sub', category: 'subcontractor' }), { category: 'materials' }).patch.auditKind === null);
  p = edit(row({ source: 'sub_payments', category: 'subcontractor', subId: 's1', supplier: 'Crew A', notJobCost: false, leadId: 'lead-1' }), { supplier: 'Crew B', job: E.OVERHEAD }).patch;
  ok('a sub payment: a new payee is untied from the old sub, and overhead is said its own way', p.subId === null && p.notJobCost === true);
}
{
  const m = row({ category: 'mileage', costType: 'overhead', miles: 10, mileageRateCents: 72.5, amountCents: 725 });
  const p = edit(m, { miles: '20' }).patch;
  ok('mileage: the miles are corrected and the amount follows', p.miles === 20 && p.amountCents === 1450);
  ok('mileage: a note fix leaves the amount alone; nothing else can become mileage', same(Object.keys(edit(m, { note: 'x' }).patch).sort(), ['editLog', 'note']) && !!edit(row({}), { category: 'mileage' }).error);
}

section('A. Totals follow the edit');
{
  const list = [row({ id: 'a', leadId: 'lead-1' }), row({ id: 'b', leadId: 'lead-2', amountCents: 5000 }), row({ id: 'c', category: 'software', costType: 'overhead', amountCents: 3000 })];
  const fixed = list.map((r) => (r.id === 'a' ? after(r, { amount: '120.00', tax: '8.40', job: 'lead-2' }) : r));
  const t0 = X.aggregate(list), t1 = X.aggregate(fixed), pl = (id, l) => w.ProfitTracker.computeJobPLWithExpenses(LEADS.find((x) => x.id === id), l.filter((e) => e.leadId === id));
  ok('spend goes up by the difference, tax included, overhead does not move', t1.totalCents - t0.totalCents === 1840 && t1.overheadCents === t0.overheadCents && t1.directCents === 17840);
  const cost = (id, l) => { const x = pl(id, l); return Math.round(x.totalCosts != null ? x.totalCosts * 100 : (x.materialCost + (x.laborCost || 0) + (x.miscCost || 0)) * 100); };
  ok('job profit: the cost leaves one job and lands on the other', cost('lead-1', list) === 11000 && cost('lead-1', fixed) === 0 && cost('lead-2', fixed) === 17840, [cost('lead-1', list), cost('lead-1', fixed), cost('lead-2', fixed)]);
}

section('B. The import still knows an edited cost');
ok('the two copies of the import rules are the same file', read('docs/pro/js/expense-import-logic.js') === read('functions/expense-import-logic.js'));
const L = require('../functions/expense-import-logic.js');
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cfg = { paidFromKey: C.paidFromKey, entryTypeKey: C.entryTypeKey, categoryKey: (v) => { const h = words(v) && C.CATEGORIES.find((c) => words(c.key) === words(v) || words(c.label) === words(v)); return h ? h.key : ''; } };
const HEAD = 'job,vendor,date,amount,category,paidFrom,externalRef\n';
const ymd = (v) => { const d = v && v.toDate ? v.toDate() : new Date(v); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const check = (csv, saved) => L.classify(L.parse(HEAD + csv, cfg).rows, { leads: LEADS.map((l) => L.leadRow(l.id, l, () => '')), ledger: saved.map((e) => L.ledgerRow(e.id, e, ymd)), creditsOn: true, confirm: {} });
{
  const line = 'Pat Example,Sample Hardware,2026-03-10,110.00,materials,business_debit_card,';
  const r = row({ leadId: 'lead-1' }), e = after(r, { amount: '120.00', tax: '8.40', supplier: 'Sample Tool Barn', date: '2026-07-01' });
  ok('control: before the edit the same line is a duplicate', check(line, [r])[0].status === 'duplicate');
  let o = check(line, [e])[0];
  ok('after amount, payee and day all changed, the old line is still a duplicate, and it says why', o.status === 'duplicate' && /corrected since/.test(o.reasons[0]), o);
  ok('the corrected line is a duplicate too', check('Pat Example,Sample Tool Barn,2026-07-01,128.40,materials,business_debit_card,', [e])[0].status === 'duplicate');
  const two = check(line + '\nPat Example,Sample Tool Barn,2026-07-01,128.40,materials,business_debit_card,', [e]);
  ok('one saved cost answers for one line, not two', two.filter((x) => x.status === 'duplicate').length === 1 && two[1].status === 'ready', two.map((x) => x.status));
  ok('a different cost is not swallowed', check('Pat Example,Sample Hardware,2026-03-10,111.00,materials,business_debit_card,', [e])[0].status === 'ready');
  const ref = after(row({ id: 'r', source: 'import', externalRef: 'BANK-9', leadId: 'lead-1' }), { amount: '1.00', supplier: 'Else', date: '2026-01-01' });
  o = check(line + 'BANK-9', [ref])[0];
  ok('a bank reference still ends it: already imported, no yes can add it', o.status === 'duplicate' && o.final === true);
  ok('a voided cost stays out of it', check(line, [Object.assign({}, e, { deleted: true })])[0].status === 'ready');
  X._setData([e]);
  ok('the Log Expense form and the older import warn on the old values too', !!X.findDuplicate('Sample Hardware', 11000, '2026-03-10') && !!X.findDuplicate('Sample Tool Barn', 12000, '2026-07-01') && !X.findDuplicate('Sample Hardware', 11000, '2026-07-01'));
}

(async () => {
  const W = { db: World.fakeDb(), logs: [], flags: { bulkExpenseImport: true, costCredits: true } };
  const S = World.loadServer(W);
  for (const l of LEADS) await W.db.doc('leads/' + l.id).set(Object.assign({ companyId: 'owner-1', userId: 'owner-1' }, l));
  const call = (data) => S.expenseImport({ auth: { uid: 'owner-1', token: {} }, data });
  const rows = L.parse(HEAD + 'Pat Example,Sample Hardware,2026-03-10,110.00,materials,business_debit_card,\nOverhead,Sample Software,2026-03-11,30.00,software,business_debit_card,BANK-1', cfg).rows;
  const send = (batchId, extra) => call(Object.assign({ action: 'commit', batchId, fileName: 'a.csv', rows, take: [2, 3], confirm: {}, expect: { count: 2, netCents: 14000 } }, extra));
  const live = async () => (await W.db.collection('expenses').where('companyId', '==', 'owner-1').get()).docs.map((d) => Object.assign({ id: d.id }, d.data()));
  ok('control: two lines save two costs', (await send('batch-000000000001')).saved === true && (await live()).length === 2);
  for (const e of await live()) await W.db.doc('expenses/' + e.id).set(Object.assign({}, e, edit(Object.assign({}, e, { date: e.date.toDate() }), { amount: '99.00', date: '2025-11-02' }).patch));
  const again = await send('batch-000000000002');
  ok('both edited, one with no bank reference and moved to another year: the server saves neither again', again.saved === false && again.rows.every((o) => o.status === 'duplicate') && (await live()).length === 2, again);
  const un = await call({ action: 'undo', batchId: 'batch-000000000001' });
  const gone = await live();
  ok('undoing the import takes the edited costs out as well, and their history says so', un.count === 2 && gone.every((e) => e.deleted === true && e.editLog.length === 2 && e.editLog[1].what === 'void'));

  section('C. The list reaches every cost');
  const many = Array.from({ length: 337 }, (_, i) => row({ id: 'n' + i, supplier: i === 300 ? 'Far Down Supply' : 'Sample Supply', amountCents: 1000 + i, date: new Date(2026, 11, 28 - i), category: i % 2 ? 'materials' : 'software', leadId: i === 300 ? 'lead-2' : null }));
  const find = (o) => X.filterExpenses(many, Object.assign({ q: '', cat: '', when: '' }, o));
  ok('a cost far past the newest 60 is found by supplier, customer, customer number, day and amount', ['far down', 'sam sample', 'NBD-0102', ymd(many[300].date), '$13.00'].every((q) => find({ q }).some((e) => e.id === 'n300')));
  ok('every word has to fit', find({ q: 'far down 13.00' }).length === 1 && find({ q: 'far down 14.00' }).length === 0);
  ok('category and month narrow it together', find({ cat: 'software', when: '2026-11' }).every((e) => e.category === 'software' && ymd(e.date).startsWith('2026-11')) && find({ when: '2026-11' }).length === 30);
  ok('with tax or without, the amount finds it', X.filterExpenses([row({ amountCents: 45000, taxCents: 3000 })], { q: '480.00', cat: '', when: '' }).length === 1 && X.filterExpenses([row({ amountCents: 145000 })], { q: '$1,450.00', cat: '', when: '' }).length === 1);
  ok('a viewer never sees Edit', read('docs/pro/js/role-gate.js').includes('[data-exp-action="edit"]'));

  section('D. A month can be set to $0');
  const csv = (a) => N.parseSpendCsv('Date,Amount\n' + a.map((x) => '2026-04-01,"' + x + '"').join('\n') + '\n');
  ok('0, 0.00, $0.00 and ($0.00) each read as a $0 month', ['0', '0.00', '$0.00', '($0.00)'].every((z) => { const r = csv([z]); return !r.error && r.rows.length === 1 && r.byMonth['2026-04'] === 0 && r.skipped === 0; }));
  ok('a blank or a word is still skipped, never taken for 0', ['', 'n/a', 'free', '-'].every((z) => { const r = csv([z]); return r.skipped === 1 && !!r.error && !('2026-04' in r.byMonth); }));
  ok('a $0 line beside real charges changes nothing', csv(['20.00', '0.00', '5.50']).byMonth['2026-04'] === 2550);
  const lead = { id: 'y', source: 'Yelp', createdAt: new Date(2026, 3, 5) };
  ok('a $0 month adds nothing to the source table', !N.sourceTable([lead], { spend: { months: { '2026-04': { yelp: 0 } } } }).rows[0].spendCents);
  const WL = require('../functions/weekly-logic.js');
  const rep = (c) => ({ partial: false, total: { leads: 0 }, rows: [{ source: 'yelp', leads: 0, booked: 0, spendCents: c, costPerBookedCents: null }] });
  const alerts = (c) => WL.alerts({ report: rep(c), priorCounts: [], thresholds: { zeroLeadSpend: true } }).length;
  ok('the "spent, no leads" alert stays quiet on $0 and still fires on real money', alerts(0) === 0 && alerts(null) === 0 && alerts(500) === 1);
  ok('the two copies of the weekly rules are the same file', read('docs/pro/js/weekly-logic.js') === read('functions/weekly-logic.js'));
  done();
})().catch((e) => { console.error(e); process.exit(1); });
