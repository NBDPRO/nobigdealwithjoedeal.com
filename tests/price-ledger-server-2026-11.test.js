/**
 * tests/price-ledger-server-2026-11.test.js
 *
 * functions/price-ledger.js (priceLedgerSave, priceLedgerRecord) and
 * functions/price-ledger-store.js driven for real against stubbed firebase modules
 * (the receipt-inbox-server idiom): an in-memory Firestore, a fake Auth and a fake
 * rate limiter. shared.js, handlers/_shared.js and tenant-guard.js are the real files.
 * Nothing reaches a network.
 *
 * Every price is synthetic (a multiple of 1111), the supplier is fictional and every
 * SKU starts TEST-. tests/price-fixture-privacy.test.js scans this file.
 *
 * Guards:
 *   - the gates run before any write, on both callables: signed in, ghost, viewer,
 *     rate limit, role, flag
 *   - who may do what: a manager records but never saves; a rep, a member and a
 *     viewer do neither; nobody can name another company
 *   - provenance is the server's: a manager's typed price is a note, and a caller
 *     can not create an API or shelf row or set compare / attested / latest
 *   - limits: 500 rows a call, 5000 a company a day
 *   - the write path is idempotent: duplicates, a retry, two appends at once, a void
 *     and a re-record
 *   - a file of several suppliers' prices is saved once, refused to everyone but the owner and
 *     company admins, and undone as one, with nothing done since then lost
 *   - the save operations write named fields, never `latest`, and audit what they should
 *
 * Needs functions/node_modules. Run: node tests/price-ledger-server-2026-11.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const FUNCTIONS = path.join(__dirname, '..', 'functions');
const fnPath = (rel) => path.join(FUNCTIONS, rel);
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pricing', 'ledger-basic.json'), 'utf8'));

// ── the world ────────────────────────────────────────────────────────
let W;
const LOGS = [];
function reset() {
  W = { docs: {}, effects: [], seq: 0, clock: 1000, limited: false, failReads: null, disabled: {} };
  W.docs['companies/co-a'] = { ownerId: 'u_boss' };
  W.docs['companies/ghost1'] = { ownerId: 'u_newowner' };
  W.docs['feature_flags/_default'] = { supplierPricing: false };
  ['u_owner', 'u_boss', 'u_ca', 'u_mgr', 'u_rep', 'u_member', 'u_viewer', 'u_plat', 'ghost1', 'u_norole', 'u_submgr'].forEach((u) => { W.docs['feature_flags/' + u] = { supplierPricing: true }; });
  LOGS.length = 0;
  require(fnPath('tenant-guard.js'))._resetCache();
}
const fx = (t) => { W.effects.push(t); };
const writes = () => W.effects.filter((e) => /^(create|update|set|delete):/.test(e));
const writesUnder = (prefix) => writes().filter((e) => e.split(':')[1].indexOf(prefix) === 0);

class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } }
const FieldValue = { serverTimestamp: () => ({ __fv: 'ts' }), increment: (n) => ({ __fv: 'inc', n }), delete: () => ({ __fv: 'delete' }) };
const Timestamp = { fromMillis: (ms) => ({ toMillis: () => ms }), now: () => ({ toMillis: () => Date.now() }) };
const applyVals = (prev, v) => {
  const out = Object.assign({}, prev || {});
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (x && x.__fv === 'ts') { const at = ++W.clock; out[k] = { toMillis: () => at }; }
    else if (x && x.__fv === 'inc') out[k] = (Number(out[k]) || 0) + x.n;
    else out[k] = x;
  }
  return out;
};
function snapOf(p) { const d = W.docs[p]; return { exists: d != null, id: p.split('/').pop(), ref: docRef(p), data: () => (d == null ? undefined : Object.assign({}, d)) }; }
function docRef(p) {
  return {
    id: p.split('/').pop(), path: p,
    get: async () => { if (W.failReads && p.indexOf(W.failReads) === 0) throw new Error('read failed'); return snapOf(p); },
    create: async (v) => {
      if (W.docs[p] != null) { const e = new Error('6 ALREADY_EXISTS: Document already exists'); e.code = 6; throw e; }
      fx('create:' + p); W.docs[p] = applyVals({}, v);
    },
    set: async (v, o) => { fx('set:' + p); W.docs[p] = (o && o.merge) ? applyVals(W.docs[p], v) : applyVals({}, v); },
    update: async (v) => { if (W.docs[p] == null) throw new Error('5 NOT_FOUND'); fx('update:' + p); W.updates = (W.updates || []).concat([{ path: p, keys: Object.keys(v) }]); W.docs[p] = applyVals(W.docs[p], v); },
    delete: async () => { fx('delete:' + p); delete W.docs[p]; },
  };
}
const msOf = (v) => (v && typeof v.toMillis === 'function') ? v.toMillis() : v;
function query(colPath, filters, order, lim) {
  return {
    where: (f, op, v) => query(colPath, filters.concat([[f, op, v]]), order, lim),
    orderBy: (f, dir) => query(colPath, filters, [f, dir || 'asc'], lim),
    limit: (n) => query(colPath, filters, order, n),
    get: async () => {
      let paths = Object.keys(W.docs).filter((p) => p.indexOf(colPath + '/') === 0 && p.slice(colPath.length + 1).indexOf('/') === -1);
      paths = paths.filter((p) => filters.every(([f, , v]) => f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), W.docs[p]) === v));
      if (order) paths.sort((a, b) => { const x = msOf(W.docs[a][order[0]]), y = msOf(W.docs[b][order[0]]); return order[1] === 'desc' ? y - x : x - y; });
      if (lim) paths = paths.slice(0, lim);
      const docs = paths.map(snapOf);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  };
}
let TX_CHAIN = Promise.resolve();
const DB = {
  doc: docRef,
  collection: (n) => Object.assign(query(n, [], null, 0), { doc: (id) => docRef(n + '/' + (id || 'auto' + (++W.seq))) }),
  getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
  // Serialized, like Firestore's retry of contended transactions: two never interleave.
  runTransaction: (fn) => {
    const run = TX_CHAIN.then(() => {
      const tx = { get: (r) => r.get(), set: (r, v, o) => { r.set(v, o); return tx; }, update: (r, v) => { r.update(v); return tx; } };
      return fn(tx);
    });
    TX_CHAIN = run.catch(() => {});
    return run;
  },
};
const logger = { info: (...a) => LOGS.push(JSON.stringify(a)), warn: (...a) => LOGS.push(JSON.stringify(a)), error: (...a) => LOGS.push(JSON.stringify(a)), debug: () => {}, log: () => {} };
const httpsStub = { onCall: (o, h) => ({ __opts: o, __handler: typeof o === 'function' ? o : h }), onRequest: (o, h) => ({ __opts: o, __handler: h }), HttpsError };
const PKG_STUBS = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': { defineSecret: (n) => ({ name: n, value: () => 'sk-test-' + 'not-real' }), defineString: (n) => ({ name: n, value: () => '' }) },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp },
  'firebase-admin/auth': { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: W.disabled[uid] === true, customClaims: {} }) }) },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  'firebase-admin': { initializeApp: () => ({}), apps: [{}], firestore: Object.assign(() => DB, { FieldValue }) },
};
const limiter = {
  enforceRateLimit: async () => { if (W.limited) { const e = new Error('rate limited'); e.rateLimited = true; throw e; } return { count: 1 }; },
  httpRateLimit: async () => true, clientIp: () => '203.0.113.9', hashKey: (k) => String(k), provider: 'firestore', _upstashConfigured: false,
};
const FILE_STUBS = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: Object.assign({ rateLimitIpKey: (ip) => ip }, limiter),
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG_STUBS, request)) return PKG_STUBS[request];
  if (request.charAt(0) === '.') {
    let resolved = null;
    try { resolved = Module._resolveFilename(request, parent, isMain); } catch (_) { /* let the real load report it */ }
    if (resolved && Object.prototype.hasOwnProperty.call(FILE_STUBS, resolved)) return FILE_STUBS[resolved];
  }
  return realLoad.apply(this, arguments);
};

const mod = require(fnPath('price-ledger.js'));
const Store = require(fnPath('price-ledger-store.js'));
const L = require(fnPath('price-logic.js'));
const SAVE = mod.priceLedgerSave.__handler, RECORD = mod.priceLedgerRecord.__handler;

const USERS = {
  owner: { uid: 'u_owner', token: {} },                                           // solo owner: the company is the uid
  ca: { uid: 'u_ca', token: { companyId: 'co-a', role: 'company_admin' } },
  mgr: { uid: 'u_mgr', token: { companyId: 'co-a', role: 'manager' } },
  rep: { uid: 'u_rep', token: { companyId: 'co-a', role: 'sales_rep' } },
  member: { uid: 'u_member', token: { role: 'member' } },
  viewer: { uid: 'u_viewer', token: { companyId: 'co-a', role: 'viewer' } },
  plat: { uid: 'u_plat', token: { role: 'admin' } },
  ghost: { uid: 'ghost1', token: {} },
  norole: { uid: 'u_norole', token: { companyId: 'co-a' } },
  submgr: { uid: 'u_submgr', token: { role: 'manager' } },                        // a manager role with no company claim
};
async function call(handler, who, data) {
  const u = who ? USERS[who] : null;
  const req = { auth: u ? { uid: u.uid, token: Object.assign({ uid: u.uid }, u.token) } : null, data, rawRequest: { headers: {}, ip: '203.0.113.9' } };
  try { return { value: await handler(req) }; } catch (e) { return { code: e.code || 'threw', message: e.message, details: e.details }; }
}
const save = (who, op, data) => call(SAVE, who, { op, data });
const record = (who, rows, extra) => call(RECORD, who, Object.assign({ rows }, extra || {}));
const OFFER = 'other_testco_TEST-0001';
const CO_A = 'priceBook/co-a/';
async function seed(who) {
  const a = await save(who || 'ca', 'upsertSupplierAccount', FX.account);
  const o = await save(who || 'ca', 'upsertOffer', FX.offers[0]);
  return { a, o };
}
const obsDocs = (prefix) => Object.keys(W.docs).filter((p) => p.indexOf((prefix || CO_A) + 'priceObservations/') === 0);
const TODAY = new Date().toISOString().slice(0, 10);
const typed = (patch) => Object.assign({ offerId: OFFER, kind: 'paid', priceMicros: 11110000, per: 1, statedUnit: 'BDL', uomRaw: 'BD', priceType: 'account', taxIncluded: false, observedOn: TODAY }, patch || {});

(async () => {
  console.log('\nGates, on both callables');
  {
    const cases = [
      ['unauthenticated', null, 'unauthenticated'],
      ['a ghost (no claims; the company doc names someone else)', 'ghost', 'permission-denied'],
      ['a viewer', 'viewer', 'permission-denied'],
      ['a sales rep', 'rep', 'permission-denied'],
      ['an access-code member', 'member', 'permission-denied'],
      ['a manager role with no company claim', 'submgr', 'permission-denied'],
      ['a token with the company claim and no role', 'norole', 'permission-denied'],
    ];
    for (const [label, who, code] of cases) {
      reset();
      const s = await save(who, 'upsertSupplierAccount', FX.account);
      const r = await record(who, [typed()]);
      ok(label + ': refused on both with zero writes', s.code === code && r.code === code && writes().length === 0, [s.code, r.code, writes()]);
    }
    reset(); W.limited = true;
    const s1 = await save('ca', 'upsertSupplierAccount', FX.account), r1 = await record('ca', [typed()]);
    ok('the rate limit refuses both with zero writes', s1.code === 'resource-exhausted' && r1.code === 'resource-exhausted' && writes().length === 0, [s1.code, r1.code]);
    reset(); W.docs['feature_flags/u_ca'] = { supplierPricing: false };
    const s2 = await save('ca', 'upsertSupplierAccount', FX.account), r2 = await record('ca', [typed()]);
    ok('flag off: failed-precondition on both with zero writes', s2.code === 'failed-precondition' && r2.code === 'failed-precondition' && writes().length === 0, [s2.code, r2.code]);
    reset(); W.docs['feature_flags/u_ca'] = { supplierPricing: 'true' };
    ok('a string "true" does not switch it on', (await save('ca', 'upsertSupplierAccount', FX.account)).code === 'failed-precondition');
    reset(); W.failReads = 'feature_flags/';
    const s3 = await save('ca', 'upsertSupplierAccount', FX.account), r3 = await record('ca', [typed()]);
    ok('a flag read error: unavailable on both with zero writes', s3.code === 'unavailable' && r3.code === 'unavailable' && writes().length === 0, [s3.code, r3.code]);
    reset(); W.disabled.u_mgr = true; W.disabled.u_ca = true;
    await seed('owner');
    const before = writes().length;
    ok('a disabled account is refused', (await record('mgr', [typed()])).code === 'permission-denied' && (await save('ca', 'upsertSupplierAccount', FX.account)).code === 'permission-denied' && writes().length === before);
  }

  console.log('\nRoles');
  {
    reset();
    const { a, o } = await seed('ca');
    ok('a company_admin saves an account and an offer', a.value && a.value.ok && o.value && o.value.id === OFFER, [a, o]);
    const before = writes().length;
    const m = await save('mgr', 'upsertOffer', FX.offers[0]);
    ok('a manager is refused on priceLedgerSave with zero writes', m.code === 'permission-denied' && writes().length === before, m);
    const mr = await record('mgr', [typed()]);
    ok('a manager is allowed on priceLedgerRecord', mr.value && mr.value.written === 1, mr);
    const cr = await record('ca', [typed({ priceMicros: 22220000 })]);
    ok('a company_admin records', cr.value && cr.value.written === 1, cr);

    reset();
    const so = await seed('owner');
    const sr = await record('owner', [typed()]);
    ok('a solo owner saves and records, under their own uid', so.o.value && sr.value && sr.value.written === 1 && writes().every((e) => e.split(':')[1].indexOf('priceBook/u_owner/') === 0), writes());

    reset();
    const pa = await seed('plat');
    const pr = await record('plat', [typed()], { companyId: 'co-a' });
    ok('the platform admin acts on their own tenant only', pa.o.value && pr.value && pr.value.written === 1 && writes().every((e) => e.split(':')[1].indexOf('priceBook/u_plat/') === 0), writes());

    reset();
    await call(SAVE, 'ca', { op: 'upsertSupplierAccount', companyId: 'co-b', data: Object.assign({ companyId: 'co-b' }, FX.account) });
    await call(SAVE, 'ca', { op: 'upsertOffer', companyId: 'co-b', data: Object.assign({ companyId: 'co-b' }, FX.offers[0]) });
    await record('ca', [typed({ companyId: 'co-b' })], { companyId: 'co-b' });
    ok('a companyId in the request data is ignored: every write is under the caller\'s company', writes().length > 0 && writes().every((e) => e.split(':')[1].indexOf(CO_A) === 0), writes());
    ok('an unknown operation is refused', (await save('ca', 'dropEverything', {})).code === 'invalid-argument');
  }

  console.log('\nProvenance');
  {
    reset(); await seed('ca');
    const m = await record('mgr', [typed({ kind: 'paid' })]);
    const md = W.docs[CO_A + 'priceObservations/' + m.value.results[0].obsId];
    ok('a manager\'s typed paid row is stored as manual, claimedKind paid, unattested', md.kind === 'manual' && md.claimedKind === 'paid' && md.attested === false && md.source.actor.role === 'manager', md);
    const o = await record('ca', [typed({ kind: 'paid', priceMicros: 22220000 })]);
    const od = W.docs[CO_A + 'priceObservations/' + o.value.results[0].obsId];
    ok('a company_admin\'s typed paid row is stored as paid, attested', od.kind === 'paid' && od.claimedKind === null && od.attested === true && od.compare === true, od);
    ok('the server stamps the offer\'s supplier, product, pack and the per-square price', od.supplierId === 'other_testco' && od.productId === 'shingle_001' && od.pack.den === 3 && od.catalogMicros === 22220000 * 3 && od.source.channel === 'manual', od);
    const before = writes().length;
    const bad = await record('ca', [typed({ kind: 'live_shelf' }), typed({ kind: 'api_account' })]);
    ok('live_shelf and api_account from a caller are refused (bad_kind), nothing written', bad.value.rejected === 2 && bad.value.results.every((r) => r.reason === 'bad_kind') && obsDocs().length === 2 && writesUnder(CO_A + 'priceObservations/').length === 2, [bad.value, before]);
    const sent = await record('ca', [typed({ priceMicros: 33330000, compare: false, attested: false, source: { channel: 'abc_api' }, latest: { best: null }, levelAtWrite: 5, catalogMicros: 1111, productId: 'evil', supplierId: 'abc', match: 'comparable', pack: { num: 9, den: 1 } })]);
    const sd = W.docs[CO_A + 'priceObservations/' + sent.value.results[0].obsId];
    ok('caller-sent compare, attested, source, levelAtWrite, catalogMicros, productId, supplierId, match and pack are ignored',
      sd.compare === true && sd.attested === true && sd.source.channel === 'manual' && sd.levelAtWrite === 1 && sd.catalogMicros === 33330000 * 3
      && sd.productId === 'shingle_001' && sd.supplierId === 'other_testco' && sd.match === 'exact' && sd.pack.num === 1 && !('latest' in sd), sd);
    ok('a branch the supplier account does not have is refused', (await record('ca', [typed({ locationId: 'nowhere' })])).value.results[0].reason === 'unknown_location');
    ok('a branch the account has is accepted', (await record('ca', [typed({ locationId: 'main', priceMicros: 44440000 })])).value.written === 1);
    ok('no log line carries a price, a SKU or the supplier name', LOGS.length > 0 && LOGS.every((l) => !/1111|2222|3333|4444|TEST-|Testco/.test(l)), LOGS);
  }

  console.log('\nLimits');
  {
    reset(); await seed('ca');
    const before = writes().length;
    const rows = []; for (let i = 0; i < 501; i++) rows.push(typed());
    ok('501 rows are refused with zero writes', (await record('ca', rows)).code === 'invalid-argument' && (await record('ca', [])).code === 'invalid-argument' && writes().length === before);
    const day = new Date().toISOString().slice(0, 10);
    W.docs[CO_A + 'priceMeter/rows_' + day] = { rows: Store.DAILY_ROW_CAP - 1 };
    const over = await record('ca', [typed(), typed({ priceMicros: 22220000 })]);
    ok('the daily counter refuses the call that would pass it', over.code === 'resource-exhausted' && obsDocs().length === 0, over);
    const fits = await record('ca', [typed()]);
    ok('a call that exactly reaches the cap is written, and the counter moves', fits.value && fits.value.written === 1 && W.docs[CO_A + 'priceMeter/rows_' + day].rows === Store.DAILY_ROW_CAP, [fits, W.docs[CO_A + 'priceMeter/rows_' + day]]);
    ok('the next row that day is refused', (await record('ca', [typed({ priceMicros: 33330000 })])).code === 'resource-exhausted');
  }

  console.log('\nWrite path');
  {
    reset(); await seed('ca');
    const mixed = await record('ca', [typed({ offerId: 'other_testco_TEST-9999' }), typed(), typed({ statedUnit: 'zorkmid', uomRaw: '' })]);
    ok('an unknown offer is rejected, the other rows are written, results stay in order',
      mixed.value.results[0].reason === 'unknown_offer' && mixed.value.results[1].status === 'written' && mixed.value.results[2].reason === 'needs_unit'
      && mixed.value.written === 1 && mixed.value.rejected === 2 && mixed.value.needsUnit === 1 && mixed.value.alertsOpened === 0, mixed.value);

    reset(); await seed('ca');
    const A = typed({ doc: { type: 'invoice', ref: 'TEST-INV-0001' } });
    const B = typed({ priceMicros: 22220000, doc: { type: 'invoice', ref: 'TEST-INV-0002' } });
    const first = await record('ca', [A]);
    const again = await record('ca', [A, B, A]);
    ok('a duplicate row does not fail its neighbours', again.value.results[0].status === 'duplicate' && again.value.results[1].status === 'written' && again.value.results[2].status === 'duplicate'
      && again.value.results[0].obsId === first.value.results[0].obsId && again.value.duplicates === 2 && again.value.written === 1, again.value);
    const createsBefore = W.effects.filter((e) => e.indexOf('create:' + CO_A + 'priceObservations/') === 0).length;
    const retry = await record('ca', [A, B]);
    ok('a retry of the same rows writes nothing', retry.value.written === 0 && retry.value.duplicates === 2 && W.effects.filter((e) => e.indexOf('create:' + CO_A + 'priceObservations/') === 0).length === createsBefore, retry.value);
    ok('a row that names its document gets the document id; the summary counts both', /^[0-9a-f]{28}$/.test(first.value.results[0].obsId) && W.docs[CO_A + 'priceOffers/' + OFFER].latest.count === 2, W.docs[CO_A + 'priceOffers/' + OFFER].latest);

    reset(); await seed('ca');
    await record('ca', [A]);
    W.docs[CO_A + 'priceOffers/' + OFFER].latest = null;                          // a crash between the write and the summary
    const half = await record('ca', [A, B]);
    ok('a retry of a half-written call writes only the missing row and repairs the summary', half.value.written === 1 && half.value.duplicates === 1 && obsDocs().length === 2 && W.docs[CO_A + 'priceOffers/' + OFFER].latest.count === 2, half.value);

    reset(); await seed('ca');
    const [p, q] = await Promise.all([record('ca', [typed({ observedOn: '2026-10-01' })]), record('mgr', [typed({ priceMicros: 22220000, observedOn: '2026-10-02' })])]);
    const latest = W.docs[CO_A + 'priceOffers/' + OFFER].latest;
    ok('two interleaved appends on one offer leave latest built from both rows', p.value.written === 1 && q.value.written === 1 && latest.count === 2 && latest.recent.length === 2, latest);
    ok('the admin\'s paid row is best; the manager\'s note is in the history only', latest.best.kind === 'paid' && latest.best.catalogMicros === 11110000 * 3 && latest.recent.some((r) => r.k === 'manual'), latest);

    reset(); await seed('ca');
    const w1 = await record('ca', [A]);
    const id = w1.value.results[0].obsId;
    const v = await save('ca', 'voidObservation', { obsId: id, reason: 'wrong unit' });
    const w2 = await record('ca', [A]);
    const rdoc = W.docs[CO_A + 'priceObservations/' + id + '-r1'];
    ok('void then re-record gives -r1 with supersedes', v.value && v.value.ok && w2.value.results[0].status === 'written' && w2.value.results[0].obsId === id + '-r1' && rdoc && rdoc.supersedes === id, [w2.value, rdoc && rdoc.supersedes]);
    ok('a plain re-import after that is a duplicate again', (await record('ca', [A])).value.results[0].status === 'duplicate');
  }

  console.log('\nSave operations');
  {
    reset(); await seed('ca');
    await record('ca', [typed()]);
    W.updates = [];
    const up = await save('ca', 'upsertOffer', Object.assign({}, FX.offers[0], { title: 'Testco Example Architectural Shingle, Slate (renamed)', latest: { best: { catalogMicros: 1111 } }, nextCheckMs: 5 }));
    const offerUpdates = W.updates.filter((u) => u.path === CO_A + 'priceOffers/' + OFFER);
    ok('upsertOffer on an existing offer sends named fields and never latest, nextCheckMs, createdAt or createdBy',
      up.value && up.value.ok && offerUpdates.length === 1 && ['latest', 'nextCheckMs', 'createdAt', 'createdBy', 'supplierId', 'sku'].every((k) => offerUpdates[0].keys.indexOf(k) === -1) && offerUpdates[0].keys.indexOf('title') !== -1, offerUpdates);
    ok('the stored summary survives an edit', W.docs[CO_A + 'priceOffers/' + OFFER].latest.count === 1 && W.docs[CO_A + 'priceOffers/' + OFFER].title.indexOf('renamed') !== -1);
    ok('an offer for a supplier with no account is refused', (await save('ca', 'upsertOffer', Object.assign({}, FX.offers[0], { supplierId: 'other_nobody' }))).details.reason === 'unknown_supplier_account');
    ok('a bad pack is refused with a plain reason', (await save('ca', 'upsertOffer', Object.assign({}, FX.offers[0], { pack: Object.assign({}, FX.offers[0].pack, { den: 0 }) }))).details.reason === 'bad_pack');

    const audits = () => Object.keys(W.docs).filter((p) => p.indexOf(CO_A + 'priceAudit/') === 0);
    const a0 = audits().length;
    const link = await save('ca', 'linkOffer', { offerId: OFFER, productId: 'shingle_002', match: 'equivalent' });
    ok('linkOffer writes one audit row and the link', link.value && audits().length === a0 + 1 && W.docs[CO_A + 'priceOffers/' + OFFER].productId === 'shingle_002' && W.docs[CO_A + 'priceOffers/' + OFFER].match === 'equivalent');
    const vp = await save('ca', 'verifyPack', { offerId: OFFER });
    const pack = W.docs[CO_A + 'priceOffers/' + OFFER].pack;
    ok('verifyPack writes one audit row and marks the pack verified by the caller', vp.value && audits().length === a0 + 2 && pack.verified === true && pack.verifiedBy === 'u_ca' && typeof pack.verifiedAtMs === 'number', pack);
    const edited = await save('ca', 'upsertOffer', Object.assign({}, FX.offers[0], { pack: Object.assign({}, FX.offers[0].pack, { den: 5 }) }));
    const after = W.docs[CO_A + 'priceOffers/' + OFFER];
    ok('changing the pack clears verified and re-derives the summary from the new ratio', edited.value && after.pack.verified === false && after.pack.den === 5 && after.latest.best.catalogMicros === 11110000 * 5, [after.pack, after.latest.best]);
    await save('ca', 'upsertOffer', FX.offers[1]);
    ok('verifyPack on an unknown pack is refused', (await save('ca', 'verifyPack', { offerId: 'other_testco_TEST-0002' })).details.reason === 'needs_unit');
    const un = await record('ca', [typed({ offerId: 'other_testco_TEST-0002', priceMicros: 44440000 })]);
    ok('a price on an offer with no pack is stored with no per-unit price and counted as needs a unit', un.value.written === 1 && un.value.needsUnit === 1 && W.docs[CO_A + 'priceObservations/' + un.value.results[0].obsId].catalogMicros === null
      && W.docs[CO_A + 'priceOffers/other_testco_TEST-0002'].latest.unitState === 'needs_unit' && W.docs[CO_A + 'priceOffers/other_testco_TEST-0002'].latest.best === null);

    const obsId = obsDocs().filter((p) => W.docs[p].offerId === OFFER)[0].split('/').pop();
    const a1 = audits().length;
    const vo = await save('ca', 'voidObservation', { obsId, reason: 'typo' });
    const od = W.docs[CO_A + 'priceObservations/' + obsId];
    ok('voidObservation writes one audit row, marks the row and rebuilds latest', vo.value && audits().length === a1 + 1 && od.voided === true && od.voidedBy === 'u_ca' && od.voidReason === 'typo'
      && W.docs[CO_A + 'priceOffers/' + OFFER].latest.count === 0 && W.docs[CO_A + 'priceOffers/' + OFFER].latest.best === null, W.docs[CO_A + 'priceOffers/' + OFFER].latest);
    ok('voiding it again changes and audits nothing', (await save('ca', 'voidObservation', { obsId })).value.ok === true && audits().length === a1 + 1);
    ok('a missing observation or offer is not-found', (await save('ca', 'voidObservation', { obsId: 'nope' })).code === 'not-found' && (await save('ca', 'linkOffer', { offerId: 'nope' })).code === 'not-found');
    const ar = await save('ca', 'archiveOffer', { offerId: OFFER });
    ok('archiveOffer turns the offer off without an audit row', ar.value && W.docs[CO_A + 'priceOffers/' + OFFER].active === false && audits().length === a1 + 1);
    ok('every audit row names the actor and carries no price', audits().every((p) => W.docs[p].actor.uid === 'u_ca' && !/Micros|price/i.test(JSON.stringify(W.docs[p].detail))));
  }

  console.log('\nReceipt rows from a store export (slice 2: channel hd_csv)');
  {
    const HD = 'homedepot_TEST-HD-0001';
    const stub = { supplierId: 'homedepot', sku: 'TEST-HD-0001', title: 'Test item one', internetSku: 'TEST-900001' };
    const rcpt = (n) => ({ type: 'receipt', ref: 'TEST-RCPT-000' + n });
    const hdRow = (patch) => Object.assign({ offerId: HD, kind: 'paid', priceMicros: 11110000, priceType: 'net', taxIncluded: false, observedOn: TODAY, doc: rcpt(1), offer: stub, storeNumber: 'TEST-S1' }, patch || {});
    const other = (patch) => hdRow(Object.assign({ offerId: 'homedepot_TEST-HD-0002', offer: Object.assign({}, stub, { sku: 'TEST-HD-0002' }) }, patch || {}));
    const offerPath = CO_A + 'priceOffers/' + HD;
    const obs = (r, i) => W.docs[CO_A + 'priceObservations/' + r.value.results[i].obsId];

    reset();
    const r1 = await record('ca', [hdRow(), hdRow({ priceMicros: 22220000, doc: rcpt(2) })], { channel: 'hd_csv' });
    const made = W.docs[offerPath];
    ok('an unknown offer with a valid stub is created once, unlinked, pack unknown',
      r1.value && r1.value.written === 2 && made && made.productId === null && made.pack.status === 'unknown' && made.pack.purchaseUnit === null
      && made.skuKind === 'store_sku' && made.altIds.internetSku === 'TEST-900001' && made.latest && made.latest.count === 2
      && W.effects.filter((e) => e === 'create:' + offerPath).length === 1, [r1, made]);
    const d1 = obs(r1, 0);
    ok('a row with no unit is accepted on hd_csv, stored with no per-unit price and counted as needs a unit',
      d1.statedUnit === null && d1.per === 1 && d1.catalogMicros === null && r1.value.needsUnit === 2 && d1.source.channel === 'hd_csv'
      && d1.kind === 'paid' && d1.attested === true && d1.locationId === null && !('offer' in d1) && !('storeNumber' in d1), d1);

    ok('the same row with no unit is refused on the typed channel', (await record('ca', [other()])).value.results[0].reason === 'needs_unit');
    const typedStub = await record('ca', [other({ statedUnit: 'EA' })]);
    ok('a stub on the typed channel creates nothing: unknown_offer', typedStub.value.results[0].reason === 'unknown_offer' && !W.docs[CO_A + 'priceOffers/homedepot_TEST-HD-0002'], typedStub.value);
    const legacy = await record('ca', [other()], { channel: 'legacy_pricebook' });
    ok('a caller can not send the migration channel: it is read as typed', legacy.value.results[0].reason === 'needs_unit' && !W.docs[CO_A + 'priceOffers/homedepot_TEST-HD-0002'], legacy.value);
    const wrongId = await record('ca', [hdRow({ offerId: 'homedepot_TEST-HD-0003', doc: rcpt(3) })], { channel: 'hd_csv' });
    ok('a stub whose id is not the id of its supplier and SKU is refused: bad_offer', wrongId.value.results[0].reason === 'bad_offer' && !W.docs[CO_A + 'priceOffers/homedepot_TEST-HD-0003'], wrongId.value);

    W.docs[offerPath].title = 'Edited by the owner';
    await record('ca', [hdRow({ priceMicros: 33330000, doc: rcpt(4), offer: Object.assign({}, stub, { title: 'A different title' }) })], { channel: 'hd_csv' });
    ok('an existing offer is never overwritten by a stub', W.docs[offerPath].title === 'Edited by the owner' && W.effects.filter((e) => e === 'create:' + offerPath).length === 1);

    await save('ca', 'upsertSupplierAccount', { supplierId: 'homedepot', locations: [{ id: 'store-a', label: 'Test store', storeNumber: 'TEST-S1', preferred: true }] });
    const st = await record('ca', [hdRow({ priceMicros: 44440000, doc: rcpt(5) }), hdRow({ priceMicros: 55550000, doc: rcpt(6), storeNumber: 'TEST-S9' })], { channel: 'hd_csv' });
    ok('a store number the account lists becomes that branch; one it does not list is no branch, not a refusal',
      st.value.written === 2 && obs(st, 0).locationId === 'store-a' && obs(st, 1).locationId === null, st.value);

    const vp = await save('ca', 'verifyPack', { offerId: HD, pack: { purchaseUnit: 'BX', catalogUnit: 'BX', num: 1, den: 1, status: 'known' } });
    const lp = W.docs[offerPath].latest.lastPaid;
    ok('after the pack is confirmed, last paid carries the per-unit price', vp.value && vp.value.ok && lp && lp.catalogMicros === lp.priceMicros && W.docs[offerPath].latest.unitState === 'ok', [vp, lp]);

    const before = writes().length;
    const mg = await record('mgr', [hdRow({ priceMicros: 66660000, doc: rcpt(7) })], { channel: 'hd_csv' });
    ok('a manager is refused on hd_csv with zero writes', mg.code === 'permission-denied' && writes().length === before, mg);

    reset();
    const ctxM = { origin: 'migration', channel: 'legacy_pricebook', actor: { uid: 'script', role: 'script', fn: 'migrate-price-book-v2' }, nowMs: Date.now() };
    const mig = await Store.appendObservations(DB, 'co-a', [hdRow()], ctxM);
    const md = W.docs[CO_A + 'priceObservations/' + mig.results[0].obsId];
    ok('a migration row is stored paid, unattested, channel legacy_pricebook, no branch, actor script',
      mig.written === 1 && md.kind === 'paid' && md.attested === false && md.source.channel === 'legacy_pricebook' && md.locationId === null && md.source.actor.type === 'script', md);
    ok('a migration does not move the daily counter', Object.keys(W.docs).filter((p) => p.indexOf(CO_A + 'priceMeter/') === 0).length === 0);
    const twin = await record('ca', [hdRow()], { channel: 'hd_csv' });
    ok('the same receipt line imported afterwards is the same row: a duplicate', twin.value.written === 0 && twin.value.results[0].status === 'duplicate' && twin.value.results[0].obsId === mig.results[0].obsId, twin.value);
    ok('a re-run of the migration adds nothing', (await Store.appendObservations(DB, 'co-a', [hdRow()], ctxM)).written === 0);
  }

  console.log('\nSupplier files (slice 3: channel csv_import)');
  {
    const NEW = L.offerIdFor('other_testco', 'TEST-0101');
    const sheetRef = { type: 'price_sheet', ref: 'testco-sheet.csv' };
    const sheet = (patch) => Object.assign({ offerId: NEW, kind: 'price_sheet', priceMicros: 11110000, per: 1, statedUnit: null, uomRaw: 'ZZ', priceType: 'account', taxIncluded: false,
      observedOn: TODAY, doc: sheetRef, note: 'Imported from testco-sheet.csv', offer: { supplierId: 'other_testco', sku: 'TEST-0101', title: 'Testco new item' } }, patch || {});
    const known = (patch) => sheet(Object.assign({ offerId: OFFER, offer: undefined, statedUnit: 'BDL', uomRaw: 'BD', priceMicros: 22220000 }, patch || {}));
    reset(); await seed('ca');
    const r = await record('ca', [sheet(), known()], { channel: 'csv_import' });
    const made = W.docs[CO_A + 'priceOffers/' + NEW];
    ok('a supplier-file row for a new item number creates one unlinked offer with an unknown pack',
      r.value && r.value.written === 2 && made && made.productId === null && made.pack.status === 'unknown' && made.skuKind === 'item_number' && made.title === 'Testco new item', [r, made]);
    const d0 = W.docs[CO_A + 'priceObservations/' + r.value.results[0].obsId];
    const d1 = W.docs[CO_A + 'priceObservations/' + r.value.results[1].obsId];
    ok('a row with an unknown unit is kept as stated: no unit, its own text, no per-unit price, counted as needs a unit',
      d0.statedUnit === null && d0.uomRaw === 'ZZ' && d0.catalogMicros === null && r.value.needsUnit === 1 && d0.kind === 'price_sheet' && d0.attested === true && d0.source.channel === 'csv_import', d0);
    ok('the file name and date are all that is kept of the file', d0.doc.ref === 'testco-sheet.csv' && d0.observedOn === TODAY && d0.note === 'Imported from testco-sheet.csv' && d0.doc.storagePath === null, d0.doc);
    ok('a row for a known item with a unit gets its per-unit price from the pack', d1.catalogMicros === 22220000 * 3 && d1.statedUnit === 'BDL', d1);
    const again = await record('ca', [sheet(), known()], { channel: 'csv_import' });
    ok('the same file again adds nothing', again.value.written === 0 && again.value.duplicates === 2, again.value);
    const refused = await record('ca', [sheet({ kind: 'manual', doc: { type: 'price_sheet', ref: 'x2' } }), sheet({ kind: 'quote', doc: { type: 'quote', ref: 'x3' } }), sheet({ doc: { type: 'price_sheet', ref: '' } })], { channel: 'csv_import' });
    ok('a typed-note kind, a quote with no good-through date and a row with no reference are rejected',
      refused.value.results.map((x) => x.reason).join(',') === 'bad_kind,quote_needs_date,needs_doc_ref', refused.value.results);
    const before = writes().length;
    const mg = await record('mgr', [sheet({ doc: { type: 'price_sheet', ref: 'x4' } })], { channel: 'csv_import' });
    ok('a manager is refused on csv_import with zero writes', mg.code === 'permission-denied' && writes().length === before, mg);
  }

  console.log('\nSeen marks (slice 3: priceLedgerSave markSeen)');
  {
    reset(); await seed('ca');
    const SEEN = CO_A + 'priceConfig/seen';
    const m1 = await save('ca', 'markSeen', { alertId: 'cheaper_shingle_001', obsId: 'o_b1' });
    const m2 = await save('ca', 'markSeen', { alertId: 'move_other_testco_TEST-0001', obsId: 'o_q1' });
    const doc = W.docs[SEEN];
    ok('a company admin marks two alerts seen; both are kept in one company doc',
      m1.value && m2.value && doc && doc.marks['cheaper_shingle_001'].o === 'o_b1' && doc.marks['move_other_testco_TEST-0001'].o === 'o_q1', doc);
    await save('ca', 'markSeen', { alertId: 'cheaper_shingle_001', obsId: 'o_b9' });
    ok('marking the same alert again moves it to the newer price', W.docs[SEEN].marks['cheaper_shingle_001'].o === 'o_b9');
    const before = writes().length;
    const bad = await save('ca', 'markSeen', { alertId: 'cheaper_a/b', obsId: 'o_1' });
    const badObs = await save('ca', 'markSeen', { alertId: 'cheaper_x', obsId: '' });
    ok('a bad alert id or obsId is refused with zero writes', bad.code === 'invalid-argument' && badObs.code === 'invalid-argument' && writes().length === before, [bad, badObs]);
    const mg = await save('mgr', 'markSeen', { alertId: 'cheaper_shingle_001', obsId: 'o_b1' });
    ok('a manager can not mark seen (owner and company admins share one list)', mg.code === 'permission-denied' && writes().length === before, mg);
    await save('owner', 'markSeen', { alertId: 'cheaper_shingle_001', obsId: 'o_b1' });
    ok('a solo owner writes under their own company', !!W.docs['priceBook/u_owner/priceConfig/seen']);
    reset();
    const many = { marks: {} };
    for (let i = 0; i < 2000; i++) many.marks['move_x' + i] = { o: 'o', at: i };
    W.docs[SEEN] = many;
    await save('ca', 'markSeen', { alertId: 'move_new', obsId: 'o_n' });
    const marks = W.docs[SEEN].marks;
    ok('the list is capped at 2000: the oldest mark goes', Object.keys(marks).length === 2000 && marks.move_new && !marks.move_x0 && marks.move_x1, Object.keys(marks).length);
  }

  console.log('\nSlice 4: approveCost and undoCost at the callable');
  {
    for (const who of ['mgr', 'rep', 'viewer']) {
      reset(); await seed('ca');
      const before = writes().length;
      const a = await save(who, 'approveCost', { productId: 'shingle_001', offerId: OFFER, obsId: 'o_1', lines: [{ tier: 'good', fromCents: null, toCents: 1111 }] });
      const u = await save(who, 'undoCost', { productId: 'shingle_001', tier: 'good', auditId: 'a_1' });
      ok('a ' + who + ' can not approve or undo a cost change, and nothing is written', a.code === 'permission-denied' && u.code === 'permission-denied' && writes().length === before, [a.code, u.code]);
    }
    reset(); await seed('ca');
    const r = await save('ca', 'approveCost', { productId: 'shingle_001', offerId: OFFER, obsId: 'o_missing', lines: [{ tier: 'good', fromCents: null, toCents: 1111 }] });
    ok('a stale approval is refused as aborted with a plain message and no cost-book write', r.code === 'aborted' && r.details && r.details.reason === 'changed' && /changed/i.test(r.message) && writesUnder('catalogCosts/').length === 0, r);
    const reasons = ['changed', 'no_lines', 'bad_tier', 'bad_product', 'no_price', 'not_paperwork', 'price_type', 'delivered', 'not_comparable', 'unit_suspect', 'stale', 'needs_pack', 'unit_changed', 'needs_tax_rate', 'no_cost_book', 'below_one_cent', 'no_change', 'confirm_floor', 'confirm_above_sell'];
    const missing = reasons.filter((k) => typeof mod._internal.REASONS[k] !== 'string' || !mod._internal.REASONS[k]);
    ok('every refusal an approval can give has a plain message', missing.length === 0, missing);
  }

  console.log('\nProduct Library Phase 1A (2026-12-26): a supplier sweep in the store, and products only a file knows');
  {
    reset(); await seed('ca');
    const NOW = Date.now();
    const sweep = (rows, role, nowMs) => Store.appendObservations(DB, 'co-a', rows, { origin: 'callable', channel: L.SWEEP_CHANNEL, actor: { uid: 'u_ca', role: role || 'company_admin', fn: 'test' }, nowMs: nowMs || NOW });
    const look = (patch) => typed(Object.assign({ kind: 'portal_read', priceStatus: 'verified_live', availability: 'in_stock', locationId: 'main', doc: { type: 'portal', ref: 'main' } }, patch || {}));
    const quiet = (patch) => look(Object.assign({ kind: 'portal_check', priceStatus: 'call_branch', priceMicros: undefined, availability: 'unknown' }, patch || {}));

    const before = writes().length;
    ok('the store refuses a sweep from a manager before any write', await sweep([look()], 'manager').then(() => false, (e) => e.code === 'permission-denied') && writes().length === before);
    const viaCall = await record('ca', [look()], { channel: 'supplier_sweep' });
    const asTyped = obsDocs().map((p) => W.docs[p]);
    ok('the callable does not take the sweep channel yet: the row is a typed price', viaCall.value && viaCall.value.written === 1 && asTyped[0].source.channel === 'manual' && !('priceStatus' in asTyped[0]), viaCall);

    reset(); await seed('ca');
    const one = await sweep([look()]);
    const offerDoc = () => W.docs[CO_A + 'priceOffers/' + OFFER];
    const row = W.docs[CO_A + 'priceObservations/' + one.results[0].obsId];
    ok('a site price is stored as read, with its status and stock, and never as a note', one.written === 1 && row.kind === 'portal_read' && row.claimedKind === null && row.attested === true && row.priceStatus === 'verified_live' && row.availability === 'in_stock' && row.discontinued === false, row);
    ok('the item carries what the branch showed', offerDoc().latest.branches.main.priceMicros === 11110000 && offerDoc().latest.branches.main.checkedOn === TODAY);
    const again = await sweep([look()]);
    ok('the same sweep again writes nothing', again.written === 0 && again.duplicates === 1 && obsDocs().length === 1);

    const q = await sweep([quiet()], 'company_admin', NOW + 1000);
    const st = offerDoc().latest;
    ok('a look with no price is written, is not a zero, and is not counted as missing its unit', q.written === 1 && q.needsUnit === 0 && W.docs[CO_A + 'priceObservations/' + q.results[0].obsId].priceMicros === null, q);
    ok('...the item no longer offers the old price, and keeps it as history', st.best === null && st.branches.main.priceMicros === null && st.branches.main.priceStatus === 'call_branch' && st.branches.main.lastPrice.priceMicros === 11110000, st);
    const v = await save('ca', 'voidObservation', { obsId: q.results[0].obsId, reason: 'test' });
    ok('...voiding it puts the price back', v.value && offerDoc().latest.best.priceMicros === 11110000 && offerDoc().latest.branches.main.priceStatus === 'verified_live');
    const badLoc = await sweep([look({ locationId: 'nowhere' })]);
    ok('a branch the account does not list is refused', badLoc.results[0].reason === 'unknown_location');

    const CP = L.catalogProductIdFor(OFFER);
    const setCodes = () => save('ca', 'setEstimateCodes', { productId: CP, codes: ['RFG TEST'] });
    ok('a product no file has named is not recognised', (await setCodes()).details.reason === 'bad_product');
    W.docs[CO_A + 'canonicalProducts/' + CP] = Object.assign({ companyId: 'co-a' }, L.sanitizeCatalogProduct({ name: 'Testco Example', catalogUnit: 'SQ' }).value);
    ok('a product a file named can take estimate codes', (await setCodes()).value && W.docs[CO_A + 'productLinks/' + CP].estimateCodes[0] === 'RFG TEST');
    ok('...from its own company only', (await save('owner', 'setEstimateCodes', { productId: CP, codes: ['RFG TEST'] })).details.reason === 'bad_product');
    W.docs[CO_A + 'canonicalProducts/' + CP].status = 'archived';
    ok('...and not once it is archived', (await setCodes()).details.reason === 'bad_product');
    ok('a library product is still found the way it was', (await Store._internal.knownProduct(DB, 'co-a', 'shingle_001')).unit === 'SQ' && (await Store._internal.knownProduct(DB, 'co-a', 'nope')) === null);
  }

  console.log('\nA file of several suppliers\' prices (J-073): saved once, taken back as one');
  {
    const SW = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'price-sweep.js'));
    SW.useLogic(L);
    const HEAD = ['category', 'item_name', 'supplier', 'branch', 'sku', 'brand', 'unit', 'live_price', 'price_status', 'last_verified_date', 'notes'];
    const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const D1 = dayAgo(40), D2 = dayAgo(5);
    const line = (name, sup, num, unit, price, on, st, notes) => ['Shingles', name, sup, sup === 'Testco Supply' ? 'Branch 91' : 'North yard', num, 'Exampleton', unit, price, st || (price ? 'verified_live' : 'call_branch'), on, notes || ''];
    const ONE = [HEAD, line('Exampleton Ridge', 'Testco Supply', '000TEST1 / TESTPART9', 'BD', '11.11', D1, '', '3 BD/SQ'), line('Exampleton Ridge', 'Fakeco Roofing', 'TEST-7', 'BDL', '22.22', D1),
      line('Exampleton Vent', 'Testco Supply', 'TEST-V1', 'EA', '', D1), line('Exampleton Tape', 'Testco Supply', 'TEST-T1', 'PA', '4.44', D1), line('Exampleton Tape', 'Testco Supply', 'TEST-T1', 'PA', '4.44', D1)];
    const col = (name, co) => Object.keys(W.docs).filter((p) => p.indexOf((co || CO_A) + name + '/') === 0).map((p) => Object.assign({ id: p.split('/').pop() }, W.docs[p]));
    const known = () => ({ accounts: col('supplierAccounts'), offers: col('priceOffers'), catalog: col('canonicalProducts'), products: [] });
    const SHA = (c) => c.repeat(64);
    async function importFile(who, table, sha, choices) {
      const k = known(), nowMs = Date.now();
      const p = SW.plan(SW.readRows(table, 0, { accounts: k.accounts, nowMs }).rows, k, { nowMs });
      const send = SW.payload(p, Object.assign({ taxIncluded: false }, choices || {}));
      for (const a of send.accounts) { const r = await save(who, 'upsertSupplierAccount', a); if (!r.value) return r; }
      const open = await save(who, 'importStart', { sha256: sha, fileName: 'sweep.csv', rows: table.length - 1, taxIncluded: false });
      if (!open.value) return open;
      const rows = await save(who, 'importRows', { importId: open.value.id, items: send.items });
      if (!rows.value) return rows;
      const fin = await save(who, 'importFinish', { importId: open.value.id });
      return { id: open.value.id, plan: p, send, rows: rows.value.result, counts: fin.value && fin.value.result };
    }
    const live = () => col('priceObservations').filter((d) => d.voided !== true);
    const RIDGE = 'other_testcosupply_000TEST1';
    const offerAt = (id) => W.docs[CO_A + 'priceOffers/' + id];
    const branchAt = (id) => { const b = offerAt(id).latest.branches; return b[Object.keys(b)[0]]; };

    reset();
    const a = await importFile('ca', ONE, SHA('a'), { confirmPacks: true });
    ok('the first file: four items, two suppliers, three products, one check with no price', a.rows && a.rows.written === 4 && a.rows.items === 4 && a.rows.products === 3 && a.rows.rejected === 0 && a.counts.prices === 3 && a.counts.checks === 1 && col('supplierAccounts').length === 2, a);
    const o1 = offerAt(RIDGE);
    ok('an item keeps its number as text, the maker\'s part, its product and its ticked pack size', o1.sku === '000TEST1' && o1.altIds.mfrPart === 'TESTPART9' && L.isCatalogProductId(o1.productId) && o1.pack.den === 3 && o1.pack.verified === true && o1.pack.verifiedBy === 'u_ca', o1);
    ok('the same product at the other supplier is linked to it', offerAt('other_fakecoroofing_TEST-7').productId === o1.productId && offerAt('other_fakecoroofing_TEST-7').match !== o1.match);
    ok('the price is dated by the file, not today, and per square it is three bundles', branchAt(RIDGE).verifiedOn === D1 && o1.latest.best.catalogMicros === 33330000, o1.latest.best); // derived
    ok('a check with no price is not zero', branchAt('other_testcosupply_TEST-V1').priceMicros === null && branchAt('other_testcosupply_TEST-V1').priceStatus === 'call_branch');
    ok('a unit nobody knows is kept as printed', branchAt('other_testcosupply_TEST-T1').uomRaw === 'PA' && branchAt('other_testcosupply_TEST-T1').catalogMicros === null && offerAt('other_testcosupply_TEST-T1').pack.status === 'unknown');
    ok('the import record holds counts, never a price', (() => { const d = W.docs[CO_A + 'priceImports/' + a.id]; return d.state === 'complete' && d.counts.items === 4 && !/Micros|11\.11/.test(JSON.stringify(d)); })());
    ok('no log line holds a price, an item number or a supplier', !LOGS.some((l) => /TEST-|000TEST|Testco|1111|11\.11/.test(l)), LOGS);
    ok('costs, products and estimates are untouched', !writes().some((e) => /:(catalogCosts|productLibrary|estimates|companyProfile)\//.test(e)));

    const before = JSON.stringify([col('priceOffers').map((x) => x.id), col('canonicalProducts').map((x) => x.id), live().length]);
    const again = await importFile('ca', ONE, SHA('a'), { confirmPacks: true });
    ok('the same file again adds nothing', again.rows.written === 0 && again.rows.duplicates === 4 && again.rows.items === 0 && again.rows.products === 0 && again.plan.counts.same === 4 && JSON.stringify([col('priceOffers').map((x) => x.id), col('canonicalProducts').map((x) => x.id), live().length]) === before, again.rows);
    const renamed = await importFile('ca', ONE.slice(), SHA('b'));
    ok('...nor under another file name', renamed.rows.written === 0 && live().length === 4);

    const TWO = [HEAD, line('Exampleton Ridge', 'Testco Supply', '000TEST1 / TESTPART9', 'BD', '12.22', D2), line('Exampleton Ridge', 'Fakeco Roofing', 'TEST-7', 'BDL', '', D2), line('Exampleton Cap', 'Testco Supply', 'TEST-C1', 'BD', '5.55', D2)];
    const b = await importFile('ca', TWO, SHA('c'));
    ok('a newer file: up, gone, new', b.plan.counts.up === 1 && b.plan.counts.nowUnpriced === 1 && b.rows.items === 1 && branchAt(RIDGE).priceMicros === 12220000 && branchAt('other_fakecoroofing_TEST-7').lastPrice.priceMicros === 22220000, b.plan.counts); // derived
    ok('an item the newer file leaves out keeps its price', branchAt('other_testcosupply_TEST-T1').priceMicros === 4440000 && offerAt('other_testcosupply_TEST-T1').active === true); // derived
    ok('the pack size a person ticked stays ticked', offerAt(RIDGE).pack.verified === true);

    const early = await save('ca', 'importUndo', { importId: a.id });
    ok('undoing the older file first is asked about', early.details && early.details.reason === 'later_import');
    const u = await save('ca', 'importUndo', { importId: b.id });
    ok('undo: the old price and the old state are back', u.value && u.value.result.voided === 3 && branchAt(RIDGE).priceMicros === 11110000 && branchAt(RIDGE).verifiedOn === D1 && branchAt('other_fakecoroofing_TEST-7').priceMicros === 22220000, u); // derived
    ok('...what only that file added is put away, and nothing else', offerAt('other_testcosupply_TEST-C1').active === false && offerAt(RIDGE).active === true && col('canonicalProducts').filter((x) => x.status === 'archived').length === 1);
    ok('...the rows stay in the history, crossed out', col('priceObservations').length === 7 && live().length === 4);
    ok('undoing twice is harmless', (await save('ca', 'importUndo', { importId: b.id })).value.result.voided === 0);
    const redo = await importFile('ca', TWO, SHA('c'));
    ok('importing it again after the undo brings all of it back', redo.rows.written === 3 && offerAt('other_testcosupply_TEST-C1').active === true && col('canonicalProducts').every((x) => x.status === 'active') && branchAt(RIDGE).priceMicros === 12220000, redo.rows); // derived
    ok('undone again, it is gone again', (await save('ca', 'importUndo', { importId: b.id })).value && branchAt(RIDGE).priceMicros === 11110000); // derived

    // Something a person did since is kept.
    await importFile('ca', TWO, SHA('c'));
    await record('ca', [{ offerId: 'other_testcosupply_TEST-C1', kind: 'paid', priceMicros: 66660000, per: 1, statedUnit: 'BDL', priceType: 'net', taxIncluded: false, observedOn: TODAY }]);
    await save('ca', 'importUndo', { importId: b.id });
    ok('an item with a receipt since then is not put away by an undo', offerAt('other_testcosupply_TEST-C1').active === true && offerAt('other_testcosupply_TEST-C1').latest.lastPaid.priceMicros === 66660000);
    await save('ca', 'archiveOffer', { offerId: RIDGE, active: false });
    await importFile('ca', TWO, SHA('d'));
    ok('an item a person archived stays archived', offerAt(RIDGE).active === false);

    // An item that was in the price book before the file, with a price and no pack size.
    reset();
    const bare = await importFile('ca', ONE, SHA('a'));
    ok('without the tick the printed size is left open, so the price can not be compared', offerAt(RIDGE).pack.num === null && branchAt(RIDGE).catalogMicros === null, offerAt(RIDGE).pack);
    ok('the tick is offered again for an item that still has no size', bare.plan.counts.packs === 2 && (await importFile('ca', ONE, SHA('b'))).plan.counts.packs === 2);
    const fill = await importFile('ca', ONE, SHA('c'), { confirmPacks: true });
    const o2 = offerAt(RIDGE);
    ok('a file read again with the tick fills the size in and adds no price twice', fill.rows.written === 0 && fill.rows.packs === 2 && o2.pack.num === 1 && o2.pack.den === 3 && o2.pack.verified === true && o2.pack.verifiedBy === 'u_ca', [fill.rows, o2.pack]);
    ok('...and the price it already had is now per square', branchAt(RIDGE).catalogMicros === 33330000 && branchAt(RIDGE).priceMicros === 11110000, o2.latest); // derived
    ok('undoing that file takes the size back out and leaves the price', (await save('ca', 'importUndo', { importId: fill.id })).value && offerAt(RIDGE).pack.num === null && !offerAt(RIDGE).packedImport && branchAt(RIDGE).catalogMicros === null && branchAt(RIDGE).priceMicros === 11110000, offerAt(RIDGE)); // derived
    await importFile('ca', ONE, SHA('d'), { confirmPacks: true });
    const own = { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 4, status: 'known', basis: 'supplier_doc' };
    await save('ca', 'verifyPack', { offerId: RIDGE, pack: own });
    const last = col('priceImports').sort((x, y) => y.startedAtMs - x.startedAtMs).find((x) => x.sha256 === SHA('d'));
    await save('ca', 'importUndo', { importId: last.id });
    ok('a size a person set since then stays through the undo', offerAt(RIDGE).pack.den === 4 && !offerAt(RIDGE).packedImport, offerAt(RIDGE).pack);
    const keep = await importFile('ca', ONE, SHA('e'), { confirmPacks: true });
    ok('a file never changes a size the item already has', offerAt(RIDGE).pack.den === 4 && keep.plan.counts.packs === 1, [offerAt(RIDGE).pack, keep.plan.counts]);

    reset();
    const roles = {};
    for (const who of ['mgr', 'rep', 'member', 'viewer', null]) for (const op of ['importStart', 'importRows', 'importFinish', 'importUndo']) roles[who + op] = (await save(who, op, { sha256: SHA('a'), rows: 1, taxIncluded: false, importId: a.id, items: [] })).code;
    ok('a manager, a rep, a member, a viewer and nobody are all refused, with no write', Object.keys(roles).every((k) => /permission-denied|unauthenticated/.test(roles[k])) && writes().length === 0, roles);
    const mine = await importFile('ca', ONE, SHA('a'));
    ok('one company\'s import is not found by another', (await save('owner', 'importUndo', { importId: mine.id })).code === 'not-found' && (await save('owner', 'importRows', { importId: mine.id, items: mine.send.items })).code === 'not-found' && writesUnder('priceBook/u_owner').length === 0);
    ok('rows can not be added to a finished import', (await save('ca', 'importRows', { importId: mine.id, items: mine.send.items })).details.reason === 'import_closed');
    const bads = [[{ sha256: 'nope', rows: 1, taxIncluded: false }, 'bad_file'], [{ sha256: SHA('e'), rows: 5001, taxIncluded: false }, 'too_many_rows'], [{ sha256: SHA('e'), rows: 1 }, 'tax_required']];
    for (const [d, why] of bads) ok('a start with ' + why + ' is refused', (await save('ca', 'importStart', d)).details.reason === why);

    // The browser's word is checked: ids, products, provenance.
    const open = (await save('ca', 'importStart', { sha256: SHA('e'), rows: 3, taxIncluded: false })).value.id;
    const item = (patch, rowPatch) => { const it = JSON.parse(JSON.stringify(mine.send.items[0])); Object.assign(it.offer, { existing: false }, patch); it.rows = it.rows.map((r) => Object.assign(r, { observedOn: D2 }, rowPatch)); return it; };
    const send1 = async (it) => (await save('ca', 'importRows', { importId: open, items: [it] })).value.result;
    ok('an id that is not this item\'s own is refused', (await send1(item({ offerId: 'other_testcosupply_TEST-OTHER' }))).reasons.bad_offer === 1);
    ok('an item said to exist that does not is refused', (await send1(item({ existing: true, offerId: 'other_testcosupply_TEST-GONE' }))).reasons.unknown_offer === 1);
    ok('a supplier the company has not added is refused', (await send1(item({ supplierId: 'other_nobody', offerId: 'other_nobody_000TEST1' }))).reasons.unknown_supplier_account === 1);
    const forged = item({ title: 'Exampleton Forged', offerId: 'other_testcosupply_TEST-F1' }); forged.offer.sku = 'TEST-F1'; forged.productId = 'cp_0123456789abcdef';
    const f = await send1(forged);
    ok('a product id that does not come from its item is not created or linked', f.written === 1 && offerAt('other_testcosupply_TEST-F1').productId === null && !W.docs[CO_A + 'canonicalProducts/cp_0123456789abcdef']);
    const sly = await send1(item({}, { kind: 'paid', compare: true }));
    ok('a file can not pass a site price off as a receipt', sly.reasons.bad_kind === 1);
    const tagged = await send1(item({}, { doc: { type: 'receipt', ref: 'x', importId: 'i_' + 'f'.repeat(32) } }));
    ok('a row belongs to the import that sent it, whatever it says', tagged.written === 1 && col('priceObservations').filter((d) => d.doc.importId === open).length === 2 && !col('priceObservations').some((d) => d.doc.type === 'receipt'));
    ok('101 items a call are refused', (await save('ca', 'importRows', { importId: open, items: new Array(101).fill(item({})) })).details.reason === 'too_many_rows');
  }

  console.log('\nflagRecheck: the one save a manager may make (Product Library Phase 2)');
  {
    reset(); await seed('ca'); await record('ca', [typed()]);
    const at = () => W.docs[CO_A + 'priceOffers/' + OFFER], flag = (who, d) => save(who, 'flagRecheck', d);
    const was = JSON.parse(JSON.stringify(at()));
    const f = await flag('mgr', { offerIds: [OFFER, OFFER], on: true, reason: ' look\nagain ', companyId: 'co-b', by: 'someone' });
    ok('a manager may flag an item', f.value && f.value.ok === true && f.value.result.count === 1, f);
    const now = JSON.parse(JSON.stringify(at())), mark = now.recheck;
    ok('the flag says who, when, why and what the item showed', mark.flagged === true && mark.by === 'u_mgr' && mark.reason === 'look again' && mark.atMs > 0 && /^\d{4}-\d{2}-\d{2}$/.test(mark.on) && mark.seen.length === 1, mark);
    delete now.recheck; delete was.recheck;
    ok('nothing else about the item changes', JSON.stringify(now) === JSON.stringify(was));
    const off = await flag('ca', { offerIds: [OFFER], on: false });
    ok('and the flag comes off', off.value.ok === true && at().recheck === null);
    const before = writes().length;
    for (const who of ['rep', 'member', 'viewer', 'norole', 'submgr', null]) ok('refused, with no write: ' + (who || 'nobody signed in'), /permission-denied|unauthenticated/.test((await flag(who, { offerIds: [OFFER], on: true })).code) && writes().length === before);
    ok('another company can not flag it', (await flag('owner', { offerIds: [OFFER], on: true })).code === 'not-found' && writes().length === before);
    for (const [label, ids] of [['none', []], ['21 items', Array.from({ length: 21 }, (_, i) => 'other_testco_TEST-' + i)], ['a path', ['../co-b/x']], ['not a list', OFFER]]) ok(label + ' is refused', !!(await flag('ca', { offerIds: ids, on: true })).code && writes().length === before);
    ok('a manager still can not save anything else', (await save('mgr', 'archiveOffer', { offerId: OFFER, active: false })).code === 'permission-denied');
  }

  console.log('\nThe store builds every path itself');
  {
    reset(); await seed('ca');
    const src = fs.readFileSync(fnPath('price-ledger-store.js'), 'utf8');
    ok('no exported store function takes a path argument', !/async (?:function )?\w+\(db, (?:path|ref|docPath|collectionPath)\b/.test(src) && !/\(db, companyId, (?:path|ref)\b/.test(src));
    ok('a company id that is not an id is refused before any read or write', await Store.appendObservations(DB, 'co-a/../co-b', [typed()], { origin: 'callable', channel: 'manual', actor: { uid: 'u', role: 'owner' }, nowMs: Date.now() }).then(() => false, (e) => e.code === 'permission-denied'));
    ok('the logic file and the store agree on the caps', Store.MAX_ROWS_PER_CALL === 500 && Store.DAILY_ROW_CAP === 5000 && L.FLAG_NAME === 'supplierPricing');
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
