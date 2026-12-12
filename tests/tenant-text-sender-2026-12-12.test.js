/**
 * tests/tenant-text-sender-2026-12-12.test.js
 *
 * WHY THIS EXISTS — each company's OWN texting sender (2026-12-12)
 * ─────────────────────────────────────────────────────────────────────────────
 * Since S0 (#3291) every company but NBD is refused texting: one Twilio number
 * and one A2P campaign (NBD's) served the whole platform. This slice gives a
 * company its own Twilio subaccount, brand, campaign and number
 * (functions/tenant-text-sender*.js) and lets ONE send path — a rep's own
 * text, sendSMS — use it. These tests pin:
 *
 *   A. the gate: a non-NBD company texts only with perCompanySender, the
 *      platform flag on, and its own sender complete and approved; every
 *      other caller still gets no_own_sender; NBD is unchanged
 *   B. sendSMS: a company's text goes through the ISV parent to ITS
 *      subaccount and Messaging Service, never NBD's account; NBD's own
 *      text is byte-for-byte the old call; door-knock texts stay NBD-only
 *   C. the model: answers validated, EIN never shown, steps in order
 *   D. the callable: who may apply, who may run steps, paid steps need the
 *      step named, dry run never reaches Twilio, a stopped step resumes
 *   E. inbound texts to a company's number: signature checked with that
 *      subaccount's token, filed for that company only
 *   F. the Texting screen: the form only once the platform is open, only for
 *      the owner / company admin; reps see where it stands
 *
 * Nothing reaches Twilio: the Twilio SDK is the fake in
 * tests/lib/sms-compliance-world.js and the ISV calls go to a fake transport.
 *
 * Run: node tests/tenant-text-sender-2026-12-12.test.js
 */
'use strict';

const W = require('./lib/sms-compliance-world');
const path = require('path');

process.env.NBD_OWNER_UID = 'nbd-owner';
const NBD = 'nbd-owner';

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
async function throwsCode(fn, code) {
  try { await fn(); return 'no throw'; } catch (e) { return e && e.code === code ? true : (e && (e.code + ': ' + e.message)); }
}

const hex = (c) => c.repeat(32);
const PARENT = 'AC' + hex('a');
const SUB = 'AC' + hex('b');
const MG = 'MG' + hex('c');
const BN = 'BN' + hex('d');
const QE = 'QE' + hex('e');
const SUB_TOKEN = 'sub-token-' + 'x'.repeat(10);
const CO_FROM = '+18595550199';
const NBD_FROM = '+18595550100';

const PHONE = '(859) 555-0134';
const KEY = '8595550134';
const NOON = Date.parse('2026-10-05T16:00:00Z');
const NBD_TOKEN = { uid: 'joe', companyId: NBD, email_verified: true };
const CO1_TOKEN = { uid: 'rep-1', companyId: 'co-1-acme', email_verified: true };
const CO = 'co-1-acme';

const APP = {
  legalName: 'Acme Roofing LLC', ein: '12-3456789', businessType: 'Limited Liability Corporation',
  website: 'https://acmeroofing.example.com', address: { street: '100 Main St', city: 'Florence', region: 'ky', postalCode: '41042' },
  rep: { firstName: 'Ann', lastName: 'Acme', title: 'Owner', jobPosition: 'CEO', email: 'ann@acmeroofing.example.com', phone: '(859) 555-0177' },
  optInUrl: 'https://acmeroofing.example.com/estimate', privacyPolicyUrl: 'https://acmeroofing.example.com/privacy', termsUrl: 'https://acmeroofing.example.com/terms',
  sneaky: 'dropped',
};

function activeSender(over) {
  return Object.assign({
    companyId: CO, application: { legalName: 'Acme Roofing LLC' }, approvedAtMs: 1,
    subaccountSid: SUB, messagingServiceSid: MG, fromE164: CO_FROM,
    steps: { subaccount: { done: true }, customerProfile: { done: true }, trustProduct: { done: true },
      brand: { done: true, status: 'APPROVED' }, messagingService: { done: true }, campaign: { done: true, status: 'VERIFIED' }, number: { done: true } },
  }, over || {});
}

function setFlag(on) {
  if (on) process.env.TENANT_TEXT_SENDERS_ENABLED = 'true'; else delete process.env.TENANT_TEXT_SENDERS_ENABLED;
}

async function status(docs, key, opts) {
  const w = W.makeWorld({ docs });
  return W.load(w, 'sms-texting-gate.js').textingStatus(w.db, key, opts);
}

const SECRETS = { TWILIO_ISV_ACCOUNT_SID: PARENT, TWILIO_ISV_AUTH_TOKEN: 'parent-token', TWILIO_PHONE_NUMBER: NBD_FROM, TWILIO_ACCOUNT_SID: 'AC' + hex('9'), TWILIO_AUTH_TOKEN: 'nbd-token' };

async function sendSMS(token, docs, body, secrets) {
  const w = W.makeWorld({ token, clockMs: NOON, secrets: Object.assign({}, SECRETS, secrets || {}),
    docs: Object.assign({}, W.consentDocs(KEY, NBD, 'joe'), W.consentDocs(KEY, CO), docs || {}) });
  const res = await W.invoke(W.load(w, 'sms-functions.js').sendSMS.__handler, { body });
  return { w, res };
}

/** A fake Twilio REST transport for the ISV calls. */
function fakeTransport(over) {
  const t = { reqs: [], failAt: null };
  let n = 0;
  t.fn = async (req) => {
    t.reqs.push(req);
    n++;
    if (t.failAt && t.failAt(req)) { const e = new Error('simulated reset'); throw e; }
    const p = req.path;
    if (req.method === 'GET' && /^\/2010-04-01\/Accounts\/AC[0-9a-f]{32}\.json$/.test(p)) {
      return { sid: p.split('/')[3].replace('.json', ''), owner_account_sid: PARENT, auth_token: SUB_TOKEN, status: 'active' };
    }
    if (p === '/2010-04-01/Accounts.json') return { sid: SUB };
    if (p === '/v1/CustomerProfiles') return { sid: 'BU' + hex('1') };
    if (p === '/v1/TrustProducts') return { sid: 'BU' + hex('2') };
    if (p === '/v1/EndUsers') return { sid: 'IT' + String(n).padStart(32, '0') };
    if (/EntityAssignments$/.test(p)) return { sid: 'BV' + String(n).padStart(32, '0') };
    if (/Addresses\.json$/.test(p)) return { sid: 'AD' + hex('3') };
    if (p === '/v1/SupportingDocuments') return { sid: 'RD' + hex('4') };
    if (/Evaluations$/.test(p)) return { sid: 'EL' + hex('5'), status: (over && over.evaluation) || 'compliant', results: [] };
    if (/^\/v1\/(CustomerProfiles|TrustProducts)\/BU/.test(p)) return { status: 'pending-review' };
    if (p === '/v1/a2p/BrandRegistrations') return { sid: BN, status: 'PENDING' };
    if (p === '/v1/a2p/BrandRegistrations/' + BN) return { sid: BN, status: (over && over.brandStatus) || 'APPROVED' };
    if (p === '/v1/Services') return { sid: MG };
    if (p === '/v1/Services/' + MG + '/Compliance/Usa2p') return { sid: QE, campaign_status: 'IN_PROGRESS' };
    if (p === '/v1/Services/' + MG + '/Compliance/Usa2p/' + QE) return { sid: QE, campaign_status: (over && over.campaignStatus) || 'VERIFIED' };
    if (/AvailablePhoneNumbers\/US\/Local\.json$/.test(p)) return { available_phone_numbers: [{ phone_number: CO_FROM }] };
    if (/IncomingPhoneNumbers\.json$/.test(p)) return { sid: 'PN' + hex('6'), phone_number: CO_FROM };
    if (p === '/v1/Services/' + MG + '/PhoneNumbers') return { sid: 'PN' + hex('6') };
    throw new Error('fake transport: no answer for ' + req.method + ' ' + p);
  };
  return t;
}

function callable(w, mod, token, data, deps) {
  const t = Object.assign({ email_verified: true }, token);
  return mod._test.handleTextSender({ auth: { uid: t.uid, token: t }, data }, Object.assign({ db: w.db, nowMs: () => w.clock.now }, deps || {}));
}

(async () => {
  // ═══════════════════════════════════════════════════════════════════════
  console.log('A. the gate: a company texts only on its own approved sender, and only where the path asks');
  {
    setFlag(false);
    let s = await status({ ['text_senders/' + CO]: activeSender() }, CO, { perCompanySender: true });
    ok('flag OFF: an active sender changes nothing (the S0 answer, not_registered here)', s.allowed === false && s.reason === 'not_registered' && !s.sender, JSON.stringify(s));
    s = await status({ ['text_senders/' + CO]: activeSender(), ['sms_settings/' + CO]: { registered: true } }, CO, { perCompanySender: true });
    ok('flag OFF, registered in sms_settings → still no_own_sender', s.allowed === false && s.reason === 'no_own_sender', JSON.stringify(s));
    setFlag(true);
    s = await status({}, CO, { perCompanySender: true });
    ok('flag ON, no sender → sender_not_active', s.allowed === false && s.reason === 'sender_not_active', JSON.stringify(s));
    s = await status({ ['text_senders/' + CO]: activeSender() }, CO, { perCompanySender: true });
    ok('flag ON, sender complete and approved → allowed, the sender comes back',
      s.allowed === true && s.reason === null && s.sender && s.sender.subaccountSid === SUB && s.sender.messagingServiceSid === MG && s.sender.fromE164 === CO_FROM && s.sender.companyId === CO, JSON.stringify(s));
    ok('...and the answer carries no token or EIN', !/token|ein/i.test(JSON.stringify(s)));
    s = await status({ ['text_senders/' + CO]: activeSender(), ['sms_settings/' + CO]: { registered: true } }, CO);
    ok('an unconverted path (no perCompanySender) still gets no_own_sender, registered or not', s.allowed === false && s.reason === 'no_own_sender', JSON.stringify(s));
    s = await status({ ['text_senders/' + CO]: activeSender({ suspended: true }) }, CO, { perCompanySender: true });
    ok('a suspended sender → sender_not_active', s.reason === 'sender_not_active');
    s = await status({ ['text_senders/' + CO]: activeSender({ companyId: 'co-2-other' }) }, CO, { perCompanySender: true });
    ok('a sender doc naming another company → sender_not_active', s.reason === 'sender_not_active');
    s = await status({ ['text_senders/' + CO]: activeSender({ steps: Object.assign({}, activeSender().steps, { campaign: { done: true, status: 'IN_PROGRESS' } }) }) }, CO, { perCompanySender: true });
    ok('campaign still in review → sender_not_active', s.reason === 'sender_not_active');
    s = await status({ ['text_senders/' + CO]: activeSender({ approvedAtMs: null }) }, CO, { perCompanySender: true });
    ok('never approved by a person → sender_not_active', s.reason === 'sender_not_active');
    s = await status({ ['text_senders/' + CO]: activeSender(), ['sms_settings/' + CO]: { enabled: false } }, CO, { perCompanySender: true });
    ok('the company switched texting off → switched_off (its own switch reads first)', s.reason === 'switched_off');
    s = await status({}, NBD, { perCompanySender: true });
    ok('control: NBD with perCompanySender → allowed, no sender object (NBD keeps its own)', s.allowed === true && !s.sender, JSON.stringify(s));
    s = await status({}, NBD);
    ok('control: NBD without it → allowed, as before', s.allowed === true);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('B. sendSMS: a company\'s rep text goes through its own subaccount, never NBD\'s account');
  {
    setFlag(true);
    let r = await sendSMS(CO1_TOKEN, { ['text_senders/' + CO]: activeSender() }, { to: PHONE, body: 'Hi from Acme' });
    const args = r.w.twilioCallClients[0] || [];
    ok('co-1 rep, co-1 sender active → 200, Twilio called once', r.res.statusCode === 200 && r.w.twilioCalls.length === 1, r.res.statusCode + ' ' + JSON.stringify(r.res.body));
    ok('...the client is the ISV parent acting on co-1\'s subaccount', args[0] === PARENT && args[1] === 'parent-token' && args[2] && args[2].accountSid === SUB, JSON.stringify(args));
    ok('...from co-1\'s number through co-1\'s Messaging Service', r.w.twilioCalls[0] && r.w.twilioCalls[0].from === CO_FROM && r.w.twilioCalls[0].messagingServiceSid === MG, JSON.stringify(r.w.twilioCalls[0]));
    ok('...and no Twilio client was ever built with NBD\'s account', r.w.twilioClients.every((a) => a[0] !== SECRETS.TWILIO_ACCOUNT_SID));
    const row = [...r.w.store.entries()].find(([p, d]) => p.indexOf('sms_log/') === 0 && d.status === 'sent');
    ok('...logged as sent for co-1', !!row && row[1].companyId === CO, JSON.stringify(row));

    setFlag(false);
    r = await sendSMS(CO1_TOKEN, { ['text_senders/' + CO]: activeSender() }, { to: PHONE, body: 'Hi from Acme' });
    ok('flag OFF → 403 as before (not_registered), Twilio called 0 times', r.res.statusCode === 403 && r.res.body.reason === 'not_registered' && r.w.twilioCalls.length === 0, r.res.statusCode + ' ' + JSON.stringify(r.res.body));

    setFlag(true);
    r = await sendSMS(CO1_TOKEN, { ['text_senders/' + CO]: activeSender({ fromE164: NBD_FROM }) }, { to: PHONE, body: 'Hi' });
    ok('a sender whose number is NBD\'s → 403 sender_tenant_mismatch, 0 calls', r.res.statusCode === 403 && r.res.body.reason === 'sender_tenant_mismatch' && r.w.twilioCalls.length === 0, r.res.statusCode + ' ' + JSON.stringify(r.res.body));

    r = await sendSMS(CO1_TOKEN, { ['text_senders/' + CO]: activeSender() }, { to: PHONE, body: 'Hi' }, { TWILIO_ISV_ACCOUNT_SID: '', TWILIO_ISV_AUTH_TOKEN: '' });
    ok('ISV parent secrets missing → 403 sender_not_active, 0 calls (no fallback to NBD\'s account)', r.res.statusCode === 403 && r.res.body.reason === 'sender_not_active' && r.w.twilioCalls.length === 0, r.res.statusCode + ' ' + JSON.stringify(r.res.body));

    r = await sendSMS(CO1_TOKEN, {}, { to: PHONE, body: 'Hi' });
    ok('no sender → 403 sender_not_active, 0 calls', r.res.statusCode === 403 && r.res.body.reason === 'sender_not_active' && r.w.twilioCalls.length === 0);

    r = await sendSMS(NBD_TOKEN, {}, { to: PHONE, body: 'Hi from Joe' });
    const nbdArgs = r.w.twilioCallClients[0] || [];
    ok('control: NBD → 200, NBD\'s account and number, the exact old call',
      r.res.statusCode === 200 && nbdArgs.length === 2 && nbdArgs[0] === SECRETS.TWILIO_ACCOUNT_SID && nbdArgs[1] === 'nbd-token'
      && JSON.stringify(Object.keys(r.w.twilioCalls[0]).sort()) === JSON.stringify(['body', 'from', 'to']) && r.w.twilioCalls[0].from === NBD_FROM,
      JSON.stringify({ nbdArgs, call: r.w.twilioCalls[0] }));

    // A door-knock text is not converted: co-1's knock still never texts.
    const knock = { companyId: CO, userId: 'rep-1', phone: PHONE, smsConsent: true, homeownerName: 'Pat' };
    const w = W.makeWorld({ token: CO1_TOKEN, clockMs: NOON, secrets: SECRETS, docs: { 'knocks/k1': knock, ['text_senders/' + CO]: activeSender() } });
    const res = await W.invoke(W.load(w, 'sms-functions.js').sendD2DSMS.__handler, { body: { knockId: 'k1', templateKey: 'not_home' } });
    ok('door-knock text (sendD2DSMS) for co-1, sender active → refused, 0 calls', res.statusCode === 403 && w.twilioCalls.length === 0, res.statusCode + ' ' + JSON.stringify(res.body));
    setFlag(false);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('C. the model: answers, steps, what the company sees');
  {
    const L = require(path.join(W.FUNCTIONS, 'tenant-text-sender-logic.js'));
    const v = L.validateApplication(APP);
    ok('a complete application passes', v.ok, JSON.stringify(v.errors));
    ok('...EIN kept as 9 digits, state upper-cased, rep phone E.164', v.value.ein === '123456789' && v.value.address.region === 'KY' && v.value.rep.phone === '+18595550177');
    ok('...an unknown key is dropped', !('sneaky' in v.value));
    const bad = L.validateApplication(Object.assign({}, APP, { ein: '00-0000000', website: 'http://acme.example.com', address: Object.assign({}, APP.address, { region: 'ZZ' }), businessType: 'Sole Proprietorship' }));
    ok('placeholder EIN, http site, unknown state, sole proprietor → all named', ['ein', 'website', 'address.region', 'businessType'].every((f) => bad.errors.indexOf(f) !== -1), JSON.stringify(bad.errors));
    ok('a public company is refused for now (needs exchange + ticker)', L.validateApplication(Object.assign({}, APP, { companyType: 'public' })).errors.indexOf('companyType') !== -1);
    const doc = { companyId: CO, application: v.value, appliedAtMs: 5 };
    const view = L.publicView(doc);
    ok('publicView: status applied, EIN masked, no SID fields', view.status === 'applied' && view.application.einMasked === '••-•••6789' && !/123456789|subaccountSid|messagingServiceSid/.test(JSON.stringify(view)), JSON.stringify(view));
    ok('nextStep starts at the subaccount', L.nextStep(doc).key === 'subaccount');
    const mid = { steps: { subaccount: { done: true }, customerProfile: { done: true }, trustProduct: { done: true }, brand: { done: true, status: 'PENDING' }, messagingService: { done: true } } };
    ok('the campaign waits for the brand to be APPROVED', L.nextStep(mid).key === 'campaign' && L.nextStep(mid).blocked === 'brand_not_approved');
    ok('the three paid steps are brand, campaign, number', [...L.PAID_STEPS].sort().join() === 'brand,campaign,number');
    ok('deriveStatus: a complete approved sender is active', L.deriveStatus(activeSender()) === 'active');
    ok('the campaign wording names the company and STOP, and carries no link of its own', (() => { const c = L.campaignFor(v.value); return /Acme Roofing LLC/.test(c.description) && c.messageSamples.every((m) => /STOP/.test(m)) && c.hasEmbeddedLinks === false; })());
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('D. the textSender callable: who may do what; money steps; dry run; resume');
  {
    const OWNER = { uid: CO, companyId: CO };                       // solo owner: no role
    const REP = { uid: 'rep-1', companyId: CO, role: 'sales_rep' };
    const PADMIN = { uid: 'plat-1', companyId: 'plat-co-0001', role: 'admin' };
    const w = W.makeWorld({ secrets: SECRETS });
    const mod = W.load(w, 'tenant-text-sender-fns.js');

    ok('platform flag off → the owner cannot send answers yet (no EIN taken)', await throwsCode(() => callable(w, mod, OWNER, { action: 'submitApplication', application: APP }), 'failed-precondition') === true && !w.store.get('text_senders/' + CO));
    setFlag(true);
    ok('a rep cannot send the answers (owner / company admin only)', await throwsCode(() => callable(w, mod, REP, { action: 'submitApplication', application: APP }), 'permission-denied') === true);
    ok('NBD cannot apply (NBD keeps its own sender)', await throwsCode(() => callable(w, mod, { uid: 'joe', companyId: NBD }, { action: 'submitApplication', application: APP }), 'failed-precondition') === true);
    ok('bad answers → invalid-argument', await throwsCode(() => callable(w, mod, OWNER, { action: 'submitApplication', application: Object.assign({}, APP, { ein: '1' }) }), 'invalid-argument') === true);
    const applied = await callable(w, mod, OWNER, { action: 'submitApplication', application: APP });
    ok('the owner applies → status applied', applied.status === 'applied', JSON.stringify(applied));
    const st = await callable(w, mod, REP, { action: 'getStatus' });
    ok('every textSender call is rate limited', (w.rateLimits || []).length >= 4 && w.rateLimits.every((n) => n === 'textSender'), JSON.stringify(w.rateLimits));
    ok('any member reads the status; the full EIN never comes back', st.status === 'applied' && JSON.stringify(st).indexOf('123456789') === -1);
    ok('the company owner cannot run admin actions', await throwsCode(() => callable(w, mod, OWNER, { action: 'adminApprove', companyId: CO }), 'permission-denied') === true);
    ok('a step before approval → failed-precondition', await throwsCode(() => callable(w, mod, PADMIN, { action: 'adminRunStep', companyId: CO, step: 'subaccount' }), 'failed-precondition') === true);
    await callable(w, mod, PADMIN, { action: 'adminApprove', companyId: CO });
    ok('approval is audited', [...w.store.entries()].some(([p, d]) => p.indexOf('text_sender_audit/') === 0 && d.action === 'approve' && d.companyId === CO && d.byUid === 'plat-1'));
    ok('a step out of order → failed-precondition', await throwsCode(() => callable(w, mod, PADMIN, { action: 'adminRunStep', companyId: CO, step: 'brand', confirmCost: 'brand' }), 'failed-precondition') === true);

    // Dry run: TWILIO_ISV_LIVE_ENABLED unset.
    delete process.env.TWILIO_ISV_LIVE_ENABLED;
    const t0 = fakeTransport();
    const before = JSON.stringify(w.store.get('text_senders/' + CO));
    const dry = await callable(w, mod, PADMIN, { action: 'adminRunStep', companyId: CO, step: 'subaccount' }, { transport: t0.fn, parent: { accountSid: PARENT, authToken: 'parent-token' } });
    ok('dry run: the planned request comes back, Twilio is never called', dry.dryRun === true && Array.isArray(dry.plan) && dry.plan[0].url === 'https://api.twilio.com/2010-04-01/Accounts.json' && t0.reqs.length === 0, JSON.stringify(dry.plan));
    ok('...and the record is unchanged', JSON.stringify(w.store.get('text_senders/' + CO)) === before);
    process.env.TWILIO_ISV_LIVE_ENABLED = 'true';
    process.env.TWILIO_ISV_PRIMARY_PROFILE_SID = 'BU' + hex('0');
    // Dry run of the profile step shows parameter NAMES only — never the EIN.
    const planDoc = Object.assign({}, w.store.get('text_senders/' + CO), { subaccountSid: SUB, steps: { subaccount: { done: true } } });
    const T = require(path.join(W.FUNCTIONS, 'tenant-text-sender.js'));
    const plan = await T.runStep({ doc: planDoc, companyId: CO, step: 'customerProfile', live: false, env: {} });
    ok('a dry-run plan holds no value from the answers (no EIN, no name)', !/123456789|Acme|ann@/.test(JSON.stringify(plan)) && plan.plan.length === 11, JSON.stringify(plan).slice(0, 200));

    const t = fakeTransport();
    const deps = { transport: t.fn, parent: { accountSid: PARENT, authToken: 'parent-token' } };
    const run = (step, extra) => callable(w, mod, PADMIN, Object.assign({ action: 'adminRunStep', companyId: CO, step }, extra || {}), deps);
    await run('subaccount');
    ok('subaccount step: created with the parent\'s credentials, SID saved', w.store.get('text_senders/' + CO).subaccountSid === SUB && t.reqs[0].auth.user === PARENT);

    // The profile step stops halfway (after the rep is created), then resumes.
    t.failAt = (req) => /Addresses\.json$/.test(req.path);
    ok('a reset mid-step (after the profile is made) → aborted, the step is not marked done', await throwsCode(() => run('customerProfile'), 'aborted') === true && t.reqs.some((r) => r.path === '/v1/CustomerProfiles') && !w.store.get('text_senders/' + CO).steps.customerProfile.done);
    t.failAt = null;
    await run('customerProfile');
    ok('...the rerun resumes: one business profile created, not two', t.reqs.filter((r) => r.path === '/v1/CustomerProfiles').length === 1 && w.store.get('text_senders/' + CO).steps.customerProfile.done === true);
    ok('Trust Hub calls use the subaccount\'s own credentials, read from the parent', t.reqs.filter((r) => r.host === 'trusthub.twilio.com').every((r) => r.auth.user === SUB && r.auth.pass === SUB_TOKEN));
    ok('the EIN goes only to the Trust Hub business-information call', t.reqs.filter((r) => JSON.stringify(r.params || {}).indexOf('123456789') !== -1).every((r) => r.path === '/v1/EndUsers' && r.params.Type === 'customer_profile_business_information'));
    await run('trustProduct');

    const calls = t.reqs.length;
    ok('brand (paid) without confirmCost → failed-precondition, Twilio not called', await throwsCode(() => run('brand'), 'failed-precondition') === true && t.reqs.length === calls);
    ok('brand with the wrong step named → still refused', await throwsCode(() => run('brand', { confirmCost: 'campaign' }), 'failed-precondition') === true && t.reqs.length === calls);
    await run('brand', { confirmCost: 'brand' });
    ok('brand with confirmCost: brand → filed, status PENDING', w.store.get('text_senders/' + CO).steps.brand.status === 'PENDING');
    ok('the paid run is audited as paid', [...w.store.values()].some((d) => d.action === 'run_step' && d.step === 'brand' && d.paid === true));
    await run('messagingService');
    ok('the Messaging Service points inbound texts at tenantSmsInbound', t.reqs.some((r) => r.path === '/v1/Services' && /tenantSmsInbound$/.test(r.params.InboundRequestUrl)));
    ok('campaign before the brand is approved → refused', await throwsCode(() => run('campaign', { confirmCost: 'campaign' }), 'failed-precondition') === true);
    const beforeRefresh = t.reqs.length;
    await callable(w, mod, PADMIN, { action: 'adminRefresh', companyId: CO }, deps);
    ok('refresh (read-only GETs) records the brand APPROVED', w.store.get('text_senders/' + CO).steps.brand.status === 'APPROVED' && t.reqs.length > beforeRefresh && t.reqs.slice(beforeRefresh).every((r) => r.method === 'GET'));
    await run('campaign', { confirmCost: 'campaign' });
    await run('number', { confirmCost: 'number' });
    let view = await callable(w, mod, REP, { action: 'getStatus' });
    ok('every step submitted, campaign still in review → in_review, no number shown yet', view.status === 'in_review' && view.fromE164 === null, JSON.stringify(view));
    await callable(w, mod, PADMIN, { action: 'adminRefresh', companyId: CO }, deps);
    view = await callable(w, mod, REP, { action: 'getStatus' });
    ok('campaign VERIFIED → active, the company sees its own number', view.status === 'active' && view.fromE164 === CO_FROM, JSON.stringify(view));
    ok('the stored record holds no auth token', JSON.stringify(w.store.get('text_senders/' + CO)).indexOf(SUB_TOKEN) === -1 && JSON.stringify(w.store.get('text_senders/' + CO)).indexOf('parent-token') === -1);
    setFlag(true);
    const gs = await W.load(w, 'sms-dnc.js')._test.handleManageSmsCompliance({ auth: { uid: CO, token: { companyId: CO } }, data: { action: 'getSettings' } });
    ok('the Texting screen (getSettings): own sender active → no "needs registration", allowed', gs.needsRegistration === false && gs.allowed === true && gs.ownSender && gs.ownSender.status === 'active' && gs.ownSenderOpen === true, JSON.stringify(gs));
    setFlag(false);
    const gs2 = await W.load(w, 'sms-dnc.js')._test.handleManageSmsCompliance({ auth: { uid: CO, token: { companyId: CO } }, data: { action: 'getSettings' } });
    ok('...with the platform flag off it still needs registration, and the form stays closed', gs2.needsRegistration === true && gs2.allowed === false && gs2.ownSenderOpen === false, JSON.stringify(gs2));
    await callable(w, W.load(w, 'tenant-text-sender-fns.js'), PADMIN, { action: 'adminSuspend', companyId: CO });
    setFlag(true);
    const g3 = await W.load(w, 'sms-texting-gate.js').textingStatus(w.db, CO, { perCompanySender: true });
    ok('a suspended sender is refused at the gate', g3.allowed === false && g3.reason === 'sender_not_active');
    setFlag(false);
    delete process.env.TWILIO_ISV_LIVE_ENABLED;
    delete process.env.TWILIO_ISV_PRIMARY_PROFILE_SID;
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('E. inbound texts to a company\'s own number');
  {
    setFlag(true);
    const Line = require(path.join(W.FUNCTIONS, 'twilio-line-logic.js'));
    const URL = 'https://us-central1-nobigdeal-pro.cloudfunctions.net/tenantSmsInbound';
    const docs = {
      ['text_senders/' + CO]: activeSender(),
      'leads/acme-lead': { companyId: CO, userId: 'rep-1', phoneDigits: KEY, phone: KEY, firstName: 'Pat' },
      'leads/nbd-lead': { companyId: NBD, userId: 'joe', phoneDigits: KEY, phone: KEY, firstName: 'Pat' },
    };
    async function inbound(params, sigToken, over) {
      const w = W.makeWorld({ docs, secrets: SECRETS });
      const mod = W.load(w, 'tenant-text-sender-fns.js');
      const t = fakeTransport();
      const sig = Line.computeSignature(sigToken, URL, params);
      const req = Object.assign({ method: 'POST', body: params, headers: { host: 'example.test' }, originalUrl: '/tenantSmsInbound', get: (h) => (/signature/i.test(h) ? sig : '') }, over || {});
      const res = W.mkRes();
      await mod._test.handleTenantInbound(req, res, { db: w.db, transport: t.fn, parent: { accountSid: PARENT, authToken: 'parent-token' } });
      return { w, res };
    }
    const base = { MessageSid: 'SM' + hex('7'), AccountSid: SUB, To: CO_FROM, From: '+1' + KEY, Body: 'Is Tuesday ok?' };
    let r = await inbound(base, 'wrong-token');
    ok('a bad signature → 403, nothing filed', r.res.statusCode === 403 && ![...r.w.store.keys()].some((p) => p.indexOf('sms_log/') === 0));
    r = await inbound(Object.assign({}, base, { To: '+18595550111' }), SUB_TOKEN);
    ok('a number no company owns → 403', r.res.statusCode === 403);
    r = await inbound(Object.assign({}, base, { AccountSid: 'AC' + hex('f') }), SUB_TOKEN);
    ok('the right number in another subaccount → 403', r.res.statusCode === 403);
    r = await inbound(base, SUB_TOKEN);
    const log = r.w.store.get('sms_log/in_' + base.MessageSid);
    ok('signed with the subaccount\'s token → filed for co-1', r.res.statusCode === 200 && log && log.companyId === CO && log.source === 'tenant_line', JSON.stringify(log));
    ok('...the note goes on co-1\'s lead only, never NBD\'s lead with the same number',
      r.w.store.get('notes/tnsms_' + base.MessageSid) && r.w.store.get('notes/tnsms_' + base.MessageSid).leadId === 'acme-lead');
    ok('...and nothing is sent (no Twilio message)', r.w.twilioCalls.length === 0);
    r = await inbound(Object.assign({}, base, { MessageSid: 'SM' + hex('8'), Body: 'STOP' }), SUB_TOKEN);
    ok('STOP → the opt-out is recorded (every sender is then blocked for that phone)', !!r.w.store.get('sms_opt_outs/' + KEY) && !!r.w.store.get('sms_dnc/' + CO + '__' + KEY));
    ok('...and co-1\'s lead is marked opted out', r.w.store.get('leads/acme-lead').smsOptedOut === true);
    setFlag(false);
    r = await inbound(base, SUB_TOKEN);
    ok('platform flag off → nothing read or written', r.res.statusCode === 200 && !r.w.store.get('sms_log/in_' + base.MessageSid));
  }

  {
    const SRC = require('fs').readFileSync(path.join(W.FUNCTIONS, 'tenant-text-sender.js'), 'utf8');
    ok('the setup calls never send a message (no Messages path in tenant-text-sender.js)', !/Messages(\.json)?['"`\/]/.test(SRC) && !/messages\.create/.test(SRC));
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('F. the Texting screen: where the company\'s own number stands, and the form');
  {
    const fs = require('fs');
    const vm = require('vm');
    const ROOT = path.join(__dirname, '..');
    const SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/text-sender-onboarding.js'), 'utf8');
    const SCC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/sms-compliance-settings.js'), 'utf8');
    function ui(claims, values) {
      const calls = []; const toasts = []; const listeners = {};
      const elements = {};
      Object.keys(values || {}).forEach((k) => { elements[k] = { value: values[k] }; });
      const win = {
        _userClaims: claims || {}, _user: { uid: (claims && claims.uid) || CO }, _functions: {},
        _httpsCallable: (_f, name) => async (payload) => { calls.push([name, payload]); return { data: { status: 'applied' } }; },
        showToast: (m, k) => toasts.push([k, String(m)]),
        console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, String, Object, Array, JSON, Math, Number,
      };
      const document = { readyState: 'complete', getElementById: (id) => elements[id] || null, addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); } };
      win.document = document; win.window = win;
      vm.runInNewContext(SRC, Object.assign(win, { document, window: win }));
      return { win, calls, toasts, listeners };
    }
    ok('loaded on first need by the Texting rules file, only once the platform is open (nothing on the boot path)',
      /if \(s\.ownSenderOpen && !_senderUiAsked[^\n]*\n[^\n]*\n\s*Promise\.resolve\(window\.ScriptLoader\.load\('js\/text-sender-onboarding\.js\?v=\d+'\)\)\.then\(render/.test(SCC));
    ok('the Texting rules file hands the needs-registration panel to it', /NBDTextSender\.panelHtml\(s\)/.test(SCC));
    const owner = ui({ companyId: CO, uid: CO });
    let h = owner.win.NBDTextSender.panelHtml({ needsRegistration: true, ownSenderOpen: false, ownSender: { status: 'none', canApply: true, steps: [] } });
    ok('platform not open → the same "needs registration — coming soon" panel, no form', /Texting needs registration — coming soon/.test(h) && !/ttsEin/.test(h));
    h = owner.win.NBDTextSender.panelHtml({ needsRegistration: true, ownSenderOpen: true, ownSender: { status: 'none', canApply: true, steps: [] } });
    ok('open, nothing sent yet, owner → the form with EIN, address, contact and the three website pages',
      ['ttsLegalName', 'ttsEin', 'ttsBusinessType', 'ttsStreet', 'ttsRegion', 'ttsEmail', 'ttsPhone', 'ttsOptIn', 'ttsPrivacy', 'ttsTerms'].every((id) => h.indexOf('id="' + id + '"') !== -1));
    const rep = ui({ companyId: CO, uid: 'rep-1', role: 'sales_rep' });
    h = rep.win.NBDTextSender.panelHtml({ needsRegistration: true, ownSenderOpen: true, ownSender: { status: 'none', canApply: true, steps: [] } });
    ok('a rep sees where it stands but no form', !/ttsEin/.test(h) && /Only the owner or a company admin/.test(h));
    h = owner.win.NBDTextSender.panelHtml({ needsRegistration: true, ownSenderOpen: true, ownSender: { status: 'in_review', canApply: false, note: '<b>x</b>', application: { legalName: 'Acme Roofing LLC', einMasked: '••-•••6789' },
      steps: [{ key: 'brand', label: 'Register the brand with the carriers', state: 'in_review' }] } });
    ok('in review → the steps with their state, the masked EIN, no form, no change button', /Carriers reviewing/.test(h) && /••-•••6789/.test(h) && !/ttsEin/.test(h) && !/data-tts-action="edit"/.test(h));
    ok('a support note is escaped', /&lt;b&gt;x&lt;\/b&gt;/.test(h) && !/<b>x<\/b>/.test(h));
    {
      const panels = [true, false].map((open) => owner.win.NBDTextSender.panelHtml({ needsRegistration: true, ownSenderOpen: open, ownSender: { status: 'none', canApply: true, steps: [] } })).concat([h]);
      ok('no panel it draws carries an inline handler or a script tag (CSP)', panels.every((x) => !/\son[a-z]+\s*=/i.test(x) && !/<script/i.test(x)));
    }
    const vals = { ttsLegalName: 'Acme Roofing LLC', ttsEin: '12-3456789', ttsBusinessType: 'Limited Liability Corporation', ttsWebsite: 'https://acmeroofing.example.com', ttsStreet: '100 Main St', ttsCity: 'Florence', ttsRegion: 'KY', ttsPostal: '41042',
      ttsFirst: 'Ann', ttsLast: 'Acme', ttsTitle: 'Owner', ttsPosition: 'CEO', ttsEmail: 'ann@acmeroofing.example.com', ttsPhone: '(859) 555-0177', ttsOptIn: 'https://acmeroofing.example.com/estimate', ttsPrivacy: 'https://acmeroofing.example.com/privacy', ttsTerms: 'https://acmeroofing.example.com/terms' };
    const form = ui({ companyId: CO, uid: CO }, vals);
    const read = form.win.NBDTextSender._readForm();
    ok('the form reads into an application the server accepts', require(path.join(W.FUNCTIONS, 'tenant-text-sender-logic.js')).validateApplication(read).ok, JSON.stringify(read));
    const btn = { disabled: false, getAttribute: (k) => (k === 'data-tts-action' ? 'submit' : null), closest: (sel) => (/data-tts-action/.test(sel) ? btn : null) };
    form.listeners.click[0]({ target: btn });
    await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
    ok('Send for review calls textSender submitApplication, and nothing else', form.calls.length === 1 && form.calls[0][0] === 'textSender' && form.calls[0][1].action === 'submitApplication', JSON.stringify(form.calls));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
