/**
 * tests/workout-share-2026-11-29.test.js
 *
 * Sharing a finished workout as text, and the Workout app's deep links (docs/pro/daily-success/js/workout-share-logic.js).
 * The text is checked word for word against a real session, and number for number against the coach's own summary functions;
 * the routes are checked from both sides: every valid route round-trips, and a long list of malformed ones is refused.
 *
 * Run: node tests/workout-share-2026-11-29.test.js
 */
'use strict';

const path = require('path');
const DIR = path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js');
const C = require(path.join(DIR, 'workout-coach-logic.js'));
const S = require(path.join(DIR, 'workout-share-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };
const o = { coach: C };
const X = '×', T = '\u{1F3C6}', D = ' · ';
const START = 1.7e12;
// exs: [exId, [[weight, reps, rpe, warm, kind], ...], name?]
const mk = (id, date, exs, extra) => Object.assign({ id, date, split: 'push', startedAt: START, finishedAt: START + 52 * 60000,
  exercises: exs.map(([exId, sets, name], i) => ({ exId, name: name || (C.BY_ID[exId] || {}).name || exId, slot: i,
    sets: sets.map(([weight, reps, rpe, warm, kind]) => Object.assign({ weight, reps, rpe: rpe || '', done: true }, warm ? { warm: true } : {}, kind ? { kind } : {})) })) }, extra || {});
const PRIOR = mk('w0', '2026-11-20', [['bb_bench', [[185, 5, 8]]], ['incline_db', [[60, 9]]], ['pushdown', [[50, 20]]]]);
const DAY = mk('w1', '2026-11-28', [['bb_bench', [[95, 5, 0, true], [185, 6, 8], [185, 5], [185, 4]]], ['incline_db', [[60, 10], [60, 9]]], ['pushdown', [[50, 12], [50, 25]]]], { notes: 'felt strong' });
const share = (s, all, x) => S.shareText(s, all, Object.assign({ coach: C }, x || {}));

console.log('\n1. a PR day, word for word');
{
  const t = share(DAY, [PRIOR, DAY]);
  ok('the short line', t.ok && t.short === 'Push day, Sat Nov 28: 7 sets, 5,765 lb, 52 min. ' + T + ' 3 PRs: Barbell Bench Press est. 1RM 222 lb, Incline Dumbbell Press est. 1RM 80 lb, Rope Pushdown 25 reps at 50 lb.', t.short);
  const FULL = ['Push day' + D + 'Sat, Nov 28, 2026', '7 sets' + D + '5,765 lb' + D + '52 min', '',
    'Barbell Bench Press: 185' + X + '6, 185' + X + '5, 185' + X + '4' + D + 'best 185' + X + '6' + D + T + ' PR est. 1RM 222 lb (was 216)',
    'Incline Dumbbell Press: 60' + X + '10, 60' + X + '9' + D + 'best 60' + X + '10' + D + T + ' PR est. 1RM 80 lb (was 78)',
    'Rope Pushdown: 50' + X + '12, 50' + X + '25' + D + 'best 50' + X + '25' + D + T + ' PR 25 reps at 50 lb (was 20)',
    '', 'Note: felt strong'].join('\n');
  ok('the full text', t.full === FULL, JSON.stringify(t.full));
  ok('the title, and the PR count', t.title === 'Push day' + D + 'Sat Nov 28' && t.prCount === 3);
  // the same numbers the app's own screens show
  const prs = C.detectPRs(DAY, [PRIOR]), vol = C.volume(DAY), row = C.historyList([DAY, PRIOR])[0];
  ok('it agrees with the coach: sets, lb moved, minutes and the PRs it found', vol.sets === 7 && vol.lbs === 5765 && row.minutes === 52 && row.prCount === 3 && same(prs.map((p) => p.kind), ['e1rm', 'e1rm', 'reps']) && Math.round(prs[0].e1rm) === 222);
  ok('the warm-up set is not in it', !/95/.test(t.full) && !/95/.test(t.short));
  ok('the 25-rep set is listed as 25 (a rep record, with no made-up 1RM)', /50×25/.test(t.full) && !/Rope Pushdown[^\n]*1RM/.test(t.full));
  const plain = share(DAY, [PRIOR, DAY], { emoji: false });
  ok('with the trophy switched off it says PR in words', !plain.full.includes(T) && !plain.short.includes(T) && / 3 PRs: Barbell/.test(plain.short) && /best 185×6 · PR est\. 1RM 222 lb \(was 216\)/.test(plain.full));
  ok('nothing it is given is changed', (() => { const a = freeze(JSON.parse(JSON.stringify(DAY))); const b = freeze(JSON.parse(JSON.stringify([PRIOR, DAY]))); return share(a, b).full === FULL; })());
}

console.log('\n2. PRs are judged against the workouts before it, nothing else');
{
  const first = share(PRIOR, [PRIOR, DAY]);
  ok('the earlier workout, shared later, claims no PR and lists best sets instead', first.prCount === 0 && first.short === 'Push day, Fri Nov 20: 3 sets, 2,465 lb, 52 min. Best sets: Barbell Bench Press 185' + X + '5, Incline Dumbbell Press 60' + X + '9, Rope Pushdown 50' + X + '20.' && !first.full.includes('PR'), first.short);
  ok('a first-ever workout has nothing to beat', share(DAY, [DAY]).prCount === 0 && share(DAY, []).prCount === 0 && share(DAY, null).ok === true);
  const later = mk('w2', '2026-12-05', [['bb_bench', [[225, 8, 8]]]]);
  ok('a bigger workout AFTER it does not take its PR away', share(DAY, [later, PRIOR, DAY]).prCount === 3);
  const bigBefore = mk('wb', '2026-11-10', [['bb_bench', [[225, 8, 8]]]]);
  const t = share(DAY, [bigBefore, PRIOR, DAY]);
  ok('a bigger bench BEFORE it means the bench is no PR (the other two still are)', t.prCount === 2 && /Barbell Bench Press: [^\n]*best 185×6$/m.test(t.full) && / 2 PRs: Incline Dumbbell Press/.test(t.short), t.short);
  ok('the stored copy of the same workout is not "before" itself', share(DAY, [PRIOR, JSON.parse(JSON.stringify(DAY))]).prCount === 3);
  const heavyFive = mk('wh', '2026-11-10', [['bb_bench', [[225, 5, 8]]]]);
  const hr = share(DAY, [heavyFive, PRIOR, DAY]);
  ok('a heavier bench for fewer reps before it: no 1RM record, but 6 reps at 185 is a rep record (the coach\'s own rule)', hr.prCount === 3 && hr.full.includes('best 185' + X + '6' + D + T + ' PR 6 reps at 185 lb (was 5)')
    && same(C.detectPRs(DAY, [heavyFive, PRIOR]).map((p) => p.kind), ['reps', 'e1rm', 'reps']), hr.full);
  const sameDayEarlier = mk('we', '2026-11-28', [['bb_bench', [[225, 8, 8]]]], { finishedAt: START + 1000 });
  ok('an earlier workout on the same day counts as before', share(DAY, [sameDayEarlier, PRIOR, DAY]).prCount === 2);
  ok('a workout the list marks as deleted is not shared, even from a stale copy', share(DAY, [PRIOR, { id: 'w1', deleted: true, mt: 9 }]).ok === false && share(DAY, [PRIOR, { id: 'other', deleted: true }]).ok === true);
  const frac = mk('wf', '2026-11-28', [['bb_bench', [[185, 5, 8]]]]);
  const fprior = mk('wg', '2026-11-20', [['bb_bench', [[185, 4, 8]]]]);
  ok('estimated 1RMs are whole pounds in the text (215.8 -> 216, was 209.7 -> 210), as on the summary screen', C.e1rm(185, 5) === 215.8 && C.e1rm(185, 4) === 209.7 && share(frac, [fprior]).full.includes('PR est. 1RM 216 lb (was 210)') && / 1 PR: Barbell Bench Press est\. 1RM 216 lb\.$/.test(share(frac, [fprior]).short), share(frac, [fprior]).full);
  ok('a deleted earlier workout does not count', share(DAY, [Object.assign({}, bigBefore, { deleted: true }), PRIOR, DAY]).prCount === 3);
}

console.log('\n3. the details');
{
  const bw = mk('w3', '2026-11-27', [['pullup', [['', 8], [0, 7]]], ['bb_curl', [[60, 10, 0, false, 'drop'], [40, 15, 0, false, 'fail'], [60, 8]]]], { startedAt: 0, split: 'pull' });
  const t = share(bw, [bw]);
  ok('bodyweight sets read as reps; set tags are spelled out', t.full.includes('Pull-Ups (weighted if easy): 8 reps, 7 reps' + D + 'best 8 reps') && t.full.includes('Barbell Curl: 60' + X + '10 (drop set), 40' + X + '15 (to failure), 60' + X + '8'), t.full);
  ok('an unknown length is left out, not made up', t.full.split('\n')[1] === '5 sets' + D + '1,680 lb' && /^Pull day, Fri Nov 27: 5 sets, 1,680 lb\. /.test(t.short), t.full.split('\n')[1]);
  ok('no note, no note line', !/Note:/.test(t.full) && t.full.split('\n').length === 5);
  const one = mk('w4', '2026-11-27', [['bb_bench', [[185, 5]]]]);
  ok('a lift with one set does not repeat it as "best"', share(one, [one]).full.split('\n')[3] === 'Barbell Bench Press: 185' + X + '5' && /^Push day, Fri Nov 27: 1 set, 925 lb, 52 min\. Best sets: Barbell Bench Press 185×5\.$/.test(share(one, [one]).short));
  const N = [[{ notes: 'a\nb\tc   d' }, 'Note: a b c d'], [{ note: 'from the other field' }, 'Note: from the other field'], [{ notes: '  ', note: 'fallback' }, 'Note: fallback'], [{ notes: 'x'.repeat(400) }, 'Note: ' + 'x'.repeat(279) + '…'], [{ notes: 7 }, null], [{ notes: '' }, null]];
  const nb = N.filter(([extra, want]) => { const last = share(Object.assign({}, one, extra), []).full.split('\n').pop(); return want ? last !== want : /Note/.test(last); });
  ok('the workout note: line breaks flattened, either field name, capped at 280, absent when empty or not text', nb.length === 0, JSON.stringify(nb.map(([e]) => share(Object.assign({}, one, e), []).full.split('\n').pop())));
  const named = mk('w5', '2026-11-27', [['my_x', [[100, 5]], 'Zercher   Squat\u0000 <b>']], { split: 'day_arms' });
  ok('his own lift names are passed through as plain text (control characters out)', share(named, []).full.includes('Zercher Squat <b>: 100' + X + '5'));
  ok('a day the coach has no name for is shown by what it is given', share(named, []).title === 'day_arms day' + D + 'Fri Nov 27' && share(named, [], { label: 'Arms' }).title === 'Arms' + D + 'Fri Nov 27' && /^Arms, Fri Nov 27: /.test(share(named, [], { label: 'Arms' }).short));
  const four = mk('w6', '2026-11-27', [['bb_bench', [[185, 5]]], ['incline_db', [[60, 9]]], ['pushdown', [[50, 20]]], ['db_lateral', [[20, 15]]], ['cable_fly', [[30, 12]]]]);
  ok('the short line names three lifts and counts the rest', / Best sets: Barbell Bench Press 185×5, Incline Dumbbell Press 60×9, Rope Pushdown 50×20 and 2 more\.$/.test(share(four, []).short) && share(four, []).full.split('\n').length === 8);
  const big = mk('w7', '2026-11-27', Array.from({ length: 43 }, (_, i) => ['bb_bench', [[100 + i, 5]], 'Lift ' + i]).concat([['bb_curl', Array.from({ length: 33 }, () => [50, 10])]]));
  const bt = share(big, []).full.split('\n');
  ok('a very long workout is capped: 40 lifts then "+4 more lifts"; 30 sets then "+3 more"', bt.length === 3 + 40 + 1 && bt[bt.length - 1] === '+4 more lifts' && S.LIMITS.lifts === 40 && share(mk('w8', '2026-11-27', [['bb_curl', Array.from({ length: 33 }, () => [50, 10])]]), []).full.includes(' +3 more'));
  ok('a date that is not a day is left out of the text rather than guessed', share(Object.assign({}, one, { date: '2026-02-30' }), []).title === 'Push day' && share(Object.assign({}, one, { date: 'soon' }), []).short.indexOf('Push day: 1 set') === 0);
}

console.log('\n4. when there is nothing to share');
{
  const one = mk('w4', '2026-11-27', [['bb_bench', [[185, 5]]]]);
  const NOT = [['nothing', null], ['not an object', 'x'], ['a deleted workout', Object.assign({}, one, { deleted: true })], ['one still in progress', Object.assign({}, one, { finishedAt: 0 })],
    ['only warm-ups', mk('w9', '2026-11-27', [['bb_bench', [[95, 5, 0, true]]]])], ['no lifts', mk('w9', '2026-11-27', [])], ['sets with no reps', mk('w9', '2026-11-27', [['bb_bench', [[185, 0]]]])]];
  const bad = NOT.filter(([, s]) => !same(share(s, [PRIOR]), { ok: false, title: '', short: '', full: '', prCount: 0 }));
  ok(NOT.map((n) => n[0]).join(', ') + ': ok is false and the texts are empty', bad.length === 0, bad.map((b) => b[0]).join(', '));
  ok('control: the same workout, finished and with a set, is shared', share(one, [PRIOR]).ok === true);
  ok('with no coach it answers "nothing" instead of throwing', S.shareText(one, [PRIOR], {}).ok === false);
}

console.log('\n5. deep links: exactly four shapes');
{
  const GOOD = [['#log', { name: 'log' }], ['#history', { name: 'history' }], ['#progress', { name: 'progress' }], ['#workout=w1abc', { name: 'workout', id: 'w1abc' }],
    ['#workout=imp_s_20261005_1a0qtffcdkm', { name: 'workout', id: 'imp_s_20261005_1a0qtffcdkm' }], ['#workout=A-b_9', { name: 'workout', id: 'A-b_9' }], ['#workout=' + 'a'.repeat(64), { name: 'workout', id: 'a'.repeat(64) }]];
  ok('the four routes are read', GOOD.every(([h, r]) => same(S.parseRoute(h), r)), JSON.stringify(GOOD.map(([h]) => S.parseRoute(h))));
  ok('the leading # is optional', GOOD.every(([h, r]) => same(S.parseRoute(h.slice(1)), r)));
  ok('and built back to the same text', GOOD.every(([h, r]) => S.buildRoute(r) === h) && GOOD.every(([h]) => S.buildRoute(S.parseRoute(h)) === h));
  ok('a screen can be named by its word alone', S.buildRoute('log') === '#log' && S.buildRoute('progress') === '#progress' && same(S.ROUTES, ['log', 'history', 'progress']));
  const BAD = ['', '#', '##log', '#Log', '#LOG', '#log ', ' #log', '#log/', '#/log', '#log?x=1', '#log&history', '#log#history', '#logs', '#lo', '#settings', '#workout', '#workout=', '#workout= ', '#workout=a b',
    '#workout=a/b', '#workout=../x', '#workout=a.b', '#workout=a%20b', '#workout=%3Cscript%3E', '#workout=<script>', '#workout=a=b', '#workout=a&b=c', '#workout=a#b', '#workout=' + 'a'.repeat(65),
    '#Workout=w1', '#workout:w1', '#xworkout=w1', '#/workout=w1', '#history&workout=w1', '#a=1&workout=w1', '#log=workout=w1', '#workout=w1 ', '#workout=w1\n', '#workout=wé', '#history=1', '#log=w1', '#dash', '#day-12', '#ov-coach', 'javascript:alert(1)', '#javascript:alert(1)', 'https://x.test/#log',
    null, undefined, 7, {}, [], ['#log'], true];
  const let_in = BAD.filter((h) => S.parseRoute(h) !== null);
  ok(BAD.length + ' malformed or foreign hashes are refused (case, spaces, slashes, dots, % escapes, extra parts, too long, the back-button hashes, non-text)', let_in.length === 0, JSON.stringify(let_in));
  const BADR = [null, undefined, 7, '', 'Log', 'workout', 'settings', {}, { name: 'workout' }, { name: 'workout', id: '' }, { name: 'workout', id: 'a b' }, { name: 'workout', id: 'a/b' }, { name: 'workout', id: 7 },
    { name: 'workout', id: 'a'.repeat(65) }, { name: 'workout', id: ['w1'] }, { name: 'log', id: 'w1' }, { name: 'LOG' }, { name: 'nope', id: 'w1' }, { id: 'w1' }];
  const built = BADR.filter((r) => S.buildRoute(r) !== null);
  ok(BADR.length + ' things that are not a route build nothing', built.length === 0, JSON.stringify(built));
  ok('a route can be read out of a whole address', same(S.routeFromUrl('https://nobigdealwithjoedeal.com/pro/workout#progress'), { name: 'progress' }) && same(S.routeFromUrl('/pro/workout#workout=w1'), { name: 'workout', id: 'w1' })
    && S.routeFromUrl('https://x.test/pro/workout') === null && S.routeFromUrl('https://x.test/#log#x') === null && S.routeFromUrl('https://x.test/#junk#log') === null && S.routeFromUrl(null) === null);
}

console.log('\n6. what the app should open');
{
  const have = [PRIOR, DAY, { id: 'wdel', date: '2026-11-01', finishedAt: 5, deleted: true }, { id: 'wlive', date: '2026-11-29', finishedAt: 0 }, null];
  ok('the three screens open as asked', same(S.openTarget('#log', have), { name: 'log' }) && same(S.openTarget('#history', have), { name: 'history' }) && same(S.openTarget('progress', have), { name: 'progress' }));
  ok('a workout that is on this device opens', same(S.openTarget('#workout=w1', have), { name: 'workout', id: 'w1' }));
  const MISSING = ['#workout=nope', '#workout=wdel', '#workout=wlive'];
  ok('one that is not here, was deleted, or is not finished opens history and says it is missing', MISSING.every((h) => { const t = S.openTarget(h, have); return t.name === 'history' && t.missing === true && t.id === h.slice(9); }) && same(S.openTarget('#workout=w1', null), { name: 'history', id: 'w1', missing: true }));
  ok('anything that is not a route opens nothing special', ['#ov-coach', '#dash', '', '#workout=a b', null].every((h) => S.openTarget(h, have) === null));
  ok('the three screens as shortcuts for a manifest or a reminder link', same(S.shortcutList('/pro/workout'), [{ route: 'log', name: 'Log a workout', url: '/pro/workout#log' }, { route: 'history', name: 'Workout history', url: '/pro/workout#history' }, { route: 'progress', name: 'Progress', url: '/pro/workout#progress' }])
    && S.shortcutList('/pro/workout#old')[0].url === '/pro/workout#log' && S.shortcutList()[2].url === '#progress');
  ok('every shortcut is a route the parser accepts', S.shortcutList('/pro/workout').every((s) => same(S.routeFromUrl(s.url), { name: s.route })));
}

console.log('\n7. loaded the way a page loads it');
{
  const vm = require('vm'), fs = require('fs');
  const win = {};
  const ctx = vm.createContext({ window: win });
  ['workout-coach-logic.js', 'workout-share-logic.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f }));
  const W = win.NBDWorkoutShare;
  ok('it attaches window.NBDWorkoutShare and finds the coach on window by itself', !!W && !!win.NBDCoach && W.shareText(DAY, [PRIOR, DAY]).ok === true);
  ok('and writes the same text and reads the same routes', same(W.shareText(DAY, [PRIOR, DAY]), share(DAY, [PRIOR, DAY])) && same(W.parseRoute('#workout=w1'), { name: 'workout', id: 'w1' }) && same(Object.keys(W), Object.keys(S)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
