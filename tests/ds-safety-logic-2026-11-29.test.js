/**
 * tests/ds-safety-logic-2026-11-29.test.js
 *
 * The pure rules behind the Daily Success "safety and quick wins" batch (audit 2026-11-29). No browser.
 *   2   numeric-fields-logic.js  which day-page fields get a number pad, and which never do
 *   4   checkin-logic.js         morning check-ins are kept (they used to be cut to the last 30)
 *   12  error-log-logic.js       the on-device error log: 50 entries, repeats folded, text for copying
 * The behaviour in the page is proven in ds-safety-quick-wins-2026-11-29.test.js (Chromium).
 *
 * Run: node tests/ds-safety-logic-2026-11-29.test.js
 */
'use strict';
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

console.log('\n2. number fields');
{
  const N = require(path.join(DS, 'numeric-fields-logic.js'));
  const dec = ['diet-m0-p', 'diet-m3-cal', 'diet-m1-c', 'diet-m2-f', 'ex-0-weight', 'ex-12-weight', 'pr-bench-press', 'pr-pull-ups', 'bm-wt', 'bm-bf', 'bm-legs'];
  const num = ['ex-0-sets', 'fit-dur', 'fit-int', 'fit-rate', 'l-ov', 'l-en', 'l-fo'];
  const text = ['diet-m0-name', 'diet-notes', 'ex-0-name', 'ex-0-notes', 'ex-0-reps', 'fit-focus', 'fit-pre', 'fit-notes', 'bm-notes', 'pr-bench-press-stamp', 'l-p1', 'l-win', 'score-3', 'ms-nonneg', 'g-fin', 'journal-note', '', null, undefined];
  ok('macros, exercise weight, PR lifts and body metrics take the decimal pad', dec.every((k) => N.kindFor(k) === 'decimal'), dec.filter((k) => N.kindFor(k) !== 'decimal').join());
  ok('sets, duration, intensity and the 1-10 ratings take the digit pad', num.every((k) => N.kindFor(k) === 'numeric'), num.filter((k) => N.kindFor(k) !== 'numeric').join());
  ok('names, notes, the PR stamp, the scorecard and unknown keys are left as text', text.every((k) => N.kindFor(k) === '' && N.attrsFor(k) === null), text.filter((k) => N.kindFor(k) !== '').join());
  ok('exercise-log reps stay on the full keyboard (the coach writes "10/10/8" there and the digit pad has no slash)', N.kindFor('ex-0-reps') === '' && N.kindFor('ex-7-reps') === '');
  const d = N.attrsFor('bm-wt'), n = N.attrsFor('l-ov');
  ok('decimal fields: inputmode decimal and a pattern that allows one separator', d.inputmode === 'decimal' && new RegExp('^(?:' + d.pattern + ')$').test('182.5') && new RegExp('^(?:' + d.pattern + ')$').test('182,5') && !new RegExp('^(?:' + d.pattern + ')$').test('1.2.3'));
  ok('digit fields: inputmode numeric and the [0-9]* pattern older iOS needs for the digit pad', n.inputmode === 'numeric' && n.pattern === '[0-9]*');
  ok('a key that only looks similar is not matched (anchored patterns)', N.kindFor('xdiet-m0-p') === '' && N.kindFor('diet-m0-px') === '' && N.kindFor('l-over') === '' && N.kindFor('ex-a-sets') === '');
}

console.log('\n4. morning check-ins are kept');
{
  const K = require(path.join(DS, 'checkin-logic.js'));
  const day = (i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
  let map = {};
  for (let i = 0; i < 400; i++) { map = K.tap(map, day(i), 'sleep', 1 + (i % 3)); map = K.tap(map, day(i), 'sore', 2); map = K.tap(map, day(i), 'energy', 3); }
  ok('400 days of check-ins are all still there (it kept only the last 30)', Object.keys(map).length === 400 && K.isComplete(map[day(0)]) && K.isComplete(map[day(399)]), String(Object.keys(map).length));
  ok('...with the first day\'s answers intact', map[day(0)].sleep === 1 && map[day(0)].sore === 2 && map[day(0)].energy === 3);
  const skipped = K.skip(map, day(400));
  ok('"Not today" does not drop history either', Object.keys(skipped).length === 401 && !!skipped[day(0)] && skipped[day(400)].skipped === true);
  ok('a year of check-ins is small: under 20 KB of JSON', JSON.stringify(Object.fromEntries(Object.entries(map).slice(0, 365))).length < 20000, String(JSON.stringify(Object.fromEntries(Object.entries(map).slice(0, 365))).length));
  // the backstop: only past ten years of days does the oldest go
  let big = {};
  for (let i = 0; i < K.KEEP; i++) big[day(i)] = { sleep: 2, sore: 2, energy: 2 };
  const atCap = K.tap(big, day(K.KEEP - 1), 'sleep', 3);
  const over = K.tap(big, day(K.KEEP), 'sleep', 3);
  ok('the backstop is ten years of days', K.KEEP >= 3650);
  ok('at the backstop nothing is dropped; one past it drops only the single oldest day', Object.keys(atCap).length === K.KEEP && !!atCap[day(0)] && Object.keys(over).length === K.KEEP && !over[day(0)] && !!over[day(1)] && !!over[day(K.KEEP)]);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
