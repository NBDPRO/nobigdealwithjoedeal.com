/**
 * tests/coach-timers-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 3 (coach-12): workout clocks (docs/pro/daily-success/js/coach-timer-logic.js: hold, EMOM, AMRAP,
 * intervals, Tabata), timed sets in a lift's plan (coach-rx-logic.js mode 'time'), a hold counting as work in the coach's numbers
 * (workout-coach-logic.js), and the real screen: the hold button on a timed set, the Timer block, pause, stop, what is logged.
 *
 * Run: node tests/coach-timers-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const T = require(path.join(DS, 'js', 'coach-timer-logic.js'));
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

console.log('1. the clocks');
ok('each kind is cleaned; out-of-range numbers take the default, an unknown kind is null', J(T.normClock({ kind: 'emom', every: 5, rounds: 999 })) === '{"kind":"emom","every":60,"rounds":10,"prep":10}'
  && J(T.normClock({ kind: 'tabata', work: 99 })) === '{"kind":"tabata","work":20,"rest":10,"rounds":8,"prep":10}' && T.normClock({ kind: 'yoga' }) === null && T.normClock(null) === null);
ok('a hold gets a 3 s get-ready, the rest 10 s', T.normClock({ kind: 'hold', work: 45 }).prep === 3 && T.normClock({ kind: 'amrap' }).prep === 10);
const iv = { kind: 'interval', work: 40, rest: 20, rounds: 3 };
ok('intervals: no rest after the last round', T.totalSecs(iv) === 10 + 40 + 20 + 40 + 20 + 40 && T.workSecs(iv) === 120 && T.segments(iv).filter((s) => s.phase === 'rest').length === 2);
ok('EMOM and AMRAP run their minutes', T.totalSecs({ kind: 'emom', every: 60, rounds: 10 }) === 610 && T.totalSecs({ kind: 'amrap', minutes: 12 }) === 730);
const at = (s) => { const p = T.phaseAt(iv, s); return p.phase + p.round + ':' + p.left; };
ok('phaseAt: get ready, work, rest, done - and the seconds left in each', at(0) === 'prep0:10' && at(10) === 'work1:40' && at(49.5) === 'work1:1' && at(55) === 'rest1:15' && at(999) === 'done3:0' && at(-5) === 'prep0:10');
ok('progress runs 0 to 1', T.phaseAt(iv, 0).progress === 0 && T.phaseAt(iv, 85).progress === 0.5 && T.phaseAt(iv, 500).progress === 1);
const cues = T.cuesBetween(iv, -0.001, 200).map((c) => c.at + c.kind + (c.n || ''));
ok('cues: 3-2-1 before every change, go, rest, done', cues.slice(0, 5).join() === '7tick3,8tick2,9tick1,10go,47tick3' && cues.filter((c) => /go$/.test(c)).length === 3 && cues.filter((c) => /rest$/.test(c)).length === 2 && cues[cues.length - 1] === '170done', cues.join());
ok('a cue is never given twice, a late tick gets every cue it passed', (() => {
  const all = []; let last = -0.001;
  for (const t of [0.25, 0.5, 9.1, 10.3, 33, 61, 170.2]) { all.push(...T.cuesBetween(iv, last, t)); last = t; }
  return J(all) === J(T.cuesBetween(iv, -0.001, 170.2));
})());
ok('no get-ready count: go at once', T.cuesBetween({ kind: 'hold', work: 30, prep: 0 }, -0.001, 0.1)[0].kind === 'go');
ok('labels read like a gym whiteboard', T.label({ kind: 'emom', rounds: 10 }) === 'EMOM 10 min' && T.label({ kind: 'emom', every: 90, rounds: 6 }) === 'Every 1:30 x 6' && T.label({ kind: 'amrap', minutes: 12 }) === 'AMRAP 12 min'
  && T.label(iv) === 'Intervals 40/20 × 3' && T.label({ kind: 'tabata' }) === 'Tabata 20/10 × 8' && T.label({ kind: 'hold', work: 90 }) === 'Hold 1:30');
ok('cue words: round of rounds, rest, done, the countdown number', T.cueText({ kind: 'go', round: 2 }, iv) === 'Round 2 of 3' && T.cueText({ kind: 'go', round: 1 }, { kind: 'hold', work: 30 }) === 'Go'
  && T.cueText({ kind: 'rest' }, iv) === 'Rest' && T.cueText({ kind: 'done' }, iv) === 'Done' && T.cueText({ kind: 'tick', n: 2 }, iv) === '2');
ok('a stopped clock logs only the work done and the rounds finished', J(T.logEntry(iv, 75, 9)) === J({ kind: 'interval', label: 'Intervals 40/20 × 3', secs: 45, planned: 120, at: 9, rounds: 1 })
  && T.logEntry(iv, 5, 1).secs === 0 && T.logEntry(iv, 500, 1).rounds === 3);
ok('an AMRAP keeps the rounds he counted', T.logEntry({ kind: 'amrap', minutes: 2 }, 200, 1, '4').rounds === 4 && !('rounds' in T.logEntry({ kind: 'amrap', minutes: 2 }, 200, 1)));

console.log('2. timed sets in a plan');
const tp = RX.normRx({ mode: 'time', sets: [{ hold: 45 }, { hold: '1:30', weight: 25 }, { hold: 2 }] });
ok('timed mode and each set\'s hold are kept (m:ss read, under 5 s refused)', tp.mode === 'time' && tp.sets[0].hold === 45 && tp.sets[1].hold === 90 && tp.sets[2].hold === null && RX.normMode('reps') === '');
ok('packed and read back the same; a plan that is only "timed" is not empty', J(RX.packRx(tp)) === '{"mode":"time","sets":[{"hold":45},{"weight":25,"hold":90},{}]}' && !RX.isEmpty({ mode: 'time' }));
const rows = RX.liveSets(tp, { reps: 10, weight: null }, 3);
ok('live rows of a timed plan carry the seconds to hold, never a reps plan', rows.every((r) => r.plan === '' && r.hold === '') && J(rows.map((r) => r.holdPlan)) === '[45,90,30]' && rows[1].weight === 25);
ok('"the coach decides" in timed mode: its count of 30 s holds', J(RX.liveSets({ mode: 'time' }, null, 2).map((r) => r.holdPlan)) === '[30,30]');
ok('the editor draft carries the mode and the holds, and refuses a bad hold in words', (() => {
  const d = RX.draftOf(tp);
  const okRx = RX.fromDraft(d), bad = RX.fromDraft(Object.assign(RX.draftOf(tp), { sets: [{ kind: '', hold: '3', reps: '', weight: '', rest: '' }] }));
  return d.mode === 'time' && d.sets[1].hold === '90' && okRx.ok && okRx.rx.mode === 'time' && !bad.ok && bad.field === 'set:0:hold' && /hold is seconds/.test(bad.error);
})());
ok('the plan chips say Timed', RX.chips(tp)[0].text === 'Timed');

console.log('3. a hold is work');
const holdSess = { id: 'h', date: '2026-12-01', split: 'lower', finishedAt: 1, exercises: [{ exId: 'ab_wheel', sets: [{ reps: 0, weight: '', hold: 45, done: true }, { reps: 0, weight: 25, hold: 60, done: true }] }] };
ok('the history and "Previous" read a hold as seconds', C.historyOf('ab_wheel', [holdSess]).length === 1 && J(C.previousSets('ab_wheel', [holdSess])) === '[{"weight":0,"reps":0,"hold":45},{"weight":25,"reps":0,"hold":60}]'
  && C.prevText(C.previousSets('ab_wheel', [holdSess])[0]) === '45s' && C.prevText(C.previousSets('ab_wheel', [holdSess])[1]) === '25 lb, 60s');
ok('a cardio entry (reps 0, sec) is still not a working set (control)', C.historyOf('run', [{ id: 'c', date: '2026-12-01', split: 'cardio', finishedAt: 1, exercises: [{ exId: 'run', sets: [{ reps: 0, weight: '', sec: 1200, done: true }] }] }]).length === 0);

console.log('4. the real screen: a timed lift');
const routine = C.normRoutines([{ id: 'core', name: 'Core', split: 'lower', lifts: [{ exId: 'ab_wheel', name: 'Plank', sets: 2, rx: { mode: 'time', sets: [{ hold: 45 }, { hold: 45 }] } }] }])[0];
let now = 1800000000000, tick = null;
const h = makeHarness({ load: ['coach-rx-logic.js', 'coach-timer-logic.js'], storage: { nbd_ds_coach_routines: [routine] }, today: '2026-12-03' });
const RealDate = Date;
h.sandbox.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
h.sandbox.setInterval = (fn) => { tick = fn; return 1; };
h.click('routine-start', { id: 'core' });
let page = K.parseTags(h.html());
ok('a timed lift: a seconds box per set (no reps box), a Secs column and a hold button', page.$$('input[data-coach-field="hold"]').length === 2 && page.$$('input[data-coach-field="reps"][data-i="0"]').length === 0
  && page.$('input[data-coach-field="hold"]').attrs.placeholder === '45s' && /<span>Secs<\/span>/.test(h.html()) && page.$$('[data-coach-action="hold-go"]').length === 2);
h.click('hold-go', { i: 0, s: 0 });
page = K.parseTags(h.html());
ok('the hold button starts a clock for that set, read out as a timer', page.$('.wc-clk-run[role="timer"]') && /Plank, set 1/.test(page.$('.wc-clk-run').attrs['aria-label']) && page.$('.wc-clk-phase').text === 'Get ready' && page.$$('[data-coach-action="hold-go"]').length === 0);
now += 3000 + 45000 + 100; tick();
const st0 = h.live().exercises[0].sets[0];
ok('when it ends the set is filled with the seconds held and ticked', st0.hold === '45' && st0.done === true && !/wc-clk-run/.test(h.html()) && h.toasts.some((t) => /Hold 0:45 logged/.test(t)), J(st0));
ok('and the rest starts after it', !!JSON.parse(h.store.get('nbd_ds_coach_rest') || 'null'));
h.click('hold-go', { i: 0, s: 1 });
now += 3000 + 20000; tick();
h.click('clk-stop');
ok('Stop logs the seconds really held, not the plan', h.live().exercises[0].sets[1].hold === '20' && h.live().exercises[0].sets[1].done === true);

console.log('5. the real screen: a Timer block');
h.click('clk-open');
page = K.parseTags(h.html());
ok('the Timer opens a picker of the five kinds', page.$$('[data-coach-action="clk-kind"]').length === 5 && /EMOM 10 min/.test(h.html()));
h.click('clk-kind', { val: 'interval' });
h.fire('change', { type: 'change', target: { value: '20', dataset: { coachField: 'clk', k: 'work' } } });
h.fire('change', { type: 'change', target: { value: '10', dataset: { coachField: 'clk', k: 'rest' } } });
h.fire('change', { type: 'change', target: { value: '3', dataset: { coachField: 'clk', k: 'rounds' } } });
ok('the picker shows the clock it will run', /Intervals 20\/10 × 3/.test(h.html()));
h.click('clk-start');
now += 10000 + 25000; tick();
page = K.parseTags(h.html());
ok('running: the phase, the time left and the round', page.$('.wc-clk-phase').text === 'Rest' && page.$('.wc-clk-round').text === 'Round 1 of 3' && page.$('.wc-clk-time').text === '0:05');
h.click('clk-pause');
now += 60000; tick();
ok('Pause stops the clock (a minute later it has not moved)', K.parseTags(h.html()).$('.wc-clk-time').text === '0:05' && /Resume/.test(h.html()));
h.click('clk-pause');
now += 5000 + 20000 + 10000 + 20000 + 50; tick();
ok('Resume picks up where it was; at the end the block is logged on the workout', !/wc-clk-run/.test(h.html()) && J(h.live().clocks) === J([{ kind: 'interval', label: 'Intervals 20/10 × 3', secs: 60, planned: 60, at: now, rounds: 3 }]), J(h.live().clocks));
ok('no inline style anywhere on the timed lift or the clocks', K.parseTags(h.html()).all.every((e) => !e.has('style')));
h.finish();
const saved = h.saved()[0];
ok('the finished workout keeps the holds (reps 0, hold seconds) and the clock block', saved && J(saved.exercises[0].sets.map((s) => [s.reps, s.hold])) === '[[0,45],[0,20]]' && saved.clocks && saved.clocks[0].kind === 'interval', J(saved && saved.exercises[0].sets));
const noMod = makeHarness({ load: ['coach-rx-logic.js'], storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
noMod.click('start');
ok('without the timer module there is no Timer button and no hold button (control)', !/clk-open|hold-go/.test(noMod.html()));
const pages = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].map((p) => K.parseTags(K.read(p)).$$('script[src]').map((s) => s.attrs.src.split('?')[0].split('/').pop()));
ok('both pages load the timer module before the coach', pages.every((n) => n.includes('coach-timer-logic.js') && n.indexOf('coach-timer-logic.js') < n.indexOf('workout-coach.js')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
