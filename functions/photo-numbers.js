/**
 * photo-numbers.js: the trigger that keeps every photo's numbers up to date, and setPhotoOrder, which puts a job's
 * shared photos in a chosen order before anyone outside has seen them (J-128 C7, 2026-12-30, Firestore flag
 * `photoNumbers`, off). The work and the checks are in photo-set.js, the rules of the numbers in photo-numbers-logic.js.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');

const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { getFirestore } = require('firebase-admin/firestore');
const { onPhotoWritten, setOrder } = require('./photo-set');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { canManageLead, leadIsGone } = require('./portal-authz');

exports.photoNumbersOnWrite = onDocumentWritten(
  { document: 'photos/{photoId}', region: 'us-central1', memory: '256MiB', timeoutSeconds: 120, retry: true },
  async (event) => {
    const at = Date.parse(event.time) || Date.now();
    if (Date.now() - at > 60 * 60 * 1000) return;       // stop retrying after an hour
    const d = event.data || {}, data = (s) => (s && s.exists ? s.data() : null);
    await onPhotoWritten({ db: getFirestore() }, event.params.photoId, data(d.before), data(d.after));
  }
);

const WHY = {
  off: 'Photo numbers are switched off.',
  used: 'These numbers are fixed. A paper or the customer’s page has already shown them, so a new order would point people at the wrong photo.',
  changed: 'The shared photos changed while you were putting them in order. Look at the list again.',
};
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);

/** { leadId, jobId, ids: every photo shared on that job, once, in the order they should be numbered } → { ok } */
exports.setPhotoOrder = onCall({ region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 30, memory: '256MiB' }, async (request) => {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'setPhotoOrder', 20, 60_000);
  const { leadId, jobId, ids } = request.data || {};
  if (!okId(leadId) || !okId(jobId) || !Array.isArray(ids) || !ids.length || ids.length > 2000 || !ids.every(okId) || new Set(ids).size !== ids.length) {
    throw new HttpsError('invalid-argument', 'leadId, jobId and ids required');
  }
  const db = getFirestore(), snap = await db.doc(`leads/${leadId}`).get(), lead = snap.exists ? (snap.data() || {}) : null;
  if (!lead) throw new HttpsError('not-found', 'Customer not found');
  if (!canManageLead(request.auth.token, uid, lead)) throw new HttpsError('permission-denied', 'Not your customer');
  if (leadIsGone(lead)) throw new HttpsError('failed-precondition', 'This customer is in the Trash.');
  const why = await setOrder({ db }, leadId, lead, { jobId, ids, by: uid });
  if (why) throw new HttpsError('failed-precondition', WHY[why], { why });
  return { ok: true };
});
