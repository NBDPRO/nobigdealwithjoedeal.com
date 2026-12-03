/**
 * coach-guide-logic.js - the order a workout's sets are done in, for the guided mode (Workout Coach overhaul, batch 7: coach-16,
 * 2026-12-03).
 *
 * Joe asked for the coach to be extremely interactive and to guide him live. "Guide me" turns the workout into one set at a time:
 * the set he is on now (big, with its weight and reps to fill in and one Done button), the rest after it, and what comes next. This
 * file is only the order and the moving about in it; the screen is workout-coach.js.
 *
 *   steps(exercises)          -> every set in the order it is done: [{ i, j, warm, n, of, tag }]
 *                                i = lift index, j = set index, n = its number (warm-ups counted on their own), of = how many of
 *                                that kind the lift has, tag = 'A2' / 'B1' inside a superset ('' otherwise). A lift on its own:
 *                                its sets top to bottom. A superset (x.pair on the first lift: the same rule as the coach's cards):
 *                                A's warm-ups, B's warm-ups, then A1 B1 A2 B2 ...
 *   current(exercises, at)    -> the index in steps() of the set he is on: `at` ({ i, j }, where he moved to) if it is still a set;
 *                                else the first set not done; -1 when every set is done
 *   nextOpen(exercises, k)    -> the index of the first set not done after step k (-1: none)
 *   move(exercises, at, dir)  -> { i, j } one set on (dir 1) or back (dir -1) from the set he is on, done or not; null at either end
 *   count(exercises)          -> { done, total } working sets (warm-ups are not work: the coach's own count)
 *
 * Pure: no DOM, no storage. Exposed as window.NBDCoachGuide and module.exports (tests).
 */
(function (root) {
  'use strict';

  const list = (exs) => (Array.isArray(exs) ? exs : []);
  const sets = (x) => (x && Array.isArray(x.sets) ? x.sets : []);
  // The coach's superset rule (workout-coach.js pairStarts): reading left to right a flagged lift starts a pair with the next one.
  function pairStarts(exs) {
    const out = [];
    for (let k = 0; k < exs.length - 1; k++) { if (exs[k] && exs[k].pair) { out.push(k); k++; } }
    return out;
  }
  function split(x, i) {
    const warm = [], work = [];
    sets(x).forEach((st, j) => (st && st.warm ? warm : work).push({ i, j }));
    return { warm, work };
  }

  function steps(exercises) {
    const exs = list(exercises), starts = pairStarts(exs), out = [];
    const add = (s, warm, n, of, tag) => out.push({ i: s.i, j: s.j, warm, n, of, tag });
    for (let i = 0; i < exs.length; i++) {
      if (starts.indexOf(i) > -1) {
        const a = split(exs[i], i), b = split(exs[i + 1], i + 1);
        a.warm.forEach((s, k) => add(s, true, k + 1, a.warm.length, ''));
        b.warm.forEach((s, k) => add(s, true, k + 1, b.warm.length, ''));
        for (let k = 0; k < Math.max(a.work.length, b.work.length); k++) {
          if (a.work[k]) add(a.work[k], false, k + 1, a.work.length, 'A' + (k + 1));
          if (b.work[k]) add(b.work[k], false, k + 1, b.work.length, 'B' + (k + 1));
        }
        i++;
        continue;
      }
      const s = split(exs[i], i);
      s.warm.forEach((x, k) => add(x, true, k + 1, s.warm.length, ''));
      s.work.forEach((x, k) => add(x, false, k + 1, s.work.length, ''));
    }
    return out;
  }

  const isDone = (exs, s) => !!(exs[s.i] && sets(exs[s.i])[s.j] && sets(exs[s.i])[s.j].done);

  function current(exercises, at) {
    const exs = list(exercises), st = steps(exs);
    if (at && typeof at === 'object') {
      const k = st.findIndex((s) => s.i === at.i && s.j === at.j);
      if (k > -1) return k;
    }
    return st.findIndex((s) => !isDone(exs, s));
  }

  function nextOpen(exercises, k) {
    const exs = list(exercises), st = steps(exs);
    for (let n = k + 1; n < st.length; n++) if (!isDone(exs, st[n])) return n;
    return -1;
  }

  function move(exercises, at, dir) {
    const exs = list(exercises), st = steps(exs);
    let k = current(exs, at);
    if (k < 0) k = st.length;          // every set done: back goes to the last one
    const n = k + (dir < 0 ? -1 : 1);
    return n >= 0 && n < st.length ? { i: st[n].i, j: st[n].j } : null;
  }

  function count(exercises) {
    let done = 0, total = 0;
    list(exercises).forEach((x) => sets(x).forEach((s) => { if (s && !s.warm) { total++; if (s.done) done++; } }));
    return { done, total };
  }

  const api = { steps, current, nextOpen, move, count };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachGuide = api;
})(typeof window !== 'undefined' ? window : null);
