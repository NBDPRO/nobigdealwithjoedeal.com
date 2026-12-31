/**
 * functions/job-clips.js: walkthrough videos on a job (flag jobClips, off; 2026-12-29).
 *   jobClip        (callable) one door for start | link | share | trash | restore | remove | retry | voice
 *   jobClipWorker  (Firestore trigger on leads/{leadId}/clips/{clipId}) converts a clip whose status is 'queued'
 * The upload's landing is noticed by the photo pipeline's own Storage trigger (image-pipeline.js), and the daily
 * clean-up runs inside reelCleanup, so neither needed a new trigger. What each does is in job-clips-core.js.
 *
 * Switch: feature_flags/_default.jobClips or feature_flags/{uid}.jobClips, true only; an unreadable flag is off.
 * Stop at once: feature_flags/global.jobClipsDisabled = true.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { staffOfRecord } = require('./portal-authz');
const { flagForUid } = require('./doc-evidence');
const killswitch = require('./integrations/killswitch');
const L = require('./job-clips-logic');
const C = require('./job-clips-core');

function deps(over) {
  const db = (over && over.db) || getFirestore();
  return Object.assign({
    db, bucket: getStorage().bucket(), ff: require('./reel-ffmpeg'), FV: FieldValue, HttpsError, staffOfRecord, logger,
    flagFor: (uid) => flagForUid(db, uid, { flag: L.FLAG }),
    killed: async () => (await killswitch.getFlags())[L.KILL_FLAG] === true,
  }, over);
}

exports.jobClip = onCall({ region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 120, memory: '512MiB' }, async (request) => {
  if (!request.auth || !request.auth.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  assertNotViewer(request.auth.token);
  const data = request.data || {};
  const act = Object.prototype.hasOwnProperty.call(C.ACTIONS, data.op) ? C.ACTIONS[data.op] : null;
  if (!act) throw new HttpsError('invalid-argument', 'Unknown action.');
  await callableRateLimit(request, 'jobClip', 120, 60 * 60000);
  try {
    return await act(deps({ dayLimit: () => callableRateLimit(request, 'jobClipStart', L.MAX_PER_DAY, L.DAY) }), request.auth, data);
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    logger.error('jobClip failed', { op: data.op, detail: String((e && e.message) || e).slice(0, 300) });
    throw new HttpsError('unavailable', 'That did not work just now. Try again.');
  }
});

// The same size Reel Studio converts with: one video per instance, nine minutes, no retry. A 3 minute clip needs
// about a minute. Few instances: videos wait their turn instead of running up a bill.
exports.jobClipWorker = onDocumentWritten({
  document: 'leads/{leadId}/clips/{clipId}', region: 'us-central1',
  memory: '4GiB', cpu: 4, timeoutSeconds: 540, concurrency: 1, maxInstances: 2, retry: false,
}, async (event) => {
  const after = event.data && event.data.after && event.data.after.exists ? event.data.after.data() : null;
  if (!after || after.status !== 'queued') return;
  await C.convert(deps(), event.params.leadId, event.params.clipId);
});

exports._deps = deps;
