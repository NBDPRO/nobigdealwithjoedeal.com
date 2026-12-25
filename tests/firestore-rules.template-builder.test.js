/**
 * Firestore rules — Template Builder (2026-12-22, J-055).
 *
 *   companies/{companyId}/docFormats/{id}    docs/pro/js/template-builder.js
 *
 * Everyone at the company reads (a rep fills templates in). Write = the solo
 * owner or the company's company_admin / manager, never a viewer (decision B).
 * Nobody deletes: a template is archived. Another company reads and writes nothing.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-tplbuild-test \
 *     'node firestore-rules.template-builder.test.js'
 *
 * Every shape deny is paired with an allow of the same write minus the one
 * defect (a positive control), so a rule that denies everything cannot pass.
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-tplbuild-test';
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
  const host = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: host[0], port: Number(host[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', {});                                            // solo owner: uid == companyId
  const carol = ctx('carol', { role: 'company_admin', companyId: 'co-a' });
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const alice = ctx('alice', { role: 'sales_rep', companyId: 'co-a' });
  const vic = ctx('vic', { role: 'viewer', companyId: 'co-a' });
  const viewerOwner = ctx('co-v', { role: 'viewer' });
  const bobCA = ctx('bobca', { role: 'company_admin', companyId: 'co-b' });
  const bobOwner = ctx('co-b', {});
  const joe = ctx('joe', { role: 'admin' });
  const noClaim = ctx('nobody', {});
  const anon = env.unauthenticatedContext().firestore();
  const { setDoc, updateDoc, doc, getDoc, getDocs, collection, deleteDoc, serverTimestamp } = require('firebase/firestore');
  const ref = (db, id, co) => doc(db, 'companies/' + (co || 'co-a') + '/docFormats/' + id);
  // The exact shape template-builder.js saves, built from a real ready-made format.
  const B = require('../docs/pro/js/template-builder-core.js');
  const F = require('../docs/pro/js/template-builder-formats.js');
  const real = B.sanitizeTemplate(F.find((f) => f.id === 'workorder'));
  const tpl = (uid, over) => Object.assign({ v: B.VERSION, kind: 'template', name: real.name, category: real.category, desc: real.desc, look: real.look, blocks: real.blocks, status: 'active', basedOn: 'workorder', createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  const look = (uid, over) => Object.assign({ v: B.VERSION, kind: 'look', name: 'Front office', look: real.look, status: 'active', createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  const without = (o, k) => { const c = Object.assign({}, o); delete c[k]; return c; };

  // -- writes: who
  await check('the solo owner saves a template', 'allow', setDoc(ref(owner, 'o1'), tpl('co-a')));
  await check('a company_admin saves a template', 'allow', setDoc(ref(carol, 'c1'), tpl('carol')));
  await check('a manager saves a template', 'allow', setDoc(ref(mike, 'm1'), tpl('mike')));
  await check('a manager saves a look', 'allow', setDoc(ref(mike, 'l1'), look('mike')));
  await check('every ready-made format can be saved', 'allow', Promise.all(F.filter((f) => f.id !== 'blank').map((f) => { const c = B.sanitizeTemplate(f); return setDoc(ref(owner, 'f_' + f.id), tpl('co-a', { name: c.name, category: c.category, desc: c.desc, look: c.look, blocks: c.blocks })); })));
  await check('a sales rep CANNOT save one', 'deny', setDoc(ref(alice, 'a1'), tpl('alice')));
  await check('a viewer CANNOT save one', 'deny', setDoc(ref(vic, 'v1'), tpl('vic')));
  await check('a viewer whose uid IS the company id CANNOT save one', 'deny', setDoc(ref(viewerOwner, 'vo1', 'co-v'), tpl('co-v')));
  await check('control: the same company id as a normal owner CAN', 'allow', setDoc(ref(ctx('co-v', {}), 'vo2', 'co-v'), tpl('co-v')));
  await check('another company\'s admin CANNOT write here', 'deny', setDoc(ref(bobCA, 'x1'), tpl('bobca')));
  await check('another company\'s owner CANNOT write here', 'deny', setDoc(ref(bobOwner, 'x2'), tpl('co-b')));
  await check('control: they write their own', 'allow', setDoc(ref(bobCA, 'b1', 'co-b'), tpl('bobca')));
  await check('signed in with no company CANNOT write here', 'deny', setDoc(ref(noClaim, 'x3'), tpl('nobody')));
  await check('anonymous CANNOT write', 'deny', setDoc(ref(anon, 'x4'), tpl('anon')));
  await check('the platform admin is not a writer here', 'deny', setDoc(ref(joe, 'x5'), tpl('joe')));

  // -- reads: who
  for (const [who, db] of [['the solo owner', owner], ['a company_admin', carol], ['a manager', mike], ['a sales rep', alice], ['a viewer', vic], ['the platform admin', joe]]) {
    await check(who + ' reads the list', 'allow', getDocs(collection(db, 'companies/co-a/docFormats')));
  }
  await check('another company\'s admin does NOT read', 'deny', getDoc(ref(bobCA, 'o1')));
  await check('another company\'s owner does NOT list', 'deny', getDocs(collection(bobOwner, 'companies/co-a/docFormats')));
  await check('signed in with no company does NOT read', 'deny', getDoc(ref(noClaim, 'o1')));
  await check('anonymous does NOT read', 'deny', getDoc(ref(anon, 'o1')));

  // -- the pages around an estimate (one doc per company, its rows in blocks)
  const P = require('../docs/pro/js/estimate-pages-core.js');
  const list = (uid, over) => Object.assign({ v: P.VERSION, kind: P.KIND, name: 'Estimate pages', look: {}, blocks: P.sanitizePages([{ type: 'cover', line: 'Hi' }, { type: 'template', ref: 'o1', title: 'About us' }, { type: 'estimate' }]), status: 'active', createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  await check('a sales rep CANNOT set the estimate pages', 'deny', setDoc(ref(alice, P.DOC_ID), list('alice')));
  await check('another company\'s admin CANNOT set them', 'deny', setDoc(ref(bobCA, P.DOC_ID), list('bobca')));
  await check('a manager sets them', 'allow', setDoc(ref(mike, P.DOC_ID), list('mike')));
  await check('the owner changes them', 'allow', updateDoc(ref(owner, P.DOC_ID), without(without(list('co-a'), 'createdAt'), 'createdBy')));
  await check('a sales rep reads them (the estimate builder does)', 'allow', getDoc(ref(alice, P.DOC_ID)));
  await check('another company does NOT read them', 'deny', getDoc(ref(bobCA, P.DOC_ID)));

  // -- updates and deletes
  const edit = (uid, over) => Object.assign({ v: B.VERSION, kind: 'template', name: 'Crew work order', category: '', desc: '', look: real.look, blocks: real.blocks.slice(0, 2), status: 'active', updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  await check('a manager edits the owner\'s template', 'allow', updateDoc(ref(mike, 'o1'), edit('mike')));
  await check('a sales rep CANNOT edit one', 'deny', updateDoc(ref(alice, 'o1'), edit('alice')));
  await check('archiving works', 'allow', updateDoc(ref(carol, 'c1'), { status: 'archived', updatedAt: serverTimestamp(), updatedBy: 'carol' }));
  await check('bringing it back works', 'allow', updateDoc(ref(carol, 'c1'), { status: 'active', updatedAt: serverTimestamp(), updatedBy: 'carol' }));
  await check('who made it CANNOT be rewritten', 'deny', updateDoc(ref(mike, 'o1'), edit('mike', { createdBy: 'mike' })));
  await check('a template CANNOT be turned into a look', 'deny', updateDoc(ref(mike, 'm1'), { kind: 'look', updatedBy: 'mike' }));
  await check('an edit CANNOT be signed with someone else\'s id', 'deny', updateDoc(ref(mike, 'o1'), edit('co-a')));
  await check('the owner CANNOT delete one', 'deny', deleteDoc(ref(owner, 'o1')));
  await check('a company_admin CANNOT delete one', 'deny', deleteDoc(ref(carol, 'c1')));

  // -- shape (each one is a good write with one thing wrong)
  const bad = [
    ['an unknown key', tpl('co-a', { price: 1 })],
    ['an unknown kind', tpl('co-a', { kind: 'contract' })],
    ['no name', tpl('co-a', { name: '' })],
    ['a name over 120', tpl('co-a', { name: 'x'.repeat(121) })],
    ['blocks that are not a list', tpl('co-a', { blocks: 'x' })],
    ['61 blocks', tpl('co-a', { blocks: Array(61).fill({ type: 'divider' }) })],
    ['no blocks', without(tpl('co-a'), 'blocks')],
    ['a look that is not a map', tpl('co-a', { look: 'bold' })],
    ['an unknown status', tpl('co-a', { status: 'deleted' })],
    ['someone else named as the maker', tpl('co-a', { createdBy: 'carol' })],
    ['a saved look holding blocks', look('co-a', { blocks: [] })],
  ];
  for (let i = 0; i < bad.length; i++) await check('refused: ' + bad[i][0], 'deny', setDoc(ref(owner, 'bad' + i), bad[i][1]));
  await check('control: 60 blocks', 'allow', setDoc(ref(owner, 'ok60'), tpl('co-a', { blocks: Array(60).fill({ type: 'divider' }) })));
  await check('control: a name of 120', 'allow', setDoc(ref(owner, 'ok120'), tpl('co-a', { name: 'x'.repeat(120) })));

  await env.cleanup();
  let failed = 0;
  results.forEach((r) => { if (!r.ok) failed++; console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.note ? ' (' + r.note + ')' : '')); });
  console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
