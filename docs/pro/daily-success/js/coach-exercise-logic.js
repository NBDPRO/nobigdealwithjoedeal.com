/**
 * coach-exercise-logic.js - the numbers on a lift's own page (Workout Coach overhaul, batch 6: coach-15, 2026-12-03).
 *
 * Joe asked for every exercise to feel complete. Each lift now has a page: its photos, how-to and muscles (the media the coach
 * already has, or his own for his own lifts), and everything he has done with it. This file is that "everything", worked out
 * from the saved workouts. The coach (window.NBDCoach) comes in as C.
 *
 *   facts(exId, sessions, C)       -> { count, sets, first, last, best, heaviest, mostReps, longestHold, bestVolume, recent }
 *                                     count = workouts it was done in; sets = working sets logged; first / last = dates;
 *                                     best = the top estimated 1RM { e1rm, weight, reps, date } (sets of up to C.HIGH_REP reps,
 *                                     no drop sets: the same sets the Progress curve and the PR badges use);
 *                                     heaviest { weight, reps, date }; mostReps { reps, weight, date }; longestHold { secs, date };
 *                                     bestVolume { lbs, date } (one workout's weight x reps); recent = the last 8 workouts
 *                                     [{ date, sets: ['185x5', ...] }]. Anything never done is null; a lift never done is
 *                                     { count: 0, ... } with every best null.
 *   alternatives(exId, C, o)       -> up to o.limit (6) other lifts for the same movement [{ id, name, equip, done }]: his
 *                                     equipment only (o.equip), never one he avoids (o.avoid); ones he has done first (o.doneIds).
 *   notes(map, exId, n)            -> his notes on it, newest first [{ dk, text }] (nbd_ds_coach_notes), n (3) at most
 *
 * Rules: warm-ups, unticked sets and deleted workouts never count; a timed set counts by its seconds. Pure: no DOM, no storage,
 * no clock. Exposed as window.NBDCoachExercise and module.exports (tests).
 */
(function (root) {
  'use strict';

  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const work = (ex) => ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && (num(s.reps) > 0 || num(s.hold) > 0));

  function facts(exId, sessions, C) {
    const out = { count: 0, sets: 0, first: '', last: '', best: null, heaviest: null, mostReps: null, longestHold: null, bestVolume: null, recent: [] };
    if (!C || typeof C.historyOf !== 'function') return out;
    const hist = C.historyOf(exId, sessions);   // newest first, deleted workouts left out
    const cap = C.HIGH_REP || 12;
    out.count = hist.length;
    if (!hist.length) return out;
    out.last = hist[0].date; out.first = hist[hist.length - 1].date;
    // oldest first, so a tie keeps the first time he did it
    hist.slice().reverse().forEach((h) => {
      let lbs = 0;
      work(h.ex).forEach((st) => {
        out.sets++;
        const w = num(st.weight), r = Math.round(num(st.reps)), hold = Math.round(num(st.hold));
        if (hold > 0) { if (!out.longestHold || hold > out.longestHold.secs) out.longestHold = { secs: hold, date: h.date }; return; }
        lbs += w * r;
        if (w > 0 && (!out.heaviest || w > out.heaviest.weight || (w === out.heaviest.weight && r > out.heaviest.reps))) out.heaviest = { weight: w, reps: r, date: h.date };
        if (r > 0 && (!out.mostReps || r > out.mostReps.reps || (r === out.mostReps.reps && w > out.mostReps.weight))) out.mostReps = { reps: r, weight: w, date: h.date };
        if (st.kind !== 'drop' && r <= cap) {
          const v = C.e1rm(w, r);
          if (v > 0 && (!out.best || v > out.best.e1rm)) out.best = { e1rm: v, weight: w, reps: r, date: h.date };
        }
      });
      if (lbs > 0 && (!out.bestVolume || lbs > out.bestVolume.lbs)) out.bestVolume = { lbs: Math.round(lbs), date: h.date };
    });
    const text = typeof C.prevText === 'function' ? C.prevText : (p) => p.weight + 'x' + p.reps;
    out.recent = hist.slice(0, 8).map((h) => ({ date: h.date, sets: work(h.ex).map((st) => text({ weight: num(st.weight), reps: Math.round(num(st.reps)), hold: Math.round(num(st.hold)) })) }));
    return out;
  }

  function alternatives(exId, C, o) {
    const opts = o || {}, ex = C && C.BY_ID && C.BY_ID[exId];
    if (!ex) return [];
    const equip = Array.isArray(opts.equip) && opts.equip.length ? opts.equip : null;
    const done = opts.doneIds instanceof Set ? opts.doneIds : new Set(opts.doneIds || []);
    const avoided = (e) => typeof C.isAvoided === 'function' && C.isAvoided(e, opts.avoid || {});
    return C.EXERCISES
      .filter((e) => e.id !== ex.id && e.pattern === ex.pattern && (!equip || equip.indexOf(e.equip) > -1) && !avoided(e))
      .map((e, k) => ({ e, k, d: done.has(e.id) }))
      .sort((a, b) => (b.d - a.d) || ((b.e.equip === ex.equip) - (a.e.equip === ex.equip)) || a.k - b.k)
      .slice(0, opts.limit > 0 ? opts.limit : 6)
      .map((x) => ({ id: x.e.id, name: x.e.name, equip: x.e.equip, done: x.d }));
  }

  function notes(map, exId, n) {
    const m = map && typeof map === 'object' && map[exId] && typeof map[exId] === 'object' ? map[exId] : {};
    return Object.keys(m).filter((dk) => /^\d{4}-\d{2}-\d{2}$/.test(dk) && typeof m[dk] === 'string' && m[dk].trim())
      .sort().reverse().slice(0, n > 0 ? n : 3).map((dk) => ({ dk, text: m[dk].trim() }));
  }

  const api = { facts, alternatives, notes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachExercise = api;
})(typeof window !== 'undefined' ? window : null);
