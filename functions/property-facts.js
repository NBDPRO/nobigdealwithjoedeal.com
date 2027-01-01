/**
 * functions/property-facts.js: propertyFacts, the callable behind "Property
 * facts" on a customer card (flag propertyFacts, off; 2026-12-29).
 *
 * In: { leadId }. The address and map pin come from the lead itself, never from
 * the browser. Out: { rows } to print, each with its source and the day it was
 * read. The rules and the wording are in property-facts-logic.js.
 *
 * Only two fixed public services are asked, server-side, with a short timeout.
 * FEMA gets the pin; the city gets the house number and nothing else (the
 * street is matched here). Nothing about the customer is sent, logged, or
 * written to the lead, so it cannot reach a list, an export or an AI prompt.
 *
 * Kept 30 days per company at companies/{companyId}/propertyFacts/{hash},
 * server-only (no rule = denied) and with no address in it. Only an answered
 * lookup is kept: a failed one is asked again next time.
 */
'use strict';

const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { callableRateLimit } = require('./shared');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { flagForUid } = require('./doc-evidence');
const P = require('./property-facts-logic');

const KEEP_MS = 30 * 86400000;
const FETCH_MS = 6000;

async function getJson(url) {
  const res = await fetch(P.allowed(url), { signal: AbortSignal.timeout(FETCH_MS), redirect: 'error', headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

/** One source: the kept answer while it is fresh, else ask. Never throws. */
async function part(kept, now, state, ask) {
  if (state !== 'ok') return { state };
  if (kept && kept.data && now - kept.at < KEEP_MS && now >= kept.at) return { state: 'ok', data: kept.data, at: kept.at, kept: true };
  try { return { state: 'ok', data: await ask(), at: now }; }
  catch (e) { logger.warn('[propertyFacts] source not read', { err: e && e.message }); return { state: 'not_checked' }; }
}

async function lookup(db, companyId, lead, now) {
  const place = P.leadPlace(lead);
  const pin = typeof lead.lat === 'number' && typeof lead.lng === 'number' && Math.abs(lead.lat) <= 90 && Math.abs(lead.lng) <= 180 && (lead.lat || lead.lng) ? { lat: lead.lat, lng: lead.lng } : null;
  const s = place.street;
  const key = crypto.createHash('sha256').update(JSON.stringify([s, place.cincinnati, pin && pin.lat.toFixed(5), pin && pin.lng.toFixed(5)])).digest('hex').slice(0, 40);
  const ref = db.doc('companies/' + companyId + '/propertyFacts/' + key);
  const snap = await ref.get().catch(() => null);
  const kept = (snap && snap.exists && snap.data()) || {};
  const [flood, permits] = await Promise.all([
    part(kept.flood, now, pin ? 'ok' : 'no_pin', async () => P.readFlood(await getJson(P.floodUrl(pin.lat, pin.lng)))),
    part(kept.permits, now, !place.cincinnati ? 'outside' : s ? 'ok' : 'no_address', async () => P.readPermits(await getJson(P.permitsUrl(s.number)), s)),
  ]);
  const fresh = [flood, permits].some((x) => x.state === 'ok' && !x.kept);
  if (fresh) {
    const keep = (x, was) => (x.state === 'ok' ? { data: x.data, at: x.at } : was || null);
    await ref.set({ flood: keep(flood, kept.flood), permits: keep(permits, kept.permits), expireAt: Timestamp.fromMillis(now + KEEP_MS) })
      .catch((e) => logger.warn('[propertyFacts] not kept', { err: e && e.message }));
  }
  return P.factRows(flood, permits);
}

exports.propertyFacts = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 20, memory: '256MiB' },
  async (request) => {
    const uid = request.auth && request.auth.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
    await callableRateLimit(request, 'propertyFacts', 60, 60 * 60_000);
    const db = getFirestore();
    if (!(await flagForUid(db, uid, { flag: 'propertyFacts' }))) throw new HttpsError('failed-precondition', 'Property facts is switched off.');
    const leadId = String((request.data && request.data.leadId) || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(leadId)) throw new HttpsError('invalid-argument', 'leadId required');
    const snap = await db.doc('leads/' + leadId).get();
    const lead = snap.exists ? (snap.data() || {}) : null;
    const claims = request.auth.token || {};
    const myCompany = claims.companyId || uid;
    // Somebody else's lead and no lead read the same.
    if (!lead || lead.deleted === true || !(lead.userId === uid || (lead.companyId && lead.companyId === myCompany))) throw new HttpsError('not-found', 'Customer not found');
    return { rows: await lookup(db, String(myCompany), lead, Date.now()) };
  }
);

exports._test = { lookup };
