/**
 * tests/void-invoice-no-pay-2026-12-21.test.js — CRM sweep J-052.
 *
 * A void (or cancelled / deleted) invoice kept its balanceDue, so:
 *   - the rep could still Send it (sendInvoice never looked at void), and the
 *     server's sendEmail checked only who the customer was;
 *   - createStripePaymentLink minted a link for the full balance;
 *   - a payment on it (an old live link) made invoiceWebhook write 'paid'
 *     over 'void', and the Stripe ledger's "linked" match booked it too —
 *     the rules (invoiceVoidMoveOk) forbid money on a void invoice, but the
 *     server skips the rules.
 * Now each of those refuses, and a payment that does arrive is not credited:
 * the owner is told to refund it or put it on the right invoice.
 *
 * Zero deps. Run: node tests/void-invoice-no-pay-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

// 1. Stripe ledger: a payment linked to a void invoice goes to review.
{
  const L = require(path.join(ROOT, 'functions', 'stripe-ledger-logic.js'));
  const base = { id: 'inv1', stripeInvoiceId: 'in_1', balanceDue: 500, status: 'sent' };
  const live = L.pickInvoice([base], { stripeInvoiceId: 'in_1', amountCents: 50000 });
  ok('control: a linked open invoice is picked', live.invoiceId === 'inv1' && live.why === 'linked', live);
  const v = L.pickInvoice([Object.assign({}, base, { status: 'void' })], { stripeInvoiceId: 'in_1', amountCents: 50000 });
  ok('a linked void invoice is not picked (goes to review)', v.invoiceId === null && v.why === 'linked_invoice_closed' && v.closedInvoiceId === 'inv1', v);
  const c = L.pickInvoice([Object.assign({}, base, { status: 'cancelled', stripeCreditKeys: ['ch_1'] })], { chargeId: 'ch_1', amountCents: 50000 });
  ok('...nor a cancelled one matched by charge', c.invoiceId === null && c.why === 'linked_invoice_closed', c);
  const book = read('functions/stripe-ledger.js');
  ok('the ledger returns needsReview for it before booking anything',
    /pick\.why === 'linked_invoice_closed'\)\s*\{\s*return \{ invoiceId: null, created: false, credited: false, why: pick\.why, needsReview: true/.test(book));
}

// 2. stripe.js
{
  const src = read('functions/stripe.js');
  const m = src.match(/function invoiceIsClosed\(inv\) \{[\s\S]*?\n\}/);
  ok('invoiceIsClosed is defined', !!m);
  // eslint-disable-next-line no-new-func
  const isClosed = m ? new Function(m[0] + '\nreturn invoiceIsClosed;')() : () => null;
  ok('void, cancelled and deleted are closed', isClosed({ status: 'void' }) && isClosed({ status: 'Cancelled' }) && isClosed({ status: 'sent', deleted: true }));
  ok('sent, partial, paid and draft are not', !isClosed({ status: 'sent' }) && !isClosed({ status: 'partial' }) && !isClosed({ status: 'paid' }) && !isClosed({ status: 'draft' }) && !isClosed(null));

  const link = src.indexOf("exports.createStripePaymentLink");
  const refuse = src.indexOf("if (invoiceIsClosed(invoice)) {", link);
  const ky = src.indexOf('KyPayLinkGate.kyPayLinkGate({', link);
  const stripeCall = src.indexOf('getStripe()', link);
  ok('the pay link refuses a closed invoice before the KY gate and any Stripe call', link > 0 && refuse > link && refuse < ky && refuse < stripeCall, [link, refuse, ky, stripeCall]);
  ok('...with a 409 that says nothing was charged', /status\(409\)\.json\(\{ error: 'This invoice is void or cancelled, so it cannot take a payment\. Nothing was charged\.', code: 'INVOICE_CLOSED' \}\)/.test(src));

  const tx = src.indexOf("const creditResult = await db.runTransaction(async (tx) => {");
  const skip = src.indexOf("if (inv.deleted === true || /^(void|cancelled)$/i.test(String(inv.status || ''))) return { skipped: 'closed'", tx);
  const write = src.indexOf('tx.update(invRef, {', tx);
  ok('the webhook skips a closed invoice inside the transaction, before writing', tx > 0 && skip > tx && skip < write, [tx, skip, write]);
  const branch = src.indexOf("creditResult.skipped === 'closed'");
  ok('...and alerts the invoice\'s creator (not credited)', branch > 0 && /source: 'stripe_closed_invoice'/.test(src.slice(branch, branch + 1500)) && /NOT recorded/.test(src.slice(branch, branch + 1500)));
}

// 2b. The webhook's real credit transaction, cut out of stripe.js (as
// tests/markpaid-concurrent-payments-2026-10-05.test.js does).
(async () => {
  const src = read('functions/stripe.js').replace(/\r\n/g, '\n');
  const A = 'const creditResult = await db.runTransaction(async (tx) => {';
  const a = src.indexOf(A), e = src.indexOf('\n          });', a);
  // eslint-disable-next-line no-new-func
  const credit = new Function('tx', 'invRef', 'paymentIntent', 'metadata', 'claimedUserId', 'FieldValue', 'creditedOnOtherInvoice', 'invoiceId',
    'return (async () => {' + src.slice(a + A.length, e) + '\n})();');
  const FV = { serverTimestamp: () => 'ts', arrayUnion: (...x) => x };
  async function pay(inv) {
    let wrote = null;
    const tx = { get: async () => ({ exists: true, data: () => inv }), update: (_r, d) => { wrote = d; } };
    const out = await credit(tx, {}, { id: 'pi_1', amount_received: 50000 }, { invoiceId: 'inv1' }, null, FV, async () => null, 'inv1');
    return { out, wrote };
  }
  const v = await pay({ status: 'void', total: 500, balanceDue: 500, amountPaid: 0, createdBy: 'u1', leadId: 'L1' });
  ok('webhook: a payment on a void invoice is skipped and nothing is written', v.out.skipped === 'closed' && v.wrote === null && v.out.createdBy === 'u1', v);
  const s2 = await pay({ status: 'sent', total: 500, balanceDue: 500, amountPaid: 0, createdBy: 'u1' });
  ok('control: the same payment on a sent invoice is credited as paid', s2.out.credited === true && s2.wrote && s2.wrote.status === 'paid', s2.out);
  finish();
})();

// 3. Sending
{
  const em = read('functions/email-functions.js');
  const guard = em.indexOf("req.body.kind === 'invoice' && /^(void|cancelled)$/i.test(String(invoice.status || ''))");
  const sendAt = em.indexOf('SendGuard.recipientOnRecord(to, lead, invoice)');
  ok('sendEmail refuses an invoice email for a void invoice before sending', guard > 0 && guard < sendAt, [guard, sendAt]);
  const ip = read('docs/pro/js/invoice-pipeline.js');
  const fn = ip.indexOf('async function sendInvoice(invoiceId, method)');
  const g = ip.indexOf("if (/^(void|cancelled)$/.test(invoice.status)) throw", fn);
  const lock = ip.indexOf("status: 'sending'", fn);
  ok('sendInvoice refuses a void invoice before taking the send lock', fn > 0 && g > fn && (lock === -1 || g < lock), [fn, g, lock]);
}

function finish() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
}
