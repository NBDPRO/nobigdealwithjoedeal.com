/**
 * tests/coach-quick-wins-2026-11-29.test.js
 *
 * Workout Coach quick wins (audit 2026-11-29). Every check runs the shipped code (the real coach
 * screen in tests/helpers/coach-ui-harness.js, or the file in a vm) or reads CSS declarations;
 * none matches source text.
 *
 *   1. The Workout app draws its card as its script runs, not at DOMContentLoaded (which waits
 *      for the Firebase modules).
 *   2. One logger render parses the stored history once (it was once per set row and more), works
 *      out a lift's PR / Previous once per lift, and builds the history list once per stored history.
 *   3. Rest Skip / OK and the other small logger controls are 44px; toasts no longer cover Skip.
 *
 * Run: node tests/coach-quick-wins-2026-11-29.test.js
 */
'use strict';

const kit = require('./lib/src-kit');
const { makeHarness } = require('./helpers/coach-ui-harness.js');

const T = kit.suite('WORKOUT COACH QUICK WINS (2026-11-29)');
const { ok, section } = T;

section('1. The home card is drawn before the Firebase modules finish loading');
{
  // The page while it is still being parsed: readyState is "loading" until the module scripts (and all of Firebase) have run.
  const docL = {}; let draws = 0;
  const doc = { readyState: 'loading', visibilityState: 'visible', getElementById: () => null, addEventListener: (n, f) => { (docL[n] = docL[n] || []).push(f); } };
  const win = { addEventListener: () => {}, NBDCoachUI: { refresh: () => { draws++; } } };
  kit.loadInVm(['docs/pro/workout/js/workout-app.js'], { window: win, document: doc, navigator: { onLine: true }, setTimeout: () => 0, clearTimeout: () => {} });
  ok('the card is drawn while the page is still loading', draws === 1, 'draws: ' + draws);
  ok('and nothing is left waiting for DOMContentLoaded', !(docL.DOMContentLoaded || []).length);
}

// A finished history built with the real session builder: n workouts, two days apart, newest first (as the app stores it).
function historyOf(n) {
  const C = makeHarness({ storage: { nbd_ds_workouts: [] } }).sandbox.NBDCoach;
  const out = [], rot = C.ROTATIONS.ppl;
  for (let k = 0; k < n; k++) {
    const d = new Date(2026, 0, 1 + k * 2);
    const ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const b = C.buildSession(rot[k % rot.length], out, { today: ymd, seed: k + 1 });
    out.unshift({ id: 's' + k, date: ymd, split: b.split, startedAt: d.getTime(), finishedAt: d.getTime() + 3600000, mt: d.getTime(), inLog: true,
      exercises: b.exercises.map((x) => ({ exId: x.exId, name: x.name, slot: x.slot, repRange: x.repRange,
        sets: x.sets.filter((s) => !s.warm).map((s) => ({ reps: 8, weight: s.weight === '' ? 0 : s.weight, rpe: 8, done: true })) })) });
  }
  return out;
}
// Counts JSON.parse calls on the stored history string while fn runs.
function historyParses(h, fn) {
  const real = h.sandbox.JSON; let n = 0;
  h.sandbox.JSON = { stringify: real.stringify, parse: (s) => { if (s === h.store.get('nbd_ds_workouts')) n++; return real.parse(s); } };
  try { fn(); } finally { h.sandbox.JSON = real; }
  return n;
}
const wrapCount = (obj, name) => { const f = obj[name]; const c = { n: 0 }; obj[name] = function () { c.n++; return f.apply(this, arguments); }; return c; };

section('2. The history is read once per render');
{
  const hist = historyOf(12);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  h.click('start');
  h.click('done', { i: 0, s: 0 }); h.click('done', { i: 1, s: 0 });
  const lifts = h.live().exercises.length;
  const parses = historyParses(h, () => h.sandbox.NBDCoachUI._render());
  ok('a logger render parses the stored history at most once', parses <= 1, parses + ' parses for ' + lifts + ' lifts');
  const pr = wrapCount(h.sandbox.NBDCoach, 'livePR'), prev = wrapCount(h.sandbox.NBDCoach, 'previousSets');
  h.sandbox.NBDCoachUI._render();
  ok('the live PR and the Previous sets are worked out once per lift, not once per set row', pr.n === lifts && prev.n === lifts, 'livePR ' + pr.n + ', previousSets ' + prev.n + ', lifts ' + lifts);
  ok('the rows still show last time\'s set', h.html().indexOf('class="wc-prev">Previous ') > -1);

  // Another writer (a sync merge, Daily Success in another tab) replaces the stored history: the next draw must show it.
  const x0 = h.live().exercises[0];
  const newer = [{ id: 'zz', date: '2026-01-31', split: h.live().split, startedAt: 1, finishedAt: Date.UTC(2026, 0, 31, 18), mt: 5, inLog: true,
    exercises: [{ exId: x0.exId, name: x0.name, slot: x0.slot, repRange: x0.repRange, sets: [{ reps: 3, weight: 987, rpe: '', done: true }] }] }].concat(hist);
  h.store.set('nbd_ds_workouts', JSON.stringify(newer));
  h.sandbox.NBDCoachUI._render();
  ok('a history changed by another writer is picked up on the next draw', h.html().indexOf('Previous 987×3') > -1);
}
{
  const hist = historyOf(8);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  const calls = wrapCount(h.sandbox.NBDCoach, 'historyList');
  h.click('hist-open');
  h.click('hist-toggle', { id: 's3' }); h.click('hist-toggle', { id: 's3' }); h.click('hist-toggle', { id: 's5' });
  ok('opening and closing history rows does not rebuild the list', calls.n === 1 && h.html().indexOf('aria-expanded="true"') > -1, 'historyList calls: ' + calls.n);
  h.store.set('nbd_ds_workouts', JSON.stringify(hist.slice(1)));
  h.click('hist-toggle', { id: 's5' });
  ok('a changed history rebuilds it', calls.n === 2 && h.html().indexOf('7 workouts') > -1, 'calls: ' + calls.n);
}
{
  // The kept array is shared by every reader, so nothing may write into it: a whole workout (repeat last, type, tick, finish)
  // must leave the earlier sessions exactly as they were stored.
  const hist = historyOf(6);
  const before = JSON.stringify(hist);
  const h = makeHarness({ storage: { nbd_ds_workouts: hist }, today: '2026-02-01' });
  h.click('repeat');
  const live = h.live();
  ok('control: Repeat last built a workout from history', !!live && live.exercises.length > 0);
  live.exercises.forEach((x, i) => x.sets.forEach((st, j) => { h.field('weight', i, j, '55'); h.field('reps', i, j, '9'); h.click('done', { i, s: j }); }));
  h.click('add-set', { i: 0 }); h.click('kind', { i: 0, s: 0 });
  h.click('finish');
  const saved = h.saved();
  ok('the workout was saved on top of the history', saved.length === 7, 'saved ' + saved.length);
  ok('and the earlier sessions are byte-for-byte what was stored', JSON.stringify(saved.filter((s) => s.id !== live.id)) === before);
  h.click('close'); h.click('hist-open');
  ok('the history screen lists the new workout too', h.html().indexOf('7 workouts') > -1);
}

section('3. Small controls are a full 44px tap target');
const COACH_CSS = kit.cssRules(kit.read('docs/pro/daily-success/css/workout-coach.css'));
// The declarations one exact selector gets across the coach stylesheet (later rules win), outside any @media.
function decl(selector) {
  const out = {};
  COACH_CSS.filter((r) => !r.media && r.selectors.includes(selector)).forEach((r) => Object.assign(out, r.decls));
  return out;
}
const px = (v) => (/^(\d+(?:\.\d+)?)px$/.exec(String(v || '')) || [])[1];
{
  // selector -> what it is. Each must set a height or min-height of at least 44px (the page's .btn alone is 32px).
  const controls = {
    '.wc-rest .btn': 'rest Skip / OK',
    '.wc-swap': 'Avoid and Swap',
    '.wc-ready-btn': 'readiness Undo / Change',
    '.wc-actions .btn': 'Switch it up',
    '.wc-swap-opt': 'a swap option',
    '.wc-stall-btn': 'the stall buttons',
  };
  Object.keys(controls).forEach((sel) => {
    const d = decl(sel);
    const h = Math.max(Number(px(d.height)) || 0, Number(px(d['min-height'])) || 0);
    ok(controls[sel] + ' (' + sel + ') is at least 44px tall', h >= 44, 'height ' + d.height + ', min-height ' + d['min-height']);
  });
  const skip = decl('.wc-rest .btn');
  ok('Skip / OK is wide enough to hit and its label is readable', Number(px(skip['min-width'])) >= 44 && Number(px(skip['font-size'])) >= 14, JSON.stringify(skip));
  const lifted = decl('body.wc-lock #toastContainer').bottom || '';
  ok('toasts sit above the rest bar while the logger is open (they were on top of Skip)', /!important/.test(lifted) && Number((/calc\((\d+)px/.exec(lifted) || [])[1]) >= 82, lifted);
  // Measured in Chromium on 2026-11-29: in the Workout app Start, Avoid and Swap were 32px, because the page's .btn { height: 32px }
  // came AFTER the coach's one-class .wc-go / .wc-swap { height: 44px } and equal specificity goes to the later rule. On Daily Success
  // the page base comes first; the Workout app now loads in the same order.
  const sheets = kit.parseTags(kit.read('docs/pro/workout/index.html')).$$('link[rel=stylesheet]').map((l) => l.attr('href').split('?')[0]);
  const base = sheets.indexOf('/pro/workout/workout-app.css'), coachAt = sheets.indexOf('/pro/daily-success/css/workout-coach.css');
  ok('the Workout app loads its page base before the coach stylesheet, so the coach sizes win over .btn', base > -1 && coachAt > base, sheets.join(' , '));
}

T.done();
