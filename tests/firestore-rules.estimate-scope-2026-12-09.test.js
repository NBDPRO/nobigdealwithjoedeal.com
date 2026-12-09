/**
 * Firestore rules: companyProfile/{id}.estimateScope (scope standard, 2026-12-09).
 * In-range writes are allowed; wrong types, out-of-range numbers, too many lines and unknown keys are denied
 * (create and update). Every deny is paired with an allow, so a rule that denies everything cannot pass.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-scope-test \
 *     'node firestore-rules.estimate-scope-2026-12-09.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-scope-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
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
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: '127.0.0.1', port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1]) || 8080 },
  });
  const { setDoc, doc, updateDoc } = require('firebase/firestore');
  const owner = env.authenticatedContext('owner1', {}).firestore();

  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'companyProfile/owner1'), { brand: { legalName: 'Oak Roofing LLC' } });
  });

  const cp = () => doc(owner, 'companyProfile/owner1');
  const sc = (o) => updateDoc(cp(), { estimateScope: o });
  const OK = { magneticSweepPasses: 2, changeOrderRates: { extraLayerPerSquareCents: 8500, fasciaPerLinearFootCents: 1400 }, notIncluded: ['Interior repairs.'] };

  await check('control: an in-range estimateScope write is allowed', 'allow', sc(OK));
  await check('control: nulls (cleared fields) are allowed', 'allow', sc({ magneticSweepPasses: null, changeOrderRates: { extraLayerPerSquareCents: null, fasciaPerLinearFootCents: null }, notIncluded: null }));
  await check('control: an empty not-included list is allowed', 'allow', sc({ notIncluded: [] }));
  await check('control: a lines map is allowed', 'allow', sc({ lines: { tearoff: 'Custom tear-off text' } }));
  await check('control: a dotted rate in range is allowed', 'allow', updateDoc(cp(), { 'estimateScope.changeOrderRates.fasciaPerLinearFootCents': 999999 }));
  await check('control: a profile write with no estimateScope is allowed', 'allow', updateDoc(cp(), { tagline: 'x' }));
  await check('control: create with a valid estimateScope is allowed', 'allow', setDoc(doc(env.authenticatedContext('owner2', {}).firestore(), 'companyProfile/owner2'), { estimateScope: OK }));

  await check('sweeps 0 denied', 'deny', sc({ magneticSweepPasses: 0 }));
  await check('sweeps 11 denied', 'deny', sc({ magneticSweepPasses: 11 }));
  await check('sweeps fractional denied', 'deny', sc({ magneticSweepPasses: 1.5 }));
  await check('sweeps string denied', 'deny', sc({ magneticSweepPasses: '2' }));
  await check('rate 0 denied', 'deny', sc({ changeOrderRates: { extraLayerPerSquareCents: 0 } }));
  await check('rate negative denied', 'deny', sc({ changeOrderRates: { fasciaPerLinearFootCents: -5 } }));
  await check('rate over 999999 denied', 'deny', sc({ changeOrderRates: { extraLayerPerSquareCents: 1000000 } }));
  await check('rate fractional cents denied', 'deny', sc({ changeOrderRates: { extraLayerPerSquareCents: 85.5 } }));
  await check('rate string denied', 'deny', sc({ changeOrderRates: { extraLayerPerSquareCents: '8500' } }));
  await check('rate NaN denied', 'deny', sc({ changeOrderRates: { extraLayerPerSquareCents: NaN } }));
  await check('unknown rate key denied', 'deny', sc({ changeOrderRates: { surprise: 5 } }));
  await check('changeOrderRates as a string denied', 'deny', sc({ changeOrderRates: 'free' }));
  await check('21 not-included lines denied', 'deny', sc({ notIncluded: Array.from({ length: 21 }, (_, i) => 'line ' + i) }));
  await check('control: 20 not-included lines allowed', 'allow', sc({ notIncluded: Array.from({ length: 20 }, (_, i) => 'line ' + i) }));
  await check('notIncluded as a string denied', 'deny', sc({ notIncluded: 'Interior repairs' }));
  await check('lines as a list denied', 'deny', sc({ lines: ['x'] }));
  await check('unknown top-level estimateScope key denied', 'deny', sc({ surprise: 1 }));
  await check('estimateScope as a string denied', 'deny', updateDoc(cp(), { estimateScope: 'x' }));
  await check('a dotted out-of-range sweep denied', 'deny', updateDoc(cp(), { 'estimateScope.magneticSweepPasses': 99 }));
  await check('create with an out-of-range rate denied', 'deny', setDoc(doc(env.authenticatedContext('owner3', {}).firestore(), 'companyProfile/owner3'), { estimateScope: { changeOrderRates: { extraLayerPerSquareCents: 0 } } }));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? ' — ' + r.note : '')));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
