/**
 * functions/lead-bridge-alias.js — which CRM card a public web request landed on.
 *
 * The lead bridge (lead-bridge.js) normally makes a card for a public request
 * at the deterministic id L.bridgeDocId(collection, publicId), and everything
 * that follows the request (thank-you answers, photos, the estimate finish, the
 * new-lead push link) writes to that id. Since #3484 (2026-12-15) the bridge
 * can instead ATTACH the request to a customer already in the CRM, and then no
 * card exists at the bridge id. It records where the request went on the public
 * doc (`attachedLeadId`), and those writers resolve their target here: the
 * attached card when the alias is there, the bridge id when it is not (a
 * request that got its own card, or one the bridge has not reached yet).
 *
 * Only the server writes the public collections (firestore.rules denies every
 * client write), so the alias cannot be forged by a visitor.
 *
 * No Firebase imports on purpose: estimate-funnel.js loads this inside the
 * public gateway, which must not pull in Storage or sharp.
 */
'use strict';

const L = require('./lead-bridge-logic');

const ALIAS_FIELD = 'attachedLeadId';

/** Pure: the alias on a public doc's data, or '' (never an id with a slash). */
function aliasOf(data) {
  const a = data && data[ALIAS_FIELD];
  return typeof a === 'string' && a.trim() && a.indexOf('/') === -1 ? a.trim() : '';
}

/**
 * The CRM card for one public request. A failed read answers with the bridge
 * id, as every caller did before the alias existed.
 * → { id, attached }  (attached: the request was added to an existing customer)
 */
async function resolveCrmLead(db, collection, publicId) {
  const fallback = { id: L.bridgeDocId(collection, publicId), attached: false };
  try {
    const snap = await db.collection(collection).doc(String(publicId)).get();
    const alias = snap && snap.exists ? aliasOf(snap.data()) : '';
    return alias ? { id: alias, attached: true } : fallback;
  } catch (_) {
    return fallback;
  }
}

module.exports = { ALIAS_FIELD, aliasOf, resolveCrmLead };
