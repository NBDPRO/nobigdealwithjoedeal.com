/**
 * quick-quote-paid-2026-12-14.test.js
 *
 * J-021 (Joe 2026-12-14): when a Quick Quote's card link is paid, the quote
 * is marked paid. functions/quick-quote-paid.js decides from the saved link,
 * never from the payment metadata alone, and invoiceWebhook routes the
 * quick_quote payment intents to it.
 *
 * Run: node tests/quick-quote-paid-2026-12-14.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const QP = require(path.join('..', 'functions', 'quick-quote-paid.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, info) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; fails.push(name); console.log('  ✗ ' + name + (info ? ' — ' + info : '')); } }

function fakeDb(docs) {
  const writes = [];
  const db = {
    writes,
    collection: (c) => ({ doc: (id) => ({ path: c + '/' + id }) }),
    runTransaction: async (fn) => fn({
      get: async (ref) => ({ exists: !!docs[ref.path], data: () => JSON.parse(JSON.stringify(docs[ref.path])) }),
      set: (ref, data, o) => { writes.push({ path: ref.path, data, merge: !!(o && o.merge) }); },
    }),
  };
  return db;
}
const quiet = { info() {}, warn() {}, error() {} };
const link = (o) => Object.assign({ url: 'https://buy.stripe.com/test_x', id: 'plink_1', livemode: false, choice: 'base', amountCents: 250000, feeCents: 7500, totalCents: 257500 }, o || {});
const quote = (o) => Object.assign({ leadId: 'L1', status: 'Sent', type: 'quick_quote', quickQuote: { paymentLink: link() } }, o || {});
const pi = (o) => Object.assign({ id: 'pi_1', livemode: false, amount: 257500, amount_received: 257500, currency: 'usd',
  metadata: { nbdProduct: 'quick_quote', quoteId: 'Q1', leadId: 'L1', choice: 'base' } }, o || {});

(async () => {
  console.log('\n1. A matching payment marks the quote paid');
  {
    const db = fakeDb({ 'estimates/Q1': quote() });
    const r = await QP.markPaid(db, pi(), { logger: quiet, now: () => 1700000000000 });
    const w = db.writes[0];
    ok('marked, status Paid', r.marked === true && r.status === 'Paid', JSON.stringify(r));
    ok('one merge write to estimates/Q1', db.writes.length === 1 && w.path === 'estimates/Q1' && w.merge === true);
    ok('it records the payment intent, the amount, the fee and the time',
      w.data.status === 'Paid' && w.data.quickQuote.paid.paymentIntentId === 'pi_1' && w.data.quickQuote.paid.totalCents === 257500
      && w.data.quickQuote.paid.amountCents === 250000 && w.data.quickQuote.paid.feeCents === 7500 && w.data.quickQuote.paid.paidAtMs === 1700000000000,
      JSON.stringify(w.data));
  }
  {
    const db = fakeDb({ 'estimates/Q1': quote({ quickQuote: { paymentLink: link({ choice: 'deposit', amountCents: 125000, feeCents: 0, totalCents: 125000 }) } }) });
    const r = await QP.markPaid(db, pi({ amount: 125000, amount_received: 125000 }), { logger: quiet });
    ok('the deposit link marks the quote "Deposit paid"', r.marked && r.status === 'Deposit paid' && db.writes[0].data.status === 'Deposit paid');
  }
  // 2026-12-29 (Joe: no fee on debit): one link, a debit price and a credit price.
  const v2 = { v: 2, id: 'qql_1' };
  const pay = (payWith, amount, linkId) => pi({ amount, amount_received: amount, metadata: { nbdProduct: 'quick_quote', quoteId: 'Q1', leadId: 'L1', choice: 'base', linkId: linkId || 'qql_1', payWith } });
  for (const [label, p, want] of [
    ['debit at the quote price: paid, no fee recorded', pay('debit', 250000), { feeCents: 0, totalCents: 250000 }],
    ['credit with the fee: paid, the fee recorded', pay('credit', 257500), { feeCents: 7500, totalCents: 257500 }],
    ['debit with the fee added: not marked', pay('debit', 257500), 'amount_mismatch'],
    ['credit without the fee: not marked', pay('credit', 250000), 'amount_mismatch'],
    ['a page from a replaced link: not marked', pay('debit', 250000, 'qql_0'), 'link_mismatch'],
  ]) {
    const db = fakeDb({ 'estimates/Q1': quote({ quickQuote: { paymentLink: link(v2) } }) });
    const r = await QP.markPaid(db, p, { logger: quiet });
    const paid = r.marked ? db.writes[0].data.quickQuote.paid : null;
    ok(label, typeof want === 'string' ? r.reason === want && !db.writes.length : !!paid && paid.feeCents === want.feeCents && paid.totalCents === want.totalCents && paid.linkId === 'qql_1', JSON.stringify(r));
  }

  console.log('\n2. Anything that does not match the saved link is left alone');
  const cases = [
    ['a different amount', quote(), pi({ amount_received: 250000 }), 'amount_mismatch'],
    ['a live payment against a test link', quote(), pi({ livemode: true }), 'mode_mismatch'],
    ['another lead', quote(), pi({ metadata: { nbdProduct: 'quick_quote', quoteId: 'Q1', leadId: 'L2' } }), 'lead_mismatch'],
    ['a quote with no saved link', quote({ quickQuote: {} }), pi(), 'no_saved_link'],
    ['a quote that is gone', null, pi(), 'quote_not_found'],
    ['the same payment twice', quote({ quickQuote: { paymentLink: link(), paid: { paymentIntentId: 'pi_1' } } }), pi(), 'already_marked'],
  ];
  for (const [label, q, p, reason] of cases) {
    const db = fakeDb(q ? { 'estimates/Q1': q } : {});
    const r = await QP.markPaid(db, p, { logger: quiet });
    ok(label + ' → not marked (' + reason + '), nothing written', r.marked === false && r.reason === reason && db.writes.length === 0, JSON.stringify(r));
  }
  {
    const db = fakeDb({});
    const r = await QP.markPaid(db, pi({ metadata: { nbdProduct: 'quick_quote', quoteId: '../leads/x' } }), { logger: quiet });
    ok('a quote id with a slash is refused before any read', r.marked === false && r.reason === 'bad_quote_id');
  }

  console.log('\n3. The webhook routes Quick Quote payments here');
  {
    const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'stripe.js'), 'utf8');
    ok('invoiceWebhook hands quick_quote payment intents to quick-quote-paid.markPaid',
      /metadata\.nbdProduct === 'quick_quote' && metadata\.quoteId\)\s*\{[\s\S]{0,400}require\('\.\/quick-quote-paid'\)\.markPaid\(db, paymentIntent/.test(src));
  }

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
})();
