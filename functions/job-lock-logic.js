/**
 * job-lock-logic.js — pure rules for locking a finished job's record
 * (2026-12-29, flag jobLock, owner's decision). Reads and writes are in
 * job-lock.js; what a locked record may still do is in firestore.rules
 * (recordUnlocked) and storage.rules (storedObjectIsJobLocked).
 *
 * A job locks when it becomes CLOSED AND PAID. "Record" = the photos, reports,
 * checklists, estimate, invoices and papers of that job, not the customer and
 * not the customer's other jobs. The server puts `jobLock: <jobId>` on each of
 * those rows; a row without it is untouched by the rules. So anything added
 * after the lock (a new visit's photos, a late invoice) is simply not part of
 * the locked record until the job is locked again.
 */
'use strict';

const PIF = require('./paid-in-full');
const LAP = require('./lead-artifact-paths');
const { owedDollarsOf } = require('./invoice-owed');

const JOB_ID_RE = /^[A-Za-z0-9_-]{1,140}$/;   // a merged customer's copied job id is long (customer-merge-logic.js)
const cents = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(n * 100) : 0; };
const low = (v) => String(v == null ? '' : v).trim().toLowerCase();

function msOf(t) {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (t instanceof Date) return t.getTime();
  if (typeof t === 'number') return t;
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  const d = Date.parse(t);
  return Number.isFinite(d) ? d : 0;
}
const madeAt = (r) => msOf(r && (r.createdAt || r.uploadedAt || r.date));

/**
 * Closed out AND marked paid in full (paidInFull is the invoice trigger's mark,
 * money-paper.js). Stricter than jobs-logic isOpen on purpose: a job paid early,
 * still at Install Done, is not closed.
 */
function isClosedAndPaid(job) {
  return !!job && job.deleted !== true && job.paidInFull === true && PIF.pifStageKey(job) === 'closed';
}
/** Done one way or the other: it has no work left that a lock could get in the way of. */
function isFinished(job) {
  return !job || job.deleted === true || job.stageRole === 'lost' || low(job.stage) === 'lost' || isClosedAndPaid(job);
}

/**
 * Does this job write call for a lock? Only a CHANGE does: the job was not
 * closed and paid before the write and is now. A job that was already finished
 * when the switch went on is therefore never locked by a later touch.
 * The one other way in: a job that was closed and paid but still waiting on a
 * supplement or change order (recordLockWaiting), when more money settles
 * (paidInFullAt moves, money-paper.js markJobPaid).
 */
function wantsLock(before, after) {
  if (!isClosedAndPaid(after) || after.recordLock) return false;
  // No "before" (a merged customer's copied job, a restore) is history, not a change.
  if (!before) return false;
  if (!isClosedAndPaid(before)) return true;
  return before.recordLockWaiting === true && after.recordLockWaiting === true
    && msOf(before.paidInFullAt) !== msOf(after.paidInFullAt);
}

/** Is this row the job's? jobs = every job of the customer. */
function belongsToJob(row, jobId, jobs) {
  const own = row && typeof row.jobId === 'string' ? row.jobId : '';
  const known = (jobs || []).some((j) => j && j.id === own);
  if (own && known) return own === jobId;
  // Rows from before a job was recorded on them. They are this job's when no
  // other job is still going, or when they are older than every job that is.
  // Otherwise nobody can tell, and another job's work is never frozen on a guess.
  const going = (jobs || []).filter((j) => j && j.id !== jobId && !isFinished(j));
  if (!going.length) return true;
  const at = madeAt(row);
  return at > 0 && going.every((j) => msOf(j.createdAt) > at);
}

function sameTenant(row, lead) {
  const cid = (lead && lead.companyId) || '';
  const r = (row && row.companyId) || '';
  return !(cid && r && r !== cid && r !== lead.userId);
}

const isSignedEstimate = (e) => !!(e && (e.signedPrice || e.signedAt || low(e.signatureStatus) === 'signed'));
const isSignedDoc = (d) => low(d && d.status) === 'signed' || !!(d && d.signedAt);
/** A paper still waiting for someone to sign it is not the job's contract yet. */
const awaitsSignature = (d) => !isSignedDoc(d) && Array.isArray(d && d.signers) && d.signers.length > 0;
const isWarrantyPaper = (d) => /^warranty/.test(low(d && d.type));

/**
 * The rows a lock covers. data = { photos, reports, estimates, invoices,
 * documents } (each [{ id, … }]) → the same shape, filtered.
 * Left out on purpose, so a lock never stands in the way of new work: a quote
 * nobody signed or billed, a draft invoice, a paper waiting for a signature,
 * and warranty papers.
 */
function recordRows(data, lead, job, jobs) {
  const d = data || {};
  const jobId = job.id;
  const mine = (rows) => (rows || []).filter((r) => r && sameTenant(r, lead) && belongsToJob(r, jobId, jobs));
  const invoices = mine(d.invoices).filter((i) => !['draft', 'sending', ''].includes(low(i.status)));
  const billed = new Set(invoices.map((i) => i.estimateId).filter(Boolean));
  const estimates = (d.estimates || []).filter((e) => e && sameTenant(e, lead)
    && (e.id === job.primaryEstimateId || billed.has(e.id) || (isSignedEstimate(e) && belongsToJob(e, jobId, jobs))));
  return {
    photos: mine(d.photos),
    reports: mine(d.reports),
    estimates,
    invoices,
    documents: mine(d.documents).filter((x) => !awaitsSignature(x) && !isWarrantyPaper(x)),
  };
}

/**
 * Why a closed job marked paid is not actually settled, or '' when it is.
 *   invoices     the customer's invoices, supplements the customer's supplements
 */
function notSettledReason(lead, job, jobs, invoices, supplements, estimates) {
  if (!isClosedAndPaid(job)) return 'not_closed_and_paid';
  const mine = PIF.invoicesForLead(invoices, lead, null, job.id);
  if (mine.some((i) => owedDollarsOf(i) > 0)) return 'balance_owed';
  const collected = mine.reduce((s, i) => s + PIF.paidCentsOf(i), 0);
  if (!(collected > 0)) return 'nothing_collected';
  const jobOfEstimate = {};
  (estimates || []).forEach((e) => { if (e && e.jobId) jobOfEstimate[e.id] = e.jobId; });
  const pending = (supplements || []).some((s) => s && s.deleted !== true && !s.invoicedInvoiceId
    && ['submitted', 'approved', 'partial'].includes(low(s.status))
    && (!(s.jobId || jobOfEstimate[s.parentEstimateId]) || (s.jobId || jobOfEstimate[s.parentEstimateId]) === job.id));
  if (pending) return 'supplement_pending';
  // A change order raises the job's price before it is billed. The lead carries
  // them for its active job only.
  const l = lead || {};
  if (l.activeJobId === job.id && Array.isArray(l.changeOrders) && l.changeOrders.length
      && cents(l.jobValue) > collected) return 'change_order_pending';
  return '';
}

/**
 * Who may lock and unlock: the owner and the managers of the customer's
 * company. company = companies/{companyId} data or null. Never a rep or a
 * viewer; a platform admin only in a company that is their own.
 */
function mayChangeLock(auth, lead, company) {
  if (!auth || !auth.uid || !lead) return false;
  const c = auth.token || {};
  const cid = String(lead.companyId || lead.userId || '');
  if (!cid) return false;
  if (company && company.ownerId) {
    if (company.ownerId === auth.uid && c.role !== 'viewer' && (!c.companyId || c.companyId === cid)) return true;
  } else if (cid === auth.uid && (!c.companyId || c.companyId === cid) && ['', 'admin', 'company_admin'].includes(c.role || '')) {
    return true;
  }
  return ['company_admin', 'manager'].includes(c.role) && c.companyId === cid;
}

/** The Storage objects behind a row that sit in this customer's own folders. */
function filesOf(kind, row, leadId) {
  if (kind !== 'photos' && kind !== 'documents' && kind !== 'reports') return [];
  const ids = [leadId, row.pathLeadId, row.mergedFromLeadId].filter((x) => typeof x === 'string' && x);
  return LAP.storageRefsIn(row).filter((p) => ids.some((id) => LAP.isReapableLeadArtifactPath(p, id))
    || (kind === 'photos' && row.userId && LAP.photoObjectUid(p, row) === row.userId))
    .filter((p) => /^(photos|docs|documents)\//.test(p));
}

/** Rows to release when jobId unlocks: its own, and any whose job is no longer a locked one. */
function rowsToRelease(rows, jobId, otherLockedIds) {
  const held = new Set(otherLockedIds || []);
  return (rows || []).filter((r) => r && r.jobLock && (r.jobLock === jobId || !held.has(r.jobLock)));
}

module.exports = {
  JOB_ID_RE, isClosedAndPaid, isFinished, wantsLock, belongsToJob, recordRows, notSettledReason,
  mayChangeLock, filesOf, rowsToRelease, msOf,
};
