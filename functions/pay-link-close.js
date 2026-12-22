/**
 * pay-link-close.js: an online pay link is switched off as soon as it no
 * longer matches what the invoice asks for (2026-12-22).
 *
 * createStripePaymentLink already switches off the prior link when it makes a
 * new one. Nothing did when no new one follows: the invoice is paid in full
 * another way (check, Zelle, cash), voided or removed, or its next payment is
 * not due yet (Ohio ORC 4722.04), or a payment was recorded and the new link
 * could not be made. Called from the invoice trigger
 * (money-paper.js handle) for every company: every pay link lives on the
 * platform's Stripe account, tenants' included.
 *
 * Only `plink_` ids. A Stripe invoice (`in_`) is closed by markOutOfBand.
 * A failed switch-off throws nothing: it is logged and the owner is emailed.
 */
'use strict';

const InvoiceCharge = require('./invoice-charge');

const CLOSED = /^(void|voided|cancelled)$/i;
const cents = (v) => Math.round((Number(v) || 0) * 100);

/** Why this invoice's link must not stay payable, or '' when it may. Pure. */
function closeReason(inv) {
  if (!inv || !/^plink_/.test(String(inv.stripeInvoiceId || ''))) return '';
  if (inv.payLinkClosedId === inv.stripeInvoiceId) return '';   // already switched off
  if (inv.deleted === true) return 'deleted';
  if (CLOSED.test(String(inv.status || ''))) return 'void';
  const due = InvoiceCharge.chargeDueNow(inv);
  // Money in and nothing left. 'paid' alone counts too: a legacy row may carry no total.
  if (String(inv.status || '') === 'paid' || (due.kind === 'none' && cents(inv.amountPaid) > 0)) return 'paid';
  if (due.kind === 'scheduled') return 'not_due_yet';
  // Money landed since the link was made, so it still asks for the old amount
  // (portalBalanceCard already stops offering it). The new link, when one is
  // made, carries its own id and stamps. A link from before the stamps: left.
  if (inv.stripeChargePaidCents != null && Number(inv.stripeChargePaidCents) !== Math.max(0, cents(inv.amountPaid))) return 'amount_changed';
  return '';
}

/**
 * Switch the link off and record it on the invoice. → { closed, reason } | null.
 * deps: { db, stripe: () => client, logger, alert?: async (o) => void, FieldValue }
 */
async function closeStalePayLink(deps, invoiceId, inv) {
  const reason = closeReason(inv);
  if (!reason) return null;
  const linkId = String(inv.stripeInvoiceId);
  try {
    await deps.stripe().paymentLinks.update(linkId, { active: false });
  } catch (e) {
    deps.logger.error('[payLink] could not switch off a pay link', { invoiceId, linkId, reason, err: e && e.message });
    if (deps.alert) {
      try { await deps.alert({ invoiceId, linkId, reason, inv }); } catch (e2) { deps.logger.warn('[payLink] alert failed', { invoiceId, err: e2 && e2.message }); }
    }
    return { closed: false, reason };
  }
  // Recorded only while the invoice still carries this link: a new one made
  // meanwhile is a different id and stays open.
  const ref = deps.db.collection('invoices').doc(String(invoiceId));
  try {
    await deps.db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists || (s.data() || {}).stripeInvoiceId !== linkId) return;
      tx.update(ref, Object.assign(
        { payLinkClosedId: linkId, payLinkClosedReason: reason, payLinkClosedAt: deps.FieldValue.serverTimestamp() },
        // Nothing left to pay: no screen offers it again (a reversed payment
        // gets a new link). While money is still to come the address stays:
        // it is how the CRM knows to make the next link (invoice-pipeline.js).
        reason === 'not_due_yet' || reason === 'amount_changed' ? {} : { stripePaymentLink: null }));
    });
  } catch (e) {
    deps.logger.warn('[payLink] switched off, not recorded', { invoiceId, err: e && e.message });
  }
  deps.logger.info('[payLink] switched off', { invoiceId, reason });
  return { closed: true, reason };
}

/** The owner's email when a link could not be switched off. Pure. */
function closeFailedEmail(o) {
  const why = o.reason === 'paid' ? 'is paid in full' : o.reason === 'not_due_yet' ? 'has no payment due yet'
    : o.reason === 'amount_changed' ? 'has had a payment since its link was made' : 'is void';
  return {
    subject: 'Switch off a card link in Stripe: NBD Pro',
    body: 'Invoice ' + o.invoiceId + ' ' + why + ', but its online pay link could not be switched off automatically. '
      + 'Open Stripe, Payment Links, find ' + o.linkId + ' and deactivate it, so it cannot be paid by mistake.',
  };
}

module.exports = { closeReason, closeStalePayLink, closeFailedEmail };
