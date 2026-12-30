/**
 * Storage rules - the files of a finished, locked job (2026-12-29, functions/job-lock.js, flag jobLock).
 *
 * The server marks each of the job's objects with customMetadata jobLocked: 'true'. A marked object is neither overwritten
 * nor deleted by any client, and its mark cannot be cleared by one; an unmarked object (every object while the switch is
 * off, and every new file) behaves as before.
 *
 * RUN:
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only storage --project nbd-joblockst-test \
 *     'node storage-rules.job-lock.test.js'
 */
'use strict';
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-joblockst-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

const results = [];
async function check(label, expect, promise) {
  try {
    if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise);
    results.push({ label, ok: true });
  } catch (e) {
    results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 160) });
  }
}

async function run() {
  const hp = String(process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199').split(':');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    storage: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../storage.rules'), 'utf8'), host: hp[0], port: Number(hp[1]) || 9199 },
  });
  const owner = env.authenticatedContext('co-a', {}).storage();
  const joe = env.authenticatedContext('joe', { role: 'admin' }).storage();
  const { ref, uploadBytes, deleteObject, getBytes, updateMetadata } = require('firebase/storage');
  const JPG = 'image/jpeg', PDF = 'application/pdf', HTML = 'text/html';
  const files = [['photos/co-a/L1/', 'a.jpg', JPG], ['docs/co-a/L1/', 'a.pdf', PDF], ['documents/co-a/L1/', 'a.html', HTML], ['reports/co-a/L1/', 'a.pdf', PDF]];
  const buf = Buffer.alloc(64, 1);

  for (const [dir, name, type] of files) {
    const at = (s, n) => ref(s, dir + n);
    await env.withSecurityRulesDisabled(async (c) => {
      await uploadBytes(ref(c.storage(), dir + 'locked-' + name), buf, { contentType: type, customMetadata: { jobLocked: 'true' } });
      await uploadBytes(ref(c.storage(), dir + 'open-' + name), buf, { contentType: type });
    });
    await check('control: ' + dir + ' an unlocked file can be overwritten', 'allow', uploadBytes(at(owner, 'open-' + name), buf, { contentType: type }));
    await check(dir + ' a locked file CANNOT be overwritten', 'deny', uploadBytes(at(owner, 'locked-' + name), buf, { contentType: type }));
    await check(dir + ' its mark CANNOT be cleared by the owner', 'deny', updateMetadata(at(owner, 'locked-' + name), { customMetadata: { jobLocked: 'false' } }));
    await check(dir + ' a locked file CANNOT be deleted by its owner', 'deny', deleteObject(at(owner, 'locked-' + name)));
    await check(dir + ' …nor by the platform admin', 'deny', deleteObject(at(joe, 'locked-' + name)));
    await check(dir + ' it can still be read', 'allow', getBytes(at(owner, 'locked-' + name)));
    await check(dir + ' a NEW file is always accepted', 'allow', uploadBytes(at(owner, 'new-' + name), buf, { contentType: type }));
    await check('control: ' + dir + ' an unlocked file can be deleted', 'allow', deleteObject(at(owner, 'open-' + name)));
  }

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  >>> ' + r.note)));
  console.log('\njob-lock storage rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
