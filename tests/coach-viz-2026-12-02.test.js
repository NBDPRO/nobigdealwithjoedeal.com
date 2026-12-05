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

console.log('wiring (the real coach functions, sliced out and run)');
const K = require('./lib/src-kit');
const P2 = require(path.join(DS, 'js', 'coach-progress-logic.js'));
const SRC = K.read('docs/pro/daily-success/js/workout-coach.js');
const CSS = K.cssRules(K.read('docs/pro/daily-success/css/workout-coach.css'));
const pageDocs = ['docs/pro/daily-success/index.html', 'docs/pro/workout/index.html'].map((p) => K.parseTags(K.read(p)));
const srcNames = (d) => d.$$('script[src]').map((s) => s.attrs.src.split('?')[0].split('/').pop());
ok('both pages load the viz logic before the coach', pageDocs.every((d) => { const n = srcNames(d); return n.includes('coach-viz-logic.js') && n.indexOf('coach-viz-logic.js') < n.indexOf('workout-coach.js'); }));
// (one ?v= per asset on every page is asset-version-consistency-2026-11-14's job)

// The coach is one closure, so each function is cut out of its text and run against the real logic modules and small stand-ins.
const slice = (...names) => names.map((nm) => K.sliceFn(SRC, nm, { unique: true }) + ';').join('\n');
const defs = (re) => (SRC.match(re) || [''])[0];
const ESC_AND_CH = defs(/const esc = [^\n]*\n/) + defs(/const CH = \{[^}]*\};/);
function run(extra, body) {
  const g = Object.assign({ Z: () => Z, C: () => C, P: () => P2 }, extra);
  const ctx = K.loadInVm(['virtual.js'], g, { src: { 'virtual.js': ESC_AND_CH + '\n' + body } });
  return ctx;
}

// celebrate(): the burst, the line said aloud, the alert plan
const mkEl = () => ({ className: '', attrs: {}, innerHTML: '', setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } });
function celebrateWith(opts) {
  const o = Object.assign({ z: true, alert: 'both' }, opts || {});
  const said = [], vib = [], chimes = [], host = { kids: [], querySelector: () => null, appendChild(e) { this.kids.push(e); } };
  const made = mkEl();
  const ctx = run({ Z: () => (o.z ? Z : undefined), overlay: () => host, document: { createElement: () => made }, say: (m) => said.push(m), speak() {}, chime: () => chimes.push(1),
    settings: () => ({ restAlert: o.alert }), navigator: { vibrate: (p) => { vib.push(p); } }, clearTimeout() {}, setTimeout: () => 1, celebrateTimer: 0 },
  'let celebrateTimer = 0;\n' + slice('celebrate'));
  ctx.celebrate({ kind: 'e1rm', e1rm: 255.4, prev: 245, index: 0 }, { name: 'Barbell Bench Press' });
  return { said, vib, chimes, host, made };
}
const loud = celebrateWith();
ok('a PR is said aloud with the same line the logic writes, and the burst is hidden from a screen reader', loud.said.join() === 'New PR on Barbell Bench Press: estimated 1RM 255 lb (was 245).' && loud.made.attrs['aria-hidden'] === 'true' && loud.host.kids.length === 1);
const burst = K.parseTags(loud.made.innerHTML);
ok('the burst is 16 confetti pieces and the line, with no inline style', burst.$$('.wc-confetti i').length === 16 && burst.$('.wc-celebrate-msg span').text === 'Barbell Bench Press' && burst.all.every((e) => !e.has('style')));
ok('(control) the parser would see an inline style if one were there', K.parseTags('<i style="left:1px"></i>').$('i').has('style'));
const offPlan = C.REST_ALERTS.map((a) => (a && a.id) || a).find((id) => { const p = C.restAlertPlan(id); return !p.sound && !p.vibrate; });
const quiet = celebrateWith({ alert: offPlan });
ok('with the rest alert set to quiet there is no chime and no buzz, but the line is still said', offPlan !== undefined && quiet.chimes.length === 0 && quiet.vib.length === 0 && quiet.said.length === 1, offPlan);
ok('with sound and buzz on, it chimes once and buzzes once', loud.chimes.length === 1 && loud.vib.length === 1 && Array.isArray(loud.vib[0]));
const noZ = celebrateWith({ z: false });
ok('without the viz module nothing is drawn, said or buzzed', noZ.said.length === 0 && noZ.host.kids.length === 0 && noZ.vib.length === 0);

// consistencyHtml() and progressHtml(): drawn only when the module is there, classes only
const progCtx = (withZ) => run({ Z: () => (withZ ? Z : undefined), XP: () => undefined, today: () => TODAY, fmtDay: (d) => String(d), settings: () => ({ workoutsPerWeek: 2 }), sessions: () => LOG_FOR_CHART },
  'let progLift = "bb_bench";\nconst aiHtml = () => ""; // the AI card has its own suite (coach-ai-2026-12-02)\n' + slice('consistencyHtml', 'progressHtml', 'curveHtml'));
const rise = (d, wt) => ({ id: 'r' + d, date: d, split: 'push', finishedAt: 1e12, exercises: [{ exId: 'bb_bench', sets: [{ weight: String(wt), reps: '8', done: true }] }] });
const LOG_FOR_CHART = ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((d, i) => rise(d, 135 + i * 10));
ok('the map draws only when the module is there', progCtx(false).consistencyHtml(LOG_FOR_CHART) === '' && K.parseTags(progCtx(true).consistencyHtml(LOG_FOR_CHART)).$$('rect.wcz-c').length > 0);
const withZ = K.parseTags(progCtx(true).progressHtml());
ok('the curve gets a fill and a ringed dot on each new best when the module is there (a rising lift: every point after the first)', withZ.$$('.wc-prog-dot.pr').length === Z.records(P2.series('bb_bench', LOG_FOR_CHART, C)).length && withZ.$$('.wc-prog-dot.pr').length >= 3 && withZ.$$('polygon.wc-prog-area').length === 1);
const noZHtml = K.parseTags(progCtx(false).progressHtml());
ok('without the module the curve still draws, with no ringed dots and no fill', noZHtml.$$('polyline.wc-prog-line').length === 1 && noZHtml.$$('.wc-prog-dot.pr').length === 0 && noZHtml.$$('polygon.wc-prog-area').length === 0);
ok('the map and the curve write no inline style', [withZ, K.parseTags(progCtx(true).consistencyHtml(LOG_FOR_CHART))].every((d) => d.all.every((e) => !e.has('style'))));

ok('reduced motion stops the confetti', K.cssRule(CSS, '.wc-confetti', { media: '(prefers-reduced-motion:reduce)' }).display === 'none');

// the one wiring that lives in the click handler, which cannot be run alone: the tick that is the PR celebrates, and only a working set
ok('the tick handler celebrates only a working set that is the PR (text pin: the dispatcher is not runnable on its own)', /if \(st\.done && !st\.warm\) \{ const lpNow = C\(\)\.livePR\(/.test(SRC) && /lpNow\.index === j\) celebrate\(/.test(SRC));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
