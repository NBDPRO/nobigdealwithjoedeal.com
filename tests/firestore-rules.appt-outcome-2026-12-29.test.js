/**
 * Firestore rules, visit outcomes (2026-12-29, js/appt-outcome.js): the person an appointment belongs to may record
 * how it went, and nothing else on it. Every deny is paired with an allow.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-apptoutcome-test \
 *     'node firestore-rules.appt-outcome-2026-12-29.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-apptoutcome-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
}
const results = [];
async function check(label, expect, promise) {
  try {
    if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise);
    results.push({ label, ok: true });
  } catch (e) { results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 160) }); }
}

async function run() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: '127.0.0.1', port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1]) || 8080 },
  });
  const { setDoc, doc, updateDoc, deleteDoc, serverTimestamp } = require('firebase/firestore');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const row = { userId: 'rep1', repUid: 'rep1', status: 'booked', title: 'Inspection', startTime: new Date(Date.now() - 86400000) };
    for (const id of ['a', 'b', 'c']) await setDoc(doc(ctx.firestore(), 'appointments/' + id), row);
  });
  const as = (uid, claims) => (id) => doc(env.authenticatedContext(uid, claims || {}).firestore(), 'appointments/' + id);
  const mine = as('rep1'), out = (uid, x) => Object.assign({ outcome: 'signed', outcomeAt: serverTimestamp(), outcomeBy: uid }, x);

  await check('control: the rep marks their own visit', 'allow', updateDoc(mine('a'), out('rep1')));
  await check('control: and changes it', 'allow', updateDoc(mine('a'), out('rep1', { outcome: 'not_home' })));
  await check('control: the platform admin may too', 'allow', updateDoc(as('boss', { role: 'admin' })('b'), out('boss')));
  await check('another rep cannot', 'deny', updateDoc(as('rep2')('b'), out('rep2')));
  await check('a viewer cannot, even on a row with their own id', 'deny', updateDoc(as('rep1', { role: 'viewer' })('b'), out('rep1')));
  await check('an outcome off the list is refused', 'deny', updateDoc(mine('b'), out('rep1', { outcome: 'won' })));
  await check('the booking itself cannot be changed along with it', 'deny', updateDoc(mine('b'), out('rep1', { status: 'cancelled' })));
  await check('or on its own', 'deny', updateDoc(mine('b'), { startTime: new Date() }));
  await check('a made-up time is refused', 'deny', updateDoc(mine('b'), out('rep1', { outcomeAt: new Date(0) })));
  await check('someone else\'s name is refused', 'deny', updateDoc(mine('b'), out('rep2')));
  await check('no client creates an appointment', 'deny', setDoc(mine('new'), { userId: 'rep1', outcome: 'signed' }));
  await check('or deletes one', 'deny', deleteDoc(mine('c')));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? '  -- ' + r.note : '')));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
