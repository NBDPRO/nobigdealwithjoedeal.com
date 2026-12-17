/**
 * Firestore rules: who may change an estimate (2026-12-10).
 *
 * The owner's decision (chosen from multiple choice, 2026-12-10): "Owner and
 * managers can": the company owner (company_admin) and managers can edit,
 * assign, archive and send ANY estimate in their company. Reps still change
 * only their own. Before this the /estimates update rule let ONLY the creator
 * (or a platform admin) write, so an owner or manager opening a rep's estimate
 * got "Missing or insufficient permissions" on Save, Assign and Archive.
 *
 * The rule now is: the creator (not a viewer) as before, OR a company_admin /
 * manager whose companyId claim equals the estimate's companyId (set,
 * non-empty), OR a platform admin as before. The same frozen fields apply to
 * every writer (userId, companyId, createdBy, createdAt and the view / signed
 * price stamps), so a manager's edit never takes ownership of the estimate. A
 * staff writer who changes leadId may point it only at a customer of the
 * estimate's own company (the leads rule's customerId check, applied to this
 * field). The signing state the server mirrors onto an estimate (signatureStatus,
 * signatureProvider, signatureEnvelopeId, signatureUpdatedAt, signedAt) is
 * read-only for staff; the creator's branch is unchanged. Archive is a soft
 * delete (an update), so the hard-delete clause did not need to change and
 * stays creator-only.
 *
 * Also checks the cost: a fully populated estimate update, with the lead read
 * a re-assign makes, must leave room under the 1000-expression limit.
 *
 * RUN (throwaway emulator):
 *   cd tests
 *   firebase emulators:exec --only firestore --project nbd-estteam-test \
 *     'node firestore-rules.estimate-team-access-2026-12-10.test.js'
 * RULES_PATH=<file> points it at another rules file.
 *
 * Every deny is paired with an allow of the same request by an allowed writer,
 * or of the same writer with the defect removed (a positive control).
 */
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = process.env.RULES_TEST_PROJECT_ID || 'nbd-estteam-test';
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
function verdict(label, ok, note) { results.push({ label, ok: !!ok, note: ok ? '' : note }); }

// The rules text with `&& !('zq' in [<n> items])` appended to the estimates
// update condition. The filler costs exactly 4 + n expressions, so the largest n
// that still lets a write through is the room the rule leaves under the 1000
// limit (tests/lead rules cost work, 2026-12-10, calibrated the same way).
function withEstimateUpdateFiller(rulesText, n) {
  const m = rulesText.indexOf('match /estimates/{estimateId} {');
  if (m < 0) throw new Error('no estimates match block');
  const a = rulesText.indexOf('allow update', m);
  const start = rulesText.indexOf('if', a) + 2;
  let i = start;
  let depth = 0;
  for (; i < rulesText.length; i++) {
    const c = rulesText[i];
    if (rulesText.startsWith('//', i)) { i = rulesText.indexOf('\n', i); continue; }
    if (c === "'" || c === '"') { i = rulesText.indexOf(c, i + 1); continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ';' && depth === 0) break;
  }
  const items = new Array(n).fill("'b'").join(',');
  // wrap the whole condition: `&&` binds tighter than `||`, so an unwrapped filler would attach to the last branch only
  return rulesText.slice(0, start) + ' (' + rulesText.slice(start, i) + ")\n        && !('zq' in [" + items + '])' + rulesText.slice(i);
}

async function run() {
  const host = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080');
  const rulesText = fs.readFileSync(process.env.RULES_PATH || path.resolve(__dirname, '../firestore.rules'), 'utf8');
  const emu = { host: host.split(':')[0], port: Number(host.split(':')[1]) || 8080 };
  const env = await initializeTestEnvironment({ projectId: PROJECT_ID, firestore: Object.assign({ rules: rulesText }, emu) });
  const ctx = (uid, claims) => env.authenticatedContext(uid, claims).firestore();
  const alice = ctx('alice', { role: 'sales_rep', companyId: 'co-a' });
  const rep2 = ctx('rick', { role: 'sales_rep', companyId: 'co-a' });
  const coAdmin = ctx('carol', { role: 'company_admin', companyId: 'co-a' });
  const mgr = ctx('eve', { role: 'manager', companyId: 'co-a' });
  const vic = ctx('vic', { role: 'viewer', companyId: 'co-a' });
  const solo = ctx('solo', {});
  const solo2 = ctx('solo2', { companyId: 'solo2' });
  const otherAdmin = ctx('bob', { role: 'company_admin', companyId: 'co-b' });
  const otherMgr = ctx('mo', { role: 'manager', companyId: 'co-b' });
  const ray = ctx('ray', { role: 'sales_rep', companyId: 'co-b' });
  const noRole = ctx('nora', { companyId: 'co-a' });          // a company claim but no role claim
  const noCompanyMgr = ctx('nocm', { role: 'manager' });       // a manager role but no company claim
  const emptyCompanyMgr = ctx('emcm', { role: 'manager', companyId: '' });
  const platform = ctx('root', { role: 'admin' });
  const numberClaimMgr = ctx('numm', { role: 'manager', companyId: 5 });   // a non-string company claim
  const anonMgr = env.authenticatedContext('anonm', { role: 'manager', companyId: 'co-a', firebase: { sign_in_provider: 'anonymous' } }).firestore();
  const customMgr = env.authenticatedContext('custm', { role: 'manager', companyId: 'co-a', firebase: { sign_in_provider: 'custom' } }).firestore();
  const LONG128 = 'L'.repeat(128), LONG129 = 'L'.repeat(129);
  const { setDoc, updateDoc, deleteDoc, getDoc, doc, serverTimestamp } = require('firebase/firestore');

  const E = (db, id) => doc(db, 'estimates/' + id);
  const seeded = {};
  const base = (userId, companyId, extra) => {
    const d = Object.assign({
      userId, createdBy: userId, createdAt: new Date('2026-11-01'), name: 'Oak St roof', builder: 'v2',
      addr: '1 Oak St', owner: 'Pat Home', leadId: null, grandTotal: 12000,
    }, extra || {});
    if (companyId !== undefined) d.companyId = companyId;
    return d;
  };
  let n = 0;
  async function mk(userId, companyId, extra) {
    const id = 'e' + (++n);
    await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'estimates/' + id), base(userId, companyId, extra)); });
    seeded[id] = true;
    return id;
  }
  // customers (leads) the assign tests point at
  await env.withSecurityRulesDisabled(async (c) => {
    const d = c.firestore();
    await setDoc(doc(d, 'leads/leadA1'), { userId: 'alice', companyId: 'co-a', firstName: 'Pat', lastName: 'Home' });
    await setDoc(doc(d, 'leads/leadA2'), { userId: 'rick', companyId: 'co-a', firstName: 'Sam', lastName: 'Roe' });
    await setDoc(doc(d, 'leads/leadB1'), { userId: 'ray', companyId: 'co-b', firstName: 'Ann', lastName: 'Lee' });
    await setDoc(doc(d, 'leads/leadLegacy'), { userId: 'eve', firstName: 'Old', lastName: 'Record' });
    await setDoc(doc(d, 'leads/leadA1/notes/n1'), { companyId: 'co-a', userId: 'alice', text: 'a note whose companyId matches' });
    await setDoc(doc(d, 'leads/leadSolo'), { userId: 'solo', companyId: 'solo', firstName: 'Solo', lastName: 'Cust' });
    await setDoc(doc(d, 'leads/' + LONG128), { userId: 'alice', companyId: 'co-a', firstName: 'Long', lastName: 'Id' });
    await setDoc(doc(d, 'leads/' + LONG129), { userId: 'alice', companyId: 'co-a', firstName: 'Longer', lastName: 'Id' });
  });

  const edit = (extra) => Object.assign({ name: 'Renamed', grandTotal: 13500, rows: [{ code: 'RFG', total: 13500 }], updatedAt: serverTimestamp() }, extra || {});

  // -- who may EDIT (the owner's decision)
  console.log('who may edit');
  await check('positive control: the creator (a rep) edits their own estimate', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), edit()));
  await check('a company_admin edits a rep\'s estimate', 'allow', updateDoc(E(coAdmin, await mk('alice', 'co-a')), edit()));
  await check('a manager edits a rep\'s estimate', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), edit()));
  await check('a manager renames a rep\'s estimate (a one-field edit)', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), { name: 'Better name', updatedAt: serverTimestamp() }));
  await check('a manager marks a rep\'s estimate shared with the homeowner', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), { sharedWithHomeowner: true, sharedAt: serverTimestamp() }));
  await check('a company_admin edits a manager\'s estimate', 'allow', updateDoc(E(coAdmin, await mk('eve', 'co-a')), edit()));
  await check('a manager edits the company_admin\'s estimate', 'allow', updateDoc(E(mgr, await mk('carol', 'co-a')), edit()));
  await check('a manager edits an estimate a viewer made (the viewer cannot, staff can)', 'allow', updateDoc(E(mgr, await mk('vic', 'co-a')), edit()));
  await check('a rep cannot edit a teammate\'s estimate', 'deny', updateDoc(E(rep2, await mk('alice', 'co-a')), edit()));
  await check('a rep cannot edit a manager\'s estimate', 'deny', updateDoc(E(rep2, await mk('eve', 'co-a')), edit()));
  await check('a viewer cannot edit a rep\'s estimate', 'deny', updateDoc(E(vic, await mk('alice', 'co-a')), edit()));
  await check('a viewer cannot edit their own estimate (decision B, unchanged)', 'deny', updateDoc(E(vic, await mk('vic', 'co-a')), edit()));
  await check('another company\'s company_admin cannot edit a co-a estimate', 'deny', updateDoc(E(otherAdmin, await mk('alice', 'co-a')), edit()));
  await check('another company\'s manager cannot edit a co-a estimate', 'deny', updateDoc(E(otherMgr, await mk('alice', 'co-a')), edit()));
  await check('a co-a manager cannot edit a co-b estimate', 'deny', updateDoc(E(mgr, await mk('ray', 'co-b')), edit()));
  await check('a co-a company_admin cannot edit a co-b estimate', 'deny', updateDoc(E(coAdmin, await mk('ray', 'co-b')), edit()));
  await check('positive control: co-b\'s own manager edits a co-b estimate', 'allow', updateDoc(E(otherMgr, await mk('ray', 'co-b')), edit()));
  await check('a caller with a company claim but no role claim cannot edit a teammate\'s estimate', 'deny', updateDoc(E(noRole, await mk('alice', 'co-a')), edit()));
  await check('a manager with no company claim cannot edit a teammate\'s estimate', 'deny', updateDoc(E(noCompanyMgr, await mk('alice', 'co-a')), edit()));
  await check('a manager whose company claim is empty cannot edit an estimate whose companyId is empty', 'deny', updateDoc(E(emptyCompanyMgr, await mk('alice', '')), edit()));
  await check('a solo owner cannot edit a rep\'s estimate', 'deny', updateDoc(E(solo, await mk('alice', 'co-a')), edit()));
  await check('positive control: a solo owner edits their own estimate', 'allow', updateDoc(E(solo, await mk('solo', 'solo')), edit()));
  await check('positive control: a solo owner (companyId claim = own uid) edits their own estimate', 'allow', updateDoc(E(solo2, await mk('solo2', 'solo2')), edit()));
  await check('a solo owner (companyId claim = own uid) cannot edit a co-a estimate', 'deny', updateDoc(E(solo2, await mk('alice', 'co-a')), edit()));
  await check('positive control: a platform admin edits any estimate (as before)', 'allow', updateDoc(E(platform, await mk('alice', 'co-a')), edit()));

  // -- a legacy estimate (no companyId) stays creator-only
  console.log('legacy estimate with no companyId');
  await check('positive control: its creator edits it', 'allow', updateDoc(E(alice, await mk('alice', undefined)), edit()));
  await check('a manager cannot edit a legacy estimate with no companyId', 'deny', updateDoc(E(mgr, await mk('alice', undefined)), edit()));
  await check('a company_admin cannot edit a legacy estimate with no companyId', 'deny', updateDoc(E(coAdmin, await mk('alice', undefined)), edit()));
  await check('a manager cannot give a legacy estimate a companyId to claim it', 'deny', updateDoc(E(mgr, await mk('alice', undefined)), edit({ companyId: 'co-a' })));
  await check('a manager edits their own legacy estimate (creator branch)', 'allow', updateDoc(E(mgr, await mk('eve', undefined)), edit()));
  await check('positive control: a platform admin edits a legacy estimate (as before)', 'allow', updateDoc(E(platform, await mk('alice', undefined)), edit()));

  // -- frozen fields: the same list for every writer, so no edit takes ownership
  console.log('frozen fields');
  const frozen = {
    userId: 'eve', companyId: 'co-b', createdBy: 'eve', createdAt: new Date('2026-12-01'),
    viewedAt: new Date('2026-12-02'), viewCount: 99, lastViewedAt: new Date('2026-12-02'), lastViewedVia: 'link',
    signedPrice: { cents: 1, at: new Date('2026-12-02') },
  };
  for (const [k, v] of Object.entries(frozen)) {
    await check('a manager cannot change ' + k, 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), edit({ [k]: v })));
    await check('a company_admin cannot change ' + k, 'deny', updateDoc(E(coAdmin, await mk('alice', 'co-a')), edit({ [k]: v })));
  }
  await check('a manager cannot take ownership by writing userId = their own uid', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { userId: 'eve' }));
  await check('a manager cannot move an estimate to their own other company', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { companyId: 'co-b' }));
  await check('the creator still cannot change userId (unchanged)', 'deny', updateDoc(E(alice, await mk('alice', 'co-a')), { userId: 'rick' }));
  await check('the creator still cannot change companyId (unchanged)', 'deny', updateDoc(E(alice, await mk('alice', 'co-a')), { companyId: 'co-b' }));
  await check('positive control: writing the same userId and companyId back is not a change', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), edit({ userId: 'alice', companyId: 'co-a' })));

  // -- the signing state the SERVER mirrors onto the estimate (esign-io.js syncEstimate) is frozen for staff (review F5):
  //    no client writes these (_duplicateEstimate strips them), and a manager who could set signatureStatus: 'signed' or
  //    repoint signatureEnvelopeId would block a send ("already signed") or cut the real contract's status off the estimate.
  //    The creator branch is unchanged (it never froze them).
  console.log('server-mirrored signing state');
  const signing = {
    signatureStatus: 'signed', signatureProvider: 'forged', signatureEnvelopeId: 'env-forged',
    signatureUpdatedAt: new Date('2026-12-02'), signedAt: new Date('2026-12-02'),
  };
  for (const [k, v] of Object.entries(signing)) {
    await check('a manager cannot set ' + k + ' on a rep\'s estimate that has none', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), edit({ [k]: v })));
    await check('a company_admin cannot set ' + k + ' on a rep\'s estimate that has none', 'deny', updateDoc(E(coAdmin, await mk('alice', 'co-a')), edit({ [k]: v })));
    await check('a manager cannot change ' + k + ' once the server set it', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a', { [k]: k === 'signedAt' || k === 'signatureUpdatedAt' ? new Date('2026-11-20') : 'sent' })), edit({ [k]: v })));
    await check('a manager cannot remove ' + k, 'deny', updateDoc(E(mgr, await mk('alice', 'co-a', { [k]: k === 'signedAt' || k === 'signatureUpdatedAt' ? new Date('2026-11-20') : 'sent' })), edit({ [k]: null })));
    await check('the creator still writes ' + k + ' on their own estimate (unchanged: the creator branch never froze it)', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), edit({ [k]: v })));
  }
  const signedState = { signatureStatus: 'sent', signatureProvider: 'nbd-esign', signatureEnvelopeId: 'env-1', signatureUpdatedAt: new Date('2026-11-20') };
  await check('positive control: a manager edits a rep\'s estimate that carries the server\'s signing state (the fields are untouched)', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', signedState)), edit()));
  await check('positive control: a manager writes the same signing state back unchanged (a whole-document save)', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', signedState)), edit(signedState)));
  await check('positive control: a manager archives a rep\'s estimate that carries the signing state', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', signedState)), { deleted: true, deletedAt: serverTimestamp() }));
  await check('positive control: a platform admin changes the signing state (as before)', 'allow', updateDoc(E(platform, await mk('alice', 'co-a', signedState)), edit({ signatureStatus: 'signed' })));

  // -- the "Estimate sent" stamp (2026-12-15): after an EMAILED e-sign send the builder writes exactly these two keys so the
  //    customer page can say "Estimate sent" with the date and amount. The rules say nothing about them (no rules change),
  //    so they ride the same creator / staff-edit paths as any other field. They are display-only evidence: the server's
  //    signature envelope stays the authoritative send record. The sign-state keys stay frozen for staff even beside the stamp.
  console.log('estimate-sent stamp (signatureSentAt, signatureSentCents)');
  const stamp = (extra) => Object.assign({ signatureSentAt: serverTimestamp(), signatureSentCents: 1234500 }, extra || {});
  await check('the creator stamps their own estimate sent', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), stamp()));
  await check('the creator stamps it even after the server mirrored signatureStatus "sent" (the envelope exists before the stamp)', 'allow', updateDoc(E(alice, await mk('alice', 'co-a', signedState)), stamp()));
  await check('a manager stamps a rep\'s estimate sent', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), stamp()));
  await check('a manager stamps a rep\'s estimate that already carries the server\'s signing state', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', signedState)), stamp()));
  await check('a company_admin stamps a rep\'s estimate sent', 'allow', updateDoc(E(coAdmin, await mk('alice', 'co-a')), stamp()));
  await check('a solo owner stamps their own estimate sent', 'allow', updateDoc(E(solo, await mk('solo', 'solo')), stamp()));
  await check('a re-send restamps (the stamp is overwritten, not write-once)', 'allow', updateDoc(E(alice, await mk('alice', 'co-a', { signatureSentAt: new Date('2026-12-01'), signatureSentCents: 100 })), stamp()));
  await check('a rep cannot stamp a teammate\'s estimate', 'deny', updateDoc(E(rep2, await mk('alice', 'co-a')), stamp()));
  await check('a viewer cannot stamp a rep\'s estimate', 'deny', updateDoc(E(vic, await mk('alice', 'co-a')), stamp()));
  await check('another company\'s manager cannot stamp a co-a estimate', 'deny', updateDoc(E(otherMgr, await mk('alice', 'co-a')), stamp()));
  await check('a manager cannot stamp a legacy estimate with no companyId', 'deny', updateDoc(E(mgr, await mk('alice', undefined)), stamp()));
  await check('a manager cannot smuggle signatureStatus "signed" in beside the stamp', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), stamp({ signatureStatus: 'signed' })));
  await check('a manager cannot smuggle signedAt in beside the stamp', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), stamp({ signedAt: new Date('2026-12-02') })));
  await check('a manager cannot smuggle a new envelope id in beside the stamp', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a', signedState)), stamp({ signatureEnvelopeId: 'env-forged' })));

  // -- ASSIGN: a staff writer may point leadId only at a customer of the estimate's company
  console.log('assign (leadId)');
  await check('a manager assigns a rep\'s estimate to the rep\'s customer', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'leadA1', addr: '1 Oak St', owner: 'Pat Home', updatedAt: serverTimestamp() }));
  await check('a manager assigns a rep\'s estimate to another rep\'s customer in the company', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'leadA2' }));
  await check('a company_admin assigns a rep\'s estimate to a company customer', 'allow', updateDoc(E(coAdmin, await mk('alice', 'co-a')), { leadId: 'leadA2' }));
  await check('a manager re-assigns from one company customer to another', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', { leadId: 'leadA1' })), { leadId: 'leadA2' }));
  await check('a manager unassigns (leadId null)', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', { leadId: 'leadA1' })), { leadId: null }));
  await check('a manager cannot move an estimate onto another company\'s customer', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'leadB1' }));
  await check('a company_admin cannot move an estimate onto another company\'s customer', 'deny', updateDoc(E(coAdmin, await mk('alice', 'co-a')), { leadId: 'leadB1' }));
  await check('a manager cannot assign to a customer that does not exist', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'noSuchLead' }));
  await check('a manager cannot assign to a record with no companyId', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'leadLegacy' }));
  await check('a manager cannot pass a path (leadId reaching into a subcollection)', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'leadA1/notes/n1' }));
  await check('a manager cannot write a non-string leadId', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 123 }));
  await check('a manager cannot write an over-long leadId', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: 'x'.repeat(200) }));
  await check('a manager re-saving an estimate that already points off-company does not need the lead (leadId untouched)', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', { leadId: 'leadB1' })), edit()));
  await check('positive control: the same manager assigns it to a company customer', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', { leadId: 'leadB1' })), { leadId: 'leadA1' }));
  await check('positive control: the creator assigns their own estimate to their own customer', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), { leadId: 'leadA1' }));
  await check('positive control: a solo owner assigns their own estimate to their own customer', 'allow', updateDoc(E(solo, await mk('solo', 'solo')), { leadId: 'leadSolo' }));
  // The claim and identity conditions of estimateStaffEdit, each defended on its own (review F4).
  await check('a manager whose companyId claim is a NUMBER cannot edit an estimate whose companyId is the same number', 'deny', updateDoc(E(numberClaimMgr, await mk('alice', 5)), edit()));
  await check('positive control: that estimate is editable by its creator (the number is not what blocks it)', 'allow', updateDoc(E(alice, await mk('alice', 5)), edit()));
  await check('an anonymous-provider token that carries manager claims cannot edit a rep\'s estimate', 'deny', updateDoc(E(anonMgr, await mk('alice', 'co-a')), edit()));
  await check('an anonymous-provider token with manager claims cannot assign it either', 'deny', updateDoc(E(anonMgr, await mk('alice', 'co-a')), { leadId: 'leadA1' }));
  await check('positive control: the same claims on a normal (custom-provider) token edit it', 'allow', updateDoc(E(customMgr, await mk('alice', 'co-a')), edit()));
  // leadId length: 128 characters is the most a customer id may be; a longer id that EXISTS with a matching company is still refused.
  // (The path-shaped and non-string cases below are refused by the rules engine itself even without the rule's own filters, so
  // they are belt and braces: the checks above pass either way, and the size check is what these two pin.)
  await check('a manager assigns to a customer whose id is exactly 128 characters', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: LONG128 }));
  await check('a manager cannot assign to a customer whose id is 129 characters, even one that exists in the company', 'deny', updateDoc(E(mgr, await mk('alice', 'co-a')), { leadId: LONG129 }));
  // KNOWN GAP, unchanged by this change and kept on purpose: the creator branch has
  // never checked leadId. A creator can still point their own estimate at another
  // company's customer; nothing in this change widens or narrows that. The send
  // paths refuse it (sendEstimateEnvelope: "Not your customer"). Flip this the day
  // the creator branch gets the same tenant check.
  await check('KNOWN GAP (unchanged): the creator can point their own estimate at another company\'s customer', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), { leadId: 'leadB1' }));

  // -- ARCHIVE is a soft delete (an update), so it rides the same rule
  console.log('archive');
  const arch = () => ({ deleted: true, deletedAt: serverTimestamp() });
  await check('a manager archives a rep\'s estimate', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a')), arch()));
  await check('a company_admin archives a rep\'s estimate', 'allow', updateDoc(E(coAdmin, await mk('alice', 'co-a')), arch()));
  await check('a manager restores an archived estimate', 'allow', updateDoc(E(mgr, await mk('alice', 'co-a', { deleted: true })), { deleted: false, deletedAt: null }));
  await check('a rep cannot archive a teammate\'s estimate', 'deny', updateDoc(E(rep2, await mk('alice', 'co-a')), arch()));
  await check('a viewer cannot archive a rep\'s estimate', 'deny', updateDoc(E(vic, await mk('alice', 'co-a')), arch()));
  await check('another company\'s manager cannot archive a co-a estimate', 'deny', updateDoc(E(otherMgr, await mk('alice', 'co-a')), arch()));
  await check('a manager cannot archive a legacy estimate with no companyId', 'deny', updateDoc(E(mgr, await mk('alice', undefined)), arch()));
  await check('positive control: the creator archives their own estimate', 'allow', updateDoc(E(alice, await mk('alice', 'co-a')), arch()));

  // -- HARD DELETE is unchanged: creator only (archive is the way)
  console.log('hard delete (unchanged)');
  await check('a manager cannot hard-delete a rep\'s estimate', 'deny', deleteDoc(E(mgr, await mk('alice', 'co-a'))));
  await check('a company_admin cannot hard-delete a rep\'s estimate', 'deny', deleteDoc(E(coAdmin, await mk('alice', 'co-a'))));
  await check('a viewer cannot hard-delete their own estimate', 'deny', deleteDoc(E(vic, await mk('vic', 'co-a'))));
  await check('positive control: the creator hard-deletes their own estimate', 'allow', deleteDoc(E(alice, await mk('alice', 'co-a'))));
  await check('positive control: a platform admin hard-deletes an estimate (as before)', 'allow', deleteDoc(E(platform, await mk('alice', 'co-a'))));

  // -- READ is unchanged
  console.log('read (unchanged)');
  const readable = await mk('alice', 'co-a');
  const legacyRead = await mk('alice', undefined);
  await check('a manager reads a rep\'s estimate', 'allow', getDoc(E(mgr, readable)));
  await check('a company_admin reads a rep\'s estimate', 'allow', getDoc(E(coAdmin, readable)));
  await check('a viewer reads a rep\'s estimate', 'allow', getDoc(E(vic, readable)));
  await check('a rep cannot read a teammate\'s estimate', 'deny', getDoc(E(rep2, readable)));
  await check('another company\'s manager cannot read it', 'deny', getDoc(E(otherMgr, readable)));
  await check('a manager cannot read a legacy estimate with no companyId', 'deny', getDoc(E(mgr, legacyRead)));

  // -- CREATE is unchanged (a spoofed companyId is still refused)
  console.log('create (unchanged)');
  const fresh = (uid, companyId, extra) => Object.assign({ userId: uid, companyId, name: 'New', grandTotal: 1 }, extra || {});
  await check('positive control: a rep creates an estimate in their company', 'allow', setDoc(E(alice, 'c1'), fresh('alice', 'co-a')));
  await check('a rep cannot create with another company\'s companyId (spoof)', 'deny', setDoc(E(alice, 'c2'), fresh('alice', 'co-b')));
  await check('a manager cannot create with another company\'s companyId (spoof)', 'deny', setDoc(E(mgr, 'c3'), fresh('eve', 'co-b')));
  await check('a manager creates their own copy of a rep\'s estimate (Duplicate)', 'allow', setDoc(E(mgr, 'c4'), fresh('eve', 'co-a')));
  await check('a manager cannot create an estimate in a rep\'s name', 'deny', setDoc(E(mgr, 'c5'), fresh('alice', 'co-a')));
  await check('a viewer cannot create an estimate', 'deny', setDoc(E(vic, 'c6'), fresh('vic', 'co-a')));
  await check('a solo owner cannot create with another uid\'s companyId', 'deny', setDoc(E(solo, 'c7'), fresh('solo', 'solo-x')));
  await check('positive control: a solo owner creates with their own uid as companyId', 'allow', setDoc(E(solo, 'c8'), fresh('solo', 'solo')));
  await check('signedPrice cannot be sent on create', 'deny', setDoc(E(alice, 'c9'), fresh('alice', 'co-a', { signedPrice: { cents: 1 } })));

  // -- cost: a fully populated estimate, the worst writer (a staff re-assign: lead read + frozen check)
  console.log('expression cost');
  const rows = Array.from({ length: 60 }, (_, i) => ({ code: 'R' + i, desc: 'Line ' + i, qty: '1', rate: '$1', total: i, retailTotal: i, materialTotal: i, laborTotal: i }));
  const full = { name: 'Full', builder: 'v2', estimateVersion: 'v2', tier: 'better', rows, tierRows: { v: 1, tiers: { good: rows, better: rows, best: rows } }, upgrades: rows.slice(0, 10), claim: { carrier: 'Acme', deductible: 1000 }, depositPlan: { depositCents: 100 }, internal: { margin: 0.3 }, signatureStatus: 'sent', signatureEnvelopeId: 'env-1' };
  for (let i = 0; i < 120; i++) full['field' + i] = 'value ' + i;
  const cost = async (label, who, patch, makeId) => {
    const FILL_OK = 500;     // the rule must leave at least this many expressions of room
    const FILL_PROOF = 990;  // proof the filler measures: this much must hit the limit
    const run1 = async (n) => {
      const e2 = await initializeTestEnvironment({ projectId: PROJECT_ID + '-cost', firestore: Object.assign({ rules: withEstimateUpdateFiller(rulesText, n) }, emu) });
      try {
        await e2.clearFirestore();
        await e2.withSecurityRulesDisabled(async (c) => {
          const d = c.firestore();
          await setDoc(doc(d, 'leads/leadA1'), { userId: 'alice', companyId: 'co-a' });
          await setDoc(doc(d, 'leads/leadA2'), { userId: 'rick', companyId: 'co-a' });
          await setDoc(doc(d, 'estimates/big'), Object.assign(base(makeId.uid, makeId.cid), { leadId: 'leadA1' }, full));
        });
        const cl = { alice: { role: 'sales_rep', companyId: 'co-a' }, eve: { role: 'manager', companyId: 'co-a' }, carol: { role: 'company_admin', companyId: 'co-a' } }[who];
        await updateDoc(doc(e2.authenticatedContext(who, cl).firestore(), 'estimates/big'), patch);
        return 'ok';
      } catch (e) { return /maximum of 1000 expressions/.test(String((e && e.message) || e)) ? 'limit' : 'denied: ' + String((e && e.message) || e).slice(0, 120); }
      finally { await e2.cleanup(); }
    };
    const a = await run1(FILL_OK);
    verdict(label + ': still allowed with ' + FILL_OK + ' extra expressions (room to spare)', a === 'ok', a);
    const b = await run1(FILL_PROOF);
    verdict(label + ': hits the limit with ' + FILL_PROOF + ' extra (the filler really counts)', b === 'limit', b);
  };
  await cost('creator edit of a fully populated estimate', 'alice', { name: 'x', grandTotal: 99, updatedAt: serverTimestamp() }, { uid: 'alice', cid: 'co-a' });
  await cost('manager edit of a fully populated estimate', 'eve', { name: 'x', grandTotal: 99, updatedAt: serverTimestamp() }, { uid: 'alice', cid: 'co-a' });
  await cost('company_admin edit of a fully populated estimate', 'carol', { name: 'x', grandTotal: 99, updatedAt: serverTimestamp() }, { uid: 'alice', cid: 'co-a' });
  await cost('manager re-assign of a fully populated estimate (reads the customer)', 'eve', { leadId: 'leadA2', addr: '2 Elm', owner: 'Sam', updatedAt: serverTimestamp() }, { uid: 'alice', cid: 'co-a' });

  await env.cleanup();
  const bad = results.filter((r) => !r.ok);
  results.forEach((r) => console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.label + (r.ok ? '' : ' — ' + r.note)));
  console.log('\n' + (results.length - bad.length) + ' passed, ' + bad.length + ' failed');
  process.exit(bad.length ? 1 : 0);
}

run().catch((e) => { console.error(e); process.exit(1); });
