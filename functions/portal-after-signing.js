/**
 * functions/portal-after-signing.js — what the homeowner portal says once the
 * job is signed, and the deal link that must not take a second signature
 * (homeowner money audit 2026-10-07, "Portal after signing" batch: M1, M3, M5).
 *
 * Pure: no Firestore, no clock. functions/portal.js (getHomeownerPortalView)
 * and functions/deal-acceptance.js (getDealRoom / submitDealAcceptance) do the
 * reads and call these.
 *
 *   M1  The estimate card said "Sent to you" after a deal-room signature, all
 *       the way to paid in full: deal acceptance never sets the estimate's
 *       signatureStatus, and the card read nothing else. portalJobStatus()
 *       reads every signing path (e-sign, deal room, any contract that moved
 *       the job) and the job's progress: Signed → Deposit paid → Build day set
 *       → In progress → Work complete → Paid in full.
 *   M3  Once anything was paid the portal never said what. paymentsFor()
 *       lists each payment (date, amount, method) from the invoices'
 *       append-only payments[] ledger — the same entries the CRM's receipts
 *       are built from (invoice-pipeline.js receiptDetailsOf) — in cents.
 *   M5  A deal link still loaded and accepted a second signature after the
 *       contract was e-signed and paid in full. dealLinkRefusal() refuses it
 *       once the deal's estimate is signed by any path — unless the estimate
 *       was re-priced since (a revision out to RE-sign is still signable:
 *       Jo's signed-price rule, review R6-2-2, the same test
 *       esign-envelope.js sendEstimateEnvelope applies).
 */
'use strict';

const CER = require('./customer-estimate-rows');
const { chargeDueNow } = require('./deposit-rule');
const { envelopeIsContract } = require('./job-spine-logic');
const { FIRST_JOB_ID } = require('./jobs-logic');

// The generated documents that are contracts (cancel-window.js CONTRACT_DOC_TYPES, which reaches Firestore; this file does not).
const CONTRACT_DOC_TYPES = ['contract', 'proposal'];

const DONE_DEAL_STATUSES = ['accepted', 'signed', 'scheduled'];
const NOT_LIVE_INVOICE = { draft: 1, void: 1, voided: 1, cancelled: 1, canceled: 1 };

const cents = (v) => {
  const n = Math.round(Number(v) * 100);
  return Number.isFinite(n) ? n : 0;
};

/** Signed by e-sign (signatureStatus) or stamped by the job spine (signedPrice). */
function estimateIsSigned(est) {
  if (!est || est.deleted === true) return false;
  if (est.signatureStatus === 'signed') return true;
  const sp = est.signedPrice;
  return !!(sp && typeof sp === 'object' && Number(sp.totalCents) > 0);
}

function dealIsAccepted(deal) {
  return !!deal && DONE_DEAL_STATUSES.indexOf(deal.status) !== -1;
}

/**
 * Is this e-sign envelope the contract? Its title is often a file name, and a
 * word next to an underscore has no edge ("smith_roof_agreement.pdf"), so the
 * name is read as words first. Everything else is job-spine-logic.js's rule.
 */
const isContractEnvelope = (e) => !!e && (e.kind === 'estimate'
  || envelopeIsContract({ title: String(e.title || '').replace(/\.(pdf|docx?)\b/ig, ' ').replace(/[_-]+/g, ' ') }));

/**
 * Is there a signed contract on this job, by any route? (J-128 C1/C2,
 * 2026-12-30: a job whose contract was signed as an uploaded PDF still said
 * "You have a written quote" because nobody moved the card.) A change order, a
 * completion certificate or a warranty is not a contract.
 * @param {object} a { lead, estimates, deals, envelopes, documents } tenant-filtered rows
 *   of this customer; envelopes are the completed ones.
 */
function jobIsSigned(a) {
  const o = a || {};
  const list = (v) => (Array.isArray(v) ? v : []).filter((x) => x && x.deleted !== true);
  const L = o.lead || {};
  // A customer back for another job: the last job's contract says nothing about
  // this one, so only this job's own estimate counts (estimates carry no job id).
  if (L.activeJobId && L.activeJobId !== FIRST_JOB_ID) {
    const pid = L.primaryEstimateId || null;
    return !!pid && (list(o.estimates).some((e) => e.id === pid && estimateIsSigned(e))
      || list(o.deals).some((d) => dealIsAccepted(d) && d.estimateId === pid)
      || list(o.envelopes).some((e) => e.status === 'completed' && e.estimateId === pid));
  }
  return list(o.estimates).some(estimateIsSigned)
    || list(o.deals).some(dealIsAccepted)
    || list(o.envelopes).some((e) => e.status === 'completed' && isContractEnvelope(e))
    || list(o.documents).some((d) => CONTRACT_DOC_TYPES.indexOf(d.type) !== -1 && (d.status === 'signed' || !!d.signedAt));
}

/**
 * How this job got signed, or null.
 * @param {object} a { estimate, deals, progress } — progress is
 *   homeowner-progress.js resolveHomeownerProgress(); deals are this lead's
 *   deal_rooms, tenant-filtered by the caller.
 * @returns {'esign'|'deal-room'|'contract'|null}
 */
function signedVia(a) {
  const o = a || {};
  const est = o.estimate || null;
  if (est && est.signatureStatus === 'signed') return 'esign';
  // Job-level signals count only for THIS estimate (money review 2026-11-14,
  // finding 6): a deal accepted for the roof never labels a later $2,300
  // gutter add-on "Signed". A deal with no estimateId (legacy) still counts.
  const estId = est && est.id;
  const deals = (Array.isArray(o.deals) ? o.deals : []).filter(dealIsAccepted);
  if (deals.some((d) => !d.estimateId || d.estimateId === estId)) return 'deal-room';
  if (estimateIsSigned(est)) return 'contract';
  // The job itself moved past Signed (an in-person / uploaded contract, or a
  // stage a rep set) — the progress tracker already says "Signed". Not when
  // that signature is known to be on another estimate (an accepted deal or
  // the lead's primary estimate names a different one, or another estimate
  // carries the signature: o.signedElsewhere).
  const p = o.progress || null;
  const elsewhere = !!o.signedElsewhere
    || deals.some((d) => d.estimateId && d.estimateId !== estId)
    || (!!o.primaryEstimateId && o.primaryEstimateId !== estId);
  // A day on the calendar or a bill is not a signature (progress.unsigned).
  if (p && Number(p.currentIndex) >= 2 && !p.unsigned && !elsewhere) return 'contract';
  return null;
}

/**
 * Which estimate the portal card shows (finding 6): the newest shared one
 * that carries a signature (signed by e-sign / stamped, or named by an
 * accepted deal) or is out for one right now (sent / viewed — the
 * homeowner's current ask); else the newest shared one.
 * @param {object[]} estimates newest first, tenant-filtered, not deleted
 * @param {function} isShared the portal's "the rep meant this to be seen" test
 * @param {object[]} deals this lead's deal rooms, tenant-filtered
 * @param {string} [primaryId] the lead's primaryEstimateId: once shared, it is the one the rep runs the job on,
 *   whichever was written last (J-135 A2, 2026-12-30). Never shown because it is primary: only if shared.
 */
function pickPortalEstimate(estimates, isShared, deals, primaryId) {
  const list = (Array.isArray(estimates) ? estimates : []).filter(isShared);
  const acceptedFor = (Array.isArray(deals) ? deals : []).filter(dealIsAccepted).map((d) => d.estimateId).filter(Boolean);
  const live = (e) => estimateIsSigned(e) || acceptedFor.indexOf(e.id) !== -1
    || e.signatureStatus === 'sent' || e.signatureStatus === 'viewed';
  return list.find(live) || (primaryId && list.find((e) => e.id === primaryId)) || list[0] || null;
}

const _msOf = (v) => {
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  const n = typeof v === 'number' ? v : (v instanceof Date ? v.getTime() : NaN);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The estimates shown beside the one on the card (2026-12-22). One estimate
 * holds the card (pickPortalEstimate), so once the roof was signed an add-on
 * the rep shared afterwards had nowhere to show, and a second one out for
 * signature hid the signed one. In the caller's order (newest first).
 *
 * Only once an estimate is signed. Then: the signed one when it is not on the
 * card, any other that is out for signature, and any other shared AFTER that
 * signature. An option the customer saw before signing and did not choose is
 * not "open", so it stays off; with no signing time on record there is no
 * telling, and it stays off too.
 * @param {object[]} estimates newest first, tenant-filtered, not deleted
 */
function estimatesBeside(estimates, isShared, card, deals) {
  const list = (Array.isArray(estimates) ? estimates : []).filter(isShared);
  const accepted = (Array.isArray(deals) ? deals : []).filter(dealIsAccepted);
  const isSigned = (e) => estimateIsSigned(e) || accepted.some((d) => d.estimateId === e.id);
  const outForSignature = (e) => e.signatureStatus === 'sent' || e.signatureStatus === 'viewed';
  const signed = card && isSigned(card) ? card : list.find((e) => isSigned(e) && !outForSignature(e));
  if (!card || !signed) return [];
  const deal = accepted.find((d) => d.estimateId === signed.id);
  const signedMs = _msOf(signed.signedAt) || _msOf(signed.signedPrice && signed.signedPrice.at) || _msOf(deal && deal.acceptedAt);
  return list.filter((e) => {
    if (e.id === card.id) return false;
    if (e.id === signed.id || outForSignature(e)) return true;
    if (isSigned(e) || e.signatureStatus === 'declined' || e.signatureStatus === 'expired') return false;
    return signedMs > 0 && (_msOf(e.sharedAt) || _msOf(e.sentAt) || _msOf(e.createdAt)) > signedMs;
  });
}

/** A live (sent, not void/draft/deleted) invoice. */
function _liveInvoice(inv) {
  return !!inv && inv.deleted !== true && !NOT_LIVE_INVOICE[String(inv.status || '').toLowerCase()];
}

function _paymentCounts(p) {
  return !!p && Number(p.amount) > 0 && p.reverted !== true && p.achStatus !== 'failed';
}

// The payments a homeowner sees on one invoice: real ones, less any the owner reversed (a typo,
// a bounced check: a negative reversal entry naming the payment, functions/payment-reversal.js
// planReversal). Neither the reversed payment nor its reversal is shown.
function _countedPayments(inv) {
  const pays = (inv && Array.isArray(inv.payments)) ? inv.payments : [];
  const reversed = require('./reversal-pairs').reversedIndexes(pays);
  return pays.filter((p, i) => _paymentCounts(p) && !reversed.has(i));
}

/** Has any money landed on this job? (any live invoice with a payment) */
function anyPaid(invoices) {
  return (Array.isArray(invoices) ? invoices : []).some((inv) => _liveInvoice(inv) && _netPaidCents(inv) > 0);
}

/**
 * Is the deposit paid, all of it? Money has landed and no live invoice still
 * asks for a deposit, by the payment card's own rule (deposit-rule.js
 * chargeDueNow), so "Deposit paid" never sits beside "$3,000 due"
 * (2026-12-31: half of a $6,000 deposit read as paid).
 */
function depositIsPaid(invoices) {
  return anyPaid(invoices) && !invoices.some((inv) => _liveInvoice(inv) && chargeDueNow(inv).kind === 'deposit');
}

// Money still held on an invoice after refunds (#3077) and owner reversals (#3064). A Connect
// refund (connect-refund-logic.js) lowers amountPaid itself and records what it moved in
// refundReopenedTotal, so amountPaid is the truth there even at 0; an owner-ledger refund
// (stripe-ledger.js) leaves amountPaid as it was, so the part of refundedTotal that was not
// reopened comes off here. A reversal (functions/payment-reversal.js) lowers amountPaid too, and
// the payments fallback counts only payments no reversal cancels (_countedPayments).
function _netPaidCents(inv) {
  const reopened = cents(inv.refundReopenedTotal);
  const paid = (cents(inv.amountPaid) > 0 || reopened > 0)
    ? cents(inv.amountPaid)
    : _countedPayments(inv).reduce((t, p) => t + cents(p.amount), 0);
  return paid - Math.max(0, cents(inv.refundedTotal) - reopened);
}

/**
 * The estimate card's Status line.
 * @param {object} a { progress, via, invoices, signatureStatus }
 * @returns {{ key, label, tone: 'green'|'orange'|'' } | null}
 *   null = not signed — the card keeps the signature pill / "Sent to you".
 */
function portalJobStatus(a) {
  const o = a || {};
  const p = o.progress || {};
  // A revision out for a new signature: that is what the homeowner is being
  // asked to do right now — the card keeps "Awaiting signature".
  if (o.signatureStatus === 'sent' || o.signatureStatus === 'viewed') return null;
  if (p.paidInFull) return { key: 'paid_in_full', label: '✓ Paid in full', tone: 'green' };
  if (!o.via) return null;
  // Billed while the stage is still early: the invoice may be the deposit, so it proves no finished work.
  if (p.behind === 'billed') return { key: 'signed', label: '✓ Signed', tone: 'green' };
  switch (p.currentKey) {
    case 'payment':
    case 'walkthrough':
    case 'warranty':
    case 'review':
      return { key: 'complete', label: '✓ Work complete', tone: 'green' };
    case 'build':
      return { key: 'in_progress', label: 'In progress', tone: 'orange' };
    case 'scheduled':
      return { key: 'scheduled', label: p.work && !p.work.build ? '✓ Work day set' : '✓ Build day set', tone: 'green' };
    default:
      return depositIsPaid(o.invoices)
        ? { key: 'deposit_paid', label: '✓ Deposit paid', tone: 'green' }
        : { key: 'signed', label: '✓ Signed', tone: 'green' };
  }
}

// Same words as the CRM's receipts (invoice-pipeline.js RECEIPT_METHOD_LABELS).
const METHOD_LABELS = {
  check: 'Check', zelle: 'Zelle', cash: 'Cash', card: 'Card', ach: 'Bank transfer (ACH)', other: 'Other',
  stripe: 'Card (online)', us_bank_account: 'Bank transfer (ACH)', apple_pay: 'Apple Pay', google_pay: 'Google Pay',
  link: 'Link (online)', cashapp: 'Cash App', manual: 'Payment', insurance: 'Insurance check',
};

function _isoOf(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') {
    // A bare calendar day: noon, so no reader's timezone moves it a day.
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v + 'T12:00:00';
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (typeof v.toDate === 'function') { try { return v.toDate().toISOString(); } catch (_) { return null; } }
  if (typeof v.toMillis === 'function') { try { return new Date(v.toMillis()).toISOString(); } catch (_) { return null; } }
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v.toISOString() : null;
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
  if (typeof v === 'object' && Number.isFinite(Number(v._seconds))) return new Date(Number(v._seconds) * 1000).toISOString();
  return null;
}

// Money returned on an invoice: refunds[] (stripe-ledger.js recordMoneyBack,
// connect-refund-logic.js). The same "did it really go back" test they use.
const NOT_RETURNED = { failed: 1, canceled: 1, won: 1 };
function _countedRefunds(inv) {
  return (inv && Array.isArray(inv.refunds) ? inv.refunds : [])
    .filter((r) => r && Number(r.amount) > 0 && !NOT_RETURNED[r.status]);
}

/**
 * Every payment on the job, oldest first, redacted to what the homeowner
 * needs: { date (ISO or null), amountCents, method, invoiceNumber }. Money
 * returned to them is its own row with refund: true (2026-12-22).
 * No processor ids, no proof paths, no notes.
 */
function paymentsFor(invoices) {
  const out = [];
  (Array.isArray(invoices) ? invoices : []).forEach((inv) => {
    if (!_liveInvoice(inv)) return;
    const num = String(inv.invoiceNumber || (inv.paper && inv.paper.invoice && inv.paper.invoice.instanceId) || '').trim().slice(0, 40);
    _countedPayments(inv).forEach((p) => {
      const m = String(p.method || '').toLowerCase();
      out.push({
        date: _isoOf(p.at != null ? p.at : p.date),
        amountCents: cents(p.amount),
        method: METHOD_LABELS[m] || 'Payment',
        invoiceNumber: num || null,
      });
    });
    _countedRefunds(inv).forEach((r) => {
      out.push({ date: _isoOf(r.at), amountCents: cents(r.amount), method: 'Refund', invoiceNumber: num || null, refund: true });
    });
  });
  out.sort((x, y) => String(x.date || '').localeCompare(String(y.date || '')));
  return out;
}

/** { payments, totalPaidCents } or null when nothing has been paid. The total is what was paid less what was returned. */
function paidSummaryFor(invoices) {
  const payments = paymentsFor(invoices);
  if (!payments.length) return null;
  return { payments, totalPaidCents: Math.max(0, payments.reduce((s, p) => s + (p.refund ? -p.amountCents : p.amountCents), 0)) };
}

const ALREADY_SIGNED_MSG = 'This job is already signed, so there is nothing more to sign here.';

/**
 * Should this deal link refuse to load / accept? (M5)
 * @param {object} a { estimate } — the estimate the deal was made from
 *   (deal token's estimateId, else the deal room's); none → never refused.
 * @returns {{ status: 410, code: 'already_signed', message } | null}
 */
function dealLinkRefusal(a) {
  const est = (a && a.estimate) || null;
  if (!estimateIsSigned(est)) return null;
  // Signed, then re-priced: a new deal room to RE-sign the revision is the
  // re-sign path (signed-price.js) — it must stay open.
  let changed = false;
  try { changed = CER.hasUnsignedChanges(est); } catch (_) { changed = false; }
  if (changed) return null;
  return { status: 410, code: 'already_signed', message: ALREADY_SIGNED_MSG };
}

// How many of a lead's portal_tokens docs the two link-reuse reads (deal-acceptance
// portalUrlForLead, portal-moments portalLinkFor) take. The read is an unindexed
// equality read in document-id order, nothing deletes the docs, and every Preview tap
// leaves one that portalUrlFor then skips, so a window of 20 could be all previews and
// miss the live link. A typical lead has a handful; read wide and filter in memory.
const TOKEN_READ_LIMIT = 500;

/**
 * The homeowner's portal link to show on the refusal: an existing live portal
 * token for THIS lead and owner (never a new one is minted here). A Preview
 * token (purpose 'preview', the rep's own look) is never handed to a homeowner.
 * @param {object[]} tokens [{ id, leadId, ownerUid, purpose, expiresAtMs, uses, maxUses }]
 */
function portalUrlFor(tokens, leadId, ownerUid, nowMs) {
  const now = Number(nowMs) || 0;
  const live = (Array.isArray(tokens) ? tokens : []).filter((t) => t
    && typeof t.id === 'string' && /^[A-Za-z0-9]{10,64}$/.test(t.id)
    && t.purpose !== 'preview'
    && t.leadId === leadId && ownerUid && t.ownerUid === ownerUid
    && Number(t.expiresAtMs) > now
    && !(typeof t.maxUses === 'number' && (Number(t.uses) || 0) >= t.maxUses))
    .sort((x, y) => Number(y.expiresAtMs) - Number(x.expiresAtMs));
  return live.length ? 'https://nobigdealwithjoedeal.com/pro/portal.html?token=' + live[0].id : null;
}

module.exports = {
  isContractEnvelope, DONE_DEAL_STATUSES,
  ALREADY_SIGNED_MSG,
  estimateIsSigned,
  jobIsSigned,
  dealIsAccepted,
  signedVia,
  pickPortalEstimate,
  estimatesBeside,
  BESIDE_MAX: 5,   // how many of them the page lists
  anyPaid,
  portalJobStatus,
  paymentsFor,
  paidSummaryFor,
  dealLinkRefusal,
  portalUrlFor,
  TOKEN_READ_LIMIT,
};
