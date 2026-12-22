/**
 * tests/quick-quote-fee-off-job-2026-12-21.test.js
 *
 * J-052 (Joe 2026-12-21, "Fix all five"): a Quick Quote card link adds a 3%
 * card processing fee on top of the job (functions/quick-quote.js). When that
 * payment lands, the Stripe ledger booked the whole charge onto the job, so a
 * $1,000 deposit paid by card counted as $1,030 of job money and could mark
 * an invoice overpaid. Now the ledger books only the job amount; the fee is
 * kept on the ledger row as cardSurchargeCents. Synthetic data only.
 *
 * Run: node tests/quick-quote-fee-off-job-2026-12-21.test.js
 */
'use strict';

const path = require('path');
process.env.NBD_OWNER_UID = 'OWNER';
const L = require(path.join(__dirname, '..', 'functions', 'stripe-ledger-logic.js'));
const ledger = require(path.join(__dirname, '..', 'functions', 'stripe-ledger.js'));
const X = ledger._internal;

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

function makeDb(seed) {
  const cols = new Map();
  let auto = 0;
  const col = (n) => { if (!cols.has(n)) cols.set(n, new Map()); return cols.get(n); };
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v, (k, x) => (x instanceof Date ? { __d: x.getTime() } : x)), (k, x) => (x && x.__d !== undefined ? new Date(x.__d) : x)));
  function ref(n, id) {
    return {
      id, _col: n,
      async get() { const d = col(n).get(id); return { id, exists: !!d, data: () => clone(d), ref: ref(n, id) }; },
      async set(data, o) { const p = col(n).get(id); col(n).set(id, o && o.merge && p ? Object.assign(clone(p), clone(data)) : clone(data)); },
      async update(patch) { const p = col(n).get(id); if (!p) throw new Error('no doc ' + n + '/' + id); col(n).set(id, Object.assign(clone(p), clone(patch))); },
    };
  }
  function query(n, f) {
    return {
      where(k, op, v) { return query(n, f.concat([[k, v]])); },
      async get() {
        const docs = [...col(n).entries()].filter(([, d]) => f.every(([k, v]) => d[k] === v)).map(([id]) => ({ id, ref: ref(n, id), data: () => clone(col(n).get(id)) }));
        return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  const db = {
    collection(n) { return Object.assign(query(n, []), { doc: (id) => ref(n, id || ('auto' + (++auto))) }); },
    async runTransaction(fn) {
      const tx = { get: (r) => r.get(), set: (r, d, o) => { tx._ops.push(() => r.set(d, o)); }, update: (r, p) => { tx._ops.push(() => r.update(p)); }, _ops: [] };
      const out = await fn(tx);
      for (const op of tx._ops) await op();
      return out;
    },
    _dump: (n) => [...col(n).entries()].map(([id, d]) => Object.assign({ id }, clone(d))),
  };
  for (const [n, docs] of Object.entries(seed || {})) for (const d of docs) col(n).set(d.id, clone(d));
  return db;
}
function makeStripe(charges) {
  const byId = new Map(charges.map((c) => [c.id, c]));
  const iter = (arr) => ({ [Symbol.asyncIterator]: async function* () { for (const x of arr) yield x; } });
  return {
    charges: { retrieve: async (id) => byId.get(id), list: () => iter(charges) },
    invoices: { retrieve: async () => null, list: () => iter([]) },
    refunds: { retrieve: async () => null, list: (q) => (q && q.charge ? Promise.resolve({ data: [] }) : iter([])) },
    disputes: { list: () => iter([]) },
    payouts: { list: () => iter([]) },
    balance: { retrieve: async () => ({ available: [{ currency: 'usd', amount: 0 }], pending: [] }) },
  };
}
const T0 = 1798000000;
function charge(id, amount, phone, md) {
  return {
    id, object: 'charge', status: 'succeeded', amount, amount_captured: amount, amount_refunded: 0, created: T0,
    balance_transaction: { fee: 300, net: amount - 300 },
    payment_intent: { id: 'pi_' + id, metadata: md || {} }, invoice: null, metadata: {},
    payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } },
    customer: { id: 'cus_' + id, object: 'customer', name: 'ZZ_QA ' + id, email: null, phone, address: null, metadata: {} },
    billing_details: {}, receipt_url: null,
  };
}
const qq = (fee) => ({ nbdProduct: 'quick_quote', quoteId: 'Q1', leadId: 'L_QQ', amountCents: '100000', feeCents: String(fee) });

console.log('\n1. the fee is read only off a Quick Quote charge, and only when it makes sense');
ok('Quick Quote $1,030 charge → $30 card fee', L.quickQuoteSurchargeCents(charge('a', 103000, null, qq(3000))) === 3000);
ok('an ordinary card payment carries no fee to take off', L.quickQuoteSurchargeCents(charge('b', 103000, null, { feeCents: '3000' })) === 0);
ok('a fee as big as the charge is ignored', L.quickQuoteSurchargeCents(charge('c', 3000, null, qq(3000))) === 0);
ok('a missing or junk fee is ignored', L.quickQuoteSurchargeCents(charge('d', 103000, null, qq('x'))) === 0
  && L.quickQuoteSurchargeCents(charge('e', 103000, null, qq(-50))) === 0);

(async () => {
  console.log('\n2. a Quick Quote card deposit books the job amount, not the fee');
  const leads = [
    { id: 'L_QQ', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Quickquote', phone: '513-555-0121', address: '1 ZZQA St' },
    { id: 'L_CARD', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Plaincard', phone: '513-555-0122', address: '2 ZZQA St' },
  ];
  const invoices = [
    { id: 'INV_QQ', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L_QQ', total: 1000, amountPaid: 0, balanceDue: 1000, status: 'sent', payments: [] },
    { id: 'INV_CARD', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L_CARD', total: 1030, amountPaid: 0, balanceDue: 1030, status: 'sent', payments: [] },
  ];
  const db = makeDb({ leads, invoices });
  X.setStripe(makeStripe([
    charge('ch_qq', 103000, '(513) 555-0121', qq(3000)),
    charge('ch_card', 103000, '(513) 555-0122', {}),
  ]));
  await X.sync(db, { sinceSec: null, dryRun: false });
  const inv = (id) => db._dump('invoices').find((i) => i.id === id);
  const row = (id) => db._dump('stripeLedger').find((r) => r.id === id) || {};
  ok('the job invoice takes $1,000, not $1,030, and is paid without an overpayment',
    inv('INV_QQ').payments.length === 1 && inv('INV_QQ').payments[0].amount === 1000 && inv('INV_QQ').amountPaid === 1000 && inv('INV_QQ').balanceDue === 0,
    JSON.stringify(inv('INV_QQ')));
  ok('the ledger row still shows the full $1,030 that came in, with the $30 fee beside it',
    row('ch_qq').amountCents === 103000 && row('ch_qq').cardSurchargeCents === 3000, JSON.stringify(row('ch_qq')));
  ok('an ordinary $1,030 card payment still books all $1,030',
    inv('INV_CARD').payments.length === 1 && inv('INV_CARD').payments[0].amount === 1030 && row('ch_card').cardSurchargeCents === 0,
    JSON.stringify(inv('INV_CARD')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
