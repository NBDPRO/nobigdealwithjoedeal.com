/**
 * tests/coach-program-2026-11-29.test.js
 *
 * Joe's own rotations, split days and gym profiles (docs/pro/daily-success/js/coach-program-logic.js). The three built-in
 * rotations and six built-in days are read from the coach and expressed in the same model, and must behave EXACTLY as they do
 * today: buildDay is pinned against NBDCoach.buildSession, nextDay against nextSplit, swapOptionsFor against swapOptions, and the
 * migration against today's settings() reading. Then his own days, rotations and gyms on top. Drives the real coach.
 *
 * Run: node tests/coach-program-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const COACH = path.join(DIR, 'workout-coach-logic.js');
const C = require(COACH);
const P = require(path.join(DIR, 'coach-program-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };
const o = { coach: C };
const TODAY = '2026-11-29';
const addDays = (dk, n) => { const p = dk.split('-').map(Number); const d = new Date(p[0], p[1] - 1, p[2] + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const done = (built, id, n) => ({ id, date: built.date, split: built.split, startedAt: 1e12, finishedAt: 1e12 + n * 1000,
  exercises: built.exercises.map((x) => ({ exId: x.exId, name: x.name, slot: x.slot, repRange: x.repRange, sets: x.sets.filter((s) => !s.warm).map(() => ({ weight: 100 + n * 5, reps: x.repRange[0] + (n % 3), rpe: 8, done: true })) })) });
// A real training history: n workouts through a rotation, each built by the coach and "finished".
function simulate(n, rotation) {
  const hist = [];
  for (let i = 0; i < n; i++) hist.push(done(C.buildSession(C.nextSplit(hist, rotation), hist, { today: addDays('2026-10-01', i * 2), seed: i + 1 }), 's' + i, i));
  return hist;
}
const HIST = simulate(14, 'ppl').concat(simulate(6, 'ul').map((s, i) => Object.assign({}, s, { id: 'u' + i, date: addDays('2026-11-01', i * 2) })));
const ARMS = { name: 'Arms', slots: [{ lift: 'bb_curl', reps: [8, 12], sets: 4, anchor: true }, { pattern: 'triceps', reps: [10, 15], sets: 3 }, { pattern: 'biceps', reps: [12, 20], sets: 3 }, { pattern: ['lateral', 'rear_delt'], reps: [15, 30], sets: 2 }] };
const HOME = { name: 'Home', equip: ['dumbbell', 'bodyweight'], plates: { bar: 35, plates: [25, 10, 5] } };

console.log('\n1. the built-in days and rotations, in the new model');
{
  const days = P.builtinDays(o), rots = P.builtinRotations(o);
  ok('six days, the coach\'s own, in its order', same(days.map((d) => d.id), ['push', 'pull', 'legs', 'upper', 'lower', 'full']) && same(days.map((d) => d.id), Object.keys(C.SPLITS)) && days.every((d) => d.builtin === true));
  ok('each with its name and EXACTLY its slots', days.every((d) => d.name === C.SPLITS[d.id].label && same(d.slots, C.SPLITS[d.id].slots)));
  ok('three rotations with the settings panel\'s names', same(rots.map((r) => [r.id, r.name, r.days]), [['ppl', 'Push / Pull / Legs', ['push', 'pull', 'legs']], ['ul', 'Upper / Lower', ['upper', 'lower']], ['full', 'Full Body', ['full']]]) && rots.every((r) => same(r.days, C.ROTATIONS[r.id])));
  const before = JSON.stringify([C.SPLITS, C.ROTATIONS]);
  days[0].slots[0].reps[0] = 99; days[0].slots.pop(); rots[0].days.push('x');
  ok('they are copies: changing one does not change the coach', JSON.stringify([C.SPLITS, C.ROTATIONS]) === before);
  const m = P.model(null, o);
  ok('with nothing stored the model is the built-ins, Push / Pull / Legs in use, one gym with everything', m.days.length === 6 && m.rotations.length === 3 && m.rotation.id === 'ppl' && m.profiles.length === 1
    && same(m.profile, { id: 'gym_main', name: 'My gym', equip: C.EQUIP, plates: C.DEFAULT_PLATES }), JSON.stringify(m.profile));
  ok('with no coach it answers empty instead of throwing', P.builtinDays({}).length === 0 && P.model(null, {}).days.length === 0 && P.buildDay(days[1], [], {}) === null && P.nextDay([], null, {}) === null && same(P.migrate({ a: 1 }, {}), { a: 1 }));
}

console.log('\n2. a built-in day is built exactly as the coach builds it today');
{
  const OPTS = [{}, { equip: ['dumbbell', 'bodyweight'] }, { warmups: true, plates: { bar: 35, plates: [25, 10, 5] } }, { avoid: { patterns: ['h_push', 'squat'], exercises: ['lat_pulldown'] } }, { reroll: true }, { freshness: 'fresh' },
    { freshness: 'steady', bias: ['back', 'hams'] }, { exclude: ['bb_bench', 'back_squat', 'pullup'] }, { equip: ['bodyweight'], warmups: true }];
  let n = 0; const diff = [];
  Object.keys(C.SPLITS).forEach((k) => [1, 7, 99].forEach((seed) => [[], HIST].forEach((hist, h) => OPTS.forEach((x, xi) => {
    n++;
    const mine = P.buildDay(P.dayById(null, k, o), hist, Object.assign({ coach: C, today: TODAY, seed }, x));
    const coach = C.buildSession(k, hist, Object.assign({ today: TODAY, seed }, x));
    if (!same(mine, coach)) diff.push([k, seed, h, xi].join('/'));
  }))));
  ok(n + ' day / seed / history / option cases equal NBDCoach.buildSession', diff.length === 0 && n === 324, diff.slice(0, 6).join(' '));
  const flat = ['2026-11-10', '2026-11-15', '2026-11-20'].map((date, i) => ({ id: 'f' + i, date, split: 'push', startedAt: 1e12, finishedAt: 1e12 + i,
    exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], sets: [{ weight: 185, reps: 5, rpe: 8, done: true }] }] }));
  const thin = { today: TODAY, freshness: 'steady', plates: { bar: 45, plates: [45] } };
  const stalled = P.buildDay(P.dayById(null, 'push', o), flat, Object.assign({ coach: C }, thin));
  ok('a stalled lift carries the deload weight THIS gym\'s plates can make (45s only: 135, not 165)', same(stalled, C.buildSession('push', flat, thin)) && stalled.exercises[0].exId === 'bb_bench'
    && stalled.exercises[0].target.stall.deloadWeight === 135 && C.buildSession('push', flat, { today: TODAY, freshness: 'steady' }).exercises[0].target.stall.deloadWeight === 165, JSON.stringify(stalled.exercises[0].target));
  ok('the cases are not trivially empty', C.buildSession('push', HIST, { today: TODAY, seed: 1 }).exercises.length === 6 && C.buildSession('push', HIST, { today: TODAY, seed: 1, equip: ['bodyweight'] }).exercises.length < 6);
  let m = 0; const sdiff = [];
  Object.keys(C.SPLITS).forEach((k) => C.SPLITS[k].slots.forEach((_, i) => [[], ['bb_bench', 'pullup']].forEach((cur) => [{}, { equip: ['dumbbell'], limit: 3 }, { avoid: { patterns: ['biceps'] } }].forEach((x) => {
    m++;
    if (!same(P.swapOptionsFor(P.dayById(null, k, o), i, cur, HIST, Object.assign({ coach: C, today: TODAY }, x)), C.swapOptions(k, i, cur, HIST, Object.assign({ today: TODAY }, x)))) sdiff.push(k + '/' + i);
  }))));
  ok(m + ' swap lists equal NBDCoach.swapOptions', sdiff.length === 0 && m === 216, sdiff.slice(0, 6).join(' '));
  ok('a slot that does not exist has no swaps', P.swapOptionsFor(P.dayById(null, 'push', o), 99, [], HIST, o).length === 0 && P.swapOptionsFor(null, 0, [], HIST, o).length === 0);
}

console.log('\n3. the next day: the coach\'s answer for the built-ins, and right when a day appears twice');
{
  const rng = C.rngFrom(42);
  const KEYS = ['push', 'pull', 'legs', 'upper', 'lower', 'full', 'day_x'];
  const rand = Array.from({ length: 60 }, (_, i) => ({ id: 'r' + i, date: addDays('2026-10-01', Math.floor(rng() * 20)), split: KEYS[Math.floor(rng() * KEYS.length)],
    finishedAt: rng() < 0.15 ? 0 : 1e12 + Math.floor(rng() * 1e6), deleted: rng() < 0.1 || undefined, exercises: [] }));
  let n = 0; const diff = [];
  for (let len = 0; len <= rand.length; len++) ['ppl', 'ul', 'full'].forEach((r) => { n++; if (P.nextDay(rand.slice(0, len), { rotation: r }, o) !== C.nextSplit(rand.slice(0, len), r)) diff.push(r + '@' + len); });
  ok(n + ' histories (deleted, unfinished, same-day and off-rotation workouts mixed in) equal NBDCoach.nextSplit', diff.length === 0 && n === 183, diff.slice(0, 8).join(' '));
  const w = (id, date, split, finishedAt, x) => Object.assign({ id, date, split, finishedAt, exercises: [] }, x || {});
  const EDGE = [
    ['a deleted workout does not move the rotation', [w('a', '2026-10-01', 'push', 5), w('b', '2026-10-02', 'pull', 6, { deleted: true })], 'pull'],
    ['nor does one that was never finished', [w('a', '2026-10-01', 'push', 5), w('b', '2026-10-02', 'pull', 0)], 'pull'],
    ['two on one day: the one finished later is the latest, whatever order they are stored in', [w('a', '2026-10-01', 'push', 1000), w('b', '2026-10-01', 'pull', 2000)], 'legs'],
    ['and the other way round', [w('b', '2026-10-01', 'pull', 2000), w('a', '2026-10-01', 'push', 1000)], 'legs'],
    ['an older day stored last is still older', [w('b', '2026-10-05', 'legs', 5), w('a', '2026-10-01', 'push', 9)], 'push'],
    ['a day outside the rotation is skipped', [w('a', '2026-10-01', 'push', 5), w('b', '2026-10-02', 'upper', 6)], 'pull'],
  ];
  const ebad = EDGE.filter(([, hist, want]) => P.nextDay(hist, { rotation: 'ppl' }, o) !== want || C.nextSplit(hist, 'ppl') !== want);
  ok(EDGE.length + ' edge cases, each with the coach\'s own answer: ' + EDGE.map((e) => e[0]).join('; '), ebad.length === 0, ebad.map((e) => e[0] + ' -> ' + P.nextDay(e[1], { rotation: 'ppl' }, o)).join(' | '));
  ok('the random history really has those cases', rand.some((s) => s.deleted) && rand.some((s) => !s.finishedAt) && rand.some((s) => s.split === 'day_x') && new Set(rand.map((s) => s.date)).size < rand.length);

  const v = P.validate({ days: [ARMS], rotations: [{ name: 'Five day', days: ['push', 'pull', 'legs', 'day_arms', 'upper'] }, { name: 'Legs twice', days: ['legs', 'push', 'legs', 'pull'] }], rotation: 'rot_five_day' }, o);
  ok('his own 5-day rotation is valid as typed', v.ok && same(v.program.rotations.map((r) => r.id), ['rot_five_day', 'rot_legs_twice']), JSON.stringify(v.problems));
  const walk = (program, steps, extra) => { const hist = []; const got = []; for (let i = 0; i < steps; i++) { const d = P.nextDay(hist, program, o); got.push(d); hist.push({ id: 'w' + i, date: addDays('2026-10-01', i), split: d, finishedAt: 1e12 + i, exercises: [] }); if (extra && i % 3 === 1) hist.push({ id: 'x' + i, date: addDays('2026-10-01', i), split: extra, finishedAt: 1e12 + i + 0.5, exercises: [] }); } return got; };
  ok('it walks his five days in his order and wraps', same(walk(v.program, 12), ['push', 'pull', 'legs', 'day_arms', 'upper', 'push', 'pull', 'legs', 'day_arms', 'upper', 'push', 'pull']));
  const twice = P.choose(v.program, { rotation: 'rot_legs_twice' }, o);
  ok('legs, push, legs, pull: after the SECOND legs comes pull, not push again', same(walk(twice, 10), ['legs', 'push', 'legs', 'pull', 'legs', 'push', 'legs', 'pull', 'legs', 'push']));
  ok('control: the coach\'s own nextSplit would loop legs, push, legs, push', (() => { const hist = []; const got = []; for (let i = 0; i < 4; i++) { const r = ['legs', 'push', 'legs', 'pull']; const last = hist[hist.length - 1]; const d = last ? r[(r.indexOf(last) + 1) % 4] : r[0]; got.push(d); hist.push(d); } return same(got, ['legs', 'push', 'legs', 'push']); })());
  ok('a workout from outside the rotation in between does not move his place', same(walk(twice, 8, 'upper'), ['legs', 'push', 'legs', 'pull', 'legs', 'push', 'legs', 'pull']));
  ok('nothing logged yet: the first day of the rotation', P.nextDay([], twice, o) === 'legs' && P.nextDay(null, v.program, o) === 'push');
  ok('a rotation of one day repeats it', same(walk({ rotation: 'full' }, 3), ['full', 'full', 'full']));
}

console.log('\n4. his own day: fixed lifts and movements');
{
  const program = P.upsertDay(null, ARMS, o);
  const day = P.dayById(program, 'day_arms', o);
  ok('it is stored under its own id with clean slots', day && day.name === 'Arms' && same(day.slots, [{ pattern: 'biceps', reps: [8, 12], sets: 4, anchor: true, lift: 'bb_curl' }, { pattern: 'triceps', reps: [10, 15], sets: 3, anchor: false },
    { pattern: 'biceps', reps: [12, 20], sets: 3, anchor: false }, { pattern: ['lateral', 'rear_delt'], reps: [15, 30], sets: 2, anchor: false }]), JSON.stringify(day && day.slots));
  const b = P.buildDay(day, HIST, { coach: C, today: TODAY, seed: 3 });
  ok('built as a workout of that day: its id, its name, one lift per slot', b.split === 'day_arms' && b.label === 'Arms' && b.date === TODAY && same(b.exercises.map((x) => x.slot), [0, 1, 2, 3]) && b.swapped === undefined);
  ok('the fixed lift is the one he chose', b.exercises[0].exId === 'bb_curl' && b.exercises[0].name === 'Barbell Curl');
  ok('the movement slots are filled by the coach, never with a lift already in the workout', C.BY_ID[b.exercises[1].exId].pattern === 'triceps' && C.BY_ID[b.exercises[2].exId].pattern === 'biceps' && b.exercises[2].exId !== 'bb_curl'
    && ['lateral', 'rear_delt'].includes(C.BY_ID[b.exercises[3].exId].pattern) && new Set(b.exercises.map((x) => x.exId)).size === 4);
  ok('each lift carries the slot\'s rep range, set count and a real target', same(b.exercises.map((x) => [x.repRange, x.sets.filter((s) => !s.warm).length]), [[[8, 12], 4], [[10, 15], 3], [[12, 20], 3], [[15, 30], 2]]) && b.exercises.every((x) => x.target && 'reps' in x.target));
  ok('a 15-30 rep slot is kept as 15-30 (high-rep days are never capped)', same(b.exercises[3].repRange, [15, 30]) && b.exercises[3].target.reps === 15);
  const home = P.buildDay(day, HIST, { coach: C, today: TODAY, seed: 3, equip: HOME.equip });
  ok('in a gym with no barbell the fixed lift falls back to its movement, and says so', home.swapped === 1 && home.exercises[0].exId !== 'bb_curl' && C.BY_ID[home.exercises[0].exId].pattern === 'biceps' && HOME.equip.includes(C.BY_ID[home.exercises[0].exId].equip));
  ok('everything built there is something that gym has', home.exercises.every((x) => HOME.equip.includes(C.BY_ID[x.exId].equip)));
  const avoided = P.buildDay(day, HIST, { coach: C, today: TODAY, seed: 3, avoid: { patterns: [], exercises: ['bb_curl'] } });
  ok('a fixed lift he is avoiding is not offered either', avoided.swapped === 1 && avoided.exercises.every((x) => x.exId !== 'bb_curl'));
  const excl = P.buildDay(day, HIST, { coach: C, today: TODAY, seed: 3, exclude: ['bb_curl'] });
  ok('a lift the caller rules out for today is not used, fixed or not', excl.swapped === 1 && excl.exercises.every((x) => x.exId !== 'bb_curl') && excl.exercises.length === 4);
  const twin = P.buildDay({ id: 'day_t', name: 'T', slots: [{ lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }, { lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }] }, HIST, { coach: C, today: TODAY });
  ok('the same fixed lift twice in a day is used once; the second slot gets another lift', twin.exercises.length === 2 && twin.exercises[0].exId === 'bb_curl' && twin.exercises[1].exId !== 'bb_curl' && twin.swapped === 1);
  const benchDay = { id: 'day_b', name: 'B', slots: [{ lift: 'bb_bench', pattern: 'h_push', reps: [5, 8], sets: 4, anchor: true }, { pattern: 'triceps', reps: [10, 15], sets: 3, anchor: false }] };
  const warm = P.buildDay(benchDay, [done({ date: '2026-11-20', split: 'day_b', exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], sets: [{}, {}, {}] }] }, 'a1', 17)], { coach: C, today: TODAY, warmups: true });
  ok('the anchor slot gets the coach\'s warm-ups once there is a weight to warm up to', warm.exercises[0].target.weight === 185 && same(warm.exercises[0].sets, C.setsFor(benchDay.slots[0], 'bb_bench', warm.exercises[0].target, 4, { warmups: true }))
    && warm.exercises[0].sets.filter((s) => s.warm).length === 4 && warm.exercises[1].sets.every((s) => !s.warm));
  const steal = P.buildDay({ id: 'day_s', name: 'S', slots: [{ pattern: 'biceps', reps: [8, 12], sets: 3, anchor: true }, { lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }] }, [], { coach: C, today: TODAY });
  ok('a movement slot earlier in the day never takes the lift he fixed for a later slot', steal.exercises[1].exId === 'bb_curl' && steal.exercises[0].exId !== 'bb_curl' && steal.swapped === undefined, JSON.stringify(steal.exercises.map((x) => x.exId)));
  ok('control: left to itself, that first slot would have opened on the barbell curl', C.pickForSlot({ pattern: 'biceps', reps: [8, 12], sets: 3, anchor: true }, 0, 'day_s', [], { today: TODAY }).id === 'bb_curl');
  const pat = P.upsertDay(null, { name: 'Pump', slots: [{ pattern: 'biceps', reps: [12, 20], sets: 3, anchor: true }, { pattern: 'triceps', reps: [12, 20], sets: 3 }] }, o);
  const pd = P.dayById(pat, 'day_pump', o);
  const first = P.buildDay(pd, [], { coach: C, today: '2026-11-01', freshness: 'steady' });
  const h1 = [done(first, 'p1', 1)];
  const second = P.buildDay(pd, h1, { coach: C, today: '2026-11-03', freshness: 'steady' });
  ok('the anchor is held from one workout of his day to the next, the other slot rotates', second.exercises[0].exId === first.exercises[0].exId && second.exercises[1].exId !== first.exercises[1].exId, JSON.stringify([first.exercises.map((x) => x.exId), second.exercises.map((x) => x.exId)]));
  ok('buildDay changes nothing it is given', (() => { const d = freeze(JSON.parse(JSON.stringify(day))); const h = freeze(JSON.parse(JSON.stringify(HIST))); return P.buildDay(d, h, freeze({ coach: C, today: TODAY, equip: ['dumbbell'] })) !== null; })());
}

console.log('\n5. what a gym can fill');
{
  const day = P.dayById(P.upsertDay(null, ARMS, o), 'day_arms', o);
  const full = P.dayCheck(day, { coach: C });
  ok('a full gym fills every slot and has his fixed lift', full.ok && full.empty.length === 0 && full.swapped.length === 0 && full.slots[0].liftOk === true && full.slots[1].lift === null && full.slots[1].liftOk === null && full.slots.every((s) => s.options > 0));
  const home = P.dayCheck(day, { coach: C, equip: HOME.equip });
  ok('dumbbells and bodyweight: the barbell curl is swapped for another curl, and there is no triceps lift at all', home.ok === false && same(home.empty, [1]) && same(home.swapped, [0]) && home.slots[0].liftOk === false && home.slots[0].options > 0 && home.slots[1].options === 0);
  const cable = P.dayCheck(day, { coach: C, equip: ['cable'] });
  ok('cables only: each biceps slot alone has an option, but there is ONE cable curl, so one slot is left over', cable.slots[0].options === 1 && cable.slots[2].options === 1 && same(cable.empty, [2]) && cable.ok === false, JSON.stringify(cable));
  const two = P.dayCheck({ slots: [{ pattern: ['lateral', 'rear_delt'], reps: [8, 12], sets: 3 }, { pattern: 'rear_delt', reps: [8, 12], sets: 3 }] }, { coach: C, equip: ['dumbbell'] });
  ok('a slot that can go two ways leaves the scarce lift for the slot that needs it', two.ok === true && same(two.empty, []), JSON.stringify(two));
  const aug = P.dayCheck({ slots: [{ pattern: ['squat', 'hinge'], reps: [8, 12], sets: 3 }, { pattern: 'squat', reps: [8, 12], sets: 3 }] }, { coach: C, equip: ['dumbbell'] });
  ok('dumbbells: the squat-or-hinge slot gives up the one dumbbell squat to the squat slot and takes the hinge', aug.ok === true && C.candidatesFor({ pattern: 'squat' }, { equip: ['dumbbell'] }).length === 1 && C.candidatesFor({ pattern: ['squat', 'hinge'] }, { equip: ['dumbbell'] })[0].pattern === 'squat', JSON.stringify(aug));
  const heldLift = P.dayCheck({ slots: [{ lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }, { pattern: 'biceps', reps: [8, 12], sets: 3 }] }, { coach: C, equip: ['barbell'] });
  ok('a movement slot cannot count on the lift he fixed elsewhere (barbell only: one curl, two slots)', same(heldLift.empty, [1]) && heldLift.slots[1].options === 1 && same(heldLift.swapped, []), JSON.stringify(heldLift));
  const dupFixed = P.dayCheck({ slots: [{ lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }, { lift: 'bb_curl', pattern: 'biceps', reps: [8, 12], sets: 3 }] }, { coach: C, equip: ['barbell'] });
  ok('the same fixed lift twice: the second is a swap, and with no other barbell curl it is left over', same(dupFixed.swapped, [1]) && same(dupFixed.empty, [1]) && dupFixed.slots[0].liftOk === true && dupFixed.slots[1].liftOk === false);
  const bw = P.dayCheck(day, { coach: C, equip: ['bodyweight'] });
  ok('bodyweight only: the slots with no bodyweight lift are named', bw.ok === false && same(bw.empty, [0, 1, 2, 3]) && bw.slots.every((s) => s.options === 0));
  const pushBw = P.dayCheck(P.dayById(null, 'push', o), { coach: C, equip: ['bodyweight'] });
  ok('the same check works for a built-in day (Push with bodyweight only: bench slot yes, the rest no)', pushBw.ok === false && pushBw.slots[0].options === 2 && same(pushBw.empty, [1, 2, 3, 4, 5]), JSON.stringify(pushBw));
  ok('the avoid list counts too', P.dayCheck(day, { coach: C, avoid: { patterns: ['triceps'], exercises: ['bb_curl'] } }).ok === false && same(P.dayCheck(day, { coach: C, avoid: { patterns: ['triceps'], exercises: ['bb_curl'] } }).empty, [1]) && same(P.dayCheck(day, { coach: C, avoid: { patterns: ['triceps'], exercises: ['bb_curl'] } }).swapped, [0]));
  ok('what it reports is what buildDay then does', [undefined, HOME.equip, ['bodyweight'], ['cable']].every((equip) => { const c = P.dayCheck(day, { coach: C, equip }); const b = P.buildDay(day, [], { coach: C, today: TODAY, equip }); return b.exercises.length === 4 - c.empty.length && (b.swapped || 0) === c.swapped.length; }));
  ok('junk in, a plain "no"', P.dayCheck(null, o).ok === false && P.dayCheck({ slots: 7 }, o).ok === false);
  const prog = P.choose(P.upsertProfile(P.upsertProfile(null, { name: 'Big gym', equip: C.EQUIP, plates: { bar: 45, plates: [45, 25, 10, 5, 2.5] } }, o), HOME, o), { profile: 'gym_home' }, o);
  ok('the gym in use gives the coach its equipment and its plates in one go', same(P.profileOpts(prog, o), { equip: ['dumbbell', 'bodyweight'], plates: { bar: 35, plates: [25, 10, 5] } }));
  ok('and those plates are what the per-side math uses', C.platesPerSide(95, P.profileOpts(prog, o).plates).text === C.platesPerSide(95, { bar: 35, plates: [25, 10, 5] }).text && C.platesPerSide(95, P.profileOpts(prog, o).plates).text !== C.platesPerSide(95).text);
}

console.log('\n6. cleaning what is stored');
{
  const T = [
    ['a day with no name', { days: [{ slots: [{ pattern: 'biceps' }] }] }, (p) => p.days.length === 0, /has no name/],
    ['a day with no usable slots', { days: [{ name: 'Empty', slots: [{ pattern: 'nope' }, 7, null] }] }, (p) => p.days.length === 0, /no usable slots/],
    ['a day named like a built-in', { days: [{ name: 'push', slots: [{ pattern: 'biceps' }] }] }, (p) => p.days.length === 0, /already a day called/],
    ['two days with one name', { days: [{ name: 'Arms', slots: [{ pattern: 'biceps' }] }, { name: 'ARMS', slots: [{ pattern: 'triceps' }] }] }, (p) => p.days.length === 1 && p.days[0].slots[0].pattern === 'biceps', /already a day called/],
    ['a day trying to take a built-in id', { days: [{ id: 'push', name: 'Mine', slots: [{ pattern: 'biceps' }] }] }, (p) => p.days[0].id === 'day_mine', null],
    ['an id with junk in it', { days: [{ id: 'day_<b>x</b>', name: 'Mine', slots: [{ pattern: 'biceps' }] }] }, (p) => p.days[0].id === 'day_bxb', null],
    ['two days asking for one id', { days: [{ id: 'day_a', name: 'One', slots: [{ pattern: 'biceps' }] }, { id: 'day_a', name: 'Two', slots: [{ pattern: 'biceps' }] }] }, (p) => same(p.days.map((d) => d.id), ['day_a', 'day_a_2']), null],
    ['an unknown movement in a slot', { days: [{ name: 'A', slots: [{ pattern: 'biceps' }, { pattern: 'wings' }] }] }, (p) => p.days[0].slots.length === 1, /no movement or lift the coach knows/],
    ['a lift that is gone, with a movement to fall back on', { days: [{ name: 'A', slots: [{ lift: 'gone_lift', pattern: 'triceps' }] }] }, (p) => same(p.days[0].slots[0], { pattern: 'triceps', reps: [8, 12], sets: 3, anchor: false }), /not in the library any more/],
    ['a lift that is gone, with nothing to fall back on', { days: [{ name: 'A', slots: [{ lift: 'gone_lift' }, { pattern: 'core' }] }] }, (p) => p.days[0].slots.length === 1 && p.days[0].slots[0].pattern === 'core', /left out/],
    ['a fixed lift sets the slot\'s movement, whatever was typed', { days: [{ name: 'A', slots: [{ lift: 'bb_bench', pattern: 'core' }] }] }, (p) => p.days[0].slots[0].pattern === 'h_push' && p.days[0].slots[0].lift === 'bb_bench', null],
    ['a rep range that is not numbers', { days: [{ name: 'A', slots: [{ pattern: 'core', reps: ['x', 'y'] }] }] }, (p) => same(p.days[0].slots[0].reps, [8, 12]), /rep range was not usable/],
    ['a rep range written high-low', { days: [{ name: 'A', slots: [{ pattern: 'core', reps: [20, 12] }] }] }, (p) => same(p.days[0].slots[0].reps, [12, 20]), null],
    ['a 20-50 range is fine', { days: [{ name: 'A', slots: [{ pattern: 'core', reps: [20, 50] }] }] }, (p) => same(p.days[0].slots[0].reps, [20, 50]), null],
    ['a range past 100', { days: [{ name: 'A', slots: [{ pattern: 'core', reps: [50, 500] }] }] }, (p) => same(p.days[0].slots[0].reps, [50, 100]), /capped at 100/],
    ['30 planned sets', { days: [{ name: 'A', slots: [{ pattern: 'core', sets: 30 }] }] }, (p) => p.days[0].slots[0].sets === 10, /at most 10 sets/],
    ['zero or junk sets', { days: [{ name: 'A', slots: [{ pattern: 'core', sets: 0 }, { pattern: 'calves', sets: 'x' }] }] }, (p) => same(p.days[0].slots.map((s) => s.sets), [3, 3]), null],
    ['four movements in one slot', { days: [{ name: 'A', slots: [{ pattern: ['core', 'calves', 'biceps', 'triceps', 'core'] }] }] }, (p) => same(p.days[0].slots[0].pattern, ['core', 'calves', 'biceps']), null],
    ['a 13th slot', { days: [{ name: 'A', slots: Array.from({ length: 15 }, () => ({ pattern: 'core' })) }] }, (p) => p.days[0].slots.length === 12, null],
    ['a 21st day', { days: Array.from({ length: 23 }, (_, i) => ({ name: 'Day ' + i, slots: [{ pattern: 'core' }] })) }, (p) => p.days.length === 20, /Only 20/],
    ['a rotation naming a missing day', { rotations: [{ name: 'R', days: ['push', 'day_gone', 'pull'] }] }, (p) => same(p.rotations[0].days, ['push', 'pull']), /no longer exists/],
    ['a rotation with no real days', { rotations: [{ name: 'R', days: ['x', 'y'] }] }, (p) => p.rotations.length === 0, /has no days/],
    ['a rotation with no name', { rotations: [{ days: ['push'] }] }, (p) => p.rotations.length === 0, /has no name/],
    ['a rotation named like a built-in', { rotations: [{ name: 'full body', days: ['push'] }] }, (p) => p.rotations.length === 0, /already a rotation called/],
    ['a rotation trying to take a built-in id', { rotations: [{ id: 'ppl', name: 'Mine', days: ['legs'] }] }, (p) => p.rotations[0].id === 'rot_mine', null],
    ['a 15-day rotation', { rotations: [{ name: 'Long', days: Array.from({ length: 20 }, (_, i) => ['push', 'pull', 'legs'][i % 3]) }] }, (p) => p.rotations[0].days.length === 14, /longer than 14/],
    ['a 13th rotation', { rotations: Array.from({ length: 15 }, (_, i) => ({ name: 'R' + i, days: ['push'] })) }, (p) => p.rotations.length === 12, /Only 12/],
    ['a rotation in use that is gone', { rotation: 'rot_gone' }, (p) => p.rotation === 'ppl', /back to Push \/ Pull \/ Legs/],
    ['a gym with no name', { profiles: [{ equip: ['cable'] }] }, (p) => p.profiles.length === 1 && p.profiles[0].id === 'gym_main', /has no name/],
    ['a gym with made-up equipment', { profiles: [{ name: 'Odd', equip: ['anvil', 'cable', 'cable'] }, { name: 'Odder', equip: ['anvil'] }] }, (p) => same(p.profiles.map((g) => g.equip), [['cable'], C.EQUIP]), /no equipment the coach knows/],
    ['a gym with junk plates', { profiles: [{ name: 'G', equip: ['barbell'], plates: { bar: 500, plates: ['x', 3] } }] }, (p) => same(p.profiles[0].plates, C.DEFAULT_PLATES), null],
    ['two gyms with one name', { profiles: [{ name: 'Home', equip: ['cable'] }, { name: 'home', equip: ['barbell'] }] }, (p) => p.profiles.length === 1, /already a gym called/],
    ['a 9th gym', { profiles: Array.from({ length: 11 }, (_, i) => ({ name: 'G' + i })) }, (p) => p.profiles.length === 8, /Only 8/],
    ['a gym in use that is gone', { profiles: [{ name: 'Home' }], profile: 'gym_gone' }, (p) => p.profile === 'gym_home', /back to "Home"/],
    ['a name with control characters and far too long', { profiles: [{ name: 'Ho\u0000me\n' + 'x'.repeat(80) }] }, (p) => p.profiles[0].name.length === 30 && !/[\u0000-\u001f]/.test(p.profiles[0].name), null],
  ];
  const bad = T.filter(([, raw, check, msg]) => { const v = P.validate(raw, o); return !check(v.program) || !same(P.normProgram(raw, o), v.program) || (msg ? !v.problems.some((m) => msg.test(m)) || v.ok : !v.ok); });
  ok(T.length + ' kinds of bad or odd input are cleaned, and validate() says what it changed (or nothing, when nothing was wrong)', bad.length === 0, bad.map((b) => b[0] + ' -> ' + JSON.stringify(P.validate(b[1], o).problems)).join(' | '));
  const JUNK = [null, undefined, 7, 'x', [], { days: 'x', rotations: 7, profiles: null }, { days: [null, 7, [], 'x'], rotations: [[]], profiles: ['x'] }];
  ok('nothing stored, or rubbish, becomes the plain default and never throws', JUNK.every((j) => same(P.normProgram(j, o), P.normProgram(null, o))) && same(P.normProgram(null, o), { v: 1, days: [], rotations: [], rotation: 'ppl', profiles: [{ id: 'gym_main', name: 'My gym', equip: C.EQUIP, plates: C.DEFAULT_PLATES }], profile: 'gym_main' }));
  const big = P.validate({ days: [ARMS, { name: 'Pump', slots: [{ pattern: 'biceps' }] }], rotations: [{ name: 'Mine', days: ['push', 'day_arms', 'day_pump', 'legs'] }], rotation: 'rot_mine', profiles: [HOME, { name: 'Work', equip: ['machine', 'cable'] }], profile: 'gym_work' }, o);
  ok('a good program passes untouched in meaning, with no complaints', big.ok && big.program.rotation === 'rot_mine' && big.program.profile === 'gym_work' && big.program.days.length === 2);
  ok('cleaning twice changes nothing more (stored ids are stable)', same(P.normProgram(big.program, o), big.program) && same(P.normProgram(freeze(JSON.parse(JSON.stringify(big.program))), o), big.program));
  ok('no stored id can be a built-in\'s', big.program.days.every((d) => /^day_/.test(d.id) && !C.SPLITS[d.id]) && big.program.rotations.every((r) => /^rot_/.test(r.id) && !C.ROTATIONS[r.id]) && big.program.profiles.every((g) => /^gym_/.test(g.id)));
  ok('the limits are data', same([P.LIMITS.days, P.LIMITS.slots, P.LIMITS.rotations, P.LIMITS.rotationDays, P.LIMITS.profiles, P.LIMITS.sets, P.LIMITS.reps], [20, 12, 12, 14, 8, 10, 100]));
}

console.log('\n6b. a slot fixed to one of his own lifts survives, whether or not his lifts were registered first');
{
  // its own copy of the coach: registering lifts changes the coach's library, and the shared copy above is frozen
  const cp = require.resolve(path.join(DIR, 'workout-coach-logic.js')), kept = require.cache[cp];
  delete require.cache[cp];
  const C2 = require(cp);
  require.cache[cp] = kept;
  const o = { coach: C2 };
  const MINE = [{ id: 'my_cable_thing', name: 'Cable Thing', pattern: 'biceps', equip: 'cable' }];
  const raw = { v: 1, days: [{ id: 'day_arms', name: 'Arms', slots: [{ lift: 'my_cable_thing', pattern: 'biceps', reps: [10, 15], sets: 3 }, { pattern: 'triceps', reps: [10, 15], sets: 3 }] }] };
  const settings = { rotation: 'ppl', program: raw };
  C2.setCustomExercises([]);
  const cold = P.normProgram(raw, o);
  ok('not registered yet: the lift id stays on the slot, with its movement', same(cold.days[0].slots[0], { pattern: 'biceps', reps: [10, 15], sets: 3, anchor: false, lift: 'my_cable_thing' }), JSON.stringify(cold.days[0].slots[0]));
  const loaded = P.migrate(settings, o);
  const saved = P.withProgram(loaded, P.upsertRotation(loaded.program, { name: 'Mine', days: ['push', 'day_arms'] }, o), o);
  ok('a load in the wrong order followed by a save does not destroy it', saved.program.rotations.length === 1 && saved.program.days[0].slots[0].lift === 'my_cable_thing' && P.normProgram(P.normProgram(saved.program, o), o).days[0].slots[0].lift === 'my_cable_thing');
  const v = P.validate(raw, o);
  ok('validate says so in plain words', v.ok === false && v.problems.some((m) => /"my_cable_thing" is not in the library right now, so the slot goes by its movement until it is/.test(m)), JSON.stringify(v.problems));
  const coldDay = P.dayById(saved.program, 'day_arms', o);
  const built = P.buildDay(coldDay, [], { coach: C2, today: TODAY, seed: 3 });
  ok('meanwhile the day is still built: the slot is filled by its movement and counted as swapped', built.exercises.length === 2 && built.swapped === 1 && C2.BY_ID[built.exercises[0].exId].pattern === 'biceps' && built.exercises[0].exId !== 'my_cable_thing', JSON.stringify(built.exercises.map((e) => e.exId)));
  const chk = P.dayCheck(coldDay, o);
  ok('and the gym check lists it as a fixed lift it cannot do right now', same(chk.swapped, [0]) && chk.slots[0].liftOk === false && chk.slots[1].liftOk === null && chk.ok === true, JSON.stringify(chk));
  C2.setCustomExercises(MINE);
  ok('registered: the same stored program is his lift again', P.normProgram(saved.program, o).days[0].slots[0].lift === 'my_cable_thing' && P.validate(saved.program, o).ok === true);
  const warmDay = P.dayById(saved.program, 'day_arms', o);
  const b2 = P.buildDay(warmDay, [], { coach: C2, today: TODAY, seed: 3 });
  ok('and the day uses it', b2.exercises[0].exId === 'my_cable_thing' && !b2.swapped && P.dayCheck(warmDay, o).slots[0].liftOk === true);
  ok('registered first, a fixed custom lift takes its own movement whatever was stored', P.normProgram({ days: [{ name: 'A', slots: [{ lift: 'my_cable_thing', pattern: 'core' }] }] }, o).days[0].slots[0].pattern === 'biceps');
  C2.setCustomExercises([]);
  const junk = P.normProgram({ days: [{ name: 'A', slots: [{ lift: 'my_x' }, { lift: 'gone_lift', pattern: 'core' }, { lift: 'my_BAD id', pattern: 'core' }] }] }, o).days[0].slots;
  ok('an unknown lift with no usable movement still makes no slot, and an id that is not one of his own is still dropped', junk.length === 2 && junk.every((sl) => !sl.lift && sl.pattern === 'core'), JSON.stringify(junk));
}

console.log('\n7. today\'s settings move over without losing anything');
{
  const known = (e) => C.EQUIP.includes(e);
  // today's reading of those three keys, as workout-coach.js settings() does it
  const todayReads = (s) => ({ rotation: C.ROTATIONS[s.rotation] ? s.rotation : 'ppl', equip: Array.isArray(s.equip) && s.equip.length ? s.equip.filter(known) : C.EQUIP.slice(), plates: C.normPlates(s.plates) });
  const effective = (equip) => { const u = equip.filter((e, i) => equip.indexOf(e) === i); return u.length ? u : C.EQUIP.slice(); };   // the coach reads an empty list as "everything"
  const LEGACY = [
    {},
    { rotation: 'ppl', freshness: 'mixed', equip: ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight'], avoid: { patterns: [], exercises: [] }, plates: { bar: 45, plates: [45, 35, 25, 10, 5, 2.5] }, warmups: true, restAlert: 'both', noteSeen: true, workoutsPerWeek: 4 },
    { rotation: 'ul', equip: ['dumbbell', 'bodyweight'], plates: { bar: 35, plates: [25, 10, 5] }, readyCheck: false, deloadWeeks: [{ start: '2026-11-01', days: 7 }], avoid: { patterns: ['squat'], exercises: ['dips'] } },
    { rotation: 'full', equip: ['machine', 'cable', 'machine'], plates: null, somethingNew: { nested: [1, 2, { a: 1 }] }, warmups: false },
    { rotation: 'bogus', equip: ['bogus', 'cable'], plates: { bar: 500, plates: ['x'] } },
    { rotation: 'rot_evil', equip: ['bogus'], plates: 7, freshness: 'steady' },
    { equip: 'barbell', plates: { bar: 35 } },
  ];
  const rows = LEGACY.map((s) => { const m = P.migrate(freeze(JSON.parse(JSON.stringify(s))), o); return { s, m, src: JSON.parse(JSON.stringify(s)) }; });
  ok('every key that was there is still there, unchanged', rows.every(({ m, src }) => Object.keys(src).every((k) => same(m[k], src[k]))));
  ok('exactly one key is added: program', rows.every(({ m, src }) => same(Object.keys(m).sort(), Object.keys(src).concat(['program']).sort())));
  const ref = LEGACY.map((s) => { const m = P.migrate(s, o); return Object.keys(s).every((k) => m[k] === s[k]); });
  ok('untouched means the very same values, not copies', ref.every(Boolean));
  const diff = rows.filter(({ s, m }) => { const t = todayReads(s), v = P.legacyView(m, o); return v.rotation !== t.rotation || !same(v.equip, effective(t.equip)) || !same(v.plates, t.plates); });
  ok('read back, rotation, equipment and plates are what today\'s code reads from the same settings', diff.length === 0, JSON.stringify(diff.map(({ s, m }) => [s, P.legacyView(m, o)])));
  ok('his rotation stays the one in use; no days or rotations of his own appear', rows.every(({ s, m }) => m.program.rotation === todayReads(s).rotation && m.program.days.length === 0 && m.program.rotations.length === 0));
  ok('his equipment and plates become the one gym, "My gym", in use', rows.every(({ m }) => m.program.profiles.length === 1 && m.program.profiles[0].id === 'gym_main' && m.program.profiles[0].name === 'My gym' && m.program.profile === 'gym_main'));
  ok('moving over twice is the same as once', rows.every(({ m }) => same(P.migrate(m, o), m) && same(P.migrate(P.migrate(m, o), o), m)));
  ok('nothing at all stored works too', same(P.migrate(null, o), { program: P.normProgram(null, o) }) && same(P.migrate('junk', o), P.migrate(undefined, o)));
  const m0 = P.migrate({}, o);
  ok('the built-ins remain the default: Push / Pull / Legs, next day Push, built as today', P.model(m0.program, o).rotation.id === 'ppl' && P.nextDay([], m0.program, o) === C.nextSplit([], 'ppl')
    && same(P.buildDay(P.dayById(m0.program, 'push', o), [], Object.assign({ coach: C, today: TODAY }, P.profileOpts(m0.program, o))), C.buildSession('push', [], { today: TODAY, equip: C.EQUIP, plates: C.DEFAULT_PLATES })));

  // after he adds things: old code keeps reading something true
  let s = P.migrate(LEGACY[2], o);
  s = P.withProgram(s, P.upsertProfile(s.program, { name: 'Big gym', equip: C.EQUIP, plates: { bar: 45, plates: [45, 25, 10] } }, o), o);
  ok('adding a gym changes nothing an old device reads', s.rotation === 'ul' && same(s.equip, ['dumbbell', 'bodyweight']) && same(s.plates, { bar: 35, plates: [25, 10, 5] }) && s.program.profiles.length === 2);
  s = P.withProgram(s, P.choose(s.program, { profile: 'gym_big_gym' }, o), o);
  ok('switching gym switches the equipment and plates an old device reads too', same(s.equip, C.EQUIP) && same(s.plates, { bar: 45, plates: [45, 25, 10] }) && same(P.legacyView(s, o), { rotation: 'ul', equip: C.EQUIP, plates: { bar: 45, plates: [45, 25, 10] } }));
  s = P.withProgram(s, P.choose(P.upsertRotation(P.upsertDay(s.program, ARMS, o), { name: 'Mine', days: ['upper', 'lower', 'day_arms'] }, o), { rotation: 'rot_mine' }, o), o);
  ok('with one of his own rotations in use, an old device keeps the built-in it had (it cannot read his)', s.program.rotation === 'rot_mine' && s.rotation === 'ul' && !!C.ROTATIONS[s.rotation]);
  ok('everything else in settings is still as it was', s.readyCheck === false && same(s.deloadWeeks, LEGACY[2].deloadWeeks) && same(s.avoid, LEGACY[2].avoid));
  s = P.withProgram(s, P.choose(s.program, { rotation: 'full' }, o), o);
  ok('back on a built-in, both agree again', s.program.rotation === 'full' && s.rotation === 'full');
  ok('moving over again keeps everything he added (his day, his rotation, both gyms)', same(P.migrate(s, o), s) && P.migrate(s, o).program.days.length === 1 && P.migrate(s, o).program.rotations.length === 1 && P.migrate(s, o).program.profiles.length === 2);
}

console.log('\n8. editing');
{
  let p = P.upsertDay(null, ARMS, o);
  p = P.upsertRotation(p, { name: 'Mine', days: ['push', 'day_arms'] }, o);
  p = P.choose(p, { rotation: 'rot_mine' }, o);
  ok('add a day, a rotation using it, and put it in use', p.days[0].id === 'day_arms' && same(p.rotations[0], { id: 'rot_mine', name: 'Mine', days: ['push', 'day_arms'] }) && p.rotation === 'rot_mine');
  const renamed = P.upsertDay(p, Object.assign({}, p.days[0], { name: 'Arms and delts' }), o);
  ok('changing a day keeps its id (his history and rotations still point at it)', renamed.days.length === 1 && renamed.days[0].id === 'day_arms' && renamed.days[0].name === 'Arms and delts' && same(renamed.rotations[0].days, ['push', 'day_arms']));
  const gone = P.removeDay(p, 'day_arms', o);
  ok('removing a day takes it out of every picker and rotation', P.model(gone, o).days.every((d) => d.id !== 'day_arms') && same(gone.rotations[0].days, ['push']) && P.validate(gone, o).ok === true);
  ok('but the workouts logged on it keep their name', P.dayName(gone, 'day_arms', o) === 'Arms' && P.coachTables(gone, o).SPLITS.day_arms.label === 'Arms' && gone.days[0].hidden === true);
  ok('an unknown day is named by its id, never a crash', P.dayName(gone, 'day_never', o) === 'day_never' && P.dayById(gone, 'day_never', o) === null && P.dayName(null, 'legs', o) === 'Legs' && P.dayById(null, null, o) === null);
  const back = P.upsertDay(gone, Object.assign({}, gone.days[0], { name: 'Arms' }), o);
  ok('saving a removed day again brings it back under the same id', back.days.length === 1 && back.days[0].id === 'day_arms' && back.days[0].hidden === undefined && P.model(back, o).days.some((d) => d.id === 'day_arms'));
  const many = P.normProgram({ days: Array.from({ length: 45 }, (_, i) => ({ id: 'day_h' + i, name: 'Old ' + i, hidden: true, slots: [{ pattern: 'core' }] })).concat([{ name: 'Live', slots: [{ pattern: 'core' }] }]) }, o);
  ok('removed days are kept for their names, the newest 40 of them', many.days.filter((d) => d.hidden).length === 40 && many.days[0].id === 'day_h5' && many.days.filter((d) => !d.hidden).length === 1);
  const again = P.upsertDay(gone, { name: 'Arms', slots: [{ pattern: 'biceps' }] }, o);
  ok('a new day may reuse the name; it gets its own id so the old workouts stay apart', again.days.length === 2 && again.days[1].id === 'day_arms_2' && P.model(again, o).days.filter((d) => d.name === 'Arms').length === 1);
  const only = P.removeDay(P.choose(P.upsertRotation(P.upsertDay(null, ARMS, o), { name: 'Just arms', days: ['day_arms'] }, o), { rotation: 'rot_just_arms' }, o), 'day_arms', o);
  ok('removing the only day of the rotation in use falls back to Push / Pull / Legs', only.rotations.length === 0 && only.rotation === 'ppl');
  ok('removing a rotation in use falls back too; a built-in cannot be removed', P.removeRotation(p, 'rot_mine', o).rotation === 'ppl' && P.model(P.removeRotation(p, 'ppl', o), o).rotations.length === 4);
  let g = P.upsertProfile(null, HOME, o);
  ok('a gym he adds sits next to "My gym", which stays in use', same(g.profiles.map((x) => [x.id, x.name]), [['gym_main', 'My gym'], ['gym_home', 'Home']]) && g.profile === 'gym_main');
  const renamedGym = P.upsertProfile(g, { id: 'gym_main', name: 'Planet', equip: ['machine', 'cable'], plates: { bar: 45, plates: [45, 25] } }, o);
  ok('changing a gym keeps its id', same(renamedGym.profiles.map((x) => [x.id, x.name]), [['gym_main', 'Planet'], ['gym_home', 'Home']]) && same(renamedGym.profiles[0].equip, ['machine', 'cable']) && renamedGym.profile === 'gym_main');
  g = P.choose(g, { profile: 'gym_home' }, o);
  ok('removing the gym in use falls back to the other; the last gym cannot be removed', P.removeProfile(g, 'gym_home', o).profile === 'gym_main'
    && same(P.removeProfile(P.removeProfile(renamedGym, 'gym_home', o), 'gym_main', o).profiles.map((x) => [x.id, x.name, x.equip]), [['gym_main', 'Planet', ['machine', 'cable']]]));
  ok('choosing something that does not exist changes nothing', same(P.choose(g, { profile: 'gym_nope', rotation: 'rot_nope' }, o), g) && same(P.choose(g, null, o), g) && P.choose(p, { rotation: 'rot_nope' }, o).rotation === 'rot_mine');
  ok('the edits change nothing they are given', (() => { const f = freeze(JSON.parse(JSON.stringify(p))); P.upsertDay(f, ARMS, o); P.removeDay(f, 'day_arms', o); P.upsertRotation(f, { name: 'Z', days: ['push'] }, o); P.removeRotation(f, 'rot_mine', o); P.upsertProfile(f, HOME, o); P.choose(f, { rotation: 'ul' }, o); return same(f, p); })());
}

console.log('\n9. registered with the coach, the rest of the coach works on his days');
{
  // a second, private copy of the coach, so the tables of the one above are never touched
  delete require.cache[require.resolve(COACH)];
  const C2 = require(COACH);
  const o2 = { coach: C2 };
  const program = P.choose(P.upsertRotation(P.upsertDay(P.upsertDay(null, { name: 'Pump', slots: [{ pattern: 'biceps', reps: [12, 20], sets: 3, anchor: true }, { pattern: 'triceps', reps: [12, 20], sets: 3 }, { pattern: 'lateral', reps: [15, 30], sets: 2 }] }, o2), ARMS, o2),
    { name: 'Mine', days: ['push', 'day_pump', 'pull', 'legs'] }, o2), { rotation: 'rot_mine' }, o2);
  const t = P.coachTables(program, o2);
  ok('his days and rotations come out in the coach\'s own table shape', same(Object.keys(t.SPLITS), ['day_pump', 'day_arms']) && t.SPLITS.day_pump.label === 'Pump' && same(t.ROTATIONS, { rot_mine: ['push', 'day_pump', 'pull', 'legs'] }));
  Object.assign(C2.SPLITS, t.SPLITS); Object.assign(C2.ROTATIONS, t.ROTATIONS);
  ok('the first coach was not touched', !C.SPLITS.day_pump && !C.ROTATIONS.rot_mine && C2 !== C);
  ok('the built-ins are still only the six and the three', P.builtinDays(o2).length === 6 && P.builtinRotations(o2).length === 3 && P.model(program, o2).days.length === 8 && P.model(program, o2).rotations.length === 4);
  const day = P.dayById(program, 'day_pump', o2);
  ok('the coach builds his movement-only day the same way buildDay does', same(C2.buildSession('day_pump', [], { today: TODAY, seed: 5 }), P.buildDay(day, [], { coach: C2, today: TODAY, seed: 5 })));
  const hist = [];
  for (let i = 0; i < 6; i++) { const id = P.nextDay(hist, program, o2); hist.push(done(P.buildDay(P.dayById(program, id, o2), hist, { coach: C2, today: addDays('2026-11-01', i * 2), seed: i + 1 }), 'h' + i, i)); }
  ok('six workouts walk his rotation', same(hist.map((s) => s.split), ['push', 'day_pump', 'pull', 'legs', 'push', 'day_pump']));
  ok('for a rotation with no repeats the coach\'s nextSplit agrees', C2.nextSplit(hist, 'rot_mine') === P.nextDay(hist, program, o2) && P.nextDay(hist, program, o2) === 'pull');
  ok('history shows his day by its name', C2.historyList(hist).filter((h) => h.label === 'Pump').length === 2);
  const rep = C2.repeatSession('day_pump', hist, { today: TODAY });
  ok('"Repeat last" works on his day', !!rep && rep.label === 'Pump' && rep.exercises.length === 3 && same(rep.exercises.map((x) => x.repRange), [[12, 20], [12, 20], [15, 30]]));
  ok('a saved routine can be made from it', !!C2.routineFromSession(hist[1], 'Pump A', 'r1') && C2.routineFromSession(hist[1], 'Pump A', 'r1').split === 'day_pump');
  ok('the coach knows which of his days trains a muscle', C2.splitsFor('biceps').includes('day_pump') && C2.splitsFor('biceps').includes('day_arms'));
}

console.log('\n10. loaded the way a page loads it');
{
  const fs = require('fs'), vm = require('vm');
  const win = {};
  const ctx = vm.createContext({ window: win });
  ['workout-coach-logic.js', 'coach-program-logic.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f }));
  const W = win.NBDCoachProgram;
  ok('it attaches window.NBDCoachProgram and finds the coach on window by itself', !!W && !!win.NBDCoach && W.model(null).rotation.id === 'ppl' && W.builtinDays().length === 6);
  ok('and cleans, migrates and builds the same way', same(W.validate({ days: [ARMS], rotation: 'ul' }), P.validate({ days: [ARMS], rotation: 'ul' }, o)) && same(W.migrate({ rotation: 'ul', equip: ['cable'] }), P.migrate({ rotation: 'ul', equip: ['cable'] }, o))
    && same(W.buildDay(W.dayById(null, 'legs'), [], { today: TODAY, seed: 4 }), C.buildSession('legs', [], { today: TODAY, seed: 4 })) && same(Object.keys(W), Object.keys(P)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
