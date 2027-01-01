/**
 * tests/esign-team-access-2026-12-10.test.js — who may send and manage an
 * estimate's e-sign envelope (owner's decision, 2026-12-10, "Owner and
 * managers can": the company owner and managers can edit, assign, archive and
 * SEND any estimate in their company; reps still act only on their own).
 *
 * Until now every e-sign handler compared the caller's uid to the estimate's /
 * customer's / envelope's owner, so a company_admin or manager got "Not your
 * estimate" on Send for signature even after the Firestore rule let them edit
 * it. The REAL handlers (functions/esign-envelope.js, esign-io.js) run here
 * against an in-memory Firestore + Storage, one world per call, and every
 * handler is driven by every role:
 *
 *   A. the pure helper (functions/portal-authz.js, re-exported by esign-logic)
 *      and the portal-minting rule it must NOT widen
 *   B. sendEstimateEnvelope x role, with the estimate AND the customer each
 *      judged on their own, legacy records, solo owners
 *   C. what a manager's send records (sender, company) and what it leaves alone
 *      (the estimate keeps its owner), the rate limits, and every refusal that
 *      must be unchanged for a manager (Kentucky, signer email, price, signed)
 *   D. one live contract per estimate across senders (supersede)
 *   E. createEsignEnvelope x role
 *   F. saveEsignFields / getEsignEnvelopeForOwner / sendEsignEnvelope /
 *      voidEsignEnvelope x role
 *   G. a manager-sent estimate contract is signed by the homeowner end to end
 *   H. the three per-person pre-send check flags bind a manager as they bind the
 *      rep who owns the record (the check follows the sender OR the owner)
 *
 * Pure Node (pdf-lib from functions/node_modules). No emulator, no network.
 * Run: node tests/esign-team-access-2026-12-10.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
module.paths.unshift(path.join(FN, 'node_modules'));
const kit = require('./lib/doc-evidence-kit');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
async function call(fn, request) {
  try { return { value: await fn(request), error: null }; } catch (e) { return { value: null, error: e }; }
}

const PA = require(path.join(FN, 'portal-authz.js'));
const ESL = require(path.join(FN, 'esign-logic.js'));
const SHARED = require(path.join(FN, 'shared.js'));

const CO_A = 'co-a', CO_B = 'co-b';
// Everyone who might call a handler. `token` is the Firebase Auth token the callable sees.
const WHO = {
  alice: { uid: 'alice', token: { role: 'sales_rep', companyId: CO_A } },     // the rep who made the estimate
  carol: { uid: 'carol', token: { role: 'company_admin', companyId: CO_A } }, // the company owner
  eve: { uid: 'eve', token: { role: 'manager', companyId: CO_A } },
  rick: { uid: 'rick', token: { role: 'sales_rep', companyId: CO_A } },       // a teammate rep
  vic: { uid: 'vic', token: { role: 'viewer', companyId: CO_A } },
  bob: { uid: 'bob', token: { role: 'company_admin', companyId: CO_B } },     // another company's owner
  mo: { uid: 'mo', token: { role: 'manager', companyId: CO_B } },
  nocm: { uid: 'nocm', token: { role: 'manager' } },                          // a manager role with no company claim
  emcm: { uid: 'emcm', token: { role: 'manager', companyId: '' } },
  nora: { uid: 'nora', token: { companyId: CO_A } },                          // a company claim, no role claim
  root: { uid: 'root', token: { role: 'admin' } },                            // platform admin (not newly allowed here)
};
const auth = (w) => ({ auth: { uid: w.uid, token: Object.assign({}, w.token) } });
// Who may act on a co-a record that rep alice created.
const ALLOWED = { alice: true, carol: true, eve: true, rick: false, vic: false, bob: false, mo: false, nocm: false, emcm: false, nora: false, root: false };

// ─── the world ─────────────────────────────────────────────────────────
const OH_LEAD = { userId: 'alice', companyId: CO_A, firstName: 'Pat', lastName: 'Smith', address: '5 Vine St, Cincinnati, OH 45202', phone: '513-555-0101', email: 'pat@example.test', jobType: 'retail', altEmails: ['sam@example.test'] };
const ESTIMATE = {
  userId: 'alice', companyId: CO_A, leadId: 'LEAD1', mode: 'cash', grandTotal: 12345.67, total: 12345.67, number: 'E-1001',
  addr: '5 Vine St, Cincinnati, OH 45202', tier: 'better', materialMarkupPct: 0.35,
  rows: [
    { code: 'RFG-SHG', desc: 'Architectural shingles, installed', qty: '20.00 SQ', rate: '$450/SQ', total: 9000, retailTotal: 9000, materialTotal: 4111.11, laborTotal: 1999.99 },
    { code: 'RFG-DRIP', desc: 'Drip edge, aluminum', qty: '180 LF', rate: '$18.58/LF', total: 3345.67, retailTotal: 3345.67, materialTotal: 777.77, laborTotal: 555.55 },
  ],
  depositPlan: { totalCents: 1234567, depositCents: 617284, balanceCents: 617283, label: 'Due at signing', valueText: '$6,172.84', summary: 'Half at signing, the balance when the roof is done.', rows: [] },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
function seed(over) {
  const o = over || {};
  const m = {
    'leads/LEAD1': Object.assign(clone(OH_LEAD), o.lead || {}),
    'estimates/EST1': Object.assign(clone(ESTIMATE), o.est || {}),
    ['companyProfile/' + CO_A]: { brand: { legalName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } }, timezone: 'America/New_York' },
  };
  for (const k of Object.keys(o.drop || {})) {
    if (o.drop[k] === 'lead') delete m['leads/LEAD1'][k]; else delete m['estimates/EST1'][k];
  }
  return Object.assign(m, o.extra || {});
}
const REAL = ['./path-owner', './esign-stamp', './esign-logic', './doc-evidence', './estimate-esign-pdf', './ky-insurance-law', './customer-estimate-rows', './deposit-plan-view', './cancel-window', './cancel-notice-pdf', './job-spine-logic'];
function load(db, st) {
  const rate = []; const spine = [];
  const extra = {
    './shared': { callableRateLimit: async (_r, key, max, windowMs) => { rate.push([key, max, windowMs]); }, assertNotViewer: SHARED.assertNotViewer },
    './job-spine': { spineAfterEsign: async (_db, env, id) => { spine.push({ id, ownerUid: env.ownerUid, companyId: env.companyId, leadId: env.leadId }); return {}; } },
    './integrations/heartbeat': { onSchedule: (o, h) => h },
  };
  for (const id of REAL) extra[id] = require(path.join(FN, id.slice(2) + '.js'));
  const io = kit.loadHandler('esign-io.js', db, st, extra, []).fns;
  const L = kit.loadHandler('esign-envelope.js', db, st, Object.assign({ './esign-io': io }, extra), []);
  return { fns: L.fns, logs: L.logs, rate, spine };
}
async function estWorld(over) {
  const db = kit.makeDb(seed(over)); const st = kit.makeStorage();
  return Object.assign({ db, st }, load(db, st));
}
const SIGNERS = [{ name: 'Pat Smith', email: 'pat@example.test' }];
const sendReq = (who, data) => Object.assign({ data: Object.assign({ estimateId: 'EST1', signers: SIGNERS }, data || {}) }, auth(who));
const idOf = (r) => ((r && r.value) || {}).envelopeId;
const refused = (r, code, re) => !!(r.error && r.error.code === code && (!re || re.test(r.error.message)));

(async function main() {
  console.log('\nesign-team-access-2026-12-10 — who may send and manage an estimate\'s e-sign envelope\n');

  // ═══════════════════════════════════════════════════════════
  console.log('A. the helper, and the portal rule it must not widen');
  // ═══════════════════════════════════════════════════════════
  {
    const staff = PA.staffOfRecord;
    const has = typeof staff === 'function';
    ok('portal-authz.js exports staffOfRecord (the one definition)', has);
    ok('esign-logic.js re-exports the SAME function', has && ESL.staffOfRecord === staff);
    if (has) {
      const rec = { userId: 'alice', companyId: CO_A };
      ok('company_admin of the record\'s company is staff', staff({ role: 'company_admin', companyId: CO_A }, rec) === true);
      ok('manager of the record\'s company is staff', staff({ role: 'manager', companyId: CO_A }, rec) === true);
      ok('a rep is not staff (a rep acts only on their own, by the uid comparison)', staff({ role: 'sales_rep', companyId: CO_A }, rec) === false);
      ok('a viewer is not staff', staff({ role: 'viewer', companyId: CO_A }, rec) === false);
      ok('another company\'s company_admin / manager are not staff', staff({ role: 'company_admin', companyId: CO_B }, rec) === false && staff({ role: 'manager', companyId: CO_B }, rec) === false);
      ok('a platform admin is not staff here (unchanged: the server never admitted one)', staff({ role: 'admin' }, rec) === false);
      // ... also with a company claim that matches the record (a platform admin can carry one).
      ok('... not even a platform admin whose token carries the record\'s company', staff({ role: 'admin', companyId: CO_A }, rec) === false);
      ok('no role claim: refused', staff({ companyId: CO_A }, rec) === false);
      ok('no company claim: refused', staff({ role: 'manager' }, rec) === false);
      ok('an empty-string company claim never matches an empty companyId on the record',
        staff({ role: 'manager', companyId: '' }, { userId: 'alice', companyId: '' }) === false);
      ok('a record with no companyId is creator-only (staff refused)', staff({ role: 'manager', companyId: CO_A }, { userId: 'alice' }) === false
        && staff({ role: 'manager', companyId: CO_A }, { userId: 'alice', companyId: null }) === false);
      ok('a non-string company claim or record companyId never matches', staff({ role: 'manager', companyId: 7 }, { userId: 'alice', companyId: 7 }) === false
        && staff({ role: 'manager', companyId: ['co-a'] }, { userId: 'alice', companyId: ['co-a'] }) === false);
      ok('null / missing arguments fail closed', staff(null, rec) === false && staff(undefined, rec) === false && staff({ role: 'manager', companyId: CO_A }, undefined) === false
        && staff({ role: 'manager', companyId: CO_A }, null) === false);
    }
    // The portal-link mint rule is a separate decision: it stays company_admin-only.
    const lead = { userId: 'alice', companyId: CO_A };
    ok('canManageLead is UNCHANGED: company_admin of the lead\'s company may mint a portal link', PA.canManageLead({ role: 'company_admin', companyId: CO_A }, 'carol', lead) === true);
    ok('canManageLead is UNCHANGED: a manager still may not (the owner\'s decision covers estimates, not portal links)', PA.canManageLead({ role: 'manager', companyId: CO_A }, 'eve', lead) === false);
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nB. sendEstimateEnvelope x role (the estimate AND the customer are each judged)');
  // ═══════════════════════════════════════════════════════════
  for (const [name, expected] of Object.entries(ALLOWED)) {
    const w = await estWorld();
    const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[name]));
    if (expected) {
      ok(name + ' (' + (WHO[name].token.role || 'no role') + ') sends alice\'s co-a estimate', !r.error && !!r.value && /^est_EST1_/.test(r.value.envelopeId || ''), r.error && r.error.message);
      ok('  ... and one envelope exists, sent', w.db._all('esign_envelopes').length === 1 && w.db._all('esign_envelopes')[0].status === 'sent');
    } else {
      const viewer = name === 'vic';
      ok(name + ' (' + (WHO[name].token.role || 'no role') + ') cannot send it', viewer ? refused(r, 'permission-denied', /view-only/) : refused(r, 'permission-denied', /Not your estimate/), r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
      ok('  ... and nothing was created or stored', w.db._all('esign_envelopes').length === 0 && w.db._all('esign_tokens').length === 0 && w.st.files.size === 0);
    }
  }
  {
    // The estimate and the customer are separate documents: each must pass on its own.
    const cases = [
      ['estimate in co-a, customer in co-b: a co-a manager is refused on the customer', { lead: { companyId: CO_B, userId: 'ray' } }, 'eve', /Not your customer/],
      ['estimate in co-a, customer in co-b: the co-b owner is refused on the estimate', { lead: { companyId: CO_B, userId: 'ray' } }, 'bob', /Not your estimate/],
      ['estimate in co-b, customer in co-a: a co-a manager is refused on the estimate', { est: { companyId: CO_B, userId: 'ray' } }, 'eve', /Not your estimate/],
      ['the customer has no companyId (legacy): a manager is refused on the customer', { drop: { companyId: 'lead' } }, 'eve', /Not your customer/],
      ['the estimate has no companyId (legacy): a manager is refused on the estimate', { drop: { companyId: 'est' } }, 'eve', /Not your estimate/],
      ['the estimate has no companyId (legacy): a company_admin is refused on the estimate', { drop: { companyId: 'est' } }, 'carol', /Not your estimate/],
      ['customer owned by teammate rick: the estimate\'s own rep alice is refused on the customer (unchanged)', { lead: { userId: 'rick' } }, 'alice', /Not your customer/],
      ['customer owned by teammate rick: rick is refused on the estimate (unchanged)', { lead: { userId: 'rick' } }, 'rick', /Not your estimate/],
    ];
    for (const [label, over, who, re] of cases) {
      const w = await estWorld(over);
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
      ok(label, refused(r, 'permission-denied', re) && w.db._all('esign_envelopes').length === 0, r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
    }
    const allows = [
      ['customer owned by teammate rick, same company: a manager sends the estimate (staff of both)', { lead: { userId: 'rick' } }, 'eve'],
      ['customer owned by teammate rick, same company: the company_admin sends it', { lead: { userId: 'rick' } }, 'carol'],
      // a customer with no companyId, owned by the estimate's creator: the creator still sends (needs the creator's own profile for the seller name)
      ['a customer with no companyId, owned by the creator: the creator still sends', { drop: { companyId: 'lead' }, extra: { 'companyProfile/alice': { brand: { legalName: 'Acme Roofing LLC', contact: { mailingAddress: '1 Main St, Cincinnati, OH 45202' } }, timezone: 'America/New_York' } } }, 'alice'],
    ];
    for (const [label, over, who] of allows) {
      const w = await estWorld(over);
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
      ok(label, !r.error, r.error && r.error.message);
    }
    // a solo owner: no role claim, companyId = own uid or none
    const solo = { uid: 'solo1', token: {} };
    for (const [label, over] of [
      ['a solo owner (no claims) sends their own estimate', { est: { userId: 'solo1', companyId: 'solo1' }, lead: { userId: 'solo1', companyId: 'solo1' }, extra: { 'companyProfile/solo1': { brand: { legalName: 'Solo Roofing LLC', contact: { mailingAddress: '2 Elm St, Cincinnati, OH 45202' } }, timezone: 'America/New_York' } } }],
    ]) {
      const w = await estWorld(over);
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(solo));
      ok(label, !r.error, r.error && r.error.message);
    }
    const w = await estWorld();
    const r = await call(w.fns.sendEstimateEnvelope, sendReq({ uid: 'solo2', token: {} }));
    ok('a solo owner cannot send a company estimate that is not theirs', refused(r, 'permission-denied', /Not your estimate/));
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nC. what a manager\'s send records, and every refusal that stays');
  // ═══════════════════════════════════════════════════════════
  {
    const w = await estWorld();
    const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO.eve));
    const env = r.value ? w.db._get('esign_envelopes/' + r.value.envelopeId) : {};
    const est = w.db._get('estimates/EST1');
    ok('the envelope records the SENDER as its owner (the manager)', env.ownerUid === 'eve');
    ok('... the company is the customer\'s company', env.companyId === CO_A);
    ok('... the audit trail names the manager as who created and who sent it', env.audit && env.audit[0] && env.audit[0].by === 'eve' && env.audit.some((a) => a.event === 'sent' && a.by === 'eve'));
    ok('... the contract is filed under the sender\'s own prefix', typeof env.sourcePath === 'string' && env.sourcePath.indexOf('esign/eve/LEAD1/') === 0 && w.st.files.has(env.sourcePath));
    ok('the estimate KEEPS its owner and company (userId / companyId untouched)', est.userId === 'alice' && est.companyId === CO_A);
    ok('the estimate mirrors the send (status sent, this envelope)', est.signatureStatus === 'sent' && est.signatureEnvelopeId === (r.value || {}).envelopeId);
    ok('the customer record is untouched (still the rep\'s)', w.db._get('leads/LEAD1').userId === 'alice');
    ok('rate limits unchanged: per-call 20/min and the daily emailed-link cap are both charged',
      w.rate.some((c) => c[0] === 'sendEstimateEnvelope' && c[1] === 20 && c[2] === 60000) && w.rate.some((c) => c[0] === 'signLinkEmailDaily' && c[1] === ESL.SIGN_EMAIL_DAILY_CAP));
  }
  {
    // Every refusal below is checked for the manager AND against a control: the same estimate sent by the creator passes without the defect.
    const refusals = [
      ['Kentucky insurance job', { lead: { address: '12 Dixie Hwy, Florence, KY 41042', jobType: 'insurance', claimNumber: 'C-9', insCarrier: 'State Farm' } }, {}, 'failed-precondition', /Kentucky/],
      ['a signer email that is not on the customer\'s record', {}, { signers: [{ name: 'Pat Smith', email: 'pat@example.test' }, { name: 'Stranger', email: 'victim@bank.test' }] }, 'failed-precondition', /record/],
      ['an estimate with no customer', { est: { leadId: null } }, {}, 'failed-precondition', /customer/],
      ['an estimate with no price', { est: { grandTotal: 0, total: 0 } }, {}, 'failed-precondition', /Price/],
      ['an estimate that is already signed', { est: { signatureStatus: 'signed' } }, {}, 'failed-precondition', /already signed/],
    ];
    for (const [label, over, data, code, re] of refusals) {
      for (const who of ['eve', 'carol']) {
        const w = await estWorld(over);
        const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who], data));
        ok(label + ': refused for ' + (who === 'eve' ? 'a manager' : 'the company_admin'), refused(r, code, re) && w.db._all('esign_envelopes').length === 0 && w.st.files.size === 0, r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
      }
      const wc = await estWorld(over);
      const rc = await call(wc.fns.sendEstimateEnvelope, sendReq(WHO.alice, data));
      ok(label + ': the creator is refused the same way', refused(rc, code, re));
    }
    const wp = await estWorld();
    const rp = await call(wp.fns.sendEstimateEnvelope, sendReq(WHO.eve, { signers: [{ name: 'Pat', email: '' }] }));
    ok('a remote send with no signer email is still refused for a manager', refused(rp, 'invalid-argument'));
    const ri = await call(wp.fns.sendEstimateEnvelope, sendReq(WHO.eve, { signers: [{ name: 'Pat', email: '' }], sendEmail: false }));
    ok('... and an in-person send (no email) still works for a manager and returns the link', !ri.error && /esign\.html\?t=/.test((ri.value || {}).link || ''), ri.error && ri.error.message);
    const wk = await estWorld({ lead: { address: '12 Dixie Hwy, Florence, KY 41042', jobType: 'insurance' } });
    const rk = await call(wk.fns.sendEstimateEnvelope, sendReq(WHO.eve, { signers: [{ name: 'Pat', email: '' }], sendEmail: false }));
    ok('the Kentucky gate holds for an in-person manager send too', refused(rk, 'failed-precondition', /Kentucky/));
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nD. one live contract per estimate, whoever sends it');
  // ═══════════════════════════════════════════════════════════
  {
    const live = (w) => w.db._all('esign_envelopes').filter((e) => e.status !== 'voided');
    const w = await estWorld();
    const a = await call(w.fns.sendEstimateEnvelope, sendReq(WHO.alice));
    await new Promise((res) => setTimeout(res, 3)); // envelope ids carry Date.now()
    const b = await call(w.fns.sendEstimateEnvelope, sendReq(WHO.eve));
    ok('the rep sends, then a manager re-sends', !a.error && !b.error, (a.error || b.error || {}).message);
    ok('... the rep\'s envelope is voided (superseded) and exactly one is live', !a.error && !b.error && (w.db._get('esign_envelopes/' + idOf(a)) || {}).status === 'voided' && live(w).length === 1 && live(w)[0]._id === idOf(b));
    ok('... only the new envelope has a live link', w.db._all('esign_tokens').filter((t) => t.status === 'pending').every((t) => t.envelopeId === idOf(b)) && w.db._all('esign_tokens').filter((t) => t.status === 'pending').length === 1);
    ok('... the estimate points at the new one', w.db._get('estimates/EST1').signatureEnvelopeId === idOf(b));
    await new Promise((res) => setTimeout(res, 3));
    const c = await call(w.fns.sendEstimateEnvelope, sendReq(WHO.alice));
    ok('then the rep re-sends: the MANAGER\'s envelope is voided too, one live contract', !c.error && (w.db._get('esign_envelopes/' + idOf(b)) || {}).status === 'voided' && live(w).length === 1 && live(w)[0]._id === idOf(c), c.error && c.error.message);
    ok('... the voided envelope\'s audit names why', ((w.db._get('esign_envelopes/' + idOf(b)) || {}).audit || []).some((x) => x.event === 'voided' && /superseded by/.test(x.reason || '')));
  }
  {
    // A forged signatureEnvelopeId must never void an envelope that belongs to another estimate or another company.
    const foreign = { ownerUid: 'bob', companyId: CO_B, leadId: 'LEADB', estimateId: 'OTHER-EST', kind: 'estimate', status: 'sent', sourcePath: 'esign/bob/LEADB/ENVB/source.pdf' };
    for (const who of ['alice', 'eve']) {
      const w = await estWorld({ est: { signatureEnvelopeId: 'ENVB0001' }, extra: { 'esign_envelopes/ENVB0001': clone(foreign), 'esign_tokens/TOKB': { envelopeId: 'ENVB0001', status: 'pending' } } });
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
      ok(who + ' sends with a signatureEnvelopeId pointing at another company\'s envelope: that envelope is NOT voided', !r.error && w.db._get('esign_envelopes/ENVB0001').status === 'sent' && w.db._get('esign_tokens/TOKB').status === 'pending', r.error && r.error.message);
    }
  }

  {
    // Two guards of the supersede step that matter more across senders (review F3): a SIGNED contract is never voided, and an
    // envelope that belongs to no estimate (an uploaded PDF) is never voided by naming it in signatureEnvelopeId.
    const CER = require(path.join(FN, 'customer-estimate-rows.js'));
    const repriced = { grandTotal: 13999.99, total: 13999.99, signatureStatus: 'signed', signatureEnvelopeId: 'ENVDONE01',
      signedPrice: { fields: CER.signedPriceSnapshot(ESTIMATE), totalCents: 1234567 } };
    const done = { ownerUid: 'alice', companyId: CO_A, leadId: 'LEAD1', estimateId: 'EST1', kind: 'estimate', status: 'completed', sourcePath: 'esign/alice/LEAD1/ENVDONE01/source.pdf' };
    for (const who of ['alice', 'eve', 'carol']) {
      const w = await estWorld({ est: repriced, extra: { 'esign_envelopes/ENVDONE01': clone(done), 'esign_tokens/TOKDONE': { envelopeId: 'ENVDONE01', status: 'pending' } } });
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
      ok(who + ' re-sends a re-priced SIGNED estimate: the rep\'s completed contract stays completed (never voided)',
        !r.error && w.db._get('esign_envelopes/ENVDONE01').status === 'completed' && !(w.db._get('esign_envelopes/ENVDONE01').audit || []).some((a) => a.event === 'voided'), r.error && r.error.message);
    }
    const pdfOnly = { ownerUid: 'rick', companyId: CO_A, leadId: 'LEAD1', kind: 'upload', status: 'sent', sourcePath: 'esign/rick/LEAD1/ENVPDF001/source.pdf' };
    for (const who of ['alice', 'eve']) {
      const w = await estWorld({ est: { signatureEnvelopeId: 'ENVPDF001' }, extra: { 'esign_envelopes/ENVPDF001': clone(pdfOnly), 'esign_tokens/TOKPDF': { envelopeId: 'ENVPDF001', status: 'pending' } } });
      const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
      ok(who + ' sends with signatureEnvelopeId naming a teammate\'s uploaded-PDF envelope (no estimateId): it is NOT voided',
        !r.error && w.db._get('esign_envelopes/ENVPDF001').status === 'sent' && w.db._get('esign_tokens/TOKPDF').status === 'pending', r.error && r.error.message);
    }
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nE. createEsignEnvelope x role (an uploaded PDF filed on a customer)');
  // ═══════════════════════════════════════════════════════════
  const { PDFDocument } = require('pdf-lib');
  const pdfDoc = await PDFDocument.create(); pdfDoc.addPage([612, 792]);
  const PDF_BYTES = Buffer.from(await pdfDoc.save());
  const srcFor = (uid, envId) => `esign/${uid}/LEAD1/${envId}/source.pdf`;
  async function pdfWorld(over) {
    const db = kit.makeDb(seed(over)); const st = kit.makeStorage();
    return Object.assign({ db, st }, load(db, st));
  }
  for (const [name, expected] of Object.entries(ALLOWED)) {
    const w = await pdfWorld();
    const envId = 'ENV' + name.toUpperCase().padEnd(5, 'X');
    w.st.files.set(srcFor(WHO[name].uid, envId), PDF_BYTES);
    const r = await call(w.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: envId, sourcePath: srcFor(WHO[name].uid, envId), title: 'Warranty form', cancelFormsIncluded: true } }, auth(WHO[name])));
    if (expected) {
      const e = w.db._get('esign_envelopes/' + envId) || {};
      ok(name + ' files an uploaded PDF on alice\'s customer', !r.error && e.ownerUid === WHO[name].uid && e.companyId === CO_A && e.leadId === 'LEAD1' && e.audit && e.audit[0].by === WHO[name].uid, r.error && r.error.message);
    } else {
      const viewer = name === 'vic';
      ok(name + ' cannot', viewer ? refused(r, 'permission-denied', /view-only/) : refused(r, 'permission-denied', /Not your lead/), r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
      ok('  ... and no envelope exists', w.db._all('esign_envelopes').length === 0);
    }
  }
  {
    const w = await pdfWorld({ drop: { companyId: 'lead' } });
    w.st.files.set(srcFor('eve', 'ENVLEGACY1'), PDF_BYTES);
    const r = await call(w.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: 'ENVLEGACY1', sourcePath: srcFor('eve', 'ENVLEGACY1'), title: 'x' } }, auth(WHO.eve)));
    ok('a customer with no companyId (legacy): a manager is refused', refused(r, 'permission-denied', /Not your lead/));
    const w2 = await pdfWorld({ drop: { companyId: 'lead' } });
    w2.st.files.set(srcFor('alice', 'ENVLEGACY2'), PDF_BYTES);
    const r2 = await call(w2.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: 'ENVLEGACY2', sourcePath: srcFor('alice', 'ENVLEGACY2'), title: 'x' } }, auth(WHO.alice)));
    ok('... and the owning rep still files on it', !r2.error, r2.error && r2.error.message);
    // the upload prefix is still the caller's own: a manager cannot name the rep's prefix
    const w3 = await pdfWorld();
    w3.st.files.set(srcFor('alice', 'ENVPREFIX1'), PDF_BYTES);
    const r3 = await call(w3.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: 'ENVPREFIX1', sourcePath: srcFor('alice', 'ENVPREFIX1'), title: 'x' } }, auth(WHO.eve)));
    ok('a manager still cannot read from another user\'s upload prefix', refused(r3, 'permission-denied', /not readable/) && w3.db._all('esign_envelopes').length === 0);
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nF. saveEsignFields / getEsignEnvelopeForOwner / sendEsignEnvelope / voidEsignEnvelope x role');
  // ═══════════════════════════════════════════════════════════
  const FIELDS = [{ id: 'f1', type: 'signature', page: 0, x: 60, y: 80, w: 160, h: 40, required: true, role: 'signer' }];
  // alice (the rep) uploads and lays out a document; each role then acts on it in a fresh copy of that world.
  async function envWorld(over) {
    const w = await pdfWorld(over);
    w.st.files.set(srcFor('alice', 'ENVREP0001'), PDF_BYTES);
    const c = await call(w.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: 'ENVREP0001', sourcePath: srcFor('alice', 'ENVREP0001'), title: 'Warranty form', cancelFormsIncluded: true } }, auth(WHO.alice)));
    const s = await call(w.fns.saveEsignFields, Object.assign({ data: { envelopeId: 'ENVREP0001', fields: FIELDS, signerName: 'Pat Smith', signerEmail: 'pat@example.test' } }, auth(WHO.alice)));
    if (c.error || s.error) throw new Error('envelope setup failed: ' + ((c.error || s.error).message));
    return w;
  }
  const handlers = [
    ['saveEsignFields', (w, who) => call(w.fns.saveEsignFields, Object.assign({ data: { envelopeId: 'ENVREP0001', fields: FIELDS.concat([{ id: 'f2', type: 'date', page: 0, x: 240, y: 80, w: 100, h: 24, required: true, role: 'signer' }]) } }, auth(who))),
      (w) => (w.db._get('esign_envelopes/ENVREP0001').fields || []).length === 2],
    ['getEsignEnvelopeForOwner', (w, who) => call(w.fns.getEsignEnvelopeForOwner, Object.assign({ data: { envelopeId: 'ENVREP0001' } }, auth(who))),
      (w, r) => r.value && r.value.envelopeId === 'ENVREP0001' && typeof r.value.pdf === 'string' && r.value.pdf.length > 100],
    ['sendEsignEnvelope', (w, who) => call(w.fns.sendEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001', signers: SIGNERS, sendEmail: false } }, auth(who))),
      (w, r) => r.value && /esign\.html\?t=/.test(r.value.link || '') && w.db._get('esign_envelopes/ENVREP0001').status === 'sent'],
    ['voidEsignEnvelope', (w, who) => call(w.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001' } }, auth(who))),
      (w) => w.db._get('esign_envelopes/ENVREP0001').status === 'voided'],
  ];
  for (const [hname, run, effect] of handlers) {
    for (const [name, expected] of Object.entries(ALLOWED)) {
      const w = await envWorld();
      const before = JSON.stringify(w.db._get('esign_envelopes/ENVREP0001').audit);
      const r = await run(w, WHO[name]);
      if (expected) {
        ok(hname + ': ' + name + ' (' + (WHO[name].token.role || 'no role') + ') may', !r.error && effect(w, r), r.error && r.error.message);
        if (name !== 'alice' && hname !== 'getEsignEnvelopeForOwner' && hname !== 'saveEsignFields') {
          const e = w.db._get('esign_envelopes/ENVREP0001');
          ok('  ... the audit trail names ' + name + ' as the actor, and the envelope keeps its rep owner', e.audit.some((a) => a.by === name) && e.ownerUid === 'alice');
        }
      } else {
        const viewerGuarded = name === 'vic' && hname !== 'getEsignEnvelopeForOwner';
        ok(hname + ': ' + name + ' (' + (WHO[name].token.role || 'no role') + ') may not', viewerGuarded ? refused(r, 'permission-denied', /view-only/) : refused(r, 'permission-denied', /Not your envelope/), r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
        ok('  ... and the envelope is unchanged', JSON.stringify(w.db._get('esign_envelopes/ENVREP0001').audit) === before && w.db._all('esign_tokens').length === 0);
      }
    }
  }
  {
    // A legacy envelope (its customer had no companyId when it was made) is creator-only for staff.
    const w = await envWorld({ drop: { companyId: 'lead' } });
    ok('setup: the legacy envelope carries no companyId', w.db._get('esign_envelopes/ENVREP0001').companyId === null);
    const rs = await call(w.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001' } }, auth(WHO.eve)));
    ok('legacy envelope (no companyId): a manager may not void it', refused(rs, 'permission-denied', /Not your envelope/));
    const rc = await call(w.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001' } }, auth(WHO.carol)));
    ok('legacy envelope: the company_admin may not either', refused(rc, 'permission-denied', /Not your envelope/));
    const ro = await call(w.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001' } }, auth(WHO.alice)));
    ok('legacy envelope: its creator still can', !ro.error, ro.error && ro.error.message);
  }
  {
    // The other refusals on these handlers are the staff caller's too.
    const w = await envWorld();
    const sent = await call(w.fns.sendEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001', signers: SIGNERS, sendEmail: false } }, auth(WHO.alice)));
    const edit = await call(w.fns.saveEsignFields, Object.assign({ data: { envelopeId: 'ENVREP0001', fields: FIELDS } }, auth(WHO.eve)));
    ok('a manager cannot edit the layout of an envelope that is already out (unchanged refusal)', !sent.error && refused(edit, 'failed-precondition', /already been sent/));
    const w2 = await envWorld();
    const stranger = await call(w2.fns.sendEsignEnvelope, Object.assign({ data: { envelopeId: 'ENVREP0001', signers: [{ name: 'Stranger', email: 'victim@bank.test' }], sendEmail: false } }, auth(WHO.eve)));
    ok('a manager cannot send to an email that is not on the customer\'s record (unchanged)', refused(stranger, 'failed-precondition', /record/) && w2.db._all('esign_tokens').length === 0);
    const w3 = await envWorld();
    const bad = await call(w3.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: '../x' } }, auth(WHO.eve)));
    ok('a malformed envelope id is still refused', refused(bad, 'invalid-argument'));
    const none = await call(w3.fns.voidEsignEnvelope, Object.assign({ data: { envelopeId: 'NOSUCH0001' } }, auth(WHO.eve)));
    ok('an unknown envelope is still not-found', refused(none, 'not-found'));
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nG. a manager-sent estimate contract is signed by the homeowner, end to end');
  // ═══════════════════════════════════════════════════════════
  {
    const PNG = (() => {
      const W = 24, H = 24; const raw = Buffer.alloc((W * 3 + 1) * H); const idat = zlib.deflateSync(raw);
      const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
      const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = t[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
      return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
    })();
    const w = await estWorld();
    const sent = await call(w.fns.sendEstimateEnvelope, sendReq(WHO.eve, { signers: [{ name: 'Pat Smith', email: 'pat@example.test' }] }));
    const envId = (sent.value || {}).envelopeId;
    const tok = w.db._all('esign_tokens').find((t) => t.envelopeId === envId && t.status === 'pending');
    ok('the manager\'s send minted one live link', !sent.error && !!tok, sent.error && sent.error.message);
    const view = kit.reqRes({ token: tok && tok._id }, { ip: '198.51.100.7' });
    await w.fns.getEsignEnvelope(view.req, view.res);
    ok('the homeowner opens the document', view.res.statusCode === 200 && typeof view.res.body.pdf === 'string', JSON.stringify(view.res.body && view.res.body.error));
    const sub = kit.reqRes({ token: tok && tok._id, consent: true, signerName: 'Pat Smith', values: { sig_signer: { png: PNG }, date_signer: { text: '12/10/2026' } } }, { ip: '198.51.100.7' });
    await w.fns.submitEsignEnvelope(sub.req, sub.res);
    ok('the homeowner signs: complete', sub.res.statusCode === 200 && sub.res.body.ok === true && sub.res.body.complete === true, JSON.stringify(sub.res.body));
    const env = w.db._get('esign_envelopes/' + envId) || {};
    const est = w.db._get('estimates/EST1');
    ok('the envelope is completed and the signed PDF is stored under the sender\'s prefix', env.status === 'completed' && w.st.files.has('esign/eve/LEAD1/' + envId + '/signed.pdf'));
    ok('the estimate mirrors signed and keeps its owner', est.signatureStatus === 'signed' && est.userId === 'alice' && est.companyId === CO_A);
    ok('the job spine was handed the sender and the company (the same-company check there passes)', w.spine.length === 1 && w.spine[0].ownerUid === 'eve' && w.spine[0].companyId === CO_A && w.spine[0].leadId === 'LEAD1', JSON.stringify(w.spine));
    ok('the sender (the manager) is the one told it was signed', w.db._all('notifications').some((n) => n.userId === 'eve' && /sign/i.test((n.type || '') + ' ' + (n.title || '') + ' ' + (n.message || ''))), JSON.stringify(w.db._all('notifications').map((n) => [n.userId, n.type])));
  }

  // ═══════════════════════════════════════════════════════════
  console.log('\nH. the fail-closed pre-send checks bind a manager as they bind the rep who owns the record (review F1)');
  // ═══════════════════════════════════════════════════════════
  {
    // Three of the checks in front of a contract are feature flags read PER PERSON (feature_flags/<uid>, over feature_flags/_default).
    // Before team access the sender was always the creator, so each check followed the creator. A manager whose own flags are off
    // must not send, with the check skipped, what the rep would have been stopped on. Each gate: flag on for the rep only.
    const flagFor = (uid, flag) => ({ ['feature_flags/' + uid]: { [flag]: true } });
    const gates = [
      ['docEvidenceFoundation (blank-field check)', 'docEvidenceFoundation', {}],
      ['docClauseSetV1 (clause set)', 'docClauseSetV1', {}],
      ['docAtticAckV1 (attic acknowledgment, a re-roof)', 'docAtticAckV1', { lead: { scope: 'reroof' } }],
    ];
    for (const [label, flag, over] of gates) {
      const wc = await estWorld(Object.assign({ extra: flagFor('alice', flag) }, over));
      const rc = await call(wc.fns.sendEstimateEnvelope, sendReq(WHO.alice));
      ok(label + ': flag on for the rep only: the rep is refused (the check is real in this world)', refused(rc, 'failed-precondition') && wc.db._all('esign_envelopes').length === 0, rc.error ? rc.error.code + ' ' + rc.error.message : 'was allowed');
      for (const who of ['eve', 'carol']) {
        const w = await estWorld(Object.assign({ extra: flagFor('alice', flag) }, over));
        const r = await call(w.fns.sendEstimateEnvelope, sendReq(WHO[who]));
        ok(label + ': rep\'s flag on, ' + (who === 'eve' ? 'the manager' : 'the company_admin') + '\'s off: refused too, nothing sent',
          refused(r, 'failed-precondition') && w.db._all('esign_envelopes').length === 0 && w.st.files.size === 0, r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
        const same = rc.error && r.error && rc.error.message === r.error.message;
        ok('  ... with the same refusal the rep got', !!same, (r.error || {}).message);
      }
      const wm = await estWorld(Object.assign({ extra: flagFor('eve', flag) }, over));
      const rm = await call(wm.fns.sendEstimateEnvelope, sendReq(WHO.eve));
      ok(label + ': manager\'s flag on, the rep\'s off: refused (unchanged: the sender\'s own flag still counts)', refused(rm, 'failed-precondition'), rm.error ? rm.error.code : 'was allowed');
      const wo = await estWorld(over);
      const ro = await call(wo.fns.sendEstimateEnvelope, sendReq(WHO.eve));
      ok(label + ': nobody has the flag: the manager\'s send goes through (the gate is dark)', !ro.error, ro.error && ro.error.message);
    }
    // The uploaded-PDF path has the evidence gate too: it is judged on the customer's owner.
    const { PDFDocument } = require('pdf-lib');
    const d2 = await PDFDocument.create(); d2.addPage([612, 792]);
    const bytes = Buffer.from(await d2.save());
    for (const [who, expectRefused, flagOwner] of [['alice', true, 'alice'], ['eve', true, 'alice'], ['eve', true, 'eve'], ['eve', false, null]]) {
      const db = kit.makeDb(seed({ extra: flagOwner ? flagFor(flagOwner, 'docEvidenceFoundation') : {} })); const st = kit.makeStorage();
      const w = Object.assign({ db, st }, load(db, st));
      const src = `esign/${who}/LEAD1/ENVGATE001/source.pdf`; st.files.set(src, bytes);
      const r = await call(w.fns.createEsignEnvelope, Object.assign({ data: { leadId: 'LEAD1', envelopeId: 'ENVGATE001', sourcePath: src, title: 'Form', cancelFormsIncluded: true } }, auth(WHO[who])));
      ok('createEsignEnvelope: ' + who + ', docEvidenceFoundation on for ' + (flagOwner || 'nobody') + (expectRefused ? ': refused, no envelope' : ': goes through'),
        expectRefused ? refused(r, 'failed-precondition') && db._all('esign_envelopes').length === 0 : !r.error, r.error ? r.error.code + ' ' + r.error.message : 'was allowed');
    }
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
