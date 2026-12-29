/**
 * tests/missed-call-own-sender-2026-12-15.test.js
 *
 * WHY THIS EXISTS — the missed-call text on each company's OWN number
 * ─────────────────────────────────────────────────────────────────────────────
 * Until now the automatic missed-call text (missed-call-autotext.js) was
 * NBD-only: NBD's words, NBD's number, NBD's consent. Joe chose (2026-12-15)
 * to move it first onto each company's own texting sender (PR #3464). These
 * tests pin, with nothing reaching Twilio:
 *
 *   A. the words: another company's text names THAT company (its registered
 *      legal name), never Joe or NBD, one GSM-7 segment, a STOP line, no link
 *   B. consent: NBD's consent never covers another company's text; only a
 *      registered company wording stamped by that company's own form does,
 *      and the registry ships EMPTY (counsel first)
 *   C. the send decision: the company's own switch (off by default), its own
 *      active sender, its own lead; the sender handed to send() is its own
 *   D. the Twilio send: the ISV parent acting on the company's subaccount,
 *      its Messaging Service and number, never NBD's account or number; the
 *      parent's secrets are bound only with the platform flag on
 *   E. the ingest calls the tenant path only behind both flags
 *   F. the switch (manageSmsCompliance setMissedCallAutotext) and the Texting
 *      screen toggle
 *   G. the campaign wording covers the automatic missed-call text
 *
 * Run: node tests/missed-call-own-sender-2026-12-15.test.js
 */
'use strict';

const W = require('./lib/sms-compliance-world');
const path = require('path');
const fs = require('fs');
const vm = require('vm');

process.env.NBD_OWNER_UID = 'nbd-owner';
const NBD = 'nbd-owner';
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
async function throwsMsg(fn) {
  try { await fn(); return null; } catch (e) { return (e && (e.code || e.message)) || 'threw'; }
}

const hex = (c) => c.repeat(32);
const PARENT = 'AC' + hex('a');
const SUB = 'AC' + hex('b');
const MG = 'MG' + hex('c');
const NBD_ACCOUNT = 'AC' + hex('9');
const CO_FROM = '+18595550199';
const NBD_FROM = '+18595550100';
const CO = 'co-1-acme';
const PHONE = '(859) 555-0134';
const TO = '+18595550134';
const NOON = Date.parse('2026-10-05T16:00:00Z'); // noon Eastern
const MIN = 60000;
const ON = { MISSED_CALL_AUTOTEXT_ENABLED: 'true' };
const CO_CONSENT = 'co-acme-sms-v1-test';
const SECRETS = { TWILIO_ISV_ACCOUNT_SID: PARENT, TWILIO_ISV_AUTH_TOKEN: 'parent-token', TWILIO_PHONE_NUMBER: NBD_FROM, TWILIO_ACCOUNT_SID: NBD_ACCOUNT, TWILIO_AUTH_TOKEN: 'nbd-token' };

function activeSender(over) {
  return Object.assign({
    companyId: CO, application: { legalName: 'Acme Roofing LLC', rep: { firstName: 'Ann', lastName: 'Acme', title: 'Owner', email: 'ann@acme.example.com' } }, approvedAtMs: 1,
    subaccountSid: SUB, messagingServiceSid: MG, fromE164: CO_FROM,
    steps: { subaccount: { done: true }, customerProfile: { done: true }, trustProduct: { done: true },
      brand: { done: true, status: 'APPROVED' }, messagingService: { done: true }, campaign: { done: true, status: 'VERIFIED' }, number: { done: true } },
  }, over || {});
}
const coLead = (over) => Object.assign({
  companyId: CO, userId: 'acme-owner', phone: PHONE, state: 'KY',
  tcpaConsent: true, tcpaConsentText: CO_CONSENT, tcpaConsentCompanyId: CO,
}, over || {});
const missed = (over) => Object.assign({
  id: 'cube_co1', companyId: CO, userId: 'acme-owner', status: 'short', direction: 'inbound', channel: 'call',
  phoneDigits: '8595550134', leadId: 'L-co', startedAtMs: NOON - 20 * MIN,
}, over || {});
function setFlag(on) {
  if (on) process.env.TENANT_TEXT_SENDERS_ENABLED = 'true'; else delete process.env.TENANT_TEXT_SENDERS_ENABLED;
}
// The consent registry ships empty; a test stands one company wording in
// on THIS world's copy of tcpa-consent.js (re-required per load).
function standInConsent() {
  require(path.join(W.FUNCTIONS, 'tcpa-consent.js')).COMPANY_CONSENT_TEXTS = { [CO_CONSENT]: 'I agree to receive texts from Acme Roofing LLC (test wording).' };
}
function ccWorld(docs, secrets) {
  const w = W.makeWorld({ clockMs: NOON, secrets: Object.assign({}, SECRETS, secrets || {}), docs: docs || {} });
  w.stubs['firebase-admin/storage'] = { getStorage: () => ({ bucket: () => ({}) }) };
  w.stubs['firebase-functions/v2/firestore'].onDocumentWritten = (o, h) => ({ __opts: o, __handler: h });
  return w;
}
const quiet = { info() {}, warn() {} };

(async () => {
  // ═══════════════════════════════════════════════════════════════════════
  console.log('A. the words');
  {
    const R = require(path.join(W.FUNCTIONS, 'missed-call-reply-logic.js'));
    const b = R.tenantAutoBody('Acme Roofing LLC');
    ok('names the company, asks how it can help, carries STOP', b === 'Hi, this is Acme Roofing LLC. Sorry we missed your call. What can we help with? Reply STOP to opt out.', b);
    ok('never Joe, NBD or a link', !/Joe|No Big Deal|nobigdeal|https?:|www\./i.test(b));
    ok('GSM-7 only, one segment (≤ 160)', /^[A-Za-z0-9 &'.,?-]+$/.test(b) && b.length <= 160);
    const longest = R.tenantAutoBody('A'.repeat(R.TENANT_NAME_MAX));
    ok('the longest name that fits still makes one segment', !!longest && longest.length === 160, String(longest && longest.length));
    ok('a name too long is refused, never cut', R.tenantAutoBody('A'.repeat(R.TENANT_NAME_MAX + 1)) === null);
    ok('no name → no body', R.tenantAutoBody('') === null && R.tenantAutoBody(null) === null && R.tenantAutoBody(' . ') === null);
    const odd = R.tenantAutoBody('Acmé “Roofing” <b>Co</b>');
    ok('characters outside GSM-7 basic and markup are dropped', !!odd && /^[A-Za-z0-9 &'.,?-]+$/.test(odd) && odd.indexOf('<') === -1, odd);
    ok('a trailing full stop is not doubled', R.tenantAutoBody('Smith & Sons, Inc.').indexOf('Inc. Sorry') !== -1);
    ok('NBD\'s own text is signed by Joe and NBD', /Joe Deal \/ No Big Deal Home Solutions\. Reply STOP to opt out\.$/.test(R.AUTO_BODY));
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('B. consent: another company\'s own, never NBD\'s');
  {
    const w = W.makeWorld({ clockMs: NOON });
    const R = W.load(w, 'missed-call-reply-logic.js');
    const C = require(path.join(W.FUNCTIONS, 'tcpa-consent.js'));
    ok('the company consent registry ships empty and frozen (counsel first)', Object.keys(C.COMPANY_CONSENT_TEXTS).length === 0 && Object.isFrozen(C.COMPANY_CONSENT_TEXTS));
    ok('no NBD consent version is another company\'s consent', Object.keys(C.CONSENT_TEXTS).every((v) => !C.hasCompanyConsent(coLead({ tcpaConsentText: v }), CO)));
    const tenant = { companyId: CO, name: 'Acme Roofing LLC' };
    const plan = (lead, t) => R.planAutoText({ env: ON, call: missed(), lead, nowMs: NOON, tenant: t === undefined ? tenant : t });
    ok('with the registry as shipped, nobody can be texted', plan(coLead()).reason === 'no_consent');
    standInConsent();
    const p = plan(coLead());
    ok('a registered company wording, stamped by the company\'s own form → send, in the company\'s words', p.send === true && p.to === TO && p.body === R.tenantAutoBody('Acme Roofing LLC'), JSON.stringify(p));
    ok('NBD\'s web-form consent on the company\'s lead → refused', plan(coLead({ tcpaConsentText: 'tcpa-v3-2026-10-15', tcpaConsentCompanyId: undefined })).reason === 'no_consent');
    ok('consent stamped by another company\'s form → refused', plan(coLead({ tcpaConsentCompanyId: 'co-2-other' })).reason === 'no_consent');
    ok('"true" as a string is not consent', plan(coLead({ tcpaConsent: 'true' })).reason === 'no_consent');
    ok('another company\'s lead → wrong_company', plan(coLead({ companyId: 'co-2-other' })).reason === 'wrong_company');
    ok('no company name → nothing sent', plan(coLead(), { companyId: CO, name: '' }).reason === 'no_company_name');
    ok('without a tenant the company wording is not NBD consent either', plan(coLead(), null).reason === 'no_consent');
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('C. the send decision (missed-call-autotext.js)');
  {
    const sent = [];
    const send = async (m) => { sent.push(m); return { sid: 'SM-co-' + sent.length }; };
    const run = async (docs, args) => {
      const w = W.makeWorld({ clockMs: NOON, docs: Object.assign({ 'leads/L-co': coLead() }, docs || {}) });
      const AT = W.load(w, 'missed-call-autotext.js');
      standInConsent();
      const r = await AT.maybeAutoTextMissedCall(Object.assign({ db: w.db, call: missed(), nowMs: NOON, env: ON, send, tenantKey: CO, logger: quiet }, args || {}));
      return { w, r };
    };
    const ready = { ['text_senders/' + CO]: activeSender(), ['sms_settings/' + CO]: { missedCallAutotext: true } };
    setFlag(true);
    let x = await run({ ['text_senders/' + CO]: activeSender() });
    ok('the company\'s own switch is off by default → nothing sent', x.r.reason === 'company_autotext_off' && sent.length === 0, x.r.reason);
    x = await run(ready, { tenantKey: undefined });
    ok('another company\'s lead with no company named by the caller → nothing sent', x.r.reason === 'no_tenant' && sent.length === 0, x.r.reason);
    x = await run(Object.assign({}, ready, { 'leads/L-co': coLead({ companyId: 'co-2-other' }) }));
    ok('a lead of another company → nothing sent', x.r.reason === 'wrong_company' && sent.length === 0, x.r.reason);
    x = await run(Object.assign({}, ready, { ['text_senders/' + CO]: activeSender({ companyId: 'co-2-other' }) }));
    ok('a sender record that is not this company\'s → nothing sent', x.r.reason === 'no_own_sender' && sent.length === 0, x.r.reason);
    x = await run(Object.assign({}, ready, { ['text_senders/' + CO]: activeSender({ suspended: true }) }));
    ok('a suspended sender → nothing sent', x.r.reason === 'texting_sender_not_active' && sent.length === 0, x.r.reason);
    x = await run(Object.assign({}, ready, { ['sms_settings/' + CO]: { missedCallAutotext: true, enabled: false } }));
    ok('the company\'s texting master switch off → nothing sent', x.r.reason === 'texting_switched_off' && sent.length === 0, x.r.reason);
    x = await run(Object.assign({}, ready, { 'leads/L-co': coLead({ tcpaConsentText: 'tcpa-v3-2026-10-15' }) }));
    ok('NBD\'s consent on file → nothing sent', x.r.reason === 'no_consent' && sent.length === 0, x.r.reason);
    setFlag(false);
    x = await run(ready);
    ok('the platform sender flag off → nothing sent', x.r.sent === false && sent.length === 0, x.r.reason);
    setFlag(true);
    x = await run(ready);
    ok('all clear → ONE text, in the company\'s words, to the caller', x.r.sent === true && sent.length === 1 && sent[0].to === TO && /^Hi, this is Acme Roofing LLC\./.test(sent[0].body), JSON.stringify(x.r));
    ok('send() is handed the company\'s OWN sender, and the company', sent[0].sender && sent[0].sender.companyId === CO && sent[0].sender.subaccountSid === SUB && sent[0].sender.fromE164 === CO_FROM && sent[0].companyId === CO);
    ok('the 24 h claim is the company\'s own', !!x.w.store.get('missed_call_autotext/' + CO + '__8595550134'));
    ok('the lead timeline row is written', !!x.w.store.get('leads/L-co/activity/autotext-cube_co1'));
    setFlag(false);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('D. the Twilio send (call-center.js sendTenantAutoText)');
  {
    const sender = { companyId: CO, subaccountSid: SUB, messagingServiceSid: MG, fromE164: CO_FROM };
    const args = (over) => Object.assign({ to: TO, body: 'Hi, this is Acme Roofing LLC. Reply STOP to opt out.', recipient: coLead(), companyProfile: null, nowMs: NOON, sender, companyId: CO }, over || {});
    let w = ccWorld();
    let cc = W.load(w, 'call-center.js');
    ok('flag off at deploy: the ISV secrets are not bound', cc._test.ISV_SECRETS.length === 0 && cc.callCenterIngest.__opts.secrets.every((s) => !/ISV/.test(s.name)));
    ok('flag off: refused, no Twilio client', (await throwsMsg(() => cc._test.sendTenantAutoText(args()))) === 'tenant-senders-off' && w.twilioClients.length === 0);
    setFlag(true);
    w = ccWorld();
    cc = W.load(w, 'call-center.js');
    ok('flag on at deploy: the ISV parent\'s two secrets are bound', cc._test.ISV_SECRETS.map((s) => s.name).join() === 'TWILIO_ISV_ACCOUNT_SID,TWILIO_ISV_AUTH_TOKEN'
      && cc.callCenterIngest.__opts.secrets.some((s) => s.name === 'TWILIO_ISV_ACCOUNT_SID'));
    ok('another company\'s sender → refused, no client', (await throwsMsg(() => cc._test.sendTenantAutoText(args({ companyId: 'co-2-other' })))) === 'sender-tenant-mismatch' && w.twilioClients.length === 0);
    ok('no sender → refused', (await throwsMsg(() => cc._test.sendTenantAutoText(args({ sender: null })))) === 'sender-tenant-mismatch');
    ok('a sender on NBD\'s number → refused', (await throwsMsg(() => cc._test.sendTenantAutoText(args({ sender: Object.assign({}, sender, { fromE164: NBD_FROM }) })))) === 'sender-shape' && w.twilioClients.length === 0);
    w = ccWorld({}, { TWILIO_ISV_ACCOUNT_SID: '', TWILIO_ISV_AUTH_TOKEN: '' });
    cc = W.load(w, 'call-center.js');
    ok('no ISV parent secrets → refused, never NBD\'s account instead', (await throwsMsg(() => cc._test.sendTenantAutoText(args()))) === 'twilio-isv-not-configured' && w.twilioClients.length === 0);
    w = ccWorld();
    cc = W.load(w, 'call-center.js');
    const msg = await cc._test.sendTenantAutoText(args());
    const client = w.twilioClients[0] || [];
    ok('built on the ISV parent acting on the company\'s subaccount', client[0] === PARENT && client[1] === 'parent-token' && client[2] && client[2].accountSid === SUB, JSON.stringify(client.slice(0, 1).concat([client[2]])));
    ok('never NBD\'s account', w.twilioClients.every((c) => c[0] !== NBD_ACCOUNT));
    const m = w.twilioCalls[0] || {};
    ok('from the company\'s number and Messaging Service', m.from === CO_FROM && m.messagingServiceSid === MG && m.to === TO && !!(msg && msg.sid), JSON.stringify(m));
    setFlag(false);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('E. the ingest');
  {
    const src = read('functions/call-center.js');
    ok('the tenant branch needs a tenant feed, both flags, and no NBD draft', /if \(!fd\.nbd && !callDoc\.replyDraft && process\.env\.MISSED_CALL_AUTOTEXT_ENABLED === 'true' && TenantSender\.flagOn\(process\.env\)\)/.test(src));
    ok('it names the feed\'s company and sends with the company\'s sender', /tenantKey: fd\.companyId, send: sendTenantAutoText/.test(src));
    ok('it keeps the platform automation switch and the per-run cap', (src.match(/automationStatus\(db, 'missedCallAutotext', 'sms', true\)/g) || []).length === 2);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('F. the switch and the Texting screen');
  {
    const call = async (w, token, data) => W.load(w, 'sms-dnc.js')._test.handleManageSmsCompliance({ auth: { uid: token.uid, token }, data });
    const ADMIN = { uid: 'acme-owner', companyId: CO };
    const REP = { uid: 'rep-1', companyId: CO, role: 'rep' };
    setFlag(true);
    let w = W.makeWorld({ clockMs: NOON, docs: { ['text_senders/' + CO]: activeSender({ suspended: true }) } });
    ok('ON is refused until the company\'s own sender is approved', (await throwsMsg(() => call(w, ADMIN, { action: 'setMissedCallAutotext', enabled: true }))) === 'failed-precondition' && !w.store.has('sms_settings/' + CO));
    let gs = await call(w, ADMIN, { action: 'getSettings' });
    ok('…and the screen does not offer the toggle', gs.missedCallAutotextAvailable === false && gs.missedCallAutotext === false);
    w = W.makeWorld({ clockMs: NOON, docs: { ['text_senders/' + CO]: activeSender() } });
    ok('a rep cannot change it', !!(await throwsMsg(() => call(w, REP, { action: 'setMissedCallAutotext', enabled: true }))) && !w.store.has('sms_settings/' + CO));
    ok('enabled must be a boolean', (await throwsMsg(() => call(w, ADMIN, { action: 'setMissedCallAutotext', enabled: 'yes' }))) === 'invalid-argument');
    gs = await call(w, ADMIN, { action: 'getSettings' });
    ok('own sender approved → the screen offers the toggle, off', gs.missedCallAutotextAvailable === true && gs.missedCallAutotext === false, JSON.stringify(gs));
    const r = await call(w, ADMIN, { action: 'setMissedCallAutotext', enabled: true });
    const doc = w.store.get('sms_settings/' + CO) || {};
    ok('the owner turns it on: missedCallAutotext true, the texting master switch untouched', r.ok && doc.missedCallAutotext === true && !('enabled' in doc) && doc.missedCallAutotextUpdatedBy === 'acme-owner');
    gs = await call(w, ADMIN, { action: 'getSettings' });
    ok('…and the screen shows it on', gs.missedCallAutotext === true);
    setFlag(false);
    await call(w, ADMIN, { action: 'setMissedCallAutotext', enabled: false });
    ok('OFF is always allowed, even with the platform flag off', (w.store.get('sms_settings/' + CO) || {}).missedCallAutotext === false);
    const wn = W.makeWorld({ clockMs: NOON });
    ok('NBD has its own platform switch, not this one', (await throwsMsg(() => call(wn, { uid: NBD, companyId: NBD }, { action: 'setMissedCallAutotext', enabled: true }))) === 'failed-precondition');

    // The Texting screen, run in a VM (no file-text pins): what it draws and what a flip sends.
    const screen = (settings, claims) => {
      const calls = [], listeners = {};
      const mount = { innerHTML: '', id: 'smsComplianceMount' };
      const win = {
        _userClaims: claims, _user: { uid: 'acme-owner' }, _functions: {},
        _httpsCallable: (_f, name) => async (payload) => { calls.push(payload); return { data: payload.action === 'getSettings' ? settings : payload.action === 'listDnc' ? { entries: [] } : { ok: true } }; },
        showToast: () => {}, nbdConfirm: async () => true, switchSettingsTab() {}, console,
        setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, String, Object, Array, JSON, Math, Number,
      };
      const document = { readyState: 'complete', getElementById: (id) => (id === 'smsComplianceMount' ? mount : null), addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); } };
      win.document = document; win.window = win;
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/sms-compliance-settings.js'), 'utf8'), win);
      return { win, mount, calls, listeners };
    };
    const settle = () => new Promise((r) => setImmediate(r));
    const base = { allowed: true, registered: true, enabled: true, needsRegistration: false };
    let h = screen(Object.assign({}, base, { missedCallAutotextAvailable: false }), { companyId: CO, role: 'company_admin' });
    await h.win.NBDSmsCompliance.load(); await settle();
    ok('the screen shows no missed-call toggle until the server says it is available', h.mount.innerHTML.indexOf('sccMissedCall') === -1 && h.mount.innerHTML.length > 0);
    h = screen(Object.assign({}, base, { missedCallAutotextAvailable: true, missedCallAutotext: false }), { companyId: CO, role: 'company_admin' });
    await h.win.NBDSmsCompliance.load(); await settle();
    const box = (h.mount.innerHTML.match(/<input[^>]*id="sccMissedCall"[^>]*>/) || [''])[0];
    ok('…then an admin sees it, off', !!box && box.indexOf('checked') === -1 && box.indexOf('disabled') === -1, box);
    const flip = { checked: true, disabled: false, getAttribute: () => null, matches: (sel) => sel.indexOf('data-scc-change="missedCallAutotext"') !== -1 };
    for (const fn of h.listeners.change || []) await fn({ target: flip });
    await settle();
    ok('flipping it sends setMissedCallAutotext and nothing else changes', h.calls.some((c) => c.action === 'setMissedCallAutotext' && c.enabled === true) && !h.calls.some((c) => c.action === 'setEnabled'), JSON.stringify(h.calls));
    h = screen(Object.assign({}, base, { missedCallAutotextAvailable: true, missedCallAutotext: true }), { companyId: CO, role: 'sales_rep' });
    await h.win.NBDSmsCompliance.load(); await settle();
    const repBox = (h.mount.innerHTML.match(/<input[^>]*id="sccMissedCall"[^>]*>/) || [''])[0];
    ok('a rep sees it on but cannot change it', /checked/.test(repBox) && /disabled/.test(repBox), repBox);
    const m = /js\/sms-compliance-settings\.js\?v=(\d+)/.exec(read('docs/pro/js/script-loader.js'));
    ok('cache-bust bumped (v4 or later)', !!m && Number(m[1]) >= 4);
  }

  // ═══════════════════════════════════════════════════════════════════════
  console.log('G. the campaign wording');
  {
    const L = require(path.join(W.FUNCTIONS, 'tenant-text-sender-logic.js'));
    const c = L.campaignFor({ legalName: 'Acme Roofing LLC', optInUrl: 'https://acme.example.com/estimate', privacyPolicyUrl: 'https://acme.example.com/privacy', termsUrl: 'https://acme.example.com/terms' });
    ok('the description says a missed call gets one automatic text', /call to the company is missed, the CRM sends one automatic text/.test(c.description));
    ok('a sample is the missed-call text itself', c.messageSamples.indexOf('Hi, this is Acme Roofing LLC. Sorry we missed your call. What can we help with? Reply STOP to opt out.') !== -1);
    const R = require(path.join(W.FUNCTIONS, 'missed-call-reply-logic.js'));
    ok('the sample matches what the CRM sends', c.messageSamples.indexOf(R.tenantAutoBody('Acme Roofing LLC')) !== -1);
    ok('every sample still carries STOP, and none a link', c.messageSamples.every((s) => /STOP/.test(s) && !/https?:/.test(s)) && c.hasEmbeddedLinks === false);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) console.log('Failed:\n  - ' + fails.join('\n  - '));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
