/**
 * tests/call-filing-retry-2026-12-21.test.js — CRM sweep J-052.
 *
 * runTranscribe marked a call 'noted' first and then filed it on the
 * customer (timeline entry, follow-up task, lastContactedAt). If one of
 * those writes threw (a brief Firestore error), the run's catch put a
 * transcribe error and a strike on a call that had succeeded, and because a
 * noted call is never retried, the timeline entry and the follow-up task
 * were lost for good. Now the call goes back to 'stored' with its
 * transcript, the next run files it, and after 3 tries it stops retrying.
 *
 * Real runTranscribe, stubbed transcriber/model, in-memory Firestore (from
 * tests/call-center-provider-outage-2026-10-13.test.js).
 *
 * Run: node tests/call-filing-retry-2026-12-21.test.js
 */
'use strict';
const path = require('path');
const M = require(path.join(__dirname, '..', 'functions', 'call-center.js'));
const { runTranscribe, setDeps, OWNER, COLLECTION, CONFIG } = M._test;

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail ? '\n      ' + detail : '')); }
}
let failPaths = [];
function fakeDb(seed) {
  const docs = new Map(Object.entries(seed || {}));
  const mk = (p) => ({
    id: p.split('/').pop(), path: p,
    async get() { return { exists: docs.has(p), id: p.split('/').pop(), data: () => docs.get(p) }; },
    async set(v, opt) { if (failPaths.some((f) => p.startsWith(f))) { const e = new Error('14 UNAVAILABLE: deadline'); e.code = 14; throw e; } docs.set(p, opt && opt.merge ? Object.assign({}, docs.get(p) || {}, v) : v); },
    async update(v) { docs.set(p, Object.assign({}, docs.get(p) || {}, v)); },
    async create(v) { if (docs.has(p)) { const e = new Error('already exists'); e.code = 6; throw e; } docs.set(p, v); },
  });
  const query = (name, filters, lim) => ({
    where: (f, _op, v) => query(name, filters.concat([[f, v]]), lim),
    orderBy: () => query(name, filters, lim),
    limit: (n) => query(name, filters, n),
    get: async () => {
      const rows = [...docs.entries()].filter(([k, v]) => k.startsWith(name + '/') && k.split('/').length === 2 && filters.every(([f, val]) => v[f] === val))
        .sort((a, b) => (b[1].startedAtMs || 0) - (a[1].startedAtMs || 0)).slice(0, lim || 1e9);
      return { forEach: (fn) => rows.forEach(([k, v]) => fn({ id: k.split('/')[1], data: () => v })) };
    },
  });
  return {
    docs, doc: mk,
    collection: (name) => Object.assign(query(name, [], null), { doc: (id) => mk(name + '/' + id), add: async (v) => { const id = 'auto' + docs.size; docs.set(name + '/' + id, v); return { id }; } }),
    getAll: async (...refs) => Promise.all(refs.map((r) => r.get())),
    // Call to Close P1 (2026-11-09): runTranscribe claims each call in a transaction (the transcribe lease).
    runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, v, o) => r.set(v, o) }),
    batch: () => { const ops = []; return { update: (ref, v) => ops.push([ref, v]), commit: async () => { for (const [r, v] of ops) await r.update(v); } }; },
  };
}
const bucket = { file: (p) => ({ download: async () => [Buffer.from(String(p))], delete: async () => {} }) };
const NOW = Date.parse('2026-10-01T16:00:00Z');
const call = (id, extra) => Object.assign({ userId: OWNER, companyId: OWNER, status: 'stored', storagePath: 'calls/' + OWNER + '/cube-acr/2026-09-30/' + id + '.m4a', sizeBytes: 400000, startedAtMs: NOW - 3600e3, direction: 'inbound', contactName: 'Pat Example' }, extra);
let notesCalls = 0;
setDeps({
  transcribe: async () => ({ text: 'Hi Jo, the gutter is leaking again. Come Thursday please.', durationSec: 95 }),
  notes: async () => { notesCalls++; return { call_type: 'customer', summary: 'Gutter leaking; Jo will come Thursday.', promises: ['Come Thursday'], follow_up_date: '2026-10-02', urgent: false }; },
  push: async () => ({ sent: 1 }),
});

(async () => {
  const db = fakeDb({
    [CONFIG]: {},
    ['leads/L1']: { firstName: 'Pat', lastName: 'Example', userId: OWNER, companyId: OWNER },
    [COLLECTION + '/c1']: call('c1', { leadId: 'L1' }),
  });
  const c1 = () => db.docs.get(COLLECTION + '/c1');
  const activity = () => db.docs.get('leads/L1/activity/cube-c1');

  failPaths = ['leads/L1/activity/'];
  const r1 = await runTranscribe({ db, bucket, live: true, nowMs: NOW });
  ok('control: the filing write really failed (no timeline entry)', !activity());
  ok('the call goes back to stored, its transcript kept', c1().status === 'stored' && c1().transcriptSaved === true && /gutter/.test(c1().transcript || ''), JSON.stringify(c1()));
  ok('...with no transcribe error or strike', !c1().transcribeError && !(Number(c1().transcribeAttempts) > 0), JSON.stringify([c1().transcribeError, c1().transcribeAttempts]));
  ok('...and counts its try', c1().refileCount === 1, c1().refileCount);
  ok('the run is not stopped or failed for it', r1.state !== 'provider_outage' && !(r1.failed > 0), JSON.stringify(r1));

  failPaths = [];
  await runTranscribe({ db, bucket, live: true, nowMs: NOW + 30 * 60000 });
  ok('the next run files it on the customer', !!activity(), JSON.stringify(activity()));
  ok('...and the call reads noted', c1().status === 'noted', c1().status);
  ok('...with its follow-up task', !!db.docs.get('leads/L1/tasks/cube-c1'));

  // A filing that can never work stops after 3 tries.
  const db2 = fakeDb({ [CONFIG]: {}, ['leads/L1']: { firstName: 'Pat', userId: OWNER, companyId: OWNER }, [COLLECTION + '/c2']: call('c2', { leadId: 'L1', refileCount: 3 }) });
  failPaths = ['leads/L1/activity/'];
  await runTranscribe({ db: db2, bucket, live: true, nowMs: NOW });
  const c2 = db2.docs.get(COLLECTION + '/c2');
  ok('after 3 tries the call stays noted (no endless retries)', c2.status === 'noted' && c2.refileCount === 3, JSON.stringify([c2.status, c2.refileCount]));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
