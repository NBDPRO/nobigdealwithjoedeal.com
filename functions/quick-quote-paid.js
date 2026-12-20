'use strict';
/**
 * Quick Quote: mark the quote paid when its card link is paid (J-021,
 * Joe 2026-12-14).
 *
 * The Quick Quote card link (functions/quick-quote.js actionLink) is a Stripe
 * Payment Link whose payment intent carries metadata nbdProduct
 * 'quick_quote' and the quoteId. invoiceWebhook (functions/stripe.js) hands
 * every payment_intent.succeeded with that metadata here.
 *
 * Metadata is only a pointer: the quote is marked paid only when the
 * payment matches the link the quote saved — same lead, same live/test mode,
 * and the amount received equals the link's total to the cent. Anything else
 * is logged and left alone, so a stray or mismatched payment never marks a
 * quote paid. Idempotent on the payment intent id (a Stripe retry, or the
 * same event twice, writes once).
 *
 * Writes only to estimates/{quoteId}: quickQuote.paid and the quote status
 * ('Paid', or 'Deposit paid' for the deposit link). No invoice, no ledger
 * entry (stripe-ledger.js already records the money).
 */

function decide(est, pi) {
  const meta = (pi && pi.metadata) || {};
  if (!est) return { mark: false, reason: 'quote_not_found' };
  const qq = est.quickQuote || {};
  const link = qq.paymentLink || null;
  if (!link) return { mark: false, reason: 'no_saved_link' };
  if (qq.paid && qq.paid.paymentIntentId === pi.id) return { mark: false, reason: 'already_marked' };
  if (meta.leadId && est.leadId && meta.leadId !== est.leadId) return { mark: false, reason: 'lead_mismatch' };
  if ((pi.livemode === true) !== (link.livemode === true)) return { mark: false, reason: 'mode_mismatch' };
  const received = Math.round(Number(pi.amount_received != null ? pi.amount_received : pi.amount));
  const expected = Math.round(Number(link.totalCents));
  if (!Number.isFinite(received) || !Number.isFinite(expected) || received !== expected) {
    return { mark: false, reason: 'amount_mismatch', received, expected };
  }
  if (String(pi.currency || 'usd').toLowerCase() !== 'usd') return { mark: false, reason: 'currency_mismatch' };
  const choice = link.choice || meta.choice || null;
  return {
    mark: true,
    status: choice === 'deposit' ? 'Deposit paid' : 'Paid',
    paid: {
      paymentIntentId: pi.id,
      choice,
      amountCents: Math.round(Number(link.amountCents) || 0),
      feeCents: Math.round(Number(link.feeCents) || 0),
      totalCents: received,
      livemode: pi.livemode === true,
    },
  };
}

async function markPaid(db, pi, opts) {
  const o = opts || {};
  const logger = o.logger || console;
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const quoteId = pi && pi.metadata && pi.metadata.quoteId;
  if (!quoteId || typeof quoteId !== 'string' || quoteId.indexOf('/') >= 0) {
    logger.warn('quickQuote paid_bad_quote_id', { pi: pi && pi.id });
    return { marked: false, reason: 'bad_quote_id' };
  }
  const ref = db.collection('estimates').doc(quoteId);
  const out = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const est = snap.exists ? snap.data() : null;
    const d = decide(est, pi);
    if (!d.mark) return d;
    d.paid.paidAtMs = now();
    tx.set(ref, { status: d.status, quickQuote: { paid: d.paid } }, { merge: true });
    return d;
  });
  if (out.mark) {
    logger.info('quickQuote paid', { quoteId, pi: pi.id, choice: out.paid.choice, totalCents: out.paid.totalCents, livemode: out.paid.livemode });
    return { marked: true, status: out.status };
  }
  const log = out.reason === 'already_marked' ? 'info' : 'warn';
  logger[log]('quickQuote paid_not_marked', { quoteId, pi: pi.id, reason: out.reason, received: out.received, expected: out.expected });
  return { marked: false, reason: out.reason };
}

module.exports = { decide, markPaid };
