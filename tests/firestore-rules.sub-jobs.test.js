/**
 * Firestore rules — agreed sub pay per job (2026-11-19, flag subJobBoard).
 *
 *   companies/{companyId}/subJobs/{leadId}
 *     subId, basis (sq|job|hour|day), rateCents, qty, agreedCents (all cents),
 *     noSubNeeded, note, updatedAt, updatedBy. Doc id = the lead id.
 *
 * Decisions (Joe, 2026-11-19): this is COST DATA, so it sits in its own
 * collection and never on the customer-facing lead record. Read AND write: the
 * solo owner, the company's company_admin and manager. A sales_rep, a viewer
 * (including a viewer whose uid is the company id), another tenant and an
 * anonymous caller read and write nothing. No other key may ride along; a tax
 * ID typed into the note is refused.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-subjobs-test \
 *     'node firestore-rules.sub-jobs.test.js'
 *
 * Every deny is paired with an allow of the same write minus the one defect (a
 * positive control), so a rule that denies everything cannot pass. RULES_PATH
 * points the suite at a mutated copy of firestore.rules (the mutation check).
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-subjobs-test';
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
  const hostPort = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'), host: hostPort[0], port: Number(hostPort[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const owner = ctx('co-a', {});                                            // solo owner: uid == companyId
  const carol = ctx('carol', { role: 'company_admin', companyId: 'co-a' });
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const alice = ctx('alice', { role: 'sales_rep', companyId: 'co-a' });
  const vic = ctx('vic', { role: 'viewer', companyId: 'co-a' });
  const viewerOwner = ctx('co-v', { role: 'viewer' });                       // uid == companyId but a viewer
  const bobCA = ctx('bobca', { role: 'company_admin', companyId: 'co-b' });
  const bobOwner = ctx('co-b', {});
  const noRole = ctx('norole', { companyId: 'co-a' });
  const anon = env.unauthenticatedContext().firestore();
  const { setDoc, doc, getDoc, deleteDoc, serverTimestamp } = require('firebase/firestore');
  const sj = (db, id, co) => doc(db, 'companies/' + (co || 'co-a') + '/subJobs/' + (id || 'lead1'));
  const good = (uid, over) => Object.assign({
    subId: 'sub1', basis: 'sq', rateCents: 8500, qty: 32, agreedCents: 272000,
    noSubNeeded: false, note: 'Tear-off and install, agreed by text', updatedAt: serverTimestamp(), updatedBy: uid,
  }, over || {});

  // -- who writes (each deny has an allow of the same write by a permitted role)
  await check('the solo owner writes agreed pay', 'allow', setDoc(sj(owner), good('co-a')));
  await check('a company_admin writes agreed pay', 'allow', setDoc(sj(carol, 'l2'), good('carol')));
  await check('a manager writes agreed pay', 'allow', setDoc(sj(mike, 'l3'), good('mike')));
  await check('a sales rep CANNOT write agreed pay', 'deny', setDoc(sj(alice, 'l4'), good('alice')));
  await check('a viewer CANNOT write agreed pay', 'deny', setDoc(sj(vic, 'l5'), good('vic')));
  await check('a viewer whose uid IS the company id CANNOT write (isolates notViewer())', 'deny', setDoc(sj(viewerOwner, 'l6', 'co-v'), good('co-v')));
  await check('control: the same company id as a normal owner CAN', 'allow', setDoc(sj(ctx('co-v', {}), 'l7', 'co-v'), good('co-v')));
  await check('another tenant CANNOT write into co-a', 'deny', setDoc(sj(bobCA, 'l8'), good('bobca')));
  await check("another tenant's owner CANNOT write into co-a", 'deny', setDoc(sj(bobOwner, 'l9'), good('co-b')));
  await check('anonymous CANNOT write', 'deny', setDoc(sj(anon, 'l10'), good('anon')));
  await check('a token with a companyId but no role CANNOT write', 'deny', setDoc(sj(noRole, 'l11'), good('norole')));
  await check('control: a company_admin of co-b writes in co-b', 'allow', setDoc(sj(bobCA, 'l12', 'co-b'), good('bobca')));

  // -- who reads (cost data: staff only)
  await check('the solo owner reads agreed pay', 'allow', getDoc(sj(owner)));
  await check('a company_admin reads agreed pay', 'allow', getDoc(sj(carol)));
  await check('a manager reads agreed pay', 'allow', getDoc(sj(mike)));
  await check('a sales rep CANNOT read agreed pay', 'deny', getDoc(sj(alice)));
  await check('a viewer CANNOT read agreed pay', 'deny', getDoc(sj(vic)));
  await check('a viewer whose uid is the company id CANNOT read agreed pay', 'deny', getDoc(sj(viewerOwner, 'l7', 'co-v')));
  await check('another tenant CANNOT read agreed pay', 'deny', getDoc(sj(bobCA)));
  await check('anonymous CANNOT read agreed pay', 'deny', getDoc(sj(anon)));
  await check('a token with a companyId but no role CANNOT read agreed pay', 'deny', getDoc(sj(noRole)));

  // -- shape
  await check('an unknown key is denied (no cost / price / margin rides along)', 'deny', setDoc(sj(owner, 's1'), good('co-a', { margin: 12 })));
  await check('control: the same doc without the extra key', 'allow', setDoc(sj(owner, 's1'), good('co-a')));
  await check('an unknown pay basis is denied', 'deny', setDoc(sj(owner, 's2'), good('co-a', { basis: 'week' })));
  await check('control: each pay basis is allowed', 'allow', Promise.all(['sq', 'job', 'hour', 'day'].map((b, i) => setDoc(sj(owner, 's3' + i), good('co-a', { basis: b })))));
  await check('a fractional rateCents is denied (money is whole cents)', 'deny', setDoc(sj(owner, 's4'), good('co-a', { rateCents: 85.5 })));
  await check('a negative rateCents is denied', 'deny', setDoc(sj(owner, 's5'), good('co-a', { rateCents: -1 })));
  await check('a rateCents over the cap is denied', 'deny', setDoc(sj(owner, 's6'), good('co-a', { rateCents: 10000000 })));
  await check('control: rateCents at the cap', 'allow', setDoc(sj(owner, 's7'), good('co-a', { rateCents: 9999999 })));
  await check('an agreedCents over the cap is denied', 'deny', setDoc(sj(owner, 's8'), good('co-a', { agreedCents: 100000000 })));
  await check('control: agreedCents at the cap', 'allow', setDoc(sj(owner, 's9'), good('co-a', { agreedCents: 99999999 })));
  await check('a string agreedCents is denied', 'deny', setDoc(sj(owner, 's10'), good('co-a', { agreedCents: '2720' })));
  await check('a negative qty is denied', 'deny', setDoc(sj(owner, 's11'), good('co-a', { qty: -1 })));
  await check('control: a fractional qty (32.5 squares) is allowed', 'allow', setDoc(sj(owner, 's12'), good('co-a', { qty: 32.5 })));
  await check('noSubNeeded must be a boolean', 'deny', setDoc(sj(owner, 's13'), good('co-a', { noSubNeeded: 'yes' })));
  await check('control: noSubNeeded true with no sub or money is allowed', 'allow', setDoc(sj(owner, 's14'), { noSubNeeded: true, updatedAt: serverTimestamp(), updatedBy: 'co-a' }));
  await check('a note over 300 characters is denied', 'deny', setDoc(sj(owner, 's15'), good('co-a', { note: 'n'.repeat(301) })));
  await check('control: a note of exactly 300 characters', 'allow', setDoc(sj(owner, 's16'), good('co-a', { note: 'n'.repeat(300) })));
  await check('an SSN typed into the note is denied', 'deny', setDoc(sj(owner, 's17'), good('co-a', { note: 'ssn 123-45-6789' })));
  await check('control: a phone number in the note is fine', 'allow', setDoc(sj(owner, 's18'), good('co-a', { note: 'call 513-555-0100' })));
  await check('a null subId is allowed (job with no sub yet)', 'allow', setDoc(sj(owner, 's19'), good('co-a', { subId: null })));
  await check('an empty subId string is denied', 'deny', setDoc(sj(owner, 's20'), good('co-a', { subId: '' })));
  await check('updatedBy must be the writer', 'deny', setDoc(sj(carol, 's21'), good('someone-else')));
  await check('control: updatedBy is the writer', 'allow', setDoc(sj(carol, 's21'), good('carol')));
  await check('updatedAt is required', 'deny', setDoc(sj(owner, 's22'), { subId: 'sub1', updatedBy: 'co-a' }));
  await check('updatedAt must be a timestamp', 'deny', setDoc(sj(owner, 's23'), good('co-a', { updatedAt: 'today' })));
  await check('a lead id with a dot is denied', 'deny', setDoc(sj(owner, 'a.b'), good('co-a')));
  await check('a lead id of 129 characters is denied', 'deny', setDoc(sj(owner, 'x'.repeat(129)), good('co-a')));
  await check('control: a lead id of 128 characters', 'allow', setDoc(sj(owner, 'x'.repeat(128)), good('co-a')));

  // -- update and delete
  await check('a manager updates an existing agreed-pay doc', 'allow', setDoc(sj(mike, 'lead1'), good('mike', { agreedCents: 300000 })));
  await check('a viewer CANNOT update an existing doc', 'deny', setDoc(sj(vic, 'lead1'), good('vic', { agreedCents: 1 })));
  await check('a sales rep CANNOT delete', 'deny', deleteDoc(sj(alice, 'lead1')));
  await check('a viewer CANNOT delete', 'deny', deleteDoc(sj(vic, 'lead1')));
  await check('another tenant CANNOT delete', 'deny', deleteDoc(sj(bobCA, 'lead1')));
  await check('a manager deletes', 'allow', deleteDoc(sj(mike, 'lead1')));
  await check('a company_admin deletes', 'allow', deleteDoc(sj(carol, 'l2')));

  // -- crew days (2026-12-29, flag jobProfitStack): companies/{companyId}/crewDays/{id}, the same people as above.
  const cd = (db, id, co) => doc(db, 'companies/' + (co || 'co-a') + '/crewDays/' + id);
  const crewDay = (uid, over) => Object.assign({ leadId: 'lead1', date: '2026-12-20', name: 'Sam Lee crew', people: 3, half: false, createdAt: serverTimestamp(), createdBy: uid }, over || {});
  await check('crew day: the solo owner adds one', 'allow', setDoc(cd(owner, 'c1'), crewDay('co-a')));
  await check('crew day: a company_admin adds one', 'allow', setDoc(cd(carol, 'c2'), crewDay('carol')));
  await check('crew day: a manager adds a half day', 'allow', setDoc(cd(mike, 'c3'), crewDay('mike', { half: true })));
  await check('crew day: a sales rep CANNOT add one', 'deny', setDoc(cd(alice, 'c4'), crewDay('alice')));
  await check('crew day: a viewer CANNOT add one', 'deny', setDoc(cd(vic, 'c5'), crewDay('vic')));
  await check('crew day: a viewer whose uid IS the company id CANNOT add one', 'deny', setDoc(cd(viewerOwner, 'c6', 'co-v'), crewDay('co-v')));
  await check('crew day: a token with a companyId but no role CANNOT add one', 'deny', setDoc(cd(noRole, 'c7'), crewDay('norole')));
  await check('crew day: another tenant CANNOT add one', 'deny', setDoc(cd(bobCA, 'c8'), crewDay('bobca')));
  await check('crew day: anonymous CANNOT add one', 'deny', setDoc(cd(anon, 'c9'), crewDay('anon')));
  const { collection, query, where, getDocs } = require('firebase/firestore');
  const jobDays = (db) => getDocs(query(collection(db, 'companies/co-a/crewDays'), where('leadId', '==', 'lead1')));
  await check('crew day: the owner lists a job\'s days', 'allow', jobDays(owner));
  await check('crew day: a manager lists a job\'s days', 'allow', jobDays(mike));
  await check('crew day: a sales rep CANNOT list them', 'deny', jobDays(alice));
  await check('crew day: a viewer CANNOT list them', 'deny', jobDays(vic));
  await check('crew day: another tenant CANNOT list them', 'deny', jobDays(bobCA));
  await check('crew day: anonymous CANNOT list them', 'deny', jobDays(anon));
  for (const [what, over] of [['hours', { hours: 8 }], ['a pay amount', { payCents: 100 }], ['a location', { lat: 1 }], ['no people', { people: 0 }], ['31 people', { people: 31 }], ['half a person', { people: 1.5 }],
    ['a date with a time', { date: '2026-12-20T08:00' }], ['month 13', { date: '2026-13-01' }], ['an empty name', { name: '' }], ['a name of 81 characters', { name: 'n'.repeat(81) }], ['an SSN in the name', { name: 'Sam 123-45-6789' }],
    ['half as text', { half: 'yes' }], ['someone else as the writer', { createdBy: 'carol' }], ['a typed-in time', { createdAt: new Date(0) }], ['a lead id with a slash', { leadId: 'a/b' }]]) {
    await check('crew day: ' + what + ' is denied', 'deny', setDoc(cd(owner, 'x1'), crewDay('co-a', over)));
  }
  await check('crew day control: 30 people and an 80 character name', 'allow', setDoc(cd(owner, 'c10'), crewDay('co-a', { people: 30, name: 'n'.repeat(80) })));
  await check('crew day: an entry is not edited', 'deny', setDoc(cd(owner, 'c1'), crewDay('co-a', { people: 4 })));
  await check('crew day: a sales rep CANNOT remove one', 'deny', deleteDoc(cd(alice, 'c1')));
  await check('crew day: a viewer CANNOT remove one', 'deny', deleteDoc(cd(vic, 'c1')));
  await check('crew day: another tenant CANNOT remove one', 'deny', deleteDoc(cd(bobCA, 'c1')));
  await check('crew day: the owner removes one', 'allow', deleteDoc(cd(owner, 'c1')));
  await check('crew day: a manager removes one', 'allow', deleteDoc(cd(mike, 'c2')));

  // -- crew and pay (2026-12-31, flag jobCrewPay): companies/{companyId}/jobCrewPay and crewPeople. The owner's login only.
  const cp = (db, id, co) => doc(db, 'companies/' + (co || 'co-a') + '/jobCrewPay/' + id);
  const person = (db, id, co) => doc(db, 'companies/' + (co || 'co-a') + '/crewPeople/' + id);
  const line = (over) => Object.assign({ subId: 'sub1', name: 'Marco', basis: 'day', full: 1, half: 0, fullCents: 20000, halfCents: 0, qty: 0, rateCents: 0, adjKind: '', adjCents: 0, note: '', payCents: 20000 }, over || {});
  const pay = (uid, over) => Object.assign({ leadId: 'k1', jobId: null, planState: 'people', plan: [line()], didState: '', did: [], skips: 0, askOn: '', log: [], rev: 1, createdAt: serverTimestamp(), createdBy: uid, updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  const known = (uid, over) => Object.assign({ basis: 'day', fullCents: 20000, halfCents: 12000, rateCents: 0, label: 'crew', updatedAt: serverTimestamp(), updatedBy: uid }, over || {});
  await check('crew pay: the solo owner saves a plan', 'allow', setDoc(cp(owner, 'k1'), pay('co-a')));
  await check('crew pay: the solo owner saves how a person is paid', 'allow', setDoc(person(owner, 'sub1'), known('co-a')));
  // A company handed over: the owner's uid is on the company doc, not the company id.
  await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'companies/co-h'), { ownerId: 'hank' }));
  const hank = ctx('hank', { role: 'company_admin', companyId: 'co-h' }), helper = ctx('helper', { role: 'company_admin', companyId: 'co-h' });
  await check('crew pay: the owner named on the company saves one', 'allow', setDoc(cp(hank, 'k1', 'co-h'), pay('hank')));
  await check('crew pay: that company\'s other admin CANNOT read it', 'deny', getDoc(cp(helper, 'k1', 'co-h')));
  const crewLogin = ctx('co-c', { role: 'crew', crewCompanyId: 'co-a' });
  for (const [who, db, uid] of [['a company_admin', carol, 'carol'], ['a manager', mike, 'mike'], ['a sales rep', alice, 'alice'], ['a viewer', vic, 'vic'], ['a crew login', crewLogin, 'co-c'], ['another tenant\'s admin', bobCA, 'bobca'],
    ['another tenant\'s owner', bobOwner, 'co-b'], ['a login with no role', noRole, 'norole'], ['anonymous', anon, 'anon']]) {
    await check('crew pay: ' + who + ' CANNOT read a job\'s pay', 'deny', getDoc(cp(db, 'k1')));
    await check('crew pay: ' + who + ' CANNOT list it', 'deny', getDocs(query(collection(db, 'companies/co-a/jobCrewPay'), where('leadId', '==', 'k1'))));
    await check('crew pay: ' + who + ' CANNOT write it', 'deny', setDoc(cp(db, 'k2'), pay(uid, { leadId: 'k2' })));
    await check('crew pay: ' + who + ' CANNOT read how a person is paid', 'deny', getDoc(person(db, 'sub1')));
    await check('crew pay: ' + who + ' CANNOT write how a person is paid', 'deny', setDoc(person(db, 'sub2'), known(uid)));
  }
  await check('crew pay: a viewer whose uid IS the company id CANNOT write it', 'deny', setDoc(cp(viewerOwner, 'k1', 'co-v'), pay('co-v')));
  await check('crew pay: the owner reads it', 'allow', getDoc(cp(owner, 'k1')));
  await check('crew pay: the owner lists a customer\'s jobs', 'allow', getDocs(query(collection(owner, 'companies/co-a/jobCrewPay'), where('leadId', '==', 'k1'))));
  await check('crew pay: the owner lists the people', 'allow', getDocs(collection(owner, 'companies/co-a/crewPeople')));
  const first = await getDoc(cp(owner, 'k1')), kept = { createdAt: first.data().createdAt, createdBy: 'co-a' };
  const twelve = Array.from({ length: 12 }, (_, i) => line({ subId: 'sub' + i, note: 'Came back for the trim' }));
  await check('crew pay: the next save, a full list both ways', 'allow', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 2, plan: twelve, didState: 'people', did: twelve, log: [{ at: 1, by: 'co-a', what: 'x' }] }, kept))));
  await check('crew pay: a second phone saving over it (same rev) is denied', 'deny', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 2, log: [{ at: 1, by: 'co-a', what: 'x' }] }, kept))));
  await check('crew pay: a skipped rev is denied', 'deny', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 4, log: [{ at: 1, by: 'co-a', what: 'x' }] }, kept))));
  await check('crew pay: a save that drops the change log is denied', 'deny', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 3, log: [] }, kept))));
  await check('crew pay: a save that moves it to another customer is denied', 'deny', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 3, leadId: 'k9', log: [{ at: 1, by: 'co-a', what: 'x' }] }, kept))));
  await check('crew pay control: the same save with the log kept', 'allow', setDoc(cp(owner, 'k1'), pay('co-a', Object.assign({ rev: 3, log: [{ at: 1, by: 'co-a', what: 'x' }] }, kept))));
  await check('crew pay: nothing is deleted', 'deny', deleteDoc(cp(owner, 'k1')));
  await check('crew pay: a person is not deleted', 'deny', deleteDoc(person(owner, 'sub1')));
  await check('crew pay control: a customer\'s second job', 'allow', setDoc(cp(owner, 'k3__j2'), pay('co-a', { leadId: 'k3', jobId: 'j2' })));
  await check('crew pay control: just me, no crew', 'allow', setDoc(cp(owner, 'k4'), pay('co-a', { leadId: 'k4', planState: 'none', plan: [], didState: 'none' })));
  for (const [what, over] of [['an extra key', { margin: 1 }], ['a first save at rev 2', { rev: 2 }], ['13 people', { plan: twelve.concat(line({ subId: 'sub99' })) }], ['a plan with nobody in it', { plan: [] }], ['people on a "just me" job', { didState: 'none', did: [line()] }],
    ['a plan that is text', { plan: 'Marco' }], ['an unknown state', { planState: 'maybe' }], ['a customer id with a slash', { leadId: 'a/b' }],
    ['someone else as the writer', { updatedBy: 'carol' }], ['a typed-in time', { updatedAt: new Date(0) }], ['another job\'s id', { jobId: 'j2' }], ['a log over 80 long', { log: Array.from({ length: 81 }, () => 'x') }]]) {
    await check('crew pay: ' + what + ' is denied', 'deny', setDoc(cp(owner, 'k5'), pay('co-a', Object.assign({ leadId: 'k5' }, over))));
  }
  await check('crew pay control: the same save without a defect', 'allow', setDoc(cp(owner, 'k5'), pay('co-a', { leadId: 'k5' })));
  for (const [what, over] of [['an extra key', { ssn: 'x' }], ['an unknown label', { label: 'employee' }], ['a day rate in dollars and cents', { fullCents: 1.5 }]]) {
    await check('crew person: ' + what + ' is denied', 'deny', setDoc(person(owner, 'sub1'), known('co-a', over)));
  }

  // The screen saves the answer, every payment and each person's pay in ONE step: the biggest one has to fit the rules' limits.
  const { writeBatch } = require('firebase/firestore');
  const cost = (uid, co, i) => ({ userId: uid, companyId: co, createdBy: uid, leadId: 'k7', jobId: null, category: 'subcontractor', costType: 'direct', supplier: 'Marco', subId: 'sub' + i, amountCents: 20000, taxCents: 0,
    paymentMethod: 'other', paidFrom: 'business_debit_card', date: new Date(), note: 'x', proofPaths: ['receipts/' + uid + '/sub-proofs/1_0_check.jpg'], source: 'job_crew_pay', editLog: [], createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  const whole = (db, uid, co, rev, tag) => {
    const b = writeBatch(db);
    b.set(cp(db, 'k7', co), pay(uid, { leadId: 'k7', plan: twelve, didState: 'people', did: twelve, rev: rev }));
    twelve.forEach((l, i) => { b.set(doc(db, 'expenses/' + co + '-' + tag + '-' + i), cost(uid, co, i)); b.set(person(db, l.subId, co), known(uid)); });
    return b.commit();
  };
  await check('crew pay: twelve people, paid, in one save (solo owner)', 'allow', whole(owner, 'co-a', 'co-a', 1, 'one'));
  await check('crew pay: the same for an owner named on the company', 'allow', whole(hank, 'hank', 'co-h', 1, 'one'));
  await check('crew pay: a stale save is refused with its payments', 'deny', whole(owner, 'co-a', 'co-a', 1, 'two'));
  await env.withSecurityRulesDisabled(async (c) => {
    const at = async (id) => (await getDoc(doc(c.firestore(), 'expenses/' + id))).exists();
    results.push({ label: 'crew pay: the refused save added no payment, the good one did', ok: (await at('co-a-one-0')) && !(await at('co-a-two-0')), note: 'a payment is there without its answer' });
  });

  await env.cleanup();
  const failed = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ok   ' : '  FAIL ') + r.label + (r.ok ? '' : '  -> ' + r.note)));
  console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed');
  if (failed.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
