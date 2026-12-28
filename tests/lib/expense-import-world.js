/**
 * tests/lib/expense-import-world.js: a small in-memory Firestore and the stand-ins the one-file cost
 * import needs, shared by bulk-expense-import-2026-12-27 (rules and server) and
 * bulk-expense-import-ui-2026-12-27 (the screen, in a browser). Nothing here is real data.
 */
'use strict';
const Module = require('module');
class TS { constructor(ms) { this.ms = ms; } toMillis() { return this.ms; } toDate() { return new Date(this.ms); } static fromMillis(ms) { return new TS(ms); } }
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
/** The few Firestore calls the server makes, with optimistic transactions: a commit whose reads moved is run again. */
function fakeDb() {
  const store = new Map(); let version = 0;
  const val = (v) => (v instanceof Date ? v.getTime() : v && v.toMillis ? v.toMillis() : v);
  const ref = (p) => ({ path: p, id: p.split('/').pop(), get: async () => snap(p), set: async (d) => { store.set(p, d); version++; },
    update: async (d) => { if (!store.has(p)) throw new Error('no document'); store.set(p, Object.assign({}, store.get(p), d)); version++; }, delete: async () => { store.delete(p); version++; } });
  const snap = (p) => { const d = store.get(p); return { id: p.split('/').pop(), ref: ref(p), exists: d !== undefined, data: () => (d === undefined ? undefined : Object.assign({}, d)) }; };
  const query = (name, wheres) => ({
    where: (f, op, v) => query(name, wheres.concat([[f, op, v]])), orderBy: () => query(name, wheres), select: () => query(name, wheres), doc: (id) => ref(name + '/' + id),
    get: async () => { const docs = [...store.keys()].filter((k) => k.startsWith(name + '/')).map(snap).filter((d) => wheres.every(([f, op, v]) => { const a = val(d.data()[f]), b = val(v); return a !== undefined && (op === '==' ? a === b : op === '>=' ? a >= b : a <= b); })); return { docs, size: docs.length }; },
  });
  return { store, collection: (n) => query(n, []), doc: ref,
    batch: () => { const w = []; return { delete: (r) => w.push(r), commit: async () => { for (const r of w) await r.delete(); } }; },
    runTransaction: async (fn) => {
      for (let i = 0; i < 6; i++) {
        const at = version, w = [];
        const tx = { get: (q) => q.get(), getAll: async (...r) => r.map((x) => snap(x.path)), set: (r, d) => w.push([r.path, d]), create: (r, d) => w.push([r.path, d, 'create']), update: (r, d) => w.push([r.path, d, 'update']) };
        const out = await fn(tx);
        await new Promise((r) => setTimeout(r, 1));
        if (version !== at) continue;
        w.forEach(([p, d, how]) => { if (how === 'create' && store.has(p)) throw new Error('already exists'); store.set(p, how === 'update' ? Object.assign({}, store.get(p), d) : d); });
        version++;
        return out;
      }
      throw new Error('contention');
    } };
}
/** Loads functions/expense-import.js (or another callable's file) with Firebase stood in for. W.db null = the real SDK (emulator run). */
function loadServer(W, file = 'expense-import.js') {
  const real = Module._load;
  Module._load = function (id, parent, main) {
    if (id === 'firebase-functions/v2/https') return { onCall: (o, h) => Object.assign(h, { opts: o }), HttpsError };
    if (id === 'firebase-functions/v2') return { logger: { info: (m, d) => W.logs.push(JSON.stringify(d)), error: (m, d) => W.logs.push(JSON.stringify(d)), warn() {} } };
    if (id === 'firebase-functions/params') return { defineSecret: (name) => ({ name }) };
    if (id === 'firebase-admin/firestore' && W.db) return { getFirestore: () => W.db, FieldValue: { serverTimestamp: () => new TS(Date.now()) }, Timestamp: TS };
    if (id === './shared') return { callableRateLimit: async () => {}, assertNotViewer: (c) => { if (c.role === 'viewer') throw new HttpsError('permission-denied', 'view only'); } };
    if (id === './doc-evidence') return { flagForUid: async (d, u, o) => W.flags[o.flag] === true };
    return real.apply(this, arguments);
  };
  return require('../../functions/' + file);
}
module.exports = { fakeDb, loadServer, HttpsError };
