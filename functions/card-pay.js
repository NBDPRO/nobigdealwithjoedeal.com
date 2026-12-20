/**
 * functions/card-pay.js — the homeowner's card page with the credit-card-only fee (2026-12-19, J-034).
 * documentation/projects/CARD-PAY-LIVE-2026-12-19.md · rules: card-pay-logic.js · fee: card-fee.js
 *
 * Three homeowner endpoints, token-authenticated like portal.js (portal_tokens/{token}):
 *   cardPayStart   → what is due now + a PaymentIntent for it (no fee yet). The client secret is
 *                    NOT sent: the browser can only make a PaymentMethod, never confirm.
 *   cardPayQuote   → { paymentIntentId, paymentMethodId }: reads the card's funding type from
 *                    Stripe (credit / debit / prepaid), asks Stripe whether a surcharge is allowed
 *                    on it, works out the fee, puts it on the PaymentIntent as
 *                    amount_details[surcharge] and returns the fee line to show BEFORE Pay.
 *   cardPayConfirm → { paymentIntentId, paymentMethodId, agreedTotalCents }: confirms on the
 *                    server, only for the card that was quoted and the total the homeowner saw.
 *
 * SWITCHED OFF: every endpoint answers 404 CARD_PAY_OFF before reading anything while
 * card-fee.js CHARGING_LIVE is false. Then, per request: flag docCardFeeV1 on for the NBD
 * account, NBD platform account only (no Connect tenant), the company's private card settings
 * set (cardFeeConfig/{companyId}: publishableKey, costPctBps, costFixedCents — admin-only, default
 * deny in firestore.rules), no Kentucky insurance hold, a signed agreement, nothing in flight.
 * The fee is 0 unless every card-fee.js gate passes, a completed e-sign contract carries the
 * card-fee stamp (card-fee-terms.js), Stripe says the card can carry it, and the company's cost
 * setting exists (fee = the lower of 3%, the signed percent and the cost of taking the card).
 *
 * The webhook (stripe.js invoiceWebhook) credits the invoice the PRINCIPAL only and records the
 * fee on the payment entry (card-pay-logic.js creditSplit). Check, ACH, wire, Zelle and cash are
 * untouched: none of them passes through here.
 */
'use strict';

const { onRequest } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');

const CardFee = require('./card-fee');
const L = require('./card-pay-logic');
const CardFeeTerms = require('./card-fee-terms');
const KyLaw = require('./ky-insurance-law');
const InvoiceCharge = require('./invoice-charge');
const PayAgreementGate = require('./pay-agreement-gate-logic');
const PortalPay = require('./portal-pay');
const DE = require('./doc-evidence');
const { isNbdCompany } = require('./zelle-contact');
const { invoiceOwes } = require('./homeowner-progress');
const { portalTokenRefusal, portalLinkRefusal, portalTenant, recordInPortalTenant } = require('./portal-authz');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');

const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];
const RETURN_URL = 'https://nobigdealwithjoedeal.com/pro/card-pay.html';
const ID_RE = { pi: /^pi_[A-Za-z0-9]{8,64}$/, pm: /^pm_[A-Za-z0-9]{8,64}$/, token: /^[A-Za-z0-9]{10,64}$/ };

const MSG = {
  CARD_PAY_OFF: 'Card payments with this page are not switched on yet. Use the Pay Now button in your project page, or pay by check, bank transfer or Zelle.',
  FLAG_OFF: 'Card payments with this page are not switched on yet. Use the Pay Now button in your project page.',
  NOT_NBD: 'This page is not available for this company. Use the Pay Now button in your project page.',
  NOT_CONFIGURED: 'Card payments are not set up yet. Use the Pay Now button in your project page.',
  KY_HOLD: 'Nothing can be paid yet on this job. Your project page shows when payment opens.',
  NO_SIGNED_AGREEMENT: 'Payment opens once the agreement is signed. Nothing was charged.',
  BANK_PAYMENT_PROCESSING: 'A bank payment on this invoice is still processing, so there is nothing to pay right now.',
  NOTHING_DUE: 'Nothing is due right now.',
  UNREADABLE: 'We could not check this payment just now. Nothing was charged. Please try again in a minute.',
  CARD_CHANGED: 'The card changed after the fee was shown. Nothing was charged. Please enter the card again.',
  TOTAL_CHANGED: 'The amount changed. Nothing was charged. Please reload this page.',
  NOT_CARD: 'Please use a card on this page. Bank payments are on your project page.',
};

let _stripe = null;
function stripeClient() {
  if (_stripe) return _stripe;
  const { secretValue } = require('./integrations/_shared'); // '__unset__' stub / blank → null
  const key = secretValue(STRIPE_SECRET_KEY);
  if (!key) throw new Error('STRIPE_SECRET_KEY is empty/unset');
  const Stripe = require('stripe');
  _stripe = new Stripe(key, { apiVersion: '2023-10-16', maxNetworkRetries: 2, timeout: 20000 });
  return _stripe;
}
const PREVIEW = { apiVersion: L.SURCHARGE_API_VERSION };

function refuse(res, status, code, extra) {
  res.status(status).json(Object.assign({ error: MSG[code] || MSG.UNREADABLE, code }, extra || {}));
}

/**
 * The fee percent the job's signed contract allows: the cardFeeTerms stamp on a COMPLETED e-sign
 * envelope (card-fee-terms.js: the built-in contract when its fee paragraph printed, or an uploaded
 * PDF template with the fee addendum). 0 = no fee. Fails closed (0) on a read error.
 */
async function signedCardFeePct(db, leadId, tenantKey) {
  try {
    const snap = await db.collection('esign_envelopes').where('leadId', '==', leadId).where('status', '==', 'completed').limit(20).get();
    return CardFeeTerms.signedPct(snap.docs.map((d) => d.data() || {}), tenantKey);
  } catch (e) {
    logger.warn('cardPay: contract read failed, no fee', { leadId, err: e && e.message });
    return 0;
  }
}

/**
 * Everything one request needs, read on the server. { refusal: {status, code} } or the context.
 * The invoice is the one the portal's Balance card shows (newest the homeowner still owes).
 */
async function loadContext(db, token) {
  if (typeof token !== 'string' || !ID_RE.token.test(token)) return { refusal: { status: 400, code: 'bad_token' } };
  const tokSnap = await db.doc('portal_tokens/' + token).get();
  const tok = tokSnap.exists ? tokSnap.data() : null;
  const tr = portalTokenRefusal(tok, Date.now());
  if (tr) return { refusal: { status: tr.status, code: tr.code } };
  if (tok.purpose === 'preview') return { refusal: { status: 403, code: 'NOT_NBD' } };
  const leadSnap = await db.doc('leads/' + tok.leadId).get();
  const lead = leadSnap.exists ? (leadSnap.data() || {}) : null;
  const lr = portalLinkRefusal(tok, lead, Date.now());
  if (lr) return { refusal: { status: lr.status, code: lr.code } };
  const tenantKey = String(lead.companyId || tok.ownerUid || '');
  const tenant = portalTenant(tok, lead);
  const invSnap = await db.collection('invoices').where('leadId', '==', tok.leadId).limit(20).get();
  const owed = invSnap.docs.map((d) => Object.assign({ _id: d.id }, d.data()))
    .filter((inv) => recordInPortalTenant(inv, ['createdBy'], tenant))
    .filter(invoiceOwes)
    .sort((a, b) => (b.createdAt && b.createdAt.toMillis ? b.createdAt.toMillis() : 0) - (a.createdAt && a.createdAt.toMillis ? a.createdAt.toMillis() : 0))[0] || null;
  const [profSnap, cfgSnap, flagOn] = await Promise.all([
    db.collection('companyProfile').doc(tenantKey || '_none').get(),
    db.collection('cardFeeConfig').doc(tenantKey || '_none').get(),
    DE.flagForUid(db, tenantKey, { flag: CardFee.FLAG_NAME }),
  ]);
  const profile = profSnap.exists ? (profSnap.data() || {}) : {};
  const cfg = cfgSnap.exists ? (cfgSnap.data() || {}) : {};
  let tz = KyLaw.DEFAULT_TIME_ZONE;
  try { tz = KyLaw.resolveTimeZone(profile); } catch (_) { /* default zone */ }
  const hold = owed ? KyLaw.payLinkHold(lead, owed, Date.now(), tz) : null;
  let agreementOk = false;
  if (owed) {
    const ag = await PayAgreementGate.payAgreementGate({
      invoice: owed,
      readLead: async () => lead,
      hasSignEvent: async (id) => !(await db.collection('job_events').where('leadId', '==', id)
        .where('event', 'in', PayAgreementGate.SIGN_EVENTS).limit(1).get()).empty,
      readEstimate: async (id) => { const s = await db.collection('estimates').doc(id).get(); return s.exists ? (s.data() || {}) : null; },
      hasSignedEmergencyForm: async (id) => (await db.collection('leads').doc(id).collection('documents')
        .where('type', '==', PayAgreementGate.ESR_TYPE).get()).docs.some((d) => PayAgreementGate.isSignedEmergencyForm(d.data())),
    });
    agreementOk = ag.ok === true;
  }
  const due = owed ? InvoiceCharge.chargeDueNow(owed) : { kind: 'none', chargeCents: 0 };
  const refusalCode = L.startRefusal({
    chargingLive: CardFee.CHARGING_LIVE, flagOn, isNbd: isNbdCompany(tenantKey), publishableKey: cfg.publishableKey,
    kyHeld: !!(hold && hold.held), agreementOk, chargeKind: due.kind, chargeCents: due.chargeCents,
    achPendingCents: owed ? PortalPay.payExtras(owed).processingCents : 0,
  });
  if (refusalCode) return { refusal: { status: refusalCode === 'NOTHING_DUE' ? 409 : 403, code: refusalCode } };
  return { tok, lead, tenantKey, invoice: owed, invoiceId: owed._id, profile, cfg, due };
}

/** The fee inputs that come from the job (state, payment source, contract paragraph, percent). */
async function feeInputs(db, ctx) {
  const where = DE.clauseContextFor(KyLaw, ctx.lead, {});
  const terms = ctx.profile.paymentTerms && typeof ctx.profile.paymentTerms === 'object' ? ctx.profile.paymentTerms : {};
  const signedPct = await signedCardFeePct(db, ctx.tok.leadId, ctx.tenantKey);
  const nowPct = Number(terms.cardFeePct) || 0;
  return {
    // Never more than the signed contract allows, never more than the company charges today.
    state: where.state, paymentSource: where.paymentSource, cardFeePct: Math.min(nowPct, signedPct),
    contractHasClause: signedPct > 0,
    costCfg: { costPctBps: ctx.cfg.costPctBps, costFixedCents: ctx.cfg.costFixedCents },
  };
}

const OPTS = { cors: CORS_ORIGINS, secrets: [STRIPE_SECRET_KEY], invoker: 'public', maxInstances: 10, concurrency: 20, timeoutSeconds: 30, memory: '256MiB' };

function wrap(name, handler) {
  return async (req, res) => {
      if (req.method !== 'POST') { res.status(405).end(); return; }
      // The switch first: while it is off nothing is read and nothing is said about a fee.
      if (!CardFee.CHARGING_LIVE) { refuse(res, 404, 'CARD_PAY_OFF'); return; }
      if (!(await httpRateLimit(req, res, name + ':ip', 20, 60_000))) return;
      const db = getFirestore();
      let ctx;
      try { ctx = await loadContext(db, (req.body && req.body.token) || ''); }
      catch (e) { logger.error(name + ': context read failed', { err: e && e.message }); refuse(res, 503, 'UNREADABLE'); return; }
      if (ctx.refusal) { refuse(res, ctx.refusal.status, ctx.refusal.code); return; }
      try { await handler(req, res, db, ctx); }
      catch (e) {
        logger.error(name + ' failed', { invoiceId: ctx.invoiceId, err: e && e.message, type: e && e.type });
        refuse(res, 502, 'UNREADABLE');
      }
    };
}

exports.cardPayStart = onRequest(OPTS, wrap('cardPayStart', async (req, res, db, ctx) => {
  const stripe = stripeClient();
  const base = ctx.due.chargeCents;
  const paidCents = Math.round((Number(ctx.invoice.amountPaid) || 0) * 100);
  // One PaymentIntent per invoice, amount and paid-so-far: a reload reuses it (Stripe idempotency).
  const pi = await stripe.paymentIntents.create({
    amount: base, currency: 'usd', payment_method_types: ['card'],
    description: 'Invoice ' + String(ctx.invoice.invoiceNumber || ctx.invoiceId).slice(0, 40),
    metadata: Object.assign({ invoiceId: ctx.invoiceId, leadId: String(ctx.tok.leadId), companyId: ctx.tenantKey, userId: String(ctx.invoice.createdBy || '') },
      L.quoteMetadata({ totalCents: base, feeCents: 0, pct: 0, funding: 'unknown' }, '', ctx.due.kind)),
  }, Object.assign({ idempotencyKey: ['cardpay', L.VERSION, ctx.invoiceId, base, paidCents].join('-') }, PREVIEW));
  const inputs = await feeInputs(db, ctx);
  res.json({
    paymentIntentId: pi.id, publishableKey: ctx.cfg.publishableKey, baseCents: base, kind: ctx.due.kind,
    invoiceNumber: String(ctx.invoice.invoiceNumber || '').slice(0, 40) || null,
    disclosure: CardFee.disclosureLine({ flagOn: true, cardFeePct: inputs.cardFeePct, contractHasClause: inputs.contractHasClause,
      state: inputs.state, paymentSource: inputs.paymentSource }),
    terms: { url: PayAgreementGate.TERMS_URL, text: PayAgreementGate.TERMS_ACCEPTANCE_TEXT },
  });
}));

exports.cardPayQuote = onRequest(OPTS, wrap('cardPayQuote', async (req, res, db, ctx) => {
  const b = req.body || {};
  if (!ID_RE.pi.test(String(b.paymentIntentId || '')) || !ID_RE.pm.test(String(b.paymentMethodId || ''))) { refuse(res, 400, 'bad_request'); return; }
  const stripe = stripeClient();
  const [pi, pm] = await Promise.all([
    stripe.paymentIntents.retrieve(b.paymentIntentId, {}, PREVIEW),
    stripe.paymentMethods.retrieve(b.paymentMethodId),
  ]);
  const md = pi.metadata || {};
  if (md[L.META.marker] !== L.VERSION || md.invoiceId !== ctx.invoiceId || Number(md[L.META.base]) !== ctx.due.chargeCents) { refuse(res, 409, 'TOTAL_CHANGED'); return; }
  if (['requires_payment_method', 'requires_confirmation'].indexOf(pi.status) === -1) { refuse(res, 409, 'TOTAL_CHANGED'); return; }
  if (!pm || pm.type !== 'card' || !pm.card) { refuse(res, 400, 'NOT_CARD'); return; }
  const funding = String(pm.card.funding || 'unknown');
  // Attach the card and ask Stripe whether this card can carry a surcharge (status, maximum_amount).
  // A surcharge amount (0 here) is sent every time, so Stripe answers for THIS card, not the last one;
  // enforce_validation can be set once only.
  const enforceSet = !!(pi.amount_details && pi.amount_details.surcharge && pi.amount_details.surcharge.enforce_validation === 'enabled');
  const probe = await stripe.paymentIntents.update(pi.id, {
    payment_method: pm.id, amount: ctx.due.chargeCents,
    amount_details: { surcharge: Object.assign({ amount: 0 }, enforceSet ? {} : { enforce_validation: 'enabled' }) },
    metadata: L.quoteMetadata({ totalCents: ctx.due.chargeCents, feeCents: 0, pct: 0, funding }, '', ctx.due.kind),
  }, PREVIEW);
  const sur = (probe.amount_details && probe.amount_details.surcharge) || {};
  const inputs = await feeInputs(db, ctx);
  const q = L.quoteFee(Object.assign({ baseCents: ctx.due.chargeCents, funding, stripeStatus: sur.status, stripeMaxCents: sur.maximum_amount }, inputs));
  const upd = { amount: q.totalCents, metadata: L.quoteMetadata(q, pm.id, ctx.due.kind) };
  if (q.feeCents > 0) upd.amount_details = { surcharge: { amount: q.feeCents } };
  await stripe.paymentIntents.update(pi.id, upd, PREVIEW);
  logger.info('cardPay_quote', { invoiceId: ctx.invoiceId, funding, feeCents: q.feeCents, reason: q.reason });
  res.json({ feeCents: q.feeCents, totalCents: q.totalCents, baseCents: ctx.due.chargeCents, funding: q.funding, line: L.quoteLine(q) });
}));

exports.cardPayConfirm = onRequest(OPTS, wrap('cardPayConfirm', async (req, res, db, ctx) => {
  const b = req.body || {};
  if (!ID_RE.pi.test(String(b.paymentIntentId || '')) || !ID_RE.pm.test(String(b.paymentMethodId || ''))) { refuse(res, 400, 'bad_request'); return; }
  if (b.agreeTerms !== true) { refuse(res, 400, 'terms_required', { error: 'Please tick the box to agree to the payment terms.' }); return; }
  const stripe = stripeClient();
  const [pi, pm] = await Promise.all([
    stripe.paymentIntents.retrieve(b.paymentIntentId, {}, PREVIEW),
    stripe.paymentMethods.retrieve(b.paymentMethodId),
  ]);
  const why = L.confirmRefusal({ pi, invoiceId: ctx.invoiceId, pmId: b.paymentMethodId,
    agreedTotalCents: Math.round(Number(b.agreedTotalCents)), fundingNow: pm && pm.card ? pm.card.funding : '' });
  if (why) { logger.warn('cardPay_confirm_refused', { invoiceId: ctx.invoiceId, why }); refuse(res, 409, why === 'CARD_CHANGED' || why === 'NOT_CREDIT_NOW' ? 'CARD_CHANGED' : 'TOTAL_CHANGED', { reason: why }); return; }
  // Still exactly what is due now (a payment may have landed since the quote).
  if (Number(pi.metadata[L.META.base]) !== ctx.due.chargeCents) { refuse(res, 409, 'TOTAL_CHANGED'); return; }
  const fee = Number(pi.metadata[L.META.fee]) || 0;
  const done = await stripe.paymentIntents.confirm(pi.id, Object.assign(
    // No portal token in the return address: it would travel to Stripe. The page keeps it in sessionStorage.
    { return_url: RETURN_URL + '?paid=1' },
    fee > 0 ? { amount_details: { surcharge: { amount: fee } } } : {}
  ), PREVIEW);
  logger.info('cardPay_confirmed', { invoiceId: ctx.invoiceId, status: done.status, feeCents: fee });
  res.json({ status: done.status, clientSecret: done.status === 'requires_action' ? done.client_secret : null,
    totalCents: done.amount, feeCents: fee });
}));

// Pure helpers for tests (non-enumerable, never a deploy target).
Object.defineProperty(exports, '_test', { value: { loadContext, signedCardFeePct, MSG }, enumerable: false });
