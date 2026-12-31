/**
 * tests/crew-login-refusals-2026-12-29.test.js
 *
 * A crew login (plan item 4.3a) opens its own jobs through functions/crew-login.js and NOTHING else. This suite is the
 * default deny: it does not check a list of known doors, it walks every door there is, so a new one that forgets fails.
 *
 *   A. every callable and HTTP function functions/index.js exports is RUN with a crew token, in both shapes: the real one
 *      ({ role: 'crew', crewCompanyId }), and a worse one that also carries the company's companyId, which nothing mints.
 *      Each must refuse before it reads or writes anything of the company's. The exceptions are named below, with why.
 *   B. every allow line of firestore.rules and storage.rules is worked out for the same two tokens
 *      (tests/lib/rules-deny-walk.js, no emulator): none may ever say yes. One fact is taken as given: no stored
 *      record names a crew login as its owner (joining refuses an account that has any, every create refuses a crew).
 *      The emulator says the same in tests/firestore-rules.crew-login.test.js and storage-rules.test.js.
 *   C. the walker itself can see a hole (so B is not green because it is blind).
 *
 * Zero deps: every package is stubbed. Run: node tests/crew-login-refusals-2026-12-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? ' : ' + detail : '')); }
}

// The doors a crew login may stand in front of, and why. Adding one is a decision: write the reason.
const OURS = { crewPortal: 'their own jobs', crewPhotoAdd: 'a photo onto one of their jobs' };
// Callables with no sign-in at all: a crew login gets what a stranger gets. (Public HTTP functions are checked below:
// they never look at who is signed in.)
const NO_SIGN_IN = { validateAccessCode: 1, notifyNewLead: 1, sendVerificationCode: 1, verifyCode: 1 };

const TOKENS = {
  real: { uid: 'crew-1', role: 'crew', crewCompanyId: 'co-1', email: 'c@example.com', email_verified: true },
  worse: { uid: 'crew-1', role: 'crew', crewCompanyId: 'co-1', companyId: 'co-1', email: 'c@example.com', email_verified: true },
};

// ── A world where every document exists and is the company's ────────────
let W = { token: null, effects: [], asked: false };
const fx = (t) => W.effects.push(t);
class HttpsError extends Error { constructor(c, m) { super(m); this.code = c; } }
function vendor(name) {
  return new Proxy(function () {}, {
    get: (t, k) => (k === 'then' ? undefined : (typeof k === 'symbol' ? () => name : vendor(name + '.' + String(k)))),
    apply: () => { fx('vendor:' + name); const p = Promise.reject(new Error('stub ' + name)); p.catch(() => {}); return p; },
    construct: () => vendor(name),
  });
}
const Timestamp = { fromMillis: (ms) => ({ toMillis: () => ms, toDate: () => new Date(ms) }), fromDate: (d) => Timestamp.fromMillis(+d), now: () => Timestamp.fromMillis(Date.now()) };
const THEIRS = () => ({ companyId: 'co-1', userId: 'rep-1', uid: 'rep-1', ownerId: 'owner-1', leadId: 'lead-1', status: 'active', plan: 'growth', role: 'sales_rep', email: 'x@example.com', address: '1 Main St', enabled: true });
const snap = (p) => { const none = p === 'companies/crew-1'; return { exists: !none, id: p.split('/').pop(), ref: dref(p), data: () => (none ? undefined : THEIRS()), get: (k) => (none ? undefined : THEIRS()[k]) }; };
function dref(p) {
  const w = (t) => async () => fx(t + p);
  return { id: p.split('/').pop(), path: p, parent: { id: 'x', parent: { id: 'co-1' } }, get: async () => { fx('read:' + p); return snap(p); }, set: w('write:'), create: w('write:'), update: w('write:'), delete: w('delete:'), collection: (n) => coll(p + '/' + n), listCollections: async () => [] };
}
function query(n) {
  const o = {};
  ['where', 'orderBy', 'limit', 'limitToLast', 'startAfter', 'select', 'offset', 'startAt', 'endAt', 'endBefore'].forEach((k) => { o[k] = () => o; });
  o.get = async () => { fx('query:' + n); return { empty: true, size: 0, docs: [], forEach() {} }; };
  o.count = o.aggregate = () => ({ get: async () => { fx('query:' + n); return { data: () => ({ count: 0 }) }; } });
  return o;
}
const coll = (n) => Object.assign(query(n), { id: n, path: n, doc: (id) => dref(n + '/' + (id || 'auto')), add: async () => { fx('write:' + n); return dref(n + '/auto'); }, listDocuments: async () => [] });
const tx = () => { const t = { get: (r) => r.get(), getAll: (...r) => Promise.all(r.map((x) => x.get())) }; ['set', 'create', 'update', 'delete'].forEach((k) => { t[k] = () => { fx('write:tx'); return t; }; }); t.commit = async () => fx('batch'); return t; };
const DB = { doc: dref, collection: coll, collectionGroup: (n) => query('group:' + n), getAll: (...r) => Promise.all(r.filter((x) => x && x.get).map((x) => x.get())), settings() {}, bulkWriter: () => vendor('bulk'), batch: tx, runTransaction: async (f) => { fx('tx'); return f(tx()); } };
const logger = new Proxy({}, { get: () => () => {} });
const trigger = () => ({ kind: 'trigger' });
const triggers = new Proxy({}, { get: () => trigger });
const https = { onCall: (o, h) => ({ kind: 'call', h: h || o }), onRequest: (o, h) => ({ kind: 'http', h: h || o }), HttpsError };
const authApi = new Proxy({
  verifyIdToken: async () => { W.asked = true; return Object.assign({}, W.token); },
  getUser: async (uid) => { fx('auth:getUser'); return { uid, disabled: false, emailVerified: true, email: 'c@example.com', customClaims: Object.assign({}, W.token) }; },
}, { get: (t, k) => t[k] || (async () => { fx('auth:' + String(k)); return {}; }) });
const secret = (v) => (n) => ({ name: n, value: () => v });
const FieldValue = new Proxy({}, { get: () => () => null });
const PKG = {
  'firebase-functions/v2/https': https, 'firebase-functions/v2': { logger, https, setGlobalOptions() {} }, 'firebase-functions': { logger, https, config: () => ({}) }, 'firebase-functions/logger': logger,
  'firebase-functions/params': { defineSecret: secret(''), defineString: secret(''), defineInt: secret(0), defineBoolean: secret(false) },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp, FieldPath: { documentId: () => '__name__' }, AggregateField: vendor('agg'), Filter: vendor('filter') },
  'firebase-admin/auth': { getAuth: () => authApi }, 'firebase-admin/storage': { getStorage: () => ({ bucket: () => vendor('bucket') }) },
  'firebase-admin/messaging': { getMessaging: () => vendor('messaging') }, 'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [1], getApp: () => ({}) },
  'firebase-admin': { initializeApp() {}, apps: [1], firestore: Object.assign(() => DB, { FieldValue, Timestamp }), auth: () => authApi },
};
const FILES = {
  'integrations/upstash-ratelimit.js': { enforceRateLimit: async () => ({}), httpRateLimit: async () => true, clientIp: () => '203.0.113.9', hashKey: String, provider: 'firestore', _upstashConfigured: false },
  'integrations/sentry.js': { withSentry: (n, f) => f, captureException() {}, ensureInit() {}, installRejectionHook() {} },
  'integrations/heartbeat.js': { onSchedule: trigger, withHeartbeat: (s, h) => h, pingHeartbeat: async () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG, request)) return PKG[request];
  if (/^firebase-functions\/v2\//.test(request)) return triggers;
  if (request[0] === '.' || path.isAbsolute(request)) {
    let f = null;
    try { f = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load says so */ }
    const rel = f && path.relative(FN, f).split(path.sep).join('/');
    return rel && Object.prototype.hasOwnProperty.call(FILES, rel) ? FILES[rel] : realLoad.apply(this, arguments);
  }
  return /^node:/.test(request) || Module.builtinModules.includes(request) ? realLoad.apply(this, arguments) : vendor(request);
};
global.fetch = async (u) => { fx('fetch:' + String(u).slice(0, 50)); throw new Error('no network here'); };
process.on('unhandledRejection', () => {});

const DATA = { leadId: 'lead-1', jobId: 'j1', estimateId: 'est-1', invoiceId: 'inv-1', companyId: 'co-1', action: 'status', id: 'x1', uid: 'rep-1', email: 'z@example.com' };
function res() {
  const r = { statusCode: 200, headersSent: false };
  ['set', 'setHeader', 'append', 'header', 'type', 'vary', 'on'].forEach((k) => { r[k] = () => r; });
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = r.send = r.end = r.write = (b) => { r.body = b; return r; };
  r.redirect = () => { r.statusCode = 302; };
  return r;
}
async function run(f, token, method) {
  W = { token, effects: [], asked: false };
  const mine = W, out = {};
  const go = (async () => {
    try {
      if (f.kind === 'call') out.value = await f.h({ auth: { uid: token.uid, token }, data: Object.assign({}, DATA), rawRequest: { headers: {}, ip: '203.0.113.9' }, app: {} });
      else {
        const r = res();
        await f.h({ method, headers: { authorization: 'Bearer t', origin: 'https://nobigdealwithjoedeal.com', 'content-type': 'application/json' }, body: Object.assign({}, DATA), query: Object.assign({}, DATA), path: '/', url: '/', originalUrl: '/', get: () => '', ip: '203.0.113.9', socket: {}, rawBody: Buffer.from('{}'), on() {} }, r);
        out.status = r.statusCode; out.body = r.body;
      }
    } catch (e) { out.code = e && e.code; out.msg = e && e.message; }
  })();
  let t; await Promise.race([go, new Promise((r) => { t = setTimeout(r, 1500); })]); clearTimeout(t);
  return Object.assign(out, { effects: mine.effects, asked: mine.asked });
}

(async () => {
  console.log('A. every callable and HTTP function, run with a crew token');
  const say = console.log; console.log = console.warn = console.error = console.info = () => {};
  let idx, err = '';
  try { idx = require(path.join(FN, 'index.js')); } catch (e) { err = String(e && e.stack).split('\n').slice(0, 3).join(' | '); }
  const names = Object.keys(idx || {}).filter((n) => idx[n] && (idx[n].kind === 'call' || idx[n].kind === 'http')).sort();
  const bad = [], touched = [], signedInPublic = [], open = [];
  // tests/viewer-callables.test.js says which HTTP functions take no sign-in ('public'); this checks they mean it.
  const verdicts = fs.readFileSync(path.join(__dirname, 'viewer-callables.test.js'), 'utf8');
  const isPublic = (n) => new RegExp('\\b' + n + ": 'public'").test(verdicts);
  for (const n of names) {
    if (OURS[n] || (NO_SIGN_IN[n] && isPublic(n))) { open.push(n); continue; }
    for (const [shape, token] of Object.entries(TOKENS)) {
      for (const method of idx[n].kind === 'http' ? ['POST', 'GET'] : ['']) {
        const r = await run(idx[n], token, method);
        const where = n + (method ? ' ' + method : '') + ' [' + shape + ']';
        if (idx[n].kind === 'http' && isPublic(n)) { if (r.asked && ![401, 403].includes(r.status)) signedInPublic.push(where); continue; }
        // 405: this function does not take that method at all.
        const refused = idx[n].kind === 'call' ? r.code === 'permission-denied' : [401, 403, 405].includes(r.status);
        if (!refused) bad.push(where + ' → ' + (r.code || r.status || 'answered'));
        // Reading "is this account a member / switched on" on the way to no is fine; writing, sending or listing is not.
        const did = r.effects.filter((e) => !/^read:|^auth:getUser$/.test(e));
        if (did.length) touched.push(where + ' → ' + did[0]);
      }
    }
  }
  console.log = say;
  ok('functions/index.js loads with ' + names.length + ' callables and HTTP functions', names.length > 200, err);
  ok('every one refuses a crew login, or is on the list of exceptions above', bad.length === 0, '\n      ' + bad.join('\n      ') + '\n      Add require(\'./crew-guard\').assertNotCrew(request.auth.token) right after its sign-in check.');
  ok('none of them wrote, sent or listed anything on the way to no', touched.length === 0, '\n      ' + touched.join('\n      '));
  ok('no public HTTP function gives a signed-in crew login anything extra', signedInPublic.length === 0, signedInPublic.join(', '));
  ok('the exceptions are exactly these ' + (Object.keys(OURS).length + Object.keys(NO_SIGN_IN).length), open.sort().join() === Object.keys(OURS).concat(Object.keys(NO_SIGN_IN)).sort().join(), open.join());

  const G = require(path.join(FN, 'crew-guard.js')), S = require(path.join(FN, 'handlers/_shared.js'));
  ok('only role crew is a crew login', G.isCrew({ role: 'crew' }) && G.isCrew({ role: ' Crew ' }) && [{}, null, undefined, 'crew', { role: 'viewer' }, { role: ['crew'] }, { crewCompanyId: 'x' }].every((c) => !G.isCrew(c)));
  ok('no invite, role change or team screen can hand the role out', !S.TEAM_ROLES.includes('crew') && !S.INVITE_ALLOWED_ROLES.has('crew') && S.normalizeRole('crew') === null && S.SUBORDINATE_ROLES.has('crew'));

  console.log('B. every allow line of the rules, for the same two tokens');
  const { walk } = require('./lib/rules-deny-walk.js');
  for (const [file, least] of [['firestore.rules', 400], ['storage.rules', 50]]) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    for (const [shape, token] of Object.entries(TOKENS)) {
      const claims = Object.assign({}, token); delete claims.uid;
      const rows = walk(src, claims), yes = rows.filter((r) => r.verdict === 'open');
      ok(file + ' [' + shape + ']: none of ' + rows.length + ' allow lines can say yes', rows.length > least && yes.length === 0,
        '\n      ' + yes.map((r) => r.path + ' ' + r.ops + ': ' + r.src.replace(/\s+/g, ' ').slice(0, 90)).join('\n      ') + '\n      Start the condition with notCrew() && ( ... ), or use notViewer() on a write.');
    }
  }
  const fr = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
  ok('the crew\'s own records are closed to every browser', /match \/crew_logins\/\{loginId\} \{ allow read, write: if false; \}/.test(fr) && /match \/crew_job_access\/\{jobKey\} \{ allow read, write: if false; \}/.test(fr));
  ok('no browser can file a photo as a crew login\'s', fr.includes("request.resource.data.get('source', '') != 'crew_login'"));

  console.log('C. nobody else lost anything, and the walker can see a hole');
  const openFor = (src, claims) => walk(src, claims).filter((r) => r.verdict === 'open').length;
  const cut = fr.replace(/notCrew\(\) && /g, '').replace("in ['viewer', 'crew']", "in ['viewer']");
  for (const role of ['company_admin', 'manager', 'sales_rep', 'viewer', 'member', 'admin', null]) {
    const c = role ? { role, companyId: 'co-1' } : {};
    ok((role || 'a solo owner') + ' has the same lines open with and without the crew checks', openFor(fr, c) === openFor(cut, c) && openFor(fr, c) > 0, openFor(fr, c) + ' vs ' + openFor(cut, c));
  }
  ok('without the crew checks the walker names the open lines', openFor(cut, { role: 'crew', companyId: 'co-1' }) > 50);
  const tiny = (cond) => "service cloud.firestore {\n match /a/{id} {\n  function me() { let r = request.auth.token.get('role', ''); return r != 'viewer'; }\n  allow read: if " + cond + ";\n } }";
  const v = (cond) => walk(tiny(cond), { role: 'crew' })[0].verdict;
  ok('it reads and, or, not, in, let, absent claims and unknowns the way the rules do',
    v('true') === 'open' && v('me()') === 'open' && v('request.auth != null') === 'open' && v('resource.data.x == 1') === 'open' && v("request.auth.token.companyId == id || request.auth.uid == id") === 'open' && v('request.auth.uid == request.resource.data.userId') === 'open'
    && v('false') === 'deny' && v('!me()') === 'deny' && v("request.auth.token.role in ['viewer', 'admin'] && resource.data.x == 1") === 'deny' && v('request.auth.token.companyId == id') === 'deny' && v('request.auth == null') === 'deny' && v('request.auth.uid == resource.data.userId') === 'deny');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { process.stderr.write(String(e && e.stack) + '\n'); process.exit(1); });
