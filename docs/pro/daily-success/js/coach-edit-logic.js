/**
 * coach-edit-logic.js - changing a finished workout after the fact (Workout Coach, 2026-11-29 audit, expansion 1).
 *
 * A mistyped weight (2250 for 225) or a junk session used to skew the best 1RM, PRs, stall checks, targets and the volume map for
 * good: the only fix was hand-editing storage. The screen (workout-coach.js) offers Edit and a two-tap Delete on a history row;
 * these are the rules it follows. Pure: no DOM, no storage, no clock (now comes in). The coach comes in as `C` (window.NBDCoach).
 *
 *   draftOf(session)                 -> the editable copy the screen types into: every number as a string, the note as text
 *   applyEdit(session, draft, now)   -> { ok, error, session }  the edited session, or a plain-words reason it cannot be saved
 *   replaceSession(all, edited, C, now) -> { sessions, changed }  history with the edit in place, PRs of later workouts redone
 *   removeSession(all, id, C, now)   -> { sessions, tomb, changed } | null  history without it, its tombstone, PRs redone
 *   recomputePRs(all, exIds, fromDate, C, now) -> { sessions, changed }
 *   suspectSets(session, prior, C)   -> [{ exId, name, weight, reps, was }]  "is this right?" at Finish
 *
 * Rules it keeps
 *   - Targets, stalls, Previous, the volume map and the charts read the history every time, so fixing the history fixes them.
 *     The one thing kept on a workout is its PR list (session.prs, written at Finish so the history list never recomputes it).
 *     A PR is measured against everything BEFORE it, so an edit or a delete can change the PRs of later workouts of the same
 *     lifts: those are recomputed, and only the ones that really changed are returned (each with a newer mt, so the change wins
 *     every merge on every device). A workout saved before session.prs existed has none and is left alone (the list works its
 *     PRs out when it is drawn).
 *   - An edit never makes a set up: a set left without reps is an error, not a silent drop. High-rep sets are kept as typed
 *     (Joe's volume days: never capped). Warm-ups are not edited here; they stay as they were.
 *   - The same limits as the importer (workout-import-logic.js LIMITS): reps 1-1000, weight 0-2500 lb or blank (bodyweight),
 *     RPE blank or 6-10 in the logger's steps, a note of at most 500 characters.
 *   - A delete is a tombstone { id, deleted: true, mt }: NBDCoach.mergeSessions drops a session whose copy on either side is
 *     deleted, so once the cloud holds the tombstone no device brings the workout back.
 *
 * Exposed as window.NBDCoachEdit and module.exports (tests).
 */
(function (root) {
  'use strict';

  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const RPES = ['6', '7', '7.5', '8', '8.5', '9', '9.5', '10'];
  const LIMITS = { reps: 1000, lb: 2500, note: 500 };
  const str = (v) => (v == null ? '' : String(v));
  const cleanNote = (t) => str(t).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, LIMITS.note);
  const nextMt = (s, now) => Math.max(num(now), num(s && s.mt) + 1);
  const working = (ex) => ((ex && ex.sets) || []).filter((s) => s && !s.warm && s.done !== false && num(s.reps) > 0);
  // Newest first, the order NBDCoach keeps (date, then finish time).
  const byDateDesc = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (num(b.finishedAt) - num(a.finishedAt)));
  const finishedList = (all) => (all || []).filter((s) => s && !s.deleted && s.finishedAt).sort(byDateDesc);

  /** The editable copy: { id, notes, exercises: [{ k, exId, name, sets: [{ weight, reps, rpe, warm?, kind? }] }] } (strings). */
  function draftOf(session) {
    const s = session || {};
    return {
      id: str(s.id), date: str(s.date), notes: str(s.notes),
      exercises: (s.exercises || []).map((ex, k) => ({
        k, exId: str(ex && ex.exId), name: str((ex && ex.name) || (ex && ex.exId)),
        // j: the set's place in the stored workout (a warm-up is put back exactly as it was stored)
        sets: ((ex && ex.sets) || []).map((st, j) => (st ? Object.assign({ j, weight: str(st.weight), reps: str(st.reps), rpe: str(st.rpe) },
          st.warm ? { warm: true } : {}, st.kind ? { kind: st.kind } : {}, st.at ? { at: st.at } : {}) : null)).filter(Boolean),
      })),
    };
  }

  // One working set as it will be stored, or a reason it cannot be.
  function cleanSet(st, label) {
    const rTxt = str(st.reps).trim(), wTxt = str(st.weight).trim(), pTxt = str(st.rpe).trim();
    if (!rTxt) return { error: label + ' has no reps. Type them, or remove the set.' };
    const reps = Number(rTxt);
    if (!isFinite(reps) || reps < 1 || reps > LIMITS.reps) return { error: label + ': reps must be a number from 1 to ' + LIMITS.reps + '.' };
    let weight = '';
    if (wTxt) {
      weight = Number(wTxt);
      if (!isFinite(weight) || weight < 0 || weight > LIMITS.lb) return { error: label + ': weight must be a number from 0 to ' + LIMITS.lb + ' lb.' };
      weight = Math.round(weight * 100) / 100;
    }
    if (pTxt && RPES.indexOf(String(Number(pTxt))) === -1) return { error: label + ': RPE must be blank or one of ' + RPES.join(', ') + '.' };
    const out = { reps: Math.round(reps), weight, rpe: pTxt ? Number(pTxt) : '', done: true };
    if (st.kind === 'drop' || st.kind === 'fail') out.kind = st.kind;
    if (num(st.at) > 0) out.at = num(st.at);
    return { set: out };
  }

  /**
   * The draft applied to its session. A lift with every set removed is dropped (and a superset flag that pointed at it goes with
   * it). -> { ok: true, session } | { ok: false, error }
   */
  function applyEdit(session, draft, now) {
    if (!session || !draft || str(session.id) !== str(draft.id)) return { ok: false, error: 'That workout is not in your history any more.' };
    const orig = session.exercises || [];
    const kept = [];
    for (const dx of draft.exercises || []) {
      const base = orig[dx.k];
      if (!base) continue;
      const sets = [];
      let n = 0;
      for (const st of dx.sets || []) {
        if (st.warm) { const o = (base.sets || [])[st.j]; if (o && o.warm) sets.push(Object.assign({}, o)); continue; }
        n++;
        const c = cleanSet(st, (base.name || dx.name) + ' set ' + n);
        if (c.error) return { ok: false, error: c.error };
        sets.push(c.set);
      }
      if (!sets.some((st) => !st.warm)) continue;   // every working set removed: the lift goes
      kept.push({ k: dx.k, ex: Object.assign({}, base, { sets }) });
    }
    if (!kept.length) return { ok: false, error: 'A workout needs at least one set. Delete the workout instead.' };
    // pair = "superset with the next lift": it only stands when that next lift is still the one it was.
    const exercises = kept.map((e, n) => {
      const x = Object.assign({}, e.ex);
      if (x.pair && !(kept[n + 1] && kept[n + 1].k === e.k + 1)) delete x.pair;
      return x;
    });
    const out = Object.assign({}, session, { exercises, mt: nextMt(session, now) });
    const note = cleanNote(draft.notes);
    if (note) out.notes = note; else delete out.notes;
    return { ok: true, session: out };
  }

  /**
   * Redo session.prs on every finished workout from `fromDate` on that holds one of `exIds`, each against the workouts before it.
   * Only workouts that already keep a PR list are touched. -> { sessions (same order, changed ones replaced), changed: [...] }
   */
  function recomputePRs(all, exIds, fromDate, C, now) {
    const want = new Set((exIds || []).map(String));
    const fin = finishedList(all);
    const swap = new Map();
    for (let i = fin.length - 1; i >= 0; i--) {   // oldest first, so a recomputed workout is the "before" of the next one
      const s = swap.get(String(fin[i].id)) || fin[i];
      if (!Array.isArray(s.prs) || str(s.date) < str(fromDate) || !(s.exercises || []).some((x) => x && want.has(String(x.exId)))) continue;
      const prior = fin.slice(i + 1).map((p) => swap.get(String(p.id)) || p);
      const fresh = C.storedPRs(C.detectPRs(s, prior));
      if (JSON.stringify(fresh) === JSON.stringify(C.storedPRs(s.prs))) continue;
      swap.set(String(s.id), Object.assign({}, s, { prs: fresh, mt: nextMt(s, now) }));
    }
    const changed = [...swap.values()];
    return { sessions: (all || []).map((s) => (s && swap.has(String(s.id)) ? swap.get(String(s.id)) : s)), changed };
  }

  const liftIds = (s) => ((s && s.exercises) || []).map((x) => x && x.exId).filter(Boolean);

  /** History with `edited` in place of its old copy, and the PRs of later workouts of its lifts (old and new) redone. */
  function replaceSession(all, edited, C, now) {
    const old = (all || []).find((s) => s && str(s.id) === str(edited.id));
    if (!old) return null;
    const list = (all || []).map((s) => (s === old ? edited : s));
    const prs = C.storedPRs(C.detectPRs(edited, finishedList(list).filter((p) => p !== edited && byDateDesc(p, edited) > 0)));
    const own = Object.assign({}, edited, { prs });
    const withOwn = list.map((s) => (s === edited ? own : s));
    const r = recomputePRs(withOwn, liftIds(old).concat(liftIds(edited)), str(edited.date), C, now);
    const changed = [r.sessions.find((s) => s && str(s.id) === str(edited.id))].concat(r.changed.filter((s) => str(s.id) !== str(edited.id)));
    return { sessions: r.sessions, changed };
  }

  /** History without workout `id`, its tombstone, and the PRs of later workouts of its lifts redone. null when it is not there. */
  function removeSession(all, id, C, now) {
    const old = (all || []).find((s) => s && str(s.id) === str(id));
    if (!old) return null;
    const rest = (all || []).filter((s) => s !== old);
    const r = recomputePRs(rest, liftIds(old), str(old.date), C, now);
    return { sessions: r.sessions, tomb: { id: old.id, deleted: true, mt: nextMt(old, now) }, changed: r.changed };
  }

  /**
   * "Is this right?": a working set far above anything the lift has done (1.5x its heaviest weight and at least 50 lb more), or
   * 1000 lb and up on a lift with no history. One entry per lift, its heaviest such set. Only ever a question: nothing is changed.
   */
  function suspectSets(session, prior, C) {
    const out = [];
    for (const ex of (session && session.exercises) || []) {
      let was = 0;
      for (const h of C.historyOf(ex.exId, prior)) for (const st of working(h.ex)) was = Math.max(was, num(st.weight));
      let worst = null;
      for (const st of working(ex)) {
        const w = num(st.weight);
        const odd = was > 0 ? (w >= was * 1.5 && w - was >= 50) : w >= 1000;
        if (odd && (!worst || w > worst.weight)) worst = { exId: ex.exId, name: ex.name || ex.exId, weight: w, reps: Math.round(num(st.reps)), was };
      }
      if (worst) out.push(worst);
    }
    return out;
  }

  const api = { RPES, LIMITS, cleanNote, draftOf, applyEdit, recomputePRs, replaceSession, removeSession, suspectSets };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachEdit = api;
})(typeof window !== 'undefined' ? window : null);
