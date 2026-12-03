/**
 * workout-coach-logic.js — the pure brain of the Workout Coach (Daily
 * Success, tracker revamp Phase 1: documentation/projects/
 * DAILY-TRACKER-REVAMP-PLAN-2026-09-29.md).
 *
 * Jo (2026-09-29): "i normally do the same a lot but thats why im here to
 * you… help me keep up diversity as well as tracking reps / weight /
 * intensity etc to keep it fresh and switch it up for me easily when i dont
 * follow a plan i get very repetitious."
 *
 * So the coach does three things, all here and all testable without a DOM:
 *   1. VARIETY — a day is a list of movement-pattern SLOTS (horizontal push,
 *      hinge, …), not fixed exercises. Each slot is filled with the exercise
 *      of that pattern Jo has done LEAST recently. The first compound slot of
 *      a day ("anchor") is held for a few sessions so it can actually
 *      progress, then rotates too. "Switch it up" re-rolls with a new seed.
 *   2. TRACKING — sessions hold per-set reps / weight / RPE (intensity).
 *   3. PROGRESSION — each exercise gets a target from its last session:
 *      double progression (earn the top of the rep range at a sane RPE →
 *      add weight; miss the bottom or grind → hold).
 *
 * Session shape (stored per user in users/{uid}/ds_workouts/{id}):
 *   { id, date:'YYYY-MM-DD', split, startedAt, finishedAt, mt,
 *     exercises:[{ exId, name, slot, repRange:[lo,hi],
 *                  sets:[{ reps, weight, rpe, done, warm? }] }], notes }
 * A set with warm:true is a warm-up. It is never a "working set": every
 * number below (volume, est. 1RM, PRs, targets, variety, the old-page rows)
 * goes through workingSets(), which drops it.
 *
 * Exposed as window.NBDCoach and module.exports (tests).
 */
(function (root) {
  'use strict';

  // ── library ───────────────────────────────────────────────────────────
  // pattern: the slot it can fill. equip: what it needs. c: compound.
  // inc: default weight jump in lb when a target is earned.
  const X = (id, name, pattern, equip, c, inc) => ({ id, name, pattern, equip, compound: !!c, inc: inc || (c ? 5 : 2.5) });
  const EXERCISES = [
    // horizontal push
    X('bb_bench', 'Barbell Bench Press', 'h_push', 'barbell', 1, 5),
    X('db_bench', 'Dumbbell Bench Press', 'h_push', 'dumbbell', 1, 5),
    X('machine_chest', 'Machine Chest Press', 'h_push', 'machine', 1, 10),
    X('dips', 'Weighted Dips', 'h_push', 'bodyweight', 1, 5),
    X('pushup', 'Deficit Push-Ups', 'h_push', 'bodyweight', 1, 0),
    // incline push
    X('incline_bb', 'Incline Barbell Press', 'incline_push', 'barbell', 1, 5),
    X('incline_db', 'Incline Dumbbell Press', 'incline_push', 'dumbbell', 1, 5),
    X('incline_machine', 'Incline Machine Press', 'incline_push', 'machine', 1, 10),
    X('landmine_press', 'Landmine Press', 'incline_push', 'barbell', 1, 5),
    // vertical push
    X('ohp', 'Overhead Press', 'v_push', 'barbell', 1, 5),
    X('db_shoulder', 'Seated Dumbbell Shoulder Press', 'v_push', 'dumbbell', 1, 5),
    X('arnold', 'Arnold Press', 'v_push', 'dumbbell', 1, 5),
    X('machine_shoulder', 'Machine Shoulder Press', 'v_push', 'machine', 1, 10),
    // chest isolation
    X('cable_fly', 'Cable Fly', 'chest_iso', 'cable', 0, 5),
    X('pec_deck', 'Pec Deck', 'chest_iso', 'machine', 0, 10),
    X('db_fly', 'Dumbbell Fly', 'chest_iso', 'dumbbell', 0, 5),
    // lateral / rear delts
    X('db_lateral', 'Dumbbell Lateral Raise', 'lateral', 'dumbbell', 0, 5),
    X('cable_lateral', 'Cable Lateral Raise', 'lateral', 'cable', 0, 2.5),
    X('machine_lateral', 'Machine Lateral Raise', 'lateral', 'machine', 0, 10),
    X('face_pull', 'Face Pull', 'rear_delt', 'cable', 0, 5),
    X('reverse_fly', 'Reverse Pec Deck', 'rear_delt', 'machine', 0, 10),
    X('db_rear_fly', 'Bent-Over Dumbbell Reverse Fly', 'rear_delt', 'dumbbell', 0, 5),
    // triceps
    X('pushdown', 'Rope Pushdown', 'triceps', 'cable', 0, 5),
    X('skullcrusher', 'EZ-Bar Skullcrusher', 'triceps', 'barbell', 0, 5),
    X('oh_ext', 'Overhead Cable Extension', 'triceps', 'cable', 0, 5),
    X('cgbp', 'Close-Grip Bench Press', 'triceps', 'barbell', 1, 5),
    // vertical pull
    X('pullup', 'Pull-Ups (weighted if easy)', 'v_pull', 'bodyweight', 1, 5),
    X('chinup', 'Chin-Ups', 'v_pull', 'bodyweight', 1, 5),
    X('lat_pulldown', 'Lat Pulldown', 'v_pull', 'cable', 1, 10),
    X('ng_pulldown', 'Neutral-Grip Pulldown', 'v_pull', 'cable', 1, 10),
    // horizontal pull
    X('bb_row', 'Barbell Row', 'h_pull', 'barbell', 1, 5),
    X('db_row', 'One-Arm Dumbbell Row', 'h_pull', 'dumbbell', 1, 5),
    X('cable_row', 'Seated Cable Row', 'h_pull', 'cable', 1, 10),
    X('chest_supported', 'Chest-Supported Row', 'h_pull', 'machine', 1, 10),
    X('tbar', 'T-Bar Row', 'h_pull', 'barbell', 1, 10),
    // biceps
    X('bb_curl', 'Barbell Curl', 'biceps', 'barbell', 0, 5),
    X('db_curl', 'Incline Dumbbell Curl', 'biceps', 'dumbbell', 0, 5),
    X('hammer', 'Hammer Curl', 'biceps', 'dumbbell', 0, 5),
    X('cable_curl', 'Cable Curl', 'biceps', 'cable', 0, 5),
    X('preacher', 'Preacher Curl', 'biceps', 'machine', 0, 5),
    // squat
    X('back_squat', 'Back Squat', 'squat', 'barbell', 1, 10),
    X('front_squat', 'Front Squat', 'squat', 'barbell', 1, 5),
    X('hack_squat', 'Hack Squat', 'squat', 'machine', 1, 10),
    X('leg_press', 'Leg Press', 'squat', 'machine', 1, 20),
    X('goblet', 'Goblet Squat', 'squat', 'dumbbell', 1, 5),
    // hinge
    X('deadlift', 'Deadlift', 'hinge', 'barbell', 1, 10),
    X('rdl', 'Romanian Deadlift', 'hinge', 'barbell', 1, 10),
    X('db_rdl', 'Dumbbell RDL', 'hinge', 'dumbbell', 1, 5),
    X('hip_thrust', 'Hip Thrust', 'hinge', 'barbell', 1, 10),
    X('trap_bar', 'Trap-Bar Deadlift', 'hinge', 'barbell', 1, 10),
    // single leg
    X('bss', 'Bulgarian Split Squat', 'lunge', 'dumbbell', 1, 5),
    X('walking_lunge', 'Walking Lunge', 'lunge', 'dumbbell', 1, 5),
    X('step_up', 'Step-Up', 'lunge', 'dumbbell', 1, 5),
    X('reverse_lunge', 'Reverse Lunge', 'lunge', 'barbell', 1, 5),
    // leg isolation
    X('leg_ext', 'Leg Extension', 'quad_iso', 'machine', 0, 10),
    X('sissy', 'Cyclist Squat (heels up)', 'quad_iso', 'dumbbell', 0, 5),
    X('spanish_squat', 'Spanish Squat (band)', 'quad_iso', 'bodyweight', 0, 0),
    X('leg_curl', 'Lying Leg Curl', 'ham_iso', 'machine', 0, 10),
    X('seated_curl', 'Seated Leg Curl', 'ham_iso', 'machine', 0, 10),
    X('nordic', 'Nordic Curl (assisted)', 'ham_iso', 'bodyweight', 0, 0),
    X('calf_standing', 'Standing Calf Raise', 'calves', 'machine', 0, 10),
    X('calf_seated', 'Seated Calf Raise', 'calves', 'machine', 0, 10),
    X('calf_press', 'Leg-Press Calf Raise', 'calves', 'machine', 0, 20),
    // core
    X('hanging_raise', 'Hanging Leg Raise', 'core', 'bodyweight', 0, 0),
    X('cable_crunch', 'Cable Crunch', 'core', 'cable', 0, 5),
    X('ab_wheel', 'Ab Wheel Rollout', 'core', 'bodyweight', 0, 0),
    X('pallof', 'Pallof Press', 'core', 'cable', 0, 5),
    X('farmer', 'Farmer Carry (40 yd)', 'core', 'dumbbell', 0, 10),
  ];
  // The primary muscle group each pattern trains — a static tag on every
  // exercise (e.muscle). Drives the weekly balance nudge.
  const MUSCLE_OF_PATTERN = {
    h_push: 'chest', incline_push: 'chest', chest_iso: 'chest', v_push: 'shoulders', lateral: 'shoulders', rear_delt: 'shoulders',
    triceps: 'triceps', v_pull: 'back', h_pull: 'back', biceps: 'biceps', squat: 'quads', lunge: 'quads', quad_iso: 'quads',
    hinge: 'hams', ham_iso: 'hams', calves: 'calves', core: 'core',
  };
  const MUSCLES = ['chest', 'shoulders', 'back', 'biceps', 'triceps', 'quads', 'hams', 'calves', 'core'];
  const MUSCLE_LABELS = { chest: 'Chest', shoulders: 'Shoulders', back: 'Back', biceps: 'Biceps', triceps: 'Triceps', quads: 'Quads', hams: 'Hams & glutes', calves: 'Calves', core: 'Core' };
  const BY_ID = Object.create(null);
  EXERCISES.forEach((e) => { e.muscle = MUSCLE_OF_PATTERN[e.pattern]; BY_ID[e.id] = e; });
  const EQUIP = ['barbell', 'dumbbell', 'cable', 'machine', 'bodyweight'];

  // Plain-English names for the movement patterns (the "Avoid" chips).
  const PATTERN_LABELS = {
    h_push: 'Bench / chest press', incline_push: 'Incline press', v_push: 'Overhead press', chest_iso: 'Chest fly',
    lateral: 'Lateral raise', rear_delt: 'Rear delts', triceps: 'Triceps', v_pull: 'Pull-ups / pulldowns',
    h_pull: 'Rows', biceps: 'Biceps', squat: 'Squats', hinge: 'Hinge / deadlift', lunge: 'Lunges / step-ups',
    quad_iso: 'Quad isolation', ham_iso: 'Hamstring curls', calves: 'Calves', core: 'Core',
  };

  // ── plate calculator ──────────────────────────────────────────────────
  // Set once in the coach settings: the bar and which plate sizes are in the
  // rack. Pure arithmetic — greedy, biggest plate first.
  const DEFAULT_PLATES = { bar: 45, plates: [45, 35, 25, 10, 5, 2.5] };
  const PLATE_SIZES = [100, 55, 45, 35, 25, 15, 10, 5, 2.5, 1.25];
  function normPlates(p) {
    const bar = num(p && p.bar);
    const list = Array.isArray(p && p.plates) ? p.plates.map(num).filter((v) => PLATE_SIZES.includes(v)) : [];
    return {
      bar: bar >= 10 && bar <= 100 ? bar : DEFAULT_PLATES.bar,
      plates: list.length ? [...new Set(list)].sort((a, b) => b - a) : DEFAULT_PLATES.plates.slice(),
    };
  }
  const fmtLb = (x) => String(Math.round(x * 100) / 100);
  /**
   * What goes on each side for a target weight. Returns null for no weight;
   * { perSide:[45,25,10], achieved, remainder, text }. A weight the plates
   * cannot make exactly loads what it can and reports the remainder (lb,
   * both sides together) — it never rounds the target silently.
   */
  function platesPerSide(weight, cfg) {
    const w = num(weight);
    if (w <= 0) return null;
    const c = normPlates(cfg);
    if (w < c.bar) return { bar: c.bar, perSide: [], achieved: c.bar, remainder: 0, underBar: true, text: 'Lighter than the ' + fmtLb(c.bar) + ' lb bar' };
    const q = (x) => Math.round(x * 100);        // hundredths of a lb: no float drift
    let side = q((w - c.bar) / 2);
    const perSide = [];
    for (const p of c.plates) { while (side >= q(p)) { perSide.push(p); side -= q(p); } }
    const remainder = (side * 2) / 100;
    const achieved = Math.round((w - remainder) * 100) / 100;
    let text = perSide.length ? perSide.map(fmtLb).join(' / ') + ' per side' : 'Just the bar';
    if (remainder > 0) text += ' — plates make ' + fmtLb(achieved) + ' (' + fmtLb(remainder) + ' lb short)';
    return { bar: c.bar, perSide, achieved, remainder, underBar: false, text };
  }

  /**
   * The "avoiding for now" list (sore shoulder, bad knee…): whole movement
   * patterns and/or single exercises the coach must not offer. Unknown ids
   * and junk are dropped so a stale synced setting can't break a build.
   */
  function normAvoid(a) {
    const pats = Array.isArray(a && a.patterns) ? a.patterns : [];
    const exs = Array.isArray(a && a.exercises) ? a.exercises : [];
    const knownPat = new Set(EXERCISES.map((e) => e.pattern));
    return {
      patterns: [...new Set(pats.filter((p) => knownPat.has(p)))],
      exercises: [...new Set(exs.filter((id) => BY_ID[id]))],
    };
  }
  function isAvoided(ex, avoid) {
    const a = normAvoid(avoid);
    return !!ex && (a.patterns.includes(ex.pattern) || a.exercises.includes(ex.id));
  }

  // ── splits: a day is slots, each slot a pattern (or a choice of patterns) ─
  const S = (pattern, reps, sets, anchor) => ({ pattern, reps, sets: sets || 3, anchor: !!anchor });
  const SPLITS = {
    push:  { label: 'Push',  slots: [S('h_push', [5, 8], 4, true), S('incline_push', [8, 12]), S('v_push', [8, 12]), S('lateral', [12, 20]), S(['triceps'], [10, 15]), S('chest_iso', [12, 15], 2)] },
    pull:  { label: 'Pull',  slots: [S('v_pull', [6, 10], 4, true), S('h_pull', [8, 12]), S('h_pull', [10, 15]), S('rear_delt', [12, 20]), S('biceps', [10, 15]), S('biceps', [10, 15], 2)] },
    legs:  { label: 'Legs',  slots: [S('squat', [5, 8], 4, true), S('hinge', [6, 10]), S('lunge', [8, 12]), S('quad_iso', [10, 15]), S('ham_iso', [10, 15]), S('calves', [10, 20])] },
    upper: { label: 'Upper', slots: [S('h_push', [5, 8], 4, true), S('h_pull', [6, 10], 4), S('v_push', [8, 12]), S('v_pull', [8, 12]), S('biceps', [10, 15]), S('triceps', [10, 15])] },
    lower: { label: 'Lower', slots: [S('squat', [5, 8], 4, true), S('hinge', [6, 10]), S('lunge', [8, 12]), S('ham_iso', [10, 15]), S('calves', [10, 20]), S('core', [10, 15])] },
    full:  { label: 'Full Body', slots: [S(['squat', 'hinge'], [5, 8], 4, true), S('h_push', [6, 10]), S('h_pull', [6, 10]), S(['lunge', 'hinge'], [8, 12]), S('v_push', [8, 12]), S('core', [10, 15])] },
  };
  const ROTATIONS = {
    ppl: ['push', 'pull', 'legs'],
    ul: ['upper', 'lower'],
    full: ['full'],
  };
  // How many sessions of the same day the anchor lift is held before it
  // rotates. Enough to progress it; short enough that Jo never sees the same
  // main lift for a month.
  const FRESHNESS = { steady: 6, mixed: 3, fresh: 1 };

  // ── small helpers ─────────────────────────────────────────────────────
  function rngFrom(seed) {             // mulberry32 — deterministic for tests
    let a = (Number(seed) >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  // coach-rx-logic.js (window.NBDCoachRx): a lift's own prescription. Absent (an old page, a bare test): routines keep none.
  let rxMod;
  const rxApi = () => {
    if (root && root.NBDCoachRx) return root.NBDCoachRx;
    if (rxMod === undefined) { try { rxMod = typeof module !== 'undefined' && module.exports ? require('./coach-rx-logic.js') : null; } catch (_) { rxMod = null; } }
    return rxMod;
  };
  const patternsOf = (slot) => [].concat(slot.pattern);
  const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (num(b.finishedAt) - num(a.finishedAt)));
  const finished = (sessions) => (sessions || []).filter((s) => s && !s.deleted && s.finishedAt).sort(byDateDesc);
  const roundTo = (w, step) => Math.round(w / step) * step;

  /** Epley estimated one-rep max. 0 for nothing lifted. */
  function e1rm(weight, reps) {
    const w = num(weight), r = Math.round(num(reps));
    if (w <= 0 || r <= 0) return 0;
    if (r === 1) return w;
    return Math.round(w * (1 + r / 30) * 10) / 10;
  }

  function workingSets(ex) {
    // a timed set (coach-12: a plank held 45 s) is work too: reps 0, hold = seconds. Cardio's one set (reps 0, sec) is still not.
    return ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && (num(s.reps) > 0 || num(s.hold) > 0));
  }

  /** Every logged appearance of an exercise, newest first. */
  function historyOf(exId, sessions) {
    const out = [];
    for (const s of finished(sessions)) {
      for (const ex of s.exercises || []) {
        if (ex.exId === exId && workingSets(ex).length) out.push({ date: s.date, split: s.split, ex });
      }
    }
    return out;
  }

  function bestE1rm(exId, sessions) {
    let best = 0;
    for (const h of historyOf(exId, sessions)) for (const set of workingSets(h.ex)) best = Math.max(best, e1rm(set.weight, set.reps));
    return best;
  }

  /** Days since the exercise was last done (Infinity if never). */
  function daysSince(exId, sessions, todayYmd) {
    const h = historyOf(exId, sessions)[0];
    if (!h) return Infinity;
    const [y1, m1, d1] = h.date.split('-').map(Number);
    const [y2, m2, d2] = todayYmd.split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
  }

  function candidatesFor(slot, opts) {
    const equip = new Set((opts && opts.equip && opts.equip.length) ? opts.equip : EQUIP);
    const pats = patternsOf(slot);
    const keepAvoided = !!(opts && opts.includeAvoided);
    return EXERCISES.filter((e) => pats.includes(e.pattern) && equip.has(e.equip) && !((opts && opts.exclude) || []).includes(e.id)
      && (keepAvoided || !isAvoided(e, opts && opts.avoid)));
  }

  /**
   * Fill one slot. Least-recently-done wins (never-done counts as oldest);
   * ties are broken by the seeded rng so "Switch it up" gives a new answer.
   * An anchor slot keeps the exercise it had last time for this split while
   * it has been used fewer than `hold` sessions in a row.
   */
  function pickForSlot(slot, slotIdx, split, sessions, opts) {
    const o = opts || {};
    const cands = candidatesFor(slot, o);
    if (!cands.length) return null;
    const today = o.today;
    if (slot.anchor && !o.reroll) {
      const hold = FRESHNESS[o.freshness] || FRESHNESS.mixed;
      const same = finished(sessions).filter((s) => s.split === split);
      const last = same[0] && (same[0].exercises || []).find((x) => x.slot === slotIdx);
      if (last && cands.some((c) => c.id === last.exId)) {
        let run = 0;
        for (const s of same) {
          const x = (s.exercises || []).find((e) => e.slot === slotIdx);
          if (x && x.exId === last.exId) run++; else break;
        }
        if (run < hold) return BY_ID[last.exId];
        // Held long enough — rotate to anything else.
        const others = cands.filter((c) => c.id !== last.exId);
        if (others.length) return leastRecent(others, sessions, today, o.rng, true, o.bias);
      }
    }
    // An anchor with nothing to go on starts on a staple (the library lists
    // each pattern's staple first) — a first Push day opens on bench press,
    // not a random pick. "Switch it up" (reroll) stays random.
    return leastRecent(cands, sessions, today, o.rng, slot.anchor && !o.reroll, o.bias);
  }

  // bias (optional): muscle groups that are behind this week. A candidate in
  // one of them goes first; with no bias every candidate ties and the order is
  // exactly the least-recent / seeded order it always was.
  function leastRecent(cands, sessions, today, rng, staplesFirst, bias) {
    const r = rng || Math.random;
    const want = Array.isArray(bias) && bias.length ? bias : null;
    const scored = cands.map((c, idx) => ({ c, age: daysSince(c.id, sessions, today), tie: staplesFirst ? idx : r(), pref: want && want.includes(c.muscle) ? 0 : 1 }));
    scored.sort((a, b) => (a.pref - b.pref) || (b.age - a.age) || (a.tie - b.tie));
    return scored[0].c;
  }

  /**
   * The target for one exercise from its last appearance (double progression).
   *   never done           → pick a working weight at RPE 7
   *   every working set hit the top of the range, avg RPE ≤ 8.5 → add weight
   *   any set under the bottom, or a set at RPE ≥ 9.5            → hold weight
   *   otherwise            → same weight, one more rep than the best set
   */
  function baseTarget(exId, repRange, sessions) {
    const ex = BY_ID[exId];
    const [lo, hi] = repRange || [8, 12];
    const h = historyOf(exId, sessions)[0];
    if (!h) return { weight: null, reps: lo, note: 'New — find a weight you could do ' + (hi + 2) + ' times (RPE 7)' };
    const sets = workingSets(h.ex);
    const weights = sets.map((s) => num(s.weight));
    const top = Math.max.apply(null, weights);
    const atTop = sets.filter((s) => num(s.weight) === top);
    const minReps = Math.min.apply(null, atTop.map((s) => num(s.reps)));
    const maxReps = Math.max.apply(null, atTop.map((s) => num(s.reps)));
    const rpes = atTop.map((s) => num(s.rpe)).filter((v) => v > 0);
    const avgRpe = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : 8;
    const grind = rpes.some((v) => v >= 9.5);
    const inc = ex ? ex.inc : 5;
    const repsList = atTop.map((s) => num(s.reps)).join('/');
    const rpeTxt = rpes.length ? ' at RPE ' + (Math.round(avgRpe * 10) / 10) : '';   // only when Jo logged one: no RPE, no mention
    const last = (top > 0 ? top + ' × ' + repsList : repsList + ' reps') + rpeTxt;
    if (minReps >= hi && avgRpe <= 8.5 && !grind) {
      if (inc > 0 && top > 0) return { weight: roundTo(top + inc, inc >= 5 ? 5 : 2.5), reps: lo, note: 'Earned it: +' + inc + ' lb (last ' + last + ')' };
      return { weight: top || null, reps: hi + 1, note: 'Top of the range — add reps or slow the tempo (last ' + last + ')' };
    }
    if (minReps < lo || grind) return { weight: top || null, reps: lo, note: 'Hold ' + (top ? top + ' lb' : 'the weight') + (grind && minReps >= lo ? ' — a set hit RPE 9.5+ (a grind), so own this weight before adding' : ' — own the bottom of the range') + ' (last ' + last + ')' };
    // The best set already reached the top: the job now is every set there.
    if (maxReps >= hi) return { weight: top || null, reps: hi, note: 'Every set to ' + hi + (top ? ' at ' + top + ' lb' : '') + ', then the weight goes up (last ' + last + ')' };
    return { weight: top || null, reps: maxReps + 1, note: 'Beat last time: ' + (top ? top + ' × ' : '') + (maxReps + 1) + ' (last ' + last + ')' };
  }

  // ── stall detection ───────────────────────────────────────────────────
  // If an exercise's best (est. 1RM, or reps for a bodyweight lift) has not
  // beaten the first of its last 3 sessions, it is stalled. targetFor() only
  // REPORTS this (target.stall); nothing about the weight or reps is changed
  // until Jo taps Deload. A session saved with deload:true resets the count
  // (the deload and everything older is ignored), so a deload is not nagged
  // as another stall. Reads through historyOf(), so warm-ups never count.
  const STALL_SESSIONS = 3;
  const DELOAD_PCT = 0.10;
  // A flat run longer than the 3-session window is stronger evidence, so the deload goes deeper (still only a suggestion).
  const DELOAD_DEEP = [{ run: 5, pct: 0.20 }, { run: 4, pct: 0.15 }];
  const setScore = (s) => (num(s.weight) > 0 ? e1rm(s.weight, s.reps) : Math.round(num(s.reps)));
  function bestSetOf(ex) {
    let best = null, score = 0;
    for (const s of workingSets(ex)) { const v = setScore(s); if (v > score) { score = v; best = s; } }
    return best ? { score, weight: num(best.weight), reps: Math.round(num(best.reps)) } : null;
  }
  /**
   * Load moved at the working weight: weight x reps of the working sets at `floor` or heavier (reps alone for bodyweight).
   * Extra sets or reps at the same weight are progress even when the best set is flat; a lighter, higher-rep session is not.
   */
  function setVolume(ex, floor) {
    return workingSets(ex).filter((s) => num(s.weight) >= floor)
      .reduce((a, s) => a + (num(s.weight) > 0 ? num(s.weight) * num(s.reps) : num(s.reps)), 0);
  }
  /** Are the newest `n` sessions flat: no newer best set (e1RM / reps) AND no newer volume at the working weight above the oldest of them? */
  function stalledOver(hist, n) {
    if (hist.length < n) return false;
    const win = hist.slice(0, n);
    const recent = win.map((h) => bestSetOf(h.ex));
    if (recent.some((r) => !r)) return false;
    const oldest = recent[n - 1];
    if (!(oldest.score > 0)) return false;
    const floor = oldest.weight * 0.95;     // the oldest session's working weight, give or take a plate
    const base = setVolume(win[n - 1].ex, floor);
    return recent.slice(0, n - 1).every((r, k) => r.score <= oldest.score && setVolume(win[k].ex, floor) <= base);
  }
  const deloadPctFor = (run) => { const d = DELOAD_DEEP.find((x) => run >= x.run); return d ? d.pct : DELOAD_PCT; };
  function deloadWeightFor(exId, top, platesCfg, pct) {
    const ex = BY_ID[exId];
    if (!ex || !(top > 0)) return null;
    const raw = top * (1 - (pct || DELOAD_PCT));
    let w;
    if (ex.equip === 'barbell') w = platesPerSide(raw, platesCfg).achieved;   // rounds down to a loadable weight
    else { const step = ex.inc >= 5 ? 5 : 2.5; w = roundTo(raw, step); if (w >= top) w -= step; }
    return w > 0 && w < top ? w : null;
  }
  function stallFor(exId, sessions, platesCfg) {
    let hist = historyOf(exId, sessions);                       // newest first, working sets only
    const cut = hist.findIndex((h) => h.ex.deload);
    if (cut >= 0) hist = hist.slice(0, cut);
    if (!stalledOver(hist, STALL_SESSIONS)) return null;
    let run = STALL_SESSIONS;
    while (run < hist.length && stalledOver(hist, run + 1)) run++;
    const recent = hist.slice(0, STALL_SESSIONS).map((h) => bestSetOf(h.ex));
    const best = recent.reduce((a, b) => (b.score > a.score ? b : a));
    const pct = deloadPctFor(run);
    return {
      sessions: STALL_SESSIONS,
      run,                                  // how many sessions in a row have been flat (3 or more)
      depth: Math.round(pct * 100),         // the suggested deload, in percent
      best: { weight: best.weight, reps: best.reps },
      label: best.weight > 0 ? best.weight + ' × ' + best.reps : best.reps + ' reps',
      deloadWeight: deloadWeightFor(exId, topWeight(hist[0].ex), platesCfg, pct),
    };
  }
  const topWeight = (ex) => Math.max.apply(null, workingSets(ex).map((s) => num(s.weight)).concat([0]));

  /** The effort of a finished session's top-weight working sets: the average logged RPE (1 decimal), or null when none was logged. */
  function topRpe(ex) {
    const sets = workingSets(ex);
    if (!sets.length) return null;
    const top = Math.max.apply(null, sets.map((st) => num(st.weight)));
    const rpes = sets.filter((st) => num(st.weight) === top).map((st) => num(st.rpe)).filter((v) => v > 0);
    return rpes.length ? Math.round(rpes.reduce((a, b) => a + b, 0) / rpes.length * 10) / 10 : null;
  }
  /** Top-set RPE of the last n sessions that logged one, oldest first: [{ date, rpe }]. */
  function rpeTrend(exId, sessions, n) {
    const out = [];
    for (const h of historyOf(exId, sessions)) {   // newest first
      const r = topRpe(h.ex);
      if (r != null) out.push({ date: h.date, rpe: r });
      if (out.length >= (n || 6)) break;
    }
    return out.reverse();
  }
  /** "RPE 7 → 7.5 → 8 (getting harder)"; '' until three sessions have an RPE (two points are not a trend). */
  function rpeTrendText(trend) {
    if (!trend || trend.length < 3) return '';
    const d = trend[trend.length - 1].rpe - trend[0].rpe;
    return 'RPE ' + trend.map((t) => t.rpe).join(' → ') + ' (' + (d >= 1 ? 'getting harder' : d <= -1 ? 'getting easier' : 'steady') + ')';
  }

  // ── RPE-to-load ───────────────────────────────────────────────────────
  // A second opinion beside the double-progression target, for lifts whose last session logged an RPE: how heavy
  // did the last top set really feel? Reps in reserve (10 - RPE) turn it into an estimated max (same Epley as
  // e1rm()), and the load that puts the bottom of the rep range at RPE 8 is read back off it, then rounded to a
  // loadable weight. A jump past two increments is capped; a lift where one increment is over 5% of the weight
  // (small dumbbells) adds a rep instead; a top set past 12 reps is too far to trust, so it offers one increment
  // and says it is a guess. No RPE logged, no suggestion. Informational: nothing changes until Jo taps it.
  const GOAL_RPE = 8;
  const RPE_MAX_JUMP = 2;       // increments
  const RPE_BIG_INC = 0.05;     // one increment over this share of the weight: add reps, not load
  const RPE_TRUST_REPS = 12;
  function rpeLoadFor(exId, repRange, sessions, opts) {
    const ex = BY_ID[exId];
    const h = historyOf(exId, sessions)[0];
    if (!ex || !h) return null;
    const lo = (repRange || [8, 12])[0];
    // The heaviest working set with a logged RPE (the "top set"); a bodyweight lift has no load to suggest.
    let top = null;
    for (const s of workingSets(h.ex)) {
      if (num(s.weight) > 0 && num(s.rpe) > 0 && (!top || num(s.weight) > num(top.weight))) top = s;
    }
    if (!top) return null;
    const w = num(top.weight), reps = Math.round(num(top.reps)), rpe = num(top.rpe);
    const inc = ex.inc;
    const from = w + ' × ' + reps + ' at RPE ' + (Math.round(rpe * 10) / 10);
    const step = inc >= 5 ? 5 : 2.5;
    const round = (x) => (ex.equip === 'barbell' ? platesPerSide(x, opts && opts.plates).achieved : roundTo(x, step));
    if (reps > RPE_TRUST_REPS) {          // checked first: past 12 reps the lift wants more load, never more reps
      const next = round(w + inc);
      return { weight: next, reps: lo, goalRpe: GOAL_RPE, confidence: 'low', from,
        note: 'Last top set was ' + reps + ' reps, too many to size from — ' + next + ' lb is a guess (last ' + from + ')' };
    }
    if (inc > 0 && inc / w > RPE_BIG_INC) {
      return { weight: w, reps: reps + 1, goalRpe: GOAL_RPE, confidence: 'ok', from,
        note: 'One ' + inc + ' lb jump is too big at ' + w + ' lb — same weight, ' + (reps + 1) + ' reps (last ' + from + ')' };
    }
    const reserve = Math.min(Math.max(10 - rpe, 0), 4);           // sets logged at RPE < 6 are not trusted past 4 in reserve
    const est = w * (1 + (reps + reserve) / 30);
    let raw = est / (1 + (lo + (10 - GOAL_RPE)) / 30);
    let capped = false;
    if (inc > 0 && raw > w + RPE_MAX_JUMP * inc) { raw = w + RPE_MAX_JUMP * inc; capped = true; }
    const weight = round(raw);
    if (!(weight > 0)) return null;
    return { weight, reps: lo, goalRpe: GOAL_RPE, confidence: capped ? 'capped' : 'ok', from,
      note: weight + ' lb × ' + lo + ' should land at RPE ' + GOAL_RPE + (capped ? ' (capped at two jumps)' : '') + ' (last ' + from + ')' };
  }

  /** The target, plus target.stall when the lift has stalled (informational only). opts: { plates }. */
  function targetFor(exId, repRange, sessions, opts) {
    const t = baseTarget(exId, repRange, sessions);
    const st = stallFor(exId, sessions, opts && opts.plates);
    if (st) t.stall = st;
    return t;
  }
  /** The RPE read of a target, only when it says something different from it (the target is saved with the session; this is not). */
  function rpeAlt(target, exId, repRange, sessions, opts) {
    const r = rpeLoadFor(exId, repRange, sessions, opts);
    return r && target && (r.weight !== target.weight || r.reps !== target.reps) ? r : null;
  }

  /** Next day in the rotation after the last finished session. */
  function nextSplit(sessions, rotation) {
    const rot = ROTATIONS[rotation] || ROTATIONS.ppl;
    const last = finished(sessions).find((s) => rot.includes(s.split));
    if (!last) return rot[0];
    return rot[(rot.indexOf(last.split) + 1) % rot.length];
  }

  /**
   * Build a day. opts: { today:'YYYY-MM-DD', equip:[...], freshness,
   * seed, reroll (true = ignore anchor holds — "Switch it up") }.
   * The same exercise is never used twice in one day.
   */
  function buildSession(split, sessions, opts) {
    const o = Object.assign({ freshness: 'mixed' }, opts || {});
    const def = SPLITS[split] || SPLITS.push;
    const rng = rngFrom(o.seed || 1);
    const used = [];
    const exercises = [];
    def.slots.forEach((slot, i) => {
      const pick = pickForSlot(slot, i, split, sessions, Object.assign({}, o, { rng, exclude: used.concat(o.exclude || []) }));
      if (!pick) return;
      used.push(pick.id);
      const target = targetFor(pick.id, slot.reps, sessions, { plates: o.plates });
      exercises.push({
        exId: pick.id, name: pick.name, slot: i, repRange: slot.reps.slice(), target,
        sets: setsFor(slot, pick.id, target, slot.sets, o),
      });
    });
    return { split, label: def.label, date: o.today, exercises };
  }

  /**
   * "Repeat last <split>": the same lifts, working-set count and per-set weights as the last finished session of that split,
   * reps left blank so the Previous column shows what to beat. Warm-ups are regenerated for the first weight. Lifts that are now
   * on the avoid list, or that need equipment Jo does not have, are skipped (counted in .skipped). Each lift gets a real target
   * (reps to beat, stall check) because the screen reads x.target when a set is ticked without typing reps - history never stores one.
   * -> null when that split was never finished (or nothing usable is left).
   */
  function repeatSession(split, sessions, o) {
    o = o || {};
    const def = SPLITS[split];
    const last = def && finished(sessions).find((s) => s.split === split);
    if (!last) return null;
    const equip = new Set(o.equip && o.equip.length ? o.equip : EQUIP);
    const exercises = [];
    let skipped = 0;
    (last.exercises || []).forEach((ex) => {
      const lib = BY_ID[ex.exId];
      const work = workingSets(ex);
      if (!lib || isAvoided(lib, o.avoid) || !equip.has(lib.equip)) { if (work.length) skipped++; return; }
      if (!work.length) return;
      const slot = def.slots[ex.slot] || null;
      const sets = setsFor(slot, ex.exId, { weight: num(work[0].weight) }, work.length, o);
      let k = 0;
      sets.forEach((st) => {
        if (st.warm) return;
        const w = work[k++];
        st.weight = w.weight === '' || w.weight == null ? '' : num(w.weight);
      });
      const repRange = slot ? slot.reps.slice() : (ex.repRange || []).slice();
      const t = targetFor(ex.exId, repRange, sessions, { plates: o.plates });
      const target = { weight: sets.find((st) => !st.warm).weight, reps: t.reps, note: 'Repeat of ' + last.date + ' - same weights, beat the reps' };
      if (t.stall) target.stall = t.stall;
      exercises.push({ exId: ex.exId, name: ex.name || lib.name, slot: ex.slot, repRange, target, sets });
    });
    return exercises.length ? { split, label: def.label, date: o.today, exercises, repeatOf: last.id, skipped } : null;
  }

  /** Other exercises that could fill this slot today, least-recent first. */
  function swapOptions(split, slotIdx, currentIds, sessions, opts) {
    const def = SPLITS[split];
    const slot = def && def.slots[slotIdx];
    if (!slot) return [];
    const o = opts || {};
    const cands = candidatesFor(slot, Object.assign({}, o, { exclude: currentIds || [] }));
    return cands
      .map((c) => ({ c, age: daysSince(c.id, sessions, o.today) }))
      .sort((a, b) => b.age - a.age || a.c.name.localeCompare(b.c.name))
      .slice(0, o.limit || 5)
      .map((x) => x.c);
  }

  // ── warm-up sets ──────────────────────────────────────────────────────
  // The first heavy compound of a day (the anchor slot) gets warm-up rows
  // ahead of its working sets: the bar, then 40 / 60 / 80% of the first
  // working weight, each rounded DOWN to a weight the plates can make. Each
  // row carries warm:true so nothing that measures work ever counts it.
  const WARM_STEPS = [{ pct: 0.4, reps: 5 }, { pct: 0.6, reps: 3 }, { pct: 0.8, reps: 2 }];
  function warmupSets(exId, workWeight, platesCfg) {
    const ex = BY_ID[exId];
    const w = num(workWeight);
    if (!ex || !ex.compound || w <= 0) return [];
    const barbell = ex.equip === 'barbell';
    const bar = normPlates(platesCfg).bar;
    if (barbell ? w <= bar : w < 20) return [];
    const makeable = (x) => (barbell ? platesPerSide(x, platesCfg).achieved : Math.floor(x / 5) * 5);
    const plan = [];
    if (barbell) plan.push({ weight: bar, reps: 8 });
    for (const st of WARM_STEPS) plan.push({ weight: makeable(w * st.pct), reps: st.reps });
    const rows = [];
    let prev = 0;
    for (const r of plan) {                       // strictly rising, always lighter than the work
      if (r.weight > prev && r.weight < w) { rows.push({ weight: r.weight, reps: r.reps }); prev = r.weight; }
    }
    return rows;
  }

  /** The set rows for one exercise: warm-ups (first compound only) then `count` working sets. */
  function setsFor(slot, exId, target, count, opts) {
    const o = opts || {};
    const w = target && target.weight;
    const work = Array.from({ length: count }, () => ({ reps: '', weight: w == null ? '' : w, rpe: '', done: false }));
    if (!o.warmups || !slot || !slot.anchor || !(num(w) > 0)) return work;
    const warm = warmupSets(exId, w, o.plates).map((r) => ({ reps: '', weight: r.weight, rpe: '', done: false, warm: true, plan: r.reps }));
    return warm.concat(work);
  }

  /**
   * Exercises that fit this slot but are on the avoid list — only ever shown
   * behind an explicit "show anyway" with a warning, never offered by default.
   */
  function avoidedOptions(split, slotIdx, currentIds, opts) {
    const def = SPLITS[split];
    const slot = def && def.slots[slotIdx];
    if (!slot) return [];
    const o = opts || {};
    return candidatesFor(slot, Object.assign({}, o, { exclude: currentIds || [], includeAvoided: true }))
      .filter((e) => isAvoided(e, o.avoid));
  }

  /** Above this many reps the Epley estimate is too rough to call a strength PR. */
  const HIGH_REP = 12;
  const SAME_WEIGHT = 2.5;                       // lb: "the same weight" (plate rounding)

  /**
   * Volume PR: more reps than you have ever done at this weight or heavier — but only
   * where you HAVE done roughly this weight before (a lighter back-off set on a lift you
   * never trained there is not a record). -> { prev, weight } | null
   */
  function repPRCheck(exId, weight, reps, priorSessions) {
    const w = num(weight), r = Math.round(num(reps));
    if (!(r > 0)) return null;
    let seen = false, best = 0;
    for (const h of historyOf(exId, priorSessions)) {
      for (const s of workingSets(h.ex)) {
        const sw = num(s.weight);
        if (sw < w - SAME_WEIGHT) continue;
        if (Math.abs(sw - w) <= SAME_WEIGHT) seen = true;
        best = Math.max(best, Math.round(num(s.reps)));
      }
    }
    return seen && r > best ? { prev: best, weight: w } : null;
  }

  /** New bests in a finished session vs everything before it (est. 1RM up to HIGH_REP reps, plus rep records). */
  function detectPRs(session, priorSessions) {
    const prs = [];
    for (const ex of (session && session.exercises) || []) {
      let best = 0, bestSet = null, repSet = null, repHit = null;
      for (const set of workingSets(ex)) {
        if (set.kind === 'drop') continue;
        if (Math.round(num(set.reps)) <= HIGH_REP) { const v = e1rm(set.weight, set.reps); if (v > best) { best = v; bestSet = set; } }
        const hit = repPRCheck(ex.exId, set.weight, set.reps, priorSessions);
        if (hit && (!repSet || Math.round(num(set.reps)) > Math.round(num(repSet.reps)))) { repSet = set; repHit = hit; }
      }
      const prev = bestE1rm(ex.exId, priorSessions);
      if (best && prev > 0 && best > prev) prs.push({ kind: 'e1rm', exId: ex.exId, name: ex.name, e1rm: best, prev, set: bestSet });
      else if (repSet) prs.push({ kind: 'reps', exId: ex.exId, name: ex.name, reps: Math.round(num(repSet.reps)), weight: repHit.weight, prev: repHit.prev, set: repSet });
    }
    return prs;
  }

  /** detectPRs() output in the shape kept on a finished session (session.prs): no set objects, only valid entries. */
  function storedPRs(list) {
    return (Array.isArray(list) ? list : []).filter((p) => p && typeof p.name === 'string' && typeof p.exId === 'string'
      && ((p.kind === 'e1rm' && num(p.e1rm) > 0) || (p.kind === 'reps' && num(p.reps) > 0)))
      .map((p) => (p.kind === 'e1rm'
        ? { kind: 'e1rm', exId: p.exId, name: p.name, e1rm: num(p.e1rm), prev: num(p.prev) }
        : { kind: 'reps', exId: p.exId, name: p.name, reps: Math.round(num(p.reps)), weight: num(p.weight), prev: num(p.prev) }));
  }

  /**
   * Share of distinct exercises across the last `days` of training — 100%
   * means nothing repeated. Jo's "am I getting repetitive?" number.
   */
  function variety(sessions, todayYmd, days) {
    const win = days || 28;
    let total = 0; const ids = new Set();
    for (const s of finished(sessions)) {
      const [y1, m1, d1] = s.date.split('-').map(Number);
      const [y2, m2, d2] = todayYmd.split('-').map(Number);
      const age = Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
      if (age < 0 || age >= win) continue;
      for (const ex of s.exercises || []) if (workingSets(ex).length) { total++; ids.add(ex.exId); }
    }
    return { total, distinct: ids.size, pct: total ? Math.round(ids.size / total * 100) : 0 };
  }

  // ── readiness check-in ───────────────────────────────────────────────
  // Three taps at the start of a session — sleep, soreness, energy — each
  // 1 (rough) to 3 (great; "Fresh" is 3 for soreness). A total of 4 or less is
  // a rough day: every lift with 3+ untouched working sets drops one set, and a
  // lift that was about to GO UP in weight holds last time's weight instead.
  // It never blocks anything, always shows what it did (and can be undone),
  // and good days change nothing — it never pushes the load up.
  const READY_LOW = 4, READY_GOOD = 8;
  function readiness(rec) {
    const v = (k) => { const n = Math.round(num(rec && rec[k])); return n >= 1 && n <= 3 ? n : 0; };
    const sleep = v('sleep'), sore = v('sore'), energy = v('energy');
    if (!(sleep && sore && energy)) return { complete: false, total: 0, level: null };
    const total = sleep + sore + energy;
    return { complete: true, total, level: total <= READY_LOW ? 'low' : total >= READY_GOOD ? 'good' : 'ok' };
  }

  /**
   * Apply a rough-day check-in to a list of live exercises. Returns copies:
   * { exercises, trimmed, held, changed }. Only touches lifts with nothing
   * logged or typed yet, skips ones already adjusted (x.ready), and marks what
   * it changed so undoReadiness() can put it back exactly. Warm-ups are not
   * working sets: they are never trimmed (and are re-made under a held weight).
   */
  function applyReadiness(exercises, level, sessions, opts) {
    const o = opts || {};
    const list = exercises || [];
    if (level !== 'low') return { exercises: list, trimmed: 0, held: 0, changed: false };
    let trimmed = 0, held = 0;
    const out = list.map((x) => {
      const sets = x.sets || [];
      if (x.ready || sets.some((s) => s.done || num(s.reps) > 0)) return x;
      const work = sets.filter((s) => !s.warm);
      const h = historyOf(x.exId, sessions)[0];
      const lastTop = h ? Math.max.apply(null, workingSets(h.ex).map((s) => num(s.weight)).concat([0])) : 0;
      const tw = num(x.target && x.target.weight);
      const earned = lastTop > 0 && tw > lastTop;
      const trim = work.length >= 3;
      if (!earned && !trim) return x;
      const mark = { trimmed: trim, held: earned, setsWas: work.length, weightWas: x.target ? x.target.weight : null, targetWas: x.target || null };
      let target = x.target;
      let next = sets.map((s) => Object.assign({}, s));
      if (earned) {
        held++;
        target = Object.assign({}, x.target, { weight: lastTop, note: 'Hold ' + lastTop + ' lb today (rough-day check-in) — the bump waits for a better day' });
        next = next.map((s) => (!s.warm && String(s.weight) === String(x.target.weight) ? Object.assign(s, { weight: lastTop }) : s));
        if (next.some((s) => s.warm)) {
          const warm = warmupSets(x.exId, lastTop, o.plates).map((r) => ({ reps: '', weight: r.weight, rpe: '', done: false, warm: true, plan: r.reps }));
          next = warm.concat(next.filter((s) => !s.warm));
        }
      }
      if (trim) {
        trimmed++;
        for (let k = next.length - 1; k >= 0; k--) if (!next[k].warm) { next.splice(k, 1); break; }
      }
      return Object.assign({}, x, { target, sets: next, ready: mark });
    });
    return { exercises: out, trimmed, held, changed: trimmed + held > 0 };
  }

  /** Put back what applyReadiness changed (sets, held weight, target). */
  function undoReadiness(exercises, opts) {
    const o = opts || {};
    return (exercises || []).map((x) => {
      if (!x.ready) return x;
      const m = x.ready;
      let next = (x.sets || []).map((s) => Object.assign({}, s));
      if (m.held) {
        const cur = x.target ? x.target.weight : null;
        next = next.map((s) => (!s.warm && String(s.weight) === String(cur) ? Object.assign(s, { weight: m.weightWas == null ? '' : m.weightWas }) : s));
        if (next.some((s) => s.warm)) {
          const warm = warmupSets(x.exId, m.weightWas, o.plates).map((r) => ({ reps: '', weight: r.weight, rpe: '', done: false, warm: true, plan: r.reps }));
          next = warm.concat(next.filter((s) => !s.warm));
        }
      }
      let work = next.filter((s) => !s.warm).length;
      while (work < m.setsWas) {
        const last = next.filter((s) => !s.warm).slice(-1)[0] || {};
        next.push({ reps: '', weight: last.weight == null ? '' : last.weight, rpe: '', done: false });
        work++;
      }
      const back = Object.assign({}, x, { target: m.targetWas || x.target, sets: next });
      delete back.ready;
      return back;
    });
  }

  // ── weekly balance ────────────────────────────────────────────────────
  // Hard sets (= working sets; warm-ups never count) per muscle group over the
  // last 7 days, plus push : pull. It only speaks up once there is something to
  // read (a session this week and at least 6 sets) — no data, no nagging.
  const LOW_SETS = 4;
  // A "hard" set is a working set that is not an easy one: a logged RPE under 6 is a junk set and is left out of the
  // weekly counts. A set with no RPE logged counts (we never guess it was easy).
  const HARD_RPE = 6;
  const hardSets = (ex) => workingSets(ex).filter((s) => !(num(s.rpe) > 0 && num(s.rpe) < HARD_RPE));
  const PUSH_PATTERNS = ['h_push', 'incline_push', 'v_push', 'chest_iso', 'triceps'];
  const PULL_PATTERNS = ['v_pull', 'h_pull', 'rear_delt', 'biceps'];
  const ageDays = (ymd, todayYmd) => {
    const [y1, m1, d1] = String(ymd).split('-').map(Number);
    const [y2, m2, d2] = String(todayYmd).split('-').map(Number);
    return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
  };
  function balance(sessions, todayYmd, opts) {
    const o = opts || {};
    const days = o.days || 7;
    const by = {}; MUSCLES.forEach((m) => { by[m] = 0; });
    let push = 0, pull = 0, total = 0, count = 0;
    for (const s of finished(sessions)) {
      const age = ageDays(s.date, todayYmd);
      if (!(age >= 0 && age < days)) continue;
      count++;
      for (const ex of s.exercises || []) {
        const lib = BY_ID[ex.exId];
        if (!lib) continue;
        const n = hardSets(ex).length;
        by[lib.muscle] += n; total += n;
        if (PUSH_PATTERNS.includes(lib.pattern)) push += n; else if (PULL_PATTERNS.includes(lib.pattern)) pull += n;
      }
    }
    // A group Jo can't train (equipment, or everything in it is on the avoid list) is never flagged.
    const equip = new Set((o.equip && o.equip.length) ? o.equip : EQUIP);
    const trainable = MUSCLES.filter((m) => EXERCISES.some((e) => e.muscle === m && equip.has(e.equip) && !isAvoided(e, o.avoid)));
    const enough = count > 0 && total >= 6;
    const zero = trainable.filter((m) => by[m] === 0);
    const low = trainable.filter((m) => by[m] > 0 && by[m] < LOW_SETS).sort((a, b) => by[a] - by[b]);
    let tilt = null;
    if (enough && push + pull >= 6) {
      if (pull === 0 || push / pull > 1.5) tilt = 'push';
      else if (push === 0 || pull / push > 1.5) tilt = 'pull';
    }
    return { days, sessions: count, total, byMuscle: by, push, pull, enough, zero: enough ? zero : [], low: enough ? low : [],
      neglected: enough ? zero.concat(low) : [], tilt };
  }

  // ── weekly volume map ─────────────────────────────────────────────────
  // Hard sets per muscle group, the last 7 days against the 7 before, with the
  // common 10-20 sets/week working band. Stored sessions only; a group that
  // can't be trained (equipment / avoid list) is left off, as in balance().
  const VOLUME_BAND = { min: 10, max: 20 };
  const addDays = (ymd, n) => {
    const [y, m, d] = String(ymd).split('-').map(Number);
    const t = new Date(y, m - 1, d + n);
    return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
  };
  function volumeMap(sessions, todayYmd, opts) {
    const now = balance(sessions, todayYmd, opts);
    const prev = balance(sessions, addDays(todayYmd, -7), opts);
    const o = opts || {};
    const equip = new Set((o.equip && o.equip.length) ? o.equip : EQUIP);
    const rows = MUSCLES
      .filter((m) => EXERCISES.some((e) => e.muscle === m && equip.has(e.equip) && !isAvoided(e, o.avoid)))
      .map((m) => {
        const n = now.byMuscle[m], p = prev.byMuscle[m];
        const status = n === 0 ? 'none' : n < VOLUME_BAND.min ? 'under' : n > VOLUME_BAND.max ? 'over' : 'in';
        return { muscle: m, label: MUSCLE_LABELS[m], now: n, prev: p, delta: n - p, status };
      });
    return { band: VOLUME_BAND, rows, nowTotal: now.total, prevTotal: prev.total, nowSessions: now.sessions, prevSessions: prev.sessions,
      enough: now.sessions > 0 && now.total >= 6 };
  }

  // ── the contract with the NBD OS Coach ─────────────────────────────────
  // Two plain exchanges, and neither coach imports the other.
  //   OUT  trainingSignal(): a three-field cut of the training that Daily Success publishes in its snapshot so the OS
  //        Coach's personal half can speak: today's check-in level (low / ok / good, or null until all three
  //        questions are answered), finished workouts in the last 7 days, and whole days since the last one (null
  //        when there is none). No lifts, weights or names leave.
  //   IN   busyFrom(): how many jobs the business has today, read from the counts-only summary the CRM already
  //        leaves in localStorage (nbd_today_summary), under the same rule the Daily Success business tile uses:
  //        this user's, today's, under 12 h old, whole. Anything else reads as nothing.
  function trainingSignal(sessions, rec, todayYmd) {
    const q = readiness(rec);
    let week = 0, idle = null;
    for (const s of finished(sessions)) {
      const age = ageDays(s.date, todayYmd);
      if (!(age >= 0)) continue;                       // a session dated ahead of today is not "last"
      if (idle === null) idle = Math.min(age, 365);
      if (age < 7) week++;
    }
    return { dk: todayYmd, level: q.complete ? q.level : null, week, idle };
  }

  const BUSY_JOBS = 3;
  const BUSY_MAX_AGE = 12 * 3600000;
  function busyFrom(raw, uid, nowMs) {
    if (typeof uid !== 'string' || !uid || typeof raw !== 'string' || !raw) return null;
    let s;
    try { s = JSON.parse(raw); } catch (_) { return null; }
    const whole = (n) => typeof n === 'number' && Math.floor(n) === n && n >= 0 && n <= 9999;
    if (!s || typeof s !== 'object' || Array.isArray(s) || s.v !== 1 || s.uid !== uid) return null;
    if (!whole(s.jobs) || typeof s.asOf !== 'number' || !(s.asOf > 0) || s.asOf > nowMs + 5 * 60000 || nowMs - s.asOf >= BUSY_MAX_AGE) return null;
    const a = new Date(s.asOf), b = new Date(nowMs);
    if (a.getFullYear() !== b.getFullYear() || a.getMonth() !== b.getMonth() || a.getDate() !== b.getDate()) return null;
    return { jobs: s.jobs, busy: s.jobs >= BUSY_JOBS,
      text: s.jobs >= BUSY_JOBS ? s.jobs + ' jobs today. A short session still counts: your first three lifts, then go.' : '' };
  }

  /** Split days that train a muscle group (for "Legs day covers that"). */
  function splitsFor(muscle) {
    return Object.keys(SPLITS).filter((k) => SPLITS[k].slots.some((sl) => patternsOf(sl).some((p) => MUSCLE_OF_PATTERN[p] === muscle)));
  }

  function volume(session) {
    let sets = 0, lbs = 0;
    for (const ex of (session && session.exercises) || []) for (const s of workingSets(ex)) { sets++; lbs += num(s.weight) * num(s.reps); }
    return { sets, lbs: Math.round(lbs) };
  }

  /**
   * The finish screen's "how did it go": total volume against the last finished session of the same split, and each lift's
   * best set (weight x reps; bodyweight lifts by reps). -> { vs: { date, prevLbs, pct } | null, lifts: [{ name, sets, top }] }
   */
  function sessionRecap(session, priorSessions) {
    const vol = volume(session);
    const last = finished(priorSessions).find((s) => s.id !== (session && session.id) && s.split === (session && session.split));
    const lv = last ? volume(last) : null;
    const vs = last && lv.lbs > 0 ? { date: last.date, prevLbs: lv.lbs, pct: Math.round((vol.lbs - lv.lbs) / lv.lbs * 100) } : null;
    const score = (st) => (num(st.weight) > 0 ? num(st.weight) * num(st.reps) : num(st.reps));
    const lifts = ((session && session.exercises) || []).map((ex) => {
      const ws = workingSets(ex);
      if (!ws.length) return null;
      const best = ws.reduce((b, st) => (score(st) > score(b) ? st : b), ws[0]);
      return { name: ex.name || (BY_ID[ex.exId] || {}).name || ex.exId, sets: ws.length, top: prevText({ weight: num(best.weight), reps: Math.round(num(best.reps)) }) };
    }).filter(Boolean);
    return { vs, lifts };
  }

  /** Rows for the day page's old free-text Exercise Log table. */
  function toPageRows(session) {
    return ((session && session.exercises) || []).map((ex) => {
      const ws = workingSets(ex);
      if (!ws.length) return null;
      const top = Math.max.apply(null, ws.map((s) => num(s.weight)));
      const rpes = ws.map((s) => num(s.rpe)).filter((v) => v > 0);
      return {
        name: ex.name,
        sets: String(ws.length),
        reps: ws.map((s) => s.reps).join('/'),
        weight: top ? String(top) : '',
        notes: rpes.length ? 'RPE ' + Math.max.apply(null, rpes) : '',
      };
    }).filter(Boolean);
  }

  /**
   * Local cache ∪ cloud sessions. Same id: the higher `mt` wins (a tie goes
   * to the cloud); a deleted copy on either side removes it. Newest first.
   */
  function mergeSessions(local, cloud) {
    const map = new Map();
    const dead = new Set();
    for (const s of cloud || []) if (s && s.deleted) dead.add(String(s.id));
    for (const s of local || []) if (s && s.deleted) dead.add(String(s.id));
    for (const s of local || []) if (s && !dead.has(String(s.id))) map.set(String(s.id), s);
    for (const s of cloud || []) {
      if (!s || dead.has(String(s.id))) continue;
      const l = map.get(String(s.id));
      if (!l || num(s.mt) >= num(l.mt)) map.set(String(s.id), s);
    }
    return [...map.values()].sort(byDateDesc);
  }

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtW = (w) => String(Math.round(num(w) * 10) / 10);

  /**
   * "Last time (Oct 14): 135×8, 135×8, 135×7" for one lift — the working sets of its
   * most recent finished appearance. null when it was never logged.
   */
  function lastTime(exId, sessions) {
    const h = historyOf(exId, sessions)[0];
    if (!h) return null;
    const sets = workingSets(h.ex).map((s) => ({ weight: num(s.weight), reps: Math.round(num(s.reps)) }));
    const [, m, d] = String(h.date).split('-').map(Number);
    const when = m >= 1 && m <= 12 && d ? MON[m - 1] + ' ' + d : String(h.date);
    const text = sets.map((s) => (s.weight > 0 ? fmtW(s.weight) + '\u00d7' + s.reps : s.reps + ' reps')).join(', ');
    return { date: h.date, sets, text: 'Last time (' + when + '): ' + text };
  }

  /**
   * The Log Book's three-cell row above a lift's sets: Last (top working set last time), Best (best estimated 1RM ever)
   * and Today (the target). Empty strings when there is nothing to show; read-only, never fills a number.
   */
  function snapshotRow(exId, target, sessions) {
    const lt = lastTime(exId, sessions);
    let last = '';
    if (lt && lt.sets.length) {
      const top = lt.sets.reduce((a, s) => (s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps) ? s : a));
      last = top.weight > 0 ? fmtW(top.weight) + '\u00d7' + top.reps : top.reps + ' reps';
    }
    const best = Math.round(bestE1rm(exId, sessions));
    let today = '';
    if (target) {
      const w = num(target.weight);
      today = w > 0 ? fmtW(w) + '\u00d7' + target.reps : (target.reps ? target.reps + ' reps' : '');
    }
    return { last, best: best > 0 ? String(best) : '', today };
  }

  /**
   * Live PR check while a workout is open. Two kinds, one trophy per lift (strength wins):
   *   'e1rm' - a ticked set of up to HIGH_REP reps beats the best estimated 1RM from earlier
   *            finished sessions;
   *   'reps' - a ticked set beats the most reps ever done at that weight or heavier
   *            (so a 20-rep volume set can earn a trophy without a bogus 1RM).
   * Nothing counts until the lift has history to beat.
   * -> { kind, index, prev, e1rm? | reps?, weight? } | null
   */
  function livePR(ex, priorSessions) {
    if (!ex) return null;
    const prevE = bestE1rm(ex.exId, priorSessions);
    // "history" is not "a best 1RM above zero": a bodyweight lift logged at 0 lb has history but no e1RM, and its rep PR must still fire live
    if (!historyOf(ex.exId, priorSessions).length) return null;
    let e = null, r = null;
    (ex.sets || []).forEach((s, j) => {
      if (!s || s.warm || s.kind === 'drop' || s.done !== true || !(num(s.reps) > 0)) return;
      const reps = Math.round(num(s.reps));
      if (prevE > 0 && reps <= HIGH_REP) {
        const v = e1rm(s.weight, s.reps);
        if (v > (e ? e.e1rm : prevE)) e = { kind: 'e1rm', index: j, e1rm: v, prev: prevE };
      }
      const hit = repPRCheck(ex.exId, s.weight, s.reps, priorSessions);
      if (hit && (!r || reps > r.reps)) r = { kind: 'reps', index: j, reps, weight: hit.weight, prev: hit.prev };
    });
    return e || r;
  }

  /**
   * "Previous" for each working set of a lift: the sets of its most recent finished session, in order (warm-ups out).
   * The screen shows set N next to the previous session's set N, like Strong's Previous column.
   * -> [{ weight, reps }] ([] when the lift was never logged)
   */
  function previousSets(exId, sessions) {
    const h = historyOf(exId, sessions)[0];
    if (!h) return [];
    return workingSets(h.ex).map((s) => Object.assign({ weight: num(s.weight), reps: Math.round(num(s.reps)) }, num(s.hold) > 0 ? { hold: Math.round(num(s.hold)) } : {}));
  }
  /** "185 × 5" (bodyweight: "8 reps"). */
  function prevText(p) { return p ? (p.hold > 0 ? (p.weight > 0 ? fmtW(p.weight) + ' lb, ' : '') + p.hold + 's' : p.weight > 0 ? fmtW(p.weight) + '\u00d7' + p.reps : p.reps + ' reps') : ''; }

  /**
   * The workout history list, newest first: one row per finished session with its totals and the PRs it set (each
   * session is compared only with the sessions BEFORE it, so an old PR stays an old PR), plus its working sets as text
   * for the expanded view. limit caps the list (default 60).
   * -> [{ id, date, split, label, sets, lbs, minutes|null, prCount, prs, exercises:[{ exId, name, sets:['185\u00d75', ...] }] }]
   */
  function historyList(sessions, limit) {
    const fin = finished(sessions);
    return fin.slice(0, limit > 0 ? limit : 60).map((s, i) => {
      const v = volume(s);
      // Finish keeps the PRs on the session (storedPRs): read them instead of comparing with every workout before it.
      const kept = Array.isArray(s.prs) ? storedPRs(s.prs) : null;
      const prs = kept && kept.length === s.prs.length ? kept : detectPRs(s, fin.slice(i + 1));
      const mins = num(s.startedAt) > 1e11 && num(s.finishedAt) > num(s.startedAt) ? Math.max(1, Math.round((num(s.finishedAt) - num(s.startedAt)) / 60000)) : null;
      return {
        id: s.id, date: s.date, split: String(s.split || ''), label: SPLITS[s.split] ? SPLITS[s.split].label : String(s.split || 'Workout'),
        sets: v.sets, lbs: v.lbs, minutes: mins, prCount: prs.length, prs,
        exercises: (s.exercises || []).map((ex) => ({ exId: ex.exId, name: ex.name || (BY_ID[ex.exId] || {}).name || ex.exId, sets: workingSets(ex).map((st) => prevText({ weight: num(st.weight), reps: Math.round(num(st.reps)) }) + (setKindLabel(st.kind) ? ' ' + setKindLabel(st.kind) : '')) })).filter((e) => e.sets.length),
      };
    });
  }

  // His own lifts' details (coach-13, 2026-12-03): the muscles, how-to steps and a link. Each is optional and kept only when set,
  // so a lift with none of them stores exactly the old { id, name, pattern, equip, compound } shape.
  const CUSTOM_LIMITS = { primary: 3, secondary: 4, steps: 8, step: 160, link: 300, photo: 120000 };
  const muscleList = (v, cap) => {
    const out = [];
    (Array.isArray(v) ? v : []).forEach((m) => { if (MUSCLES.indexOf(m) > -1 && out.indexOf(m) === -1 && out.length < cap) out.push(m); });
    return out;
  };
  /** How-to steps: an array or text with one step a line -> up to 8 trimmed lines of up to 160 characters (blank lines and "1." / "-" bullets dropped). */
  function normSteps(v) {
    const lines = Array.isArray(v) ? v : String(v == null ? '' : v).split(/\r?\n/);
    return lines.map((s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().replace(/^(\d+[.)]|[-*•])\s*/, '').slice(0, CUSTOM_LIMITS.step)).filter(Boolean).slice(0, CUSTOM_LIMITS.steps);
  }
  /**
   * A how-to link: https://, a dotted host name (no user:password@, no bare "localhost"), an optional port and path, no spaces or
   * quotes, at most 300 characters -> the link as typed (trimmed), or '' (anything else).
   */
  const LINK_RE = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#][^\s<>"'`]*)?$/i;
  function normLink(v) {
    const s = String(v == null ? '' : v).trim();
    return s && s.length <= CUSTOM_LIMITS.link && LINK_RE.test(s) ? s : '';
  }
  /** A lift's photo as stored on this phone: a base64 JPEG / PNG / WebP data URL under ~90 KB, or '' (anything else). */
  function normPhoto(v) {
    const s = String(v == null ? '' : v);
    return s.length <= CUSTOM_LIMITS.photo && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(s) ? s : '';
  }
  /** The photos map ({ id: dataURL }) kept to the lifts that still exist, bad entries dropped. */
  function normPhotos(map, list) {
    const out = {};
    const ids = new Set((Array.isArray(list) ? list : []).map((c) => c && c.id));
    if (map && typeof map === 'object') Object.keys(map).forEach((id) => { const p = normPhoto(map[id]); if (p && ids.has(id)) out[id] = p; });
    return out;
  }
  /**
   * What the "how to" panel shows for one of his lifts: { imgs, steps, primary, secondary, link, level:'' } in the shape of
   * NBDCoachMedia.mediaFor, or null when he has given it nothing to show (no photo, steps, link or muscles of his own).
   */
  function customHow(c, photo) {
    if (!c || String(c.id || '').indexOf('my_') !== 0) return null;
    const img = normPhoto(photo), steps = normSteps(c.steps), link = normLink(c.link);
    const primary = muscleList(c.primary, CUSTOM_LIMITS.primary), secondary = muscleList(c.secondary, CUSTOM_LIMITS.secondary).filter((m) => primary.indexOf(m) === -1);
    if (!img && !steps.length && !link && !primary.length && !secondary.length) return null;
    return { imgs: img ? [img] : [], steps, link, level: '', primary: primary.length ? primary : [MUSCLE_OF_PATTERN[c.pattern]].filter(Boolean), secondary };
  }

  /**
   * Jo's own lifts: { id, name, pattern, equip, compound, primary?, secondary?, steps?, link? }. Unknown patterns / equipment,
   * blank names and duplicates are dropped; ids are forced into the my_ namespace so a stored list can never overwrite a built-in
   * lift. The details are cleaned by the rules above and left off when empty.
   */
  function normCustom(list) {
    const out = [], seen = new Set(), names = new Set();
    (Array.isArray(list) ? list : []).forEach((c) => {
      if (!c || typeof c !== 'object') return;
      const name = String(c.name == null ? '' : c.name).replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!name || !PATTERN_LABELS[c.pattern] || EQUIP.indexOf(c.equip) === -1) return;
      let id = String(c.id || '').replace(/[^a-z0-9_]/g, '');
      if (id.indexOf('my_') !== 0) id = 'my_' + (name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'lift');
      if (names.has(name.toLowerCase())) return;
      let uid = id, k = 2;
      while (seen.has(uid) || (BY_ID[uid] && !BY_ID[uid].custom)) uid = id + '_' + (k++);
      names.add(name.toLowerCase()); seen.add(uid);
      const item = { id: uid, name, pattern: c.pattern, equip: c.equip, compound: !!c.compound };
      const primary = muscleList(c.primary, CUSTOM_LIMITS.primary), secondary = muscleList(c.secondary, CUSTOM_LIMITS.secondary).filter((m) => primary.indexOf(m) === -1);
      const steps = normSteps(c.steps), link = normLink(c.link);
      if (primary.length) item.primary = primary;
      if (secondary.length) item.secondary = secondary;
      if (steps.length) item.steps = steps;
      if (link) item.link = link;
      out.push(item);
    });
    return out;
  }
  /** Replace the custom lifts in the live library (call on load and after every add / remove). -> the cleaned list. */
  function setCustomExercises(list) {
    for (let k = EXERCISES.length - 1; k >= 0; k--) if (EXERCISES[k].custom) { delete BY_ID[EXERCISES[k].id]; EXERCISES.splice(k, 1); }
    const clean = normCustom(list);
    clean.forEach((c) => { const e = X(c.id, c.name, c.pattern, c.equip, c.compound); e.custom = true; e.muscle = (c.primary && c.primary[0]) || MUSCLE_OF_PATTERN[e.pattern]; EXERCISES.push(e); BY_ID[e.id] = e; });
    return clean;
  }

  /**
   * Saved routines: { id, name, split, lifts: [{ exId, name, slot, sets }] } - a workout's lifts and set counts, no weights or reps
   * (starting one builds today's targets from history, like a fresh workout). Junk entries are dropped; at most 30 routines of
   * 20 lifts.
   */
  function normRoutines(list) {
    const out = [], seen = new Set();
    (Array.isArray(list) ? list : []).forEach((r) => {
      if (!r || typeof r !== 'object' || !SPLITS[r.split]) return;
      const name = String(r.name == null ? '' : r.name).replace(/\s+/g, ' ').trim().slice(0, 40);
      const id = String(r.id == null ? '' : r.id).replace(/[^a-zA-Z0-9_]/g, '');
      if (!name || !id || seen.has(id)) return;
      const lifts = (Array.isArray(r.lifts) ? r.lifts : []).map((l) => {
        if (!l || typeof l !== 'object' || !l.exId) return null;
        const n = Math.round(num(l.sets));
        // slot -1: a lift added mid-workout (2026-11-29), in no slot of the day: it keeps no anchor and gets no warm-ups.
        const out = { exId: String(l.exId), name: String(l.name == null ? '' : l.name).slice(0, 60), slot: Number.isInteger(l.slot) && l.slot >= -1 ? l.slot : 0, sets: n >= 1 ? Math.min(10, n) : 3 };
        const rx = rxApi() && rxApi().packRx(l.rx);   // coach-10: the lift's own prescription (sets, rest, tempo, effort, note)
        if (rx) out.rx = rx;
        return out;
      }).filter(Boolean).slice(0, 20);
      if (!lifts.length) return;
      seen.add(id);
      out.push({ id, name, split: r.split, lifts });
    });
    return out.slice(0, 30);
  }
  /** The routine a workout (live or finished) would save as, or null when it has no working sets. */
  function routineFromSession(session, name, id) {
    const lifts = ((session && session.exercises) || []).map((ex) => {
      const n = (ex.sets || []).filter((st) => st && !st.warm).length;   // planned sets count too: a live workout has blank reps
      return n ? Object.assign({ exId: ex.exId, name: ex.name || (BY_ID[ex.exId] || {}).name || ex.exId, slot: ex.slot, sets: n }, ex.rx ? { rx: ex.rx } : {}) : null;
    }).filter(Boolean);
    return normRoutines([{ id, name, split: session && session.split, lifts }])[0] || null;
  }
  /** "Push Day A", "Push Day B", ... the first name not already used. */
  function nextRoutineName(list, split) {
    const base = (SPLITS[split] || {}).label || 'Workout';
    const used = new Set((list || []).map((r) => String(r.name).toLowerCase()));
    for (let k = 0; k < 26; k++) { const n = base + ' ' + String.fromCharCode(65 + k); if (!used.has(n.toLowerCase())) return n; }
    return base + ' ' + ((list || []).length + 1);
  }
  /**
   * Today's workout from a routine: its lifts, with the coach's normal target for each (progression and stall checks), warm-ups
   * regenerated. Lifts that are now avoided, unknown or need equipment Jo does not have are skipped and counted.
   * -> null when nothing usable is left.
   */
  function buildFromRoutine(routine, sessions, o) {
    o = o || {};
    const def = routine && SPLITS[routine.split];
    if (!def) return null;
    const equip = new Set(o.equip && o.equip.length ? o.equip : EQUIP);
    const exercises = [];
    let skipped = 0;
    (routine.lifts || []).forEach((l) => {
      const lib = BY_ID[l.exId];
      if (!lib || isAvoided(lib, o.avoid) || !equip.has(lib.equip)) { skipped++; return; }
      const slot = def.slots[l.slot] || null;
      const repRange = slot ? slot.reps.slice() : [8, 12];
      const target = targetFor(l.exId, repRange, sessions, { plates: o.plates });
      const rx = l.rx && rxApi() && rxApi().packRx(l.rx);
      // A prescription that lists its own sets is used as written (the coach's target fills any weight / reps it leaves blank);
      // one that does not keeps the coach's own sets and warm-ups.
      const sets = rx && rx.sets ? rxApi().liveSets(rx, target, l.sets, []) : setsFor(slot, l.exId, target, l.sets, o);
      exercises.push(Object.assign({ exId: l.exId, name: l.name || lib.name, slot: l.slot, repRange, target, sets }, rx ? { rx } : {}));
    });
    return exercises.length ? { split: routine.split, label: routine.name, date: o.today, exercises, routineId: routine.id, skipped } : null;
  }

  /** Set tags (tap the set number to cycle): normal -> drop set -> to failure -> AMRAP -> normal. Warm-ups are their own thing and never cycle. */
  // AMRAP (as many reps as possible) joined the cycle with the overhaul (coach-10, 2026-12-03): it counts like a working set.
  const SET_KINDS = ['', 'drop', 'fail', 'amrap'];
  const nextSetKind = (k) => SET_KINDS[(Math.max(0, SET_KINDS.indexOf(k)) + 1) % SET_KINDS.length];   // unknown / missing counts as normal
  /** 'D' / 'F' / 'A' / '' - the short mark shown next to the set number and in history. */
  const setKindLabel = (k) => (k === 'drop' ? 'D' : k === 'fail' ? 'F' : k === 'amrap' ? 'A' : '');

  /** What the rest timer does when it hits zero. iPhone Safari has no navigator.vibrate, so sound is the default. */
  const REST_ALERTS = ['both', 'sound', 'vibrate', 'off'];
  function normRestAlert(v) { return REST_ALERTS.indexOf(v) > -1 ? v : 'both'; }
  function restAlertPlan(mode) { const m = normRestAlert(mode); return { sound: m === 'both' || m === 'sound', vibrate: m === 'both' || m === 'vibrate' }; }

  /** A timer length (s) after a set: compounds rest longer. */
  // Rest lengths are his to set (2026-11-29): one for main (compound) lifts, one for the rest, one after a warm-up. Only these
  // steps are offered; anything else stored reads as the default.
  const REST_DEFAULT = { compound: 150, other: 75, warm: 60 };
  const REST_CHOICES = { compound: [90, 120, 150, 180, 240, 300], other: [45, 60, 75, 90, 120], warm: [30, 45, 60, 90] };
  function normRestLen(v) {
    const out = {};
    Object.keys(REST_DEFAULT).forEach((k) => { const n = Math.round(num(v && v[k])); out[k] = REST_CHOICES[k].indexOf(n) > -1 ? n : REST_DEFAULT[k]; });
    return out;
  }
  function restFor(exId, lens) { const e = BY_ID[exId], l = normRestLen(lens); return e && e.compound ? l.compound : l.other; }
  /**
   * The rest he really took (2026-11-29): each ticked set carries `at` (ms), and the rest before a working set is the time since the
   * set ticked before it. A gap over 20 minutes is a break, not rest, and is left out. -> { count, avg, longest } in seconds, or null.
   */
  const REST_BREAK = 20 * 60;
  function restStats(session) {
    const ticks = [];
    for (const ex of (session && session.exercises) || []) for (const st of (ex && ex.sets) || []) if (st && st.done !== false && num(st.at) > 0) ticks.push({ at: num(st.at), warm: !!st.warm });
    ticks.sort((a, b) => a.at - b.at);
    const gaps = [];
    for (let k = 1; k < ticks.length; k++) {
      if (ticks[k].warm) continue;
      const g = Math.round((ticks[k].at - ticks[k - 1].at) / 1000);
      if (g > 0 && g <= REST_BREAK) gaps.push(g);
    }
    if (!gaps.length) return null;
    return { count: gaps.length, avg: Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length), longest: Math.max.apply(null, gaps) };
  }

  const api = {
    EXERCISES, BY_ID, EQUIP, SPLITS, ROTATIONS, FRESHNESS, PATTERN_LABELS,
    MUSCLES, MUSCLE_LABELS, LOW_SETS, balance, volumeMap, VOLUME_BAND, splitsFor, READY_LOW, READY_GOOD, readiness, applyReadiness, undoReadiness,
    DEFAULT_PLATES, PLATE_SIZES, normPlates, platesPerSide, warmupSets, setsFor, stallFor, STALL_SESSIONS, rpeLoadFor, rpeAlt, HARD_RPE, hardSets, trainingSignal, busyFrom, normAvoid, isAvoided, avoidedOptions, rngFrom, e1rm, historyOf, bestE1rm, lastTime, livePR, repPRCheck, HIGH_REP, previousSets, prevText, historyList, storedPRs, REST_ALERTS, normRestAlert, restAlertPlan, daysSince, candidatesFor, pickForSlot, targetFor,
    nextSplit, buildSession, repeatSession, snapshotRow, SET_KINDS, nextSetKind, setKindLabel, topRpe, rpeTrend, rpeTrendText, normRoutines, routineFromSession, nextRoutineName, buildFromRoutine, normCustom, setCustomExercises, CUSTOM_LIMITS, normSteps, normLink, normPhoto, normPhotos, customHow, swapOptions, detectPRs, variety, volume, sessionRecap, toPageRows, restFor, mergeSessions, REST_DEFAULT, REST_CHOICES, normRestLen, restStats,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoach = api;
})(typeof window !== 'undefined' ? window : null);
