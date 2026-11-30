/**
 * coach-restore-logic.js - bring workouts back from a backup file (Workout Coach, 2026-11-29 audit, expansion 7, restore half).
 *
 * Export was one-way: the JSON backup (the Workout app's "Full backup", or Daily Success's "Download my data") could not be loaded
 * back. This reads either file and plans a restore through the coach's own history merge (NBDCoach.mergeSessions), so a restore is
 * idempotent: the same file twice adds nothing. Pure: no DOM, no storage, no clock. The coach comes in as o.coach.
 *
 *   planRestore(text, local, o)  o: { coach, tomb:[ids deleted on this device], now }
 *     -> { ok, error, total, add:[...], newer:[...], same, older, deletedHere, skipped, lines:[plain words], canApply }
 *   applyRestore(local, plan, o) o: { coach, edit (NBDCoachEdit, optional), now }
 *     -> { sessions (the whole list, newest first), changed:[sessions to push] }
 *
 * Rules it keeps
 *   - Only finished workouts come back. A tombstone or a workout still in progress in the file is skipped; a restore never deletes.
 *   - The merge decides: a workout not here is added; the same workout here is left alone; a copy in the file with a NEWER mt
 *     (edited on another device after this one last saw it) replaces the older copy here; an older copy in the file never wins.
 *   - A workout deleted on this device stays deleted (its tombstone may not be in the cloud yet; it would be taken out again).
 *     One whose delete has already synced is taken out again by the next sync, and this device cannot see which: the dry run says so.
 *   - A restored workout is never copied into a day page's Exercise Log again: "not in the log yet" (inLog false) is dropped,
 *     because the backup may be older than the copy (2026-11-29 review).
 *   - Anything that is not a workout the coach can read is skipped and counted: no id, no date, no lifts, or a set that is not a
 *     number. Nothing is made up or repaired. Sizes are capped (10 MB, 5000 workouts).
 *   - The PR list a workout keeps (session.prs) is worked out against the workouts before it, so a restored older workout can change
 *     the PRs of later ones: when NBDCoachEdit is on the page they are redone (only the ones that change are returned). Redoing a PR
 *     list never changes a workout's mt: a fresh mt would let an old backup copy beat a newer copy in the cloud (2026-11-29 review).
 *
 * Exposed as window.NBDCoachRestore and module.exports (tests).
 */
(function (root) {
  'use strict';

  const LIMITS = { bytes: 10 * 1024 * 1024, sessions: 5000 };
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const ID = /^[\w.:-]{1,80}$/;
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const numOrBlank = (v) => v === '' || v == null || isNum(v);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // One workout from the file as the coach stores it, or null when it is not one.
  function clean(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || s.deleted) return null;
    if (!(typeof s.id === 'string' || isNum(s.id)) || !ID.test(String(s.id))) return null;
    if (typeof s.date !== 'string' || !DAY.test(s.date) || !(isNum(s.finishedAt) && s.finishedAt > 0)) return null;
    if (!Array.isArray(s.exercises) || !s.exercises.length) return null;
    for (const ex of s.exercises) {
      if (!ex || typeof ex !== 'object' || typeof ex.exId !== 'string' || !ex.exId || !Array.isArray(ex.sets)) return null;
      for (const st of ex.sets) if (!st || typeof st !== 'object' || !numOrBlank(st.reps) || !numOrBlank(st.weight)) return null;
    }
    const out = Object.assign({}, s);
    delete out._uid; delete out._updatedAt; delete out.deletedAt;
    // inLog false in a backup may be stale: the lifts can be on the day page since (a delete leaves those rows). Without the field a
    // workout is never copied into a day page again, the rule for the sessions saved before the field existed (workout-coach.js).
    if (out.inLog === false) delete out.inLog;
    if (!isNum(out.mt)) out.mt = s.finishedAt;
    return out;
  }

  function planRestore(text, local, o) {
    const opt = o || {};
    const C = opt.coach;
    const plan = { ok: false, error: null, total: 0, add: [], newer: [], same: 0, older: 0, deletedHere: 0, skipped: 0, lines: [], canApply: false };
    const raw = String(text == null ? '' : text);
    if (!C || typeof C.mergeSessions !== 'function') { plan.error = 'The coach did not load. Reopen the app and try again.'; return plan; }
    if (raw.length > LIMITS.bytes) { plan.error = 'That file is too big to be a workout backup.'; return plan; }
    let data;
    try { data = JSON.parse(raw.replace(/^﻿/, '')); } catch (_) { plan.error = 'That file is not a backup (it is not JSON). Choose the .json file from Export.'; return plan; }
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.sessions) ? data.sessions : null);
    if (!list) { plan.error = 'That file has no workouts in it. Choose the Full backup (.json) from Export.'; return plan; }
    if (list.length > LIMITS.sessions) { plan.error = 'That file holds more than ' + LIMITS.sessions + ' workouts; it is not one of these backups.'; return plan; }
    const here = new Map((local || []).filter((s) => s && s.id != null).map((s) => [String(s.id), s]));
    const dead = new Set((opt.tomb || []).map((t) => String(t && typeof t === 'object' ? t.id : t)));
    const seen = new Set();
    for (const item of list) {
      if (item && item.deleted) continue;   // a tombstone in the file: never a reason to delete or add anything
      const s = clean(item);
      if (!s) { plan.skipped++; continue; }
      const id = String(s.id);
      if (seen.has(id)) continue;
      seen.add(id);
      plan.total++;
      if (dead.has(id)) { plan.deletedHere++; continue; }
      const cur = here.get(id);
      if (!cur || cur.deleted) { plan.add.push(s); continue; }
      const a = Number(s.mt) || 0, b = Number(cur.mt) || 0;
      if (a > b) plan.newer.push(s);
      else if (a < b) plan.older++;
      else plan.same++;
    }
    plan.ok = true;
    plan.canApply = plan.add.length + plan.newer.length > 0;
    const L = plan.lines;
    L.push(plural(plan.total, 'workout', 'workouts') + ' in this file.');
    if (plan.add.length) L.push(plural(plan.add.length, 'workout is', 'workouts are') + ' not on this device and will be added.');
    // A delete that has reached the cloud wins every later sync (NBDCoach.mergeSessions), and this device cannot tell which ones did:
    // said plainly before he taps Restore (2026-11-29 review), instead of a workout that comes back and then goes again.
    if (plan.add.length) L.push('If one of them was deleted and that delete has synced, it cannot come back this way: the next sync takes it out again.');
    if (plan.newer.length) L.push(plural(plan.newer.length, 'newer copy replaces', 'newer copies replace') + ' an older one here.');
    if (plan.same + plan.older) L.push(plural(plan.same + plan.older, 'workout is', 'workouts are') + ' already here and stay as they are.');
    if (plan.deletedHere) L.push(plural(plan.deletedHere, 'workout you deleted stays', 'workouts you deleted stay') + ' deleted.');
    if (plan.skipped) L.push(plural(plan.skipped, 'entry is', 'entries are') + ' not a finished workout and will be skipped.');
    if (!plan.canApply) L.push('Nothing to restore: everything in it is already here.');
    return plan;
  }

  function applyRestore(local, plan, o) {
    const opt = o || {};
    const C = opt.coach;
    const incoming = ((plan && plan.add) || []).concat((plan && plan.newer) || []);
    // mergeSessions(a, b): on the same id the higher mt wins and a tie goes to b, so what is here wins every tie.
    let sessions = C.mergeSessions(incoming, local || []);
    const ids = new Set(incoming.map((s) => String(s.id)));
    let changed = sessions.filter((s) => s && ids.has(String(s.id)));
    const E = opt.edit;
    if (E && typeof E.recomputePRs === 'function' && changed.length) {
      const from = changed.map((s) => s.date).sort()[0];
      const lifts = [...new Set(changed.flatMap((s) => (s.exercises || []).map((x) => x && x.exId).filter(Boolean)))];
      const r = E.recomputePRs(sessions, lifts, from, C, opt.now || 0);
      // recomputePRs stamps each redone workout with a fresh mt. Here that would make an old backup copy (or a later workout on a
      // phone whose history lags the cloud) look newer than the cloud's copy, and the sync would push it over a real edit made
      // elsewhere (2026-11-29 review). A PR list is derived data: the redone list is kept, with the mt the workout already had.
      const mtWas = new Map(sessions.filter((s) => s && s.id != null).map((s) => [String(s.id), s.mt]));
      const keepMt = (s) => (s && mtWas.has(String(s.id)) ? Object.assign({}, s, { mt: mtWas.get(String(s.id)) }) : s);
      const redone = new Set(r.changed.map((s) => String(s.id)));
      sessions = r.sessions.map((s) => (s && redone.has(String(s.id)) ? keepMt(s) : s));
      r.changed = r.changed.map(keepMt);
      const byId = new Map(changed.map((s) => [String(s.id), s]));
      r.changed.forEach((s) => byId.set(String(s.id), s));
      changed = [...byId.values()].map((s) => sessions.find((x) => x && String(x.id) === String(s.id)) || s);
    }
    return { sessions, changed };
  }

  const api = { LIMITS, planRestore, applyRestore };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachRestore = api;
})(typeof window !== 'undefined' ? window : null);
