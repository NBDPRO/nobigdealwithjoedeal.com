/**
 * tests/ds-streaks-logic-2026-11-29.test.js
 *
 * The Dashboard's two streaks (docs/pro/daily-success/js/streaks-logic.js, audit 2026-11-29 big upgrade 6): the Workout Streak from
 * finished coach workouts (weeks that hit the weekly goal, the same count as the Stats tile's Week streak) and the Win Streak by calendar
 * day (67% of the floors, a missing workday breaks it, a Sunday short of it is skipped, today never breaks it early). Each "OLD RULE" check shows what the old Dashboard code
 * would have said on the same data, so the fix is visible. The card itself is checked in ds-dash-registry-2026-11-29.test.js.
 *
 * Run: node tests/ds-streaks-logic-2026-11-29.test.js
 */
'use strict';
const path = require('path');
const S = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'streaks-logic.js'));
const Stats = require(path.join(__dirname, '..', 'docs', 'pro', 'daily-success', 'js', 'stats-logic.js'));

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

const w = (date, extra) => Object.assign({ id: date, date, startedAt: 1000, finishedAt: 2000 }, extra || {});
const met = (ids) => Object.fromEntries(ids.map((id) => ['floormet-' + id, '1']));
const pg = (dk, ids, extra) => Object.assign({ id: dk, dk, suf: 1, data: met(ids || []) }, extra || {});
// The old Dashboard rules, as they were in app.js renderDash (page order, habit row 1 Monday cell, 67% per page).
function oldRules(pages, floorIds) {
  let runW = 0, runWin = 0;
  for (const p of pages) {
    const d = p.data || {};
    runW = d['habit-1-0'] === '1' ? runW + 1 : 0;
    runWin = (floorIds.filter((f) => d['floormet-' + f] === '1').length / floorIds.length) >= 0.67 ? runWin + 1 : 0;
  }
  return { runW, runWin };
}

// 2026-11-25 is a Wednesday; its week runs Mon 11-23 .. Sun 11-29.
const TODAY = '2026-11-25';

console.log('\n1. Workout streak: weeks that hit the weekly goal, from finished coach workouts');
{
  const one = S.workoutStreak([w('2026-11-24'), w('2026-11-17'), w('2026-11-10')], TODAY, 1);
  ok('three weeks in a row with a workout (goal 1) is 3', one.count === 3 && one.best === 3 && one.thisWeek === 1 && one.goal === 1, JSON.stringify(one));
  const notYet = S.workoutStreak([w('2026-11-17'), w('2026-11-10')], TODAY, 1);
  ok('this week has none yet: the run up to last week still stands (the week in progress cannot break it)', notYet.count === 2 && notYet.thisWeek === 0, JSON.stringify(notYet));
  const gap = S.workoutStreak([w('2026-11-24'), w('2026-11-10'), w('2026-11-03'), w('2026-10-27')], TODAY, 1);
  ok('a whole week with no workout breaks it; the longer run before is kept as the best', gap.count === 1 && gap.best === 3, JSON.stringify(gap));
  const goal3 = S.workoutStreak([w('2026-11-23'), w('2026-11-24'), w('2026-11-16'), w('2026-11-18'), w('2026-11-20'), w('2026-11-10')], TODAY, 3);
  ok('goal 3: last week had 3 (counts), the week before only 1 (breaks), this week 2 of 3 so far (pending)', goal3.count === 1 && goal3.thisWeek === 2 && goal3.goal === 3, JSON.stringify(goal3));
  const junk = S.workoutStreak([w('2026-11-24', { finishedAt: 0 }), w('2026-11-24', { deleted: true }), w('2026-11-30'), w('nope'), null], TODAY, 1);
  ok('unfinished, deleted, future-dated and malformed sessions do not count', junk.count === 0 && junk.best === 0, JSON.stringify(junk));
  ok('no goal, a zero or a fraction under 0.5 all mean 1 a week (an empty week can never "hit" a goal of 0)', [undefined, 0, 0.4, -2].every((g) => S.workoutStreak([w('2026-11-24')], TODAY, g).goal === 1));
  const fixtures = [[w('2026-11-24'), w('2026-11-17')], [w('2026-11-17'), w('2026-11-03')], [w('2026-11-23'), w('2026-11-24'), w('2026-11-16')], []];
  ok('always the same count as the Stats tile\'s Week streak (stats-logic.js), for goals 1-3', fixtures.every((f) => [1, 2, 3].every((g) => S.workoutStreak(f, TODAY, g).count === Stats.weekStreak(f, TODAY, g).count)));
  ok('the rule is written out, with the goal in it', /at least 3 finished workouts/.test(goal3.rule) && /at least 1 finished workout in/.test(one.rule) && /Monday to Sunday/.test(one.rule));
  // OLD RULE: three workouts logged in the coach, and no habit-grid tick: the old card said 0.
  ok('OLD RULE: the same three weeks of workouts read 0 on the old card (it counted a Monday habit tick, not workouts)', oldRules([pg('2026-11-24', [])], ['a']).runW === 0 && one.count === 3);
}

console.log('\n2. Win streak: calendar days with 67% of the floors met');
{
  const F3 = ['a', 'b', 'c'], F5 = ['a', 'b', 'c', 'd', 'e'];
  ok('the 67% line in floors: 1 of 1, 2 of 2, 3 of 3, 3 of 4, 4 of 5, 5 of 6 (2 of 3 is 0.667: not a win, as before)', S.winNeed(1) === 1 && S.winNeed(2) === 2 && S.winNeed(3) === 3 && S.winNeed(4) === 3 && S.winNeed(5) === 4 && S.winNeed(6) === 5 && S.winNeed(0) === 0);
  const run = S.winStreak([pg('2026-11-22', F3), pg('2026-11-23', F3), pg('2026-11-24', F3)], F3, TODAY);
  ok('three win days up to yesterday, nothing today yet: 3 (today cannot break it before midnight)', run.count === 3 && !run.todayWin, JSON.stringify(run));
  const withToday = S.winStreak([pg('2026-11-23', F3), pg('2026-11-24', F3), pg(TODAY, F3)], F3, TODAY);
  ok('today a win too: it counts at once', withToday.count === 3 && withToday.todayWin);
  const morning = [pg('2026-11-23', F3), pg('2026-11-24', F3), pg(TODAY, [])];
  ok('OLD RULE: this morning (today\'s page open, nothing ticked yet) the old card said 0; now it says 2', oldRules(morning, F3).runWin === 0 && S.winStreak(morning, F3, TODAY).count === 2);
  const skipped = [pg('2026-11-20', F3), pg('2026-11-21', F3), pg('2026-11-24', F3)];
  ok('a day with no page breaks it (Nov 22-23 missing): 1, best 2', S.winStreak(skipped, F3, TODAY).count === 1 && S.winStreak(skipped, F3, TODAY).best === 2);
  ok('OLD RULE: the old card counted pages, so the same skipped days read 3', oldRules(skipped, F3).runWin === 3);
  ok('4 of 5 floors is a win, 3 of 5 is not', S.winStreak([pg('2026-11-24', ['a', 'b', 'c', 'd'])], F5, TODAY).count === 1 && S.winStreak([pg('2026-11-24', ['a', 'b', 'c'])], F5, TODAY).count === 0);
  ok('a second page on the same day (suffix 2) that is a win makes the day a win', S.winStreak([pg('2026-11-24', []), pg('2026-11-24', F3, { suf: 2, id: 'x' })], F3, TODAY).count === 1);
  ok('ticks on floors that are no longer in force do not count', S.winStreak([pg('2026-11-24', ['old1', 'old2', 'old3'])], F3, TODAY).count === 0);
  ok('future-dated pages are ignored', S.winStreak([pg('2026-11-26', F3)], F3, TODAY).count === 0);
  ok('the rule says how many floors make a win', /at least 4 of your 5 floors/.test(S.winStreak([], F5, TODAY).rule) && /Any other day with no page breaks it/.test(run.rule) && /Sunday is a rest day/.test(run.rule));
  ok('no floors set: 0, and the rule says to set them', S.winStreak([pg('2026-11-24', [])], [], TODAY).count === 0 && /Set your daily floors/.test(S.winStreak([], [], TODAY).rule));
}

console.log('\n2b. Sunday is a rest day (Joe, 2026-11-09: floors count Mon-Sat, as the review\'s floor streak)');
{
  const F3 = ['a', 'b', 'c'];
  const days = (from, n) => Array.from({ length: n }, (_, i) => { const d = new Date(from + 'T12:00:00'); d.setDate(d.getDate() + i); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  // Mon 16 - Sat 21 Nov and Mon 23 - Sat 28 Nov, every floor met, no Sunday pages at all.
  const monSat = [...days('2026-11-16', 6), ...days('2026-11-23', 6)].map((dk) => pg(dk, F3));
  const mon30 = S.winStreak(monSat, F3, '2026-11-30');
  ok('a Mon-Sat worker across two weeks reads 12 on Monday 30 Nov morning, best 12 (the skipped Sundays neither break nor count)', mon30.count === 12 && mon30.best === 12 && !mon30.todayWin, JSON.stringify(mon30));
  ok('...and 12 on the Sunday before (29 Nov, no page yet): Sunday cannot break it', S.winStreak(monSat, F3, '2026-11-29').count === 12);
  ok('OLD RULE: the old card counted pages in a row, so it read 12 here too (the first version of this card read 0, best 6)', oldRules(monSat, F3).runWin === 12);
  const withSun = S.winStreak(monSat.concat([pg('2026-11-22', F3)]), F3, '2026-11-30');
  ok('a Sunday that is a win still counts: 13, best 13', withSun.count === 13 && withSun.best === 13, JSON.stringify(withSun));
  ok('a Sunday page with the floors short is skipped too: still 12', S.winStreak(monSat.concat([pg('2026-11-22', ['a'])]), F3, '2026-11-30').count === 12);
  const ms = S.winStreak(monSat.filter((p) => p.dk !== '2026-11-21'), F3, '2026-11-30');
  ok('a missed Saturday still breaks it: 6 (Mon 23 - Sat 28), best 6', ms.count === 6 && ms.best === 6, JSON.stringify(ms));
  ok('a Sunday win today counts at once', S.winStreak(monSat.concat([pg('2026-11-29', F3)]), F3, '2026-11-29').count === 13);
  ok('no wins at all on a Monday after an empty Sunday: 0, best 0', S.winStreak([], F3, '2026-11-30').count === 0 && S.winStreak([], F3, '2026-11-30').best === 0);
}

console.log('\n3. bad input never throws');
{
  let threw = false;
  try { S.workoutStreak(null, 'x', 'y'); S.winStreak(null, null, null); S.workoutStreak(undefined, undefined); S.winStreak([{}], ['a'], TODAY); } catch (_) { threw = true; }
  ok('null / missing / malformed arguments give zeros, not a crash', !threw && S.workoutStreak(null, 'x').count === 0 && S.winStreak(null, null, 'x').count === 0);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
