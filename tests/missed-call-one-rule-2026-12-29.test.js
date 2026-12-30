#!/usr/bin/env node
/**
 * One missed-call rule for Joe's cell and the Twilio line (Joe, 2026-12-29),
 * dark behind MISSED_CALL_ONE_RULE_ENABLED.
 *
 *   reached nobody           -> one text, right away
 *   talked to Thursday       -> no text
 *   hung up on Thursday      -> the text, as soon as her call is filed
 *   Mon to Sat, 8 AM to 6 PM -> outside it, a one-tap draft
 *   no web-form consent      -> a one-tap draft
 *   seen by two paths        -> still one text
 *
 * The real webhook handler, the real Thursday trigger and the real sender over
 * an in-memory Firestore. Every Google and Twilio package is a stub.
 * Run: node tests/missed-call-one-rule-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const Module = require('module');
process.env.NBD_OWNER_UID = 'OWNER';
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}

// ── in-memory Firestore ─────────────────────────────────────────────────────
let store = new Map();
const TS = { __ts: true };
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const put = (p, v, merge) => {
  const base = merge ? Object.assign({}, store.get(p) || {}) : {};
  for (const [k, x] of Object.entries(v)) {
    const parts = k.split('.');
    if (parts.length === 2) base[parts[0]] = Object.assign({}, base[parts[0]] || {}, { [parts[1]]: x });
    else base[k] = x;
  }
  store.set(p, base);
};
const exists6 = () => Object.assign(new Error('6 ALREADY_EXISTS: Document already exists'), { code: 6 });
const mk = (p) => ({
  id: p.split('/').pop(), path: p,
  get: async () => { const v = store.get(p); return { id: p.split('/').pop(), exists: v !== undefined, data: () => clone(v), ref: mk(p) }; },
  set: async (v, o) => put(p, v, !!(o && o.merge)),
  update: async (v) => { if (!store.has(p)) throw new Error('5 NOT_FOUND ' + p); put(p, v, true); },
  create: async (v) => { if (store.has(p)) throw exists6(); put(p, v); },
  collection: (c) => coll(p + '/' + c),
});
const query = (c, f, lim) => ({
  where: (k, op, v) => query(c, f.concat([[k, op, v]]), lim),
  orderBy: () => query(c, f, lim), select: () => query(c, f, lim), limit: (n) => query(c, f, n),
  get: async () => {
    const docs = [];
    for (const [k, v] of store) {
      if (k.indexOf(c + '/') !== 0 || k.slice(c.length + 1).includes('/')) continue;
      if (f.every(([a, op, x]) => (op === '==' ? v[a] === x : true))) docs.push({ id: k.split('/').pop(), data: () => clone(v), ref: mk(k), exists: true });
    }
    const d = lim ? docs.slice(0, lim) : docs;
    return { docs: d, size: d.length, empty: !d.length, forEach: (fn) => d.forEach(fn) };
  },
});
const coll = (c) => Object.assign(query(c, [], 0), { doc: (id) => mk(c + '/' + id) });
const DB = {
  doc: mk, collection: coll,
  batch: () => { const ops = []; return { create: (r, v) => ops.push(['c', r, v]), set: (r, v, o) => ops.push(['s', r, v, o]), update: (r, v) => ops.push(['u', r, v]),
    commit: async () => { for (const [k, r] of ops) if (k === 'c' && store.has(r.path)) throw exists6(); for (const [k, r, v, o] of ops) await (k === 'c' ? r.create(v) : k === 's' ? r.set(v, o) : r.update(v)); } }; },
  runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v, o) => { r.set(v, o); }, update: (r, v) => { r.update(v); }, create: (r, v) => { r.create(v); } }),
};

// ── stubs ───────────────────────────────────────────────────────────────────
const sent = [];
const logger = { info() {}, warn() {}, error() {}, debug() {} };
class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
const handler = (a, b) => b || a;
const STUBS = {
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue: { serverTimestamp: () => TS, delete: () => null, increment: (n) => n, arrayUnion: (...a) => a }, Timestamp: { now: () => TS, fromMillis: (n) => n } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({ file: () => ({ save: async () => {} }) }) }) },
  'firebase-admin': { firestore: () => DB, apps: [1] },
  'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => process.env[name] || '' }), defineString: (name) => ({ name, value: () => '' }) },
  'firebase-functions/v2': { logger, setGlobalOptions() {} },
  'firebase-functions/v2/https': { onRequest: handler, onCall: handler, HttpsError },
  'firebase-functions/v2/firestore': { onDocumentWritten: handler, onDocumentCreated: handler, onDocumentUpdated: handler },
  'firebase-functions/v2/scheduler': { onSchedule: handler },
  'firebase-functions': { logger },
  './killswitch': { getFlags: async () => ({}) },
  twilio: () => ({ messages: { create: async (m) => { sent.push(m); return { sid: 'SM' + sent.length }; } } }),
};
const origLoad = Module._load;
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(STUBS, request)) return STUBS[request];
  return origLoad.apply(this, arguments);
};
global.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), headers: { get: () => 'application/json' } });
const AUTH = 'tok_' + 'test_one_rule';
Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32), TWILIO_AUTH_TOKEN: AUTH, TWILIO_PHONE_NUMBER: '+19375550144' });

const R = require(path.join(FN, 'missed-call-reply-logic.js'));
const L = require(path.join(FN, 'twilio-line-logic.js'));
const TL = require(path.join(FN, 'twilio-line.js'));
const T = require(path.join(FN, 'integrations/thursday-logic.js'));
const THU = require(path.join(FN, 'integrations/thursday.js'));
const AT = require(path.join(FN, 'missed-call-autotext.js'));
const MC = require(path.join(FN, 'messaging-controls.js'));
const OptOut = require(path.join(FN, 'sms-optout.js'));

const MIN = 60000, H = 3600000;
const TUE = Date.parse('2026-12-29T19:00:00Z');   // Tuesday 2 PM Eastern
let NOW = TUE;
const realNow = Date.now;
Date.now = () => NOW;

const FROM = '+15135550100', D = '5135550100';
const LEAD = { userId: 'OWNER', companyId: 'OWNER', firstName: 'Pat', lastName: 'Example', phone: '(513) 555-0100', phoneDigits: D, state: 'OH', tcpaConsent: true, tcpaConsentText: 'tcpa-v4-2026-12-29' };
// The website request his card came from: the number as typed, and the box ticked.
const REQ = { attachedLeadId: 'A', companyId: 'OWNER', phone: '(513) 555-0100', tcpaConsent: true, tcpaConsentText: 'tcpa-v4-2026-12-29', tcpaConsentAt: 1 };
const flags = (on) => { process.env.MISSED_CALL_AUTOTEXT_ENABLED = 'true'; process.env.TWILIO_INBOUND_ENABLED = 'true'; if (on === false) delete process.env.MISSED_CALL_ONE_RULE_ENABLED; else process.env.MISSED_CALL_ONE_RULE_ENABLED = 'true'; };
function world(extra, autos) {
  store = new Map(Object.entries(clone(Object.assign({}, require('./lib/messaging-controls-open').OPEN_CONTROLS, {
    'messaging_controls/automations': Object.assign({ missedCallAutotext: true, twilioInbound: true }, autos || {}),
    'sms_settings/OWNER': { registered: true }, 'leads/A': LEAD, 'contact_leads/r1': REQ,
  }, extra || {}))));
  sent.length = 0;
  if (MC._resetCache) MC._resetCache(); else NOW += 11000;   // the controls are cached for 10 s
}
let n = 0;
async function twilioMiss(from, status) {
  const params = { CallSid: 'CA' + String(++n).padStart(32, '0'), From: from || FROM, To: '+19375550144', DialCallStatus: status || 'no-answer', DialCallDuration: '0' };
  const p = '/api/twilio/voice-status';
  const req = { method: 'POST', headers: { host: 'x', 'x-twilio-signature': L.computeSignature(AUTH, 'https://nobigdealwithjoedeal.com' + p, params) }, body: params, originalUrl: p };
  const res = { statusCode: 200, set() { return res; }, status(c) { res.statusCode = c; return res; }, send(b) { res.body = b; return res; }, json(b) { res.body = JSON.stringify(b); return res; } };
  await TL._internal.handleVoiceDialStatus(req, res, { db: DB, authToken: AUTH });
  return { res, row: () => store.get('phone_calls/twilio_' + params.CallSid), req };
}
async function thursday(o) {
  const id = 'call-rule-' + (++n);
  const start = o.startedAtMs || NOW - 30000;
  const p = 'thursday_calls/' + T.callDocId(id);
  const words = o.says ? [{ user: 'user', text: o.says }] : [];
  const call = T.normalizeCall({ call_id: id, to: T.THURSDAY_NUMBER, from: o.from || FROM, inbound: true, call_length: (o.secs == null ? 5 : o.secs) / 60, started_at: new Date(start).toISOString(), transcripts: words, concatenated_transcript: o.says || '' });
  store.set(p, Object.assign({}, T.buildPendingCallDoc(call, o.source || 'webhook'), { status: o.status || 'pending' }, o.extra || {}));
  await THU.thursdayCallProcess({ params: { docId: T.callDocId(id) }, data: { after: { id: T.callDocId(id), exists: true, data: () => clone(store.get(p)), ref: mk(p) } } });
  return { doc: store.get(p), row: store.get('phone_calls/thursday_' + id), id };
}

(async () => {
  console.log('A. the words');
  const B = R.ONE_RULE_BODY;
  ok('one text long, plain characters', B.length <= 160 && /^[\x20-\x7e]*$/.test(B), String(B.length));
  ok('signed the way Joe signs, with the way out', /Joe Deal \/ No Big Deal Home Solutions/.test(B) && /Reply STOP to opt out\.$/.test(B));

  console.log('B. off = nothing new');
  flags(false); world();
  let r = await twilioMiss();
  ok('switch off: a missed Twilio call files its row and sends nothing', r.res.statusCode === 200 && !!r.row() && !r.row().replyDraft && sent.length === 0);
  let t = await thursday({});
  ok('switch off: a hang-up on Thursday sends nothing and leaves no draft', t.doc.status === 'processed' && sent.length === 0 && !(t.row && t.row.replyDraft));
  const env0 = { MISSED_CALL_AUTOTEXT_ENABLED: 'true' };
  const cube = { id: 'cube_1', source: 'cube_acr', channel: 'call', direction: 'inbound', status: 'short', durationSec: 0, phoneDigits: D, leadId: 'A', startedAtMs: NOW - 20 * MIN };
  // 2026-12-30 (J-097): the older path lacks the registration's hours and one-hour limits, so it never texts.
  ok('switch off: the older path sends nothing, in or out of hours', [TUE, TUE + 5 * H].every((t) => { const p = R.planAutoText({ env: env0, call: Object.assign({}, cube, { startedAtMs: t - 20 * MIN }), lead: LEAD, nowMs: t }); return p.send === false && p.reason === 'one_rule_required'; }));
  world(); const oldRun = await AT.maybeAutoTextMissedCall({ db: DB, call: cube, nowMs: NOW, env: env0, send: async (m) => { sent.push(m); return { sid: 'SMx' }; }, tenantKey: 'OWNER', logger });
  ok('...the whole send path agrees: nothing sent, no claim spent', oldRun.reason === 'one_rule_required' && sent.length === 0 && ![...store.keys()].some((k) => k.startsWith('missed_call_autotext/')), oldRun);
  ok('it is not switched on in the committed settings', !/^MISSED_CALL_ONE_RULE_ENABLED=/m.test(fs.readFileSync(path.join(FN, '.env.nobigdeal-pro'), 'utf8')));

  console.log('C. the Twilio line');
  flags(); world();
  r = await twilioMiss();
  ok('reached nobody: one text, to the caller, from the line, in the new words', sent.length === 1 && sent[0].to === FROM && sent[0].from === '+19375550144' && sent[0].body === B, sent);
  ok('the caller still hears the usual goodbye', /Sorry we missed your call/.test(r.res.body));
  await TL._internal.handleVoiceDialStatus(r.req, { set() { return this; }, status() { return this; }, send() { return this; }, json() { return this; } }, { db: DB, authToken: AUTH });
  ok('Twilio delivering the same call again: still one text', sent.length === 1);
  world(); r = await twilioMiss(FROM, 'completed');
  ok('answered: no text', sent.length === 0);

  console.log('D. Thursday');
  world(); t = await thursday({ secs: 5 });
  ok('hung up on her without a word: one text', t.doc.route.label === 'Hung up — call back?' && sent.length === 1 && sent[0].to === FROM && sent[0].body === B, { label: t.doc.route && t.doc.route.label, sent });
  world(); t = await thursday({ secs: 1 });
  ok('gone before she could greet them: one text', sent.length === 1);
  world(); t = await thursday({ secs: 50, says: 'Hi, my roof is leaking over the kitchen after the storm last night, can someone come look at it today' });
  ok('talked to her: no text, even when her notes could not be read', sent.length === 0);
  world(); t = await thursday({ secs: 90 });
  ok('a long call with no transcript is not a hang-up: no text', sent.length === 0);
  world(); await thursday({ secs: 5, status: 'reprocess' });
  ok('reading an old call again never texts', sent.length === 0);
  world(); await thursday({ secs: 5, source: 'backfill' });
  ok('a backfilled call never texts', sent.length === 0);
  world(); await thursday({ secs: 5, extra: { notify: 'suppress' } });
  ok('a call asked to stay quiet never texts', sent.length === 0);

  console.log('E. one text, however many paths see the call');
  world(); await thursday({ secs: 5 }); await twilioMiss();
  ok('Thursday, then the Twilio line: one text', sent.length === 1);
  const envOn = process.env;
  const send = async (m) => { sent.push(m); return { sid: 'SMx' }; };
  const ingest = (c) => AT.maybeAutoTextMissedCall({ db: DB, call: Object.assign({}, cube, { startedAtMs: NOW - 20 * MIN }, c), nowMs: NOW, env: envOn, send, tenantKey: 'OWNER', logger });
  let i = await ingest({ startedAtMs: NOW - 40000, thursdayProjectionId: 'thursday_x' });
  ok('…then the Call Center recording of it: still one', sent.length === 1 && i.sent === false, i.reason);

  console.log('F. the recording from his cell (every 30 minutes)');
  const talked = { 'thursday_calls/x': { fromDigits: D, status: 'processed', startedAt: NOW - 20 * MIN, extraction: { caller_type: 'new_lead' } } };
  const hung = { 'thursday_calls/x': { fromDigits: D, status: 'processed', startedAt: NOW - 20 * MIN, extraction: { caller_type: 'silent' } } };
  const at = (rows) => { for (const k of Object.keys(rows)) store.get(k).startedAt = NOW - 20 * MIN; };
  world(talked); at(talked); i = await ingest({}); ok('talked to Thursday: no text', i.reason === 'thursday_answered' && !sent.length, i.reason);
  world(hung); at(hung); i = await ingest({ thursdayProjectionId: 'thursday_x' }); ok('hung up on her: text', i.sent === true, i.reason);
  world({ 'thursday_calls/x': Object.assign({}, hung['thursday_calls/x'], { status: 'processing', extraction: null }) }); at(hung); i = await ingest({}); ok('her call is still being read: no text', i.reason === 'thursday_answered', i.reason);
  world(); i = await ingest({}); ok('nobody at all: text', i.sent === true, i.reason);
  world(); i = await ingest({ durationSec: 9 }); ok('nine seconds of talk could be Joe answering: no text', i.reason === 'maybe_answered', i.reason);
  world(); i = await ingest({ startedAtMs: NOW - 4 * MIN }); ok('four minutes ago: she may be on the phone with them, no text', i.reason === 'too_soon_to_tell', i.reason);
  world(); i = await ingest({ startedAtMs: NOW - 70 * MIN }); ok('over an hour old: no text', i.reason === 'stale', i.reason);

  console.log('G. everyone else is a one-tap draft');
  world({ 'leads/A': Object.assign({}, LEAD, { tcpaConsent: undefined }) });
  r = await twilioMiss();
  ok('a customer who never agreed to texts: no text, a draft on the call', sent.length === 0 && R.isSafeSmsHref((r.row().replyDraft || {}).smsHref), r.row());
  ok('...signed his way, with no STOP line, since he sends it from his own phone', r.row().replyDraft.body === R.ONE_RULE_DRAFT && !/roof|STOP|inspection/i.test(R.ONE_RULE_DRAFT));
  const only = async (extra) => { world(extra); const x = await twilioMiss(); return sent.length === 0 && !!x.row().replyDraft; };
  ok('agreed with one number, called from the card\'s second number: a draft', await only({ 'leads/A': Object.assign({}, LEAD, { phone: '(513) 555-0199', phoneDigits: '5135550199', altPhone: FROM }), 'contact_leads/r1': Object.assign({}, REQ, { phone: '(513) 555-0199' }) }));
  ok('a rep changed the phone on the card: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { phone: '(513) 555-0199' }) }));
  ok('no request on file for the number: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { attachedLeadId: 'B' }) }));
  ok('the request was another company\'s: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { companyId: 'oaks' }) }));
  // 2026-12-30 (J-097): only the wording that names the missed-call text counts.
  const V = require(path.join(FN, 'tcpa-consent.js'));
  const named = Object.keys(V.CONSENT_TEXTS).filter((v) => /automated text if we miss a call/.test(V.CONSENT_TEXTS[v]));
  ok('three wordings name the missed-call text', named.length === 3 && named.every((v) => /-v4-/.test(v)), named);
  for (const v of Object.keys(V.CONSENT_TEXTS)) {
    const both = { 'leads/A': Object.assign({}, LEAD, { tcpaConsentText: v }), 'contact_leads/r1': Object.assign({}, REQ, { tcpaConsentText: v }) };
    const oldPath = R.planAutoText({ env: env0, call: cube, lead: both['leads/A'], nowMs: TUE });
    if (named.includes(v)) {
      world(both); await twilioMiss();
      ok(v + ' names it: text, and only under the one rule', sent.length === 1 && oldPath.reason === 'one_rule_required', oldPath.reason);
    } else ok(v + ' never named it: a draft, and nothing on the old rule either', (await only(both)) && oldPath.send === false, oldPath);
  }
  ok('an unknown wording: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { tcpaConsentText: 'tcpa-v9-2030-01-01' }) }));
  ok('no wording on file: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { tcpaConsentText: undefined }) }));
  world({ 'leads/A': Object.assign({}, LEAD, { tcpaConsentText: 'tcpa-v2-2026-10-05' }), 'contact_leads/r0': Object.assign({}, REQ, { tcpaConsentText: 'tcpa-v2-2026-10-05' }) });
  await twilioMiss();
  ok('an old card whose newer request has the new wording: text', sent.length === 1);
  for (const v of ['tcpa-storm-alerts-v2-2026-10-05', 'tcpa-storm-alerts-v3-2026-10-15']) {
    ok(v + ' on the card: a draft', await only({ 'leads/A': Object.assign({}, LEAD, { tcpaConsentText: v }) }));
    ok(v + ' on the request: a draft', await only({ 'contact_leads/r1': Object.assign({}, REQ, { attachedLeadId: 'B' }), 'storm_alert_subscribers/s1': Object.assign({}, REQ, { tcpaConsentText: v }) }));
  }
  world({ 'contact_leads/r1': Object.assign({}, REQ, { attachedLeadId: 'B' }), 'leads/contact_leads__r9': LEAD, 'contact_leads/r9': Object.assign({}, REQ, { attachedLeadId: undefined }) });
  store.delete('leads/A'); r = await twilioMiss();
  ok('a card made straight from the request: text', sent.length === 1, r.row());
  world(); r = await twilioMiss('+15135550177');
  ok('a new caller on the Twilio line: no text, a draft', sent.length === 0 && !!r.row().replyDraft);
  world(); t = await thursday({ secs: 5, from: '+15135550177' });
  ok('a new caller who hung up on Thursday: no text, a draft', sent.length === 0 && !!store.get('phone_calls/thursday_' + t.id).replyDraft);
  const slot = async (iso) => { NOW = Date.parse(iso); world(); const x = await twilioMiss(); const o = { texts: sent.length, draft: !!x.row().replyDraft }; return o; };
  const isText = (o) => o.texts === 1 && !o.draft, isDraft = (o) => o.texts === 0 && o.draft;
  ok('Saturday 5:30 PM: text', isText(await slot('2027-01-02T22:30:00Z')));
  ok('Saturday 6:00 PM: draft', isDraft(await slot('2027-01-02T23:00:30Z')));
  ok('Sunday noon: draft', isDraft(await slot('2027-01-03T17:00:00Z')));
  ok('Monday 7:55 AM: draft', isDraft(await slot('2027-01-04T12:55:00Z')));
  ok('Monday 8:01 AM: text', isText(await slot('2027-01-04T13:01:00Z')));
  NOW = TUE;

  console.log('H. never against a no');
  world({ ['sms_opt_outs/' + OptOut.optOutKey(FROM)]: { phone: FROM } });
  r = await twilioMiss();
  ok('on the STOP list: no text and no draft', sent.length === 0 && !r.row().replyDraft);
  world({ 'leads/A': Object.assign({}, LEAD, { doNotContact: true, tcpaConsent: undefined }) });
  r = await twilioMiss();
  ok('marked do not contact: no text and no draft', sent.length === 0 && !r.row().replyDraft);
  const NO = { tcpaConsent: false, tcpaConsentAt: undefined, createdAt: TUE - 90 * 24 * H };
  world({ 'leads/A': Object.assign({}, LEAD, NO) }); r = await twilioMiss();
  ok('left the texting box unticked: no text and no draft', sent.length === 0 && !!r.row() && !r.row().replyDraft);
  NOW = Date.parse('2027-01-03T17:00:00Z'); world({ 'leads/A': Object.assign({}, LEAD, NO) }); r = await twilioMiss(); NOW = TUE;
  ok('...on a Sunday too, when no text was tried', sent.length === 0 && !r.row().replyDraft);
  world({}, { missedCallAutotext: false }); r = await twilioMiss();
  ok('his console switch off: a draft, no text', sent.length === 0 && !!r.row().replyDraft);
  world({}, { missedCallAutotext: true, maxPerRun: 0 }); await twilioMiss();
  ok('allowance set to none: no text', sent.length === 0);
  world({ 'messaging_controls/global': { customerSendsEnabled: false, smsEnabled: true } }); await twilioMiss();
  ok('the master switch off: no text', sent.length === 0);
  world(); process.env.TWILIO_INBOUND_ENABLED = 'false';
  t = await thursday({ secs: 5 });
  ok('nobody reading replies on the line: no text', sent.length === 0);

  Date.now = realNow;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
