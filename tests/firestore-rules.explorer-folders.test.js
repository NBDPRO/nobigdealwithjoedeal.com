/**
 * Firestore rules: the File Explorer's own folders (J-132, 2026-12-30).
 *
 *   leads/{leadId}/explorerFolders/{folderId}   a folder's name
 *   leads/{leadId}/explorerPlaces/{fileKey}     which folder one file was put in
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-xfolders-test \
 *     'node firestore-rules.explorer-folders.test.js'
 *
 * Every deny about SHAPE is paired with an allow of the same write minus the one defect, so a rule that denies
 * everything cannot pass. RULES_PATH points a break-test at a mutated copy of the rules.
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-xfolders-test';
{
  const rc = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../.firebaserc'), 'utf8'));
  if (Object.values(rc.projects || {}).includes(PROJECT_ID)) {
    throw new Error('refusing to load test rules into the app project "' + PROJECT_ID + '"');
  }
}

// emulators:exec exports FIRESTORE_EMULATOR_HOST; fall back to the default.
const [EMU_HOST, EMU_PORT_S] = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
const EMU_PORT = parseInt(EMU_PORT_S, 10) || 8080;

const results = [];
async function check(label, expect, promise) {
  try {
    if (expect === 'deny') await assertFails(promise); else await assertSucceeds(promise);
    results.push({ label, ok: true });
  } catch (e) {
    results.push({ label, ok: false, note: expect === 'deny' ? 'WAS ALLOWED' : 'was denied: ' + String((e && e.message) || e).slice(0, 120) });
  }
}

async function run() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: EMU_HOST, port: EMU_PORT },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', {}), admin = ctx('carol', { role: 'company_admin', companyId: 'co-a' }), manager = ctx('eve', { role: 'manager', companyId: 'co-a' });
  const viewer = ctx('vic', { role: 'viewer', companyId: 'co-a' }), viewerOwner = ctx('vera', { role: 'viewer', companyId: 'co-a' }), rep = ctx('alice', { role: 'sales_rep', companyId: 'co-a' });
  const other = ctx('bobca', { role: 'company_admin', companyId: 'co-b' }), stranger = ctx('sam', {}), anon = env.unauthenticatedContext().firestore();
  const { setDoc, updateDoc, doc, getDoc, getDocs, collection, deleteDoc, serverTimestamp, Timestamp } = require('firebase/firestore');
  const now = serverTimestamp, F = (db, id, lead) => doc(db, 'leads/' + (lead || 'lead-a') + '/explorerFolders/' + id), P = (db, id, lead) => doc(db, 'leads/' + (lead || 'lead-a') + '/explorerPlaces/' + id);
  const folder = (by, over) => Object.assign({ name: 'Permits', createdBy: by, createdAt: now(), updatedAt: now() }, over || {});
  const place = (by, over) => Object.assign({ folder: 'permits', by, at: now() }, over || {});

  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore(), t = Timestamp.now();
    await setDoc(doc(db, 'leads/lead-a'), { userId: 'co-a', companyId: 'co-a', name: 'Sample One' });
    await setDoc(doc(db, 'leads/lead-alice'), { userId: 'alice', companyId: 'co-a', name: 'Sample Two' });
    await setDoc(doc(db, 'leads/lead-vera'), { userId: 'vera', companyId: 'co-a', name: 'Sample Three' });
    for (const l of ['lead-a', 'lead-alice', 'lead-vera']) {
      await setDoc(F(db, 'permits', l), { name: 'Permits', createdBy: 'co-a', createdAt: t, updatedAt: t });
      await setDoc(P(db, 'doc_seed', l), { folder: 'permits', by: 'co-a', at: t });
    }
    await setDoc(doc(db, 'leads/lead-a/documents/d1'), { name: 'Paper.pdf', sharedWithHomeowner: false, userId: 'co-a' });
  });

  // -- who reads: the people who read the lead's documents, nobody else
  for (const [n, db] of [['the owner', owner], ['a company admin', admin], ['a manager', manager], ['a viewer', viewer]]) {
    await check(n + ' lists the folders', 'allow', getDocs(collection(db, 'leads/lead-a/explorerFolders')));
    await check(n + ' lists where files were put', 'allow', getDocs(collection(db, 'leads/lead-a/explorerPlaces')));
  }
  await check('a rep reads them on a lead they own', 'allow', getDoc(F(rep, 'permits', 'lead-alice')));
  for (const [n, db] of [['a rep on somebody else\'s lead', rep], ['another company\'s admin', other], ['a signed-in stranger', stranger], ['a signed-out visitor or homeowner', anon]]) {
    await check(n + ' reads no folder', 'deny', getDoc(F(db, 'permits')));
    await check(n + ' lists no folder', 'deny', getDocs(collection(db, 'leads/lead-a/explorerFolders')));
    await check(n + ' reads no place', 'deny', getDoc(P(db, 'doc_seed')));
    await check(n + ' makes no folder', 'deny', setDoc(F(db, 'bad1'), folder('x')));
    await check(n + ' moves no file', 'deny', setDoc(P(db, 'doc_bad'), place('x')));
  }

  // -- who writes
  await check('the owner makes a folder', 'allow', setDoc(F(owner, 'hoa1'), folder('co-a', { name: 'HOA' })));
  await check('a company admin makes one', 'allow', setDoc(F(admin, 'hoa2'), folder('carol')));
  await check('a manager makes one', 'allow', setDoc(F(manager, 'hoa3'), folder('eve')));
  await check('a rep makes one on a lead they own', 'allow', setDoc(F(rep, 'hoa4', 'lead-alice'), folder('alice')));
  await check('a viewer makes none', 'deny', setDoc(F(viewer, 'v1'), folder('vic')));
  await check('a viewer makes none on a lead they own either', 'deny', setDoc(F(viewerOwner, 'v1', 'lead-vera'), folder('vera')));
  await check('a viewer renames none', 'deny', updateDoc(F(viewer, 'permits'), { name: 'X', updatedAt: now() }));
  await check('the owner renames one', 'allow', updateDoc(F(owner, 'hoa1'), { name: 'HOA letters', updatedAt: now() }));
  await check('nobody deletes one: the owner', 'deny', deleteDoc(F(owner, 'hoa1')));
  await check('nobody deletes one: a company admin', 'deny', deleteDoc(F(admin, 'hoa1')));

  // -- what a folder may hold (control: the same write without the defect is allowed above)
  await check('an empty name is refused', 'deny', setDoc(F(owner, 'n1'), folder('co-a', { name: '' })));
  await check('a 41-letter name is refused', 'deny', setDoc(F(owner, 'n2'), folder('co-a', { name: 'x'.repeat(41) })));
  await check('control: a 40-letter name is fine', 'allow', setDoc(F(owner, 'n2'), folder('co-a', { name: 'x'.repeat(40) })));
  await check('a name with blanks around it is refused', 'deny', setDoc(F(owner, 'n3'), folder('co-a', { name: ' Permits ' })));
  await check('a name that is not text is refused', 'deny', setDoc(F(owner, 'n4'), folder('co-a', { name: 7 })));
  await check('any other field is refused', 'deny', setDoc(F(owner, 'n5'), folder('co-a', { sharedWithHomeowner: true })));
  await check('somebody else\'s name on it is refused', 'deny', setDoc(F(owner, 'n6'), folder('eve')));
  await check('a made-up time is refused', 'deny', setDoc(F(owner, 'n7'), folder('co-a', { createdAt: Timestamp.fromMillis(1) })));
  await check('who made it cannot be rewritten', 'deny', updateDoc(F(owner, 'hoa2'), { createdBy: 'co-a', updatedAt: now() }));

  // -- moving a file
  await check('the owner puts a file in a folder', 'allow', setDoc(P(owner, 'doc_d1'), place('co-a')));
  await check('a manager moves it to another', 'allow', setDoc(P(manager, 'doc_d1'), place('eve', { folder: 'hoa1' })));
  await check('a folder that is not there is refused', 'deny', setDoc(P(owner, 'doc_d2'), place('co-a', { folder: 'nothere' })));
  await check('a folder of another customer is refused', 'deny', setDoc(P(owner, 'doc_d2'), place('co-a', { folder: 'hoa4' })));
  await check('any other field is refused', 'deny', setDoc(P(owner, 'doc_d2'), place('co-a', { sharedWithHomeowner: true })));
  await check('a call or a recording has no place in one', 'deny', setDoc(P(owner, 'call_1'), place('co-a')));
  await check('control: a signature request has', 'allow', setDoc(P(owner, 'env_1'), place('co-a')));
  await check('a viewer moves none', 'deny', setDoc(P(viewer, 'doc_d2'), place('vic')));
  await check('a viewer puts none back', 'deny', deleteDoc(P(viewer, 'doc_d1')));
  await check('another company puts none back', 'deny', deleteDoc(P(other, 'doc_d1')));
  await check('the owner puts it back', 'allow', deleteDoc(P(owner, 'doc_d1')));
  await env.withSecurityRulesDisabled(async (c) => {
    const d = (await getDoc(doc(c.firestore(), 'leads/lead-a/documents/d1'))).data();
    results.push({ label: 'none of it touched the file: it is still internal', ok: d.sharedWithHomeowner === false && Object.keys(d).length === 3 });
  });

  await env.cleanup();
  let failed = 0;
  for (const r of results) {
    if (r.ok) console.log('  ✓ ' + r.label);
    else { failed++; console.log('  ✗ ' + r.label + ' — ' + r.note); }
  }
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
