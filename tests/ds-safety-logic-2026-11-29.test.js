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

console.log('\n12. the on-device error log');
{
  const L = require(path.join(DS, 'error-log-logic.js'));
  const T = new Date(2026, 10, 29, 14, 3, 22).getTime();
  // shaping one entry
  const err = new Error('pages is not iterable');
  err.stack = 'TypeError: pages is not iterable\n    at renderDash (https://nobigdealwithjoedeal.com/pro/daily-success/js/app.js?v=9:690:7)\n    at boot (https://nobigdealwithjoedeal.com/pro/daily-success/js/app.js?v=9:1094:1)';
  const e = L.entry('error', { message: 'Uncaught TypeError: pages is not iterable', filename: 'https://nobigdealwithjoedeal.com/pro/daily-success/js/app.js?v=9&token=SECRET#x', lineno: 690, colno: 7, error: err }, T);
  ok('an uncaught error keeps its message, script path, line and column', e.kind === 'error' && e.msg === 'Uncaught TypeError: pages is not iterable' && e.src === '/pro/daily-success/js/app.js' && e.line === 690 && e.col === 7 && e.n === 1 && e.t === T, JSON.stringify(e));
  ok('the site name and anything after ? or # are never kept (a query can carry a token)', !/nobigdealwithjoedeal|SECRET|token|\?v=/.test(JSON.stringify(e)));
  ok('the stack keeps where it happened, with addresses shortened the same way', /renderDash \(\/pro\/daily-success\/js\/app\.js:690:7\)/.test(e.stack) && !/https?:/.test(e.stack), e.stack);
  const p = L.entry('promise', { reason: new TypeError('Failed to fetch') }, T);
  ok('an unhandled rejection is recorded with its reason', p.kind === 'promise' && p.msg === 'TypeError: Failed to fetch');
  ok('a rejection with no reason, a string reason and an odd object all get a readable message', L.entry('promise', {}, T).msg === 'Promise rejected with no reason' && L.entry('promise', { reason: 'offline' }, T).msg === 'offline' && L.entry('promise', { reason: { code: 7 } }, T).msg === '[object Object]');
  const ld = L.entry('load', { tag: 'script', src: 'https://nobigdealwithjoedeal.com/pro/daily-success/js/stats-ui.js?v=2' }, T);
  ok('a script that did not load is recorded with its path', ld.kind === 'load' && ld.msg === 'script did not load' && ld.src === '/pro/daily-success/js/stats-ui.js');
  const SELF = 'https://nobigdealwithjoedeal.com';
  const own = L.entry('load', { tag: 'script', src: SELF + '/pro/daily-success/js/stats-ui.js?v=2' }, T, SELF);
  const far = L.entry('load', { tag: 'stylesheet', src: 'https://fonts.googleapis.com/css2?family=Barlow&key=SECRET' }, T, SELF);
  ok('told the page\'s own address, its own files are still a path and another site keeps its host (the part that says what failed)', own.src === '/pro/daily-success/js/stats-ui.js' && far.src === 'fonts.googleapis.com/css2' && far.msg === 'stylesheet did not load' && !/SECRET|family/.test(JSON.stringify(far)), own.src + ' | ' + far.src);
  const mixed = L.entry('error', { message: 'x', filename: SELF + '/pro/js/toast.js?v=1', error: { stack: 'Error: x\n    at a (' + SELF + '/pro/js/toast.js?v=1:3:9)\n    at b (https://cdn.example.com/lib.js?k=SECRET:1:2)' } }, T, SELF);
  ok('...the same in a stack: own files as paths, another site with its host, no query either way', /at a \(\/pro\/js\/toast\.js:3:9\)/.test(mixed.stack) && /at b \(cdn\.example\.com\/lib\.js:1:2\)/.test(mixed.stack) && !/SECRET|https?:/.test(mixed.stack), mixed.stack);
  ok('a stored address is not shortened twice into something else', L.normalize([far])[0].src === 'fonts.googleapis.com/css2' && L.normalize([own])[0].src === '/pro/daily-success/js/stats-ui.js');
  const nt = L.entry('note', { where: 'Stats card', error: new Error('boom') }, T);
  ok('a module\'s own note says where it was', nt.kind === 'note' && nt.msg === 'Stats card: boom');
  ok('a very long message and stack are cut, not stored whole', L.entry('error', { message: 'x'.repeat(5000), error: { stack: 'y'.repeat(9000) } }, T).msg.length <= L.MSG && L.entry('error', { message: 'x', error: { stack: 'y'.repeat(9000) } }, T).stack.length <= L.STACK);
  ok('an unknown kind and missing details do not throw', L.entry('weird', null, T).kind === 'error' && L.entry('error', {}, T).msg === 'Script error');
  ok('the browser\'s "ResizeObserver loop" notice is not treated as a failure; a real error is', L.ignorable('ResizeObserver loop completed with undelivered notifications.') && L.ignorable('ResizeObserver loop limit exceeded') && !L.ignorable('Uncaught TypeError: x is not a function') && !L.ignorable(null) && !L.ignorable(''));

  // the list: newest 50, repeats folded
  let list = [];
  for (let i = 0; i < 60; i++) list = L.add(list, L.entry('error', { message: 'failure ' + i, filename: '/a.js', lineno: i }, T + i));
  ok('only the newest 50 are kept, oldest dropped', list.length === 50 && L.MAX === 50 && list[0].msg === 'failure 10' && list[49].msg === 'failure 59', list.length + ' ' + (list[0] && list[0].msg));
  let rep = [];
  for (let i = 0; i < 200; i++) rep = L.add(rep, L.entry('error', { message: 'same thing', filename: '/a.js', lineno: 3 }, T + i));
  ok('the same error 200 times in a row is one line with a count, not a full log', rep.length === 1 && rep[0].n === 200 && rep[0].t === T + 199);
  rep = L.add(rep, L.entry('error', { message: 'other', filename: '/a.js', lineno: 3 }, T));
  rep = L.add(rep, L.entry('error', { message: 'same thing', filename: '/a.js', lineno: 3 }, T));
  ok('...but only an immediate repeat is folded: the same error after a different one is its own line', rep.length === 3 && rep[2].n === 1);
  const before = JSON.stringify(list);
  L.add(list, L.entry('error', { message: 'new' }, T));
  ok('add never changes the list it was given', JSON.stringify(list) === before);
  ok('junk from storage is dropped, not shown (not an array, wrong shapes, unknown kinds)', L.normalize('nope').length === 0 && L.normalize([null, 5, { msg: 3, kind: 'error' }, { msg: 'ok', kind: 'nope' }, { msg: 'kept', kind: 'note', t: 1 }]).length === 1 && L.normalize(new Array(80).fill({ msg: 'm', kind: 'error' })).length === 50);

  // the text Copy produces
  const txt = L.text([e, p, ld], { now: T, page: '/pro/daily-success/', agent: 'TestAgent/1.0', installed: true, online: false });
  const lines = txt.split('\n');
  ok('the copied text says what it is, when, how many, and that it stays on the device', lines[0] === 'Daily Success error log (kept on this device only)' && /copied 2026-11-29 14:03:22 · 3 entries · \/pro\/daily-success\/ · installed app · offline/.test(lines[1]) && lines[2] === 'TestAgent/1.0', lines.slice(0, 3).join(' | '));
  ok('...newest first, each with its time, kind, message and place', txt.indexOf('script did not load') < txt.indexOf('Failed to fetch') && txt.indexOf('Failed to fetch') < txt.indexOf('pages is not iterable') && /\[2026-11-29 14:03:22\] Error: Uncaught TypeError: pages is not iterable\n {2}at \/pro\/daily-success\/js\/app\.js:690:7/.test(txt), txt.slice(0, 400));
  ok('...a folded repeat shows its count', / ×200: same thing/.test(L.text(rep.slice(0, 1), {})));
  ok('an empty log still copies a readable line', /No errors recorded\./.test(L.text([], { now: T })) && /0 entries/.test(L.text([], { now: T })));
  ok('nothing in the module can send anything: no fetch, XMLHttpRequest, sendBeacon, WebSocket, import, image, script, frame, link or form in either error-log file', ['error-log-logic.js', 'error-log-ui.js'].every((f) => !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\bimport\s*\(|new Image\b|\bel\(\s*'(?:img|script|iframe|link|a|form)'|createElement\(\s*['"](?:img|script|iframe|link|a|form)['"]|location\.(?:href|assign|replace)\s*[=(]/.test(require('fs').readFileSync(path.join(DS, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
