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
const PA = require('./doc-send-checks');
const { isShared, jobStart, load, CONTRACT_DOC_TYPES } = require('./signing-records');
const { envelopeOfferMs, normalizeSigners } = require('./esign-logic');

// Reached for only when something fails, so this file loads with no packages (the pure suites run it as it is).
const logger = { warn: (...a) => { try { require('firebase-functions/v2').logger.warn(...a); } catch (_) { console.warn(...a); } } };

const ALREADY_MSG = 'This can’t be signed here, because this work, or earlier work of the same kind, is already signed. If this is for extra work, ask your rep to send it again.';
const HIDDEN_MSG = 'This estimate is no longer shared. Ask your rep for an update.';
// The estimate an unsigned paper was made from has been deleted (Lincoln, 2027-01-01).
const GONE_MSG = 'This document is no longer available. Ask your rep for the current version.';

// Over $25,000 with an unclear address: the papers' own words (quick-quote-logic.js SIGN_LATER).
const HELD_MSG = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';
// An older paper of a quote whose price or address was corrected (Lincoln, 2027-01-01).
const CHANGED_MSG = 'This document has been updated, so this copy can’t be signed. Nothing was signed. Your rep will send you the updated document to sign.';
// The same for the rep who tries to send one.
const REMAKE_MSG = 'This paper was made before the quote’s price or address was corrected. Make it again, then send the new one. Nothing was sent.';
// Papers signed on the estimate's price or terms, besides a contract and a proposal.
const TERMS_DOC_TYPES = ['payment_agreement', 'work_authorization'];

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
const isOfferEnvelope = (env) => !!env && PAS.isContractEnvelope(env);

/** Signed in person on an out-of-date paper: kept, but it does not count as the signature (in-person-signing-logic.js). */
const heldRow = (r) => !!r.evidenceRefused && (r.evidenceRefused.reasons || []).some((x) => x && x.code === 'outOfDate');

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
  live(o.documents).filter((r) => CONTRACT_DOC_TYPES.includes(r.type) && (r.status === 'signed' || r.signedAt) && !signedDocs[r.id] && !heldRow(r)).forEach((r) => {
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
  // One co-owner has already signed this very offer: the other may finish it.
  if ((signed || []).some((s) => s.key === m.key)) return null;
  for (const s of (signed || [])) {
    if (m.docId && s.docId === m.docId) continue;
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

/**
 * Pure. When a quote whose sales tax was once "to be confirmed" last had its price or address changed (ms), 0 = never.
 * The CRM saves heldTaxAt with that change (docs/pro/js/held-tax.js stamp) by the computer's own clock, so one that
 * runs ahead is held to the save itself.
 */
function correctedMs(est) {
  const at = est && est.heldTax ? ms(est.heldTaxAt) : 0, saved = ms(est && est.updatedAt);
  return at && saved ? Math.min(at, saved) : at;
}

/** Was this paper made before its quote was corrected? No estimateId: the customer's main one. A paper with no date is an old one. */
async function isOutdated(db, get, { leadId, lead, estimateId, madeMs }) {
  const id = okId(estimateId) ? estimateId : (lead || {}).primaryEstimateId;
  if (!okId(id)) return false;
  const s = await get(db.doc(`estimates/${id}`));
  const est = s && s.exists ? (s.data() || {}) : null;
  if (!est || est.deleted === true || (est.leadId && est.leadId !== leadId)) return false;
  return ms(madeMs) < correctedMs(est);
}

/** Pure. The estimate a paper says it was made from. */
const paperEstimateId = (o) => (o.paper && okId(o.paper.estimateId) ? o.paper.estimateId : null);
/** Pure. Why this offer's paper is out of date (doc-send-checks.js paperMoved), '' = it isn't. est: the estimate it was made from. */
function paperCode(o, est, lead) {
  const mine = est && (!est.leadId || est.leadId === o.leadId) ? est : null;
  return PA.paperMoved(o.paper, mine, lead, { terms: o.route === 'terms', price: o.route !== 'deal', bills: okId(o.bills) ? o.bills : null });
}
/** The stamp for a paper the server makes or takes in. */
const paperOf = (est, lead, estimateId) => PA.paperStamp(est, lead, estimateId);
/** Pure. A paper about to be made and sent for an address nobody can go by: the rep's words, or ''. */
const addressOpen = (est, lead) => (PA.paperMoved(paperOf(est, lead), est, lead) === 'unclear'
  ? 'The address on this customer is missing, or its state and ZIP code don’t match. Correct it, then send this. Nothing was sent.' : '');
/**
 * A package page is one stored file that any number of links can show, so a new link never makes an old page current:
 * it carries on with what the page was first sent as. `pageMadeAt` is when NBD Pro last made the page from its estimate
 * (close-board.js). The page prints the deal's own copy of the address, so that is compared too, whenever the link is made.
 * → { madeFrom, no }: `no` is the rep's words when the page has to be made again.
 */
async function dealPaper(db, { dealId, deal, est, estimateId, leadId, lead }) {
  const at = String(deal.pageMadeAt || '');
  const old = await db.collection('deal_accept_tokens').where('dealId', '==', dealId).get();
  const same = old.docs.map((d) => d.data() || {}).filter((t) => String(t.pageMadeAt || '') === at);
  const madeFrom = same.length ? (same.every((t) => t.madeFrom) ? same[0].madeFrom : null) : paperOf(est, lead, estimateId);
  let code = paperCode({ paper: madeFrom, route: 'deal', leadId }, est, lead);
  const on = paperOf(null, Object.assign({}, lead, { address: deal.address, propertyAddress: '' }), null).addr.lead;
  const now = paperOf(est, lead, estimateId).addr;
  // Written shorter on one of the two is not another address.
  const like = (a) => !a || (a + ' ').startsWith(on + ' ') || (on + ' ').startsWith(a + ' ');
  if (!code && deal.address && now.lead && !like(now.lead) && (!now.est || !like(now.est))) code = 'address';
  return { madeFrom, no: PA.paperWhy(code) };
}
/** Pure. Is this envelope out of date? One from before stamps that a signer has already signed is not: the other may finish it. */
function envelopeMoved(env, est, lead) {
  const code = PA.paperMoved(env.madeFrom, est, lead);
  return !!code && !(code === 'unstamped' && normalizeSigners(env).some((x) => x.status === 'signed'));
}

/**
 * The same question before anything goes out or is filed, in the rep's words ('' = it is up to date).
 *   paper  the stamp kept with it | route  as in `refusal` | bills  the estimate this signature will bill, if any
 */
async function paperRefusal(db, get, { paper, route, leadId, lead, bills }) {
  const from = paperEstimateId({ paper });
  const s = from ? await get(db.doc(`estimates/${from}`)) : null;
  return PA.paperWhy(paperCode({ paper, route, leadId, bills }, s && s.exists ? s.data() : null, lead));
}

/**
 * Is this document row an UNSIGNED paper that is out of date? Throws when its estimate can't be read. A row from before
 * stamps is not called out of date here: it can't be signed any more, but nothing says it is wrong.
 */
async function rowOutOfDate(db, leadId, lead, row) {
  const r = row || {};
  if (!PA.STAMPED.includes(r.type) || !r.madeFrom || r.signedAt || ['signed', 'wet_signed_uploaded'].includes(r.status)) return false;
  return !!(await paperRefusal(db, (x) => x.get(), { paper: r.madeFrom, route: TERMS_DOC_TYPES.includes(r.type) ? 'terms' : 'contract', leadId, lead }));
}

/**
 * Why a paper already signed by hand (on the rep's phone, or printed and brought back) is not filed as signed yet, in the
 * rep's words, or ''. It is held, never thrown away: the signed copy stays where it is (Lincoln, 2027-01-01). Throws when
 * a read fails. `row` is the document that was signed; a paper from before stamps is held when its estimate was saved
 * after it was made.
 */
async function heldAtFiling(db, { leadId, lead, row }) {
  const r = row || {};
  if (!PA.STAMPED.includes(r.type)) return '';
  const get = (x) => x.get(), from = paperEstimateId({ paper: r.madeFrom });
  const held = await heldReason(db, get, { leadId, lead, estimateId: from });
  if (held) return held;
  const main = okId(lead.primaryEstimateId) ? lead.primaryEstimateId : null;
  if (r.madeFrom) return paperRefusal(db, get, { paper: r.madeFrom, route: TERMS_DOC_TYPES.includes(r.type) ? 'terms' : 'contract', leadId, lead, bills: r.type === 'contract' ? main : null });
  const s = main ? await get(db.doc(`estimates/${main}`)) : null;
  const saved = s && s.exists ? ms((s.data() || {}).updatedAt) : 0, made = ms(r.createdAt);
  return saved && made && saved > made ? 'The estimate was saved again after this was made, so the price or terms on it may be old. Make it again.' : '';
}

/** The one estimate an uploaded contract is for: the customer's main one, or the only one on file. → { id, est } | null */
async function tieEstimate(db, leadId, lead) {
  const ok = (e) => e && e.deleted !== true && (!e.leadId || e.leadId === leadId);
  if (okId(lead.primaryEstimateId)) {
    const s = await db.doc(`estimates/${lead.primaryEstimateId}`).get();
    if (s.exists && ok(s.data())) return { id: lead.primaryEstimateId, est: s.data() };
  }
  const q = await db.collection('estimates').where('leadId', '==', leadId).limit(20).get();
  const live = q.docs.filter((x) => { const e = x.data(); return ok(e) && (e.userId === lead.userId || (!!lead.companyId && e.companyId === lead.companyId)); });
  return live.length === 1 ? { id: live[0].id, est: live[0].data() } : null;
}

/**
 * Why nothing may be signed on this estimate yet, or '': it is over $25,000 and its address, tax or terms are still
 * open (deposit-plan-view.js noTermsReason; Joe, 2026-12-31). Rep-facing words. With no estimateId the paper is judged
 * by the customer's main estimate, unless that one is already signed. `get` as in `refusal`.
 */
async function heldReason(db, get, { leadId, lead, estimateId }) {
  const id = okId(estimateId) ? estimateId : (lead || {}).primaryEstimateId;
  if (!okId(id)) return '';
  const s = await get(db.doc(`estimates/${id}`));
  const est = s && s.exists ? (s.data() || {}) : null;
  if (!est || est.deleted === true || (est.leadId && est.leadId !== leadId)) return '';
  if (id !== estimateId && PAS.estimateIsSigned(est) && !require('./customer-estimate-rows').hasUnsignedChanges(est)) return '';
  const price = Number(est.grandTotal != null ? est.grandTotal : est.total);
  return require('./deposit-plan-view').noTermsReason(est, lead, Math.round((price || 0) * 100));
}

/**
 * May this offer still be signed? null = yes, else { status, code, reason, message }.
 * `reason` is the word the signing pages already know (esign-sign.js, sign-page.js).
 *   get  ref or query → snapshot: `(x) => x.get()` when a page loads, `(x) => tx.get(x)` when it is signed
 *   o    { leadId, ownerUid, key, docId?, route: 'deal'|'esign'|'contract'|'terms', estimateId, madeMs, paper }
 * A held price (heldReason) stops every route but the package page, which can be read and has its own check
 * (deal-terms-hold.js). Every route asks whether its paper is out of date: made before its quote was corrected
 * (isOutdated), or made from an estimate, an address or terms that have changed since (`paper`, the stamp of
 * doc-send-checks.js paperStamp; no stamp = made before there was one). 'terms' = a payment agreement or work
 * authorization: not an offer, so nothing else is asked.
 * Throws when a read fails: a signature is not taken on a guess.
 */
async function refusal(db, get, o) {
  if (!okId(o && o.leadId)) return null;
  const ls = await get(db.doc(`leads/${o.leadId}`));
  const lead = ls && ls.exists ? (ls.data() || {}) : null;
  if (!lead) return null;   // each route decides for itself what a missing customer means
  const get1 = async (id) => { const s = await get(db.doc(`estimates/${id}`)); return s && s.exists ? Object.assign({}, s.data(), { id }) : null; };
  const held = o.route === 'deal' ? '' : await heldReason(db, get, { leadId: o.leadId, lead, estimateId: o.estimateId });
  const old = !held && await isOutdated(db, get, { leadId: o.leadId, lead, estimateId: o.estimateId, madeMs: o.paperMs || o.madeMs });
  const from = paperEstimateId(o);
  // An uploaded contract bills the customer's main estimate: once that is another one, this paper is not for it.
  const bills = o.uploaded === true ? lead.primaryEstimateId : null;
  const why = held ? '' : paperCode(Object.assign({ bills }, o), from ? await get1(from) : null, lead);
  const hold = held || why === 'unclear' ? { status: 409, code: 'terms_held', reason: 'terms_held', message: HELD_MSG }
    : why === 'gone' ? { status: 410, code: 'estimate_gone', reason: 'revoked', message: GONE_MSG }
      : old || why ? { status: 410, code: 'paper_changed', reason: 'changed', message: CHANGED_MSG } : null;
  if (o.route === 'terms') return hold;
  const d = await load(db, get, o.leadId, lead, o.ownerUid);
  const est = d.estimates.find((e) => e.id === o.estimateId) || null;
  if (isHidden(est)) return { status: 410, code: 'not_shared', reason: 'revoked', message: HIDDEN_MSG };
  const hit = conflict({
    key: o.key, docId: o.docId, route: o.route, estimateId: o.estimateId || null, madeMs: ms(o.madeMs),
    trades: est ? JW.tradesOfEstimate(est) : [], separate: !!est && est.separateWork === true,
  }, signedOn(d), d.jobStartMs);
  // One of the signers has signed a paper from before stamps: the other may finish it.
  const started = hold && why === 'unstamped' && !old && signedOn(d).some((s) => s.key === o.key);
  return hit ? { status: 410, code: 'already_signed', reason: 'signed', message: ALREADY_MSG, with: hit } : started ? null : hold;
}

/** For a page that is only being opened: a failed read serves the page, the signature itself is checked again. */
async function refusalOnLoad(db, o) {
  try { return await refusal(db, (x) => x.get(), o); } catch (e) {
    logger.warn('[signed-work] check on open failed', { route: o && o.route, err: e && e.message });
    return null;
  }
}

/**
 * The rep hears once per link that a customer met an out-of-date one: until a new copy goes out, the job waits on them.
 * Best effort. The link itself is never written down (`key` holds it, so only its hash is used).
 */
async function tellRepChanged(db, o, refused) {
  if (!refused || !['paper_changed', 'estimate_gone'].includes(refused.code) || !o || !o.ownerUid) return;
  try {
    const id = 'link_changed_' + require('crypto').createHash('sha256').update(String(o.key)).digest('hex').slice(0, 32);
    await db.doc('notifications/' + id).create({
      userId: o.ownerUid, leadId: o.leadId, type: 'sign_link_changed', priority: 'high', read: false,
      title: 'Your customer needs a new copy to sign',
      message: 'They opened a signing link, but it is out of date, so it can’t be signed. Make a new copy and send that one.',
      createdAt: require('firebase-admin/firestore').FieldValue.serverTimestamp(),
    });
  } catch (e) { if (!e || (e.code !== 6 && e.code !== 'already-exists')) logger.warn('[signed-work] rep notice failed', { err: e && e.message }); }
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
    estimateId: okId(t.estimateId) ? t.estimateId : (okId(room && room.estimateId) ? room.estimateId : null), madeMs: ms(t.mintedAt), paper: t.madeFrom || null }),
  /** null = not an offer (a change order, a completion certificate): never refused here. */
  envelope: (env, id) => (isOfferEnvelope(env) ? { leadId: env.leadId, ownerUid: env.ownerUid, key: 'envelope:' + id, route: 'esign',
    estimateId: okId(env.estimateId) ? env.estimateId : null, madeMs: envelopeOfferMs(env), paper: env.madeFrom || null, uploaded: !okId(env.estimateId),
    paperMs: ms(env.createdAt) } : null),   // sent again, it is still the paper it was made as
  link: (t, id) => (CONTRACT_DOC_TYPES.includes(t.docType || (t.priceSnapshot ? 'contract' : '')) ? { leadId: t.leadId, ownerUid: t.ownerUid, key: 'link:' + id, docId: t.docId, route: 'contract',
    estimateId: t.priceSnapshot && okId(t.priceSnapshot.estimateId) ? t.priceSnapshot.estimateId : null, paper: t.madeFrom || null,
    madeMs: ms(t.priceSnapshot && t.priceSnapshot.mintedAtMs) || ms(t.mintedAt) } : null),
  /** A link to a paper signed on the price that is not an offer itself. */
  terms: (t, id) => (TERMS_DOC_TYPES.includes(t.docType) ? { leadId: t.leadId, ownerUid: t.ownerUid, key: 'link:' + id, docId: t.docId, route: 'terms', estimateId: null, paper: t.madeFrom || null, madeMs: ms(t.mintedAt) } : null),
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
      const est = d.estimates.find((e) => e.id === off.estimateId);
      // Closed only when both sides say what they cover. An uploaded PDF, or an offer whose estimate is gone, stays
      // open (one-live-contract-per-estimate-2026-12-22.test.js); signing it is still checked, by `refusal`.
      if (!est) return null;
      return conflict(Object.assign({}, off, { trades: JW.tradesOfEstimate(est), separate: est.separateWork === true }), signed.filter((x) => x.trades.length), d.jobStartMs);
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
  let d;
  try { d = await load(db, (x) => x.get(), leadId, lead, ownerUid); } catch (e) {
    // Nothing goes out on a guess, and the rep is told it is worth another try.
    logger.warn('[signed-work] check before sending failed', { leadId, err: e && e.message });
    throw new (require('firebase-functions/v2/https').HttpsError)('unavailable', 'Could not check what this customer has already signed. Try again shortly. Nothing was sent.');
  }
  const est = d.estimates.find((e) => e.id === estimateId);
  if (!est || est.separateWork === true) return '';
  const hit = conflict({ key: 'send', route: 'send', estimateId, trades: JW.tradesOfEstimate(est), madeMs: Date.now() }, signedOn(d), d.jobStartMs);
  if (!hit) return '';
  if (separateWork === true) {
    await db.doc(`estimates/${estimateId}`).update({ separateWork: true, separateWorkBy: by || null, separateWorkAtMs: Date.now() });
    return '';
  }
  return 'This customer already signed for this kind of work' + (hit.title ? ' (' + String(hit.title).slice(0, 80) + ')' : '')
    + '. If this estimate replaces it, don’t send it: a signed paper can’t be changed, and any change to signed work goes on a change order. If it is separate work, confirm that and send it.';
}

module.exports = { heldReason, isOutdated, correctedMs, HELD_MSG, CHANGED_MSG, GONE_MSG, REMAKE_MSG, TERMS_DOC_TYPES, paperOf, addressOpen, dealPaper, envelopeMoved, paperCode, paperRefusal, rowOutOfDate, heldAtFiling, tieEstimate, signedOn, conflict, replacedIds, jobStart, load, refusal, refusalOnLoad, refusalError, refusalAtSend, closeReplaced, showAgain, offerOf, isShared, isHidden, isOfferEnvelope, tellRepChanged, ALREADY_MSG, HIDDEN_MSG };
