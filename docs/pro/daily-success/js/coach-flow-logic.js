/**
 * coach-flow-logic.js - the warm-up before a workout and the cool-down after it (Workout Coach overhaul, batch 5: coach-14,
 * 2026-12-03).
 *
 * Joe asked for every workout to feel complete. The coach now opens each workout with a short warm-up and closes it with a
 * cool-down, both picked for the muscles the day's lifts work, and both his to change:
 *   - each move is ticked off, or run in order by the workout clock ("Guide me": one move after another, each side on its own)
 *   - a move can be taken out, added from the list below, or written by him (a name and how long)
 *   - the block's length (short / standard / long) and whether it shows at all are settings
 *   - "Make this my usual warm-up" keeps his list; every workout then starts from it instead of the coach's picks
 *
 * A move: { id, name, secs? | reps?, side (each side), cue, muscles }. Exactly one of secs / reps. His own moves have an id own_...
 *
 *   MOVES                    the built-in moves, warm-up (kind 'warm') and cool-down (kind 'cool')
 *   build(kind, muscles, o)  the block for a workout: o.len 'short'|'std'|'long', o.list (his usual list, if he kept one)
 *   normItem / normList      a move / a list cleaned (limits below); his own moves keep their own name and dose
 *   dose(item)               '30 s', '30 s each side', '10 reps', '8 each side'
 *   itemSecs / totalSecs     how long a move / a block takes (a rep counts 3 s, at least 20 s a move)
 *   clockOf(items, title)    the workout clock that guides a block: a 'flow' clock (coach-timer-logic.js), one step a move
 *                            (a side move is two steps), and stepOf[] = which move each step belongs to
 *   ownItem(name, secs)      one of his own moves, or null
 *
 * Pure: no DOM, no storage. Exposed as window.NBDCoachFlow and module.exports (tests). Nothing here is medical advice; the cues
 * are the plain coaching cues for well-known moves.
 */
(function (root) {
  'use strict';

  const LIMITS = { items: 12, name: 40, cue: 100, secs: [5, 300], reps: [1, 50] };
  const LENS = { short: { warm: 3, cool: 3 }, std: { warm: 5, cool: 4 }, long: { warm: 7, cool: 6 } };
  const M = (id, kind, name, dose, muscles, cue, side) => Object.assign({ id, kind, name, muscles, cue, side: !!side }, dose);
  // Muscle groups are the coach's nine (workout-coach-logic.js MUSCLES); 'all' marks a whole-body opener / closer, always first.
  const MOVES = [
    M('w_jacks', 'warm', 'Jumping jacks', { secs: 60 }, ['all'], 'Easy pace - just get warm and breathing'),
    M('w_arm_circles', 'warm', 'Arm circles', { secs: 30 }, ['shoulders', 'chest'], 'Small to big, then reverse'),
    M('w_band_pull', 'warm', 'Band pull-aparts', { reps: 15 }, ['back', 'shoulders'], 'Arms straight, squeeze the shoulder blades'),
    M('w_scap_pushup', 'warm', 'Scap push-ups', { reps: 10 }, ['chest', 'back'], 'Arms locked, let the chest sink and push away'),
    M('w_pushup_dog', 'warm', 'Push-up to down dog', { reps: 6 }, ['chest', 'shoulders', 'triceps'], 'One easy push-up, then hips up and back'),
    M('w_cat_cow', 'warm', 'Cat-cow', { reps: 8 }, ['back', 'core'], 'Slow, one breath each way'),
    M('w_worlds_greatest', 'warm', "World's greatest stretch", { reps: 4 }, ['hams', 'quads', 'back'], 'Lunge, elbow to instep, then rotate up', true),
    M('w_bw_squat', 'warm', 'Bodyweight squats', { reps: 12 }, ['quads', 'hams'], 'Sit between the heels, chest up'),
    M('w_leg_swings', 'warm', 'Leg swings', { reps: 10 }, ['hams', 'quads'], 'Hold a wall, swing front to back', true),
    M('w_glute_bridge', 'warm', 'Glute bridges', { reps: 12 }, ['hams', 'core'], 'Squeeze at the top for a second'),
    M('w_calf_raise', 'warm', 'Calf raises', { reps: 15 }, ['calves'], 'Full stretch at the bottom'),
    M('w_dead_bug', 'warm', 'Dead bugs', { reps: 6 }, ['core'], 'Low back stays flat on the floor', true),
    M('w_band_curl', 'warm', 'Light band curls', { reps: 15 }, ['biceps'], 'Easy, just blood flow'),
    M('w_band_pushdown', 'warm', 'Light band push-downs', { reps: 15 }, ['triceps'], 'Elbows pinned, easy'),
    M('c_walk', 'cool', 'Easy walk and slow breathing', { secs: 60 }, ['all'], 'In through the nose, long breath out'),
    M('c_child', 'cool', "Child's pose", { secs: 45 }, ['back', 'shoulders'], 'Reach long, let the hips sink back'),
    M('c_doorway', 'cool', 'Doorway chest stretch', { secs: 30 }, ['chest', 'shoulders'], 'Forearm on the frame, step through gently', true),
    M('c_cross_body', 'cool', 'Cross-body shoulder stretch', { secs: 30 }, ['shoulders', 'back'], 'Pull the arm across, shoulder down', true),
    M('c_overhead_tri', 'cool', 'Overhead triceps stretch', { secs: 30 }, ['triceps'], 'Elbow up, hand down the back', true),
    M('c_wall_biceps', 'cool', 'Wall biceps stretch', { secs: 30 }, ['biceps', 'chest'], 'Palm on the wall behind you, turn away', true),
    M('c_lat_hang', 'cool', 'Lat stretch on a rack', { secs: 30 }, ['back'], 'Hold the upright, sit the hips back', true),
    M('c_quad', 'cool', 'Standing quad stretch', { secs: 30 }, ['quads'], 'Knees together, hips forward', true),
    M('c_hamstring', 'cool', 'Hamstring stretch', { secs: 30 }, ['hams'], 'Hinge with a flat back, no bouncing', true),
    M('c_pigeon', 'cool', 'Pigeon stretch', { secs: 45 }, ['hams'], 'Square the hips, breathe into it', true),
    M('c_calf_wall', 'cool', 'Calf stretch on a wall', { secs: 30 }, ['calves'], 'Back heel down, knee straight', true),
    M('c_cobra', 'cool', 'Cobra', { secs: 30 }, ['core', 'back'], 'Hips stay down, shoulders away from the ears'),
  ];
  const BY_ID = Object.create(null);
  MOVES.forEach((m) => { BY_ID[m.id] = m; });

  const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
  const clean = (v, cap) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, cap);

  /** A move cleaned: a built-in id takes the built-in move (his dose, if it is valid, wins); his own needs a name and a dose. */
  function normItem(it) {
    if (!it || typeof it !== 'object') return null;
    const base = BY_ID[it.id];
    const secs = int(it.secs, LIMITS.secs[0], LIMITS.secs[1]), reps = secs == null ? int(it.reps, LIMITS.reps[0], LIMITS.reps[1]) : null;
    if (base) {
      const out = { id: base.id, name: base.name, side: base.side, cue: base.cue };
      if (secs != null) out.secs = secs; else if (reps != null) out.reps = reps; else if (base.secs) out.secs = base.secs; else out.reps = base.reps;
      return out;
    }
    const name = clean(it.name, LIMITS.name), id = String(it.id || '');
    if (!name || !/^own_[a-z0-9_]{1,40}$/.test(id) || (secs == null && reps == null)) return null;
    const out = { id, name, side: !!it.side, cue: clean(it.cue, LIMITS.cue) };
    if (secs != null) out.secs = secs; else out.reps = reps;
    return out;
  }
  /** A list of moves cleaned: bad ones and repeats dropped, 12 at most. */
  function normList(list) {
    const out = [], seen = new Set();
    (Array.isArray(list) ? list : []).forEach((it) => { const n = normItem(it); if (n && !seen.has(n.id) && out.length < LIMITS.items) { seen.add(n.id); out.push(n); } });
    return out;
  }
  /** One of his own moves from a name and a length in seconds, or null. */
  function ownItem(name, secs) {
    const nm = clean(name, LIMITS.name);
    if (!nm) return null;
    const slug = nm.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'move';
    return normItem({ id: 'own_' + slug, name: nm, secs });
  }

  /**
   * The block for a workout. kind 'warm' | 'cool'; muscles = the groups the day's lifts work (first = most). The whole-body move
   * opens it; then the moves that work most of today's groups; then the rest of the kind as filler, in list order. His usual list
   * (o.list, cleaned) replaces the coach's picks entirely. Every move starts not done.
   */
  function build(kind, muscles, o) {
    const opts = o || {};
    const own = normList(opts.list);
    if (own.length) return own.map((it) => Object.assign({}, it, { done: false }));
    const want = (LENS[opts.len] || LENS.std)[kind === 'cool' ? 'cool' : 'warm'];
    const mus = Array.isArray(muscles) ? muscles : [];
    const pool = MOVES.filter((m) => m.kind === (kind === 'cool' ? 'cool' : 'warm'));
    const score = (m) => m.muscles.reduce((a, g) => { const k = mus.indexOf(g); return a + (k === -1 ? 0 : mus.length - k); }, 0);
    const first = pool.filter((m) => m.muscles.indexOf('all') > -1);
    const rest = pool.filter((m) => m.muscles.indexOf('all') === -1).map((m, k) => ({ m, s: score(m), k })).sort((a, b) => b.s - a.s || a.k - b.k).map((x) => x.m);
    return first.concat(rest).slice(0, want).map((m) => Object.assign(normItem(m), { done: false }));
  }

  function dose(it) {
    if (!it) return '';
    if (it.secs != null) return it.secs + ' s' + (it.side ? ' each side' : '');
    return it.reps + (it.side ? ' each side' : it.reps === 1 ? ' rep' : ' reps');
  }
  /** Seconds a move takes (a rep counts 3 s, a move at least 20 s; each side counts twice). */
  function itemSecs(it) {
    if (!it) return 0;
    const one = it.secs != null ? it.secs : Math.max(20, (it.reps || 0) * 3);
    return one * (it.side ? 2 : 1);
  }
  function totalSecs(items) { return (Array.isArray(items) ? items : []).reduce((a, it) => a + itemSecs(it), 0); }

  /**
   * The workout clock that guides a block, move by move: { clock: { kind:'flow', title, steps:[{ name, work }], rest, prep },
   * stepOf: [index of the move each step belongs to] }. Only the moves not yet done; a side move is two steps (left, then right).
   * null when every move is done.
   */
  function clockOf(items, title) {
    const steps = [], stepOf = [];
    (Array.isArray(items) ? items : []).forEach((it, k) => {
      if (!it || it.done) return;
      const work = it.secs != null ? it.secs : Math.max(20, (it.reps || 0) * 3);
      const what = it.secs != null ? it.name : it.name + ' x ' + it.reps;
      if (it.side) { steps.push({ name: what + ', left', work }, { name: what + ', right', work }); stepOf.push(k, k); }
      else { steps.push({ name: what, work }); stepOf.push(k); }
    });
    if (!steps.length) return null;
    return { clock: { kind: 'flow', title: clean(title, 30) || 'Flow', steps, rest: 5, prep: 5 }, stepOf };
  }

  const api = { LIMITS, LENS, MOVES, BY_ID, normItem, normList, ownItem, build, dose, itemSecs, totalSecs, clockOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachFlow = api;
})(typeof window !== 'undefined' ? window : null);
