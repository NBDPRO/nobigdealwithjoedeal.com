/**
 * coach-viz-logic.js - the Workout Coach's consistency map, streak and PR moments (coach-7, 2026-12-02).
 *
 *   consistency(sessions, todayYmd, o)  { weeks:[{ start, days:[{ date, sets, level, future }] }], streak, goal, thisWeek, total }
 *       The last o.weeks (12) weeks, Monday to Sunday, one cell a day shaded by hard sets that day (level 0-3).
 *       streak = weeks in a row with at least `goal` lifting workouts (o.goal, default 2), counted back from this week. A week
 *       still in progress never breaks it: it counts once it reaches the goal and is skipped until then.
 *   records(points)                     indexes of the strength curve's points (NBDCoachProgress.series) that set a new best
 *   areaPath(dots, h)                   the fill under the curve as SVG points (dots from NBDCoachProgress.chart)
 *   prMessage(lp, name)                 the one line said and shown when a set is a PR (lp = NBDCoach.livePR)
 *
 * Counts only finished, undeleted lifting workouts (cardio is its own split and is left out); warm-ups and unticked sets never count.
 * Pure: no DOM, no storage, no clock (today is passed in). Inputs are never mutated.
 */
(function (root) {
  'use strict';

  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const DAY = 86400000;
  const parse = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd)); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
  const fmt = (ms) => new Date(ms).toISOString().slice(0, 10);
  const mondayOf = (ms) => ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY;
  const lifting = (s) => s && !s.deleted && s.finishedAt && s.split !== 'cardio' && /^\d{4}-\d{2}-\d{2}$/.test(String(s.date));
  const hardSets = (s) => (s.exercises || []).reduce((n, x) => n + ((x && x.sets) || []).filter((st) => st && !st.warm && st.done !== false && num(st.reps) > 0).length, 0);
  const levelOf = (sets) => (sets <= 0 ? 0 : sets < 10 ? 1 : sets < 20 ? 2 : 3);

  function consistency(sessions, todayYmd, o) {
    const opt = o || {}, nWeeks = Math.max(1, Math.min(52, Math.round(num(opt.weeks)) || 12)), goal = Math.max(1, Math.round(num(opt.goal)) || 2);
    const t = parse(todayYmd);
    if (isNaN(t)) return { weeks: [], streak: 0, goal, thisWeek: 0, total: 0 };
    const bySets = Object.create(null), byCount = Object.create(null);
    (sessions || []).filter(lifting).forEach((s) => { bySets[s.date] = (bySets[s.date] || 0) + hardSets(s); byCount[s.date] = (byCount[s.date] || 0) + 1; });
    const thisMon = mondayOf(t);
    const weeks = [];
    let total = 0;
    for (let w = nWeeks - 1; w >= 0; w--) {
      const start = thisMon - w * 7 * DAY, days = [];
      for (let d = 0; d < 7; d++) {
        const date = fmt(start + d * DAY), sets = bySets[date] || 0;
        days.push({ date, sets, level: levelOf(sets), future: start + d * DAY > t });
        total += byCount[date] || 0;
      }
      weeks.push({ start: fmt(start), days });
    }
    const countWeek = (monMs) => { let c = 0; for (let d = 0; d < 7; d++) c += byCount[fmt(monMs + d * DAY)] || 0; return c; };
    const thisWeek = countWeek(thisMon);
    let streak = 0, from = thisWeek >= goal ? 0 : 1;
    for (let w = from; w < 520; w++) { if (countWeek(thisMon - w * 7 * DAY) >= goal) streak++; else break; }
    return { weeks, streak, goal, thisWeek, total };
  }

  function records(points) {
    const out = [];
    let best = 0;
    (points || []).forEach((p, i) => { const v = num(p && p.e1rm); if (v > best) { if (i > 0) out.push(i); best = v; } });
    return out;
  }

  function areaPath(dots, h) {
    if (!Array.isArray(dots) || dots.length < 2) return '';
    const first = dots[0], last = dots[dots.length - 1];
    return dots.map((d) => d.x + ',' + d.y).join(' ') + ' ' + last.x + ',' + h + ' ' + first.x + ',' + h;
  }

  const fw = (w) => String(Math.round(num(w) * 10) / 10);
  function prMessage(lp, name) {
    if (!lp) return '';
    const n = String(name || 'this lift');
    return lp.kind === 'reps'
      ? 'Rep PR on ' + n + ': ' + lp.reps + ' reps at ' + fw(lp.weight) + ' lb or more (was ' + lp.prev + ').'
      : 'New PR on ' + n + ': estimated 1RM ' + Math.round(lp.e1rm) + ' lb (was ' + Math.round(lp.prev) + ').';
  }

  const api = { consistency, records, areaPath, prMessage, levelOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachViz = api;
})(typeof window !== 'undefined' ? window : null);
