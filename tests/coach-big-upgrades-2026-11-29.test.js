/**
 * tests/coach-big-upgrades-2026-11-29.test.js
 *
 * Workout Coach bigger upgrades (audit 2026-11-29, roadmap.bigUpgrades 1-5). Every check runs the shipped code (the real coach
 * screen in tests/helpers/coach-ui-harness.js, or a file in a vm) or reads CSS declarations; none matches source text.
 *
 *   1. Coach settings open from the home card as their own screen (no workout needed), and a first workout on an empty history
 *      starts with a three-step setup (rotation, equipment, bar and plates).
 *
 * Run: node tests/coach-big-upgrades-2026-11-29.test.js
 */
'use strict';

const kit = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

const T = kit.suite('WORKOUT COACH BIGGER UPGRADES (2026-11-29)');
const { ok, section } = T;

// One finished workout (so the history is not empty and the setup is not offered).
const ONE = [{ id: 'f1', date: '2026-11-20', split: 'push', startedAt: 1, finishedAt: 2, mt: 2, inLog: true,
  exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, repRange: [5, 8], sets: [{ reps: 8, weight: 135, rpe: 8, done: true }] }] }];
// The lift notes need their logic file in the page, as both pages load it (the harness loads only the coach).
const withNotes = (h) => { require('vm').runInContext(kit.read('docs/pro/daily-success/js/exercise-notes-logic.js'), h.sandbox); return h; };
const ROUTINE = [{ id: 'r1', name: 'Push A', split: 'push', lifts: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: 3 }] }];

section('1a. Coach settings open from the home card, with no workout');
{
  const h = makeHarness({ storage: { nbd_ds_workouts: ONE, nbd_ds_coach_routines: ROUTINE }, today: '2026-11-29', fitness: true });
  const card = h.card();
  ok('the card has a Coach settings button', /data-coach-action="settings-open"[^>]*>Coach settings</.test(card), card.slice(0, 400));
  ok('next to Workout history', card.indexOf('data-coach-action="hist-open"') > -1);
  h.click('settings-open');
  const html = h.html();
  ok('it opens the coach as its own screen', h.isOpen() && /<div class="wc-title">Coach settings<\/div>/.test(html));
  ok('with every setting on it: rotation, equipment, plates, warm-ups, rest alert, avoid list, own lifts, routines',
    ['set-rotation', 'toggle-equip', 'set-bar', 'toggle-plate', 'set-warmups', 'set-restalert', 'toggle-avoid-pat', 'custom-add', 'routine-del'].every((a) => html.indexOf('data-coach-action="' + a + '"') > -1));
  ok('and no workout is built to show them', h.live() === null && !/data-coach-field="weight"/.test(html));
  ok('the hint says changes apply to the next workout', /Changes apply to your next workout\./.test(html));
  h.click('set-rotation', { val: 'ul' });
  ok('a change saves at once and the screen stays on the settings', h.settings().rotation === 'ul' && /<div class="wc-title">Coach settings<\/div>/.test(h.html()) && h.live() === null);
  h.click('toggle-equip', { val: 'barbell' });
  ok('equipment too', h.settings().equip.indexOf('barbell') === -1);
  h.fire('change', { type: 'change', target: { value: 'Chest day', dataset: { coachField: 'rt-name', id: 'r1' } } });
  ok('a routine is renamed here without starting a workout', h.store.get('nbd_ds_coach_routines').indexOf('"Chest day"') > -1 && h.live() === null);
  h.click('routine-del', { id: 'r1' });
  ok('and removed', JSON.parse(h.store.get('nbd_ds_coach_routines')).length === 0 && h.live() === null);
  h.click('close');
  ok('Close goes back to the card and leaves nothing behind', !h.isOpen() && h.live() === null);
  h.click('open');
  ok('a later Resume/Workout tap builds a workout, not the settings screen', h.isOpen() && h.live() !== null && !/<div class="wc-title">Coach settings/.test(h.html()));
  h.click('settings-open');
  ok('opened while a workout is in progress, the screen says that workout keeps its plan', /The workout in progress keeps its plan/.test(h.html()));
  h.click('close'); h.click('open');
  ok('and the workout is still there to resume', /data-coach-field="weight"/.test(h.html()));
}

section('1b. The first workout starts with a three-step setup');
{
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29', firstRun: true });
  h.click('start');
  ok('step 1 of 3: the rotation, and no workout is built yet', /Step 1 of 3/.test(h.html()) && /How do you split your week\?/.test(h.html()) && h.live() === null);
  ok('the setup opens in the coach screen', h.isOpen());
  h.click('set-rotation', { val: 'ul' });
  ok('the choice is saved at once and the step stays', h.settings().rotation === 'ul' && /Step 1 of 3/.test(h.html()));
  h.click('setup-next');
  ok('step 2: the equipment', /Step 2 of 3/.test(h.html()) && /What equipment do you have\?/.test(h.html()) && /data-coach-action="setup-back"/.test(h.html()));
  ok('the keyboard focus moves to the top of the new step', !!h.active() && h.active().owner && h.active().dataset.coachAction === 'close');
  h.click('toggle-equip', { val: 'barbell' }); h.click('toggle-equip', { val: 'machine' });
  h.click('setup-back');
  ok('Back goes to step 1 and keeps what was chosen', /Step 1 of 3/.test(h.html()) && h.settings().equip.indexOf('barbell') === -1);
  h.click('setup-next'); h.click('setup-next');
  ok('step 3: bar and plates', /Step 3 of 3/.test(h.html()) && /data-coach-action="set-bar"/.test(h.html()) && /Build my first workout/.test(h.html()));
  h.click('set-bar', { val: 35 }); h.click('toggle-plate', { val: 2.5 });
  h.click('setup-done');
  const live = h.live(), C = h.sandbox.NBDCoach;
  ok('Build my first workout builds it from the chosen rotation', !!live && live.split === 'upper', live && live.split);
  ok('with only the equipment he has', !!live && live.exercises.length > 0 && live.exercises.every((x) => ['barbell', 'machine'].indexOf((C.BY_ID[x.exId] || {}).equip) === -1), live && live.exercises.map((x) => x.exId).join(','));
  ok('and the bar and plates he chose', h.settings().plates.bar === 35 && h.settings().plates.plates.indexOf(2.5) === -1);
  ok('the setup is not asked again', h.settings().setupDone === true);
  h.click('discard'); h.click('discard'); h.click('start');
  ok('the next Start goes straight to a workout', !!h.live() && !/Set up your coach/.test(h.html()));
}
{
  const h = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29', firstRun: true });
  h.click('start'); h.click('close');
  ok('closing the setup builds nothing and asks again next time', h.live() === null && !(h.settings() && h.settings().setupDone));
  h.click('start');
  ok('...and it does', /Step 1 of 3/.test(h.html()));
  h.click('setup-skip');
  ok('Skip setup builds the workout with what is set, and is remembered', !!h.live() && h.settings().setupDone === true);
}
{
  const h = makeHarness({ storage: { nbd_ds_workouts: ONE }, today: '2026-11-29', firstRun: true });
  h.click('start');
  ok('control: someone who has finished a workout is never asked', !!h.live() && !/Set up your coach/.test(h.html()));
  const h2 = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29', firstRun: true });
  h2.sandbox.NBDCoachUI.start();
  ok('control: every other Start (Today bar, Next Up) goes through the setup too', /Step 1 of 3/.test(h2.html()) && h2.live() === null);
}
{
  const css = kit.read('docs/pro/daily-success/css/workout-coach.css');
  const prog = kit.cssRule(css, '.wc-progress');
  ok('the setup progress line is a block the full width (it is SVG attributes, no inline style)', !!prog && prog.display === 'block' && prog.width === '100%');
}

section('2. The logger: the first lift above the fold, lighter lift cards');
{
  const h = withNotes(makeHarness({ storage: { nbd_ds_workouts: ONE, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' }));
  h.click('start');
  const html = h.html(), first = html.indexOf('<div class="wc-ex');
  const before = html.slice(0, first);
  ok('the first lift is the first card under the header', first > -1 && /^<div class="wc-ex" data-wc-block="0"/.test(html.slice(first)));
  ok('the day chips, Switch it up, the RPE line and the behind line are not stacked above it', !/data-coach-action="split"|data-coach-action="reroll"|RPE = effort|wc-behind/.test(before));
  ok('one "Change workout" button stands in for them, closed', /data-coach-action="change" aria-expanded="false"/.test(before) && />Change workout </.test(before));
  h.click('change');
  ok('it opens the day chips, Switch it up and the RPE line', /data-coach-action="change" aria-expanded="true"/.test(h.html()) && /data-coach-action="split"/.test(h.html()) && /data-coach-action="reroll"/.test(h.html()) && /RPE = effort/.test(h.html()));
  h.click('change');
  ok('and closes again', !/data-coach-action="reroll"/.test(h.html()));
  h.click('settings');
  ok('the RPE line is in the settings too', /RPE = effort/.test(h.html()));
  h.click('settings');

  const top = /<div class="wc-top">([\s\S]*?)<\/div>\s*<\/div>/.exec(h.html());
  const minBtn = /<button class="wc-x wc-min" data-coach-action="close" aria-label="([^"]*)">([\s\S]*?)<\/button>/.exec(h.html());
  ok('the top-left button is named and drawn as minimise (it keeps the workout), not as a close X', !!minBtn && /Minimise/.test(minBtn[1]) && /stays saved/.test(minBtn[1]) && /<svg/.test(minBtn[2]) && minBtn[2].indexOf('✕') === -1);
  const fill = () => { const m = /class="wc-progress-f" x="0" y="0" width="(\d+)"/.exec(h.html()); return m ? +m[1] : -1; };
  ok('a progress line sits in the header, empty before any set', !!top && fill() === 0);
  const work0 = h.live().exercises[0].sets.map((s, j) => (s.warm ? -1 : j)).filter((j) => j > -1);
  h.click('done', { i: 0, s: work0[0] });
  const total = h.live().exercises.reduce((n, x) => n + x.sets.filter((s) => !s.warm).length, 0);
  ok('and fills as sets are ticked', fill() === Math.round(100 / total), fill() + ' of ' + total);

  ok('the lift note is a "+ Add note" link, not a box that looks like a set field', /data-coach-action="note-open" data-ex="[^"]+"[^>]*>\+ Add note</.test(h.html()) && !/data-coach-field="exnote"/.test(h.html()));
  const ex0 = h.live().exercises[0].exId;
  h.click('note-open', { ex: ex0 });
  ok('tapping it opens the box and puts the caret in it', h.html().indexOf('data-coach-field="exnote" data-ex="' + ex0 + '"') > -1 && !!h.active() && / data-coach-field="exnote"/.test(h.active().attrs || ''));
  h.fire('change', { type: 'change', target: { value: 'elbows in', dataset: { coachField: 'exnote', ex: ex0 } } });
  const h2 = withNotes(makeHarness({ storage: { nbd_ds_workouts: ONE, nbd_ds_coach: { noteSeen: true, readyCheck: false }, nbd_ds_coach_notes: JSON.parse(h.store.get('nbd_ds_coach_notes')), nbd_ds_coach_live: h.live() }, today: '2026-11-29' }));
  h2.click('open');
  ok('a lift that already has a note today shows its box with the note', h2.html().indexOf('data-coach-field="exnote" data-ex="' + ex0 + '"') > -1 && /value="elbows in"/.test(h2.html()));

  ok('Avoid is no longer a button on every lift card', !/data-coach-action="avoid-ex"/.test(h.html()));
  h.click('swap', { i: 1 });
  ok('it is the first choice in the Swap panel', /data-coach-action="avoid-ex" data-i="1"[^>]*>Avoid this lift</.test(h.html()));
  h.click('swap', { i: 1 });

  // tick every working set of the first lift
  work0.slice(1).forEach((j) => h.click('done', { i: 0, s: j }));
  const weight0 = () => / data-coach-field="weight" data-i="0" /.test(h.html());
  ok('the lift just finished stays open (its last set may still want an RPE)', weight0() && !/data-coach-action="ex-open" data-i="0"/.test(h.html()));
  const work1 = h.live().exercises[1].sets.findIndex((s) => !s.warm);
  h.click('done', { i: 1, s: work1 });
  ok('once the next lift is started the finished one folds to one line', !weight0() && /data-coach-action="ex-open" data-i="0" aria-expanded="false"/.test(h.html())
    && new RegExp('wc-ex-sum">' + work0.length + ' sets').test(h.html()), (/wc-ex-sum">[^<]*/.exec(h.html()) || [''])[0]);
  h.click('ex-open', { i: 0 });
  ok('tapping the line opens it again, with a Fold button', weight0() && /data-coach-action="ex-fold" data-i="0"/.test(h.html()));
  h.click('ex-fold', { i: 0 });
  ok('and Fold folds it', !weight0());
  h.finish();
  const saved = h.saved()[0];
  ok('Finish still saves every set of a folded lift', !!saved && saved.exercises[0].sets.filter((s) => !s.warm).length === work0.length);

  const css = kit.read('docs/pro/daily-success/css/workout-coach.css');
  const kind = kit.cssRules(css).filter((r) => r.selectors.includes('button.wc-kind') && r.decls.border);
  ok('the set-number button has a visible edge (it is tappable: normal, drop, failure): the last border rule wins', kind.length > 0 && /dashed/.test(kind[kind.length - 1].decls.border), JSON.stringify(kind.map((r) => r.decls.border)));
  const line = kit.cssRule(css, '.wc-ex-line');
  ok('the folded line is a full-width tap target of 48px', !!line && line['min-height'] === '48px' && line.width === '100%');
}

T.done();
