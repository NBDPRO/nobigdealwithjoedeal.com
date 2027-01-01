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
const { isShared, jobStart, load, CONTRACT_DOC_TYPES } = require('./signing-records');
const { envelopeOfferMs, normalizeSigners } = require('./esign-logic');

// Reached for only when something fails, so this file loads with no packages (the pure suites run it as it is).
const logger = { warn: (...a) => { try { require('firebase-functions/v2').logger.warn(...a); } catch (_) { console.warn(...a); } } };

const ALREADY_MSG = 'This can’t be signed here, because this work, or earlier work of the same kind, is already signed. If this is for extra work, ask your rep to send it again.';
const HIDDEN_MSG = 'This estimate is no longer shared. Ask your rep for an update.';

// Over $25,000 with an unclear address: the papers' own words (quick-quote-logic.js SIGN_LATER).
const HELD_MSG = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';
// An older paper of a quote whose price or address was corrected (Lincoln, 2027-01-01).
const CHANGED_MSG = 'This document has been updated, so this copy can’t be signed. Nothing was signed. Your rep will send you the updated document to sign.';
// The same for the rep who tries to send one.
const REMAKE_MSG = 'This paper was made before the quote’s price or address was corrected. Make it again, then send the new one. Nothing was sent.';
const REMAKE_DEAL_MSG = 'The quote’s price or address was corrected after this deal page was made. Open the estimate, save it, and send the deal page from there. Nothing was sent.';
// The same for a paper being signed with the rep there, and the line printed on it when it is opened again.
const REMAKE_SIGN_MSG = 'The quote’s price or address was corrected after this paper was made. Make it again, then have them sign the new one.';
const OLD_PAPER_LINE = 'Out of date. The price or address on this paper has been corrected since it was made, so this copy can’t be signed.';
// Papers signed on the estimate's price or terms, besides a contract and a proposal.
const TERMS_DOC_TYPES = ['payment_agreement', 'work_authorization'];
const PRICED_DOC_TYPES = CONTRACT_DOC_TYPES.concat(TERMS_DOC_TYPES);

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
 * The CRM saves heldTaxAt with that change (docs/pro/js/held-tax.js stamp). A computer with no server time to give
 * saves its own clock, so one that runs ahead is held to the save itself.
 */
function correctedMs(est) {
  const at = est && est.heldTax ? ms(est.heldTaxAt) : 0, saved = ms(est && est.updatedAt);
  return at && saved ? Math.min(at, saved) : at;
}

/** One estimate of this customer's company, archived ones included, or null. A paper's own source may have been moved to another customer. */
async function readEstimate(db, get, lead, id) {
  if (!okId(id)) return null;
  const s = await get(db.doc(`estimates/${id}`));
  const est = s && s.exists ? (s.data() || {}) : null, l = lead || {};
  const ours = est && ((est.userId && est.userId === l.userId) || (est.companyId && est.companyId === (l.companyId || l.userId)));
  return ours ? Object.assign({}, est, { id }) : null;
}

/** Every estimate of this customer, archived ones included, and the main one. */
async function customersEstimates(db, get, leadId, lead) {
  const l = lead || {}, all = {};
  (await get(db.collection('estimates').where('leadId', '==', leadId).limit(200))).docs.forEach((d) => {
    const e = d.data() || {};
    if ((e.userId && e.userId === l.userId) || (e.companyId && e.companyId === (l.companyId || l.userId))) all[d.id] = Object.assign({}, e, { id: d.id });
  });
  const main = all[l.primaryEstimateId] || await readEstimate(db, get, lead, l.primaryEstimateId);
  if (main) all[main.id] = main;
  return Object.keys(all).map((k) => all[k]);
}

/**
 * What a paper says about the quote it was made from (document-generator.js saves madeFrom on its row):
 * { sourceId, sourceKey, paperMs }. sourceKey = the quote's heldTaxKey at the time, '' for none yet, null when not known.
 */
function paperOf(row) {
  const r = row || {}, f = r.madeFrom && typeof r.madeFrom === 'object' ? r.madeFrom : {};
  const id = okId(f.estimateId) ? f.estimateId : null;
  return { sourceId: id, sourceKey: id && typeof f.key === 'string' ? f.key.slice(0, 2000) : null, paperMs: ms(r.createdAt) };
}

/**
 * When the quote this paper was made from was corrected after it, or 0: the paper is still good (Lincoln, 2027-01-01).
 *   sourceId, sourceKey, paperMs  as `paperOf`. The source decides, whatever the customer's main estimate is now, and an
 *                archived one still counts. A paper whose source is not known is out of date when ANY of this customer's
 *                quotes was corrected after it. No date: an old paper.
 *   estimateId, madeMs  the estimate a contract link locked its price from, and when it did: a correction after that stops it too
 */
async function outdatedSince(db, get, { leadId, lead, sourceId, sourceKey, paperMs, estimateId, madeMs }) {
  const since = (e, made, key) => {
    const at = correctedMs(e);
    return at && (key != null ? key !== String(e.heldTaxKey || '') : ms(made) < at) ? at : 0;
  };
  const source = await readEstimate(db, get, lead, sourceId);
  if (!source) return (await customersEstimates(db, get, leadId, lead)).reduce((m, e) => Math.max(m, since(e, paperMs, null)), 0);
  const at = since(source, paperMs, sourceKey);
  if (!okId(estimateId) || estimateId === sourceId) return at;
  const priced = await readEstimate(db, get, lead, estimateId);
  return Math.max(at, priced ? since(priced, madeMs || paperMs, null) : 0);
}
const isOutdated = async (db, get, o) => (await outdatedSince(db, get, o)) > 0;

/**
 * Why nothing may be signed on this estimate yet, or '': it is over $25,000 and its address, tax or terms are still
 * open (deposit-plan-view.js noTermsReason; Joe, 2026-12-31). Rep-facing words. estimateId: the one its price is locked
 * from; sourceId: the one the paper was made from. With neither, the customer's main estimate, or the newest when there
 * is no main one (as doc-preflight.js picks it). One already signed holds nothing, unless it is estimateId. `get` as in `refusal`.
 */
async function heldReason(db, get, { leadId, lead, estimateId, sourceId }) {
  const why = (est) => {
    if (!est) return '';
    if (est.id !== estimateId && PAS.estimateIsSigned(est) && !require('./customer-estimate-rows').hasUnsignedChanges(est)) return '';
    const price = Number(est.grandTotal != null ? est.grandTotal : est.total);
    return require('./deposit-plan-view').noTermsReason(est, lead, Math.round((price || 0) * 100));
  };
  const source = await readEstimate(db, get, lead, sourceId);
  const held = why(source);
  if (held || (source && (!okId(estimateId) || estimateId === source.id))) return held;
  const id = okId(estimateId) ? estimateId : (lead || {}).primaryEstimateId;
  if (okId(id)) {
    const est = await readEstimate(db, get, lead, id);
    return est && est.deleted !== true && (!est.leadId || est.leadId === leadId) ? why(est) : '';
  }
  return why(live(await customersEstimates(db, get, leadId, lead)).sort((a, b) => ms(b.createdAt) - ms(a.createdAt))[0]);
}

/** One of a customer's papers, by its row: the words to refuse a signature on it with now, or ''. Only one signed on the price. */
async function paperRefusal(db, get, { leadId, lead, row }) {
  if (!PRICED_DOC_TYPES.includes(row && row.type)) return '';
  const p = Object.assign({ leadId, lead }, paperOf(row));
  return (await heldReason(db, get, p)) || ((await isOutdated(db, get, p)) ? REMAKE_SIGN_MSG : '');
}
/** An unsigned paper that is out of date (one signed before the correction is the record of what was signed). */
async function isOldPaper(db, get, { leadId, lead, row }) {
  const r = row || {};
  if (!PRICED_DOC_TYPES.includes(r.type) || r.status === 'signed' || r.signedAt) return false;
  return isOutdated(db, get, Object.assign({ leadId, lead }, paperOf(r)));
}

/**
 * May this offer still be signed? null = yes, else { status, code, reason, message }.
 * `reason` is the word the signing pages already know (esign-sign.js, sign-page.js).
 *   get  ref or query → snapshot: `(x) => x.get()` when a page loads, `(x) => tx.get(x)` when it is signed
 *   o    { leadId, ownerUid, key, docId?, route: 'deal'|'esign'|'contract'|'terms', estimateId, madeMs } and `paperOf`'s three
 * A held price (heldReason) stops every route but the package page, which can be read and has its own check
 * (deal-terms-hold.js). 'terms' = a paper that is not an offer: only the hold, and whether its quote was corrected
 * since (isOutdated, every route), are asked.
 * Throws when a read fails: a signature is not taken on a guess.
 */
async function refusal(db, get, o) {
  if (!okId(o && o.leadId)) return null;
  const ls = await get(db.doc(`leads/${o.leadId}`));
  const lead = ls && ls.exists ? (ls.data() || {}) : null;
  if (!lead) return null;   // each route decides for itself what a missing customer means
  let p = o;
  // A link made before links carried it: the paper's own row says when it was made, and from which quote.
  if (!o.paperMs && okId(o.docId)) {
    const row = await get(db.doc(`leads/${o.leadId}/documents/${o.docId}`));
    if (row && row.exists) p = Object.assign({}, o, paperOf(row.data()));
  }
  p = Object.assign({}, p, { lead, paperMs: p.paperMs || o.madeMs });
  const held = o.route === 'deal' ? '' : await heldReason(db, get, p);
  const old = !held && await isOutdated(db, get, p);
  const hold = held ? { status: 409, code: 'terms_held', reason: 'terms_held', message: HELD_MSG }
    : old ? { status: 410, code: 'paper_changed', reason: 'changed', message: CHANGED_MSG } : null;
  if (o.route === 'terms') return hold;
  const d = await load(db, get, o.leadId, lead, o.ownerUid);
  const est = d.estimates.find((e) => e.id === o.estimateId) || null;
  if (isHidden(est)) return { status: 410, code: 'not_shared', reason: 'revoked', message: HIDDEN_MSG };
  const hit = conflict({
    key: o.key, docId: o.docId, route: o.route, estimateId: o.estimateId || null, madeMs: ms(o.madeMs),
    trades: est ? JW.tradesOfEstimate(est) : [], separate: !!est && est.separateWork === true,
  }, signedOn(d), d.jobStartMs);
  return hit ? { status: 410, code: 'already_signed', reason: 'signed', message: ALREADY_MSG, with: hit } : hold;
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

/** The paper behind a link, as it was when the link was made: saved on the link (`paper`), read back by offerOf. */
const paperForLink = (row) => { const p = paperOf(row); return { estimateId: p.sourceId, key: p.sourceKey, madeAtMs: p.paperMs || null }; };
const linkPaper = (t) => { const p = (t && t.paper) || {}; return paperOf({ madeFrom: p, createdAt: p.madeAtMs }); };

/** The offers these helpers know, from each route's own record. */
const offerOf = {
  deal: (t, room) => {
    const id = okId(t.estimateId) ? t.estimateId : (okId(room && room.estimateId) ? room.estimateId : null);
    return { leadId: t.leadId, ownerUid: t.ownerUid, key: 'deal:' + t.dealId, route: 'deal', estimateId: id, madeMs: ms(t.mintedAt), ...linkPaper(t), sourceId: id };
  },
  /** null = not an offer (a change order, a completion certificate): never refused here. */
  envelope: (env, id) => (isOfferEnvelope(env) ? { leadId: env.leadId, ownerUid: env.ownerUid, key: 'envelope:' + id, route: 'esign',
    estimateId: okId(env.estimateId) ? env.estimateId : null, madeMs: envelopeOfferMs(env),
    sourceId: okId(env.estimateId) ? env.estimateId : null, paperMs: ms(env.createdAt) } : null),   // sent again, it is still the paper it was made as
  link: (t, id) => (CONTRACT_DOC_TYPES.includes(t.docType || (t.priceSnapshot ? 'contract' : '')) ? { leadId: t.leadId, ownerUid: t.ownerUid, key: 'link:' + id, docId: t.docId, route: 'contract',
    estimateId: t.priceSnapshot && okId(t.priceSnapshot.estimateId) ? t.priceSnapshot.estimateId : null,
    madeMs: ms(t.priceSnapshot && t.priceSnapshot.mintedAtMs) || ms(t.mintedAt), ...linkPaper(t) } : null),
  /** A link to a paper signed on the price that is not an offer itself: asked about the hold only. */
  terms: (t) => (TERMS_DOC_TYPES.includes(t.docType) ? { leadId: t.leadId, ownerUid: t.ownerUid, docId: t.docId, route: 'terms', estimateId: null, madeMs: ms(t.mintedAt), ...linkPaper(t) } : null),
};

/** The same paper with the out-of-date line at the top of its page, so it also prints and downloads with it. */
const withOldLine = (html) => {
  const line = '<div style="margin:0 0 16px;padding:12px 16px;border:2px solid #b3261e;color:#b3261e;font:700 14px/1.4 Arial,sans-serif">' + OLD_PAPER_LINE + '</div>';
  return /<body\b[^>]*>/i.test(html) ? html.replace(/<body\b[^>]*>/i, (m) => m + line) : line + html;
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

module.exports = { heldReason, isOutdated, outdatedSince, correctedMs, paperOf, paperForLink, paperRefusal, isOldPaper, withOldLine, CHANGED_MSG, REMAKE_MSG, REMAKE_DEAL_MSG, REMAKE_SIGN_MSG, OLD_PAPER_LINE, TERMS_DOC_TYPES, PRICED_DOC_TYPES, HELD_MSG, signedOn, conflict, replacedIds, jobStart, load, refusal, refusalOnLoad, refusalError, refusalAtSend, closeReplaced, showAgain, offerOf, isShared, isHidden, isOfferEnvelope, ALREADY_MSG, HIDDEN_MSG };
