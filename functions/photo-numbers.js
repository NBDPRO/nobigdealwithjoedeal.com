/**
 * photo-numbers.js: the trigger that keeps every photo's numbers up to date (J-128 C7, 2026-12-30, Firestore flag
 * `photoNumbers`, off). The work and the checks are in photo-set.js, the rules of the numbers in photo-numbers-logic.js.
 */
'use strict';

const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { getFirestore } = require('firebase-admin/firestore');
const { onPhotoWritten } = require('./photo-set');

exports.photoNumbersOnWrite = onDocumentWritten(
  { document: 'photos/{photoId}', region: 'us-central1', memory: '256MiB', timeoutSeconds: 120, retry: true },
  async (event) => {
    const at = Date.parse(event.time) || Date.now();
    if (Date.now() - at > 60 * 60 * 1000) return;       // stop retrying after an hour
    const d = event.data || {}, data = (s) => (s && s.exists ? s.data() : null);
    await onPhotoWritten({ db: getFirestore() }, event.params.photoId, data(d.before), data(d.after));
  }
);
