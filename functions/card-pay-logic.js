/**
 * card-pay-logic.js — live credit-card fee charging, the pure rules (2026-12-19, J-034).
 * documentation/projects/CARD-PAY-LIVE-2026-12-19.md
 *
 * The fee itself is card-fee.js computeCardFee (3% on CREDIT cards only, never debit or prepaid,
 * none on Kentucky insurance-paid jobs, only on contracts that carried the card-fee paragraph,
 * capped at the cost of accepting the card). This module adds what a live charge needs around it:
 *   - startRefusal      may this invoice be paid on the card page now? (every gate, fail closed)
 *   - costCapCents      the fee that equals the cost of accepting the card, from the company's
 *                       PRIVATE cost setting (never in this repo); no setting = no fee
 *   - quoteFee          the fee for one card, given its funding type and Stripe's own answer
 *   - quoteMetadata     what the PaymentIntent carries so the webhook can split the money
 *   - confirmRefusal    the server-side confirm only charges exactly what the homeowner saw
 *   - creditSplit       webhook: the invoice is credited the PRINCIPAL; the fee is kept apart
 *   - refundSplit       a refund's fee share, pro rata (a full refund returns the whole fee)
 *
 * Money is integer cents. Nothing here talks to Stripe or Firestore.
 */
'use strict';

const CardFee = require('./card-fee');

const VERSION = 'v1';
const META = {
  marker: 'nbdCardPay', base: 'nbdBaseCents', fee: 'nbdCardFeeCents', pct: 'nbdCardFeePct',
  funding: 'nbdFunding', pm: 'nbdPmId', kind: 'nbdChargeKind',
};
// The Stripe API version that carries amount_details[surcharge] (public preview, fetched 2026-12-19:
// https://docs.stripe.com/payments/cards/surcharge). Only the card page's own calls use it.
const SURCHARGE_API_VERSION = '2026-03-25.preview';

function _int(v) {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  return Number.isFinite(n) && Math.floor(n) === n ? n : NaN;
}

/**
 * Why the card page must refuse, or '' when it may take a card. Order matters: the switch first,
 * so nothing is read or said while charging is off.
 * o = { chargingLive, flagOn, isNbd, publishableKey, kyHeld, agreementOk, chargeKind, chargeCents, achPendingCents }
 */
function startRefusal(o) {
  const x = o || {};
  if (x.chargingLive !== true) return 'CARD_PAY_OFF';
  if (x.flagOn !== true) return 'FLAG_OFF';
  if (x.isNbd !== true) return 'NOT_NBD';
  if (!/^pk_(live|test)_[A-Za-z0-9]{10,}$/.test(String(x.publishableKey || ''))) return 'NOT_CONFIGURED';
  if (['deposit', 'balance', 'milestone'].indexOf(x.chargeKind) === -1) return 'NOTHING_DUE';
  const c = _int(x.chargeCents);
  if (!(c > 0)) return 'NOTHING_DUE';
  if (x.kyHeld !== false) return 'KY_HOLD';
  if (x.agreementOk !== true) return 'NO_SIGNED_AGREEMENT';
  if (Number(x.achPendingCents) > 0) return 'BANK_PAYMENT_PROCESSING';
  return '';
}

/**
 * The fee that equals what it costs to accept a card payment of base + fee, from the company's
 * private setting { costPctBps, costFixedCents } (basis points, cents). Solves
 * fee = (base + fee) * pct + fixed, rounded DOWN so the fee never exceeds the cost.
 * null when the setting is missing or unreadable: the caller then charges no fee.
 */
function costCapCents(baseCents, cfg) {
  const b = _int(baseCents);
  const c = cfg || {};
  const bps = _int(c.costPctBps), fixed = _int(c.costFixedCents);
  if (!(b > 0) || !(bps >= 0) || bps >= 10000 || !(fixed >= 0)) return null;
  if (bps === 0 && fixed === 0) return null;
  return Math.floor((b * bps + fixed * 10000) / (10000 - bps));
}

/**
 * The fee for one card. o = { baseCents, funding, cardFeePct, state, paymentSource,
 * contractHasClause, costCfg, stripeStatus, stripeMaxCents }
 * stripeStatus / stripeMaxCents: Stripe's own surcharge answer for the attached card
 * (amount_details.surcharge.status / maximum_amount). 'unavailable' = no fee; the fee never
 * exceeds Stripe's maximum. -> { feeCents, totalCents, reason, pct, funding }
 */
function quoteFee(o) {
  const x = o || {};
  const base = _int(x.baseCents);
  const funding = String(x.funding == null ? '' : x.funding).trim().toLowerCase();
  const out = (fee, reason) => ({ feeCents: fee, totalCents: (base > 0 ? base : 0) + fee, reason,
    pct: fee > 0 ? Math.min(Number(x.cardFeePct) || 0, CardFee.MAX_PCT) : 0, funding: funding || 'unknown' });
  const r = CardFee.computeCardFee({ amountCents: base, funding, cardFeePct: x.cardFeePct, state: x.state,
    paymentSource: x.paymentSource, contractHasClause: x.contractHasClause });
  if (r.reason !== 'OK') return out(0, r.reason);
  const cap = costCapCents(base, x.costCfg);
  if (cap == null) return out(0, 'COST_UNSET');
  let fee = Math.min(r.feeCents, cap);
  if (x.stripeStatus !== 'available') return out(0, 'STRIPE_UNAVAILABLE');
  const max = _int(x.stripeMaxCents);
  if (max >= 0 && max < fee) fee = max;
  if (!(fee > 0)) return out(0, 'COST_ZERO');
  return out(fee, 'OK');
}

/** The metadata the PaymentIntent carries after a quote (strings: Stripe stores strings). */
function quoteMetadata(q, pmId, chargeKind) {
  const m = {};
  m[META.marker] = VERSION;
  m[META.base] = String(q.totalCents - q.feeCents);
  m[META.fee] = String(q.feeCents);
  m[META.pct] = String(q.pct || 0);
  m[META.funding] = String(q.funding || 'unknown');
  m[META.pm] = String(pmId || '');
  if (chargeKind) m[META.kind] = String(chargeKind);
  return m;
}

/**
 * Why the server must NOT confirm, or ''. The confirm charges only the card that was quoted, for
 * exactly the total the homeowner saw (agreedTotalCents), on the invoice this link belongs to.
 * o = { pi, invoiceId, pmId, agreedTotalCents, fundingNow }
 */
function confirmRefusal(o) {
  const x = o || {};
  const pi = x.pi || {};
  const md = pi.metadata || {};
  if (md[META.marker] !== VERSION) return 'NOT_CARD_PAY';
  if (!x.invoiceId || md.invoiceId !== x.invoiceId) return 'WRONG_INVOICE';
  if (['requires_confirmation', 'requires_payment_method'].indexOf(pi.status) === -1) return 'NOT_CONFIRMABLE';
  const pmOnIntent = pi.payment_method && typeof pi.payment_method === 'object' ? pi.payment_method.id : pi.payment_method;
  if (!x.pmId || pmOnIntent !== x.pmId || md[META.pm] !== x.pmId) return 'CARD_CHANGED';
  const base = _int(md[META.base]), fee = _int(md[META.fee]);
  if (!(base > 0) || !(fee >= 0)) return 'BAD_QUOTE';
  if (_int(pi.amount) !== base + fee || _int(x.agreedTotalCents) !== base + fee) return 'TOTAL_CHANGED';
  const fNow = String(x.fundingNow == null ? '' : x.fundingNow).trim().toLowerCase();
  if (fee > 0 && fNow !== 'credit') return 'NOT_CREDIT_NOW';
  if (fNow !== String(md[META.funding] || '')) return 'CARD_CHANGED';
  return '';
}

/**
 * Webhook: how a succeeded PaymentIntent splits. null for every payment that did not come from the
 * card page (the old crediting is unchanged for them). Otherwise
 * { principalCents, feeCents, pct, funding, review } — principal is what goes on the invoice.
 * review: true when the charge does not match the quote (a different card, or another amount):
 * the fee is then still kept off the invoice and the payment is flagged for the owner.
 */
function creditSplit(pi) {
  const p = pi || {};
  const md = p.metadata || {};
  if (md[META.marker] !== VERSION) return null;
  const received = _int(p.amount_received);
  const base = _int(md[META.base]);
  let fee = _int(md[META.fee]);
  if (!(fee >= 0)) fee = 0;
  const pmOnIntent = p.payment_method && typeof p.payment_method === 'object' ? p.payment_method.id : p.payment_method;
  const pmOk = !md[META.pm] || pmOnIntent === md[META.pm];
  if (!(received > 0)) return { principalCents: 0, feeCents: 0, pct: 0, funding: String(md[META.funding] || 'unknown'), review: true };
  if (base > 0 && received === base + fee) {
    return { principalCents: base, feeCents: fee, pct: fee > 0 ? Number(md[META.pct]) || 0 : 0,
      funding: String(md[META.funding] || 'unknown'), review: !pmOk };
  }
  // Not what was quoted: never credit the fee as invoice money, never credit a negative.
  const keepFee = Math.min(fee, received);
  return { principalCents: received - keepFee, feeCents: keepFee, pct: keepFee > 0 ? Number(md[META.pct]) || 0 : 0,
    funding: String(md[META.funding] || 'unknown'), review: true };
}

/**
 * A refund of refundCents on a card-page charge of chargeCents that carried feeCents.
 * -> { principalCents, feeCents }: the fee share is pro rata (Stripe's own example: $60.90 back of
 * a $101.50 charge with a $1.50 fee = $60.00 + $0.90), a full refund returns the whole fee.
 */
function refundSplit(chargeCents, feeCents, refundCents) {
  const t = _int(chargeCents), f = _int(feeCents), r = _int(refundCents);
  if (!(r > 0)) return { principalCents: 0, feeCents: 0 };
  if (!(t > 0) || !(f > 0)) return { principalCents: r, feeCents: 0 };
  if (r >= t) return { principalCents: r - f, feeCents: f };
  const share = Math.min(f, Math.floor((f * r * 2 + t) / (t * 2)));
  return { principalCents: r - share, feeCents: share };
}

/** The pay page's fee line for one quote (shown BEFORE the Pay button). */
function quoteLine(q) {
  const money = (c) => '$' + (Math.round(c) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (q && q.feeCents > 0) {
    // "Credit card fee" is Joe's pick (2026-12-21), matching the PAY-7 contract paragraph; attorney check pending.
    return 'Credit card fee (' + String(Number(Number(q.pct).toFixed(2))) + '%): ' + money(q.feeCents) + '. Card total: ' + money(q.totalCents) + '.';
  }
  const f = q && q.funding;
  if (f === 'debit' || f === 'prepaid') return 'No credit card fee on a ' + f + ' card. Card total: ' + money(q.totalCents) + '.';
  return 'No credit card fee on this payment. Card total: ' + money(q ? q.totalCents : 0) + '.';
}

module.exports = {
  VERSION, META, SURCHARGE_API_VERSION,
  startRefusal, costCapCents, quoteFee, quoteMetadata, confirmRefusal, creditSplit, refundSplit, quoteLine,
};
