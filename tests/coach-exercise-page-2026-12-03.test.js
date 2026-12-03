/**
 * tests/coach-exercise-page-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 6 (coach-15): every lift has its own page. The numbers on it are coach-exercise-logic.js
 * (window.NBDCoachExercise); the page itself, the ways in (a live lift's options, Progress) and what it can do (plan the lift,
 * swap another in, edit his own lift, go back one page) are workout-coach.js.
 *
 * Run: node tests/coach-exercise-page-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const X = require(path.join(DS, 'coach-exercise-logic.js'));
const C = require(path.join(DS, 'workout-coach-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const ON = /class="wc-box wc-xp"/;   // the lift page is up (wc-xp-open, on Progress, is only a link to it)
const ses = (id, date, exId, sets, more) => Object.assign({ id, date, split: 'push', label: 'Push', finishedAt: Date.parse(date + 'T12:00:00Z'), exercises: [{ exId, name: (C.BY_ID[exId] || {}).name || exId, sets }] }, more || {});
const S = (weight, reps, more) => Object.assign({ weight: String(weight), reps: String(reps), done: true }, more || {});

console.log('1. his numbers with a lift');
const none = X.facts('bb_bench', [], C);
ok('a lift never done: a count of 0, every best null, nothing recent', none.count === 0 && none.sets === 0 && none.best === null && none.heaviest === null && none.mostReps === null && none.longestHold === null && none.bestVolume === null && none.recent.length === 0);
const hist = [
  ses('a', '2026-11-01', 'bb_bench', [S(45, 10, { warm: true }), S(135, 5), S(155, 3), S(185, 1, { done: false })]),
  ses('b', '2026-11-10', 'bb_bench', [S(165, 5), S(200, 2, { kind: 'drop' }), S(95, 15)]),
  ses('c', '2026-11-12', 'bb_bench', [S(300, 5)], { deleted: true }),
  ses('d', '2026-11-14', 'bb_bench', [S(300, 5)], { finishedAt: 0 }),
  ses('e', '2026-11-15', 'db_bench', [S(80, 8)]),
];
const f = X.facts('bb_bench', hist, C);
ok('workouts and working sets: warm-ups, unticked sets, deleted and unfinished workouts and other lifts never count', f.count === 2 && f.sets === 5, J([f.count, f.sets]));
ok('first and last time', f.first === '2026-11-01' && f.last === '2026-11-10');
ok('the best est. 1RM leaves out drop sets and sets over 12 reps (as the curve and the PR badges do)', f.best && f.best.weight === 165 && f.best.reps === 5 && f.best.e1rm === C.e1rm(165, 5) && f.best.date === '2026-11-10', J(f.best));
const hi = X.facts('bb_bench', [ses('h1', '2026-11-01', 'bb_bench', [S(100, 5), S(150, 20)])], C);
ok('...even when a high-rep set would score higher (150 x 20)', hi.best.weight === 100 && C.e1rm(150, 20) > C.e1rm(100, 5), J(hi.best));
ok('heaviest counts every working set (a drop set too); most reps keeps its weight', f.heaviest.weight === 200 && f.heaviest.reps === 2 && f.mostReps.reps === 15 && f.mostReps.weight === 95, J([f.heaviest, f.mostReps]));
ok('best workout = one workout\'s weight x reps', f.bestVolume.lbs === 165 * 5 + 200 * 2 + 95 * 15 && f.bestVolume.date === '2026-11-10', J(f.bestVolume));
ok('the recent workouts, newest first, every working set as it reads elsewhere', J(f.recent) === J([{ date: '2026-11-10', sets: [C.prevText({ weight: 165, reps: 5 }), C.prevText({ weight: 200, reps: 2 }), C.prevText({ weight: 95, reps: 15 })] }, { date: '2026-11-01', sets: [C.prevText({ weight: 135, reps: 5 }), C.prevText({ weight: 155, reps: 3 })] }]), J(f.recent));
const many = Array.from({ length: 11 }, (_, k) => ses('m' + k, '2026-10-' + String(k + 10), 'bb_bench', [S(100 + k, 5)]));
ok('eight workouts at most in the recent list', X.facts('bb_bench', many, C).recent.length === 8 && X.facts('bb_bench', many, C).recent[0].date === '2026-10-20');
const tie = X.facts('bb_bench', [ses('t1', '2026-11-01', 'bb_bench', [S(150, 5)]), ses('t2', '2026-11-08', 'bb_bench', [S(150, 5)])], C);
ok('a tie keeps the first time he did it', tie.heaviest.date === '2026-11-01' && tie.best.date === '2026-11-01' && tie.mostReps.date === '2026-11-01');
const plank = X.facts('plank', [ses('p1', '2026-11-01', 'plank', [{ weight: '0', reps: '0', hold: '45', done: true }, { weight: '0', reps: '0', hold: '60', done: true }]), ses('p2', '2026-11-03', 'plank', [{ weight: '0', reps: '0', hold: '50', done: true }])], C);
ok('a timed set counts by its seconds: the longest hold, no 1RM, no volume', plank.count === 2 && plank.sets === 3 && plank.longestHold.secs === 60 && plank.longestHold.date === '2026-11-01' && plank.best === null && plank.bestVolume === null && plank.heaviest === null, J(plank));
ok('no coach: an empty result, no throw', X.facts('bb_bench', hist, null).count === 0);

console.log('2. other lifts for the movement');
const alts = X.alternatives('bb_bench', C, { equip: ['barbell', 'dumbbell', 'bodyweight'], avoid: { exercises: ['dips'] }, doneIds: ['pushup'] });
ok('same movement, his equipment only, never one he avoids, ones he has done first', J(alts.map((a) => a.id)) === J(['pushup', 'db_bench']) && alts[0].done === true && alts[1].done === false, J(alts));
ok('the lift itself is never offered; a limit cuts the list; any equipment when none is set', X.alternatives('bb_bench', C, { limit: 1, doneIds: ['pushup'] }).length === 1
  && X.alternatives('bb_bench', C, {}).map((a) => a.id).join() === 'db_bench,machine_chest,dips,pushup');
ok('an unknown lift has none', J(X.alternatives('nope', C, {})) === '[]');
const sameEq = X.alternatives('dips', C, {}).map((a) => a.id);
ok('...and same-equipment lifts rank before others (dips: push-ups first)', sameEq[0] === 'pushup', J(sameEq));

console.log('3. his notes on it');
const map = { bb_bench: { '2026-11-01': 'Elbows in', '2026-11-10': '  Felt strong ', bad: 'x', '2026-11-05': '   ' }, db_bench: { '2026-11-11': 'other' } };
ok('newest first, trimmed, blanks and bad dates dropped', J(X.notes(map, 'bb_bench')) === J([{ dk: '2026-11-10', text: 'Felt strong' }, { dk: '2026-11-01', text: 'Elbows in' }]));
ok('n at most; nothing for a lift with no notes or a bad map', X.notes(map, 'bb_bench', 1).length === 1 && J(X.notes(map, 'squat')) === '[]' && J(X.notes(null, 'bb_bench')) === '[]');

console.log('4. from a live lift');
const LOAD = ['coach-progress-logic.js', 'coach-viz-logic.js', 'coach-rx-logic.js', 'coach-exercise-logic.js'];
const boot = (storage) => makeHarness({ load: LOAD, storage: Object.assign({ nbd_ds_workouts: [] }, storage), today: '2026-12-03' });
const id0 = 'bb_bench';
const past = [
  ses('x1', '2026-11-20', id0, [S(100, 8), S(110, 6)]),
  ses('x2', '2026-11-27', id0, [S(115, 5), S(120, 4)]),
];
const h = boot({ nbd_ds_workouts: past, nbd_ds_coach_notes: { [id0]: { '2026-11-27': 'Pause at the bottom' } } });
h.click('start');
h.click('swap-to', { i: 0, ex: id0 });   // today's first lift is the one with the history
const L = h.live().exercises[0];
h.click('swap', { i: 0 });
let page = K.parseTags(h.html());
const about = page.$('[data-coach-action="ex-page"][data-i="0"]');
ok('a lift\'s options offer "About this lift"', !!about && about.text.indexOf('About this lift') > -1 && about.attrs['data-ex'] === L.exId);
h.click('ex-page', { i: 0, ex: L.exId });
let html = h.html();
page = K.parseTags(html);
ok('the page opens with the lift\'s name, its movement, equipment and size', ON.test(html) && page.$('.wc-title').text === L.name
  && page.$$('.wc-xp-tag').map((t) => t.text).indexOf(C.BY_ID[L.exId].equip) > -1 && page.$$('.wc-xp-tag').some((t) => /Big lift|Small lift/.test(t.text)), page.$('.wc-title') && page.$('.wc-title').text);
ok('what it works, in words', !C.BY_ID[L.exId].muscle || (page.$('.wc-xp-mus') && page.$('.wc-xp-mus').text.indexOf(C.MUSCLE_LABELS[C.BY_ID[L.exId].muscle]) > -1));
const cells = page.$$('.wc-xp-num').map((n) => n.text);
const ff = X.facts(L.exId, past, C);
ok('his numbers: workouts, sets, best est. 1RM, heaviest, most reps, best workout', cells.length === 6 && cells[0].indexOf('2') > -1 && cells[1].indexOf('4') > -1
  && cells.some((t) => t.indexOf('Best est. 1RM') > -1 && t.indexOf(Math.round(ff.best.e1rm) + ' lb') > -1) && cells.some((t) => t.indexOf('Heaviest') > -1 && t.indexOf('120 lb') > -1), J(cells));
ok('the est. 1RM curve and every set of the last workouts', /class="wc-prog-chart"/.test(html) && page.$$('.wc-xp-recent > div').length === 2);
ok('his notes on it', /Pause at the bottom/.test(html));
const altBtns = page.$$('.wc-xp-alt [data-coach-action="swap-to"]');
ok('other lifts for the movement, each with Swap in (no sets logged yet)', page.$$('.wc-xp-alt').length > 0 && altBtns.length === page.$$('.wc-xp-alt').length && altBtns.every((b) => b.attrs['data-i'] === '0'));
ok('"Sets & rest" plans this lift from here', !!page.$('.wc-xp-acts [data-coach-action="rx-open"][data-i="0"]'));
ok('no inline style; every button says what it does', page.all.every((e) => !e.has('style')) && page.$$('button').every((b) => (b.text || '').trim() || b.attrs['aria-label']));
h.click('rx-open', { i: 0 });
ok('the plan editor opens over it...', /data-coach-action="rx-cancel"/.test(h.html()));
h.click('rx-cancel');
ok('...and closing it comes back to the page', ON.test(h.html()) && K.parseTags(h.html()).$('.wc-title').text === L.name);

console.log('5. going around');
const altId = page.$('.wc-xp-alt [data-coach-action="ex-page"]').attrs['data-ex'];
h.click('ex-page', { ex: altId });
page = K.parseTags(h.html());
ok('an other lift opens its own page, with a button to swap it in', page.$('.wc-title').text === C.BY_ID[altId].name && !!page.$('.wc-xp-acts [data-coach-action="swap-to"][data-ex="' + altId + '"][data-i="0"]') && !page.$('.wc-xp-acts [data-coach-action="rx-open"]'));
h.click('ex-back');
ok('back: the page before', K.parseTags(h.html()).$('.wc-title').text === L.name);
h.click('ex-back');
ok('back again: the workout', !ON.test(h.html()) && /data-wc-block="0"/.test(h.html()));
h.click('ex-page', { i: 0, ex: L.exId });
h.click('ex-page', { ex: altId });
h.click('swap-to', { i: 0, ex: altId });
ok('Swap in puts that lift in, and goes back to the workout', h.live().exercises[0].exId === altId && !ON.test(h.html()) && /data-wc-block="0"/.test(h.html()));
h.click('done', { i: 0, s: 0 });
const cur = h.live().exercises[0];
h.click('ex-page', { i: 0, ex: cur.exId });
ok('once a set is logged: no Swap in', !/data-coach-action="swap-to"/.test(h.html()) && ON.test(h.html()));
h.click('close');
h.click('prog-open');
ok('closing the coach forgets the page', !ON.test(h.html()));

console.log('6. from Progress');
const hp = boot({ nbd_ds_workouts: past });
hp.click('prog-open');
page = K.parseTags(hp.html());
ok('Progress links the lift on the curve and each lift on the bests board', !!page.$('.wc-xp-open[data-ex="' + id0 + '"]') && !!page.$('.wc-board-name[data-ex="' + id0 + '"]') && page.$('.wc-board-name').text === C.BY_ID[id0].name);
hp.click('ex-page', { ex: id0 });
html = hp.html(); page = K.parseTags(html);
ok('the page opens (no live lift: nothing to swap or plan)', page.$('.wc-title').text === C.BY_ID[id0].name && !/data-coach-action="swap-to"|data-coach-action="rx-open"/.test(html));
hp.click('ex-back');
ok('back: Progress again', /wc-prog/.test(hp.html()) && !ON.test(hp.html()));

console.log('7. his own lift');
const mine = [{ id: 'my_landmine_press', name: 'Landmine press', pattern: 'v_push', equip: 'barbell', compound: true, primary: ['shoulders'], secondary: ['triceps'], steps: ['Hold the end at the chest', 'Press up and out'] }];
const ho = boot({ nbd_ds_coach_custom: mine });
ho.click('prog-open');
ho.click('ex-page', { ex: 'my_landmine_press' });
html = ho.html(); page = K.parseTags(html);
ok('his own lift: tagged as his, his muscles and steps, an Edit button', page.$$('.wc-xp-tag').some((t) => t.text === 'Your own lift') && /Shoulders/.test(page.$('.wc-xp-mus').text) && /also Triceps/.test(page.$('.wc-xp-mus').text)
  && /Press up and out/.test(html) && !!page.$('[data-coach-action="cx-open"][data-id="my_landmine_press"]') && /You haven't logged Landmine press yet/.test(html));
ho.click('cx-open', { id: 'my_landmine_press' });
ok('Edit opens his lift\'s editor over the page', /data-coach-action="cx-save"/.test(ho.html()));
ho.click('cx-cancel');
ok('cancel: back on the page', K.parseTags(ho.html()).$('.wc-title').text === 'Landmine press');
ho.click('ex-page', { ex: 'no_such_lift' });
ok('an unknown lift opens nothing', K.parseTags(ho.html()).$('.wc-title').text === 'Landmine press');

console.log('8. both pages load it');
const fs = require('fs');
['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].forEach((p) => {
  const t = fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const a = t.indexOf('coach-exercise-logic.js'), b = t.indexOf('/workout-coach.js');
  ok(p + ' loads coach-exercise-logic.js before the coach', a > -1 && b > a);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
