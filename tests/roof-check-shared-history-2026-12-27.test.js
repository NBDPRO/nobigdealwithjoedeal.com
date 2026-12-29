/**
 * tests/roof-check-shared-history-2026-12-27.test.js — a new address on /roof-check is
 * worked out from one kept copy of the five years, and gets the same answer.
 *
 * The feed cannot search by place, so every new address read five years of three states
 * again: about 36 seconds with a homeowner waiting. hailMatchCron now reads them once a
 * day (functions/storm-history.js). The real handler and the real refresh run here
 * against a fake feed with the real one's silent 10,000 cap.
 *
 *   1. the answer from the kept copy equals the answer read live, address by address
 *   2. a new address costs at most the one small request for the last few days
 *   3. with nothing kept, the first lookup reads live and keeps it for the next address
 *   4. a lost, cut-off or near-empty year never replaces the kept copy
 *   5. a copy over two days old is not used
 *   6. the feed being down no longer blanks a new address, and it says how current it is
 *   7. a real-sized history fits in one document
 *
 * Run: node tests/roof-check-shared-history-2026-12-27.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const F = (rel) => path.join(__dirname, '..', 'functions', rel);
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? '\n       ' + JSON.stringify(detail).slice(0, 700) : '')); }
}
const realLoad = Module._load;
let stubs = null;
Module._load = function (r) { return stubs && Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : realLoad.apply(this, arguments); };
const RealDate = Date, DAY = 86400000, HOUR = 3600000, T0 = RealDate.parse('2026-12-27T15:00:00Z');
let now = T0;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };

const CAP = 10000, HIST = 'public_cache/storm_history';
const at = (ms) => new RealDate(ms).toISOString().slice(0, 16) + ':00Z';
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const KINDS = [['HAIL', 1.25], ['TSTM WND GST', 61], ['TSTM WND DMG', null], ['TORNADO', ''], ['SNOW', 4], ['HAIL', '0.88'], ['NON-TSTM WND GST', 52]];
const CITIES = ['Mason', 'Milford', 'Hebron', '2 NNE Loveland', 'Batavia', ''];
function report(ms, x) {
  const k = KINDS[Math.floor(rnd() * KINDS.length)];
  return Object.assign({ geometry: { coordinates: [Math.round((-88 + rnd() * 7) * 100) / 100, Math.round((36.6 + rnd() * 5) * 100) / 100] },
    properties: { typetext: k[0], magf: k[1], valid: at(ms), city: CITIES[Math.floor(rnd() * CITIES.length)] } }, x || {});
}
// five years across the three states; the newest year alone is over the feed's cap
const many = (from, days, n) => Array.from({ length: n }, () => report(from - Math.floor(rnd() * days * 1440) * 60000));
const base = many(T0, 364, 12500).concat(...[1, 2, 3, 4].map((y) => many(T0 - y * 365.3 * DAY, 363, 5000)));
const PLACES = [[39.087, -84.39], [39.36, -84.31], [38.99, -84.73], [39.76, -84.19], [38.25, -85.76]];

function feed(reports) {
  const w = { asked: [], down: null, reports };
  w.fetch = async (url) => {
    const q = new URL(url).searchParams, s = q.get('sts').slice(0, 16), e = q.get('ets').slice(0, 16);
    w.asked.push([s, e]);
    if (w.down && w.down(s, e)) throw new Error('timeout');
    const rows = w.reports.filter((r) => { const v = r.properties.valid.slice(0, 16); return v >= s && v <= e; })
      .sort((a, b) => (a.properties.valid < b.properties.valid ? -1 : a.properties.valid > b.properties.valid ? 1 : 0));
    return { ok: true, json: async () => ({ features: JSON.parse(JSON.stringify(rows.slice(0, CAP))) }) };
  };
  global.fetch = w.fetch;
  return w;
}
/** One server: its own memory, on the store it is given. */
function server(store) {
  const db = { doc: (p) => ({ get: async () => ({ exists: store[p] !== undefined, data: () => store[p] }), set: async (v) => { store[p] = JSON.parse(JSON.stringify(v)); } }) };
  stubs = {
    'firebase-functions/v2/https': { onRequest: (_, h) => ({ __handler: h }) }, 'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => db }, './integrations/upstash-ratelimit': { httpRateLimit: async () => true }, './integrations/asos-gust': { gustsForTopStormDays: async () => [] },
  };
  delete require.cache[F('storm-report.js')]; delete require.cache[F('storm-history.js')];
  const handler = require(F('storm-report.js')).stormReport.__handler, H = require(F('storm-history.js'));
  stubs = null;
  return {
    refresh: () => H.refreshStormHistory(db),
    async get(lat, lon) {
      const res = { headers: {}, status() { return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; } };
      await handler({ query: { lat: String(lat), lon: String(lon) } }, res);
      return res.body;
    },
  };
}
const facts = (b) => { const o = Object.assign({}, b); delete o.cached; delete o.fetchedAt; return JSON.stringify(o); };

(async () => {
  console.log('\n1 and 2. the same answer, without the wait');
  const kept = {}, copy = () => JSON.parse(JSON.stringify({ [HIST]: kept[HIST] }));   // the shared copy alone: no address looked up yet
  {
    const f = feed(base), r = await server(kept).refresh();
    ok('the daily read keeps all five years', r.kept === true && r.failedYears === 0 && !!kept[HIST] && f.asked.length === 7, [r, f.asked.length]);
    const s = server(kept); let same = 0, total = 0;
    f.asked.length = 0;
    const fast = []; for (const p of PLACES) fast.push(await s.get(...p));
    ok('five new addresses: the feed is not asked at all', f.asked.length === 0, f.asked);
    for (let i = 0; i < PLACES.length; i++) {
      const live = await server({}).get(...PLACES[i]);
      total += live.counts.total;
      if (facts(live) === facts(fast[i])) same++; else ok('same answer at ' + PLACES[i], false, [live.counts, fast[i].counts]);
    }
    ok('counts, dates, sizes and the list are the same as five live lookups', same === PLACES.length && total > 500, [same, total]);
  }
  console.log('\nhours later');
  {
    now = T0 + 20 * HOUR;
    const f = feed(base.concat({ geometry: { coordinates: [-84.4, 39.1] }, properties: { typetext: 'HAIL', magf: 1.75, valid: at(now - HOUR), city: 'Mason' } }));
    const store = copy(), s = server(store), b = await s.get(...PLACES[0]);
    ok("hail from an hour ago is in a new address's answer", b.events[0].date === at(now - HOUR) && b.events[0].magnitude === 1.75, b.events[0]);
    ok('...for one small request, and it says it is current', f.asked.length === 1 && f.asked[0][0] === '2026-12-26T00:00' && b.reportsThrough === now, [f.asked, b.reportsThrough]);
    const live = await server({}).get(...PLACES[0]);
    ok('...with the counts a live lookup gives', JSON.stringify(live.counts) === JSON.stringify(b.counts), [live.counts, b.counts]);
    f.asked.length = 0; await s.get(...PLACES[1]);
    ok('the next new address shares it', f.asked.length === 0, f.asked);
    const key = 'public_cache/' + require(F('asos-gust-logic')).stormReportCacheKey(...PLACES[0]);
    ok("the address's own kept answer has it too (the follow-up email reads that)", store[key] && store[key].data.events[0].date === at(now - HOUR) && store[key].fetchedAt === now, key);
  }
  console.log('\n3. nothing kept yet');
  {
    now = T0;
    const f = feed(base), store = {};
    await server(store).get(...PLACES[0]);
    ok('the first lookup reads the five years itself and keeps them', f.asked.length === 7 && !!store[HIST], f.asked.length);
    f.asked.length = 0; await server(store).get(...PLACES[1]);
    ok('another address, on another server, does not', f.asked.length === 0, f.asked);
  }
  console.log('\n4. a bad read never replaces a good one');
  {
    const store = copy(), was = JSON.stringify(store[HIST]);
    now = T0 + 24 * HOUR;
    const f = feed(base); f.down = (s) => s.startsWith('2023-12');
    let r = await server(store).refresh();
    ok('one year lost: the kept copy stays', r.kept === false && JSON.stringify(store[HIST]) === was, r);
    f.down = (s, e) => s === '2025-12-28T00:00' && !/^2026-12/.test(e);        // half of the year that is over the cap
    r = await server(store).refresh();
    ok('part of a full year lost: the kept copy stays', r.kept === false && JSON.stringify(store[HIST]) === was, r);
    f.down = null; f.reports = base.filter((x) => !/^2024/.test(x.properties.valid));
    r = await server(store).refresh();
    ok('a year that comes back all but empty: the kept copy stays', r.kept === false && JSON.stringify(store[HIST]) === was, r);
    f.reports = base; r = await server(store).refresh();
    ok('a good day replaces it', r.kept === true && store[HIST].at === now, r);
  }
  console.log('\n5 and 6. an old copy, and a feed that is down');
  {
    now = T0 + 30 * HOUR;
    let f = feed(base); f.down = () => true;
    const b = await server(copy()).get(...PLACES[0]);
    ok('feed down: a new address still gets its history, and the time it is good to', b.counts.total > 0 && !b.empty && !b.partial && b.reportsThrough === T0, [b.counts, b.reportsThrough]);
    now = T0 + 49 * HOUR;
    f = feed(base);
    const store = copy(); await server(store).get(...PLACES[0]);
    ok('over two days old: the feed is read again, and that is kept', f.asked.length >= 5 && store[HIST].at === now, f.asked.length);
    f = feed(base); f.down = () => true;
    const d = await server(copy()).get(...PLACES[0]);
    ok('over two days old and the feed is down: it says it could not check', d.empty === true, d.counts);
  }
  console.log('\n7. size');
  {
    now = T0;
    const store = {}; feed(many(T0, 364, 9000).concat(...[1, 2, 3, 4].map((y) => many(T0 - y * 365.3 * DAY, 363, 9000))));
    const r = await server(store).refresh();
    ok('38,000 storm reports (24,556 on 2026-12-27) fit in one document', r.kept === true && r.reports > 36000 && store[HIST].z.length < 1000000, [r, store[HIST] && store[HIST].z.length]);
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
