/**
 * Firestore rules - leads/{id}.confirmedSource (2026-10-19, flag leadSourceFixer).
 *
 * The owner's own answer to "where did this customer really come from". Only
 * the tenant owner may set or clear it: a platform admin, a company_admin of
 * the lead's company, or a solo operator who owns the lead. Managers, reps,
 * viewers, another tenant and anonymous cannot, although managers and reps can
 * otherwise edit leads (positive controls below). Values must be well-formed and
 * stamped with the caller and the server time. A create may not carry the fields.
 *
 * RUN (proxy env scrubbed, throwaway emulator):
 *   cd tests
 *   env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy \
 *     npx firebase-tools emulators:exec --only firestore --project nbd-csource-test \
 *     'node firestore-rules.confirmed-source.test.js'
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-csource-test';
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

// A lead saved from the lead form with an install booked (a time window) and a contract filed.
const booked = (owner) => ({ companyId: 'co-a', userId: owner, firstName: 'ZZ_QA', lastName: 'Lead', stage: 'install_scheduled', stageRole: 'job',
  source: 'Thumbtack', notes: '', address: '1 Test St', phone: '5555550100', email: 'zz@example.com', jobType: 'retail',
  contractFiledAt: '2026-12-01', permitFiledAt: '', aobFiledAt: '', warrantyCertFiledAt: '', cocFiledAt: '',
  scheduledDate: '2026-12-15', scheduledStart: '08:00', scheduledDurationMin: 480, scheduledEndDate: '2026-12-16' });
const ids = (p, n) => Array.from({ length: n }, (_, i) => p + (i + 1));
const BOOKED_SOLO = ids('BS', 14);        // the solo owner's own booked leads
const BOOKED_CAROL = ids('BC', 14);       // a company_admin's own booked leads
const BOOKED_REP = ids('BR', 14);         // a rep's booked leads, answered by the company_admin

async function run() {
  const env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8'),
      host: String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[0], port: Number(String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':')[1]) || 8080 },
  });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const solo = ctx('co-a', {});                                                 // solo owner: uid == companyId, no role
  const carol = ctx('carol', { role: 'company_admin', companyId: 'co-a' });
  const mike = ctx('mike', { role: 'manager', companyId: 'co-a' });
  const rep = ctx('rep1', { role: 'sales_rep', companyId: 'co-a' });
  const vera = ctx('vera', { role: 'viewer', companyId: 'co-a' });
  const nora = ctx('nora', { companyId: 'co-a' });                               // a member of the company with no role claim (not a solo owner)
  const eve = ctx('eve', { role: 'company_admin', companyId: 'co-b' });          // another tenant's admin
  const joe = ctx('joe', { role: 'admin' });
  const anon = env.unauthenticatedContext().firestore();
  const { setDoc, updateDoc, doc, getDoc, serverTimestamp } = require('firebase/firestore');
  const lead = (db, id) => doc(db, 'leads/' + id);
  const ans = (uid, over) => Object.assign({ confirmedSource: 'thumbtack_paid', confirmedSourceNote: null, confirmedSourceBy: uid, confirmedSourceAt: serverTimestamp() }, over || {});

  const base = { companyId: 'co-a', userId: 'co-a', firstName: 'ZZ_QA', lastName: 'Lead', stage: 'new', source: 'Thumbtack', notes: '' };
  const doneDoc = Object.assign({}, base, { confirmedSource: 'referral', confirmedSourceNote: null, confirmedSourceBy: 'co-a' });
  await env.withSecurityRulesDisabled(async (c) => {
    const f = c.firestore();
    for (const id of ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9']) await setDoc(doc(f, 'leads/' + id), base);
    await setDoc(doc(f, 'leads/L_rep'), Object.assign({}, base, { userId: 'rep1' }));
    await setDoc(doc(f, 'leads/L_nora'), Object.assign({}, base, { userId: 'nora' }));
    await setDoc(doc(f, 'leads/L_done'), doneDoc);
    await setDoc(doc(f, 'leads/L_clear'), doneDoc);
    await setDoc(doc(f, 'leads/L_legacy'), Object.assign({}, doneDoc, { confirmedSource: 'yelp' }));   // a stored Yelp answer (Yelp folded into Other 2026-12-12, back 2026-12-16)
    // 2026-12-10: booked leads, the shape the lead form saves once an install has a time window
    // (the five *FiledAt fields, the schedule keys). A bare seven-field lead leaves most of the
    // update rule's 1000-expression budget unused, so only a booked one shows what an answer costs.
    for (const [owner, pool] of [['co-a', BOOKED_SOLO], ['carol', BOOKED_CAROL], ['rep1', BOOKED_REP]]) {
      for (const id of pool) await setDoc(doc(f, 'leads/' + id), booked(owner));
    }
  });

  // positive controls: these writers CAN edit an ordinary field of the same lead
  await check('control: solo owner can edit notes', 'allow', updateDoc(lead(solo, 'L1'), { notes: 'a' }));
  await check('control: manager can edit notes', 'allow', updateDoc(lead(mike, 'L1'), { notes: 'b' }));
  await check('control: rep can edit notes on their own lead', 'allow', updateDoc(lead(rep, 'L_rep'), { notes: 'c' }));

  // who may write the answer
  await check('solo owner CAN confirm a source', 'allow', updateDoc(lead(solo, 'L2'), ans('co-a')));
  await check('company_admin of that company CAN confirm a source', 'allow', updateDoc(lead(carol, 'L3'), ans('carol', { confirmedSource: 'thumbtack_paid', confirmedSourceNote: 'came from a lead fee' })));
  await check('platform admin CAN confirm a source', 'allow', updateDoc(lead(joe, 'L4'), ans('joe', { confirmedSource: 'door_knock' })));
  await check('manager CANNOT confirm a source', 'deny', updateDoc(lead(mike, 'L5'), ans('mike')));
  await check('sales rep CANNOT confirm a source on their own lead', 'deny', updateDoc(lead(rep, 'L_rep'), ans('rep1')));
  await check('viewer CANNOT confirm a source', 'deny', updateDoc(lead(vera, 'L5'), ans('vera')));
  await check("another tenant's company_admin CANNOT confirm a source", 'deny', updateDoc(lead(eve, 'L5'), ans('eve')));
  await check('anonymous CANNOT confirm a source', 'deny', updateDoc(lead(anon, 'L5'), ans('x')));
  await check('manager CANNOT write only the note either', 'deny', updateDoc(lead(mike, 'L5'), { confirmedSourceNote: 'x' }));
  await check('rep CANNOT stamp confirmedSourceBy alone', 'deny', updateDoc(lead(rep, 'L_rep'), { confirmedSourceBy: 'rep1' }));
  // a member with no role claim whose companyId is not their own uid is not a solo owner (2026-12-10)
  await check('control: a member with no role claim CAN edit notes on their own lead', 'allow', updateDoc(lead(nora, 'L_nora'), { notes: 'g' }));
  await check('a member with no role claim CANNOT confirm a source on their own lead', 'deny', updateDoc(lead(nora, 'L_nora'), ans('nora')));

  // shape
  await check('owner CANNOT use a source outside the list', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'tiktok' })));
  // 2026-12-09: nine new sources and a referrer name (door-to-door and referral only).
  for (const k of ['angi_homeadvisor', 'meta_ads', 'nextdoor', 'google_lsa', 'google_business', 'yard_sign', 'storm_canvass', 'insurance_partner', 'direct_mail']) {
    await check('owner CAN confirm the new source ' + k, 'allow', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: k })));
  }
  await check('owner CAN save a referrer on a referral', 'allow', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'referral', confirmedSourceReferrer: 'Dana Whitfield' })));
  await check('owner CAN save a referrer on door-to-door', 'allow', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'door_knock', confirmedSourceReferrer: 'Pat' })));
  await check('owner CANNOT save a referrer against any other source', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'thumbtack_paid', confirmedSourceReferrer: 'Pat' })));
  await check('owner CANNOT save a referrer over 100 chars', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'referral', confirmedSourceReferrer: 'n'.repeat(101) })));
  await check('owner CANNOT save a non-string referrer', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'referral', confirmedSourceReferrer: 7 })));
  // a list or a map has a size() too, so the "is a string" test is what refuses them (2026-12-10)
  await check('owner CANNOT save a list as the referrer', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'referral', confirmedSourceReferrer: ['Pat'] })));
  await check('owner CANNOT save a map as the referrer', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 'referral', confirmedSourceReferrer: { name: 'Pat' } })));
  // (L6 still holds the referrer saved above, which a thumbtack_paid answer would trip on its own, so this one sends the referrer as null)
  await check('owner CANNOT save a list as the note', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSourceNote: ['x'], confirmedSourceReferrer: null })));
  await check('control: the same answer with a text note is accepted', 'allow', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSourceNote: 'x', confirmedSourceReferrer: null })));
  await check('a rep CANNOT write the referrer alone', 'deny', updateDoc(lead(rep, 'L_rep'), { confirmedSourceReferrer: 'Pat' }));
  await check('owner CANNOT use a non-string source', 'deny', updateDoc(lead(solo, 'L6'), ans('co-a', { confirmedSource: 7 })));
  await check('owner CANNOT write a note over 300 chars', 'deny', updateDoc(lead(solo, 'L7'), ans('co-a', { confirmedSourceNote: 'n'.repeat(301) })));
  await check('owner CAN write a note of exactly 300 chars', 'allow', updateDoc(lead(solo, 'L7'), ans('co-a', { confirmedSourceNote: 'n'.repeat(300) })));
  await check('owner CANNOT credit the answer to someone else', 'deny', updateDoc(lead(solo, 'L8'), ans('carol')));
  await check('owner CANNOT backdate confirmedSourceAt', 'deny', updateDoc(lead(solo, 'L9'), ans('co-a', { confirmedSourceAt: new Date('2020-01-01') })));
  await check('owner CANNOT omit the stamp', 'deny', updateDoc(lead(solo, 'L9'), { confirmedSource: 'thumbtack_paid' }));
  await check('owner CAN clear an answer (null) with a fresh stamp', 'allow', updateDoc(lead(solo, 'L_clear'), ans('co-a', { confirmedSource: null })));

  // an existing answer is protected from the other writers
  await check('manager CANNOT change an existing answer', 'deny', updateDoc(lead(mike, 'L_done'), ans('mike', { confirmedSource: 'thumbtack_paid' })));
  await check('manager CANNOT clear an existing answer', 'deny', updateDoc(lead(mike, 'L_done'), ans('mike', { confirmedSource: null })));
  await check('manager CAN save the lead with the answer fields unchanged', 'allow', updateDoc(lead(mike, 'L_done'), { notes: 'd', confirmedSource: 'referral', confirmedSourceNote: null, confirmedSourceBy: 'co-a' }));

  // create
  const fresh = (uid) => Object.assign({}, base, { userId: uid, meter: 'manual' });   // a client-created lead is metered (leadMeterOk)
  await check('control: solo owner CAN create an ordinary lead', 'allow', setDoc(lead(solo, 'N1'), fresh('co-a')));
  await check('solo owner CANNOT create a lead that already carries a confirmedSource', 'deny', setDoc(lead(solo, 'N2'), Object.assign(fresh('co-a'), ans('co-a'))));
  await check('control: rep CAN create an ordinary lead', 'allow', setDoc(lead(rep, 'N3'), fresh('rep1')));
  await check('rep CANNOT create a lead carrying confirmedSource', 'deny', setDoc(lead(rep, 'N4'), Object.assign(fresh('rep1'), ans('rep1'))));

  // ── 2026-12-10: booked leads, all the sources, whole-string matching ──────────────
  // The leads update rule is a long chain and Firestore stops a request at 1000 evaluated
  // expressions, so a rule that is right on a bare lead can still refuse a booked one. These
  // run every answer the app can send on a booked lead (not a bare one), for the three writers
  // allowed to answer. Every denial below has a paired allow on the same kind of lead, so a
  // denial here is the guard, not the budget.
  // What the app sends: five keys, the referrer null unless the source takes one (answerPatch).
  const five = (uid, over) => Object.assign({ confirmedSource: 'thumbtack_paid', confirmedSourceNote: null, confirmedSourceReferrer: null, confirmedSourceBy: uid, confirmedSourceAt: serverTimestamp() }, over || {});
  const WRITERS = [
    ['solo owner', solo, 'co-a', BOOKED_SOLO],
    ['company_admin on their own lead', carol, 'carol', BOOKED_CAROL],
    ['company_admin on a rep\'s lead', carol, 'carol', BOOKED_REP],
  ];
  for (const [who, db, uid, pool] of WRITERS) {
    const L = (n) => lead(db, pool[n]);
    await check('booked lead: ' + who + ' CAN confirm a source', 'allow', updateDoc(L(0), five(uid)));
    await check('booked lead: ' + who + ' CAN confirm a source with a note', 'allow', updateDoc(L(1), five(uid, { confirmedSource: 'thumbtack_paid', confirmedSourceNote: 'came from a lead fee' })));
    await check('booked lead: ' + who + ' CAN save a referral with the referrer', 'allow', updateDoc(L(2), five(uid, { confirmedSource: 'referral', confirmedSourceReferrer: 'Dana Whitfield' })));
    await check('booked lead: ' + who + ' CAN save a door knock with a referrer, a 300 char note and a 100 char referrer', 'allow', updateDoc(L(3), five(uid, { confirmedSource: 'door_knock', confirmedSourceNote: 'n'.repeat(300), confirmedSourceReferrer: 'r'.repeat(100) })));
    await check('booked lead: ' + who + ' CAN use a new source (direct_mail)', 'allow', updateDoc(L(4), five(uid, { confirmedSource: 'direct_mail' })));
    await check('booked lead: ' + who + ' CAN send the Catch-up answer (four keys, note null, updatedAt)', 'allow', updateDoc(L(5), { confirmedSource: 'google', confirmedSourceNote: null, confirmedSourceBy: uid, confirmedSourceAt: serverTimestamp(), updatedAt: serverTimestamp() }));
    await check('booked lead: ' + who + ' CAN answer, then clear the answer', 'allow', (async () => {
      await updateDoc(L(6), five(uid, { confirmedSource: 'nextdoor' }));
      await updateDoc(L(6), five(uid, { confirmedSource: null }));
    })());
    // the guards still hold on a booked lead (each has an allowed twin above)
    await check('booked lead: ' + who + ' CANNOT use a source outside the list', 'deny', updateDoc(L(7), five(uid, { confirmedSource: 'tiktok' })));
    await check('booked lead: ' + who + ' CANNOT put a referrer on another source', 'deny', updateDoc(L(8), five(uid, { confirmedSource: 'thumbtack_paid', confirmedSourceReferrer: 'Pat' })));
    await check('booked lead: ' + who + ' CANNOT put a referrer with no source', 'deny', updateDoc(L(8), five(uid, { confirmedSource: null, confirmedSourceReferrer: 'Pat' })));
    await check('booked lead: ' + who + ' CANNOT save a referrer over 100 chars', 'deny', updateDoc(L(9), five(uid, { confirmedSource: 'referral', confirmedSourceReferrer: 'r'.repeat(101) })));
    await check('booked lead: ' + who + ' CANNOT save a note over 300 chars', 'deny', updateDoc(L(9), five(uid, { confirmedSourceNote: 'n'.repeat(301) })));
    await check('booked lead: ' + who + ' CANNOT credit the answer to someone else', 'deny', updateDoc(L(10), five(uid === 'carol' ? 'co-a' : 'carol')));
    await check('booked lead: ' + who + ' CANNOT backdate the answer', 'deny', updateDoc(L(10), five(uid, { confirmedSourceAt: new Date('2020-01-01') })));
    await check('booked lead: ' + who + ' CANNOT answer with no stamp', 'deny', updateDoc(L(11), { confirmedSource: 'thumbtack_paid', confirmedSourceNote: null, confirmedSourceReferrer: null }));
  }
  await check('booked lead: a manager CAN still edit notes (control)', 'allow', updateDoc(lead(mike, BOOKED_REP[12]), { notes: 'e' }));
  await check('booked lead: a manager CANNOT confirm a source', 'deny', updateDoc(lead(mike, BOOKED_REP[12]), five('mike')));
  await check('booked lead: a rep CAN still edit notes on their own lead (control)', 'allow', updateDoc(lead(rep, BOOKED_REP[13]), { notes: 'f' }));
  await check('booked lead: a rep CANNOT confirm a source on their own lead', 'deny', updateDoc(lead(rep, BOOKED_REP[13]), five('rep1')));
  await check('booked lead: a manager CANNOT write the referrer alone', 'deny', updateDoc(lead(mike, BOOKED_REP[12]), { confirmedSourceReferrer: 'Pat' }));

  // every one of the eighteen sources is accepted, one at a time, on the same lead
  // (2026-12-16: Yelp is back in the list; see the Yelp block below)
  const EIGHTEEN = ['yelp', 'thumbtack_paid', 'thumbtack_direct', 'referral', 'repeat', 'door_knock', 'google', 'manufacturer_locator',
    'angi_homeadvisor', 'meta_ads', 'nextdoor', 'google_lsa', 'google_business', 'yard_sign', 'storm_canvass', 'insurance_partner', 'direct_mail', 'other'];
  for (const k of EIGHTEEN) await check('all eighteen: owner CAN confirm ' + k, 'allow', updateDoc(lead(solo, 'L6'), five('co-a', { confirmedSource: k })));
  // ...and only those: the list is matched as a whole string, so near misses are refused
  const NEAR = ['Yelp', 'yelp ', 'yelpx', 'referral2', 'xreferral', 'referral|other', 'referral ', ' referral', 'referral\n', '\nreferral', 'REFERRAL', 'Referral', '', 'google_lsa2', 'other\n', 'door-knock', 'referral.*', '.*', '^referral$', '(referral)', 're'];
  for (const k of NEAR) await check('whole-string match: owner CANNOT use ' + JSON.stringify(k), 'deny', updateDoc(lead(solo, 'L6'), five('co-a', { confirmedSource: k })));
  await check('whole-string match: the same lead still takes a real source afterwards (control)', 'allow', updateDoc(lead(solo, 'L6'), five('co-a', { confirmedSource: 'thumbtack_paid' })));

  // 2026-12-16: Yelp is a source again (Joe). A new 'yelp' answer is accepted (2026-12-12 to
  // 2026-12-16 it was refused, #3461); a lead that holds one saves as before, and only the
  // owner / company_admin may write it.
  await check('yelp: owner CAN confirm yelp', 'allow', updateDoc(lead(solo, 'L6'), five('co-a', { confirmedSource: 'yelp' })));
  await check('yelp: company_admin CAN confirm yelp on a booked lead', 'allow', updateDoc(lead(carol, BOOKED_CAROL[12]), five('carol', { confirmedSource: 'yelp' })));
  await check('yelp: a manager CANNOT confirm yelp', 'deny', updateDoc(lead(mike, BOOKED_REP[12]), five('mike', { confirmedSource: 'yelp' })));
  await check('yelp: yelp takes no referrer', 'deny', updateDoc(lead(solo, 'L6'), five('co-a', { confirmedSource: 'yelp', confirmedSourceReferrer: 'Pat' })));
  await check('stored yelp: manager CAN still edit notes on a lead that holds yelp', 'allow', updateDoc(lead(mike, 'L_legacy'), { notes: 'kept' }));
  await check('stored yelp: owner CAN save the lead with the answer unchanged', 'allow', updateDoc(lead(solo, 'L_legacy'), { notes: 'kept2', confirmedSource: 'yelp', confirmedSourceNote: null, confirmedSourceBy: 'co-a' }));
  await check('stored yelp: owner CAN re-answer it as other', 'allow', updateDoc(lead(solo, 'L_legacy'), five('co-a', { confirmedSource: 'other' })));

  // a create may not carry the referrer either, on its own or with an answer
  await check('control: solo owner CAN create a plain lead (the referrer checks below build on it)', 'allow', setDoc(lead(solo, 'N5'), fresh('co-a')));
  await check('solo owner CANNOT create a lead that carries only a confirmedSourceReferrer', 'deny', setDoc(lead(solo, 'N6'), Object.assign(fresh('co-a'), { confirmedSourceReferrer: 'Pat' })));
  await check('company_admin CANNOT create a lead that carries only a confirmedSourceReferrer', 'deny', setDoc(lead(carol, 'N7'), Object.assign(fresh('carol'), { confirmedSourceReferrer: 'Pat' })));
  await check('rep CANNOT create a lead that carries only a confirmedSourceReferrer', 'deny', setDoc(lead(rep, 'N8'), Object.assign(fresh('rep1'), { confirmedSourceReferrer: 'Pat' })));

  // the denied writes changed nothing
  await env.withSecurityRulesDisabled(async (c) => {
    const s = await getDoc(doc(c.firestore(), 'leads/L5'));
    results.push({ label: 'L5 (every write denied) still has no confirmedSource', ok: s.exists() && s.data().confirmedSource === undefined, note: JSON.stringify(s.data()) });
    const d = await getDoc(doc(c.firestore(), 'leads/L_done'));
    results.push({ label: 'L_done still has its original answer', ok: d.data().confirmedSource === 'referral', note: JSON.stringify(d.data()) });
  });

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : '  >>> ' + r.note)));
  console.log('\nconfirmedSource rules: ' + (results.length - bad.length) + '/' + results.length + ' passed');
  if (bad.length) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });
