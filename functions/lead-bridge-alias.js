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
 * Writers that run on the same create event as the bridge (the photo upload,
 * the new-lead push) wait for it briefly (resolveCrmLeadSettled); every writer
 * follows a merge of the customer's card one hop, inside the same company and
 * only when the keeper records the merge (followMerge).
 *
 * OPEN OWNER DECISION (Jo, not yet answered): the bridge attaches a request to
 * a customer on a phone or an email alone (or a same-street plus name match),
 * and the form is anonymous. So anyone who knows a customer's phone or email
 * can submit a web request that lands on that customer's card, and with it get
 * a photo grant: up to MAX_PHOTOS (10) photos per REQUEST, not per customer,
 * go into that customer's gallery (phase 'Before', source 'web_form',
 * sharedWithHomeowner false; re-encoded, EXIF stripped), and the thank-you
 * answers and repeat-request notes append text to the card the same way. Only
 * the per-IP limits stop repeats (submit 20 a minute, upload 30 per 10
 * minutes).
 *
 * What the attach does to the card (customer-match-logic.js attachPatch, on
 * main since #3484, not added by the alias): it appends a "Repeat ... request"
 * block to the notes and fills what the card has BLANK from the request: the
 * email, the phone, the alternate phone (a request that matched on the email
 * with a different phone, when the card has no alternate), and the address.
 * After the attach a visitor can NOT change the card's name, address, phone,
 * map point or consent, set a last name, its scheduling choice or a referral
 * code through the alias paths (estimate-funnel.js buildCrmPatch,
 * public-lead-photos.js _applyIntake); the one fill left there is a blank email.
 *
 * Where the photos show: the web photo is filed under the tenant OWNER's userId
 * (public-lead-photos.js, target.ownerUid), not the matched card's owner. The
 * CRM gallery reads photos by leadId plus userId == the signed-in user (and a
 * companyId scope for company_admin, manager and viewer only: photo-engine.js,
 * photo-cache.js scopesFor). So the owner, an admin and a manager see an
 * attached photo; a sales_rep who owns the matched card does not, although it
 * has the right leadId. (On a card the bridge made, the card's owner IS the
 * tenant owner, so nothing was missing there; the gap comes with attached
 * cards that a rep owns.) Setting the photo's userId to the matched card's
 * owner would fix it, but the Storage path stays under the owner's uid and has
 * to keep agreeing with the photo doc (lead-artifact-paths photoObjectUid), so
 * it needs its own check, and it is left alone here.
 *
 * Options: accept it as it is, or hold an attached request's photos as
 * unreviewed, or cap them per customer (and, separately, file them under the
 * matched card's owner).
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

/** Pure: milliseconds of a stored creation stamp (Timestamp, {seconds}, number), or null. */
function createdMsOf(data) {
  const v = data && data.createdAt;
  if (v && typeof v.toMillis === 'function') { const n = v.toMillis(); return Number.isFinite(n) ? n : null; }
  const sec = v && (v.seconds != null ? v.seconds : v._seconds);
  if (sec != null && sec !== '' && Number.isFinite(Number(sec))) return Number(sec) * 1000;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// One read of the public doc: its alias, and when it was made. Throws on a failed read.
async function readPublic(db, collection, publicId) {
  const snap = await db.collection(collection).doc(String(publicId)).get();
  const data = snap && snap.exists ? snap.data() : null;
  return { exists: !!data, alias: aliasOf(data), createdMs: createdMsOf(data) };
}

// The company a lead card belongs to: its companyId, or its owner's uid for a
// solo owner's card that has none (companyId == uid). '' when the card names
// neither. The same rule as customer-merge-logic.js tenantOf, copied here
// because that file pulls in jobs-logic and this module stays light.
const tenantOf = (card) => String((card && (card.companyId || card.userId)) || '');

// The customer card the request was attached to, or the card that customer was
// merged into since (customer-merge.js trashes the duplicate: deleted +
// mergedInto), one hop: whatever is written after a merge has to reach the
// card the rep still sees. A failed read answers the alias itself. (The merge
// does not copy the lead's notes text, so a finish that reads its started line
// from the notes adds no finish block on the keeper; answers and photos do land.)
//
// The pointer is only followed into the same company. `mergedInto` is a field
// the card's own rep can write from the browser (firestore.rules does not
// freeze it), and the writers that follow it use the admin SDK, which skips the
// rules: an unchecked pointer would let that rep aim a public request's notes,
// blank-email fill, photos and push link at any card in any company (and read
// whether an id exists, from the answer). A merge only ever joins two cards of
// one company (customer-merge.js mergeBlockedReason), so a pointer that leaves
// the company, or names a card that is not there, is not a merge: the alias
// itself stays the target.
//
// Inside one company the pointer alone is still forgeable: a sales_rep who owns
// the card can aim `mergedInto` at a colleague's card. A real merge also writes
// `mergedLeadIds: arrayUnion(duplicate)` on the keeper in the same transaction
// (customer-merge.js, the only writer of either field on a lead), and a rep
// cannot write that on a card they do not own. So the keeper must list the card
// the pointer comes from; a pointer without that back-link is not a merge and
// is not followed.
async function followMerge(db, alias) {
  try {
    const snap = await db.collection('leads').doc(alias).get();
    const card = snap && snap.exists ? (snap.data() || {}) : null;
    const m = card ? card.mergedInto : '';
    const keepId = typeof m === 'string' && m.trim() && m.indexOf('/') === -1 ? m.trim() : '';
    if (!keepId || keepId === alias) return alias;
    const keep = await db.collection('leads').doc(keepId).get();
    const kd = keep && keep.exists ? (keep.data() || {}) : null;
    const company = tenantOf(card);
    const sameCompany = !!kd && !!company && tenantOf(kd) === company;
    const recorded = !!kd && Array.isArray(kd.mergedLeadIds) && kd.mergedLeadIds.indexOf(alias) !== -1;
    return sameCompany && recorded ? keepId : alias;
  } catch (_) {
    return alias;
  }
}

/**
 * The CRM card for one public request. A failed read answers with the bridge
 * id, as every caller did before the alias existed.
 * → { id, attached }  (attached: the request was added to an existing customer)
 */
async function resolveCrmLead(db, collection, publicId) {
  const fallback = { id: L.bridgeDocId(collection, publicId), attached: false };
  try {
    const p = await readPublic(db, collection, publicId);
    return p.alias ? { id: await followMerge(db, p.alias), attached: true } : fallback;
  } catch (_) {
    return fallback;
  }
}

// A request the bridge has had this long is not still racing its caller.
const BRIDGE_RACE_MS = 60 * 1000;

/**
 * resolveCrmLead for a writer that cannot be retried by a trigger (the photo
 * upload, the new-lead push). The bridge runs on the same create event as
 * they do, so a request it has not reached yet has neither an alias nor its own
 * card, and the bridge id is a guess that is wrong if the bridge then attaches
 * the request. For a request made in the last minute, re-resolve up to `tries`
 * times, `waitMs` apart, until the alias is recorded or the request's own card
 * exists, then answer what resolves (the bridge id after the last try, as every
 * caller did before the alias). An older request (or a public doc with no
 * creation stamp, or none at all) is not waited on: the bridge has had its
 * time. A failed read is tried again like a card that is not there yet.
 * → { id, attached }
 */
async function resolveCrmLeadSettled(db, collection, publicId, opts) {
  const o = opts || {};
  const tries = Math.max(1, Math.floor(Number(o.tries)) || 3);
  const waitMs = Number(o.waitMs) >= 0 ? Number(o.waitMs) : 1500;
  const wait = typeof o.wait === 'function' ? o.wait : (ms) => new Promise((r) => setTimeout(r, ms));
  const now = typeof o.now === 'function' ? o.now : Date.now;
  const fallback = { id: L.bridgeDocId(collection, publicId), attached: false };
  for (let i = 0; i < tries; i++) {
    if (i) await wait(waitMs);
    let p = null;
    try { p = await readPublic(db, collection, publicId); } catch (_) { p = null; }
    if (p && p.alias) return { id: await followMerge(db, p.alias), attached: true };
    if (p && (!p.exists || p.createdMs === null || now() - p.createdMs > BRIDGE_RACE_MS)) return fallback;
    if (p) {
      try {
        const own = await db.collection('leads').doc(fallback.id).get();
        if (own && own.exists) return fallback;
      } catch (_) {
        return fallback;
      }
    }
  }
  return fallback;
}

module.exports = { ALIAS_FIELD, aliasOf, createdMsOf, resolveCrmLead, resolveCrmLeadSettled, BRIDGE_RACE_MS };
