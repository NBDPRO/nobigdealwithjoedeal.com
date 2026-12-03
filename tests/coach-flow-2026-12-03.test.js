/**
 * tests/coach-flow-2026-12-03.test.js
 *
 * Workout Coach overhaul, batch 5 (coach-14): the warm-up before each workout and the cool-down after it. The moves and how a
 * block is picked are coach-flow-logic.js; guiding a block move by move is the 'flow' clock in coach-timer-logic.js; the blocks
 * on the workout, their settings and what Finish keeps are workout-coach.js.
 *
 * Run: node tests/coach-flow-2026-12-03.test.js
 */
'use strict';

const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const F = require(path.join(DS, 'coach-flow-logic.js'));
const T = require(path.join(DS, 'coach-timer-logic.js'));
const K = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const J = JSON.stringify;
const ids = (list) => list.map((x) => x.id);

console.log('1. picking a block');
const push = F.build('warm', ['chest', 'shoulders', 'triceps'], { len: 'std' });
const legs = F.build('warm', ['quads', 'hams'], { len: 'std' });
ok('a standard warm-up is five moves, the whole-body one first, none done', push.length === 5 && push[0].id === 'w_jacks' && push.every((x) => x.done === false));
ok('the moves follow the day: a push day warms the chest and shoulders, a leg day the legs', push[1].id === 'w_pushup_dog' && ids(push).indexOf('w_bw_squat') === -1
  && ids(legs).indexOf('w_bw_squat') > -1 && ids(legs).indexOf('w_pushup_dog') === -1, J([ids(push), ids(legs)]));
ok('short / standard / long: 3 / 5 / 7 warm-up moves and 3 / 4 / 6 cool-down', ['short', 'std', 'long'].map((l) => F.build('warm', [], { len: l }).length + '/' + F.build('cool', [], { len: l }).length).join() === '3/3,5/4,7/6');
const mine = [{ id: 'w_bw_squat', reps: 20 }, { id: 'own_hip_airplanes', name: 'Hip airplanes', reps: 5, side: true }, { id: 'w_bw_squat' }, { id: 'junk' }];
ok('his usual list replaces the coach\'s picks (cleaned: repeats and unknown moves dropped, his dose kept)', J(F.build('warm', ['chest'], { list: mine }).map((x) => [x.id, x.reps])) === J([['w_bw_squat', 20], ['own_hip_airplanes', 5]]));
ok('a move: a built-in keeps its name; a bad dose falls back to its own; his own needs an own_ id, a name and a dose',
  F.normItem({ id: 'w_jacks', name: 'Renamed', secs: 9999 }).name === 'Jumping jacks' && F.normItem({ id: 'w_jacks', secs: 9999 }).secs === 60
  && F.normItem({ id: 'my_x', name: 'X', secs: 30 }) === null && F.normItem({ id: 'own_x', name: '  ', secs: 30 }) === null && F.normItem({ id: 'own_x', name: 'X' }) === null);
ok('twelve moves at most', F.normList(Array.from({ length: 20 }, (_, k) => ({ id: 'own_m' + k, name: 'M' + k, secs: 10 }))).length === 12);
ok('his own move from a name and seconds', J(F.ownItem('  Hip  airplanes ', '45')) === J({ id: 'own_hip_airplanes', name: 'Hip airplanes', side: false, cue: '', secs: 45 }) && F.ownItem('', 30) === null);
ok('doses read plainly', F.dose({ secs: 30 }) === '30 s' && F.dose({ secs: 30, side: true }) === '30 s each side' && F.dose({ reps: 10 }) === '10 reps' && F.dose({ reps: 1 }) === '1 rep' && F.dose({ reps: 8, side: true }) === '8 each side');
ok('timing: a rep is 3 s, a move at least 20 s, each side counts twice', F.itemSecs({ reps: 15 }) === 45 && F.itemSecs({ reps: 4 }) === 20 && F.itemSecs({ secs: 30, side: true }) === 60 && F.totalSecs([{ reps: 15 }, { secs: 30, side: true }]) === 105);

console.log('2. guiding a block');
const items = [{ id: 'w_jacks', name: 'Jumping jacks', secs: 60, done: true }, { id: 'w_leg_swings', name: 'Leg swings', reps: 10, side: true }, { id: 'w_cat_cow', name: 'Cat-cow', reps: 8 }];
const g = F.clockOf(items, 'Warm-up');
ok('only the moves not done; a side move is two steps; each step knows its move', J(g.clock.steps.map((s) => s.name)) === J(['Leg swings x 10, left', 'Leg swings x 10, right', 'Cat-cow x 8']) && J(g.stepOf) === J([1, 1, 2]));
ok('nothing left to guide: null', F.clockOf(items.map((x) => Object.assign({}, x, { done: true })), 'W') === null);
const c = T.normClock(g.clock);
ok('the flow clock: a 5 s get-ready, each step its own length, a 5 s changeover between (none after the last)', J(T.segments(c).map((s) => s.phase + s.round + ':' + (s.to - s.from))) === J(['prep0:5', 'work1:30', 'rest1:5', 'work2:30', 'rest2:5', 'work3:24']));
ok('it says each move as it starts, and the next one in the changeover', T.cueText({ kind: 'go', round: 2 }, c) === 'Leg swings x 10, right' && T.cueText({ kind: 'rest', round: 1 }, c) === 'Next: Leg swings x 10, right' && T.label(c) === 'Warm-up 1:24');
ok('it is not one of the Timer picker\'s kinds; a flow with no good step is no clock', T.KINDS.indexOf('flow') === -1 && T.normClock({ kind: 'flow', steps: [{ name: '', work: 30 }, { name: 'x', work: 1 }] }) === null);

console.log('3. on the workout');
let now = 1800000000000, tick = null;
const RealDate = Date;
const mk = (store, storage) => {
  const h = makeHarness({ load: ['coach-timer-logic.js', 'coach-flow-logic.js'], store, storage: storage || { nbd_ds_workouts: [] }, today: '2026-12-03' });
  h.sandbox.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
  h.sandbox.setInterval = (fn) => { tick = fn; return 1; };
  return h;
};
const h = mk();
h.click('start');
let html = h.html();
const wPos = html.indexOf('data-wc-block="warm"'), firstLift = html.indexOf('data-wc-block="0"'), cPos = html.indexOf('data-wc-block="cool"'), tail = html.indexOf('data-wc-block="tail"');
ok('a new workout opens with a warm-up above the lifts and a cool-down below them', wPos > -1 && wPos < firstLift && cPos > firstLift && cPos < tail);
let lf = h.live().flow;
const Cl = require(path.join(DS, 'workout-coach-logic.js'));
const mus = [];
h.live().exercises.forEach((x) => { const m = (Cl.BY_ID[x.exId] || {}).muscle; if (m && mus.indexOf(m) === -1) mus.push(m); });
const pickedFor = J(ids(lf.warm.items)) === J(ids(F.build('warm', mus, { len: 'std' }))) && J(ids(lf.cool.items)) === J(ids(F.build('cool', mus, { len: 'std' })));
const differs = J(ids(F.build('warm', mus, { len: 'std' }))) !== J(ids(F.build('warm', [], { len: 'std' })));
ok('both are saved on the workout, picked for the muscles its lifts work (not the default order)', lf.warm.items.length === 5 && lf.cool.items.length === 4 && pickedFor && differs, J([mus, ids(lf.warm.items)]));
let page = K.parseTags(html);
ok('each move has a tick button that names it, a remove button, and no inline style', page.$$('[data-coach-action="flow-done"][data-b="warm"]').length === 5
  && /Jumping jacks, 60 s, done/.test(page.$('[data-coach-action="flow-done"][data-b="warm"]').attrs['aria-label']) && page.$$('[data-coach-action="flow-del"]').length === 9 && page.all.every((e) => !e.has('style')));
h.click('flow-done', { b: 'warm', k: 0 });
ok('ticking a move saves it', h.live().flow.warm.items[0].done === true && K.parseTags(h.html()).$('[data-coach-action="flow-done"][data-b="warm"]').attrs['aria-pressed'] === 'true');
h.click('flow-del', { b: 'warm', k: 4 });
h.fire('change', { type: 'change', target: { value: 'w_calf_raise', dataset: { coachField: 'flow-add', b: 'warm' } } });
h.fire('change', { type: 'change', target: { value: 'c_child', dataset: { coachField: 'flow-add', b: 'warm' } } });
lf = h.live().flow;
ok('a move comes out; one is added from the list; a cool-down move cannot join the warm-up', lf.warm.items.length === 5 && lf.warm.items[4].id === 'w_calf_raise' && !ids(lf.warm.items).includes('c_child'), J(ids(lf.warm.items)));
h.click('flow-own-add', { b: 'warm' });
ok('his own move with no name is refused in words', h.toasts.some((t) => /name for your move/.test(t)) && h.live().flow.warm.items.length === 5);
h.fire('input', { target: { value: 'Hip airplanes', dataset: { coachField: 'flow-own', b: 'warm', k: 'name' } } });
h.fire('change', { type: 'change', target: { value: '45', dataset: { coachField: 'flow-own', b: 'warm', k: 'secs' } } });
h.click('flow-own-add', { b: 'warm' });
lf = h.live().flow;
ok('his own move joins with its name and length, and the box empties', lf.warm.items[5].id === 'own_hip_airplanes' && lf.warm.items[5].secs === 45 && K.parseTags(h.html()).$('[data-coach-field="flow-own"][data-k="name"]').attrs.value === '');
h.click('flow-keep', { b: 'warm' });
ok('"Make this my usual warm-up" keeps the list in his settings', J(h.settings().warmList.map((x) => x.id)) === J(ids(lf.warm.items)) && h.toasts.some((t) => /Every workout now starts from this warm-up/.test(t)));

console.log('4. guided');
h.click('flow-go', { b: 'warm' });
page = K.parseTags(h.html());
const steps = F.clockOf(h.live().flow.warm.items, 'Warm-up');
ok('"Guide me" runs the moves not done on the workout clock, naming the first and counting the steps', !!page.$('.wc-clk-run') && /Warm-up/.test(page.$('.wc-clk-run').attrs['aria-label'])
  && page.$('.wc-clk-round').text === 'First: ' + steps.clock.steps[0].name + ' · 1 of ' + steps.clock.steps.length && !page.$('[data-coach-action="flow-go"]'), page.$('.wc-clk-round') && page.$('.wc-clk-round').text);
now += (5 + steps.clock.steps[0].work + 1) * 1000; tick();
html = h.html();
const cur = K.parseTags(html).$('[aria-current="step"]');
ok('as it runs, the move on now is marked (in the changeover: the next one)', !!cur && html.indexOf('aria-current="step"') < html.indexOf('data-k="' + steps.stepOf[1] + '"') && html.indexOf('aria-current="step"') > html.indexOf('data-k="' + steps.stepOf[0] + '"'));
h.click('clk-stop');
lf = h.live().flow;
ok('stopped after the first move: that move is ticked, the rest are not', lf.warm.items[1].done === true && lf.warm.items.slice(2).every((x) => !x.done), J(lf.warm.items.map((x) => x.done)));
h.click('flow-go', { b: 'warm' });
now += (T.totalSecs(F.clockOf(h.live().flow.warm.items, 'W').clock) + 1) * 1000; tick();
ok('run to the end: every move is ticked and the warm-up folds to one line', h.live().flow.warm.items.every((x) => x.done) && /wc-flow-fold[^"]*" data-wc-block="warm"/.test(h.html()) && h.toasts.some((t) => /Warm-up done/.test(t)));
ok('a guided block is not logged as a Timer block', !(h.live().clocks || []).length);

console.log('5. skipping, finishing, next time');
h.click('flow-skip', { b: 'cool' });
ok('Skip folds the cool-down to "skipped"', /data-coach-action="flow-open" data-b="cool"[^>]*skipped/.test(h.html()) || /Cool-down<\/span><span class="wc-ex-sum">skipped/.test(h.html()));
h.click('flow-open', { b: 'cool' });
ok('...and it can be opened again to do after all', !!K.parseTags(h.html()).$('[data-coach-action="flow-skip"][data-b="cool"]') && h.live().flow.cool.skipped === false);
h.click('flow-done', { b: 'cool', k: 0 });
h.click('done', { i: 0, s: 0 });
h.finish();
const s0 = h.saved()[0];
ok('Finish keeps how much of each was done and which moves', s0 && s0.warmup && s0.warmup.done === 6 && s0.warmup.of === 6 && s0.warmup.moves[0] === 'Jumping jacks' && s0.cooldown.done === 1 && s0.cooldown.of === 4 && !s0.cooldown.skipped, J([s0 && s0.warmup, s0 && s0.cooldown]));
const kept = h.settings();
const h2 = mk(h.store, { nbd_ds_coach: kept });   // a harness on the same store re-writes the settings it boots with
h2.click('start');
ok('the next workout starts from his usual warm-up, with nothing ticked', J(ids(h2.live().flow.warm.items)) === J(kept.warmList.map((x) => x.id)) && h2.live().flow.warm.items.every((x) => !x.done));

console.log('6. settings');
h2.click('flow-forget', { b: 'warm' });
h2.click('set-flowlen', { val: 'short' });
ok('back to the coach\'s picks, and Short: an untouched block is re-made at the new length', h2.settings().warmList.length === 0 && h2.live().flow.warm.items.length === 3 && h2.live().flow.cool.items.length === 3);
h2.click('flow-done', { b: 'cool', k: 0 });
h2.click('set-coolblock', { val: 'off' });
h2.click('set-warmblock', { val: 'off' });
ok('turned off: an untouched block goes, one he has started stays', h2.live().flow.warm === null && h2.live().flow.cool.items[0].done === true && !/data-wc-block="warm"><\/div>/.test(h2.html()) === false);
const off = mk(null, { nbd_ds_workouts: [], nbd_ds_coach: { coolBlock: false } });
off.click('start');
ok('with the cool-down off a new workout has only the warm-up', !!off.live().flow.warm && off.live().flow.cool === null && !/data-coach-action="flow-done" data-b="cool"/.test(off.html()));
const midway = mk(null, { nbd_ds_workouts: [] });
midway.click('start');
const mw = midway.live();
delete mw.flow; mw.exercises[0].sets[0].done = true; mw.exercises[0].sets[0].reps = '5';
const late = mk(null, { nbd_ds_workouts: [], nbd_ds_coach_live: mw });
late.click('open');
ok('a workout already under way (sets logged before this update) gets a cool-down but no warm-up', late.live().flow.warm === null && !!late.live().flow.cool);

console.log('7. a move done on each side');
const sides = mk(null, { nbd_ds_workouts: [], nbd_ds_coach: { warmList: [{ id: 'w_leg_swings' }, { id: 'w_cat_cow' }] } });
sides.click('start');
sides.click('flow-go', { b: 'warm' });
now += (5 + 30 + 2) * 1000; tick();   // the left side done, into the changeover before the right
sides.click('clk-stop');
ok('stopped between the two sides: the move is not ticked (it needs both)', sides.live().flow.warm.items.every((x) => !x.done), J(sides.live().flow.warm.items));
const noMod = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-12-03' });
noMod.click('start');
ok('control: without the module there is no warm-up or cool-down', !/wc-flow/.test(noMod.html()) && !noMod.live().flow);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
