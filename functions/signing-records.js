/**
 * signing-records.js — which estimates the rep meant the customer to see, and
 * every record of a customer that can hold a signature (2026-12-30).
 *
 * One copy of each, for the customer's page (portal.js), the files it opens
 * (portal-files.js) and the CRM's panel about both (portal-share.js).
 *
 * NOT a Cloud Function. Requires no packages.
 */
'use strict';

const { recordInPortalTenant } = require('./portal-authz');
const { FIRST_JOB_ID } = require('./jobs-logic');

const CONTRACT_DOC_TYPES = ['contract', 'proposal'];
const READ_LIMIT = 200;

/**
 * "The rep meant the homeowner to see this estimate", any one of: the share
 * stamp, a signature request, sentAt. A bare saved estimate is private
 * (portal.js getHomeownerPortalView says why). "Stop sharing" (customerHidden,
 * portal-share.js) beats all three; a signed estimate is the customer's own
 * record and stays, also when it was signed on a document we sent and never
 * shared itself (signedPrice.from 'sign_request', 2026-12-31: the customer signed
 * $6,600 and the page went on showing another estimate, "Sent to you"). One
 * signed in person stays private until the rep shares it.
 */
const SHARED_SIG = ['sent', 'viewed', 'signed', 'declined', 'expired'];
const isShared = (e) =>
  (e.customerHidden !== true || e.signatureStatus === 'signed' || !!e.signedPrice)
  && (e.sharedWithHomeowner === true
    || SHARED_SIG.includes(e.signatureStatus)
    || (!!e.signedPrice && e.signedPrice.from === 'sign_request')
    || !!e.sentAt);

/** When the job on the card began, for a customer back for another one; 0 on a first job. */
async function jobStart(db, get, leadId, lead) {
  const id = lead && lead.activeJobId;
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id) || id === FIRST_JOB_ID) return 0;
  const s = await get(db.doc(`leads/${leadId}/jobs/${id}`));
  const at = s && s.exists ? (s.data() || {}).createdAt : null;
  return at && typeof at.toMillis === 'function' ? at.toMillis() : 0;
}

/** Every record of this customer that can hold a signature, this company's only. `get` is plain or a transaction's. */
async function load(db, get, leadId, lead, ownerUid) {
  const tenant = { companyId: String(lead.companyId || ''), uids: new Set([lead.userId, ownerUid].filter(Boolean)) };
  const q = async (name, fields) => (await get(db.collection(name).where('leadId', '==', leadId).limit(READ_LIMIT))).docs
    .map((x) => Object.assign({}, x.data(), { id: x.id })).filter((r) => recordInPortalTenant(r, fields, tenant));
  const estimates = await q('estimates', ['userId']);
  const deals = await q('deal_rooms', ['userId']);
  const envelopes = await q('esign_envelopes', ['ownerUid']);
  // Server-written, and tied to the customer by the server when they are made.
  const links = (await get(db.collection('doc_sign_tokens').where('leadId', '==', leadId).limit(READ_LIMIT))).docs.map((x) => Object.assign({}, x.data(), { id: x.id }));
  const documents = (await get(db.collection(`leads/${leadId}/documents`).where('type', 'in', CONTRACT_DOC_TYPES).limit(READ_LIMIT))).docs.map((x) => Object.assign({}, x.data(), { id: x.id }));
  return { lead, estimates, deals, envelopes, links, documents, jobStartMs: await jobStart(db, get, leadId, lead) };
}

module.exports = { isShared, SHARED_SIG, jobStart, load, CONTRACT_DOC_TYPES, READ_LIMIT };
