/**
 * tests/roof-check-full-year-2026-12-27.test.js — the public Roof Check page counts
 * every storm report, and says so when it cannot.
 *
 * The feed stops at 10,000 reports without saying so. functions/storm-report.js asked
 * for a year of OH, KY and IN at once and assumed it fit; the past year does not, so a
 * homeowner was shown too few hail reports as the whole count. The real handler runs
 * here against a fake feed with that same silent cap.
 *
 *   1. a year over the cap: every nearby report is counted, once
 *   2. a part that cannot be read: what was found still shows, marked partial, not kept
 *   3. a year under the cap still costs one request
 *   4. "hail within 10 miles" counts every report, not only the newest 200 sent
 *   5. the page's own words for each of those
 *
 * Run: node tests/roof-check-full-year-2026-12-27.test.js
 */
'use strict';
const path = require('path');
const Module = require('module');
const K = require('./lib/src-kit');
const F = (rel) => path.join(__dirname, '..', 'functions', rel);
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? '\n       ' + JSON.stringify(detail).slice(0, 700) : '')); }
}
const realLoad = Module._load;
let stubs = null;
Module._load = function (r) { return stubs && Object.prototype.hasOwnProperty.call(stubs, r) ? stubs[r] : realLoad.apply(this, arguments); };
const RealDate = Date, NOW = RealDate.parse('2026-12-27T15:00:00Z'), DAY = 86400000;
global.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } };

const LAT = 39.087, LON = -84.39, CAP = 10000;
const at = (ms) => new RealDate(ms).toISOString().slice(0, 16) + ':00Z';
const rep = (ms, x) => ({ geometry: { coordinates: [LON + 0.02, LAT + 0.02] }, properties: Object.assign({ typetext: 'HAIL', magf: 1, valid: at(ms), city: 'Mason' }, x || {}) });
const snow = (ms) => ({ geometry: { coordinates: [-86, 41] }, properties: { typetext: 'SNOW', magf: 3, valid: at(ms) } });

function world(reports, o) {
  const store = {}, asked = [], x = o || {};
  const rows = reports.map((f) => [f.properties.valid.slice(0, 16), f]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const db = { doc: (p) => ({ get: async () => ({ exists: store[p] !== undefined, data: () => store[p] }), set: async (v) => { store[p] = JSON.parse(JSON.stringify(v)); } }) };
  stubs = {
    'firebase-functions/v2/https': { onRequest: (_, h) => ({ __handler: h }) }, 'firebase-functions/v2': { logger: { info() {}, warn() {}, error() {} } },
    'firebase-admin/firestore': { getFirestore: () => db }, './integrations/upstash-ratelimit': { httpRateLimit: async () => true }, './integrations/asos-gust': { gustsForTopStormDays: async () => [] },
  };
  delete require.cache[F('storm-report.js')];
  const handler = require(F('storm-report.js')).stormReport.__handler;
  stubs = null;
  global.fetch = async (url) => {
    const q = new URL(url).searchParams, s = q.get('sts').slice(0, 16), e = q.get('ets').slice(0, 16);
    asked.push([s, e]);
    if (x.fail && x.fail(s, e, asked.length)) throw new Error('timeout');
    // both ends count, oldest first, and it stops at the cap without a word
    return { ok: true, json: async () => ({ features: rows.filter((r) => r[0] >= s && r[0] <= e).slice(0, CAP).map((r) => r[1]) }) };
  };
  return { asked, store, setFail: (f) => { x.fail = f; }, async get() {
    const res = { headers: {}, status() { return this; }, json(b) { this.body = b; return this; }, set(k, v) { this.headers[k] = v; return this; } };
    await handler({ query: { lat: String(LAT), lon: String(LON) } }, res);
    return res;
  } };
}
// a busy year: 14,000 far-off reports, and one hail report near the house every 10 days
const busy = [];
for (let i = 0; i < 14000; i++) busy.push(snow(NOW - 360 * DAY + Math.floor(i * 359 * DAY / 14000)));
const hail = Array.from({ length: 36 }, (_, i) => rep(NOW - (i * 10 + 1) * DAY));
const page = (() => {   // the page's own functions, run with a plain set of elements
  const src = K.read('docs/assets/js/roof-check.js');
  return (data) => {
    const els = {};
    const $ = (id) => els[id] || (els[id] = { style: {}, textContent: '', innerHTML: '', hidden: false });
    const cut = (name) => K.sliceFn(src, name);
    const run = new Function('S', '$', 'show', 'trackStep', 'gtagEvent', 'PROGRESS', 'esc', 'fmtDate', 'stat', 'renderGusts',
      ['nearWithin', 'hailWithin10', 'staleLine', 'chip', 'renderTeaser', 'renderReport'].map(cut).join('\n') + '\nrenderTeaser(); renderReport();');
    run({ data, lat: LAT, lon: LON }, $, () => {}, () => {}, () => {}, {}, String, String, (n, t) => '[' + n + ' ' + t + ']', () => {});
    return els;
  };
})();

(async () => {
  console.log('\n1. a year over the cap');
  {
    const w = world(busy.concat(hail)), r = await w.get(), b = r.body;
    ok('every hail report near the house is counted, once', b.counts.hail === 36 && b.counts.total === 36, b.counts);
    ok('the full answer was read again in halves', w.asked.length === 7, w.asked);
    ok('nothing is missing, so it is not marked partial, and it is kept', b.partial === undefined && Object.keys(w.store).length === 1);
    ok('the newest report is there', b.events[0].date === at(NOW - DAY), b.events[0]);
    const edge = rep(Math.floor((NOW + RealDate.UTC(2025, 11, 27)) / 2 / 60000) * 60000);
    ok('a report on the very minute the year is split at counts once', (await world(busy.concat([edge])).get()).body.counts.hail === 1);
  }
  console.log('\n2. a part that cannot be read');
  {
    const w = world(busy.concat(hail), { fail: (s, e, n) => n > 1 && e === '2026-12-27T15:00' }), r = await w.get(), b = r.body;
    ok('what was found still shows', b.counts.hail > 18 && b.counts.hail < 36, b.counts);
    ok('marked partial, with four whole years, and not kept', b.partial === true && b.failedYears === 1 && Object.keys(w.store).length === 0 && r.headers['Cache-Control'] === 'no-store', b);
    ok('it does not claim to be current', b.reportsThrough === null);
    const day = []; for (let i = 0; i < 12000; i++) day.push(snow(NOW - 2 * DAY + i * 300));
    const d = await world(day.concat(hail)).get();
    ok('one hour over the cap by itself: partial, never a clean count', d.body.partial === true && d.body.counts.hail >= 35, d.body.counts);
  }
  console.log('\n3. years under the cap');
  {
    const w = world(hail), r = await w.get();
    ok('five years, five requests, as before', w.asked.length === 5 && r.body.counts.hail === 36, w.asked);
  }
  {
    const met = rep(RealDate.UTC(2025, 11, 27));
    ok('a report on the minute two years meet counts once', (await world([met]).get()).body.counts.hail === 1);
  }
  {
    // an answer kept before this change has no hailNear, and may have been cut off
    const key = 'public_cache/' + require(F('asos-gust-logic')).stormReportCacheKey(LAT, LON);
    const old = () => ({ fetchedAt: NOW - 3600000, data: { counts: { total: 1, hail: 1, wind: 0, tornado: 0, stormDays: 1 }, events: [], years: 5, radiusMi: 30 } });
    const w = world(hail); w.store[key] = old();
    const b = (await w.get()).body;
    ok('an old kept answer is not served: it is read again', b.counts.hail === 36 && b.counts.hailNear === 36, b.counts);
    ok('...and the new one is kept and served', typeof w.store[key].data.counts.hailNear === 'number' && (w.asked.length = 0, (await w.get()).body.counts.hail === 36) && w.asked.length <= 1, w.asked);
    const d = world(hail, { fail: () => true }); d.store[key] = old();
    const r = (await d.get()).body;
    ok('...nor when the feed is down: the page says it could not check', r.empty === true && !(r.counts && r.counts.total), r);
  }
  console.log('\n4 and 5. the page');
  {
    const old = Array.from({ length: 30 }, (_, i) => rep(NOW - (900 + i) * DAY)), wind = Array.from({ length: 260 }, (_, i) => rep(NOW - (i + 1) * DAY, { typetext: 'TSTM WND DMG', magf: null }));
    const b = (await world(old.concat(wind)).get()).body, p = page(b);
    ok('30 older hail reports sit behind 260 newer wind reports: all 30 are counted within 10 miles', b.events.length === 200 && b.counts.hailNear === 30 && /30 hail within 10 mi/.test(p['rc-teaser-chips'].innerHTML), [b.counts, p['rc-teaser-chips'].innerHTML]);
    ok('a short list says it is short', /The list shows \d+ of the 290 reports\./.test(p['rc-rep-source'].textContent), p['rc-rep-source'].textContent);
    const all = page((await world(hail.slice(0, 3)).get()).body);
    ok('a whole list says nothing extra', !/The list shows|could not be checked/.test(all['rc-rep-source'].textContent) && !/couldn’t be checked/.test(all['rc-teaser-sub'].textContent), all['rc-rep-source'].textContent);
    const g = page((await world(busy.concat(hail), { fail: (s, e, n) => n > 1 && e === '2026-12-27T15:00' }).get()).body);
    ok('a gap is said beside the count and under the list, with Try again', /there may be more/.test(g['rc-teaser-sub'].textContent) && /there may be more/.test(g['rc-rep-source'].textContent) && g['rc-retry'].hidden === false, [g['rc-teaser-sub'].textContent, g['rc-rep-source'].textContent]);
    const one = page((await world([hail[0]]).get()).body), two = page((await world(hail.slice(0, 2)).get()).body);
    ok('one report is "1 storm report", two are "2 storm reports", never "events"', one['rc-teaser-headline'].textContent === 'We found 1 storm report near this address' && two['rc-teaser-headline'].textContent === 'We found 2 storm reports near this address' && /\[1 storm report\]/.test(one['rc-rep-summary'].innerHTML), [one['rc-teaser-headline'].textContent, one['rc-rep-summary'].innerHTML]);
    const before = page({ counts: { total: 1, hail: 1 }, events: [{ type: 'hail', distanceMi: 3, date: at(NOW), magnitude: 1 }] });
    ok('an answer kept from before this change still counts its own rows', /1 hail within 10 mi/.test(before['rc-teaser-chips'].innerHTML));
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
