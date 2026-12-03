/**
 * coach-summary-logic.js - what the finish screen says about a workout, and the picture made to share it (Workout Coach overhaul,
 * batch 8: coach-17, 2026-12-03).
 *
 * Joe asked for every workout to feel complete. The finish screen now says, lift by lift, how today's top set compares with the last
 * time he did that lift, how many hard sets each muscle group got, and how much of the warm-up and cool-down he did; and it can make
 * a picture of the workout (a share card) to send or save. This file is the words and the card's contents; the screen and the drawing
 * are workout-coach.js. The coach (window.NBDCoach) comes in as C.
 *
 *   vsLast(ex, prior, C)        -> { dir: 'up' | 'down' | 'same' | 'first', text } (null: no working set) today's top set of one lift against the top set the
 *                                  last time he did it (prior = the workouts before this one). The top set is the heaviest (then the
 *                                  most reps at it); a timed set goes by its seconds; a bodyweight set by its reps.
 *   muscleSets(session, C)      -> [{ g, label, sets }] working sets per muscle group (the lift's main group), most first
 *   flowLine(session)           -> 'Warm-up 5/5 \u00B7 Cool-down 3/4' (or 'Cool-down skipped'), '' when neither was on
 *   card(session, o)            -> the share card's contents: { w, h, title, date, stats:[{ v, l }], lifts:[{ name, line, dir }], prs,
 *                                  more, foot }. o: { label, date (as shown), minutes, lbs, sets, prs:['Bench: est. 1RM 245 lb'],
 *                                  lifts:[{ name, top, vs }] } - every number is one the finish screen already shows.
 *   CARD                        { w: 1080, h: 1350, lifts: 5, prs: 3, name: 30 }
 *
 * Warm-ups and unticked sets never count. Pure: no DOM, no storage, no clock. Exposed as window.NBDCoachSummary and module.exports.
 */
(function (root) {
  'use strict';

  const CARD = { w: 1080, h: 1350, lifts: 5, prs: 3, name: 30 };
  const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
  const work = (ex) => ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && (num(s.reps) > 0 || num(s.hold) > 0));
  const fw = (w) => String(Math.round(w * 10) / 10);
  // the top set: the longest hold if the lift was timed, else the heaviest, then the most reps at that weight
  function top(ex) {
    const ws = work(ex);
    if (!ws.length) return null;
    const holds = ws.filter((s) => num(s.hold) > 0);
    if (holds.length) return { hold: Math.max.apply(null, holds.map((s) => Math.round(num(s.hold)))) };
    return ws.reduce((b, s) => {
      const w = num(s.weight), r = Math.round(num(s.reps));
      return !b || w > b.weight || (w === b.weight && r > b.reps) ? { weight: w, reps: r } : b;
    }, null);
  }

  function vsLast(ex, prior, C) {
    const now = top(ex);
    if (!now) return null;   // no working set: not on the recap either
    if (!C || typeof C.historyOf !== 'function') return { dir: 'first', text: '' };
    const last = C.historyOf(ex.exId, prior)[0];
    const was = last ? top(last.ex) : null;
    if (!was) return { dir: 'first', text: 'First time' };
    const say = (d, unit, what) => ({ dir: d > 0 ? 'up' : 'down', text: (d > 0 ? '+' : '\u2212') + fw(Math.abs(d)) + ' ' + unit + ' ' + what });
    if (now.hold != null || was.hold != null) {
      if (now.hold == null || was.hold == null) return { dir: 'same', text: 'Done differently last time' };
      return now.hold === was.hold ? { dir: 'same', text: 'Same hold as last time' } : say(now.hold - was.hold, 's', 'on the hold');
    }
    if (now.weight !== was.weight) return say(now.weight - was.weight, 'lb', 'on the top set');
    if (now.reps !== was.reps) return say(now.reps - was.reps, now.reps - was.reps === 1 || now.reps - was.reps === -1 ? 'rep' : 'reps', now.weight > 0 ? 'at ' + fw(now.weight) + ' lb' : 'on the top set');
    return { dir: 'same', text: 'Same top set as last time' };
  }

  function muscleSets(session, C) {
    const map = new Map();
    ((session && session.exercises) || []).forEach((ex) => {
      const n = work(ex).length;
      const g = n && C && C.BY_ID && C.BY_ID[ex.exId] ? C.BY_ID[ex.exId].muscle : '';
      if (!g) return;
      map.set(g, (map.get(g) || 0) + n);
    });
    const labels = (C && C.MUSCLE_LABELS) || {};
    return Array.from(map, ([g, sets]) => ({ g, label: labels[g] || g, sets })).sort((a, b) => b.sets - a.sets);
  }

  function flowLine(session) {
    const s = session || {}, out = [];
    [['warmup', 'Warm-up'], ['cooldown', 'Cool-down']].forEach(([k, name]) => {
      const f = s[k];
      if (!f || !(f.of > 0)) return;
      out.push(f.skipped ? name + ' skipped' : name + ' ' + Math.max(0, Math.min(f.done || 0, f.of)) + '/' + f.of);
    });
    return out.join(' \u00B7 ');
  }

  const clip = (t, n) => { const s = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '\u2026' : s; };
  function card(session, o) {
    const opt = o || {};
    const stats = [];
    if (opt.sets > 0) stats.push({ v: String(opt.sets), l: opt.sets === 1 ? 'set' : 'sets' });
    if (opt.lbs > 0) stats.push({ v: Math.round(opt.lbs).toLocaleString('en-US'), l: 'lb moved' });
    if (opt.minutes > 0) stats.push({ v: String(opt.minutes), l: 'min' });
    const prs = (Array.isArray(opt.prs) ? opt.prs : []).map((p) => clip(p, 44));
    if (prs.length) stats.push({ v: String(prs.length), l: prs.length === 1 ? 'PR' : 'PRs' });
    const all = Array.isArray(opt.lifts) ? opt.lifts : [];
    const lifts = all.slice(0, CARD.lifts).map((l) => ({ name: clip(l.name, CARD.name), line: [l.top ? 'Top ' + l.top : '', l.vs && l.vs.text && l.vs.dir !== 'first' ? l.vs.text : ''].filter(Boolean).join(' \u00B7 '), dir: (l.vs && l.vs.dir) || '' }));
    return {
      w: CARD.w, h: CARD.h,
      title: clip(opt.label || 'Workout', 26),
      date: clip(opt.date || (session && session.date) || '', 40),
      stats: stats.slice(0, 4),
      lifts, more: Math.max(0, all.length - lifts.length),
      prs: prs.slice(0, CARD.prs),
      foot: 'Daily Success \u00B7 Workout Coach',
    };
  }

  const api = { CARD, vsLast, muscleSets, flowLine, card };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachSummary = api;
})(typeof window !== 'undefined' ? window : null);
