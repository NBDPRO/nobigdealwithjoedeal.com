/**
 * functions/stripe-duplicate-entry.js — take ONE duplicate CRM ledger entry
 * for a Stripe payment off an invoice, without touching Stripe (NBD-0181,
 * Joe 2026-12-15).
 *
 *   removeDuplicateStripeEntry (onCall, App Check enforced)
 *     { invoiceId, index, cents, atMs, dryRun = true }
 *     → { ok, dryRun, plan: { invoiceId, otherInvoiceId, cents, paymentIntentId,
 *          amountPaidBefore, amountPaidAfter, balanceDueAfter, statusAfter } }
 *
 * One Stripe payment intent was booked on two CRM invoices, so Total Paid
 * counted it twice. The Reverse button refuses Stripe entries (refunds happen
 * in Stripe), and Void refuses an invoice with money on it. A refund would be
 * wrong here: the customer paid once and the money is real. What is wrong is
 * the CRM's copy of it.
 *
 * WHAT IT WRITES. Like a reversal it never deletes: it APPENDS one negative
 * entry for the whole duplicate amount, on the duplicate's own date and method
 * (so every revenue reader, which sums payments[] with negatives, nets it out
 * on the right day), marked
 *   { reversal: true, duplicateOf: <the other invoice id>, reason, recordedBy }
 * and lowers amountPaid (balanceDue, status, paidAt, depositPaid follow). The
 * invoice keeps paidIntentIds and stripeCreditKeys, so neither the payment-link
 * path nor the Stripe ledger credits that payment on it again. Stripe is never
 * called. A record goes to payment_reversals with kind 'duplicate_stripe_entry'.
 *
 * WHEN. Only when the entry is a Stripe payment (method 'stripe', or a Stripe
 * ledger entry) naming a payment intent or charge, and the SAME payment is
 * still counted (a positive, unreversed entry with the same payment intent or
 * charge and the same amount, dated within 3 days) on another live invoice of
 * the same company, or earlier on this same invoice. Otherwise there is no
 * duplicate and nothing is written.
 *
 * WHO. The owner of the invoice's company only (payment-reversal.js
 * isCompanyOwner). dryRun defaults to TRUE: the caller sees the plan first.
 */
'use strict';

const { reversalPairs } = require('./reversal-pairs');
const { isCompanyOwner } = require('./payment-reversal');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NEAR_MS = 3 * 86400000;
const cents = (v) => Math.round((Number(v) || 0) * 100);
const dollars = (c) => Math.round(c) / 100;
function tsMs(v) {
  if (v == null) return NaN;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (v instanceof Date) return v.getTime();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  return new Date(v).getTime();
}

/** The Stripe identity of a payments[] entry: { pi, ch } or null. Pure. */
function stripeIdOf(p) {
  if (!p || !(cents(p.amount) > 0)) return null;
  const isStripe = p.method === 'stripe' || p.source === 'stripe_ledger';
  if (!isStripe) return null;
  const pi = typeof p.paymentIntentId === 'string' && p.paymentIntentId ? p.paymentIntentId : '';
  const ch = typeof p.stripeRef === 'string' && /^ch_/.test(p.stripeRef) ? p.stripeRef : '';
  return pi || ch ? { pi, ch } : null;
}

function sameStripePayment(a, b) {
  if (!a || !b) return false;
  return (!!a.pi && a.pi === b.pi) || (!!a.ch && a.ch === b.ch);
}

function liveInvoice(inv) {
  const st = String((inv && inv.status) || '').toLowerCase();
  return !!inv && inv.deleted !== true && st !== 'void' && st !== 'cancelled';
}

/**
 * Where else is the payment at invoice.payments[index] counted? Looks at the
 * same invoice (an earlier entry) and at `others` (the company's other
 * invoices, each { id, ...data }). → { invoiceId, index } or null. Pure.
 */
function findTwin(invoice, invoiceId, index, others) {
  const list = Array.isArray(invoice && invoice.payments) ? invoice.payments : [];
  const p = list[index];
  const id = stripeIdOf(p);
  if (!id) return null;
  const c = cents(p.amount);
  const at = tsMs(p.at);
  const near = (q) => {
    const t = tsMs(q.at);
    return !Number.isFinite(at) || !Number.isFinite(t) || Math.abs(t - at) <= NEAR_MS;
  };
  const twinIn = (pays, skipIndex) => {
    const pairs = reversalPairs(pays);
    for (let i = 0; i < pays.length; i++) {
      if (i === skipIndex || pairs.has(i)) continue;
      const q = pays[i];
      if (cents(q && q.amount) !== c || !near(q)) continue;
      if (sameStripePayment(id, stripeIdOf(q))) return i;
    }
    return -1;
  };
  // An earlier copy on this same invoice: the later one is the duplicate.
  const earlier = twinIn(list.slice(0, index), -1);
  if (earlier >= 0) return { invoiceId, index: earlier };
  for (const o of others || []) {
    if (!o || !o.id || o.id === invoiceId || !liveInvoice(o)) continue;
    const i = twinIn(Array.isArray(o.payments) ? o.payments : [], -1);
    if (i >= 0) return { invoiceId: o.id, index: i };
  }
  return null;
}

/** Why payments[index] cannot be removed as a duplicate, or '' when it can. Pure. */
function duplicateBlockedReason(invoice, index) {
  const inv = invoice || {};
  const list = Array.isArray(inv.payments) ? inv.payments : [];
  const p = list[index];
  if (!p || !Number.isInteger(index)) return 'That payment changed — reopen the invoice and try again';
  if (!(cents(p.amount) > 0)) return 'That entry is not a payment';
  if (!stripeIdOf(p)) return 'Only an online (Stripe) payment can be removed as a duplicate';
  if (reversalPairs(list).has(index)) return 'That payment is already reversed';
  if (!liveInvoice(inv)) return 'The invoice is voided';
  if (String(inv.status || '').toLowerCase() === 'sending') return 'The invoice is being sent — try again in a minute';
  return '';
}

/**
 * The invoice write that takes the duplicate at payments[index] off. Pure.
 * o = { others, by, now, invoiceId } → { entry, patch, twin, before, after }
 * throws Error(reason) when it cannot.
 */
function planDuplicateRemoval(invoice, index, o) {
  o = o || {};
  const why = duplicateBlockedReason(invoice, index);
  if (why) throw new Error(why);
  const inv = invoice || {};
  const twin = findTwin(inv, o.invoiceId, index, o.others);
  if (!twin) throw new Error('This payment is not recorded anywhere else, so it is not a duplicate. Nothing was changed.');
  const list = inv.payments.slice();
  const orig = list[index];
  const id = stripeIdOf(orig);
  const amtC = cents(orig.amount);
  const now = o.now instanceof Date ? o.now : new Date();
  const where = twin.invoiceId === o.invoiceId ? 'earlier on this invoice' : 'on invoice ' + twin.invoiceId;
  const entry = {
    amount: -dollars(amtC),
    at: orig.at,
    method: orig.method,
    reversal: true,
    duplicateOf: twin.invoiceId,
    reason: 'Duplicate of the same Stripe payment recorded ' + where + '. Stripe was not changed.',
    recordedBy: String(o.by || ''),
    recordedAt: now,
    paymentId: 'dup_' + index + '_' + tsMs(orig.at) + '_' + amtC,
  };
  if (id.pi) entry.paymentIntentId = id.pi;
  list.push(entry);
  // Readers pair a negative entry with the EARLIER identical positive one. Two
  // identical copies on this same invoice are the same payment, so either one
  // reading "reversed" nets the same money; anything else is refused.
  const paired = reversalPairs(list);
  const sameInvoiceTwin = twin.invoiceId === o.invoiceId && paired.get(twin.index) === list.length - 1;
  if (paired.get(index) !== list.length - 1 && !sameInvoiceTwin) {
    throw new Error('There is an identical earlier entry on this invoice — remove that one instead');
  }
  const totalC = cents(Math.max(0, Number(inv.total) || 0));
  const beforeC = cents(Math.max(0, Number(inv.amountPaid) || 0));
  const newPaidC = Math.max(0, beforeC - amtC);
  const balC = Math.max(0, totalC - newPaidC);
  const depositC = cents(Math.max(0, Number(inv.depositAmount) || 0));
  const paid = totalC > 0 && balC === 0 && newPaidC > 0;
  const prior = String(inv.status || '').toLowerCase();
  const unpaidStatus = (prior === 'paid' || prior === 'partial' || !prior) ? 'sent' : inv.status;
  const status = paid ? 'paid' : (newPaidC > 0 ? 'partial' : unpaidStatus);
  return {
    entry,
    twin,
    paymentIntentId: id.pi || null,
    chargeId: id.ch || null,
    cents: amtC,
    before: { amountPaid: dollars(beforeC), balanceDue: Number(inv.balanceDue) || 0, status: inv.status || null },
    after: { amountPaid: dollars(newPaidC), balanceDue: dollars(balC), status },
    patch: {
      payments: list,
      amountPaid: dollars(newPaidC),
      balanceDue: dollars(balC),
      depositPaid: depositC > 0 ? newPaidC >= depositC : newPaidC > 0,
      status,
      paidAt: paid ? (inv.paidAt == null ? null : inv.paidAt) : null,
      updatedAt: now,
    },
  };
}

/** The company's other invoices that may hold the same payment (read-only). */
async function loadOthers(db, inv, invoiceId, id) {
  const seen = new Map();
  const add = (snap) => snap.docs.forEach((d) => { if (d.id !== invoiceId) seen.set(d.id, Object.assign({ id: d.id }, d.data())); });
  if (id.pi) add(await db.collection('invoices').where('paidIntentIds', 'array-contains', id.pi).limit(10).get());
  if (id.ch) add(await db.collection('invoices').where('stripeCreditKeys', 'array-contains', id.ch).limit(10).get());
  // Older ledger entries name the payment intent only inside payments[]: read
  // the company's invoices once, keeping only those that carry it.
  if (!seen.size && typeof inv.companyId === 'string' && ID_RE.test(inv.companyId)) {
    const all = await db.collection('invoices').where('companyId', '==', inv.companyId).get();
    all.docs.forEach((d) => {
      if (d.id === invoiceId) return;
      const o = d.data() || {};
      if ((o.payments || []).some((q) => sameStripePayment(id, stripeIdOf(q)))) seen.set(d.id, Object.assign({ id: d.id }, o));
    });
  }
  return [...seen.values()].filter((o) => o.companyId === inv.companyId);
}

async function handleRemoveDuplicateStripeEntry(request, deps) {
  const { HttpsError } = require('firebase-functions/v2/https');
  const { assertNotViewer } = require('./shared');
  const auth = request && request.auth;
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(auth.token || {});
  const data = (request && request.data) || {};
  const invoiceId = typeof data.invoiceId === 'string' ? data.invoiceId : '';
  const index = Number(data.index);
  const expectCents = Number(data.cents);
  const expectAtMs = Number(data.atMs);
  const dryRun = data.dryRun !== false;
  if (!ID_RE.test(invoiceId)) throw new HttpsError('invalid-argument', 'invoiceId is required');
  if (!Number.isInteger(index) || index < 0 || index > 100) throw new HttpsError('invalid-argument', 'index is required');
  if (!Number.isInteger(expectCents) || expectCents <= 0) throw new HttpsError('invalid-argument', 'cents is required');
  const db = (deps && deps.db) || require('firebase-admin/firestore').getFirestore();
  const now = (deps && deps.now) || new Date();
  const ref = db.collection('invoices').doc(invoiceId);
  const denied = () => new HttpsError('permission-denied', 'Only the company owner can remove a duplicate payment.');

  // Read the invoice and the other invoices first (no writes), then re-check
  // everything inside the transaction before writing.
  const first = await ref.get();
  if (!first.exists) throw denied();
  const inv0 = first.data() || {};
  const id0 = stripeIdOf((inv0.payments || [])[index]);
  const others = id0 ? await loadOthers(db, inv0, invoiceId, id0) : [];

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw denied();
    const inv = snap.data() || {};
    let company = null;
    if (typeof inv.companyId === 'string' && ID_RE.test(inv.companyId)) {
      const cs = await tx.get(db.collection('companies').doc(inv.companyId));
      company = cs.exists ? (cs.data() || {}) : null;
    }
    if (!isCompanyOwner(auth, inv, company)) throw denied();
    const p = (Array.isArray(inv.payments) ? inv.payments : [])[index];
    if (!p || cents(p.amount) !== expectCents || (Number.isFinite(expectAtMs) && tsMs(p.at) !== expectAtMs)) {
      throw new HttpsError('failed-precondition', 'That payment changed — reopen the invoice and try again');
    }
    // The twin, re-read inside the transaction.
    const fresh = [];
    for (const o of others) {
      const s = await tx.get(db.collection('invoices').doc(o.id));
      if (s.exists) fresh.push(Object.assign({ id: s.id }, s.data()));
    }
    let plan;
    try { plan = planDuplicateRemoval(inv, index, { others: fresh, by: auth.uid, now, invoiceId }); }
    catch (e) { throw new HttpsError('failed-precondition', (e && e.message) || 'This payment cannot be removed'); }
    if (!dryRun) {
      tx.update(ref, plan.patch);
      tx.create(db.collection('payment_reversals').doc(invoiceId + '_' + plan.entry.paymentId), {
        kind: 'duplicate_stripe_entry',
        invoiceId, companyId: inv.companyId, leadId: inv.leadId || null,
        duplicateOf: plan.twin.invoiceId, paymentIntentId: plan.paymentIntentId, chargeId: plan.chargeId,
        paymentIndex: index, cents: -plan.cents, paymentAt: plan.entry.at, method: plan.entry.method,
        reason: plan.entry.reason, byUid: auth.uid, at: now,
      });
    }
    return plan;
  });
  const out = {
    invoiceId, otherInvoiceId: result.twin.invoiceId, cents: result.cents,
    paymentIntentId: result.paymentIntentId, chargeId: result.chargeId,
    amountPaidBefore: result.before.amountPaid, amountPaidAfter: result.after.amountPaid,
    balanceDueAfter: result.after.balanceDue, statusAfter: result.after.status,
  };
  try {
    require('firebase-functions/v2').logger.info(dryRun ? 'duplicate_stripe_entry_dry_run' : 'duplicate_stripe_entry_removed',
      Object.assign({ byUid: auth.uid, index }, out));
  } catch (_) { /* logging never fails the call */ }
  return { ok: true, dryRun, plan: out };
}

const { onCall } = require('firebase-functions/v2/https');

exports.stripeIdOf = stripeIdOf;
exports.findTwin = findTwin;
exports.duplicateBlockedReason = duplicateBlockedReason;
exports.planDuplicateRemoval = planDuplicateRemoval;
exports.handleRemoveDuplicateStripeEntry = handleRemoveDuplicateStripeEntry;

// The deploy workflow finds functions by grepping for this exact shape: keep it on one line.
exports.removeDuplicateStripeEntry = onCall(
  {
    region: 'us-central1',
    cors: ['https://nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'],
    enforceAppCheck: true,
    timeoutSeconds: 30,
    memory: '256MiB', // never below 256MiB: a 128MiB gen2 fails its startup healthcheck
  },
  require('./tenant-guard').wrapCallable(async (request) => {
    await require('./shared').callableRateLimit(request, 'removeDuplicateStripeEntry', 10, 60_000);
    return handleRemoveDuplicateStripeEntry(request);
  })
);
