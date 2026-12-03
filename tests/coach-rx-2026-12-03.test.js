/**
 * tests/coach-rx-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 1 (coach-10): a lift's own prescription - per-set type / reps / weight / rest, the lift's rest,
 * tempo, target RPE / RIR and a pinned note (docs/pro/daily-success/js/coach-rx-logic.js), how a saved routine carries it
 * (workout-coach-logic.js normRoutines / routineFromSession / buildFromRoutine), and how the real coach screen uses it
 * (chips, the reps placeholder, the rest after each set, AMRAP, what a finished workout keeps).
 *
 * Run: node tests/coach-rx-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const RX = require(path.join(DS, 'js', 'coach-rx-logic.js'));
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;

console.log('1. each field is cleaned');
ok('reps: a number, a range in any dash, a pair or an object -> { lo, hi }', J(RX.normReps(8)) === '{"lo":8,"hi":8}' && J(RX.normReps('8-12')) === '{"lo":8,"hi":12}'
  && J(RX.normReps('8–12')) === '{"lo":8,"hi":12}' && J(RX.normReps('12 to 8')) === '{"lo":8,"hi":12}' && J(RX.normReps([6, 10])) === '{"lo":6,"hi":10}' && J(RX.normReps({ lo: '5' })) === '{"lo":5,"hi":5}');
ok('reps: junk, zero, fractions and over 100 -> null', [null, '', 'abc', 0, '0', 2.5, '8-', 101, '5-200', {}].every((v) => RX.normReps(v) === null));
ok('reps print back as 8 or 8-12', RX.repsText({ lo: 8, hi: 8 }) === '8' && RX.repsText({ lo: 8, hi: 12 }) === '8-12' && RX.repsText(null) === '');
ok('tempo: 3110, 3-1-1, 3/1/1/0, 2-0-x all read; anything else is none', RX.normTempo('3110') === '3-1-1-0' && RX.normTempo(' 3-1-1 ') === '3-1-1' && RX.normTempo('3/1/1/0') === '3-1-1-0'
  && RX.normTempo('2-0-x') === '2-0-X' && ['', '31', '3-1-1-1-1', '10-1-1', 'abc', 42, null].every((v) => RX.normTempo(v) === ''));
ok('target RPE: 5 to 10 in half steps', RX.normRpe('8') === 8 && RX.normRpe(7.5) === 7.5 && [4.5, 10.5, 8.3, '', 'x', null].every((v) => RX.normRpe(v) === null));
ok('RIR: a whole 0 to 5 (0 is kept, not dropped)', RX.normRir(0) === 0 && RX.normRir('2') === 2 && [6, -1, 1.5, '', null].every((v) => RX.normRir(v) === null));
ok('rest: seconds or m:ss, rounded to 5 s, capped at 10 minutes; 0 is kept', RX.normRest(90) === 90 && RX.normRest('1:30') === 90 && RX.normRest(92) === 90 && RX.normRest(0) === 0
  && RX.normRest(9999) === 600 && [-5, '', 'soon', null].every((v) => RX.normRest(v) === null));
ok('note: one line, control characters out, at most 140', RX.normNote('  drive\nthrough\tthe  heels ') === 'drive through the heels' && RX.normNote('x'.repeat(300)).length === 140 && RX.normNote(7) === '');
ok('weight: above 0, at most 2000, to the quarter pound', RX.normWeight('135') === 135 && RX.normWeight(102.6) === 102.5 && [0, -5, 2500, '', 'x'].every((v) => RX.normWeight(v) === null));
ok('a set kind outside warm / working / drop / fail / AMRAP is working', RX.normKind('amrap') === 'amrap' && RX.normKind('warm') === 'warm' && RX.normKind('superman') === '');

console.log('2. the whole prescription');
const full = RX.normRx({ rest: '2:00', tempo: '3110', rpe: 8, rir: '', note: 'pause on the chest', sets: [{ kind: 'warm', reps: 5, weight: 95 }, { reps: '8-12' }, null, 'junk', { kind: 'amrap', rest: 180 }] });
ok('junk sets are dropped, every field is present', full.sets.length === 3 && full.rest === 120 && full.tempo === '3-1-1-0' && full.rpe === 8 && full.rir === null && full.note === 'pause on the chest');
ok('at most 12 sets', RX.normRx({ sets: Array.from({ length: 20 }, () => ({ reps: 5 })) }).sets.length === 12);
ok('empty means the coach decides; packed it is null (old shapes stay small)', RX.isEmpty(null) && RX.isEmpty({ note: '  ', sets: [] }) && RX.packRx({}) === null && !RX.isEmpty({ rir: 0 }));
const packed = RX.packRx(full);
ok('packed keeps only what says something, and reads back the same', J(packed) === '{"rest":120,"rpe":8,"tempo":"3-1-1-0","note":"pause on the chest","sets":[{"kind":"warm","reps":"5","weight":95},{"reps":"8-12"},{"kind":"amrap","rest":180}]}'
  && J(RX.normRx(packed)) === J(full), J(packed));
const frozen = Object.freeze({ rest: 60, sets: Object.freeze([Object.freeze({ reps: 5 })]) });
ok('nothing given to it is changed', (() => { try { RX.normRx(frozen); RX.packRx(frozen); RX.liveSets(frozen, { reps: 8, weight: 100 }, 3); return frozen.rest === 60; } catch (_) { return false; } })());

console.log('3. the live rows and the rest');
const target = { reps: 8, weight: 135 };
const rows = RX.liveSets(packed, target, 3);
ok('listed sets are used as written: the warm-up keeps its weight, blanks take the target', rows.length === 3 && rows[0].warm === true && rows[0].weight === 95 && rows[0].plan === '5'
  && rows[1].weight === 135 && rows[1].plan === '8-12' && !rows[1].kind && rows[2].kind === 'amrap' && rows[2].plan === '8' && rows[2].rest === 180, J(rows));
ok('no listed sets: the coach\'s count at the target, after the coach\'s own warm-ups', (() => { const r = RX.liveSets({ rest: 60 }, target, 4, [{ warm: true, weight: 45 }]); return r.length === 5 && r[0].warm && r.slice(1).every((s) => s.weight === 135 && s.plan === '8' && !s.warm); })());
ok('a bodyweight target (no weight) leaves the weight blank, never 0 or "null"', RX.liveSets(null, { reps: 10, weight: null }, 2).every((s) => s.weight === ''));
ok('a ticked set with nothing typed logs the bottom of its plan', RX.defaultReps('8-12') === '8' && RX.defaultReps('5') === '5' && RX.defaultReps('') === '');
const ex = { rx: { rest: 120 }, sets: [{ warm: true }, {}, { rest: 200 }, { rest: 0 }] };
const dflt = { work: 150, warm: 45 };
ok('rest after a set: its own, then the lift\'s, warm-ups their own length, else the coach\'s', RX.restAfter(ex, 0, dflt) === 45 && RX.restAfter(ex, 1, dflt) === 120 && RX.restAfter(ex, 2, dflt) === 200
  && RX.restAfter(ex, 3, dflt) === 0 && RX.restAfter({ sets: [{}] }, 0, dflt) === 150);
ok('rest prints as m:ss', RX.fmtRest(45) === '0:45' && RX.fmtRest(120) === '2:00' && RX.fmtRest(600) === '10:00');
ok('chips: tempo, effort, rest, then the note, each with words for a screen reader', J(RX.chips(full).map((c) => c.k)) === '["tempo","rpe","rest","note"]' && RX.chips(full)[0].label === 'Tempo 3, 1, 1, 0 seconds' && RX.chips(null).length === 0);

console.log('4. a saved routine carries it');
const split = Object.keys(C.SPLITS)[0];
const routine = C.normRoutines([{ id: 'r1', name: 'Mine', split, lifts: [{ exId: 'bb_bench', sets: 3, rx: { rest: '1:30', tempo: '3110', sets: [{ kind: 'warm', reps: 5, weight: 95 }, { reps: '8-12' }, { kind: 'amrap' }] } }, { exId: 'bb_row', sets: 2, rx: { note: '   ' } }] }])[0];
ok('normRoutines keeps a real prescription (cleaned) and drops an empty one', routine.lifts[0].rx && routine.lifts[0].rx.rest === 90 && routine.lifts[0].rx.tempo === '3-1-1-0' && !('rx' in routine.lifts[1]), J(routine.lifts));
const built = C.buildFromRoutine(routine, [], { today: '2026-12-03' });
ok('starting it lays the sets out as written, with the lift\'s prescription on the exercise', built.exercises[0].sets.length === 3 && built.exercises[0].sets[2].kind === 'amrap' && built.exercises[0].rx.rest === 90);
ok('a lift with no prescription is built the old way (control)', built.exercises[1].sets.length === 2 && !('rx' in built.exercises[1]));
const back = C.routineFromSession({ split, exercises: built.exercises }, 'Again', 'r2');
ok('saving a workout as a routine keeps each lift\'s prescription', back && J(back.lifts[0].rx) === J(routine.lifts[0].rx), J(back && back.lifts[0]));
ok('a routine saved before prescriptions existed still reads (no rx key)', (() => { const r = C.normRoutines([{ id: 'old', name: 'Old', split, lifts: [{ exId: 'bb_bench', sets: 4 }] }])[0]; return r && !('rx' in r.lifts[0]) && C.buildFromRoutine(r, [], {}).exercises[0].sets.length === 4; })());

console.log('5. the real coach screen');
const store = new Map();
const h = makeHarness({ store, load: ['coach-rx-logic.js'], storage: { nbd_ds_coach_routines: [routine] }, today: '2026-12-03' });
h.click('routine-start', { id: 'r1' });
const lv = () => h.live().exercises[0];
const page = K.parseTags(h.html());
const chipList = page.$('.wc-rx-chips');
ok('the lift shows its plan as chips with words for a screen reader', !!chipList && chipList.$$('li').map((c) => c.text).join('|') === 'Tempo 3-1-1-0|Rest 1:30' && chipList.$$('li')[0].attrs['aria-label'] === 'Tempo 3, 1, 1, 0 seconds');
const inputs = page.$$('input[data-coach-field="reps"]').filter((n) => n.attrs['data-i'] === '0');
ok('each set\'s reps box shows its own plan', J(inputs.map((n) => n.attrs.placeholder)) === J(['5', '8-12', String(lv().target.reps)]), J(inputs.map((n) => n.attrs.placeholder)));
ok('the AMRAP set is marked A, and a set planned off the target says its plan', /k-amrap[^>]*>2A</.test(h.html()) && /Set 1, plan 8-12 reps/.test(h.html()));
h.field('weight', 0, 1, '135');
h.click('done', { i: 0, s: 1 });
const restNow = JSON.parse(store.get('nbd_ds_coach_rest') || 'null');
ok('a ticked set with no reps typed logs the bottom of its plan', lv().sets[1].reps === '8', J(lv().sets[1]));
ok('the rest after it is the lift\'s own 1:30, not the coach\'s default', restNow && Math.round((restNow.until - Date.now()) / 1000) === 90, J(restNow));
h.field('weight', 0, 2, '135'); h.field('reps', 0, 2, '11');
h.click('done', { i: 0, s: 2 });
h.finish();
const kept = h.saved()[0] && h.saved()[0].exercises[0];
ok('the finished workout keeps the AMRAP tag and the lift\'s prescription', kept && kept.sets.some((s) => s.kind === 'amrap' && s.reps === 11) && kept.rx && kept.rx.tempo === '3-1-1-0', J(kept));
const plain = makeHarness({ load: ['coach-rx-logic.js'], storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
plain.click('start');
ok('a workout with no prescription draws no chips and saves no rx (control)', !/wc-rx-chips/.test(plain.html()) && !('rx' in plain.live().exercises[0]));
const noMod = makeHarness({ storage: { nbd_ds_coach_routines: [routine] }, today: '2026-12-03' });
noMod.click('routine-start', { id: 'r1' });
ok('without the module the coach still starts and logs (it falls back to its own rest and target)', !!noMod.live() && !/wc-rx-chips/.test(noMod.html()));
const both = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].map((p) => K.parseTags(K.read(p)).$$('script[src]').map((s) => s.attrs.src.split('?')[0].split('/').pop()));
ok('both pages load the module before the coach', both.every((n) => n.includes('coach-rx-logic.js') && n.indexOf('coach-rx-logic.js') < n.indexOf('workout-coach.js')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
