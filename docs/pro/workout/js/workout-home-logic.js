/**
 * workout-home-logic.js - the cards on the Workout app's home page (/pro/workout), under the coach card (Joe, 2026-12-03: "really build
 * out this home page ... deeper and user involved outside of going directly into workout but not copying daily success").
 *
 * Everything here is read from the workouts already logged: nothing new is measured, nothing is stored. Daily Success keeps the
 * day streaks, XP and quests; these cards are about lifting, by session, by week, by month and for good.
 *
 *   CARDS                          the cards in their default order, with titles
 *   normLayout(raw)                -> { order, hidden }  every card once, in Joe's order; unknown ids dropped, new cards added at the end
 *   move(layout, id, dir)          -> a new layout with the card one place up (-1) or down (+1)
 *   toggle(layout, id)             -> a new layout with the card hidden, or shown again
 *   plan(preview, sessions, today, C)   today's lifts (the session Start will build) and how rested each of their muscles is
 *   prWatch(preview, sessions, C)       today's lifts where one or two reps over the target beats the best estimated 1RM
 *   lastSession(sessions, C)            the last lifting workout: sets, pounds, minutes and the PRs it set
 *   recentPRs(sessions, today, C, days) every new best estimated 1RM in the last `days` days, newest first
 *   week(sessions, today, C)            this week (Monday on) against his own usual week, from up to 8 weeks before it
 *   strength(sessions, today, C)        his strength total (the best estimated 1RMs of his five most-done lifts) and what moved in 7 days
 *   month(sessions, today, C)           this month so far and last month: workouts, hard sets, pounds, PRs
 *   marks(sessions, C)                  lifetime workouts and pounds, the marks passed and the next one
 *
 * Rules it keeps (the same as the Progress screen, coach-progress-logic.js):
 *   - a lifting workout is a finished, undeleted one that is not cardio; a working set is not a warm-up, not unticked, and has reps
 *   - the estimated 1RM is NBDCoach.e1rm (Epley), for sets of up to NBDCoach.HIGH_REP reps and not drop sets
 *   - a PR is a best that beats an earlier best of the same lift: the first time a lift is done sets no PR
 *   - pounds lifted = weight x reps of the working sets (a bodyweight or timed set adds no pounds)
 *   - "rested" is an estimate from the dates in the log and says so; it never blocks a workout
 * Pure: no DOM, no storage, no clock (today comes in as YYYY-MM-DD). Inputs are never mutated. window.NBDWorkoutHome + module.exports.
 */
(function (root) {
  'use strict';

  const CARDS = [
    { id: 'plan', title: "Today's plan" },
    { id: 'prs', title: 'PR watch' },
    { id: 'last', title: 'Last workout' },
    { id: 'week', title: 'This week' },
    { id: 'strength', title: 'Strength total' },
    { id: 'month', title: 'Month' },
    { id: 'marks', title: 'Milestones' },
  ];
  const IDS = CARDS.map((c) => c.id);
  const CARDIO = 'cardio';
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

  // ── layout ──────────────────────────────────────────────────────────────
  function normLayout(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const order = [];
    (Array.isArray(r.order) ? r.order : []).forEach((id) => { if (IDS.includes(id) && !order.includes(id)) order.push(id); });
    IDS.forEach((id) => { if (!order.includes(id)) order.push(id); });
    const hidden = (Array.isArray(r.hidden) ? r.hidden : []).filter((id, i, a) => IDS.includes(id) && a.indexOf(id) === i);
    return { order, hidden };
  }
  function move(layout, id, dir) {
    const l = normLayout(layout);
    const i = l.order.indexOf(id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= l.order.length) return l;
    const order = l.order.slice();
    order[i] = order[j]; order[j] = id;
    return { order, hidden: l.hidden.slice() };
  }
  function toggle(layout, id) {
    const l = normLayout(layout);
    if (!IDS.includes(id)) return l;
    const hidden = l.hidden.includes(id) ? l.hidden.filter((h) => h !== id) : l.hidden.concat(id);
    return { order: l.order.slice(), hidden };
  }

  // ── dates ───────────────────────────────────────────────────────────────
  const parse = (ymd) => { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(y, m - 1, d); };
  const fmt = (t) => t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  const addDays = (ymd, n) => { const t = parse(ymd); t.setDate(t.getDate() + n); return fmt(t); };
  const ageDays = (ymd, today) => Math.round((parse(today) - parse(ymd)) / 86400000);
  const monday = (ymd) => { const t = parse(ymd); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); return fmt(t); };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // ── the log ─────────────────────────────────────────────────────────────
  const oldestFirst = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : num(a.finishedAt) - num(b.finishedAt));
  const lifting = (sessions) => (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && !s.deleted && s.finishedAt && s.split !== CARDIO && /^\d{4}-\d{2}-\d{2}$/.test(String(s.date))).sort(oldestFirst);
  const working = (ex) => ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && num(s.reps) > 0);
  const nameOf = (C, ex) => (ex && ex.name) || (((C && C.BY_ID) || {})[ex && ex.exId] || {}).name || String((ex && ex.exId) || 'Lift');
  const muscleOf = (C, exId) => (((C && C.BY_ID) || {})[exId] || {}).muscle || '';
  const capOf = (C) => (C && C.HIGH_REP) || 12;
  // A set's estimated 1RM under the Progress rules, or 0 when it does not count.
  function setE1rm(C, st) {
    if (!st || st.kind === 'drop' || Math.round(num(st.reps)) > capOf(C)) return 0;
    return C.e1rm(st.weight, st.reps);
  }
  function sessionStats(s) {
    let sets = 0, lbs = 0;
    for (const ex of s.exercises || []) for (const st of working(ex)) { sets++; lbs += num(st.weight) * Math.round(num(st.reps)); }
    return { sets, lbs: Math.round(lbs) };
  }
  // Walk the log oldest first and note every PR: [{ id, date, exId, name, e1rm, prev, weight, reps }].
  function prLog(sessions, C) {
    const best = Object.create(null), out = [];
    for (const s of lifting(sessions)) {
      for (const ex of s.exercises || []) {
        if (!ex || !ex.exId) continue;
        let top = null;
        for (const st of working(ex)) { const v = setE1rm(C, st); if (v > 0 && (!top || v > top.v)) top = { v, weight: num(st.weight), reps: Math.round(num(st.reps)) }; }
        if (!top) continue;
        const prev = best[ex.exId] || 0;
        if (prev > 0 && top.v > prev) out.push({ id: s.id, date: s.date, exId: ex.exId, name: nameOf(C, ex), e1rm: top.v, prev, weight: top.weight, reps: top.reps });
        if (top.v > prev) best[ex.exId] = top.v;
      }
    }
    return out;
  }
  function bestOf(exId, list, C) {
    let b = 0;
    for (const s of list) for (const ex of s.exercises || []) if (ex && ex.exId === exId) for (const st of working(ex)) b = Math.max(b, setE1rm(C, st));
    return b;
  }

  // ── today's plan ────────────────────────────────────────────────────────
  // preview = the session NBDCoachUI.preview() built (the one Start will open), or null when a workout is running.
  function plan(preview, sessions, today, C) {
    if (!preview || !Array.isArray(preview.exercises)) return null;
    const lifts = preview.exercises.filter((x) => x && x.exId).map((x) => {
      const work = (x.sets || []).filter((s) => s && !s.warm);
      const t = x.target || {};
      const w = num(t.weight) || num((work[0] || {}).weight);
      const r = Math.round(num(t.reps)) || Math.round(num((work[0] || {}).reps)) || Math.round(num((x.repRange || [])[0]));
      return { exId: x.exId, name: nameOf(C, x), sets: work.length, weight: w > 0 ? w : null, reps: r > 0 ? r : null, muscle: muscleOf(C, x.exId) };
    });
    const muscles = [];
    lifts.forEach((l) => { if (l.muscle && !muscles.includes(l.muscle)) muscles.push(l.muscle); });
    const log = lifting(sessions).slice().reverse();
    const rest = muscles.map((m) => {
      let days = null, sets = 0;
      for (const s of log) {
        const d = ageDays(s.date, today);
        if (!(d >= 0)) continue;
        const n = (s.exercises || []).reduce((a, ex) => a + (ex && muscleOf(C, ex.exId) === m ? C.hardSets(ex).length : 0), 0);
        if (n > 0) { days = d; sets = n; break; }
      }
      const state = days === null || days >= 3 ? 'fresh' : days === 2 ? 'mid' : 'recent';
      const text = days === null ? 'Not trained yet' : days === 0 ? sets + ' sets today' : days === 1 ? sets + ' sets yesterday'
        : days < 7 ? days + ' days rest' : 'Over a week rest';
      return { muscle: m, label: ((C && C.MUSCLE_LABELS) || {})[m] || m, state, days, sets, text };
    });
    return { label: String(preview.label || 'Workout'), lifts, rest };
  }

  // ── PR watch ────────────────────────────────────────────────────────────
  // For each of today's lifts with a target: the fewest reps at the target weight whose estimated 1RM beats his best. Shown when that
  // is at most two reps over the target (a real chance today), or when the target itself already beats it.
  function prWatch(preview, sessions, C) {
    if (!preview || !Array.isArray(preview.exercises)) return [];
    const log = lifting(sessions), out = [];
    for (const x of preview.exercises) {
      if (!x || !x.exId || !x.target) continue;
      const w = num(x.target.weight), r = Math.round(num(x.target.reps));
      if (!(w > 0) || !(r > 0)) continue;
      const best = bestOf(x.exId, log, C);
      if (!(best > 0)) continue;
      let need = null;
      for (let k = 1; k <= capOf(C); k++) if (C.e1rm(w, k) > best) { need = k; break; }
      if (need === null || need - r > 2) continue;
      out.push({ exId: x.exId, name: nameOf(C, x), weight: w, reps: need, target: r, extra: Math.max(0, need - r), best });
    }
    return out.sort((a, b) => a.extra - b.extra || b.best - a.best).slice(0, 3);
  }

  // ── last workout and recent PRs ─────────────────────────────────────────
  function lastSession(sessions, C) {
    const log = lifting(sessions);
    const s = log[log.length - 1];
    if (!s) return null;
    const st = sessionStats(s);
    const started = num(s.startedAt), ended = num(s.finishedAt);
    const min = started > 0 && ended > started && ended - started < 5 * 3600000 ? Math.round((ended - started) / 60000) : null;
    const prs = prLog(sessions, C).filter((p) => p.id === s.id && p.date === s.date).map((p) => p.name);
    return { id: s.id, date: s.date, split: s.split, label: String(s.label || ''), lifts: (s.exercises || []).filter((ex) => working(ex).length).length,
      sets: st.sets, lbs: st.lbs, minutes: min, prs };
  }
  function recentPRs(sessions, today, C, days) {
    const span = days || 30;
    return prLog(sessions, C).filter((p) => { const d = ageDays(p.date, today); return d >= 0 && d < span; }).reverse().slice(0, 5);
  }

  // ── this week against his own usual week ────────────────────────────────
  function weekTotals(log, from, to) {
    let sets = 0, lbs = 0, workouts = 0;
    for (const s of log) if (s.date >= from && s.date <= to) { const t = sessionStats(s); sets += t.sets; lbs += t.lbs; workouts++; }
    return { sets, lbs, workouts };
  }
  function week(sessions, today, C) {
    const log = lifting(sessions);
    const start = monday(today);
    const now = weekTotals(log, start, today);
    // The 8 whole weeks before this one; a week with no workout (away, ill) is left out of "usual" rather than dragging it down.
    const past = [];
    for (let i = 1; i <= 8; i++) { const a = addDays(start, -7 * i); const t = weekTotals(log, a, addDays(a, 6)); if (t.workouts) past.push(t.sets); }
    let range = null;
    if (past.length >= 3) {
      const s = past.slice().sort((a, b) => a - b);
      const trimmed = s.length >= 5 ? s.slice(1, -1) : s;
      range = { lo: trimmed[0], hi: trimmed[trimmed.length - 1], weeks: past.length };
    }
    const daysLeft = 6 - ageDays(start, today);
    let status = 'none';
    if (range) status = now.sets > range.hi ? 'above' : now.sets >= range.lo ? 'in' : 'below';
    // Sets per muscle are not repeated here: the coach card's body map right above shows them (last 7 days, against the 10-20 band).
    return { start, sets: now.sets, lbs: now.lbs, workouts: now.workouts, range, status, daysLeft };
  }

  // ── strength total ──────────────────────────────────────────────────────
  function strength(sessions, today, C) {
    const log = lifting(sessions);
    const counts = Object.create(null), names = Object.create(null);
    for (const s of log) for (const ex of s.exercises || []) {
      if (!ex || !ex.exId || !working(ex).some((st) => setE1rm(C, st) > 0)) continue;
      counts[ex.exId] = (counts[ex.exId] || 0) + 1; names[ex.exId] = nameOf(C, ex);
    }
    const top = Object.keys(counts).filter((id) => counts[id] >= 2).sort((a, b) => counts[b] - counts[a] || names[a].localeCompare(names[b])).slice(0, 5);
    if (!top.length) return null;
    const cut = addDays(today, -6);
    const before = log.filter((s) => s.date < cut);
    const lifts = top.map((id) => {
      const now = Math.round(bestOf(id, log, C)), then = Math.round(bestOf(id, before, C));
      return { exId: id, name: names[id], e1rm: now, change: then > 0 ? now - then : 0 };
    });
    const total = lifts.reduce((a, l) => a + l.e1rm, 0);
    const change = lifts.reduce((a, l) => a + l.change, 0);
    return { total, change, lifts, movers: lifts.filter((l) => l.change > 0).sort((a, b) => b.change - a.change) };
  }

  // ── the month ───────────────────────────────────────────────────────────
  function monthOf(log, prs, ym) {
    let workouts = 0, sets = 0, lbs = 0;
    for (const s of log) if (String(s.date).slice(0, 7) === ym) { const t = sessionStats(s); workouts++; sets += t.sets; lbs += t.lbs; }
    const [y, m] = ym.split('-').map(Number);
    return { ym, name: MONTHS[m - 1] + ' ' + y, workouts, sets, lbs, prs: prs.filter((p) => String(p.date).slice(0, 7) === ym).length };
  }
  function month(sessions, today, C) {
    const log = lifting(sessions), prs = prLog(sessions, C);
    const t = parse(today);
    const ym = String(today).slice(0, 7);
    const prev = fmt(new Date(t.getFullYear(), t.getMonth() - 1, 1)).slice(0, 7);
    return { now: monthOf(log, prs, ym), last: monthOf(log, prs, prev) };
  }

  // ── milestones ──────────────────────────────────────────────────────────
  const WORKOUT_MARKS = [1, 10, 25, 50, 100, 150, 200, 300, 500, 750, 1000];
  const LBS_MARKS = [10000, 50000, 100000, 250000, 500000, 1000000, 2500000, 5000000, 10000000];
  function marks(sessions) {
    const log = lifting(sessions);
    const workouts = log.length;
    const lbs = log.reduce((a, s) => a + sessionStats(s).lbs, 0);
    const passed = [];
    const lastW = WORKOUT_MARKS.filter((m) => workouts >= m).pop();
    const lastL = LBS_MARKS.filter((m) => lbs >= m).pop();
    if (lastW) passed.push({ kind: 'workouts', value: lastW });
    if (lastL) passed.push({ kind: 'lbs', value: lastL });
    const nextW = WORKOUT_MARKS.find((m) => workouts < m), nextL = LBS_MARKS.find((m) => lbs < m);
    const cands = [];
    if (nextW) cands.push({ kind: 'workouts', value: nextW, have: workouts, pct: workouts / nextW });
    if (nextL) cands.push({ kind: 'lbs', value: nextL, have: lbs, pct: lbs / nextL });
    const next = cands.sort((a, b) => b.pct - a.pct)[0] || null;
    if (next) next.pct = Math.min(99, Math.floor(next.pct * 100));
    return { workouts, lbs, passed, next };
  }

  const api = { CARDS, normLayout, move, toggle, plan, prWatch, lastSession, recentPRs, week, strength, month, marks, WORKOUT_MARKS, LBS_MARKS,
    _internal: { monday, addDays, prLog, sessionStats } };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWorkoutHome = api;
})(typeof window !== 'undefined' ? window : null);
