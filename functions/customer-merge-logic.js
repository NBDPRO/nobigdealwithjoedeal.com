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
const CPL = require('./care-plan-logic');

// Contact fields the kept record takes from the other one only when its own
// is blank. A different second phone goes to altPhone.
const FILL_FIELDS = Object.freeze(['email', 'phone', 'phoneDigits', 'altPhone', 'altPhoneDigits', 'address', 'city', 'state', 'zip', 'lat', 'lng', 'customerId', 'clipsShared']);

// Top-level collections whose docs name the customer by leadId.
const REPOINT_COLLECTIONS = Object.freeze([
  'invoices', 'estimates', 'photos', 'appointments', 'notes', 'expenses', 'communications',
  'phone_texts', 'phone_calls', 'sms_log', 'email_log', 'doc_sign_tokens', 'esign_envelopes',
  'portal_tokens', 'deal_rooms', 'report_share_tokens', 'job_events', 'attic_overrides',
  'yardSigns', 'tasks', 'customerAuditEvents', 'agent_inbox', 'notifications',
  // The Roof Care Plan membership (Joe, 2026-12-25). Not moved by docInTenant like the rest: carePlanMoves decides it.
  'careplans',
  // The Close Board accept link (Joe, 2026-12-25): every status moves, so a used or lapsed link stays in the customer's history. Only who
  // it is about changes: status, expiry, prices and the signing evidence are not touched, so nothing is revived. ownerUid stays (path-owner.js keptDealTarget).
  'deal_accept_tokens',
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
// record, and the retention cron can still expire a recording's audio through the copy. A deal link's page is not under a lead's folder:
// it carries the stamp for the customer it was made for (path-owner.js dealLinkFirstLead), and so does its deal room, for the next link made on it.
const PATH_STAMPED_REPOINT = Object.freeze(['doc_sign_tokens', 'esign_envelopes', 'report_share_tokens', 'deal_accept_tokens', 'deal_rooms']);
const PATH_STAMPED_SUB = Object.freeze(['documents', 'recordings']);

// Top-level rows a rep writes under his OWN uid with no company stamp: a dashboard quick-upload photo (userId, companyId only since it
// was stamped), a call or text tap in communications (userId), a timeline note in notes (userId: the author, the rule makes it the signed-in
// user; no companyId), an older estimate (userId), a retired top-level task (userId), an sms_log / email_log row (uid: the sender;
// companyId only when the sender had one), a deal room saved before his claims loaded (userId;
// close-board.js writes his uid as the company: left behind, its estimate moved without it and a second link took a second signature). docInTenant cannot decide these (the uid is not the company id), so before 2026-12-20 a
// cross-rep merge left rep B's on the trashed duplicate, where a photo went with it (row and Storage object) and so did every note
// (onLeadDeleted sweeps notes by leadId) when the duplicate left Trash. The value is the field that names the creator; '' = the row has
// no owner at all (a job_events idempotency marker: leadId, event, sourceId, a company or null), so it can never be proven and is only counted.
const LEFTOVER_CREATOR = Object.freeze({
  photos: 'userId', communications: 'userId', notes: 'userId', tasks: 'userId', estimates: 'userId',
  deal_rooms: 'userId', sms_log: 'uid', email_log: 'uid', job_events: '',
});
const LEFTOVER_COLLECTIONS = Object.freeze(Object.keys(LEFTOVER_CREATOR));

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

/**
 * Whether a Roof Care Plan row (careplans/{id}.leadId names the duplicate) follows the merge onto the kept customer.
 * A plan is the PLATFORM tenant's product (care-plan.js: companyId = the platform owner), and everything that serves it (the Stripe
 * webhook's mirror, checkout, the billing link) refuses a customer that does not carry that same companyId. So the row moves only when
 * it names the company the merge runs in AND the kept customer names that company itself: not docInTenant's userId fallback (a plan with
 * no company stamp is nobody's to move) and not a kept card that is in the tenant only by its userId (the webhook would never mirror
 * onto it, so a moved plan would show a stale badge for good). Another company's row with the same lead id never moves.
 */
function carePlanMoves(row, keep, companyId) {
  return !!row && !!keep && typeof companyId === 'string' && companyId !== ''
    && row.companyId === companyId && keep.companyId === companyId;
}

// A mirror that gives the badge, the 10% repair discount and storm priority (the rule care-plan-logic.js leadMirror writes and the CRM reads).
const liveMirror = (m) => !!m && typeof m === 'object' && m.member === true && CPL.isMemberStatus(m.status);
const liveRow = (p) => !!p && !!p.data && CPL.isMemberStatus(p.data.status);
const newestFirst = (a, b) => ((Number(b.data.activatedAtMs) || 0) - (Number(a.data.activatedAtMs) || 0)) || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));

/**
 * The leads/{id}.carePlan mirror the kept customer carries after the plans moved onto it. `moved` = [{ id, data }], the plan rows
 * that move; `own` = [{ id, data }], the plan rows the kept customer already holds (omit it to judge by the mirror alone). The mirror is
 * rebuilt from a plan's own row (the server-written truth, what the webhook would write), never copied from the duplicate's lead document.
 * Whether the kept customer holds a live plan is read off its plan ROWS when they are given: a mirror that names a plan which has ended
 * (a lost mirror write) is not a live plan, and a live row with no mirror is one.
 *   'filled'   a moved plan is live (active / past_due) and the kept customer holds no live plan: it gets that plan's mirror
 *              (the newest activation when several moved)
 *   'kept'     the kept customer holds a live plan and its mirror names it: the mirror stays exactly as it is. If a live plan moved
 *              too that is TWO LIVE PLANS (twoLive): both rows stay on the kept customer, none is deleted or merged, and the merge
 *              reports it for a person to look
 *   'rebuilt'  two live plans, but the kept mirror does not name a live plan of its own (missing, or stale): rebuilt from its newest live row
 *   'none'     no live plan moved: nothing is written (an ended or pending plan gives no badge, so its mirror is not carried)
 * → { patch, mirror, twoLive }; patch is {} or { carePlan }.
 */
function carePlanFill(keep, moved, own) {
  const out = { patch: {}, mirror: 'none', twoLive: false };
  const live = (moved || []).filter(liveRow).sort(newestFirst);
  if (!live.length) return out;
  const cur = keep && keep.carePlan;
  const ownLive = Array.isArray(own) ? own.filter(liveRow).sort(newestFirst) : null;
  if (ownLive ? ownLive.length : liveMirror(cur)) {
    out.mirror = 'kept'; out.twoLive = true;
    if (ownLive && !(liveMirror(cur) && ownLive.some((p) => p.id === cur.carePlanId))) {
      out.patch.carePlan = CPL.leadMirror(ownLive[0].id, ownLive[0].data);
      out.mirror = 'rebuilt';
    }
    return out;
  }
  out.patch.carePlan = CPL.leadMirror(live[0].id, live[0].data);
  out.mirror = 'filled';
  return out;
}

/** What the merge result and trail row say about the plans: counts and the two flags a person looks for, never a name. */
function carePlanSummary(moved, left, fill) {
  return { moved, left, mirror: fill.mirror, twoLive: fill.twoLive };
}

/** New id for a job copied from the other record (never collides with the kept record's own). */
function copiedJobId(dupId, jobId) {
  return 'm_' + String(dupId).slice(0, 60) + '_' + String(jobId).slice(0, 60);
}

/**
 * A Care Plan's yearly inspection reminder (care-plan-logic.js inspectionTask: leads/{id}/tasks/careplan_{planId}_y{n}). Its id names the
 * plan and the year, so the same id on both customers is the same reminder: a merge run again after a failure must not copy it a second
 * time under a prefixed id.
 */
const isCarePlanReminderId = (id) => /^careplan_[A-Za-z0-9_-]+_y[0-9]+$/.test(String(id));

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

/**
 * The uid that has to vouch for a top-level doc that names neither a company nor a user, or ''
 * when docInTenant already decides it. A signing link (doc_sign_tokens) is minted with only
 * ownerUid and mintedBy; a portal link, e-sign envelope or portal visit log row of a customer
 * with no companyId carries companyId null and an ownerUid. docInTenant said no to all of them,
 * so the merge left them on the trashed duplicate and they died when it left Trash. The merge
 * proves such a row's owner against the duplicate's company (customer-merge.js); this only
 * says which rows need that proof, so a row that names ANOTHER company or user is never rescued by it.
 */
function ownerOnlyUid(doc) {
  if (!doc) return '';
  if (typeof doc.companyId === 'string' && doc.companyId) return '';
  if (typeof doc.userId === 'string' && doc.userId) return '';
  return typeof doc.ownerUid === 'string' ? doc.ownerUid : '';
}

/**
 * What to do with one top-level row that names the duplicate, in one of the LEFTOVER collections.
 *   { kind: 'taken' }        the merge's own mover decides it (the row names this company, or carries only an owner link): not a leftover
 *   { kind: 'prove', uid }   a creator uid, and no company stamp or the creator's OWN uid as the company (what the CRM writes for
 *                            `companyId` when a rep's claims have not loaded yet: it names him, not another company): moves only if the caller proves the uid is in the kept customer's company
 *   { kind: 'left' }         never moves: it names ANOTHER company (the stamp decides, whoever made it), or it has no creator to prove
 * A stamp written in the row (mergedFromLeadId, pathLeadId) is never read here: those fields are client-writable on these collections.
 */
function leftoverVerdict(name, row, companyId) {
  if (!row || typeof row !== 'object' || !Object.prototype.hasOwnProperty.call(LEFTOVER_CREATOR, name)) return { kind: 'left' };
  if (docInTenant(row, companyId) || ownerOnlyUid(row)) return { kind: 'taken' };
  const field = LEFTOVER_CREATOR[name];
  const uid = field ? row[field] : '';
  if (typeof row.companyId === 'string' && row.companyId && row.companyId !== uid) return { kind: 'left' };
  return typeof uid === 'string' && uid ? { kind: 'prove', uid } : { kind: 'left' };
}

module.exports = {
  FILL_FIELDS, REPOINT_COLLECTIONS, SUB_COLLECTIONS, LEFTOVER_CREATOR, LEFTOVER_COLLECTIONS,
  PATH_STAMPED_REPOINT, PATH_STAMPED_SUB,
  tenantOf, mergeBlockedReason, fillPatch, carePlanMoves, carePlanFill, carePlanSummary, isCarePlanReminderId, copiedJobId, copiedDocId, jobsToCopy, repointPatch, copyPatch, docInTenant, ownerOnlyUid, leftoverVerdict,
};
