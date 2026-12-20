/**
 * card-pay-live-2026-12-19.test.js — live credit-card fee charging (J-034), switched OFF.
 *   A. the switch: CHARGING_LIVE false in both twins; every endpoint refuses before reading anything.
 *   B. startRefusal: every gate, fail closed, in order.
 *   C. costCapCents / quoteFee: credit only, 3% or the cost of the card (lower), Stripe's own answer.
 *   D. quoteMetadata / creditSplit: the invoice is credited the principal only; mismatches flagged.
 *   E. confirmRefusal: only the quoted card, only the total the homeowner saw.
 *   F. refundSplit: pro rata fee share (Stripe's own example), full refund returns the whole fee.
 *   G. wiring: webhook, ledger refunds, portal button, page (CSP-safe), exports, no cost figures in docs/.
 * Run: node tests/card-pay-live-2026-12-19.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const CF = require('../functions/card-fee.js');
const L = require('../functions/card-pay-logic.js');

// ---- A. the switch
ok('CHARGING_LIVE is false (server copy)', CF.CHARGING_LIVE === false);
ok('card-fee.js twins still byte-identical', read('docs/pro/js/card-fee.js') === read('functions/card-fee.js'));
ok('surcharge preview API version', L.SURCHARGE_API_VERSION === '2026-03-25.preview');

// ---- B. startRefusal
const G = { chargingLive: true, flagOn: true, isNbd: true, publishableKey: 'pk_test_' + 'abcdefghijKLMN12', kyHeld: false,
  agreementOk: true, chargeKind: 'balance', chargeCents: 100000, achPendingCents: 0 };
const SR = (o) => L.startRefusal(Object.assign({}, G, o));
ok('all gates pass = ""', SR({}) === '');
ok('switch off first', SR({ chargingLive: false, flagOn: false, isNbd: false }) === 'CARD_PAY_OFF');
[['flagOn', false, 'FLAG_OFF'], ['isNbd', false, 'NOT_NBD'], ['publishableKey', '', 'NOT_CONFIGURED'], ['publishableKey', 'sk_test_x', 'NOT_CONFIGURED'],
  ['kyHeld', true, 'KY_HOLD'], ['kyHeld', undefined, 'KY_HOLD'], ['agreementOk', false, 'NO_SIGNED_AGREEMENT'], ['agreementOk', 'true', 'NO_SIGNED_AGREEMENT'],
  ['achPendingCents', 500, 'BANK_PAYMENT_PROCESSING'], ['chargeKind', 'scheduled', 'NOTHING_DUE'], ['chargeKind', 'none', 'NOTHING_DUE'],
  ['chargeCents', 0, 'NOTHING_DUE'], ['chargeCents', 10.5, 'NOTHING_DUE']].forEach(([k, v, want]) => {
  const o = {}; o[k] = v;
  ok('startRefusal ' + k + '=' + String(v) + ' -> ' + want, SR(o) === want, SR(o));
});
ok('deposit and milestone payments allowed', SR({ chargeKind: 'deposit' }) === '' && SR({ chargeKind: 'milestone' }) === '');

// ---- C. cost cap and fee
const COST = { costPctBps: 290, costFixedCents: 30 }; // a test number only; the real one lives in Firestore
ok('no cost setting = null', L.costCapCents(100000, {}) === null && L.costCapCents(100000, null) === null);
ok('zero cost setting = null', L.costCapCents(100000, { costPctBps: 0, costFixedCents: 0 }) === null);
ok('bad cost setting = null', L.costCapCents(100000, { costPctBps: 10000, costFixedCents: 0 }) === null && L.costCapCents(100000, { costPctBps: -1, costFixedCents: 0 }) === null
  && L.costCapCents(100000, { costPctBps: '2.9', costFixedCents: 30 }) === null);
[100, 9999, 30000, 100000, 1234567].forEach((b) => {
  const cap = L.costCapCents(b, COST);
  const costOfTotal = (b + cap) * COST.costPctBps / 10000 + COST.costFixedCents;
  ok('cost cap never above the cost of the whole charge (base ' + b + ')', cap <= costOfTotal + 1e-9 && cap + 1 > costOfTotal - (COST.costPctBps / 10000) - 1, { cap, costOfTotal });
});
const Q = { baseCents: 100000, funding: 'credit', cardFeePct: 3, state: 'OH', paymentSource: 'cash', contractHasClause: true,
  costCfg: COST, stripeStatus: 'available', stripeMaxCents: 3000 };
const qf = (o) => L.quoteFee(Object.assign({}, Q, o));
{
  const q = qf({});
  const cap = L.costCapCents(100000, COST);
  ok('credit card fee = lower of 3% and the cost of the card', q.reason === 'OK' && q.feeCents === Math.min(3000, cap) && q.totalCents === 100000 + q.feeCents, q);
  ok('cheap cost setting: 3% binds when cost is higher', qf({ costCfg: { costPctBps: 500, costFixedCents: 0 } }).feeCents === 3000);
  ok('percent never above 3', qf({ cardFeePct: 5, costCfg: { costPctBps: 900, costFixedCents: 0 }, stripeMaxCents: 99999 }).feeCents === 3000);
}
['debit', 'prepaid', 'unknown', '', null, 'CREDIT '].forEach((f) => {
  const q = qf({ funding: f });
  if (f === 'CREDIT ') ok('funding is case- and space-tolerant for credit', q.feeCents > 0);
  else ok('no fee on funding ' + JSON.stringify(f), q.feeCents === 0 && q.totalCents === 100000);
});
ok('debit reason NOT_CREDIT', qf({ funding: 'debit' }).reason === 'NOT_CREDIT');
ok('Kentucky insurance job: no fee', qf({ state: 'KY', paymentSource: 'insurance' }).reason === 'KY_INSURANCE');
ok('unreadable state and source: no fee (fail closed)', qf({ state: '', paymentSource: '' }).feeCents === 0);
ok('Kentucky cash job: fee applies', qf({ state: 'KY', paymentSource: 'cash' }).feeCents > 0);
ok('contract without the card-fee paragraph: no fee', qf({ contractHasClause: false }).reason === 'NO_CLAUSE');
ok('fee percent unset: no fee', qf({ cardFeePct: 0 }).reason === 'FEE_OFF' && qf({ cardFeePct: undefined }).reason === 'FEE_OFF');
ok('cost setting missing: no fee', qf({ costCfg: {} }).reason === 'COST_UNSET' && qf({ costCfg: {} }).feeCents === 0);
ok('Stripe says unavailable: no fee', qf({ stripeStatus: 'unavailable' }).reason === 'STRIPE_UNAVAILABLE' && qf({ stripeStatus: undefined }).feeCents === 0);
ok('fee never above Stripe maximum', qf({ stripeMaxCents: 1200 }).feeCents === 1200);
ok('Stripe maximum 0 = no fee', qf({ stripeMaxCents: 0 }).feeCents === 0);
ok('bad amount: no fee', qf({ baseCents: 0 }).feeCents === 0 && qf({ baseCents: 10.5 }).feeCents === 0);

// ---- D. metadata and credit split
const quote = qf({});
const md = Object.assign({ invoiceId: 'inv1' }, L.quoteMetadata(quote, 'pm_testcard1234', 'balance'));
ok('metadata are strings and carry the split', md.nbdCardPay === 'v1' && md.nbdBaseCents === '100000' && md.nbdCardFeeCents === String(quote.feeCents) && md.nbdFunding === 'credit' && md.nbdPmId === 'pm_testcard1234');
const PI = (o) => Object.assign({ id: 'pi_test', metadata: md, payment_method: 'pm_testcard1234', amount: quote.totalCents, amount_received: quote.totalCents }, o);
ok('not a card page payment = null (old crediting unchanged)', L.creditSplit({ metadata: { invoiceId: 'x' }, amount_received: 5000 }) === null && L.creditSplit({}) === null);
{
  const s = L.creditSplit(PI({}));
  ok('invoice credited the principal only', s.principalCents === 100000 && s.feeCents === quote.feeCents && s.review === false && s.funding === 'credit', s);
  const sd = L.creditSplit(PI({ payment_method: 'pm_other1234567' }));
  ok('a different card than quoted is flagged for review, fee still off the invoice', sd.review === true && sd.principalCents === 100000);
  const sm = L.creditSplit(PI({ amount_received: 50000 }));
  ok('amount that does not match the quote: fee kept off, flagged', sm.review === true && sm.principalCents === 50000 - quote.feeCents && sm.feeCents === quote.feeCents);
  const sz = L.creditSplit(PI({ amount_received: 100 }));
  ok('never a negative credit', sz.principalCents >= 0 && sz.principalCents + sz.feeCents === 100);
  const debitMd = Object.assign({ invoiceId: 'inv1' }, L.quoteMetadata(qf({ funding: 'debit' }), 'pm_testcard1234', 'balance'));
  const sdb = L.creditSplit({ metadata: debitMd, payment_method: 'pm_testcard1234', amount_received: 100000 });
  ok('debit card: whole amount is principal, no fee', sdb.principalCents === 100000 && sdb.feeCents === 0 && sdb.review === false);
  const pr = CF.paymentRecordFields({ cardFeeCents: s.feeCents, cardFeePct: s.pct, funding: s.funding });
  ok('payment record fields from the split', pr.cardFeeCents === quote.feeCents && pr.cardFeePct === 3 && pr.fundingType === 'credit');
}

// ---- E. confirmRefusal
const CR = (o) => L.confirmRefusal(Object.assign({ pi: PI({ status: 'requires_confirmation' }), invoiceId: 'inv1', pmId: 'pm_testcard1234', agreedTotalCents: quote.totalCents, fundingNow: 'credit' }, o));
ok('the quoted card for the shown total confirms', CR({}) === '');
ok('other invoice refused', CR({ invoiceId: 'inv2' }) === 'WRONG_INVOICE');
ok('other card refused', CR({ pmId: 'pm_other1234567' }) === 'CARD_CHANGED');
ok('total the homeowner did not see refused', CR({ agreedTotalCents: 100000 }) === 'TOTAL_CHANGED');
ok('intent amount changed refused', CR({ pi: PI({ status: 'requires_confirmation', amount: quote.totalCents + 1 }) }) === 'TOTAL_CHANGED');
ok('a fee on a card that now reads debit refused', CR({ fundingNow: 'debit' }) === 'NOT_CREDIT_NOW');
ok('already paid refused', CR({ pi: PI({ status: 'succeeded' }) }) === 'NOT_CONFIRMABLE');
ok('not a card page intent refused', CR({ pi: { status: 'requires_confirmation', metadata: {} } }) === 'NOT_CARD_PAY');
ok('a card that was never quoted refused', CR({ pi: PI({ status: 'requires_confirmation', metadata: Object.assign({}, md, { nbdPmId: '' }) }) }) === 'CARD_CHANGED');

// ---- F. refunds
ok('Stripe example: $60.90 back of $101.50 with a $1.50 fee = $60.00 + $0.90', JSON.stringify(L.refundSplit(10150, 150, 6090)) === JSON.stringify({ principalCents: 6000, feeCents: 90 }));
ok('full refund returns the whole fee', JSON.stringify(L.refundSplit(103000, 3000, 103000)) === JSON.stringify({ principalCents: 100000, feeCents: 3000 }));
ok('no fee on the charge: all principal', JSON.stringify(L.refundSplit(100000, 0, 40000)) === JSON.stringify({ principalCents: 40000, feeCents: 0 }));
ok('unknown charge amount: all principal', L.refundSplit(0, 3000, 40000).principalCents === 40000);
for (let r = 1; r <= 103000; r += 997) { const s = L.refundSplit(103000, 3000, r); if (s.feeCents > 3000 || s.principalCents < 0 || s.principalCents + s.feeCents !== r) { ok('refund split sane at ' + r, false, s); break; } }

// ---- quote line (shown before Pay)
ok('credit line names the fee and the total', L.quoteLine({ feeCents: 2981, totalCents: 102981, pct: 3 }) === 'Credit card surcharge (3%): $29.81. Card total: $1,029.81.');
ok('debit line says no fee', L.quoteLine({ feeCents: 0, totalCents: 100000, funding: 'debit' }) === 'No surcharge on a debit card. Card total: $1,000.00.');
ok('other no-fee line', L.quoteLine({ feeCents: 0, totalCents: 100000, funding: 'credit' }) === 'No card surcharge on this payment. Card total: $1,000.00.');

// ---- G. the real endpoints (fake Firestore + fake Stripe; tests/helpers/card-pay-harness.js)
const H = require('./helpers/card-pay-harness');
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const TOK = 'tok' + 'ABCDEFGHIJ123';
const base = () => ({
  ['portal_tokens/' + TOK]: { leadId: 'lead1', ownerUid: NBD, companyId: NBD },
  'leads/lead1': { companyId: NBD, userId: NBD, address: '1 Elm St, Cincinnati, OH 45202', state: 'OH', jobType: 'cash' },
  'invoices/inv1': { leadId: 'lead1', companyId: NBD, createdBy: NBD, status: 'sent', total: 1000, balanceDue: 1000, amountPaid: 0, invoiceNumber: 'INV-1' },
  'job_events/e1': { leadId: 'lead1', event: 'contract_signed' },
  ['companyProfile/' + NBD]: { paymentTerms: { cardFeePct: 3 } },
  ['cardFeeConfig/' + NBD]: { publishableKey: 'pk_test_' + 'abcdefghijklmnop', costPctBps: 290, costFixedCents: 30 },
  'esign_envelopes/env1': { leadId: 'lead1', status: 'completed', companyId: NBD, cardFeeTerms: { version: 1, pct: 3, source: 'clause_set' } },
});
const CARDS = { pm_credit12345678: { funding: 'credit' }, pm_debit123456789: { funding: 'debit' }, pm_prepaid1234567: { funding: 'prepaid' } };

(async () => {
  // switched off: every endpoint refuses before any read (the fake Firestore throws if touched)
  {
    const h = H.load({ live: false, docs: base(), cards: CARDS });
    for (const n of ['cardPayStart', 'cardPayQuote', 'cardPayConfirm']) {
      const r = await h.call(n, { token: TOK });
      ok(n + ': switched off = 404 CARD_PAY_OFF, nothing read, nothing sent to Stripe', r.statusCode === 404 && r.body && r.body.code === 'CARD_PAY_OFF' && h.stripe.calls.length === 0, r.body);
    }
  }
  // switched on: the whole flow
  const h = H.load({ live: true, docs: base(), cards: CARDS });
  const st = await h.call('cardPayStart', { token: TOK });
  ok('start: 200 with the amount due now and the intent id', st.statusCode === 200 && st.body.baseCents === 100000 && /^pi_/.test(st.body.paymentIntentId), st.body);
  ok('start: the client secret is never sent', JSON.stringify(st.body).indexOf('secret') === -1);
  ok('start: cards only, no fee yet', h.stripe.calls[0][1].payment_method_types.join() === 'card' && h.stripe.calls[0][1].amount === 100000 && h.stripe.calls[0][1].metadata.nbdCardFeeCents === '0');
  const pi = st.body.paymentIntentId;
  const qc = await h.call('cardPayQuote', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_credit12345678' });
  const cap = L.costCapCents(100000, { costPctBps: 290, costFixedCents: 30 });
  ok('quote, credit card: fee = lower of 3% and the cost setting, as its own line', qc.statusCode === 200 && qc.body.feeCents === Math.min(3000, cap) && qc.body.totalCents === 100000 + qc.body.feeCents && /^Credit card surcharge \(3%\)/.test(qc.body.line), qc.body);
  const last = h.stripe.calls.filter((c) => c[0] === 'update').pop();
  ok('quote: fee sent to Stripe as amount_details.surcharge on the preview API', last[2].amount === qc.body.totalCents && last[2].amount_details.surcharge.amount === qc.body.feeCents && last[3].apiVersion === L.SURCHARGE_API_VERSION);
  const qd = await h.call('cardPayQuote', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_debit123456789' });
  ok('quote, debit card: no fee', qd.statusCode === 200 && qd.body.feeCents === 0 && qd.body.totalCents === 100000 && qd.body.funding === 'debit', qd.body);
  const qp = await h.call('cardPayQuote', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_prepaid1234567' });
  ok('quote, prepaid card: no fee', qp.body.feeCents === 0, qp.body);
  const back = await h.call('cardPayQuote', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_credit12345678' });
  const sw = await h.call('cardPayConfirm', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_debit123456789', agreedTotalCents: back.body.totalCents, agreeTerms: true });
  ok('confirm: a card other than the quoted one is refused, nothing charged', sw.statusCode === 409 && h.stripe.calls.every((c) => c[0] !== 'confirm'), sw.body);
  const wt = await h.call('cardPayConfirm', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_credit12345678', agreedTotalCents: 100000, agreeTerms: true });
  ok('confirm: a total the homeowner did not see is refused', wt.statusCode === 409 && h.stripe.calls.every((c) => c[0] !== 'confirm'), wt.body);
  const nt = await h.call('cardPayConfirm', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_credit12345678', agreedTotalCents: back.body.totalCents });
  ok('confirm: the terms box is required', nt.statusCode === 400 && h.stripe.calls.every((c) => c[0] !== 'confirm'));
  const cf = await h.call('cardPayConfirm', { token: TOK, paymentIntentId: pi, paymentMethodId: 'pm_credit12345678', agreedTotalCents: back.body.totalCents, agreeTerms: true });
  const cc = h.stripe.calls.filter((c) => c[0] === 'confirm')[0];
  ok('confirm: the quoted card for the shown total is charged on the server', cf.statusCode === 200 && cf.body.status === 'succeeded' && cc && cc[3].surcharge === undefined && cc[2].amount_details.surcharge.amount === back.body.feeCents && !/token/.test(cc[2].return_url), cf.body);
  const paid = h.stripe.intents.get(pi);
  const split = L.creditSplit(paid);
  ok('the paid intent splits to principal 100000 + the fee', split.principalCents === 100000 && split.feeCents === back.body.feeCents && split.review === false, split);

  // gates
  const run = async (patch, opts) => {
    const d = Object.assign(base(), patch || {});
    Object.keys(d).forEach((k) => { if (d[k] === null) delete d[k]; });
    const x = H.load(Object.assign({ live: true, docs: d, cards: CARDS }, opts || {}));
    const s0 = await x.call('cardPayStart', { token: TOK });
    if (s0.statusCode !== 200) return { start: s0 };
    return { start: s0, quote: await x.call('cardPayQuote', { token: TOK, paymentIntentId: s0.body.paymentIntentId, paymentMethodId: 'pm_credit12345678' }) };
  };
  ok('flag off: refused', (await run({}, { flag: false })).start.body.code === 'FLAG_OFF');
  ok('not the NBD account: refused', (await run({ ['portal_tokens/' + TOK]: { leadId: 'lead1', ownerUid: 'other', companyId: 'other' },
    'leads/lead1': { companyId: 'other', userId: 'other', address: '1 Elm St, Cincinnati, OH 45202', state: 'OH', jobType: 'cash' },
    'invoices/inv1': { leadId: 'lead1', companyId: 'other', createdBy: 'other', status: 'sent', total: 1000, balanceDue: 1000, amountPaid: 0 } })).start.body.code === 'NOT_NBD');
  ok('no publishable key set: refused', (await run({ ['cardFeeConfig/' + NBD]: { costPctBps: 290, costFixedCents: 30 } })).start.body.code === 'NOT_CONFIGURED');
  ok('no signed agreement: refused', (await run({ 'job_events/e1': null })).start.body.code === 'NO_SIGNED_AGREEMENT');
  ok('Kentucky insurance job: refused (hold)', (await run({ 'leads/lead1': { companyId: NBD, userId: NBD, address: '1 Elm St, Fort Thomas, KY 41075', state: 'KY', jobType: 'insurance', insuranceCarrier: 'X' } })).start.body.code === 'KY_HOLD');
  ok('nothing owed: refused', (await run({ 'invoices/inv1': { leadId: 'lead1', companyId: NBD, createdBy: NBD, status: 'paid', total: 1000, balanceDue: 0, amountPaid: 1000 } })).start.statusCode === 409);
  ok('bank payment processing: refused', (await run({ 'invoices/inv1': { leadId: 'lead1', companyId: NBD, createdBy: NBD, status: 'sent', total: 1000, balanceDue: 1000, amountPaid: 0, achPending: { amountCents: 100000 } } })).start.body.code === 'BANK_PAYMENT_PROCESSING');
  ok('no completed contract with the card-fee paragraph: credit card pays no fee', (await run({ 'esign_envelopes/env1': null })).quote.body.feeCents === 0);
  ok('contract still out for signature: no fee', (await run({ 'esign_envelopes/env1': { leadId: 'lead1', status: 'sent', companyId: NBD, cardFeeTerms: { version: 1, pct: 3 } } })).quote.body.feeCents === 0);
  ok('another company\'s envelope does not count', (await run({ 'esign_envelopes/env1': { leadId: 'lead1', status: 'completed', companyId: 'other', cardFeeTerms: { version: 1, pct: 3 } } })).quote.body.feeCents === 0);
  ok('signed at 2%, company now at 3%: the lower 2% applies', (await run({ 'esign_envelopes/env1': { leadId: 'lead1', status: 'completed', companyId: NBD, cardFeeTerms: { version: 1, pct: 2 } } })).quote.body.feeCents === 2000);
  ok('no cost setting: credit card pays no fee', (await run({ ['cardFeeConfig/' + NBD]: { publishableKey: 'pk_test_' + 'abcdefghijklmnop' } })).quote.body.feeCents === 0);
  ok('fee percent 0: credit card pays no fee', (await run({ ['companyProfile/' + NBD]: { paymentTerms: { cardFeePct: 0 } } })).quote.body.feeCents === 0);
  ok('bad token: 400', (await H.load({ live: true, docs: base() }).call('cardPayStart', { token: 'x/y' })).statusCode === 400);

  // ---- H. webhook: the real credit transaction, cut out of stripe.js, run on a card page payment
  {
    const SRC = fs.readFileSync(path.join(ROOT, 'functions', 'stripe.js'), 'utf8').replace(/\r\n/g, '\n');
    const A = 'const creditResult = await db.runTransaction(async (tx) => {';
    const i = SRC.indexOf(A), j = SRC.indexOf('\n          });', i);
    const credit = new Function('tx', 'invRef', 'paymentIntent', 'metadata', 'claimedUserId', 'FieldValue', 'creditedOnOtherInvoice', 'invoiceId', 'CardPayLogic', 'CardFee',
      'return (async () => {' + SRC.slice(i + A.length, j) + '\n})();');
    let written = null;
    const inv = { companyId: NBD, createdBy: NBD, total: 1000, amountPaid: 0, balanceDue: 1000, status: 'sent' };
    const tx = { get: async () => ({ exists: true, data: () => inv }), update: (ref, patch) => { written = patch; } };
    const FV = { serverTimestamp: () => 'ts', arrayUnion: (...x) => x };
    const out = await credit(tx, {}, paid, paid.metadata, NBD, FV, async () => null, 'inv1', L, CF);
    const entry = written && written.payments[written.payments.length - 1];
    ok('webhook: invoice credited the principal only, fee on the payment entry', out.credited && written.amountPaid === 1000 && written.balanceDue === 0 && written.status === 'paid'
      && entry.amount === 1000 && entry.cardFeeCents === back.body.feeCents && entry.fundingType === 'credit' && entry.cardFeeReview === undefined, { written, entry });
    written = null;
    const plain = { id: 'pi_plain', amount_received: 50000, metadata: { invoiceId: 'inv1' } };
    await credit(tx, {}, plain, plain.metadata, NBD, FV, async () => null, 'inv1', L, CF);
    const e2 = written.payments[written.payments.length - 1];
    ok('webhook: every other payment is credited as before (no fee fields)', written.amountPaid === 500 && e2.amount === 500 && !('cardFeeCents' in e2));
  }

  // ---- J. card-fee-terms.js: which signed contracts carry the fee paragraph (J-034 follow-up)
  {
    const T = require('../functions/card-fee-terms.js');
    const DE = require('../functions/doc-evidence.js');
    const KyLaw = require('../functions/ky-insurance-law.js');
    const ClauseSet = require('../functions/clause-set.js');
    const leadOH = { companyId: NBD, userId: NBD, address: '1 Elm St, Cincinnati, OH 45202', state: 'OH', jobType: 'cash' };
    const leadKYins = { companyId: NBD, userId: NBD, address: '1 Elm St, Fort Thomas, KY 41075', state: 'KY', jobType: 'insurance', insuranceCarrier: 'X' };
    const prof = (pct) => ({ paymentTerms: { cardFeePct: pct } });
    const cs = (lead, pct) => DE.buildClauseSet(KyLaw, lead, {}, prof(pct), NBD, {});
    const stamp = (lead, pct) => T.fromClauseSet(cs(lead, pct), T.termsPct(prof(pct), NBD, DE.isNbdTenant));
    const s3 = stamp(leadOH, 3);
    ok('built-in contract that printed the fee paragraph is stamped at its percent', s3 && s3.pct === 3 && s3.version === 1 && s3.source === 'clause_set' && s3.clauseSetVersion === ClauseSet.CLAUSE_SET_VERSION, s3);
    ok('fee set to 0: the paragraph does not print, no stamp', stamp(leadOH, 0) === null);
    ok('Kentucky insurance job: the paragraph does not print, no stamp', stamp(leadKYins, 3) === null);
    ok('unreadable address: no stamp (fail closed)', stamp({ companyId: NBD, userId: NBD }, 3) === null);
    ok('PAY-7 alone (always printed) is not taken as the fee paragraph', cs(leadOH, 0).refs.some((r) => /^PAY-7_V/.test(r)) && stamp(leadOH, 0) === null);
    const ctx = DE.clauseContextFor(KyLaw, leadOH, {});
    ok('addendum: NBD Ohio cash job at 3% gets it', T.addendumPct(prof(3), NBD, ctx, DE.isNbdTenant) === 3);
    ok('addendum: another company gets none', T.addendumPct(prof(3), 'other-co', ctx, DE.isNbdTenant) === 0);
    ok('addendum: fee 0 gets none', T.addendumPct(prof(0), NBD, ctx, DE.isNbdTenant) === 0);
    ok('addendum: Kentucky insurance gets none', T.addendumPct(prof(3), NBD, DE.clauseContextFor(KyLaw, leadKYins, {}), DE.isNbdTenant) === 0);
    ok('addendum: unreadable job gets none', T.addendumPct(prof(3), NBD, { state: '', paymentSource: '' }, DE.isNbdTenant) === 0);
    const paras = T.addendumParagraphs(3, ctx);
    const own = ClauseSet.textV1('PAY-7', { state: ctx.state, paymentSource: ctx.paymentSource, terms: { cardFeePct: 3 } })
      .filter((t) => T.cardFeeParts().some((raw) => t.indexOf(raw.split('{{')[0]) === 0)).map((t) => t.replace(/\*\*/g, ''));
    ok('addendum wording = the clause set\'s own fee paragraphs, word for word, plus the one lead-in', paras.length === own.length + 1 && paras[0] === T.ADDENDUM_LEAD_IN
      && JSON.stringify(paras.slice(1)) === JSON.stringify(own) && own.length === 2 && own[0].indexOf('fee of 3% of the amount') !== -1, paras);
    const { PDFDocument } = require('../functions/node_modules/pdf-lib');
    const one = await PDFDocument.create(); one.addPage([612, 792]);
    const out = await T.appendAddendum(Buffer.from(await one.save()), 3, ctx);
    const again = await PDFDocument.load(out.bytes);
    let fieldOk = true;
    try { require('../functions/esign-stamp.js').validateFields([out.field], again.getPageCount()); } catch (_) { fieldOk = false; }
    ok('addendum adds one page with a required initials box the e-sign check accepts', again.getPageCount() === 2 && out.field.page === 1 && out.field.type === 'initials' && out.field.required === true && fieldOk, out.field);
    ok('addendum stamp', out.cardFeeTerms.pct === 3 && out.cardFeeTerms.source === 'addendum' && out.cardFeeTerms.version === 1);
    // The real stamp code in esign-envelope.js's sendEstimateEnvelope, cut out and run.
    {
      const SRC = fs.readFileSync(path.join(ROOT, 'functions', 'esign-envelope.js'), 'utf8').replace(/\r\n/g, '\n');
      const A = "...(() => {\n        const t = clauseSet ? DE.cardFeeTermsFor(";
      const i = SRC.indexOf(A), j = SRC.indexOf('})(),', i);
      const body = i === -1 || j === -1 ? 'return {};' : SRC.slice(i + '...(() => {'.length, j);
      const runStamp = new Function('clauseSet', 'profile', 'lead', 'DE', body);
      const got = runStamp(cs(leadOH, 3), prof(3), leadOH, DE);
      ok('e-sign contract envelope gets the stamp when its fee paragraph printed', i !== -1 && got.cardFeeTerms && got.cardFeeTerms.pct === 3, got);
      ok('e-sign contract envelope gets none without the clause set or the fee', i !== -1 && !runStamp(null, prof(3), leadOH, DE).cardFeeTerms && !runStamp(cs(leadOH, 0), prof(0), leadOH, DE).cardFeeTerms);
    }
    const E = (o) => Object.assign({ status: 'completed', companyId: NBD, cardFeeTerms: { version: 1, pct: 3 } }, o);
    ok('signedPct: completed, this company, highest percent, capped at 3', T.signedPct([E({ cardFeeTerms: { version: 1, pct: 2 } }), E({ cardFeeTerms: { version: 1, pct: 9 } })], NBD) === 3);
    ok('signedPct: drafts, other companies, other versions and no stamp count for nothing',
      T.signedPct([E({ status: 'sent' }), E({ companyId: 'x' }), E({ cardFeeTerms: { version: 2, pct: 3 } }), E({ cardFeeTerms: null })], NBD) === 0);
    ok('signedPct: a company-less envelope counts only for its own owner', T.signedPct([E({ companyId: null, ownerUid: NBD })], NBD) === 3 && T.signedPct([E({ companyId: null, ownerUid: 'x' })], NBD) === 0);
  }

  // ---- I. the few wiring lines only text can show (source pins kept to the cap)
  const LG = read('functions/stripe-ledger.js');
  ok('ledger refund: only the principal share goes on the invoice refunds', /CardPayLogic\.refundSplit\(cr\.amountCents, cr\.cardFeeCents, refund\.amount \|\| 0\)[\s\S]{0,120}cents: split\.principalCents/.test(LG));
  ok('portal server: card page offered only behind the switch and the flag', /require\('\.\/card-fee'\)\.CHARGING_LIVE === true[\s\S]{0,400}flag: 'docCardFeeV1'[\s\S]{0,40}_payCard\.cardPay = true;/.test(read('functions/portal.js')));
  ok('portal client: Pay by card only when the server says so', /view\.balance\.cardPay === true && TOKEN/.test(read('docs/pro/js/portal.js')));
  ok('card page: Stripe.js and its own script deferred, no inline script or handler', /^(?![\s\S]*<script(?![^>]*\bsrc=))(?![\s\S]*\son[a-z]+=)[\s\S]*<script src="https:\/\/js\.stripe\.com\/v3\/" defer><\/script>\s*<script src="js\/card-pay\.js\?v=\d+" defer><\/script>/.test(read('docs/pro/card-pay.html')));
  ok('card page script: makes a PaymentMethod only, never confirms or works out a fee itself', /^(?![\s\S]*confirmPayment)(?![\s\S]*confirmCardPayment)(?![\s\S]*cardFeePct)(?![\s\S]*costPctBps)[\s\S]*paymentMethodCreation: 'manual'[\s\S]*el\.on\('change', resetQuote\)/.test(read('docs/pro/js/card-pay.js')));
  ok('function map lists the three endpoints', ['cardPayStart', 'cardPayQuote', 'cardPayConfirm'].every((n) => Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(path.join(ROOT, 'functions/function-map.json'), 'utf8')), n)));
  ok('vault note exists', fs.existsSync(path.join(ROOT, 'documentation/projects/CARD-PAY-LIVE-2026-12-19.md')));

  console.log('card-pay-live-2026-12-19: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.log('  FAIL harness crashed - ' + (e && e.stack)); process.exit(1); });
