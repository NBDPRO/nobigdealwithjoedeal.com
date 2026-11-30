/**
 * streaks-logic.js - the two Dashboard streaks, each defined once, from real data, with the rule in words (audit 2026-11-29, big upgrade 6).
 *
 * Before: "Workout Streak" counted day pages in a row whose habit grid had the MONDAY cell of row 1 ticked (nothing to do with logged
 * workouts), and "Win Streak" counted pages in a row, so a skipped day never broke it and it read 0 every morning until today's floors
 * were ticked.
 *
 * Workout streak: consecutive Monday-to-Sunday weeks with at least `goal` finished, undeleted Workout Coach sessions (nbd_ds_workouts;
 * goal = the coach's workouts-a-week target, or 1). The week in progress counts once it reaches the goal and never breaks the streak
 * before it is over. Same rule as the Stats tile's "Week streak" (stats-logic.js), so the two numbers always agree.
 * Win streak: consecutive calendar days on which a day page has at least `need` of the floors met, where need is the smallest count that
 * reaches 67% of the floors (the line the Dashboard always used: 2 of 3 is 0.667 and is not a win, 4 of 5 is). Workdays only, as the
 * review's floor streak (Joe, 2026-11-09, review-logic.js): a Sunday that is not a win (no page, or floors short) is skipped, neither a
 * break nor a count, and a Sunday that is a win still counts. Any other day with no page breaks it. Today counts once it is a win and
 * never breaks the streak before the day is over.
 *
 * Pure: no DOM, no storage. Exposed as window.NBDStreaks and module.exports (tests).
 */
(function (root) {
  'use strict';

  const WIN_PCT = 0.67;
  const isDk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const parse = (dk) => { const [y, m, d] = dk.split('-').map(Number); return new Date(y, m - 1, d); };
  const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (dk, n) => { const d = parse(dk); d.setDate(d.getDate() + n); return ymd(d); };
  const weekStart = (dk) => addDays(dk, -((parse(dk).getDay() + 6) % 7));
  const isSunday = (dk) => parse(dk).getDay() === 0;
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const goalOf = (goal) => (Number(goal) > 0 ? Math.max(1, Math.round(Number(goal))) : 1);   // 0.4 would round to 0, and an empty week would "hit" it

  /** The longest run of consecutive keys in a sorted list, where next(k) is the key after k. */
  function longest(keys, next) {
    let best = 0, run = 0, prev = null;
    for (const k of keys) { run = prev != null && next(prev) === k ? run + 1 : 1; if (run > best) best = run; prev = k; }
    return best;
  }

  /** -> { count, best, thisWeek, goal, rule } */
  function workoutStreak(sessions, todayYmd, goal) {
    const g = goalOf(goal);
    const perWeek = new Map();
    if (isDk(todayYmd)) {
      for (const s of sessions || []) {
        if (!s || s.deleted || !s.finishedAt || !isDk(s.date) || s.date > todayYmd) continue;
        const w = weekStart(s.date);
        perWeek.set(w, (perWeek.get(w) || 0) + 1);
      }
    }
    const cur = isDk(todayYmd) ? weekStart(todayYmd) : null;
    const thisWeek = cur ? perWeek.get(cur) || 0 : 0;
    let count = thisWeek >= g ? 1 : 0;
    if (cur) for (let w = addDays(cur, -7); (perWeek.get(w) || 0) >= g; w = addDays(w, -7)) count++;
    const hit = [...perWeek.keys()].filter((w) => perWeek.get(w) >= g).sort();
    const best = Math.max(count, longest(hit, (w) => addDays(w, 7)));
    const rule = 'Weeks in a row (Monday to Sunday) with at least ' + plural(g, 'finished workout', 'finished workouts') +
      ' in the coach. This week counts once it gets there and cannot break the streak before Sunday is over.';
    return { count, best, thisWeek, goal: g, rule };
  }

  /** The smallest number of floors that reaches the 67% line (0 when there are no floors). */
  function winNeed(total) {
    const n = Math.max(0, Math.round(Number(total) || 0));
    for (let m = 1; m <= n; m++) if (m / n >= WIN_PCT) return m;
    return 0;
  }

  /** Was this page's day a win? floorIds = the floors in force (app.js getFloors ids). */
  function pageWin(page, floorIds) {
    const ids = floorIds || [];
    if (!page || !ids.length) return false;
    const d = page.data || {};
    return ids.filter((id) => d['floormet-' + id] === '1').length / ids.length >= WIN_PCT;
  }

  /** -> { count, best, todayWin, need, total, rule } */
  function winStreak(pages, floorIds, todayYmd) {
    const ids = (floorIds || []).map(String);
    const wins = new Set();
    if (isDk(todayYmd)) for (const p of pages || []) if (p && isDk(p.dk) && p.dk <= todayYmd && pageWin(p, ids)) wins.add(p.dk);
    const todayWin = wins.has(todayYmd);
    // Sunday is not a required day: one that is not a win is stepped over, neither a break nor a count.
    const skip = (d) => !wins.has(d) && isSunday(d);
    let count = 0;
    if (isDk(todayYmd)) {
      for (let d = todayWin ? todayYmd : addDays(todayYmd, -1); wins.has(d) || skip(d); d = addDays(d, -1)) if (wins.has(d)) count++;
    }
    const nextDay = (d) => { const n = addDays(d, 1); return skip(n) ? addDays(n, 1) : n; };
    const best = Math.max(count, longest([...wins].sort(), nextDay));
    const need = winNeed(ids.length), total = ids.length;
    const rule = total
      ? 'Days in a row with at least ' + need + ' of your ' + plural(total, 'floor', 'floors') + ' met, Monday to Saturday. Sunday is a rest day: it counts when you get there and never breaks it. Any other day with no page breaks it; today counts once you get there and cannot break it before midnight.'
      : 'Set your daily floors (Customize) to start a win streak.';
    return { count, best, todayWin, need, total, rule };
  }

  const api = { workoutStreak, winStreak, winNeed, pageWin, WIN_PCT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDStreaks = api;
})(typeof window !== 'undefined' ? window : null);
