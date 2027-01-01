/**
 * portal-share.js — what this customer can see right now, for the rep, and the
 * switch that takes an estimate or a signed agreement off their page
 * (J-127 items 1, 2, 4 and J-128 C5, 2026-12-30).
 *
 *   getPortalStatus      read only. Is a link live and until when, which
 *                        estimates the customer can open and where each one
 *                        shows, which signed papers their page lists, and what
 *                        in the CRM no longer agrees (the stage says one thing,
 *                        the dates and signatures another). It makes no link,
 *                        marks nothing viewed and changes no record.
 *   setPortalVisibility  shows or hides one estimate or one signed paper.
 *
 * Every answer comes from the code the customer's page itself uses
 * (signing-records.js isShared, portal-after-signing.js pickPortalEstimate and
 * estimatesBeside, homeowner-progress.js, portal-authz.js), so this panel and
 * the page cannot disagree about what is shown.
 *
 * Hiding never touches a signed estimate: that is the customer's own record of
 * what they agreed to. An unsigned one leaves the page, its own link stops, and
 * an open signing request for it is closed. One half signed by a co-owner is
 * refused here; it is ended from the e-sign list, where the rep sees who signed.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { canManageLead, portalTenant, recordInPortalTenant, portalLinkRefusal, leadIsGone } = require('./portal-authz');
const PAS = require('./portal-after-signing');
const SWK = require('./signed-work');
const ProductionFlow = require('./production-flow-logic');
const { resolveHomeownerProgress } = require('./homeowner-progress');
const { signedTitle, isDocVisibleToHomeowner } = require('./portal-doc-policy');
const PortalBooking = require('./portal-booking');
const KyLaw = require('./ky-insurance-law');

const READ_LIMIT = 200;
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (v instanceof Date ? v.getTime() : 0));
const priceOf = (e) => Number(e.grandTotal ?? e.total ?? e.amount) || 0;

/** What the rep reads when the job's records say more than its stage does. */
const WARN = Object.freeze({
  finished: 'The work looks finished, but this job’s stage says it is not. Move the stage so this page and the customer’s agree.',
  day_passed: 'The scheduled day has passed and the stage has not moved. Set the new day, or move the stage.',
  scheduled: 'A work day is set, but the stage is still before Scheduled. Move the stage, or clear the day.',
  signed: 'The customer has signed, but the stage is still before Signed. Move the stage.',
  quoted: 'An estimate is on their page, but the stage is still before Estimate. Their page moves on to Estimate by itself. Move the stage so the CRM agrees.',
  billed: 'An invoice is out, but the stage is still early. Move the stage.',
  unsigned: 'Nothing on file shows this customer signed. Their page does not mark the job signed.',
});

/** Pure. The live link a customer may be holding. Previews are the rep's own and are not counted. */
function linkState(tokens, lead, nowMs) {
  const live = (tokens || []).filter((t) => t && t.purpose !== 'preview' && !portalLinkRefusal(t, lead, nowMs));
  if (!live.length) {
    const last = (tokens || []).filter((t) => t && t.purpose !== 'preview').sort((a, b) => ms(b.mintedAt) - ms(a.mintedAt))[0];
    return { live: false, count: 0, expiresAtMs: null, turnedOffAtMs: last && last.revokedAt ? ms(last.revokedAt) : null, everMade: !!last };
  }
  const ends = live.map((t) => ms(t.expiresAt)).filter(Boolean);
  return { live: true, count: live.length, expiresAtMs: ends.length ? Math.max(...ends) : null, turnedOffAtMs: null, everMade: true };
}

/** Pure. Every estimate on the record: can the customer open it, and where does it show? */
function estimateStates(d) {
  const byNewest = d.estimates.slice().sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
  const main = PAS.pickPortalEstimate(byNewest, SWK.isShared, d.deals, d.lead && d.lead.primaryEstimateId);
  const beside = new Set(PAS.estimatesBeside(byNewest, SWK.isShared, main, d.deals).slice(0, PAS.BESIDE_MAX).map((e) => e.id));
  const replaced = SWK.replacedIds(d, d.jobStartMs);
  const accepted = new Set(d.deals.filter(PAS.dealIsAccepted).map((x) => x.estimateId).filter(Boolean));
  const out = {};
  for (const e of byNewest) {
    const shown = SWK.isShared(e), signed = PAS.estimateIsSigned(e) || accepted.has(e.id);
    out[e.id] = {
      shown,
      // main = the one on their project page; beside = also listed there; link = opens only from its own link.
      place: !shown ? null : (main && main.id === e.id ? 'main' : beside.has(e.id) ? 'beside' : 'link'),
      signed,
      waiting: e.signatureStatus === 'sent' || e.signatureStatus === 'viewed',
      replaced: !signed && replaced.has(e.id),
      stopped: e.customerHidden === true && !signed,
    };
  }
  return out;
}

/** Pure. The signed e-sign papers the customer's page lists, by the name they read there. */
function signedPapers(envelopes) {
  return envelopes.filter((e) => e.status === 'completed' && typeof e.signedPath === 'string' && e.signedPath)
    .sort((a, b) => ms(b.signedAt) - ms(a.signedAt)).slice(0, 20)
    .map((e) => ({ id: e.id, title: signedTitle(e), fileTitle: String(e.title || '').slice(0, 160), signedAtMs: ms(e.signedAt) || null, shown: e.customerHidden !== true }));
}

function warningsFor(hp) {
  const out = [];
  if (hp.behind && WARN[hp.behind]) out.push({ kind: hp.behind, text: WARN[hp.behind] });
  if (hp.unsigned) out.push({ kind: 'unsigned', text: WARN.unsigned });
  return out;
}

/**
 * Pure. The rep's primary estimate is not shared while another one is on the page: say which one the customer
 * reads (J-135 A2, 2026-12-30: a newer quote was primary and the page still showed the older one).
 */
function otherEstimateShown(d, states) {
  const pid = d.lead && d.lead.primaryEstimateId;
  const main = d.estimates.find((e) => states[e.id] && states[e.id].place === 'main');
  const primary = pid && d.estimates.find((e) => e.id === pid && e.deleted !== true);
  if (!main || !primary || main.id === pid || states[pid].shown || states[main.id].signed) return null;
  const usd = (e) => (priceOf(e) > 0 ? '$' + priceOf(e).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' ' : '');
  return { kind: 'other_estimate', text: `Their page shows the ${usd(main)}estimate. Your primary ${usd(primary)}estimate isn’t shared with them yet. Press Show to customer on it when it’s ready.` };
}

/** Pure. Photos picked on a shared estimate that are not shared: the online estimate leaves them out (portal-files.js). */
function unsharedPicks(estimates, sharedIds) {
  const picks = new Set();
  estimates.filter((e) => e.deleted !== true && SWK.isShared(e)).forEach((e) => (Array.isArray(e.photos) ? e.photos : [])
    .forEach((p) => { if (p && (p.id || p.url) && !sharedIds.has(p.id)) picks.add(p.id || p.url); }));
  return picks.size;
}

async function caller(request, name) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, name, 60, 60_000);
  const leadId = request.data && request.data.leadId;
  if (!okId(leadId)) throw new HttpsError('invalid-argument', 'leadId required');
  const db = getFirestore();
  const snap = await db.doc(`leads/${leadId}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'Customer not found');
  const lead = snap.data() || {};
  if (!canManageLead(request.auth.token, uid, lead)) throw new HttpsError('permission-denied', 'Not your customer');
  if (leadIsGone(lead)) throw new HttpsError('failed-precondition', 'This customer is in the Trash.');
  return { uid, db, leadId, lead };
}

const OPTS = { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' };

exports.getPortalStatus = onCall(OPTS, async (request) => {
  const { db, leadId, lead } = await caller(request, 'getPortalStatus');
  const tenant = portalTenant({ ownerUid: lead.userId, companyId: lead.companyId || null }, lead);
  const [d, toks, invs, photos, appts, docs] = await Promise.all([
    SWK.load(db, (x) => x.get(), leadId, lead, lead.userId),
    db.collection('portal_tokens').where('leadId', '==', leadId).limit(PAS.TOKEN_READ_LIMIT).get(),
    db.collection('invoices').where('leadId', '==', leadId).limit(READ_LIMIT).get(),
    db.collection('photos').where('leadId', '==', leadId).where('sharedWithHomeowner', '==', true).limit(READ_LIMIT).get(),
    db.collection('appointments').where('leadId', '==', leadId).limit(READ_LIMIT).get(),
    db.collection(`leads/${leadId}/documents`).where('sharedWithHomeowner', '==', true).limit(READ_LIMIT).get(),
  ]);
  const estimates = estimateStates(d);
  const mainId = Object.keys(estimates).find((id) => estimates[id].place === 'main');
  const claim = KyLaw.claimPanelMode(lead);
  const hp = resolveHomeownerProgress(lead, {
    quoted: PortalBooking.quoteOnPage({ estimate: d.estimates.find((e) => e.id === mainId) || null, docs: docs.docs.map((x) => x.data() || {}).filter(isDocVisibleToHomeowner), insurance: claim === 'full' || claim === 'summary', jobStartMs: d.jobStartMs }),
    visited: PortalBooking.visitHappened(appts.docs.map((x) => x.data() || {}).filter((a) => recordInPortalTenant(a, ['userId', 'repUid'], tenant)), Date.now(), d.jobStartMs),
    invoices: invs.docs.map((x) => x.data() || {}).filter((i) => recordInPortalTenant(i, ['createdBy'], tenant)),
    repName: '', today: ProductionFlow.nyDate(Date.now()), estimate: d.estimates.find((e) => e.id === mainId) || null,
    signed: PAS.jobIsSigned({ lead, estimates: d.estimates, deals: d.deals, envelopes: d.envelopes, documents: d.documents }),
  });
  const shared = photos.docs.map((x) => Object.assign({ id: x.id }, x.data()));
  const left = photos.docs.length < READ_LIMIT ? unsharedPicks(d.estimates, new Set(shared.map((p) => p.id))) : 0;
  return {
    link: linkState(toks.docs.map((x) => x.data() || {}), lead, Date.now()),
    estimates,
    papers: signedPapers(d.envelopes),
    step: hp.currentLabel,
    warnings: warningsFor(hp).concat([otherEstimateShown(d, estimates)].filter(Boolean), left ? [{ kind: 'estimate_photos', text: (left === 1 ? '1 photo picked on their estimate isn’t shared with them, so their online estimate leaves it out.' : left + ' photos picked on their estimates aren’t shared with them, so their online estimates leave them out.') + ' Share ' + (left === 1 ? 'it' : 'them') + ' in Photos to show ' + (left === 1 ? 'it' : 'them') + '.' }] : []),
    // `waiting`: no stripped copy on file ten minutes after it came in (portal-files.js makes one on the fly when it can).
    photos: { shared: shared.length, waiting: shared.filter((p) => p.source !== 'homeowner' && !(p.urls && p.urls.full) && Date.now() - (ms(p.createdAt) || ms(p.uploadedAt)) > 600_000).length },
  };
});

exports.setPortalVisibility = onCall(OPTS, async (request) => {
  const { uid, db, leadId, lead } = await caller(request, 'setPortalVisibility');
  const { kind, id, visible } = request.data;
  if (!okId(id) || typeof visible !== 'boolean' || (kind !== 'estimate' && kind !== 'paper')) {
    throw new HttpsError('invalid-argument', 'kind, id and visible required');
  }
  const tenant = portalTenant({ ownerUid: lead.userId, companyId: lead.companyId || null }, lead);
  const mine = (r, fields) => r && r.leadId === leadId && r.deleted !== true && recordInPortalTenant(r, fields, tenant);

  if (kind === 'paper') {
    const ref = db.doc(`esign_envelopes/${id}`);
    const s = await ref.get(), env = s.exists ? (s.data() || {}) : null;
    if (!mine(env, ['ownerUid']) || env.status !== 'completed') throw new HttpsError('not-found', 'That signed document is not on this customer.');
    await ref.update({ customerHidden: !visible });
    logger.info('[portal-share] signed paper', { leadId, id, visible });
    return { ok: true, visible };
  }

  const ref = db.doc(`estimates/${id}`);
  const s = await ref.get(), est = s.exists ? (s.data() || {}) : null;
  if (!mine(est, ['userId'])) throw new HttpsError('not-found', 'That estimate is not on this customer.');

  if (visible) {
    // Two options and no pick yet: both prices are on the page they pick on (two-option-gate.js).
    if (!(priceOf(est) > 0) && !require('./two-option-gate').isOpen(est)) throw new HttpsError('failed-precondition', 'This estimate has no price yet. Finish it before you show it to the customer.');
    await ref.update({ sharedWithHomeowner: true, sharedAt: FieldValue.serverTimestamp(), customerHidden: false });
    logger.info('[portal-share] estimate shown', { leadId, id });
    return { ok: true, visible: true };
  }

  const refuseSigned = () => { throw new HttpsError('failed-precondition', 'This estimate is signed. It stays on the customer’s page as their record of what they agreed to.'); };
  const deals = (await db.collection('deal_rooms').where('leadId', '==', leadId).limit(READ_LIMIT).get()).docs.map((x) => x.data() || {});
  if (PAS.estimateIsSigned(est) || deals.some((x) => x.estimateId === id && PAS.dealIsAccepted(x) && recordInPortalTenant(x, ['userId'], tenant))) refuseSigned();
  const envs = (await db.collection('esign_envelopes').where('leadId', '==', leadId).limit(READ_LIMIT).get()).docs
    .filter((x) => { const e = x.data() || {}; return e.estimateId === id && (e.status === 'sent' || e.status === 'viewed') && recordInPortalTenant(e, ['ownerUid'], tenant); });
  const { normalizeSigners } = require('./esign-logic');
  if (envs.some((x) => normalizeSigners(x.data()).some((p) => p.status === 'signed'))) {
    throw new HttpsError('failed-precondition', 'One person has already signed this and another has not. End that signing request in the e-sign list first.');
  }
  // Hidden first: the signing routes read this inside their own transactions, so a signature
  // that lands a moment later is refused, and one that landed a moment earlier wins here.
  await db.runTransaction(async (tx) => {
    const now = await tx.get(ref);
    if (!now.exists || PAS.estimateIsSigned(now.data())) refuseSigned();
    tx.update(ref, { customerHidden: true, customerHiddenAt: FieldValue.serverTimestamp(), customerHiddenBy: uid });
  });
  const IO = require('./esign-io');
  let closed = 0;
  for (const x of envs) {
    try {
      const r = await IO.retireEnvelope(db, x.id, { why: 'stopped_sharing', by: uid, reason: 'the estimate was taken off the customer’s page', keepPartlySigned: true });
      if (r.result === 'voided') { closed++; await IO.syncEstimate(db, x.id, r.env, 'voided'); }
    } catch (e) { logger.warn('[portal-share] closing a signing request failed', { id: x.id, err: e && e.message }); }
  }
  logger.info('[portal-share] estimate hidden', { leadId, id, closed });
  return { ok: true, visible: false, signingClosed: closed };
});

// For the suites; not deployed (index.js takes the two callables by name).
exports._logic = { linkState, estimateStates, signedPapers, warningsFor, otherEstimateShown, unsharedPicks, WARN };
