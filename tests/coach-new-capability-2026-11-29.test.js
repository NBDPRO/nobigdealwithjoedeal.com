/**
 * tests/coach-new-capability-2026-11-29.test.js
 *
 * Workout Coach new capability (audit 2026-11-29, roadmap.expansions 1-5 and the restore half of 7). Every check runs the shipped
 * code: the pure modules in a vm or through require, or the real coach screen in tests/helpers/coach-ui-harness.js.
 *
 *   1. Edit and delete a finished workout (coach-edit-logic.js + the history screen): two-tap delete, the stored PRs of later
 *      workouts redone, a delete that a sync cannot bring back, and "Is this right?" at Finish.
 *
 * Run: node tests/coach-new-capability-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const kit = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

const T = kit.suite('WORKOUT COACH NEW CAPABILITY (2026-11-29)');
const { ok, section } = T;
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const C = require(path.join(DIR, 'workout-coach-logic.js'));
const E = require(path.join(DIR, 'coach-edit-logic.js'));
const tick = () => new Promise((r) => setImmediate(r));

// Three bench workouts. The middle one was typed 2250 for 225; the PRs each kept at Finish (session.prs) are the ones it got then.
const bench = (w, r, extra) => Object.assign({ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], sets: [{ reps: r, weight: w, rpe: 8, done: true }] }, extra || {});
function threeWeeks() {
  const a = { id: 'a', date: '2026-11-01', split: 'push', startedAt: 1, finishedAt: 100, mt: 100, exercises: [bench(135, 8)], prs: [] };
  const b = { id: 'b', date: '2026-11-08', split: 'push', startedAt: 1, finishedAt: 200, mt: 200, exercises: [bench(2250, 8)] };
  b.prs = C.storedPRs(C.detectPRs(b, [a]));
  const c = { id: 'c', date: '2026-11-15', split: 'push', startedAt: 1, finishedAt: 300, mt: 300, exercises: [bench(230, 8)] };
  c.prs = C.storedPRs(C.detectPRs(c, [b, a]));
  return [c, b, a];
}

(async () => {
  section('1a. An edit is checked before it is saved');
  {
    const [, b] = threeWeeks();
    const d = E.draftOf(b);
    ok('the draft holds every number as text', d.id === 'b' && d.exercises[0].sets[0].weight === '2250' && d.exercises[0].sets[0].reps === '8');
    d.exercises[0].sets[0].weight = '225';
    const r = E.applyEdit(b, d, 5000);
    ok('a fixed weight is saved as a number, with a newer mt', r.ok && r.session.exercises[0].sets[0].weight === 225 && r.session.mt === 5000, JSON.stringify(r));
    ok('the stored workout is not changed in place', b.exercises[0].sets[0].weight === 2250);
    const bad = (k, v) => { const x = E.draftOf(b); x.exercises[0].sets[0][k] = v; return E.applyEdit(b, x, 5000); };
    ok('a set left without reps is an error, not a silent drop', !bad('reps', '').ok && /no reps/.test(bad('reps', '').error));
    ok('a weight over 2500 lb is refused', !bad('weight', '2600').ok && /2500/.test(bad('weight', '2600').error));
    ok('an RPE the logger does not offer is refused', !bad('rpe', '11').ok);
    ok('a blank weight is a bodyweight set', bad('weight', '').ok && bad('weight', '').session.exercises[0].sets[0].weight === '');
    ok('a high-rep set is kept as typed (volume days are never capped)', bad('reps', '50').ok && bad('reps', '50').session.exercises[0].sets[0].reps === 50);
    const two = Object.assign({}, b, { exercises: [bench(100, 5, { pair: true }), { exId: 'ohp', name: 'Overhead Press', slot: 1, repRange: [6, 10], sets: [{ reps: 6, weight: 95, done: true }] }] });
    const d2 = E.draftOf(two); d2.exercises.splice(1, 1);
    const r2 = E.applyEdit(two, d2, 5000);
    ok('a removed lift goes, and the superset flag that pointed at it goes with it', r2.ok && r2.session.exercises.length === 1 && !r2.session.exercises[0].pair);
    const d3 = E.draftOf(b); d3.exercises[0].sets = [];
    ok('removing every set asks for a delete instead', !E.applyEdit(b, d3, 5000).ok);
    const warm = Object.assign({}, b, { exercises: [bench(225, 5, { sets: [{ reps: 5, weight: 45, done: true, warm: true }, { reps: 5, weight: 225, done: true }] })] });
    const d4 = E.draftOf(warm); d4.exercises[0].sets[1].reps = '6';
    const r4 = E.applyEdit(warm, d4, 5000);
    ok('warm-ups are kept exactly as they were', r4.ok && r4.session.exercises[0].sets[0].warm === true && r4.session.exercises[0].sets[0].weight === 45 && r4.session.exercises[0].sets[1].reps === 6);
  }

  section('1b. Fixing a typo redoes the PRs it hid, and only the workouts that changed are returned');
  {
    const all = threeWeeks();
    ok('before: the typo is a PR and the real PR after it is not', all[1].prs.length === 1 && all[0].prs.length === 0);
    const d = E.draftOf(all[1]); d.exercises[0].sets[0].weight = '225';
    const r = E.replaceSession(all, E.applyEdit(all[1], d, 9000).session, C, 9000);
    const by = (id) => r.sessions.find((s) => s.id === id);
    ok('the edited workout keeps a PR list worked out again (225 beats 135)', by('b').prs.length === 1 && Math.round(by('b').prs[0].e1rm) === Math.round(C.e1rm(225, 8)), JSON.stringify(by('b').prs));
    ok('the later workout now has the PR the typo hid', by('c').prs.length === 1 && by('c').prs[0].kind === 'e1rm', JSON.stringify(by('c').prs));
    ok('both are returned to push, each with a newer mt; the earlier one is untouched', r.changed.map((s) => s.id).sort().join() === 'b,c' && by('c').mt > 300 && by('a') === all[2]);
    ok('the best e1RM the targets read is the real one again', Math.round(C.bestE1rm('bb_bench', r.sessions)) === Math.round(C.e1rm(230, 8)) && C.bestE1rm('bb_bench', all) > 2000);
    const old = threeWeeks(); delete old[0].prs;
    const d2 = E.draftOf(old[1]); d2.exercises[0].sets[0].weight = '225';
    const r2 = E.replaceSession(old, E.applyEdit(old[1], d2, 9000).session, C, 9000);
    ok('a workout saved before PR lists existed is left alone (the list works its PRs out)', r2.changed.length === 1 && !('prs' in r2.sessions.find((s) => s.id === 'c')));
  }

  section('1c. A delete leaves a tombstone and redoes the PRs after it');
  {
    const all = threeWeeks();
    const r = E.removeSession(all, 'b', C, 9000);
    ok('the workout is gone from the list', r.sessions.length === 2 && !r.sessions.some((s) => s.id === 'b'));
    ok('its tombstone is { id, deleted, mt } with a newer mt', r.tomb.id === 'b' && r.tomb.deleted === true && r.tomb.mt > 200);
    ok('the later workout gets its PR back', r.changed.length === 1 && r.changed[0].id === 'c' && r.changed[0].prs.length === 1);
    ok('a merge with the cloud tombstone never brings it back', !C.mergeSessions(r.sessions.concat(all[1]), [r.tomb]).some((s) => s.id === 'b'));
    ok('an unknown id is nothing to delete', E.removeSession(all, 'zz', C, 9000) === null);
  }

  section('1d. The history screen: Edit and a two-tap Delete');
  {
    const pushed = [];
    const cloud = { pushWorkout: (s) => { pushed.push(JSON.parse(JSON.stringify(s))); return Promise.resolve(true); } };
    const h = makeHarness({ storage: { nbd_ds_workouts: threeWeeks() }, today: '2026-11-29', load: ['coach-edit-logic.js'], cloud });
    h.click('hist-open'); h.click('hist-toggle', { id: 'b' });
    ok('an opened row has Edit and Delete', /data-coach-action="hist-edit" data-id="b"/.test(h.html()) && /data-coach-action="hist-del" data-id="b">Delete</.test(h.html()));
    h.click('hist-del', { id: 'b' });
    ok('the first Delete tap only asks', /Tap again to delete/.test(h.html()) && h.saved().length === 3);
    h.click('hist-toggle', { id: 'c' });
    ok('opening another row takes the question back', !/Tap again to delete/.test(h.html()) && h.saved().length === 3);
    h.click('hist-toggle', { id: 'b' }); h.click('hist-del', { id: 'b' }); h.click('hist-del', { id: 'b' });
    ok('the second tap deletes it', h.saved().length === 2 && !h.saved().some((s) => s.id === 'b'), JSON.stringify(h.saved().map((s) => s.id)));
    ok('the later workout gets its PR and is pushed', h.saved().find((s) => s.id === 'c').prs.length === 1 && pushed.some((s) => s.id === 'c' && s.prs.length === 1));
    ok('the tombstone is pushed', pushed.some((s) => s.id === 'b' && s.deleted === true));
    await tick(); await tick();
    ok('once the cloud has the tombstone the device stops keeping it', JSON.parse(h.store.get('nbd_ds_workouts_tomb') || '[]').length === 0, h.store.get('nbd_ds_workouts_tomb'));
    ok('the screen says it', h.toasts.indexOf('Workout deleted') > -1);
  }
  {
    // Signed out / offline: the push fails. A sync that merges the cloud's old copy back in must not resurrect it.
    const cloud = { pushWorkout: () => Promise.resolve(false) };
    const h = makeHarness({ storage: { nbd_ds_workouts: threeWeeks() }, today: '2026-11-29', load: ['coach-edit-logic.js'], cloud });
    h.click('hist-open'); h.click('hist-toggle', { id: 'b' }); h.click('hist-del', { id: 'b' }); h.click('hist-del', { id: 'b' });
    await tick();
    ok('with no cloud the tombstone waits on the device', JSON.parse(h.store.get('nbd_ds_workouts_tomb')).map((t) => t.id).join() === 'b');
    h.store.set('nbd_ds_workouts', JSON.stringify(threeWeeks()));   // what syncWorkouts writes after merging the cloud's copy
    h.sandbox.NBDCoachUI.refresh();
    ok('a sync that brings the cloud copy back: it is taken out again', !h.saved().some((s) => s.id === 'b') && h.saved().length === 2);
    h.store.set('nbd_ds_workouts_tomb', '[]');
    h.store.set('nbd_ds_workouts', JSON.stringify(threeWeeks()));
    h.sandbox.NBDCoachUI.refresh();
    ok('control: without the tombstone the same refresh keeps it (the check above can fail)', h.saved().some((s) => s.id === 'b'));
  }
  {
    const pushed = [];
    const h = makeHarness({ storage: { nbd_ds_workouts: threeWeeks() }, today: '2026-11-29', load: ['coach-edit-logic.js'], cloud: { pushWorkout: (s) => { pushed.push(s); return Promise.resolve(true); } } });
    h.click('hist-open'); h.click('hist-toggle', { id: 'b' }); h.click('hist-edit', { id: 'b' });
    const html = h.html();
    ok('Edit opens the workout with its sets in boxes', /Edit workout/.test(html) && /data-coach-field="ed" data-k="weight" data-i="0" data-s="0"/.test(html) && /value="2250"/.test(html));
    ok('the weight box brings up the number pad and the RPE is the logger\'s list', /inputmode="decimal"[^>]*data-coach-field="ed" data-k="weight"/.test(html) && /<select class="wc-rpe"[^>]*data-coach-field="ed" data-k="rpe"/.test(html));
    ok('the keyboard focus moves to the top of the edit screen', !!h.active() && h.active().dataset.coachAction === 'ed-cancel');
    h.fire('input', { target: { value: '2240', dataset: { coachField: 'ed', k: 'weight', i: '0', s: '0' } } });
    h.click('ed-cancel');
    ok('Cancel leaves the history as it was', h.saved().find((s) => s.id === 'b').exercises[0].sets[0].weight === 2250 && /Workout history/.test(h.html()) && pushed.length === 0);
    h.click('hist-edit', { id: 'b' });
    h.fire('input', { target: { value: '', dataset: { coachField: 'ed', k: 'reps', i: '0', s: '0' } } });
    h.click('ed-save');
    ok('a set with its reps cleared is not saved, and the reason is shown', h.saved().find((s) => s.id === 'b').exercises[0].sets[0].reps === 8 && h.toasts.some((t) => /no reps/.test(t)) && /Edit workout/.test(h.html()));
    h.fire('input', { target: { value: '8', dataset: { coachField: 'ed', k: 'reps', i: '0', s: '0' } } });
    h.fire('input', { target: { value: '225', dataset: { coachField: 'ed', k: 'weight', i: '0', s: '0' } } });
    h.click('ed-save');
    const saved = h.saved();
    ok('Save fixes the number in the history', saved.find((s) => s.id === 'b').exercises[0].sets[0].weight === 225 && /Workout history/.test(h.html()));
    ok('and redoes the PRs of the later workout', saved.find((s) => s.id === 'c').prs.length === 1);
    ok('both changed workouts are pushed', pushed.map((s) => s.id).sort().join() === 'b,c');
    ok('the screen says how many later workouts changed', h.toasts.some((t) => /PRs of 1 later workout updated/.test(t)), h.toasts.join(' | '));
    h.click('hist-edit', { id: 'c' }); h.click('ed-del-set', { i: 0, s: 0 });
    ok('removing the only set says the lift goes on save', /this lift is removed when you save/.test(h.html()));
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: threeWeeks() }, today: '2026-11-29' });
    h.click('hist-open'); h.click('hist-toggle', { id: 'b' });
    ok('control: a page without the edit module still shows the history, with no Edit or Delete', /Workout history/.test(h.html()) && !/hist-edit|hist-del/.test(h.html()));
  }

  section('1e. "Is this right?" at Finish');
  {
    const prior = [{ id: 'p', date: '2026-11-20', split: 'push', startedAt: 1, finishedAt: 2, mt: 2, exercises: [bench(225, 5)], prs: [] }];
    const h = makeHarness({ storage: { nbd_ds_workouts: prior, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29', load: ['coach-edit-logic.js'] });
    h.click('start');
    const i = h.live().exercises.findIndex((x) => x.exId === 'bb_bench');
    const live = h.live(); const lift = i > -1 ? i : 0; const j = live.exercises[lift].sets.findIndex((s) => !s.warm);
    h.field('weight', lift, j, live.exercises[lift].exId === 'bb_bench' ? '2250' : '2000');
    h.field('reps', lift, j, '5');
    h.finish();
    const html = h.html();
    ok('a set far above the lift\'s best is asked about on the summary', /class="wc-odd"/.test(html) && /Is this right\?/.test(html), html.slice(0, 600));
    const id = h.saved()[0].id;
    ok('with a button that opens that workout to fix it', new RegExp('data-coach-action="hist-edit" data-id="' + id + '"').test(html));
    h.click('hist-edit', { id });
    ok('which it does', /Edit workout/.test(h.html()));
    const quiet = E.suspectSets({ exercises: [bench(235, 5)] }, prior, C);
    ok('control: an ordinary jump is not questioned', quiet.length === 0 && E.suspectSets({ exercises: [bench(2250, 5)] }, prior, C).length === 1);
  }
  section('2. Add, remove and reorder lifts mid-workout');
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, readyCheck: false, warmups: false } }, today: '2026-11-29' });
    h.click('start');
    const n0 = h.live().exercises.length, slots0 = h.live().exercises.map((x) => x.exId + ':' + x.slot);
    ok('the logger has "+ Add a lift" after the last lift', /data-coach-action="add-open" aria-expanded="false"[^>]*>\+ Add a lift</.test(h.html()));
    h.click('add-open');
    ok('it lists the movements to pick from', /data-coach-action="add-pat" data-val="biceps"/.test(h.html()));
    {
      // a week of bench only: nearly every muscle is behind, but only the three the card names are marked
      const wk = [0, 1, 2].map((k) => ({ id: 'wk' + k, date: '2026-11-2' + (6 + k), split: 'push', startedAt: 1, finishedAt: 10 + k, mt: 10 + k, exercises: [bench(135, 8, { sets: [1, 2, 3].map(() => ({ reps: 8, weight: 135, done: true })) })] }));
      const hb = makeHarness({ storage: { nbd_ds_workouts: wk, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
      hb.click('start'); hb.click('add-open');
      const marked = [...hb.html().matchAll(/data-coach-action="add-pat" data-val="([\w-]+)">[^<]* \u00B7 behind</g)].map((m) => m[1]);
      const three = C.balance(wk, '2026-11-29', {}).neglected.slice(0, 3);
      const muscleOf = (p) => (C.EXERCISES.find((e) => e.pattern === p) || {}).muscle;
      ok('only movements for the three muscles the card names are marked "behind" (a lopsided week does not mark them all)', marked.length > 0 && marked.every((p) => three.includes(muscleOf(p))), marked.join() + ' vs ' + three.join());
    }
    const pat = /data-coach-action="add-pat" data-val="([\w-]+)"/.exec(h.html())[1];
    h.click('add-pat', { val: pat });
    const lift = /data-coach-action="add-lift" data-ex="([\w-]+)"/.exec(h.html());
    ok('a movement lists its lifts, none already in today\'s workout', !!lift && h.live().exercises.every((x) => x.exId !== lift[1]));
    h.click('add-lift', { ex: lift[1] });
    const added = h.live().exercises[n0];
    ok('the lift is added at the end, with a target and three sets', h.live().exercises.length === n0 + 1 && added.exId === lift[1] && !!added.target && added.sets.filter((s) => !s.warm).length === 3);
    ok('in no slot of the day (no anchor, no warm-ups)', added.slot === -1 && added.sets.every((s) => !s.warm));
    ok('the picker closes and the lift is drawn', !/data-coach-action="add-lift"/.test(h.html()) && h.html().indexOf('data-coach-field="weight" data-i="' + n0 + '"') > -1);
    h.click('add-open'); h.click('add-pat', { val: pat });
    ok('an added lift is not offered twice', h.html().indexOf('data-ex="' + lift[1] + '"') === -1);
    h.click('add-open');
    h.click('swap', { i: n0 });
    const sameMove = /data-coach-action="swap-to" data-i="\d+" data-ex="([\w-]+)"/.exec(h.html());
    ok('an added lift can be swapped for another lift of the same movement', !sameMove || C.BY_ID[sameMove[1]].pattern === C.BY_ID[lift[1]].pattern);
    ok('the options panel has Up, Down and Remove', /data-coach-action="ex-up" data-i="\d+"/.test(h.html()) && /data-coach-action="ex-down" data-i="\d+" disabled/.test(h.html()) && /data-coach-action="ex-remove"/.test(h.html()));
    h.click('ex-up', { i: n0 });
    const moved = h.live().exercises;
    ok('Up moves it one place earlier', moved[n0 - 1].exId === lift[1] && moved[n0].exId === slots0[n0 - 1].split(':')[0]);
    ok('every lift keeps its slot when moved (the next build reads the slot, not the place)', moved.map((x) => x.exId + ':' + x.slot).sort().join() === slots0.concat(lift[1] + ':-1').sort().join());
    ok('and its options stay open where it went', /data-coach-action="ex-up" data-i="/.test(h.html()) && new RegExp('data-coach-action="ex-down" data-i="' + (n0 - 1) + '"').test(h.html()));
    // log a set on the first lift, then remove it: two taps
    const j = h.live().exercises[0].sets.findIndex((s) => !s.warm);
    h.field('reps', 0, j, '8'); h.click('done', { i: 0, s: j });
    h.click('swap', { i: 0 });
    const first = h.live().exercises[0].exId;
    h.click('ex-remove', { i: 0 });
    ok('a lift with a logged set asks first', h.live().exercises[0].exId === first && /Tap again: 1 logged set go/.test(h.html()));
    h.click('ex-remove', { i: 0 });
    ok('the second tap removes it', h.live().exercises.length === n0 && h.live().exercises.every((x) => x.exId !== first));
    h.click('swap', { i: 0 }); h.click('ex-remove', { i: 0 });
    ok('a lift with nothing logged goes at one tap', h.live().exercises.length === n0 - 1);
    const at = h.live().exercises.findIndex((x) => x.exId === lift[1]);
    h.field('weight', at, 0, '50'); h.field('reps', at, 0, '12'); h.click('done', { i: at, s: 0 });
    h.finish();
    const fin = h.saved()[0];
    ok('Finish saves the added lift like any other (its exId keys PRs and volume)', !!fin && fin.exercises.some((x) => x.exId === lift[1] && x.slot === -1 && x.sets[0].weight === 50), JSON.stringify(fin && fin.exercises.map((x) => x.exId + ':' + x.slot)));
    ok('and it counts in the workout volume', C.volume(fin).sets === 1 && C.volume(fin).lbs === 600, JSON.stringify(C.volume(fin)));
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
    h.click('start');
    h.click('pair-next', { i: 0 });
    h.click('swap', { i: 2 });
    const before = h.live().exercises.map((x) => x.exId).join();
    h.click('ex-up', { i: 2 });
    ok('a lift next to a superset does not move into it', h.live().exercises.map((x) => x.exId).join() === before && h.toasts.indexOf('Unpair the superset first') > -1);
    h.click('swap', { i: 1 });
    ok('a superset half offers Remove but no Up / Down', /data-coach-action="ex-remove" data-i="1"/.test(h.html()) && !/data-coach-action="ex-up" data-i="1"/.test(h.html()));
    h.click('ex-remove', { i: 1 });
    ok('removing the B half unpairs the A', !h.live().exercises[0].pair);
    const one = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
    one.click('start');
    while (one.live().exercises.length > 1) { one.click('swap', { i: 0 }); one.click('ex-remove', { i: 0 }); }
    one.click('swap', { i: 0 }); one.click('ex-remove', { i: 0 });
    ok('the only lift left cannot be removed (Discard is for that)', one.live().exercises.length === 1 && one.toasts.some((t) => /only lift/.test(t)));
  }
  {
    const r = C.normRoutines([{ id: 'r1', name: 'Mine', split: 'push', lifts: [{ exId: 'bb_curl', name: 'Barbell Curl', slot: -1, sets: 3 }, { exId: 'bb_bench', slot: 0, sets: 3 }] }])[0];
    ok('a routine saved with an added lift keeps it out of the day\'s slots', r.lifts[0].slot === -1 && r.lifts[1].slot === 0);
    const b = C.buildFromRoutine(r, [], { warmups: true });
    ok('and building it again gives that lift no warm-ups and a general rep range', !!b && b.exercises[0].sets.every((s) => !s.warm) && b.exercises[0].repRange.join() === '8,12');
    ok('control: a junk slot is still read as the first slot', C.normRoutines([{ id: 'r2', name: 'X', split: 'push', lifts: [{ exId: 'bb_bench', slot: -5, sets: 3 }] }])[0].lifts[0].slot === 0);
  }
  section('3. Progress and the full history');
  const P = require(path.join(DIR, 'coach-progress-logic.js'));
  const day = (n) => { const d = new Date(Date.UTC(2026, 0, 1 + n)); return d.toISOString().slice(0, 10); };
  // 70 workouts, push and pull in turn: bench climbs 5 lb a push day, rows stay at 135.
  const many = Array.from({ length: 70 }, (_, n) => (n % 2 === 0
    ? { id: 'p' + n, date: day(n), split: 'push', startedAt: 1, finishedAt: 1000 + n, mt: 1000 + n, exercises: [bench(135 + 5 * (n / 2), 5)] }
    : { id: 'q' + n, date: day(n), split: 'pull', startedAt: 1, finishedAt: 1000 + n, mt: 1000 + n, exercises: [{ exId: 'bb_row', name: 'Barbell Row', slot: 0, repRange: [6, 10], sets: [{ reps: 8, weight: 135, done: true }] }] })).reverse();
  {
    const lifts = P.liftsDone(many, C);
    ok('every lift done is listed, most-done first', lifts.length === 2 && lifts.every((l) => l.count === 35) && lifts[0].last === day(69));
    const s = P.series('bb_bench', many, C);
    ok('the line has one point per workout of that lift, oldest first', s.length === 35 && s[0].weight === 135 && s[34].weight === 135 + 5 * 34);
    const mixed = [{ id: 'm', date: '2026-03-01', finishedAt: 5, exercises: [bench(0, 0, { sets: [{ reps: 5, weight: 45, warm: true, done: true }, { reps: 30, weight: 300, done: true }, { reps: 5, weight: 200, done: true }, { reps: 3, weight: 260, kind: 'drop', done: true }, { reps: 4, weight: 250, done: false }] })] }];
    const ms = P.series('bb_bench', mixed, C);
    ok('it scores the sets detectPRs scores: no warm-up, drop set, unticked set or set over 12 reps', ms.length === 1 && ms[0].weight === 200 && ms[0].reps === 5, JSON.stringify(ms));
    const b = P.board(mixed, C)[0];
    ok('the board keeps the high-rep set as "most reps" (volume days are never dropped)', b.mostReps.reps === 30 && b.mostReps.weight === 300 && b.heaviest.weight === 300 && b.best.weight === 200, JSON.stringify(b));
    ok('only high-rep sets: no line, the board still has the lift', P.series('bb_bench', [{ id: 'h', date: '2026-03-02', finishedAt: 5, exercises: [bench(100, 40)] }], C).length === 0 && P.board([{ id: 'h', date: '2026-03-02', finishedAt: 5, exercises: [bench(100, 40)] }], C).length === 1);
    ok('deleted workouts never count', P.liftsDone([{ id: 'd', deleted: true, date: '2026-03-03', finishedAt: 5, exercises: [bench(100, 5)] }], C).length === 0);
    const g = P.chart([{ e1rm: 100 }, { e1rm: 150 }, { e1rm: 200 }], 320, 140, 12);
    ok('chart: oldest at the left, the highest at the top', g.dots[0].x === 12 && g.dots[2].x === 308 && g.dots[2].y === 12 && g.dots[0].y === 128 && g.min === 100 && g.max === 200);
    ok('chart: one point sits in the middle, a flat line at half height', P.chart([{ e1rm: 90 }], 320, 140, 12).dots[0].x === 160 && P.chart([{ e1rm: 90 }, { e1rm: 90 }], 320, 140, 12).dots[1].y === 70);
    const rows = C.historyList(many, many.length);
    ok('history rows say their split, and there are all 70', rows.length === 70 && rows[0].split === 'pull' && P.filterRows(rows, { split: 'push' }).length === 35 && P.filterRows(rows, { exId: 'bb_row' }).length === 35 && P.filterRows(rows, {}).length === 70);
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: many }, today: '2026-11-29', load: ['coach-edit-logic.js', 'coach-progress-logic.js'], fitness: true });
    ok('the card has a Progress button next to the history', /data-coach-action="prog-open">Progress</.test(h.card()));
    h.click('hist-open');
    const count = () => (h.html().match(/data-coach-action="hist-toggle"/g) || []).length;
    ok('the history shows a page of 60, not the newest 60 and nothing more', count() === 60 && /Show older \(10 more\)/.test(h.html()) && /70 workouts/.test(h.html()));
    h.click('hist-more');
    ok('Show older brings the rest', count() === 70 && !/Show older/.test(h.html()));
    h.click('hist-split', { val: 'pull' });
    ok('a day filter shows only that day, and says how many of all', count() === 35 && /35 of 70 workouts/.test(h.html()) && !/data-id="p\d+"/.test(h.html()));
    h.click('hist-split', { val: '' });
    h.fire('change', { type: 'change', target: { value: 'bb_bench', dataset: { coachField: 'hist-lift' } } });
    ok('a lift filter shows only workouts with that lift', count() === 35 && !/data-id="q\d+"/.test(h.html()) && /<option value="bb_bench" selected>/.test(h.html()));
    h.click('hist-toggle', { id: 'p68' });
    ok('a filtered row still opens', /data-coach-action="hist-edit" data-id="p68"/.test(h.html()));
    h.click('close');
    h.click('prog-open');
    const html = h.html();
    ok('Progress opens with a picker over every lift done', /<div class="wc-title">Progress<\/div>/.test(html) && /data-coach-field="prog-lift"/.test(html) && /<option value="bb_bench"/.test(html) && /<option value="bb_row"/.test(html));
    const line = /<polyline class="wc-prog-line" points="([^"]+)"/.exec(html);
    const first = (/<option value="([\w-]+)" selected>/.exec(html) || [])[1];
    ok('the chosen lift\'s estimated 1RM is drawn as a line, one point per workout', !!line && line[1].split(' ').length === 35, first);
    ok('the chart carries a text summary for screen readers', /<svg class="wc-prog-chart"[^>]*role="img" aria-label="Estimated 1RM for [^"]+35 workouts\."/.test(html));
    ok('the all-time bests list every lift', (html.match(/class="wc-board-row"/g) || []).length === 2);
    h.fire('change', { type: 'change', target: { value: first === 'bb_bench' ? 'bb_row' : 'bb_bench', dataset: { coachField: 'prog-lift' } } });
    ok('another lift from the picker redraws the chart for it', new RegExp('<option value="' + (first === 'bb_bench' ? 'bb_row' : 'bb_bench') + '" selected>').test(h.html()));
    h.click('close');
    ok('Close goes back to the card, and a later Workout tap builds a workout', !h.isOpen() && (h.click('open'), !!h.live()));
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: many }, today: '2026-11-29', fitness: true });
    ok('control: a page without the progress module has no Progress button', !/prog-open/.test(h.card()));
  }
  section('4. Adjustable rest: lengths in settings, +30 s on the bar, the real rest recorded');
  {
    ok('rest lengths: only the offered steps, anything else reads as the default', JSON.stringify(C.normRestLen({ compound: 180, other: 7, warm: 'x' })) === JSON.stringify({ compound: 180, other: 75, warm: 60 }));
    ok('restFor uses his lengths, and the old defaults without them', C.restFor('bb_bench', { compound: 180 }) === 180 && C.restFor('cable_fly', { other: 60 }) === 60 && C.restFor('bb_bench') === 150 && C.restFor('cable_fly') === 75);
    const t0 = 1.7e12;
    const st = (at, warm) => Object.assign({ reps: 5, weight: 100, done: true, at }, warm ? { warm: true } : {});
    const sess = { exercises: [{ exId: 'bb_bench', sets: [st(t0 - 60000, true), st(t0), st(t0 + 120000), st(t0 + 240000)] }, { exId: 'ohp', sets: [st(t0 + 240000 + 30 * 60000)] }] };
    const r = C.restStats(sess);
    ok('the real rest: the time since the set ticked before, a gap over 20 min left out as a break', !!r && r.count === 3 && r.avg === 100 && r.longest === 120, JSON.stringify(r));
    ok('no times on the sets (an older workout): nothing is made up', C.restStats({ exercises: [{ sets: [{ reps: 5, done: true }, { reps: 5, done: true }] }] }) === null);
  }
  {
    // a push day on bench, then legs (so today is push): the push day keeps bench at a weight, so it has warm-ups
    const legsLast = [{ id: 'l1', date: '2026-11-27', split: 'legs', startedAt: 1, finishedAt: 3, mt: 3, exercises: [{ exId: 'back_squat', name: 'Back Squat', slot: 0, repRange: [5, 8], sets: [{ reps: 5, weight: 225, done: true }] }] },
      { id: 'p1', date: '2026-11-25', split: 'push', startedAt: 1, finishedAt: 2, mt: 2, exercises: [bench(185, 5)] }];
    const h = makeHarness({ storage: { nbd_ds_workouts: legsLast, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
    h.click('settings-open');
    ok('the settings offer rest lengths for main lifts, other lifts and warm-ups', /data-coach-action="set-rest" data-k="compound" data-val="180">3:00</.test(h.html()) && /data-k="other" data-val="60"/.test(h.html()) && /data-k="warm" data-val="45"/.test(h.html()));
    h.click('set-rest', { k: 'compound', val: 180 }); h.click('set-rest', { k: 'warm', val: 45 }); h.click('set-rest', { k: 'other', val: 999 });
    ok('a choice is saved (and a value not offered is not)', h.settings().restLen.compound === 180 && h.settings().restLen.warm === 45 && h.settings().restLen.other === 75);
    h.click('close');
    let cb = null; const cleared = [];
    h.sandbox.setInterval = (fn) => { cb = fn; return 7; };
    h.sandbox.clearInterval = (id) => { cleared.push(id); };
    h.click('start');
    const ex = h.live().exercises, i = ex.findIndex((x) => C.BY_ID[x.exId] && C.BY_ID[x.exId].compound);
    const warmJ = ex[i].sets.findIndex((s) => s.warm), workJ = ex[i].sets.findIndex((s) => !s.warm);
    const left = () => Math.round((JSON.parse(h.store.get('nbd_ds_coach_rest')).until - Date.now()) / 1000);
    ok('(the day has warm-ups to tick)', warmJ > -1);
    if (warmJ > -1) h.click('done', { i, s: warmJ });
    ok('a warm-up rests his warm-up length', warmJ > -1 && Math.abs(left() - 45) <= 1);
    h.click('done', { i, s: workJ });
    ok('a main lift rests his main-lift length', Math.abs(left() - 180) <= 1, left());
    ok('the ticked set records when it was ticked', Number(h.live().exercises[i].sets[workJ].at) > 0);
    ok('the rest line in the logger has +30 s', /data-coach-action="rest-add"[^>]*>\+30 s</.test(h.html()));
    h.click('rest-add');
    ok('+30 s adds 30 seconds', Math.abs(left() - 210) <= 1, left());
    // time passes: the rest runs out
    const RealDate = Date, later = RealDate.now() + 10 * 60000;
    h.sandbox.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(later); } static now() { return later; } };
    cleared.length = 0; cb();
    ok('once "Go" is drawn the 1 Hz tick stops', cleared.indexOf(7) > -1);
    cb = null; h.click('rest-add');
    ok('+30 s after Go starts a fresh 30 s rest, and the tick again', !!cb && Math.round((JSON.parse(h.store.get('nbd_ds_coach_rest')).until - later) / 1000) === 30);
    h.click('done', { i, s: workJ });
    ok('unticking a set takes its time away', !('at' in h.live().exercises[i].sets[workJ]));
    h.sandbox.Date = RealDate;
    const bar = h.sandbox.document.getElementById('dsRestBar');
    h.click('close');
    ok('the slim rest bar under a closed coach has +30 s too', !!h.sandbox.document.getElementById('dsRestBar') && /data-coach-action="rest-add"/.test(h.sandbox.document.getElementById('dsRestBar').innerHTML), bar && bar.innerHTML);
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, readyCheck: false, warmups: false } }, today: '2026-11-29' });
    const RealDate = Date; let now = RealDate.now();
    h.sandbox.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } };
    h.click('start');
    h.click('done', { i: 0, s: 0 }); now += 90000; h.click('done', { i: 0, s: 1 }); now += 150000; h.click('done', { i: 0, s: 2 });
    h.finish();
    const saved = h.saved()[0].exercises[0].sets;
    ok('Finish keeps each set\'s time on the saved workout', saved.every((x) => Number(x.at) > 0) && saved[1].at - saved[0].at === 90000);
    ok('the summary says the real rest he took', /Rest between sets: 2:00 on average, longest 2:30/.test(h.html()), (h.html().match(/Rest between[^<]*/) || [''])[0]);
  }
  section('5. The check-in answers and a workout note kept on the saved workout');
  {
    const pushed = [];
    const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, warmups: false } }, today: '2026-11-29', load: ['coach-edit-logic.js'], cloud: { pushWorkout: (s) => { pushed.push(s); return Promise.resolve(true); } } });
    h.click('start');
    h.click('ready-set', { k: 'sleep', v: 3 }); h.click('ready-set', { k: 'sore', v: 2 }); h.click('ready-set', { k: 'energy', v: 2 });
    h.field('reps', 0, 0, '8'); h.click('done', { i: 0, s: 0 });
    h.finish();
    const w = h.saved()[0];
    ok('the check-in is kept on the saved workout', !!w.ready && w.ready.sleep === 3 && w.ready.sore === 2 && w.ready.energy === 2 && w.ready.total === 7 && w.ready.level === 'ok', JSON.stringify(w.ready));
    ok('the summary has a box for a workout note', /<textarea class="wc-in wc-wnote" id="wcWNote"[^>]*maxlength="500"[^>]*data-coach-field="wnote" data-id="[^"]+">/.test(h.html()));
    const mt0 = w.mt;
    h.fire('input', { type: 'input', target: { value: 'hotel', dataset: { coachField: 'wnote', id: w.id } } });
    ok('typing saves nothing yet (no redraw under the caret)', !('notes' in h.saved()[0]));
    h.fire('change', { type: 'change', target: { value: '  Hotel gym <b>knee</b>  ', dataset: { coachField: 'wnote', id: w.id } } });
    const w2 = h.saved()[0];
    ok('leaving the box saves the note on the workout, with a newer mt, and pushes it', w2.notes === 'Hotel gym <b>knee</b>' && w2.mt > mt0 && pushed.some((s) => s.id === w.id && s.notes === w2.notes));
    h.click('close'); h.click('hist-open'); h.click('hist-toggle', { id: w.id });
    const html = h.html();
    ok('the history shows the note, escaped', /class="wc-hist-note">[^<]*Hotel gym &lt;b&gt;knee&lt;\/b&gt;</.test(html));
    ok('and the check-in in words', /Check-in 7\/9: sleep Good, soreness Some, energy OK/.test(html));
    h.click('hist-edit', { id: w.id });
    ok('Edit has the note too', /data-coach-field="ed-note">Hotel gym &lt;b&gt;knee&lt;\/b&gt;<\/textarea>/.test(h.html()));
    h.fire('input', { target: { value: 'x'.repeat(600), dataset: { coachField: 'ed-note' } } });
    h.click('ed-save');
    ok('a note is kept to 500 characters', h.saved()[0].notes.length === 500);
    h.click('hist-edit', { id: w.id }); h.fire('input', { target: { value: '   ', dataset: { coachField: 'ed-note' } } }); h.click('ed-save');
    ok('an emptied note is removed, not stored blank', !('notes' in h.saved()[0]));
  }
  {
    const h = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, warmups: false } }, today: '2026-11-29' });
    h.click('start'); h.click('ready-skip');
    h.field('reps', 0, 0, '8'); h.finish();
    ok('a skipped check-in stores nothing (no made-up answers)', !('ready' in h.saved()[0]));
    const h2 = makeHarness({ storage: { nbd_ds_workouts: [], nbd_ds_coach: { noteSeen: true, warmups: false } }, today: '2026-11-29' });
    h2.click('start'); h2.click('ready-set', { k: 'sleep', v: 1 }); h2.field('reps', 0, 0, '8'); h2.finish();
    ok('nor does a half-answered one', !('ready' in h2.saved()[0]));
  }
  section('7. Restore from a backup file, through the history merge');
  const Rst = require(path.join(DIR, 'coach-restore-logic.js'));
  // Two bench workouts where the later one (230) is a PR over the earlier one (135).
  const twoWeeks = () => {
    const a = { id: 'a', date: '2026-11-01', split: 'push', startedAt: 1, finishedAt: 100, mt: 100, exercises: [bench(135, 8)], prs: [] };
    const c = { id: 'c', date: '2026-11-15', split: 'push', startedAt: 1, finishedAt: 300, mt: 300, exercises: [bench(230, 8)] };
    c.prs = C.storedPRs(C.detectPRs(c, [a]));
    return [c, a];
  };
  const heavyOld = { id: 'z', date: '2026-10-25', split: 'push', startedAt: 1, finishedAt: 50, mt: 50, exercises: [bench(250, 8)], prs: [] };
  {
    const here = threeWeeks();                                   // c, b, a
    const older = { id: 'z', date: '2026-10-25', split: 'push', startedAt: 1, finishedAt: 50, mt: 50, exercises: [bench(250, 5)], prs: [] };
    const edited = Object.assign({}, here[2], { mt: 999, notes: 'edited on the other phone' });
    const stale = Object.assign({}, here[1], { mt: 1, exercises: [bench(1, 1)] });
    const file = { app: 'No Big Deal Workout', format: 1, sessions: [older, edited, stale, here[0], { id: 'dead', deleted: true, mt: 5 }, { id: 'live', date: '2026-11-29', exercises: [] }, { id: 'bad', date: '2026-11-02', finishedAt: 9, exercises: [{ exId: 'bb_bench', sets: [{ reps: 'lots', weight: 100 }] }] }, older] };
    const p = Rst.planRestore(JSON.stringify(file), here, { coach: C });
    ok('the dry run sorts every workout in the file', p.ok && p.add.map((s) => s.id).join() === 'z' && p.newer.map((s) => s.id).join() === 'a' && p.older === 1 && p.same === 1 && p.skipped === 2 && p.total === 4, JSON.stringify({ add: p.add.length, newer: p.newer.length, older: p.older, same: p.same, skipped: p.skipped, total: p.total }));
    ok('and says it in plain words', p.lines.some((l) => /1 workout is not on this device and will be added/.test(l)) && p.lines.some((l) => /1 newer copy replaces an older one here/.test(l)) && p.lines.some((l) => /2 entries are not a finished workout/.test(l)), p.lines.join(' | '));
    ok('a tombstone in the file never deletes anything here', !p.add.concat(p.newer).some((s) => s.id === 'dead'));
    const r = Rst.applyRestore(here, p, { coach: C, edit: E, now: 9000 });
    const by = (id) => r.sessions.find((s) => s.id === id);
    ok('restore adds the missing workout and takes the newer copy', !!by('z') && by('a').notes === 'edited on the other phone' && r.sessions.length === 4);
    ok('an older copy in the file never wins', by('b').exercises[0].sets[0].weight === 2250);
    const two = twoWeeks(), r2 = Rst.applyRestore(two, Rst.planRestore(JSON.stringify([heavyOld]), two, { coach: C }), { coach: C, edit: E, now: 9000 });
    ok('before: 230 is a PR over 135', two[0].prs.length === 1);
    ok('a restored older heavy workout redoes the PRs of later ones (250 before it: 230 is not a PR)', r2.sessions.find((x) => x.id === 'c').prs.length === 0 && r2.changed.some((x) => x.id === 'c') && r2.changed.some((x) => x.id === 'z'), JSON.stringify(r2.changed.map((x) => x.id)));
    ok('control: without the edit module the restore still works, the PR lists are left as they were', Rst.applyRestore(two, Rst.planRestore(JSON.stringify([heavyOld]), two, { coach: C }), { coach: C }).sessions.find((x) => x.id === 'c').prs.length === 1);
    const again = Rst.planRestore(JSON.stringify(file), r.sessions, { coach: C });
    ok('restoring the same file again adds nothing (idempotent)', again.ok && !again.canApply && again.add.length === 0 && again.newer.length === 0 && /Nothing to restore/.test(again.lines.join(' ')));
    ok('a workout deleted on this device stays deleted', Rst.planRestore(JSON.stringify([older]), here, { coach: C, tomb: [{ id: 'z', mt: 1 }] }).add.length === 0);
    ok('a Daily Success "Download my data" file works the same (it has sessions too)', Rst.planRestore(JSON.stringify({ format: 1, pages: [], sessions: [older] }), here, { coach: C }).add.length === 1);
    ok('not JSON, or no workouts: a plain reason, nothing planned', /not JSON/.test(Rst.planRestore('hello', here, { coach: C }).error) && /no workouts/.test(Rst.planRestore('{"pages":[]}', here, { coach: C }).error));
    // 2026-11-29 review: a backup taken before Daily Success copied the workout into its day page still says inLog false. Restored, it
    // must not be copied into that day's Exercise Log a second time.
    const notYet = Object.assign({}, older, { inLog: false }), inLogP = Rst.planRestore(JSON.stringify([notYet]), here, { coach: C });
    ok('a restored workout that the backup says is not in the log yet is never copied into a day page again', inLogP.add.length === 1 && !('inLog' in inLogP.add[0]) && !('inLog' in Rst.applyRestore(here, inLogP, { coach: C }).sessions.find((s) => s.id === 'z')));
    // 2026-11-29 review: a workout whose delete has synced is taken out again by the next sync; the dry run must not promise it back
    ok('a dry run that adds workouts says a synced delete cannot come back this way', p.lines.some((l) => /deleted and that delete has synced, it cannot come back this way/.test(l)), p.lines.join(' | '));
    ok('control: a dry run that adds nothing does not say it', !again.lines.some((l) => /cannot come back/.test(l)));
    ok('control: one already in the log keeps saying so', Rst.planRestore(JSON.stringify([Object.assign({}, older, { inLog: true })]), here, { coach: C }).add[0].inLog === true);
  }
  {
    const pushed = [];
    let syncs = 0;
    const h = makeHarness({ storage: { nbd_ds_workouts: twoWeeks() }, today: '2026-11-29', load: ['coach-edit-logic.js', 'coach-restore-logic.js'], cloud: { pushWorkout: (s) => { pushed.push(s); return Promise.resolve(true); }, retry: () => { syncs++; return Promise.resolve(); } } });
    h.click('settings-open');
    ok('Coach settings has "Restore from a backup" with a file picker for .json', /Restore from a backup/.test(h.html()) && /<input type="file" class="wc-file" accept="\.json,application\/json" data-coach-field="restore-file">/.test(h.html()));
    const el = { value: 'C:\\fakepath\\workout-backup.json', files: [{ name: 'workout-backup.json', size: 400, text: () => Promise.resolve(JSON.stringify({ sessions: [heavyOld] })) }], dataset: { coachField: 'restore-file' } };
    h.fire('change', { type: 'change', target: el });
    await tick();
    ok('choosing a file only shows what it would do', /1 workout is not on this device and will be added/.test(h.html()) && h.saved().length === 2 && /data-coach-action="restore-apply">Restore 1 workout</.test(h.html()));
    ok('the picker is cleared so the same file can be chosen again', el.value === '');
    h.click('restore-cancel');
    ok('Cancel changes nothing', h.saved().length === 2 && !/restore-apply/.test(h.html()));
    h.fire('change', { type: 'change', target: el }); await tick();
    h.click('restore-apply');
    ok('Restore adds it through the merge', h.saved().length === 3 && h.saved().some((s) => s.id === 'z'));
    ok('and the later workout whose PR it changes is updated too', h.saved().some((s) => s.id === 'c' && s.prs.length === 0));
    // 2026-11-29 review: never a blind push from the file (it would overwrite a newer cloud copy); the ledger-aware sync sends them, in batches
    ok('nothing from the file is pushed one by one', pushed.length === 0, JSON.stringify(pushed.map((s) => s.id)));
    ok('the sync is started once instead, to send what the cloud lacks', syncs === 1, String(syncs));
    ok('the screen says how many', h.toasts.indexOf('Restored 1 workout') > -1);
    h.fire('change', { type: 'change', target: el }); await tick();
    ok('the same file a second time: nothing to restore, no Restore button', /Nothing to restore/.test(h.html()) && !/restore-apply/.test(h.html()));
    const big = { value: 'x', files: [{ name: 'huge.json', size: 20 * 1024 * 1024, text: () => Promise.resolve('[]') }], dataset: { coachField: 'restore-file' } };
    h.fire('change', { type: 'change', target: big });
    ok('a file far too big is refused before it is read', /too big/.test(h.html()));
    h.click('close'); h.click('start'); h.click('settings');
    ok('control: the gear inside a workout does not carry the restore (only the settings screen does)', !/restore-file/.test(h.html()));
  }
  {
    // An older Safari with no Blob.text(): the file is read with a FileReader instead.
    const h = makeHarness({ storage: { nbd_ds_workouts: twoWeeks() }, today: '2026-11-29', load: ['coach-restore-logic.js'] });
    h.sandbox.FileReader = class { addEventListener(t, fn) { this['_' + t] = fn; } readAsText() { this.result = JSON.stringify({ sessions: [heavyOld] }); setImmediate(() => this._load()); } };
    h.click('settings-open');
    h.fire('change', { type: 'change', target: { value: 'x', files: [{ name: 'b.json', size: 300 }], dataset: { coachField: 'restore-file' } } });
    await tick(); await tick();
    ok('a phone without Blob.text() reads the file with a FileReader', /1 workout is not on this device and will be added/.test(h.html()));
  }
  {
    // 2026-11-29 review (blocking): the real sync module on a fake cloud (tests/helpers/ds-sync-harness.js). A new phone with no signal
    // restores Monday's backup while the cloud holds Wednesday's edit of one of its workouts. When the signal is back, Wednesday's copy
    // must win in the cloud and on the phone; the workout only in the backup still reaches the cloud.
    const { boot } = require('./helpers/ds-sync-harness.js');
    const monday = Object.assign({}, heavyOld, { id: 'w1', mt: 50, notes: 'monday' });
    const wednesday = Object.assign({}, heavyOld, { id: 'w1', mt: 700, notes: 'edited on wednesday', exercises: [bench(255, 8)] });
    const other = Object.assign({}, heavyOld, { id: 'w2', date: '2026-10-26', finishedAt: 60, mt: 60 });
    const sh = boot({ offline: true, window: { loadPages: undefined, dsRefreshView: undefined }, storage: { nbd_last_uid: 'U1', nbd_ds_workouts: [] },
      cloud: { 'users/U1/ds_workouts/w1': Object.assign({}, wednesday, { _updatedAt: 1 }) } });
    await sh.flush();   // the module body has run: NBDDsCloud is on the page
    const coach = makeHarness({ store: sh.store, today: '2026-11-29', load: ['coach-edit-logic.js', 'coach-restore-logic.js'], cloud: sh.window.NBDDsCloud });
    await sh.signIn('U1');
    coach.click('settings-open');
    coach.fire('change', { type: 'change', target: { value: 'x', files: [{ name: 'monday.json', size: 900, text: () => Promise.resolve(JSON.stringify({ sessions: [monday, other] })) }], dataset: { coachField: 'restore-file' } } });
    await tick();
    coach.click('restore-apply'); await sh.flush();
    ok('offline on a new phone: both workouts from the backup are restored here', coach.saved().length === 2 && coach.saved().some((s) => s.id === 'w1' && s.notes === 'monday'));
    await sh.goOnline(); await sh.advance(60000);
    const cw = sh.cloud.get('users/U1/ds_workouts/w1') || {};
    ok('back online: the cloud keeps Wednesday\'s newer copy (the older backup copy never overwrites it)', cw.mt === 700 && cw.notes === 'edited on wednesday', JSON.stringify({ mt: cw.mt, notes: cw.notes }));
    const lw = (sh.read('nbd_ds_workouts') || []).find((s) => s.id === 'w1') || {};
    ok('and the phone ends up with Wednesday\'s copy too', lw.mt === 700 && lw.notes === 'edited on wednesday', JSON.stringify({ mt: lw.mt, notes: lw.notes }));
    ok('the workout only in the backup reaches the cloud', sh.cloud.has('users/U1/ds_workouts/w2'));
  }
  {
    // 2026-11-29 second review (blocking): the same, when the backup copy's stored PR list differs from a recompute (an older, lighter
    // workout in the same file makes Monday's 250 a PR). Redoing that PR list must not give the old copy a fresh mt.
    const { boot } = require('./helpers/ds-sync-harness.js');
    const w0 = { id: 'w0', date: '2026-10-20', split: 'push', startedAt: 1, finishedAt: 40, mt: 40, exercises: [bench(200, 8)], prs: [] };
    const monday = Object.assign({}, heavyOld, { id: 'w1', mt: 50, notes: 'monday', prs: [] });
    const wednesday = Object.assign({}, monday, { mt: 700, notes: 'edited on wednesday', exercises: [bench(255, 8)] });
    const pure = Rst.applyRestore([], Rst.planRestore(JSON.stringify([w0, monday]), [], { coach: C }), { coach: C, edit: E, now: 1795998042799 });
    const pw1 = pure.sessions.find((s) => s.id === 'w1');
    ok('a restored copy whose PRs are redone gets its PR list redone (250 over 200 is a PR)', pw1.prs.length > 0, JSON.stringify(pw1.prs));
    ok('but keeps the mt it had in the file', pw1.mt === 50 && pure.changed.find((s) => s.id === 'w1').mt === 50, String(pw1.mt));
    const sh = boot({ offline: true, window: { loadPages: undefined, dsRefreshView: undefined }, storage: { nbd_last_uid: 'U1', nbd_ds_workouts: [] },
      cloud: { 'users/U1/ds_workouts/w1': Object.assign({}, wednesday, { _updatedAt: 1 }) } });
    await sh.flush();
    const coach = makeHarness({ store: sh.store, today: '2026-11-29', load: ['coach-edit-logic.js', 'coach-restore-logic.js'], cloud: sh.window.NBDDsCloud });
    await sh.signIn('U1');
    coach.click('settings-open');
    coach.fire('change', { type: 'change', target: { value: 'x', files: [{ name: 'monday.json', size: 900, text: () => Promise.resolve(JSON.stringify({ sessions: [w0, monday] })) }], dataset: { coachField: 'restore-file' } } });
    await tick();
    coach.click('restore-apply'); await sh.flush();
    ok('offline: the restored Monday copy has its PRs redone and its own mt', coach.saved().some((s) => s.id === 'w1' && s.mt === 50 && s.prs.length > 0), JSON.stringify(coach.saved().map((s) => [s.id, s.mt])));
    await sh.goOnline(); await sh.advance(60000);
    const cw = sh.cloud.get('users/U1/ds_workouts/w1') || {};
    ok('back online: the cloud keeps Wednesday\'s copy even when the backup copy\'s PRs were redone', cw.mt === 700 && cw.notes === 'edited on wednesday', JSON.stringify({ mt: cw.mt, notes: cw.notes }));
    const lw = (sh.read('nbd_ds_workouts') || []).find((s) => s.id === 'w1') || {};
    ok('and the phone ends up with Wednesday\'s copy', lw.mt === 700 && lw.notes === 'edited on wednesday', JSON.stringify({ mt: lw.mt, notes: lw.notes }));
    ok('the lighter workout only in the backup still reaches the cloud', sh.cloud.has('users/U1/ds_workouts/w0'));
  }
  {
    // ...and for a later workout already on this phone, when this phone's history lags the cloud: restoring an older heavy workout
    // redoes the PRs of 'c', but the cloud holds a newer edit of 'c' this phone has not seen. That edit must survive.
    const { boot } = require('./helpers/ds-sync-harness.js');
    const local = twoWeeks();                                    // c (mt 300, a PR over a), a
    const cNewer = Object.assign({}, local[0], { mt: 800, notes: 'edited on the other phone' });
    const sh = boot({ offline: true, window: { loadPages: undefined, dsRefreshView: undefined }, storage: { nbd_last_uid: 'U1', nbd_ds_workouts: local },
      cloud: { 'users/U1/ds_workouts/c': Object.assign({}, cNewer, { _updatedAt: 1 }), 'users/U1/ds_workouts/a': Object.assign({}, local[1], { _updatedAt: 1 }) } });
    await sh.flush();
    const coach = makeHarness({ store: sh.store, today: '2026-11-29', load: ['coach-edit-logic.js', 'coach-restore-logic.js'], cloud: sh.window.NBDDsCloud });
    await sh.signIn('U1');
    coach.click('settings-open');
    coach.fire('change', { type: 'change', target: { value: 'x', files: [{ name: 'old.json', size: 400, text: () => Promise.resolve(JSON.stringify({ sessions: [heavyOld] })) }], dataset: { coachField: 'restore-file' } } });
    await tick();
    coach.click('restore-apply'); await sh.flush();
    ok('offline: the later workout gets its PRs redone and keeps its mt', coach.saved().some((s) => s.id === 'c' && s.prs.length === 0 && s.mt === 300), JSON.stringify(coach.saved().map((s) => [s.id, s.mt, (s.prs || []).length])));
    await sh.goOnline(); await sh.advance(60000);
    const cc = sh.cloud.get('users/U1/ds_workouts/c') || {};
    ok('back online: the cloud keeps the other phone\'s newer edit of the later workout', cc.mt === 800 && cc.notes === 'edited on the other phone', JSON.stringify({ mt: cc.mt, notes: cc.notes }));
    ok('the restored workout reaches the cloud', sh.cloud.has('users/U1/ds_workouts/z'));
  }
})().catch((e) => { ok('the checks ran', false, e && e.stack); }).then(() => T.done());
