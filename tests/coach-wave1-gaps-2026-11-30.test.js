/**
 * tests/coach-wave1-gaps-2026-11-30.test.js
 *
 * The four Workout Coach gaps closed on 2026-11-30:
 *   1. stall detection also counts extra work at the working weight, and a longer flat run suggests a deeper deload
 *   2. weekly hard sets leave out sets logged under RPE 6 (no RPE logged still counts)
 *   3. an RPE-based load suggestion beside the double-progression target (never saved on the target)
 *   4. the contract with the NBD OS Coach: the Workout Coach's three-field training cut travels through the Daily
 *      Success snapshot to two OS Coach personal rules, and the CRM's job count comes back as a "big day" line
 * Every check has a control that flips it, so it can fail.
 *
 * Run: node tests/coach-wave1-gaps-2026-11-30.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const OS = path.join(__dirname, '..', 'docs', 'pro', 'js', 'os');
const C = require(path.join(DS, 'workout-coach-logic.js'));
const R = require(path.join(DS, 'review-logic.js'));
const HL = require(path.join(OS, 'home-logic.js'));
const CL = require(path.join(OS, 'coach-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = (v) => JSON.stringify(v);

let _n = 0;
function sess(date, exId, sets) {
  return {
    id: 's' + (++_n), date, split: 'push', startedAt: 1, finishedAt: ++_n,
    exercises: [{ exId, name: (C.BY_ID[exId] || {}).name || exId, slot: 0,
      sets: sets.map(([weight, reps, rpe, warm]) => Object.assign({ weight, reps, rpe, done: true }, warm ? { warm: true } : {})) }],
  };
}
const bench = (date, sets) => sess(date, 'bb_bench', sets);

console.log('\n1. stall detection: extra work counts, a longer flat run goes deeper');
{
  const one = [[185, 5, 8]];
  const flat = [bench('2026-10-01', one), bench('2026-10-04', one), bench('2026-10-07', one)];
  ok('control: three identical single sets is a stall', !!C.stallFor('bb_bench', flat));

  const moreSets = [bench('2026-10-01', one), bench('2026-10-04', one), bench('2026-10-07', [[185, 5, 8], [185, 5, 8]])];
  ok('the same best set but a second set at 185 is progress, not a stall', C.stallFor('bb_bench', moreSets) === null);
  const fewer = [bench('2026-10-01', [[185, 5, 8], [185, 5, 8]]), bench('2026-10-04', one), bench('2026-10-07', one)];
  ok('control: the same two sets going BACKWARDS to one is still a stall', !!C.stallFor('bb_bench', fewer));

  const lighter = [bench('2026-10-01', one), bench('2026-10-04', one), bench('2026-10-07', [[135, 12, 8], [135, 12, 8]])];
  ok('a lighter, higher-rep session is not progress (volume is counted at the working weight)', !!C.stallFor('bb_bench', lighter));

  const s3 = C.stallFor('bb_bench', flat);
  ok('three flat sessions: run 3, the usual 10%', s3.run === 3 && s3.depth === 10, J(s3));
  const four = [bench('2026-09-28', one)].concat(flat);
  const s4 = C.stallFor('bb_bench', four);
  ok('four flat sessions: run 4, 15%, and a lighter deload weight than the 10% one', s4.run === 4 && s4.depth === 15 && s4.deloadWeight < s3.deloadWeight, J(s4));
  const five = [bench('2026-09-25', one)].concat(four);
  const s5 = C.stallFor('bb_bench', five);
  ok('five flat sessions: 20%, lighter again', s5.run === 5 && s5.depth === 20 && s5.deloadWeight < s4.deloadWeight, J(s5));
  const climbed = [bench('2026-09-20', [[175, 5, 8]])].concat(four);
  ok('only the flat stretch counts: an older, lighter session does not extend the run', C.stallFor('bb_bench', climbed).run === 4);
  const withDeload = four.concat([Object.assign(bench('2026-10-10', [[165, 8, 7]]), {})]);
  withDeload[withDeload.length - 1].exercises[0].deload = true;
  ok('a saved deload still resets it (the run does not carry across)', C.stallFor('bb_bench', withDeload) === null);
}

console.log('\n2. weekly hard sets leave out the easy ones');
{
  const TODAY = '2026-11-30';
  const mk = (rpe) => sess('2026-11-28', 'bb_bench', [[135, 10, rpe], [135, 10, rpe], [135, 10, rpe], [135, 10, rpe], [135, 10, rpe], [135, 10, rpe]]);
  const b = (rpe) => C.balance([mk(rpe)], TODAY).total;
  ok('control: six sets at RPE 8 are six hard sets', b(8) === 6);
  ok('six sets at RPE 5 are junk: none count', b(5) === 0);
  ok('RPE 6 is the line: it counts', b(6) === 6);
  ok('no RPE logged counts (we do not guess it was easy)', b('') === 6);
  const mixed = sess('2026-11-28', 'bb_bench', [[135, 10, 8], [135, 10, 5], [135, 10, 8], [135, 10, ''], [135, 10, 4], [135, 10, 7]]);
  ok('a mixed session counts only the hard ones', C.balance([mixed], TODAY).total === 4, J(C.balance([mixed], TODAY).total));
  const vm = C.volumeMap([mk(5)], TODAY);
  ok('the weekly volume map follows the same rule', vm.nowTotal === 0, J(vm.nowTotal));
}

console.log('\n3. RPE-to-load, beside the target and never on it');
{
  const R610 = [6, 10];
  const last = [bench('2026-11-20', [[185, 5, 8]])];
  const r = C.rpeLoadFor('bb_bench', R610, last);
  ok('185 x 5 at RPE 8 sizes a load for the bottom of the range at RPE 8', !!r && r.weight > 0 && r.weight <= 185 && r.reps === 6 && r.goalRpe === 8 && r.confidence === 'ok', J(r));
  const easier = C.rpeLoadFor('bb_bench', R610, [bench('2026-11-20', [[185, 5, 6]])]);
  ok('control: the same set at RPE 6 (easier) sizes a HEAVIER load', easier.weight > r.weight, J([r.weight, easier.weight]));
  const hard = C.rpeLoadFor('bb_bench', R610, [bench('2026-11-20', [[185, 5, 10]])]);
  ok('a true max set sizes a lighter load than the RPE 8 one', hard.weight < r.weight, J([hard.weight, r.weight]));

  const big = C.rpeLoadFor('bb_bench', R610, [bench('2026-11-20', [[185, 10, 6]])]);
  ok('a big jump is capped at two increments (185 → at most 195) and says so', big.weight <= 195 && big.confidence === 'capped' && /capped/.test(big.note), J(big));

  const dumb = C.rpeLoadFor('db_bench', [8, 12], [sess('2026-11-20', 'db_bench', [[25, 10, 8]])]);
  ok('one 5 lb jump on 25 lb dumbbells is over 5%: add a rep, keep the weight', dumb.weight === 25 && dumb.reps === 11, J(dumb));

  const many = C.rpeLoadFor('bb_bench', R610, [bench('2026-11-20', [[95, 15, 8]])]);
  ok('a 15-rep top set is too far to size from: one increment, flagged low confidence', many.confidence === 'low' && many.weight === 100, J(many));

  ok('no RPE logged: no suggestion', C.rpeLoadFor('bb_bench', R610, [bench('2026-11-20', [[185, 5, '']])]) === null);
  ok('no history: no suggestion', C.rpeLoadFor('bb_bench', R610, []) === null);
  ok('bodyweight lift: no load to suggest', C.rpeLoadFor('pullup', R610, [sess('2026-11-20', 'pullup', [[0, 8, 8]])]) === null);

  const tgt = C.targetFor('bb_bench', R610, last);
  ok('targetFor is unchanged: the RPE read is NOT stored on the saved target', !('rpeLoad' in tgt) && !('rpeAlt' in tgt), J(Object.keys(tgt)));
  const alt = C.rpeAlt(tgt, 'bb_bench', R610, last);
  ok('rpeAlt returns the read when it differs from the target', !!alt && (alt.weight !== tgt.weight || alt.reps !== tgt.reps), J(alt));
  ok('control: rpeAlt is null when the read matches the target exactly', C.rpeAlt({ weight: r.weight, reps: r.reps }, 'bb_bench', R610, last) === null);
}

console.log('\n4a. the training cut that leaves the Workout Coach');
{
  const TODAY = '2026-11-30';
  const rough = { sleep: 1, sore: 1, energy: 1 }, fine = { sleep: 3, sore: 3, energy: 3 }, steady = { sleep: 2, sore: 2, energy: 2 };
  const recent = [bench('2026-11-27', [[185, 5, 8]]), bench('2026-11-20', [[185, 5, 8]])];
  const sig = C.trainingSignal(recent, rough, TODAY);
  ok('rough check-in, one workout in 7 days, last one 3 days ago', sig.level === 'low' && sig.week === 1 && sig.idle === 3 && sig.dk === TODAY, J(sig));
  ok('a good check-in reads good, a middling one ok', C.trainingSignal(recent, fine, TODAY).level === 'good' && C.trainingSignal(recent, steady, TODAY).level === 'ok');
  ok('control: a half-answered check-in says nothing (level null)', C.trainingSignal(recent, { sleep: 1, sore: 1 }, TODAY).level === null && C.trainingSignal(recent, undefined, TODAY).level === null);
  const none = C.trainingSignal([], rough, TODAY);
  ok('no workouts at all: week 0 and idle null (never "0 days")', none.week === 0 && none.idle === null, J(none));
  const future = C.trainingSignal([bench('2026-12-05', [[185, 5, 8]])].concat(recent), fine, TODAY);
  ok('a session dated after today is not the last one', future.idle === 3 && future.week === 1, J(future));
  const old = C.trainingSignal([bench('2026-11-10', [[185, 5, 8]])], fine, TODAY);
  ok('20 days ago: out of the week, idle 20', old.week === 0 && old.idle === 20, J(old));
  ok('the cut holds only dk, level, week, idle (no lifts, weights or names)', J(Object.keys(sig).sort()) === J(['dk', 'idle', 'level', 'week']));
}

console.log('\n4b. through the Daily Success snapshot to the home');
{
  const NOW = new Date(2026, 10, 30, 9, 0).getTime();
  const DK = '2026-11-30';
  const train = { dk: DK, level: 'low', week: 0, idle: 6 };
  const doc = R.snapshotDoc({ floors: [{ id: 'a', label: 'Move' }], byDayToday: new Set(['a']), todayDk: DK, streak: { count: 2, warned: false, broken: false }, week: null, train }, NOW);
  ok('snapshotDoc carries a whole train cut', J(doc.train) === J(train), J(doc.train));
  ok('...and a changed train changes the signature (so the new value is re-published)', R.snapshotDoc({ floors: [], todayDk: DK, train: Object.assign({}, train, { level: 'ok' }) }, NOW).sig !== R.snapshotDoc({ floors: [], todayDk: DK, train }, NOW).sig);
  const bad = [{ dk: DK, level: 'meh', week: 0, idle: 1 }, { dk: DK, level: 'low', week: -1, idle: 1 }, { dk: DK, level: 'low', week: 1.5, idle: 1 }, { dk: 'today', level: 'low', week: 1, idle: 1 }, { dk: DK, level: 'low', week: 1, idle: 400 }, 'low', null];
  ok('anything out of shape is dropped to null', bad.every((t) => R.snapshotDoc({ floors: [], todayDk: DK, train: t }, NOW).train === null));

  const lite = HL.dsLite(doc);
  ok('dsLite passes the cut through when the snapshot has one', J(lite.train) === J(train), J(lite));
  ok('control: dsLite of an older snapshot (no train) keeps its exact old cut, with no train key', !('train' in HL.dsLite(R.snapshotDoc({ floors: [{ id: 'a', label: 'Move' }], byDayToday: new Set(['a']), todayDk: DK, streak: { count: 1, warned: false, broken: false }, week: null }, NOW))));
  const p = HL.dsPersonal(lite, DK, NOW);
  ok('dsPersonal keeps a valid train cut', !!p && J(p.train) === J({ level: 'low', week: 0, idle: 6 }), J(p));
  const stale = HL.dsPersonal(Object.assign({}, lite, { train: Object.assign({}, train, { dk: '2026-11-29' }) }), DK, NOW);
  ok('a train cut from another day is dropped but the Daily Success line still shows', !!stale && !('train' in stale));
  const wrong = HL.dsPersonal(Object.assign({}, lite, { train: { dk: DK, level: 'meh', week: 0, idle: 6 } }), DK, NOW);
  ok('a malformed train cut is dropped, not the whole line', !!wrong && !('train' in wrong));
}

console.log('\n4c. the two OS Coach personal rules');
{
  const NOW = new Date(2026, 10, 30, 9, 0).getTime();
  const ev = (train) => CL.evaluate({ nowMs: NOW, plan: {}, leads: [], ds: { dk: '2026-11-30', met: 1, of: 3, warned: false, broken: false, pct: 50, train }, show: 'both' });
  const ids = (train) => ev(train).map((r) => r.id);
  ok('a rough check-in fires ds-low-recovery, in the personal half', ids({ level: 'low', week: 2, idle: 1 }).indexOf('ds-low-recovery') > -1 && ev({ level: 'low', week: 2, idle: 1 })[0].half === 'personal');
  ok('control: an ok or good check-in fires nothing', ids({ level: 'ok', week: 2, idle: 1 }).length === 0 && ids({ level: 'good', week: 2, idle: 1 }).length === 0);
  ok('control: no check-in (level null) fires nothing', ids({ level: null, week: 2, idle: 1 }).length === 0);
  const idle = ev({ level: null, week: 0, idle: 6 }).filter((r) => r.id === 'ds-idle')[0];
  ok('six days with no workout fires ds-idle, and the 6 comes from its evidence', !!idle && idle.evidence.days === 6 && /No workout in 6 days/.test(idle.text), J(idle));
  ok('its template holds no digits (every number on screen is a counted one)', !/\d/.test(idle.tpl));
  ok('control: four days is not idle yet', ids({ level: null, week: 0, idle: 4 }).indexOf('ds-idle') === -1);
  ok('control: never trained (idle null) says nothing, not "0 days"', ids({ level: null, week: 0, idle: null }).length === 0);
  ok('control: a workout this week silences it even if idle is large', ids({ level: null, week: 1, idle: 6 }).indexOf('ds-idle') === -1);
  ok('no train cut at all: neither rule fires', CL.evaluate({ nowMs: NOW, plan: {}, leads: [], ds: { dk: '2026-11-30', met: 1, of: 3, warned: false, broken: false, pct: 50 }, show: 'both' }).length === 0);
  ok('the business half hides them (show: business)', CL.evaluate({ nowMs: NOW, plan: {}, leads: [], ds: { dk: '2026-11-30', train: { level: 'low', week: 0, idle: 9 } }, show: 'business' }).length === 0);
  const both = ev({ level: 'low', week: 0, idle: 9 });
  ok('with both firing, the recovery rule ranks above the idle one', both.map((r) => r.id).join() === 'ds-low-recovery,ds-idle', both.map((r) => r.id).join());
}

console.log('\n4d. the business day coming back to the Workout Coach');
{
  const NOW = new Date(2026, 10, 30, 9, 0).getTime();
  const raw = (o) => JSON.stringify(Object.assign({ v: 1, uid: 'u1', calls: 2, followUps: 1, jobs: 4, asOf: NOW - 3600000 }, o || {}));
  const b = C.busyFrom(raw(), 'u1', NOW);
  ok('four jobs today is a big day, with a plain line', b.busy === true && b.jobs === 4 && /4 jobs today/.test(b.text), J(b));
  ok('control: two jobs is not', C.busyFrom(raw({ jobs: 2 }), 'u1', NOW).busy === false && C.busyFrom(raw({ jobs: 2 }), 'u1', NOW).text === '');
  ok('another account\'s summary reads as nothing', C.busyFrom(raw(), 'u2', NOW) === null && C.busyFrom(raw(), '', NOW) === null);
  ok('a summary from yesterday reads as nothing', C.busyFrom(raw({ asOf: NOW - 86400000 }), 'u1', NOW) === null);
  ok('a summary over 12 hours old reads as nothing', C.busyFrom(raw({ asOf: NOW - 13 * 3600000 }), 'u1', NOW) === null);
  ok('a summary from the future reads as nothing', C.busyFrom(raw({ asOf: NOW + 3600000 }), 'u1', NOW) === null);
  ok('bad counts, bad version and bad JSON read as nothing', [raw({ jobs: -1 }), raw({ jobs: 2.5 }), raw({ v: 2 }), 'not json', '', null].every((x) => C.busyFrom(x, 'u1', NOW) === null));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
