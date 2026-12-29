/**
 * Supplier price ledger slice 6 (2026-12-20): live big-box shelf prices.
 *
 *   functions/integrations/price-adapter.js                 the shared answer shape
 *   functions/integrations/price-adapter-serpapi-homedepot.js  Home Depot via SerpApi
 *   functions/integrations/price-adapter-apify.js           Menards and Lowe's via Apify
 *   functions/price-retail-check.js                         priceCheckRetail + priceRetailRefresh
 *   functions/price-ledger-store.js                         the `adapter` origin (live_shelf rows)
 *
 * No network: every provider answer is a hand-built fixture in
 * tests/fixtures/pricing/ (TEST- SKUs, synthetic prices) read by a fake fetch.
 * Firestore is an in-memory fake. No key is real.
 *
 * Run: node tests/retail-price-check-2026-12-20.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const Module = require('module');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const ROOT = path.join(__dirname, '..');
const fnPath = (rel) => path.join(ROOT, 'functions', rel);
const fixture = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'pricing', n), 'utf8'));
const HDFX = fixture('retail-serpapi-homedepot.json');
const APFX = fixture('retail-apify.json');
const KEY = 'test-' + 'not-a-real-key';

// ── an in-memory Firestore ──────────────────────────────────────────
let W;
function reset() {
  W = { docs: {}, writes: [], seq: 0, clock: 1000 };
  W.docs['feature_flags/_default'] = { supplierPricing: false };
  W.docs['feature_flags/u_owner'] = { supplierPricing: true };
  W.docs['feature_flags/u_noflag'] = { supplierPricing: false };
  require(fnPath('tenant-guard.js'))._resetCache();
}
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
const snapOf = (p) => { const d = W.docs[p]; return { exists: d != null, id: p.split('/').pop(), ref: docRef(p), data: () => (d == null ? undefined : Object.assign({}, d)) }; };
function docRef(p) {
  return {
    id: p.split('/').pop(), path: p,
    get: async () => snapOf(p),
    create: async (v) => { if (W.docs[p] != null) { const e = new Error('6 ALREADY_EXISTS'); e.code = 6; throw e; } W.writes.push('create:' + p); W.docs[p] = applyVals({}, v); },
    set: async (v, o) => { W.writes.push('set:' + p); W.docs[p] = (o && o.merge) ? applyVals(W.docs[p], v) : applyVals({}, v); },
    update: async (v) => { if (W.docs[p] == null) throw new Error('5 NOT_FOUND'); W.writes.push('update:' + p); W.docs[p] = applyVals(W.docs[p], v); },
    delete: async () => { W.writes.push('delete:' + p); delete W.docs[p]; },
  };
}
const msOf = (v) => (v && typeof v.toMillis === 'function') ? v.toMillis() : v;
function query(col, filters, order, lim) {
  return {
    where: (f, op, v) => query(col, filters.concat([[f, op, v]]), order, lim),
    orderBy: (f, dir) => query(col, filters, [f, dir || 'asc'], lim),
    limit: (n) => query(col, filters, order, n),
    get: async () => {
      let paths = Object.keys(W.docs).filter((p) => p.indexOf(col + '/') === 0 && p.slice(col.length + 1).indexOf('/') === -1);
      paths = paths.filter((p) => filters.every(([f, op, v]) => {
        const x = msOf(W.docs[p][f]);
        return op === '<=' ? (typeof x === 'number' && x <= v) : x === v;
      }));
      if (order) paths.sort((a, b) => { const x = msOf(W.docs[a][order[0]]), y = msOf(W.docs[b][order[0]]); return order[1] === 'desc' ? y - x : x - y; });
      if (lim) paths = paths.slice(0, lim);
      const docs = paths.map(snapOf);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  };
}
let TX = Promise.resolve();
const DB = {
  doc: docRef,
  collection: (n) => Object.assign(query(n, [], null, 0), { doc: (id) => docRef(n + '/' + (id || 'auto' + (++W.seq))) }),
  getAll: (...refs) => Promise.all(refs.map((r) => r.get())),
  runTransaction: (fn) => {
    const run = TX.then(() => { const tx = { get: (r) => r.get(), set: (r, v, o) => { r.set(v, o); return tx; }, update: (r, v) => { r.update(v); return tx; } }; return fn(tx); });
    TX = run.catch(() => {});
    return run;
  },
};

class HttpsError extends Error { constructor(code, message, details) { super(message); this.code = code; this.details = details; } }
const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, log: () => {} };
const httpsStub = { onCall: (o, h) => ({ __opts: o, __handler: typeof o === 'function' ? o : h }), onRequest: (o, h) => ({ __opts: o, __handler: h }), HttpsError };
const PKG = {
  'firebase-functions/v2/https': httpsStub,
  'firebase-functions/v2/scheduler': { onSchedule: (o, h) => ({ __opts: o, __handler: h }) },
  'firebase-functions/v2': { logger, https: httpsStub },
  'firebase-functions': { logger, https: httpsStub, config: () => ({}) },
  'firebase-functions/params': { defineSecret: (n) => ({ name: n, value: () => '' }), defineString: (n) => ({ name: n, value: () => '' }) },
  'firebase-admin/firestore': { getFirestore: () => DB, FieldValue, Timestamp },
  'firebase-admin/auth': { getAuth: () => ({ getUser: async (uid) => ({ uid, disabled: false, customClaims: {} }) }) },
  'firebase-admin/app': { initializeApp: () => ({}), getApps: () => [{}], getApp: () => ({}) },
  'firebase-admin': { initializeApp: () => ({}), apps: [{}], firestore: Object.assign(() => DB, { FieldValue }) },
};
const limiter = { enforceRateLimit: async () => ({ count: 1 }), httpRateLimit: async () => true, clientIp: () => '203.0.113.9', hashKey: (k) => String(k), provider: 'firestore', _upstashConfigured: false };
const FILES = {
  [fnPath('integrations/upstash-ratelimit.js')]: limiter,
  [fnPath('rate-limit.js')]: Object.assign({ rateLimitIpKey: (ip) => ip }, limiter),
  [fnPath('integrations/sentry.js')]: { withSentry: (n, fn) => fn, captureException: () => {}, ensureInit: () => {}, installRejectionHook: () => {} },
};
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(PKG, request)) return PKG[request];
  if (request.charAt(0) === '.') {
    let r = null;
    try { r = Module._resolveFilename(request, parent, isMain); } catch (_) { /* real load reports it */ }
    if (r && Object.prototype.hasOwnProperty.call(FILES, r)) return FILES[r];
  }
  return realLoad.apply(this, arguments);
};

const A = require(fnPath('integrations/price-adapter.js'));
const HD = require(fnPath('integrations/price-adapter-serpapi-homedepot.js'));
const { ApifyMenardsAdapter: MN, ApifyLowesAdapter: LW } = require(fnPath('integrations/price-adapter-apify.js'));
const RC = require(fnPath('price-retail-check.js'));
const L = require(fnPath('price-logic.js'));
const I = RC._internal;

// A fake fetch: answers from fixtures, records every call.
function fakeFetch(answer) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init: init || {} });
    const a = typeof answer === 'function' ? answer(String(url), init || {}) : answer;
    if (a instanceof Error) throw a;
    return { status: a.status || 200, headers: { get: (h) => (a.headers || {})[h.toLowerCase()] || null }, json: async () => a.body };
  };
  fn.calls = calls;
  return fn;
}
const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);

(async () => {
  console.log('\nA. The shared answer shape');
  ok('toCents: 12.98 → 1298, "$1,234.50" → 123450, 0 / -1 / "" / "abc" → null',
    A.toCents(12.98) === 1298 && A.toCents('$1,234.50') === 123450 && [0, -1, '', 'abc', null, true].every((v) => A.toCents(v) === null));
  ok('a query needs a retail store, a SKU or words, and a ZIP or store id',
    A.cleanQuery({ supplier: 'homedepot', sku: 'TEST-1', zip: '45122' }) !== null && A.cleanQuery({ supplier: 'abc', sku: 'X', zip: '45122' }) === null
    && A.cleanQuery({ supplier: 'homedepot', sku: 'TEST-1' }) === null && A.cleanQuery({ supplier: 'homedepot', zip: '45122' }) === null
    && A.cleanQuery({ supplier: 'homedepot', sku: 'bad sku;', zip: '45122' }) === null && A.cleanQuery({ supplier: 'homedepot', sku: 'T', zip: '4512' }) === null);
  ok('the stub secret and a blank secret are "not configured"', !A.okSecret(A.SECRET_STUB_VALUE) && !A.okSecret('  ') && A.okSecret(KEY));
  ok('provider text is clipped and control characters stripped', A.clip('a\u0000b\u0007c' + 'x'.repeat(300), 10) === 'a b cxxxxx');

  console.log('\nB. Home Depot through SerpApi');
  let f = fakeFetch({ body: HDFX.priced });
  let r = await HD.lookup({ secret: KEY, fetchImpl: f, nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122', storeId: '9901' });
  ok('a priced answer: $12.98 → 1298 cents, shelf, in stock, the store id, the adapter as source',
    r.ok && r.result.state === 'priced' && r.result.priceCents === 1298 && r.result.priceType === 'shelf' && r.result.inStock === true
    && r.result.storeId === '9901' && r.result.source === 'serpapi_homedepot' && r.result.checkedAt === NOW, r);
  const u = new URL(f.calls[0].url);
  ok('asks serpapi.com for the product by id at the store and ZIP, GET', u.host === 'serpapi.com' && u.searchParams.get('engine') === 'home_depot_product'
    && u.searchParams.get('product_id') === 'TEST-HD-0001' && u.searchParams.get('store_id') === '9901' && u.searchParams.get('delivery_zip') === '45122' && f.calls[0].init.method === 'GET');
  ok('never calls homedepot.com itself', f.calls.every((c) => !/homedepot\.com/.test(new URL(c.url).host)));
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: HDFX.promo }), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0002', zip: '45122' });
  ok('a sale: priceType promo with the regular price kept, out of stock', r.ok && r.result.priceType === 'promo' && r.result.priceCents === 3900 && r.result.listCents === 4500 && r.result.inStock === false, r);
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: HDFX.spent }), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('"run out of searches" is a spent quota (rate_limited)', !r.ok && r.reason === 'rate_limited', r);
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: HDFX.none }), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('"no results" is not_found, not an error', r.ok && r.result.state === 'not_found' && r.result.priceCents === null, r);
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch({ status: 401, body: {} }), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('401 → auth', !r.ok && r.reason === 'auth');
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch({ status: 429, headers: { 'retry-after': '30' }, body: {} }), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('429 → rate_limited with retryAfterMs', !r.ok && r.reason === 'rate_limited' && r.retryAfterMs === 30000);
  const te = new Error('timed out'); te.name = 'TimeoutError';
  r = await HD.lookup({ secret: KEY, fetchImpl: fakeFetch(te), nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('a timeout → timeout', !r.ok && r.reason === 'timeout');
  f = fakeFetch({ body: HDFX.priced });
  r = await HD.lookup({ secret: A.SECRET_STUB_VALUE, fetchImpl: f, nowMs: NOW }, { supplier: 'homedepot', sku: 'TEST-HD-0001', zip: '45122' });
  ok('no key: not_configured and no request made', !r.ok && r.reason === 'not_configured' && f.calls.length === 0);

  console.log('\nC. Menards and Lowe\'s through Apify');
  const MN_SET = { actorId: 'testuser~test-menards-actor', skuField: 'skus', zipField: 'zipCode' };
  f = fakeFetch({ body: APFX.menards });
  r = await MN.lookup({ secret: KEY, fetchImpl: f, nowMs: NOW, settings: MN_SET }, { supplier: 'menards', sku: 'TEST-MN-0001', zip: '45255' });
  ok('Menards: the item with the asked SKU, "$8.47" → 847, a sale against $9.49, in stock',
    r.ok && r.result.sku === 'TEST-MN-0001' && r.result.priceCents === 847 && r.result.priceType === 'promo' && r.result.listCents === 949 && r.result.inStock === true && r.result.source === 'apify_menards', r);
  const call0 = f.calls[0];
  ok('POSTs to api.apify.com for the configured actor, token in the Authorization header, never in the URL',
    new URL(call0.url).host === 'api.apify.com' && call0.url.indexOf('testuser~test-menards-actor') !== -1 && call0.init.method === 'POST'
    && call0.init.headers.Authorization === 'Bearer ' + KEY && call0.url.indexOf(KEY) === -1);
  const body = JSON.parse(call0.init.body);
  ok('the actor input uses the configured field names', Array.isArray(body.skus) && body.skus[0] === 'TEST-MN-0001' && body.zipCode === '45255');
  r = await LW.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: APFX.lowes }), nowMs: NOW, settings: { actorId: 'testuser~test-lowes-actor' } }, { supplier: 'lowes', sku: 'TEST-LW-0001', zip: '45122' });
  ok('Lowe\'s: itemNumber / name / currentPrice / "Limited stock" are read', r.ok && r.result.priceCents === 1548 && r.result.title === 'Test Brand Synthetic Pipe Boot' && r.result.inStock === true, r);
  f = fakeFetch({ body: APFX.lowes });
  r = await LW.lookup({ secret: KEY, fetchImpl: f, nowMs: NOW, settings: {} }, { supplier: 'lowes', sku: 'TEST-LW-0001', zip: '45122' });
  ok('no actor configured: not_configured, no request', !r.ok && r.reason === 'not_configured' && f.calls.length === 0);
  r = await LW.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: APFX.lowes }), nowMs: NOW, settings: { actorId: '../../evil' } }, { supplier: 'lowes', sku: 'TEST-LW-0001', zip: '45122' });
  ok('an actor id that is not an Apify id is refused', !r.ok && r.reason === 'not_configured');
  r = await MN.lookup({ secret: KEY, fetchImpl: fakeFetch({ status: 402, body: {} }), nowMs: NOW, settings: MN_SET }, { supplier: 'menards', sku: 'TEST-MN-0001', zip: '45255' });
  ok('402 (plan spent) → rate_limited', !r.ok && r.reason === 'rate_limited');
  r = await MN.lookup({ secret: KEY, fetchImpl: fakeFetch({ body: APFX.empty }), nowMs: NOW, settings: MN_SET }, { supplier: 'menards', sku: 'TEST-MN-0001', zip: '45255' });
  ok('no items → not_found', r.ok && r.result.state === 'not_found');

  console.log('\nD. A check writes a dated store price, and nothing else');
  const CO = 'co-test';
  const HD_OFFER = L.offerIdFor('homedepot', 'TEST-HD-0001');
  const seedOffer = (id, supplierId, sku, extra) => {
    W.docs['priceBook/' + CO + '/priceOffers/' + id] = Object.assign(L.stubOffer({ supplierId, sku, title: 'Test item' }), { latest: null, nextCheckMs: null }, extra || {});
  };
  const CFG = (over) => I.retailSettings({ retail: Object.assign({ enabled: true, zips: ['45122'], stores: { homedepot: { 45122: '9901' } }, staleAfterDays: 7, maxRequestsPerRun: 5, monthlyRequestCap: 10 }, over || {}) });
  const run = (o) => I.runRetailCheck(Object.assign({ db: DB, companyId: CO, offerIds: [HD_OFFER], config: CFG(), live: true, nowMs: NOW,
    secrets: { SERPAPI_API_KEY: KEY, APIFY_API_TOKEN: KEY }, fetchImpl: fakeFetch({ body: HDFX.priced }) }, o || {}));

  reset(); seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001');
  let ff = fakeFetch({ body: HDFX.priced });
  let out = await run({ live: false, fetchImpl: ff });
  ok('dry run: names what it would check, asks nobody, writes nothing', out.dryRun === true && out.results[0].state === 'would_check' && ff.calls.length === 0 && W.writes.length === 0, out);

  reset(); seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001', { watch: true });
  W.docs['catalogCosts/' + CO] = { costs: { p1: { cost: { good: 500 } } } };
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ fetchImpl: ff });
  ok('live: one request, priced 1298', ff.calls.length === 1 && out.requests === 1 && out.results[0].state === 'priced' && out.results[0].priceCents === 1298, out);
  const obsPaths = Object.keys(W.docs).filter((p) => p.indexOf('priceBook/' + CO + '/priceObservations/') === 0);
  const obs = obsPaths.length === 1 ? W.docs[obsPaths[0]] : null;
  ok('the ledger row: kind live_shelf, shelf price, 12,980,000 micros, attested as read by the adapter, dated today',
    !!obs && obs.kind === 'live_shelf' && obs.priceType === 'shelf' && obs.priceMicros === 12980000 && obs.attested === true
    && obs.source.channel === 'retail_check' && obs.source.adapter === 'serpapi_homedepot' && obs.source.actor.type === 'adapter' && obs.observedOn === '2026-12-21', obs);
  ok('no unit stated and the pack not confirmed: no per-unit price, so it can not reach a quote yet', !!obs && obs.catalogMicros === null);
  const offer = W.docs['priceBook/' + CO + '/priceOffers/' + HD_OFFER];
  ok('the offer keeps the answer as retailCheck and is due again in staleAfterDays', offer.retailCheck && offer.retailCheck.last.priceCents === 1298 && offer.nextCheckMs === NOW + 7 * 86400000, offer.retailCheck);
  ok('a shelf price ranks last on the evidence ladder (L5)', L.evidenceLevel({ kind: 'live_shelf', observedAtMs: NOW }, NOW) === 5);
  ok('the cost book and every sell price are untouched', W.docs['catalogCosts/' + CO].costs.p1.cost.good === 500
    && !W.writes.some((w) => /catalogCosts|productLibrary|companyProfile|estimates|leads/.test(w)), W.writes);
  ok('a shared cache row was written', W.writes.some((w) => /^set:retail_shelf_cache\//.test(w)));
  const meter = W.docs['priceBook/' + CO + '/priceMeter/retail_homedepot_2026-12'];
  ok('the month\'s Home Depot meter counts one request', meter && meter.count === 1, meter);

  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ fetchImpl: ff, nowMs: NOW + 86400000 });
  ok('a day later: the cached price is used, no request', ff.calls.length === 0 && out.results[0].state === 'cached' && out.results[0].cached === true && out.results[0].checkedAt === NOW, out);
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ fetchImpl: ff, nowMs: NOW + 86400000, force: true });
  ok('force asks again', ff.calls.length === 1);
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ fetchImpl: ff, nowMs: NOW + 8 * 86400000 });
  ok('past staleAfterDays the price is checked again', ff.calls.length === 1 && out.results[0].state === 'priced');

  console.log('\nE. When a provider fails, the last known price stands');
  reset(); seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001', { retailCheck: { last: { priceCents: 1250, source: 'serpapi_homedepot', checkedAtMs: NOW - 9 * 86400000 } } });
  out = await run({ fetchImpl: fakeFetch({ body: HDFX.spent }) });
  ok('a spent quota: kept_last with the last known $12.50, nothing written to the ledger', out.results[0].state === 'kept_last' && out.results[0].reason === 'rate_limited'
    && out.results[0].lastKnown.priceCents === 1250 && !W.writes.some((w) => /priceObservations|retail_shelf_cache/.test(w)), out);
  ok('…and the offer\'s last known price is unchanged', W.docs['priceBook/' + CO + '/priceOffers/' + HD_OFFER].retailCheck.last.priceCents === 1250);
  reset(); seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001');
  out = await run({ secrets: { SERPAPI_API_KEY: A.SECRET_STUB_VALUE } });
  const m2 = W.docs['priceBook/' + CO + '/priceMeter/retail_homedepot_2026-12'];
  ok('no key: kept_last, and the reserved request is given back', out.results[0].state === 'kept_last' && out.results[0].reason === 'not_configured' && m2 && m2.count === 0, [out.results[0], m2]);

  console.log('\nF. Request caps');
  reset();
  const ids = ['TEST-HD-0001', 'TEST-HD-0002', 'TEST-HD-0003'].map((s) => { const id = L.offerIdFor('homedepot', s); seedOffer(id, 'homedepot', s); return id; });
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ offerIds: ids, config: CFG({ maxRequestsPerRun: 2 }), fetchImpl: ff });
  ok('per-run cap 2: two requests, the third offer is over_cap', ff.calls.length === 2 && out.capped === true && out.results[2].state === 'over_cap', out.results.map((x) => x.state));
  reset();
  ids.forEach((id, i) => seedOffer(id, 'homedepot', 'TEST-HD-000' + (i + 1)));
  W.docs['priceBook/' + CO + '/priceMeter/retail_homedepot_2026-12'] = { count: 10 };
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ offerIds: ids, fetchImpl: ff });
  ok('monthly cap reached: no request at all', ff.calls.length === 0 && out.results.every((x) => x.state === 'over_cap'));
  reset();
  seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001');
  const two = CFG({ zips: ['45122', '45255'] });
  ff = fakeFetch({ body: HDFX.priced });
  out = await run({ config: two, fetchImpl: ff });
  ok('two ZIPs: one request each, the store id is used where it is set and the ZIP alone where it is not',
    ff.calls.length === 2 && new URL(ff.calls[0].url).searchParams.get('store_id') === '9901' && new URL(ff.calls[1].url).searchParams.get('store_id') === null
    && new URL(ff.calls[1].url).searchParams.get('delivery_zip') === '45255');
  reset(); seedOffer(HD_OFFER, 'homedepot', 'TEST-HD-0001');
  out = await run({ config: CFG({ zips: [] }) });
  ok('no ZIP set: nothing is checked (no ZIP is built into the code)', out.results[0].state === 'no_zip');
  reset();
  const ABC = L.offerIdFor('abc', 'TEST-ABC-1');
  W.docs['priceBook/' + CO + '/priceOffers/' + ABC] = { supplierId: 'abc', sku: 'TEST-ABC-1' };
  out = await run({ offerIds: [ABC] });
  ok('a distributor offer is not a retail check (distributor APIs stay on hold)', out.results[0].state === 'not_retail');

  console.log('\nG. The callable and its switches');
  const CALL = RC.priceCheckRetail.__handler;
  const req = (uid, data, token) => ({ auth: { uid, token: Object.assign({ uid }, token || {}) }, data, rawRequest: { headers: {}, ip: '203.0.113.9' } });
  const call = async (r2) => { try { return { value: await CALL(r2) } } catch (e) { return { code: e.code, message: e.message }; } };
  reset(); seedOffer('homedepot_TEST-HD-0001', 'homedepot', 'TEST-HD-0001');
  W.docs['companies/u_owner'] = { ownerId: 'u_owner' };
  let c = await call(req('u_noflag', { offerIds: ['homedepot_TEST-HD-0001'] }));
  ok('without supplierPricing: refused', c.code === 'failed-precondition', c);
  c = await call(req('u_owner', { offerIds: ['homedepot_TEST-HD-0001'] }));
  ok('flag on but the company is not on the allowlist: refused, nothing written', c.code === 'failed-precondition' && /not switched on/.test(c.message) && W.writes.length === 0, c);
  W.docs['integrations/pricing/companies/u_owner'] = { retail: { enabled: true, zips: ['45122'] } };
  W.docs['priceBook/u_owner/priceOffers/homedepot_TEST-HD-0001'] = W.docs['priceBook/' + CO + '/priceOffers/homedepot_TEST-HD-0001'];
  delete process.env.RETAIL_PRICE_CHECK_ENABLED;
  c = await call(req('u_owner', { offerIds: ['homedepot_TEST-HD-0001'] }));
  ok('allowlisted, env gate off: a dry run', c.value && c.value.dryRun === true && c.value.results[0].state === 'would_check', c);
  c = await call(req('u_owner', { offerIds: [] }));
  ok('0 items: invalid-argument', c.code === 'invalid-argument');
  W.docs['feature_flags/global'] = { priceCheckDisabled: true };
  c = await call(req('u_owner', { offerIds: ['homedepot_TEST-HD-0001'] }));
  ok('the kill switch stops it', c.code === 'failed-precondition' && /paused/.test(c.message));
  c = await call(req('u_rep', { offerIds: ['homedepot_TEST-HD-0001'] }, { companyId: 'u_owner', role: 'sales_rep' }));
  ok('a sales rep is refused', c.code === 'permission-denied', c);

  console.log('\nH. The weekly refresh');
  reset();
  W.docs['integrations/pricing/companies/co-on'] = { retail: { enabled: true, zips: ['45122'] } };
  W.docs['integrations/pricing/companies/co-off'] = { retail: { enabled: false, zips: ['45122'] } };
  W.docs['integrations/pricing/companies/co-paused'] = { retail: { enabled: true, paused: true, zips: ['45122'] } };
  const put = (co, sku, extra) => { W.docs['priceBook/' + co + '/priceOffers/' + L.offerIdFor('homedepot', sku)] = Object.assign(L.stubOffer({ supplierId: 'homedepot', sku, title: 't' }), { latest: null }, extra); };
  put('co-on', 'TEST-HD-0001', { watch: true, nextCheckMs: 0 });
  put('co-on', 'TEST-HD-0002', { watch: true, nextCheckMs: NOW + 86400000 });
  put('co-on', 'TEST-HD-0003', { watch: false, nextCheckMs: null });
  put('co-off', 'TEST-HD-0001', { watch: true, nextCheckMs: 0 });
  put('co-paused', 'TEST-HD-0001', { watch: true, nextCheckMs: 0 });
  ff = fakeFetch({ body: HDFX.priced });
  let s = await I.runRefresh({ db: DB, nowMs: NOW, live: true, secrets: { SERPAPI_API_KEY: KEY }, fetchImpl: ff });
  ok('only the allowlisted company, only its watched offer that is due (a never-checked one included)', s.companies === 1 && s.offers === 1 && ff.calls.length === 1, s);
  reset();
  W.docs['integrations/pricing/companies/co-on'] = { retail: { enabled: true, zips: ['45122'] } };
  put('co-on', 'TEST-HD-0001', { watch: true, nextCheckMs: 0 });
  ff = fakeFetch({ body: HDFX.priced });
  s = await I.runRefresh({ db: DB, nowMs: NOW, live: false, secrets: { SERPAPI_API_KEY: KEY }, fetchImpl: ff });
  ok('refresh gate off: counts only, no request, nothing written', s.dryRun === true && ff.calls.length === 0 && W.writes.length === 0, s);

  console.log('\nI. Source guards');
  const srcs = ['integrations/price-adapter.js', 'integrations/price-adapter-serpapi-homedepot.js', 'integrations/price-adapter-apify.js', 'price-retail-check.js'].map((p) => fs.readFileSync(fnPath(p), 'utf8'));
  ok('no ZIP, store id or key is written into the code', srcs.every((t) => !/45122|45255/.test(t)) && srcs.every((t) => !/api_key=[A-Za-z0-9]{8,}|Bearer [A-Za-z0-9]{8,}/.test(t)));
  ok('no store website is fetched directly', srcs.every((t) => !/https:\/\/(www\.)?(homedepot|lowes|menards)\.com/.test(t)));
  ok('both keys come from the secret registry', /SERPAPI_API_KEY:\s+defineSecret\('SERPAPI_API_KEY'\)/.test(fs.readFileSync(fnPath('integrations/_shared.js'), 'utf8'))
    && /APIFY_API_TOKEN:\s+defineSecret\('APIFY_API_TOKEN'\)/.test(fs.readFileSync(fnPath('integrations/_shared.js'), 'utf8')));
  ok('the check never writes a cost book', !/catalogCosts|approveCost/.test(srcs[3]));
  ok('a caller still can not send a live_shelf row (adapter rows only)', L.sanitizeObservation({ offerId: 'homedepot_TEST-1', kind: 'live_shelf', priceMicros: 10000, statedUnit: 'EA', priceType: 'net', taxIncluded: false, observedOn: '2026-12-21' }, { nowMs: NOW }).reason === 'bad_kind');

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FATAL', e && e.stack); process.exit(1); });
