/**
 * signed-work.js — one signature for one piece of work, whichever route it
 * comes by, and no signature on an estimate that is no longer shared
 * (J-127 items 2 and 3, 2026-12-30).
 *
 * A customer can accept on four routes: the package page (/deal), an e-sign
 * contract, a generated contract's signing link, and in person. Each one
 * already refused a second signature on the SAME estimate (portal-after-signing.js,
 * esign-io.js retireOtherOffers). Two DIFFERENT estimates for one roof could
 * still both be accepted, one after the other or at the same moment.
 *
 * The rule: an offer is refused when something already signed on this customer
 * covers the same trade (job-words.js), unless
 *   - the rep marked the estimate as separate work (estimates.separateWork), or
 *   - the signature belongs to an earlier job of a returning customer.
 * Gutters after a signed roof share no trade, so an add-on signs as before. A
 * change order, a completion certificate and a warranty are not offers here at
 * all. When a contract does not say what it covers (an uploaded PDF), it closes
 * only the offers that were already out when it was signed: what the rep sends
 * later was sent knowing about it.
 *
 * Nothing extra is stored. What is signed is read from the records each route
 * already writes in its own transaction (the deal room, the envelope's signers,
 * the signing link), and `refusal` is called INSIDE that transaction, with its
 * reads. Two accepts in the same instant therefore read each other's record:
 * Firestore lets one commit, runs the other again, and it is refused.
 *
 * NOT a Cloud Function.
 */
'use strict';

const PAS = require('./portal-after-signing');
const JW = require('./job-words');
const { recordInPortalTenant } = require('./portal-authz');
const { envelopeIsContract } = require('./job-spine-logic');
const { FIRST_JOB_ID } = require('./jobs-logic');
const { envelopeOfferMs, normalizeSigners } = require('./esign-logic');

// Reached for only when something fails, so this file loads with no packages (the pure suites run it as it is).
const logger = { warn: (...a) => { try { require('firebase-functions/v2').logger.warn(...a); } catch (_) { console.warn(...a); } } };

const CONTRACT_DOC_TYPES = ['contract', 'proposal'];
const READ_LIMIT = 200;
const ALREADY_MSG = 'You have already signed for this work, so there is nothing more to sign here. If this is for extra work, ask your rep to send it again.';
const HIDDEN_MSG = 'This estimate is no longer shared. Ask your rep for an update.';

const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const ms = (v) => {
  if (v && typeof v.toMillis === 'function') return v.toMillis();
  const n = v instanceof Date ? v.getTime() : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const live = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.deleted !== true);

/** The rep took this estimate off the customer's page. A signed one cannot be taken off. */
const isHidden = (est) => !!est && est.customerHidden === true && !PAS.estimateIsSigned(est);

/** Does this envelope ask the customer to agree to the job itself? */
const isOfferEnvelope = (env) => !!env && (env.kind === 'estimate' || envelopeIsContract(env));

/**
 * Pure. Everything signed on this customer: [{ key, route, estimateId, trades, atMs, title }].
 * trades [] = the record does not say what it covers.
 */
function signedOn(d) {
  const o = d || {};
  const estimates = live(o.estimates);
  const byId = Object.fromEntries(estimates.map((e) => [e.id, e]));
  const tradesOf = (id) => (byId[id] ? JW.tradesOfEstimate(byId[id]) : []);
  const out = [];
  estimates.filter(PAS.estimateIsSigned).forEach((e) => out.push({
    key: 'estimate:' + e.id, route: 'estimate', estimateId: e.id, trades: JW.tradesOfEstimate(e),
    atMs: ms(e.signedAt) || ms(e.signedPrice && e.signedPrice.at) || ms(e.signatureUpdatedAt), title: e.title || e.name || '',
  }));
  live(o.deals).filter(PAS.dealIsAccepted).forEach((r) => out.push({
    key: 'deal:' + r.id, route: 'deal', estimateId: okId(r.estimateId) ? r.estimateId : null, trades: tradesOf(r.estimateId), atMs: ms(r.acceptedAt), title: '',
  }));
  live(o.envelopes).filter(isOfferEnvelope).forEach((e) => {
    if (e.status === 'voided' || e.status === 'declined') return;
    const signers = normalizeSigners(e).filter((s) => s.status === 'signed');
    if (!signers.length && e.status !== 'completed') return;
    const at = signers.map((s) => ms(s.signedAt) || ms(s.at)).filter(Boolean).sort((a, b) => b - a)[0];
    out.push({ key: 'envelope:' + e.id, route: 'esign', estimateId: okId(e.estimateId) ? e.estimateId : null, trades: tradesOf(e.estimateId), atMs: ms(e.signedAt) || at || 0, title: e.title || '' });
  });
  const signedDocs = {};
  live(o.links).filter((t) => t.status === 'signed' && CONTRACT_DOC_TYPES.includes(t.docType || (t.priceSnapshot ? 'contract' : ''))).forEach((t) => {
    const id = t.priceSnapshot && okId(t.priceSnapshot.estimateId) ? t.priceSnapshot.estimateId : null;
    signedDocs[t.docId] = true;
    out.push({ key: 'link:' + t.id, docId: t.docId, route: 'contract', estimateId: id, trades: tradesOf(id), atMs: ms(t.signedAt), title: t.docTypeName || '' });
  });
  live(o.documents).filter((r) => CONTRACT_DOC_TYPES.includes(r.type) && (r.status === 'signed' || r.signedAt) && !signedDocs[r.id]).forEach((r) => {
    const id = okId(r.estimateId) ? r.estimateId : null;
    out.push({ key: 'document:' + r.id, docId: r.id, route: 'contract', estimateId: id, trades: tradesOf(id), atMs: ms(r.signedAt), title: r.typeName || '' });
  });
  return out;
}

/**
 * Pure. The signed work that already covers this offer, or null.
 * mine = { key, docId?, route, estimateId, trades, madeMs, separate }
 */
function conflict(mine, signed, jobStartMs) {
  const m = mine || {};
  for (const s of (signed || [])) {
    if (s.key === m.key || (m.docId && s.docId === m.docId)) continue;
    if (m.estimateId && s.estimateId === m.estimateId) {
      // The same estimate. A contract after an online acceptance is the paper for the same
      // agreement, and a revision goes out to be signed again; the package page's own rule
      // (portal-after-signing.js dealLinkRefusal) covers the estimate's signature. What is left
      // is two contract links for it: the older link closes when the other is signed.
      if (s.route === 'estimate') continue;
      if (m.route === 'deal' ? s.route !== 'deal' && s.atMs >= m.madeMs : s.route !== 'deal' && s.atMs && s.atMs >= m.madeMs) return s;
      continue;
    }
    if (m.separate) continue;
    if (jobStartMs && s.atMs && s.atMs < jobStartMs) continue;   // an earlier job's contract
    if (m.trades && m.trades.length && s.trades.length) {
      if (m.trades.some((x) => s.trades.includes(x))) return s;
      continue;
    }
    if (s.atMs && m.madeMs && s.atMs >= m.madeMs) return s;
  }
  return null;
}

/** Pure. The ids of unsigned estimates whose work is already signed on another record. */
function replacedIds(d, jobStartMs) {
  const signed = signedOn(d);
  if (!signed.length) return new Set();
  const signedIds = new Set(signed.map((s) => s.estimateId).filter(Boolean));
  return new Set(live(d.estimates).filter((e) => !signedIds.has(e.id) && conflict({
    key: 'estimate:' + e.id, route: 'estimate', estimateId: e.id, trades: JW.tradesOfEstimate(e), separate: e.separateWork === true,
    madeMs: ms(e.sharedAt) || ms(e.sentAt) || ms(e.createdAt),
  }, signed, jobStartMs)).map((e) => e.id));
}

/** When the job on the card began, for a customer back for another one; 0 on a first job. */
async function jobStart(db, get, leadId, lead) {
  const id = lead && lead.activeJobId;
  if (!okId(id) || id === FIRST_JOB_ID) return 0;
  const s = await get(db.doc(`leads/${leadId}/jobs/${id}`));
  return s && s.exists ? ms((s.data() || {}).createdAt) : 0;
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

/**
 * May this offer still be signed? null = yes, else { status, code, reason, message }.
 * `reason` is the word the signing pages already know (esign-sign.js, sign-page.js).
 *   get  ref or query → snapshot: `(x) => x.get()` when a page loads, `(x) => tx.get(x)` when it is signed
 *   o    { leadId, ownerUid, key, docId?, route: 'deal'|'esign'|'contract', estimateId, madeMs }
 * Throws when a read fails: a signature is not taken on a guess.
 */
async function refusal(db, get, o) {
  if (!okId(o && o.leadId)) return null;
  const ls = await get(db.doc(`leads/${o.leadId}`));
  const lead = ls && ls.exists ? (ls.data() || {}) : null;
  if (!lead) return null;   // each route decides for itself what a missing customer means
  const d = await load(db, get, o.leadId, lead, o.ownerUid);
  const est = d.estimates.find((e) => e.id === o.estimateId) || null;
  if (isHidden(est)) return { status: 410, code: 'not_shared', reason: 'revoked', message: HIDDEN_MSG };
  const hit = conflict({
    key: o.key, docId: o.docId, route: o.route, estimateId: o.estimateId || null, madeMs: ms(o.madeMs),
    trades: est ? JW.tradesOfEstimate(est) : [], separate: !!est && est.separateWork === true,
  }, signedOn(d), d.jobStartMs);
  return hit ? { status: 410, code: 'already_signed', reason: 'signed', message: ALREADY_MSG, with: hit } : null;
}

/** For a page that is only being opened: a failed read serves the page, the signature itself is checked again. */
async function refusalOnLoad(db, o) {
  try { return await refusal(db, (x) => x.get(), o); } catch (e) {
    logger.warn('[signed-work] check on open failed', { route: o && o.route, err: e && e.message });
    return null;
  }
}

/** The error a route's transaction throws; every signing route answers `_http` with `_msg`. */
function refusalError(r) {
  const e = new Error(r.code);
  e._http = r.status; e._msg = r.message; e._reason = r.reason; e._json = { error: r.message, code: r.code };
  return e;
}

/** The offers these helpers know, from each route's own record. */
const offerOf = {
  deal: (t, room) => ({ leadId: t.leadId, ownerUid: t.ownerUid, key: 'deal:' + t.dealId, route: 'deal',
    estimateId: okId(t.estimateId) ? t.estimateId : (okId(room && room.estimateId) ? room.estimateId : null), madeMs: ms(t.mintedAt) }),
  /** null = not an offer (a change order, a completion certificate): never refused here. */
  envelope: (env, id) => (isOfferEnvelope(env) ? { leadId: env.leadId, ownerUid: env.ownerUid, key: 'envelope:' + id, route: 'esign',
    estimateId: okId(env.estimateId) ? env.estimateId : null, madeMs: envelopeOfferMs(env) } : null),
  link: (t, id) => (CONTRACT_DOC_TYPES.includes(t.docType || (t.priceSnapshot ? 'contract' : '')) ? { leadId: t.leadId, ownerUid: t.ownerUid, key: 'link:' + id, docId: t.docId, route: 'contract',
    estimateId: t.priceSnapshot && okId(t.priceSnapshot.estimateId) ? t.priceSnapshot.estimateId : null,
    madeMs: ms(t.priceSnapshot && t.priceSnapshot.mintedAtMs) || ms(t.mintedAt) } : null),
};

/**
 * The open signing requests that this customer's newest signature has replaced:
 * e-sign envelopes and contract links for another estimate covering the same
 * work. They are closed so nobody gets a reminder to sign the roof twice (the
 * same estimate's are closed by esign-io.js retireOtherOffers). Never throws.
 * → how many were closed
 */
async function closeReplaced(db, { leadId, ownerUid, by }) {
  let n = 0;
  try {
    if (!okId(leadId)) return 0;
    const ls = await db.doc(`leads/${leadId}`).get();
    if (!ls.exists) return 0;
    const d = await load(db, (x) => x.get(), leadId, ls.data() || {}, ownerUid);
    const signed = signedOn(d);
    const ask = (off) => {
      const est = d.estimates.find((e) => e.id === off.estimateId) || null;
      return conflict(Object.assign({}, off, { trades: est ? JW.tradesOfEstimate(est) : [], separate: !!est && est.separateWork === true }), signed, d.jobStartMs);
    };
    for (const e of d.envelopes.filter((x) => (x.status === 'sent' || x.status === 'viewed') && isOfferEnvelope(x))) {
      if (!ask(offerOf.envelope(e, e.id))) continue;
      const IO = require('./esign-io');
      const r = await IO.retireEnvelope(db, e.id, { why: 'contract_signed', by, reason: 'the same work was signed on another document', keepPartlySigned: true });
      if (r.result === 'voided') { n++; await IO.syncEstimate(db, e.id, r.env, 'voided'); }
    }
    for (const t of d.links.filter((x) => x.status === 'pending')) {
      const off = offerOf.link(t, t.id);
      if (!off || !ask(off)) continue;
      const ref = db.doc(`doc_sign_tokens/${t.id}`);
      n += await db.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        if (!s.exists || (s.data() || {}).status !== 'pending') return 0;
        tx.update(ref, { status: 'superseded', supersededWhy: 'contract_signed', supersededAt: require('firebase-admin/firestore').FieldValue.serverTimestamp() });
        return 1;
      });
    }
  } catch (e) { logger.warn('[signed-work] closing replaced offers failed', { leadId, err: e && e.message }); }
  return n;
}

/** Sending an estimate to be signed shows it again: a "Stop sharing" from before no longer holds. */
async function showAgain(db, estimateId, est) {
  if (est && est.customerHidden === true && okId(estimateId)) await db.doc(`estimates/${estimateId}`).update({ customerHidden: false });
}

/**
 * Before an estimate goes out to be signed: is its work already signed? The rep is told and
 * decides. `separateWork: true` from them is recorded on the estimate, and the check then
 * leaves it alone on every route. Returns the words to refuse with, or ''.
 */
async function refusalAtSend(db, { leadId, lead, ownerUid, estimateId, separateWork, by }) {
  if (!okId(leadId) || !okId(estimateId) || !lead) return '';
  const d = await load(db, (x) => x.get(), leadId, lead, ownerUid);
  const est = d.estimates.find((e) => e.id === estimateId);
  if (!est || est.separateWork === true) return '';
  const hit = conflict({ key: 'send', route: 'send', estimateId, trades: JW.tradesOfEstimate(est), madeMs: Date.now() }, signedOn(d), d.jobStartMs);
  if (!hit) return '';
  if (separateWork === true) {
    await db.doc(`estimates/${estimateId}`).update({ separateWork: true, separateWorkBy: by || null, separateWorkAtMs: Date.now() });
    return '';
  }
  return 'This customer already signed for this kind of work' + (hit.title ? ' (' + String(hit.title).slice(0, 80) + ')' : '')
    + '. If this estimate replaces it, change the signed estimate and send that one again. If it is separate work, confirm that and send it.';
}

module.exports = { signedOn, conflict, replacedIds, jobStart, load, refusal, refusalOnLoad, refusalError, refusalAtSend, closeReplaced, showAgain, offerOf, isHidden, isOfferEnvelope, ALREADY_MSG, HIDDEN_MSG };
