/**
 * Firestore rules: companyProfile/{id}.estimateScope (scope standard, 2026-12-09).
 * In-range writes are allowed; wrong types, out-of-range numbers, too many lines and unknown keys are denied
 * (create and update). Every deny is paired with an allow, so a rule that denies everything cannot pass.
 *
 * Full-profile save (review 2026-12-10): Firestore stops a rule at 1000 evaluated expressions and denies the write. The
 * companyProfile rule checks every validated field on every save, so the biggest real save is the one that can hit the
 * limit. It is saved here as each kind of writer, and once more with HEADROOM extra comparisons added to the rule, so the
 * next validated field fails this test before it locks an owner out of Save. If it fails: make the new check cheaper, do
 * not lower HEADROOM.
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

// The biggest real profile: every field the rule validates is set, on top of the rest of a filled-in Settings form.
const FULL_PROFILE = {
  brand: { legalName: 'Oak Roofing LLC', displayName: 'Oak Roofing', docPrefix: 'OAK', seal: 'OAK', tagline: 'Roofs done right',
    colors: { primary: '#123456', accent: '#654321' }, contact: { phone: '5135550100', email: 'office@example.com', address: '1 Main St' } },
  coachAiEnabled: true,
  timeZone: 'America/New_York',
  paymentTerms: { lateGraceDays: 15, lateInterestPct: 8.5, disputeDays: 10, finalPaymentDays: 7, punchListDays: 3, pauseNoticeDays: 5,
    restockPct: 15.5, cardFeePct: 2.5, deckingPerSheetCents: 8500, deckingSheetsBeforeChangeOrder: 10, atticFreeCheckDays: 3, claimNoticeDays: 30 },
  estimateScope: { magneticSweepPasses: 3, changeOrderRates: { extraLayerPerSquareCents: 8500, fasciaPerLinearFootCents: 1400 },
    notIncluded: Array.from({ length: 20 }, (_, i) => 'Not included line ' + (i + 1) + '.'),
    lines: { preparation: 'a', tearoff: 'b', underlayment: 'c', flashings: 'd', nailing: 'e', sweeps: 'f', ventilation: 'g', permit: 'h', cleanup: 'i', gutters: 'j' } },
  proposalValidityDays: 30, warrantyText: 'w'.repeat(800), cancellationText: 'c'.repeat(800), tagline: 'x',
  financingTiers: [0, 1, 2].map((i) => ({ months: 12 * (i + 1), apr: 9.99, label: 'Tier ' + i, badge: 'b', color: '#0ea5e9' })),
  services: Array.from({ length: 6 }, (_, i) => ({ icon: 'i', name: 'Service ' + i, desc: 'd'.repeat(120) })),
  valueProps: Array.from({ length: 4 }, (_, i) => ({ icon: 'i', title: 'Prop ' + i, desc: 'd'.repeat(120) })),
  budgetDefaults: { directCostPctWarn: 65, marginFloorPct: 30 }, salesLinks: { dealLinkDays: 14 },
  pricing: { marginFloor: { floorPct: 25, targetPct: 35 }, supplierCompare: { purchaseTaxPct: 7, alertPct: 5, docReadCapUsd: 10 } },
};
// What Save sends: the whole form again as a deep merge. The reserved brand keys are not the form's to send.
function fullSave(change) {
  const p = JSON.parse(JSON.stringify(FULL_PROFILE));
  delete p.brand.docPrefix; delete p.brand.seal;
  if (change) change(p);
  return p;
}
// How many more comparisons the full save must have room for. The 2026-12-09 rule left room for 3.
const HEADROOM = 25;
// The rules with n cheap, always-true comparisons added to the companyProfile create and update rules.
// In groups of ten: the rules compiler refuses a single chain of about ninety.
function withExtraComparisons(rules, n) {
  let extra = '';
  for (let left = n; left > 0; left -= 10) extra += '\n        && (' + Array(Math.min(left, 10)).fill("(request.auth.uid != 'zz')").join(' && ') + ')';
  let out = rules, from = out.indexOf('match /companyProfile/{companyId} {');
  if (from < 0) throw new Error('the companyProfile rules block was not found');
  for (const head of ['allow create: if cpCanWrite()', 'allow update: if cpCanWrite()']) {
    const at = out.indexOf(head, from);
    if (at < 0) throw new Error('rule not found: ' + head);
    const end = out.indexOf(';', at);
    out = out.slice(0, end) + extra + out.slice(end);
    from = end + extra.length;
  }
  return out;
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
  const RULES = fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8');
  const AT = { host: '127.0.0.1', port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '').split(':')[1]) || 8080 };
  const env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: Object.assign({ rules: RULES }, AT) });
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

  await check('41 custom line texts denied', 'deny', sc({ lines: Object.fromEntries(Array.from({ length: 41 }, (_, i) => ['k' + i, 'text'])) }));
  await check('control: 40 custom line texts allowed', 'allow', sc({ lines: Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['k' + i, 'text'])) }));

  // A full profile, saved whole, by each kind of writer. The company doc is there so the owner check reads it.
  const seedFull = (e) => e.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'companyProfile/big1'), FULL_PROFILE);
    await setDoc(doc(ctx.firestore(), 'companies/big1'), { ownerId: 'big1', status: 'active', name: 'Oak Roofing' });
  });
  await seedFull(env);
  const big = (e, uid, claims) => doc(e.authenticatedContext(uid, claims).firestore(), 'companyProfile/big1');
  const noBrand = (p) => { delete p.brand; };
  await check('full profile: the owner (no claims) can save the whole form', 'allow', setDoc(big(env, 'big1', {}), fullSave(), { merge: true }));
  await check('full profile: the owner can update every validated field at once', 'allow', updateDoc(big(env, 'big1', {}), fullSave(noBrand)));
  await check('full profile: an owner with claims can save the whole form', 'allow', setDoc(big(env, 'big1', { companyId: 'big1', role: 'owner' }), fullSave(), { merge: true }));
  await check('full profile: a company_admin can save the whole form', 'allow', setDoc(big(env, 'ca1', { companyId: 'big1', role: 'company_admin' }), fullSave(), { merge: true }));
  await check('full profile: a new owner can create one', 'allow', setDoc(doc(env.authenticatedContext('big2', {}).firestore(), 'companyProfile/big2'), fullSave()));
  await check('full profile: one bad scope value still denies the save', 'deny', setDoc(big(env, 'big1', {}), fullSave((p) => { p.estimateScope.magneticSweepPasses = 11; }), { merge: true }));
  await check('full profile: one bad rate still denies the save', 'deny', setDoc(big(env, 'big1', {}), fullSave((p) => { p.estimateScope.changeOrderRates.fasciaPerLinearFootCents = 0; }), { merge: true }));
  await check('full profile: one bad payment term still denies the save', 'deny', setDoc(big(env, 'big1', {}), fullSave((p) => { p.paymentTerms.claimNoticeDays = 366; }), { merge: true }));
  await check('full profile: a sales rep still cannot save it', 'deny', setDoc(big(env, 'rep1', { companyId: 'big1', role: 'sales_rep' }), fullSave(), { merge: true }));

  // Headroom. The same saves against the same rules plus HEADROOM extra comparisons.
  const pad = async (n, tag) => {
    const e = await initializeTestEnvironment({ projectId: PROJECT_ID + '-' + tag, firestore: Object.assign({ rules: withExtraComparisons(RULES, n) }, AT) });
    await seedFull(e);
    return e;
  };
  const roomy = await pad(HEADROOM, 'headroom');
  await check('headroom: the owner can save the full profile with ' + HEADROOM + ' more comparisons on the rule', 'allow', setDoc(big(roomy, 'big1', {}), fullSave(), { merge: true }));
  await check('headroom: a new owner can create the full profile with ' + HEADROOM + ' more comparisons on the rule', 'allow', setDoc(doc(roomy.authenticatedContext('big2', {}).firestore(), 'companyProfile/big2'), fullSave()));
  await roomy.cleanup();
  // The extra comparisons really are evaluated: enough of them and the same save is stopped.
  const over = await pad(150, 'over');
  await check('control: 150 more comparisons stop the same save', 'deny', setDoc(big(over, 'big1', {}), fullSave(), { merge: true }));
  await over.cleanup();

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? ' — ' + r.note : '')));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
