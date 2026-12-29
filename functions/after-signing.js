/**
 * functions/after-signing.js: what the signing page may say comes next, and the
 * customer's project page link (2026-12-22). submitSignature and
 * submitEsignEnvelope put the answer in their response; the words are
 * docs/pro/js/after-signing.js.
 *
 * Only what this job's own record shows, never a date, an amount or a claim:
 *   contractor_signs    the record still has a signature box that is the company's
 *   contractor_reviews  a contract with no such box
 *   deposit             the draft deposit invoice was just made for this signing.
 *                       deposit-draft.js makes one only when the deposit rule asks
 *                       for money at signing, so a small cash job, a Kentucky hold
 *                       and an unresolved package never show this step
 *   schedule            a contract on a job that is signed and has no date yet
 *
 * The link is an existing live one, never a new one, and only for the person the
 * signing link was emailed to when that is the customer's own address: a link
 * handed over another way, or signed by somebody else, gets none.
 */
'use strict';

const HP = require('./homeowner-progress');
const PAS = require('./portal-after-signing');

const sameEmail = (a, b) => {
  const n = (v) => String(v == null ? '' : v).trim().toLowerCase();
  return !!n(a) && n(a) === n(b);
};

/** This customer's live project page link with at least `minLifeMs` left, or null. */
async function livePortalUrl(db, leadId, lead, minLifeMs) {
  const qs = await db.collection('portal_tokens').where('leadId', '==', leadId).limit(PAS.TOKEN_READ_LIMIT).get();
  const rows = qs.docs.map((d) => {
    const x = d.data() || {};
    return { id: d.id, leadId: x.leadId, ownerUid: x.ownerUid, purpose: x.purpose,
      expiresAtMs: x.expiresAt && x.expiresAt.toMillis ? x.expiresAt.toMillis() : 0, uses: x.uses, maxUses: x.maxUses };
  });
  return PAS.portalUrlFor(rows, leadId, lead.userId, Date.now() + (minLifeMs || 0));
}

/** Pure. a = { isContract, contractorSigns, spine (the job spine's answer), lead } */
function stepsFor(a) {
  const next = [];
  if (a.contractorSigns) next.push('contractor_signs');
  if (!a.isContract) return next;
  if (!a.contractorSigns) next.push('contractor_reviews');
  const draft = a.spine && a.spine.spine && a.spine.spine.depositDraft;
  if (draft && draft.created === true) next.push('deposit');
  const lead = a.lead || {};
  const key = a.lead ? HP.stageKeyFor(lead) : null;
  if (key && HP.STAGE_TO_STEP[key] === 'signed' && !lead.scheduledDate) next.push('schedule');
  return next;
}

/**
 * o = { leadId, isContract, contractorSigns, spine, emailedTo }. emailedTo: the
 * address the signing link was emailed to, '' when it was handed over another way.
 * → { next?, portalUrl? }: only what there is to say. Never throws.
 */
async function afterSigning(db, o) {
  const out = {};
  let lead = null;
  try {
    const ls = o.leadId ? await db.doc('leads/' + o.leadId).get() : null;
    lead = ls && ls.exists ? (ls.data() || {}) : null;
  } catch (_) { /* the steps that need the customer's record are left out */ }
  const next = stepsFor(Object.assign({}, o, { lead }));
  if (next.length) out.next = next;
  if (lead && lead.deleted !== true && lead.archived !== true && sameEmail(o.emailedTo, lead.email)) {
    try {
      const url = await livePortalUrl(db, o.leadId, lead);
      if (url) out.portalUrl = url;
    } catch (_) { /* no link */ }
  }
  return out;
}

module.exports = { afterSigning, stepsFor, livePortalUrl };
