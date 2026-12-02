/**
 * tests/helpers/ds-sync-harness.js — runs the REAL Daily Success cloud sync
 * (docs/pro/daily-success/ds-firebase-sync.js) in a vm with its Firebase
 * imports stubbed by an in-memory "cloud", a virtual clock, and an offline
 * switch that behaves like the vendored Firestore 10.12.2 measured in a real
 * browser on 2026-11-14 (audit #4 repro):
 *   - offline getDocs(query)        → resolves an EMPTY snapshot, metadata.fromCache = true
 *   - offline getDocsFromServer / getDocFromServer → rejects { code: 'unavailable' }
 *   - offline writes (batch.commit / setDoc) are QUEUED and land when back online
 * set(merge) is modelled as Firestore does it: maps are merged key by key at every depth (a key that is not sent keeps its
 * value), arrays and plain values are replaced, and an EMPTY map replaces the field. opts.sharedCloud (a Map) lets two booted
 * devices share one cloud.
 * A write can also be held while "online" (opts.holdWrites = a promise; one that never resolves is a dead connection the phone
 * still calls online), and h.commits counts batch commits in flight ({ now, max }) so a test can see two pushes overlap.
 * Not a test itself (no .test.js suffix).
 *
 *   const h = boot({ storage: { nbd_dsp_v1: [...] }, cloud: { 'users/U1/ds_pages/1': {...} }, offline: true });
 *   await h.signIn('U1'); h.goOnline(); await h.advance(5000);
 *   h.cloud (Map path → doc), h.queued, h.chipEvents, h.badges, h.store
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const DS = path.join(ROOT, 'docs', 'pro', 'daily-success');

// Firestore set(ref, sent, { merge: true }) on a document that holds `have`.
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
function setMerge(have, sent) {
  const out = Object.assign({}, have);
  for (const k of Object.keys(sent)) out[k] = isMap(sent[k]) && Object.keys(sent[k]).length && isMap(have[k]) ? setMerge(have[k], sent[k]) : sent[k];
  return out;
}

function boot(opts) {
  const o = opts || {};
  const SRC = fs.readFileSync(path.join(DS, 'ds-firebase-sync.js'), 'utf8').replace(/\r\n/g, '\n');
  const L = require(path.join(DS, 'js', 'ds-sync-logic.js'));
  const store = new Map(Object.entries(o.storage || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const cloud = o.sharedCloud || new Map(Object.entries(o.cloud || {}).map(([k, v]) => [k, Object.assign({}, v)]));
  const badges = [], chipEvents = [], queued = [];
  const commits = { now: 0, max: 0, total: 0 };
  const served = [];   // served: every server collection read, { path, n docs, since }
  let offline = !!o.offline;
  let authCb = null, now = o.now || 1763100000000, nextId = 1;
  const timers = new Map();
  const listeners = {};
  const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  const fakeSetTimeout = (fn, ms) => { const id = nextId++; timers.set(id, { at: now + (ms || 0), fn }); return id; };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      let pick = null;
      for (const [id, t] of timers) if (t.at <= end && (!pick || t.at < pick.t.at)) pick = { id, t };
      if (!pick) break;
      timers.delete(pick.id); now = Math.max(now, pick.t.at); pick.t.fn(); await flush();
    }
    now = end; await flush();
  };
  const FakeDate = class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  const badge = { style: {}, _text: '', set textContent(v) { this._text = v; badges.push(v); }, get textContent() { return this._text; } };
  const document = Object.assign({ getElementById: () => null, createElement: () => badge, body: { appendChild() {} }, activeElement: null, visibilityState: 'visible',
    addEventListener(t, fn) { (listeners['d:' + t] = listeners['d:' + t] || []).push(fn); } }, o.document || {});
  let loads = 0, refreshes = 0;
  const window = Object.assign({
    NBDDsSync: L, NBDSyncChip: require(path.join(DS, 'js', 'sync-chip-logic.js')),
    dispatchEvent: (e) => { if (e.type === 'nbd-ds-sync') chipEvents.push(e.detail); return true; },
    addEventListener: (t, fn) => { (listeners['w:' + t] = listeners['w:' + t] || []).push(fn); },
    loadPages() { loads++; }, dsRefreshView() { refreshes++; },
    savePages() { return true; },
    NBDCoach: { mergeSessions: (a, b) => { const m = new Map(); for (const x of a.concat(b)) { const c = m.get(String(x.id)); if (!c || (x.mt || 0) > (c.mt || 0)) m.set(String(x.id), x); } return [...m.values()]; } },
  }, o.window || {});
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    key: (i) => [...store.keys()][i] || null,
    get length() { return store.size; },
  };
  const navigator = { get onLine() { return !offline; } };
  const unavailable = () => { const e = new Error('Failed to get document from server'); e.code = 'unavailable'; return e; };
  const docsUnder = (p) => [...cloud.entries()].filter(([k]) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/')).map(([, v]) => v);
  const qsnap = (docs, fromCache) => ({ size: docs.length, metadata: { fromCache: !!fromCache }, forEach: (fn) => docs.forEach((d) => fn({ data: () => JSON.parse(JSON.stringify(d)) })) });
  const dsnap = (d, fromCache) => ({ metadata: { fromCache: !!fromCache }, exists: () => !!d, data: () => (d ? JSON.parse(JSON.stringify(d)) : undefined) });
  // o.stamps: a server timestamp lands as a number that only goes up (the time of the write), so a query on _updatedAt can be tested
  let stampN = 0;
  const apply = (p, data, merge) => { const clean = JSON.parse(JSON.stringify(data)); if (o.stamps) Object.keys(clean).forEach((k) => { if (clean[k] === 'ts') clean[k] = now + (++stampN); }); cloud.set(p, merge && merge.fields ? Object.assign({}, cloud.get(p) || {}, ...merge.fields.map((f) => ({ [f]: clean[f] }))) : merge ? setMerge(cloud.get(p) || {}, clean) : clean); };
  // offline writes queue (the SDK's pending writes) and land when the network returns
  const write = (p, data, merge) => new Promise((resolve) => {
    const go = () => {
      if (!offline) { apply(p, data, merge); resolve(); return; }
      queued.push({ p, data: JSON.parse(JSON.stringify(data)), merge, resolve });
    };
    if (o.holdWrites) o.holdWrites.then(go); else go();
  });
  const stubs = {
    initializeApp: () => ({}), getApps: () => [], getAuth: () => ({}),
    onAuthStateChanged: (a, cb) => { authCb = cb; },
    getFirestore: () => ({}), doc: (...a) => ({ path: a.slice(1).join('/') }), collection: (...a) => ({ path: a.slice(1).join('/') }),
    // offline getDoc of a document not in the (memory) cache rejects; a cached one would come back stale (fromCache)
    getDoc: async (ref) => { if (offline) { if (o.cachedDocs && o.cachedDocs[ref.path]) return dsnap(o.cachedDocs[ref.path], true); throw unavailable(); } return dsnap(cloud.get(ref.path), false); },
    getDocFromServer: async (ref) => { if (o.holdReads) await o.holdReads; if (offline) throw unavailable(); if (o.failReads && o.failReads.test(ref.path)) { const e = new Error('read failed'); e.code = 'internal'; throw e; } return dsnap(cloud.get(ref.path), false); },
    getDocs: async (ref) => (offline ? qsnap([], true) : qsnap(docsUnder(ref.path), false)),
    getDocsFromServer: async (ref) => { if (o.holdReads) await o.holdReads; if (offline) throw unavailable(); if (o.failReads && o.failReads.test(ref.path)) { const e = new Error('read failed'); e.code = 'internal'; throw e; } return qsnap(docsUnder(ref.path), false); },
    // query(collection, where(field, '>', value)): only '>' is used (the workouts changed since the last pull)
    query: (ref, w) => ({ path: ref.path, where: w }), where: (f, op, v) => ({ f, op, v }),
    // { mergeFields: [top-level names] } (2026-12-01): each named field is replaced whole; fields not named keep their value.
    setDoc: (ref, data, opt) => write(ref.path, data, opt && Array.isArray(opt.mergeFields) ? { fields: opt.mergeFields.slice() } : !!(opt && opt.merge)),
    writeBatch: () => { const ops = []; return { set: (ref, data, opt) => { ops.push([ref.path, data, !!(opt && opt.merge)]); }, commit: () => { commits.total++; commits.max = Math.max(commits.max, ++commits.now); const done = Promise.all(ops.map(([p, d, m]) => write(p, d, m))); const end = () => { commits.now--; }; done.then(end, end); return done; } }; },
    serverTimestamp: () => 'ts', connectEmulatorsIfLocal: async () => {},
  };
  // Wrapped, not rewritten (2026-11-29 review: the shared harness stays append-only): the read above still decides offline / held /
  // failed; this applies a query's where('_updatedAt', '>', v) to what it found and records each server collection read (h.served).
  const readCollection = stubs.getDocsFromServer;
  stubs.getDocsFromServer = async (ref) => {
    await readCollection(ref);
    const w = ref.where, docs = docsUnder(ref.path).filter((d) => !w || (w.op === '>' && Number(d[w.f]) > Number(w.v)));
    served.push({ path: ref.path, n: docs.length, since: w ? w.v : null });
    return qsnap(docs, false);
  };
  const body = SRC.replace(/^import [\s\S]*?from '[^']+';\n/gm, '');
  const ctx = vm.createContext(Object.assign({ window, document, localStorage, navigator, CustomEvent: class { constructor(n, i) { this.type = n; this.detail = i && i.detail; } }, console: { log() {}, warn() {}, error() {} }, setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout, JSON, Date: FakeDate, Math, Promise, Map, Set, Object, Array, String, Number, Error }, stubs));
  vm.runInContext('(async () => {\n' + body + '\n})();', ctx, { filename: 'ds-firebase-sync.js' });
  const fire = async (key, ev) => { (listeners[key] || []).forEach((fn) => fn(ev || {})); await flush(); };
  return {
    store, cloud, queued, badges, chipEvents, commits, served, window, document, advance, flush, counts: () => ({ loads, refreshes }),
    read: (k) => { const v = store.get(k); return v == null ? null : JSON.parse(v); },
    now: () => now, setNow: (t) => { now = t; },
    signIn: async (uid) => { while (!authCb) await new Promise((r) => setImmediate(r)); // not awaited: offline, onAuth waits on queued writes exactly as the real SDK does
      const run = authCb(uid ? { uid } : null); if (run && run.catch) run.catch(() => {}); await flush(); },
    goOffline: () => { offline = true; },
    // quiet: the network is back but the page never hears 'online' (a frozen background page can miss it)
    goOnline: async (quiet) => { offline = false; const q = queued.splice(0); q.forEach((w) => { apply(w.p, w.data, w.merge); w.resolve(); }); await flush(); if (!quiet) await fire('w:online'); },
    fireWindow: (t, ev) => fire('w:' + t, ev),
    fireDocument: (t, ev) => fire('d:' + t, ev),
  };
}

module.exports = { boot, setMerge };
