/**
 * functions/tenant-text-sender-fees.js — bill each company its own texting
 * fees. 2026-12-12 (Joe: "Roofer pays").
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Twilio bills the ISV parent account for every company's brand, campaign and
 * number. This bills each company back exactly those fees (the table and the
 * lines are in tenant-text-sender-logic.js: FEES, feeLinesForStep,
 * monthlyLinesFor), as Stripe invoice items on the company's own NBD Pro
 * subscription, so they land on its next NBD Pro bill.
 *
 * ONCE ONLY. Each line is a text_sender_fees/{companyId}__{feeKey} row,
 * written with create() before Stripe is called, so a retry or a second run
 * never bills twice; the Stripe call carries the same id as its idempotency
 * key. A line Stripe refused stays 'bill_failed' for a platform admin to
 * retry (textSender adminRetryFees).
 *
 * NEVER BY ITSELF. Lines are billed only after a paid step ran for real (not a
 * dry run) or by the monthly run, which does nothing unless both platform
 * switches are on. Nothing here buys, files or texts anything.
 */
'use strict';

const L = require('./tenant-text-sender-logic');

function rowId(companyId, feeKey) { return companyId + '__' + feeKey; }

/**
 * Bill these lines to one company. deps: { db, stripe, serverTimestamp,
 * billing: billingReady() result, nowMs, logger }.
 * Returns { billed, skipped, failed } (feeKeys).
 */
async function billLines(companyId, lines, deps) {
  const out = { billed: [], skipped: [], failed: [] };
  if (!lines || !lines.length) return out;
  const { db } = deps;
  for (const line of lines) {
    const id = rowId(companyId, line.feeKey);
    const ref = db.doc(L.FEES_COLLECTION + '/' + id);
    try {
      await ref.create({
        companyId, feeKey: line.feeKey, step: line.step, kind: line.kind, month: line.month || null,
        amountCents: line.amountCents, currency: 'usd', description: line.description,
        feesVersion: L.FEES_VERSION, status: 'pending', createdAtMs: deps.nowMs, createdAt: deps.serverTimestamp(),
      });
    } catch (e) {
      if (e && (e.code === 6 || e.code === 'already-exists' || /ALREADY_EXISTS/.test(String(e.message)))) { out.skipped.push(line.feeKey); continue; }
      throw e;
    }
    await chargeRow(ref, id, companyId, line, deps, out);
  }
  return out;
}

async function chargeRow(ref, id, companyId, line, deps, out) {
  const { stripe, billing } = deps;
  try {
    if (!billing || !billing.ok) throw new Error('not billable: ' + ((billing && billing.reason) || 'unknown'));
    const item = await stripe.invoiceItems.create({
      customer: billing.customer,
      subscription: billing.subscription,
      amount: line.amountCents,
      currency: 'usd',
      description: line.description,
      metadata: { kind: 'text_sender_fee', companyId, feeKey: line.feeKey },
    }, { idempotencyKey: 'nbd-txs-fee-' + id });
    await ref.update({ status: 'billed', stripeInvoiceItemId: String(item && item.id || ''), billedAtMs: deps.nowMs, lastError: null });
    out.billed.push(line.feeKey);
  } catch (e) {
    const reason = String((e && e.message) || 'failed').slice(0, 300);
    await ref.update({ status: 'bill_failed', lastError: reason, failedAtMs: deps.nowMs });
    if (deps.logger) deps.logger.warn('text_sender_fee_bill_failed', { companyId, feeKey: line.feeKey });
    out.failed.push(line.feeKey);
  }
}

/** Retry every 'bill_failed' row of one company (same idempotency keys). */
async function retryFailed(companyId, deps) {
  const out = { billed: [], skipped: [], failed: [] };
  const snap = await deps.db.collection(L.FEES_COLLECTION).where('companyId', '==', companyId).limit(200).get();
  for (const d of snap.docs) {
    const r = d.data() || {};
    if (r.status !== 'bill_failed') continue;
    await chargeRow(d.ref, d.id, companyId, { feeKey: r.feeKey, amountCents: r.amountCents, description: r.description }, deps, out);
  }
  return out;
}

/**
 * The monthly run: this month's recurring lines for every sender. Does
 * nothing unless both switches are on. deps.subscriptionOf(companyId) reads
 * subscriptions/{companyId}.
 */
async function runMonthly(deps) {
  const summary = { ran: false, companies: 0, billed: 0, failed: 0, skipped: 0 };
  if (!L.flagOn(deps.env) || !L.liveOn(deps.env)) return summary;
  summary.ran = true;
  const snap = await deps.db.collection(L.COLLECTION).limit(1000).get();
  for (const d of snap.docs) {
    const doc = d.data() || {};
    const lines = L.monthlyLinesFor(doc, deps.nowMs);
    if (!lines.length) continue;
    summary.companies++;
    const billing = L.billingReady(doc, await deps.subscriptionOf(d.id));
    const r = await billLines(d.id, lines, Object.assign({}, deps, { billing }));
    summary.billed += r.billed.length; summary.failed += r.failed.length; summary.skipped += r.skipped.length;
  }
  return summary;
}

module.exports = { rowId, billLines, retryFailed, runMonthly };
