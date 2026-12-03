/**
 * coach-timer-logic.js - workout clocks (Workout Coach overhaul, batch 3: coach-12, 2026-12-03).
 *
 * Joe asked for "times" to be his to set. Batch 1 gave every lift its own rest; this gives the clocks a gym actually uses:
 *   hold      one timed effort (a plank, a wall sit): { kind:'hold', work }
 *   emom      every minute (or every N seconds) on the minute, R rounds: { kind:'emom', every, rounds }
 *   amrap     as many rounds as possible in M minutes: { kind:'amrap', minutes }
 *   interval  work W s / rest R s, N rounds: { kind:'interval', work, rest, rounds }
 *   tabata    the classic 20 s on / 10 s off x 8 (an interval with fixed numbers)
 *   flow      a run of named steps, each its own length, a short changeover between (coach-14: the warm-up and cool-down,
 *             "Guide me"): { kind:'flow', title, steps:[{ name, work }], rest }. Not offered in the Timer picker (KINDS).
 * Every clock starts with a short "get ready" count (prep, 0-15 s; a hold 3 s, the rest 10 s by default).
 *
 * The clock is a pure function of elapsed time: phaseAt(clock, seconds) says what is happening now, cuesBetween says which beeps
 * fall between two ticks (so a tick that runs late, or a phone that slept, never doubles or skips a "go"). Pause / resume is the
 * screen's job: it passes the seconds the clock has actually run.
 *
 * Pure: no DOM, no timers, no clock of its own. Exposed as window.NBDCoachTimer and module.exports (tests).
 */
(function (root) {
  'use strict';

  const KINDS = ['hold', 'emom', 'amrap', 'interval', 'tabata'];
  const KIND_LABELS = { hold: 'Hold', emom: 'EMOM', amrap: 'AMRAP', interval: 'Intervals', tabata: 'Tabata' };
  const LIMITS = { work: [5, 3600], rest: [0, 600], rounds: [1, 60], minutes: [1, 60], every: [10, 300], prep: [0, 15] };
  const PRESETS = [
    { kind: 'emom', every: 60, rounds: 10 }, { kind: 'amrap', minutes: 12 }, { kind: 'interval', work: 40, rest: 20, rounds: 8 },
    { kind: 'tabata' }, { kind: 'hold', work: 60 },
  ];

  const int = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt; };
  const FLOW = { steps: 30, name: 60, title: 30, rest: [0, 30] };
  const words = (v, cap) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, cap);

  /** A clean clock, or null for an unknown kind. Out-of-range numbers fall back to the kind's default, never to a silly clock. */
  function normClock(c) {
    if (c && c.kind === 'flow') {
      const steps = (Array.isArray(c.steps) ? c.steps : []).map((s) => ({ name: words(s && s.name, FLOW.name), work: int(s && s.work, LIMITS.work[0], 600, null) }))
        .filter((s) => s.name && s.work != null).slice(0, FLOW.steps);
      if (!steps.length) return null;
      return { kind: 'flow', title: words(c.title, FLOW.title) || 'Flow', steps, rest: int(c.rest, FLOW.rest[0], FLOW.rest[1], 5), prep: int(c.prep, LIMITS.prep[0], LIMITS.prep[1], 5) };
    }
    if (!c || KINDS.indexOf(c.kind) === -1) return null;
    const L = LIMITS, prep = int(c.prep, L.prep[0], L.prep[1], c.kind === 'hold' ? 3 : 10);
    switch (c.kind) {
      case 'hold': return { kind: 'hold', work: int(c.work, L.work[0], L.work[1], 60), prep };
      case 'emom': return { kind: 'emom', every: int(c.every, L.every[0], L.every[1], 60), rounds: int(c.rounds, L.rounds[0], L.rounds[1], 10), prep };
      case 'amrap': return { kind: 'amrap', minutes: int(c.minutes, L.minutes[0], L.minutes[1], 12), prep };
      case 'tabata': return { kind: 'tabata', work: 20, rest: 10, rounds: 8, prep };
      default: return { kind: 'interval', work: int(c.work, L.work[0], L.work[1], 40), rest: int(c.rest, L.rest[0], L.rest[1], 20), rounds: int(c.rounds, L.rounds[0], L.rounds[1], 8), prep };
    }
  }

  /** The clock as a list of segments in seconds from the start: [{ phase:'prep'|'work'|'rest', round, from, to }]. */
  function segments(clock) {
    const c = normClock(clock);
    if (!c) return [];
    const out = [];
    let t = 0;
    const add = (phase, round, len) => { if (len > 0) { out.push({ phase, round, from: t, to: t + len }); t += len; } };
    add('prep', 0, c.prep);
    if (c.kind === 'hold') add('work', 1, c.work);
    else if (c.kind === 'amrap') add('work', 1, c.minutes * 60);
    else if (c.kind === 'emom') for (let r = 1; r <= c.rounds; r++) add('work', r, c.every);
    else if (c.kind === 'flow') c.steps.forEach((s, k) => { add('work', k + 1, s.work); if (k < c.steps.length - 1) add('rest', k + 1, c.rest); });
    else for (let r = 1; r <= c.rounds; r++) { add('work', r, c.work); if (r < c.rounds) add('rest', r, c.rest); }   // no rest after the last round
    return out;
  }
  /** Seconds the whole clock runs, the get-ready count included. */
  function totalSecs(clock) { const s = segments(clock); return s.length ? s[s.length - 1].to : 0; }
  /** Seconds of work (what a finished clock logs as done; the get-ready count and the rests are not work). */
  function workSecs(clock) { return segments(clock).filter((s) => s.phase === 'work').reduce((a, s) => a + s.to - s.from, 0); }
  function rounds(c) { return c.kind === 'flow' ? c.steps.length : c.kind === 'emom' || c.kind === 'interval' || c.kind === 'tabata' ? c.rounds : 1; }
  /** A flow's step name for round r (1-based), '' for any other clock or a round out of range. */
  function stepName(clock, r) { const c = normClock(clock); return c && c.kind === 'flow' && c.steps[r - 1] ? c.steps[r - 1].name : ''; }

  /**
   * What is happening `sec` seconds in: { phase:'prep'|'work'|'rest'|'done', round, rounds, left (s in this phase), elapsed, total,
   * progress (0-1 of the whole clock) }. Before 0 reads as the start; past the end reads as done.
   */
  function phaseAt(clock, sec) {
    const c = normClock(clock), segs = segments(c);
    if (!c || !segs.length) return null;
    const total = segs[segs.length - 1].to, t = Math.max(0, Number(sec) || 0);
    const base = { rounds: rounds(c), total, elapsed: Math.min(t, total), progress: Math.min(1, t / total) };
    if (t >= total) return Object.assign(base, { phase: 'done', round: rounds(c), left: 0 });
    const s = segs.find((x) => t >= x.from && t < x.to);
    return Object.assign(base, { phase: s.phase, round: s.round, left: Math.ceil(s.to - t) });
  }

  /**
   * The cues that fall in (a, b] seconds: [{ at, kind:'go'|'rest'|'tick'|'done', round, n? }] (n: the 3-2-1 number). 'go' when work starts, 'rest' when a rest
   * starts, 'tick' at 3, 2 and 1 seconds before any phase ends, 'done' at the end. A late tick (b - a over a second) gets every cue it
   * passed, in order; a cue is never given twice because (a, b] never overlaps the next call's window.
   */
  function cuesBetween(clock, a, b) {
    const segs = segments(clock);
    if (!segs.length || !(b > a)) return [];
    const total = segs[segs.length - 1].to, out = [];
    const inWin = (t) => t > a && t <= b;
    segs.forEach((s, k) => {
      if (k > 0 && inWin(s.from)) out.push({ at: s.from, kind: s.phase === 'work' ? 'go' : 'rest', round: s.round });
      for (const n of [3, 2, 1]) if (s.to - s.from > n && inWin(s.to - n)) out.push({ at: s.to - n, kind: 'tick', n, round: s.round });
    });
    if (inWin(total)) out.push({ at: total, kind: 'done', round: segs[segs.length - 1].round });
    if (a < 0 && b >= 0 && segs[0].phase === 'work') out.unshift({ at: 0, kind: 'go', round: segs[0].round });   // no get-ready count: go at once
    return out.sort((x, y) => x.at - y.at);
  }

  /** '1:05', '12:00', '0:07' */
  function mmss(s) { const n = Math.max(0, Math.ceil(Number(s) || 0)); return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0'); }

  /** 'EMOM 10 min', 'AMRAP 12 min', 'Intervals 40/20 x 8', 'Tabata 20/10 x 8', 'Hold 1:00' */
  function label(clock) {
    const c = normClock(clock);
    if (!c) return '';
    if (c.kind === 'hold') return 'Hold ' + mmss(c.work);
    if (c.kind === 'flow') return c.title + ' ' + mmss(workSecs(c));
    if (c.kind === 'amrap') return 'AMRAP ' + c.minutes + ' min';
    if (c.kind === 'emom') return c.every === 60 ? 'EMOM ' + c.rounds + ' min' : 'Every ' + mmss(c.every) + ' x ' + c.rounds;
    return KIND_LABELS[c.kind] + ' ' + c.work + '/' + c.rest + ' × ' + c.rounds;
  }

  /** The words said or shown for a cue: 'Go', 'Round 3 of 8', 'Rest', '3', 'Done'. */
  function cueText(cue, clock) {
    const c = normClock(clock);
    if (!cue || !c) return '';
    if (cue.kind === 'tick') return String(cue.n || '');
    if (cue.kind === 'done') return 'Done';
    if (cue.kind === 'rest') return c.kind === 'flow' && c.steps[cue.round] ? 'Next: ' + c.steps[cue.round].name : 'Rest';
    if (c.kind === 'flow') return stepName(c, cue.round) || 'Go';
    return rounds(c) > 1 ? 'Round ' + cue.round + ' of ' + rounds(c) : 'Go';
  }

  /**
   * What a finished (or stopped) clock leaves on the workout: { kind, label, secs (work done), planned (work planned), rounds?, at }.
   * ranSec = seconds the clock ran (get-ready included); extraRounds = AMRAP rounds he counted (0-999, optional).
   */
  function logEntry(clock, ranSec, at, extraRounds) {
    const c = normClock(clock);
    if (!c) return null;
    const segs = segments(c), t = Math.max(0, Number(ranSec) || 0);
    const done = segs.filter((s) => s.phase === 'work').reduce((a, s) => a + Math.max(0, Math.min(t, s.to) - s.from), 0);
    const out = { kind: c.kind, label: label(c), secs: Math.round(done), planned: workSecs(c), at: Number(at) || 0 };
    const p = phaseAt(c, t);
    if (c.kind === 'amrap') { const r = int(extraRounds, 0, 999, null); if (r != null) out.rounds = r; }
    else if (rounds(c) > 1) out.rounds = p.phase === 'done' ? rounds(c) : Math.max(0, p.round - (p.phase === 'work' ? 1 : 0));
    return out;
  }

  const api = { KINDS, KIND_LABELS, LIMITS, PRESETS, normClock, segments, totalSecs, workSecs, phaseAt, cuesBetween, mmss, label, cueText, logEntry, stepName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachTimer = api;
})(typeof window !== 'undefined' ? window : null);
