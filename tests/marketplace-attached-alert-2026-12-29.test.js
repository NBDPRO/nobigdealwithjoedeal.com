/**
 * tests/marketplace-attached-alert-2026-12-29.test.js — a Yelp or Thumbtack request the owner would
 * otherwise never hear about (J-100):
 *   A. a past customer's request, added to their card, alerts once and opens that card;
 *   B. the watchdog re-sends a stored request nobody was told about, and flags one with no card;
 *   C. a Yelp delivery that is refused, unreadable or not saved tells the owner itself;
 *   D. the card records which channel each added request came from.
 *
 * Real modules; firebase / resend / twilio / push stubbed. Made-up people (555-01xx). Nothing is sent.
 * Run: node tests/marketplace-attached-alert-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const FN = path.join(__dirname, '..', 'functions');

let passed = 0; const fails = [];
const ok = (name, cond, detail) => { if (cond) { passed++; console.log('  ✓ ' + name); } else { fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); } };

const OWNER = 'owner-uid-test', TOKEN = 'made-up-' + 'token';
let store, seq, broken;
const rec = { emails: [], sms: [], pushes: [], logs: [] };
function reset() { store = {}; seq = 0; broken = ''; rec.emails = []; rec.sms = []; rec.pushes = []; rec.logs = []; }
const val = (x) => (x instanceof Date ? x.getTime() : x);
const col = (n) => (store[n] = store[n] || {});
const doc = (n, id) => ({
  id,
  get: async () => ({ exists: !!col(n)[id], id, data: () => (col(n)[id] ? Object.assign({}, col(n)[id]) : undefined) }),
  create: async (v) => { if (broken === n) throw new Error('unavailable'); if (col(n)[id]) throw Object.assign(new Error('6 ALREADY_EXISTS'), { code: 6 }); col(n)[id] = Object.assign({}, v); },
  update: async (v) => { Object.assign(col(n)[id], v); },
});
const query = (n, f) => ({
  where: (a, op, v) => query(n, f.concat([[a, op, v]])),
  get: async () => ({ docs: Object.keys(col(n)).filter((id) => f.every(([a, op, v]) => { const x = val(col(n)[id][a]), y = val(v); return x != null && (op === '==' ? x === y : op === '>=' ? x >= y : x <= y); })).map((id) => ({ id, ref: doc(n, id), data: () => Object.assign({}, col(n)[id]) })) }),
});
const db = {
  collection: (n) => Object.assign(query(n, []), { doc: (id) => doc(n, id), add: async (v) => { const id = 'auto' + (++seq); col(n)[id] = v; return { id }; } }),
  doc: (p) => { const i = p.lastIndexOf('/'); return doc(p.slice(0, i), p.slice(i + 1)); },
};
const log = (l) => (...a) => rec.logs.push([l, a]);
const factory = (opts, handler) => ({ __opts: opts, __handler: handler });
const stubs = {
  './messaging-controls': require('./lib/messaging-controls-stub'),
  './integrations/heartbeat': { onSchedule: factory, mainWorkRan() {} },
  'firebase-functions/v2/firestore': { onDocumentCreated: factory, onDocumentUpdated: factory },
  'firebase-functions/v2/https': { onRequest: factory },
  'firebase-functions/params': { defineSecret: (name) => ({ name, value: () => process.env[name] || 'test-' + name }) },
  'firebase-functions/v2': { logger: { info: log('info'), warn: log('warn'), error: log('error') } },
  resend: { Resend: class { constructor() { this.emails = { send: async (p) => { rec.emails.push(p); return { data: { id: 'em' }, error: null }; } }; } } },
  twilio: () => ({ messages: { create: async (p) => { rec.sms.push(p); return { sid: 'SM' }; } } }),
  './push-functions': { sendCustomNotification: async (uid, title, body, data) => { rec.pushes.push({ uid, title, body, data }); return { sent: 1, errors: [] }; } },
  'firebase-admin/firestore': { FieldValue: { serverTimestamp: () => '__ts__' }, getFirestore: () => db },
};
process.env.NBD_OWNER_UID = OWNER;
process.env.LEAD_ACK_SMS_ENABLED = 'true'; // so "never the customer" is proven by the path, not a flag
process.env.YELP_WEBHOOK_SECRET = TOKEN;
const realLoad = Module._load;
Module._load = function (request) { return Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : realLoad.apply(this, arguments); };
reset();

const LA = require(path.join(FN, 'lead-alert.js'))._internal;
const MA = require(path.join(FN, 'marketplace-alert.js'));
const ML = require(path.join(FN, 'marketplace-alert-logic.js'));
const WD = require(path.join(FN, 'lead-alert-watchdog.js'))._internal;
const Y = require(path.join(FN, 'integrations', 'yelp.js')).yelpLeadWebhook;
const M = require(path.join(FN, 'customer-match-logic.js'));

const NOW = Date.parse('2027-01-05T17:00:00Z');
const REQ = { source: 'Yelp', firstName: 'Pat', lastName: 'Example', phone: '513-555-0142', address: 'Goshen, OH 45122', notes: 'Yelp: Roof repair\nStain on the ceiling', yelpLeadId: 'y1' };
const change = (before, after, id) => ({ data: { before: { data: () => before }, after: { data: () => after } }, params: { leadId: id } });
const call = async (body, token) => {
  const out = {};
  const res = { status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; }, end() { return res; } };
  await Y.__handler({ method: 'POST', headers: { 'x-nbd-webhook-token': token === undefined ? TOKEN : token }, body, rawBody: Buffer.from(JSON.stringify(body)) }, res);
  return out;
};
const watch = () => WD.runWatchdog({ db, nowMs: NOW, live: true, alert: LA.alertJoe, ownerUid: OWNER });

(async () => {
  console.log('A. a past customer asks again');
  for (const [name, coll, trigger] of [['Yelp', 'yelp_leads', MA.leadAlertAttachedYelp], ['Thumbtack', 'thumbtack_leads', MA.leadAlertAttachedThumbtack]]) {
    reset();
    const after = Object.assign({}, REQ, { source: name, attachedLeadId: 'card9' });
    col(coll).r1 = after; col('leads').card9 = { firstName: 'Pat' };
    await trigger.__handler(change(Object.assign({}, REQ, { source: name }), after, 'r1'));
    const mail = rec.emails[0] || {}, push = rec.pushes[0] || { data: {} }, row = Object.values(col('alert_outbox'))[0] || {};
    ok(name + ': one email, one push, to the owner', rec.emails.length === 1 && rec.pushes.length === 1 && push.uid === OWNER);
    ok(name + ': the email names the channel, the job, and that the card already exists', new RegExp(name).test(mail.subject) && /Roof repair/.test(mail.html) && /already in NBD Pro/.test(mail.html), mail.subject);
    ok(name + ': the push opens the customer\'s own card', push.data.leadId === 'card9', push.data);
    ok(name + ': recorded as reached, under the request', row.collection === coll && row.leadId === 'r1' && row.pushStatus === 'sent');
    ok(name + ': nothing goes to the customer', rec.sms.every((m) => !/5135550142/.test(String(m.to))) && !rec.emails.some((e) => /example/i.test(String(e.to))));
    rec.emails = []; rec.pushes = [];
    await trigger.__handler(change(after, Object.assign({}, after, { note: 'later edit' }), 'r1'));
    await trigger.__handler(change(REQ, Object.assign({}, REQ, { note: 'not attached' }), 'r1'));
    await trigger.__handler(change(Object.assign({ isTest: true }, REQ), Object.assign({ isTest: true }, after), 'r1'));
    ok(name + ': a later edit, a request with its own card and a test delivery stay quiet', !rec.emails.length && !rec.pushes.length);
  }

  console.log('\nB. the watchdog');
  const at = (min) => new Date(NOW - min * 60000);
  reset();
  col('yelp_leads').own = Object.assign({ receivedAt: at(20) }, REQ); col('leads').yelp_leads__own = { firstName: 'Pat', source: 'Yelp', companyId: OWNER };
  col('yelp_leads').fresh = Object.assign({ receivedAt: at(5) }, REQ);
  col('thumbtack_leads').t = Object.assign({ receivedAt: at(20), isTest: true }, REQ);
  let r = await watch();
  ok('quiet for a request with its own card, one under 10 minutes old, and a test', r.missed === 0 && !rec.emails.length, r);
  reset();
  col('yelp_leads').a1 = Object.assign({ receivedAt: at(20), attachedLeadId: 'card9' }, REQ); col('leads').card9 = { firstName: 'Pat' };
  r = await watch();
  ok('an attached request nobody was told about is sent again', r.missed === 1 && r.resendReached === 1 && /MISSED ALERT/.test(rec.emails[0].subject), r);
  rec.emails = [];
  r = await watch();
  ok('once, not every 10 minutes', r.missed === 0 && !rec.emails.length, r);
  reset();
  col('yelp_leads').a2 = Object.assign({ receivedAt: at(20), attachedLeadId: 'card9' }, REQ);
  col('alert_outbox').x = { kind: 'lead-alert', collection: 'yelp_leads', leadId: 'a2', pushStatus: 'sent' };
  r = await watch();
  ok('an attached request that did reach the owner is left alone', r.reached === 1 && !rec.emails.length, r);
  reset();
  col('yelp_leads').lost = Object.assign({ receivedAt: at(20) }, REQ);
  r = await watch();
  ok('a stored lead with no card says so', r.missed === 1 && /NO CARD MADE/.test(rec.emails[0].subject) && /by hand/.test(rec.emails[0].html), rec.emails.map((e) => e.subject));
  reset();
  col('yelp_leads').other = Object.assign({ receivedAt: at(20), companyId: 'co-b' }, REQ);
  r = await watch();
  ok('another company\'s request is never sent to the owner', r.checked === 0 && !rec.emails.length, r);

  console.log('\nC. a delivery that fails');
  const LEAD = { lead_id: 'yl/1', name: 'Pat Example', phone: '513-555-0142', details: 'Leak' };
  reset();
  ok('a good delivery tells nobody here (the card alert does)', (await call(LEAD)).status === 200 && !rec.pushes.length && !Object.keys(col('notifications')).length);
  reset(); broken = 'yelp_leads';
  ok('not saved → still 500', (await call(LEAD)).status === 500);
  ok('...and the owner is told, with no customer detail', rec.pushes.length === 1 && /not saved/.test(rec.pushes[0].title) && !/Pat|0142|Leak/.test(JSON.stringify([rec.pushes, store.notifications, store.alert_outbox])), rec.pushes);
  await call(LEAD);
  ok('...once per lead, however often Zapier tries', rec.pushes.length === 1);
  reset();
  ok('no name or phone → still 400, and the owner is told', (await call({ lead_id: 'yl/2' })).status === 400 && rec.pushes.length === 1 && /could not be read/.test(rec.pushes[0].title));
  reset();
  await call(LEAD, 'wrong'); await call({ lead_id: 'zz', name: 'x' }, 'wrong');
  ok('wrong code: told once a day, not once a hit', rec.pushes.length === 1 && /refused/.test(rec.pushes[0].title), rec.pushes.length);
  reset(); await call({ hello: 1 }, 'wrong');
  ok('a stray post with no lead in it is ignored', !rec.pushes.length);
  reset(); broken = 'alert_outbox';
  ok('the failure row not writing does not stop the word getting out', (await ML.reportDeliveryFailure('not_saved', 'k')) === 'told' && rec.pushes.length === 1);
  reset();
  ok('a failed notice never throws', (await ML.reportDeliveryFailure('not_saved', 'k', { db, notify: async () => { throw new Error('down'); } })) === 'failed');
  ok('no contact detail in any log line', !/Pat|555-0142/.test(JSON.stringify(rec.logs)));

  console.log('\nD. the card keeps the channel');
  const p1 = M.attachPatch({ source: 'Referral', publicLeadId: 'x' }, { source: 'Yelp', notes: 'n' }, { sourceId: 'lead_1', label: 'Yelp', nowIso: '2027-01-05T17:00:00Z' });
  ok('the added request is recorded with its channel and time', JSON.stringify(p1.externalRequests) === JSON.stringify([{ id: 'lead_1', source: 'Yelp', at: '2027-01-05T17:00:00Z' }]) && !('source' in p1), p1.externalRequests);
  const p2 = M.attachPatch(p1, { source: 'Yelp' }, { sourceId: 'lead_2', label: 'Yelp', nowIso: '2027-02-01T00:00:00Z' });
  ok('a second one is added, not swapped in', p2.externalRequests.length === 2);
  ok('the same request twice changes nothing', M.attachPatch(p2, { source: 'Yelp' }, { sourceId: 'lead_2', label: 'Yelp' }) === null);

  console.log('\nE. wiring');
  const src = fs.readFileSync(path.join(FN, 'marketplace-alert.js'), 'utf8');
  for (const [name, coll] of [['leadAlertAttachedYelp', 'yelp_leads'], ['leadAlertAttachedThumbtack', 'thumbtack_leads']]) {
    ok(name + ' is a literal factory call (the deploy greps for it) and is in the function map',
      new RegExp('^exports\\.' + name + ' = onDocumentUpdated\\(\\{ \\.\\.\\.TRIGGER_OPTS, document: \'' + coll + '/', 'm').test(src)
      && JSON.parse(fs.readFileSync(path.join(FN, 'function-map.json'), 'utf8'))[name] === './marketplace-alert');
  }

  Module._load = realLoad;
  console.log(`\n${passed} passed, ${fails.length} failed`);
  if (fails.length) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('THREW:', e && e.stack); process.exit(1); });
