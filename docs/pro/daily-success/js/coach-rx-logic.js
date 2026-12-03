/**
 * coach-rx-logic.js - the prescription for one exercise (Workout Coach overhaul, batch 1: coach-10, 2026-12-03).
 *
 * Joe (2026-12-03): "FULLY and COMPLETELY customizeable down to each individual exercise, times, reps and sets". Until now a lift
 * carried one rep range and a set count, and rest came from three global lengths. A prescription (rx) is everything he can set
 * on one exercise:
 *
 *   rx = { rest, tempo, rpe, rir, note, sets: [{ kind, reps, weight, rest }] }
 *     rest   seconds after each set of this lift (0-600, 5 s steps), or null = the coach's own length (Settings)
 *     tempo  '3-1-1' or '3-1-1-0' (eccentric-pause-concentric[-pause]; a digit or X each), or '' = none
 *     rpe    target effort 5-10 in half steps, or null;  rir  reps in reserve 0-5, or null
 *     note   one cue pinned to the lift, at most 140 characters, or ''
 *     sets   [] = the coach decides (its usual count and target); otherwise exactly these sets, in order:
 *       kind   'warm' | '' (working) | 'drop' | 'fail' | 'amrap'
 *       reps   { lo, hi } (hi === lo for a single number) or null = the coach's target
 *       weight pounds, or null = the coach's target (progression keeps working)
 *       rest   seconds after THIS set, or null = the lift's rest
 *
 * Where it lives: on a saved routine's lift (routine.lifts[k].rx) and on a live/finished exercise (ex.rx). A live set carries what
 * it was planned as (st.plan = '8-12', st.kind, st.rest), so the screen never needs the rx to draw a row. Old routines and
 * workouts have no rx and read exactly as before: every reader here treats a missing rx as "the coach decides".
 *
 * Pure: no DOM, no storage, no clock. Nothing given to it is changed. Exposed as window.NBDCoachRx and module.exports (tests).
 */
(function (root) {
  'use strict';

  const LIMITS = { sets: 12, note: 140, rest: 600, reps: 100, weight: 2000 };
  const KINDS = ['warm', '', 'drop', 'fail', 'amrap'];
  const KIND_LABELS = { warm: 'Warm-up', '': 'Working', drop: 'Drop set', fail: 'To failure', amrap: 'AMRAP' };
  const KIND_MARKS = { warm: 'W', '': '', drop: 'D', fail: 'F', amrap: 'A' };

  const blank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
  const numOf = (v) => { if (blank(v)) return NaN; const n = Number(v); return isFinite(n) ? n : NaN; };

  /** Reps as typed: 8, '8', '8-12', '8–12', [8, 12], { lo, hi } -> { lo, hi } (whole reps, lo <= hi, 1-100), or null. */
  function normReps(v) {
    let lo, hi;
    if (v && typeof v === 'object' && !Array.isArray(v)) { lo = numOf(v.lo); hi = blank(v.hi) ? lo : numOf(v.hi); }
    else if (Array.isArray(v)) { lo = numOf(v[0]); hi = v.length > 1 ? numOf(v[1]) : lo; }
    else if (typeof v === 'number') { lo = hi = v; }
    else if (typeof v === 'string') {
      const m = /^\s*(\d{1,3})\s*(?:[-–—]|to)\s*(\d{1,3})\s*$/i.exec(v) || /^\s*(\d{1,3})\s*$/.exec(v);
      if (!m) return null;
      lo = Number(m[1]); hi = m[2] == null ? lo : Number(m[2]);
    } else return null;
    if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < 1 || hi > LIMITS.reps) return null;
    return lo <= hi ? { lo, hi } : { lo: hi, hi: lo };
  }
  /** { lo, hi } -> '8' or '8-12' ('' for none). */
  const repsText = (r) => (r ? (r.lo === r.hi ? String(r.lo) : r.lo + '-' + r.hi) : '');

  /** '3-1-1' / '3110' / '3/1/1/0' / '2-0-x' -> '3-1-1' / '3-1-1-0' / '2-0-X', or '' when it is not 3 or 4 single digits or X. */
  function normTempo(v) {
    if (typeof v !== 'string') return '';
    const s = v.trim().toUpperCase();
    const parts = /^[0-9X]{3,4}$/.test(s) ? s.split('') : s.split(/\s*[-/.:]\s*/);
    return parts.length >= 3 && parts.length <= 4 && parts.every((p) => /^[0-9X]$/.test(p)) ? parts.join('-') : '';
  }
  /** Target RPE: 5-10 in half steps, or null. */
  function normRpe(v) { const n = numOf(v); return n >= 5 && n <= 10 && Number.isInteger(n * 2) ? n : null; }
  /** Reps in reserve: a whole 0-5, or null. */
  function normRir(v) { const n = numOf(v); return Number.isInteger(n) && n >= 0 && n <= 5 ? n : null; }
  /** Rest seconds: 0-600 rounded to 5 s, or null for blank / junk. Accepts '1:30' as well as 90. */
  function normRest(v) {
    let n;
    if (typeof v === 'string' && /^\s*\d{1,2}\s*:\s*\d{1,2}\s*$/.test(v)) { const [m, s] = v.split(':').map(Number); n = m * 60 + s; }
    else n = numOf(v);
    if (!isFinite(n) || n < 0) return null;
    return Math.min(LIMITS.rest, Math.round(n / 5) * 5);
  }
  /** One line of text: control characters out, spaces collapsed, at most 140 characters. */
  function normNote(v) {
    if (typeof v !== 'string') return '';
    // eslint-disable-next-line no-control-regex
    return v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.note);
  }
  /** Pounds: > 0 and at most 2000, to the 0.25 lb; null otherwise (0 = bodyweight is written as null weight + a bodyweight lift). */
  function normWeight(v) { const n = numOf(v); return n > 0 && n <= LIMITS.weight ? Math.round(n * 4) / 4 : null; }
  function normKind(k) { return KINDS.indexOf(k) > -1 ? k : ''; }

  function normSet(s) {
    if (!s || typeof s !== 'object') return null;
    return { kind: normKind(s.kind), reps: normReps(s.reps), weight: normWeight(s.weight), rest: normRest(s.rest) };
  }

  /** A clean prescription (every field present), never null. Junk sets are dropped; at most 12 sets. */
  function normRx(rx) {
    const r = rx && typeof rx === 'object' ? rx : {};
    return {
      rest: normRest(r.rest), tempo: normTempo(r.tempo), rpe: normRpe(r.rpe), rir: normRir(r.rir), note: normNote(r.note),
      sets: (Array.isArray(r.sets) ? r.sets : []).map(normSet).filter(Boolean).slice(0, LIMITS.sets),
    };
  }
  /** True when the prescription leaves everything to the coach. */
  function isEmpty(rx) {
    const r = normRx(rx);
    return r.rest == null && !r.tempo && r.rpe == null && r.rir == null && !r.note && !r.sets.length;
  }
  /** The prescription as stored: only the fields that say something, or null when it says nothing (so old shapes stay small). */
  function packRx(rx) {
    if (isEmpty(rx)) return null;
    const r = normRx(rx), out = {};
    ['rest', 'rpe', 'rir'].forEach((k) => { if (r[k] != null) out[k] = r[k]; });
    if (r.tempo) out.tempo = r.tempo;
    if (r.note) out.note = r.note;
    if (r.sets.length) out.sets = r.sets.map((s) => {
      const o = {};
      if (s.kind) o.kind = s.kind;
      if (s.reps) o.reps = repsText(s.reps);
      if (s.weight != null) o.weight = s.weight;
      if (s.rest != null) o.rest = s.rest;
      return o;
    });
    return out;
  }

  /**
   * The live set rows for one exercise. target = the coach's target ({ reps:'8-12' or '8', weight } or null); count = how many working
   * sets the coach would give; coachWarm = the coach's own warm-up rows (used only when the rx lists no sets). A row:
   *   { reps:'', weight, rpe:'', done:false, plan, warm?, kind?, rest? }
   * plan is what the reps box shows until he types (the rx's reps, else the target's).
   */
  function liveSets(rx, target, count, coachWarm) {
    const r = normRx(rx);
    const tw = target && target.weight != null && target.weight !== '' ? target.weight : '';
    const tr = target && target.reps != null ? String(target.reps) : '';
    if (!r.sets.length) {
      const warm = (coachWarm || []).map((w) => Object.assign({}, w));
      const n = Math.max(1, Math.min(LIMITS.sets, Math.round(Number(count)) || 3));
      const work = Array.from({ length: n }, () => ({ reps: '', weight: tw, rpe: '', done: false, plan: tr }));
      return warm.concat(work);
    }
    return r.sets.map((s) => {
      const row = { reps: '', weight: s.weight != null ? s.weight : (s.kind === 'warm' ? '' : tw), rpe: '', done: false, plan: s.reps ? repsText(s.reps) : (s.kind === 'warm' ? '' : tr) };
      if (s.kind === 'warm') row.warm = true; else if (s.kind) row.kind = s.kind;
      if (s.rest != null) row.rest = s.rest;
      return row;
    });
  }

  /** The reps a ticked set with nothing typed is logged as: the bottom of its plan ('8-12' -> '8'), the honest floor. */
  function defaultReps(plan) { const r = normReps(plan); return r ? String(r.lo) : ''; }

  /**
   * Seconds to rest after set j of exercise ex. dflt = { work, warm } from the coach's own lengths. Order: the set's own rest, the
   * lift's rest (working sets), the warm-up length (warm-ups), the coach's length.
   */
  function restAfter(ex, j, dflt) {
    const st = ex && ex.sets && ex.sets[j];
    const d = dflt || {};
    if (st && normRest(st.rest) != null) return normRest(st.rest);
    if (st && st.warm) return Number(d.warm) || 0;
    const lift = normRest(ex && ex.rx && ex.rx.rest);
    return lift != null ? lift : (Number(d.work) || 0);
  }

  /** '0:45', '2:00', '10:00' */
  function fmtRest(s) { const n = Math.max(0, Math.round(Number(s) || 0)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); }

  /** The short chips shown under a lift's name: [{ k, text, label }] in a fixed order (tempo, effort, rest, note). */
  function chips(rx) {
    const r = normRx(rx), out = [];
    if (r.tempo) out.push({ k: 'tempo', text: 'Tempo ' + r.tempo, label: 'Tempo ' + r.tempo.split('-').join(', ') + ' seconds' });
    if (r.rpe != null) out.push({ k: 'rpe', text: 'RPE ' + r.rpe, label: 'Target effort RPE ' + r.rpe });
    if (r.rir != null) out.push({ k: 'rir', text: r.rir + ' RIR', label: r.rir + ' reps in reserve' });
    if (r.rest != null) out.push({ k: 'rest', text: 'Rest ' + fmtRest(r.rest), label: 'Rest ' + fmtRest(r.rest) + ' between sets' });
    if (r.note) out.push({ k: 'note', text: r.note, label: 'Note: ' + r.note });
    return out;
  }

  /** "Set 3 · AMRAP" style words for a kind, for screen readers and the editor. */
  const kindLabel = (k) => KIND_LABELS[normKind(k)];
  const kindMark = (k) => KIND_MARKS[normKind(k)];

  const api = {
    LIMITS, KINDS, KIND_LABELS, normReps, repsText, normTempo, normRpe, normRir, normRest, normNote, normWeight, normKind, normSet,
    normRx, isEmpty, packRx, liveSets, defaultReps, restAfter, fmtRest, chips, kindLabel, kindMark,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachRx = api;
})(typeof window !== 'undefined' ? window : null);
