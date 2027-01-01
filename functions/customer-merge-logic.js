/**
 * functions/customer-merge-logic.js — pure rules for merging two customer
 * records into one (Jo, 2026-12-15: "Give Find duplicates a merge option").
 *
 * The record kept is the one the owner picked. The other is never deleted:
 * it goes to the trash marked mergedInto, and everything that belonged to it
 * (its jobs, notes, tasks, documents, invoices, photos …) is moved or copied
 * onto the record kept. customer-merge.js does the reads and writes.
 */
'use strict';

const J = require('./jobs-logic');
const PO = require('./path-owner');

// Contact fields the kept record takes from the other one only when its own
// is blank. A different second phone goes to altPhone.
const FILL_FIELDS = Object.freeze(['email', 'phone', 'phoneDigits', 'altPhone', 'altPhoneDigits', 'address', 'city', 'state', 'zip', 'lat', 'lng', 'customerId', 'clipsShared']);

// Top-level collections whose docs name the customer by leadId.
const REPOINT_COLLECTIONS = Object.freeze([
  'invoices', 'estimates', 'photos', 'appointments', 'notes', 'expenses', 'communications',
  'phone_texts', 'phone_calls', 'sms_log', 'email_log', 'doc_sign_tokens', 'esign_envelopes',
  'portal_tokens', 'deal_rooms', 'report_share_tokens', 'job_events', 'attic_overrides',
  'yardSigns', 'tasks', 'customerAuditEvents', 'agent_inbox', 'notifications',
]);

// Subcollections under leads/{id} copied onto the record kept (jobs are
// handled on their own so each gets a fresh id).
const SUB_COLLECTIONS = Object.freeze([
  'photoSets', 'photoPapers', 'explorerFolders', 'explorerPlaces', 'activity', 'tasks', 'task_call_text', 'doc_drafts', 'call_briefs', 'notes', 'recordings',
  'storm_proofs', 'portal_messages', 'docViews', 'documents', 'warrantyClaims', 'drawings',
  'ai_drafts', 'signatures', 'clips', 'dailyLogs', 'progress_plans',
]);

// Rows whose stored Storage path names the duplicate's id (documents/<uid>/<id>/…,
// esign/<uid>/<id>/…, audio/<uid>/<id>/…): the merge stamps the original path owner on them
// (pathLeadId, see path-owner.js) so the document, link or envelope keeps working on the kept
// record, and the retention cron can still expire a recording's audio through the copy.
const PATH_STAMPED_REPOINT = Object.freeze(['doc_sign_tokens', 'esign_envelopes', 'report_share_tokens']);
const PATH_STAMPED_SUB = Object.freeze(['documents', 'recordings']);

const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const digits10 = (v) => String(v == null ? '' : v).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').slice(-10);

function tenantOf(lead) {
  if (!lead) return '';
  return String(lead.companyId || lead.userId || '');
}

/** Why the two records cannot be merged, or '' when they can. */
function mergeBlockedReason(keep, dup, companyId) {
  if (!keep || !dup) return 'One of the two customers was not found.';
  if (keep.id && dup.id && keep.id === dup.id) return 'Pick two different customers.';
  if (tenantOf(keep) !== companyId || tenantOf(dup) !== companyId) return 'Both customers must be in your company.';
  if (keep.deleted === true || keep.mergedInto) return 'The customer to keep is in the trash. Restore it first.';
  if (dup.deleted === true || dup.mergedInto) return 'That customer was already merged or moved to the trash.';
  return '';
}

/** The fields the kept record takes from the other one. */
function fillPatch(keep, dup) {
  const patch = {};
  FILL_FIELDS.forEach((f) => {
    if (blank(keep[f]) && !blank(dup[f])) patch[f] = dup[f];
  });
  // A second, different phone is kept as the alternate number.
  const kp = digits10(keep.phone), dp = digits10(dup.phone);
  if (kp && dp && kp !== dp && blank(keep.altPhone) && blank(patch.altPhone)) {
    patch.altPhone = dup.phone;
    patch.altPhoneDigits = dp;
  }
  // The other record's customer number is not reused: the kept record keeps its own.
  if (!blank(keep.customerId)) delete patch.customerId;
  return patch;
}

/** New id for a job copied from the other record (never collides with the kept record's own). */
function copiedJobId(dupId, jobId) {
  return 'm_' + String(dupId).slice(0, 60) + '_' + String(jobId).slice(0, 60);
}

/** New id for a subcollection doc copied over: its own id when free, else prefixed. photoSets are kept by job id, so each follows its copied job. */
function copiedDocId(dupId, docId, taken, name, jobMap) {
  if (name === 'photoSets') return (jobMap && jobMap[docId]) || copiedJobId(dupId, docId);
  return taken && taken[docId] ? 'm_' + String(dupId).slice(0, 60) + '_' + docId : docId;
}

/**
 * The jobs the kept record gains: each of the other record's jobs, or, when
 * it has none yet (its first job is made by a trigger), one built from it.
 * → [{ id, from, data }]
 */
function jobsToCopy(dup, dupJobs) {
  const list = (dupJobs && dupJobs.length) ? dupJobs : [Object.assign({ id: J.FIRST_JOB_ID }, J.firstJobFromLead(dup))];
  return list.map((j) => {
    const data = Object.assign({}, j);
    delete data.id;
    data.mergedFromLeadId = dup.id;
    data.mergedFromJobId = j.id;
    return { id: copiedJobId(dup.id, j.id), from: j.id, data };
  });
}

/**
 * The patch on a re-pointed top-level doc (its job id follows the copied job).
 * `name` is the collection: a token or envelope whose file sits under the
 * duplicate's folder also records that original owner (never overwriting an
 * earlier merge's stamp).
 */
function repointPatch(doc, keepId, dupId, jobMap, name) {
  const patch = { leadId: keepId, mergedFromLeadId: dupId };
  if (doc && typeof doc.jobId === 'string' && jobMap && jobMap[doc.jobId]) patch.jobId = jobMap[doc.jobId];
  if (PATH_STAMPED_REPOINT.indexOf(name) !== -1) patch.pathLeadId = PO.stampFor(doc, dupId);
  return patch;
}

/**
 * Who went on the other record's jobs and what they earned (companies/{id}/jobCrewPay, 2026-12-31), copied onto the job each
 * became. Its expenses move over, so without this the pay would be on one customer and the payment on the other.
 * recs = [{ id, leadId, jobId, … }], jobs = jobsToCopy(...). One saved before the customer had job ids is their first job's.
 * → [{ id, data }] under the record kept; the other record's own copy stays where it is, with that record in the trash.
 */
function crewPayToCopy(recs, jobs, keepId, dupId) {
  const at = (j) => { const c = j.data.createdAt; return (c && c.toMillis ? c.toMillis() : +new Date(c || 0)) || 0; };
  const list = (jobs || []).slice().sort((a, b) => at(a) - at(b)), first = list[0];
  const out = {};
  (recs || []).slice().sort((a, b) => (a.jobId ? 1 : 0) - (b.jobId ? 1 : 0)).forEach((r) => {
    const to = list.find((j) => j.from === r.jobId) || first;
    if (!to || r.leadId !== dupId) return;
    const data = Object.assign({}, r, { leadId: keepId, jobId: to.id, mergedFromLeadId: dupId });
    delete data.id;
    out[keepId + '__' + to.id] = data;
  });
  return Object.keys(out).map((id) => ({ id, data: out[id] }));
}

/** What a copied subcollection doc gains: where it came from, and (a documents row) whose folder its files are in. */
function copyPatch(name, doc, dupId) {
  const patch = { mergedFromLeadId: dupId };
  if (PATH_STAMPED_SUB.indexOf(name) !== -1) patch.pathLeadId = PO.stampFor(doc, dupId);
  return patch;
}

/** Whether a top-level doc belongs to this company (never touch another tenant's doc). */
function docInTenant(doc, companyId) {
  if (!doc) return false;
  if (typeof doc.companyId === 'string' && doc.companyId) return doc.companyId === companyId;
  if (typeof doc.userId === 'string' && doc.userId) return doc.userId === companyId;
  return false;
}

module.exports = {
  FILL_FIELDS, REPOINT_COLLECTIONS, SUB_COLLECTIONS,
  PATH_STAMPED_REPOINT, PATH_STAMPED_SUB,
  tenantOf, mergeBlockedReason, fillPatch, copiedJobId, copiedDocId, jobsToCopy, repointPatch, crewPayToCopy, copyPatch, docInTenant,
};
