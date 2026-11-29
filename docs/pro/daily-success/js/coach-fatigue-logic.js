/**
 * coach-fatigue-logic.js - the whole-program fatigue check and the opt-in deload week (Workout Coach).
 *
 * The coach can already say ONE lift is stuck. This says when the week as a whole says back off, from four signals the coach
 * already computes (nothing new is measured here):
 *   1. stalls     lifts whose best has not improved in 3 sessions           NBDCoach.stallFor
 *   2. rpe        the same weight and reps feeling harder (RPE up 1+)       NBDCoach.historyOf + topRpe
 *   3. volume     muscle groups over the weekly band of hard sets           NBDCoach.volumeMap  (status 'over')
 *   4. readiness  rough-day check-ins in the last 7 days                    NBDCoach.readiness  (level 'low')
 * (A lift in signal 2 is usually in signal 1's list too: the same weight and reps three sessions running is also a stall. They
 * are still two readings of it, and one stuck lift alone fires neither rule 1 nor a suggestion.)
 * Each signal "fires" at its own threshold (RULES). Two or more firing -> suggestDeload. It ONLY suggests: nothing here changes
 * a weight, a set count or a stored value by itself. Joe chooses; applyDeload() is what his tap calls, undoDeload() takes it back.
 *
 * Pure: no DOM, no storage, no network, no clock (today is passed in). Inputs are never mutated. The coach comes in as o.coach
 * (tests) or from window.NBDCoach, so load this AFTER workout-coach-logic.js. No page loads this file yet.
 *
 * DATA IT READS (shapes as stored today: workout-coach.js finish() / settings(), workout-coach-logic.js)
 *   sessions     the nbd_ds_workouts array: [{ id, date:'YYYY-MM-DD', split, startedAt, finishedAt, mt, deleted?,
 *                exercises:[{ exId, name, slot, repRange:[lo,hi], deload?:true,
 *                             sets:[{ reps, weight (lb, '' = none), rpe ('' = none), done, warm?, kind? }] }] }]
 *                A session may also carry ready:{ sleep, sore, energy } (1-3 each) once a later batch keeps the check-in on it.
 *   readyByDay   the nbd_ds_coach_ready map: { 'YYYY-MM-DD': { sleep, sore, energy } }  (this device's check-ins, 30 days)
 *   live lifts   the logger's exercises: [{ exId, name, slot, repRange, target:{ weight, reps, note, stall? }, deload?, ready?,
 *                sets:[{ reps:'', weight, rpe:'', done:false, warm?, plan? }] }]
 *   deloadWeeks  THIS module's own record; the wiring batch stores it (suggested: settings.deloadWeeks inside nbd_ds_coach, which
 *                already syncs): [{ start:'YYYY-MM-DD', days:7, endedOn?:'YYYY-MM-DD' }], oldest first, the last is the current one.
 *
 * API (window.NBDCoachFatigue / module.exports). o always takes { coach }.
 *   RULES, POINTS, DELOAD                    the thresholds, the score weights and the deload-week rule, as data
 *   fatigueCheck(sessions, todayYmd, o)      o: { equip, avoid, plates, readyByDay, deloadWeeks, dismissedOn:'YYYY-MM-DD' }
 *     -> { suggestDeload: boolean,           true when fired >= need and nothing blocks it
 *          reasons: [string],                plain-language evidence, fired signals first. PLAIN TEXT: escape before using as HTML
 *          score: 0-100,                     15 per stalled lift (max 30) + 15 per harder lift (max 30) + 10 per muscle group over
 *                                            the band (max 20) + 10 per rough check-in (max 20)
 *          fired: 0-4, need: 2,
 *          blocked: null | 'deload' (a deload week is running) | 'cooldown' (one ended in the last 14 days)
 *                        | 'snoozed' (dismissedOn is in the last 7 days),
 *          signals: { stalls:{ fired, items:[{ exId, name, label, deloadWeight }] },
 *                     rpe:{ fired, items:[{ exId, name, weight, reps, trend:[rpe, rpe, rpe] }] },
 *                     volume:{ fired, items:[{ muscle, label, sets }], band:{ min, max } },
 *                     readiness:{ fired, checkins, low:['YYYY-MM-DD'] } } }
 *   deloadTarget(exId, target, sessions, o)  o: { plates }
 *     -> { weight, reps, from, note } | null   10% under the top working weight of the lift's last NON-deload session, rounded the
 *                                              way the coach's own per-lift deload rounds; null = nothing to lower (new lift, bodyweight)
 *   applyDeload(exercises, sessions, o)      o: { plates }   live lifts in, copies out
 *     -> { exercises, lowered, trimmed, changed }   untouched lifts only: weight -> deloadTarget, one working set off lifts with 3+,
 *                                              warm-ups re-made. A lift whose WEIGHT was lowered gets x.deload = true (the flag Finish
 *                                              already saves, so the stall count restarts); every changed lift gets
 *                                              x.deloadWeek = { lowered, trimmed, was:{ target, sets } } for undoDeload.
 *                                              lowered / trimmed = how many lifts; a logged or already-lowered lift is left alone
 *   undoDeload(exercises)                    -> exercises   puts untouched lifts back exactly; a lift with logged sets stays as done
 *   normDeloadWeeks(list)                    -> the cleaned record (junk dropped, at most 12 weeks)
 *   startDeload(weeks, todayYmd)             -> weeks with { start: today, days: 7 } added (unchanged while one is running)
 *   endDeload(weeks, todayYmd)               -> weeks with the running one ended today (unchanged when none is running)
 *   deloadStatus(weeks, todayYmd)            -> { active, start, lastDay, day, daysLeft, lastEnded }
 *                                              A week runs 7 calendar days from the day it was switched on and ENDS ON ITS OWN:
 *                                              on day 8 active is false and targets are the normal ones again.
 *   withoutDeloadWeeks(sessions, weeks)      -> sessions with the lifts done at deload weight inside a deload week left out, so the
 *                                              next target is built from the last full-weight session, not from the easy week
 *   targetAfterDeload(exId, repRange, sessions, o)   o: { plates, deloadWeeks }
 *     -> the coach's target ({ weight, reps, note, stall? }) built that way; the stall check still reads the whole history
 *
 * Example
 *   const F = NBDCoachFatigue, s = settings();
 *   const f = F.fatigueCheck(sessions(), today(), { equip: s.equip, avoid: s.avoid, plates: s.plates,
 *                                                  readyByDay: readJson('nbd_ds_coach_ready', {}), deloadWeeks: s.deloadWeeks });
 *   if (f.suggestDeload) show(f.reasons);                              // "Take a lighter week?"  [Start deload week] [Not now]
 *   // Start: s.deloadWeeks = F.startDeload(s.deloadWeeks, today()); saveSettings(s);
 *   // each workout built while F.deloadStatus(s.deloadWeeks, today()).active:
 *   //   live.exercises = F.applyDeload(live.exercises, sessions(), { plates: s.plates }).exercises;
 *
 * Order with the rough-day check-in: apply the deload first, then NBDCoach.applyReadiness (it may trim one more set). Undo in the
 * reverse order.
 */
(function (root) {
  'use strict';

  const RULES = {
    recentDays: 42,      // a stall or an RPE climb must come from sessions in the last 6 weeks
    stalledLifts: 2,     // signal 1 fires at this many stalled lifts (one stuck lift is the per-lift note's job)
    rpeSessions: 3,      // signal 2 reads a lift's last 3 sessions that logged an RPE (two points are not a trend)
    rpeRise: 1,          // ... and needs the top-set RPE up this much: the coach's own "getting harder"
    sameWeight: 2.5,     // lb. "The same weight", the coach's plate-rounding tolerance
    harderLifts: 1,      // signal 2 fires at this many lifts
    overMuscles: 1,      // signal 3 fires at this many muscle groups over the weekly band
    checkinDays: 7,      // signal 4 counts rough-day check-ins in the last 7 days
    lowCheckins: 2,      // ... and fires at this many
    need: 2,             // signals that must fire before a deload week is suggested
    snoozeDays: 7,       // "Not now" hides the suggestion this long
    cooldownDays: 14,    // no new suggestion this long after a deload week ends
  };
  const POINTS = { stalls: [15, 30], rpe: [15, 30], volume: [10, 20], readiness: [10, 20] };   // [per item, cap]; the caps add up to 100
  const DELOAD = { days: 7, pct: 0.10, trimAt: 3, maxWeeks: 12 };

  const coachOf = (o) => (o && o.coach) || (root && root.NBDCoach) || null;
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const toDate = (dk) => { const p = String(dk).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const fmtDk = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const isDk = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fmtDk(toDate(s)) === s;   // 2026-02-30 is not a day
  const addDays = (dk, n) => { const d = toDate(dk); d.setDate(d.getDate() + n); return fmtDk(d); };
  const daysFrom = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);   // whole days from a to b (b later = positive)
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const shortDay = (dk) => { const p = dk.split('-').map(Number); return MON[p[1] - 1] + ' ' + p[2]; };
  const fmtW = (w) => String(Math.round(num(w) * 10) / 10);
  const listOf = (items, max) => (items.length <= max ? items.join(', ') : items.slice(0, max).join(', ') + ' and ' + (items.length - max) + ' more');
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const done = (s) => s && !s.deleted && s.finishedAt && isDk(s.date);

  // The coach's "working set" rule (warm-ups out, ticked, reps above zero) is not exported by name. previousSets() applies it to
  // the newest finished appearance of a lift, so it is handed exactly one appearance. -> [{ weight, reps }]
  const workSets = (C, ex) => C.previousSets(ex.exId, [{ id: '_', date: '2000-01-01', finishedAt: 1, exercises: [ex] }]);
  const topOf = (sets) => Math.max.apply(null, sets.map((s) => s.weight).concat([0]));

  function recentOf(sessions, today, days) {
    return (sessions || []).filter((s) => { if (!done(s)) return false; const a = daysFrom(s.date, today); return a >= 0 && a < days; });
  }
  function liftIds(list) {
    const ids = [];
    list.forEach((s) => (s.exercises || []).forEach((ex) => { if (ex && typeof ex.exId === 'string' && ex.exId && ids.indexOf(ex.exId) === -1) ids.push(ex.exId); }));
    return ids;
  }
  function nameOf(C, id, list) {
    if (C.BY_ID[id] && C.BY_ID[id].name) return C.BY_ID[id].name;
    for (const s of list) for (const ex of s.exercises || []) if (ex && ex.exId === id && ex.name) return String(ex.name);
    return id;
  }

  // ── the four signals ───────────────────────────────────────────────────
  function stalledLifts(C, recent, plates) {
    const out = [];
    liftIds(recent).forEach((id) => {
      const st = C.stallFor(id, recent, plates);
      if (st) out.push({ exId: id, name: nameOf(C, id, recent), label: st.label, deloadWeight: st.deloadWeight });
    });
    return out.sort(byName);
  }

  // Same weight (within 2.5 lb), reps no higher, and the top-set RPE up a full point across the last three sessions that logged
  // one. More reps at the same weight is progress, not fatigue, so that never counts. A deload restarts the count, as for a stall.
  function harderLifts(C, recent) {
    const out = [];
    liftIds(recent).forEach((id) => {
      let hist = C.historyOf(id, recent);                              // newest first, working sets only
      const cut = hist.findIndex((h) => h.ex.deload);
      if (cut >= 0) hist = hist.slice(0, cut);
      const pts = [];
      for (const h of hist) {
        const rpe = C.topRpe(h.ex);
        if (rpe == null) continue;
        const sets = workSets(C, h.ex), top = topOf(sets);
        pts.push({ rpe, weight: top, reps: Math.max.apply(null, sets.filter((s) => s.weight === top).map((s) => s.reps).concat([0])) });
        if (pts.length >= RULES.rpeSessions) break;
      }
      if (pts.length < RULES.rpeSessions) return;
      pts.reverse();                                                   // oldest first
      const first = pts[0], last = pts[pts.length - 1], ws = pts.map((p) => p.weight);
      if (Math.max.apply(null, ws) - Math.min.apply(null, ws) > RULES.sameWeight) return;
      if (last.reps > first.reps || last.rpe - first.rpe < RULES.rpeRise) return;
      out.push({ exId: id, name: nameOf(C, id, recent), weight: last.weight, reps: last.reps, trend: pts.map((p) => p.rpe) });
    });
    return out.sort(byName);
  }

  function overBand(C, sessions, today, o) {
    const v = C.volumeMap(sessions || [], today, { equip: o.equip, avoid: o.avoid });
    return { band: v.band, items: v.enough ? v.rows.filter((r) => r.status === 'over').map((r) => ({ muscle: r.muscle, label: r.label, sets: r.now })) : [] };
  }

  // One check-in per day: the one kept on that day's finished workout when there is a complete one, else this device's record.
  function checkins(C, sessions, today, readyByDay) {
    const byDay = {};
    const take = (dk, rec) => { if (isDk(dk) && rec && typeof rec === 'object' && C.readiness(rec).complete) byDay[dk] = rec; };
    if (readyByDay && typeof readyByDay === 'object') Object.keys(readyByDay).forEach((dk) => take(dk, readyByDay[dk]));
    (sessions || []).forEach((s) => { if (done(s)) take(s.date, s.ready); });
    const days = Object.keys(byDay).filter((dk) => { const a = daysFrom(dk, today); return a >= 0 && a < RULES.checkinDays; }).sort();
    return { checkins: days.length, low: days.filter((dk) => C.readiness(byDay[dk]).level === 'low') };
  }

  const points = (kind, n) => Math.min(POINTS[kind][1], POINTS[kind][0] * n);

  function fatigueCheck(sessions, todayYmd, o) {
    const opt = o || {};
    const C = coachOf(opt);
    const empty = { suggestDeload: false, reasons: [], score: 0, fired: 0, need: RULES.need, blocked: null,
      signals: { stalls: { fired: false, items: [] }, rpe: { fired: false, items: [] }, volume: { fired: false, items: [], band: null }, readiness: { fired: false, checkins: 0, low: [] } } };
    if (!C || !isDk(todayYmd)) return empty;
    const recent = recentOf(sessions, todayYmd, RULES.recentDays);
    const stalls = stalledLifts(C, recent, opt.plates);
    const harder = harderLifts(C, recent);
    const vol = overBand(C, sessions, todayYmd, opt);
    const chk = checkins(C, sessions, todayYmd, opt.readyByDay);
    const signals = {
      stalls: { fired: stalls.length >= RULES.stalledLifts, items: stalls },
      rpe: { fired: harder.length >= RULES.harderLifts, items: harder },
      volume: { fired: vol.items.length >= RULES.overMuscles, items: vol.items, band: vol.band },
      readiness: { fired: chk.low.length >= RULES.lowCheckins, checkins: chk.checkins, low: chk.low },
    };
    const lines = [];
    if (stalls.length) lines.push([signals.stalls.fired, (stalls.length === 1 ? '1 lift has' : stalls.length + ' lifts have') + ' not improved in ' + C.STALL_SESSIONS + ' sessions: '
      + listOf(stalls.map((s) => s.name + ' (' + s.label + ')'), 3) + '.']);
    if (harder.length) lines.push([signals.rpe.fired, 'The same work is getting harder: '
      + listOf(harder.map((h) => h.name + (h.weight > 0 ? ' at ' + fmtW(h.weight) + ' lb' : ' for ' + h.reps + ' reps') + ' went RPE ' + h.trend.join(' → ')), 3) + '.']);
    if (vol.items.length) lines.push([signals.volume.fired, 'Over the weekly band of ' + vol.band.min + '-' + vol.band.max + ' hard sets in the last 7 days: '
      + listOf(vol.items.map((m) => m.label + ' ' + m.sets), 4) + '.']);
    if (chk.low.length) lines.push([signals.readiness.fired, (chk.low.length === 1 ? '1 rough-day check-in' : chk.low.length + ' rough-day check-ins') + ' in the last ' + RULES.checkinDays + ' days ('
      + chk.low.map(shortDay).join(', ') + ').']);
    const fired = Object.keys(signals).filter((k) => signals[k].fired).length;
    const score = points('stalls', stalls.length) + points('rpe', harder.length) + points('volume', vol.items.length) + points('readiness', chk.low.length);
    const st = deloadStatus(opt.deloadWeeks, todayYmd);
    let blocked = null;
    if (st.active) blocked = 'deload';
    else if (st.lastEnded && daysFrom(st.lastEnded, todayYmd) < RULES.cooldownDays) blocked = 'cooldown';
    else if (isDk(opt.dismissedOn)) { const a = daysFrom(opt.dismissedOn, todayYmd); if (a >= 0 && a < RULES.snoozeDays) blocked = 'snoozed'; }
    return { suggestDeload: fired >= RULES.need && !blocked, reasons: lines.filter((l) => l[0]).concat(lines.filter((l) => !l[0])).map((l) => l[1]),
      score, fired, need: RULES.need, blocked, signals };
  }

  // ── the deload week ────────────────────────────────────────────────────
  // The same arithmetic as the coach's per-lift "Deload to N lb" (its deloadWeightFor is not exported; the test pins the two
  // against each other): 10% off, a barbell rounded DOWN to a weight the plates can make, anything else to its own step.
  function lowerWeight(C, exId, top, plates) {
    const ex = C.BY_ID[exId];
    if (!ex || !(top > 0)) return null;
    const raw = top * (1 - DELOAD.pct);
    let w;
    if (ex.equip === 'barbell') w = C.platesPerSide(raw, plates).achieved;
    else { const step = ex.inc >= 5 ? 5 : 2.5; w = Math.round(raw / step) * step; if (w >= top) w -= step; }
    return w > 0 && w < top ? w : null;
  }

  function deloadTarget(exId, target, sessions, o) {
    const C = coachOf(o);
    if (!C) return null;
    // The base is the last time it was lifted at full weight. A deload session is never the base: no 10% off 10% off.
    const real = C.historyOf(exId, sessions || []).find((h) => !h.ex.deload);
    if (!real) return null;
    const top = topOf(workSets(C, real.ex));
    const w = lowerWeight(C, exId, top, o && o.plates);
    if (w == null) return null;
    return { weight: w, reps: target && target.reps != null ? target.reps : null, from: top,
      note: 'Deload week: ' + fmtW(w) + ' lb (10% under your last ' + fmtW(top) + ') - easy, crisp reps' };
  }

  const warmRows = (C, exId, w, plates) => C.warmupSets(exId, w, plates).map((r) => ({ reps: '', weight: r.weight, rpe: '', done: false, warm: true, plan: r.reps }));
  const touched = (x) => (x.sets || []).some((s) => s && (s.done || num(s.reps) > 0));

  function applyDeload(exercises, sessions, o) {
    const C = coachOf(o);
    const list = exercises || [];
    if (!C) return { exercises: list, lowered: 0, trimmed: 0, changed: false };
    let lowered = 0, trimmed = 0;
    const out = list.map((x) => {
      if (!x || x.deloadWeek || x.deload || touched(x)) return x;          // already lowered, or sets are logged: left as it is
      const sets = x.sets || [];
      const work = sets.filter((s) => s && !s.warm);
      const t = deloadTarget(x.exId, x.target, sessions, o);
      const trim = work.length >= DELOAD.trimAt && !(x.ready && x.ready.trimmed);
      if (!t && !trim) return x;
      const mark = { lowered: !!t, trimmed: trim, was: { target: x.target ? Object.assign({}, x.target) : x.target, sets: sets.map((s) => Object.assign({}, s)) } };
      let next = sets.map((s) => Object.assign({}, s));
      let target = x.target;
      if (t) {
        lowered++;
        target = { weight: t.weight, reps: t.reps != null ? t.reps : (x.target ? x.target.reps : ''), note: t.note };
        // No working set heavier than the deload weight; a back-off set that is already lighter stays where it is.
        next = next.map((s) => (s.warm ? s : Object.assign(s, { weight: s.weight === '' || s.weight == null || num(s.weight) > t.weight ? t.weight : s.weight })));
        if (next.some((s) => s.warm)) next = warmRows(C, x.exId, t.weight, o && o.plates).concat(next.filter((s) => !s.warm));
      }
      if (trim) {
        trimmed++;
        for (let k = next.length - 1; k >= 0; k--) if (!next[k].warm) { next.splice(k, 1); break; }
      }
      return Object.assign({}, x, { target, sets: next, deloadWeek: mark }, t ? { deload: true } : {});
    });
    return { exercises: out, lowered, trimmed, changed: lowered + trimmed > 0 };
  }

  function undoDeload(exercises) {
    return (exercises || []).map((x) => {
      if (!x || !x.deloadWeek || touched(x)) return x;                      // sets logged at the deload weight stay a deload
      const m = x.deloadWeek;
      const back = Object.assign({}, x, { target: m.was.target, sets: m.was.sets.map((s) => Object.assign({}, s)) });
      delete back.deloadWeek;
      if (m.lowered) delete back.deload;
      return back;
    });
  }

  function normDeloadWeeks(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((w) => {
      if (!w || typeof w !== 'object' || !isDk(w.start)) return;
      const n = Math.round(num(w.days));
      const rec = { start: w.start, days: n >= 1 && n <= 14 ? n : DELOAD.days };
      if (isDk(w.endedOn) && w.endedOn >= rec.start && w.endedOn <= addDays(rec.start, rec.days - 1)) rec.endedOn = w.endedOn;
      out.push(rec);
    });
    out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));           // stable: of two weeks on one start day the later entry wins
    return out.filter((w, i) => i === out.length - 1 || out[i + 1].start !== w.start).slice(-DELOAD.maxWeeks);
  }
  const lastDayOf = (w) => w.endedOn || addDays(w.start, w.days - 1);

  function deloadStatus(weeks, todayYmd) {
    const none = { active: false, start: null, lastDay: null, day: 0, daysLeft: 0, lastEnded: null };
    if (!isDk(todayYmd)) return none;
    const list = normDeloadWeeks(weeks).filter((w) => w.start <= todayYmd);            // a week dated in the future is not running
    const cur = list[list.length - 1];
    if (!cur) return none;
    const last = lastDayOf(cur);
    if (!cur.endedOn && todayYmd <= last) {
      const prev = list[list.length - 2];
      return { active: true, start: cur.start, lastDay: last, day: daysFrom(cur.start, todayYmd) + 1, daysLeft: daysFrom(todayYmd, last), lastEnded: prev ? lastDayOf(prev) : null };
    }
    return { active: false, start: cur.start, lastDay: last, day: 0, daysLeft: 0, lastEnded: last };
  }

  function startDeload(weeks, todayYmd) {
    const list = normDeloadWeeks(weeks);
    if (!isDk(todayYmd) || deloadStatus(list, todayYmd).active) return list;
    return normDeloadWeeks(list.concat([{ start: todayYmd, days: DELOAD.days }]));
  }

  function endDeload(weeks, todayYmd) {
    const list = normDeloadWeeks(weeks);
    const st = deloadStatus(list, todayYmd);
    if (!st.active) return list;
    return list.map((w) => (w.start === st.start ? { start: w.start, days: w.days, endedOn: todayYmd } : w));
  }

  function withoutDeloadWeeks(sessions, weeks) {
    const list = normDeloadWeeks(weeks);
    const all = sessions || [];
    if (!list.length) return all;
    const inWeek = (dk) => list.some((w) => dk >= w.start && dk <= lastDayOf(w));
    return all.map((s) => {
      if (!s || !isDk(s.date) || !inWeek(s.date) || !(s.exercises || []).some((ex) => ex && ex.deload)) return s;
      return Object.assign({}, s, { exercises: s.exercises.filter((ex) => !(ex && ex.deload)) });
    });
  }

  function targetAfterDeload(exId, repRange, sessions, o) {
    const C = coachOf(o);
    if (!C) return null;
    const opt = o || {};
    const t = C.targetFor(exId, repRange, withoutDeloadWeeks(sessions, opt.deloadWeeks), { plates: opt.plates });
    const st = C.stallFor(exId, sessions || [], opt.plates);            // the stall count reads everything: a deload restarts it
    if (st) t.stall = st; else delete t.stall;
    return t;
  }

  const api = { RULES, POINTS, DELOAD, fatigueCheck, deloadTarget, applyDeload, undoDeload, normDeloadWeeks, startDeload, endDeload, deloadStatus, withoutDeloadWeeks, targetAfterDeload };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachFatigue = api;
})(typeof window !== 'undefined' ? window : null);
