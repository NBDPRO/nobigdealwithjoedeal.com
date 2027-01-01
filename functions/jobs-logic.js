/**
 * jobs-logic.js — pure rules for "a customer can have more than one job"
 * (Jo's live-CRM handoff 2026-09-30 #1; plan:
 * documentation/projects/CRM-JOBS-AND-MONEY-PAPER-PLAN-2026-09-30.md).
 *
 * The model: /leads/{leadId} stays the CUSTOMER (ids like
 * thumbtack_leads__… survive). Each piece of work is a JOB at
 * leads/{leadId}/jobs/{jobId}. The lead's `activeJobId` names the job its
 * legacy fields (stage, jobValue, scheduledDate, …) currently describe.
 *
 * PHASE 1 (this file + functions/jobs-mirror.js): every screen and writer
 * still uses the lead's own fields, so the lead is the source of truth and a
 * trigger MIRRORS those fields into the active job. The first job is created
 * on the lead's next write (or by scripts/backfill-lead-jobs.js). Nothing a
 * user sees changes.
 *
 * PHASE 2 flips the direction for the pipeline: one card per OPEN job (Jo,
 * J3: "two open job cards" when a second job starts before the first is paid
 * in full and closed), "＋ Add job", and the active job's fields mirrored back
 * onto the lead for every legacy reader.
 */
'use strict';

// The per-JOB fields. Everything else on a lead is about the CUSTOMER
// (name, phone, email, property data, notes, referral code, tags …).
const JOB_FIELDS = Object.freeze([
  // pipeline
  'stage', 'stageRole', 'stageStartedAt', 'stageHistory', 'closedAt', 'lostReason',
  // what the job is
  'jobType', 'subType', 'trades', 'jobValue', 'source', 'scopeOfWork', 'damageType',
  // J-041 (2026-12-20): how it is paid / what work / cause / property; jobType is the track
  'fundingType', 'workType', 'lossCause', 'propertyClass', 'lenderKind', 'legacyJobType', 'warrantyAppliesManual',
  'primaryEstimateId', 'openWarrantyClaimId',
  // insurance claim
  'claimStatus', 'insCarrier', 'claimNumber', 'claimFiledBy', 'policyNumber', 'dateOfLoss',
  'claimSubmitted', 'claimSubmittedDate', 'supplementLog',
  'carrierDecisionAt', 'estimateAmount', 'deductibleOrOwedByHO', 'supplementStatus',
  // finance
  'financeCompany', 'loanAmount', 'loanStatus', 'preQualLink',
  // schedule
  'scheduledDate', 'scheduledWeek', 'scheduledStart', 'scheduledEndDate', 'scheduledDurationMin',
  'adjusterMeetingDate', 'adjusterMeetingStart', 'adjusterName', 'adjusterPhone', 'crew',
  // paperwork
  'contractFiledAt', 'permitFiledAt', 'aobFiledAt', 'warrantyCertFiledAt', 'cocFiledAt', 'warrantyApplies',
  // the visit the rep picked to offer (2026-12-30, booking-events.js / portal-booking.js)
  'bookingKind', 'bookingKindStage',
  // done (2026-11-09: per job, so a second job never inherits the first one's date)
  'installCompletedAt', 'warrantyReg',
  // billed outside the CRM (2026-12-12 live test): { number, date, amountCents }
  'externalInvoice',
]);

// The first job of every customer has a fixed id, so a retried trigger or a
// re-run backfill can never create it twice.
const FIRST_JOB_ID = 'j1';

// Firestore values compare by JSON: Timestamps carry {_seconds,_nanoseconds}
// (admin) or toMillis(); normalise both to millis so a round trip is a no-op.
function norm(v) {
  if (v === undefined) return null;
  if (v && typeof v.toMillis === 'function') return { __ms: v.toMillis() };
  if (v instanceof Date) return { __ms: v.getTime() };
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') {
    const o = {};
    Object.keys(v).sort().forEach((k) => { o[k] = norm(v[k]); });
    return o;
  }
  return v;
}
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

/** A short human title for a job, from what the lead says it is. */
function titleFor(lead) {
  const l = lead || {};
  const bits = [];
  if (l.subType) bits.push(String(l.subType).replace(/_/g, ' '));
  else if (l.jobType) bits.push(String(l.jobType).replace(/_/g, ' '));
  if (Array.isArray(l.trades) && l.trades.length) bits.push(l.trades.slice(0, 3).join(' + '));
  const t = bits.join(' · ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Job';
}

/** The job doc for a customer's FIRST job, built from the lead's fields. */
function firstJobFromLead(lead) {
  const l = lead || {};
  const job = {};
  JOB_FIELDS.forEach((f) => { if (l[f] !== undefined) job[f] = l[f]; });
  job.title = titleFor(l);
  job.property = {
    address: l.address || '',
    lat: Number.isFinite(l.lat) ? l.lat : null,
    lng: Number.isFinite(l.lng) ? l.lng : null,
  };
  job.companyId = l.companyId || null;
  job.userId = l.userId || null;
  job.createdAt = l.createdAt || null;
  job.origin = 'lead';
  return job;
}

/**
 * Mirror patch: the job fields whose value on the lead differs from the job.
 * A field the lead no longer has is cleared (null) on the job. → {} when in
 * sync, which is what makes the trigger's own writes a no-op.
 */
function mirrorPatch(lead, job) {
  const l = lead || {}, j = job || {};
  const patch = {};
  JOB_FIELDS.forEach((f) => {
    const lv = l[f] === undefined ? null : l[f];
    const jv = j[f] === undefined ? null : j[f];
    if (!same(lv, jv)) patch[f] = lv;
  });
  // Keep ownership in step (a lead reassigned to another rep).
  if (l.userId && l.userId !== j.userId) patch.userId = l.userId;
  if (l.companyId && l.companyId !== j.companyId) patch.companyId = l.companyId;
  return patch;
}

/**
 * The job's property after the customer's address changed (NBD-0308 #7, Joe's
 * live test 2026-12-14: the record was corrected to Fairfield Township, but
 * the Jobs card kept "Hamilton", the city the job was made with). The address
 * is the customer's, not a job field, so mirrorPatch never carried it.
 *
 * A job follows the customer's address when it was built from the lead
 * (origin 'lead' / 'rebuilt'), has no address, or sat at the lead's previous
 * address. A job at another property keeps its own. → { property } or null
 * when nothing changes (so the trigger stays loop-safe).
 *   before: the lead before this write (null when unknown)
 */
function propertyFollowPatch(before, lead, job) {
  const l = lead || {}, j = job || {};
  const addr = typeof l.address === 'string' ? l.address.trim() : '';
  if (!addr) return null;
  const jp = j.property || {};
  const cur = typeof jp.address === 'string' ? jp.address : '';
  const prev = before && typeof before.address === 'string' ? before.address : null;
  const follows = j.origin === 'lead' || j.origin === 'rebuilt' || !cur || (prev !== null && cur === prev);
  if (!follows) return null;
  const next = {
    address: l.address,
    lat: Number.isFinite(l.lat) ? l.lat : null,
    lng: Number.isFinite(l.lng) ? l.lng : null,
  };
  const curLat = Number.isFinite(jp.lat) ? jp.lat : null;
  const curLng = Number.isFinite(jp.lng) ? jp.lng : null;
  if (cur === next.address && curLat === next.lat && curLng === next.lng) return null;
  return { property: next };
}

/**
 * Is this job still OPEN? Jo (J3, 2026-09-30): a job is done only when it is
 * closed out AND paid in full; a lost job is done too. `paidInFull` is set by
 * the invoice side (phase 2); until then a won-and-closed job without the flag
 * still counts as open, which errs toward showing its card.
 */
function isOpen(job) {
  const j = job || {};
  if (j.stageRole === 'lost') return false;
  const closed = String(j.stage || '').toLowerCase() === 'closed' || j.stageRole === 'won' && !!j.closedAt;
  return !(closed && j.paidInFull === true);
}

const msOf = (t) => (t && typeof t.toMillis === 'function') ? t.toMillis()
  : (t instanceof Date ? t.getTime() : (typeof t === 'number' ? t : (Date.parse(t) || 0)));

/**
 * Stage 2b: should the customer's card move to another job? Jo (J3): the
 * card shows the next job once the current one is closed out AND paid in
 * full (or lost). The ACTIVE job is judged on the LEAD's live fields (the
 * mirror may lag) plus the job's own paidInFull. → the job to promote (the
 * OLDEST open other job) or null.
 */
function pickPromotion(lead, jobs) {
  const l = lead || {};
  const list = (jobs || []).filter((j) => j && j.id);
  const active = list.find((j) => j.id === l.activeJobId);
  if (!active) return null;
  const effective = Object.assign({}, active);
  JOB_FIELDS.forEach((f) => { if (l[f] !== undefined) effective[f] = l[f]; });
  if (isOpen(effective)) return null;
  const open = list.filter((j) => j.id !== active.id && isOpen(j))
    .sort((a, b) => msOf(a.createdAt) - msOf(b.createdAt));
  return open[0] || null;
}

/**
 * The lead patch that makes `job` the active one: every per-job field set
 * from the job (null where the job has none, so the previous job's claim,
 * schedule etc. do not linger on the card) + activeJobId. The mirror then
 * finds lead and job equal and writes nothing.
 */
function promotionPatch(job) {
  const j = job || {};
  const patch = {};
  JOB_FIELDS.forEach((f) => { patch[f] = j[f] === undefined ? null : j[f]; });
  patch.activeJobId = j.id;
  return patch;
}

/**
 * The lead as ONE of its jobs: the customer's fields with that job's per-job
 * fields laid over it (null where the job has none) and the job's property
 * address. Same overlay the pipeline cards use (docs/pro/js/jobs-store.js
 * cardsFor), so a non-active job reads the same on the calendar as on its card.
 */
function jobView(lead, job) {
  const v = Object.assign({}, lead || {});
  const j = job || {};
  JOB_FIELDS.forEach((f) => { v[f] = j[f] === undefined ? null : j[f]; });
  if (j.property && typeof j.property.address === 'string' && j.property.address) v.address = j.property.address;
  return v;
}

/**
 * Every job of these customers as a lead-shaped record, for MONEY totals
 * (open pipeline, booked value): a customer's second job adds its own value
 * and stage. Server mirror of docs/pro/js/jobs-store.js records() — the rule
 * the Home KPI tiles use (review R2-2-7, 2026-10-06): the lead stands for its
 * ACTIVE job; each other job is the lead with that job's per-job fields laid
 * over it; a customer with no jobs (or whose activeJobId is not among them)
 * counts once as the lead. Counts of CUSTOMERS must keep using the leads.
 *   jobsByLead: { [leadId]: [{ id, ...jobDoc }] } (missing → leads as-is)
 */
function jobRecords(leads, jobsByLead) {
  const out = [];
  for (const l of leads || []) {
    if (!l) continue;
    const jobs = (jobsByLead && l.id && jobsByLead[l.id]) || [];
    if (!jobs.length) { out.push(l); continue; }
    if (!jobs.some((j) => j && j.id === l.activeJobId)) out.push(l);
    for (const j of jobs) {
      if (!j) continue;
      if (j.id === l.activeJobId) { out.push(l); continue; }
      const c = Object.assign({}, l);
      JOB_FIELDS.forEach((f) => { c[f] = j[f] === undefined ? null : j[f]; });
      c._jobId = j.id;
      out.push(c);
    }
  }
  return out;
}

/** Group collectionGroup('jobs') docs by their parent lead id (de-duplicated). */
function jobsByLeadFromDocs(docs) {
  const byLead = {};
  const seen = {};
  (docs || []).forEach((d) => {
    const leadId = d && d.ref && d.ref.parent && d.ref.parent.parent && d.ref.parent.parent.id;
    if (!leadId || seen[leadId + '/' + d.id]) return;
    seen[leadId + '/' + d.id] = 1;
    (byLead[leadId] = byLead[leadId] || []).push(Object.assign({ id: d.id }, d.data()));
  });
  return byLead;
}

module.exports = { JOB_FIELDS, FIRST_JOB_ID, titleFor, firstJobFromLead, mirrorPatch, propertyFollowPatch, isOpen, same, pickPromotion, promotionPatch, jobView, jobRecords, jobsByLeadFromDocs };
