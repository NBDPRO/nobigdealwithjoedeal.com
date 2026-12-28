/**
 * functions/lead-request-erase.js — a permanently deleted customer's original
 * request goes with them (J-058, Joe 2026-12-27: "draft that fix as well").
 *
 * THE GAP. A website form, a Thumbtack lead and a Yelp lead are each stored
 * twice: the request as it arrived (contact_leads, estimate_leads,
 * thumbtack_leads, yelp_leads, ... server-only) and the CRM card the bridge
 * makes from it (lead-bridge.js). Removing the customer from the Deleted bin
 * deleted the card and left the request: name, phone, email, address, message
 * and, for Thumbtack, the whole payload. The privacy page promises "delete or
 * anonymize" on request.
 *
 * WHICH REQUESTS. For the deleted card and for every duplicate merged into it
 * that is already gone:
 *   - the request its id names (`<collection>__<requestId>`, bridgeDocId);
 *   - every request the bridge attached to it (`attachedLeadId`,
 *     lead-bridge-alias.js: a repeat customer's second form has no card of its
 *     own).
 * And, from an /estimate request, what the same visit also wrote under the same
 * email or phone: the follow-up events in estimate_leads (result, button click,
 * "email my estimate") and the saved progress in funnel_abandoned. Those carry
 * no link to the card, so they go only when no other live request in this
 * company still has that email or phone.
 *
 * ERASED, NOT DELETED. The doc stays as a tombstone holding only KEEP fields
 * and `erasedAt`. The id must stay taken: Thumbtack and Zapier redeliver, the
 * webhooks store with create(), and a missing doc would let a redelivery
 * rebuild the customer that was just deleted. The dates and the source stay so
 * monthly lead counts do not change. A storm signup also stops
 * (`active: false`), because its phone number is gone.
 *
 * GUARDS.
 *   - Company: the request's company (untagged = NBD, as in the bridge) must be
 *     the deleted card's. A client can create a card with an id shaped like
 *     `contact_leads__x`, so the id alone proves nothing.
 *   - A request attached to a DIFFERENT customer is that customer's.
 *   - A card that came back at the same id keeps its request; a request newer
 *     than the delete is never touched.
 *   - A card merged into a customer that still exists: the caller does not call
 *     this (the request is the kept customer's history).
 *
 * THE PROOF OF TEXT CONSENT IS KEPT (Joe 2026-12-27): where the person ticked the
 * box, text-consent-proof.js keeps the number, date, words and page, readable by
 * the owner only, written in the same transaction as the tombstone.
 *
 * The one-time upload/answer links for an erased request are removed with it:
 * a late thank-you answer would otherwise write the details back.
 *
 * Firebase-free on purpose (db is passed in): lead-artifact-cleanup.js exports
 * become Cloud Functions, so helpers live here, and
 * scripts/audit-orphaned-lead-requests.js reads the same lists.
 */
'use strict';

const L = require('./lead-bridge-logic');
const { ALIAS_FIELD, aliasOf } = require('./lead-bridge-alias');
const { consentProofOf, proofRef } = require('./text-consent-proof');
const { timestampToNanos, isReservedLeadId } = require('./lead-artifact-paths');

const REQUEST_COLLECTIONS = Object.freeze(Object.keys(L.BRIDGE_KINDS));
const ESTIMATES = 'estimate_leads';
const FUNNEL = 'funnel_abandoned';
const GRANTS = 'public_lead_photo_grants';
const QUERY_CAP = 200;

// Everything else is dropped, so a field added to a form later is erased by default.
const KEEP = Object.freeze([
  'companyId', 'source', 'type', 'requestType', 'estimateStage', 'isTest',
  'createdAt', 'receivedAt', 'utm_source', 'utm_medium', 'utm_campaign',
  'ackEmailSentAt', 'followUpEmailSentAt',
]);
const KEEP_FUNNEL = Object.freeze(['createdAt', 'completedAt', 'recoveryEmailSentAt', 'currentStep']);

const str = (v) => (typeof v === 'string' ? v.trim() : '');

/** Pure: `<collection>__<requestId>` → { collection, requestId }, or null for any other lead id. */
function requestOfLeadId(leadId) {
  const id = String(leadId || '');
  for (const collection of REQUEST_COLLECTIONS) {
    const prefix = L.bridgeDocId(collection, '');
    if (id.startsWith(prefix) && id.length > prefix.length && id.indexOf('/') === -1) {
      return { collection, requestId: id.slice(prefix.length) };
    }
  }
  return null;
}

/** Pure: the company a request belongs to. Untagged = NBD's own site, as in resolveBridgeTarget. */
const requestTenant = (data, nbdOwnerUid) => String((data && data.companyId) || nbdOwnerUid || '');
/** Pure: the company a card belongs to (lead-bridge-alias.js, path-owner.js). */
const cardTenant = (card) => String((card && (card.companyId || card.userId)) || '');

/** Pure: is this stored request already a tombstone? Readers that list requests skip these. */
const isErased = (data) => !!(data && data.erasedAt);

/** Pure: what is left of a request. */
function tombstone(collection, data, erasedAt) {
  const d = data || {};
  const out = {};
  for (const k of (collection === FUNNEL ? KEEP_FUNNEL : KEEP)) if (d[k] !== undefined) out[k] = d[k];
  if (collection === 'storm_alert_subscribers') out.active = false;
  if (collection === FUNNEL) out.recoveryEmailStatus = 'erased';
  out.erasedAt = erasedAt;
  out.erasedReason = 'customer_deleted';
  return out;
}

/** Pure: the email and phone values one visit's other docs would carry. */
function contactKeys(data) {
  const d = data || {};
  const email = str(d.email);
  const phone = str(d.phone);
  return {
    emails: Array.from(new Set([email, email.toLowerCase()].filter(Boolean))),
    phones: phone ? [phone] : [],
  };
}

/**
 * @param {object} o
 * @param {object} o.db          admin Firestore
 * @param {string[]} o.leadIds   the deleted card, then its merged duplicates that are already gone
 * @param {object} o.lead        the deleted card's data (its company decides)
 * @param {object} o.watch       makeLeadWatch() of this run
 * @param {string} o.nbdOwnerUid the company an untagged request belongs to
 * @param {number} [o.deadlineAt]
 * @param {Date}   [o.now]
 * @returns {Promise<{erased:number, visitDocsErased:number, linksRemoved:number, skipped:number, proofsKept:number, keptShared:number, failures:string[]}>} never throws
 */
async function eraseLeadRequests(o) {
  const { db, lead, watch, nbdOwnerUid } = o;
  const deadlineAt = typeof o.deadlineAt === 'number' ? o.deadlineAt : Infinity;
  const erasedAt = o.now || new Date();
  const res = { erased: 0, visitDocsErased: 0, linksRemoved: 0, skipped: 0, proofsKept: 0, keptShared: 0, failures: [] };
  const tenant = cardTenant(lead);
  const ids = (o.leadIds || []).filter((id) => typeof id === 'string' && id && !isReservedLeadId(id));
  if (!tenant || tenant.includes('/') || !ids.length) return res;
  const idSet = new Set(ids);
  const late = () => Date.now() > deadlineAt;

  await watch.refresh();
  if (watch.recreated) { res.skipped++; return res; } // the card is back: the request is its history again

  // ── Find ───────────────────────────────────────────────────────────
  const found = new Map(); // path → { collection, ref }
  const add = (collection, ref) => { found.set(collection + '/' + ref.id, { collection, ref }); };
  for (const id of ids) {
    const own = requestOfLeadId(id);
    if (own) add(own.collection, db.collection(own.collection).doc(own.requestId));
    for (const collection of REQUEST_COLLECTIONS) {
      if (late()) { res.failures.push('requests: out of time — some may remain'); return res; }
      try {
        const snap = await db.collection(collection).where(ALIAS_FIELD, '==', id).limit(QUERY_CAP).get();
        for (const d of snap.docs) add(collection, d.ref);
        if (snap.docs.length >= QUERY_CAP) res.failures.push(`${collection}: more than ${QUERY_CAP} attached requests — some may remain`);
      } catch (e) { res.failures.push(`${collection} query: ${e.message}`); }
    }
  }

  // Judge and replace in one transaction, so an answer landing meanwhile is not put back.
  // → the data that was there, or null when it was left alone.
  async function erase(collection, ref, mayErase) {
    try {
      const done = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return null;
        const data = snap.data() || {};
        if (isErased(data)) return null;
        const createNs = timestampToNanos(snap.createTime);
        if (createNs == null || createNs > watch.cutoffNs || !mayErase(data)) { res.skipped++; return null; }
        const proof = consentProofOf(data, erasedAt);
        if (proof) tx.set(proofRef(db, tenant, proof.id), proof.doc);
        tx.set(ref, tombstone(collection, data, erasedAt));
        return { data, proof: !!proof };
      });
      if (done && done.proof) res.proofsKept++;
      return done ? done.data : null;
    } catch (e) {
      res.failures.push(`${collection} erase: ${e.message}`);
      return null;
    }
  }

  // ── The requests ───────────────────────────────────────────────────
  const emails = new Set();
  const phones = new Set();
  for (const { collection, ref } of found.values()) {
    if (late()) { res.failures.push('requests: out of time — some may remain'); return res; }
    const was = await erase(collection, ref, (d) => {
      const alias = aliasOf(d);
      return requestTenant(d, nbdOwnerUid) === tenant && (!alias || idSet.has(alias));
    });
    if (!was) continue;
    res.erased++;
    try {
      const links = await db.collection(GRANTS).where('publicId', '==', ref.id).limit(QUERY_CAP).get();
      for (const g of links.docs) {
        if ((g.data() || {}).collection !== collection) continue;
        await g.ref.delete();
        res.linksRemoved++;
      }
    } catch (e) { res.failures.push(`${GRANTS}: ${e.message}`); }
    if (collection === ESTIMATES) {
      const c = contactKeys(was);
      c.emails.forEach((v) => emails.add(v));
      c.phones.forEach((v) => phones.add(v));
    }
  }

  // ── What the same /estimate visit also wrote ───────────────────────
  // Found first, erased after: one shared email or phone keeps the whole visit.
  const byContact = [...[...emails].map((v) => ['email', v]), ...[...phones].map((v) => ['phone', v])];
  if (!byContact.length) return res;
  const visit = new Map(); // path → { collection, ref, mayErase }
  try {
    for (const [field, value] of byContact) {
      if (late()) throw new Error('out of time');
      const snap = await db.collection(ESTIMATES).where(field, '==', value).limit(QUERY_CAP).get();
      if (snap.docs.length >= QUERY_CAP) throw new Error(`too many docs share one ${field}`);
      for (const d of snap.docs) {
        const data = d.data() || {};
        if (requestTenant(data, nbdOwnerUid) !== tenant || isErased(data)) continue;
        if (!L.isFollowUpEvent(ESTIMATES, data)) { res.keptShared++; return res; } // someone else's live request
        visit.set(ESTIMATES + '/' + d.id, { collection: ESTIMATES, ref: d.ref, mayErase: (now) => L.isFollowUpEvent(ESTIMATES, now) && requestTenant(now, nbdOwnerUid) === tenant });
      }
      // funnel_abandoned is NBD's own /estimate page only (funnel-recovery.js).
      if (tenant !== String(nbdOwnerUid || '')) continue;
      const saved = await db.collection(FUNNEL).where(field === 'phone' ? 'phoneNumber' : 'email', '==', value).limit(QUERY_CAP).get();
      for (const d of saved.docs) visit.set(FUNNEL + '/' + d.id, { collection: FUNNEL, ref: d.ref, mayErase: () => true });
    }
  } catch (e) { res.failures.push(`estimate visit docs kept: ${e.message}`); return res; }
  for (const v of visit.values()) {
    if (late()) { res.failures.push('estimate visit docs: out of time — some may remain'); return res; }
    if (await erase(v.collection, v.ref, v.mayErase)) res.visitDocsErased++;
  }
  return res;
}

module.exports = {
  eraseLeadRequests, requestOfLeadId, requestTenant, cardTenant, isErased, tombstone,
  REQUEST_COLLECTIONS, KEEP, KEEP_FUNNEL,
};
