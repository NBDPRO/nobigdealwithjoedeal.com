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

  const top = /<div class="wc-top"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/.exec(h.html());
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
  // 2026-11-29 review: open and Fold redrew the whole logger, and the control that had focus was gone, so VoiceOver / keyboard
  // focus fell back to the dialog (the top of the logger). Now only that lift is redrawn and focus goes to what stands for it.
  {
    const w0 = h.writes(), p0 = h.patches();
    h.node('[data-coach-action="ex-open"][data-i="0"]').focus();
    h.click('ex-open', { i: 0 });
    const a1 = h.active();
    ok('opening a folded lift from the keyboard puts focus on its Fold button, not the top of the dialog', !!a1 && a1.dataset && a1.dataset.coachAction === 'ex-fold' && a1.dataset.i === '0', a1 && JSON.stringify(a1.dataset));
    h.click('ex-fold', { i: 0 });
    const a2 = h.active();
    ok('and Fold puts it on the folded line it became', !!a2 && a2.dataset && a2.dataset.coachAction === 'ex-open' && a2.dataset.i === '0', a2 && JSON.stringify(a2.dataset));
    ok('both redraw only that lift (no full redraw)', h.writes() === w0 && h.patches() > p0, (h.writes() - w0) + ' full redraws');
    const page = h.pageButton('open'); h.focusOn(page);
    h.click('ex-open', { i: 0 });
    ok('control: with focus outside the dialog (a tap), focus is not moved', h.active() === page);
    h.click('ex-fold', { i: 0 });
  }
  h.finish();
  const saved = h.saved()[0];
  ok('Finish still saves every set of a folded lift', !!saved && saved.exercises[0].sets.filter((s) => !s.warm).length === work0.length);

  const css = kit.read('docs/pro/daily-success/css/workout-coach.css');
  const kind = kit.cssRules(css).filter((r) => r.selectors.includes('button.wc-kind') && r.decls.border);
  ok('the set-number button has a visible edge (it is tappable: normal, drop, failure): the last border rule wins', kind.length > 0 && /dashed/.test(kind[kind.length - 1].decls.border), JSON.stringify(kind.map((r) => r.decls.border)));
  const line = kit.cssRule(css, '.wc-ex-line');
  ok('the folded line is a full-width tap target of 48px', !!line && line['min-height'] === '48px' && line.width === '100%');
}

section('3. A tap on a lift redraws that lift only, and focus stays where it was');
{
  const h = makeHarness({ storage: { nbd_ds_workouts: ONE, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
  h.click('start');
  const full = () => { const was = h.html(); h.sandbox.NBDCoachUI._render(); const now = h.html(); return { same: was === now, was, now }; };
  const ex = h.live().exercises, w0 = ex[0].sets.findIndex((s) => !s.warm), w1 = ex[1].sets.findIndex((s) => !s.warm);
  const sel = (a, i, s) => '[data-coach-action="' + a + '"][data-i="' + i + '"][data-s="' + s + '"]';
  const otherBox = h.node('[data-coach-field="weight"][data-i="1"][data-s="' + w1 + '"]');
  const check = h.node(sel('done', 0, w0));
  check.focus();
  const writes = h.writes(), patches = h.patches();
  h.click('done', { i: 0, s: w0 });
  ok('ticking a set does not redraw the logger', h.writes() === writes && h.patches() > patches, 'writes ' + (h.writes() - writes) + ', patches ' + (h.patches() - patches));
  ok('a weight box on another lift is the same node afterwards (its caret and keyboard stay)', h.node('[data-coach-field="weight"][data-i="1"][data-s="' + w1 + '"]') === otherBox);
  ok('focus is back on the same set\'s tick, now ticked', !!h.active() && h.active() !== check && h.active() === h.node(sel('done', 0, w0)) && / aria-pressed="true"/.test(h.active().attrs));
  ok('the header count and the rest line came along', /<small>1\/\d+ sets<\/small>/.test(h.html()) && /class="wc-rest" id="wcRest"/.test(h.html()));
  let f = full();
  ok('and the patched screen is exactly what a full redraw draws', f.same);

  h.node('[data-coach-action="skip-rest"]').focus();
  const wr2 = h.writes();
  h.click('skip-rest');
  ok('Skip rest takes the rest line away without a redraw', h.writes() === wr2 && !/id="wcRest"/.test(h.html()));
  ok('and focus, its button gone, stays in the dialog', h.active() === h.sandbox.document.getElementById('wcOverlay'));
  h.click('kind', { i: 0, s: w0 + 1 });
  ok('changing a set type redraws only its lift', h.writes() === wr2 && /k-drop/.test(h.html()));
  h.click('add-set', { i: 1 });
  ok('adding a set too', h.writes() === wr2 && h.live().exercises[1].sets.length === ex[1].sets.length + 1);
  f = full();
  ok('...still the same screen a full redraw draws', f.same);

  // a superset: the pair's block is redrawn as one
  h.click('pair-next', { i: 1 });
  const wr3 = h.writes();
  const b1 = h.live().exercises[2].sets.findIndex((s) => !s.warm);
  h.click('done', { i: 2, s: b1 });
  const noRedraw = h.writes() === wr3;
  f = full();
  ok('a tick inside a superset redraws the pair, and matches a full redraw', noRedraw && f.same);

  // a two-tap label elsewhere ("tap again" on a day chip) has to go, so that tap redraws in full
  h.click('change'); h.click('split', { split: 'legs' });
  ok('control: a day chip waiting for its second tap', /— tap again/.test(h.html()));
  const wr4 = h.writes();
  h.click('done', { i: 0, s: w0 });
  ok('then a tick redraws in full and the "tap again" is gone', h.writes() === wr4 + 1 && !/— tap again/.test(h.html()));

  // a full redraw keeps focus too (a settings chip)
  h.click('settings');
  h.node('[data-coach-action="set-warmups"][data-val="off"]').focus();
  h.click('set-warmups', { val: 'off' });
  ok('a full redraw puts focus back on the chip that was tapped', !!h.active() && h.active().dataset.coachAction === 'set-warmups' && h.active().dataset.val === 'off' && / aria-pressed="true"/.test(h.active().attrs));
}
{
  // the history: opening a row redraws that row (and the one it closes)
  const C = makeHarness({ storage: { nbd_ds_workouts: [] } }).sandbox.NBDCoach;
  const hist = [];
  for (let k = 0; k < 6; k++) {
    const d = '2026-11-' + String(10 + k).padStart(2, '0');
    const b = C.buildSession(['push', 'pull', 'legs'][k % 3], hist, { today: d, seed: k + 1 });
    hist.unshift({ id: 'h' + k, date: d, split: b.split, startedAt: 1, finishedAt: 2 + k, mt: 2 + k, inLog: true,
      exercises: b.exercises.map((x) => ({ exId: x.exId, name: x.name, slot: x.slot, repRange: x.repRange, sets: x.sets.filter((s) => !s.warm).map((s, n) => ({ reps: 8 + k + n, weight: 100 + k * 5, rpe: 8, done: true })) })) });
  }
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-11-29', fitness: true });
  h.click('hist-open');
  const wr = h.writes();
  h.node('[data-coach-action="hist-toggle"][data-id="h3"]').focus();
  h.click('hist-toggle', { id: 'h3' });
  ok('opening a history row redraws that row only', h.writes() === wr && /data-id="h3" aria-expanded="true"/.test(h.html()) && /wc-hist-detail/.test(h.html()));
  ok('with focus kept on it', !!h.active() && h.active().dataset.id === 'h3');
  h.click('hist-toggle', { id: 'h1' });
  ok('opening another closes the first, still without a redraw', h.writes() === wr && /data-id="h3" aria-expanded="false"/.test(h.html()) && /data-id="h1" aria-expanded="true"/.test(h.html()));
  const was = h.html(); h.sandbox.NBDCoachUI._render();
  ok('and it is what a full redraw draws', was === h.html());
}

section('3b. Finish keeps the PRs on the workout, so the history never works them out again');
{
  const h = makeHarness({ storage: { nbd_ds_workouts: ONE, nbd_ds_coach: { noteSeen: true, readyCheck: false } }, today: '2026-11-29' });
  h.click('start'); h.click('split', { split: 'push' });   // the next day in the rotation is Pull; bench is a Push lift
  const i = h.live().exercises.findIndex((x) => x.exId === 'bb_bench');
  ok('control: bench is in this workout', i > -1, h.live().exercises.map((x) => x.exId).join(','));
  const j = h.live().exercises[i].sets.findIndex((s) => !s.warm);
  h.field('weight', i, j, '185'); h.field('reps', i, j, '8'); h.click('done', { i, s: j });
  h.finish();
  const saved = h.saved()[0];
  ok('the saved workout carries its PRs', Array.isArray(saved.prs) && saved.prs.some((p) => p.exId === 'bb_bench' && p.kind === 'e1rm' && p.e1rm > p.prev), JSON.stringify(saved.prs));
  ok('as plain numbers and names (no set objects)', saved.prs.every((p) => !('set' in p)));
  ok('the summary shows the same PRs', /🏆 Barbell Bench Press: est\. 1RM/.test(h.html()));
  const C = h.sandbox.NBDCoach;
  // A stored list the comparison could never produce shows up as it is: the row read it instead of working it out.
  const marked = [Object.assign({}, saved, { prs: [{ kind: 'reps', exId: 'bb_bench', name: 'Stored PR', reps: 99, weight: 1, prev: 1 }] })].concat(h.saved().slice(1));
  const rows = C.historyList(marked);
  ok('the history reads them instead of comparing the row with every workout before it', rows[0].prCount === 1 && rows[0].prs[0].name === 'Stored PR' && rows[0].prs[0].reps === 99, JSON.stringify(rows[0].prs));
  ok('and the real list matches what working it out gives', JSON.stringify(C.historyList(h.saved())[0].prs) === JSON.stringify(C.storedPRs(C.detectPRs(saved, ONE))));
  const old = C.historyList(ONE.concat([{ id: 'f0', date: '2026-11-10', split: 'push', startedAt: 1, finishedAt: 1, mt: 1, exercises: [{ exId: 'bb_bench', name: 'Barbell Bench Press', slot: 0, sets: [{ reps: 5, weight: 100, done: true }] }] }]));
  ok('control: a workout saved before this (no prs field) still has its PRs worked out', old[0].prCount === 1 && old[0].prs[0].kind === 'e1rm');
  ok('a stored list that is not valid is ignored and worked out instead', C.historyList([Object.assign({}, saved, { prs: [{ kind: 'e1rm', name: 'x' }] })].concat(ONE))[0].prs.every((p) => p.exId === 'bb_bench'));
  ok('storedPRs drops anything malformed', C.storedPRs([null, 5, { kind: 'reps', exId: 'a', name: 'A', reps: 12, weight: 50, prev: 10, set: {} }, { kind: 'e1rm', exId: 'b', name: 'B', e1rm: 0 }]).length === 1);
}
{
  const css = kit.read('docs/pro/daily-success/css/workout-coach.css');
  const ring = kit.cssRule(css, '.wc-ov :focus-visible'), cardRing = kit.cssRule(css, '.wc-card :focus-visible');
  ok('the logger has a visible focus ring', !!ring && /^2px solid /.test(ring.outline || ''));
  ok('so do the card and the rest bar', !!cardRing && /^2px solid /.test(cardRing.outline || ''));
  ok('and a tap shows it was taken', kit.cssRules(css).some((r) => r.selectors.includes('.wc-ov button:active') && r.decls.filter));
}

// ── 4. the sync diet: the real sync module on a fake cloud (tests/helpers/ds-sync-harness.js, o.stamps: real _updatedAt order)
const { boot } = require('./helpers/ds-sync-harness.js');
const pg = (id, dk, mt, data, kpi) => ({ id, dk, suf: 1, name: '', mt, data: data || {}, kpi: kpi || {}, exercises: [], objections: [], commissions: [] });
const wk = (id, mt) => ({ id, date: '2026-11-2' + (id.length % 9), split: 'push', startedAt: 1, finishedAt: mt, mt, exercises: [] });
// counts the writes that land in the cloud under a path, and the times the phone's history is written
const watch = (h) => {
  const c = { cloud: [], local: 0 };
  const cs = h.cloud.set.bind(h.cloud); h.cloud.set = (k, v) => { c.cloud.push(k); return cs(k, v); };
  const ls = h.store.set.bind(h.store); h.store.set = (k, v) => { if (k === 'nbd_ds_workouts') c.local++; return ls(k, v); };
  return c;
};
const wReads = (h) => h.served.filter((r) => /ds_workouts$/.test(r.path));

(async () => {
  section('4. Sync diet: the Workout app reads and writes only what changed');
  {
    const o = { stamps: true, window: { loadPages: undefined, dsRefreshView: undefined },
      storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {})], nbd_ds_workouts: [wk('w0', 10)] },
      cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}), 'users/U1/ds_workouts/w0': Object.assign(wk('w0', 10), { _updatedAt: 1000 }) } };
    const h = boot(o);
    await h.signIn('U1');
    ok('signing in reads every workout once', wReads(h).length === 1 && wReads(h)[0].since === null && wReads(h)[0].n === 1, JSON.stringify(h.served));
    ok('and no day pages: the Workout app never shows them', !h.served.some((r) => /ds_pages$/.test(r.path)));
    ok('nor writes the streaks doc', !h.cloud.has('users/U1/ds_meta/streaks'));
    ok('and it says synced', h.chipEvents.length > 0 && h.chipEvents[h.chipEvents.length - 1].cloud === 'synced');

    const c = watch(h);
    await h.advance(20000);
    await h.fireDocument('visibilitychange');
    const r2 = wReads(h)[1];
    ok('a return to the app reads only the workouts written since the last read (none)', !!r2 && r2.since !== null && r2.n === 0, JSON.stringify(r2));
    ok('nothing changed: the phone\'s history is not rewritten and nothing is pushed', c.local === 0 && c.cloud.length === 0, JSON.stringify(c));

    // another device finishes a workout
    h.cloud.set('users/U1/ds_workouts/w1', Object.assign(wk('w1', 20), { _updatedAt: h.now() + 5 }));
    c.cloud.length = 0;
    await h.advance(20000);
    await h.fireDocument('visibilitychange');
    const r3 = wReads(h)[2];
    ok('the next return reads just that one workout', !!r3 && r3.n === 1, JSON.stringify(r3));
    ok('and it is in the phone\'s history', (h.read('nbd_ds_workouts') || []).some((s) => s.id === 'w1') && c.local === 1);
    ok('nothing is pushed back (the cloud already has both)', c.cloud.length === 0, c.cloud.join(','));

    // one finished here and sent at Finish (pushWorkout), then a return: not sent again
    const w2 = wk('w22', 30);
    h.store.set('nbd_ds_workouts', JSON.stringify([w2].concat(h.read('nbd_ds_workouts'))));
    await h.window.NBDDsCloud.pushWorkout(w2);
    c.cloud.length = 0;
    await h.advance(20000);
    await h.fireDocument('visibilitychange');
    ok('a workout already sent at Finish is not sent again on the next return', !c.cloud.some((p) => /ds_workouts\/w22$/.test(p)), c.cloud.join(','));
    // one finished offline (only on the phone): sent on the next return
    h.store.set('nbd_ds_workouts', JSON.stringify([wk('w333', 40)].concat(h.read('nbd_ds_workouts'))));
    c.cloud.length = 0;
    await h.advance(20000);
    await h.fireDocument('visibilitychange');
    ok('a workout only on the phone is sent on the next return', c.cloud.filter((p) => /ds_workouts\//.test(p)).join(',') === 'users/U1/ds_workouts/w333', c.cloud.join(','));
    ok('control: still not one day-page read in all of that', !h.served.some((r) => /ds_pages$/.test(r.path)));

    // a new page load (or another account) starts again with a full read
    const h2 = boot(Object.assign({}, o, { cloud: Object.fromEntries([...h.cloud.entries()]), storage: { nbd_last_uid: 'U1', nbd_ds_workouts: h.read('nbd_ds_workouts') } }));
    await h2.signIn('U1');
    ok('control: a fresh page load reads every workout again (the watermark is per page, never stored)', wReads(h2).length === 1 && wReads(h2)[0].since === null && wReads(h2)[0].n === 4, JSON.stringify(wReads(h2)));
  }
  {
    // Daily Success still syncs its pages; only the streaks doc stops being rewritten when nothing in it changed.
    const o = { stamps: true, storage: { nbd_last_uid: 'U1', nbd_dsp_v1: [pg(1, '2026-11-29', 100, {}, { doors: 10 })], nbd_ds_workouts: [] },
      cloud: { 'users/U1/ds_pages/1': pg(1, '2026-11-29', 100, {}, { doors: 10 }) } };
    const h = boot(o);
    await h.signIn('U1');
    ok('Daily Success reads its day pages as before', h.served.some((r) => /ds_pages$/.test(r.path)));
    ok('and writes the streaks doc on its first sync', h.cloud.has('users/U1/ds_meta/streaks') && h.cloud.get('users/U1/ds_meta/streaks').totalDoors === 10);
    const c = watch(h);
    await h.advance(20000);
    await h.fireDocument('visibilitychange');
    ok('a return with nothing new does not rewrite the streaks doc', !c.cloud.some((p) => /streaks$/.test(p)), c.cloud.join(','));
    h.store.set('nbd_dsp_v1', JSON.stringify([pg(1, '2026-11-29', h.now(), {}, { doors: 70 })]));
    h.window.savePages();
    await h.advance(3000);
    ok('a change that moves the numbers writes it again', c.cloud.some((p) => /streaks$/.test(p)) && h.cloud.get('users/U1/ds_meta/streaks').totalDoors === 70, c.cloud.join(','));
  }

  section('5. One online visit is enough: the Workout app opens offline with its scripts');
  {
    // docs/pro/sw.js for real in a vm, with a Cache API in memory and a network that serves the files in docs/ (or nothing).
    const fs = require('fs'), path = require('path'), vm = require('vm');
    const ORIGIN = 'https://www.nobigdealwithjoedeal.com', DOCS = path.join(__dirname, '..', 'docs');
    const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8' };
    const swBoot = (net) => {
      const store = new Map(), handlers = {}, log = [], nav = { onLine: true };
      const keyOf = (r) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href;
      const open = async (n) => { if (!store.has(n)) store.set(n, new Map()); const m = store.get(n); return {
        match: async (r) => { const x = m.get(keyOf(r)); return x ? x.clone() : undefined; }, put: async (r, res) => { m.set(keyOf(r), res); },
        addAll: async () => {}, keys: async () => [...m.keys()].map((url) => ({ url })), delete: async (r) => m.delete(keyOf(r)) }; };
      const self = { location: { origin: ORIGIN }, navigator: nav, addEventListener: (t, fn) => { handlers[t] = fn; }, skipWaiting: () => Promise.resolve(), clients: { claim: () => Promise.resolve(), matchAll: async () => [] } };
      const ctx = { self, caches: { open, keys: async () => [...store.keys()], delete: async (n) => store.delete(n), match: async () => undefined },
        fetch: async (r, init) => { const u = typeof r === 'string' ? r : r.url; log.push(u); if (!nav.onLine) throw new TypeError('Failed to fetch'); return net(new URL(u, ORIGIN)); },
        console: { log() {}, warn() {}, error() {} }, Response, Request, URL, Promise, Set, Map, Object, Array, String, Number, JSON, Date, Error, RegExp, setTimeout, clearTimeout };
      vm.createContext(ctx); vm.runInContext(kit.read('docs/pro/sw.js'), ctx, { filename: 'sw.js' });
      const message = (data) => { let p = Promise.resolve(); handlers.message({ data, waitUntil: (x) => { p = Promise.resolve(x); } }); return p; };
      const get = (url, mode) => { let res = null; handlers.fetch({ request: { url: new URL(url, ORIGIN).href, method: 'GET', mode: mode || 'cors' }, respondWith: (p) => { res = Promise.resolve(p); } }); return res; };
      return { store, log, nav, message, get, cdn: () => store.get('nbd-cdn-v31') || new Map() };
    };
    const disk = (u) => {
      const f = path.join(DOCS, u.pathname === '/pro/workout' ? 'pro/workout/index.html' : u.pathname === '/pro/daily-success' ? 'pro/daily-success/index.html' : u.pathname.replace(/^\//, ''));
      if (u.origin !== ORIGIN || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
      return new Response(fs.readFileSync(f), { status: 200, headers: { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' } });
    };
    const page = kit.read('docs/pro/workout/index.html');
    const tags = kit.parseTags(page);
    const own = tags.$$('script').map((s) => s.attr('src')).concat(tags.$$('link').filter((l) => /stylesheet/.test(l.attr('rel') || '')).map((l) => l.attr('href')))
      .filter(Boolean).map((s) => new URL(s, ORIGIN)).filter((u) => u.origin === ORIGIN).map((u) => u.href);
    const sw = swBoot(disk);
    await sw.message({ type: 'CACHE_APP_SHELL', keys: ['/pro/__app-shell__/workout'] });
    const cdn = sw.cdn();
    const missing = own.filter((u) => !cdn.has(u));
    ok('storing the Workout shell also stores every script and stylesheet the page names, at its exact ?v= URL', own.length >= 20 && missing.length === 0, missing.join(', '));
    const fb = ['/assets/vendor/firebase/10.12.2/firebase-app.js', '/assets/vendor/firebase/10.12.2/firebase-auth.js', '/assets/vendor/firebase/10.12.2/firebase-firestore.js', '/pro/js/nbd-auth.js'];
    ok('and the files its module scripts import (Firebase, the auth check)', fb.every((p) => cdn.has(ORIGIN + p)), fb.filter((p) => !cdn.has(ORIGIN + p)).join(', '));
    ok('nothing from another site is fetched', sw.log.every((u) => new URL(u, ORIGIN).origin === ORIGIN));

    sw.nav.onLine = false;
    const nav = await sw.get(ORIGIN + '/pro/workout', 'navigate');
    ok('offline, the page opens from its shell', !!nav && /<title>Workout/.test(await nav.text()));
    const results = await Promise.all(own.map(async (u) => { const r = await sw.get(u); return { u, status: r ? r.status : 'native' }; }));
    ok('and every script and stylesheet it loads answers from the cache (none is a 503)', results.every((r) => r.status === 200), results.filter((r) => r.status !== 200).map((r) => r.u + ' ' + r.status).join(', '));

    // a second visit: what is cached is not fetched again
    sw.nav.onLine = true; sw.log.length = 0;
    await sw.message({ type: 'CACHE_APP_SHELL', keys: ['/pro/__app-shell__/workout'] });
    ok('a later visit fetches the page and nothing it already has', sw.log.length === 1 && /\/pro\/workout$/.test(sw.log[0]), sw.log.length + ' fetches');

    // a captive portal answering every script with its own HTML page
    const portal = swBoot((u) => (u.pathname === '/pro/workout' ? disk(u) : new Response('<html>Sign in to the Wi-Fi</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })));
    await portal.message({ type: 'CACHE_APP_SHELL', keys: ['/pro/__app-shell__/workout'] });
    ok('control: an HTML page answering for a script is never stored as that script', portal.cdn().size === 0, portal.cdn().size + ' stored');
    const dash = swBoot(disk);
    await dash.message({ type: 'CACHE_APP_SHELL' });
    ok('control: the dashboard\'s refresh-all message stores no assets (its shells are not a page this visit loaded)', dash.cdn().size === 0);

    // 2026-11-29 review: the walk stopped at 80 files, and the tracker page alone names more than 90, so its last scripts (the sync
    // module among them) and every Firebase import were never stored. Its fetches also ran one at a time.
    const dsTags = kit.parseTags(kit.read('docs/pro/daily-success/index.html'));
    const dsOwn = dsTags.$$('script').map((x) => x.attr('src')).concat(dsTags.$$('link').filter((l) => /stylesheet/.test(l.attr('rel') || '')).map((l) => l.attr('href')))
      .filter(Boolean).map((x) => new URL(x, ORIGIN)).filter((u) => u.origin === ORIGIN).map((u) => u.href);
    let inFlight = 0, most = 0;
    const slowDisk = async (u) => { inFlight++; most = Math.max(most, inFlight); await new Promise((r) => setImmediate(r)); inFlight--; return disk(u); };
    const ds = swBoot(slowDisk);
    await ds.message({ type: 'CACHE_APP_SHELL', keys: ['/pro/__app-shell__/daily-success'] });
    const dsCdn = ds.cdn(), dsMissing = dsOwn.filter((u) => !dsCdn.has(u));
    ok('storing the Daily Success shell stores every script and stylesheet that page names (' + dsOwn.length + ')', dsOwn.length > 80 && dsMissing.length === 0, dsMissing.join(', '));
    ok('and the Firebase files and the auth check its modules import', fb.every((x) => dsCdn.has(ORIGIN + x)), fb.filter((x) => !dsCdn.has(ORIGIN + x)).join(', '));
    ok('a few files are fetched at a time, not one after another (and not all at once)', most > 1 && most <= 8, 'at most ' + most + ' at once');
    ds.nav.onLine = false;
    const dsNav = await ds.get(ORIGIN + '/pro/daily-success', 'navigate');
    const dsRes = await Promise.all(dsOwn.map(async (u) => { const r = await ds.get(u); return { u, status: r ? r.status : 'native' }; }));
    ok('offline, the tracker opens and none of its scripts or stylesheets is a 503', !!dsNav && /<title>Daily Success/.test(await dsNav.text()) && dsRes.every((r) => r.status === 200),
      dsRes.filter((r) => r.status !== 200).map((r) => r.u + ' ' + r.status).join(', '));
  }
  {
    const tags = kit.parseTags(kit.read('docs/pro/workout/index.html'));
    const sheets = tags.$$('link').filter((l) => /stylesheet/.test(l.attr('rel') || '')).map((l) => l.attr('href'));
    ok('the Workout page no longer waits on Google Fonts', !sheets.some((h) => /fonts\.googleapis/.test(h)) && !tags.$$('link').some((l) => /fonts\.g(oogleapis|static)/.test(l.attr('href') || '')));
    ok('it loads the self-hosted Barlow sheet instead', sheets.indexOf('/assets/css/nbd-fonts-pro.css') > -1);
    const faces = kit.read('docs/assets/css/nbd-fonts-pro.css');
    ok('which has every weight the Workout screens set (Barlow Condensed 600-800, Barlow 400-700)', [600, 700, 800].every((w) => faces.indexOf('barlow-condensed-' + w + '-latin.woff2') > -1) && [400, 500, 600, 700].every((w) => faces.indexOf('barlow-' + w + '-latin.woff2') > -1));
    const used = kit.cssRules(kit.read('docs/pro/workout/workout-app.css')).filter((r) => /Montserrat|DM Mono/.test(r.decls['font-family'] || ''));
    ok('and no rule there asks for a family it no longer loads', used.length === 0, used.map((r) => r.selectors.join(',')).join(' | '));
  }

  // 2026-11-29 review: the setup was gated on the local history only, and Skip wrote and stamped the full defaults. On a new install
  // (its own storage) before the cloud read landed, that stamp beat his real coach settings in the cloud. The real sync module and
  // the real coach screen share one storage here; dsSettingsChanged is the Workout app's (workout-shell.js: stamp, then push).
  section('1c. The first-run setup never overwrites his coach settings in the cloud');
  {
    const MINE = { rotation: 'ul', equip: ['dumbbell', 'cable', 'bodyweight'], avoid: { patterns: ['squat'], exercises: ['bb_bench'] }, plates: { bar: 35, plates: [45, 25, 10, 5] }, setupDone: false };
    const cloudCfg = (h) => (h.cloud.get('userSettings/U1') || {}).dsCoach;
    const pair = async (o) => {
      const h = boot(Object.assign({ window: { loadPages: undefined, dsRefreshView: undefined } }, o));
      await h.flush();   // the module body has run: NBDDsCloud is on the page
      const coach = makeHarness({ store: h.store, firstRun: true, today: '2026-11-29', cloud: h.window.NBDDsCloud,
        dsSettingsChanged: (k) => { h.store.set(k + '_at', String(Date.now())); h.window.NBDDsCloud.pushSettings(); } });
      return { h, coach };
    };
    const withCloud = { storage: { nbd_last_uid: 'U1', nbd_ds_workouts: [] }, cloud: { 'userSettings/U1': { dsCoach: MINE, dsCoachAt: 1763000000000 } } };

    const a = await pair(Object.assign({ offline: true }, withCloud));
    await a.h.signIn('U1');
    a.coach.click('start');
    ok('signed in on a new install, before the cloud read lands (offline): no setup, and nothing is written', !/Set up your coach/.test(a.coach.html()) && !!a.coach.live() && a.h.store.get('nbd_ds_coach') == null && a.h.store.get('nbd_ds_coach_at') == null);
    await a.h.goOnline(); await a.h.advance(60000);
    ok('when the sync lands, his avoid list, bar and plates come down and the cloud copy is untouched',
      JSON.stringify(a.h.read('nbd_ds_coach')) === JSON.stringify(MINE) && JSON.stringify(cloudCfg(a.h)) === JSON.stringify(MINE), JSON.stringify([a.h.read('nbd_ds_coach'), cloudCfg(a.h)]));

    const b = await pair(withCloud);
    await b.h.signIn(null);
    b.coach.click('start');
    ok('signed out with nothing on this device: the setup is offered', /Set up your coach/.test(b.coach.html()));
    b.coach.click('setup-skip');
    ok('Skip stores only that the setup was done, with no stamp that could beat a cloud copy', !!b.coach.live() && b.h.store.get('nbd_ds_coach') === JSON.stringify({ setupDone: true }) && b.h.store.get('nbd_ds_coach_at') == null, b.h.store.get('nbd_ds_coach'));
    await b.h.signIn('U1'); await b.h.advance(60000);
    ok('then he signs in: the avoid list survives, here and in the cloud', JSON.stringify(b.h.read('nbd_ds_coach')) === JSON.stringify(MINE) && JSON.stringify(cloudCfg(b.h)) === JSON.stringify(MINE), JSON.stringify([b.h.read('nbd_ds_coach'), cloudCfg(b.h)]));

    const c = await pair(withCloud);
    await c.h.signIn('U1');
    c.coach.click('start');
    ok('signed in and synced with coach settings in the cloud: no setup, and the workout follows his rotation', !/Set up your coach/.test(c.coach.html()) && !!c.coach.live() && c.coach.live().split === 'upper', c.coach.live() && c.coach.live().split);

    const d = await pair({ storage: { nbd_last_uid: 'U1', nbd_ds_workouts: [] }, cloud: {} });
    await d.h.signIn('U1');
    d.coach.click('start');
    ok('signed in and synced, and the cloud has no coach settings: the setup is offered', /Set up your coach/.test(d.coach.html()));
    d.coach.click('set-rotation', { val: 'full' }); d.coach.click('setup-skip'); await d.h.flush();
    ok('and what he picks goes to the cloud as usual', !!cloudCfg(d.h) && cloudCfg(d.h).rotation === 'full' && cloudCfg(d.h).setupDone === true, JSON.stringify(cloudCfg(d.h)));

    const e = await pair(withCloud);
    e.coach.click('start');
    ok('control: before the sign-in state is known, the setup is not offered either', !/Set up your coach/.test(e.coach.html()) && e.h.store.get('nbd_ds_coach') == null);
    const f = makeHarness({ storage: { nbd_ds_workouts: [] }, today: '2026-11-29', firstRun: true, cloud: null });
    f.sandbox.NBDDsCloud = undefined; f.click('start');
    ok('control: with no cloud sync on the page at all, no setup (nothing says the cloud is empty)', !/Set up your coach/.test(f.html()) && !!f.live());
  }
})().catch((e) => { ok('the sync and offline checks ran', false, e && e.stack); }).then(() => T.done());
