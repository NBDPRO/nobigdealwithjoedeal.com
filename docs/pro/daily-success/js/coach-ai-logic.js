/**
 * coach-ai-logic.js — what the Workout Coach sends to ask for an AI read, and how it words a "no" (coach-9, 2026-12-02).
 * Pure: no DOM, no network, no clock, no storage. Exposed as window.NBDCoachAI and module.exports (tests).
 *
 * The AI read (the workoutCoachRead callable, functions/workout-coach-read.js) sees COUNTS only: workouts, streak, up to six lifts
 * (name, workouts, best and latest estimated max in whole pounds, workouts flat) and hard sets per muscle group. Never a note, a
 * date, a body weight or a photo. The server checks every number in the answer against these, so what is sent here is the whole
 * truth the coach may quote.
 *
 *   factsFrom(sessions, todayYmd, deps, opts) -> the payload, or null when there is nothing counted to send
 *   ready(facts)                              -> true at 3+ finished lifting workouts in the last 12 weeks
 *   whyNot(reason, err)                       -> the line shown when no read came back
 */
(function (root) {
  'use strict';

  const MIN_WORKOUTS = 3;
  const MAX_LIFTS = 6;
  const whole = (v) => { const n = Math.round(Number(v)); return isFinite(n) && n >= 0 ? n : null; };
  const ymdMs = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };

  /** Whole days from the newest finished lifting workout to today, or null when there is none (a future date reads as 0). */
  function idleDays(sessions, todayYmd) {
    const t = ymdMs(todayYmd);
    let newest = NaN;
    for (const s of sessions || []) {
      if (!s || s.deleted || !s.finishedAt || s.split === 'cardio') continue;
      const d = ymdMs(s.date);
      if (isFinite(d) && !(d <= newest)) newest = d;
    }
    return isFinite(t) && isFinite(newest) ? Math.max(0, Math.round((t - newest) / 86400000)) : null;
  }

  /**
   * deps = { C: NBDCoach, P: NBDCoachProgress, Z: NBDCoachViz }; opts = { goal }. Any dependency missing -> null.
   * A helper that throws on odd stored data costs that one fact (a lift's flat count), never the whole ask.
   */
  function factsFrom(sessions, todayYmd, deps, opts) {
    const d = deps || {};
    if (!d.C || !d.P || !d.Z || !Array.isArray(sessions)) return null;
    const goal = whole(opts && opts.goal) || 2;
    const c = d.Z.consistency(sessions, todayYmd, { weeks: 12, goal });
    if (!c || !c.total) return null;
    const lifts = [];
    for (const b of d.P.board(sessions, d.C).slice(0, MAX_LIFTS)) {
      const pts = d.P.series(b.exId, sessions, d.C);
      let flat = 0;
      try { const st = d.C.stallFor(b.exId, sessions); flat = st ? whole(st.run) || 0 : 0; } catch (_) { flat = 0; }
      lifts.push({ name: String(b.name || ''), sessions: whole(b.count) || 0, best: b.best ? whole(b.best.e1rm) : null, latest: pts.length ? whole(pts[pts.length - 1].e1rm) : null, flat });
    }
    let muscles = [];
    try {
      muscles = d.C.volumeMap(sessions, todayYmd, {}).rows.map((r) => ({ id: r.muscle, now: whole(r.now) || 0, prev: whole(r.prev) || 0 }));
    } catch (_) { muscles = []; }
    return { workouts: c.total, thisWeek: c.thisWeek, goal: c.goal, streak: c.streak, idle: idleDays(sessions, todayYmd), lifts, muscles };
  }

  const ready = (facts) => !!facts && facts.workouts >= MIN_WORKOUTS;

  /** Why there is no read, in the coach's own plain words. `reason` is the callable's; `err` is a thrown error (offline, signed out). */
  function whyNot(reason, err) {
    if (err) return /unauthenticated/i.test(String(err && (err.code || err.message))) ? 'Sign in to ask the coach.' : 'Could not reach the coach. Check your connection and try again.';
    switch (reason) {
      case 'unavailable': return 'The AI read is not available on this account. It needs a paid plan and a confirmed email.';
      case 'cap': return 'You have used today\'s reads. Try again tomorrow.';
      case 'checked': return 'The coach\'s answer used a number that is not in your log, so it was not shown. Try again.';
      case 'no-facts': return 'Log a few more workouts, then ask.';
      case 'model': return 'The coach could not answer just now. Try again in a minute.';
      default: return 'No read this time. Try again.';
    }
  }

  const api = { MIN_WORKOUTS, MAX_LIFTS, idleDays, factsFrom, ready, whyNot };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachAI = api;
})(typeof window !== 'undefined' ? window : null);
