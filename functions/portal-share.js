/**
 * portal-share.js — what this customer can see right now, for the rep, and the
 * switch that takes a signed paper off their page (J-127 items 1 and 4, J-128
 * C5, 2026-12-30).
 *
 *   getPortalStatus      read only. Is a link live and until when, which signed
 *                        papers their page lists, how many photos are shared,
 *                        and what in the CRM no longer agrees (the stage says
 *                        one thing, the dates and signatures another). It makes
 *                        no link, marks nothing viewed and changes no record.
 *   setPortalVisibility  shows or hides one signed paper.
 *
 * Every answer comes from the code the customer's page itself uses
 * (signing-records.js, portal-after-signing.js, homeowner-progress.js,
 * portal-authz.js), so this panel and the page cannot disagree.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { canManageLead, portalTenant, recordInPortalTenant, portalLinkRefusal, leadIsGone } = require('./portal-authz');
const PAS = require('./portal-after-signing');
const SR = require('./signing-records');
const ProductionFlow = require('./production-flow-logic');
const { resolveHomeownerProgress } = require('./homeowner-progress');
const { signedTitle } = require('./portal-doc-policy');

const READ_LIMIT = 200;
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (v instanceof Date ? v.getTime() : 0));

/** What the rep reads when the job's records say more than its stage does. */
const WARN = Object.freeze({
  finished: 'The work looks finished, but this job’s stage says it is not. Move the stage so this page and the customer’s agree.',
  day_passed: 'The scheduled day has passed and the stage has not moved. Set the new day, or move the stage.',
  scheduled: 'A work day is set, but the stage is still before Scheduled. Move the stage, or clear the day.',
  signed: 'The customer has signed, but the stage is still before Signed. Move the stage.',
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

/** Pure. Photos picked on a shared estimate that are not shared: the online estimate leaves them out (portal-files.js). */
function unsharedPicks(estimates, sharedIds) {
  const picks = new Set();
  estimates.filter((e) => e.deleted !== true && SR.isShared(e)).forEach((e) => (Array.isArray(e.photos) ? e.photos : [])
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
  const [d, toks, invs, photos] = await Promise.all([
    SR.load(db, (x) => x.get(), leadId, lead, lead.userId),
    db.collection('portal_tokens').where('leadId', '==', leadId).limit(PAS.TOKEN_READ_LIMIT).get(),
    db.collection('invoices').where('leadId', '==', leadId).limit(READ_LIMIT).get(),
    db.collection('photos').where('leadId', '==', leadId).where('sharedWithHomeowner', '==', true).limit(READ_LIMIT).get(),
  ]);
  // The estimate on their page (portal.js picks it the same way).
  const main = PAS.pickPortalEstimate(d.estimates.slice().sort((a, b) => ms(b.createdAt) - ms(a.createdAt)), SR.isShared, d.deals);
  const hp = resolveHomeownerProgress(lead, {
    invoices: invs.docs.map((x) => x.data() || {}).filter((i) => recordInPortalTenant(i, ['createdBy'], tenant)),
    repName: '', today: ProductionFlow.nyDate(Date.now()), estimate: main || null,
    signed: PAS.jobIsSigned({ lead, estimates: d.estimates, deals: d.deals, envelopes: d.envelopes, documents: d.documents }),
  });
  const shared = photos.docs.map((x) => Object.assign({ id: x.id }, x.data()));
  const left = photos.docs.length < READ_LIMIT ? unsharedPicks(d.estimates, new Set(shared.map((p) => p.id))) : 0;
  return {
    link: linkState(toks.docs.map((x) => x.data() || {}), lead, Date.now()),
    papers: signedPapers(d.envelopes),
    step: hp.currentLabel,
    warnings: warningsFor(hp).concat(left ? [{ kind: 'estimate_photos', text: (left === 1 ? '1 photo picked on their estimate isn’t shared with them, so their online estimate leaves it out.' : left + ' photos picked on their estimates aren’t shared with them, so their online estimates leave them out.') + ' Share ' + (left === 1 ? 'it' : 'them') + ' in Photos to show ' + (left === 1 ? 'it' : 'them') + '.' }] : []),
    // `waiting`: no stripped copy on file ten minutes after it came in (portal-files.js makes one on the fly when it can).
    photos: { shared: shared.length, waiting: shared.filter((p) => p.source !== 'homeowner' && !(p.urls && p.urls.full) && Date.now() - (ms(p.createdAt) || ms(p.uploadedAt)) > 600_000).length },
  };
});

exports.setPortalVisibility = onCall(OPTS, async (request) => {
  const { db, leadId, lead } = await caller(request, 'setPortalVisibility');
  const { kind, id, visible } = request.data;
  if (!okId(id) || typeof visible !== 'boolean' || kind !== 'paper') {
    throw new HttpsError('invalid-argument', 'kind, id and visible required');
  }
  const tenant = portalTenant({ ownerUid: lead.userId, companyId: lead.companyId || null }, lead);
  const ref = db.doc(`esign_envelopes/${id}`);
  const s = await ref.get(), env = s.exists ? (s.data() || {}) : null;
  if (!env || env.leadId !== leadId || env.deleted === true || env.status !== 'completed' || !recordInPortalTenant(env, ['ownerUid'], tenant)) {
    throw new HttpsError('not-found', 'That signed document is not on this customer.');
  }
  await ref.update({ customerHidden: !visible });
  logger.info('[portal-share] signed paper', { leadId, id, visible });
  return { ok: true, visible };
});

// For the suites; not deployed (index.js takes the two callables by name).
exports._logic = { linkState, signedPapers, warningsFor, unsharedPicks, WARN };
