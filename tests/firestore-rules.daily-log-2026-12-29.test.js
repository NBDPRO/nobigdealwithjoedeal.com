/**
 * Firestore rules, daily log on a job (2026-12-29, js/daily-log.js): leads/{id}/dailyLogs. Every deny has an allow.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-dailylog-test \
 *     'node firestore-rules.daily-log-2026-12-29.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-dailylog-test';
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
  const { setDoc, getDoc, doc, updateDoc, deleteDoc, serverTimestamp } = require('firebase/firestore');
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'leads/L1'), { userId: 'rep1', companyId: 'CO1' }); });
  const at = (uid, claims) => (id) => doc(env.authenticatedContext(uid, claims || {}).firestore(), 'leads/L1/dailyLogs/' + id);
  const rep = at('rep1', { companyId: 'CO1', role: 'sales_rep' }), mgr = at('m1', { companyId: 'CO1', role: 'manager' });
  const log = (uid, x) => Object.assign({ jobId: 'j1', day: '2027-03-01', done: 'Tore off', tomorrow: '', blockers: '', crew: 3, weather: '', transcript: '', photoIds: [], userId: uid, by: 'Sample', createdAt: serverTimestamp() }, x);

  await check('control: the job\'s rep adds a log', 'allow', setDoc(rep('a'), log('rep1')));
  await check('control: a manager adds one, with no crew count', 'allow', setDoc(mgr('b'), log('m1', { crew: null })));
  await check('control: the rep edits the words', 'allow', updateDoc(rep('a'), { done: 'Tore off the north side', updatedAt: serverTimestamp() }));
  await check('control: a viewer of the company reads it', 'allow', getDoc(at('v1', { companyId: 'CO1', role: 'viewer' })('a')));
  await check('a viewer cannot add one', 'deny', setDoc(at('v1', { companyId: 'CO1', role: 'viewer' })('c'), log('v1')));
  await check('another company cannot read it', 'deny', getDoc(at('x', { companyId: 'CO2', role: 'company_admin' })('a')));
  await check('or write it', 'deny', setDoc(at('x', { companyId: 'CO2', role: 'company_admin' })('d'), log('x')));
  await check('nobody writes one in someone else\'s name', 'deny', setDoc(rep('e'), log('m1')));
  await check('or changes who wrote it, or which job', 'deny', updateDoc(rep('a'), { by: 'Someone Else' }));
  await check('...the job', 'deny', updateDoc(rep('a'), { jobId: 'j2' }));
  await check('a field off the list is refused', 'deny', setDoc(rep('f'), log('rep1', { sharedWithHomeowner: true })));
  await check('a crew count that is not a whole number is refused', 'deny', setDoc(rep('g'), log('rep1', { crew: 'three' })));
  await check('an odd date is refused', 'deny', setDoc(rep('h'), log('rep1', { day: 'today' })));
  await check('no browser deletes one', 'deny', deleteDoc(rep('a')));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? '  -- ' + r.note : '')));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
