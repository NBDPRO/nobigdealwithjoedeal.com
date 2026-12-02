/**
 * tests/coach-viz-2026-12-02.test.js
 *
 * The coach's consistency map, streak, strength-curve markers and PR line (docs/pro/daily-success/js/coach-viz-logic.js), and how
 * the coach and both pages wire them. Every rule is tested from both sides (the case that counts and the nearest that must not).
 *
 * Run: node tests/coach-viz-2026-12-02.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const C = require(path.join(DS, 'js', 'workout-coach-logic.js'));
const Z = require(path.join(DS, 'js', 'coach-viz-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}
const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.keys(v).forEach((k) => freeze(v[k])); } return v; };

// 2026-12-02 is a Wednesday. Its week runs Mon 2026-11-30 to Sun 2026-12-06.
const TODAY = '2026-12-02';
let n = 0;
const sess = (date, sets, extra) => Object.assign({ id: 's' + (++n), date, split: 'push', finishedAt: 1e12 + n,
  exercises: [{ exId: 'bb_bench', sets: Array.from({ length: sets }, () => ({ weight: '135', reps: '8', done: true })) }] }, extra || {});

console.log('consistency');
const none = Z.consistency([], TODAY);
ok('12 weeks of 7 days, oldest first, the last one this week', none.weeks.length === 12 && none.weeks.every((w) => w.days.length === 7) && none.weeks[11].start === '2026-11-30' && none.weeks[0].start === '2026-09-14');
ok('days after today are marked future', none.weeks[11].days.filter((d) => d.future).length === 4 && !none.weeks[11].days[2].future);
ok('nothing logged: no streak, no workouts', none.streak === 0 && none.total === 0 && none.thisWeek === 0);
const one = Z.consistency([sess('2026-12-01', 12)], TODAY);
ok('a day is shaded by hard sets (12 sets is level 2)', one.weeks[11].days[1].sets === 12 && one.weeks[11].days[1].level === 2);
ok('9 sets is level 1, 10 is level 2, 20 is level 3, 0 is level 0', Z.levelOf(9) === 1 && Z.levelOf(10) === 2 && Z.levelOf(20) === 3 && Z.levelOf(0) === 0);
ok('warm-ups, unticked sets and zero reps never count', Z.consistency([{ id: 'w', date: '2026-12-01', split: 'push', finishedAt: 1, exercises: [{ exId: 'bb_bench', sets: [{ reps: '8', warm: true }, { reps: '8', done: false }, { reps: '0', done: true }, { reps: '5', done: true }] }] }], TODAY).weeks[11].days[1].sets === 1);
ok('deleted, unfinished and cardio workouts are left out', Z.consistency([sess('2026-12-01', 5, { deleted: true }), sess('2026-12-01', 5, { finishedAt: 0 }), sess('2026-12-01', 5, { split: 'cardio' })], TODAY).total === 0);
ok('a bad date is not a crash', Z.consistency([sess('nope', 5)], TODAY).total === 0 && Z.consistency([], 'x').weeks.length === 0);

console.log('streak');
const wk = (monday, k) => Array.from({ length: k }, (_, i) => sess(new Date(Date.parse(monday + 'T00:00:00Z') + i * 86400000).toISOString().slice(0, 10), 6));
const three = [].concat(wk('2026-11-16', 2), wk('2026-11-23', 2), wk('2026-11-30', 2));
ok('three weeks of 2 workouts is a 3-week streak', Z.consistency(three, TODAY).streak === 3);
const lateWeek = [].concat(wk('2026-11-16', 2), wk('2026-11-23', 2), wk('2026-11-30', 1));
ok('this week still short of the goal does not break it (2 weeks, not 0)', Z.consistency(lateWeek, TODAY).streak === 2);
ok('a missed week in the middle ends it', Z.consistency([].concat(wk('2026-11-09', 2), wk('2026-11-23', 2), wk('2026-11-30', 2)), TODAY).streak === 2);
ok('the goal can be raised: 3 a week needs 3', Z.consistency(three, TODAY, { goal: 3 }).streak === 0 && Z.consistency(three, TODAY, { goal: 1 }).streak === 3);

console.log('records');
const pts = [{ e1rm: 200 }, { e1rm: 210 }, { e1rm: 205 }, { e1rm: 210 }, { e1rm: 220 }];
ok('a point that beats everything before it is a record (not the first, not a tie)', Z.records(pts).join() === '1,4');
ok('no points, no records', Z.records([]).length === 0 && Z.records(null).length === 0);

console.log('areaPath');
ok('the fill closes down to the baseline', Z.areaPath([{ x: 10, y: 50 }, { x: 20, y: 30 }], 100) === '10,50 20,30 20,100 10,100');
ok('one point has no area', Z.areaPath([{ x: 1, y: 1 }], 100) === '');

console.log('prMessage');
ok('an estimated-1RM PR says the new number and the old one', Z.prMessage({ kind: 'e1rm', e1rm: 255.4, prev: 245 }, 'Barbell Bench Press') === 'New PR on Barbell Bench Press: estimated 1RM 255 lb (was 245).');
ok('a rep PR says reps, weight and the old best', Z.prMessage({ kind: 'reps', reps: 10, weight: 135, prev: 8 }, 'Pullups') === 'Rep PR on Pullups: 10 reps at 135 lb or more (was 8).');
ok('nothing to say gives an empty string', Z.prMessage(null, 'x') === '');

console.log('against the real PR logic');
const hist = [sess('2026-11-20', 3)];
const live = { exId: 'bb_bench', sets: [{ weight: '145', reps: '8', done: true }] };
const lp = C.livePR(live, hist);
ok('a heavier set than any before is a PR the line can describe', !!lp && /^New PR on Bench/.test(Z.prMessage(lp, 'Bench')), JSON.stringify(lp));
ok('the same set as before is not a PR', C.livePR({ exId: 'bb_bench', sets: [{ weight: '135', reps: '8', done: true }] }, hist) === null);

console.log('purity');
const frozen = freeze([sess('2026-12-01', 5)]);
let threw = false; try { Z.consistency(frozen, TODAY); } catch (_) { threw = true; }
ok('frozen input is read, never changed', !threw);

console.log('wiring');
const src = fs.readFileSync(path.join(DS, 'js', 'workout-coach.js'), 'utf8');
const css = fs.readFileSync(path.join(DS, 'css', 'workout-coach.css'), 'utf8');
const pages = [path.join(DS, 'index.html'), path.join(DS, '..', 'workout', 'index.html')].map((p) => fs.readFileSync(p, 'utf8'));
ok('both pages load the viz logic before the coach', pages.every((h) => h.indexOf('coach-viz-logic.js') > -1 && h.indexOf('coach-viz-logic.js') < h.indexOf('workout-coach.js?v=')));
const ver = (h, f) => (h.match(new RegExp(f.replace(/[.]/g, '\\.') + '\\?v=(\\d+)')) || [])[1];
ok('both pages carry the same versions', ['coach-viz-logic.js', 'workout-coach.js', 'workout-coach.css'].every((f) => ver(pages[0], f) && ver(pages[0], f) === ver(pages[1], f)));
ok('a PR tick celebrates, and only a working set that is the PR', /if \(st\.done && !st\.warm\) \{ const lpNow = C\(\)\.livePR\(/.test(src) && /lpNow\.index === j\) (\{ wasPR = true; )?celebrate\(/.test(src));
ok('the celebration is said aloud and is not read twice (aria-hidden on the burst)', /say\(msg\)/.test(src) && /el\.setAttribute\('aria-hidden', 'true'\)/.test(src));
ok('it follows the rest-alert setting for sound and buzz', /const plan = C\(\)\.restAlertPlan\(settings\(\)\.restAlert\);\s*if \(plan\.vibrate\)[^\n]*navigator\.vibrate\(\[60/.test(src) && /if \(plan\.sound\) chime\(\)/.test(src));
ok('the coach draws the map and the curve markers only when the module is there', /const recs = Z\(\) \? Z\(\)\.records\(pts\) : \[\]/.test(src) && /function consistencyHtml\(all\) \{\s*if \(!Z\(\)\) return ''/.test(src));
ok('reduced motion stops the confetti', /prefers-reduced-motion: reduce\) \{ \.wc-confetti \{ display: none; \}/.test(css));
ok('no inline style attribute is written by the new code', !/style="/.test((src.match(/function consistencyHtml[\s\S]*?function progressHtml/) || [''])[0]) && !/style=/.test((src.match(/function celebrate[\s\S]*?function alertRestDone/) || [''])[0]));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
