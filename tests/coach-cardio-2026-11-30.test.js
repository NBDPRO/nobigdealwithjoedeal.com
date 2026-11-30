/**
 * tests/coach-cardio-2026-11-30.test.js
 *
 * Cardio, timed work and bodyweight volume for the Workout Coach (docs/pro/daily-success/js/coach-cardio-logic.js, coach-4).
 *   1. normEntry: table of good and bad entries (time boxes, distance, kinds that take no distance, limits)
 *   2. cardioSession: the stored shape, and that the coach's own strength math never sees it (targets, PRs, volume, variety,
 *      the rotation's next day)
 *   3. it counts where workouts count: weekly-targets countWorkouts, the heatmap, the streak
 *   4. cardioLine / cardioWeek text and totals
 *   5. bodyWeightOn / bodyVolume / bodyNote: known and unknown body weight, added and assisted weight, high reps uncapped
 *
 * Run: node tests/coach-cardio-2026-11-30.test.js
 */
'use strict';

const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const C = require(path.join(DIR, 'workout-coach-logic.js'));
const K = require(path.join(DIR, 'coach-cardio-logic.js'));
const WT = require(path.join(DIR, 'weekly-targets-logic.js'));
const HM = require(path.join(DIR, 'heatmap-logic.js'));
const ST = require(path.join(DIR, 'streaks-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const NOW = new Date(2026, 10, 30, 18, 0, 0).getTime();
const o = { coach: C };
const lift = (id, date, split, exs) => ({ id, date, split, startedAt: NOW - 3600000, finishedAt: NOW, mt: NOW,
  exercises: exs.map(([exId, sets], i) => ({ exId, name: (C.BY_ID[exId] || {}).name || exId, slot: i, repRange: [6, 10],
    sets: sets.map(([weight, reps]) => ({ weight, reps, rpe: '', done: true })) })) });

console.log('\n1. normEntry');
{
  const T = [
    [{ kind: 'run', min: '30', dist: '3.1' }, true, 1800, 3.1],
    [{ kind: 'run', min: '30', sec: '15' }, true, 1815, ''],
    [{ kind: 'plank', sec: '90' }, true, 90, ''],
    [{ kind: 'plank', min: '1', sec: '30' }, true, 90, ''],
    [{ kind: 'bike', min: '45.5', dist: '12', unit: 'km' }, true, 2730, 12],
    [{ kind: 'walk', min: ' 20 ', dist: '.75' }, true, 1200, 0.75],
    [{ kind: 'jog', min: '30' }, false],
    [{ kind: 'run' }, false],
    [{ kind: 'run', min: '0' }, false],
    [{ kind: 'run', min: '-5' }, false],
    [{ kind: 'run', min: '20abc' }, false],
    [{ kind: 'run', sec: '1.5' }, false],
    [{ kind: 'run', min: '601' }, false],
    [{ kind: 'run', min: '30', dist: 'far' }, false],
    [{ kind: 'run', min: '30', dist: '0' }, false],
    [{ kind: 'run', min: '30', dist: '301' }, false],
    [{ kind: 'plank', sec: '60', dist: '1' }, false],
    [null, false],
  ];
  T.forEach(([e, good, sec, dist]) => {
    const r = K.normEntry(e);
    if (good) ok('ok: ' + JSON.stringify(e), r.ok && r.sec === sec && r.dist === dist && !r.error, JSON.stringify(r));
    else ok('refused with a reason: ' + JSON.stringify(e), r.ok === false && typeof r.error === 'string' && r.error.length > 5, JSON.stringify(r));
  });
  ok('unit defaults to mi, km kept', K.normEntry({ kind: 'run', min: 1 }).unit === 'mi' && K.normEntry({ kind: 'run', min: 1, unit: 'km' }).unit === 'km');
  ok('note cleaned and capped', K.normEntry({ kind: 'run', min: 1, note: ' easy \n\n pace ' + 'x'.repeat(400) }).note.length === K.LIMITS.note
    && K.normEntry({ kind: 'run', min: 1, note: ' easy \n\n pace ' }).note === 'easy pace');
}

console.log('\n2. cardioSession, and the strength math never sees it');
{
  const e = K.normEntry({ kind: 'run', min: '30', dist: '3.1', note: 'river loop' });
  const s = K.cardioSession(e, { id: 'c1', date: '2026-11-30', now: NOW });
  ok('shape', s && s.split === 'cardio' && s.finishedAt === NOW && s.mt === NOW && s.startedAt === NOW - 1800000 && s.notes === 'river loop'
    && s.exercises.length === 1 && s.exercises[0].exId === 'cardio_run' && s.exercises[0].cardio === true
    && JSON.stringify(s.exercises[0].sets[0]) === JSON.stringify({ reps: 0, weight: '', rpe: '', done: true, sec: 1800, dist: 3.1, unit: 'mi' }), JSON.stringify(s));
  ok('no inLog field: never copied into a day page Exercise Log', !('inLog' in s));
  ok('raw entry accepted too', !!K.cardioSession({ kind: 'plank', sec: 60 }, { id: 'c2', date: '2026-11-30', now: NOW }));
  ok('a bad entry, no id, a bad date or no clock -> null', K.cardioSession({ kind: 'run' }, { id: 'x', date: '2026-11-30', now: NOW }) === null
    && K.cardioSession(e, { date: '2026-11-30', now: NOW }) === null && K.cardioSession(e, { id: 'x', date: '11/30', now: NOW }) === null
    && K.cardioSession(e, { id: 'x', date: '2026-11-30' }) === null);
  const push = lift('w1', '2026-11-28', 'push', [['bb_bench', [[185, 6], [185, 5]]]]);
  const all = [s, push];
  ok('no working sets: no lift history', C.historyOf('cardio_run', all).length === 0 && C.lastTime('cardio_run', all) == null);
  ok('volume 0 sets, 0 lb', C.volume(s).sets === 0 && C.volume(s).lbs === 0);
  ok('no PRs', C.detectPRs(s, [push]).length === 0);
  ok('variety unchanged', JSON.stringify(C.variety(all, '2026-11-30', 28)) === JSON.stringify(C.variety([push], '2026-11-30', 28)));
  ok('rotation next day unchanged (push -> pull)', C.nextSplit(all, 'ppl') === 'pull' && C.nextSplit([push], 'ppl') === 'pull');
  ok('a lift target unchanged', JSON.stringify(C.targetFor('bb_bench', [6, 10], all, {})) === JSON.stringify(C.targetFor('bb_bench', [6, 10], [push], {})));
  ok('isCardio', K.isCardio(s) && !K.isCardio(push) && !K.isCardio(null));
}

console.log('\n3. it counts where workouts count');
{
  const s = K.cardioSession({ kind: 'bike', min: 40 }, { id: 'c1', date: '2026-11-30', now: NOW });
  ok('weekly count', WT.countWorkouts([s], '2026-11-24', '2026-11-30') === 1);
  const h = HM.heatmap([s], '2026-11-30', { coach: C, weeks: 2 });
  const cell = h.weeks.flat().find((c) => c && c.date === '2026-11-30');
  ok('heatmap: a workout that day, shaded', h.workouts === 1 && cell && cell.workouts === 1 && cell.level >= 1, JSON.stringify(cell));
  const r = ST.workoutStreak([s], '2026-11-30', 1);
  ok('streak sees it', r && r.thisWeek === 1 && r.count === 1, JSON.stringify(r));
  ok('a deleted cardio session is not on the heatmap', HM.heatmap([Object.assign({}, s, { deleted: true })], '2026-11-30', { coach: C, weeks: 2 }).workouts === 0);
}

console.log('\n4. cardioLine / cardioWeek');
{
  const L = (e) => K.cardioLine(K.cardioSession(e, { id: 'x', date: '2026-11-30', now: NOW }));
  ok('run with distance', L({ kind: 'run', min: 30, dist: 3.1 }) === 'Run · 30 min · 3.1 mi', L({ kind: 'run', min: 30, dist: 3.1 }));
  ok('long ride in km', L({ kind: 'bike', min: 95, dist: 40, unit: 'km' }) === 'Bike · 1 h 35 min · 40 km', L({ kind: 'bike', min: 95, dist: 40, unit: 'km' }));
  ok('exactly an hour', L({ kind: 'walk', min: 60 }) === 'Walk · 1 h');
  ok('plank as m:ss', L({ kind: 'plank', sec: 90 }) === 'Plank · 1:30');
  ok('short work as m:ss', L({ kind: 'intervals', min: 8, sec: 5 }) === 'Intervals · 8:05');
  ok('not cardio -> empty', K.cardioLine(lift('w', '2026-11-30', 'push', [['bb_bench', [[100, 5]]]])) === '');
  const list = [
    K.cardioSession({ kind: 'run', min: 30 }, { id: 'a', date: '2026-11-25', now: NOW }),
    K.cardioSession({ kind: 'plank', sec: 60 }, { id: 'b', date: '2026-11-30', now: NOW }),
    K.cardioSession({ kind: 'run', min: 30 }, { id: 'c', date: '2026-11-20', now: NOW }),
    Object.assign(K.cardioSession({ kind: 'run', min: 30 }, { id: 'd', date: '2026-11-26', now: NOW }), { deleted: true }),
    lift('w', '2026-11-27', 'push', [['bb_bench', [[100, 5]]]]),
  ];
  ok('cardioWeek counts in range, skips deleted and lifting', JSON.stringify(K.cardioWeek(list, '2026-11-24', '2026-11-30')) === JSON.stringify({ count: 2, sec: 1860 }));
}

console.log('\n5. bodyweight volume');
{
  const series = [{ dk: '2026-10-01', lbs: 190 }, { dk: '2026-11-20', lbs: 184.24 }, { dk: '2026-11-28', lbs: 182 }, { dk: '2026-12-02', lbs: 181 }, { dk: '2026-11-29', lbs: 9 }];
  ok('latest weigh-in on or before the day', JSON.stringify(K.bodyWeightOn(series, '2026-11-30')) === JSON.stringify({ lbs: 182, dk: '2026-11-28' }));
  ok('a typo weight is ignored', K.bodyWeightOn([{ dk: '2026-11-29', lbs: 9 }], '2026-11-30') === null);
  ok('too old -> null', K.bodyWeightOn([{ dk: '2026-10-01', lbs: 190 }], '2026-11-30') === null);
  ok('maxDays widens it', K.bodyWeightOn([{ dk: '2026-10-01', lbs: 190 }], '2026-11-30', 90).lbs === 190);
  ok('bad day -> null', K.bodyWeightOn(series, 'today') === null);

  const s = lift('w', '2026-11-30', 'pull', [['pullup', [[0, 10], ['', 8], [25, 6]]], ['bb_row', [[135, 10]]], ['hanging_raise', [['', 40]]]]);
  const bw = { lbs: 182, dk: '2026-11-28' };
  const v = K.bodyVolume(s, bw, o);
  // pull-ups (182x10 + 182x8 + 207x6) + row 1350 + leg raise 182x40 (high reps kept as they are)
  ok('known: body weight added to each bodyweight set', v.lbs === 1820 + 1456 + 1242 + 1350 + 7280 && v.bwSets === 4 && v.sets === 5, JSON.stringify(v));
  const u = K.bodyVolume(s, null, o);
  ok('unknown: same as the coach counts (added weight only)', u.lbs === C.volume(s).lbs && u.bwSets === 4 && u.bw === null, JSON.stringify(u));
  const a = K.bodyVolume(lift('w', '2026-11-30', 'pull', [['chinup', [[-40, 8]]]]), bw, o);
  ok('assisted (negative weight) takes the help off', a.lbs === (182 - 40) * 8, JSON.stringify(a));
  const n = K.bodyVolume(lift('w', '2026-11-30', 'push', [['bb_bench', [[185, 5]]]]), bw, o);
  ok('no bodyweight lift: nothing to say', n.bwSets === 0 && n.lbs === 925 && K.bodyNote(n) === '');
  ok('note when known', K.bodyNote(v) === 'Bodyweight lifts counted at 182 lb (weigh-in Nov 28).', K.bodyNote(v));
  ok('note when unknown', K.bodyNote(u) === 'Bodyweight lifts are not in the lb total: no weigh-in in the last 30 days.', K.bodyNote(u));
  ok('a cardio session scores nothing', K.bodyVolume(K.cardioSession({ kind: 'run', min: 5 }, { id: 'x', date: '2026-11-30', now: NOW }), bw, o).sets === 0);
  ok('inputs not mutated', JSON.stringify(s) === JSON.stringify(lift('w', '2026-11-30', 'pull', [['pullup', [[0, 10], ['', 8], [25, 6]]], ['bb_row', [[135, 10]]], ['hanging_raise', [['', 40]]]])));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
