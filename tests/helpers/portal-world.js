/**
 * tests/helpers/portal-world.js — the customer-portal functions, for real, over
 * a fake Firestore and Storage. Grown out of the harness inside
 * portal-preview-not-a-view-2026-12-10.test.js so several suites can share one.
 *
 *   const PW = require('./helpers/portal-world');   // FIRST: it patches Module._load
 *   const PORTAL = require(PW.fnPath('portal.js'));
 *   PW.reset({ 'leads/l1': {...} });
 *   const res = await PW.post(PORTAL.getHomeownerPortalView, { token });
 *
 * Transactions behave like Firestore's: every document and query read inside
 * one is remembered, and if any of them changed before the commit the whole
 * function runs again. Two accepts that overlap in time therefore meet the
 * same way they do in production (see the double-acceptance suite).
 *
 * No network: fetch throws. No vendor SDK is ever called.
 */
'use strict';
const path = require('path');
const Module = require('module');
const { Writable, PassThrough } = require('stream');

const ROOT = path.join(__dirname, '..', '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);

const W = { docs: {}, ver: {}, objects: {}, pushes: [], mails: [], logs: [], seq: 0, now: null, hooks: {} };
function reset(docs) {
  W.docs = Object.assign({}, docs || {}); W.ver = {}; W.objects = {}; W.pushes = []; W.mails = []; W.logs = []; W.seq = 0; W.now = null; W.hooks = {};
}
const nowMs = () => (W.now == null ? Date.now() : W.now);

class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } }
class Timestamp {
  constructor(ms) { this._ms = ms; this.seconds = Math.floor(ms / 1000); this.nanoseconds = (ms % 1000) * 1e6; }
  toMillis() { return this._ms; }
  toDate() { return new Date(this._ms); }
  static fromMillis(ms) { return new Timestamp(ms); }
  static fromDate(d) { return new Timestamp(d.getTime()); }
  static now() { return new Timestamp(nowMs()); }
}
const FieldValue = {
  serverTimestamp: () => ({ __now: true }),
  increment: (n) => ({ __inc: n }),
  arrayUnion: (...a) => ({ __union: a }),
  arrayRemove: (...a) => ({ __remove: a }),
  delete: () => ({ __del: true }),
};
const isPlain = (x) => !!x && typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype;
function applyOne(out, k, x, merge) {
  if (isPlain(x) && x.__now) out[k] = Timestamp.now();
  else if (isPlain(x) && '__inc' in x) out[k] = (Number(out[k]) || 0) + x.__inc;
  else if (isPlain(x) && '__union' in x) {
    const cur = Array.isArray(out[k]) ? out[k].slice() : [];
    x.__union.forEach((v) => { if (!cur.some((c) => JSON.stringify(c) === JSON.stringify(v))) cur.push(v); });
    out[k] = cur;
  } else if (isPlain(x) && '__remove' in x) out[k] = (Array.isArray(out[k]) ? out[k] : []).filter((c) => !x.__remove.some((v) => JSON.stringify(v) === JSON.stringify(c)));
  else if (isPlain(x) && x.__del) delete out[k];
  else if (isPlain(x)) {
    const base = merge && isPlain(out[k]) ? Object.assign({}, out[k]) : {};
    Object.keys(x).forEach((kk) => applyOne(base, kk, x[kk], merge));
    out[k] = base;
  } else out[k] = x;
}
function applyPatch(prev, v, mode) {
  const out = mode === 'set' ? {} : Object.assign({}, prev || {});
  Object.keys(v).forEach((k) => {
    if (mode === 'update' && k.includes('.')) {
      const parts = k.split('.');
      let o = out;
      parts.slice(0, -1).forEach((p) => { o[p] = isPlain(o[p]) ? Object.assign({}, o[p]) : {}; o = o[p]; });
      applyOne(o, parts[parts.length - 1], v[k], false);
    } else applyOne(out, k, v[k], mode === 'merge');
  });
  return out;
}
function writeDoc(p, d) { if (d === undefined) delete W.docs[p]; else W.docs[p] = d; W.ver[p] = (W.ver[p] || 0) + 1; }

const field = (d, f) => String(f).split('.').reduce((o, k) => (o == null ? undefined : o[k]), d);
const cmpVal = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : v);
function match(d, [f, op, v], id) {
  const x = f === '__name__' ? id : field(d, f);
  if (op === '==') return x === v;
  if (op === 'in') return v.includes(x);
  if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
  if (x === undefined) return false;
  const a = cmpVal(x), b = cmpVal(v);
  if (op === '>') return a > b; if (op === '>=') return a >= b; if (op === '<') return a < b; if (op === '<=') return a <= b;
  if (op === '!=') return a !== b;
  throw new Error('portal-world: op ' + op);
}

function snapOf(p) {
  const d = W.docs[p];
  return { exists: d != null, id: p.split('/').pop(), ref: docRef(p), data: () => (d == null ? undefined : Object.assign({}, d)), get: (f) => field(d || {}, f) };
}
function docRef(p) {
  return {
    __doc: true, id: p.split('/').pop(), path: p,
    get: async () => { if (W.hooks.onGet) await W.hooks.onGet(p); return snapOf(p); },
    set: async (v, o) => writeDoc(p, applyPatch(W.docs[p], v, (o && o.merge) ? 'merge' : 'set')),
    create: async (v) => { if (W.docs[p]) { const e = new Error('already exists'); e.code = 6; throw e; } writeDoc(p, applyPatch({}, v, 'set')); },
    update: async (v) => { if (W.docs[p] == null) { const e = new Error('NOT_FOUND: ' + p); e.code = 5; throw e; } writeDoc(p, applyPatch(W.docs[p], v, 'update')); },
    delete: async () => writeDoc(p, undefined),
    collection: (n) => coll(p + '/' + n),
    get parent() { const s = p.split('/'); return { id: s[s.length - 2], parent: s.length > 2 ? docRef(s.slice(0, -2).join('/')) : null }; },
  };
}
function runQuery(q) {
  let keys = Object.keys(W.docs).filter((k) => (q.group
    ? k.split('/').length >= 2 && k.split('/').slice(-2)[0] === q.name
    : k.startsWith(q.name + '/') && k.slice(q.name.length + 1).indexOf('/') === -1))
    .filter((k) => q.filters.every((f) => match(W.docs[k] || {}, f, k.split('/').pop())));
  keys.sort();
  if (q.order) keys = keys.filter((k) => field(W.docs[k], q.order[0]) !== undefined).sort((a, b) => {
    const x = cmpVal(field(W.docs[a], q.order[0])), y = cmpVal(field(W.docs[b], q.order[0]));
    return (x < y ? -1 : x > y ? 1 : 0) * (q.order[1] === 'desc' ? -1 : 1);
  });
  if (q.lim != null) keys = keys.slice(0, q.lim);
  return keys;
}
function query(q) {
  const o = {
    __q: q,
    where: (f, op, v) => query(Object.assign({}, q, { filters: q.filters.concat([[typeof f === 'string' ? f : '__name__', op, v]]) })),
    orderBy: (f, d) => query(Object.assign({}, q, { order: [f, d || 'asc'] })),
    select: () => o,
    startAfter: () => o,
    limit: (n) => query(Object.assign({}, q, { lim: n })),
    count: () => ({ get: async () => ({ data: () => ({ count: runQuery(q).length }) }) }),
    get: async () => { const docs = runQuery(q).map(snapOf); return { empty: !docs.length, size: docs.length, docs, forEach: (cb) => docs.forEach(cb) }; },
  };
  return o;
}
function coll(name) {
  return Object.assign(query({ name, filters: [] }), {
    id: name.split('/').pop(), path: name,
    doc: (id) => docRef(name + '/' + (id || ('auto' + (++W.seq)))),
    add: async (v) => { const p = name + '/auto' + (++W.seq); writeDoc(p, applyPatch({}, v, 'set')); return docRef(p); },
  });
}
const DB = {
  doc: docRef, collection: coll,
  collectionGroup: (name) => query({ name, filters: [], group: true }),
  getAll: async (...refs) => Promise.all(refs.filter((r) => r && r.__doc).map((r) => r.get())),
  batch: () => {
    const ops = [];
    const b = {
      set: (r, v, o) => { ops.push(() => r.set(v, o)); return b; },
      create: (r, v) => { ops.push(() => r.create(v)); return b; },
      update: (r, v) => { ops.push(() => r.update(v)); return b; },
      delete: (r) => { ops.push(() => r.delete()); return b; },
      commit: async () => { for (const op of ops) await op(); },
    };
    return b;
  },
  runTransaction: async (fn) => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const reads = []; const writes = [];
      const see = (r) => {
        if (r.__doc) reads.push(() => (W.ver[r.path] || 0));
        else reads.push(() => runQuery(r.__q).map((k) => k + '@' + (W.ver[k] || 0)).join());
        return reads[reads.length - 1]();
      };
      const marks = [];
      const tx = {
        get: async (r) => { if (writes.length) throw new Error('Firestore transactions require all reads to be executed before all writes.'); marks.push(see(r)); const s = await r.get(); await new Promise((d) => setImmediate(d)); return s; },
        getAll: async (...refs) => Promise.all(refs.map((r) => tx.get(r))),
        set: (r, v, o) => { writes.push(() => r.set(v, o)); return tx; },
        create: (r, v) => { writes.push(() => r.create(v)); return tx; },
        update: (r, v) => { writes.push(() => r.update(v)); return tx; },
        delete: (r) => { writes.push(() => r.delete()); return tx; },
      };
      const out = await fn(tx);
      if (reads.every((f, i) => f() === marks[i])) { for (const w of writes) await w(); return out; }
      W.txRetries = (W.txRetries || 0) + 1;
    }
    throw new Error('ABORTED: too much contention');
  },
};

const bucket = {
  name: 'demo-bucket',
  file: (p, o) => {
    const obj = () => { const x = W.objects[p]; if (!x) { const e = new Error('No such object: ' + p); e.code = 404; throw e; } return x; };
    return {
      name: p, bucket, options: o,
      exists: async () => [!!W.objects[p]],
      getMetadata: async () => { const x = obj(); return [Object.assign({ size: String(x.body.length), generation: '1' }, x.meta)]; },
      setMetadata: async (m) => { const x = obj(); x.meta = Object.assign({}, x.meta, m); return [x.meta]; },
      download: async () => [Buffer.from(obj().body)],
      save: async (b, opt) => { W.objects[p] = { body: Buffer.from(b), meta: Object.assign({}, opt && opt.metadata, { contentType: opt && (opt.contentType || (opt.metadata || {}).contentType) }) }; },
      delete: async () => { delete W.objects[p]; },
      createReadStream: () => { const s = new PassThrough(); const x = W.objects[p]; setImmediate(() => (x ? s.end(Buffer.from(x.body)) : s.destroy(new Error('No such object')))); return s; },
      getSignedUrl: async () => ['https://storage.example.invalid/signed/' + p],
    };
  },
  getFiles: async (o) => [Object.keys(W.objects).filter((k) => k.startsWith((o && o.prefix) || '')).map((k) => bucket.file(k))],
};

const log = (lvl) => (...a) => { W.logs.push([lvl].concat(a)); };
const logger = { info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug'), log: log('log') };
const wrap = (o, h) => (typeof o === 'function' ? o : h);
const httpsStub = { onCall: wrap, onRequest: wrap, HttpsError };
const param = (n) => ({ name: n, value: () => '' });
const vendorSpy = (name) => new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : vendorSpy(name + '.' + String(k))),
  apply: () => { throw new Error('vendor ' + name + ' must not be called'); },
  construct: () => vendorSpy(name),
});
const trig = { onDocumentCreated: wrap, onDocumentWritten: wrap, onDocumentUpdated: wrap, onDocumentDeleted: wrap };
const PKG_STUBS = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions/logger': logger,
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': { defineSecret: param, defineString: param, defineInt: (n) => ({ name: n, value: () => 0 }), defineBoolean: (n) => ({ name: n, value: () => false }) },
  'firebase-functions/v2/firestore': trig,
  'firebase-functions/v2/storage': { onObjectFinalized: wrap, onObjectDeleted: wrap },
  'firebase-functions/v2/scheduler': { onSchedule: wrap },
  './messaging-controls': require(path.join(ROOT, 'tests/lib/messaging-controls-stub')),
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp, FieldPath: { documentId: () => '__name__' } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  'firebase-admin/auth': { getAuth: () => ({ getUser: async () => ({}) }) },
  'firebase-admin/messaging': { getMessaging: () => vendorSpy('messaging') },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  'firebase-admin': { initializeApp: () => ({}), apps: [{}], firestore: Object.assign(() => DB, { FieldValue, Timestamp }) },
  stripe: vendorSpy('stripe'), twilio: vendorSpy('twilio'), resend: { Resend: vendorSpy('resend') },
};
const limiter = {
  enforceRateLimit: async () => ({ count: 1 }), callableRateLimit: async () => true, httpRateLimit: async () => true,
  clientIp: () => '203.0.113.9', hashKey: (k) => String(k), provider: 'firestore', _upstashConfigured: false, rateLimitIpKey: (ip) => ip,
};
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: limiter,
  [fnPath('push-functions.js')]: { sendCustomNotification: async (uid, title, body, data) => { W.pushes.push({ uid, title, body, data }); return { sent: 1 }; } },
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* the real load reports it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  try { return realLoad.apply(this, arguments); } catch (e) {
    // A library a handler file loads but these suites never call (the CI job has them; a bare checkout may not).
    if (e && e.code === 'MODULE_NOT_FOUND' && ['parse5', 'pdf-lib', 'handlebars'].includes(request)) return vendorSpy(request);
    throw e;
  }
};
global.fetch = async () => { throw new Error('no network in this suite'); };

const tick = () => new Promise((r) => setImmediate(r));
async function flush(n) { for (let i = 0; i < (n || 30); i++) await tick(); }
function mkRes() {
  const chunks = [];
  const r = new Writable({ write(c, e, cb) { chunks.push(Buffer.from(c)); cb(); } });
  r.statusCode = 200; r.headers = {}; r.body = undefined; r.headersSent = false;
  r.set = (k, v) => { if (k && typeof k === 'object') Object.keys(k).forEach((x) => { r.headers[x.toLowerCase()] = k[x]; }); else r.headers[String(k).toLowerCase()] = v; return r; };
  r.setHeader = r.set; r.type = (t) => r.set('Content-Type', t); r.get = (k) => r.headers[String(k).toLowerCase()];
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.send = (b) => { r.body = b; return r; };
  r.redirect = (c, u) => { r.statusCode = c; r.set('Location', u); return r; };
  r.destroy = () => r;
  r.bytes = () => (Buffer.isBuffer(r.body) ? r.body : Buffer.concat(chunks));
  const realEnd = r.end.bind(r);
  r.end = (...a) => { try { realEnd(...a); } catch (_) { /* ended */ } return r; };
  return r;
}
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1';
function mkReq(o) {
  const h = Object.assign({ 'user-agent': UA }, (o && o.headers) || {});
  return Object.assign({ method: 'POST', body: {}, path: '/', query: {}, ip: '203.0.113.9' }, o || {}, { headers: h, get: (k) => h[String(k).toLowerCase()] });
}
async function call(handler, o) { const res = mkRes(); await handler(mkReq(o), res); await flush(); return res; }
const post = (handler, body, extra) => call(handler, Object.assign({ body }, extra || {}));
const get = (handler, p, extra) => call(handler, Object.assign({ method: 'GET', path: p }, extra || {}));

/** A signed-in caller for an onCall handler. */
const auth = (uid, claims) => ({ auth: { uid, token: Object.assign({ companyId: uid }, claims || {}) }, rawRequest: { ip: '203.0.113.9', headers: {} } });

function counter() {
  const c = { passed: 0, failed: 0, fails: [] };
  c.ok = (name, cond, detail) => {
    if (cond) { c.passed++; console.log('  ✓ ' + name); }
    else { c.failed++; c.fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
  };
  c.done = () => {
    console.log('\n' + c.passed + ' passed, ' + c.failed + ' failed');
    if (c.failed) { console.log('FAILED:\n  - ' + c.fails.join('\n  - ')); process.exit(1); }
  };
  return c;
}

const under = (prefix) => Object.keys(W.docs).filter((k) => k.startsWith(prefix));
module.exports = { ROOT, fnPath, W, reset, DB, Timestamp, FieldValue, HttpsError, bucket, post, get, call, mkReq, mkRes, flush, auth, counter, under, FILE_STUBS, PKG_STUBS, UA };
