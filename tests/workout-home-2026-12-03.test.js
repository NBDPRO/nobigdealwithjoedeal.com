/**
 * tests/workout-home-2026-12-03.test.js - the Workout app's home cards (docs/pro/workout/js/workout-home-logic.js + workout-home.js)
 * and the coach's preview() they read (Joe, 2026-12-03: build out the home page, deeper than just "start a workout").
 *
 *   1. layout: every card once, his order kept, unknown ids dropped, move and hide
 *   2. today's plan: the lifts, targets and how rested each muscle is (an estimate from the log's dates)
 *   3. PR watch and recent PRs: the first time a lift is done sets no PR; a near-miss is at most two reps over the plan
 *   4. last workout, this week against his usual week, strength total, month, milestones
 *   5. the coach: preview() is the session Start opens (same lifts), and null while a workout runs
 *   6. the page: the section, the scripts after the coach, versions in step on both pages
 * Runs the real coach logic (workout-coach-logic.js), so the e1RM and hard-set rules are the coach's own.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'docs/pro/daily-success/js/workout-coach-logic.js'));
const H = require(path.join(ROOT, 'docs/pro/workout/js/workout-home-logic.js'));
const { makeHarness } = require('./helpers/coach-ui-harness.js');

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + label); } else { fail++; console.log('  ✗ ' + label + (detail !== undefined ? ' -> ' + JSON.stringify(detail) : '')); }
}
const set = (weight, reps, extra) => Object.assign({ weight: String(weight), reps: String(reps), done: true }, extra || {});
let seq = 0;
const sess = (date, exercises, extra) => Object.assign({ id: 'w' + (++seq), date, split: 'push', label: 'Push', startedAt: 1000, finishedAt: 1000 + 50 * 60000, exercises }, extra || {});
const ex = (exId, sets) => ({ exId, name: (C.BY_ID[exId] || {}).name, sets });

console.log('\n1. Layout');
{
  const l = H.normLayout(null);
  ok('the default is every card once, in order', JSON.stringify(l.order) === JSON.stringify(H.CARDS.map((c) => c.id)) && l.hidden.length === 0, l);
  const m = H.normLayout({ order: ['week', 'bogus', 'week', 'plan'], hidden: ['month', 'nope', 'month'] });
  ok('his order first, duplicates and unknown ids dropped, the rest after', m.order.slice(0, 2).join() === 'week,plan' && m.order.length === H.CARDS.length && !m.order.includes('bogus'), m);
  ok('hidden keeps known ids once', JSON.stringify(m.hidden) === '["month"]', m.hidden);
  const up = H.move(H.normLayout(null), 'prs', -1);
  ok('move up swaps with the card above', up.order[0] === 'prs' && up.order[1] === 'plan', up.order);
  ok('the top card does not move further up', H.move(H.normLayout(null), 'plan', -1).order[0] === 'plan');
  ok('the last card does not move further down', H.move(H.normLayout(null), 'marks', 1).order.slice(-1)[0] === 'marks');
  const hid = H.toggle(H.normLayout(null), 'strength');
  ok('toggle hides, and toggles back', hid.hidden.includes('strength') && !H.toggle(hid, 'strength').hidden.includes('strength'));
  const raw = { order: ['plan'], hidden: [] };
  H.move(raw, 'plan', 1); H.toggle(raw, 'plan');
  ok('the input is never changed', JSON.stringify(raw) === '{"order":["plan"],"hidden":[]}', raw);
}

console.log('\n2. Today\'s plan');
{
  const today = '2026-12-03';
  const log = [
    sess('2026-12-02', [ex('bb_bench', [set(185, 5), set(185, 5), set(185, 5)])]),              // chest yesterday: 3 hard sets
    sess('2026-12-01', [ex('ohp', [set(95, 8)])]),                                                // shoulders 2 days ago
    sess('2026-11-20', [ex('pushdown', [set(50, 12)])], { deleted: true }),             // deleted: not counted
  ];
  const preview = { label: 'Push', exercises: [
    { exId: 'bb_bench', target: { weight: 190, reps: 5 }, sets: [{ warm: true, weight: 95 }, { weight: 190 }, { weight: 190 }, { weight: 190 }] },
    { exId: 'ohp', target: { weight: 100, reps: 6 }, sets: [{ weight: 100 }, { weight: 100 }] },
    { exId: 'pushdown', target: { weight: 0, reps: 0 }, repRange: [10, 15], sets: [{}, {}] },
  ] };
  const known = ['bb_bench', 'ohp', 'pushdown'].every((id) => C.BY_ID[id]);
  ok('the fixture lifts are in the coach library', known, ['bb_bench', 'ohp', 'pushdown'].filter((id) => !C.BY_ID[id]));
  const p = H.plan(preview, log, today, C);
  ok('lifts with working sets only (the warm-up is not counted)', p.lifts[0].sets === 3 && p.lifts[0].weight === 190 && p.lifts[0].reps === 5, p.lifts[0]);
  ok('no target weight: none shown, reps from the range', p.lifts[2].weight === null && p.lifts[2].reps === 10, p.lifts[2]);
  const st = Object.fromEntries(p.rest.map((r) => [r.muscle, r]));
  ok('chest trained yesterday reads recent, with its sets', st.chest && st.chest.state === 'recent' && st.chest.text === '3 sets yesterday', st.chest);
  ok('shoulders two days ago read mid', st.shoulders && st.shoulders.state === 'mid' && st.shoulders.text === '2 days rest', st.shoulders);
  ok('triceps only in a deleted workout read fresh, never trained', st.triceps && st.triceps.state === 'fresh' && st.triceps.days === null, st.triceps);
  ok('no preview (a workout running): no plan', H.plan(null, log, today, C) === null);
}

console.log('\n3. PR watch and recent PRs');
{
  const log = [
    sess('2026-11-01', [ex('bb_bench', [set(185, 5)])]),        // first time: est 215.8, no PR
    sess('2026-11-20', [ex('bb_bench', [set(185, 6)])]),        // 222: a PR over 215.8
    sess('2026-11-25', [ex('bb_bench', [set(100, 20)])]),       // 20 reps: over HIGH_REP, does not count
    sess('2026-11-26', [ex('bb_bench', [set(200, 5, { kind: 'drop' })])]),  // a drop set does not count
  ];
  const prs = H.recentPRs(log, '2026-12-03', C, 30);
  ok('one PR: the second bench session; the first time sets none; high-rep and drop sets ignored', prs.length === 1 && prs[0].date === '2026-11-20' && prs[0].e1rm === 222 && Math.round(prs[0].prev) === 216, prs);
  ok('outside the window it is left out', H.recentPRs(log, '2027-01-30', C, 30).length === 0);
  const near = H.prWatch({ exercises: [{ exId: 'bb_bench', target: { weight: 185, reps: 6 } }] }, log, C);
  ok('185 × 7 beats 222: one rep over the plan', near.length === 1 && near[0].reps === 7 && near[0].extra === 1, near);
  const already = H.prWatch({ exercises: [{ exId: 'bb_bench', target: { weight: 190, reps: 6 } }] }, log, C);
  ok('a plan that already beats it shows with no extra reps', already.length === 1 && already[0].extra === 0 && already[0].reps === 6, already);   // 190 × 5 = 221.7, short of 222; 190 × 6 = 228
  const far = H.prWatch({ exercises: [{ exId: 'bb_bench', target: { weight: 135, reps: 8 } }] }, log, C);
  ok('more than two reps over the plan is not "in reach"', far.length === 0, far);
  const three = H.prWatch({ exercises: [{ exId: 'bb_bench', target: { weight: 185, reps: 4 } }] }, log, C);
  ok('three reps over the plan (185 × 7 for a plan of 4) is left out', three.length === 0, three);
  ok('two reps over the plan (a plan of 5) is shown', H.prWatch({ exercises: [{ exId: 'bb_bench', target: { weight: 185, reps: 5 } }] }, log, C).length === 1);
  ok('a lift never done has no PR to chase', H.prWatch({ exercises: [{ exId: 'ohp', target: { weight: 95, reps: 8 } }] }, log, C).length === 0);
}

console.log('\n4. Last workout, week, strength, month, milestones');
{
  const log = [
    sess('2026-11-24', [ex('bb_bench', [set(185, 5)])]),
    sess('2026-12-02', [ex('bb_bench', [set(185, 6), set(185, 6, { warm: true }), set(185, 6, { done: false })]), ex('ohp', [set(95, 8)])], { startedAt: 0 }),
    sess('2026-12-03', [{ exId: 'run', sets: [{ reps: '0', sec: 1200, done: true }] }], { split: 'cardio' }),
  ];
  const last = H.lastSession(log, C);
  ok('cardio is not the last lifting workout', last.date === '2026-12-02', last);
  ok('sets and pounds count working sets only', last.sets === 2 && last.lbs === 185 * 6 + 95 * 8, last);
  ok('minutes unknown without a start time', last.minutes === null);
  ok('the PR it set is named', last.prs.length === 1 && /Bench/.test(last.prs[0]), last.prs);
  ok('a 50-minute workout says 50', H.lastSession([sess('2026-12-01', [ex('ohp', [set(95, 8)])])], C).minutes === 50);
  ok('a workout left open for 6 hours has no minutes', H.lastSession([sess('2026-12-01', [ex('ohp', [set(95, 8)])], { finishedAt: 1000 + 6 * 3600000 })], C).minutes === null);

  // weeks: Monday 2026-11-30 is this week's start (2026-12-03 is a Thursday)
  ok('the week starts on Monday', H._internal.monday('2026-12-03') === '2026-11-30' && H._internal.monday('2026-11-30') === '2026-11-30' && H._internal.monday('2026-12-06') === '2026-11-30');
  const weeks = [];
  [10, 12, 14, 30, 4].forEach((n, i) => { const d = H._internal.addDays('2026-11-23', -7 * i); weeks.push(sess(d, [ex('bb_bench', Array.from({ length: n }, () => set(135, 8)))])); });
  weeks.push(sess('2026-12-01', [ex('bb_bench', Array.from({ length: 11 }, () => set(135, 8)))]));
  const w = H.week(weeks, '2026-12-03', C);
  ok('usual week: five past weeks, the highest and lowest dropped', w.range && w.range.lo === 10 && w.range.hi === 14 && w.range.weeks === 5, w.range);
  ok('11 sets so far is within it; 4 days left', w.sets === 11 && w.status === 'in' && w.daysLeft === 3, { sets: w.sets, status: w.status, left: w.daysLeft });
  ok('this week counts Monday on only (the 11-23 week is not in it)', w.workouts === 1 && w.lbs === 11 * 135 * 8, w);
  ok('far above usual reads above; none yet reads below', H.week(weeks.concat([sess('2026-12-02', [ex('ohp', Array.from({ length: 10 }, () => set(95, 8)))])]), '2026-12-03', C).status === 'above'
    && H.week(weeks.slice(0, 5), '2026-12-03', C).status === 'below');
  ok('under three past weeks: no usual week yet', H.week(weeks.slice(-2), '2026-12-03', C).range === null);
  ok('a week with no workout is left out of usual', H.week(weeks.slice(0, 2).concat(weeks.slice(-1)), '2026-12-03', C).range === null);

  const s = H.strength(log.concat([sess('2026-12-03', [ex('ohp', [set(105, 5)])])]), '2026-12-03', C);
  ok('lifts done twice join the total', s && s.lifts.length === 2, s);
  const bench = s.lifts.find((l) => l.exId === 'bb_bench'), ohp = s.lifts.find((l) => l.exId === 'ohp');
  ok('bench up 6 lb since a week ago (216 -> 222); ohp new this week adds no change', bench.change === 6 && ohp.change === 0, s.lifts);
  ok('the total adds the bests', s.total === bench.e1rm + ohp.e1rm && s.change === 6, s);
  ok('nothing done twice: no total', H.strength([sess('2026-12-01', [ex('ohp', [set(95, 8)])])], '2026-12-03', C) === null);

  const m = H.month(log, '2026-12-03', C);
  ok('this month and last, PRs per month', m.now.name === 'December 2026' && m.now.workouts === 1 && m.now.prs === 1 && m.last.name === 'November 2026' && m.last.workouts === 1 && m.last.prs === 0, m);
  ok('January compares with December of the year before', H.month([], '2027-01-05', C).last.name === 'December 2026');

  const k = H.marks(log);
  ok('milestones: workouts and lifetime pounds', k.workouts === 2 && k.lbs === 185 * 5 + 185 * 6 + 95 * 8, k);
  ok('the first workout is a passed mark; the next is the nearest', k.passed.some((p) => p.kind === 'workouts' && p.value === 1) && k.next && k.next.pct >= 0 && k.next.pct < 100, k);
  const many = Array.from({ length: 10 }, (_, i) => sess('2026-10-' + String(i + 10), [ex('bb_bench', [set(1000, 10)])]));
  const k2 = H.marks(many);
  const nine = Array.from({ length: 9 }, (_, i) => sess('2026-10-0' + (i + 1), [ex('ohp', [set(10, 5)])]));
  const k3 = H.marks(nine);
  ok('the next mark is the nearer one (9 of 10 workouts, not 450 of 10,000 lb)', k3.next && k3.next.kind === 'workouts' && k3.next.value === 10 && k3.next.pct === 90, k3.next);
  ok('100,000 lb and 10 workouts passed', k2.passed.some((p) => p.kind === 'lbs' && p.value === 100000) && k2.passed.some((p) => p.kind === 'workouts' && p.value === 10), k2.passed);
}

console.log('\n5. The coach: preview() is what Start opens');
{
  const h = makeHarness({ storage: { nbd_ds_coach: { setupDone: true } }, today: '2026-12-03' });
  const ui = h.sandbox.window.NBDCoachUI;
  ok('NBDCoachUI.preview is exported', typeof ui.preview === 'function');
  const p1 = ui.preview(), p2 = ui.preview();
  ok('the preview is a session with lifts', p1 && Array.isArray(p1.exercises) && p1.exercises.length > 0, p1 && p1.exercises);
  ok('two previews agree (one seed)', JSON.stringify(p1.exercises.map((x) => x.exId)) === JSON.stringify(p2.exercises.map((x) => x.exId)));
  ok('a preview stores nothing', !h.store.nbd_ds_coach_live);
  h.click('start');
  const live = h.live();
  ok('Start opens exactly the previewed lifts', live && JSON.stringify(live.exercises.map((x) => x.exId)) === JSON.stringify(p1.exercises.map((x) => x.exId)),
    { live: live && live.exercises.map((x) => x.exId), preview: p1.exercises.map((x) => x.exId) });
  ok('while the workout runs there is no preview', ui.preview() === null);
}

console.log('\n6. The page');
{
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const wk = read('docs/pro/workout/index.html'), ds = read('docs/pro/daily-success/index.html');
  ok('the home section sits under the coach card', wk.indexOf('id="waHome"') > wk.indexOf('id="wcCard"') && wk.indexOf('id="waHome"') < wk.indexOf('class="wa-export"'));
  const at = (s) => wk.indexOf(s);
  ok('logic, then the cards, both after the coach', at('workout-home-logic.js') > at('workout-coach.js?') && at('workout-home.js?') > at('workout-home-logic.js'));
  const v = (html) => (html.match(/workout-coach\.js\?v=(\d+)/) || [])[1];
  ok('the coach version is the same on both pages', v(wk) && v(wk) === v(ds), [v(wk), v(ds)]);
  ok('Daily Success does not load the home cards (they are the Workout app\'s)', !/workout-home/.test(ds));
  const ui = read('docs/pro/workout/js/workout-home.js');
  ok('no inline style attribute is written (the CSP blocks them): bar widths go through data-*', !/style=/.test(ui.replace(/e\.style\./g, '')));
  ok('every card has a drawer', H.CARDS.every((c) => new RegExp('\\b' + c.id + ': ' + c.id + 'Card\\b').test(ui) || new RegExp('\\b' + c.id + ': \\w+Card\\b').test(ui)));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);
