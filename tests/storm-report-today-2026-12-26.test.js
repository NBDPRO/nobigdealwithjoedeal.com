/**
 * tests/storm-report-today-2026-12-26.test.js - today's storms are in the feed.
 *
 * functions/storm-report.js ended its newest year at 00:00 UTC today (7 or 8 PM
 * Eastern the evening before) and kept that answer for 24 hours, so hail at 3 PM
 * did not reach Mission Control, the door-knock map or /roof-check until the next
 * night. Here the real handler runs against a fake IEM that honours sts / ets, on
 * a clock the test moves.
 *
 *   1. the newest year runs to this minute; the older years are unchanged and touch
 *   2. a kept history gets the last few days laid over it, at most every 10
 *      minutes, one request shared by every address
 *   3. the overlay replaces its days: nothing counted twice, a withdrawn report goes
 *   4. IEM failing on the small request still serves the history, and says how
 *      current it is (reportsThrough)
 *
 * Run: node tests/storm-report-today-2026-12-26.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const F = (rel) => path.join(__dirname, '..', 'functions', rel);
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? '\n       ' + JSON.stringify(detail).slice(0, 600) : '')); }
}

const realLoad = Module._load;
let stubs = null;
Module._load = function (request) { return stubs && Object.prototype.hasOwnProperty.call(stubs, request) ? stubs[request] : realLoad.apply(this, arguments); };
const realNow = Date.now, RealDate = Date;
let now = 0;
// `new Date()` and Date.now() in the handler both read the test's clock
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };

const LAT = 39.087, LON = -84.39;
const feat = (valid, magf, x) => ({ geometry: { coordinates: [LON + 0.02, LAT + 0.02] }, properties: Object.assign({ typetext: 'HAIL', magf, valid, city: 'Mason' }, x || {}) });

function world(reports) {
  const store = {}, asked = [];
  let down = false;
  const db = { doc: (p) => ({ get: async () => ({ exists: store[p] !== undefined, data: () => store[p] }), set: async (v) => { store[p] = JSON.parse(JSON.stringify(v)); } }) };
  stubs = {
    'firebase-functions/v2/https': { onRequest: (o, h) => ({ __handler: h }) },
    'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => db },
    './integrations/upstash-ratelimit': { httpRateLimit: async () => true },
    './integrations/asos-gust': { gustsForTopStormDays: async () => [] },
  };
  delete require.cache[F('storm-report.js')];
  const handler = require(F('storm-report.js')).stormReport.__handler;
  stubs = null;
  global.fetch = async (url) => {
    const q = new URL(url).searchParams, sts = q.get('sts').slice(0, 16), ets = q.get('ets').slice(0, 16);
    asked.push([sts, ets]);
    if (down) throw new Error('timeout');
    return { ok: true, json: async () => ({ features: reports.filter((f) => f.properties.valid.slice(0, 16) >= sts && f.properties.valid.slice(0, 16) < ets) }) };
  };
  return {
    store, asked, setDown: (v) => { down = v; },
    async get(lat, lon) {
      const res = { headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; } };
      await handler({ query: { lat: String(lat || LAT), lon: String(lon || LON) } }, res);
      return res;
    },
  };
}
const dates = (r) => r.body.events.map((e) => e.date);

(async () => {
  // 5:30 PM Eastern on April 14: hail fell at 3 PM (19:00 UTC)
  now = RealDate.parse('2027-04-14T21:30:00Z');
  console.log('\n1. the newest year runs to this minute');
  {
    const w = world([feat('2027-04-14T19:00:00Z', 1.5), feat('2025-06-01T20:00:00Z', 1)]);
    const r = await w.get();
    ok("this afternoon's hail is in the report", dates(r).indexOf('2027-04-14T19:00:00Z') !== -1, dates(r));
    ok('the newest request ends now, not at 00:00 UTC', w.asked[0][1] === '2027-04-14T21:30', w.asked[0]);
    ok('five yearly requests, each one starting where the next one ends', w.asked.length === 5 && w.asked.slice(1).every((a, i) => a[1] === w.asked[i][0]), w.asked);
    ok('it says how current it is', r.body.reportsThrough === now);
    ok('nothing but the kept history is written', Object.keys(w.store).join() === 'public_cache/' + require(F('asos-gust-logic')).stormReportCacheKey(LAT, LON), Object.keys(w.store));
  }

  console.log('\n2. a kept history gets the last few days laid over it');
  {
    const reports = [feat('2025-06-01T20:00:00Z', 1)];
    const w = world(reports);
    now = RealDate.parse('2027-04-14T12:00:00Z');                 // 8 AM: a clear morning
    await w.get(); await w.get(39.2, -84.5);
    const first = w.asked.length;
    now += 5 * 60000; await w.get();
    ok('5 minutes on: served from the kept history, nothing asked', w.asked.length === first, w.asked.length - first);
    now = RealDate.parse('2027-04-14T19:20:00Z');                 // hail at 3 PM, 20 minutes ago
    reports.push(feat('2027-04-14T19:00:00Z', 1.75));
    const r = await w.get();
    ok('the hail shows although the history is from this morning', dates(r)[0] === '2027-04-14T19:00:00Z' && r.body.cached === true, dates(r));
    ok('counts, storm days and the largest hail move with it', r.body.counts.total === 2 && r.body.counts.hail === 2 && r.body.counts.stormDays === 2 && r.body.maxHail === 1.75, r.body.counts);
    ok('it took ONE small request (the last few days)', w.asked.length === first + 1 && w.asked[first][0] === '2027-04-12T00:00' && w.asked[first][1] === '2027-04-14T19:20', w.asked.slice(first));
    ok('it says how current it is, and when the history was read', r.body.reportsThrough === now && r.body.fetchedAt < now);
    ok('browsers and the CDN hold it for 5 minutes, not an hour', r.headers['Cache-Control'] === 'public, max-age=300', r.headers);
    const other = await w.get(39.2, -84.5);
    ok('another address shares that request', w.asked.length === first + 1 && other.body.counts.total === 2, w.asked.length - first);
    now += 9 * 60000; await w.get();
    ok('9 minutes on: still the same one', w.asked.length === first + 1);
    now += 2 * 60000; await w.get();
    ok('past 10 minutes: asked again', w.asked.length === first + 2);
  }

  console.log('\n3. the overlay replaces its days');
  {
    const reports = [feat('2027-04-14T10:00:00Z', 1), feat('2027-04-13T22:00:00Z', 1.25), feat('2024-05-05T20:00:00Z', 2)];
    const w = world(reports);
    now = RealDate.parse('2027-04-14T12:00:00Z');
    const a = await w.get();
    now += 60 * 60000;
    const b = await w.get();
    ok('the same reports are not counted twice', a.body.counts.total === 3 && JSON.stringify(b.body.counts) === JSON.stringify(a.body.counts) && b.body.events.length === 3, b.body.counts);
    reports.shift();                                              // the Weather Service withdrew one
    now += 60 * 60000;
    const c = await w.get();
    ok('a withdrawn report goes away the same day', c.body.counts.total === 2 && c.body.counts.stormDays === 2 && dates(c).indexOf('2027-04-14T10:00:00Z') === -1, c.body.counts);
    ok('older years are untouched', dates(c).indexOf('2024-05-05T20:00:00Z') !== -1 && c.body.maxHail === 2);
  }

  console.log('\n4. IEM down');
  {
    const w = world([feat('2027-04-14T10:00:00Z', 1)]);
    now = RealDate.parse('2027-04-14T12:00:00Z');
    const built = now;
    await w.get();
    w.setDown(true); now += 60 * 60000;
    const before = w.asked.length;
    const r = await w.get();
    ok('the history is still served, and it says it is only current to when it was read', r.code === 200 && r.body.counts.total === 1 && r.body.reportsThrough === built, r.body.reportsThrough);
    now += 20000; await w.get();
    ok('a request that just failed is not asked again for every visitor', w.asked.length === before + 1, w.asked.length - before);
    w.setDown(false); now += 61000;
    ok('...and is a minute later', (await w.get()).body.reportsThrough === now);
    // only the newest year lost
    const w2 = world([]);
    const real = global.fetch; let n = 0;
    global.fetch = async (u) => { if (n++ === 0) throw new Error('timeout'); return real(u); };
    const p = await w2.get();
    ok('a report that lost the newest year does not claim to be current', p.body.partial === true && p.body.reportsThrough === null, p.body.reportsThrough);
  }

  global.Date = RealDate; Date.now = realNow;
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
