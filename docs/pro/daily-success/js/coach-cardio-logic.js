/**
 * coach-cardio-logic.js - training the Workout Coach could not see (coach-4, audit 2026-11-29 expansion 9).
 *
 * 1. CARDIO AND TIMED WORK. A run, a bike ride or a plank could not be logged, so the weekly workout count, the heatmap, the
 *    streak and the Sunday review undercounted. cardioSession() turns one entry ("Run, 30 min, 3.1 mi") into a finished workout
 *    in the coach's own session shape, stored in nbd_ds_workouts and synced like any other. Everything that counts finished
 *    workouts (weekly-targets-logic countWorkouts, heatmap-logic, streaks-logic, review) counts it with no change there.
 *    Its one set has reps 0, so NBDCoach.workingSets() drops it: it never touches a lift's targets, PRs, volume, the volume
 *    map or the variety score. split is 'cardio' (not a rotation day), so the rotation's next day is unchanged too.
 * 2. BODYWEIGHT LIFTS. NBDCoach.volume() scores a pull-up at 0 lb (weight x reps, and the weight box is blank). bodyVolume()
 *    scores the bodyweight lifts at body weight (plus any added weight) when a weigh-in is known, and says so; when none is
 *    known it leaves the total as the coach counts it and says that instead. Only the "lb moved" lines use it: targets, PRs
 *    and the volume-vs-last-time comparison keep reading NBDCoach.volume(), so nothing that compares two workouts shifts.
 *    High-rep sets count as they are (never capped).
 *
 * Pure: no DOM, no storage, no clock (now / today are passed in). The coach comes in as o.coach (tests) or window.NBDCoach.
 *
 * THE SESSION IT MAKES (nbd_ds_workouts; users/{uid}/ds_workouts)
 *   { id, date:'YYYY-MM-DD', split:'cardio', startedAt, finishedAt, mt,
 *     exercises:[{ exId:'cardio_run', name:'Run', slot:-1, repRange:[0,0], cardio:true,
 *                  sets:[{ reps:0, weight:'', rpe:'', done:true, sec, dist?, unit?:'mi'|'km' }] }], notes? }
 *   startedAt = finishedAt - the length, so the history's minutes are the time he gave. No inLog field: it is never copied into a
 *   day page's Exercise Log (that table holds lifts).
 *
 * API (window.NBDCoachCardio / module.exports)
 *   SPLIT 'cardio', LABEL 'Cardio', KINDS [{ id, name, dist, hold? }], LIMITS
 *   normEntry({ kind, min, sec, dist, unit, note }) -> { ok, error, kind, name, sec, dist ('' = none), unit, note }
 *   cardioSession(entry, { id, date, now })        -> session | null (entry not ok, no id / date / now)
 *   isCardio(session)                               -> true for a session made here
 *   cardioLine(session)                             -> 'Run · 30 min · 3.1 mi' | 'Plank · 1:30' | ''  PLAIN TEXT
 *   cardioWeek(sessions, from, to)                  -> { count, sec }   finished, undeleted cardio between two days
 *   bodyWeightOn(series, dk, maxDays)               -> { lbs, dk } | null   the latest weigh-in on or before dk, at most maxDays
 *                                                      (default 30) old. series = [{ dk, lbs }] (NBDTrackerHistory.weightSeries)
 *   bodyVolume(session, bw, o)                      -> { sets, lbs, bwSets, bw }   bw = { lbs, dk } | null. lbs adds body weight
 *                                                      to each bodyweight-lift set when bw is known; bwSets = how many sets were
 *                                                      bodyweight sets (0 = nothing to say)
 *   bodyNote(v)                                     -> '' | 'Pull-ups and other bodyweight lifts counted at 182 lb (weigh-in Nov 28).'
 *                                                      | '...not in the lb total: no weigh-in in the last 30 days.'  PLAIN TEXT
 */
(function (root) {
  'use strict';

  const coachOf = (o) => (o && o.coach) || (root && root.NBDCoach) || null;
  const SPLIT = 'cardio', LABEL = 'Cardio';
  const KINDS = [
    { id: 'run', name: 'Run', dist: true },
    { id: 'walk', name: 'Walk', dist: true },
    { id: 'bike', name: 'Bike', dist: true },
    { id: 'row', name: 'Row', dist: true },
    { id: 'swim', name: 'Swim', dist: true },
    { id: 'stairs', name: 'Stair climber', dist: false },
    { id: 'intervals', name: 'Intervals', dist: false },
    { id: 'plank', name: 'Plank', dist: false, hold: true },
    { id: 'other', name: 'Other cardio', dist: true },
  ];
  const BY_KIND = {};
  KINDS.forEach((k) => { BY_KIND[k.id] = k; });
  const LIMITS = { sec: 10 * 3600, dist: 300, note: 280, bwDays: 30 };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const isDk = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const blank = (v) => v == null || String(v).trim() === '';
  const dkMs = (dk) => { const [y, m, d] = dk.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  const fmtDk = (dk) => MON[+dk.slice(5, 7) - 1] + ' ' + (+dk.slice(8, 10));
  const fmtDist = (d) => String(Math.round(d * 100) / 100);
  // NBDCoach's own working-set rule (workout-coach-logic.js workingSets, not exported): warm-ups and sets with no reps never count.
  const working = (ex) => ((ex && ex.sets) || []).filter((st) => st && !st.warm && st.done !== false && num(st.reps) > 0);

  // A length as text: '45 min', '1 h 30 min', and for a hold or anything under 10 minutes 'm:ss'.
  function lengthText(sec, hold) {
    const s = Math.round(sec);
    if (hold || s < 600) return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    const m = Math.round(s / 60);
    return m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '') : m + ' min';
  }

  function normEntry(e) {
    const x = e || {};
    const k = BY_KIND[x.kind];
    if (!k) return { ok: false, error: 'Pick what you did.' };
    // minutes and seconds boxes; either may be blank, neither may be negative or junk
    if ((!blank(x.min) && !(num(x.min) >= 0 && /^\s*\d+(\.\d+)?\s*$/.test(String(x.min)))) || (!blank(x.sec) && !(num(x.sec) >= 0 && /^\s*\d+\s*$/.test(String(x.sec))))) {
      return { ok: false, error: 'Type the time as whole numbers: minutes, and seconds if you like.' };
    }
    const sec = Math.round(num(x.min) * 60 + num(x.sec));
    if (!(sec > 0)) return { ok: false, error: 'How long was it? Type the minutes (or seconds for a plank).' };
    if (sec > LIMITS.sec) return { ok: false, error: 'That is longer than 10 hours. Check the minutes.' };
    let dist = '';
    if (!blank(x.dist)) {
      if (!k.dist) return { ok: false, error: k.name + ' takes a time only.' };
      const d = num(x.dist);
      if (!(d > 0) || !/^\s*\d*\.?\d+\s*$/.test(String(x.dist))) return { ok: false, error: 'Type the distance as a number, or leave it blank.' };
      if (d > LIMITS.dist) return { ok: false, error: 'That distance looks too long. Check it.' };
      dist = Math.round(d * 100) / 100;
    }
    const unit = x.unit === 'km' ? 'km' : 'mi';
    return { ok: true, error: '', kind: k.id, name: k.name, sec, dist, unit, note: clean(x.note, LIMITS.note) };
  }

  function cardioSession(entry, o) {
    const e = entry && entry.ok === true ? entry : normEntry(entry);
    const opt = o || {};
    if (!e.ok || !isDk(opt.date) || !(Number(opt.now) > 0) || blank(opt.id)) return null;
    const now = Number(opt.now);
    const set = { reps: 0, weight: '', rpe: '', done: true, sec: e.sec };
    if (e.dist !== '') { set.dist = e.dist; set.unit = e.unit; }
    const s = { id: String(opt.id), date: opt.date, split: SPLIT, startedAt: now - e.sec * 1000, finishedAt: now, mt: now,
      exercises: [{ exId: 'cardio_' + e.kind, name: e.name, slot: -1, repRange: [0, 0], cardio: true, sets: [set] }] };
    if (e.note) s.notes = e.note;
    return s;
  }

  const isCardio = (s) => !!(s && (s.split === SPLIT || ((s.exercises || []).length && s.exercises.every((x) => x && x.cardio))));

  function cardioLine(s) {
    if (!isCardio(s)) return '';
    return (s.exercises || []).map((x) => {
      const st = ((x && x.sets) || []).find((v) => v && num(v.sec) > 0);
      if (!st) return '';
      const k = BY_KIND[String(x.exId || '').replace(/^cardio_/, '')] || {};
      const bits = [clean(x.name, 60) || k.name || LABEL, lengthText(num(st.sec), k.hold)];
      if (num(st.dist) > 0) bits.push(fmtDist(num(st.dist)) + ' ' + (st.unit === 'km' ? 'km' : 'mi'));
      return bits.join(' · ');
    }).filter(Boolean).join(', ');
  }

  function cardioWeek(sessions, from, to) {
    let count = 0, sec = 0;
    for (const s of sessions || []) {
      if (!s || s.deleted || !s.finishedAt || !isCardio(s) || !isDk(s.date) || s.date < from || s.date > to) continue;
      count++;
      for (const x of s.exercises || []) for (const st of (x && x.sets) || []) sec += Math.max(0, num(st && st.sec));
    }
    return { count, sec };
  }

  function bodyWeightOn(series, dk, maxDays) {
    if (!isDk(dk)) return null;
    const limit = maxDays > 0 ? maxDays : LIMITS.bwDays;
    let best = null;
    for (const p of series || []) {
      if (!p || !isDk(p.dk) || p.dk > dk || !(p.lbs >= 60 && p.lbs <= 700)) continue;
      if ((dkMs(dk) - dkMs(p.dk)) / 86400000 > limit) continue;
      if (!best || p.dk > best.dk) best = { lbs: Math.round(p.lbs * 10) / 10, dk: p.dk };
    }
    return best;
  }

  function bodyVolume(session, bw, o) {
    const C = coachOf(o);
    const out = { sets: 0, lbs: 0, bwSets: 0, bw: bw && bw.lbs > 0 ? bw : null };
    if (!C) return out;
    for (const ex of (session && session.exercises) || []) {
      const isBw = (C.BY_ID[ex && ex.exId] || {}).equip === 'bodyweight';
      for (const st of working(ex)) {
        out.sets++;
        const w = num(st.weight), r = num(st.reps);
        if (!isBw) { out.lbs += w * r; continue; }
        out.bwSets++;
        // added weight on top of body weight (a weighted dip); a negative weight is help (an assisted machine)
        out.lbs += (out.bw ? Math.max(0, out.bw.lbs + w) : w) * r;
      }
    }
    out.lbs = Math.round(out.lbs);
    return out;
  }

  function bodyNote(v) {
    if (!v || !v.bwSets) return '';
    if (v.bw) return 'Bodyweight lifts counted at ' + fmtDist(v.bw.lbs) + ' lb (weigh-in ' + fmtDk(v.bw.dk) + ').';
    return 'Bodyweight lifts are not in the lb total: no weigh-in in the last ' + LIMITS.bwDays + ' days.';
  }

  const api = { SPLIT, LABEL, KINDS, LIMITS, normEntry, cardioSession, isCardio, cardioLine, cardioWeek, bodyWeightOn, bodyVolume, bodyNote, lengthText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachCardio = api;
})(typeof window !== 'undefined' ? window : null);
