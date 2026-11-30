/**
 * tests/coach-fatigue-2026-11-29.test.js
 *
 * The whole-program fatigue check and the opt-in deload week (docs/pro/daily-success/js/coach-fatigue-logic.js).
 * Four signals the coach already computes (stalled lifts, the same work getting harder, muscle groups over the weekly band,
 * rough-day check-ins); two or more firing suggest a deload week. It only suggests. Drives the real coach logic; every rule is
 * tested from both sides (the case that fires and the nearest case that must not).
 *
 * Run: node tests/coach-fatigue-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const C = require(path.join(DIR, 'workout-coach-logic.js'));
const F = require(path.join(DIR, 'coach-fatigue-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };

const TODAY = '2026-11-29';
let _n = 0;
// exs: [exId, [[weight, reps, rpe, warm?], ...], extra?]
function sess(date, exs, extra) {
  return Object.assign({
    id: 's' + (++_n), date, split: 'push', startedAt: 1e12, finishedAt: 1e12 + (++_n),
    exercises: exs.map(([exId, sets, x], i) => Object.assign({
      exId, name: (C.BY_ID[exId] || {}).name || exId, slot: i,
      sets: sets.map(([weight, reps, rpe, warm]) => Object.assign({ weight, reps, rpe: rpe == null ? '' : rpe, done: true }, warm ? { warm: true } : {})),
    }, x || {})),
  }, extra || {});
}
const one = (date, exId, w, reps, rpe, x) => sess(date, [[exId, [[w, reps, rpe]], x]]);
const many = (date, exId, w, n) => sess(date, [[exId, Array.from({ length: n }, () => [w, 8, 7])]]);
const check = (hist, o) => F.fatigueCheck(hist, TODAY, Object.assign({ coach: C }, o || {}));

// One history per signal. They use different lifts and different days, so any mix of them can be added together.
const D3 = ['2026-11-01', '2026-11-06', '2026-11-11'];
const STALLS = D3.map((d) => sess(d, [['bb_row', [[135, 8, 8]]], ['back_squat', [[225, 5, 8]]]]));       // two lifts flat, RPE flat
const HARDER = [7, 8, 9].map((rpe, i) => one(D3[i], 'ohp', 95, 8, rpe));                                  // same 95 x 8, RPE 7 -> 8 -> 9
const VOLUME = [many('2026-11-27', 'bb_bench', 135, 11), many('2026-11-28', 'bb_bench', 140, 11)];        // 22 chest sets in 7 days
const LOW = { '2026-11-25': { sleep: 1, sore: 1, energy: 2 }, '2026-11-28': { sleep: 1, sore: 2, energy: 1 } };

console.log('\n1. nothing to read, nothing to say');
{
  const r = check([]);
  ok('no sessions: no suggestion, no reasons, score 0', r.suggestDeload === false && r.reasons.length === 0 && r.score === 0 && r.fired === 0, JSON.stringify(r));
  ok('a missing list and junk rows do not throw', check(null).score === 0 && check([null, 7, {}, { date: 'x', finishedAt: 1 }]).score === 0);
  ok('a bad "today" answers with the empty result', F.fatigueCheck(STALLS, '2026-13-40', { coach: C }).fired === 0 && F.fatigueCheck(STALLS, '', { coach: C }).fired === 0);
  ok('control: the same history on a real day is read', F.fatigueCheck(STALLS, TODAY, { coach: C }).signals.stalls.items.length === 2);
  ok('with no coach it answers empty instead of throwing', F.fatigueCheck(STALLS, TODAY, {}).fired === 0 && F.applyDeload([{ exId: 'x' }], [], {}).changed === false);
}

console.log('\n2. every mix of the four signals: two or more firing suggest a deload week');
{
  const NAMES = ['stalls', 'rpe', 'volume', 'readiness'];
  let allOk = true; const bad = [];
  for (let mask = 0; mask < 16; mask++) {
    const on = NAMES.map((_, i) => !!(mask & (1 << i)));
    const hist = [].concat(on[0] ? STALLS : [], on[1] ? HARDER : [], on[2] ? VOLUME : []);
    const r = check(hist, { readyByDay: on[3] ? LOW : {} });
    const firedOk = NAMES.every((k, i) => r.signals[k].fired === on[i]);
    const n = on.filter(Boolean).length;
    if (!firedOk || r.fired !== n || r.suggestDeload !== (n >= 2)) { allOk = false; bad.push(mask + ':' + JSON.stringify(NAMES.map((k) => r.signals[k].fired)) + ' suggest=' + r.suggestDeload); }
  }
  ok('all 16 mixes: each signal fires exactly when its evidence is there, and the suggestion needs two', allOk, bad.join(' | '));
  const single = [check(STALLS), check(HARDER), check(VOLUME), check([], { readyByDay: LOW })];
  ok('any ONE signal alone never suggests a deload', single.every((r) => r.fired === 1 && r.suggestDeload === false));
  const both = check(VOLUME, { readyByDay: LOW });
  ok('the suggestion carries its evidence in plain words', both.suggestDeload === true && both.reasons.length === 2
    && /Chest 22/.test(both.reasons[0]) && /10-20 hard sets/.test(both.reasons[0]) && /2 rough-day check-ins/.test(both.reasons[1]) && /Nov 25, Nov 28/.test(both.reasons[1]), JSON.stringify(both.reasons));
  const all = check([].concat(STALLS, HARDER, VOLUME), { readyByDay: LOW });
  ok('stalled lifts are named with their best set', /3 lifts have not improved in 3 sessions/.test(all.reasons[0]) && /Barbell Row \(135 × 8\)/.test(all.reasons[0]) && /Back Squat \(225 × 5\)/.test(all.reasons[0]), all.reasons[0]);
  ok('the harder lift is named with its weight and RPE trend', all.reasons.some((l) => /Overhead Press at 95 lb went RPE 7 → 8 → 9/.test(l)), JSON.stringify(all.reasons));
  ok('it needs exactly two (the rule is data)', F.RULES.need === 2 && all.need === 2);
}

console.log('\n3. where each signal starts and stops');
{
  const flat = (id, w, reps, dates) => dates.map((d) => one(d, id, w, reps, 8));
  const oneStall = check(flat('bb_row', 135, 8, D3));
  ok('one stalled lift is evidence but does not fire', oneStall.signals.stalls.items.length === 1 && oneStall.signals.stalls.fired === false && /^1 lift has not improved/.test(oneStall.reasons[0]), JSON.stringify(oneStall.reasons));
  ok('two stalled lifts fire', check(STALLS).signals.stalls.fired === true);
  ok('control: a lift that added a rep is not stalled', check([one(D3[0], 'bb_row', 135, 8, 8), one(D3[1], 'bb_row', 135, 8, 8), one(D3[2], 'bb_row', 135, 9, 8)]).signals.stalls.items.length === 0);

  const rpeCase = (rows) => check(rows.map(([w, reps, rpe], i) => one(['2026-11-01', '2026-11-06', '2026-11-11', '2026-11-16'][i], 'ohp', w, reps, rpe))).signals.rpe;
  const T = [
    ['RPE 7 -> 8 -> 9 at the same weight and reps fires', [[95, 8, 7], [95, 8, 8], [95, 8, 9]], true],
    ['a full point is the line: 7 -> 7.5 -> 8 fires', [[95, 8, 7], [95, 8, 7.5], [95, 8, 8]], true],
    ['half a point does not: 7 -> 7.5 -> 7.5', [[95, 8, 7], [95, 8, 7.5], [95, 8, 7.5]], false],
    ['RPE steady does not', [[95, 8, 8], [95, 8, 8], [95, 8, 8]], false],
    ['RPE falling does not', [[95, 8, 9], [95, 8, 8], [95, 8, 7]], false],
    ['more reps at the same weight is progress, not fatigue', [[95, 8, 7], [95, 9, 8], [95, 10, 9]], false],
    ['a heavier bar explains a higher RPE', [[95, 8, 7], [100, 8, 8], [105, 8, 9]], false],
    ['2.5 lb apart still counts as the same weight', [[95, 8, 7], [97.5, 8, 8], [95, 8, 9]], true],
    ['two sessions with an RPE are not a trend', [[95, 8, 7], [95, 8, 9]], false],
    ['sessions with no RPE logged are skipped, not counted as zero', [[95, 8, 7], [95, 8, null], [95, 8, 8], [95, 8, 9]], true],
    ['fewer reps and a higher RPE fires too', [[95, 8, 7], [95, 7, 8], [95, 6, 9]], true],
    ['an unlogged session is not read as RPE 0 (8, -, 8, 8.5 is half a point)', [[95, 8, 8], [95, 8, null], [95, 8, 8], [95, 8, 8.5]], false],
  ];
  T.forEach(([label, rows, want]) => { const s = rpeCase(rows); ok(label, s.fired === want, JSON.stringify(s)); });
  const agree = [7, 8, 9].map((rpe, i) => one(D3[i], 'ohp', 95, 8, rpe));
  ok('it agrees with the coach\'s own wording for that lift ("getting harder")', /getting harder/.test(C.rpeTrendText(C.rpeTrend('ohp', agree, 3))));
  const bw = check([7, 8, 9].map((rpe, i) => one(D3[i], 'pullup', 0, 8, rpe)));
  ok('a bodyweight lift is described by its reps', bw.signals.rpe.fired && /Pull-Ups.* for 8 reps went RPE 7/.test(bw.reasons.join(' ')), JSON.stringify(bw.reasons));

  const vol = (n) => check([many('2026-11-27', 'bb_bench', 135, n)]).signals.volume;
  ok('20 hard sets is inside the band, 21 is over it', vol(20).fired === false && vol(21).fired === true && vol(21).items[0].sets === 21, JSON.stringify(vol(21)));
  ok('the band is the coach\'s own', same(vol(21).band, C.VOLUME_BAND));
  ok('sets from 8 days ago are not this week\'s volume', check([many('2026-11-21', 'bb_bench', 135, 30)]).signals.volume.fired === false);
  const warm = sess('2026-11-27', [['bb_bench', Array.from({ length: 30 }, () => [45, 8, 5, true]).concat(Array.from({ length: 12 }, () => [135, 8, 7]))]]);
  ok('warm-ups never count toward it', check([warm]).signals.volume.fired === false);

  const rd = (map) => check([], { readyByDay: map }).signals.readiness;
  const low = { sleep: 1, sore: 1, energy: 2 };
  ok('one rough day does not fire, two do', rd({ '2026-11-28': low }).fired === false && rd({ '2026-11-28': low, '2026-11-26': low }).fired === true);
  ok('the window is 7 days: six days ago counts, seven does not', rd({ '2026-11-23': low, '2026-11-28': low }).fired === true && rd({ '2026-11-22': low, '2026-11-28': low }).fired === false);
  ok('a steady or good day is not a rough one', rd({ '2026-11-27': { sleep: 2, sore: 2, energy: 2 }, '2026-11-28': { sleep: 3, sore: 3, energy: 3 } }).low.length === 0);
  ok('a skipped or half-answered check-in is ignored', rd({ '2026-11-27': { skipped: true }, '2026-11-28': { sleep: 1, sore: 1 }, '2026-11-26': low }).low.length === 1);
  ok('a future date and a junk key are ignored', rd({ '2026-12-05': low, 'nope': low, '2026-11-28': low }).low.length === 1);
  const onSession = [sess('2026-11-27', [['bb_curl', [[60, 10, 7]]]], { ready: low }), sess('2026-11-28', [['bb_curl', [[60, 11, 7]]]], { ready: low })];
  ok('a check-in kept on the workout itself is read too', check(onSession).signals.readiness.fired === true);
  ok('the same day on the workout and on the device counts once', check(onSession, { readyByDay: { '2026-11-27': low, '2026-11-28': low } }).signals.readiness.low.length === 2);
  const skippedOnSession = onSession.map((s) => Object.assign({}, s, { ready: { skipped: true } }));
  ok('a skipped check-in on the workout does not wipe the day\'s answers on the device', check(skippedOnSession, { readyByDay: { '2026-11-27': low, '2026-11-28': low } }).signals.readiness.fired === true);
  ok('a check-in on a deleted or unfinished workout is not read', check(onSession.map((s) => Object.assign({}, s, { deleted: true }))).signals.readiness.low.length === 0
    && check(onSession.map((s) => Object.assign({}, s, { finishedAt: 0 }))).signals.readiness.low.length === 0);
  const mixed = check(D3.map((d) => one(d, 'bb_row', 135, 8, 8)).concat(VOLUME), { readyByDay: LOW });
  ok('the signals that fired are listed first, weaker evidence after', mixed.suggestDeload && mixed.reasons.length === 3 && /^Over the weekly band/.test(mixed.reasons[0]) && /rough-day/.test(mixed.reasons[1]) && /^1 lift has not improved/.test(mixed.reasons[2]), JSON.stringify(mixed.reasons));
}

console.log('\n4. old news, warm-ups and deloads');
{
  const OLD = ['2026-09-01', '2026-09-06', '2026-09-11'];
  const stale = OLD.map((d) => sess(d, [['bb_row', [[135, 8, 8]]], ['back_squat', [[225, 5, 8]]]]));
  ok('a stall from before the last 6 weeks is not counted', check(stale).signals.stalls.items.length === 0);
  ok('control: the coach itself still calls that lift stalled', !!C.stallFor('bb_row', stale));
  const edge = (first) => check([first, '2026-11-06', '2026-11-11'].map((d) => one(d, 'bb_row', 135, 8, 8))).signals.stalls.items.length;
  ok('the window is 42 days: day 41 is in, day 42 is out', edge('2026-10-19') === 1 && edge('2026-10-18') === 0);
  const heavyWarm = [one(D3[0], 'bb_row', 135, 8, 8), one(D3[1], 'bb_row', 135, 8, 8), sess(D3[2], [['bb_row', [[300, 5, 5, true], [135, 8, 8]]]])];
  ok('a heavy warm-up does not hide a stall', check(heavyWarm).signals.stalls.items.length === 1);
  const afterDeload = [one('2026-10-25', 'bb_row', 135, 8, 8), one('2026-10-28', 'bb_row', 135, 8, 8), one('2026-11-01', 'bb_row', 135, 8, 8), one('2026-11-06', 'bb_row', 120, 8, 6, { deload: true }), one('2026-11-11', 'bb_row', 135, 8, 8)];
  ok('a deload restarts the stall count', check(afterDeload).signals.stalls.items.length === 0);
  const rpeAfter = [one('2026-10-25', 'ohp', 95, 8, 7), one('2026-10-28', 'ohp', 95, 8, 8), one('2026-11-01', 'ohp', 95, 8, 9, { deload: true }), one('2026-11-06', 'ohp', 95, 8, 7), one('2026-11-11', 'ohp', 95, 8, 7)];
  ok('and the RPE count: sessions before a deload are not compared with the ones after', check(rpeAfter).signals.rpe.fired === false);
  const acrossDeload = [one('2026-10-28', 'ohp', 95, 8, 8, { deload: true }), one('2026-11-01', 'ohp', 95, 8, 8), one('2026-11-06', 'ohp', 95, 8, 9)];
  ok('two sessions since a deload are not a trend, whatever the deload session logged', check(acrossDeload).signals.rpe.fired === false);
  ok('control: the same three sessions without the deload flag are one', check(acrossDeload.map((s) => JSON.parse(JSON.stringify(s).replace(',"deload":true', '')))).signals.rpe.fired === true);
  const del = STALLS.map((s) => Object.assign({}, s, { deleted: true }));
  ok('deleted and unfinished sessions are not evidence', check(del).fired === 0 && check(STALLS.map((s) => Object.assign({}, s, { finishedAt: 0 }))).fired === 0);
}

console.log('\n5. the score');
{
  const r = check([].concat(STALLS, HARDER, VOLUME), { readyByDay: LOW });
  ok('15 per stalled lift (max 30) + 15 per harder lift + 10 per muscle over + 10 per rough day = 75 here', r.score === 30 + 15 + 10 + 20, String(r.score));
  ok('one stalled lift scores 15 without firing', check(D3.map((d) => one(d, 'bb_row', 135, 8, 8))).score === 15);
  ok('the caps add up to 100', Object.keys(F.POINTS).reduce((a, k) => a + F.POINTS[k][1], 0) === 100);
  const lots = { '2026-11-23': LOW['2026-11-25'], '2026-11-24': LOW['2026-11-25'], '2026-11-25': LOW['2026-11-25'], '2026-11-26': LOW['2026-11-25'] };
  ok('each part is capped (four rough days still score 20)', check([], { readyByDay: lots }).score === 20);
}

console.log('\n6. it only suggests, and it knows when to stay quiet');
{
  const hist = VOLUME, o = { readyByDay: LOW };
  ok('control: this history suggests a deload', check(hist, o).suggestDeload === true && check(hist, o).blocked === null);
  const snooze = (d) => check(hist, Object.assign({ dismissedOn: d }, o));
  ok('"Not now" hides it for 7 days', snooze('2026-11-29').blocked === 'snoozed' && snooze('2026-11-23').suggestDeload === false && snooze('2026-11-23').blocked === 'snoozed');
  ok('and it comes back on day 8, evidence unchanged', snooze('2026-11-22').suggestDeload === true && snooze('2026-11-22').blocked === null);
  ok('a dismissal dated in the future or junk is ignored', snooze('2026-12-25').suggestDeload === true && snooze('soon').suggestDeload === true);
  const during = check(hist, Object.assign({ deloadWeeks: [{ start: '2026-11-27', days: 7 }] }, o));
  ok('while a deload week runs it does not suggest another', during.blocked === 'deload' && during.suggestDeload === false && during.fired === 2);
  const cool = (start) => check(hist, Object.assign({ deloadWeeks: [{ start, days: 7 }] }, o));
  ok('nor for 14 days after one ends', cool('2026-11-10').blocked === 'cooldown' && cool('2026-11-10').suggestDeload === false);
  ok('after that it may suggest again', cool('2026-11-09').blocked === null && cool('2026-11-09').suggestDeload === true);
  const before = JSON.stringify([hist, o]);
  check(freeze(JSON.parse(JSON.stringify(hist))), freeze(JSON.parse(JSON.stringify(o))));
  ok('the check changes nothing it is given (frozen input, no throw)', JSON.stringify([hist, o]) === before);
}

console.log('\n7. the deload weight is the coach\'s own per-lift deload weight');
{
  const rows = [];
  const PL = [undefined, { bar: 35, plates: [25, 10, 5] }, { bar: 45, plates: [45, 25] }];
  [['bb_bench', [45, 50, 95, 135, 185, 225, 315]], ['db_bench', [20, 45, 70, 95]], ['cable_lateral', [5, 12.5, 20, 27.5]], ['leg_press', [90, 270, 450]],
    ['deadlift', [135, 315, 405]], ['pullup', [0, 25, 45]], ['hammer', [30, 42.5]]].forEach(([id, weights]) => weights.forEach((w) => PL.forEach((pl) => {
    const hist = D3.map((d) => one(d, id, w, 5, 8));
    const coach = C.stallFor(id, hist, pl);
    const mine = F.deloadTarget(id, { reps: 5 }, hist, { coach: C, plates: pl });
    rows.push([id, w, coach ? coach.deloadWeight : 'no-stall', mine ? mine.weight : null]);
  })));
  const diff = rows.filter((r) => r[2] !== r[3]);
  ok(rows.length + ' lift / weight / plate-set cases match NBDCoach.stallFor().deloadWeight', diff.length === 0 && rows.length === 78, JSON.stringify(diff.slice(0, 5)));
  ok('the table is not all nulls (it would pass for the wrong reason)', rows.filter((r) => r[3] != null).length > 50 && rows.some((r) => r[3] == null));
  const t = F.deloadTarget('bb_bench', { reps: 6 }, D3.map((d) => one(d, 'bb_bench', 185, 5, 8)), { coach: C });
  ok('185 -> 165: 10% under, rounded down to loadable plates, reps kept', t.weight === 165 && t.reps === 6 && t.from === 185 && /Deload week: 165 lb \(10% under your last 185\)/.test(t.note), JSON.stringify(t));
  ok('a lift with no history has nothing to lower', F.deloadTarget('bb_bench', { reps: 5 }, [], { coach: C }) === null);
  ok('a bodyweight lift has no weight to lower', F.deloadTarget('pullup', { reps: 8 }, D3.map((d) => one(d, 'pullup', 0, 8, 8)), { coach: C }) === null);
  ok('an unknown lift is left alone', F.deloadTarget('gone_lift', { reps: 8 }, D3.map((d) => one(d, 'gone_lift', 100, 8, 8)), { coach: C }) === null);
  const twice = D3.map((d) => one(d, 'bb_bench', 185, 5, 8)).concat([one('2026-11-20', 'bb_bench', 165, 5, 6, { deload: true })]);
  ok('a second session in the same week is NOT 10% off the deload (still 165)', F.deloadTarget('bb_bench', { reps: 5 }, twice, { coach: C }).weight === 165);
  const unflagged = D3.map((d) => one(d, 'bb_bench', 185, 5, 8)).concat([one('2026-11-20', 'bb_bench', 165, 5, 6)]);
  ok('control: without the deload flag the base would move (145)', F.deloadTarget('bb_bench', { reps: 5 }, unflagged, { coach: C }).weight === 145);
}

console.log('\n8. applying it to today\'s workout, and taking it back');
{
  const hist = [sess('2026-11-20', [['bb_bench', [[185, 5, 8], [185, 5, 8], [185, 5, 8], [185, 5, 8]]], ['incline_db', [[60, 10, 8], [60, 9, 8], [50, 12, 8]]], ['pullup', [[0, 8, 8], [0, 8, 8], [0, 7, 9]]]])];
  const row = (w, x) => Object.assign({ reps: '', weight: w, rpe: '', done: false }, x || {});
  const live = [
    { exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], target: { weight: 185, reps: 6, note: 'Beat last time', stall: { label: 'x' } },
      sets: C.warmupSets('bb_bench', 185).map((r) => row(r.weight, { warm: true, plan: r.reps })).concat([row(185), row(185), row(185), row(185)]) },
    { exId: 'incline_db', name: 'Incline Dumbbell Press', slot: 1, repRange: [8, 12], target: { weight: 60, reps: 11, note: 'n' }, sets: [row(60), row(60), row(50)] },
    { exId: 'pullup', name: 'Pull-Ups', slot: 2, repRange: [6, 10], target: { weight: null, reps: 9, note: 'n' }, sets: [row(''), row(''), row('')] },
    { exId: 'cable_fly', name: 'Cable Fly', slot: 5, repRange: [12, 15], target: { weight: null, reps: 12, note: 'New' }, sets: [row(''), row('')] },
    { exId: 'bb_row', name: 'Barbell Row', slot: 3, repRange: [8, 12], target: { weight: 135, reps: 8, note: 'n' }, sets: [Object.assign(row(135), { done: true, reps: 8 }), row(135), row(135)] },
  ];
  const snap = JSON.stringify(live);
  const r = F.applyDeload(freeze(JSON.parse(snap)), freeze(JSON.parse(JSON.stringify(hist))), { coach: C });
  const [bench, incl, pull, fly, rowx] = r.exercises;
  const work = (x) => x.sets.filter((s) => !s.warm);
  ok('bench: every working set at 165, one set shorter (4 -> 3)', work(bench).length === 3 && work(bench).every((s) => s.weight === 165), JSON.stringify(work(bench)));
  ok('bench: warm-ups re-made for 165', same(bench.sets.filter((s) => s.warm).map((s) => [s.weight, s.plan]), C.warmupSets('bb_bench', 165).map((w) => [w.weight, w.reps])) && bench.sets.filter((s) => s.warm).length > 0);
  ok('bench: the target says so, keeps its reps and carries the deload flag Finish already saves', bench.target.weight === 165 && bench.target.reps === 6 && /Deload week/.test(bench.target.note) && bench.deload === true && !bench.target.stall);
  ok('incline: 60 -> 55 (dumbbell step), and the lighter back-off set is not raised', same(work(incl).map((s) => s.weight), [55, 55]) && incl.target.weight === 55, JSON.stringify(work(incl)));
  const backoff = F.applyDeload([{ exId: 'incline_db', target: { weight: 60, reps: 11 }, sets: [row(60), row(40)] }], hist, { coach: C }).exercises[0];
  ok('a back-off set already under the deload weight stays where it is', same(backoff.sets.map((s) => s.weight), [55, 40]));
  ok('pull-ups: no weight to lower, one set off, and NOT flagged as a deload', work(pull).length === 2 && pull.deload === undefined && pull.deloadWeek.lowered === false && pull.target.reps === 9);
  ok('a new lift with 2 sets is left exactly as it was', fly === r.exercises[3] && same(fly, live[3]) && fly.deloadWeek === undefined);
  ok('a lift with a set already logged is not touched', same(rowx, live[4]));
  ok('it reports what it did', r.lowered === 2 && r.trimmed === 3 && r.changed === true, JSON.stringify([r.lowered, r.trimmed]));
  ok('the workout it was given is unchanged (frozen input, no throw)', JSON.stringify(live) === snap);
  ok('applying it twice changes nothing more', same(F.applyDeload(r.exercises, hist, { coach: C }).exercises, r.exercises) && F.applyDeload(r.exercises, hist, { coach: C }).changed === false);
  ok('undo puts every lift back exactly', same(F.undoDeload(r.exercises), live));
  const started = r.exercises.map((x, i) => (i === 0 ? Object.assign({}, x, { sets: x.sets.map((s, j) => (j === x.sets.length - 1 ? Object.assign({}, s, { done: true, reps: 6 }) : s)) }) : x));
  const undone = F.undoDeload(started);
  ok('undo leaves a lift alone once a set is logged at the deload weight', undone[0].deload === true && undone[0].target.weight === 165 && same(undone[1], live[1]));
  const trimmedAlready = [{ exId: 'pullup', target: { weight: null, reps: 9 }, ready: { trimmed: true, setsWas: 4 }, sets: [row(''), row(''), row('')] }];
  ok('a set the rough-day check-in already took off is not taken off twice', F.applyDeload(trimmedAlready, hist, { coach: C }).changed === false);
  ok('nothing to do is reported as no change', F.applyDeload([live[3]], hist, { coach: C }).changed === false && F.applyDeload(null, hist, { coach: C }).exercises.length === 0);
  ok('high-rep targets are never capped: a 30-rep target stays 30', F.applyDeload([{ exId: 'incline_db', target: { weight: 60, reps: 30 }, sets: [row(60), row(60), row(60), row(60), row(60), row(60)] }], hist, { coach: C }).exercises[0].target.reps === 30);
}

console.log('\n9. the week ends on its own');
{
  const wk = F.startDeload([], '2026-11-29');
  ok('starting records today and 7 days', same(wk, [{ start: '2026-11-29', days: 7 }]) && F.DELOAD.days === 7);
  const T = [['2026-11-29', true, 1, 6], ['2026-12-02', true, 4, 3], ['2026-12-05', true, 7, 0], ['2026-12-06', false, 0, 0], ['2026-12-25', false, 0, 0], ['2026-11-28', false, 0, 0]];
  ok('day 1..7 are the deload week, day 8 is not', T.every(([d, active, day, left]) => { const s = F.deloadStatus(wk, d); return s.active === active && s.day === day && s.daysLeft === left; }), JSON.stringify(T.map(([d]) => F.deloadStatus(wk, d))));
  ok('once over, it reports the last deload day', F.deloadStatus(wk, '2026-12-06').lastEnded === '2026-12-05' && F.deloadStatus(wk, '2026-11-30').lastEnded === null);
  ok('starting again while one runs changes nothing', same(F.startDeload(wk, '2026-12-01'), wk));
  const ended = F.endDeload(wk, '2026-12-01');
  ok('ending it early stops it that day', same(ended, [{ start: '2026-11-29', days: 7, endedOn: '2026-12-01' }]) && F.deloadStatus(ended, '2026-12-01').active === false && F.deloadStatus(ended, '2026-12-01').lastEnded === '2026-12-01');
  ok('ending when none runs changes nothing', same(F.endDeload(ended, '2026-12-03'), ended) && same(F.endDeload([], '2026-12-03'), []));
  ok('a new week can start after one ended', F.deloadStatus(F.startDeload(ended, '2026-12-20'), '2026-12-21').active === true && F.startDeload(ended, '2026-12-20').length === 2);
  const junk = [null, 7, { start: 'x' }, { start: '2026-02-30' }, { start: '2026-11-01', days: 99 }, { start: '2026-10-01', days: 3, endedOn: '2026-12-01' }, { start: '2026-11-01', days: 5 }];
  ok('junk is dropped; a silly length falls back to 7; an end date outside the week is ignored; one week per start day', same(F.normDeloadWeeks(junk), [{ start: '2026-10-01', days: 3 }, { start: '2026-11-01', days: 5 }]), JSON.stringify(F.normDeloadWeeks(junk)));
  ok('a length that is missing, zero or absurd becomes 7 days', same(F.normDeloadWeeks([{ start: '2026-09-01', days: 99 }, { start: '2026-09-10', days: 0 }, { start: '2026-09-20' }, { start: '2026-09-25', days: 14 }]).map((w) => w.days), [7, 7, 7, 14]));
  ok('at most 12 weeks are kept, the newest', F.normDeloadWeeks(Array.from({ length: 20 }, (_, i) => ({ start: '2025-' + String(1 + (i % 12)).padStart(2, '0') + '-' + String(1 + Math.floor(i / 12)).padStart(2, '0'), days: 7 }))).length === 12);
  ok('bad input never throws', F.deloadStatus(null, TODAY).active === false && F.deloadStatus(wk, 'nope').active === false && same(F.startDeload('x', 'nope'), []));
}

console.log('\n10. back to full weight after the week');
{
  const full = D3.map((d) => sess(d, [['bb_bench', [[185, 5, 8], [185, 5, 8], [185, 5, 8]]]]));
  const weeks = [{ start: '2026-11-14', days: 7 }];
  const easy = sess('2026-11-15', [['bb_bench', [[165, 5, 6], [165, 5, 6]], { deload: true }], ['bb_curl', [[60, 10, 7]]]]);
  const all = full.concat([easy]);
  const plain = C.targetFor('bb_bench', [5, 8], all);
  const mine = F.targetAfterDeload('bb_bench', [5, 8], all, { coach: C, deloadWeeks: weeks });
  ok('control: the coach alone would build the next target from the easy session (165)', plain.weight === 165);
  ok('after the week the target comes from the last full-weight session (185 x 6)', mine.weight === 185 && mine.reps === 6, JSON.stringify(mine));
  ok('and the stall count has restarted: no stall note', mine.stall === undefined && !!C.stallFor('bb_bench', full));
  ok('control: filtering alone would bring the stall straight back', !!C.targetFor('bb_bench', [5, 8], F.withoutDeloadWeeks(all, weeks)).stall);
  const kept = F.withoutDeloadWeeks(all, weeks);
  ok('only the deload lifts inside the week are left out; the rest of that workout stays', kept[3].exercises.length === 1 && kept[3].exercises[0].exId === 'bb_curl' && kept[3].id === easy.id && easy.exercises.length === 2);
  const lone = full.concat([sess('2026-11-25', [['bb_bench', [[165, 5, 6]], { deload: true }]])]);
  ok('a per-lift deload outside any deload week is untouched (the coach builds back up from it)', F.withoutDeloadWeeks(lone, weeks) .every((s, i) => s === lone[i]) && F.targetAfterDeload('bb_bench', [5, 8], lone, { coach: C, deloadWeeks: weeks }).weight === 165);
  ok('with no deload weeks recorded it is exactly the coach\'s target', same(F.targetAfterDeload('bb_bench', [5, 8], all, { coach: C }), C.targetFor('bb_bench', [5, 8], all)));
}

console.log('\n11. loaded the way a page loads it');
{
  const vm = require('vm'), fs = require('fs');
  const win = {};
  const ctx = vm.createContext({ window: win });
  ['workout-coach-logic.js', 'coach-fatigue-logic.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f }));
  const W = win.NBDCoachFatigue, hist = [].concat(STALLS, HARDER);
  ok('it attaches window.NBDCoachFatigue and finds the coach on window by itself', !!W && !!win.NBDCoach && W.fatigueCheck(hist, TODAY).suggestDeload === true);
  ok('and gives the same answer as the module these tests drive', same(W.fatigueCheck(hist, TODAY, { readyByDay: LOW }), check(hist, { readyByDay: LOW })) && same(Object.keys(W), Object.keys(F)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
