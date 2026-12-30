#!/usr/bin/env node
/**
 * Thursday ↔ NBD Pro tightening (2026-12-11):
 *   A. a long call with no words caught (the transcript never reached us) alerts
 *      instead of filing quietly as "Hung up — call back?";
 *   B. "heard about us: Yelp" maps to the Yelp lead source again (Joe,
 *      2026-12-16: Yelp is active; from 2026-12-11 it mapped elsewhere);
 *   C. a throw while filing the call (lead read / writes) still sends the
 *      email + push, and the call is marked failed with routeError;
 *      alertProcessingFailure sends them when processCall itself throws;
 *   D. the missed-call auto-text skips a call Thursday answered.
 *
 * Real handlers over an in-memory Firestore (Module._load stubs).
 * Run: node tests/thursday-crm-tighten-2026-12-11.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); failed++; }
}

// ── In-memory Firestore for the Thursday processor ─────────────────────────
const docs = new Map();
function mk(p) {
  return {
    id: p.split('/').pop(), path: p,
    get: async () => ({ id: p.split('/').pop(), exists: docs.has(p), data: () => docs.get(p) }),
    create: async (v) => { if (docs.has(p)) { const e = new Error('6 ALREADY_EXISTS'); e.code = 6; throw e; } docs.set(p, Object.assign({}, v)); },
    set: async (v, o) => { docs.set(p, o && o.merge ? Object.assign({}, docs.get(p) || {}, v) : Object.assign({}, v)); },
    update: async (v) => { if (!docs.has(p)) throw new Error('NOT_FOUND'); docs.set(p, Object.assign({}, docs.get(p), v)); },
  };
}
let LEADS_THROW = false;
function query(name) {
  const q = {
    where: () => q, select: () => q, limit: () => q, orderBy: () => q,
    get: async () => {
      if (name === 'leads' && LEADS_THROW) throw new Error('DEADLINE_EXCEEDED: leads read');
      return { docs: [], size: 0, empty: true, forEach: () => {} };
    },
  };
  return q;
}
const DB = { doc: mk, collection: (name) => Object.assign(query(name), { doc: (id) => mk(name + '/' + id) }), runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, v) => r.update(v), set: (r, v) => r.set(v) }) };
const FieldValue = { serverTimestamp: () => ({ ts: true }), delete: () => ({ del: true }), increment: (n) => ({ inc: n }) };
const pushes = [];
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'firebase-admin/firestore') return { getFirestore: () => DB, FieldValue };
  if (request === 'firebase-admin/storage') return { getStorage: () => ({ bucket: () => ({ file: () => ({ save: async () => {} }) }) }) };
  if (request === './killswitch') return { getFlags: async () => ({}) };
  if (request === '../push-functions') return { sendCustomNotification: async (uid, title, body) => { pushes.push({ uid, title, body }); return { sent: 1 }; } };
  if (request === './upstash-ratelimit') return { enforceRateLimit: async () => ({ count: 1 }), clientIp: () => '203.0.113.9' };
  try { return origLoad.apply(this, arguments); }
  catch (e) {
    // A checkout without functions/node_modules: stand in for the Firebase SDK
    // so the handlers still load (CI installs the real packages).
    if (e && e.code === 'MODULE_NOT_FOUND' && /^firebase-functions/.test(request)) return FF_STUB;
    throw e;
  }
};
const noopLog = { info() {}, warn() {}, error(...a) { if (process.env.DBG) console.error(...a); }, debug() {}, log() {} };
class HttpsError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const FF_STUB = {
  onRequest: (o, fn) => fn || o, onCall: (o, fn) => fn || o, HttpsError,
  onDocumentWritten: (o, fn) => fn || o, onDocumentCreated: (o, fn) => fn || o,
  onSchedule: (o, fn) => fn || o,
  defineSecret: (name) => ({ name, value: () => '' }), defineString: (name) => ({ name, value: () => '' }),
  logger: noopLog, info() {}, warn() {}, error() {},
};
global.fetch = async () => ({ ok: false, status: 500, json: async () => ({}), headers: { get: () => 'application/json' } });
delete process.env.CALL_WATCH_ENABLED;

const T = require(path.join(ROOT, 'functions/integrations/thursday-logic.js'));
const THU = require(path.join(ROOT, 'functions/integrations/thursday.js'));
const R = require(path.join(ROOT, 'functions/missed-call-reply-logic.js'));
const AT = require(path.join(ROOT, 'functions/missed-call-autotext.js'));

(async () => {
  const none = { confidence: 'none', possible: [] };
  const silentCall = (secs) => T.normalizeCall({ call_id: 'tight' + secs, transcripts: [], call_length: secs / 60 });

  console.log('A. a long call with no words caught alerts');
  const long = T.silentExtraction(silentCall(90));
  const rLong = T.decideRoute(long, none);
  ok('90 s, no caller words → long_silent', long.long_silent === true);
  ok('…routes to the inbox WITH email + push (no SMS)', rLong.action === 'inbox' && rLong.notifyEmail && rLong.notifyPush && !rLong.notifySms, rLong);
  ok('…labelled to listen to the recording', /listen to the recording/i.test(rLong.label), rLong.label);
  const short = T.silentExtraction(silentCall(24));
  const rShort = T.decideRoute(short, none);
  ok('24 s silent wait is unchanged: inbox, no alerts', !short.long_silent && rShort.action === 'inbox' && !rShort.notifyEmail && !rShort.notifyPush);
  ok('threshold is exported (45 s)', T.LONG_SILENT_SECONDS === 45);
  const spokeLong = T.silentExtraction(T.normalizeCall({ call_id: 'tightspoke', transcripts: [{ user: 'user', text: 'Hello?' }], call_length: 2 }));
  ok('a caller who said "Hello?" is never long_silent', !spokeLong.long_silent);

  console.log('B. Yelp is a Thursday lead source again');
  ok('"found you on Yelp" maps to Yelp', T.mapHeardAboutToSource('found you on Yelp') === 'Yelp', T.mapHeardAboutToSource('found you on Yelp'));
  ok('…which is a canonical source', T.CANONICAL_SOURCES.indexOf('Yelp') !== -1);
  ok('a word that only contains the letters does not map to Yelp', T.mapHeardAboutToSource('my friend yelped about you') !== 'Yelp');
  ok('control: Thumbtack still maps', T.mapHeardAboutToSource('Thumbtack') === 'Thumbtack');

  console.log('C. a filing failure still alerts');
  const proc = THU._test.processCall;
  const id = 'tight-route-fail';
  const p = 'thursday_calls/' + T.callDocId(id);
  const call = T.normalizeCall({ call_id: id, to: T.THURSDAY_NUMBER, from: '+15135550123', inbound: true, call_length: 1.5, transcripts: [] });
  docs.set(p, Object.assign({}, T.buildPendingCallDoc(call, 'webhook'), { status: 'processing' }));
  LEADS_THROW = true;
  pushes.length = 0;
  await proc(mk(p), Object.assign({}, docs.get(p), { status: 'pending' }));
  LEADS_THROW = false;
  let d = docs.get(p);
  ok('the call is marked failed with routeError', d.status === 'failed' && /DEADLINE_EXCEEDED/.test(d.routeError || ''), { status: d.status, routeError: d.routeError });
  ok('…sits in the inbox as Needs review', d.route && d.route.action === 'inbox' && /Needs review/.test(d.route.label), d.route);
  ok('…and the push went out (email attempted)', pushes.length === 1 && !!d['notifyState.push'] && !!d['notifyState.email'], { pushes: pushes.length, keys: Object.keys(d).filter((k) => /notifyState/.test(k)) });

  const id2 = 'tight-proc-throw';
  const p2 = 'thursday_calls/' + T.callDocId(id2);
  docs.set(p2, Object.assign({}, T.buildPendingCallDoc(Object.assign({}, call, { callId: id2 }), 'webhook'), { status: 'failed' }));
  pushes.length = 0;
  await THU._test.alertProcessingFailure(mk(p2), docs.get(p2), new Error('boom'));
  d = docs.get(p2);
  ok('alertProcessingFailure sends the push and records the email attempt', pushes.length === 1 && !!d['notifyState.push'] && !!d['notifyState.email']);
  pushes.length = 0;
  await THU._test.alertProcessingFailure(mk(p2), Object.assign({}, docs.get(p2), { notify: 'suppress' }), new Error('boom'));
  ok('push and SMS text build with no extraction at all', /Thursday: Needs review/.test(T.buildPush({ extraction: null, call, route: { label: 'Needs review' } }).title) && /Needs review/.test(T.buildSmsText({ extraction: null, call, route: { label: 'Needs review' } })));
  ok('a reprocess that asked for no alerts stays quiet', pushes.length === 0);
  docs.set(p2, Object.assign({}, docs.get(p2), { notifyState: { push: { status: 'sent', sentAt: 1 }, email: { status: 'sent', sentAt: 1 } } }));
  pushes.length = 0;
  await THU._test.alertProcessingFailure(mk(p2), {}, new Error('boom'));
  ok('an alert already sent is not sent twice (re-read before sending)', pushes.length === 0);

  console.log('D. no missed-call auto-text after Thursday answered');
  const at = Date.parse('2026-12-10T17:00:00Z');
  const cube = { id: 'cube_t1', startedAtMs: at, phoneDigits: '5135550100', leadId: 'L1' };
  ok('linked to Thursday\'s copy → answered', R.thursdayAnswered(Object.assign({}, cube, { thursdayProjectionId: 'thursday_x' }), []));
  ok('Thursday call 60 s after the ring → answered', R.thursdayAnswered(cube, [{ startedAt: new Date(at + 60000) }]));
  ok('…read from a Firestore Timestamp too', R.thursdayAnswered(cube, [{ startedAt: { toMillis: () => at + 30000 } }]));
  ok('…or from the call\'s own startedAt string', R.thursdayAnswered(cube, [{ call: { startedAt: new Date(at + 90000).toISOString() } }]));
  ok('a Thursday call an hour later is a different call', !R.thursdayAnswered(cube, [{ startedAt: new Date(at + 3600000) }]));
  ok('no Thursday rows → not answered', !R.thursdayAnswered(cube, []));

  // I/O: the auto-text reads thursday_calls for the number and stops.
  const store = new Map(Object.entries(Object.assign({}, require('./lib/messaging-controls-open').OPEN_CONTROLS, {
    'leads/L1': { userId: 'O', companyId: 'O', phone: '(513) 555-0100', tcpaConsent: true, tcpaConsentText: 'tcpa-v4-2026-12-29', state: 'OH' },
    'thursday_calls/bland_calls__t1': { fromDigits: '5135550100', startedAt: new Date(at + 45000) },
  })));
  const ref = (pp) => ({
    id: pp.split('/').pop(), path: pp,
    async get() { const v = store.get(pp); return { exists: v !== undefined, id: pp.split('/').pop(), data: () => v }; },
    async set(v, o) { store.set(pp, o && o.merge ? Object.assign({}, store.get(pp) || {}, v) : v); },
    collection: (c) => coll(pp + '/' + c),
  });
  const q = (c, filters, lim) => ({
    where: (f, op, v) => q(c, filters.concat([[f, op, v]]), lim),
    orderBy: () => q(c, filters, lim), limit: (n) => q(c, filters, n),
    async get() {
      const out = [];
      for (const [k, v] of store) {
        if (k.indexOf(c + '/') !== 0 || k.slice(c.length + 1).indexOf('/') !== -1) continue;
        if (!filters.every(([f, op, x]) => (op === '==' ? v[f] === x : true))) continue;
        out.push({ id: k.split('/').pop(), data: () => v });
      }
      return { docs: lim ? out.slice(0, lim) : out, empty: !out.length, size: out.length };
    },
  });
  const coll = (c) => Object.assign({ doc: (i) => ref(c + '/' + i) }, q(c, [], 0));
  const fdb = { doc: ref, collection: coll, async runTransaction(fn) { return fn({ get: (r) => r.get(), set: (r, v, o) => r.set(v, o) }); } };
  const sent = [];
  const send = async (m) => { sent.push(m); return { sid: 'SM1' }; };
  const missed = Object.assign({}, cube, { status: 'short', direction: 'inbound', durationSec: 0 });
  const quiet = { info() {}, warn() {} };
  // NBD's own key (2026-12-15): any other key is now another company's path,
  // which asks that company's own missed-call switch first.
  const NBDK = require(path.join(ROOT, 'functions', 'sms-texting-gate.js')).NBD_OWNER_UID;
  const r = await AT.maybeAutoTextMissedCall({ db: fdb, call: missed, nowMs: at + 10 * 60000, env: { MISSED_CALL_AUTOTEXT_ENABLED: 'true', MISSED_CALL_ONE_RULE_ENABLED: 'true' }, send, tenantKey: NBDK, logger: quiet });
  ok('a consented customer Thursday just talked to gets no auto-text', !r.sent && sent.length === 0, r);
  ok('…and the reason says Thursday answered', r.reason === 'thursday_answered', r.reason);
  const r2 = await AT.maybeAutoTextMissedCall({ db: fdb, call: Object.assign({}, missed, { thursdayProjectionId: 'thursday_bland_calls__t1' }), nowMs: at + 10 * 60000, env: { MISSED_CALL_AUTOTEXT_ENABLED: 'true', MISSED_CALL_ONE_RULE_ENABLED: 'true' }, send, tenantKey: NBDK, logger: quiet });
  ok('a ring already linked to Thursday\'s copy gets no auto-text', r2.reason === 'thursday_answered' && sent.length === 0, r2);
  store.delete('thursday_calls/bland_calls__t1');
  const r3 = await AT.maybeAutoTextMissedCall({ db: fdb, call: Object.assign({}, missed, { id: 'cube_t2' }), nowMs: at + 10 * 60000, env: { MISSED_CALL_AUTOTEXT_ENABLED: 'true', MISSED_CALL_ONE_RULE_ENABLED: 'true' }, send, tenantKey: NBDK, logger: quiet });
  ok('control: with no Thursday call it goes on to the later gates', r3.reason !== 'thursday_answered' && r3.reason !== 'thursday_check_failed', r3);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
