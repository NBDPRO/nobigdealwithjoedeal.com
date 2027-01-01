/**
 * Firestore rules: saved report views (2026-12-29, flag reportsPage).
 *
 *   companies/{companyId}/reportViews/{viewId}
 *     name, ownerUid, shared, cost, spec { v, dataset, columns, range, from, to, filters, groupBy, fn, measure }, createdAt, updatedAt
 *
 * A view is private to the login that made it, or shared with the company. A view that asks for costs, profit or the
 * expense list is the company owner's alone to save, list or open: a rep, manager, company_admin or viewer can do
 * none of the three, and cannot hide one behind cost: false.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-rviews-test \
 *     'node firestore-rules.report-views.test.js'
 *
 * Every deny is paired with an allow of the same call minus the one defect. RULES_PATH points at a mutated copy.
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');
const L = require('../docs/pro/js/report-views-logic.js');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-rviews-test';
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
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: hostPort[0], port: Number(hostPort[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', {});
  const carol = ctx('carol', { role: 'company_admin', companyId: 'co-a' });
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const alice = ctx('alice', { role: 'sales_rep', companyId: 'co-a' });
  const vic = ctx('vic', { role: 'viewer', companyId: 'co-a' });
  const bob = ctx('bob', { role: 'sales_rep', companyId: 'co-b' });
  const bobOwner = ctx('co-b', {});
  const anon = env.unauthenticatedContext().firestore();
  const { setDoc, updateDoc, doc, getDoc, getDocs, deleteDoc, collection, query, where, serverTimestamp, setDoc: put } = require('firebase/firestore');
  const at = (db, id) => doc(db, 'companies/co-a/reportViews/' + id);
  const safe = { dataset: 'jobs', columns: ['customer', 'value'], range: 'month', filters: { source: 'Yelp' }, groupBy: 'source', fn: 'sum', measure: 'value' };
  const costly = { dataset: 'jobs', columns: ['customer', 'cost', 'profit'] };
  const good = (uid, over, spec) => Object.assign({ name: 'My view', ownerUid: uid, shared: false, cost: false, spec: L.cleanSpec(spec || safe), createdAt: serverTimestamp(), updatedAt: serverTimestamp() }, over || {});

  await env.withSecurityRulesDisabled(async (c) => { await put(doc(c.firestore(), 'companies/co-a'), { ownerId: 'co-a' }); await put(doc(c.firestore(), 'companies/co-b'), { ownerId: 'co-b' }); });

  // -- a view without costs: any login of the company that may write
  await check('a sales rep saves a view', 'allow', setDoc(at(alice, 'rep1'), good('alice')));
  await check('a sales rep shares a view', 'allow', setDoc(at(alice, 'repShared'), good('alice', { shared: true })));
  await check('a manager saves a view', 'allow', setDoc(at(mike, 'man1'), good('mike')));
  await check('the owner saves a view', 'allow', setDoc(at(owner, 'own1'), good('co-a')));
  await check('a viewer CANNOT save one', 'deny', setDoc(at(vic, 'vic1'), good('vic')));
  await check('another company CANNOT save into this one', 'deny', setDoc(at(bob, 'b1'), good('bob')));
  await check('signed out CANNOT', 'deny', setDoc(at(anon, 'n1'), good('anon')));
  await check('a view CANNOT be saved in someone else\'s name', 'deny', setDoc(at(alice, 'rep2'), good('mike')));
  await check('no other key rides along', 'deny', setDoc(at(alice, 'rep3'), good('alice', { rows: [] })));
  for (const d of L.SAFE_DATASETS) {
    const cols = L.DATASETS[d].cols.filter((c) => !c.cost).map((c) => c.k);
    await check('a sales rep saves every open column of ' + d, 'allow', setDoc(at(alice, 'all-' + d), good('alice', {}, { dataset: d, columns: cols })));
  }

  // -- costs: the owner alone, and cost: false can't cover for it
  await check('the owner saves a cost view', 'allow', setDoc(at(owner, 'cost1'), good('co-a', { cost: true }, costly)));
  await check('the owner shares a cost view', 'allow', setDoc(at(owner, 'costShared'), good('co-a', { cost: true, shared: true }, costly)));
  for (const [who, uid, db] of [['sales rep', 'alice', alice], ['manager', 'mike', mike], ['company_admin', 'carol', carol]]) {
    await check('a ' + who + ' CANNOT save a cost view', 'deny', setDoc(at(db, 'c-' + uid), good(uid, { cost: true }, costly)));
    await check('a ' + who + ' CANNOT save cost columns marked cost: false', 'deny', setDoc(at(db, 'd-' + uid), good(uid, {}, costly)));
    await check('a ' + who + ' CANNOT save the expense list marked cost: false', 'deny', setDoc(at(db, 'e-' + uid), good(uid, {}, { dataset: 'expenses', columns: ['spend'] })));
    await check('a ' + who + ' CANNOT total a cost behind open columns', 'deny', setDoc(at(db, 'f-' + uid), good(uid, {}, { dataset: 'jobs', columns: ['customer'], groupBy: 'source', fn: 'sum', measure: 'profit' })));
    await check('a ' + who + ' CANNOT open a shared cost view', 'deny', getDoc(at(db, 'costShared')));
  }
  await check('the owner CANNOT mislabel one either', 'deny', setDoc(at(owner, 'cost2'), good('co-a', {}, costly)));
  await check('a rep CANNOT turn their own view into a cost view', 'deny', updateDoc(at(alice, 'rep1'), { 'spec.columns': ['cost'], updatedAt: serverTimestamp() }));

  // -- reading: mine, shared, and the two list questions the screen asks
  await check('a rep opens their own view', 'allow', getDoc(at(alice, 'rep1')));
  await check('a rep opens a shared view', 'allow', getDoc(at(carol, 'repShared')));
  await check('a viewer opens a shared view', 'allow', getDoc(at(vic, 'repShared')));
  await check('a colleague CANNOT open a private view', 'deny', getDoc(at(mike, 'rep1')));
  await check('the owner CANNOT open a rep\'s private view', 'deny', getDoc(at(owner, 'rep1')));
  await check('another company CANNOT open a shared view', 'deny', getDoc(at(bobOwner, 'repShared')));
  const list = (db, ...q) => getDocs(query(collection(db, 'companies/co-a/reportViews'), ...q));
  await check('a rep lists their own, without costs', 'allow', list(alice, where('ownerUid', '==', 'alice'), where('cost', '==', false)));
  await check('a rep lists the shared ones, without costs', 'allow', list(alice, where('shared', '==', true), where('cost', '==', false)));
  await check('a rep CANNOT list the shared ones with costs in', 'deny', list(alice, where('shared', '==', true)));
  await check('the owner lists the shared ones, costs in', 'allow', list(owner, where('shared', '==', true)));
  await check('the owner lists their own, costs in', 'allow', list(owner, where('ownerUid', '==', 'co-a')));
  await check('nobody lists everything', 'deny', list(owner));

  // -- changing and deleting
  await check('a rep renames their own', 'allow', updateDoc(at(alice, 'rep1'), { name: 'Renamed', updatedAt: serverTimestamp() }));
  await check('a colleague CANNOT change a shared view', 'deny', updateDoc(at(mike, 'repShared'), { name: 'Mine now', updatedAt: serverTimestamp() }));
  await check('the owner CANNOT take a view over', 'deny', updateDoc(at(owner, 'repShared'), { ownerUid: 'co-a', updatedAt: serverTimestamp() }));
  await check('a colleague CANNOT delete a shared view', 'deny', deleteDoc(at(mike, 'repShared')));
  await check('the owner deletes a shared view', 'allow', deleteDoc(at(owner, 'repShared')));
  await check('a rep deletes their own', 'allow', deleteDoc(at(alice, 'rep1')));

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  -- ' + r.note)));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
