/**
 * change-orders-on-invoice-2026-12-28.test.js — a change order both sides
 * signed is billed on the job's final invoice (Joe, 2026-12-28).
 *
 * The bug: a change order logged on the Catch up screen raised the job's value
 * and showed on the statement, but none of the three invoice makers read it, so
 * the last bill came up short by the extra.
 *
 * One rule (customer-estimate-rows.js changeOrderPlan), five readers: the rep's
 * Create Invoice, the install-day draft, the supplement invoice, the statement
 * and the job packet. All made-up numbers.
 * Run: node tests/change-orders-on-invoice-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, got) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : '\n      got: ' + JSON.stringify(got).slice(0, 900))); }
}
const CER = require('../docs/pro/js/customer-estimate-rows.js');
const IFE = require('../functions/invoice-from-estimate.js');
const D = require('../functions/deposit-draft-logic.js');
const DD = require('../functions/deposit-draft.js');
const S = require('../docs/pro/js/job-statement.js');
const L = require('../docs/pro/js/catchup-logic.js');

const NOW = Date.parse('2026-11-20T15:00:00Z');
const SIGNED = Date.parse('2026-10-02T15:00:00Z');
const LATER = Date.parse('2026-10-20T15:00:00Z');
const est = (o) => Object.assign({ leadId: 'L1', userId: 'u1', companyId: 'u1', priceMode: 'per-sq', prices: { better: 10000 }, selectedTier: 'better',
  grandTotal: 10000, taxRate: 0, mode: 'cash', createdAt: '2026-10-01T14:00:00.000Z', signedAt: SIGNED, jobId: 'j1' }, o || {});
const vent = (o) => Object.assign({ label: 'Two extra vents', cents: 25000, at: LATER, signed: true, signedAt: LATER }, o || {});
const lead = (cos, o) => Object.assign({ id: 'L1', userId: 'u1', companyId: 'u1', firstName: 'Pat', lastName: 'Sample', address: '1 Sample St, Milford, OH 45150', jobType: 'cash',
  stage: 'install_complete', primaryEstimateId: 'E1', activeJobId: 'j1', originalJobValue: 10000, jobValue: 10250, changeOrders: cos }, o || {});
const dep = (o) => Object.assign({ id: 'D1', leadId: 'L1', companyId: 'u1', createdBy: 'u1', jobId: 'j1', estimateId: 'E1', status: 'paid', invoiceNumber: 'S-1', total: 5000, amountPaid: 5000,
  createdAt: '2026-10-03T14:00:00.000Z' }, o || {});
const ONE = [{ id: 'j1' }];
const plan = (cos, o, e) => CER.changeOrderPlan(lead(cos), Object.assign({ jobs: ONE, est: e || est() }, o || {}));
const why = (p) => p.left.map((x) => x.why).join();
const foots = (inv) => { const r = IFE.invoiceDisplayRows(inv); const c = (n) => Math.round(n * 100);
  return r.filter((x) => /^(line|tax|adjustment|credit)$/.test(x.kind)).reduce((s, x) => s + c(x.amount), 0) === c(inv.total); };

(async () => {
  console.log('\n1. Which change orders count');
  ok('approved in writing: billed', plan([vent()]).cents === 25000 && plan([vent()]).bill.length === 1);
  ok('not marked signed: left off, and the rep is told', why(plan([vent({ signed: undefined })])) === 'unsigned' && /Two extra vents" \(\$250\) is not included: it is not marked approved in writing\./.test(CER.changeOrderNote(plan([vent({ signed: undefined })]))), CER.changeOrderNote(plan([vent({ signed: undefined })])));
  ok('two jobs, or the jobs unread: left off', why(plan([vent()], { jobs: [{ id: 'j1' }, { id: 'j2' }] })) === 'jobs' && why(plan([vent()], { jobs: null })) === 'jobs');
  ok('a deleted second job does not count', plan([vent()], { jobs: [{ id: 'j1' }, { id: 'j2', deleted: true }] }).cents === 25000);
  ok('the estimate was raised by the same amount: left off', why(plan([vent()], null, est({ grandTotal: 10250 }))) === 'price');
  ok('…also when the raised price was rounded to $25', why(plan([vent({ cents: 24100 })], null, est({ grandTotal: 10250 }))) === 'price');
  const two = plan([vent(), vent({ label: 'Decking', cents: 40000 })], null, est({ grandTotal: 10250 }));
  ok('raised for the first of two: only the second is billed', two.cents === 40000 && why(two) === 'price', two);
  const old = est({ grandTotal: 10250, signedPrice: { at: SIGNED, totalCents: 1025000, fields: { grandTotal: 10250, prices: { better: 10250 }, priceMode: 'per-sq' } } });
  ok('a price signed before the change order cannot hold it: billed', plan([vent()], null, old).cents === 25000);
  ok('the same amount is on a paid bill or a supplement: left off, once', why(plan([vent()], { takenCents: [25000] })) === 'taken' && plan([vent(), vent()], { takenCents: [25000] }).cents === 25000);
  ok('a credit takes off', plan([vent({ label: 'No skylight', cents: -30000 })]).cents === -30000);
  ok('nothing logged, or junk: nothing billed', plan(undefined).cents === 0 && plan([null, { cents: 'x', signed: true }]).bill.length === 0);

  console.log('\n2. The install-day draft (functions/deposit-draft-logic.js)');
  const final = (cos, invs, o) => D.decideFinalDraft(Object.assign({ leadId: 'L1', lead: lead(cos), est: est(), estimateId: 'E1', nowMs: NOW, invoices: invs, jobs: ONE }, o || {}));
  const r = final([vent()], [dep()]);
  ok('$10,000 job, $5,000 deposit, $250 change order: $5,250 due', r.invoice.total === 5250 && r.invoice.balanceDue === 5250 && r.invoice.subtotal === 10250, r.invoice);
  ok('…its own line, and every row adds up', r.invoice.items.some((i) => i.description === 'Change order: Two extra vents' && i.total === 250) && foots(r.invoice));
  ok('…the deposit is still called a deposit', r.invoice.items.some((i) => i.credit && /^Less deposit paid/.test(i.description)));
  const before = final(undefined, [dep()]).invoice, un = final([vent({ signed: false })], [dep()]).invoice;
  ok('unsigned: the bill is what it was, and the note is on the rep’s side only', un.total === before.total && JSON.stringify(un.items) === JSON.stringify(before.items) && /not marked approved in writing/.test(un.depositRepNote) && before.depositRepNote === '', un);
  const late = final([vent()], [dep(), dep({ id: 'F1', status: 'paid', invoiceNumber: 'S-2', kind: 'final' })]);
  ok('the job was already billed in full: a new bill for just the $250, and the earlier ones are not called deposits', late.action === 'create' && late.invoice.total === 250 && foots(late.invoice)
    && late.invoice.items.filter((i) => i.credit).every((i) => /^Less invoice paid/.test(i.description)), late);
  ok('…and with that bill paid too, nothing more is made', final([vent()], [dep(), dep({ id: 'F1' }), dep({ id: 'F2', total: 250, amountPaid: 250 })]).action !== 'create');
  const hand = final([vent()], [dep(), dep({ id: 'H1', jobId: undefined, estimateId: undefined, total: 250, amountPaid: 250, createdAt: '2026-09-01T14:00:00.000Z' })]);
  ok('the $250 was billed by hand on its own paid invoice: not billed again', hand.invoice.total === 5000 && /already billed/.test(hand.invoice.depositRepNote), hand.invoice);
  const taxed = final([vent()], [], { est: est({ priceMode: undefined, prices: undefined, rows: [{ desc: 'Roof', qty: 1, rate: 9400, total: 9400 }], subtotal: 9400, tax: 600, taxRate: 0.0638, grandTotal: 10000 }) }).invoice;
  const rows = IFE.invoiceDisplayRows(taxed);
  ok('a taxed job: the tax does not move, no wrong percent is printed, the rows add up', taxed.tax === 600 && taxed.total === 10250 && foots(taxed) && rows.some((x) => x.kind === 'tax' && x.label === 'Sales tax' && x.amount === 600) && /no sales tax added/.test(taxed.depositRepNote), rows);
  const db = makeTxDb({ 'leads/L1': lead([vent()]), 'estimates/E1': est(), 'leads/L1/jobs/j1': { title: 'Roof' }, 'invoices/D1': dep(), 'supplements/S1': { parentEstimateId: 'E1', status: 'approved', supplementTotal: 250 } });
  await DD.draftFinalAtInstall(db, { leadId: 'L1', sourceId: 's' }, { FieldValue: { serverTimestamp: () => 'T' }, logger: { info() {}, warn(a, b) { console.log(a, b); }, error() {} }, now: () => NOW });
  ok('the same $250 is an approved insurance supplement: left for that bill', (db.store.get('invoices/finaldraft_L1_j1') || {}).total === 5000, db.store.get('invoices/finaldraft_L1_j1'));

  console.log('\n3. Create Invoice in the browser (docs/pro/js/invoice-pipeline.js)');
  const B = browser({ 'estimates/E1': est(), 'leads/L1': lead([vent()]), 'leads/L1/jobs/j1': { title: 'Roof' }, 'invoices/D1': dep() });
  const IP = require('../docs/pro/js/invoice-pipeline.js');
  await IP.createOrOpenJobInvoice('E1');
  ok('the same lines and total as the server’s draft', B.added.length === 1 && JSON.stringify(B.added[0].items) === JSON.stringify(r.invoice.items) && B.added[0].total === 5250 && B.added[0].subtotal === 10250, B.added);
  const N = browser({ 'estimates/E1': est(), 'leads/L1': lead([vent()]), 'leads/L1/jobs/j1': { title: 'Roof' } });
  await IP.createOrOpenJobInvoice('E1');
  const P = browser({ 'estimates/E1': est(), 'leads/L1': lead(undefined), 'leads/L1/jobs/j1': { title: 'Roof' } });
  await IP.createOrOpenJobInvoice('E1');
  ok('first invoice: the deposit stays the one on the contract; the change order is due with the balance', N.added[0].total === 10250 && P.added[0].total === 10000 && N.added[0].depositAmount === P.added[0].depositAmount && P.added[0].depositAmount > 0, [N.added[0].depositAmount, P.added[0].depositAmount]);
  const E = browser({ 'estimates/E1': est(), 'leads/L1': lead([vent()]), 'leads/L1/jobs/j1': { title: 'Roof' }, 'invoices/D1': dep(), 'invoices/F1': dep({ status: 'sent', amountPaid: 0, createdAt: '2026-11-01T14:00:00.000Z' }) });
  const f1 = JSON.stringify(E.store.get('invoices/F1'));
  await IP.createOrOpenJobInvoice('E1');
  ok('a final invoice already sent is not touched: the extra goes on its own bill', E.added.length === 1 && E.added[0].total === 250 && JSON.stringify(E.store.get('invoices/F1')) === f1, E.added);
  browser({ 'estimates/E1': est(), 'leads/L1': lead([vent()]), 'leads/L1/jobs/j1': { title: 'Roof' }, 'invoices/D1': dep() });
  const ctx = await IP.recordPaymentContext('L1');
  ok('Record payment asks for the same amount the invoice will carry', ctx.target.kind === 'estimate' && ctx.target.totalCents === 525000, ctx.target);
  const X = browser({ 'estimates/E1': est(), 'leads/L1': lead([vent()]), 'leads/L1/jobs/j1': { title: 'Roof' }, 'invoices/D1': dep({ total: 10800, amountPaid: 10800, supplementTotal: 800 }) });
  await IP.createOrOpenJobInvoice('E1');
  ok('an $800 supplement was billed earlier: the change order still comes due, at $250', X.added.length === 1 && X.added[0].total === 250 && foots(X.added[0]), X.added);
  ['invoice-from-estimate', 'job-billing'].forEach((n) => {
    const cut = (p) => { const s = read(p); return s.slice(s.indexOf('// nbd:' + n + ':start'), s.indexOf('// nbd:' + n + ':end')); };
    ok('the ' + n + ' block is the same in the browser and on the server', cut('docs/pro/js/invoice-pipeline.js') === cut('functions/invoice-from-estimate.js'));
  });

  console.log('\n4. The supplement invoice (functions/supplement-invoice.js)');
  const SI = require('../functions/supplement-invoice.js');
  const planSup = SI.planSupplementInvoice || (SI._internal && SI._internal.planSupplementInvoice);
  const sup = (cents) => ({ id: 'S1', cents, line: { description: 'Insurance Supplement #1 (approved)', quantity: 1, unitPrice: cents / 100, total: cents / 100 } });
  const sb = (cents, cos) => planSup({ est: est(), estimateId: 'E1', lead: lead(cos), leadId: 'L1', jobId: 'j1', companyId: 'u1', uid: 'u1', bill: [sup(cents)], billed: [], invoices: [dep()], jobs: ONE, nowMs: NOW });
  ok('a supplement and a change order: both billed', sb(80000, [vent()]).doc.total === 6050 && foots(sb(80000, [vent()]).doc), sb(80000, [vent()]).doc);
  ok('the change order IS the supplement: billed once', sb(25000, [vent()]).doc.total === 5250);
  ok('no change order: unchanged', sb(80000, undefined).doc.total === 5800 && sb(80000, undefined).doc.depositRepNote === '');

  console.log('\n5. The statement and the invoices agree');
  const st = (cos, invs) => { const all = { lead: lead(cos), jobs: ONE, estimates: [Object.assign({ id: 'E1', signedCents: 1000000 }, est())], invoices: invs, signedTotalCents: (e) => e.signedCents, changeOrderPlan: CER.changeOrderPlan, changeOrderNote: CER.changeOrderNote }; return S.build(S.split(all).groups[0], all); };
  const F = Object.assign({ id: 'F' }, r.invoice, { status: 'sent', createdAt: '2026-11-20T15:00:00.000Z' });
  let s = st([vent()], [dep(), F]);
  ok('total $10,250, billed $10,250, paid $5,000, left $5,250', s.totalCents === 1025000 && s.billedCents === 1025000 && s.paidCents === 500000 && s.leftCents === 525000 && s.toInvoiceCents === 0, s);
  s = st([vent({ signed: false })], [dep()]);
  ok('unsigned: not on the statement, and the rep is told', s.totalCents === 1000000 && s.rows.length === 1 && /not marked approved in writing/.test(s.warnings.join()), s);

  console.log('\n6. Marking one signed (docs/pro/js/catchup-logic.js)');
  const add = L.addChangeOrder({ jobValue: 10000 }, 'Vents', '250', LATER);
  ok('added without the tick: not signed; with it: signed', !('signed' in add.patch.changeOrders[0]) && L.addChangeOrder({ jobValue: 10000 }, 'Vents', '250', LATER, true).patch.changeOrders[0].signed === true);
  const m = L.markChangeOrderSigned({ changeOrders: add.patch.changeOrders }, 0, String(LATER), '25000', NOW);
  ok('marked: only the flag and its day change, never the price', m.ok && Object.keys(m.patch).join() === 'changeOrders' && m.patch.changeOrders[0].signedAt === NOW && m.patch.changeOrders[0].cents === 25000);
  ok('the list moved since: nothing marked', !L.markChangeOrderSigned({ changeOrders: add.patch.changeOrders }, 0, '1', '25000').ok && !L.markChangeOrderSigned({ changeOrders: [] }, 0, String(LATER), '25000').ok);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });

// ── fakes ──
function clone(d) { return JSON.parse(JSON.stringify(d)); }
function docsIn(store, c, keep) {
  const out = [];
  for (const [k, v] of store) {
    if (k.split('/').length !== c.split('/').length + 1 || !k.startsWith(c + '/') || !keep(v)) continue;
    out.push({ id: k.split('/').pop(), data: () => clone(v) });
  }
  return out;
}
function browser(seed) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)])), added = [];
  global.window = {
    _db: {}, doc: (db, ...p) => ({ path: p.join('/') }), collection: (db, ...p) => ({ col: p.join('/'), ws: [] }), where: (f, op, v) => ({ f, v }), query: (c, ...ws) => ({ col: c.col, ws }),
    getDoc: async (x) => ({ exists: () => store.has(x.path), data: () => clone(store.get(x.path)) }),
    getDocs: async (q) => { const docs = docsIn(store, q.col, (v) => q.ws.every((w) => v[w.f] === w.v)); return { docs, empty: !docs.length, size: docs.length, forEach: (f) => docs.forEach(f) }; },
    updateDoc: async (x, p) => { store.set(x.path, Object.assign({}, store.get(x.path), clone(p))); },
    addDoc: async (c, d) => { added.push(clone(d)); store.set(c.col + '/new', clone(d)); return { id: 'new' }; },
    NBDJurisdiction: require('../docs/pro/js/ky-insurance-law.js'), NBDDepositRule: require('../docs/pro/js/deposit-rule.js'), NBDCustomerEstimateRows: CER,
    _auth: { currentUser: { uid: 'u1', getIdToken: async () => 't' } }, _user: { uid: 'u1' }, _userClaims: {}, _leads: [], showToast: () => {},
  };
  return { store, added };
}
function makeTxDb(seed) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, clone(v)]));
  const ref = (p) => ({ path: p, collection: (c) => col(p + '/' + c), get: async () => ({ exists: store.has(p), data: () => (store.has(p) ? clone(store.get(p)) : undefined) }) });
  const q = (c, fs2) => ({ where: (f, op, v) => q(c, fs2.concat([[f, v]])), limit: () => q(c, fs2), get: async () => ({ docs: docsIn(store, c, (d) => fs2.every(([f, v]) => d[f] === v)) }) });
  const col = (c) => Object.assign({ doc: (id) => ref(c + '/' + id) }, q(c, []));
  return { store, collection: col, runTransaction: async (fn) => {
    const w = [];
    const out = await fn({ get: (x) => x.get(), create: (x, d) => w.push([x, d]), set: (x, d) => w.push([x, d]) });
    w.forEach(([x, d]) => store.set(x.path, clone(d)));
    return out;
  } };
}
