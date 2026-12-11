/**
 * tests/lead-wait-logic-2026-12-10.test.js - the reply clock for new leads (docs/pro/js/lead-wait-logic.js).
 *
 * A pure suite: it loads the module and runs it. Every instant is written in UTC and every expected number was
 * worked out apart from the module. The time math is also checked against a minute-by-minute walk that asks Intl
 * what the wall clock reads (no day windows, nothing shared with the module or with schedule-window.js).
 *
 *   - config: one resolver, defaults for anything missing or malformed, hours fall back as a pair
 *   - the reply clock: minutes inside the tenant's hours, on plain days and across both 2026 clock changes
 *   - which leads are timed, and what counts as first contact (one case per rule, then how they combine)
 *   - status / chip / overdue, the 30-day and 7-day windows, and the parks Next steps applies
 *   - two tenants with different settings each get their own answer from the same code
 *   - the weekly median by confirmed source (Monday to Sunday in the tenant's zone)
 *
 * Run: node tests/lead-wait-logic-2026-12-10.test.js
 */
'use strict';

// The machine's own zone is forced far from every tenant zone before anything touches a Date: a result that leaned
// on it would come out 13 hours wrong here.
process.env.TZ = 'Pacific/Auckland';

const path = require('path');
const K = require('./lib/src-kit');
const LW = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'lead-wait-logic.js'));
const STL = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'speed-to-lead.js'));

const S = K.suite('lead wait: the reply clock for new leads');
const ok = S.ok;
/** One titled group; a throw inside it is one red line, and the groups after it still run. */
function block(title, fn) {
  S.section(title);
  try { fn(); } catch (e) { ok(title + ' (ran to the end)', false, (e && e.stack) || e); }
}

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NY = 'America/New_York';
const LWJS = 'docs/pro/js/lead-wait-logic.js', SWJS = 'docs/pro/js/schedule-window.js';
const DEF = { slaMinutes: 15, openMin: 420, closeMin: 1200 };
const ALLDAY = { slaMinutes: 15, openMin: 0, closeMin: 1440 };
const D = (iso) => Date.parse(iso);
const Z = (ms) => (typeof ms === 'number' && isFinite(ms) ? new Date(ms).toISOString() : String(ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (v) => (typeof v === 'number' || v === undefined ? String(v) : JSON.stringify(v));
/** Same fields, same values (===): the order the module lists them in does not matter. */
const eq = (got, want) => !!got && Object.keys(got).sort().join() === Object.keys(want).sort().join() && Object.keys(want).every((k) => got[k] === want[k]);
const hrs = (open, close, sla) => ({ slaMinutes: sla || 15, openMin: open, closeMin: close });
function deepFreeze(v) {
  if (v && (typeof v === 'object' || typeof v === 'function') && !Object.isFrozen(v)) {
    Object.freeze(v);
    Object.getOwnPropertyNames(v).forEach((k) => { let c; try { c = v[k]; } catch (_) { return; } deepFreeze(c); });
  }
  return v;
}

// A fixed pseudo-random sequence, so a random sweep is the same sweep on every run.
let seed = 20261210;
function rnd(n) { seed = (seed * 1664525 + 1013904223) % 4294967296; return Math.floor((seed / 4294967296) * n); }

// The independent check: what the wall clock reads at an instant, straight from Intl, and a minute-by-minute count
// of the minutes whose wall clock is inside [open, close).
const walkFmt = {};
function wallOf(ms, tz) {
  const f = walkFmt[tz] || (walkFmt[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const p = {};
  f.formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
  return { ymd: p.year + '-' + p.month + '-' + p.day, mod: (+p.hour % 24) * 60 + +p.minute };
}
function walkMinutes(a, b, open, close, tz) {
  let n = 0;
  for (let t = a; t < b; t += MIN) { const m = wallOf(t, tz).mod; if (m >= open && m < close) n++; }
  return n;
}
function walkDue(a, sla, open, close, tz) {
  let n = 0;
  for (let t = a, i = 0; i < 40 * 1440; i++, t += MIN) { const m = wallOf(t, tz).mod; if (m >= open && m < close && ++n === sla) return t + MIN; }
  return null;
}
const mins = (a, b, cfg, tz) => Math.floor(LW.businessMs(D(a), D(b), cfg || DEF, tz || NY) / MIN);
const walked = (a, b, cfg, tz) => walkMinutes(D(a), D(b), (cfg || DEF).openMin, (cfg || DEF).closeMin, tz || NY);

// Fixtures. ARR is Tuesday 2026-12-08, 10:00 AM in New York.
const ARR = D('2026-12-08T15:00:00Z');
const lead = (o) => Object.assign({ id: 'L1', stage: 'new', _stageKey: 'new', createdAt: ARR, phone: '(859) 555-0101' }, o || {});
const call = (o) => Object.assign({ id: 'c1', leadId: 'L1', phoneDigits: '8595550101', direction: 'outbound', status: 'noted', callType: 'customer', source: 'cube-acr', startedAtMs: ARR + 6 * MIN }, o || {});
const at = (nowIso, extra) => Object.assign({ nowMs: D(nowIso), cfg: LW.config(null), tz: NY }, extra || {});

block('control: this run really is in another zone', () => {
  ok('the machine zone is 13 hours ahead of UTC here, 18 ahead of New York', new Date(2026, 11, 8, 12).getTimezoneOffset() === -780);
});

block('config: one resolver, defaults for anything missing or malformed', () => {
  const C = (leadWait) => LW.config({ leadWait });
  ok('DEFAULTS are 15 min, 7:00 AM to 8:00 PM (as minutes of the day)', same(LW.DEFAULTS, DEF), JSON.stringify(LW.DEFAULTS));
  ok('no profile, a profile that is not an object, or no usable leadWait map: the defaults',
    [undefined, null, 'x', 42, true, [], {}, { leadWait: null }, { leadWait: 'x' }, { leadWait: 7 }, { leadWait: [] }, { leadWait: {} }].every((p) => same(LW.config(p), DEF)));
  ok('a valid map is taken whole', same(C({ slaMinutes: 30, openMin: 480, closeMin: 1080 }), { slaMinutes: 30, openMin: 480, closeMin: 1080 }));
  [[1, 1], [1440, 1440], [0, 15], [1441, 15], [-5, 15], [15.5, 15], ['30', 15], [NaN, 15], [Infinity, 15], [null, 15], [true, 15], [undefined, 15]].forEach(([v, want]) => {
    const c = C({ slaMinutes: v, openMin: 480, closeMin: 1080 });
    ok('slaMinutes ' + show(v) + ' gives ' + want + ', and the hours beside it are kept', c.slaMinutes === want && c.openMin === 480 && c.closeMin === 1080, JSON.stringify(c));
  });
  [[0, 1440], [1439, 1440], [0, 1], [480, 1080]].forEach(([o, c]) => {
    const r = C({ slaMinutes: 30, openMin: o, closeMin: c });
    ok('hours ' + o + ' to ' + c + ' are valid', r.openMin === o && r.closeMin === c && r.slaMinutes === 30, JSON.stringify(r));
  });
  [[1440, 1440], [-1, 600], [0, 0], [600, 600], [1200, 420], ['420', 1200], [420, '1200'], [420.5, 1200], [420, 1200.5], [NaN, 1200], [420, NaN],
    [null, 1200], [420, undefined], [420, 1441], [Infinity, 1200], [600, undefined], [undefined, 900]].forEach(([o, c]) => {
    const r = C({ slaMinutes: 30, openMin: o, closeMin: c });
    ok('hours ' + show(o) + ' to ' + show(c) + ' fall back as a pair (never half), and the limit beside them is kept', r.openMin === 420 && r.closeMin === 1200 && r.slaMinutes === 30, JSON.stringify(r));
  });
  const p = { leadWait: { slaMinutes: 30, openMin: 480, closeMin: 1080, tz: 'x', extra: 1 } };
  const a = LW.config(p);
  ok('the result holds the three settings and nothing else', Object.keys(a).sort().join() === 'closeMin,openMin,slaMinutes');
  a.slaMinutes = 99;
  ok('each call returns a fresh object: changing one changes neither the profile nor the next answer', LW.config(p).slaMinutes === 30 && p.leadWait.slaMinutes === 30 && LW.config(p) !== LW.config(p) && LW.config() !== LW.DEFAULTS);
  try { LW.DEFAULTS.slaMinutes = 1; } catch (_) { /* frozen */ }
  const d = LW.config();
  d.openMin = 1;
  ok('DEFAULTS cannot be changed, by assignment or through a returned config', same(LW.DEFAULTS, DEF) && same(LW.config(), DEF));
  ok('a negative zero is stored as plain 0', Object.is(C({ slaMinutes: 15, openMin: -0, closeMin: 600 }).openMin, 0));
  ok('sanitize is the same rule on the bare map (the settings editor and the weekly hours use it)',
    same(LW.sanitize({ slaMinutes: 30, openMin: 480, closeMin: 1080 }), { slaMinutes: 30, openMin: 480, closeMin: 1080 }) && same(LW.sanitize({ slaMinutes: 0, openMin: 600 }), DEF) && same(LW.sanitize(null), DEF) && same(LW.sanitize(), DEF));
});

block('the reply clock: minutes inside the hours (7:00 AM to 8:00 PM, America/New_York)', () => {
  [
    ['2026-12-08T15:00:00Z', '2026-12-08T15:12:00Z', 12, 'inside the hours'],
    ['2026-12-08T11:50:00Z', '2026-12-08T12:10:00Z', 10, '6:50 AM to 7:10 AM counts from opening'],
    ['2026-12-09T00:50:00Z', '2026-12-09T01:30:00Z', 10, '7:50 PM to 8:30 PM stops at closing'],
    ['2026-12-09T02:00:00Z', '2026-12-09T04:00:00Z', 0, '9:00 PM to 11:00 PM is all after hours'],
    ['2026-12-09T02:00:00Z', '2026-12-09T12:14:00Z', 14, '9:00 PM to 7:14 AM the next morning'],
    ['2026-12-09T02:00:00Z', '2026-12-09T12:15:00Z', 15, '9:00 PM to 7:15 AM the next morning'],
    ['2026-12-09T00:55:00Z', '2026-12-09T12:10:00Z', 15, '7:55 PM to 7:10 AM: five tonight, ten tomorrow'],
    ['2026-12-09T01:00:00Z', '2026-12-09T01:30:00Z', 0, '8:00 PM sharp is already closed'],
    ['2026-12-08T15:00:00Z', '2026-12-11T15:00:00Z', 2340, 'three whole days'],
    ['2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z', 780, 'the spring-forward day, midnight to midnight (23 hours long)'],
    ['2026-03-08T00:00:00Z', '2026-03-08T12:00:00Z', 120, 'Saturday 7:00 PM to Sunday 8:00 AM across the spring change'],
    ['2026-03-08T06:30:00Z', '2026-03-08T11:15:00Z', 15, '1:30 AM to 7:15 AM on the spring-forward day'],
    ['2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', 780, 'the fall-back day, midnight to midnight (25 hours long)'],
    ['2026-10-31T23:00:00Z', '2026-11-01T13:00:00Z', 120, 'Saturday 7:00 PM to Sunday 8:00 AM across the fall change'],
    ['2026-11-01T05:30:00Z', '2026-11-01T12:15:00Z', 15, 'the first 1:30 AM on the fall-back day to 7:15 AM'],
    ['2026-11-01T06:30:00Z', '2026-11-01T12:15:00Z', 15, 'the second 1:30 AM on the fall-back day to 7:15 AM'],
    ['2026-10-26T04:00:00Z', '2026-11-02T05:00:00Z', 5460, 'the whole week that holds the fall change'],
    ['2026-03-02T05:00:00Z', '2026-03-09T04:00:00Z', 5460, 'the whole week that holds the spring change'],
  ].forEach(([a, b, want, what]) => {
    const got = mins(a, b), walk = walked(a, b);
    ok(what + ': ' + want + ' min', got === want && walk === want, 'module ' + got + ', minute walk ' + walk);
  });
  const A0 = D('2026-12-08T15:00:00Z'), A1 = D('2026-12-08T15:12:00Z');
  ok('an end before the start is 0, and so is an empty range', LW.businessMs(A1, A0, DEF, NY) === 0 && LW.businessMs(A0, A0, DEF, NY) === 0);
  ok('59.9 seconds inside the hours is 59,900 ms: no whole minute yet', LW.businessMs(A0, D('2026-12-08T15:00:59.900Z'), DEF, NY) === 59900);
  ok('it counts to the millisecond', LW.businessMs(A0 + 1, A0 + 2, DEF, NY) === 1 && LW.businessMs(D('2026-12-08T12:00:00Z') - 5, D('2026-12-08T12:00:00Z') + 5, DEF, NY) === 5);
  ok('America/Chicago: 6:50 AM to 7:10 AM Central is 10 min', mins('2026-12-08T12:50:00Z', '2026-12-08T13:10:00Z', DEF, 'America/Chicago') === 10 && walked('2026-12-08T12:50:00Z', '2026-12-08T13:10:00Z', DEF, 'America/Chicago') === 10);
  ok('...and the same two instants are 20 min on New York hours: the zone is the tenant\'s', mins('2026-12-08T12:50:00Z', '2026-12-08T13:10:00Z', DEF, NY) === 20);
  ok('America/Phoenix never changes its clock: 6:50 AM to 7:10 AM on 2026-03-08 is 10 min', mins('2026-03-08T13:50:00Z', '2026-03-08T14:10:00Z', DEF, 'America/Phoenix') === 10 && walked('2026-03-08T13:50:00Z', '2026-03-08T14:10:00Z', DEF, 'America/Phoenix') === 10);
  ok('open all day (0 to 1440): the 23-hour spring day is 1380 min and the 25-hour fall day is 1500',
    mins('2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z', ALLDAY) === 1380 && mins('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', ALLDAY) === 1500);
  ok('open all day: any range counts in full, across midnight and across both clock changes',
    [['2026-12-08T04:59:00Z', '2026-12-08T05:01:00Z'], ['2026-03-08T06:59:59Z', '2026-03-08T07:00:01Z'], ['2026-11-01T05:59:59Z', '2026-11-01T06:00:01Z'], ['2026-10-25T00:00:00Z', '2026-11-08T00:00:00Z']]
      .every(([a, b]) => LW.businessMs(D(a), D(b), ALLDAY, NY) === D(b) - D(a)));
  ok('a close of 1440 is the next midnight: 7:00 PM to 1:00 AM on hours that end at midnight is 300 min', mins('2026-12-09T00:00:00Z', '2026-12-09T06:00:00Z', hrs(420, 1440)) === 300 && walked('2026-12-09T00:00:00Z', '2026-12-09T06:00:00Z', hrs(420, 1440)) === 300);
  ok('bad instants give 0, never a throw',
    [[NaN, A1], [A0, NaN], [undefined, A1], [A0, undefined], [null, A1], ['2026-12-08T15:00:00Z', A1], [A0, Infinity], [-Infinity, A1], [-5, A1], [0, A1], [{}, A1], [A0, new Date(A1)]]
      .every(([a, b]) => LW.businessMs(a, b, DEF, NY) === 0));
  ok('a missing or malformed config counts with the defaults', [undefined, null, 'x', {}, { openMin: 600 }, { openMin: 1200, closeMin: 420 }].every((c) => LW.businessMs(A0, A1, c, NY) === 12 * MIN));
  ok('a missing or invalid zone falls back to America/New_York',
    [undefined, null, '', 'Mars/Olympus', 'GMT-5', 5, {}].every((z) => LW.businessMs(D('2026-12-08T11:50:00Z'), D('2026-12-08T12:10:00Z'), DEF, z) === 10 * MIN));
  ok('a zone is matched whatever its case', LW.businessMs(D('2026-12-08T12:50:00Z'), D('2026-12-08T13:10:00Z'), DEF, 'america/chicago') === 10 * MIN);
});

block('the reply clock against a minute-by-minute walk, around each clock change', () => {
  // [zone, an instant near its clock change, the wall-clock hour that day repeats (null: none)]
  [[NY, '2026-03-08T07:00:00Z', null], [NY, '2026-11-01T06:00:00Z', 60], ['America/Chicago', '2026-03-08T08:00:00Z', null], ['America/Chicago', '2026-11-01T07:00:00Z', 60],
    ['America/Denver', '2026-03-08T09:00:00Z', null], ['America/Los_Angeles', '2026-11-01T09:00:00Z', 60], ['America/Phoenix', '2026-03-08T09:00:00Z', null],
    ['Europe/Berlin', '2026-03-29T01:00:00Z', null], ['Australia/Sydney', '2026-10-03T16:00:00Z', null]].forEach(([tz, near, repeat]) => {
    let bad = '', n = 0;
    for (let i = 0; i < 28 && !bad; i++) {
      // Random hours. A boundary inside a repeated hour is left to its own tests below: there the module takes the
      // first pass, while a minute-of-day walk would open and close twice.
      let open, close;
      do { open = rnd(1440); close = open + 1 + rnd(1440 - open); } while (repeat != null && ((open >= repeat && open < repeat + 60) || (close >= repeat && close < repeat + 60)));
      const a = D(near) - 30 * HOUR + rnd(48 * 60) * MIN, b = a + (1 + rnd(30 * 60)) * MIN;
      const got = LW.businessMs(a, b, hrs(open, close), tz), want = walkMinutes(a, b, open, close, tz) * MIN;
      n++;
      if (got !== want) bad = 'hours ' + open + ' to ' + close + ', ' + Z(a) + ' to ' + Z(b) + ': module ' + got / MIN + ' min, walk ' + want / MIN + ' min';
    }
    ok(tz + ' around ' + near.slice(0, 10) + ': ' + n + ' random ranges on random hours match the walk', !bad, bad);
  });
  let bad = '';
  const zones = [NY, 'America/Chicago', 'America/Los_Angeles', 'America/Phoenix', 'Europe/Berlin'];
  const anchors = [D('2026-03-07T12:00:00Z'), D('2026-10-31T12:00:00Z'), D('2026-12-08T12:00:00Z'), D('2026-10-24T12:00:00Z'), D('2026-03-28T12:00:00Z')];
  for (let i = 0; i < 300 && !bad; i++) {
    const open = rnd(1440), close = open + 1 + rnd(1440 - open), cfg = hrs(open, close), tz = zones[rnd(zones.length)];
    const a = anchors[rnd(anchors.length)] + rnd(3 * DAY), b = a + rnd(2 * DAY), c = b + rnd(2 * DAY);
    const ab = LW.businessMs(a, b, cfg, tz), bc = LW.businessMs(b, c, cfg, tz), ac = LW.businessMs(a, c, cfg, tz);
    if (ab + bc !== ac || ab < 0 || ab > b - a || LW.isOpenAt(b, cfg, tz) !== (LW.businessMs(b, b + 1, cfg, tz) === 1)) bad = tz + ' hours ' + open + ' to ' + close + ' at ' + Z(a) + ' / ' + Z(b) + ' / ' + Z(c) + ': ' + ab + ' + ' + bc + ' vs ' + ac;
  }
  ok('300 random ranges: splitting one anywhere never changes the total, the clock never outruns real time, and isOpenAt agrees with it', !bad, bad);
});

block('a clock change inside the hours: a skipped time starts when the clock next reads it or later; a repeated time uses its first pass', () => {
  const springNY = ['2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'], fallNY = ['2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'];
  ok('opening at 2:30 AM on the spring-forward day (2:30 does not exist): the day runs 3:00 AM to 8:00 PM, 1020 min',
    mins(springNY[0], springNY[1], hrs(150, 1200)) === 1020 && walked(springNY[0], springNY[1], hrs(150, 1200)) === 1020 &&
    LW.isOpenAt(D('2026-03-08T07:00:00Z') - 1, hrs(150, 1200), NY) === false && LW.isOpenAt(D('2026-03-08T07:00:00Z'), hrs(150, 1200), NY) === true);
  ok('closing at 2:30 AM that day: midnight to 2:00 AM, 120 min', mins(springNY[0], springNY[1], hrs(0, 150)) === 120 && walked(springNY[0], springNY[1], hrs(0, 150)) === 120);
  ok('hours that sit wholly inside the skipped hour (2:10 to 2:50 AM) never open that day', mins(springNY[0], springNY[1], hrs(130, 170)) === 0 && walked(springNY[0], springNY[1], hrs(130, 170)) === 0);
  ok('east of UTC the rule is the same: Europe/Berlin opening at 2:30 AM on 2026-03-29 runs 1020 min',
    mins('2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z', hrs(150, 1200), 'Europe/Berlin') === 1020 && walked('2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z', hrs(150, 1200), 'Europe/Berlin') === 1020);
  ok('a southern spring: Australia/Sydney opening at 2:30 AM on 2026-10-04 runs 1020 min',
    mins('2026-10-03T14:00:00Z', '2026-10-04T13:00:00Z', hrs(150, 1200), 'Australia/Sydney') === 1020 && walked('2026-10-03T14:00:00Z', '2026-10-04T13:00:00Z', hrs(150, 1200), 'Australia/Sydney') === 1020);
  ok('a half-hour change: Australia/Lord_Howe opening at 2:15 AM on 2026-10-04 starts at 2:30, 1050 min',
    mins('2026-10-03T13:30:00Z', '2026-10-04T13:00:00Z', hrs(135, 1200), 'Australia/Lord_Howe') === 1050 && walked('2026-10-03T13:30:00Z', '2026-10-04T13:00:00Z', hrs(135, 1200), 'Australia/Lord_Howe') === 1050);
  ok('America/Santiago skips midnight on 2026-09-06: midnight to 10:00 AM runs 540 min, and open all day is that 23-hour day, 1380',
    mins('2026-09-06T03:00:00Z', '2026-09-07T03:00:00Z', hrs(0, 600), 'America/Santiago') === 540 && walked('2026-09-06T03:00:00Z', '2026-09-07T03:00:00Z', hrs(0, 600), 'America/Santiago') === 540 &&
    mins('2026-09-06T04:00:00Z', '2026-09-07T03:00:00Z', ALLDAY, 'America/Santiago') === 1380);
  // The repeated hour. From the first 1:30 AM (EDT) to 8:00 PM (EST): 30 min to 2:00, the repeated hour, then 18 hours.
  ok('opening at 1:30 AM on the fall-back day opens at the first 1:30 and stays open through the repeat: 1170 min',
    mins(fallNY[0], fallNY[1], hrs(90, 1200)) === 1170 && LW.isOpenAt(D('2026-11-01T05:30:00Z') - 1, hrs(90, 1200), NY) === false &&
    LW.isOpenAt(D('2026-11-01T05:30:00Z'), hrs(90, 1200), NY) === true && LW.isOpenAt(D('2026-11-01T06:15:00Z'), hrs(90, 1200), NY) === true);
  ok('closing at 1:30 AM on the fall-back day closes at the first 1:30 and stays closed: 90 min',
    mins(fallNY[0], fallNY[1], hrs(0, 90)) === 90 && LW.isOpenAt(D('2026-11-01T05:30:00Z') - 1, hrs(0, 90), NY) === true && LW.isOpenAt(D('2026-11-01T06:15:00Z'), hrs(0, 90), NY) === false);
  // Berlin repeats 2:00 to 3:00 AM on 2026-10-25. First 2:30 is 00:30Z; 8:00 PM CET is 19:00Z: 18.5 hours.
  ok('east of UTC too: Europe/Berlin opening at 2:30 AM on 2026-10-25 runs 1110 min from the first 2:30', mins('2026-10-24T22:00:00Z', '2026-10-25T23:00:00Z', hrs(150, 1200), 'Europe/Berlin') === 1110);
});

block('every day loop is bounded', () => {
  const s = D('2026-01-05T12:00:00Z');
  ok('a span longer than 400 days counts its first 400 days', LW.businessMs(s, s + 1000 * DAY, DEF, NY) === LW.businessMs(s, s + 400 * DAY, DEF, NY) && LW.businessMs(s, s + 399 * DAY, DEF, NY) < LW.businessMs(s, s + 400 * DAY, DEF, NY));
  ok('400 days of default hours is 400 x 780 min (the clock changes inside the year cancel out)', LW.businessMs(s, s + 400 * DAY, DEF, NY) === 400 * 780 * MIN);
  const tiny = hrs(0, 1, 300);       // open one minute a day
  const d300 = LW.dueMs(s, tiny, NY);
  ok('dueMs still answers 300 days out', typeof d300 === 'number' && LW.businessMs(s, d300, tiny, NY) === 300 * MIN && LW.businessMs(s, d300 - 1, tiny, NY) === 300 * MIN - 1, Z(d300));
  ok('dueMs gives up with null when the limit is more than 400 days of hours away', LW.dueMs(s, hrs(0, 1, 1440), NY) === null);
  ok('instants past the year 9999 are refused quietly', LW.businessMs(8.64e15 - DAY, 8.64e15, DEF, NY) === 0 && LW.dueMs(8.64e15 - DAY, DEF, NY) === null && LW.isOpenAt(8.64e15, ALLDAY, NY) === false);
});

block('dueMs: the instant the limit runs out', () => {
  [
    ['2026-12-09T02:00:00Z', '2026-12-09T12:15:00.000Z', DEF, 'arrives 9:00 PM: due 7:15 AM the next morning'],
    ['2026-12-09T00:55:00Z', '2026-12-09T12:10:00.000Z', DEF, 'arrives 7:55 PM: five minutes tonight, due 7:10 AM'],
    ['2026-03-08T04:30:00Z', '2026-03-08T11:15:00.000Z', DEF, 'arrives 11:30 PM before the spring change: due 7:15 AM daylight time'],
    ['2026-11-01T05:30:00Z', '2026-11-01T12:15:00.000Z', DEF, 'arrives at the first 1:30 AM on the fall-back day: due 7:15 AM standard time'],
    ['2026-12-08T15:00:00Z', '2026-12-08T15:15:00.000Z', DEF, 'arrives 10:00 AM: due 10:15 AM'],
    ['2026-12-09T01:00:00Z', '2026-12-09T12:15:00.000Z', DEF, 'arrives at 8:00 PM sharp: nothing tonight'],
    ['2026-12-09T00:45:00Z', '2026-12-09T01:00:00.000Z', DEF, 'arrives 7:45 PM: due at closing time exactly'],
    ['2026-12-08T12:00:00Z', '2026-12-09T01:00:00.000Z', hrs(420, 1200, 780), 'a 780 min limit from 7:00 AM: one whole day of hours, due 8:00 PM'],
    ['2026-12-08T12:00:00Z', '2026-12-09T12:01:00.000Z', hrs(420, 1200, 781), 'a 781 min limit from 7:00 AM: due 7:01 AM the next day'],
    ['2026-03-08T05:00:00Z', '2026-03-09T05:00:00.000Z', hrs(0, 1440, 1440), 'open all day, 1440 min from midnight on the 23-hour day: due 1:00 AM Monday'],
    ['2026-11-01T04:00:00Z', '2026-11-02T04:00:00.000Z', hrs(0, 1440, 1440), 'open all day, 1440 min from midnight on the 25-hour day: due 11:00 PM Sunday'],
    ['2026-03-08T06:00:00Z', '2026-03-08T07:15:00.000Z', hrs(150, 1200, 15), 'hours from 2:30 AM on the spring-forward day: the clock starts at 3:00, due 3:15'],
  ].forEach(([a, want, cfg, what]) => {
    const got = LW.dueMs(D(a), cfg, NY), walk = walkDue(D(a), cfg.slaMinutes, cfg.openMin, cfg.closeMin, NY);
    ok(what, Z(got) === want && Z(walk) === want, 'module ' + Z(got) + ', minute walk ' + Z(walk));
  });
  ok('it keeps the milliseconds of the arrival', LW.dueMs(ARR + 250, DEF, NY) === ARR + 15 * MIN + 250);
  ok('a bad arrival gives null', [NaN, undefined, null, 'x', -1, 0, Infinity, new Date(ARR)].every((a) => LW.dueMs(a, DEF, NY) === null));
  ok('a missing config or zone uses the defaults', LW.dueMs(D('2026-12-09T02:00:00Z')) === D('2026-12-09T12:15:00Z') && LW.dueMs(D('2026-12-09T02:00:00Z'), null, 'Mars/Olympus') === D('2026-12-09T12:15:00Z'));
  let bad = '';
  const zones = [NY, 'America/Chicago', 'America/Los_Angeles', 'Europe/Berlin'];
  const anchors = [D('2026-03-07T12:00:00Z'), D('2026-10-31T12:00:00Z'), D('2026-12-08T12:00:00Z'), D('2026-10-24T12:00:00Z')];
  for (let i = 0; i < 200 && !bad; i++) {
    const open = rnd(1440), close = open + 1 + rnd(1440 - open), sla = 1 + rnd(Math.min(1440, (close - open) * 200));
    const cfg = hrs(open, close, sla), tz = zones[rnd(zones.length)], a = anchors[rnd(anchors.length)] + rnd(3 * DAY);
    const d = LW.dueMs(a, cfg, tz);
    if (typeof d !== 'number' || !(d > a) || LW.businessMs(a, d, cfg, tz) !== sla * MIN || LW.businessMs(a, d - 1, cfg, tz) !== sla * MIN - 1) bad = tz + ' hours ' + open + ' to ' + close + ', limit ' + sla + ', arrive ' + Z(a) + ': due ' + Z(d);
  }
  ok('200 random cases: exactly the limit has run at dueMs, and one millisecond earlier it has not', !bad, bad);
  bad = '';
  for (let i = 0; i < 40 && !bad; i++) {
    const open = rnd(1300), close = open + 60 + rnd(1440 - open - 59), sla = 1 + rnd(120), tz = zones[rnd(3)];
    const a = [D('2026-03-07T12:00:00Z'), D('2026-12-08T12:00:00Z')][rnd(2)] + rnd(2 * 1440) * MIN;
    const got = LW.dueMs(a, hrs(open, close, sla), tz), want = walkDue(a, sla, open, close, tz);
    if (got !== want) bad = tz + ' hours ' + open + ' to ' + close + ', limit ' + sla + ', arrive ' + Z(a) + ': module ' + Z(got) + ', walk ' + Z(want);
  }
  ok('40 random cases match the minute-by-minute walk', !bad, bad);
});

block('isOpenAt: the edges of the day', () => {
  const open7 = D('2026-12-08T12:00:00Z'), close8 = D('2026-12-09T01:00:00Z');
  ok('7:00:00 AM is open; a millisecond before is not', LW.isOpenAt(open7, DEF, NY) === true && LW.isOpenAt(open7 - 1, DEF, NY) === false);
  ok('7:59:59.999 PM is open; 8:00:00 PM is closed', LW.isOpenAt(close8 - 1, DEF, NY) === true && LW.isOpenAt(close8, DEF, NY) === false);
  ok('Saturday and Sunday are business days like any other', LW.isOpenAt(D('2026-12-05T17:00:00Z'), DEF, NY) === true && LW.isOpenAt(D('2026-12-06T17:00:00Z'), DEF, NY) === true);
  ok('hours that end at midnight are open at 11:59:59.999 PM and closed at midnight', LW.isOpenAt(D('2026-12-09T05:00:00Z') - 1, hrs(420, 1440), NY) === true && LW.isOpenAt(D('2026-12-09T05:00:00Z'), hrs(420, 1440), NY) === false);
  ok('open all day is open at midnight and at both clock changes', [D('2026-12-09T05:00:00Z'), D('2026-03-08T07:00:00Z') - 1, D('2026-03-08T07:00:00Z'), D('2026-11-01T06:00:00Z') - 1, D('2026-11-01T06:00:00Z')].every((t) => LW.isOpenAt(t, ALLDAY, NY) === true));
  ok('bad input is closed, never a throw', [NaN, undefined, null, 'x', -1, 0, Infinity, new Date(open7)].every((m) => LW.isOpenAt(m, DEF, NY) === false));
  ok('a missing config or zone uses the defaults', LW.isOpenAt(open7) === true && LW.isOpenAt(open7 - 1) === false && LW.isOpenAt(open7, null, 'Mars/Olympus') === true);
});

block('toMs: five shapes of a moment, 0 for anything else', () => {
  ok('a number of milliseconds', LW.toMs(ARR) === ARR);
  ok('a Firestore Timestamp (toMillis)', LW.toMs({ toMillis: () => ARR, seconds: 1 }) === ARR);
  ok('a { seconds, nanoseconds } map', LW.toMs({ seconds: ARR / 1000, nanoseconds: 250000000 }) === ARR + 250 && LW.toMs({ seconds: ARR / 1000 }) === ARR);
  ok('a Date', LW.toMs(new Date(ARR)) === ARR);
  ok('an ISO string that names its zone', LW.toMs('2026-12-08T15:00:00.000Z') === ARR && LW.toMs('2026-12-08T10:00:00-05:00') === ARR && LW.toMs('2026-12-08T15:00Z') === ARR && LW.toMs('2026-12-08T15:00:00.123456Z') === ARR + 123);
  ok('a date-only ISO string is midnight UTC, as the language defines it', LW.toMs('2026-12-08') === D('2026-12-08T00:00:00Z'));
  ok('a date and time with no zone is refused: it would be a different instant on every machine', LW.toMs('2026-12-08T15:00:00') === 0 && LW.toMs('2026-12-08 15:00:00') === 0);
  ok('anything else is 0',
    [undefined, null, '', 'garbage', 'December 8, 2026', '12/08/2026', String(ARR), '2026-02-30T10:00:00Z', 0, -1, NaN, Infinity, true, false, {}, [], { seconds: '1796742000' }, { toMillis: () => NaN }, { toMillis: () => 'x' },
      { toMillis: () => { throw new Error('boom'); } }, new Date(NaN), () => ARR, 8.64e15].every((v) => LW.toMs(v) === 0));
});

block('which leads are timed', () => {
  const timed = (o) => LW.arrival(Object.assign({ id: 'L1', createdAt: ARR }, o));
  ok('a plain lead is timed from createdAt, whatever shape it is stored in', timed({}) === ARR && timed({ createdAt: { toMillis: () => ARR } }) === ARR && timed({ createdAt: new Date(ARR).toISOString() }) === ARR);
  [['no createdAt', { createdAt: undefined }], ['a createdAt that cannot be read', { createdAt: 'soon' }], ['deleted', { deleted: true }], ['archived', { archived: true }], ['a _test lead', { _test: true }],
    ['end-to-end test data', { e2eTestData: true }], ['a prospect', { isProspect: true }], ['a sample lead', { isSample: true }], ['a sample by its meter', { meter: 'sample' }],
    ['an import by its meter', { meter: 'import' }], ['an import by its importedAt', { importedAt: ARR - DAY }]].forEach(([what, o]) => ok('not timed: ' + what, timed(o) === 0));
  // A customer who asked not to be contacted is on no reply clock: there is nobody to reply to, and a red "Waiting" would only nag.
  [['marked Do Not Contact', { doNotContact: true }], ['marked dnc', { dnc: true }], ['Do Not Contact stored as the text "true"', { doNotContact: 'true' }],
    ['Do Not Contact stored as 1', { doNotContact: 1 }], ['dnc stored as the text "yes"', { dnc: 'yes' }]].forEach(([what, o]) => ok('not timed: ' + what, timed(o) === 0));
  ok('control: a Do Not Contact flag that is off leaves it timed', [false, 'false', 'FALSE', 0, '0', 'no', 'off', '', null, undefined].every((v) => timed({ doNotContact: v }) === ARR && timed({ dnc: v }) === ARR));
  ok('control: flags that are off, and any other meter, leave it timed', timed({ deleted: false, archived: false, _test: false, e2eTestData: false, isProspect: false, isSample: false, meter: 'live', importedAt: null }) === ARR);
  ok('nothing that is not a lead is timed', [undefined, null, 'L1', 7].every((l) => LW.arrival(l) === 0));
});

block('first contact: the earliest evidence that someone reached them, never earlier than arrival', () => {
  const fc = (l, calls) => LW.firstContact(l, calls);
  const is = (got, ms, via, exact) => eq(got, { ms, via, exact });
  ok('nothing logged and still new: no contact', fc(lead()) === null && fc(lead(), []) === null && fc(lead(), null) === null);
  ok('no lead: no contact', fc(null) === null && fc(undefined, [call()]) === null && fc('L1', [call()]) === null);

  ok('1. a first-response stamp is the answer, exactly', is(fc(lead({ firstRespondedAt: new Date(ARR + 4 * MIN) })), ARR + 4 * MIN, 'stamp', true));
  ok('1. a stamp earlier than arrival is clamped to arrival', is(fc(lead({ firstRespondedAt: ARR - HOUR })), ARR, 'stamp', true));
  ok('1. the stamp wins outright, even over earlier evidence', is(fc(lead({ firstRespondedAt: ARR + 30 * MIN, d2dKnockId: 'k1', lastContactedAt: ARR + 2 * MIN }), [call({ startedAtMs: ARR + 3 * MIN })]), ARR + 30 * MIN, 'stamp', true));
  ok('1. a cleared stamp (null) is no stamp', fc(lead({ firstRespondedAt: null })) === null);

  ok('2. a lead made at the door was reached as it arrived', is(fc(lead({ d2dKnockId: 'k1' })), ARR, 'knock', true));

  ok('3. an outbound call filed on the lead', is(fc(lead(), [call()]), ARR + 6 * MIN, 'call', true));
  ok('3. an answered inbound call counts', is(fc(lead(), [call({ direction: 'inbound', startedAtMs: ARR + 8 * MIN })]), ARR + 8 * MIN, 'call', true));
  ok('3. a missed inbound call (under 15 s) is the customer reaching out, not a reply', fc(lead(), [call({ direction: 'inbound', status: 'short', startedAtMs: ARR + 3 * MIN })]) === null);
  ok('3. ...and the call back after it is the contact', is(fc(lead(), [call({ id: 'c0', direction: 'inbound', status: 'short', startedAtMs: ARR + 3 * MIN }), call({ startedAtMs: ARR + 20 * MIN })]), ARR + 20 * MIN, 'call', true));
  ok('3. a short outbound call still counts: the rep called', is(fc(lead(), [call({ status: 'short' })]), ARR + 6 * MIN, 'call', true));
  ok('3. the earliest of several calls wins, whatever order they come in',
    is(fc(lead(), [call({ id: 'c2', startedAtMs: ARR + 40 * MIN }), call({ id: 'c1', startedAtMs: ARR + 9 * MIN }), call({ id: 'c3', startedAtMs: ARR + 25 * MIN })]), ARR + 9 * MIN, 'call', true));
  [['a day of texts', { channel: 'text' }], ['a spam call', { callType: 'spam' }], ['a personal call, by type', { callType: 'personal' }], ['a personal call, by status', { status: 'personal' }],
    ['the phone assistant\'s own record of a call it took (source thursday)', { source: 'thursday', direction: 'inbound' }], ['a call with no direction', { direction: null }],
    ['a call with no start time', { startedAtMs: null }], ['a call filed on another lead', { leadId: 'L2' }]].forEach(([what, o]) => ok('3. not contact: ' + what, fc(lead(), [call(o)]) === null));
  ok('3. a call that started before the lead arrived: the lead was made from that conversation', is(fc(lead(), [call({ direction: 'inbound', startedAtMs: ARR - 2 * HOUR })]), ARR, 'call', true));
  ok('3. a missed inbound call before arrival was no conversation', fc(lead(), [call({ direction: 'inbound', status: 'short', startedAtMs: ARR - 2 * HOUR })]) === null);
  ok('3. the window is 14 days each way: day 14 counts, a millisecond past it does not',
    is(fc(lead(), [call({ startedAtMs: ARR - 14 * DAY })]), ARR, 'call', true) && fc(lead(), [call({ startedAtMs: ARR - 14 * DAY - 1 })]) === null &&
    is(fc(lead(), [call({ startedAtMs: ARR + 14 * DAY })]), ARR + 14 * DAY, 'call', true) && fc(lead(), [call({ startedAtMs: ARR + 14 * DAY + 1 })]) === null);
  ok('3. an old call does not hide a real one: a call from months back, then one 9 min after arrival', is(fc(lead(), [call({ id: 'old', startedAtMs: ARR - 200 * DAY }), call({ startedAtMs: ARR + 9 * MIN })]), ARR + 9 * MIN, 'call', true));
  ok('3. a call id and a lead id match as text (7 and "7")', is(fc(lead({ id: 7 }), [call({ leadId: '7' })]), ARR + 6 * MIN, 'call', true) && is(fc(lead({ id: '7' }), [call({ leadId: 7 })]), ARR + 6 * MIN, 'call', true));
  ok('3. a lead with no id never matches a call that has no lead id', [undefined, null, ''].every((v) => fc(lead({ id: v }), [call({ leadId: v })]) === null));
  ok('3. junk in the call list is skipped, and a thing that is not a list is ignored',
    is(fc(lead(), [null, undefined, 'x', 7, {}, call()]), ARR + 6 * MIN, 'call', true) && fc(lead(), 'not a list') === null && fc(lead(), { length: 3 }) === null && fc(lead(), 7) === null);

  const hist = (rows, o) => lead(Object.assign({ stageHistory: rows }, o));
  ok('4. the first move out of New', is(fc(hist([{ from: 'new', to: 'contacted', timestamp: Z(ARR + 20 * MIN), user: 'u1' }])), ARR + 20 * MIN, 'stage', true));
  ok('4. job rows keep their time in "at"', is(fc(hist([{ from: 'new', to: 'inspection_scheduled', at: Z(ARR + 25 * MIN) }])), ARR + 25 * MIN, 'stage', true));
  ok('4. the earliest move out of New wins; moves between other stages do not count',
    is(fc(hist([{ from: 'contacted', to: 'estimate_sent', timestamp: Z(ARR + 5 * MIN) }, { from: 'new', to: 'contacted', timestamp: Z(ARR + 50 * MIN) }, { from: 'New Lead', to: 'contacted', timestamp: Z(ARR + 30 * MIN) }])), ARR + 30 * MIN, 'stage', true));
  ok('4. a row with no "from" left the first stage', is(fc(hist([{ from: null, to: 'contacted', timestamp: Z(ARR + 12 * MIN) }])), ARR + 12 * MIN, 'stage', true));
  ok('4. a move dated before arrival is clamped to arrival', is(fc(hist([{ from: 'new', to: 'contacted', timestamp: Z(ARR - HOUR) }])), ARR, 'stage', true));
  ok('4. New to New is no move, and junk rows are skipped', fc(hist([{ from: 'new', to: 'New', timestamp: Z(ARR + 5 * MIN) }, { from: 'new', to: 'new_lead', timestamp: Z(ARR + 5 * MIN) }, null, 'x', {}])) === null && fc(hist('x')) === null);
  ok('4. a move with no date still proves contact, but pins no time', is(fc(hist([{ from: 'new', to: 'contacted' }])), null, 'stage', false));

  ok('5. a last-touch stamp from before arrival: reached as it was filed, zero wait', is(fc(lead({ lastContactedAt: ARR - HOUR })), ARR, 'touch', true) && is(fc(lead({ lastContactedAt: ARR })), ARR, 'touch', true));
  ok('5. a last-touch stamp after arrival proves contact by then, not when: inexact', is(fc(lead({ lastContactedAt: ARR + 10 * MIN })), ARR + 10 * MIN, 'touch', false));
  ['lastContactedAt', 'lastOutboundAt', 'lastRepMessageAt', 'lastEstimateNudgeAt', 'lastWinbackAt'].forEach((f) => ok('5. ' + f + ' is a touch', is(fc(lead({ [f]: { toMillis: () => ARR + 10 * MIN } })), ARR + 10 * MIN, 'touch', false)));
  ok('5. the earliest of several stamps speaks',
    is(fc(lead({ lastContactedAt: ARR + 3 * HOUR, lastOutboundAt: ARR - 5 * MIN })), ARR, 'touch', true) && is(fc(lead({ lastContactedAt: ARR + 3 * HOUR, lastRepMessageAt: ARR + 7 * MIN })), ARR + 7 * MIN, 'touch', false));
  ok('stamps the customer side writes are never contact',
    fc(lead({ lastInboundAt: ARR + MIN, lastHomeownerMessageAt: ARR + MIN, lastCallbackAt: ARR + MIN, thursdayLastCallAt: ARR + MIN, lastExternalRequestAt: ARR + MIN, updatedAt: ARR + MIN, stageStartedAt: ARR + MIN })) === null);

  ok('6. out of New with nothing dated: contacted, time unknown', is(fc(lead({ stage: 'contacted', _stageKey: 'contacted' })), null, 'stage', false) && is(fc(lead({ stage: 'Estimate Sent', _stageKey: undefined })), null, 'stage', false));
  ok('6. "", "New", "New Lead" and "new-lead" are all still New, and the stamped stage speaks before the raw one',
    [{ stage: '', _stageKey: '' }, { stage: 'New', _stageKey: undefined }, { stage: 'New Lead', _stageKey: undefined }, { stage: 'new-lead', _stageKey: undefined }, { stage: undefined, _stageKey: undefined }, { stage: 'contacted', _stageKey: 'new' }]
      .every((o) => fc(lead(o)) === null));

  ok('with no readable createdAt there is no arrival to measure from: each piece of evidence keeps its own date, and "at arrival" has none',
    fc(lead({ createdAt: null })) === null && is(fc(lead({ createdAt: null, d2dKnockId: 'k1' })), null, 'knock', false) &&
    is(fc(lead({ createdAt: 'soon', lastContactedAt: ARR })), ARR, 'touch', false) && is(fc(lead({ createdAt: null, firstRespondedAt: ARR })), ARR, 'stamp', true) &&
    is(fc(lead({ createdAt: null }), [call()]), ARR + 6 * MIN, 'call', true));
});

block('first contact: combining the evidence', () => {
  const fc = (l, calls) => LW.firstContact(l, calls);
  const is = (got, ms, via, exact) => eq(got, { ms, via, exact });
  const moved = (t) => [{ from: 'new', to: 'contacted', timestamp: Z(t) }];
  ok('exact evidence at or before the last-touch stamp is the answer', is(fc(lead({ lastContactedAt: ARR + 10 * MIN }), [call({ startedAtMs: ARR + 5 * MIN })]), ARR + 5 * MIN, 'call', true));
  ok('a tie goes to the exact evidence', is(fc(lead({ lastContactedAt: ARR + 10 * MIN, stageHistory: moved(ARR + 10 * MIN) })), ARR + 10 * MIN, 'stage', true));
  ok('a last-touch stamp earlier than the exact evidence: reached by then, time not pinned (the later call is never reported as the first contact)',
    is(fc(lead({ lastContactedAt: ARR + 10 * MIN }), [call({ startedAtMs: ARR + 20 * MIN })]), ARR + 10 * MIN, 'touch', false));
  ok('among exact evidence the earliest wins: a call at 5 min beats a stage move at 20, and a move at 5 beats a call at 20',
    is(fc(lead({ stageHistory: moved(ARR + 20 * MIN) }), [call({ startedAtMs: ARR + 5 * MIN })]), ARR + 5 * MIN, 'call', true) &&
    is(fc(lead({ stageHistory: moved(ARR + 5 * MIN) }), [call({ startedAtMs: ARR + 20 * MIN })]), ARR + 5 * MIN, 'stage', true));
  ok('a knock beats every later stamp', is(fc(lead({ d2dKnockId: 'k1', lastContactedAt: ARR + 10 * MIN }), [call()]), ARR, 'knock', true));
  ok('equal exact times go to the lower rule: knock, then call, then stage, then touch',
    is(fc(lead({ d2dKnockId: 'k1', lastContactedAt: ARR - MIN, stageHistory: moved(ARR - MIN) }), [call({ startedAtMs: ARR - HOUR })]), ARR, 'knock', true) &&
    is(fc(lead({ lastContactedAt: ARR - MIN, stageHistory: moved(ARR - MIN) }), [call({ startedAtMs: ARR - HOUR })]), ARR, 'call', true) &&
    is(fc(lead({ lastContactedAt: ARR - MIN, stageHistory: moved(ARR - MIN) })), ARR, 'stage', true));
  ok('out of New with a last-touch stamp: the stamp gives the bound', is(fc(lead({ stage: 'contacted', _stageKey: 'contacted', lastContactedAt: ARR + 10 * MIN })), ARR + 10 * MIN, 'touch', false));
  ok('out of New with a dated move: the move', is(fc(lead({ stage: 'contacted', _stageKey: 'contacted', stageHistory: moved(ARR + 12 * MIN) })), ARR + 12 * MIN, 'stage', true));
  ok('a dated move beats an undated one', is(fc(lead({ stageHistory: [{ from: 'new', to: 'contacted' }, { from: 'new', to: 'contacted', timestamp: Z(ARR + 12 * MIN) }] })), ARR + 12 * MIN, 'stage', true));
  ok('a missed call beside a stamp or a move changes nothing', is(fc(lead({ lastContactedAt: ARR + 10 * MIN }), [call({ direction: 'inbound', status: 'short', startedAtMs: ARR + 2 * MIN })]), ARR + 10 * MIN, 'touch', false));
});

block('calls: a book matches by lead id and, for a call filed on no lead, by a number that at most two leads share', () => {
  const fc = (l, calls) => LW.firstContact(l, calls);
  const is = (got, ms, via, exact) => eq(got, { ms, via, exact });
  const unfiled = (o) => call(Object.assign({ leadId: null }, o));
  const L1 = lead(), L2 = lead({ id: 'L2', phone: '859-555-0102' });
  ok('a plain list matches by lead id only: an unfiled call from the lead\'s number is not assumed to be theirs', fc(L1, [unfiled()]) === null);
  ok('a book built with the tenant\'s leads matches the unfiled call by number', is(fc(L1, LW.callBook([unfiled()], [L1, L2])), ARR + 6 * MIN, 'call', true) && fc(L2, LW.callBook([unfiled()], [L1, L2])) === null);
  ok('numbers compare as their last ten digits, over every phone field on the lead', ['phoneDigits', 'phone', 'phone2', 'altPhone', 'mobilePhone', 'secondaryPhone'].every((f) => {
    const l = lead({ phone: '', [f]: '+1 (859) 555-0199' });
    return is(fc(l, LW.callBook([unfiled({ phoneDigits: '8595550199' })], [l])), ARR + 6 * MIN, 'call', true);
  }));
  ok('a number that is not ten digits matches nobody', fc(lead({ phone: '555-0101' }), LW.callBook([unfiled({ phoneDigits: '5550101' })], [lead({ phone: '555-0101' })])) === null);
  const three = [lead(), lead({ id: 'L2' }), lead({ id: 'L3' })];
  ok('a number on three or more leads is a shared line: it identifies nobody', three.every((l) => fc(l, LW.callBook([unfiled()], three)) === null));
  ok('...but a call filed on one of them by id still counts for that one', is(fc(three[1], LW.callBook([call({ leadId: 'L2' })], three)), ARR + 6 * MIN, 'call', true) && fc(three[0], LW.callBook([call({ leadId: 'L2' })], three)) === null);
  const two = [lead(), lead({ id: 'L2' })];
  ok('two leads sharing a number (a couple, a duplicate) both match', two.every((l) => is(fc(l, LW.callBook([unfiled()], two)), ARR + 6 * MIN, 'call', true)));
  ok('a deleted lead does not make a number shared', is(fc(two[0], LW.callBook([unfiled()], two.concat([lead({ id: 'L3', deleted: true })]))), ARR + 6 * MIN, 'call', true));
  ok('a lead that lists one number in two fields counts once', is(fc(two[0], LW.callBook([unfiled()], [lead({ phoneDigits: '8595550101', mobilePhone: '859.555.0101' }), lead({ id: 'L2' })])), ARR + 6 * MIN, 'call', true));
  ok('a call filed on one lead is never matched to another by number', fc(L1, LW.callBook([call({ leadId: 'L9' })], [L1, L2])) === null);
  ok('a book built without the leads matches by id only', fc(L1, LW.callBook([unfiled()])) === null && is(fc(L1, LW.callBook([call()])), ARR + 6 * MIN, 'call', true));
  ok('a book applies the same call rules as a list',
    fc(L1, LW.callBook([unfiled({ direction: 'inbound', status: 'short' })], [L1])) === null && fc(L1, LW.callBook([unfiled({ channel: 'text' })], [L1])) === null && fc(L1, LW.callBook([unfiled({ source: 'thursday', direction: 'inbound' })], [L1])) === null &&
    is(fc(L1, LW.callBook([unfiled({ direction: 'inbound', startedAtMs: ARR - 2 * HOUR })], [L1])), ARR, 'call', true) && fc(L1, LW.callBook([unfiled({ startedAtMs: ARR - 15 * DAY })], [L1])) === null &&
    is(fc(L1, LW.callBook([unfiled({ startedAtMs: ARR + 30 * MIN }), call({ startedAtMs: ARR + 9 * MIN })], [L1])), ARR + 9 * MIN, 'call', true));
  const rows = [unfiled()], leads = [lead()];
  const book = LW.callBook(rows, leads);
  rows.push(call({ id: 'later', startedAtMs: ARR + MIN }));
  rows[0].startedAtMs = ARR + 55 * MIN;
  leads.push(lead({ id: 'L2' }), lead({ id: 'L3' }));
  ok('a book is a snapshot: later changes to the lists it was built from do not move its answers', is(fc(L1, book), ARR + 6 * MIN, 'call', true));
  ok('junk is skipped when a book is built', fc(L1, LW.callBook(null, null)) === null && fc(L1, LW.callBook('x', 'y')) === null && is(fc(L1, LW.callBook([null, 'x', 7, {}, unfiled({ phoneDigits: '123' }), unfiled()], [null, 'x', 7, {}, L1])), ARR + 6 * MIN, 'call', true));
  ok('status, chip and overdue take a book in place of the list', LW.status(L1, at('2026-12-08T15:30:00Z', { calls: LW.callBook([unfiled()], [L1]) })).via === 'call' && LW.status(L1, at('2026-12-08T15:30:00Z', { calls: [unfiled()] })).state === 'late');
});

block('status: waiting, late, paused, answered', () => {
  const st = (l, nowIso, extra) => LW.status(l, at(nowIso, extra));
  const waiting12 = { state: 'waiting', minutes: 12, waitedMs: 12 * MIN, arrivalMs: ARR, contactMs: null, dueMs: ARR + 15 * MIN, exact: null, via: null };
  ok('still new, inside the hours, under the limit: waiting 12 min', eq(st(lead(), '2026-12-08T15:12:00Z'), waiting12), JSON.stringify(st(lead(), '2026-12-08T15:12:00Z')));
  ok('the limit is inclusive: late at exactly 15 min, still waiting a millisecond before',
    eq(st(lead(), '2026-12-08T15:15:00Z'), { state: 'late', minutes: 15, waitedMs: 15 * MIN, arrivalMs: ARR, contactMs: null, dueMs: ARR + 15 * MIN, exact: null, via: null }) &&
    eq(st(lead(), '2026-12-08T15:14:59.999Z'), { state: 'waiting', minutes: 14, waitedMs: 15 * MIN - 1, arrivalMs: ARR, contactMs: null, dueMs: ARR + 15 * MIN, exact: null, via: null }));
  const night = lead({ createdAt: D('2026-12-09T02:00:00Z') });            // Tue 9:00 PM
  ok('after hours with nothing used yet: paused, due 7:15 AM', eq(st(night, '2026-12-09T03:00:00Z'), { state: 'paused', minutes: 0, waitedMs: 0, arrivalMs: D('2026-12-09T02:00:00Z'), contactMs: null, dueMs: D('2026-12-09T12:15:00Z'), exact: null, via: null }));
  ok('the clock picks up at opening time: that lead is waiting at 7:14 AM and late at 7:15', st(night, '2026-12-09T12:14:00Z').state === 'waiting' && st(night, '2026-12-09T12:14:00Z').minutes === 14 && st(night, '2026-12-09T12:15:00Z').state === 'late');
  ok('after hours with 6 min already used: paused, the 6 min kept, due 7:09 AM',
    eq(st(lead({ createdAt: D('2026-12-09T00:54:00Z') }), '2026-12-09T02:00:00Z'), { state: 'paused', minutes: 6, waitedMs: 6 * MIN, arrivalMs: D('2026-12-09T00:54:00Z'), contactMs: null, dueMs: D('2026-12-09T12:09:00Z'), exact: null, via: null }));
  ok('past the limit stays late after closing time (5:00 PM arrival, 10:00 PM now: 180 min)', (() => { const s = st(lead({ createdAt: D('2026-12-08T22:00:00Z') }), '2026-12-09T03:00:00Z'); return s.state === 'late' && s.minutes === 180 && s.dueMs === D('2026-12-08T22:15:00Z'); })());
  ok('late exactly from dueMs on, whatever the hours', [DEF, hrs(540, 1020, 60), hrs(0, 1440, 1), hrs(1380, 1440, 45)].every((cfg) => {
    const l = lead({ createdAt: D('2026-12-08T21:47:13.250Z') }), due = LW.dueMs(D('2026-12-08T21:47:13.250Z'), cfg, NY);
    return LW.status(l, { nowMs: due - 1, cfg, tz: NY }).state !== 'late' && LW.status(l, { nowMs: due, cfg, tz: NY }).state === 'late' && LW.status(l, { nowMs: due, cfg, tz: NY }).dueMs === due;
  }));
  ok('answered, exact: the wait is the reply-clock time from arrival to the contact',
    eq(st(lead({ firstRespondedAt: ARR + 4 * MIN }), '2026-12-08T15:30:00Z'), { state: 'answered', minutes: 4, waitedMs: 4 * MIN, arrivalMs: ARR, contactMs: ARR + 4 * MIN, dueMs: ARR + 15 * MIN, exact: true, via: 'stamp' }));
  ok('answered overnight counts only the open minutes: 9:00 PM to 7:04 AM is 4', (() => { const s = st(lead({ createdAt: D('2026-12-09T02:00:00Z'), firstRespondedAt: D('2026-12-09T12:04:00Z') }), '2026-12-09T13:00:00Z'); return s.state === 'answered' && s.minutes === 4 && s.waitedMs === 4 * MIN; })());
  ok('answered at the door: zero wait', eq(st(lead({ d2dKnockId: 'k1' }), '2026-12-08T15:30:00Z'), { state: 'answered', minutes: 0, waitedMs: 0, arrivalMs: ARR, contactMs: ARR, dueMs: ARR + 15 * MIN, exact: true, via: 'knock' }));
  ok('answered by a call, by a stage move, by a touch logged before arrival',
    st(lead(), '2026-12-08T15:30:00Z', { calls: [call()] }).via === 'call' && st(lead(), '2026-12-08T15:30:00Z', { calls: [call()] }).minutes === 6 &&
    st(lead({ stage: 'contacted', _stageKey: 'contacted', stageHistory: [{ from: 'new', to: 'contacted', timestamp: Z(ARR + 9 * MIN) }] }), '2026-12-08T15:30:00Z').minutes === 9 &&
    st(lead({ lastContactedAt: ARR - HOUR }), '2026-12-08T15:30:00Z').via === 'touch' && st(lead({ lastContactedAt: ARR - HOUR }), '2026-12-08T15:30:00Z').minutes === 0);
  ok('contacted, but the time is not pinned: no status (no number is shown that the data cannot back)',
    st(lead({ lastContactedAt: ARR + 10 * MIN }), '2026-12-08T15:30:00Z') === null && st(lead({ stage: 'contacted', _stageKey: 'contacted' }), '2026-12-08T15:30:00Z') === null);
  ok('not timed: no status', st(lead({ meter: 'import' }), '2026-12-08T15:12:00Z') === null && st(lead({ createdAt: null }), '2026-12-08T15:12:00Z') === null && st(null, '2026-12-08T15:12:00Z') === null);
  ok('no usable now: no status', [undefined, null, NaN, '2026-12-08T15:12:00Z', 0, -1, Infinity].every((n) => LW.status(lead(), { nowMs: n, cfg: DEF, tz: NY }) === null) && LW.status(lead()) === null && LW.status(lead(), null) === null);
  ok('a createdAt ahead of now (clock skew) waits 0 and is not late',
    eq(st(lead({ createdAt: ARR + 5 * MIN }), '2026-12-08T15:00:00Z'), { state: 'waiting', minutes: 0, waitedMs: 0, arrivalMs: ARR + 5 * MIN, contactMs: null, dueMs: ARR + 20 * MIN, exact: null, via: null }));
  ok('a missing config or zone uses the defaults', eq(LW.status(lead(), { nowMs: D('2026-12-08T15:12:00Z') }), waiting12) && eq(LW.status(lead(), { nowMs: D('2026-12-08T15:12:00Z'), cfg: 'x', tz: 'Mars/Olympus' }), waiting12));
  const now = D('2026-12-08T15:00:00Z');
  ok('30-day window: a new lead exactly 30 days old still shows (23,400 min); a millisecond older belongs to the re-engage queue',
    (() => { const s = LW.status(lead({ createdAt: now - 30 * DAY }), { nowMs: now, cfg: DEF, tz: NY }); return !!s && s.state === 'late' && s.minutes === 23400; })() && LW.status(lead({ createdAt: now - 30 * DAY - 1 }), { nowMs: now, cfg: DEF, tz: NY }) === null);
  ok('7-day window: an answered lead exactly 7 days old still shows; a millisecond older does not',
    (() => { const s = LW.status(lead({ createdAt: now - 7 * DAY, firstRespondedAt: now - 7 * DAY + 4 * MIN }), { nowMs: now, cfg: DEF, tz: NY }); return !!s && s.state === 'answered' && s.minutes === 4; })() &&
    LW.status(lead({ createdAt: now - 7 * DAY - 1, firstRespondedAt: now - 7 * DAY + 4 * MIN }), { nowMs: now, cfg: DEF, tz: NY }) === null);
  ok('...while a lead still waiting at 8 days old keeps its status', (() => { const s = LW.status(lead({ createdAt: now - 8 * DAY }), { nowMs: now, cfg: DEF, tz: NY }); return !!s && s.state === 'late'; })());
});

block('chip: the words on the card', () => {
  const CLOCK = 'Reply clock: 15 min, 7:00 AM to 8:00 PM ET.';
  const ch = (l, nowIso, extra) => LW.chip(l, at(nowIso, extra));
  ok('waiting', eq(ch(lead(), '2026-12-08T15:12:00Z'), { state: 'waiting', text: 'Waiting 12 min', title: 'Arrived Tue 10:00 AM. ' + CLOCK + ' Due by Tue 10:15 AM.' }), JSON.stringify(ch(lead(), '2026-12-08T15:12:00Z')));
  ok('late: the same words, and the title says it is past the limit', eq(ch(lead(), '2026-12-08T15:42:00Z'), { state: 'late', text: 'Waiting 42 min', title: 'Arrived Tue 10:00 AM. ' + CLOCK + ' Past the limit.' }));
  ok('a 9:02 PM arrival, late the next morning', eq(ch(lead({ createdAt: D('2026-12-09T02:02:00Z') }), '2026-12-09T13:00:00Z'), { state: 'late', text: 'Waiting 60 min', title: 'Arrived Tue 9:02 PM. Reply clock: 15 min, 7:00 AM to 8:00 PM ET. Past the limit.' }));
  ok('paused with nothing used: After hours', eq(ch(lead({ createdAt: D('2026-12-09T02:00:00Z') }), '2026-12-09T03:00:00Z'), { state: 'paused', text: 'After hours', title: 'Arrived Tue 9:00 PM. ' + CLOCK + ' Paused after hours. Due by Wed 7:15 AM.' }));
  ok('paused with 6 min used', eq(ch(lead({ createdAt: D('2026-12-09T00:54:00Z') }), '2026-12-09T02:00:00Z'), { state: 'paused', text: 'Waiting 6 min, paused', title: 'Arrived Tue 7:54 PM. ' + CLOCK + ' Paused after hours. Due by Wed 7:09 AM.' }));
  ok('under 120 min reads in minutes, from 120 in whole hours', ch(lead(), '2026-12-08T16:59:00Z').text === 'Waiting 119 min' && ch(lead(), '2026-12-08T17:00:00Z').text === 'Waiting 2 h' && ch(lead({ createdAt: D('2026-12-08T22:00:00Z') }), '2026-12-09T03:00:00Z').text === 'Waiting 3 h');
  ok('arrived yesterday still reads in hours (6:30 PM Monday to 8:30 AM Tuesday is 180 min of hours)', ch(lead({ createdAt: D('2026-12-07T23:30:00Z') }), '2026-12-08T13:30:00Z').text === 'Waiting 3 h');
  ok('arrived two or more calendar days ago reads in days', eq(ch(lead({ createdAt: D('2026-12-05T15:00:00Z') }), '2026-12-07T14:00:00Z'), { state: 'late', text: 'Waiting 2 days', title: 'Arrived Sat 10:00 AM. ' + CLOCK + ' Past the limit.' }));
  ok('an arrival within the last six days is named by its weekday; an older one by its date',
    ch(lead({ createdAt: D('2026-12-02T15:00:00Z') }), '2026-12-08T15:00:00Z').title.indexOf('Arrived Wed 10:00 AM. ') === 0 && ch(lead({ createdAt: D('2026-12-01T15:00:00Z') }), '2026-12-08T15:00:00Z').title.indexOf('Arrived Dec 1, 10:00 AM. ') === 0 &&
    ch(lead({ createdAt: D('2026-12-01T15:00:00Z') }), '2026-12-08T15:00:00Z').text === 'Waiting 7 days');
  ok('answered', eq(ch(lead({ firstRespondedAt: ARR + 4 * MIN }), '2026-12-08T15:30:00Z'), { state: 'answered', text: 'Answered in 4 min', title: 'Arrived Tue 10:00 AM. Answered Tue 10:04 AM. ' + CLOCK }));
  ok('answered inside the first minute, or at the door', ch(lead({ firstRespondedAt: ARR + 30000 }), '2026-12-08T15:30:00Z').text === 'Answered in under 1 min' && ch(lead({ d2dKnockId: 'k1' }), '2026-12-08T15:30:00Z').text === 'Answered in under 1 min');
  ok('answered in hours, and in days', ch(lead({ firstRespondedAt: ARR + 3 * HOUR }), '2026-12-08T19:00:00Z').text === 'Answered in 3 h' && ch(lead({ createdAt: D('2026-12-05T15:00:00Z'), firstRespondedAt: D('2026-12-08T15:00:00Z') }), '2026-12-08T16:00:00Z').text === 'Answered in 3 days');
  ok('the days are counted up to the answer, not up to today: answered in 4 min three days ago still reads 4 min',
    eq(ch(lead({ createdAt: D('2026-12-05T15:00:00Z'), firstRespondedAt: D('2026-12-05T15:04:00Z') }), '2026-12-08T15:00:00Z'), { state: 'answered', text: 'Answered in 4 min', title: 'Arrived Sat 10:00 AM. Answered Sat 10:04 AM. ' + CLOCK }));
  ok('answered overnight shows the reply-clock minutes', eq(ch(lead({ createdAt: D('2026-12-09T02:00:00Z'), firstRespondedAt: D('2026-12-09T12:04:00Z') }), '2026-12-09T13:00:00Z'), { state: 'answered', text: 'Answered in 4 min', title: 'Arrived Tue 9:00 PM. Answered Wed 7:04 AM. ' + CLOCK }));
  ok('a lead just ahead of the clock reads Waiting 0 min', ch(lead({ createdAt: ARR + 5 * MIN }), '2026-12-08T15:00:00Z').text === 'Waiting 0 min');
  ok('no status, no chip', ch(lead({ lastContactedAt: ARR + 10 * MIN }), '2026-12-08T15:30:00Z') === null && ch(lead({ meter: 'import' }), '2026-12-08T15:12:00Z') === null && ch(null, '2026-12-08T15:12:00Z') === null && LW.chip(lead()) === null);
  ok('the tenant\'s own limit and hours are in the title', ch(lead(), '2026-12-08T15:12:00Z', { cfg: hrs(540, 1020, 60) }).title === 'Arrived Tue 10:00 AM. Reply clock: 60 min, 9:00 AM to 5:00 PM ET. Due by Tue 11:00 AM.');
  ok('fmtWait: minutes under 120, then whole hours; days when two or more calendar days have gone by',
    LW.fmtWait(0) === '0 min' && LW.fmtWait(6) === '6 min' && LW.fmtWait(119) === '119 min' && LW.fmtWait(120) === '2 h' && LW.fmtWait(179) === '2 h' && LW.fmtWait(1500, 1) === '25 h' && LW.fmtWait(1500, 2) === '2 days' && LW.fmtWait(5, 9) === '9 days' &&
    LW.fmtWait(6.9) === '6 min' && LW.fmtWait(-5) === '0 min' && LW.fmtWait(NaN) === '0 min' && LW.fmtWait() === '0 min');
  ok('hoursLabel: 7:00 AM to 8:00 PM ET', LW.hoursLabel(DEF, NY) === '7:00 AM to 8:00 PM ET' && LW.hoursLabel() === '7:00 AM to 8:00 PM ET' && LW.hoursLabel('x', 'Mars/Olympus') === '7:00 AM to 8:00 PM ET');
  ok('hoursLabel: noon, midnight and odd minutes', LW.hoursLabel(hrs(0, 720), NY) === '12:00 AM to 12:00 PM ET' && LW.hoursLabel(hrs(390, 1440), NY) === '6:30 AM to midnight ET' && LW.hoursLabel(hrs(721, 779), NY) === '12:01 PM to 12:59 PM ET');
  let ct = 'America/Chicago';
  try { ct = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'shortGeneric' }).formatToParts(new Date(D('2026-01-15T12:00:00Z'))).filter((p) => p.type === 'timeZoneName')[0].value; } catch (_) { /* an engine without short generic names shows the zone id */ }
  ok('hoursLabel: another zone carries its own short name (' + ct + '), never ET', LW.hoursLabel(hrs(540, 1020), 'America/Chicago') === '9:00 AM to 5:00 PM ' + ct && ct !== 'ET');
});

block('overdue: late and not parked (the parks Next steps applies)', () => {
  const NOW = D('2026-12-09T03:00:00Z');                                   // Tue 10:00 PM in New York
  const late = (o) => lead(Object.assign({ createdAt: D('2026-12-08T22:00:00Z') }, o));   // Tue 5:00 PM: 180 min used
  const O = (extra) => Object.assign({ nowMs: NOW, cfg: LW.config(null), tz: NY, todayYmd: '2026-12-08' }, extra || {});
  ok('a late lead is overdue', LW.overdue(late(), O()) === true);
  ok('waiting, paused and answered leads are not',
    LW.overdue(lead(), at('2026-12-08T15:12:00Z', { todayYmd: '2026-12-08' })) === false && LW.overdue(lead({ createdAt: D('2026-12-09T02:00:00Z') }), O()) === false && LW.overdue(late({ firstRespondedAt: D('2026-12-08T22:05:00Z') }), O()) === false);
  ok('snoozed until later: parked', LW.overdue(late({ snoozedUntil: new Date(NOW + 1) }), O()) === false && LW.overdue(late({ snoozedUntil: { toMillis: () => NOW + DAY } }), O()) === false);
  ok('a snooze that has run out does not park', LW.overdue(late({ snoozedUntil: new Date(NOW) }), O()) === true && LW.overdue(late({ snoozedUntil: null }), O()) === true);
  ok('a follow-up date after today: parked', LW.overdue(late({ followUp: '2026-12-09' }), O()) === false);
  ok('a follow-up today or earlier, or one that is not a date, does not park', ['2026-12-08', '2026-12-01', 'next week', '', null, 20261209].every((f) => LW.overdue(late({ followUp: f }), O()) === true));
  ok('a Next steps hold that has not run out: parked, whatever action it names', ['*', 'call_back', 'send_estimate', undefined].every((a) => LW.overdue(late({ nextStepHold: { action: a, untilMs: NOW + 1, kind: 'snooze' } }), O()) === false));
  ok('a hold that has run out, or junk in its place, does not park', [{ action: '*', untilMs: NOW }, { action: '*' }, 'x', 7, null].every((h) => LW.overdue(late({ nextStepHold: h }), O()) === true));
  ok('a customer marked Do Not Contact is never overdue, and has no status and no chip', [{ doNotContact: true }, { dnc: true }].every((f) => LW.overdue(late(f), O()) === false && LW.status(late(f), O()) === null && LW.chip(late(f), O()) === null) && LW.overdue(late({ doNotContact: false, dnc: false }), O()) === true);
  ok('a lost lead is never overdue', LW.overdue(late({ stage: 'lost', _stageKey: 'lost' }), O()) === false && LW.overdue(late({ stage: 'Lost', _stageKey: undefined }), O()) === false);
  ok('with no todayYmd, today comes from nowMs in the tenant zone (10:00 PM Tuesday in New York is already Wednesday in UTC)',
    LW.overdue(late({ followUp: '2026-12-09' }), O({ todayYmd: undefined })) === false && LW.overdue(late({ followUp: '2026-12-08' }), O({ todayYmd: undefined })) === true && LW.overdue(late({ followUp: '2026-12-09' }), O({ todayYmd: 'today' })) === false);
  ok('no lead, or no now: not overdue', LW.overdue(null, O()) === false && LW.overdue(late(), {}) === false && LW.overdue(late()) === false);
});

block('two tenants, one lead, their own answers', () => {
  const l = lead({ createdAt: D('2026-12-08T12:30:00Z') });                // 7:30 AM Eastern, 4:30 AM Pacific
  const now = D('2026-12-08T13:00:00Z');
  const A = { nowMs: now, cfg: LW.config({ leadWait: { slaMinutes: 15, openMin: 420, closeMin: 1200 } }), tz: NY };
  const B = { nowMs: now, cfg: LW.config({ leadWait: { slaMinutes: 60, openMin: 540, closeMin: 1020 } }), tz: NY };
  const C = { nowMs: now, cfg: LW.config({}), tz: 'America/Los_Angeles' };
  const a = LW.status(l, A), b = LW.status(l, B), c = LW.status(l, C);
  ok('tenant A (15 min, 7:00 AM to 8:00 PM, Eastern): 30 min used, late', a.state === 'late' && a.minutes === 30 && a.dueMs === D('2026-12-08T12:45:00Z'), JSON.stringify(a));
  ok('tenant B (60 min, 9:00 AM to 5:00 PM, Eastern): not open yet, nothing used, due 10:00 AM', b.state === 'paused' && b.minutes === 0 && b.dueMs === D('2026-12-08T15:00:00Z'), JSON.stringify(b));
  ok('tenant C (defaults, Pacific): 5:00 AM there, nothing used, due 7:15 AM Pacific', c.state === 'paused' && c.minutes === 0 && c.dueMs === D('2026-12-08T15:15:00Z'), JSON.stringify(c));
  ok('their chips carry their own numbers and their own clock',
    LW.chip(l, A).text === 'Waiting 30 min' && LW.chip(l, B).text === 'After hours' && LW.chip(l, B).title === 'Arrived Tue 7:30 AM. Reply clock: 60 min, 9:00 AM to 5:00 PM ET. Paused after hours. Due by Tue 10:00 AM.' &&
    LW.chip(l, C).title.indexOf('Arrived Tue 4:30 AM. Reply clock: 15 min, 7:00 AM to 8:00 PM ') === 0 && LW.chip(l, C).title.indexOf(' ET.') < 0);
  ok('only tenant A counts it overdue', LW.overdue(l, A) === true && LW.overdue(l, B) === false && LW.overdue(l, C) === false);
  ok('asking in any order gives the same answers: nothing is remembered between tenants', same(LW.status(l, C), c) && same(LW.status(l, A), a) && same(LW.status(l, B), b) && same(LW.status(l, A), a) && same(LW.chip(l, B), LW.chip(l, B)));
});

block('weekly: median first response by confirmed source, Monday to Sunday in the tenant zone', () => {
  const KNOWN = ['yelp', 'google', 'referral'];                             // the caller's list: the module carries none
  const known = (k) => typeof k === 'string' && KNOWN.indexOf(k) >= 0;
  const T = '2026-12-08T15:00:00Z';
  const wl = (id, created, replyMin, src, extra) => Object.assign({ id, stage: 'new', _stageKey: 'new', createdAt: D(created) }, src === undefined ? {} : { confirmedSource: src },
    replyMin == null ? {} : { firstRespondedAt: D(created) + replyMin * MIN }, extra || {});
  const rep = (leads, o) => LW.medianFirstResponseBySource(Object.assign({ leads, isSourceKey: known, tz: NY }, o || {}));
  const row = (r, src) => r.rows.filter((x) => x.source === src)[0] || null;
  const wk = { weekStart: '2026-12-07' };
  const many = (list, src) => list.map((m, i) => wl(src + i, T, m, src));

  const sun = wl('a', '2026-12-14T04:59:59Z', 10, 'yelp'), mon = wl('b', '2026-12-14T05:00:00Z', 4, 'yelp');
  let r = rep([sun, mon], wk);
  ok('the shape: week, rows, total', Object.keys(r).sort().join() === 'rows,total,week' && Object.keys(r.rows[0]).sort().join() === 'leads,medianBusinessMinutes,medianMinutes,responded,source,untimed,waiting' &&
    Object.keys(r.total).sort().join() === 'leads,medianBusinessMinutes,medianMinutes,responded,untimed,waiting', JSON.stringify(r));
  ok('Sunday 11:59:59 PM belongs to the week of 2026-12-07', same(r.week, { from: '2026-12-07', to: '2026-12-13' }) && r.total.leads === 1 && r.total.medianMinutes === 10, JSON.stringify(r));
  r = rep([sun, mon], { weekStart: '2026-12-14' });
  ok('Monday 12:00:00 AM belongs to the week of 2026-12-14', same(r.week, { from: '2026-12-14', to: '2026-12-20' }) && r.total.leads === 1 && r.total.medianMinutes === 4, JSON.stringify(r));
  const fall = [wl('c', '2026-11-01T05:30:00Z', 60, 'yelp'), wl('d', '2026-11-02T04:30:00Z', 20, 'yelp'), wl('e', '2026-11-02T05:00:00Z', 9, 'yelp')];
  r = rep(fall, { weekStart: '2026-10-26' });
  ok('the 25-hour fall-back Sunday stays in the week of 2026-10-26: two leads, median 40', same(r.week, { from: '2026-10-26', to: '2026-11-01' }) && r.total.leads === 2 && r.total.medianMinutes === 40, JSON.stringify(r));
  ok('...and midnight starts the week of 2026-11-02: one lead, median 9', rep(fall, { weekStart: '2026-11-02' }).total.leads === 1 && rep(fall, { weekStart: '2026-11-02' }).total.medianMinutes === 9);
  const spring = [wl('f', '2026-03-08T06:30:00Z', 60, 'yelp'), wl('g', '2026-03-09T03:59:00Z', 5, 'yelp'), wl('h', '2026-03-09T04:00:00Z', 7, 'yelp')];
  r = rep(spring, { weekStart: '2026-03-02' });
  ok('the 23-hour spring-forward Sunday stays in the week of 2026-03-02: two leads, median 32.5', same(r.week, { from: '2026-03-02', to: '2026-03-08' }) && r.total.leads === 2 && r.total.medianMinutes === 32.5, JSON.stringify(r));
  ok('...and midnight daylight time starts the week of 2026-03-09: one lead, median 7', rep(spring, { weekStart: '2026-03-09' }).total.leads === 1 && rep(spring, { weekStart: '2026-03-09' }).total.medianMinutes === 7);
  r = rep([wl('y', '2027-01-01T04:30:00Z', 3, 'yelp')], { nowMs: D('2026-12-30T17:00:00Z') });
  ok('a week can straddle the new year: 11:30 PM on December 31 is in 2026-12-28 to 2027-01-03', same(r.week, { from: '2026-12-28', to: '2027-01-03' }) && r.total.leads === 1);

  ok('with no weekStart the week is the one holding nowMs in the tenant zone',
    rep([sun, mon], { nowMs: D('2026-12-10T17:00:00Z') }).week.from === '2026-12-07' && rep([sun, mon], { nowMs: D('2026-12-14T04:59:59Z') }).week.from === '2026-12-07' && rep([sun, mon], { nowMs: D('2026-12-14T05:00:00Z') }).week.from === '2026-12-14');
  ok('any day of the week names the same week, and weekStart wins over nowMs', ['2026-12-07', '2026-12-10', '2026-12-13'].every((d) => rep([sun, mon], { weekStart: d, nowMs: D('2026-06-03T12:00:00Z') }).week.from === '2026-12-07'));
  ok('an empty weekStart means the week of nowMs', ['', null, undefined].every((w) => rep([sun, mon], { weekStart: w, nowMs: D('2026-12-10T17:00:00Z') }).week.from === '2026-12-07'));
  const rangeError = (fn) => { try { fn(); return false; } catch (e) { return e instanceof RangeError; } };
  ok('a malformed weekStart throws RangeError', ['garbage', '12/07/2026', '2026-12-7', '2026-02-30', '2026-13-01', 20261207, {}, true].every((w) => rangeError(() => rep([sun], { weekStart: w, nowMs: D('2026-12-10T17:00:00Z') }))));
  ok('no weekStart and no usable nowMs throws RangeError: pure code never asks the clock', [undefined, null, NaN, 0, 'now'].every((n) => rangeError(() => rep([sun], { nowMs: n }))) && rangeError(() => LW.medianFirstResponseBySource()));
  ok('the default zone is America/New_York, and an invalid one falls back to it', [undefined, null, '', 'Mars/Olympus'].every((z) => rep([sun, mon], { tz: z, weekStart: '2026-12-07' }).total.leads === 1));
  const edge = wl('z', '2026-12-14T05:30:00Z', 6, 'yelp');                  // Sunday 11:30 PM in Chicago, Monday 12:30 AM in New York
  ok('the week edge follows the tenant zone', rep([edge], { tz: 'America/Chicago', weekStart: '2026-12-07' }).total.leads === 1 && rep([edge], { weekStart: '2026-12-07' }).total.leads === 0 && rep([edge], { weekStart: '2026-12-14' }).total.leads === 1);

  // The Weekly tab files a lead under the day it entered the pipeline: promotedAt (a prospect made a customer; createdAt stays
  // the day the prospect was made), else createdAt (#3424 weekly-logic.js). The median follows, so one lead is in one week on both
  // screens. How long the lead waited still runs from createdAt (final review, 2026-12-11).
  const knock = wl('kn', '2026-12-04T15:00:00Z', 0, 'yelp', { promotedAt: Z(D('2026-12-08T19:00:00Z')) });   // made Fri 10:00 AM ET, promoted Tue 2:00 PM ET
  ok('a prospect promoted next week is absent from the week it was made and counted once in the week it was promoted',
    rep([knock], { weekStart: '2026-11-30' }).total.leads === 0 && rep([knock], { weekStart: '2026-11-30' }).rows.length === 0 &&
    rep([knock], { weekStart: '2026-12-07' }).total.leads === 1 && row(rep([knock], { weekStart: '2026-12-07' }), 'yelp').leads === 1);
  ok('...and its minutes still run from createdAt: a knock made when the prospect was made is 0 minutes, a call 45 minutes after it is 45',
    rep([knock], { weekStart: '2026-12-07' }).total.medianMinutes === 0 &&
    rep([wl('kn', '2026-12-04T15:00:00Z', null, 'yelp', { promotedAt: Z(D('2026-12-08T19:00:00Z')), phone: '859-555-0101' })], { weekStart: '2026-12-07', calls: [call({ leadId: 'kn', startedAtMs: D('2026-12-04T15:45:00Z') })] }).total.medianMinutes === 45);
  ok('...a promotion stamp that cannot be read (still on its way to the server, empty, text, zero) leaves the lead in its createdAt week',
    [null, '', 'soon', 0, { _methodName: 'serverTimestamp' }, NaN].every((v) => rep([wl('kn', '2026-12-04T15:00:00Z', 5, 'yelp', { promotedAt: v })], { weekStart: '2026-11-30' }).total.leads === 1 && rep([wl('kn', '2026-12-04T15:00:00Z', 5, 'yelp', { promotedAt: v })], { weekStart: '2026-12-07' }).total.leads === 0));
  ok('...promoted in the week it was made: one lead, counted once; a Timestamp-shaped stamp reads like a date',
    rep([wl('kn', '2026-12-08T15:00:00Z', 5, 'yelp', { promotedAt: Z(D('2026-12-09T15:00:00Z')) })], wk).total.leads === 1 &&
    rep([wl('kn', '2026-12-04T15:00:00Z', 5, 'yelp', { promotedAt: { seconds: D('2026-12-08T19:00:00Z') / 1000, nanoseconds: 0 } })], { weekStart: '2026-12-07' }).total.leads === 1);
  ok('...the promotion day follows the tenant zone too: Sunday 11:30 PM in Chicago is Monday in New York',
    rep([wl('kn', '2026-12-01T15:00:00Z', 5, 'yelp', { promotedAt: '2026-12-14T05:30:00Z' })], { tz: 'America/Chicago', weekStart: '2026-12-07' }).total.leads === 1 &&
    rep([wl('kn', '2026-12-01T15:00:00Z', 5, 'yelp', { promotedAt: '2026-12-14T05:30:00Z' })], { weekStart: '2026-12-14' }).total.leads === 1);

  ok('an even count is the mean of the two middle values: 10, 20, 30, 100 gives 25', rep(many([100, 10, 30, 20], 'yelp'), wk).total.medianMinutes === 25);
  ok('an odd count is the middle value: 5, 15, 45 gives 15', rep(many([45, 5, 15], 'yelp'), wk).total.medianMinutes === 15);
  ok('the minutes are not rounded: 90 seconds is 1.5', rep([wl('q', T, 1.5, 'yelp')], wk).total.medianMinutes === 1.5 && rep([wl('q', T, 1.5, 'yelp')], wk).total.medianBusinessMinutes === 1.5);
  let bad = '';
  for (let i = 0; i < 25 && !bad; i++) {
    const list = Array.from({ length: 1 + rnd(9) }, () => rnd(500));
    const got = rep(many(list, 'yelp'), wk).total.medianMinutes;
    if (got !== STL.median(list)) bad = JSON.stringify(list) + ': ' + got + ' vs ' + STL.median(list);
  }
  ok('the same median speed-to-lead reports, on 25 random lists', !bad, bad);

  const mixed = [wl('y0', T, 30, 'yelp')].concat(Array.from({ length: 20 }, (_, i) => wl('yw' + i, '2026-12-08T16:00:00Z', null, 'yelp')), [wl('g0', T, null, 'google'), wl('g1', T, null, 'google')]);
  r = rep(mixed, wk);
  ok('one answered in 30 min and twenty still waiting: median 30, waiting 20 (a waiting lead is never a zero)', eq(row(r, 'yelp'), { source: 'yelp', leads: 21, responded: 1, untimed: 0, waiting: 20, medianMinutes: 30, medianBusinessMinutes: 30 }), JSON.stringify(row(r, 'yelp')));
  ok('a source nobody answered has no median, not a zero', eq(row(r, 'google'), { source: 'google', leads: 2, responded: 0, untimed: 0, waiting: 2, medianMinutes: null, medianBusinessMinutes: null }), JSON.stringify(row(r, 'google')));
  ok('the total counts everyone', eq(r.total, { leads: 23, responded: 1, untimed: 0, waiting: 22, medianMinutes: 30, medianBusinessMinutes: 30 }), JSON.stringify(r.total));
  ok('rows sort by lead count, then by source name', r.rows.map((x) => x.source).join() === 'yelp,google' &&
    rep([wl('r1', T, 5, 'referral'), wl('g1', T, 5, 'google'), wl('y1', T, 5, 'yelp'), wl('y2', T, 5, 'yelp'), wl('u1', T, 5, 'tiktok')], wk).rows.map((x) => x.source).join() === 'yelp,google,referral,unconfirmed');
  r = rep([sun], { weekStart: '2026-06-01' });
  ok('an empty week: no rows, zeros and nulls in the total', same(r.week, { from: '2026-06-01', to: '2026-06-07' }) && Array.isArray(r.rows) && r.rows.length === 0 && eq(r.total, { leads: 0, responded: 0, untimed: 0, waiting: 0, medianMinutes: null, medianBusinessMinutes: null }), JSON.stringify(r));
  ok('no leads at all is an empty week too', [undefined, null, [], 'x', 7].every((l) => { const e = LW.medianFirstResponseBySource({ leads: l, weekStart: '2026-12-07' }); return e.rows.length === 0 && e.total.leads === 0 && e.total.medianMinutes === null; }));

  r = rep([wl('u1', T, 5), wl('u2', T, 5, null), wl('u3', T, 5, 'tiktok'), wl('u4', T, 5, 'Yelp'), wl('u5', T, 5, ''), wl('u6', T, 5, 7), wl('k1', T, 5, 'yelp')], wk);
  ok('missing, null, unknown, wrong-case and non-text sources all land in "unconfirmed"', eq(row(r, 'unconfirmed'), { source: 'unconfirmed', leads: 6, responded: 6, untimed: 0, waiting: 0, medianMinutes: 5, medianBusinessMinutes: 5 }) && row(r, 'yelp').leads === 1 && r.rows.length === 2, JSON.stringify(r.rows));
  const loose = (leads, o) => LW.medianFirstResponseBySource(Object.assign({ leads, tz: NY }, o));
  r = loose([wl('n1', T, 5, 'tiktok'), wl('n2', T, 5, ''), wl('n3', T, 5, 7), wl('n4', T, 5), wl('n5', T, 5, 'constructor'), wl('n6', T, 5, '__proto__'), wl('n7', T, 5, 'tiktok')], wk);
  ok('with no isSourceKey any non-empty text is its own source, and the rest is unconfirmed', row(r, 'tiktok').leads === 2 && row(r, 'unconfirmed').leads === 3 && r.rows.length === 4, JSON.stringify(r.rows));
  ok('odd source names cannot corrupt the table', row(r, 'constructor').leads === 1 && row(r, '__proto__').leads === 1 && r.total.leads === 7 && r.rows.every((x) => typeof x.source === 'string'));
  r = LW.medianFirstResponseBySource({ leads: [wl('p1', T, 5, 7), wl('p2', T, 5, ''), wl('p3', T, 5, 'yelp')], isSourceKey: () => true, weekStart: '2026-12-07' });
  ok('a source the predicate accepts must still be non-empty text to name a row', row(r, 'unconfirmed').leads === 2 && row(r, 'yelp').leads === 1);

  r = rep([wl('t1', T, 12, 'yelp'), wl('t2', T, null, 'yelp', { lastContactedAt: D(T) + 10 * MIN }), wl('t3', T, null, 'yelp', { stage: 'contacted', _stageKey: 'contacted' }), wl('t4', T, null, 'yelp')], wk);
  ok('contacted with no pinned time is "untimed": counted, never in the median', eq(row(r, 'yelp'), { source: 'yelp', leads: 4, responded: 1, untimed: 2, waiting: 1, medianMinutes: 12, medianBusinessMinutes: 12 }), JSON.stringify(row(r, 'yelp')));
  ok('leads = responded + untimed + waiting, on every row and in the total', r.rows.concat([r.total], rep(mixed, wk).rows).every((x) => x.leads === x.responded + x.untimed + x.waiting));
  r = rep([wl('c1', T, 5, 'yelp'), wl('c2', T, 5, 'yelp', { deleted: true }), wl('c3', T, 5, 'yelp', { e2eTestData: true }), wl('c4', T, 5, 'yelp', { isProspect: true }), wl('c5', T, 5, 'yelp', { meter: 'import' }),
    wl('c6', T, 5, 'yelp', { importedAt: D(T) }), wl('c7', T, 5, 'yelp', { isSample: true }), wl('c8', T, 5, 'yelp', { archived: true }), { id: 'c9', confirmedSource: 'yelp' }, null, 'x'], wk);
  ok('only timed leads are counted: deleted, test, prospect, sample, archived, imported and undated leads are left out', r.total.leads === 1, JSON.stringify(r.total));
  r = rep([wl('c1', T, 5, 'yelp'), wl('d1', T, 5, 'yelp', { doNotContact: true }), wl('d2', T, 5, 'yelp', { dnc: true })], wk);
  ok('a lead marked Do Not Contact is left out of the week too', r.total.leads === 1, JSON.stringify(r.total));
  ok('a stamp earlier than createdAt is zero minutes, never a negative', rep([wl('e1', T, -10, 'yelp')], wk).total.medianMinutes === 0 && rep([wl('e1', T, -10, 'yelp')], wk).total.medianBusinessMinutes === 0);

  const night = wl('n', '2026-12-09T02:00:00Z', 604, 'yelp');               // Tue 9:00 PM, answered Wed 7:04 AM
  r = rep([night], wk);
  ok('wall-clock and reply-clock medians sit side by side: 604 min on the wall, 4 on the reply clock', r.total.medianMinutes === 604 && r.total.medianBusinessMinutes === 4, JSON.stringify(r.total));
  ok('the hours option sets the reply clock: open all day, both medians agree', rep([night], { weekStart: '2026-12-07', hours: { openMin: 0, closeMin: 1440 } }).total.medianBusinessMinutes === 604);
  ok('a tenant on 9:00 AM to 5:00 PM sees that same answer as 0 reply-clock minutes', rep([night], { weekStart: '2026-12-07', hours: { openMin: 540, closeMin: 1020 } }).total.medianBusinessMinutes === 0);
  ok('malformed hours fall back to the defaults, by the same rule as config', [null, 'x', { openMin: 600 }, { openMin: 1200, closeMin: 420 }].every((h) => rep([night], { weekStart: '2026-12-07', hours: h }).total.medianBusinessMinutes === 4));
  r = rep(many([10, 20, 30], 'yelp').concat(many([100], 'google')), wk);
  ok('the total median runs over every answered lead (25), not over the row medians (60)', row(r, 'yelp').medianMinutes === 20 && row(r, 'google').medianMinutes === 100 && r.total.medianMinutes === 25);

  const tenantA = [wl('a1', T, 10, 'yelp'), wl('a2', T, 20, 'yelp')], tenantB = [wl('b1', T, 200, 'yelp')];
  const ra = rep(tenantA, wk), rb = rep(tenantB, wk);
  ok('two tenants never mix: each report holds only the array it was handed, in either order', ra.total.leads === 2 && ra.total.medianMinutes === 15 && rb.total.leads === 1 && rb.total.medianMinutes === 200 && same(rep(tenantA, wk), ra) && same(rep(tenantB, wk), rb));
  const tab = deepFreeze({ leads: [wl('k', T, 5, 'yelp', { stageHistory: [{ from: 'new', to: 'contacted', timestamp: Z(D(T) + 9 * MIN) }] })], appointments: [{ leadId: 'k', status: 'booked' }], spendMonths: { '2026-12': { yelp: 100 } },
    spendKeyOf: () => 'yelp', sourceKeys: KNOWN, isSourceKey: known, nowMs: D('2026-12-10T17:00:00Z'), tz: NY, weekStart: '2026-12-07', weeksBack: 4 });
  r = LW.medianFirstResponseBySource(tab);
  ok('it takes the Weekly tab\'s own options object: unknown entries are ignored and nothing is written to it', r.total.leads === 1 && r.total.medianMinutes === 5 && r.rows[0].source === 'yelp');

  const cl = wl('L1', T, null, 'yelp', { phone: '859-555-0101' });
  ok('calls can answer a lead: an outbound call 12 min after arrival', rep([cl], { weekStart: '2026-12-07', calls: [call({ startedAtMs: D(T) + 12 * MIN })] }).total.medianMinutes === 12);
  ok('...an unfiled call matches by number, with the shared-line rule taken from the same leads',
    rep([cl], { weekStart: '2026-12-07', calls: [call({ leadId: null, startedAtMs: D(T) + 12 * MIN })] }).total.responded === 1 &&
    rep([cl, wl('L2', T, null, 'yelp', { phone: '859-555-0101' }), wl('L3', T, null, 'yelp', { phone: '859-555-0101' })], { weekStart: '2026-12-07', calls: [call({ leadId: null, startedAtMs: D(T) + 12 * MIN })] }).total.responded === 0);
  ok('...and a ready-made book is taken as it is', rep([cl], { weekStart: '2026-12-07', calls: LW.callBook([call({ startedAtMs: D(T) + 12 * MIN })], [cl]) }).total.medianMinutes === 12);
});

block('in the browser: window.NBDLeadWait, with schedule-window.js beside it', () => {
  const ctx = K.loadInVm([SWJS, LWJS], {});
  const W = ctx.NBDLeadWait;
  ok('it publishes window.NBDLeadWait with the same functions as the Node module', !!W && Object.keys(W).sort().join() === Object.keys(LW).sort().join());
  ok('the reply clock gives the same numbers there', [['2026-12-09T00:55:00Z', '2026-12-09T12:10:00Z'], ['2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z'], ['2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'], ['2026-10-26T04:00:00Z', '2026-11-02T05:00:00Z']]
    .every(([a, b]) => W.businessMs(D(a), D(b), DEF, NY) === LW.businessMs(D(a), D(b), DEF, NY) && W.businessMs(D(a), D(b), DEF, NY) > 0) && W.dueMs(D('2026-12-09T02:00:00Z'), DEF, NY) === D('2026-12-09T12:15:00Z'));
  ok('status and chip work there, on a Date made outside that page', same(W.chip(lead({ createdAt: new Date(ARR) }), at('2026-12-08T15:12:00Z')), LW.chip(lead(), at('2026-12-08T15:12:00Z'))) && W.toMs(new Date(ARR)) === ARR);
  const late = K.loadInVm([LWJS, SWJS], {});
  ok('the helper is looked up when a function runs, so script order does not matter', late.NBDLeadWait.businessMs(ARR, ARR + 12 * MIN, DEF, NY) === 12 * MIN);
  const alone = K.loadInVm(LWJS, {});
  const early = alone.NBDLeadWait.businessMs(ARR, ARR + 12 * MIN, DEF, NY);
  alone.NBDScheduleWindow = ctx.NBDScheduleWindow;
  ok('...on every call: a helper that arrives after a first call without it is found by the next one',
    early === 0 && alone.NBDLeadWait.businessMs(ARR, ARR + 12 * MIN, DEF, NY) === 12 * MIN && alone.NBDLeadWait.status(lead(), at('2026-12-08T15:42:00Z')).state === 'late');
  const base = Object.keys(K.loadInVm(SWJS, {}));
  ok('loading it adds exactly one global, NBDLeadWait', Object.keys(ctx).filter((k) => base.indexOf(k) < 0).join() === 'NBDLeadWait');
});

block('without schedule-window.js: no throw, and no clock rather than a wrong one', () => {
  const bare = K.loadInVm(LWJS, {}).NBDLeadWait;
  ok('businessMs is 0, dueMs is null, isOpenAt is false', bare.businessMs(ARR, ARR + 12 * MIN, DEF, NY) === 0 && bare.dueMs(ARR, DEF, NY) === null && bare.isOpenAt(ARR, DEF, NY) === false);
  ok('status, chip and overdue stand down', bare.status(lead(), at('2026-12-08T15:42:00Z')) === null && bare.chip(lead(), at('2026-12-08T15:42:00Z')) === null && bare.overdue(lead(), at('2026-12-08T15:42:00Z')) === false &&
    bare.status(lead({ firstRespondedAt: ARR + 4 * MIN }), at('2026-12-08T15:42:00Z')) === null);
  ok('control: the same lead is late with the helper loaded', LW.status(lead(), at('2026-12-08T15:42:00Z')).state === 'late');
  ok('what needs no clock still works: config, toMs, arrival, firstContact, hoursLabel',
    same(bare.config({ leadWait: { slaMinutes: 30 } }), { slaMinutes: 30, openMin: 420, closeMin: 1200 }) && bare.toMs(new Date(ARR)) === ARR && bare.arrival(lead()) === ARR &&
    eq(bare.firstContact(lead(), [call()]), { ms: ARR + 6 * MIN, via: 'call', exact: true }) && bare.hoursLabel(DEF, NY) === '7:00 AM to 8:00 PM ET');
  const r = bare.medianFirstResponseBySource({ leads: [lead({ firstRespondedAt: ARR + 5 * MIN, confirmedSource: 'yelp' })], weekStart: '2026-12-07' });
  ok('the weekly report keeps its wall-clock median and leaves the reply-clock median empty', r.week.from === '2026-12-07' && r.total.leads === 1 && r.total.medianMinutes === 5 && r.total.medianBusinessMinutes === null && r.rows[0].medianBusinessMinutes === null);
});

block('pure: no clock reads, nothing written to what it is handed, formatters built once', () => {
  class NoClock extends Date {
    constructor(...a) { if (!a.length) throw new Error('the module asked the clock for the time'); super(...a); }
    static now() { throw new Error('the module asked the clock for the time'); }
  }
  const everything = (W) => {
    const leads = deepFreeze([lead(), lead({ id: 'L2', createdAt: new NoClock(ARR - 3 * HOUR), firstRespondedAt: { toMillis: () => ARR - 2 * HOUR }, confirmedSource: 'yelp' }),
      lead({ id: 'L3', createdAt: Z(ARR - DAY), stageHistory: [{ from: 'new', to: 'contacted', timestamp: Z(ARR - 20 * HOUR) }], nextStepHold: { action: '*', untilMs: ARR + DAY }, snoozedUntil: new NoClock(ARR + DAY), followUp: '2026-12-20' }),
      lead({ id: 'L4', createdAt: { seconds: (ARR - 2 * DAY) / 1000, nanoseconds: 0 }, lastContactedAt: ARR - DAY, phone: '859-555-0144' })]);
    const calls = deepFreeze([call(), call({ id: 'c2', leadId: null, phoneDigits: '8595550144', startedAtMs: ARR - 47 * HOUR })]);
    const o = deepFreeze({ nowMs: ARR + 42 * MIN, cfg: W.config({ leadWait: { slaMinutes: 20, openMin: 480, closeMin: 1140 } }), tz: 'America/Chicago', calls, todayYmd: '2026-12-08' });
    const book = W.callBook(calls, leads);
    return JSON.stringify([leads.map((l) => [W.arrival(l), W.firstContact(l, calls), W.firstContact(l, book), W.status(l, o), W.chip(l, o), W.overdue(l, o), W.status(l, Object.assign({}, o, { calls: book }))]),
      W.businessMs(ARR, ARR + 3 * DAY, o.cfg, o.tz), W.dueMs(ARR, o.cfg, o.tz), W.isOpenAt(ARR, o.cfg, o.tz), W.hoursLabel(o.cfg, o.tz), W.fmtWait(130, 0), W.toMs(new NoClock(ARR)),
      W.medianFirstResponseBySource(deepFreeze({ leads, calls, nowMs: ARR, tz: o.tz, hours: o.cfg })), W.medianFirstResponseBySource(deepFreeze({ leads, weekStart: '2026-12-01', isSourceKey: (k) => k === 'yelp' }))]);
  };
  const ctx = K.loadInVm([SWJS, LWJS], { Date: NoClock });
  let locked = '', threw = '';
  try { locked = everything(ctx.NBDLeadWait); } catch (e) { threw = String((e && e.stack) || e); }
  ok('every function runs with the clock locked away and all of its inputs frozen', threw === '' && locked.length > 200, threw);
  ok('control: the locked clock does throw when asked', (() => { try { new ctx.Date(); } catch (_) { try { ctx.Date.now(); } catch (__) { return true; } } return false; })());
  ok('...and the answers are the ones the Node module gives', locked === everything(LW), locked.slice(0, 300));

  let built = 0;
  const RealDTF = Intl.DateTimeFormat;
  function CountingDTF(locale, options) { built++; return new RealDTF(locale, options); }
  const W = K.loadInVm([SWJS, LWJS], { Intl: { DateTimeFormat: CountingDTF } }).NBDLeadWait;
  const pass = (n) => {
    const leads = [];
    for (let i = 0; i < n; i++) leads.push(lead({ id: 'L' + i, createdAt: ARR - i * 7 * MIN, confirmedSource: i % 2 ? 'yelp' : 'google', firstRespondedAt: i % 3 ? ARR - i * 7 * MIN + 5 * MIN : null }));
    ['America/New_York', 'America/Chicago'].forEach((tz) => {
      const o = { nowMs: ARR + 12 * MIN, cfg: DEF, tz, todayYmd: '2026-12-08' };
      leads.forEach((l) => { W.status(l, o); W.chip(l, o); W.overdue(l, o); });
      W.medianFirstResponseBySource({ leads, tz, nowMs: ARR });
      W.hoursLabel(DEF, tz);
    });
  };
  pass(20);
  const warm = built;
  pass(400);
  ok('a second pass over twenty times the leads builds no new formatter (they are kept per zone)', warm > 0 && warm <= 16 && built === warm, 'built ' + warm + ', then ' + built);

  function OldDTF(locale, options) { if (options && options.timeZoneName === 'shortGeneric') throw new RangeError('Value shortGeneric out of range for Intl.DateTimeFormat options property timeZoneName'); return new RealDTF(locale, options); }
  const old = K.loadInVm([SWJS, LWJS], { Intl: { DateTimeFormat: OldDTF } }).NBDLeadWait;
  ok('an engine with no short zone names shows the zone id, and Eastern is still ET', old.hoursLabel(DEF, 'America/Chicago') === '7:00 AM to 8:00 PM America/Chicago' && old.hoursLabel(DEF, NY) === '7:00 AM to 8:00 PM ET');
});

S.done();
