/**
 * Firestore rules - photo numbers and the one shared set (2026-12-30, functions/photo-set.js, flag photoNumbers).
 *
 * The numbers are the server's: for the owner, a manager, a rep, a viewer, another company and nobody signed in, this proves
 *   - the company reads its own customer's record, history and papers, and nobody else does;
 *   - no browser writes a number, a change or a paper, except who got a paper (gaveTo), and a viewer not even that;
 *   - sharing a photo, and sharing one the homeowner sent, still goes through, on a locked job too.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-photonum-test \
 *     'node firestore-rules.photo-numbers.test.js'
 */
'use strict';
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-photonum-test';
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
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: hostPort.split(':')[0], port: Number(hostPort.split(':')[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', { role: 'company_admin', companyId: 'co-a' }), mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const viewer = ctx('vic', { role: 'viewer', companyId: 'co-a' }), rival = ctx('co-b', { role: 'company_admin', companyId: 'co-b' });
  const rex = ctx('rex', { role: 'sales_rep', companyId: 'co-a' });
  const nobody = env.unauthenticatedContext().firestore();
  const { getDoc, getDocs, collection, setDoc, updateDoc, deleteDoc, doc, serverTimestamp } = require('firebase/firestore');

  const at = new Date(Date.now() - 86400000), SET = 'leads/L1/photoSets/j1', CH = SET + '/changes/v1', PAPER = 'leads/L1/photoPapers/p1';
  const photo = { leadId: 'L1', companyId: 'co-a', userId: 'co-a', jobId: 'j1', url: 'https://dl.example/x', storagePath: 'photos/co-a/L1/x.jpg', createdAt: at, phase: 'After' };
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    await setDoc(doc(f, 'leads/L1'), { companyId: 'co-a', userId: 'co-a', stage: 'inspected' });
    await setDoc(doc(f, SET), { companyId: 'co-a', v: 1, nextNo: 3, nextShared: 2, photos: { x1: { n: 1, s: 1, on: true }, x2: { n: 2 } } });
    await setDoc(doc(f, CH), { v: 1, at: 1, changes: [{ what: 'shared', id: 'x1', n: 1, s: 1 }] });
    await setDoc(doc(f, PAPER), { kind: 'insurance_report', title: 'Insurance photo report', jobId: 'j1', v: 1, set: [1], nums: [1], path: 'pdf-renders/co-a/r.pdf', by: 'co-a', at });
    await setDoc(doc(f, 'photos/x1'), photo);
    await setDoc(doc(f, 'photos/xh'), Object.assign({}, photo, { source: 'homeowner', sharedWithHomeowner: true }));
    await setDoc(doc(f, 'photos/xl'), Object.assign({}, photo, { source: 'homeowner', sharedWithHomeowner: true, jobLock: 'j1' }));
  });

  for (const [who, db, want] of [['the owner', owner, 'allow'], ['a manager', mike, 'allow'], ['a viewer', viewer, 'allow'], ['another company', rival, 'deny'], ['nobody signed in', nobody, 'deny']]) {
    await check(who + ' reads the numbers', want, getDoc(doc(db, SET)));
    await check(who + ' reads every job’s numbers at once', want, getDocs(collection(db, 'leads/L1/photoSets')));
    await check(who + ' reads the history', want, getDoc(doc(db, CH)));
    await check(who + ' reads the papers', want, getDocs(collection(db, 'leads/L1/photoPapers')));
  }
  for (const [who, db] of [['the owner', owner], ['a manager', mike], ['another company', rival]]) {
    await check(who + ' changes a number', 'deny', updateDoc(doc(db, SET), { 'photos.x1.s': 9 }));
    await check(who + ' starts a second set', 'deny', setDoc(doc(db, 'leads/L1/photoSets/other'), { v: 1, photos: {} }));
    await check(who + ' deletes the numbers', 'deny', deleteDoc(doc(db, SET)));
    await check(who + ' rewrites the history', 'deny', updateDoc(doc(db, CH), { changes: [] }));
    await check(who + ' makes up a paper', 'deny', setDoc(doc(db, 'leads/L1/photoPapers/fake'), { nums: [1] }));
    await check(who + ' deletes a paper', 'deny', deleteDoc(doc(db, PAPER)));
    await check(who + ' changes what a paper showed', 'deny', updateDoc(doc(db, PAPER), { nums: [2] }));
  }
  await check('the owner reopens the order by hand', 'deny', updateDoc(doc(owner, SET), { usedAt: null }));
  await check('the owner writes down who got a paper', 'allow', updateDoc(doc(owner, PAPER), { gaveTo: 'The adjuster' }));
  await check('so does a manager', 'allow', updateDoc(doc(mike, PAPER), { gaveTo: 'The adjuster, by hand' }));
  await check('not with something else beside it', 'deny', updateDoc(doc(owner, PAPER), { gaveTo: 'x', set: [1, 2] }));
  await check('not at any length', 'deny', updateDoc(doc(owner, PAPER), { gaveTo: 'x'.repeat(121) }));
  await check('not as anything but words', 'deny', updateDoc(doc(owner, PAPER), { gaveTo: 5 }));
  await check('not a viewer', 'deny', updateDoc(doc(viewer, PAPER), { gaveTo: 'x' }));
  await check('not another company', 'deny', updateDoc(doc(rival, PAPER), { gaveTo: 'x' }));

  await check('sharing a photo still goes through', 'allow', updateDoc(doc(owner, 'photos/x1'), { sharedWithHomeowner: true, sharedAt: serverTimestamp() }));
  await check('sharing one the homeowner sent', 'allow', updateDoc(doc(owner, 'photos/xh'), { sharedSet: true, sharedAt: serverTimestamp() }));
  await check('and on a finished, locked job', 'allow', updateDoc(doc(owner, 'photos/xl'), { sharedSet: true, sharedAt: serverTimestamp() }));
  await check('a manager shares a teammate’s photo', 'allow', updateDoc(doc(mike, 'photos/x1'), { sharedWithHomeowner: false, sharedAt: serverTimestamp() }));
  await check('and changes nothing else on it', 'deny', updateDoc(doc(mike, 'photos/x1'), { sharedWithHomeowner: true, caption: 'mine' }));
  await check('a viewer shares nothing', 'deny', updateDoc(doc(viewer, 'photos/x1'), { sharedWithHomeowner: true }));
  await check('a rep still can’t share a teammate’s photo', 'deny', updateDoc(doc(rex, 'photos/x1'), { sharedWithHomeowner: true }));
  await check('not by another company', 'deny', updateDoc(doc(rival, 'photos/xh'), { sharedSet: false }));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  >>> ' + r.note)));
  console.log('\nphoto-numbers rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
