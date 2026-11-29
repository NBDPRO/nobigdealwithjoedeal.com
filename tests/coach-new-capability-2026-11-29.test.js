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
})().catch((e) => { ok('the checks ran', false, e && e.stack); }).then(() => T.done());
