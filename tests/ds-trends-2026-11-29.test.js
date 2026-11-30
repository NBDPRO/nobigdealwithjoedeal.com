/**
 * tests/ds-trends-2026-11-29.test.js
 *
 * The "How I felt" trends card (Daily Success, audit expansion 3): 30 / 90 day lines for the ratings already stored (the day page's
 * Overall / Energy / Focus, the wrap-up's body feel, the check-in's sleep / soreness / energy) and up to three plain comparisons.
 *
 * Part 1 drives trends-logic.js with tables: what counts as a rating, which days are in a range, when a rating has "enough" to draw,
 * and that every number in an observation is one a hand count gives. Part 2 runs trends-ui.js in a vm against a fake page with the
 * real logic: the ratings are read through the wrap-up and check-in modules' own load(), the card says "not enough data yet" below
 * the minimum, and its one mount function never wraps or re-runs renderDash.
 *
 * Run: node tests/ds-trends-2026-11-29.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const DIR = path.join(DS, 'js');
const T = require(path.join(DIR, 'trends-logic.js'));
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

const TODAY = '2026-11-29'; // a Sunday
const back = (n) => T.addDays(TODAY, -n);
const pg = (dk, data, suf) => ({ id: dk + (suf || 1), dk, suf: suf || 1, name: '', data });
const metric = (sum, id) => sum.metrics.find((m) => m.id === id);

console.log('\n1. what counts as a rating (parseRating)');
{
  const rows = [
    ['7', 7], ['7.5', 7.5], ['10', 10], ['1', 1], ['7/10', 7], ['7 / 10', 7], ['10/10', 10], ['8 out of 10', 8], ['8 of 10', 8],
    ['Overall: 7/10', 7], ['Energy: 6', 6], ['7 - long day', 7], ['7, tired', 7], ['7.', 7], [' 9 ', 9], [6, 6],
    ['', null], ['   ', null], [null, null], [undefined, null], ['good', null], ['0', null], ['11', null], ['100', null], ['75%', null],
    ['7 (rough day)', 7], ['7/10 tired', 7], ['7/10, long day', 7], ['7 out of 10 - ok', 7], ['8!', 8], ['7 \u2013 long day', 7], ['Focus: 6 - scattered', 6],
    ['3 of 5', null], ['3 out of 5', null], ['4 of 5', null], ['2 hours sleep', null], ['2 hours sleep, wrecked', null], ['7 8', null], ['4 stars', null],
    ['7 tired', null], ['7 - 8', null], ['7, 8', null], ['7/10/2026', null], ['7/10.5', null], ['7 of 100', null], ['5 of 10%', null], ['Energy: 2 hours', null],
    ['7/8', null], ['6-7', null], ['7:30', null], ['-3', null], ['2026', null], ['7/100', null], ['seven', null], ['.5', null],
  ];
  const bad = rows.filter(([input, want]) => T.parseRating(input) !== want);
  ok(rows.length + ' inputs read as the rating typed, or as nothing', bad.length === 0, JSON.stringify(bad.map(([i]) => [i, T.parseRating(i)])));
}

console.log('\n2. one point per day, from the three stores');
{
  const src = {
    pages: [
      pg(back(2), { 'l-ov': '6', 'l-en': '5/10', 'l-fo': 'meh' }),
      pg(back(2), { 'l-ov': '8', 'l-en': '' }, 2),                 // a second page of the same day
      pg(back(1), { 'l-ov': '7' }),
      pg('not-a-date', { 'l-ov': '9' }),
      { dk: back(3) },                                             // no data object
    ],
    eod: { [back(1)]: { body: 3, win: 'x' }, [back(2)]: { skipped: true, body: 2 }, [back(3)]: { body: 7 }, junk: { body: 2 } },
    checkin: { [back(1)]: { sleep: 3, sore: 1, energy: 2 }, [back(2)]: { skipped: true }, [back(3)]: { sleep: 1 } },
  };
  const all = T.allSeries(src);
  ok('a later page of the same day wins where it has a rating, and keeps the earlier one where it is blank', all.overall.get(back(2)) === 8 && all.energy.get(back(2)) === 5);
  ok('words are not a rating', !all.focus.has(back(2)));
  ok('a page with a bad date or no data is skipped', all.overall.size === 2);
  ok('the wrap-up gives body feel; a skipped night, an off-scale value and a junk key give nothing', all.body.size === 1 && all.body.get(back(1)) === 3);
  ok('the check-in gives sleep, soreness and energy; a skipped morning gives nothing; a partial one gives what was tapped',
    all.sleep.get(back(1)) === 3 && all.sore.get(back(1)) === 1 && all.amEnergy.get(back(1)) === 2 && all.sleep.get(back(3)) === 1 && !all.sore.has(back(3)) && !all.sleep.has(back(2)));
  ok('missing or broken stores are empty, never a throw', (() => { try { return T.allSeries(null).overall.size === 0 && T.allSeries({ pages: 'x', eod: 5, checkin: [] }).body.size === 0; } catch (_) { return false; } })());
}

console.log('\n3. the range and the minimums (summary)');
{
  const pages = [];
  // 30-day window: today back to 29 days ago. Put a rating on the edges and just outside.
  pages.push(pg(TODAY, { 'l-ov': '9' }), pg(back(29), { 'l-ov': '5' }), pg(back(30), { 'l-ov': '1' }), pg(T.addDays(TODAY, 1), { 'l-ov': '10' }));
  let s = T.summary({ pages }, TODAY, 30);
  ok('30 days is today and the 29 days before it', s.from === back(29) && s.to === TODAY && metric(s, 'overall').n === 2, s.from + ' ' + metric(s, 'overall').n);
  ok('the day before the window and a future day are out', !metric(s, 'overall').points.some((p) => p.dk === back(30) || p.dk > TODAY));
  ok('two rated days is under the minimum: no average, no low or high', metric(s, 'overall').enough === false && metric(s, 'overall').avg === null && metric(s, 'overall').min === null);
  ok('...but the latest rating is still known', metric(s, 'overall').latest.dk === TODAY && metric(s, 'overall').latest.v === 9);
  pages.push(pg(back(10), { 'l-ov': '7' }));
  s = T.summary({ pages }, TODAY, 30);
  ok('three rated days is enough: the average is the plain mean to one decimal', metric(s, 'overall').enough === true && metric(s, 'overall').avg === 7 && metric(s, 'overall').min === 5 && metric(s, 'overall').max === 9);
  ok('a rating with no days at all is not "any"', T.summary({ pages: [] }, TODAY, 30).any === false && s.any === true);
  ok('the 90-day window reaches back 89 days', T.summary({ pages }, TODAY, 90).from === back(89) && metric(T.summary({ pages }, TODAY, 90), 'overall').n === 4);
  ok('a bad date gives an empty summary, never a throw', T.summary({ pages }, 'nope', 30).metrics.length === 0);

  // delta: this period against the same number of days before, both needing MIN_PERIOD rated days
  const mk = (nowVals, thenVals) => ({ pages: nowVals.map((v, i) => pg(back(i), { 'l-en': String(v) })).concat(thenVals.map((v, i) => pg(back(30 + i), { 'l-en': String(v) }))) });
  const d1 = metric(T.summary(mk([7, 7, 8, 6, 7], [5, 6, 6, 5, 6]), TODAY, 30), 'energy');
  ok('delta is the two rounded averages subtracted (7.0 - 5.6 = 1.4)', d1.avg === 7 && d1.prevAvg === 5.6 && d1.delta === 1.4 && d1.prevN === 5, JSON.stringify([d1.avg, d1.prevAvg, d1.delta]));
  const d2 = metric(T.summary(mk([7, 7, 8, 6, 7], [5, 6, 6, 5]), TODAY, 30), 'energy');
  ok('four rated days in the earlier period is too few: no delta', d2.prevAvg === null && d2.delta === null && d2.prevN === 4);
  const d3 = metric(T.summary(mk([7, 7, 8, 6], [5, 6, 6, 5, 6]), TODAY, 30), 'energy');
  ok('four rated days in this period is too few: an average, but no delta', d3.avg === 7 && d3.delta === null);
}

console.log('\n4. the small chart (rolling average, sparkline)');
{
  const pts = [{ dk: back(20), v: 2 }, { dk: back(19), v: 4 }, { dk: back(12), v: 9 }, { dk: back(2), v: 6 }];
  const roll = T.rolling(pts);
  ok('each line point is the mean of the ratings in the 7 days ending that day (a rating 7 days back is out)', roll[0].v === 2 && roll[1].v === 3 && roll[2].v === 9 && roll[3].v === 6, JSON.stringify(roll.map((p) => p.v)));
  ok('...and a day exactly 6 days earlier is still in the window', T.rolling([{ dk: back(8), v: 2 }, { dk: back(2), v: 4 }])[1].v === 3);
  const m = { id: 'overall', label: 'Overall', lo: 1, hi: 10, points: pts };
  const svg = T.sparkline(m, back(29), TODAY, { label: 'Overall, last 30 days <b>' });
  ok('it is an SVG with a text label and no text inside (nothing to shrink)', /^<svg class="tr-svg"/.test(svg) && /role="img" aria-label="Overall, last 30 days &lt;b&gt;"/.test(svg) && !/<text/.test(svg));
  const line = (/class="tr-line"[^>]* d="([^"]+)"/.exec(svg) || [])[1] || '';
  ok('the line breaks across a gap of more than 7 days and joins across a shorter one', (line.match(/M/g) || []).length === 2 && (line.match(/L/g) || []).length === 2, line);
  ok('one dot per rated day', ((/class="tr-dots"[^>]* d="([^"]+)"/.exec(svg) || [])[1] || '').split('M').length - 1 === 4);
  const top = T.sparkline({ lo: 1, hi: 3, label: 'x', points: [{ dk: back(1), v: 3 }, { dk: TODAY, v: 1 }] }, back(29), TODAY, {});
  const dotsD = (/class="tr-dots"[^>]* d="([^"]+)"/.exec(top) || [])[1] || '';
  ok('the scale is the rating\'s own: a 3 of 3 sits on the top line, a 1 on the bottom, today at the right edge', /M[\d.]+ 6\.0h/.test(dotsD) && /M295\.0 34\.0h/.test(dotsD), dotsD);
  ok('every stroke is non-scaling, so it can stretch to any width', (top.match(/vector-effect="non-scaling-stroke"/g) || []).length === (top.match(/<(line|path) /g) || []).length && /preserveAspectRatio="none"/.test(top));
  ok('nothing to draw -> an empty string', T.sparkline({ lo: 1, hi: 3, points: [] }, back(29), TODAY, {}) === '' && T.sparkline(null, back(29), TODAY) === '' && T.sparkline(m, 'x', TODAY) === '');
}

console.log('\n5. the comparisons (observations): every number is a hand count');
{
  // 12 weekdays ending yesterday, skipping Sundays: 5 good-sleep, 5 rough-sleep, 2 ok.
  const wd = []; for (let i = 1; wd.length < 12; i++) { if (new Date(back(i) + 'T12:00:00').getDay() !== 0) wd.push(back(i)); }
  const goodD = wd.slice(0, 5), roughD = wd.slice(5, 10), okD = wd.slice(10);
  const checkin = {}; goodD.forEach((d) => { checkin[d] = { sleep: 3 }; }); roughD.forEach((d) => { checkin[d] = { sleep: 1 }; }); okD.forEach((d) => { checkin[d] = { sleep: 2 }; });
  checkin[TODAY] = { sleep: 3 };
  const met = new Set(goodD.slice(0, 4).concat(roughD.slice(0, 1)).concat([TODAY]));   // good: 4 of 5 met; rough: 1 of 5
  const floorDay = (dk) => met.has(dk);
  const pages = goodD.map((d, i) => pg(d, { 'l-ov': String([8, 8, 7, 9, 8][i]) })).concat(roughD.map((d, i) => pg(d, { 'l-ov': String([5, 6, 5, 6, 5][i]) })));
  const obs = T.observations({ pages, checkin }, TODAY, 30, { floorDay });
  const sf = obs.find((x) => x.id === 'sleep-floors'), so = obs.find((x) => x.id === 'sleep-overall');
  ok('floors after good sleep against rough sleep, with the counts and the rounded percent', !!sf && /4 of 5 days \(80%\)/.test(sf.text) && /1 of 5 \(20%\)/.test(sf.text), sf && sf.text);
  {
    // Today on a Saturday (not a Sunday, so only the "still open" rule can leave it out): good sleep and every floor met today.
    const sat = '2026-11-28', b2 = (n) => T.addDays(sat, -n);
    const wd2 = []; for (let i = 1; wd2.length < 8; i++) { if (new Date(b2(i) + 'T12:00:00').getDay() !== 0) wd2.push(b2(i)); }
    const c2 = { [sat]: { sleep: 3 } }; wd2.slice(0, 4).forEach((d) => { c2[d] = { sleep: 3 }; }); wd2.slice(4).forEach((d) => { c2[d] = { sleep: 1 }; });
    const x = T.observations({ pages: [], checkin: c2 }, sat, 30, { floorDay: (dk) => dk === sat }).find((y) => y.id === 'sleep-floors');
    ok('...today is left out (still open), even with good sleep and every floor met', !!x && /0 of 4 days \(0%\)/.test(x.text) && /0 of 4 \(0%\)/.test(x.text), x && x.text);
  }
  ok('overall after good sleep against rough sleep: 8.0 over 5 days and 5.4 over 5 days', !!so && /8\.0 on good-sleep days \(5 days\)/.test(so.text) && /5\.4 after rough sleep \(5 days\)/.test(so.text), so && so.text);
  const sfo = T.observations({ pages, checkin }, TODAY, 30, { floorDay, sleepFloorOut: true }).find((x) => x.id === 'sleep-floors');
  ok('when a sleep floor was left out the sentence says "every other floor" and says why; otherwise "every floor"', !!sfo && /every other floor on 4 of 5 days/.test(sfo.text) && /Mon to Sat only; the sleep floor itself is left out\.$/.test(sfo.text) && /every floor on 4 of 5 days/.test(sf.text) && /Mon to Sat only\.$/.test(sf.text), sfo && sfo.text);
  ok('one day short on either side and the floors comparison is gone', !T.observations({ pages, checkin: Object.assign({}, checkin, { [roughD[0]]: { sleep: 2 }, [roughD[1]]: { sleep: 2 } }) }, TODAY, 30, { floorDay }).some((x) => x.id === 'sleep-floors'));
  ok('exactly the minimum on each side still counts', (() => { const c = Object.assign({}, checkin, { [goodD[4]]: { sleep: 2 }, [roughD[4]]: { sleep: 2 } }); const x = T.observations({ pages, checkin: c }, TODAY, 30, { floorDay }).find((y) => y.id === 'sleep-floors'); return !!x && /4 of 4 days \(100%\)/.test(x.text) && /1 of 4 \(25%\)/.test(x.text); })());
  ok('no floors set (floorDay says null) or no floorDay at all: no floors comparison', !T.observations({ pages, checkin }, TODAY, 30, { floorDay: () => null }).some((x) => x.id === 'sleep-floors') && !T.observations({ pages, checkin }, TODAY, 30, {}).some((x) => x.id === 'sleep-floors'));
  // A Sunday with good sleep is never counted towards floors.
  const sun = back(7);
  ok('a Sunday is left out of the floors comparison', new Date(sun + 'T12:00:00').getDay() === 0 && (() => { const x = T.observations({ pages, checkin: Object.assign({}, checkin, { [sun]: { sleep: 3 } }) }, TODAY, 30, { floorDay }).find((y) => y.id === 'sleep-floors'); return !!x && /4 of 5 days/.test(x.text); })());

  // change / steady
  const mk = (nowVals, thenVals, key) => nowVals.map((v, i) => pg(back(i), { [key]: String(v) })).concat(thenVals.map((v, i) => pg(back(30 + i), { [key]: String(v) })));
  const up = T.observations({ pages: mk([7, 7, 8, 6, 7], [5, 6, 6, 5, 6], 'l-en') }, TODAY, 30, {});
  ok('the rating that moved is named with both averages and both day counts', up.length === 1 && up[0].id === 'change' && up[0].text === 'Energy is up 1.4 on the 30 days before: 7.0 now, 5.6 then (5 and 5 rated days).', up[0] && up[0].text);
  const down = T.observations({ pages: mk([5, 6, 6, 5, 6], [7, 7, 8, 6, 7], 'l-fo') }, TODAY, 30, {});
  ok('down reads as down', down.length === 1 && /^Focus is down 1\.4 on the 30 days before: 5\.6 now, 7\.0 then/.test(down[0].text), down[0] && down[0].text);
  const flat = T.observations({ pages: mk([7, 7, 7, 7, 7], [7, 7, 7, 6, 7], 'l-ov') }, TODAY, 30, {});
  ok('a move under half a point is "holding steady", with the numbers', flat.length === 1 && flat[0].id === 'steady' && /^Overall is holding steady: 7\.0 these 30 days, 6\.8 the 30 before \(5 and 5 rated days\)\.$/.test(flat[0].text), flat[0] && flat[0].text);
  // Mixed scales: Overall 7.0 -> 6.2 (0.8 of a 9-point scale) against body feel 2.0 -> 2.2 (0.2 of a 2-point scale, the larger share
  // but under its own 0.3). The card used to pick body feel as "top", find it small, and call Overall steady.
  const eodOf = (nowVals, thenVals) => { const m = {}; nowVals.forEach((v, i) => { m[back(i)] = { body: v }; }); thenVals.forEach((v, i) => { m[back(30 + i)] = { body: v }; }); return m; };
  const mixedSrc = { pages: mk([6, 6, 6, 6, 7], [7, 7, 7, 7, 7], 'l-ov'), eod: eodOf([2, 2, 2, 2, 3], [2, 2, 2, 2, 2]) };
  const mixedSum = T.summary(mixedSrc, TODAY, 30);
  ok('(setup) Overall is down 0.8 and body feel is up 0.2', metric(mixedSum, 'overall').delta === -0.8 && metric(mixedSum, 'body').delta === 0.2, JSON.stringify([metric(mixedSum, 'overall').delta, metric(mixedSum, 'body').delta]));
  const mixed = T.observations(mixedSrc, TODAY, 30, {});
  ok('a rating that moved is never called steady because a smaller-scale rating barely moved', mixed.length === 1 && mixed[0].id === 'change' && mixed[0].text === 'Overall is down 0.8 on the 30 days before: 6.2 now, 7.0 then (5 and 5 rated days).', JSON.stringify(mixed));
  const bothFlat = T.observations({ pages: mk([7, 7, 7, 7, 7], [7, 7, 7, 6, 7], 'l-ov'), eod: eodOf([2, 2, 2, 2, 3, 2], [2, 2, 2, 2, 2]) }, TODAY, 30, {});
  ok('"holding steady" needs every compared rating under its own threshold, and names one that is', bothFlat.length === 1 && bothFlat[0].id === 'steady' && /^Body feel is holding steady: 2\.2 these 30 days, 2\.0 the 30 before \(6 and 5 rated days\)\.$/.test(bothFlat[0].text), JSON.stringify(bothFlat));
  const twoMoved = T.observations({ pages: mk([6, 6, 6, 6, 7], [7, 7, 7, 7, 7], 'l-ov'), eod: eodOf([3, 3, 3, 2, 3], [2, 2, 2, 2, 2]) }, TODAY, 30, {});
  ok('when two ratings moved, the larger share of its own scale is the one named', twoMoved.length === 1 && /^Body feel is up 0\.8 on the 30 days before: 2\.8 now, 2\.0 then/.test(twoMoved[0].text), JSON.stringify(twoMoved));
  ok('without enough days in both periods nothing is said about change', T.observations({ pages: mk([7, 7, 8, 6, 7], [5, 6, 6, 5], 'l-en') }, TODAY, 30, {}).length === 0);

  // weekday
  const wk = [];
  for (let i = 0; i < 28; i++) { const d = back(i), g = new Date(d + 'T12:00:00').getDay(); if (g === 2) wk.push(pg(d, { 'l-ov': '9' })); if (g === 5) wk.push(pg(d, { 'l-ov': '5' })); if (g === 3 && i < 14) wk.push(pg(d, { 'l-ov': '1' })); }
  const wo = T.observations({ pages: wk }, TODAY, 30, {}).find((x) => x.id === 'weekday');
  ok('best and toughest weekday by overall, each with how many it rests on (a weekday rated twice does not count)', !!wo && /best day of the week is Tuesday \(overall 9\.0 across 4\)/.test(wo.text) && /toughest is Friday \(5\.0 across 4\)/.test(wo.text), wo && wo.text);
  const close = []; for (let i = 0; i < 28; i++) { const d = back(i), g = new Date(d + 'T12:00:00').getDay(); if (g === 2) close.push(pg(d, { 'l-ov': '7' })); if (g === 5) close.push(pg(d, { 'l-ov': '6.5' })); }
  ok('weekdays less than a full point apart are not called out', !T.observations({ pages: close }, TODAY, 30, {}).some((x) => x.id === 'weekday'));

  ok('never more than three, and none at all from an empty tracker', T.observations({ pages: pages.concat(wk).concat(mk([7, 7, 8, 6, 7], [5, 6, 6, 5, 6], 'l-en')), checkin }, TODAY, 30, { floorDay }).length <= 3 && T.observations({}, TODAY, 30, {}).length === 0 && T.observations(null, 'bad', 30).length === 0);
  const before = JSON.stringify({ pages, checkin });
  T.observations({ pages, checkin }, TODAY, 30, { floorDay }); T.summary({ pages, checkin }, TODAY, 90);
  ok('the stores are never changed', JSON.stringify({ pages, checkin }) === before);
}

// ── Part 2: the card, in a vm ──────────────────────────────────────────────────────────────
function boot(o) {
  const opt = o || {};
  const store = Object.assign({}, opt.storage || {});
  const reads = [];
  const calls = { eod: 0, checkin: 0 };
  const main = { children: [], firstChild: null, inserted: [], insertBefore(node, ref) { this.inserted.push({ node, ref }); }, querySelector(sel) { return (opt.mainHas || {})[sel] || null; } };
  const el = () => ({ className: '', innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, appendChild() {} });
  const observers = [];
  const doc = {
    readyState: 'complete', body: el(),
    getElementById: (id) => (id === 'main' ? (opt.noMain ? null : main) : (opt.ids || {})[id] || null),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el,
  };
  const win = { todayKey: () => TODAY, renderDash: opt.renderDash || function renderDash() {} };
  const ctx = {
    window: win, document: doc, pages: opt.pages || [], getFloors: () => opt.floors || [],
    localStorage: { getItem: (k) => { reads.push(k); return k in store ? store[k] : null; }, setItem: (k, v) => { store[k] = String(v); } },
    MutationObserver: function (cb) { this.observe = (node, cfg) => observers.push({ cb, node, cfg }); },
    console, JSON, Math, Date, Number, String, Array, Object, Map, Set, Promise, setTimeout, clearTimeout,
  };
  win.window = win;
  Object.assign(win, { document: doc, localStorage: ctx.localStorage });
  vm.createContext(ctx);
  const load = (f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
  ['review-logic.js', 'eod-logic.js', 'checkin-logic.js', 'floor-tick-logic.js', 'trends-logic.js'].forEach(load);
  ['NBDReview', 'NBDEod', 'NBDCheckin', 'NBDFloorTick', 'NBDTrends'].forEach((k) => { if (win[k] === undefined && ctx[k] !== undefined) win[k] = ctx[k]; });
  if (!opt.noOwners) {
    win.NBDEodUI = { load: () => { calls.eod++; return opt.eod || {}; } };
    win.NBDCheckinUI = { load: () => { calls.checkin++; return opt.checkin || {}; } };
  }
  const renderDashBefore = win.renderDash;
  load('trends-ui.js');
  return { win, main, reads, calls, store, observers, renderDashBefore };
}

console.log('\n6. the card reads the ratings through the modules that own them');
{
  const days = []; for (let i = 0; i < 12; i++) days.push(back(i));
  const pages = days.map((d, i) => pg(d, { 'l-ov': String(6 + (i % 3)), 'l-en': String(5 + (i % 2)) }));
  const eod = {}; days.slice(0, 6).forEach((d, i) => { eod[d] = { body: 1 + (i % 3), win: 'w' }; }); eod[back(7)] = { skipped: true };
  const checkin = {}; days.slice(0, 2).forEach((d) => { checkin[d] = { sleep: 3, sore: 2, energy: 2 }; });
  const b = boot({ pages, eod, checkin });
  const card = b.win.NBDTrendsUI.cardHtml();
  ok('the card renders with a 30 / 90 day switch, 30 pressed by default', /id="trCard"/.test(card) && /data-tr-range="30"[^>]*aria-pressed="true"/.test(card) && /data-tr-range="90"[^>]*aria-pressed="false"/.test(card));
  ok('the wrap-up and check-in stores come from their own load()', b.calls.eod > 0 && b.calls.checkin > 0);
  ok('...and their storage keys are never read directly', !b.reads.includes('nbd_ds_eod') && !b.reads.includes('nbd_ds_coach_ready'), JSON.stringify(b.reads));
  ok('a rating with enough days gets a chart and its average (overall: 12 days, mean 7.0)', /data-tr-metric="overall"[\s\S]*?<svg class="tr-svg"[\s\S]*?<b>7\.0<\/b>/.test(card), card.slice(0, 400));
  ok('a rating under the minimum says so, with how far along it is (sleep: 2 of 3 days)', /data-tr-metric="sleep"[^]*?Not enough data yet[^<]*2 of 3 days/.test(card));
  ok('a rating never entered says so too (focus: 0 of 3)', /data-tr-metric="focus"[^]*?Not enough data yet[^<]*0 of 3 days/.test(card));
  ok('all seven ratings are listed', (card.match(/data-tr-metric="/g) || []).length === 7);
  ok('with nothing to compare, the comparisons say not enough data yet', /Not enough data yet for comparisons/.test(card));
  ok('no inline style or handler reaches the page', !/\sstyle=|\son[a-z]+=/.test(card));
  const hostile = boot({ pages: [pg(TODAY, { 'l-ov': '7<img src=x onerror=1>' })], eod: { [TODAY]: { body: '<b>' } } }).win.NBDTrendsUI.cardHtml();
  ok('hostile stored text never becomes markup', !/<img|<b>x|onerror=1>/.test(hostile));
  const none = boot({}).win.NBDTrendsUI.cardHtml();
  ok('an empty tracker gets one plain line, not seven empty rows', /Not enough data yet/.test(none) && (none.match(/data-tr-metric="/g) || []).length === 0 && /data-tr-range="90"/.test(none));
  const noOwners = boot({ pages, noOwners: true }).win.NBDTrendsUI.cardHtml();
  ok('without the wrap-up and check-in modules the day ratings still chart', /data-tr-metric="overall"[\s\S]*?<svg class="tr-svg"/.test(noOwners));
  const r90 = boot({ pages, eod, checkin, storage: { nbd_ds_trends_range: '90' } }).win.NBDTrendsUI.cardHtml();
  // Since the MAIN lane's 2026-11-29 quick wins the check-in keeps 3660 days (it was 30), so the real 90-day view has no cap note;
  // the rule is still held with a check-in module that keeps 30.
  ok('the remembered range is used, and with the real 3660-day check-in cap a 90-day view adds no "kept for" note', /data-tr-range="90"[^>]*aria-pressed="true"/.test(r90) && b.win.NBDCheckin.KEEP === 3660 && !/kept for/.test(r90) && !/kept for/.test(card), r90.slice(-300));
  const b30 = boot({ pages, eod, checkin, storage: { nbd_ds_trends_range: '90' } });
  b30.win.NBDCheckin = Object.assign({}, b30.win.NBDCheckin, { KEEP: 30 });
  ok('control: a check-in module that keeps 30 days makes the 90-day view say so', /kept for 30 days/.test(b30.win.NBDTrendsUI.cardHtml()));
  // The floors comparison leaves a sleep floor out: a rough night misses "Sleep 7+ hrs" by definition.
  const wdays = []; for (let i = 1; wdays.length < 8; i++) { if (new Date(back(i) + 'T12:00:00').getDay() !== 0) wdays.push(back(i)); }
  const goodDays = wdays.slice(0, 4), roughDays = wdays.slice(4);
  const ci = {}; goodDays.forEach((d) => { ci[d] = { sleep: 3, sore: 2, energy: 2 }; }); roughDays.forEach((d) => { ci[d] = { sleep: 1, sore: 2, energy: 2 }; });
  const fpages = goodDays.map((d) => pg(d, { 'floormet-qs1': '1', 'floormet-qs4': '1' })).concat(roughDays.map((d) => pg(d, { 'floormet-qs4': '1' })));   // rough nights: the sleep floor is missed, the other one is met
  const twoFloors = [{ id: 'qs1', label: 'Sleep 7+ hrs' }, { id: 'qs4', label: '1 Big Task' }];
  const sleepCard = boot({ pages: fpages, checkin: ci, floors: twoFloors }).win.NBDTrendsUI.cardHtml();
  ok('rough nights are not marked down for missing the sleep floor itself: 4 of 4 on the other floor, and the card says the sleep floor is left out',
    /After good sleep you met every other floor on 4 of 4 days \(100%\)\. After rough sleep it was 4 of 4 \(100%\)\. Mon to Sat only; the sleep floor itself is left out\./.test(sleepCard), (/<li>[^<]*<\/li>/.exec(sleepCard) || [''])[0]);
  ok('with no sleep floor every floor counts and the sentence says "every floor"', /After good sleep you met every floor on 4 of 4 days \(100%\)\. After rough sleep it was 4 of 4 \(100%\)\. Mon to Sat only\./.test(boot({ pages: fpages, checkin: ci, floors: [twoFloors[1]] }).win.NBDTrendsUI.cardHtml()));
  ok('when the only floor is the sleep floor there is nothing left to compare', !/you met every/.test(boot({ pages: fpages, checkin: ci, floors: [twoFloors[0]] }).win.NBDTrendsUI.cardHtml()));
  // What a screen reader hears for a row: the same numbers the row shows, in words.
  const mk2 = (nowVals, thenVals) => nowVals.map((v, i) => pg(back(i), { 'l-fo': String(v) })).concat(thenVals.map((v, i) => pg(back(30 + i), { 'l-fo': String(v) })));
  const label = (p) => (/data-tr-metric="focus"[^]*?aria-label="([^"]+)"/.exec(boot({ pages: p }).win.NBDTrendsUI.cardHtml()) || [])[1] || '';
  ok('a row\'s chart label says the count, average, range, latest and the move in words', /^Focus, last 30 days: 5 rated days, average 7\.0 of 10, lowest 6, highest 8, latest 7 on Nov 29, up 1\.4 on the 30 days before$/.test(label(mk2([7, 7, 8, 6, 7], [5, 6, 6, 5, 6]))), label(mk2([7, 7, 8, 6, 7], [5, 6, 6, 5, 6])));
  ok('...down reads "down", and no move reads "level with"', /, down 1\.4 on the 30 days before$/.test(label(mk2([5, 6, 6, 5, 6], [7, 7, 8, 6, 7]))) && /, level with the 30 days before$/.test(label(mk2([7, 7, 7, 7, 7], [7, 7, 7, 7, 7]))), label(mk2([7, 7, 7, 7, 7], [7, 7, 7, 7, 7])));
  ok('a junk remembered range falls back to 30', /data-tr-range="30"[^>]*aria-pressed="true"/.test(boot({ pages, storage: { nbd_ds_trends_range: '9999' } }).win.NBDTrendsUI.cardHtml()));
}

console.log('\n7. one mount function, and renderDash is left alone');
{
  const dw = {};
  const b = boot({ pages: [pg(TODAY, { 'l-ov': '7' })], mainHas: { ':scope > .dw': dw } });
  ok('booting on the Dashboard mounts the card once', b.main.inserted.length === 1 && /tr-dash/.test(b.main.inserted[0].node.className) && /id="trCard"/.test(b.main.inserted[0].node.innerHTML));
  ok('window.renderDash is the same function as before (never wrapped)', b.win.renderDash === b.renderDashBefore);
  ok('it watches #main for a fresh Dashboard instead (direct children only)', b.observers.length === 1 && b.observers[0].node === b.main && b.observers[0].cfg.childList === true && !b.observers[0].cfg.subtree);
  const day = boot({ pages: [pg(TODAY, { 'l-ov': '7' })], mainHas: { ':scope > .dw': dw }, ids: { 'fit-pb': {} } });
  ok('on a day page nothing is mounted', day.main.inserted.length === 0);
  const twice = boot({ pages: [], mainHas: { ':scope > .dw': dw }, ids: { trCard: {} } });
  ok('a card already on the page is not mounted twice', twice.main.inserted.length === 0);
  const noDash = boot({ pages: [] });
  ok('no Dashboard in #main yet: nothing mounted, no throw', noDash.main.inserted.length === 0);
  const anchor = { parentNode: null, nextSibling: { id: 'next' } };
  const withAnchor = boot({ pages: [], mainHas: { ':scope > .dw': dw, ':scope > .pg-dash': anchor } });
  ok('it sits right after the Progress cards when they are there', withAnchor.main.inserted.length === 1 && withAnchor.main.inserted[0].ref === anchor.nextSibling);
}

console.log('\n8. wired in');
{
  // Structural questions (tests/lib/src-kit.js), not text matches: which tags the page loads, which declarations the stylesheet makes.
  const page = K.parseTags(K.read('docs/pro/daily-success/index.html'));
  const scripts = page.$$('script[src]').map((x) => ({ name: x.attrs.src.split('?')[0].split('/').pop(), defer: x.has('defer'), versioned: /\?v=\d+$/.test(x.attrs.src) }));
  const mine = scripts.filter((x) => x.name === 'trends-logic.js' || x.name === 'trends-ui.js');
  ok('logic then UI, each loaded once, versioned and deferred', mine.map((x) => x.name).join() === 'trends-logic.js,trends-ui.js' && mine.every((x) => x.defer && x.versioned), JSON.stringify(mine));
  ok('the stylesheet is linked once, versioned', page.$$('link[rel="stylesheet"]').filter((l) => /\/css\/trends\.css\?v=\d+$/.test(l.attrs.href)).length === 1);
  const rules = K.cssRules(K.read('docs/pro/daily-success/css/trends.css'));
  const sizes = rules.map((r) => r.decls['font-size']).filter(Boolean).map(parseFloat);
  ok('every font size in the stylesheet is 12px or more', sizes.length >= 8 && sizes.every((n) => n >= 12), JSON.stringify(sizes));
  ok('the range buttons are 44px tall and show keyboard focus', parseFloat(K.cssRule(rules, '.tr-seg-b')['min-height']) >= 44 && /solid/.test(K.cssRule(rules, '.tr-seg-b:focus-visible').outline));
  const paint = rules.map((r) => r.decls.stroke).filter(Boolean).concat(rules.map((r) => r.decls.color).filter(Boolean));
  ok('the chart and the text are coloured from the theme variables (the only fixed colour is white on the pressed button)', paint.length >= 10 && paint.every((v) => /^var\(--/.test(v) || v === '#fff'), JSON.stringify(paint.filter((v) => !/^var\(--/.test(v))));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
