/**
 * coach-progress-logic.js - the Progress screen and the history filters of the Workout Coach (2026-11-29 audit, expansion 3).
 *
 * The Workout app opened at the gym showed a start button, the newest 60 workouts and a volume map; strength curves and bests
 * lived only in Daily Success, for the top 6 lifts. This is the math for a Progress screen over EVERY lift he has done and for
 * split / lift filters on the full history. Pure: no DOM, no storage, no clock. The coach comes in as `C` (window.NBDCoach).
 *
 *   liftsDone(sessions, C)        -> [{ exId, name, count, last }]  every lift with a logged working set, most-done first
 *   series(exId, sessions, C)     -> [{ date, id, e1rm, weight, reps }]  oldest first: each workout's best set by estimated 1RM
 *   board(sessions, C)            -> [{ exId, name, count, best, heaviest, mostReps }]  the all-time bests, most-done lift first
 *   filterRows(rows, f)           -> the history rows (NBDCoach.historyList) that match f: { split, exId } ('' = any)
 *   chart(points, w, h, pad)      -> { line, dots:[{ x, y }], min, max }  SVG coordinates (no inline style: the CSP allows none)
 *
 * Rules it keeps
 *   - The estimated 1RM is NBDCoach.e1rm (Epley), and only for sets of up to NBDCoach.HIGH_REP reps and not drop sets: the same
 *     sets detectPRs scores, so the line and the PR badges never disagree. A high-rep set (Joe's volume days) is never dropped
 *     from the history; it counts in "most reps" on the board and in the workout count.
 *   - Warm-ups, unticked sets and deleted workouts never count.
 *
 * Exposed as window.NBDCoachProgress and module.exports (tests).
 */
(function (root) {
  'use strict';

  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const working = (ex) => ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && num(s.reps) > 0);
  const oldestFirst = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : num(a.finishedAt) - num(b.finishedAt));
  const done = (sessions) => (sessions || []).filter((s) => s && !s.deleted && s.finishedAt).sort(oldestFirst);
  const nameOf = (C, exId, ex) => (ex && ex.name) || ((C.BY_ID || {})[exId] || {}).name || exId;

  function liftsDone(sessions, C) {
    const map = new Map();
    for (const s of done(sessions)) {
      for (const ex of s.exercises || []) {
        if (!ex || !ex.exId || !working(ex).length) continue;
        const m = map.get(ex.exId) || { exId: ex.exId, name: nameOf(C, ex.exId, ex), count: 0, last: '' };
        m.count++; m.last = s.date; m.name = nameOf(C, ex.exId, ex);
        map.set(ex.exId, m);
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0) || a.name.localeCompare(b.name));
  }

  function series(exId, sessions, C) {
    const cap = C.HIGH_REP || 12, out = [];
    for (const s of done(sessions)) {
      let best = null;
      for (const ex of s.exercises || []) {
        if (!ex || ex.exId !== exId) continue;
        for (const st of working(ex)) {
          if (st.kind === 'drop' || Math.round(num(st.reps)) > cap) continue;
          const v = C.e1rm(st.weight, st.reps);
          if (v > 0 && (!best || v > best.e1rm)) best = { date: s.date, id: s.id, e1rm: v, weight: num(st.weight), reps: Math.round(num(st.reps)) };
        }
      }
      if (best) out.push(best);
    }
    return out;
  }

  function board(sessions, C) {
    const cap = C.HIGH_REP || 12;
    return liftsDone(sessions, C).map((l) => {
      let best = null, heaviest = null, mostReps = null;
      for (const s of done(sessions)) {
        for (const ex of s.exercises || []) {
          if (!ex || ex.exId !== l.exId) continue;
          for (const st of working(ex)) {
            const w = num(st.weight), r = Math.round(num(st.reps));
            if (st.kind !== 'drop' && r <= cap) { const v = C.e1rm(w, r); if (v > 0 && (!best || v > best.e1rm)) best = { e1rm: v, weight: w, reps: r, date: s.date }; }
            if (w > 0 && (!heaviest || w > heaviest.weight || (w === heaviest.weight && r > heaviest.reps))) heaviest = { weight: w, reps: r, date: s.date };
            if (!mostReps || r > mostReps.reps || (r === mostReps.reps && w > mostReps.weight)) mostReps = { reps: r, weight: w, date: s.date };
          }
        }
      }
      return { exId: l.exId, name: l.name, count: l.count, best, heaviest, mostReps };
    });
  }

  function filterRows(rows, f) {
    const split = (f && f.split) || '', exId = (f && f.exId) || '';
    return (rows || []).filter((h) => h && (!split || h.split === split) && (!exId || (h.exercises || []).some((e) => e.exId === exId)));
  }

  /** Points (series()) into an SVG box w x h with `pad` inside the edges. One point sits in the middle; a flat line in the middle too. */
  function chart(points, w, h, pad) {
    const p = Math.max(0, num(pad)), list = points || [];
    if (!list.length) return { line: '', dots: [], min: 0, max: 0 };
    const vals = list.map((x) => num(x.e1rm)), min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    const span = max - min, n = list.length;
    const r1 = (v) => Math.round(v * 10) / 10;
    const dots = list.map((x, i) => ({
      x: r1(n === 1 ? w / 2 : p + (w - 2 * p) * i / (n - 1)),
      y: r1(span ? h - p - (h - 2 * p) * (num(x.e1rm) - min) / span : h / 2),
    }));
    return { line: dots.map((d) => d.x + ',' + d.y).join(' '), dots, min, max };
  }

  const api = { liftsDone, series, board, filterRows, chart };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachProgress = api;
})(typeof window !== 'undefined' ? window : null);
