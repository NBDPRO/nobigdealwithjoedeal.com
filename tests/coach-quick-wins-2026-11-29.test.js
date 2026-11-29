/**
 * tests/coach-quick-wins-2026-11-29.test.js
 *
 * Workout Coach quick wins (audit 2026-11-29). Every check runs the shipped code (the real coach
 * screen in tests/helpers/coach-ui-harness.js, or the file in a vm) or reads CSS declarations;
 * none matches source text.
 *
 *   1. The Workout app draws its card as its script runs, not at DOMContentLoaded (which waits
 *      for the Firebase modules).
 *
 * Run: node tests/coach-quick-wins-2026-11-29.test.js
 */
'use strict';

const kit = require('./lib/src-kit');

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

T.done();
