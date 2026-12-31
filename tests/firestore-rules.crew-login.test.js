/**
 * Firestore rules - a crew login reads and writes nothing (2026-12-29, plan 4.3a, flag crewLogin).
 *
 * A crew login's token is { role: 'crew', crewCompanyId } with no companyId (functions/crew-login.js). Its jobs come from
 * callables, so in Firestore it gets a no everywhere. Tried here with the real token, and with one that also carries the
 * company's companyId, which nothing mints. Each deny has a control: the same document read by the company's own people.
 * The no-emulator walk of EVERY allow line is tests/crew-login-refusals-2026-12-29.test.js.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-crewlogin-test 'node firestore-rules.crew-login.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-crewlogin-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
}

const results = [];
async function check(label, expect, promise) {
  try { if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise); results.push({ label, ok: true }); } catch (e) { results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 160) }); }
}

async function run() {
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080');
  const env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: {
    rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
    host: hostPort.split(':')[0], port: Number(hostPort.split(':')[1]) || 8080 } });
  const { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where } = require('firebase/firestore');
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const admin = ctx('co-a', { role: 'company_admin', companyId: 'co-a' }), manager = ctx('mgr', { role: 'manager', companyId: 'co-a' });
  const crews = [['real', ctx('crew1', { role: 'crew', crewCompanyId: 'co-a', email: 'c@example.com', email_verified: true })], ['with companyId', ctx('crew2', { role: 'crew', crewCompanyId: 'co-a', companyId: 'co-a', email: 'c@example.com', email_verified: true })]];

  const row = { companyId: 'co-a', userId: 'co-a', createdBy: 'co-a', ownerId: 'co-a', leadId: 'L1' };
  // path → does the company's own admin read it (the control)?
  const DOCS = { 'leads/L1': 1, 'leads/L1/jobs/j1': 1, 'leads/L1/jobs/j1/orders/o1': 1, 'leads/L1/notes/n1': 1, 'leads/L1/tasks/t1': 1, 'leads/L1/documents/d1': 1,
    'estimates/e1': 1, 'invoices/i1': 1, 'expenses/x1': 1, 'supplements/s1': 1, 'photos/p1': 1, 'measurements/m1': 1, 'reports/r1': 1, 'pins/pin1': 1, 'zones/z1': 1,
    'companies/co-a': 1, 'companies/co-a/members/m@example.com': 1, 'companies/co-a/subs/s1': 1, 'companies/co-a/jobTemplates/j1': 1, 'companyProfile/co-a': 1, 'catalogCosts/co-a': 1, 'priceBook/co-a': 1, 'productLibrary/co-a': 1,
    'reps/co-a': 1, 'feature_flags/_default': 1, 'docPrefixes/TST': 1, 'crew_logins/c1': 0, 'crew_job_access/L1__j1': 0 };
  await env.withSecurityRulesDisabled(async (c) => {
    for (const p of Object.keys(DOCS)) await setDoc(doc(c.firestore(), p), Object.assign({}, row));
    await setDoc(doc(c.firestore(), 'crew_job_access/L1__j1'), { companyId: 'co-a', leadId: 'L1', jobId: 'j1', loginIds: ['c1'] });
  });

  for (const [p, theirs] of Object.entries(DOCS)) {
    await check('control: the company admin ' + (theirs ? 'reads ' : 'does not read ') + p, theirs ? 'allow' : 'deny', getDoc(doc(admin, p)));
    for (const [shape, db] of crews) await check('crew (' + shape + ') cannot read ' + p, 'deny', getDoc(doc(db, p)));
  }
  await check('control: a manager lists the company\'s photos', 'allow', getDocs(query(collection(manager, 'photos'), where('companyId', '==', 'co-a'))));
  for (const [i, [shape, db]] of crews.entries()) {
    const uid = 'crew' + (i + 1), own = { userId: uid, companyId: shape === 'real' ? uid : 'co-a' };
    for (const c of ['leads', 'photos', 'estimates', 'invoices', 'expenses']) await check('crew (' + shape + ') cannot list ' + c, 'deny', getDocs(query(collection(db, c), where('companyId', '==', 'co-a'))));
    await check('crew (' + shape + ') cannot make a customer', 'deny', setDoc(doc(db, 'leads/new' + i), Object.assign({ stage: 'new', meter: 'manual' }, own)));
    await check('crew (' + shape + ') cannot file a photo directly', 'deny', setDoc(doc(db, 'photos/new' + i), Object.assign({ leadId: 'L1', url: 'x', storagePath: 'photos/' + uid + '/x.jpg' }, own)));
    await check('crew (' + shape + ') cannot change a photo', 'deny', updateDoc(doc(db, 'photos/p1'), { description: 'x' }));
    await check('crew (' + shape + ') cannot delete a photo', 'deny', deleteDoc(doc(db, 'photos/p1')));
    await check('crew (' + shape + ') cannot start a company', 'deny', setDoc(doc(db, 'companies/' + uid), { ownerId: uid, name: 'x' }));
    await check('crew (' + shape + ') cannot write a user record of their own', 'deny', setDoc(doc(db, 'users/' + uid), { displayName: 'x' }));
    await check('crew (' + shape + ') cannot put themselves on a job', 'deny', setDoc(doc(db, 'crew_job_access/L1__j2'), { companyId: 'co-a', leadId: 'L1', jobId: 'j2', loginIds: ['c1'] }));
  }
  await check('the office cannot write the list from a browser either', 'deny', setDoc(doc(admin, 'crew_job_access/L1__j2'), { companyId: 'co-a', loginIds: ['c1'] }));
  await check('nobody files a photo as a crew login\'s from a browser', 'deny', setDoc(doc(admin, 'photos/fake'), Object.assign({ url: 'x', storagePath: 'photos/co-a/x.jpg', source: 'crew_login', crewName: 'Mike' }, { userId: 'co-a', companyId: 'co-a', leadId: 'L1' })));
  await check('control: the same photo without that source saves', 'allow', setDoc(doc(admin, 'photos/real'), { url: 'x', storagePath: 'photos/co-a/x.jpg', userId: 'co-a', companyId: 'co-a', leadId: 'L1' }));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? ' : ' + r.note : '')));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
