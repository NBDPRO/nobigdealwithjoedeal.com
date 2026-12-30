/**
 * tests/yelp-lead-alert-2026-12-27.test.js — a new Yelp lead makes one card and
 * pages the owner once, the way a Thumbtack lead does (J-058).
 *
 * The real modules run end to end with firebase / resend / twilio stubbed:
 * yelpLeadWebhook → yelp_leads → lead-bridge-logic's mapping → leadAlertCalcom.
 * Names and numbers are made up (555-01xx). Run: node tests/yelp-lead-alert-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const FN = path.join(__dirname, '..', 'functions');

let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const OWNER = 'owner-uid-test';
const TOKEN = 'made-up-' + 'token';
const rec = { emails: [], sms: [], pushes: [], logs: [] };
const store = {};
let failWrite = false;
const log = (lvl) => (...a) => rec.logs.push([lvl, a]);
const fnFactory = (opts, handler) => ({ __opts: opts, __handler: handler });
const stubs = {
  './messaging-controls': require('./lib/messaging-controls-stub'),
  'firebase-functions/v2/firestore': { onDocumentCreated: fnFactory },
  'firebase-functions/v2/https': { onRequest: fnFactory },
  'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => process.env[name] || 'test-' + name }) },
  'firebase-functions/v2': { logger: { info: log('info'), warn: log('warn'), error: log('error') } },
  resend: { Resend: class { constructor() { this.emails = { send: async (p) => { rec.emails.push(p); return { data: { id: 'em' }, error: null }; } }; } } },
  twilio: () => ({ messages: { create: async (p) => { rec.sms.push(p); return { sid: 'SM' }; } } }),
  './push-functions': { sendCustomNotification: async (uid, title, body) => { rec.pushes.push({ uid, title, body }); return { sent: 1, failed: 0, errors: [] }; } },
  'firebase-admin/firestore': {
    FieldValue: { serverTimestamp: () => '__ts__' },
    getFirestore: () => ({ collection: (c) => ({
      add: async () => ({ id: 'obx' }),
      doc: (id) => ({
        get: async () => ({ exists: false, data: () => undefined }),
        update: async () => {},
        create: async (d) => {
          if (failWrite) throw new Error('unavailable');
          const k = c + '/' + id;
          if (store[k]) throw Object.assign(new Error('6 ALREADY_EXISTS'), { code: 6 });
          store[k] = d;
        },
      }),
    }) }),
  },
};
process.env.NBD_OWNER_UID = OWNER;
process.env.LEAD_ACK_SMS_ENABLED = 'true'; // so "never the customer" is proven by this path, not by a flag
const realLoad = Module._load;
Module._load = function (request) { return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : realLoad.apply(this, arguments); };

const Y = require(path.join(FN, 'integrations', 'yelp.js')).yelpLeadWebhook;
const YL = require(path.join(FN, 'integrations', 'yelp-logic.js'));
const L = require(path.join(FN, 'lead-bridge-logic.js'));
const LA = require(path.join(FN, 'lead-alert.js'));

const LEAD = { lead_id: 'yl/Abc-1', name: 'Pat Example', phone: '(513) 555-0142', city: 'Goshen', state: 'OH', zip: '45122',
  service: 'Roof repair', details: 'Stain on the ceiling <b>after</b> the storm', link: 'https://biz.yelp.com/leads/abc' };
async function call(body, headers = { 'x-nbd-webhook-token': TOKEN }, method = 'POST') {
  const out = { status: 0, body: null };
  const res = { status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; }, end() { return res; } };
  await Y.__handler({ method, headers, body, rawBody: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body || {})) }, res);
  return out;
}

(async () => {
  console.log('A. the receiver');
  delete process.env.YELP_WEBHOOK_SECRET;
  ok('no secret → 503 (off)', (await call(LEAD)).status === 503);
  process.env.YELP_WEBHOOK_SECRET = '__unset__';
  ok('the deploy stub counts as no secret → 503', (await call(LEAD, { 'x-nbd-webhook-token': '__unset__' })).status === 503);
  process.env.YELP_WEBHOOK_SECRET = TOKEN;
  ok('GET → 405', (await call(LEAD, undefined, 'GET')).status === 405);
  ok('no token → 401', (await call(LEAD, {})).status === 401);
  ok('wrong token → 401', (await call(LEAD, { 'x-nbd-webhook-token': 'nope' })).status === 401);
  ok('an oversize body → 413', (await call({ lead_id: 'x', name: 'y', details: 'z'.repeat(70000) })).status === 413);
  ok('no lead_id → 400 that says so', (await call({ name: 'Pat' })).body.error === 'lead_id is missing');
  ok('no name and no phone → 400', (await call({ lead_id: 'x' })).status === 400);
  ok('a body that is not JSON → 400, no throw', (await call('not json')).status === 400);
  ok('test:true → 200, nothing stored', (await call({ test: 'true' })).body.test === true);
  // alert_outbox rows are the owner being told a delivery failed (marketplace-attached-alert-2026-12-29).
  const saved = () => Object.keys(store).filter((k) => !k.startsWith('alert_outbox/'));
  ok('nothing was stored by any of those', saved().length === 0, saved());
  const first = await call(LEAD);
  const key = 'yelp_leads/lead_yl_Abc-1';
  ok('a real lead → 200, stored under its Yelp id', first.status === 200 && !!store[key], Object.keys(store));
  const again = await call(JSON.stringify(LEAD));
  ok('the same lead again → 200, not a second one', again.body.duplicate === true && saved().length === 1);
  failWrite = true;
  ok('a failed write → 500, so the sender sees it failed', (await call(Object.assign({}, LEAD, { lead_id: 'other' }))).status === 500);
  failWrite = false;
  ok('no name, phone or details in any log line', !/Pat|Example|555-0142|5135550142|ceiling/.test(JSON.stringify(rec.logs)));

  console.log('\nB. the fields');
  const raw = store[key];
  ok('name, phone and town land in the lead fields', raw.firstName === 'Pat' && raw.lastName === 'Example' && raw.phoneDigits === '5135550142' && raw.address === 'Goshen, OH 45122', raw);
  const noPhone = YL.normalizeLead({ lead_id: '2', name: 'Sam', email: 'relay@relay.example.com', link: 'https://yelp.com.evil.test/x' }).doc;
  ok('no phone → the note says to reply in Yelp', /No phone yet/.test(noPhone.notes));
  ok('Yelp\'s relay address is never saved as the customer\'s email', !('email' in noPhone) && !/relay\.example/.test(JSON.stringify(noPhone)));
  ok('a link that is not on yelp.com is dropped', noPhone.link === '' && !/evil/.test(noPhone.notes));

  console.log('\nC. the card and the alert');
  const id = L.bridgeDocId('yelp_leads', 'lead_yl_Abc-1');
  const card = L.mapPublicLeadToLead({ collection: 'yelp_leads', sourceId: 'lead_yl_Abc-1', data: raw, ownerUid: OWNER, companyId: OWNER });
  ok('the card\'s source reads Yelp, not a website lead', card.source === 'Yelp' && card.webLead === false && card.stage === 'new', { s: card.source, w: card.webLead });
  ok('no made-up lead cost on it', !('leadCost' in card));
  const fire = async (doc, leadId) => { rec.emails = []; rec.sms = []; rec.pushes = []; await LA.leadAlertCalcom.__handler({ data: { data: () => doc }, params: { leadId } }); };
  await fire(card, id);
  const mail = rec.emails[0] || {};
  ok('one email, to the owner only', rec.emails.length === 1 && Array.isArray(mail.to) && !mail.to.some((t) => /example\.com|yelp/.test(t)), mail.to);
  ok('the subject names Yelp and the customer', /Yelp: Pat Example$/.test(mail.subject || ''), mail.subject);
  ok('it carries the job, the town and the call button', /Roof repair/.test(mail.html) && /Goshen, OH 45122/.test(mail.html) && /tel:5135550142/.test(mail.html));
  ok('customer text is escaped', !/<b>after/.test(mail.html) && /&lt;b&gt;after/.test(mail.html));
  ok('one phone push, to the owner', rec.pushes.length === 1 && rec.pushes[0].uid === OWNER);
  ok('no text to the customer', rec.sms.every((m) => !/5135550142/.test(m.to)));
  for (const [name, doc, leadId] of [
    ['the same fields under another id', card, 'aB3dE5fG7hJ9'],
    ['Yelp fields under a Thumbtack id', card, L.bridgeDocId('thumbtack_leads', 'lead_yl_Abc-1')],
    ['a hand-typed Yelp lead', { firstName: 'Pat', source: 'Yelp', companyId: OWNER }, 'manual1'],
    ['a backfilled Yelp lead', Object.assign({}, card, { backfilledBy: 'script' }), id],
  ]) { await fire(doc, leadId); ok(name + ' → no alert', !rec.emails.length && !rec.sms.length && !rec.pushes.length); }

  console.log('\nD. wiring');
  const src = (f) => fs.readFileSync(path.join(FN, f), 'utf8');
  ok('leadBridgeYelp listens on yelp_leads, as a literal factory call (the deploy greps for it)', /^exports\.leadBridgeYelp = onDocumentCreated\(\{ \.\.\.TRIGGER_OPTS, document: 'yelp_leads\/\{leadId\}' \}, onLeadCreated\('yelp_leads'\)\);/m.test(src('lead-bridge.js')));
  ok('no alert trigger listens on yelp_leads (one lead, one alert)', !Object.values(LA).some((v) => v && v.__opts && /^yelp_/.test(v.__opts.document || '')));
  const map = JSON.parse(src('function-map.json'));
  ok('both functions are in function-map.json', map.yelpLeadWebhook === './integrations/yelp' && map.leadBridgeYelp === './lead-bridge');
  const rules = fs.readFileSync(path.join(FN, '..', 'firestore.rules'), 'utf8');
  ok('rules: clients cannot read, write or squat a Yelp intake', /match \/yelp_leads\/\{docId\} \{\s*allow read, write: if false;/.test(rules) && rules.includes("'^(calcom|thumbtack_leads|yelp_leads)__.*'"));

  Module._load = realLoad;
  console.log(`\n${passed} passed, ${fails.length} failed`);
  if (fails.length) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('THREW:', e && e.stack); process.exit(1); });
