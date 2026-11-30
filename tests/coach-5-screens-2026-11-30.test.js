/**
 * tests/coach-5-screens-2026-11-30.test.js
 *
 * coach-5 on the real Workout Coach screen (docs/pro/daily-success/js/workout-coach.js) with coach-program-logic.js, in the vm
 * harness (tests/helpers/coach-ui-harness.js):
 *   1. an old settings object keeps working as it is (rotation, equipment, plates), nothing is written just by reading it, and the
 *      first save stores the program with every old key kept and in step
 *   2. gym profiles: Add gym starts as a copy and is put in use; the equipment chips change only the gym in use; one tap on the card
 *      switches back; a workout is built from the gym in use; the last gym cannot go; Remove needs two taps
 *   3. his own day and rotation: the editors refuse a blank name and a built-in's name; a saved rotation is put in use; the card's
 *      next day follows it; his day is built with his fixed lift first
 *   4. a fixed lift this gym cannot do: the coach fills the slot from its movement and says so
 *   5. removing a day: two taps, it leaves the rotation, and a workout logged on it keeps its name in the history
 *   6. review fixes (2026-11-30): the built-in rotation an older copy reads is kept through saves; rotation names cannot clash (a new
 *      one or a rename); a routine on his own day survives a reload; removing a day says which rotation goes with it; the setup's
 *      flag does not reset his rotation
 *
 * Run: node tests/coach-5-screens-2026-11-30.test.js
 */
'use strict';

const { makeHarness } = require('./helpers/coach-ui-harness');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const LOAD = ['coach-edit-logic.js', 'coach-progress-logic.js', 'coach-program-logic.js'];
const TODAY = '2026-11-30';
const T0 = new Date(2026, 10, 29, 18).getTime();
const sess = (id, date, split, exs) => ({ id, date, split, startedAt: T0 - 3600000, finishedAt: T0, mt: T0,
  exercises: exs.map(([exId, slot, sets]) => ({ exId, name: exId, slot, repRange: [8, 12], sets: sets.map(([weight, reps]) => ({ weight, reps, rpe: '', done: true })) })) });
const harness = (o) => makeHarness(Object.assign({ load: LOAD, today: TODAY, fitness: true }, o));
const field = (h, name, value, data, type) => h.fire(type || 'input', { type: type || 'input', target: { value: String(value), dataset: Object.assign({ coachField: name }, data || {}) } });
const pick = (h, name, value, data) => field(h, name, value, data, 'change');

console.log('\n1. an old settings object');
{
  const OLD = { setupDone: true, rotation: 'ul', equip: ['barbell', 'dumbbell'], plates: { bar: 35, plates: [45, 25, 10, 5] }, warmups: false, restAlert: 'sound', custom_thing: 7 };
  const h = harness({ storage: { nbd_ds_coach: OLD } });
  ok('the card follows the old rotation', /Next in your rotation: <b>Upper<\/b>/.test(h.card()), h.card().slice(0, 300));
  ok('reading it writes nothing', JSON.stringify(h.settings()) === JSON.stringify(OLD));
  h.click('start');
  ok('the workout uses only the old equipment', h.live().split === 'upper' && h.live().exercises.every((x) => ['barbell', 'dumbbell'].includes(h.sandbox.NBDCoach.BY_ID[x.exId].equip)), JSON.stringify(h.live().exercises.map((x) => x.exId)));
  h.click('set-restalert', { val: 'both' });
  const s = h.settings();
  ok('the first save stores the program', s.program && s.program.v === 1 && s.program.rotation === 'ul' && s.program.profiles.length === 1 && JSON.stringify(s.program.profiles[0].equip) === JSON.stringify(['barbell', 'dumbbell']) && s.program.profiles[0].plates.bar === 35, JSON.stringify(s.program));
  ok('every old key kept and in step', s.rotation === 'ul' && JSON.stringify(s.equip) === JSON.stringify(['barbell', 'dumbbell']) && s.plates.bar === 35 && s.warmups === false && s.restAlert === 'both' && s.custom_thing === 7, JSON.stringify(s));
}

console.log('\n2. gym profiles');
{
  const h = harness({ storage: { nbd_ds_coach: { setupDone: true } } });
  h.click('settings-open');
  ok('the Gyms section is in Coach settings', /Gyms<\/div>/.test(h.html()) && /data-coach-action="gym-add"/.test(h.html()));
  h.click('gym-add');
  ok('no name: refused', h.toasts.pop() === 'Type a name for the gym first' && h.settings().program == null);
  field(h, 'gym-name', 'Home');
  h.click('gym-add');
  let p = h.settings().program;
  const home = p.profiles.find((g) => g.name === 'Home');
  ok('Home added as a copy and put in use', home && p.profile === home.id && home.equip.length === 5, JSON.stringify(p.profiles));
  ['barbell', 'cable', 'machine'].forEach((e) => h.click('toggle-equip', { val: e }));
  h.click('toggle-plate', { val: 45 });
  p = h.settings().program;
  const main = p.profiles.find((g) => g.id === 'gym_main'), home2 = p.profiles.find((g) => g.id === home.id);
  ok('the chips changed only Home', JSON.stringify(home2.equip) === JSON.stringify(['dumbbell', 'bodyweight']) && !home2.plates.plates.includes(45) && main.equip.length === 5 && main.plates.plates.includes(45), JSON.stringify(p.profiles));
  ok('the old fields follow the gym in use', JSON.stringify(h.settings().equip) === JSON.stringify(['dumbbell', 'bodyweight']));
  h.click('close');
  ok('the card offers the switch', /data-coach-action="gym-pick" data-val="gym_main"/.test(h.card()));
  h.click('start');
  ok('Home builds with dumbbells and bodyweight only', h.live().exercises.every((x) => ['dumbbell', 'bodyweight'].includes(h.sandbox.NBDCoach.BY_ID[x.exId].equip)), JSON.stringify(h.live().exercises.map((x) => x.exId)));
  h.click('discard'); h.click('discard');
  h.click('gym-pick', { val: 'gym_main' });
  ok('one tap: back at the main gym, everything on again', h.settings().program.profile === 'gym_main' && h.settings().equip.length === 5 && h.toasts.includes('Gym: My gym'));
  h.click('settings-open');
  h.click('gym-del', { id: 'gym_main' });
  ok('Remove needs a second tap', h.settings().program.profiles.length === 2);
  h.click('gym-del', { id: 'gym_main' });
  ok('removed; Home is in use', h.settings().program.profiles.length === 1 && h.settings().program.profile === home.id);
  ok('the last gym has no Remove', !/data-coach-action="gym-del"/.test(h.html()));
}

console.log('\n3. his own day and rotation');
const PUSHED = [sess('p1', '2026-11-29', 'push', [['bb_bench', 0, [[185, 6]]]])];
{
  const h = harness({ storage: { nbd_ds_coach: { setupDone: true, rotation: 'ul' }, nbd_ds_workouts: PUSHED } });
  h.click('settings-open');
  h.click('day-new');
  ok('the day editor opens with one slot', /New day/.test(h.html()) && /data-coach-field="plan-slot"/.test(h.html()));
  ok('a slot this gym can fill raises no warning', !/Nothing at this gym fits/.test(h.html()) && !/Not possible at this gym/.test(h.html()));
  h.click('plan-save');
  ok('no name: refused', /Give it a name/.test(h.html()));
  field(h, 'plan', 'Push');
  h.click('plan-save');
  ok('a built-in name: refused', /already a day called Push/.test(h.html()));
  field(h, 'plan', 'Arms');
  pick(h, 'plan-slot', 'l:bb_curl', { i: 0, k: 'what' });
  pick(h, 'plan-slot', '6-10', { i: 0, k: 'reps' });
  pick(h, 'plan-slot', '4', { i: 0, k: 'sets' });
  h.click('slot-add');
  pick(h, 'plan-slot', 'p:triceps', { i: 1, k: 'what' });
  h.click('plan-save');
  const day = (h.settings().program.days || []).find((d) => d.name === 'Arms');
  ok('Arms saved with a fixed curl and a triceps slot', day && day.slots[0].lift === 'bb_curl' && day.slots[0].sets === 4 && day.slots[0].reps.join('-') === '6-10' && day.slots[1].pattern === 'triceps', JSON.stringify(day));
  ok('it is listed under My days', /<b>Arms<\/b> · 2 slots/.test(h.html()), h.html().slice(0, 300));
  h.click('rot-new');
  h.click('plan-save');
  ok('a rotation needs a name and days', /Give it a name/.test(h.html()));
  field(h, 'plan', 'Push and arms');
  pick(h, 'rot-add', 'push'); pick(h, 'rot-add', day.id);
  h.click('plan-save');
  const p = h.settings().program, rot = p.rotations.find((r) => r.name === 'Push and arms');
  ok('saved and put in use', rot && p.rotation === rot.id && rot.days.join() === 'push,' + day.id, JSON.stringify(p));
  ok('old copies of the app keep the built-in rotation they had', h.settings().rotation === 'ul', h.settings().rotation);
  h.click('set-restalert', { val: 'sound' });
  ok('...through a later settings save too', h.settings().rotation === 'ul' && h.settings().program.rotation === rot.id, JSON.stringify([h.settings().rotation, h.settings().program.rotation]));
  h.click('close');
  ok('after a push day, Arms is next', /Next in your rotation: <b>Arms<\/b>/.test(h.card()), h.card().slice(0, 300));
  h.click('start');
  const live = h.live();
  ok('Arms is built with the curl first, 4 sets of 6-10', live.split === day.id && live.exercises[0].exId === 'bb_curl' && live.exercises[0].repRange.join('-') === '6-10' && live.exercises[0].sets.filter((x) => !x.warm).length === 4, JSON.stringify(live.exercises.map((x) => [x.exId, x.repRange])));
  ok('the logger names the day', /Arms day/.test(h.html()));
}

console.log('\n4. a fixed lift this gym cannot do');
{
  const prog = { v: 1, days: [{ id: 'day_arms', name: 'Arms', slots: [{ pattern: 'biceps', lift: 'bb_curl', reps: [8, 12], sets: 3 }] }], rotations: [{ id: 'rot_a', name: 'A', days: ['day_arms'] }], rotation: 'rot_a',
    profiles: [{ id: 'gym_home', name: 'Home', equip: ['dumbbell'], plates: { bar: 45, plates: [45, 25, 10, 5, 2.5] } }], profile: 'gym_home' };
  const h = harness({ storage: { nbd_ds_coach: { setupDone: true, program: prog } } });
  h.click('start');
  ok('a dumbbell curl fills it', h.live().exercises[0] && h.sandbox.NBDCoach.BY_ID[h.live().exercises[0].exId].equip === 'dumbbell', JSON.stringify(h.live().exercises));
  ok('and it says so', h.toasts.some((t) => /can't be done at this gym/.test(t)), h.toasts.join(' | '));
  h.click('discard'); h.click('discard'); h.click('settings-open'); h.click('day-edit', { id: 'day_arms' });
  ok('the day editor warns about that slot', /Not possible at this gym/.test(h.html()), h.html().slice(0, 600));
}

console.log('\n5. removing a day');
{
  const prog = { v: 1, days: [{ id: 'day_arms', name: 'Arms', slots: [{ pattern: 'biceps', reps: [8, 12], sets: 3 }] }], rotations: [{ id: 'rot_a', name: 'A', days: ['push', 'day_arms'] }], rotation: 'rot_a', profiles: [], profile: '' };
  const W = [sess('a1', '2026-11-29', 'day_arms', [['db_curl', 0, [[30, 10]]]])];
  const h = harness({ storage: { nbd_ds_coach: { setupDone: true, program: prog }, nbd_ds_workouts: W } });
  h.click('settings-open');
  h.click('day-del', { id: 'day_arms' });
  ok('the first tap only asks', /Tap again/.test(h.html()) && !(h.settings().program && h.settings().program.days[0].hidden));
  h.click('day-del', { id: 'day_arms' });
  const p = h.settings().program;
  ok('hidden, and out of the rotation', p.days[0].hidden === true && p.rotations[0].days.join() === 'push', JSON.stringify(p));
  ok('gone from My days', !/<b>Arms<\/b>/.test(h.html()));
  h.click('close'); h.click('hist-open');
  ok('the logged workout keeps its name', /Arms<\/span>/.test(h.html()), h.html().slice(0, 600));
}

console.log('\n6. review fixes');
{
  const prog = { v: 1, days: [{ id: 'day_arms', name: 'Arms', slots: [{ pattern: 'biceps', reps: [8, 12], sets: 3 }] }],
    rotations: [{ id: 'rot_a', name: 'A', days: ['day_arms'] }, { id: 'rot_b', name: 'B', days: ['legs'] }], rotation: 'rot_a', profiles: [], profile: '' };
  const h = harness({ storage: { nbd_ds_coach: { setupDone: true, rotation: 'ul', program: prog } } });
  h.click('settings-open');
  h.click('rot-new'); field(h, 'plan', 'b'); pick(h, 'rot-add', 'pull'); h.click('plan-save');
  ok('a new rotation with a name in use: refused', /already a rotation called b/.test(h.html()) && h.settings().program.rotations.length === 2 && h.settings().program.rotations[1].days.join() === 'legs', h.html().slice(-400));
  h.click('plan-cancel');
  h.click('rot-edit', { id: 'rot_a' }); field(h, 'plan', 'B'); h.click('plan-save');
  ok('renaming onto another rotation: refused, both kept', /already a rotation called B/.test(h.html()) && h.settings().program.rotations.length === 2 && h.settings().program.rotations[0].name === 'A');
  h.click('plan-cancel');
  h.click('day-del', { id: 'day_arms' });
  ok('removing a day says the rotation that goes with it', /rotation A goes too/.test(h.html()), h.html().slice(0, 200));

  const ROUT = [{ id: 'r1', name: 'Arms quick', split: 'day_arms', lifts: [{ exId: 'bb_curl', name: 'Barbell Curl', slot: 0, sets: 3 }] }];
  const h2 = harness({ storage: { nbd_ds_coach: { setupDone: true, program: prog }, nbd_ds_coach_routines: ROUT } });
  ok('a routine on his own day is on the card after a reload', /Arms quick/.test(h2.card()), h2.card().slice(0, 400));
  h2.click('routine-start', { id: 'r1' });
  ok('...and starts', h2.live() && h2.live().split === 'day_arms' && h2.live().exercises[0].exId === 'bb_curl');

  const h3 = harness({ firstRun: true, storage: { nbd_ds_coach: { rotation: 'ppl', equip: ['barbell'], program: prog } } });
  h3.click('start');
  h3.click('setup-skip');
  ok('the setup flag leaves his rotation in use', h3.settings().setupDone === true && h3.settings().program.rotation === 'rot_a', JSON.stringify(h3.settings().program && h3.settings().program.rotation));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
