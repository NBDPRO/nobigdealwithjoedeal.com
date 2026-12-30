/**
 * tests/photo-original-2026-12-29.test.js — a photo's first file gets a
 * fingerprint, and the photo gets its job (plan items D1-5a, 4.2a).
 *
 * Runs the real image pipeline (functions/image-pipeline.js) on a fake bucket
 * and a fake Firestore. The rules half is in
 * firestore-rules.photo-exif-fields.test.js (emulator).
 * Run: node tests/photo-original-2026-12-29.test.js
 */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const FN = path.join(__dirname, '..', 'functions');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const BYTES = Buffer.from('the picture exactly as the phone sent it');
const SHA = crypto.createHash('sha256').update(BYTES).digest('hex');
let handler = null, db = null;
const file = () => ({ download: async ({ destination }) => fs.writeFileSync(destination, BYTES) });
const sharp = () => { const s = { rotate: () => s, resize: () => s, webp: () => s, toFile: async (p) => fs.writeFileSync(p, 'v') }; return s; };
const FAKES = {
  'firebase-functions/v2/storage': { onObjectFinalized: (o, h) => { handler = h; return h; } },
  'firebase-functions/v2/firestore': { onDocumentCreated: () => () => {} },
  'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 'TS', increment: (n) => n } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({ file, upload: async () => {} }) }) },
  sharp,
};
const realLoad = Module._load;
Module._load = function (id) { return Object.prototype.hasOwnProperty.call(FAKES, id) ? FAKES[id] : realLoad.apply(this, arguments); };
require(path.join(FN, 'image-pipeline.js'));

function makeDb(photos, leads) {
  return {
    reads: [],
    collection: () => ({ where: (f, op, v) => ({ limit: () => ({ get: async () => {
      const docs = Object.keys(photos).filter((k) => photos[k][f] === v)
        .map((k) => ({ data: () => photos[k], ref: { update: async (d) => { Object.assign(photos[k], d); } } }));
      return { empty: !docs.length, size: docs.length, docs, forEach: (cb) => docs.forEach(cb) };
    } }) }) }),
    doc(p) {
      const self = this, id = p.split('/')[1];
      return { get: async () => { self.reads.push(p); return { exists: !!leads[id], data: () => leads[id] }; }, set: async () => {} };
    },
  };
}
const PATH1 = 'photos/u1/L1/1_std.jpg';
const PHOTO = { userId: 'u1', companyId: 'c1', leadId: 'L1', storagePath: PATH1 };
const LEAD = { userId: 'u1', companyId: 'c1', activeJobId: 'j2' };
async function run(photo, lead, name) {
  const photos = { P: Object.assign({}, photo) };
  db = makeDb(photos, lead ? { L1: lead } : {});
  await handler({ data: { name: name || photo.storagePath, contentType: 'image/jpeg', size: BYTES.length, bucket: 'b' } });
  return photos.P;
}

(async () => {
  let p = await run(PHOTO, LEAD);
  ok('the first file\'s fingerprint and size are kept', p.originalSha256 === SHA && p.originalBytes === BYTES.length, p);
  ok('the photo is filed under the customer\'s current job', p.jobId === 'j2', p.jobId);
  ok('the small copies are still written', !!(p.urls && p.urls.thumb && p.urls.med && p.urls.full));

  p = await run(Object.assign({}, PHOTO, { jobId: 'j1' }), LEAD);
  ok('a photo that names its job keeps it, with no extra read', p.jobId === 'j1' && !db.reads.length, db.reads);

  p = await run(Object.assign({}, PHOTO, { storagePath: 'photos/u1/L1/photo_P.jpg', isAnnotated: true, originalStoragePath: PATH1, originalUrl: 'x', originalSha256: 'kept' }), LEAD);
  ok('marking a photo up leaves the first file\'s fingerprint alone', p.originalSha256 === 'kept' && !p.originalBytes);
  p = await run(Object.assign({}, PHOTO, { storagePath: 'photos/u1/L1/photo_P.jpg', isAnnotated: true, originalStoragePath: PATH1 }), LEAD);
  ok('an older photo marked up today does not get the marked picture\'s fingerprint', !p.originalSha256, p.originalSha256);
  p = await run(Object.assign({}, PHOTO, { originalPhotoId: 'Q', isAnnotated: true }), LEAD);
  ok('nor does a marked-up copy', !p.originalSha256);

  p = await run(PHOTO, { userId: 'zz', companyId: 'zz', activeJobId: 'j9' });
  ok('a customer in another company gives no job', !p.jobId && !!p.originalSha256);
  p = await run(PHOTO, null);
  ok('a missing customer record does not stop the rest', !p.jobId && !!p.originalSha256 && !!p.urls);
  p = await run(Object.assign({}, PHOTO, { userId: 'someone' }), LEAD);
  ok('another user\'s record that names this file is not touched', !p.originalSha256 && !p.urls && !p.jobId);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
