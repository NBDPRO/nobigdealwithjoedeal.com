/**
 * workout-coach.js — the Workout Coach screen (Daily Success, tracker revamp
 * Phase 1). The rules — rotation, targets, PRs, variety — are all in
 * workout-coach-logic.js (window.NBDCoach); this file is only the screen.
 *
 * Flow: the day page's Fitness section gets a Coach card → "Start today's
 * workout" builds the next day in Jo's rotation → a full-screen, one-handed
 * logger (weight / reps / RPE per set, ✓ starts the rest timer, Swap, Switch
 * it up) → Finish saves the session (localStorage + users/{uid}/ds_workouts via
 * ds-firebase-sync.js), reports PRs, and writes the lifts into the day page's
 * old Exercise Log so everything that reads that table keeps working.
 *
 * Loaded as a classic script after app.js. No inline handlers (CSP): one
 * delegated click/input/change listener on [data-coach-action] /
 * [data-coach-field].
 */
(function () {
  'use strict';
  if (window.NBDCoachUI) return;

  const C = () => window.NBDCoach;
  const SESS = 'nbd_ds_workouts';
  const LIVE = 'nbd_ds_coach_live';
  const CFG = 'nbd_ds_coach';
  const CUSTOM = 'nbd_ds_coach_custom';   // [{ id, name, pattern, equip, compound, primary?, secondary?, steps?, link? }] - Jo's own lifts, synced
  // { id: dataURL } - photos of his own lifts (coach-13). This phone only, never synced: a photo is far bigger than the rest of
  // his settings together. Shrunk to 360 px and re-encoded on the phone, which also drops the camera's EXIF (GPS) data.
  const CXPHOTO = 'nbd_ds_coach_custom_photo';
  const ROUTINES = 'nbd_ds_coach_routines';   // [{ id, name, split, lifts: [{ exId, name, slot, sets }] }] - this device
  const READY = 'nbd_ds_coach_ready';   // { 'YYYY-MM-DD': { sleep, sore, energy } } — one per day, this device only
  const NOTES = 'nbd_ds_coach_notes';   // { exId: { 'YYYY-MM-DD': 'note' } } - synced like the other coach settings
  const REST = 'nbd_ds_coach_rest';   // { until, label } - the running rest timer, this device only (so a reload or a closed coach does not lose it)
  // [{ id, mt }] - workouts deleted from the history that the cloud has not been told about yet (this device; 2026-11-29). Until it
  // holds the tombstone, a sync would bring its copy back, so every refresh takes them out again and tries the push.
  const TOMB = 'nbd_ds_workouts_tomb';
  const E = () => window.NBDCoachEdit;   // coach-edit-logic.js: edit / delete a finished workout
  // coach-4 (2026-11-30): the whole-program fatigue check and deload week, cardio and bodyweight volume, sharing and deep links,
  // and the CSV import. Each screen part shows only when its logic file loaded.
  const F = () => window.NBDCoachFatigue;   // coach-fatigue-logic.js
  const K = () => window.NBDCoachCardio;    // coach-cardio-logic.js
  const S = () => window.NBDWorkoutShare;   // workout-share-logic.js
  const I = () => window.NBDWorkoutImport;  // workout-import-logic.js
  const M = () => window.NBDCoachMedia;     // coach-media-logic.js: demo photos, steps, the body map (absent: no pictures)
  const A = () => window.NBDCoachAI;        // coach-ai-logic.js: the counts sent for the AI read, and its no-answer lines (absent: no AI card)
  const RX = () => window.NBDCoachRx;        // coach-rx-logic.js: a lift's own prescription (absent: the coach decides everything)
  const Z = () => window.NBDCoachViz;       // coach-viz-logic.js: consistency map, streak, PR line (absent: none of them)
  const WEIGHTS = 'nbd_ds_weights';   // imported weigh-ins { 'YYYY-MM-DD': lb } (weight-import-ui.js); day pages hold the typed ones
  const isDkStr = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  // coach-5 (2026-11-30): his own rotations, split days and gym profiles (coach-program-logic.js). settings.program inside nbd_ds_coach
  // is the source of truth once that file is loaded; rotation / equip / plates are kept in step with it for an older copy of the app.
  const Pg = () => window.NBDCoachProgram;
  // His own days and rotations are registered in the coach's tables (labels, swaps, Repeat last and routines read them there).
  let progKey = null;
  function registerProgram(prog) {
    const key = JSON.stringify([prog.days, prog.rotations]);
    if (key === progKey) return;
    progKey = key;
    const t = Pg().coachTables(prog, { coach: C() });
    Object.keys(C().SPLITS).forEach((k) => { if (/^day_/.test(k)) delete C().SPLITS[k]; });
    Object.keys(C().ROTATIONS).forEach((k) => { if (/^rot_/.test(k)) delete C().ROTATIONS[k]; });
    Object.assign(C().SPLITS, t.SPLITS); Object.assign(C().ROTATIONS, t.ROTATIONS);
  }
  // Joe's wording (2026-11-14): shown once at first use, always in the coach settings.
  const SAFETY = 'Not medical advice. Stop if something hurts.';
  const RPES = ['6', '7', '7.5', '8', '8.5', '9', '9.5', '10'];

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } };
  // true when the write landed. Callers that must not lose data (finish) check it; the rest may ignore it.
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (_) { return false; } };
  const today = () => (typeof window.todayKey === 'function' ? window.todayKey() : new Date().toISOString().slice(0, 10));
  const toast = (m) => { if (typeof window.toast === 'function') window.toast(m); };
  const toastErr = (m) => { if (typeof window.toastErr === 'function') window.toastErr(m); else toast(m); };
  const fmtDay = (ymd) => { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };

  const fromSettings = new WeakSet();
  function settings() { const out = settingsOf(); fromSettings.add(out); return out; }
  // While one of his own rotations is in use, the rotation an older copy of the app reads stays the built-in stored (else Push / Pull / Legs).
  function legacyRotation(r) {
    if (!/^rot_/.test(String(r))) return r;
    const was = (readJson(CFG, {}) || {}).rotation;
    return C().ROTATIONS[was] && !/^rot_/.test(String(was)) ? was : 'ppl';
  }
  // coach-18: Dark unless he picked Light. Read straight from storage on every draw (cheap: no program migration).
  const themeOf = (s) => (s && s.theme === 'light' ? 'light' : 'dark');
  function settingsOf() {
    const s = readJson(CFG, {}) || {};
    // a settings object from before coach-5 gets its program here, in memory (migrate is lossless); it is stored with the next save
    const prog = Pg() ? Pg().migrate(s, { coach: C() }).program : null;
    let gym = null;
    if (prog) { registerProgram(prog); gym = Pg().profileOpts(prog, { coach: C() }); }
    return {
      rotation: prog ? prog.rotation : C().ROTATIONS[s.rotation] ? s.rotation : 'ppl',
      freshness: C().FRESHNESS[s.freshness] ? s.freshness : 'mixed',
      equip: gym && gym.equip.length ? gym.equip : Array.isArray(s.equip) && s.equip.length ? s.equip.filter((e) => C().EQUIP.includes(e)) : C().EQUIP.slice(),
      avoid: C().normAvoid(s.avoid),
      plates: gym && gym.plates ? C().normPlates(gym.plates) : C().normPlates(s.plates),
      ...(prog ? { program: prog } : {}),
      warmups: s.warmups !== false,
      // coach-14: the warm-up and cool-down blocks (on unless turned off), their length, and his usual lists ([] = the coach picks)
      warmBlock: s.warmBlock !== false,
      coolBlock: s.coolBlock !== false,
      flowLen: ['short', 'std', 'long'].indexOf(s.flowLen) > -1 ? s.flowLen : 'std',
      warmList: FL() ? FL().normList(s.warmList) : [],
      coolList: FL() ? FL().normList(s.coolList) : [],
      restAlert: C().normRestAlert(s.restAlert),
      voice: s.voice === true,   // spoken cues (rest over, PR): off until he turns it on (coach-8, 2026-12-02)
      theme: themeOf(s),   // coach-18: the logger's look, 'dark' (default) or 'light'
      guided: s.guided === true,   // coach-16: a new workout opens in "Guide me" (one set at a time) - the way he left the last one
      restLen: C().normRestLen ? C().normRestLen(s.restLen) : { compound: 150, other: 75, warm: 60 },   // rest lengths, seconds (2026-11-29)
      noteSeen: s.noteSeen === true,   // the safety line was dismissed (first use only; always in settings)
      readyCheck: s.readyCheck !== false,   // ask "How are you today?" at the top of a new workout (off: never asked)
      setupDone: s.setupDone === true,   // the three-step first-run setup was finished or skipped (2026-11-29)
      workoutsPerWeek: window.NBDWeeklyTargets ? window.NBDWeeklyTargets.normWeekly(s.workoutsPerWeek) : (s.workoutsPerWeek == null ? null : s.workoutsPerWeek),
      // the lighter weeks he started (coach-fatigue-logic.js normDeloadWeeks) and the day he last said "Not now" to the suggestion
      deloadWeeks: F() ? F().normDeloadWeeks(s.deloadWeeks) : (Array.isArray(s.deloadWeeks) ? s.deloadWeeks : []),
      fatigueSnooze: isDkStr(s.fatigueSnooze) ? s.fatigueSnooze : '',
    };
  }
  function saveSettings(s) {
    // The gym in use takes the equipment and plates just chosen; the rotation chosen is put in use. Then the old fields follow it.
    // Only for an object settings() made: a raw stored object (the setup's flag) carries the legacy rotation, not a choice of his.
    if (Pg() && s && s.program && fromSettings.has(s)) {
      const o = { coach: C() };
      let prog = s.program;
      const gym = prog.profiles.find((g) => g.id === prog.profile);
      if (gym) prog = Pg().upsertProfile(prog, { id: gym.id, name: gym.name, equip: s.equip, plates: s.plates }, o);
      prog = Pg().choose(prog, { rotation: s.rotation }, o);
      s = Pg().withProgram(Object.assign({}, s, { rotation: legacyRotation(s.rotation) }), prog, o);
    }
    // Keys this screen does not know (a newer copy of the app wrote them, e.g. his own days and gyms) are kept, not dropped by the save.
    const was = readJson(CFG, {});
    writeJson(CFG, Object.assign({}, was && typeof was === 'object' && !Array.isArray(was) ? was : {}, s));
    // During the first-run setup, unless the cloud has been read for this account (and held no coach settings), the write is not
    // stamped: an unstamped copy never beats a cloud copy, so a setup done signed out cannot replace his real settings on sign-in.
    if (setupStep && !cloudSynced()) return;
    if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(CFG);
  }
  // The whole history is one JSON string. One logger render asks for it dozens of times (every set row, every lift), so the parsed
  // array is kept for as long as the stored string is the same one; any write (Finish, a sync merge, another tab) changes the string.
  // Nothing may change the array or the sessions in it in place: build a new one, as setInLog and Finish do.
  let sessRaw = null, sessList = null;
  function sessions() {
    let raw = null;
    try { raw = localStorage.getItem(SESS); } catch (_) { raw = null; }
    if (sessList && raw === sessRaw) return sessList;
    let v = null;
    try { v = JSON.parse(raw); } catch (_) { v = null; }
    sessRaw = raw; sessList = v || [];
    return sessList;
  }
  const nextDayOf = (s) => (Pg() && s.program ? Pg().nextDay(sessions(), s.program, { coach: C() }) : C().nextSplit(sessions(), s.rotation));
  // Hard sets per muscle group over the last 7 days (warm-ups excluded), for the nudge.
  function weekBalance() { const s = settings(); return C().balance(sessions(), today(), { equip: s.equip, avoid: s.avoid }); }
  // Weekly volume map: a bar per muscle (this week), a tick for last week, the 10-20 band shaded.
  // Drawn as SVG attributes (no inline style, so it is CSP-proof).
  // The window (week / 30d / 90d / all) is a per-device viewing choice (volume-range-logic.js); the chips only show once there is anything to read.
  const VOL_RANGE = 'nbd_ds_vol_range';
  const volRange = () => { try { const r = localStorage.getItem(VOL_RANGE); return window.NBDVolumeRange && window.NBDVolumeRange.RANGES.some((x) => x.id === r) ? r : 'week'; } catch (_) { return 'week'; } };
  const RANGE_TXT = { week: 'sets this week', '30d': 'sets a week, last 30 days', '90d': 'sets a week, last 90 days', all: 'sets a week, all time' };
  function volumeHtml() {
    const s = settings();
    const VR = window.NBDVolumeRange, o = { equip: s.equip, avoid: s.avoid };
    const range = VR ? volRange() : 'week';
    const v = VR ? VR.volumeRange(sessions(), today(), range, Object.assign({ coach: C() }, o)) : C().volumeMap(sessions(), today(), o);
    const anything = VR ? (range === 'all' ? v : VR.volumeRange(sessions(), today(), 'all', Object.assign({ coach: C() }, o))).enough : v.enough;
    if (!anything) return '';
    const chips = VR ? '<div class="pg-chips">' + VR.RANGES.map((r) => '<button type="button" class="pg-chip' + (r.id === range ? ' on' : '') + '" data-coach-action="vol-range" data-range="' + r.id + '" aria-pressed="' + (r.id === range) + '">' + esc(r.label) + '</button>').join('') + '</div>' : '';
    if (!v.enough) return '<div class="wc-vol"><div class="wc-bal-h">Volume map</div>' + chips + '<div class="wc-bal-note">Not enough finished sets in this window yet.</div></div>';
    const cap = Math.max(v.band.max + 4, ...v.rows.map((r) => Math.max(r.now, r.prev || 0)));
    const pc = (n) => Math.min(100, Math.round(n / cap * 100));
    const rows = v.rows.map((r) => {
      const vs = range === 'week' ? 'last week' : 'the window before';
      const diff = r.delta == null ? '' : ', ' + (r.delta === 0 ? 'same as ' + vs : (r.delta > 0 ? '+' : '') + r.delta + ' vs ' + vs);
      const label = esc(r.label + ' ' + r.now + (range === 'week' ? ' sets' : ' sets a week') + diff);
      return '<div class="wc-vol-row"><span class="wc-vol-l">' + esc(r.label) + '</span>'
        + '<svg class="wc-vol-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label="' + label + '">'
        + '<rect class="wc-vol-track" x="0" y="0" width="100" height="10"/>'
        + '<rect class="wc-vol-band" x="' + pc(v.band.min) + '" y="0" width="' + (pc(v.band.max) - pc(v.band.min)) + '" height="10"/>'
        + '<rect class="wc-vol-fill ' + r.status + '" x="0" y="2" width="' + pc(r.now) + '" height="6"/>'
        + (r.prev == null ? '' : '<rect class="wc-vol-prev" x="' + Math.max(0, pc(r.prev) - 1) + '" y="0" width="1.5" height="10"/>') + '</svg>'
        + '<span class="wc-vol-n">' + r.now + '</span></div>';
    }).join('');
    return '<div class="wc-vol"><div class="wc-bal-h">Volume map, ' + RANGE_TXT[range] + '</div>' + chips + rows
      + '<div class="wc-bal-note">Shaded: ' + v.band.min + '-' + v.band.max + ' sets a week.' + (v.hasPrev === false ? '' : ' Tick: ' + (range === 'week' ? 'last week' : 'the window before') + '.') + '</div></div>';
  }
  function balanceHtml() {
    const b = weekBalance();
    if (!b.enough) { const vh = volumeHtml(); return vh ? '<div class="wc-bal">' + vh + '</div>' : ''; }
    const chips = C().MUSCLES.map((m) => `<span class="wc-bal-chip${b.zero.includes(m) ? ' none' : b.low.includes(m) ? ' low' : ''}">${esc(C().MUSCLE_LABELS[m])} ${b.byMuscle[m]}</span>`).join('');
    const rot = C().ROTATIONS[settings().rotation];
    const needs = b.neglected.slice(0, 3).map((m) => {
      const sp = C().splitsFor(m);
      const day = sp.find((k) => rot.includes(k)) || sp[0];
      return esc(C().MUSCLE_LABELS[m]) + (day ? ' (' + esc(C().SPLITS[day].label) + ' day)' : '');
    });
    const lines = [];
    if (needs.length) lines.push('Behind this week: ' + needs.join(', ') + '.');
    if (b.tilt === 'push') lines.push('Pushing ' + b.push + ' sets vs pulling ' + b.pull + ' — add some pulling.');
    if (b.tilt === 'pull') lines.push('Pulling ' + b.pull + ' sets vs pushing ' + b.push + ' — add some pressing.');
    const map = M() ? `<div class="wc-bal-map">${M().bodySvg({ heat: M().heatLevels(b) })}<div class="wc-bal-key" aria-hidden="true"><span class="k0">none</span><span class="k1">low</span><span class="k2">building</span><span class="k3">plenty</span></div></div>` : '';
    return `<div class="wc-bal"><div class="wc-bal-h">Hard sets, last 7 days</div>${map}<div class="wc-bal-chips">${chips}</div>${lines.length ? `<div class="wc-bal-note">${lines.join(' ')}</div>` : ''}${volumeHtml()}</div>`;
  }
  let live = readJson(LIVE, null);
  let routines = [];           // saved routines (device-local)
  // his own lifts, then his own days (settings() registers them), before the routines are cleaned: a routine on his own day is kept
  try { if (C()) { C().setCustomExercises(readJson(CUSTOM, [])); settings(); } } catch (_) { /* the built-ins still work */ }
  try { if (C()) routines = C().normRoutines(readJson(ROUTINES, [])); } catch (_) { routines = []; }
  let custom = [];             // Jo's own lifts, loaded into the library below
  let cxDraft = { name: '', pattern: 'h_push', equip: 'barbell' };   // the add-a-lift form (typing never re-renders)
  try { if (C()) custom = C().setCustomExercises(readJson(CUSTOM, [])); } catch (_) { custom = []; }
  let photos = {};             // { id: dataURL } - his own lifts' photos (this phone)
  try { if (C() && C().normPhotos) photos = C().normPhotos(readJson(CXPHOTO, {}), custom); } catch (_) { photos = {}; }
  // The full editor for one of his own lifts (coach-13): { id ('' for a new one), d: { name, pattern, equip, compound, primary,
  // secondary, steps (text, a step a line), link }, photo (dataURL or ''), err, field }. Nothing is saved until Save.
  let cxEdit = null;
  // A lift's own page (coach-15): { exId, i (the live lift it was opened from, or -1), of (that lift's exId), back (the page before) }.
  let exPage = null;
  let summary = null;          // the just-finished session's report
  let histView = false, histId = null;   // the history screen and which row is expanded
  let editDraft = null;        // a finished workout being edited (NBDCoachEdit.draftOf), shown in place of the history list
  // The Progress screen (2026-11-29) and the history's filters and paging: every lift and every workout, not the newest 60.
  const P = () => window.NBDCoachProgress;   // coach-progress-logic.js
  const HIST_PAGE = 60;
  let progView = false, progLift = '';
  let histF = { split: '', exId: '' }, histLimit = HIST_PAGE;
  let swapOpen = -1;
  let swapShowAvoided = false; // the "avoiding" exercises, behind a warning
  let showSettings = false;
  // Coach settings as a screen of their own, opened from the card (2026-11-29), and the first-run setup (step 1-3, 0 = not showing).
  let setView = false, setupStep = 0;
  // Logger layout (2026-11-29): the day chips, Switch it up and the RPE line sit behind one "Change workout" button; a finished lift
  // folds to one line (except the one just finished) until it is opened again; a lift's note box opens from "+ Add note".
  let changeOpen = false, justDone = -1;
  let exOpen = new Set(), noteOpen = new Set(), howOpen = new Set();   // howOpen: lifts whose photos and steps are showing (by exId)
  const resetLayout = () => { changeOpen = false; justDone = -1; exOpen = new Set(); noteOpen = new Set(); howOpen = new Set(); addOpen = false; addPat = ''; };
  let armed = '';              // two-tap confirms ('discard' | 'split:legs')
  let rest = null;             // { until, label }
  let restTimer = null;

  // The day lifting actually began (audit 2026-11-14 #8): a workout opened at night and lifted the next morning was filed under
  // the night it was built. Finish files it under this day instead; one that runs past midnight stays on the day it began.
  function markFirstSet() { if (live && !live.firstSetDay) { live.firstSetDay = today(); live.firstSetAt = Date.now(); } }
  // A set that the phone will not store (full / blocked storage) stays in memory and Finish retries it, but Jo is told at once
  // instead of finding out at Finish (audit 2026-11-14 #13); once per few seconds, since typing calls this on every keystroke.
  let liveErrAt = 0;
  function persistLive() {
    if (!live) { try { localStorage.removeItem(LIVE); } catch (_) {} return true; }
    if (writeJson(LIVE, live)) return true;
    if (Date.now() - liveErrAt > 5000) { liveErrAt = Date.now(); toastErr("Couldn't save that set on this phone - storage is full or blocked. Keep this screen open and free some space."); }
    return false;
  }

  function newSession(split, opts) {
    const s = settings();
    const seed = (opts && opts.seed) || (Date.now() % 1000000007);
    const bo = { today: today(), equip: s.equip, avoid: s.avoid, warmups: s.warmups, plates: s.plates, freshness: s.freshness, seed, reroll: opts && opts.reroll, bias: opts && opts.bias };
    const day = Pg() && s.program ? Pg().dayById(s.program, split, { coach: C() }) : null;
    const built = day ? Pg().buildDay(day, sessions(), Object.assign({ coach: C() }, bo)) : C().buildSession(split, sessions(), bo);
    const sess = Object.assign(built, { id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), seed, startedAt: Date.now() });
    // Already checked in today? Carry it over (and apply it) instead of asking again.
    applyDeloadTo(sess);
    const rec = readJson(READY, {})[today()];
    if (rec) { sess.ready = Object.assign({}, rec); applyReadyTo(sess); }
    return sess;
  }

  // ── the lighter week (coach-4, 2026-11-30) ───────────────────────────
  // While a deload week he started is running, every workout built is lowered by its stated rule (coach-fatigue-logic.js DELOAD:
  // 10% off the last full-weight session, one set fewer on lifts with 3+). Once it has ended, each lift's target is built again from
  // its last full-weight session, not from the easy week. Before the rough-day check-in (that may trim one more set), never after.
  function applyDeloadTo(sess) {
    if (!F() || !sess || !Array.isArray(sess.exercises)) return;
    const s = settings();
    if (!s.deloadWeeks.length) return;
    if (F().deloadStatus(s.deloadWeeks, today()).active) {
      const r = F().applyDeload(sess.exercises, sessions(), { coach: C(), plates: s.plates });
      sess.exercises = r.exercises;
      if (r.changed) sess.deloadWeek = { lowered: r.lowered, trimmed: r.trimmed };
      return;
    }
    const slots = (C().SPLITS[sess.split] || { slots: [] }).slots;
    sess.exercises = sess.exercises.map((x) => {
      if (!x || doneCount(x) || !x.target) return x;
      // only a lift whose newest session was done light in a lighter week (otherwise "Repeat last" and the usual target stand)
      const h0 = C().historyOf(x.exId, sessions())[0], h1 = C().historyOf(x.exId, F().withoutDeloadWeeks(sessions(), s.deloadWeeks))[0];
      if (!h0 || (h1 && h1.date === h0.date && h1.ex === h0.ex)) return x;
      const t = F().targetAfterDeload(x.exId, x.repRange, sessions(), { coach: C(), plates: s.plates, deloadWeeks: s.deloadWeeks });
      if (!t || String(t.weight) === String(x.target.weight)) return x;
      const planned = (x.sets || []).filter((st) => !st.warm).length;
      return Object.assign({}, x, { target: t, sets: C().setsFor(slots[x.slot] || null, x.exId, t, planned, { warmups: s.warmups, plates: s.plates }) });
    });
  }

  // ── readiness check-in ───────────────────────────────────────────────
  const READY_ROWS = [
    { k: 'sleep', label: 'Sleep', opts: ['Rough', 'OK', 'Good'] },
    { k: 'sore', label: 'Soreness', opts: ['Very sore', 'Some', 'Fresh'] },
    { k: 'energy', label: 'Energy', opts: ['Low', 'OK', 'High'] },
  ];
  function saveReady(r) {
    const all = readJson(READY, {}) || {};
    all[today()] = { sleep: r.sleep, sore: r.sore, energy: r.energy };
    Object.keys(all).sort().slice(0, Math.max(0, Object.keys(all).length - ((window.NBDCheckin && window.NBDCheckin.KEEP) || 3660))).forEach((k) => { delete all[k]; });
    if (writeJson(READY, all)) stamp(READY);
  }
  // Rough day -> trim a set / hold the load on lifts nothing has been logged on. Safe to call again.
  function applyReadyTo(sess) {
    const r = sess && sess.ready;
    if (!r || r.skipped || r.undone) return;
    const q = C().readiness(r);
    if (!q.complete) return;
    r.total = q.total; r.level = q.level;
    if (q.level !== 'low') return;
    sess.exercises = C().applyReadiness(sess.exercises, q.level, sessions(), { plates: settings().plates }).exercises;
  }
  // A big business day (the CRM's counts-only nbd_today_summary, validated by busyFrom): say so, never change the plan.
  function busyHtml() {
    try {
      const b = C().busyFrom(localStorage.getItem('nbd_today_summary'), localStorage.getItem('nbd_last_uid') || '', Date.now());
      return b && b.busy ? `<div class="wc-hint wc-busy">🛠 ${esc(b.text)}</div>` : '';
    } catch (_) { return ''; }
  }
  function readyHtml() {
    const r = live && live.ready;
    if (r && r.skipped) return '';
    const q = C().readiness(r);
    if (q.complete) {
      const ex = live.exercises;
      const t = ex.filter((x) => x.ready && x.ready.trimmed).length, h = ex.filter((x) => x.ready && x.ready.held).length;
      let msg;
      if (r.undone) msg = `Readiness ${q.total}/9 — plan left as it was.`;
      else if (q.level === 'low') msg = `Readiness ${q.total}/9 — rough day. ${t || h ? [t ? 'Dropped a set on ' + t + ' lift' + (t === 1 ? '' : 's') : '', h ? 'held the weight on ' + h : ''].filter(Boolean).join(' and ') + '.' : 'Nothing needed trimming.'} Go by feel.`;
      else msg = `Readiness ${q.total}/9 — ${q.level === 'good' ? 'good to go' : 'steady day'}. Plan unchanged.`;
      const undo = !r.undone && q.level === 'low' && (t || h) ? '<button class="btn btn-ghost wc-ready-btn" data-coach-action="ready-undo">Undo</button>' : '';
      return `<div class="wc-ready done"><span>${esc(msg)}</span>${undo}<button class="btn btn-ghost wc-ready-btn" data-coach-action="ready-reset">Change</button></div>`;
    }
    if (setsDone(live) || !settings().readyCheck) return '';
    const rows = READY_ROWS.map((row) => `<div class="wc-ready-row" role="group" aria-label="${row.label}"><span class="wc-ready-l" aria-hidden="true">${row.label}</span>${row.opts.map((o, n) => `<button class="wc-chip${r && r[row.k] === n + 1 ? ' on' : ''}" aria-pressed="${r && r[row.k] === n + 1 ? 'true' : 'false'}" data-coach-action="ready-set" data-k="${row.k}" data-v="${n + 1}">${esc(o)}</button>`).join('')}</div>`).join('');
    return `<div class="wc-ready"><div class="wc-ready-h"><span>How are you today?</span><span class="wc-ready-links"><button class="wc-link" data-coach-action="ready-skip">Skip</button><button class="wc-link" data-coach-action="ready-off">Don't ask again</button></span></div>${rows}<div class="wc-hint">Optional. A rough day trims a set and holds the weight — nothing else changes.</div></div>`;
  }

  // Warm-ups never count as sets done / total (they are not work).
  const doneCount = (x) => (x.sets || []).filter((s) => s.done && !s.warm).length;
  const setsDone = (sess) => (sess.exercises || []).reduce((n, x) => n + doneCount(x), 0);
  const setsTotal = (sess) => (sess.exercises || []).reduce((n, x) => n + (x.sets || []).filter((s) => !s.warm).length, 0);
  // Working sets Finish would drop: not ticked and no reps typed (a set with reps typed is saved even without its tick).
  const openSets = (sess) => (sess.exercises || []).reduce((n, x) => n + (x.sets || []).filter((s) => !s.warm && !s.done && !(parseFloat(s.reps) > 0)).length, 0);
  // Fresh rows for an exercise that replaces another (swap / avoid): same number of working sets, warm-ups re-made for the new lift.
  function rebuildSets(x, exId, target) {
    const so = settings();
    const slot = (C().SPLITS[live.split] || { slots: [] }).slots[x.slot];
    // A set the rough-day check-in trimmed counts as planned: it is trimmed again after the swap, not twice.
    const planned = x.ready && x.ready.trimmed ? x.ready.setsWas : (x.sets || []).filter((s) => !s.warm).length;
    return C().setsFor(slot, exId, target, planned, { warmups: so.warmups, plates: so.plates });
  }

  // ── the card on the day page ─────────────────────────────────────────
  function cardHtml() {
    if (!C()) return '';
    const s = settings();
    const all = sessions();
    const next = nextDayOf(s);
    const v = C().variety(all, today(), 28);
    const last = all.find((x) => x.finishedAt);
    let body;
    if (live) {
      body = `<div class="wc-line">In progress: <b>${esc(live.label)}</b> · ${setsDone(live)}/${setsTotal(live)} sets</div>
        <button class="btn wc-go" data-coach-action="open">Resume workout</button>`;
    } else {
      body = `<div class="wc-line">Next in your rotation: <b>${esc(C().SPLITS[next].label)}</b></div>
        <button class="btn wc-go" data-coach-action="start">Start today's workout</button>${C().repeatSession(next, all, repeatOpts()) ? `<button class="btn btn-ghost wc-repeat" data-coach-action="repeat">Repeat last ${esc(C().SPLITS[next].label)}</button>` : ''}`;
    }
    if (!live && routines.length) body += `<div class="wc-routines"><div class="wc-lbl">My routines</div>${routines.map((r) => `<button class="btn btn-ghost wc-routine" data-coach-action="routine-start" data-id="${esc(r.id)}">▶ ${esc(r.name)} <small>${esc(r.lifts.length)} lifts</small></button>`).join('')}</div>`;
    if (!live && K()) body += '<button class="btn btn-ghost wc-repeat wc-cardio-btn" data-coach-action="cardio-open">+ Log cardio or a timed hold</button>';
    if (!live && s.program && s.program.profiles.length > 1) body = gymChipsHtml(s, 'Gym') + body;
    if (!live) body = fatigueHtml(s, all) + body;
    const meta = [];
    // The 7-day window starts from today() (the app's day), the same day it ends on; it used the device clock, so the two
    // could disagree (and a test that pins today() found an empty week).
    const tk = today().split('-').map(Number), from = new Date(tk[0], tk[1] - 1, tk[2] - 6);
    const fk = from.getFullYear() + '-' + String(from.getMonth() + 1).padStart(2, '0') + '-' + String(from.getDate()).padStart(2, '0');
    if (s.workoutsPerWeek && window.NBDWeeklyTargets) {
      const WT = window.NBDWeeklyTargets;
      meta.push('Week: ' + WT.countWorkouts(all, fk, today()) + '/' + s.workoutsPerWeek + ' workouts');
    }
    const cw = K() ? K().cardioWeek(all, fk, today()) : null;
    if (cw && cw.count) meta.push('Cardio: ' + cw.count + ' · ' + Math.round(cw.sec / 60) + ' min');
    if (last) meta.push('Last: ' + esc(splitLabel(last.split)) + ' · ' + esc(fmtDay(last.date)));
    const cons = Z() ? Z().consistency(all, today(), { goal: s.workoutsPerWeek || 2 }) : null;
    if (cons && cons.streak >= 2) meta.push('🔥 ' + cons.streak + '-week streak');
    // A variety score over one or two workouts is noise — show it once there's a pattern to read.
    if (v.total >= 12) meta.push('Variety (4 wks): ' + v.pct + '%');
    return `<div class="wc-card" id="wcCard"><div class="wc-card-h">🏋️ Workout Coach</div>${body}<div class="wc-card-links">${last ? '<button class="btn btn-ghost wc-hist-btn" data-coach-action="hist-open">Workout history</button>' : ""}${last && P() ? '<button class="btn btn-ghost wc-hist-btn" data-coach-action="prog-open">Progress</button>' : ''}<button class="btn btn-ghost wc-hist-btn wc-set-btn" data-coach-action="settings-open">Coach settings</button></div>
      ${meta.length ? `<div class="wc-meta">${meta.join(' · ')}</div>` : ''}${balanceHtml()}</div>`;
  }
  function refreshCard() { const el = document.getElementById('wcCard'); if (el) el.outerHTML = cardHtml(); }
  // A day's name: a built-in day, a cardio entry, or what the session says.
  const splitLabel = (k) => (C().SPLITS[k] ? C().SPLITS[k].label : K() && k === K().SPLIT ? K().LABEL : String(k || 'Workout'));

  // "Take a lighter week?" (coach-4): two or more of the coach's own signals at once (lifts stalled, the same weight feeling harder,
  // muscles over the weekly band, rough check-ins). It only asks, with the evidence; nothing changes until he starts the week.
  // While a week runs the card says so, with a way to end it early. It ends on its own after 7 days.
  function fatigueHtml(s, all) {
    if (!F()) return '';
    const st = F().deloadStatus(s.deloadWeeks, today());
    if (st.active) {
      const end = fmtDay(st.lastDay);
      return `<div class="wc-fat on" role="note"><b>Lighter week: day ${esc(st.day)} of ${esc(F().DELOAD.days)}</b>
        <div class="wc-fat-t">Each workout is built 10% under your last full-weight session, with one set fewer on lifts that have 3 or more. Ends after ${esc(end)}.</div>
        <button class="btn btn-ghost wc-fat-btn" data-coach-action="deload-end">${armed === 'deload-end' ? 'Tap again to end it today' : 'End it early'}</button></div>`;
    }
    const f = F().fatigueCheck(all, today(), { coach: C(), equip: s.equip, avoid: s.avoid, plates: s.plates, readyByDay: readJson(READY, {}) || {}, deloadWeeks: s.deloadWeeks, dismissedOn: s.fatigueSnooze });
    if (!f.suggestDeload) return '';
    return `<div class="wc-fat" role="note"><b>Take a lighter week?</b>
      <ul class="wc-fat-list">${f.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <div class="wc-fat-t">A lighter week runs 7 days: weights 10% under your last full-weight session, one set fewer on lifts with 3 or more, then back to normal on its own. Nothing changes unless you start it.</div>
      <div class="wc-fat-btns"><button class="btn wc-fat-btn" data-coach-action="deload-start">Start a lighter week</button><button class="btn btn-ghost wc-fat-btn" data-coach-action="deload-snooze">Not now</button></div></div>`;
  }
  // In the logger: what the lighter week changed today, with a way back to full weights for this one workout.
  function deloadLiveHtml() {
    const d = live && live.deloadWeek;
    if (!d) return '';
    if (d.undone) return '<div class="wc-ready done"><span>Lighter week: full weights today, as you chose.</span></div>';
    const bits = [d.lowered ? d.lowered + ' lift' + (d.lowered === 1 ? '' : 's') + ' 10% lighter' : '', d.trimmed ? d.trimmed + ' with a set fewer' : ''].filter(Boolean).join(', ');
    return `<div class="wc-ready done"><span>Lighter week: ${esc(bits)}.</span><button class="btn btn-ghost wc-ready-btn" data-coach-action="deload-live-undo">Full weights today</button></div>`;
  }

  // Wrap the day page's Fitness section so the card sits on top of it.
  function hookFitness() {
    const orig = window.buildFitnessSection;
    if (typeof orig !== 'function' || orig.__coach) return false;
    // A day page with a workout waiting for its Exercise Log (finished in the Workout app or on another device): copied in right after this draw.
    const wrapped = function (p) { if (p && !p.name && waiting(p.dk)) setTimeout(catchUp, 0); return cardHtml() + orig.apply(this, arguments); };
    wrapped.__coach = true;
    window.buildFitnessSection = wrapped;
    return true;
  }

  // ── the full-screen logger ───────────────────────────────────────────
  function overlay() {
    let el = document.getElementById('wcOverlay');
    if (!el) {
      el = document.createElement('div');
      el.id = 'wcOverlay';
      el.className = 'wc-ov';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', 'Workout Coach');
      el.tabIndex = -1;
      document.body.appendChild(el);
    }
    return el;
  }
  // Keyboard dialog contract (audit 2026-10-23): focus moves in on open, Tab
  // wraps inside, Escape closes (same as the Close button: the live workout is
  // already saved), and focus goes back to whatever opened it.
  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  let opener = null;
  const isOpen = () => { const el = document.getElementById('wcOverlay'); return !!(el && el.classList.contains('open')); };
  function open() {
    const el = overlay();
    const was = isOpen();
    if (!was) opener = document.activeElement;
    el.classList.add('open'); document.body.classList.add('wc-lock'); render();
    if (!was) (el.querySelector(FOCUSABLE) || el).focus();
    if (window.NBDNav) window.NBDNav.opened('coach', close);
    updateRestBar();
  }
  function close() {
    if (window.NBDNav) window.NBDNav.closed('coach');
    overlay().classList.remove('open'); document.body.classList.remove('wc-lock'); summary = null; histView = false; histId = null; editDraft = null; progView = false; histF = { split: '', exId: '' }; histLimit = HIST_PAGE; restorePlan = null; restoreName = ''; setView = false; setupStep = 0; cardioView = false; cardioErr = ''; planEdit = null; planErr = ''; rxEdit = null; cxEdit = null; exPage = null; gymName = ''; shareOut = null; impPlan = null; impText = ''; impName = ''; refreshCard(); updateRestBar();
    const o = opener; opener = null;
    let back = o && document.contains(o) ? o : null;
    // The card is re-drawn on close, so the opener may be gone: use the new button with the same action.
    if (!back && o && o.dataset && /^[\w-]+$/.test(o.dataset.coachAction || '')) back = document.querySelector('[data-coach-action="' + o.dataset.coachAction + '"]');
    if (back && typeof back.focus === 'function') back.focus();
  }
  function onKey(ev) {
    if (!isOpen()) return;
    const el = overlay();
    if (ev.key === 'Escape') { ev.preventDefault(); close(); return; }
    // The keyboard's action key in a set row: Next on the weight goes to that set's reps, Done on the reps puts the keyboard away
    // (so the tick is in reach). Ticking the set stays a tap of its own.
    if (ev.key === 'Enter') {
      const t = ev.target, f = t && t.dataset && t.dataset.coachField;
      if (f !== 'weight' && f !== 'reps') return;
      ev.preventDefault();
      const next = f === 'weight' ? el.querySelector('[data-coach-field="reps"][data-i="' + (+t.dataset.i) + '"][data-s="' + (+t.dataset.s) + '"]') : null;
      if (next && typeof next.focus === 'function') next.focus(); else if (typeof t.blur === 'function') t.blur();
      return;
    }
    if (ev.key !== 'Tab') return;
    const f = el.querySelectorAll(FOCUSABLE);
    const a = document.activeElement;
    if (!f.length) { ev.preventDefault(); el.focus(); return; }
    const first = f[0], last = f[f.length - 1];
    if (!el.contains(a)) { ev.preventDefault(); first.focus(); }
    else if (ev.shiftKey && (a === first || a === el)) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && a === last) { ev.preventDefault(); first.focus(); }
  }

  // ── redraws (2026-11-29) ─────────────────────────────────────────────
  // A full redraw replaced every node, so keyboard / VoiceOver focus fell out of the dialog after each tap. Both redraws now put focus
  // back on the control with the same action and indexes, or on the dialog itself when that control is gone.
  const FOCUS_KEYS = ['coachAction', 'coachField', 'i', 's', 'ex', 'k', 'v', 'val', 'id', 'split', 'd'];
  function focusKey() {
    const a = document.activeElement, el = document.getElementById('wcOverlay');
    if (!a || !el || a === el || !el.contains(a) || !a.dataset) return null;
    const sel = FOCUS_KEYS.filter((k) => a.dataset[k] != null && /^[\w.:-]*$/.test(String(a.dataset[k])))
      .map((k) => '[data-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + '="' + a.dataset[k] + '"]').join('');
    return sel || '';
  }
  function restoreFocus(sel) {
    if (sel == null) return;   // focus was not in the dialog: leave it where it is
    const el = overlay(), n = sel ? el.querySelector(sel) : null;
    if (n && typeof n.focus === 'function') n.focus(); else if (typeof el.focus === 'function') el.focus();
  }
  function render() { const keep = focusKey(); draw(); restoreFocus(keep); }
  // Redraw only what one tap on a lift changed (a set ticked, its type, a set added, rest skipped): that lift's card (or its superset),
  // the header count, the readiness card and the foot. Every other field keeps its node, its value and its caret. Anything the page
  // cannot patch (no such block, a browser without outerHTML) falls back to the full redraw.
  function patch(idxs) {
    const el = overlay();
    if (!live || summary || histView || progView || setView || setupStep || !C()) { render(); return; }
    const keep = focusKey();
    const parts = [['top', topHtml(settings())], ['ready', readyBlock()], ['warm', flowHtml('warm')], ['cool', flowHtml('cool')], ['tail', tailHtml()]], seen = {};
    // guided (coach-16): the one set on screen is its own block; there are no lift cards to patch
    const guided = live.guided && GD();
    if (guided) parts.push(['guide', guideHtml()]);
    (guided ? [] : idxs || []).forEach((i) => {
      if (!(i >= 0 && i < live.exercises.length)) return;
      const pr = pairOf(i), k = pr ? pr.a : i;
      if (seen[k]) return;
      seen[k] = true;
      parts.push([String(k), pr ? pairHtml(k) : exerciseHtml(live.exercises[k], k)]);
    });
    for (const [k, html] of parts) {
      const n = el.querySelector('[data-wc-block="' + k + '"]');
      if (!n || typeof n.outerHTML !== 'string') { render(); return; }
      n.outerHTML = html;
    }
    restoreFocus(keep);
  }
  // A lift folding or opening (2026-11-29 review): the control that had focus is gone, so focus goes to the one that now stands for
  // that lift (its Fold button, or the folded line), not back to the top of the dialog. Only when focus was in the dialog (a keyboard,
  // switch or VoiceOver user); a tap leaves it alone.
  function patchLift(i, sel) {
    const had = focusKey() != null;
    patch([i]);
    if (!had) return;
    const n = overlay().querySelector(sel);
    if (n && typeof n.focus === 'function') n.focus();
  }
  function draw() {
    const el = overlay();
    el.classList.toggle('wc-light', themeOf(readJson(CFG, {})) === 'light');
    if (!C()) { el.innerHTML = ''; return; }
    if (rxEdit && RX()) { el.innerHTML = rxEditHtml(); return; }
    if (cxEdit && C().customHow) { el.innerHTML = cxEditHtml(); return; }
    if (exPage && XP()) { if (C().BY_ID[exPage.exId]) { el.innerHTML = exPageHtml(); return; } exPage = null; }
    if (summary) { el.innerHTML = summaryHtml(summary); return; }
    if (histView) { el.innerHTML = editDraft && E() ? editHtml() : historyHtml(); return; }
    if (progView && P()) { el.innerHTML = progressHtml(); return; }
    if (cardioView && K()) { el.innerHTML = cardioHtml(); return; }
    if (planEdit && Pg()) { el.innerHTML = planEditHtml(); return; }
    if (setupStep) { el.innerHTML = setupHtml(settings()); return; }
    if (setView) { el.innerHTML = settingsViewHtml(settings()); return; }
    if (!live) { el.innerHTML = ''; return; }
    ensureFlow();
    ensureGuide();
    const s = settings();
    const rot = C().ROTATIONS[s.rotation];
    const dayIds = Pg() && s.program ? Pg().model(s.program, { coach: C() }).days.map((d) => d.id) : Object.keys(C().SPLITS);
    const chips = dayIds.map((k) => {
      const on = k === live.split;
      const inRot = !!rot && rot.includes(k);
      return `<button class="wc-chip${on ? ' on' : ''}${inRot ? '' : ' off-rot'}" aria-pressed="${on ? 'true' : 'false'}" data-coach-action="split" data-split="${k}">${esc(C().SPLITS[k].label)}${armed === 'split:' + k ? ' — tap again' : ''}</button>`;
    }).join('');
    const cards = live.guided && GD() ? guideHtml() : cardsHtml() + addLiftHtml();
    const change = changeOpen ? `<div class="wc-change-panel" id="wcChange">
        <div class="wc-lbl">Workout day</div><div class="wc-chips">${chips}</div>
        <div class="wc-actions"><button class="btn btn-ghost" data-coach-action="reroll">🔀 Switch it up</button><span class="wc-hint">New lifts for everything not started yet.</span></div>
        ${behindHint()}
        <div class="wc-hint">${RPE_HINT}</div>
      </div>` : '';
    el.innerHTML = `<div class="wc-box">
      ${topHtml(s)}
      ${showSettings ? settingsHtml(s, 'live') : ''}
      ${s.noteSeen ? '' : `<div class="wc-safety-note" role="note">${SAFETY} <button class="wc-link" data-coach-action="note-ok">Got it</button></div>`}
      <div class="wc-change"><button class="btn btn-ghost wc-change-btn" data-coach-action="change" aria-expanded="${changeOpen ? 'true' : 'false'}" aria-controls="wcChange">Change workout <span aria-hidden="true">${changeOpen ? '\u25B4' : '\u25BE'}</span></button>${GD() ? `<button class="btn btn-ghost wc-gd-on" data-coach-action="${live.guided ? 'guide-off' : 'guide-on'}" aria-pressed="${live.guided ? 'true' : 'false'}" aria-label="${live.guided ? 'Show all sets' : 'Guide me: one set at a time'}">${live.guided ? '\u2630 All sets' : '\u25B6 Guide me'}</button>` : ''}</div>
      ${change}
      ${busyHtml()}
      ${readyBlock()}
      ${flowHtml('warm')}
      ${cards}
      ${flowHtml('cool')}
      ${tailHtml()}
    </div>`;
  }
  function topHtml(s) {
    return `<div class="wc-top" data-wc-block="top">
        <button class="wc-x wc-min" data-coach-action="close" aria-label="Minimise. Your workout stays saved">${MIN_ICON}</button>
        <div class="wc-title">${esc(live.label)} day <small>${progText()}</small></div>
        <button class="wc-gear${showSettings ? ' on' : ''}" data-coach-action="settings" aria-label="Coach settings" aria-expanded="${showSettings ? 'true' : 'false'}">⚙</button>
        <div class="wc-top-prog">${progressSvg(progPct())}</div>
      </div>`;
  }
  const readyBlock = () => '<div data-wc-block="ready">' + deloadLiveHtml() + readyHtml() + '</div>';
  function tailHtml() {
    return `<div data-wc-block="tail"><div class="wc-foot">
        <button class="btn wc-finish" data-coach-action="finish">${armed === 'finish' ? 'Tap again to finish · ' + openSets(live) + ' set' + (openSets(live) === 1 ? '' : 's') + ' not done' : 'Finish workout'}</button>
        <button class="btn btn-ghost" data-coach-action="discard">${armed === 'discard' ? 'Tap again to discard' : 'Discard'}</button>
        <button class="btn btn-ghost wc-save-routine" data-coach-action="routine-save">Save as routine</button>
        ${TM() && !clk && !clkSetup ? '<button class="btn btn-ghost wc-clk-open" data-coach-action="clk-open">\u23F1 Timer</button>' : ''}
      </div>
      ${clockHtml()}
      ${rest && !(live && live.guided && GD()) ? `<div class="wc-rest" id="wcRest">${restText()}</div>` : ''}</div>`;
  }

  // \u2500\u2500 guided mode (coach-16) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
  // "Guide me": one set at a time. Now (the set he is on, big: its weight and reps to fill in, one Done button), the rest after it,
  // and what comes next. Back / Skip move about without logging anything; "All sets" goes back to the list. live.guided turns it on
  // (a new workout starts the way he left the last one: settings.guided); live.gd = { i, j } is where he moved to, dropped when a
  // set is ticked so the next open set comes up by itself. The order is NBDCoachGuide (supersets A1 B1 A2 B2, as on the cards).
  function ensureGuide() {
    if (live && live.guided === undefined && GD()) { live.guided = !!settings().guided; if (live.guided) persistLive(); }
  }
  function guideTarget(x, st) {
    if (!st) return '';
    const w = st.weight !== '' && st.weight != null ? st.weight + ' lb \u00D7 ' : '';
    if (st.holdPlan != null) return w + st.holdPlan + ' s';
    const reps = st.warm ? st.plan : (st.plan || (x.target && x.target.reps));
    return reps ? w + reps + ' reps' : w.replace(/ \u00D7 $/, '');
  }
  const guideSetName = (s) => (s.warm ? 'Warm-up ' + s.n + ' of ' + s.of : (s.tag ? s.tag + ' \u00B7 ' : '') + 'Set ' + s.n + ' of ' + s.of);
  function guideHtml() {
    const G = GD(), exs = live.exercises, st = G.steps(exs), k = G.current(exs, live.gd), cnt = G.count(exs);
    const nav = (back, fwd) => `<div class="wc-gd-nav" role="group" aria-label="Move between sets">
        <button class="btn btn-ghost" data-coach-action="guide-go" data-d="-1"${back ? '' : ' disabled'} aria-label="Back one set">\u2039 Back</button>
        <button class="btn btn-ghost" data-coach-action="guide-go" data-d="1"${fwd ? '' : ' disabled'} aria-label="Skip to the next set without logging this one">Skip \u203A</button>
        <button class="btn btn-ghost" data-coach-action="guide-off" aria-label="Show all sets">All sets</button></div>`;
    const restBox = rest ? `<div class="wc-rest wc-gd-rest" id="wcRest">${restText()}</div>` : '';
    if (k < 0) {
      return `<div class="wc-gd" data-wc-block="guide"><div class="wc-gd-all"><b>\u{1F389} Every set done</b><span>${esc(cnt.done)} working set${cnt.done === 1 ? '' : 's'}. ${live.flow && live.flow.cool ? 'Cool down below, then Finish.' : 'Tap Finish to save it.'}</span></div>${restBox}${nav(st.length > 0, false)}</div>`;
    }
    const s = st[k], x = exs[s.i], set = x.sets[s.j];
    const nk = G.nextOpen(exs, k), ns = nk > -1 ? st[nk] : null, nx = ns ? exs[ns.i] : null, nt = ns ? guideTarget(nx, nx.sets[ns.j]) : '';
    const next = ns ? `<div class="wc-gd-next"><span>Up next</span><b>${esc(nx.name)}</b> <small>${esc(guideSetName(ns))}${nt ? ' \u00B7 ' + esc(nt) : ''}</small></div>`
      : `<div class="wc-gd-next"><span>Up next</span><b>${live.flow && live.flow.cool ? 'Cool-down, then Finish' : 'Finish'}</b></div>`;
    const tgt = guideTarget(x, set);
    return `<div class="wc-gd" data-wc-block="guide">
      <div class="wc-gd-meta"><span>Lift ${esc(s.i + 1)} of ${esc(exs.length)}</span><span>${esc(cnt.done)}/${esc(cnt.total)} sets done</span></div>
      <div class="wc-gd-now${set.done ? ' done' : ''}" role="group" aria-label="${set.done ? 'Done' : 'Now'}: ${esc(x.name)}, ${esc(guideSetName(s))}">
        <div class="wc-ex-h">${thumbHtml(x)}<div class="wc-ex-t"><div class="wc-gd-kicker">${set.done ? 'Done' : 'Now'} \u00B7 ${esc(guideSetName(s))}</div><div class="wc-gd-name">${esc(x.name)}</div>${rxChipsHtml(x)}</div></div>
        ${howHtml(x)}
        ${tgt ? `<div class="wc-gd-target">${esc(tgt)}</div>` : ''}
        ${!s.warm && x.target && x.target.note ? `<div class="wc-target">\u{1F3AF} ${esc(x.target.note)}</div>` : ''}
        ${lastTimeHtml(x)}
        ${x.rx && x.rx.mode === 'time' ? SET_HEAD.replace('<span>Reps</span>', '<span>Secs</span>') : SET_HEAD}${setRowHtml(x, s.i, set, s.j, s.n, '', s.tag, true, liftCtx(x))}
        <button class="btn wc-gd-done${set.done ? ' on' : ''}" data-coach-action="done" data-i="${s.i}" data-s="${s.j}" aria-pressed="${set.done ? 'true' : 'false'}" aria-label="${set.done ? 'Logged. Tap to undo ' : 'Log '}${esc(x.name)}, ${esc(guideSetName(s))}">${set.done ? 'Logged \u00B7 tap to undo' : '\u2713 Done \u00B7 start rest'}</button>
      </div>
      ${restBox}
      ${next}
      ${nav(k > 0, k < st.length - 1)}
    </div>`;
  }

  // ── workout clocks (coach-12, overhaul batch 3): a hold on a timed set, or an EMOM / AMRAP / interval / Tabata block ─────────────
  // clk = the running clock: { c (NBDCoachTimer clock), t0 (ms it started), pausedAt (ms, 0 = running), pausedMs, last (s already
  // cued), i, j (a hold: the set it fills), rounds (AMRAP rounds he counted) }. clkSetup = the picker's draft before Start.
  // The clock is not kept over a reload (a page that slept mid-clock reads its time from t0 when it wakes, so nothing drifts).
  const TM = () => window.NBDCoachTimer;    // coach-timer-logic.js (absent: no timers)
  const SM = () => window.NBDCoachSummary;  // coach-summary-logic.js: the finish screen's extras and the share card (absent: neither)
  const XP = () => window.NBDCoachExercise; // coach-exercise-logic.js: a lift's own page (absent: no page)
  const GD = () => window.NBDCoachGuide;    // coach-guide-logic.js: the guided mode, one set at a time (absent: no Guide me)
  const FL = () => window.NBDCoachFlow;     // coach-flow-logic.js: the warm-up and cool-down (absent: neither block)
  let clk = null, clkSetup = null, clkTimer = null;
  const CLK_CHOICES = { minutes: [5, 8, 10, 12, 15, 20, 25, 30], rounds: [3, 4, 5, 6, 8, 10, 12, 15, 20], every: [30, 45, 60, 90, 120, 180], work: [10, 15, 20, 30, 40, 45, 60, 90, 120, 180, 240, 300], rest: [0, 10, 15, 20, 30, 45, 60, 90, 120] };
  const clkSec = () => (clk ? Math.max(0, ((clk.pausedAt || Date.now()) - clk.t0 - clk.pausedMs) / 1000) : 0);
  function clockHtml() {
    if (!TM()) return '';
    if (clkSetup) {
      const d = clkSetup, T = TM();
      const pick = (k, label, fmt) => `<label class="wc-cardio-f"><span>${label}</span><select class="wc-rpe" data-coach-field="clk" data-k="${k}">${CLK_CHOICES[k].map((v) => `<option value="${v}"${Number(d[k]) === v ? ' selected' : ''}>${esc(fmt ? fmt(v) : v)}</option>`).join('')}</select></label>`;
      const secs = (v) => T.mmss(v);
      const fields = d.kind === 'emom' ? pick('every', 'Every', secs) + pick('rounds', 'Rounds')
        : d.kind === 'amrap' ? pick('minutes', 'Minutes')
          : d.kind === 'interval' ? pick('work', 'Work', secs) + pick('rest', 'Rest', secs) + pick('rounds', 'Rounds')
            : d.kind === 'hold' ? pick('work', 'Hold', secs) : '<div class="wc-hint">20 s all-out, 10 s rest, 8 rounds.</div>';
      return `<div class="wc-clk wc-clk-setup" role="group" aria-label="Set up a timer"><div class="wc-lbl">Timer</div>
        <div class="wc-chips">${T.KINDS.map((k) => `<button class="wc-chip${d.kind === k ? ' on' : ''}" aria-pressed="${d.kind === k ? 'true' : 'false'}" data-coach-action="clk-kind" data-val="${k}">${esc(T.KIND_LABELS[k])}</button>`).join('')}</div>
        <div class="wc-cardio-row">${fields}</div><div class="wc-hint">${esc(T.label(d))} \u00b7 ${esc(T.mmss(T.totalSecs(d)))} with a 10 s get-ready</div>
        <div class="wc-foot"><button class="btn wc-finish" data-coach-action="clk-start">Start</button><button class="btn btn-ghost" data-coach-action="clk-cancel">Cancel</button></div></div>`;
    }
    if (!clk) return '';
    const T = TM(), p = T.phaseAt(clk.c, clkSec());
    const flow = clk.c.kind === 'flow';
    const word = p.phase === 'prep' ? 'Get ready' : p.phase === 'rest' ? (flow ? 'Switch' : 'Rest') : p.phase === 'done' ? 'Done' : clk.c.kind === 'hold' ? 'Hold' : flow ? 'Now' : 'Work';
    const what = clk.i != null && live && live.exercises[clk.i] ? live.exercises[clk.i].name + ', set ' + (clk.j + 1) : T.label(clk.c);
    // a guided warm-up / cool-down names the move now (or next, in a changeover) and how far through it is
    const round = flow ? (p.phase === 'prep' ? 'First: ' + T.stepName(clk.c, 1) : p.phase === 'rest' ? 'Next: ' + T.stepName(clk.c, p.round + 1) : T.stepName(clk.c, Math.max(1, p.round))) + ` · ${Math.max(1, Math.min(p.rounds, p.round + (p.phase === 'rest' ? 1 : 0)))} of ${p.rounds}`
      : p.rounds > 1 ? `Round ${Math.max(1, p.round)} of ${p.rounds}` : clk.c.kind === 'amrap' ? `${clk.rounds} round${clk.rounds === 1 ? '' : 's'} counted` : '';
    return `<div class="wc-clk wc-clk-run k-${esc(p.phase)}" role="timer" aria-label="${esc(what)}"><div class="wc-clk-what">${esc(what)}</div>
      <div class="wc-clk-phase" data-wc-clk="phase">${esc(word)}</div><div class="wc-clk-time" data-wc-clk="time" aria-live="off">${esc(T.mmss(p.left))}</div>
      <div class="wc-clk-round" data-wc-clk="round">${esc(round)}</div><progress class="wc-clk-bar" max="1000" value="${Math.round(p.progress * 1000)}" data-wc-clk="bar" aria-hidden="true"></progress>
      <div class="wc-foot">${clk.c.kind === 'amrap' ? '<button class="btn wc-finish" data-coach-action="clk-round">+1 round</button>' : ''}<button class="btn btn-ghost" data-coach-action="clk-pause">${clk.pausedAt ? 'Resume' : 'Pause'}</button><button class="btn btn-ghost" data-coach-action="clk-stop">${clk.i != null ? 'Stop and log it' : 'Stop'}</button></div></div>`;
  }
  function clkPaint() {
    if (!clk || !TM()) return;
    const p = TM().phaseAt(clk.c, clkSec()), el = overlay();
    const t = el.querySelector('[data-wc-clk="time"]'), b = el.querySelector('[data-wc-clk="bar"]');
    if (t) t.textContent = TM().mmss(p.left);
    if (b && typeof b.setAttribute === 'function') b.setAttribute('value', String(Math.round(p.progress * 1000)));
  }
  function clkTick() {
    if (!clk || clk.pausedAt || !TM()) return;
    const now = clkSec(), cues = TM().cuesBetween(clk.c, clk.last, now);
    clk.last = now;
    let redraw = false, done = false;
    for (const cue of cues) {
      if (cue.kind === 'tick') { speak(String(cue.n)); continue; }
      chime(); redraw = true;
      if (cue.kind === 'done') done = true;
      const words = TM().cueText(cue, clk.c);
      speak(words); say(words);
      try { if (C().restAlertPlan(settings().restAlert).vibrate && navigator.vibrate) navigator.vibrate(cue.kind === 'done' ? [200, 100, 200] : 120); } catch (_) { /* no vibration */ }
    }
    if (done) { clkFinish(); return; }
    if (redraw) patch([]); else clkPaint();
  }
  function clkStart(c, i, j, extra) {
    const n = TM() && TM().normClock(c);
    if (!n) return;
    unlockAudio();
    clearInterval(clkTimer);
    clk = Object.assign({ c: n, t0: Date.now(), pausedAt: 0, pausedMs: 0, last: -0.001, i: i == null ? null : i, j: j == null ? null : j, rounds: 0 }, extra || {});
    clkSetup = null;
    holdAwake(true);
    clkTimer = setInterval(clkTick, 250);
    clkTick();
    patch(clk.i != null ? [clk.i] : []);   // a hold: its lift redraws too (no other hold button while one runs)
  }
  // Ends the clock and logs it: a hold fills its set (the seconds really held, ticked done when there are any), a block goes on the
  // workout's list of clocks. A clock stopped before any work leaves nothing.
  function clkFinish() {
    if (!clk) return;
    const c = clk, e = TM().logEntry(c.c, clkSec(), Date.now(), c.rounds), at = TM().phaseAt(c.c, clkSec());
    clearInterval(clkTimer); clkTimer = null; clk = null; holdAwake(false);
    if (c.flow) { flowFromClock(c, at); return; }
    let idx = [];
    if (c.i != null) {
      const x = live && live.exercises[c.i], st = x && x.sets[c.j];
      if (st && e.secs > 0) {
        st.hold = String(e.secs); st.done = true; st.at = Date.now(); markFirstSet();
        const nextSet = x.sets.findIndex((s2) => !s2.done);
        startRest(restAfterSet(x, c.j), nextSet > -1 ? 'next: ' + x.name + ' set ' + (nextSet + 1) : 'next exercise');
      }
      idx = [c.i];
    } else if (live && e.secs > 0) live.clocks = (live.clocks || []).concat([e]).slice(-20);
    if (live) persistLive();
    if (e.secs > 0) toast(e.label + ' logged' + (e.rounds != null ? ' \u00b7 ' + e.rounds + ' round' + (e.rounds === 1 ? '' : 's') : ''));
    patch(idx);
  }

  // ── warm-up and cool-down (coach-14, overhaul batch 5) ──────────────────────────────────────────────────────────────────────
  // live.flow = { warm: { items, skipped } | null, cool: ... }: made the first time a live workout is drawn (a warm-up only before
  // the first set is logged), from the muscles the day's lifts work, or from his usual list. Every change is saved on the workout.
  const flowOpen = { warm: false, cool: false };   // a finished or skipped block opened again to look at it
  const flowOwn = { warm: { name: '', secs: '30' }, cool: { name: '', secs: '30' } };   // the "your own move" boxes (typing never redraws)
  const FLOW_TITLE = { warm: 'Warm-up', cool: 'Cool-down' };
  const isFlowB = (b) => b === 'warm' || b === 'cool';
  function musclesToday() {
    const out = [];
    (live && live.exercises || []).forEach((x) => {
      const mine = custom.find((k) => k.id === x.exId), e = C().BY_ID[x.exId] || {};
      ((mine && mine.primary) || (e.muscle ? [e.muscle] : [])).forEach((m) => { if (out.indexOf(m) === -1) out.push(m); });
    });
    return out;
  }
  function flowBlock(b, s) {
    const on = b === 'warm' ? s.warmBlock && !setsDone(live) : s.coolBlock;
    return on ? { items: FL().build(b, musclesToday(), { len: s.flowLen, list: b === 'warm' ? s.warmList : s.coolList }), skipped: false } : null;
  }
  function ensureFlow() {
    if (!live || !FL() || live.flow) return;
    const s = settings();
    live.flow = { warm: flowBlock('warm', s), cool: flowBlock('cool', s) };
    persistLive();
  }
  // A setting changed mid-workout: a block nothing has been ticked in follows it (made, re-made or taken away); one he has started stays.
  function refreshFlow() {
    if (!live || !live.flow || !FL()) return;
    const s = settings();
    ['warm', 'cool'].forEach((b) => { const f = live.flow[b]; if (!f || !f.items.some((it) => it.done)) live.flow[b] = flowBlock(b, s); });
    persistLive();
  }
  function flowHtml(b) {
    const f = live && live.flow && live.flow[b], F0 = FL();
    if (!f || !F0) return `<div data-wc-block="${b}"></div>`;
    const title = FLOW_TITLE[b], all = f.items.length, done = f.items.filter((it) => it.done).length, finished = all > 0 && done === all;
    if ((finished || f.skipped) && !flowOpen[b]) {
      return `<div class="wc-flow wc-flow-fold" data-wc-block="${b}"><button type="button" class="wc-ex-line" data-coach-action="flow-open" data-b="${b}" aria-expanded="false" aria-label="${title}, ${f.skipped ? 'skipped. Do it after all' : 'done. Show it'}">
        <span class="wc-ex-tick" aria-hidden="true">${f.skipped ? '–' : '✓'}</span><span class="wc-ex-name">${title}</span><span class="wc-ex-sum">${f.skipped ? 'skipped' : all + ' move' + (all === 1 ? '' : 's')}</span></button></div>`;
    }
    let now = -1;
    if (clk && clk.flow === b && TM()) { const p = TM().phaseAt(clk.c, clkSec()); now = clk.stepOf[Math.max(0, Math.min(clk.stepOf.length - 1, p.round - 1 + (p.phase === 'rest' ? 1 : 0)))]; }
    const rows = f.items.map((it, k) => `<li class="wc-flow-it${it.done ? ' on' : ''}${k === now ? ' now' : ''}"${k === now ? ' aria-current="step"' : ''}>
        <button class="wc-check${it.done ? ' on' : ''}" aria-pressed="${it.done ? 'true' : 'false'}" data-coach-action="flow-done" data-b="${b}" data-k="${k}" aria-label="${esc(it.name)}, ${esc(F0.dose(it))}, done">✓</button>
        <span class="wc-flow-txt"><b>${esc(it.name)}</b> <span class="wc-flow-dose">${esc(F0.dose(it))}</span>${it.cue ? `<span class="wc-hint">${esc(it.cue)}</span>` : ''}</span>
        <button class="wc-swap-opt wc-danger" data-coach-action="flow-del" data-b="${b}" data-k="${k}" aria-label="Take ${esc(it.name)} out of the ${title.toLowerCase()}">✕</button></li>`).join('');
    const have = new Set(f.items.map((it) => it.id)), room = all < F0.LIMITS.items;
    const opts = F0.MOVES.filter((m) => m.kind === b && !have.has(m.id)).map((m) => `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(F0.dose(m))}</option>`).join('');
    const o = flowOwn[b], kept = (b === 'warm' ? settings().warmList : settings().coolList).length > 0;
    const secsOpt = [15, 20, 30, 45, 60, 90, 120].map((v) => `<option value="${v}"${String(v) === o.secs ? ' selected' : ''}>${v} s</option>`).join('');
    const go = TM() && !clk && !clkSetup && done < all ? `<button class="btn wc-go" data-coach-action="flow-go" data-b="${b}">▶ Guide me</button>` : '';
    const fold = finished || f.skipped ? `<button class="btn btn-ghost" data-coach-action="flow-fold" data-b="${b}">Fold</button>` : `<button class="btn btn-ghost" data-coach-action="flow-skip" data-b="${b}">Skip</button>`;
    return `<div class="wc-flow" data-wc-block="${b}" role="group" aria-label="${title}">
      <div class="wc-flow-h"><span class="wc-flow-t">${title}</span><span class="wc-hint">${done} of ${all} · about ${esc(Math.max(1, Math.round(F0.totalSecs(f.items) / 60)))} min</span><span class="wc-cx-acts">${go}${fold}</span></div>
      ${all ? `<ol class="wc-flow-list">${rows}</ol>` : '<div class="wc-hint">No moves left - add one below, or skip it.</div>'}
      <details class="wc-flow-more"><summary>Change the ${title.toLowerCase()}</summary>
        ${opts && room ? `<label class="wc-cardio-f"><span>Add a move</span><select class="wc-rpe" data-coach-field="flow-add" data-b="${b}"><option value="">Choose...</option>${opts}</select></label>` : ''}
        ${room ? `<div class="wc-cardio-row"><label class="wc-cardio-f"><span>Or your own move</span><input class="wc-in" maxlength="${F0.LIMITS.name}" autocomplete="off" placeholder="e.g. Hip airplanes" value="${esc(o.name)}" data-coach-field="flow-own" data-b="${b}" data-k="name"></label>
          <label class="wc-cardio-f"><span>For</span><select class="wc-rpe" data-coach-field="flow-own" data-b="${b}" data-k="secs">${secsOpt}</select></label></div>
          <button class="btn btn-ghost" data-coach-action="flow-own-add" data-b="${b}">Add my move</button>` : '<div class="wc-hint">That is the most moves a block holds.</div>'}
        <div class="wc-cx-acts"><button class="btn btn-ghost" data-coach-action="flow-keep" data-b="${b}">Make this my usual ${title.toLowerCase()}</button>${kept ? `<button class="btn btn-ghost" data-coach-action="flow-forget" data-b="${b}">Back to the coach's picks</button>` : ''}</div>
      </details></div>`;
  }
  // A guided block stopped or finished: every move whose steps all ran is ticked (a side move needs both sides).
  function flowFromClock(c, at) {
    const f = live && live.flow && live.flow[c.flow];
    if (f && at) {
      const ran = at.phase === 'done' ? c.stepOf.length : Math.max(0, at.round - (at.phase === 'work' ? 1 : 0));
      const open = new Set(c.stepOf.slice(ran));
      c.stepOf.slice(0, ran).forEach((k) => { if (!open.has(k) && f.items[k]) f.items[k].done = true; });
      if (f.items.length && f.items.every((it) => it.done)) { flowOpen[c.flow] = false; toast(FLOW_TITLE[c.flow] + ' done'); }
    }
    if (live) persistLive();
    patch([]);
  }
  function flowAction(a, t) {
    const b = String(t.dataset.b || ''), f = isFlowB(b) && live && live.flow && live.flow[b];
    if (!f || !FL()) return;
    const k = parseInt(t.dataset.k, 10), it = f.items[k];
    switch (a) {
      case 'flow-done': if (!it) return; it.done = !it.done; if (f.items.every((x) => x.done)) { flowOpen[b] = false; toast(FLOW_TITLE[b] + ' done'); } break;
      case 'flow-del': if (!it) return; f.items.splice(k, 1); break;
      case 'flow-skip': f.skipped = true; flowOpen[b] = false; break;
      case 'flow-open': f.skipped = false; flowOpen[b] = true; break;
      case 'flow-fold': flowOpen[b] = false; break;
      case 'flow-go': {
        if (!TM() || clk) return;
        const g = FL().clockOf(f.items, FLOW_TITLE[b]);
        if (!g) return;
        flowOpen[b] = true;
        clkStart(g.clock, null, null, { flow: b, stepOf: g.stepOf });
        return;
      }
      case 'flow-own-add': {
        const own = FL().ownItem(flowOwn[b].name, flowOwn[b].secs);
        if (!own) { toast('Type a name for your move first'); return; }
        if (f.items.some((x) => x.id === own.id)) { toast('That one is in already'); return; }
        if (f.items.length >= FL().LIMITS.items) return;
        f.items.push(Object.assign(own, { done: false }));
        flowOwn[b].name = '';
        break;
      }
      case 'flow-keep': case 'flow-forget': {
        const s = settings();
        s[b === 'warm' ? 'warmList' : 'coolList'] = a === 'flow-keep' ? FL().normList(f.items) : [];
        saveSettings(s);
        toast(a === 'flow-keep' ? 'Every workout now starts from this ' + FLOW_TITLE[b].toLowerCase() : 'Back to the coach picking your ' + FLOW_TITLE[b].toLowerCase());
        patch([]);
        return;
      }
      default: return;
    }
    persistLive();
    patch([]);
  }

  const RPE_HINT = 'RPE = effort: 10 nothing left · 8 two reps in the tank';
  // The top-left button keeps the workout (it only hides the logger), so it is drawn and named as "minimise", not as a close X.
  const MIN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const progText = () => setsDone(live) + '/' + setsTotal(live) + ' sets';
  const progPct = () => (setsTotal(live) ? Math.round(setsDone(live) / setsTotal(live) * 100) : 0);
  // Every working set of the lift is ticked (and it has one): the lift can fold to a single line.
  const liftDone = (x) => { const w = (x.sets || []).filter((s) => !s.warm); return w.length > 0 && w.every((s) => s.done); };
  function foldedHtml(x, i) {
    const w = (x.sets || []).filter((s) => !s.warm && s.done);
    const top = w.reduce((b, s) => { const wt = parseFloat(s.weight) || 0, r = parseFloat(s.reps) || 0; return !b || wt > b.wt || (wt === b.wt && r > b.r) ? { wt, r } : b; }, null);
    const topTxt = top ? (top.wt > 0 ? top.wt + '\u00D7' + top.r : top.r + ' reps') : '';
    return `<div class="wc-ex wc-ex-fold" data-wc-block="${i}"><button type="button" class="wc-ex-line" data-coach-action="ex-open" data-i="${i}" aria-expanded="false" aria-label="${esc(x.name)}, done: ${w.length} set${w.length === 1 ? '' : 's'}${topTxt ? ', top ' + esc(topTxt) : ''}. Open to change it">
      <span class="wc-ex-tick" aria-hidden="true">\u2713</span><span class="wc-ex-name">${esc(x.name)}</span><span class="wc-ex-sum">${w.length} set${w.length === 1 ? '' : 's'}${topTxt ? ' \u00B7 top ' + esc(topTxt) : ''}</span></button></div>`;
  }

  // The lift's own prescription (coach-10): tempo, target effort, its rest and its pinned cue, as chips under the name.
  function rxChipsHtml(x) {
    const c = RX() && x.rx ? RX().chips(x.rx) : [];
    return c.length ? `<ul class="wc-rx-chips" aria-label="Your plan for this lift">${c.map((k) => `<li class="wc-rx-chip k-${esc(k.k)}" aria-label="${esc(k.label)}">${esc(k.text)}</li>`).join('')}</ul>` : '';
  }
  // Seconds of rest after set j of lift x: the set's own, the lift's own, else the coach's lengths (Settings).
  function restAfterSet(x, j) {
    const lens = settings().restLen, dflt = { work: C().restFor(x.exId, lens), warm: lens.warm };
    return RX() ? RX().restAfter(x, j, dflt) : (x.sets[j] && x.sets[j].warm ? dflt.warm : dflt.work);
  }

  // "45 / 25 / 10 per side" under the target — barbell lifts with a target weight only.
  function platesHtml(x, ex) {
    if (ex.equip !== 'barbell' || !(x.target && parseFloat(x.target.weight) > 0)) return '';
    const p = C().platesPerSide(x.target.weight, settings().plates);
    return p ? `<div class="wc-plates">🏋 ${esc(p.text)}</div>` : '';
  }

  // "By feel" line: what the last top set's RPE says the load should be, when that differs from the target above.
  // Display only (the target is untouched), and gone once a set is logged.
  function rpeAltHtml(x) {
    if (!x.target || x.deload || doneCount(x)) return '';
    const r = C().rpeAlt(x.target, x.exId, x.repRange, sessions(), { plates: settings().plates });
    return r ? `<div class="wc-rpe-alt">🧭 By feel: ${esc(r.note)}</div>` : '';
  }

  // "Stuck 3 sessions" note with two choices. Shows only until a set is logged; never changes a number by itself.
  function stallHtml(x, i) {
    const st = x.target && x.target.stall;
    if (!st || x.deload || doneCount(x)) return '';
    const dl = st.deloadWeight != null
      ? `<button class="btn wc-stall-btn" data-coach-action="deload" data-i="${i}">Deload to ${esc(st.deloadWeight)} lb (−${esc(st.depth || 10)}%)</button>` : '';
    return `<div class="wc-stall">⚠ Same best (${esc(st.label)}) for ${esc(st.run || st.sessions)} sessions. Take a lighter week, or try a different lift.
      <div class="wc-stall-btns">${dl}<button class="btn btn-ghost wc-stall-btn" data-coach-action="swap" data-i="${i}">Swap it</button></div></div>`;
  }

  // One line under the Switch-it-up button when a muscle group is behind: re-rolling leans toward it.
  function behindHint() {
    const b = weekBalance();
    if (!b.neglected.length) return '';
    return `<div class="wc-hint wc-behind">Behind this week: ${b.neglected.slice(0, 3).map((m) => esc(C().MUSCLE_LABELS[m])).join(', ')} — 🔀 Switch it up leans that way.</div>`;
  }

  // Column labels over a lift's set rows (the rows themselves are bare boxes: "135 x [8] [RPE] check"). Same grid as a row; hidden from
  // screen readers because every field already carries its own label.
  const SET_HEAD = '<div class="wc-cols" aria-hidden="true"><span>Set</span><span>Weight</span><span></span><span>Reps</span><span>RPE</span><span>Done</span></div>';
  // What every working-set row of one lift reads from history (its live PR, last time's sets): worked out once per lift, not per row.
  // The weight steppers (coach-8): on the set that is next, one tap moves the weight by the lift's own jump (its plate step), so a
  // chalky hand does not need the keyboard. "Last" copies the previous session's weight for this set.
  function stepHtml(x, i, st, j, who, prevSet) {
    // Only the set he is on: the first unticked working set of the first lift that still has one.
    const open = (e) => (e.sets || []).findIndex((q) => !q.warm && !q.done);
    if (st.warm || st.done || !live || open(x) !== j || live.exercises.find((e) => open(e) > -1) !== x) return '';
    const lib = C().BY_ID[x.exId] || {}, step = lib.inc > 0 ? lib.inc : 5, a = `data-i="${i}" data-s="${j}"`;
    const fmtStep = String(step);
    const pw = prevSet ? parseFloat(prevSet.weight) : NaN, cur = parseFloat(st.weight);
    const last = isFinite(pw) && pw !== cur ? `<button type="button" class="wc-step-b" data-coach-action="wt-last" ${a} aria-label="${who}Use the weight from last time, ${esc(pw)} pounds">Last ${esc(pw)}</button>` : '';
    return `<div class="wc-step" role="group" aria-label="${who}Change the weight"><button type="button" class="wc-step-b" data-coach-action="wt-step" ${a} data-d="-1" aria-label="${who}Weight down ${fmtStep} pounds">\u2212${fmtStep}</button><button type="button" class="wc-step-b" data-coach-action="wt-step" ${a} data-d="1" aria-label="${who}Weight up ${fmtStep} pounds">+${fmtStep}</button>${last}</div>`;
  }
  // The weight on a set after a minus / plus tap ('wt-step', d = '-1' or '1') or "Last" ('wt-last'): the lift's own plate step (5 lb when
  // it has none). From what is typed, else the target, else last time; never below 0. Stored as text like a typed weight. NaN = no change.
  function stepWeight(a, d, x, st, prevSet) {
    const lib = C().BY_ID[x.exId] || {}, step = lib.inc > 0 ? lib.inc : 5;
    const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : NaN; };
    let nw;
    if (a === 'wt-last') nw = prevSet ? num(prevSet.weight) : NaN;
    else {
      const base = [st.weight, x.target && x.target.weight, prevSet && prevSet.weight].map(num).find((v) => !isNaN(v)) || 0;
      nw = Math.max(0, Math.round((base + (d === '-1' ? -step : step)) * 100) / 100);
    }
    if (!isNaN(nw)) st.weight = String(nw);
    return nw;
  }
  const liftCtx = (x) => ({ lp: C().livePR(x, sessions()), prev: C().previousSets(x.exId, sessions()) });
  // One set row. Inside a superset, who = 'A ' / 'B ' (for screen readers) and tag = the A1 / B1 label. ctx = liftCtx(x).
  function setRowHtml(x, i, st, j, n, who, tag, next, ctx) {
    const lp = st.warm ? null : ctx.lp;
    const prevSet = st.warm ? null : ctx.prev[n - 1];
    const prevHtml = prevSet ? `<div class="wc-prev">Previous ${esc(C().prevText(prevSet))}</div>` : '';
    const pr = lp && lp.index === j
      ? (lp.kind === 'reps'
        ? `<span class="wc-pr" title="Most reps you have done at ${esc(lp.weight)} lb or heavier (was ${esc(lp.prev)})">\u{1F3C6} Rep PR</span>`
        : `<span class="wc-pr" title="Beats your best estimated 1RM (${esc(Math.round(lp.prev))} lb)">\u{1F3C6} PR</span>`)
      : '';
    return `<div class="wc-set${st.done ? ' done' : ''}${st.warm ? ' warm' : ''}${next ? ' next' : ''}">
        ${st.warm ? '<span class="wc-n">W</span>' : `<button class="wc-n wc-kind${st.kind ? ' k-' + esc(st.kind) : ''}" data-coach-action="kind" data-i="${i}" data-s="${j}" aria-label="${who}Set ${n}${st.kind === 'drop' ? ', drop set' : st.kind === 'fail' ? ', to failure' : st.kind === 'amrap' ? ', as many reps as possible' : ''}${!st.warm && st.plan && x.target && String(st.plan) !== String(x.target.reps) ? ', plan ' + esc(st.plan) + ' reps' : ''}. Tap to change the set type">${esc(tag || n)}${esc(C().setKindLabel(st.kind))}</button>`}
        <input class="wc-in" inputmode="decimal" enterkeyhint="next" placeholder="lb" aria-label="Weight, ${who}${st.warm ? 'warm-up' : 'set'} ${st.warm ? j + 1 : n}" value="${esc(st.weight)}" data-coach-field="weight" data-i="${i}" data-s="${j}">
        <span class="wc-x-sep">×</span>
        ${st.holdPlan != null ? `<input class="wc-in wc-hold-in" inputmode="numeric" enterkeyhint="done" placeholder="${esc(st.holdPlan)}s" aria-label="Seconds held, ${who}set ${n}" value="${esc(st.hold)}" data-coach-field="hold" data-i="${i}" data-s="${j}">` : `<input class="wc-in" inputmode="numeric" enterkeyhint="done" placeholder="${esc(st.warm ? st.plan : (st.plan || (x.target && x.target.reps)))}" aria-label="Reps, ${who}${st.warm ? 'warm-up' : 'set'} ${st.warm ? j + 1 : n}" value="${esc(st.reps)}" data-coach-field="reps" data-i="${i}" data-s="${j}">`}
        <select class="wc-rpe" aria-label="RPE, ${who}${st.warm ? 'warm-up' : 'set'} ${st.warm ? j + 1 : n}" data-coach-field="rpe" data-i="${i}" data-s="${j}">
          <option value="">RPE</option>${RPES.map((r) => `<option value="${r}"${String(st.rpe) === r ? ' selected' : ''}>${r}</option>`).join('')}
        </select>
        <button class="wc-check${st.done ? ' on' : ''}" aria-pressed="${st.done ? 'true' : 'false'}" data-coach-action="done" data-i="${i}" data-s="${j}" aria-label="${who}${st.warm ? 'Warm-up' : 'Set'} ${st.warm ? j + 1 : n} done">✓</button>${st.holdPlan != null && !st.done && TM() && !clk ? `<button type="button" class="wc-hold-go" data-coach-action="hold-go" data-i="${i}" data-s="${j}" aria-label="${who}Start a ${esc(st.holdPlan)} second hold timer for set ${n}">\u25B6 ${esc(TM().mmss(st.holdPlan))}</button>` : ''}${stepHtml(x, i, st, j, who, prevSet)}${prevHtml}${pr}
      </div>`;
  }

  // ── supersets ────────────────────────────────────────────────────────
  // x.pair = "paired with the next lift". Reading left to right, a flagged lift
  // starts a pair and the one after it is its B (a stray flag on a B is ignored).
  function pairStarts(exs) {
    const out = [];
    for (let k = 0; k < exs.length - 1; k++) { if (exs[k].pair) { out.push(k); k++; } }
    return out;
  }
  function pairOf(i) {
    const s = pairStarts(live.exercises).find((k) => i === k || i === k + 1);
    return s === undefined ? null : { a: s, b: s + 1 };
  }
  // The rows of a pair in the order they are done: warm-ups first, then A1 B1 A2 B2 …
  function pairRowsHtml(a) {
    const A = live.exercises[a], B = live.exercises[a + 1];
    const split = (x) => { const warm = [], work = []; (x.sets || []).forEach((st, j) => (st.warm ? warm : work).push({ st, j })); return { warm, work }; };
    const sa = split(A), sb = split(B);
    const out = [];
    const ca = liftCtx(A), cb = liftCtx(B);
    sa.warm.forEach((r, n) => out.push({ x: A, i: a, r, n: n + 1, who: 'A ', tag: '', c: ca }));
    sb.warm.forEach((r, n) => out.push({ x: B, i: a + 1, r, n: n + 1, who: 'B ', tag: '', c: cb }));
    for (let k = 0; k < Math.max(sa.work.length, sb.work.length); k++) {
      if (sa.work[k]) out.push({ x: A, i: a, r: sa.work[k], n: k + 1, who: 'A ', tag: 'A' + (k + 1), c: ca });
      if (sb.work[k]) out.push({ x: B, i: a + 1, r: sb.work[k], n: k + 1, who: 'B ', tag: 'B' + (k + 1), c: cb });
    }
    const nextAt = out.findIndex((o) => !o.r.st.done);
    return out.map((o, idx) => setRowHtml(o.x, o.i, o.r.st, o.r.j, o.n, o.who, o.tag, idx === nextAt, o.c)).join('');
  }
  function pairHtml(a) {
    return `<div class="wc-ss" data-wc-block="${a}"><div class="wc-ss-h"><span>⇄ Superset — do A, then B; one rest after each pair</span><button class="wc-link" data-coach-action="pair-next" data-i="${a}">Unpair</button></div>
      ${exerciseHtml(live.exercises[a], a, 'A')}${exerciseHtml(live.exercises[a + 1], a + 1, 'B')}
      <div class="wc-ss-rows">${SET_HEAD}${pairRowsHtml(a)}</div>
      <div class="wc-ss-add"><button class="wc-add" data-coach-action="add-set" data-i="${a}">+ set A</button><button class="wc-add" data-coach-action="add-set" data-i="${a + 1}">+ set B</button></div></div>`;
  }
  function cardsHtml() {
    const starts = pairStarts(live.exercises);
    let out = '';
    for (let i = 0; i < live.exercises.length; i++) {
      if (starts.includes(i)) { out += pairHtml(i); i++; } else out += exerciseHtml(live.exercises[i], i);
    }
    return out;
  }
  // One rest per pair: only once BOTH lifts' sets of this round are done (either order).
  function pairRest(pr, i, j) {
    const a = live.exercises[pr.a], b = live.exercises[pr.b];
    const mine = i === pr.a ? a : b, other = i === pr.a ? b : a;
    const r = mine.sets.slice(0, j + 1).filter((s) => !s.warm).length - 1;
    const ps = other.sets.filter((s) => !s.warm)[r];
    if (ps && !ps.done) return;
    const wa = a.sets.filter((s) => !s.warm), wb = b.sets.filter((s) => !s.warm);
    let label = 'next exercise';
    for (let k = 0; k < Math.max(wa.length, wb.length); k++) {
      if (wa[k] && !wa[k].done) { label = 'next: ' + a.name + ' set ' + (k + 1); break; }
      if (wb[k] && !wb[k].done) { label = 'next: ' + b.name + ' set ' + (k + 1); break; }
    }
    const lens = settings().restLen;
    startRest(Math.max(C().restFor(a.exId, lens), C().restFor(b.exId, lens)), label);
  }

  // "Last time (Oct 14): 135×8, 135×8" — read-only context; never fills or changes a number.
  function lastTimeHtml(x) {
    const lt = C().lastTime(x.exId, sessions());
    const rt = C().rpeTrendText(C().rpeTrend(x.exId, sessions(), 6));
    return (lt ? `<div class="wc-last">${esc(lt.text)}</div>` : '') + (rt ? `<div class="wc-last wc-rpe-trend">${esc(rt)}</div>` : '');
  }

  // Per-lift note: last time's note comes back as a line, and one field for today's (saved on change, offline).
  function noteHtml(x) {
    const N = window.NBDExNotes;
    if (!N) return '';
    const map = readJson(NOTES, {});
    const prev = N.lastBefore(map, x.exId, today());
    const mine = N.on(map, x.exId, today());
    return (prev ? `<div class="wc-last wc-note-prev">📝 Last time (${esc(fmtDay(prev.dk))}): ${esc(prev.text)}</div>` : '') +
      (mine || noteOpen.has(x.exId) ? `<input class="wc-in wc-note" maxlength="${N.MAX}" placeholder="Note for next time" aria-label="Note for ${esc(x.name)}" autocomplete="off" value="${esc(N.on(map, x.exId, today()))}" data-coach-field="exnote" data-ex="${esc(x.exId)}">`
        : `<button type="button" class="wc-link wc-note-add" data-coach-action="note-open" data-ex="${esc(x.exId)}" aria-label="Add a note for ${esc(x.name)}">+ Add note</button>`);
  }

  // Log Book layout: Last / Best / Today in one row above the sets. Other layouts get nothing (and the same markup as ever).
  function uiLayout() { try { return (document.documentElement && document.documentElement.getAttribute('data-ui')) || ''; } catch (_) { return ''; } }
  function logbookRowHtml(x) {
    if (uiLayout() !== 'logbook') return '';
    const r = C().snapshotRow(x.exId, x.target, sessions());
    const cell = (label, v, unit) => '<span class="wc-lb-c"><span class="wc-lb-l">' + label + '</span><span class="wc-lb-v">' + (v ? esc(v) + (unit || '') : '\u2014') + '</span></span>';
    return '<div class="wc-lbrow">' + cell('Last', r.last) + cell('Best e1RM', r.best, r.best ? ' lb' : '') + cell('Today', r.today) + '</div>';
  }

  // ── lifts added, moved or removed mid-workout (2026-11-29) ───────────
  // An added lift sits in no slot of the day (slot -1): no anchor, no warm-ups, swapped for another lift of the same movement.
  // Moving keeps every lift's slot (the slot, not the place in the list, is what the next build of this day reads).
  const inDay = (x) => !!((C().SPLITS[live.split] || { slots: [] }).slots[x.slot]);
  function liftOptions(x, ids, so) {
    if (inDay(x)) return C().swapOptions(live.split, x.slot, ids, sessions(), { today: today(), equip: so.equip, avoid: so.avoid });
    const pat = (C().BY_ID[x.exId] || {}).pattern;
    return C().EXERCISES.filter((e) => e.pattern === pat && so.equip.includes(e.equip) && !ids.includes(e.id) && !C().isAvoided(e, so.avoid)).slice(0, 5);
  }
  let addOpen = false, addPat = '';
  // "+ Add a lift": the movements first (the ones behind this week on top), then that movement's lifts he can do today.
  function addLiftHtml() {
    let body = '';
    if (addOpen) {
      const so = settings(), ids = live.exercises.map((e) => e.exId), behind = weekBalance().neglected.slice(0, 3);   // the same three the card names
      const can = C().EXERCISES.filter((e) => so.equip.includes(e.equip) && !C().isAvoided(e, so.avoid) && !ids.includes(e.id));
      const pats = Object.keys(C().PATTERN_LABELS).filter((p) => can.some((e) => e.pattern === p));
      const late = (p) => (can.some((e) => e.pattern === p && behind.includes(e.muscle)) ? 0 : 1);
      pats.sort((a, b) => late(a) - late(b));
      const chips = pats.map((p) => `<button class="wc-chip${addPat === p ? ' on' : ''}" aria-pressed="${addPat === p ? 'true' : 'false'}" data-coach-action="add-pat" data-val="${esc(p)}">${esc(C().PATTERN_LABELS[p])}${late(p) ? '' : ' · behind'}</button>`).join('');
      const lifts = addPat ? can.filter((e) => e.pattern === addPat).map((e) => `<button class="wc-swap-opt" data-coach-action="add-lift" data-ex="${esc(e.id)}">${esc(e.name)}</button>`).join('') : '';
      body = `<div class="wc-add-panel" id="wcAddPanel"><div class="wc-lbl">Movement</div><div class="wc-chips">${chips || '<span class="wc-hint">Nothing else fits your equipment and avoid list.</span>'}</div>
        ${addPat ? `<div class="wc-lbl">Add to the end of today</div><div class="wc-swaps">${lifts || '<span class="wc-hint">None left for this movement.</span>'}</div>` : '<div class="wc-hint">Pick a movement. "Behind" means those muscles have few sets this week.</div>'}</div>`;
    }
    return `<div class="wc-addlift" data-wc-block="add"><button class="wc-add" data-coach-action="add-open" aria-expanded="${addOpen ? 'true' : 'false'}" aria-controls="wcAddPanel">${addOpen ? 'Close' : '+ Add a lift'}</button>${body}</div>`;
  }
  function addLift(id) {
    const ex = C().BY_ID[id];
    if (!live || !ex) return false;
    if (live.exercises.some((x) => x.exId === id)) { toast(ex.name + ' is already in today’s workout'); return false; }
    const so = settings(), repRange = ex.compound ? [6, 10] : [10, 15];
    const target = C().targetFor(id, repRange, sessions(), { plates: so.plates });
    live.exercises.push({ exId: id, name: ex.name, slot: -1, added: true, repRange, target, sets: C().setsFor(null, id, target, 3, {}) });
    return true;
  }
  // The per-lift view state is kept by place in the list: after a move or a removal it follows its lift.
  function remapLayout(map) {
    const m = (k) => (k < 0 ? k : map(k));
    exOpen = new Set([...exOpen].map(m).filter((k) => k >= 0)); justDone = m(justDone); swapOpen = m(swapOpen);
  }
  function moveLift(i, dir) {
    const ex = live && live.exercises, k = i + dir;
    if (!ex || !ex[i] || !ex[k]) return false;
    if (pairOf(i) || pairOf(k)) { toast('Unpair the superset first'); return false; }
    const t = ex[i]; ex[i] = ex[k]; ex[k] = t;
    remapLayout((n) => (n === i ? k : n === k ? i : n));
    return true;
  }
  function removeLift(i) {
    const ex = live && live.exercises;
    if (!ex || !ex[i]) return false;
    if (ex.length === 1) { toast('It is the only lift. Discard the workout instead.'); return false; }
    const pr = pairOf(i);
    if (pr && pr.b === i) delete ex[pr.a].pair;   // its A is no longer paired with anything
    ex.splice(i, 1);
    remapLayout((n) => (n === i ? -1 : n > i ? n - 1 : n));
    swapOpen = -1;
    return true;
  }

  // Demo photos (2026-12-02): a small start/end flip beside the lift's name; a tap opens both photos, the muscles it trains and the steps.
  // A lift with no photo (his own, or no honest match in the public-domain set) shows the header as before.
  // His own lifts (coach-13) show his photo, steps, muscles and link in the same panel; a built-in lift's photos come first.
  function mediaOf(exId) {
    const md = M() && M().mediaFor(exId);
    if (md) return md;
    const c = C().customHow && String(exId || '').indexOf('my_') === 0 ? custom.find((k) => k.id === exId) : null;
    return c ? C().customHow(c, photos[exId]) : null;
  }
  function thumbHtml(x) {
    const md = mediaOf(x.exId);
    if (!md) return '';
    const on = howOpen.has(x.exId);
    if (!md.imgs.length) return `<button type="button" class="wc-thumb wc-thumb-txt" data-coach-action="how" data-i="${esc(live.exercises.indexOf(x))}" data-ex="${esc(x.exId)}" aria-expanded="${on ? 'true' : 'false'}" aria-label="${on ? 'Hide' : 'Show'} how to do ${esc(x.name)}">How</button>`;
    return `<button type="button" class="wc-thumb${md.imgs.length > 1 ? ' flip' : ''}" data-coach-action="how" data-i="${esc(live.exercises.indexOf(x))}" data-ex="${esc(x.exId)}" aria-expanded="${on ? 'true' : 'false'}" aria-label="${on ? 'Hide' : 'Show'} how to do ${esc(x.name)}">${md.imgs.map((u) => `<img src="${esc(u)}" alt="" width="64" height="43" loading="lazy" decoding="async">`).join('')}</button>`;
  }
  function howHtml(x) {
    const md = howOpen.has(x.exId) && mediaOf(x.exId);
    if (!md) return '';
    return mediaBlock(x.exId, x.name, md);
  }
  // The photos, body map, steps and link of a lift: the how panel on a live lift, and the top of the lift's own page (coach-15).
  function mediaBlock(exId, name, md) {
    const own = String(exId).indexOf('my_') === 0, cap = own ? ['Your photo'] : ['Start', 'Finish'];
    const pics = md.imgs.map((u, n) => `<figure class="wc-how-fig"><img src="${esc(u)}" alt="${esc(name)}, ${own ? 'your photo' : (cap[n] ? cap[n].toLowerCase() : 'position') + ' position'}" width="280" height="187" loading="lazy" decoding="async"><figcaption>${cap[n] || ''}</figcaption></figure>`).join('');
    const steps = md.steps.length ? `<ol class="wc-how-steps">${md.steps.slice(0, 8).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : '';
    const lvl = md.level ? `<span class="wc-how-lvl">${esc(md.level)}</span>` : '';
    const link = md.link ? `<a class="wc-how-link" href="${esc(md.link)}" target="_blank" rel="noopener noreferrer">How-to link ↗<span class="wc-sr"> (opens outside the app)</span></a>` : '';
    const map = M() ? `<div class="wc-how-map">${M().bodySvg({ primary: md.primary, secondary: md.secondary })}${lvl}</div>` : '';
    return `<div class="wc-how">${pics ? `<div class="wc-how-pics">${pics}</div>` : ''}<div class="wc-how-body">${map}${steps}</div>${link}</div>`;
  }

  function exerciseHtml(x, i, role) {
    if (!role && swapOpen !== i && i !== justDone && !exOpen.has(i) && liftDone(x)) return foldedHtml(x, i);
    const ex = C().BY_ID[x.exId] || {};
    let workN = 0;
    const ctx = role ? null : liftCtx(x);
    const rows = role ? '' : (x.sets || []).map((st, j) => setRowHtml(x, i, st, j, st.warm ? workN : ++workN, '', '', false, ctx)).join('');
    const nx = live.exercises[i + 1];
    const pairBtn = !role && nx && !nx.pair ? `<button class="wc-link" data-coach-action="pair-next" data-i="${i}">⇄ Pair with next lift (superset)</button>` : '';
    let swaps = '';
    if (swapOpen === i) {
      const so = settings();
      const ids = live.exercises.map((e) => e.exId);
      const opts = liftOptions(x, ids, so);
      const avoided = inDay(x) ? C().avoidedOptions(live.split, x.slot, ids, { equip: so.equip, avoid: so.avoid }) : [];
      // Move and remove (2026-11-29): a rack taken, short on time. A lift with sets logged needs a second tap to remove.
      const n = live.exercises.length, logged = doneCount(x);
      // A superset moves as it is (unpair it to move one half), so its lifts offer Remove only.
      const move = `<div class="wc-swaps wc-move" role="group" aria-label="Move or remove ${esc(x.name)}">${role ? '' : `
        <button class="wc-swap-opt" data-coach-action="ex-up" data-i="${i}"${i === 0 ? ' disabled' : ''} aria-label="Move ${esc(x.name)} up">↑ Up</button>
        <button class="wc-swap-opt" data-coach-action="ex-down" data-i="${i}"${i === n - 1 ? ' disabled' : ''} aria-label="Move ${esc(x.name)} down">↓ Down</button>`}
        ${RX() ? `<button class="wc-swap-opt" data-coach-action="rx-open" data-i="${i}" aria-label="Plan ${esc(x.name)}: sets, reps, rest, tempo and a note">\u270E Sets &amp; rest</button>` : ''}
        ${XP() ? `<button class="wc-swap-opt" data-coach-action="ex-page" data-i="${i}" data-ex="${esc(x.exId)}" aria-label="Everything about ${esc(x.name)}: how to do it, your numbers and other options">\u24D8 About this lift</button>` : ''}
        <button class="wc-swap-opt wc-danger" data-coach-action="ex-remove" data-i="${i}">${armed === 'rmex:' + i ? 'Tap again: ' + logged + ' logged set' + (logged === 1 ? '' : 's') + ' go' : 'Remove lift'}</button></div>`;
      swaps = `${move}<div class="wc-lbl">Swap to</div><div class="wc-swaps"><button class="wc-swap-opt wc-avoid-btn" data-coach-action="avoid-ex" data-i="${i}" title="Stop offering this one">${armed === 'avoidx:' + i ? 'Sure? Tap again' : 'Avoid this lift'}</button></div><div class="wc-swaps">${opts
        .map((o) => `<button class="wc-swap-opt" data-coach-action="swap-to" data-i="${i}" data-ex="${esc(o.id)}">${esc(o.name)}</button>`).join('') || '<span class="wc-hint">No other options with your equipment</span>'}</div>`;
      if (avoided.length) {
        swaps += swapShowAvoided
          ? `<div class="wc-hint">⚠ You're avoiding these. Tap one twice to use it anyway.</div><div class="wc-swaps">${avoided
              .map((o) => `<button class="wc-swap-opt wc-avoided" data-coach-action="swap-to" data-i="${i}" data-ex="${esc(o.id)}">${esc(o.name)}${armed === 'avoid:' + o.id ? ' — tap again' : ''}</button>`).join('')}</div>`
          : `<button class="wc-link" data-coach-action="show-avoided">Show ${avoided.length} I'm avoiding</button>`;
      }
    }
    return `<div class="wc-ex${role ? ' wc-ss-ex' : ''}"${role ? '' : ' data-wc-block="' + i + '"'}>
      <div class="wc-ex-h">${thumbHtml(x)}<div class="wc-ex-t"><div class="wc-ex-name">${role ? `<span class="wc-ss-tag">${role}</span> ` : ''}${esc(x.name)}</div>
        <div class="wc-ex-sub">${esc(x.repRange[0])}–${esc(x.repRange[1])} reps · ${esc(ex.equip || '')}</div>${rxChipsHtml(x)}</div>
        <div class="wc-ex-btns">${!role && liftDone(x) ? `<button class="btn btn-ghost wc-swap" data-coach-action="ex-fold" data-i="${i}" aria-label="Fold ${esc(x.name)} to one line">Fold</button>` : ''}
        <button class="btn btn-ghost wc-swap" data-coach-action="swap" data-i="${i}" aria-expanded="${swapOpen === i ? 'true' : 'false'}" aria-label="${swapOpen === i ? 'Close the options for ' + esc(x.name) : 'Options for ' + esc(x.name) + ': swap, move or remove'}">${swapOpen === i ? 'Close' : 'Swap ⋯'}</button></div></div>
      ${howHtml(x)}${logbookRowHtml(x)}<div class="wc-target">🎯 ${esc(x.target && x.target.note)}</div>
      ${lastTimeHtml(x)}
      ${stallHtml(x, i)}
      ${platesHtml(x, ex)}
      ${noteHtml(x)}
      ${rpeAltHtml(x)}
      ${swaps}${rows ? (x.rx && x.rx.mode === 'time' ? SET_HEAD.replace('<span>Reps</span>', '<span>Secs</span>') : SET_HEAD) : ''}${rows}
      ${role ? '' : `<button class="wc-add" data-coach-action="add-set" data-i="${i}">+ set</button>${pairBtn}`}
    </div>`;
  }

  // "My exercises": lifts the built-in library does not have. They join the rotation and the swap list like any other lift.
  function customHtml() {
    const rows = custom.map((c) => `<div class="wc-cx"><span><b>${esc(c.name)}</b> · ${esc(C().PATTERN_LABELS[c.pattern])} · ${esc(c.equip)}${photos[c.id] || c.steps || c.link ? ' · has a how-to' : ''}</span><span class="wc-cx-acts">${C().customHow ? `<button class="btn btn-ghost wc-cx-del" data-coach-action="cx-open" data-id="${esc(c.id)}" aria-label="Edit ${esc(c.name)}: muscles, steps, link and photo">Edit</button>` : ''}<button class="btn btn-ghost wc-cx-del" data-coach-action="custom-del" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">Remove</button></span></div>`).join('');
    const opt = (v, label, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(label)}</option>`;
    return `<div class="wc-lbl">My exercises</div>${rows || '<div class="wc-hint">None yet.</div>'}
      <div class="wc-cx-add">
        <input class="wc-in wc-cx-name" maxlength="40" placeholder="Name, e.g. Cable fly" aria-label="New exercise name" value="${esc(cxDraft.name)}" data-coach-field="cx" data-k="name">
        <select class="wc-rpe" aria-label="Movement" data-coach-field="cx" data-k="pattern">${Object.keys(C().PATTERN_LABELS).map((p) => opt(p, C().PATTERN_LABELS[p], cxDraft.pattern)).join('')}</select>
        <select class="wc-rpe" aria-label="Equipment" data-coach-field="cx" data-k="equip">${C().EQUIP.map((e) => opt(e, e, cxDraft.equip)).join('')}</select>
        <button class="btn wc-go" data-coach-action="custom-add">Add</button>
      </div>${C().customHow ? '<button class="wc-add" data-coach-action="cx-open" data-id="">+ Add one with muscles, steps, a link or a photo</button>' : ''}`;
  }
  // "My routines" in the settings: rename (type, then leave the box) and remove. Saving happens from a workout.
  function routinesHtml() {
    if (!routines.length) return '<div class="wc-lbl">My routines</div><div class="wc-hint">None yet - open a workout and tap Save as routine.</div>';
    return `<div class="wc-lbl">My routines</div>${routines.map((r) => `<div class="wc-cx"><input class="wc-in wc-cx-name" maxlength="40" aria-label="Routine name" value="${esc(r.name)}" data-coach-field="rt-name" data-id="${esc(r.id)}"><button class="btn btn-ghost wc-cx-del" data-coach-action="routine-del" data-id="${esc(r.id)}" aria-label="Remove ${esc(r.name)}">Remove</button></div>${RX() ? `<div class="wc-swaps wc-rt-lifts" role="group" aria-label="Plan each lift of ${esc(r.name)}">${r.lifts.map((l, k) => `<button class="wc-swap-opt" data-coach-action="rx-open" data-id="${esc(r.id)}" data-k="${k}" aria-label="Plan ${esc(l.name || (C().BY_ID[l.exId] || {}).name || l.exId)} in ${esc(r.name)}${l.rx ? ' (has a plan)' : ''}">${l.rx ? '\u270E ' : ''}${esc(l.name || (C().BY_ID[l.exId] || {}).name || l.exId)}</button>`).join('')}</div>` : ''}`).join('')}`;
  }
  // The lists live on this device only; another tab or the installed app may have changed them since this page loaded, so every
  // mutator re-reads storage first (otherwise its save would silently overwrite the other copy's changes).
  // Routines, custom lifts and check-ins sync through userSettings (ds-firebase-sync.js SETTINGS, audit 2026-11-14 #2):
  // every successful write is stamped so the newer copy wins across devices.
  function stamp(key) { if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(key); }
  function reloadLists() {
    try { routines = C().normRoutines(readJson(ROUTINES, [])); custom = C().setCustomExercises(readJson(CUSTOM, [])); } catch (_) { /* keep what we have */ }
    try { if (C().normPhotos) photos = C().normPhotos(readJson(CXPHOTO, {}), custom); } catch (_) { /* keep what we have */ }
  }
  // The sync restored routines / custom lifts from the cloud (ds-firebase-sync.js): reload them (custom lifts join the library).
  if (typeof window.addEventListener === 'function') window.addEventListener('nbd-ds-settings-restored', () => { reloadLists(); refreshCard(); });
  const SAVE_FAILED = "Couldn't save that on this phone - storage is full or blocked";
  function saveRoutine() {
    if (!live) return;
    reloadLists();
    if (routines.length >= 30) { toast('That is plenty of routines - remove one first'); return; }
    const name = C().nextRoutineName(routines, live.split);
    const r = C().routineFromSession(live, name, 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
    if (!r) { toast('Add a set first - there is nothing to save yet'); return; }
    const before = routines;
    routines = C().normRoutines(routines.concat([r]));
    if (!writeJson(ROUTINES, routines)) { routines = before; toastErr(SAVE_FAILED); return; }
    stamp(ROUTINES);
    toast('Saved as ' + name + ' - rename it under the gear');
    render();
  }
  function startRoutine(id) {
    if (live) { open(); return; }
    const r = routines.find((x) => x.id === id);
    const so = settings();
    const built = r && C().buildFromRoutine(r, sessions(), repeatOpts());
    if (!built) { toast('Nothing left to build from that routine - check your avoid list and equipment'); return; }
    live = Object.assign(built, { id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), seed: Date.now() % 1000000007, startedAt: Date.now() });
    applyDeloadTo(live);
    const rec = readJson(READY, {})[today()];
    if (rec) { live.ready = Object.assign({}, rec); applyReadyTo(live); }
    persistLive();
    open();
    if (built.skipped) toast('Skipped ' + built.skipped + ' lift' + (built.skipped === 1 ? '' : 's') + ' you avoid, can\'t do with your equipment, or have removed');
  }
  function addCustom() {
    reloadLists();
    const name = String(cxDraft.name || '').replace(/\s+/g, ' ').trim();
    if (!name) { toast('Type a name first'); return; }
    if (custom.length >= 30) { toast('That is plenty - remove one first'); return; }
    const next = C().setCustomExercises(custom.concat([{ name, pattern: cxDraft.pattern, equip: cxDraft.equip, compound: false }]));
    if (next.length === custom.length) { toast('You already have that one (or it is not valid)'); C().setCustomExercises(custom); return; }
    if (!writeJson(CUSTOM, next)) { C().setCustomExercises(custom); toastErr(SAVE_FAILED); return; }
    stamp(CUSTOM);
    custom = next;
    cxDraft = { name: '', pattern: cxDraft.pattern, equip: cxDraft.equip };
    toast('Added ' + name);
    render();
  }
  function removeCustom(id) {
    reloadLists();
    const before = custom;
    custom = C().setCustomExercises(custom.filter((c) => c.id !== id));
    if (!writeJson(CUSTOM, custom)) { custom = C().setCustomExercises(before); toastErr(SAVE_FAILED); return; }
    stamp(CUSTOM);
    if (photos[id]) { const ph = Object.assign({}, photos); delete ph[id]; if (writeJson(CXPHOTO, ph)) photos = ph; }
    render();
  }

  // ── his own lift, in full (coach-13) ─────────────────────────────────
  function cxOpen(id) {
    if (!C().customHow) return;
    reloadLists();
    const c = id ? custom.find((k) => k.id === id) : null;
    if (id && !c) { toast('That lift is gone - it was removed on another screen'); render(); return; }
    const base = c || { name: String(cxDraft.name || '').trim(), pattern: cxDraft.pattern, equip: cxDraft.equip, compound: false };
    cxEdit = { id: c ? c.id : '', d: { name: base.name, pattern: base.pattern, equip: base.equip, compound: !!base.compound, primary: (base.primary || []).slice(), secondary: (base.secondary || []).slice(), steps: (base.steps || []).join('\n'), link: base.link || '' }, photo: c ? photos[c.id] || '' : '', err: '', field: '' };
    render();
  }
  function cxEditHtml() {
    const e = cxEdit, d = e.d, K = C();
    const bad = (f) => (e.field === f ? ' aria-invalid="true"' : '');
    const opt = (v, label, cur) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(label)}</option>`;
    const top = `<div class="wc-top"><button class="wc-x" data-coach-action="cx-cancel" aria-label="Close. Nothing is saved">✕</button><div class="wc-title">${e.id ? 'My lift' : 'New lift'}${d.name ? ': ' + esc(d.name) : ''}</div><span></span></div>`;
    const chips = (tier, label, cap) => `<div class="wc-lbl" id="wcCx-${tier}">${label} <span class="wc-hint">(up to ${cap})</span></div><div class="wc-chips" role="group" aria-labelledby="wcCx-${tier}">${K.MUSCLES.map((g) => { const on = d[tier].indexOf(g) > -1; return `<button class="wc-chip${on ? ' on' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-coach-action="cx-mus" data-tier="${tier}" data-g="${esc(g)}">${esc(K.MUSCLE_LABELS[g])}</button>`; }).join('')}</div>`;
    const map = M() && (d.primary.length || d.secondary.length) ? `<div class="wc-how-map wc-cx-map" aria-hidden="true">${M().bodySvg({ primary: d.primary, secondary: d.secondary })}</div>` : '';
    const photo = `<div class="wc-lbl">Photo <span class="wc-hint">(kept on this phone only)</span></div>
      ${e.photo ? `<figure class="wc-how-fig wc-cx-photo"><img src="${esc(e.photo)}" alt="Your photo of ${esc(d.name || 'this lift')}" width="180" height="120"></figure>` : ''}
      <div class="wc-cx-acts"><label class="btn btn-ghost wc-restore-pick"${bad('photo')}>${e.photo ? 'Change the photo' : 'Add a photo'}<input type="file" class="wc-file" accept="image/*" data-coach-field="cx-photo"></label>${e.photo ? '<button class="btn btn-ghost" data-coach-action="cx-photo-del">Remove the photo</button>' : ''}</div>`;
    return `<div class="wc-box wc-plan wc-cx-ed">${top}
      <label class="wc-lbl" for="wcCxName">Name</label><input class="wc-in wc-cx-name" id="wcCxName" maxlength="40" autocomplete="off" value="${esc(d.name)}" data-coach-field="cxe" data-k="name"${bad('name')}>
      <div class="wc-cardio-row"><label class="wc-cardio-f"><span>Movement</span><select class="wc-rpe" data-coach-field="cxe" data-k="pattern">${Object.keys(K.PATTERN_LABELS).map((p) => opt(p, K.PATTERN_LABELS[p], d.pattern)).join('')}</select></label>
        <label class="wc-cardio-f"><span>Equipment</span><select class="wc-rpe" data-coach-field="cxe" data-k="equip">${K.EQUIP.map((q) => opt(q, q, d.equip)).join('')}</select></label></div>
      <div class="wc-lbl">Kind of lift</div><div class="wc-chips" role="group" aria-label="Kind of lift">
        <button class="wc-chip${d.compound ? ' on' : ''}" aria-pressed="${d.compound ? 'true' : 'false'}" data-coach-action="cx-compound" data-val="1">Big lift (many joints)</button>
        <button class="wc-chip${d.compound ? '' : ' on'}" aria-pressed="${d.compound ? 'false' : 'true'}" data-coach-action="cx-compound" data-val="0">Small lift (one joint)</button></div>
      ${chips('primary', 'Works mainly', K.CUSTOM_LIMITS.primary)}${chips('secondary', 'Also works', K.CUSTOM_LIMITS.secondary)}${map}
      <label class="wc-lbl" for="wcCxSteps">How to do it <span class="wc-hint">(a step a line, up to ${K.CUSTOM_LIMITS.steps})</span></label>
      <textarea class="wc-in wc-cx-steps" id="wcCxSteps" rows="5" maxlength="1400" placeholder="Set the cable at chest height&#10;Step forward, a slight bend in the elbows&#10;Squeeze the hands together" data-coach-field="cxe" data-k="steps"${bad('steps')}>${esc(d.steps)}</textarea>
      <label class="wc-lbl" for="wcCxLink">A how-to link <span class="wc-hint">(a video or a page, https://)</span></label>
      <input class="wc-in wc-cx-name" id="wcCxLink" type="url" inputmode="url" autocomplete="off" maxlength="${K.CUSTOM_LIMITS.link}" placeholder="https://" value="${esc(d.link)}" data-coach-field="cxe" data-k="link"${bad('link')}>
      ${photo}
      ${e.err ? `<div class="wc-odd" role="alert">${esc(e.err)}</div>` : ''}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="cx-save">Save</button>${e.id ? `<button class="btn btn-ghost" data-coach-action="cx-remove" data-id="${esc(e.id)}">Remove this lift</button>` : ''}<button class="btn btn-ghost" data-coach-action="cx-cancel">Cancel</button></div></div>`;
  }
  function cxMuscle(tier, g) {
    const d = cxEdit && cxEdit.d, K = C();
    if (!d || (tier !== 'primary' && tier !== 'secondary') || K.MUSCLES.indexOf(g) === -1) return;
    const other = tier === 'primary' ? 'secondary' : 'primary', L = d[tier], k = L.indexOf(g);
    if (k > -1) L.splice(k, 1);
    else {
      if (L.length >= K.CUSTOM_LIMITS[tier]) { toast('Up to ' + K.CUSTOM_LIMITS[tier] + ' there - take one off first'); return; }
      L.push(g);
      const o = d[other].indexOf(g); if (o > -1) d[other].splice(o, 1);   // a muscle is either "mainly" or "also", not both
    }
    render();
  }
  function cxSave() {
    const e = cxEdit;
    if (!e) return;
    reloadLists();
    const d = e.d, K = C(), name = String(d.name || '').replace(/\s+/g, ' ').trim();
    const fail = (field, err) => { e.field = field; e.err = err; render(); say(err); };
    if (!name) return fail('name', 'Give it a name.');
    const mine = !!e.id && custom.some((c) => c.id === e.id);
    if (!mine && custom.length >= 30) return fail('name', 'That is plenty of your own lifts - remove one first.');
    if (custom.some((c) => c.id !== e.id && c.name.toLowerCase() === name.toLowerCase())) return fail('name', 'You already have a lift called ' + name + '.');
    if (String(d.steps || '').split(/\r?\n/).filter((s) => s.trim()).length > K.CUSTOM_LIMITS.steps) return fail('steps', 'Up to ' + K.CUSTOM_LIMITS.steps + ' steps, one a line.');
    if (String(d.link || '').trim() && !K.normLink(d.link)) return fail('link', 'The link has to be a full web address starting with https://');
    const item = { name, pattern: d.pattern, equip: d.equip, compound: !!d.compound, primary: d.primary, secondary: d.secondary, steps: d.steps, link: d.link };
    if (mine) item.id = e.id;
    const before = custom, list = mine ? custom.map((c) => (c.id === e.id ? item : c)) : custom.concat([item]);
    const next = K.setCustomExercises(list), saved = next.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!saved) { K.setCustomExercises(before); return fail('name', 'That lift could not be saved - check the movement and equipment.'); }
    if (!writeJson(CUSTOM, next)) { K.setCustomExercises(before); toastErr(SAVE_FAILED); return; }
    stamp(CUSTOM);
    custom = next;
    const ph = Object.assign({}, photos);
    if (e.photo) ph[saved.id] = e.photo; else delete ph[saved.id];
    const clean = K.normPhotos(ph, custom);
    if (JSON.stringify(clean) !== JSON.stringify(photos)) {
      if (writeJson(CXPHOTO, clean)) photos = clean;
      else toastErr('Saved ' + name + ', but the photo did not fit on this phone - try a smaller one');
    }
    if (!mine) cxDraft = { name: '', pattern: cxDraft.pattern, equip: cxDraft.equip };
    cxEdit = null;
    toast('Saved ' + name);
    render();
  }
  // A picked photo is drawn onto a canvas at 360 px at most and kept as a JPEG: small enough for the phone's storage, and the
  // re-encode drops the camera's EXIF (GPS) data. Nothing leaves the phone.
  function shrinkPhoto(file) {
    return new Promise((ok, no) => {
      let url = '';
      try { url = URL.createObjectURL(file); } catch (err) { no(err); return; }
      const img = new Image();
      img.addEventListener('load', () => {
        try {
          const MAX = 360, w = img.naturalWidth || 1, h = img.naturalHeight || 1, k = Math.min(1, MAX / Math.max(w, h));
          const cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          let q = 0.82, out = cv.toDataURL('image/jpeg', q);
          while (out.length > C().CUSTOM_LIMITS.photo && q > 0.4) { q -= 0.14; out = cv.toDataURL('image/jpeg', q); }
          ok(out);
        } catch (err) { no(err); } finally { try { URL.revokeObjectURL(url); } catch (_) { /* freed on unload */ } }
      });
      img.addEventListener('error', () => { try { URL.revokeObjectURL(url); } catch (_) { /* freed on unload */ } no(new Error('decode')); });
      img.src = url;
    });
  }
  function cxPhotoPick(el) {
    const file = el && el.files && el.files[0];
    try { el.value = ''; } catch (_) { /* the same photo can still be picked again on most browsers */ }
    if (!file || !cxEdit) return;
    const fail = (err) => { if (!cxEdit) return; cxEdit.err = err; cxEdit.field = 'photo'; render(); say(err); };
    if (!/^image\//.test(String(file.type || ''))) { fail('That file is not a picture.'); return; }
    if (file.size > 25 * 1024 * 1024) { fail('That picture is too big - pick a smaller one.'); return; }
    const shrink = window.NBDCoachShrinkPhoto || shrinkPhoto;   // tests stand in for the canvas here
    shrink(file).then((url) => {
      if (!cxEdit) return;
      const p = C().normPhoto(url);
      if (!p) { fail('That picture could not be made small enough - try another one.'); return; }
      cxEdit.photo = p; cxEdit.err = ''; cxEdit.field = '';
      render();
    }, () => fail('That picture could not be read - try another one.'));
  }

  // where: 'live' (the gear inside a workout) or 'view' (its own screen, from the card).
  function settingsHtml(s, where) {
    const radio = (name, val, label, cur) => `<button class="wc-chip${cur === val ? ' on' : ''}" aria-pressed="${cur === val ? 'true' : 'false'}" data-coach-action="set-${name}" data-val="${val}">${label}</button>`;
    return `<div class="wc-settings">
      <div class="wc-hint wc-safety">${SAFETY}</div>
      <div class="wc-lbl">Rotation</div><div class="wc-chips">${radio('rotation', 'ppl', 'Push / Pull / Legs', s.rotation)}${radio('rotation', 'ul', 'Upper / Lower', s.rotation)}${radio('rotation', 'full', 'Full Body', s.rotation)}${s.program ? s.program.rotations.map((r) => radio('rotation', r.id, esc(r.name), s.rotation)).join('') : ''}</div>
      ${where === 'view' && s.program ? programHtml(s) : ''}
      <div class="wc-lbl">Look</div><div class="wc-chips wc-theme">${radio('theme', 'dark', '☾ Dark', s.theme)}${radio('theme', 'light', '☀ Light', s.theme)}</div>
      <div class="wc-lbl">Main lift changes</div><div class="wc-chips">${radio('freshness', 'steady', 'Every 6 sessions', s.freshness)}${radio('freshness', 'mixed', 'Every 3', s.freshness)}${radio('freshness', 'fresh', 'Every session', s.freshness)}</div>
      ${s.program ? gymChipsHtml(s, 'Gym in use') : ''}
      <div class="wc-lbl">Equipment I have${s.program ? ' (' + esc((s.program.profiles.find((g) => g.id === s.program.profile) || {}).name || '') + ')' : ''}</div><div class="wc-chips">${C().EQUIP.map((e) => `<button class="wc-chip${s.equip.includes(e) ? ' on' : ''}" aria-pressed="${s.equip.includes(e) ? 'true' : 'false'}" data-coach-action="toggle-equip" data-val="${e}">${e}</button>`).join('')}</div>
      <div class="wc-lbl">Warm-up sets (first lift of the day)</div><div class="wc-chips">${radio('warmups', 'on', 'On', s.warmups ? 'on' : 'off')}${radio('warmups', 'off', 'Off', s.warmups ? 'on' : 'off')}</div>
      ${FL() ? `<div class="wc-lbl">Warm-up before each workout</div><div class="wc-chips">${radio('warmblock', 'on', 'On', s.warmBlock ? 'on' : 'off')}${radio('warmblock', 'off', 'Off', s.warmBlock ? 'on' : 'off')}</div>
      <div class="wc-lbl">Cool-down after</div><div class="wc-chips">${radio('coolblock', 'on', 'On', s.coolBlock ? 'on' : 'off')}${radio('coolblock', 'off', 'Off', s.coolBlock ? 'on' : 'off')}</div>
      <div class="wc-lbl">Their length</div><div class="wc-chips">${radio('flowlen', 'short', 'Short', s.flowLen)}${radio('flowlen', 'std', 'Standard', s.flowLen)}${radio('flowlen', 'long', 'Long', s.flowLen)}</div>
      ${s.warmList.length || s.coolList.length ? `<div class="wc-hint">Your usual ${[s.warmList.length ? 'warm-up' : '', s.coolList.length ? 'cool-down' : ''].filter(Boolean).join(' and ')} is used every workout (the length is the coach's picks only).</div>` : ''}` : ''}
      <div class="wc-lbl">"How are you today?" check-in</div><div class="wc-chips">${radio('readycheck', 'on', 'Ask each workout', s.readyCheck ? 'on' : 'off')}${radio('readycheck', 'off', 'Off', s.readyCheck ? 'on' : 'off')}</div>
      <div class="wc-lbl">Voice cues (rest over, PR)</div><div class="wc-chips">${radio('voice', 'on', 'On', s.voice ? 'on' : 'off')}${radio('voice', 'off', 'Off', s.voice ? 'on' : 'off')}</div>
      <div class="wc-lbl">When the rest timer ends</div><div class="wc-chips">${radio('restalert', 'both', 'Sound + vibrate', s.restAlert)}${radio('restalert', 'sound', 'Sound', s.restAlert)}${radio('restalert', 'vibrate', 'Vibrate', s.restAlert)}${radio('restalert', 'off', 'Off', s.restAlert)}</div>
      <div class="wc-hint">iPhone Safari cannot vibrate a web page, so Sound is the one that works there (and your ringer switch must be on).</div>
      ${restLenHtml(s)}
      <div class="wc-lbl">Bar &amp; plates (for the per-side math)</div><div class="wc-chips">${[35, 45].map((b) => `<button class="wc-chip${s.plates.bar === b ? ' on' : ''}" aria-pressed="${s.plates.bar === b ? 'true' : 'false'}" data-coach-action="set-bar" data-val="${b}">${b} lb bar</button>`).join('')}${C().PLATE_SIZES.map((p) => `<button class="wc-chip${s.plates.plates.includes(p) ? ' on' : ''}" aria-pressed="${s.plates.plates.includes(p) ? 'true' : 'false'}" aria-label="${p} lb plate" data-coach-action="toggle-plate" data-val="${p}">${p}</button>`).join('')}</div>
      <div class="wc-lbl">Avoiding for now (sore spot?)</div><div class="wc-chips">${Object.keys(C().PATTERN_LABELS).map((p) => `<button class="wc-chip${s.avoid.patterns.includes(p) ? ' on' : ''}" aria-pressed="${s.avoid.patterns.includes(p) ? 'true' : 'false'}" data-coach-action="toggle-avoid-pat" data-val="${p}">${esc(C().PATTERN_LABELS[p])}</button>`).join('')}${s.avoid.exercises.map((id) => `<button class="wc-chip on" aria-label="Stop avoiding ${esc((C().BY_ID[id] || {}).name || id)}" data-coach-action="unavoid-ex" data-val="${esc(id)}">${esc((C().BY_ID[id] || {}).name || id)} ✕</button>`).join('')}</div>
      <div class="wc-hint">The coach won't offer anything you're avoiding. This is your own list, not medical advice.</div>
      <div class="wc-hint">${RPE_HINT}</div>
      ${customHtml()}
      ${routinesHtml()}
      ${where === 'view' ? restoreHtml() + importHtml() : ''}
      <div class="wc-hint">${where === 'live' ? 'Changes apply to the next workout you build (or tap 🔀 now).' : live ? 'The workout in progress keeps its plan. Changes apply to the next workout you build.' : 'Changes apply to your next workout.'}</div>
    </div>`;
  }

  // Rest lengths (2026-11-29): main lifts, other lifts, after a warm-up. The +30 s on the rest bar stretches one rest.
  const mmss = (sec) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
  function restLenHtml(s) {
    const CH = C().REST_CHOICES;
    if (!CH) return '';
    const row = (k, label) => `<div class="wc-lbl">${label}</div><div class="wc-chips" role="group" aria-label="${label}">${CH[k].map((v) => `<button class="wc-chip${s.restLen[k] === v ? ' on' : ''}" aria-pressed="${s.restLen[k] === v ? 'true' : 'false'}" aria-label="${esc(mmss(v))} rest" data-coach-action="set-rest" data-k="${k}" data-val="${v}">${esc(mmss(v))}</button>`).join('')}</div>`;
    return row('compound', 'Rest after a main lift') + row('other', 'Rest after other lifts') + row('warm', 'Rest after a warm-up set');
  }
  // ── restore from a backup file (2026-11-29) ─────────────────────────
  // The .json from Export (the Workout app's Full backup or Daily Success's Download my data). Choosing a file only plans it
  // (coach-restore-logic.js, a dry run in plain words); nothing is written until he taps Restore. Workouts only.
  const R = () => window.NBDCoachRestore;
  let restorePlan = null, restoreName = '';
  function restoreHtml() {
    if (!R()) return '';
    const p = restorePlan;
    const box = p ? `<div class="wc-restore-plan" role="status">${p.ok ? p.lines.map((l) => `<div>${esc(l)}</div>`).join('') : `<div>${esc(p.error)}</div>`}
        <div class="wc-foot">${p.ok && p.canApply ? `<button class="btn wc-finish" data-coach-action="restore-apply">Restore ${esc(p.add.length + p.newer.length)} workout${p.add.length + p.newer.length === 1 ? '' : 's'}</button>` : ''}<button class="btn btn-ghost" data-coach-action="restore-cancel">${p.ok && p.canApply ? 'Cancel' : 'OK'}</button></div></div>` : '';
    return `<div class="wc-lbl">Restore from a backup</div>
      <div class="wc-hint">Choose the .json file from Export. You see what it would add before anything changes. Nothing here is deleted.</div>
      <label class="btn btn-ghost wc-restore-pick">Choose a backup file<input type="file" class="wc-file" accept=".json,application/json" data-coach-field="restore-file"></label>
      ${restoreName && p ? `<div class="wc-hint">${esc(restoreName)}</div>` : ''}${box}`;
  }
  function restoreFile(el) {
    const file = el && el.files && el.files[0];
    try { el.value = ''; } catch (_) { /* the same file can still be chosen again on most browsers */ }
    if (!file || !R()) return;
    if (file.size > R().LIMITS.bytes) { restorePlan = { ok: false, error: 'That file is too big to be a workout backup.' }; restoreName = String(file.name || ''); render(); return; }
    // Blob.text() where there is one (iOS 14+), else a FileReader
    const read = typeof file.text === 'function' ? file.text() : new Promise((ok, no) => { try { const fr = new FileReader(); fr.addEventListener('load', () => ok(String(fr.result || ''))); fr.addEventListener('error', no); fr.readAsText(file); } catch (e) { no(e); } });
    Promise.resolve(read).then((text) => {
      restorePlan = R().planRestore(text, sessions(), { coach: C(), tomb: readJson(TOMB, []) });
      restoreName = String(file.name || '');
      render(); say(restorePlan.ok ? restorePlan.lines.join(' ') : restorePlan.error);
    }, () => { restorePlan = { ok: false, error: 'That file could not be read. Try again, or save it to Files first.' }; render(); });
  }
  function restoreApply() {
    const p = restorePlan;
    if (!p || !p.ok || !p.canApply || !R()) return;
    // planned against the history as it was then: plan again now (a sync may have landed in between), then merge
    const again = R().planRestore(JSON.stringify(p.add.concat(p.newer)), sessions(), { coach: C(), tomb: readJson(TOMB, []) });
    const r = R().applyRestore(sessions(), again, { coach: C(), edit: E(), now: Date.now() });
    if (!writeJson(SESS, r.sessions)) { toastErr(SAVE_FAILED); return; }
    // Not pushed one by one (2026-11-29 review): a blind push of a copy from the file would overwrite a newer copy the cloud holds
    // and this phone has not seen yet (a new phone, or a restore with no signal). The sync (ds-firebase-sync.js syncWorkouts) reads
    // the cloud first, keeps the newer copy of each workout and sends only what the cloud lacks, in batches. Signed out, offline or
    // mid-sync: the next sync does the same.
    const cloud = window.NBDDsCloud;
    if (cloud && typeof cloud.retry === 'function') { try { const p = cloud.retry(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (_) { /* the next sync sends them */ } }
    const n = again.add.length + again.newer.length;
    restorePlan = null; restoreName = '';
    toast(n ? 'Restored ' + n + ' workout' + (n === 1 ? '' : 's') : 'Nothing to restore: it is all here already');
    render(); focusFirst();
  }
  // Coach settings on their own screen (from the card): the same panel as the gear, with nothing else on it.
  function settingsViewHtml(s) {
    return `<div class="wc-box"><div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close">\u2715</button>
      <div class="wc-title">Coach settings</div><span></span></div>
      ${settingsHtml(s, 'view')}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="close">Done</button></div></div>`;
  }
  // First run (no finished workout yet, setup never done): three short steps before the first workout is built, so it is not built
  // with every kind of equipment and a 45 lb bar he may not have. Every tap saves at once (the same actions as the settings panel).
  const SETUP_STEPS = 3;
  function setupHtml(s) {
    const radio = (name, val, label, cur) => `<button class="wc-chip${cur === val ? ' on' : ''}" aria-pressed="${cur === val ? 'true' : 'false'}" data-coach-action="set-${name}" data-val="${val}">${label}</button>`;
    let body;
    if (setupStep === 1) {
      body = `<h2 class="wc-setup-h" id="wcSetupH">How do you split your week?</h2>
        <div class="wc-chips" role="group" aria-labelledby="wcSetupH">${radio('rotation', 'ppl', 'Push / Pull / Legs', s.rotation)}${radio('rotation', 'ul', 'Upper / Lower', s.rotation)}${radio('rotation', 'full', 'Full Body', s.rotation)}</div>
        <div class="wc-hint">The coach builds each workout from the next day in this rotation. You can change it any time in Coach settings.</div>`;
    } else if (setupStep === 2) {
      body = `<h2 class="wc-setup-h" id="wcSetupH">What equipment do you have?</h2>
        <div class="wc-chips" role="group" aria-labelledby="wcSetupH">${C().EQUIP.map((x) => `<button class="wc-chip${s.equip.includes(x) ? ' on' : ''}" aria-pressed="${s.equip.includes(x) ? 'true' : 'false'}" data-coach-action="toggle-equip" data-val="${x}">${x}</button>`).join('')}</div>
        <div class="wc-hint">Tap to turn off what your gym does not have. The coach only offers lifts you can do.</div>`;
    } else {
      body = `<h2 class="wc-setup-h" id="wcSetupH">Your bar and plates</h2>
        <div class="wc-chips" role="group" aria-label="Bar">${[35, 45].map((b) => `<button class="wc-chip${s.plates.bar === b ? ' on' : ''}" aria-pressed="${s.plates.bar === b ? 'true' : 'false'}" data-coach-action="set-bar" data-val="${b}">${b} lb bar</button>`).join('')}</div>
        <div class="wc-chips" role="group" aria-label="Plates">${C().PLATE_SIZES.map((p) => `<button class="wc-chip${s.plates.plates.includes(p) ? ' on' : ''}" aria-pressed="${s.plates.plates.includes(p) ? 'true' : 'false'}" aria-label="${p} lb plate" data-coach-action="toggle-plate" data-val="${p}">${p}</button>`).join('')}</div>
        <div class="wc-hint">Used for the plates-per-side line under each barbell lift.</div>`;
    }
    const last = setupStep === SETUP_STEPS;
    return `<div class="wc-box wc-setup"><div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close setup">\u2715</button>
      <div class="wc-title">Set up your coach <small>Step ${setupStep} of ${SETUP_STEPS}</small></div><span></span></div>
      ${progressSvg(Math.round(setupStep / SETUP_STEPS * 100))}
      ${body}
      <div class="wc-foot">
        <button class="btn wc-finish" data-coach-action="${last ? 'setup-done' : 'setup-next'}">${last ? 'Build my first workout' : 'Next'}</button>
        ${setupStep > 1 ? '<button class="btn btn-ghost" data-coach-action="setup-back">Back</button>' : ''}
        <button class="wc-link" data-coach-action="setup-skip">Skip setup</button>
      </div></div>`;
  }
  // A thin progress line, drawn as SVG attributes (no inline style: CSP).
  const progressSvg = (pct) => `<svg class="wc-progress" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="wc-progress-t" x="0" y="0" width="100" height="4"/><rect class="wc-progress-f" x="0" y="0" width="${Math.max(0, Math.min(100, pct))}" height="4"/></svg>`;
  // Offered only when nothing is known for him (2026-11-29 review): no coach settings on this device (or only what this setup wrote),
  // and the cloud sync says he is signed out, or signed in with this account's settings already read. Before that read lands (a new
  // install, poor signal) a tap here would stamp defaults over his real settings in the cloud, so the workout is built as before.
  const cloudState = () => { try { const c = window.NBDDsCloud; return c && typeof c.settingsState === 'function' ? c.settingsState() || null : null; } catch (_) { return null; } };
  function cloudSynced() { const st = cloudState(); return !!st && !!st.signedIn && !!st.synced; }
  const cloudKnown = () => { const st = cloudState(); return !!st && !!st.known && (!st.signedIn || !!st.synced); };
  let setupBegan = false;
  const noCfg = () => { try { return localStorage.getItem(CFG) == null; } catch (_) { return false; } };
  const needsSetup = () => !live && !settings().setupDone && !sessions().some((x) => x && x.finishedAt && !x.deleted) && (setupBegan || noCfg()) && cloudKnown();

  // ── workout history ──────────────────────────────────────────────────
  // The list (and the PRs of every row in it) is worked out once per stored history, not again each time a row is opened or closed.
  let histFor = null, histList = null, histById = null, histBw = [];
  // Every finished workout (2026-11-29: the list stopped at the newest 60), drawn a page at a time, with a split and a lift filter.
  // Each row keeps its place in the whole list as its block id, so opening one patches that row whatever the filter.
  function historyHtml() {
    const all = sessions();
    if (histFor !== all) { histList = C().historyList(all, all.length); histFor = all; histById = new Map(all.filter(Boolean).map((x) => [String(x.id), x])); }
    histBw = bodySeries();   // once per draw: the rows below read it
    const pick = histList.map((h, n) => ({ h, n })).filter((r) => (!histF.split || r.h.split === histF.split) && (!histF.exId || r.h.exercises.some((e) => e.exId === histF.exId)));
    const rows = pick.slice(0, histLimit).map((r) => histRowHtml(r.h, r.n)).join('');
    const more = pick.length > histLimit ? `<button class="wc-add wc-hist-more" data-coach-action="hist-more">Show older (${esc(pick.length - histLimit)} more)</button>` : '';
    const filtered = histF.split || histF.exId;
    const empty = histList.length ? '<div class="wc-hint">No workouts match. Clear the filter to see them all.</div>' : '<div class="wc-hint">No finished workouts yet. Finish one and it shows up here.</div>';
    return `<div class="wc-box"><div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close">\u2715</button>
      <div class="wc-title">Workout history <small>${esc(pick.length)}${filtered ? ' of ' + esc(histList.length) : ''} workout${(filtered ? histList.length : pick.length) === 1 ? '' : 's'}</small></div><span></span></div>
      ${histList.length > 1 ? histFilterHtml() : ''}
      ${rows || empty}${more}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="close">Close</button></div></div>`;
  }
  function histFilterHtml() {
    const splits = [...new Set(histList.map((h) => h.split).filter((k) => C().SPLITS[k] || (K() && k === K().SPLIT)))];
    const chip = (val, label) => `<button class="wc-chip${histF.split === val ? ' on' : ''}" aria-pressed="${histF.split === val ? 'true' : 'false'}" data-coach-action="hist-split" data-val="${esc(val)}">${esc(label)}</button>`;
    const lifts = P() ? P().liftsDone(sessions(), C()) : [];
    const opts = lifts.map((l) => `<option value="${esc(l.exId)}"${histF.exId === l.exId ? ' selected' : ''}>${esc(l.name)} (${esc(l.count)})</option>`).join('');
    return `<div class="wc-hist-filter">${splits.length > 1 ? `<div class="wc-chips" role="group" aria-label="Show workouts of one day">${chip('', 'All')}${splits.map((k) => chip(k, splitLabel(k))).join('')}</div>` : ''}
      ${lifts.length ? `<select class="wc-rpe wc-hist-lift" aria-label="Show workouts with this lift" data-coach-field="hist-lift"><option value="">Every lift</option>${opts}</select>` : ''}</div>`;
  }

  // ── progress (2026-11-29) ───────────────────────────────────────────
  // One lift at a time: its best estimated 1RM per workout as a line, the last few workouts as text, then the all-time bests of
  // every lift. The chart is SVG attributes only (CSP) and carries a text summary for screen readers.
  const CH = { w: 320, h: 140, pad: 12 };
  // The coach's AI read (coach-9): on a tap, two or three sentences on the counted log (workoutCoachRead, functions/workout-coach-read.js).
  // Counts only leave the phone; the server checks every number in the answer against them. Kept in memory for this visit.
  const FUNCTIONS_SDK = '/assets/vendor/firebase/10.12.2/firebase-functions.js';
  let aiSt = { busy: false, read: '', err: '' };
  async function callRead(facts) {
    const mod = await import(FUNCTIONS_SDK);
    const fns = mod.getFunctions();
    // Localhost only: point this instance at the Functions emulator before the call (a no-op off localhost).
    try { await (await import('/pro/js/nbd-emulator-connect.js')).connectEmulatorsIfLocal({ functions: fns }); } catch (_) { /* prod path */ }
    const res = await mod.httpsCallable(fns, 'workoutCoachRead')(facts);
    return (res && res.data) || null;
  }
  async function askCoach() {
    if (aiSt.busy || !A() || !P() || !Z() || !C()) return;
    const f = A().factsFrom(sessions(), today(), { C: C(), P: P(), Z: Z() }, { goal: settings().workoutsPerWeek || 2 });
    if (!A().ready(f)) { aiSt = { busy: false, read: aiSt.read, err: A().whyNot('no-facts') }; render(); return; }
    aiSt = { busy: true, read: aiSt.read, err: '' }; render(); say('Reading your log.');
    let out = null, fail = null;
    try { out = await callRead(f); } catch (e) { fail = e; }
    const read = out && typeof out.read === 'string' ? out.read : '';
    aiSt = { busy: false, read: read || aiSt.read, err: read ? '' : A().whyNot(out && out.reason, fail || (out ? null : new Error('empty'))) };
    if (progView) render();
    say(read ? 'Coach says: ' + read : aiSt.err);
  }
  function aiHtml(all) {
    if (!A() || !Z()) return '';
    const n = Z().consistency(all, today(), { weeks: 12 }).total, ok = n >= A().MIN_WORKOUTS;
    const btn = ok ? `<button type="button" class="btn wc-ai-btn" data-coach-action="ai-read"${aiSt.busy ? ' disabled aria-busy="true"' : ''}>${aiSt.busy ? 'Reading your log\u2026' : aiSt.read ? 'Ask again' : 'Ask the coach'}</button>` : `<div class="wc-hint">Finish ${esc(A().MIN_WORKOUTS)} workouts and the coach can read your log.</div>`;
    return `<div class="wc-ai"><div class="wc-lbl">Coach\u2019s read</div>${aiSt.read ? `<p class="wc-ai-read">${esc(aiSt.read)}</p>` : ''}${aiSt.err ? `<div class="wc-ai-err" role="alert">${esc(aiSt.err)}</div>` : ''}${btn}
      <div class="wc-hint wc-ai-note">Sends counts only: workouts, your lifts and best weights, sets per muscle. Never notes or photos. Part of the paid plans, 5 reads a day.</div></div>`;
  }
  // The last 12 weeks, one cell a day shaded by hard sets (coach-7). Classes only: no inline style.
  function consistencyHtml(all) {
    if (!Z()) return '';
    const c = Z().consistency(all, today(), { weeks: 12, goal: settings().workoutsPerWeek || 2 });
    if (!c.weeks.length || !c.total) return '';
    const S = 12, G = 3, cells = c.weeks.map((w, wi) => w.days.map((d, di) => (d.future ? '' : `<rect class="wcz-c l${d.level}" x="${wi * (S + G)}" y="${di * (S + G)}" width="${S}" height="${S}" rx="3"><title>${esc(fmtDay(d.date))}: ${d.sets ? d.sets + ' hard sets' : 'rest'}</title></rect>`)).join('')).join('');
    const said = c.total + ' workout' + (c.total === 1 ? '' : 's') + ' in the last 12 weeks. ' + (c.streak ? c.streak + ' week' + (c.streak === 1 ? '' : 's') + ' in a row with ' + c.goal + ' or more.' : 'No streak running yet.');
    return `<div class="wc-cons"><div class="wc-lbl">Last 12 weeks</div><svg class="wcz" viewBox="0 0 ${12 * (S + G) - G} ${7 * (S + G) - G}" role="img" aria-label="${esc(said)}" focusable="false">${cells}</svg>
      <div class="wc-cons-n"><span><b>${esc(c.total)}</b> workouts</span><span><b>${esc(c.thisWeek)}/${esc(c.goal)}</b> this week</span><span>${c.streak ? '🔥 <b>' + esc(c.streak) + '</b>-week streak' : 'Streak: ' + esc(c.goal) + '+ workouts a week'}</span></div></div>`;
  }
  function progressHtml() {
    const all = sessions(), lifts = P().liftsDone(all, C());
    if (!lifts.some((l) => l.exId === progLift)) progLift = lifts.length ? lifts[0].exId : '';
    const top = `<div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close">\u2715</button><div class="wc-title">Progress</div><span></span></div>`;
    if (!lifts.length) return `<div class="wc-box">${top}<div class="wc-hint">Finish a workout and your lifts show up here.</div></div>`;
    const lift = lifts.find((l) => l.exId === progLift);
    const fw = (w) => String(Math.round(w * 10) / 10);
    const chart = curveHtml(lift.name, P().series(progLift, all, C()), 'Your most reps are on the board below.') +
      (XP() ? `<button class="wc-link wc-xp-open" data-coach-action="ex-page" data-ex="${esc(progLift)}">Everything about ${esc(lift.name)} \u203A</button>` : '');
    const opts = lifts.map((l) => `<option value="${esc(l.exId)}"${l.exId === progLift ? ' selected' : ''}>${esc(l.name)} (${esc(l.count)})</option>`).join('');
    const rows = P().board(all, C()).map((b) => {
      const bits = [];
      if (b.best) bits.push('est. 1RM ' + Math.round(b.best.e1rm) + ' lb (' + fw(b.best.weight) + '\u00D7' + b.best.reps + ', ' + fmtDay(b.best.date) + ')');
      if (b.heaviest) bits.push('heaviest ' + fw(b.heaviest.weight) + ' lb \u00D7 ' + b.heaviest.reps);
      if (b.mostReps) bits.push('most reps ' + b.mostReps.reps + (b.mostReps.weight > 0 ? ' at ' + fw(b.mostReps.weight) + ' lb' : ''));
      const nm = XP() ? `<button class="wc-link wc-board-name" data-coach-action="ex-page" data-ex="${esc(b.exId)}">${esc(b.name)}</button>` : esc(b.name);
      return `<div class="wc-board-row"><b>${nm}</b><span>${esc(bits.join(' \u00B7 '))}</span></div>`;
    }).join('');
    return `<div class="wc-box wc-prog">${top}
      ${consistencyHtml(all)}
      ${aiHtml(all)}
      <label class="wc-lbl" for="wcProgLift">Lift</label>
      <select class="wc-rpe wc-prog-sel" id="wcProgLift" data-coach-field="prog-lift">${opts}</select>
      ${chart}
      <div class="wc-lbl">All-time bests</div><div class="wc-board">${rows}</div>
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="close">Close</button></div></div>`;
  }
  // The estimated-1RM curve of one lift (Progress, and the lift's own page). none = what to say when no set counts toward it.
  function curveHtml(name, pts, none) {
    const recs = Z() ? Z().records(pts) : [];
    const fw = (w) => String(Math.round(w * 10) / 10);
    let chart;
    if (!pts.length) chart = '<div class="wc-hint">Only sets of more than ' + esc(C().HIGH_REP) + ' reps so far: an estimated 1RM is not worked out from those. ' + esc(none || '') + '</div>';
    else {
      const g = P().chart(pts, CH.w, CH.h, CH.pad), first = pts[0], last = pts[pts.length - 1];
      const best = pts.reduce((b, p) => (p.e1rm > b.e1rm ? p : b), pts[0]);
      const said = 'Estimated 1RM for ' + name + ': ' + Math.round(first.e1rm) + ' lb on ' + fmtDay(first.date) + (pts.length > 1 ? ', ' + Math.round(last.e1rm) + ' lb on ' + fmtDay(last.date) + ', best ' + Math.round(best.e1rm) + ' lb on ' + fmtDay(best.date) : '') + '. ' + pts.length + ' workout' + (pts.length === 1 ? '' : 's') + '.';
      chart = `<div class="wc-prog-nums"><span>Best <b>${esc(Math.round(best.e1rm))} lb</b> <small>${esc(fmtDay(best.date))}</small></span><span>Latest <b>${esc(Math.round(last.e1rm))} lb</b> <small>${esc(fmtDay(last.date))}</small></span></div>
        <svg class="wc-prog-chart" viewBox="0 0 ${CH.w} ${CH.h}" role="img" aria-label="${esc(said)}" focusable="false">
          <line class="wc-prog-axis" x1="0" y1="${CH.h - 1}" x2="${CH.w}" y2="${CH.h - 1}"/>
          ${pts.length > 1 && Z() ? `<polygon class="wc-prog-area" points="${Z().areaPath(g.dots, CH.h - 1)}"/>` : ''}${pts.length > 1 ? `<polyline class="wc-prog-line" points="${g.line}"/>` : ''}${g.dots.map((d, n) => (recs.includes(n) ? `<circle class="wc-prog-dot pr" cx="${d.x}" cy="${d.y}" r="5"/>` : `<circle class="wc-prog-dot" cx="${d.x}" cy="${d.y}" r="3.5"/>`)).join('')}</svg>
        ${recs.length ? `<div class="wc-hint wc-prog-key"><span class="wc-prog-keydot" aria-hidden="true"></span> ${recs.length} new best${recs.length === 1 ? '' : 's'} on this curve</div>` : ''}
        <div class="wc-prog-range"><span>${esc(fmtDay(first.date))} \u00B7 low ${esc(Math.round(g.min))} lb</span><span>high ${esc(Math.round(g.max))} lb</span></div>
        <div class="wc-lbl">Last workouts</div><div class="wc-lifts">${pts.slice(-5).reverse().map((p) => `<div><span>${esc(fmtDay(p.date))}</span><b>${esc(fw(p.weight))}\u00D7${esc(p.reps)} \u00B7 est. ${esc(Math.round(p.e1rm))} lb</b></div>`).join('')}</div>`;
    }
    return chart;
  }

  // \u2500\u2500 a lift's own page (coach-15) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
  // Everything about one lift on one screen: how to do it (photos, body map, steps, his link), what it works, his numbers with it
  // (NBDCoachExercise.facts), the curve, his last workouts and notes, and other lifts for the same movement. Opened from a live lift
  // (its options), from Progress (the curve and the bests board) or from another lift's page; the arrow goes back one page.
  // From a live lift it can also plan that lift's sets, edit his own lift, or swap one of the others in (not once sets are logged).
  function exPageOpen(t) {
    const id = String(t.dataset.ex || '');
    if (!C().BY_ID[id]) return;
    if (exPage) exPage = { exId: id, i: exPage.i, of: exPage.of, back: exPage };
    else {
      const n = t.dataset.i != null ? parseInt(t.dataset.i, 10) : -1, lx = live && n > -1 ? live.exercises[n] : null;
      exPage = { exId: id, i: lx ? n : -1, of: lx ? lx.exId : '', back: null };
    }
    render();
    const el = overlay();
    if (el && typeof el.scrollTop === 'number') el.scrollTop = 0;
  }
  function exPageHtml() {
    const K = C(), ex = K.BY_ID[exPage.exId], s = settings(), all = sessions();
    const lx = live && exPage.i > -1 && live.exercises[exPage.i] && live.exercises[exPage.i].exId === exPage.of ? live.exercises[exPage.i] : null;
    const own = String(ex.id).indexOf('my_') === 0, c = own ? custom.find((k) => k.id === ex.id) : null;
    const f = XP().facts(ex.id, all, K), md = mediaOf(ex.id);
    const lab = (g) => (K.MUSCLE_LABELS && K.MUSCLE_LABELS[g]) || g;
    const fw = (w) => String(Math.round(w * 10) / 10);
    const tags = [K.PATTERN_LABELS && K.PATTERN_LABELS[ex.pattern], ex.equip, ex.compound ? 'Big lift' : 'Small lift', own ? 'Your own lift' : '']
      .filter(Boolean).map((x) => `<span class="wc-xp-tag">${esc(x)}</span>`).join('');
    const prim = c && c.primary && c.primary.length ? c.primary : (ex.muscle ? [ex.muscle] : []), sec = (c && c.secondary) || [];
    const mus = prim.length ? `<div class="wc-xp-mus"><b>Works</b> ${esc(prim.map(lab).join(', '))}${sec.length ? ` <span>\u00B7 also ${esc(sec.map(lab).join(', '))}</span>` : ''}</div>` : '';
    const cells = [];
    if (f.count) {
      cells.push(['Workouts', String(f.count), f.first === f.last ? fmtDay(f.last) : 'since ' + fmtDay(f.first)]);
      cells.push(['Working sets', String(f.sets), 'last ' + fmtDay(f.last)]);
      if (f.best) cells.push(['Best est. 1RM', Math.round(f.best.e1rm) + ' lb', fw(f.best.weight) + '\u00D7' + f.best.reps + ', ' + fmtDay(f.best.date)]);
      if (f.heaviest) cells.push(['Heaviest', fw(f.heaviest.weight) + ' lb', '\u00D7 ' + f.heaviest.reps + ', ' + fmtDay(f.heaviest.date)]);
      if (f.mostReps) cells.push(['Most reps', String(f.mostReps.reps), (f.mostReps.weight > 0 ? 'at ' + fw(f.mostReps.weight) + ' lb, ' : '') + fmtDay(f.mostReps.date)]);
      if (f.longestHold) cells.push(['Longest hold', f.longestHold.secs + ' s', fmtDay(f.longestHold.date)]);
      if (f.bestVolume) cells.push(['Best workout', f.bestVolume.lbs.toLocaleString() + ' lb', 'weight \u00D7 reps, ' + fmtDay(f.bestVolume.date)]);
    }
    const nums = cells.length
      ? `<div class="wc-lbl">Your numbers</div><div class="wc-xp-nums">${cells.map((x) => `<div class="wc-xp-num"><span>${esc(x[0])}</span><b>${esc(x[1])}</b><small>${esc(x[2])}</small></div>`).join('')}</div>`
      : `<div class="wc-hint wc-xp-none">You haven't logged ${esc(ex.name)} yet. Your numbers, the curve and your last workouts show up here after the first one.</div>`;
    const curve = f.count && P() ? `<div class="wc-lbl">Estimated 1RM</div>${curveHtml(ex.name, P().series(ex.id, all, K), '')}` : '';
    const recent = f.recent.length ? `<div class="wc-lbl">Every set, last ${esc(f.recent.length)} workout${f.recent.length === 1 ? '' : 's'}</div><div class="wc-lifts wc-xp-recent">${f.recent.map((r) => `<div><span>${esc(fmtDay(r.date))}</span><b>${esc(r.sets.join(', '))}</b></div>`).join('')}</div>` : '';
    const nts = XP().notes(readJson(NOTES, {}), ex.id, 3);
    const notes = nts.length ? `<div class="wc-lbl">Your notes</div>${nts.map((n) => `<div class="wc-hist-note">\u{1F4DD} <b>${esc(fmtDay(n.dk))}</b> ${esc(n.text)}</div>`).join('')}` : '';
    const doneIds = P() ? P().liftsDone(all, K).map((l) => l.exId) : [];
    const canSwap = !!lx && !doneCount(lx);
    const alts = XP().alternatives(ex.id, K, { equip: s.equip, avoid: s.avoid, doneIds, limit: 6 }).map((o) => `<div class="wc-xp-alt">
        <button class="wc-link" data-coach-action="ex-page" data-ex="${esc(o.id)}">${esc(o.name)}</button><span>${esc(o.equip)}${o.done ? ' \u00B7 done before' : ''}</span>
        ${canSwap && o.id !== lx.exId ? `<button class="wc-swap-opt" data-coach-action="swap-to" data-i="${esc(exPage.i)}" data-ex="${esc(o.id)}" aria-label="Swap ${esc(o.name)} in for ${esc(lx.name)}">Swap in</button>` : ''}</div>`).join('');
    const acts = [];
    if (lx && ex.id === lx.exId && RX()) acts.push(`<button class="btn btn-ghost" data-coach-action="rx-open" data-i="${esc(exPage.i)}">\u270E Sets &amp; rest</button>`);
    if (canSwap && ex.id !== lx.exId) acts.push(`<button class="btn btn-ghost" data-coach-action="swap-to" data-i="${esc(exPage.i)}" data-ex="${esc(ex.id)}">Swap this in for ${esc(lx.name)}</button>`);
    if (own && c && K.customHow) acts.push(`<button class="btn btn-ghost" data-coach-action="cx-open" data-id="${esc(c.id)}">Edit your lift</button>`);
    return `<div class="wc-box wc-xp"><div class="wc-top"><button class="wc-x" data-coach-action="ex-back" aria-label="Back">\u2190</button>
      <div class="wc-title">${esc(ex.name)}</div><span></span></div>
      <div class="wc-xp-tags">${tags}</div>
      ${md ? mediaBlock(ex.id, ex.name, md) : '<div class="wc-hint">No photos or steps for this one yet.</div>'}
      ${mus}
      ${acts.length ? `<div class="wc-actions wc-xp-acts">${acts.join('')}</div>` : ''}
      ${nums}${curve}${recent}${notes}
      ${alts ? `<div class="wc-lbl">Other lifts for this movement</div><div class="wc-xp-alts">${alts}</div>` : ''}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="ex-back">Back</button></div></div>`;
  }
  function histRowHtml(h, n) {
      const open = histId === String(h.id);
      // coach-4: the stored session (for a cardio line, body weight, the note), from a map made once per stored history
      const raw = histById && histById.get(String(h.id));
      const cardio = !!(K() && raw && K().isCardio(raw));
      const bv = !cardio && raw ? bodyVol(raw, histBw) : null;
      const bits = cardio ? [K().cardioLine(raw)] : [h.sets + (h.sets === 1 ? ' set' : ' sets'), (bv && bv.bwSets && bv.bw ? bv.lbs : h.lbs).toLocaleString() + ' lb'];
      if (h.minutes && !cardio) bits.push(h.minutes + ' min');
      const pr = h.prCount ? `<span class="wc-hist-pr" title="${esc(h.prs.map((p) => p.name).join(', '))}">\u{1F3C6} ${esc(h.prCount)}</span>` : '';
      // Edit and a two-tap Delete (2026-11-29): a mistyped weight used to skew every best, target and PR for good.
      // A cardio entry has no sets to edit: Share and Delete only.
      const shareBtn = S() ? `<button class="btn btn-ghost wc-swap" data-coach-action="share" data-id="${esc(h.id)}">Share</button>` : '';
      const acts = E() ? `<div class="wc-hist-acts">${cardio ? '' : `<button class="btn btn-ghost wc-swap" data-coach-action="hist-edit" data-id="${esc(h.id)}">Edit</button>`}${shareBtn}<button class="btn btn-ghost wc-swap wc-danger" data-coach-action="hist-del" data-id="${esc(h.id)}">${armed === 'hdel:' + h.id ? 'Tap again to delete' : 'Delete'}</button></div>${shareOutHtml(h.id)}` : '';
      const own = open ? (raw || sessions().find((x) => x && String(x.id) === String(h.id)) || {}) : {};
      const extra = (own.notes ? `<div class="wc-hist-note">\u{1F4DD} ${esc(own.notes)}</div>` : '') + (own.ready ? `<div class="wc-hist-ready">${esc(readyLine(own.ready))}</div>` : '') + (bv && bv.bwSets ? `<div class="wc-hint">${esc(K().bodyNote(bv))}</div>` : '');
      const lifts = cardio ? `<div class="wc-hist-ex"><b>${esc(K().cardioLine(raw))}</b></div>` : h.exercises.map((e) => `<div class="wc-hist-ex"><b>${esc(e.name)}</b><span>${esc(e.sets.join(', '))}</span></div>`).join('') || '<div class="wc-hint">No working sets logged.</div>';
      const detail = open
        ? `<div class="wc-hist-detail">${extra}${lifts}${h.prs.length ? `<div class="wc-hist-prs">${h.prs.map((p) => '\u{1F3C6} ' + esc(p.name) + (p.kind === 'reps' ? ': ' + esc(p.reps) + ' reps' + (p.weight > 0 ? ' at ' + esc(p.weight) + ' lb' : '') : ': est. 1RM ' + esc(Math.round(p.e1rm)) + ' lb')).join('<br>')}</div>` : ''}${acts}</div>`
        : '';
      return `<div class="wc-hist-item${open ? ' open' : ''}" data-wc-block="h${n}"><button type="button" class="wc-hist-row" data-coach-action="hist-toggle" data-id="${esc(h.id)}" aria-expanded="${open ? 'true' : 'false'}">
        <span class="wc-hist-main"><b>${esc(fmtDay(h.date))}</b> · ${esc(cardio ? K().LABEL : h.label)}</span><span class="wc-hist-sub">${esc(bits.join(' · '))}</span>${pr}</button>${detail}</div>`;
  }
  // Opening or closing a history row redraws that row and the one it closed, not the list.
  function patchHist(ids) {
    const el = overlay();
    if (!histView || histFor !== sessions() || !histList) { render(); return; }
    const keep = focusKey();
    for (const id of ids) {
      const n = histList.findIndex((h) => String(h.id) === id);
      if (n < 0) continue;
      const node = el.querySelector('[data-wc-block="h' + n + '"]');
      if (!node || typeof node.outerHTML !== 'string') { render(); return; }
      node.outerHTML = histRowHtml(histList[n], n);
    }
    restoreFocus(keep);
  }

  // ── edit or delete a finished workout (2026-11-29) ───────────────────
  // The edit screen shows the working sets of each lift as weight / reps / RPE boxes (warm-ups stay as they were). Typing changes the
  // draft only; Save checks it (NBDCoachEdit.applyEdit), puts it in the history with a newer mt, redoes the PRs of later workouts of
  // the same lifts and pushes what changed. Cancel leaves the history as it was.
  function editHtml() {
    const d = editDraft;
    const lifts = d.exercises.map((x, i) => {
      let n = 0;
      const rows = x.sets.map((st, j) => {
        if (st.warm) return '';
        n++;
        const who = esc(x.name) + ' set ' + n;
        return `<div class="wc-set wc-ed-set"><span class="wc-n">${n}</span>
          <input class="wc-in" inputmode="decimal" placeholder="lb" aria-label="Weight, ${who}" value="${esc(st.weight)}" data-coach-field="ed" data-k="weight" data-i="${i}" data-s="${j}">
          <span class="wc-x-sep">×</span>
          <input class="wc-in" inputmode="numeric" aria-label="Reps, ${who}" value="${esc(st.reps)}" data-coach-field="ed" data-k="reps" data-i="${i}" data-s="${j}">
          <select class="wc-rpe" aria-label="RPE, ${who}" data-coach-field="ed" data-k="rpe" data-i="${i}" data-s="${j}"><option value="">RPE</option>${RPES.map((r) => `<option value="${r}"${String(st.rpe) === r ? ' selected' : ''}>${r}</option>`).join('')}</select>
          <button type="button" class="wc-check wc-ed-del" data-coach-action="ed-del-set" data-i="${i}" data-s="${j}" aria-label="Remove ${who}">✕</button></div>`;
      }).join('');
      return `<div class="wc-ex"><div class="wc-ex-h"><div class="wc-ex-name">${esc(x.name)}</div>
        <button type="button" class="btn btn-ghost wc-swap" data-coach-action="ed-del-ex" data-i="${i}" aria-label="Remove ${esc(x.name)} from this workout">Remove lift</button></div>
        ${n ? '<div class="wc-cols" aria-hidden="true"><span>Set</span><span>Weight</span><span></span><span>Reps</span><span>RPE</span><span></span></div>' + rows : '<div class="wc-hint">No sets left: this lift is removed when you save.</div>'}</div>`;
    }).join('');
    return `<div class="wc-box wc-edit"><div class="wc-top"><button class="wc-x" data-coach-action="ed-cancel" aria-label="Cancel. The workout stays as it was">✕</button>
      <div class="wc-title">Edit workout <small>${esc(fmtDay(d.date))}</small></div><span></span></div>
      <div class="wc-hint wc-ed-hint">Fixing a number here fixes your bests, targets and PRs. Rows already copied into a Daily Success day page stay as they are there.</div>
      ${lifts || '<div class="wc-hint">Every lift is removed. Cancel, or delete the workout from the history instead.</div>'}
      <label class="wc-lbl" for="wcEdNote">Workout note</label>
      <textarea class="wc-in wc-wnote" id="wcEdNote" rows="2" maxlength="${NOTE_MAX}" data-coach-field="ed-note">${esc(d.notes)}</textarea>
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="ed-save">Save changes</button><button class="btn btn-ghost" data-coach-action="ed-cancel">Cancel</button></div></div>`;
  }
  function editStart(id) {
    const s = sessions().find((x) => x && !x.deleted && String(x.id) === String(id));
    if (!s || !E()) { toast('That workout is not in your history any more'); return false; }
    editDraft = E().draftOf(s); histView = true; progView = false; histId = String(s.id); summary = null; render(); focusFirst();
    return true;
  }
  function editSave() {
    const s = sessions().find((x) => x && String(x.id) === editDraft.id);
    const res = E().applyEdit(s, editDraft, Date.now());
    if (!res.ok) { toast(res.error); say(res.error); return; }
    const r = E().replaceSession(sessions(), res.session, C(), Date.now());
    if (!r || !writeJson(SESS, r.sessions)) { toastErr(SAVE_FAILED); return; }
    pushSessions(r.changed);
    const id = editDraft.id;
    editDraft = null; histId = id; render(); focusFirst();
    toast('Workout saved' + (r.changed.length > 1 ? ' - PRs of ' + (r.changed.length - 1) + ' later workout' + (r.changed.length === 2 ? '' : 's') + ' updated' : ''));
  }
  // A delete leaves a tombstone in TOMB until the cloud has it (a later sync would bring the cloud's copy back otherwise).
  function deleteWorkout(id) {
    const r = E() && E().removeSession(sessions(), id, C(), Date.now());
    if (!r) return;
    const before = readJson(TOMB, []);
    const tombs = (Array.isArray(before) ? before : []).filter((t) => t && String(t.id) !== String(r.tomb.id)).concat([{ id: r.tomb.id, mt: r.tomb.mt }]);
    if (!writeJson(TOMB, tombs)) { toastErr(SAVE_FAILED); return; }
    if (!writeJson(SESS, r.sessions)) { writeJson(TOMB, before); toastErr(SAVE_FAILED); return; }
    pushSessions(r.changed);
    sendTombs();
    if (histId === String(id)) histId = null;
    render(); focusFirst();
    toast('Workout deleted');
  }
  // Workouts deleted here but not yet known to the cloud: out of the history again (a sync merge may have brought them back), and
  // the tombstone pushed. Each one leaves TOMB once a push of it lands.
  let tombBusy = new Set();
  function sendTombs() {
    const cloud = window.NBDDsCloud, list = readJson(TOMB, []);
    if (!cloud || typeof cloud.pushWorkout !== 'function' || !Array.isArray(list)) return;
    list.forEach((t) => {
      if (!t || t.id == null || tombBusy.has(String(t.id))) return;
      tombBusy.add(String(t.id));
      let p = null;
      try { p = cloud.pushWorkout({ id: t.id, deleted: true, mt: Number(t.mt) || Date.now() }); } catch (_) { p = null; }
      Promise.resolve(p).then((ok) => {
        tombBusy.delete(String(t.id));
        if (ok !== true) return;   // signed out or offline: tried again on the next refresh
        const left = readJson(TOMB, []);
        if (Array.isArray(left)) writeJson(TOMB, left.filter((x) => x && String(x.id) !== String(t.id)));
      }, () => { tombBusy.delete(String(t.id)); });
    });
  }
  function dropDead() {
    const list = readJson(TOMB, []);
    if (!Array.isArray(list) || !list.length) return false;
    const dead = new Set(list.filter(Boolean).map((t) => String(t.id)));
    const all = sessions();
    const kept = all.filter((s) => !(s && dead.has(String(s.id))));
    if (kept.length !== all.length) writeJson(SESS, kept);
    sendTombs();
    return kept.length !== all.length;
  }

  // Volume vs last time + each lift's best set. Hidden when there is nothing to compare / list.
  // vsl (coach-17): one { dir, text } per recap lift - today's top set against the last time (NBDCoachSummary.vsLast)
  function recapHtml(rc, vsl) {
    if (!rc) return '';
    const vs = rc.vs ? `<div class="wc-vs ${rc.vs.pct >= 0 ? 'up' : 'down'}">${rc.vs.pct >= 0 ? '▲' : '▼'} ${Math.abs(rc.vs.pct)}% volume vs ${esc(fmtDay(rc.vs.date))} <small>(${esc(rc.vs.prevLbs.toLocaleString())} lb)</small></div>` : '';
    const lifts = rc.lifts.length ? `<div class="wc-lifts">${rc.lifts.map((l, k) => `<div><span>${esc(l.name)}</span><b>${esc(l.sets)} set${l.sets === 1 ? '' : 's'} · top ${esc(l.top)}</b>${vsl && vsl[k] && vsl[k].text ? `<small class="wc-vs-last ${esc(vsl[k].dir)}">${vsl[k].dir === 'up' ? '▲ ' : vsl[k].dir === 'down' ? '▼ ' : ''}${esc(vsl[k].text)}</small>` : ''}</div>`).join('')}</div>` : '';
    return vs + lifts;
  }
  // "Is this right?" (2026-11-29): a set far above anything the lift has done (2250 typed for 225) is only asked about, with a way
  // to fix it at once. Nothing is changed unless he edits it.
  function oddHtml(r) {
    if (!r.odd || !r.odd.length || !E()) return '';
    const lines = r.odd.map((o) => `<div>${esc(o.name)}: ${esc(o.weight)} lb × ${esc(o.reps)}${o.was > 0 ? ` <small>(your heaviest before: ${esc(o.was)} lb)</small>` : ''}</div>`).join('');
    return `<div class="wc-odd" role="note"><b>Is this right?</b>${lines}<button class="btn btn-ghost wc-swap" data-coach-action="hist-edit" data-id="${esc(r.id)}">Fix a number</button></div>`;
  }
  // A note for the whole workout ("hotel gym", "tweaked knee"), on the summary (2026-11-29). Saved when the box is left, onto the
  // stored workout with a newer mt, so it syncs with it. It shows in the history and can be changed from Edit.
  const NOTE_MAX = 500;
  const cleanNote = (t) => (E() ? E().cleanNote(t) : String(t == null ? '' : t).trim().slice(0, NOTE_MAX));
  function workoutNoteHtml(r) {
    const cur = (sessions().find((x) => x && String(x.id) === String(r.id)) || {}).notes || '';
    return `<label class="wc-lbl wc-wnote-l" for="wcWNote">Workout note</label>
      <textarea class="wc-in wc-wnote" id="wcWNote" rows="2" maxlength="${NOTE_MAX}" placeholder="Hotel gym, tweaked knee, felt strong..." data-coach-field="wnote" data-id="${esc(r.id)}">${esc(cur)}</textarea>`;
  }
  function saveWorkoutNote(id, text) {
    const note = cleanNote(text), now = Date.now(), changed = [];
    const all = sessions().map((x) => {
      if (!x || String(x.id) !== String(id) || (x.notes || '') === note) return x;
      const n = Object.assign({}, x, { mt: Math.max(now, (Number(x.mt) || 0) + 1) });
      if (note) n.notes = note; else delete n.notes;
      changed.push(n); return n;
    });
    if (!changed.length) return;
    if (!writeJson(SESS, all)) { toastErr(SAVE_FAILED); return; }
    pushSessions(changed);
    toast(note ? 'Note saved' : 'Note removed');
  }
  // The check-in as a line for the history: "Check-in 7/9: sleep Good, soreness Some, energy OK".
  function readyLine(r) {
    if (!r || !(r.total > 0)) return '';
    const word = (k, v) => ((READY_ROWS.find((x) => x.k === k) || { opts: [] }).opts[v - 1] || '');
    return 'Check-in ' + r.total + '/9: sleep ' + word('sleep', r.sleep) + ', soreness ' + word('sore', r.sore) + ', energy ' + word('energy', r.energy) + (r.undone ? ' (plan left as it was)' : '');
  }
  function summaryHtml(r) {
    // Flow batch 3 (M2): the summary ends with a primary "Next: ..." hand-off (the next thing from Next-Up); Close is the secondary button.
    let nextHtml = '';
    try { nextHtml = window.NBDNextUp && window.NBDNextUp.buttonHtml ? window.NBDNextUp.buttonHtml({ exclude: ['workout'] }) : ''; } catch (_) { nextHtml = ''; }
    const prs = r.prs.length
      ? `<div class="wc-prs">${r.prs.map((p) => (p.kind === 'reps'
        ? `<div>🏆 ${esc(p.name)}: ${esc(p.reps)} reps${p.weight > 0 ? ' at ' + esc(p.weight) + ' lb' : ''} <small>(was ${esc(p.prev)})</small></div>`
        : `<div>🏆 ${esc(p.name)}: est. 1RM ${esc(Math.round(p.e1rm))} lb <small>(was ${esc(Math.round(p.prev))})</small></div>`)).join('')}</div>`
      : '<div class="wc-hint">No new PRs this time — the targets are set for next time.</div>';
    return `<div class="wc-box"><div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close">✕</button>
      <div class="wc-title">${esc(r.label)} day done ✓</div><span></span></div>
      <div class="wc-sum"><div><b>${r.vol.sets}</b> sets</div><div><b>${(r.bodyV && r.bodyV.bwSets ? r.bodyV.lbs : r.vol.lbs).toLocaleString()}</b> lb moved</div>${r.minutes ? `<div><b>${r.minutes}</b> min</div>` : ''}${r.sm && r.prs.length ? `<div><b>${r.prs.length}</b> PR${r.prs.length === 1 ? '' : 's'}</div>` : ''}</div>
      ${r.bodyV && r.bodyV.bwSets ? `<div class="wc-hint">${esc(K().bodyNote(r.bodyV))}</div>` : ''}
      ${oddHtml(r)}
      ${recapHtml(r.recap, r.sm && r.sm.vs)}
      ${r.sm ? musclesHtml(r.sm.muscles) + (r.sm.flow ? `<div class="wc-hint wc-sum-flow">${esc(r.sm.flow)}</div>` : '') : ''}
      ${prs}
      ${r.rest ? `<div class="wc-hint wc-rest-stat">Rest between sets: ${esc(mmss(r.rest.avg))} on average, longest ${esc(mmss(r.rest.longest))}</div>` : ''}
      ${r.variety.total >= 12 ? `<div class="wc-hint">Variety over the last 4 weeks: ${r.variety.pct}% — ${r.variety.distinct} different lifts across ${r.variety.total} exercise slots</div>` : ''}
      ${r.wrotePage ? '<div class="wc-hint">Logged to today\'s Exercise Log.</div>' : ''}
      ${workoutNoteHtml(r)}
      ${shareCardHtml(r)}
      ${S() ? `<button class="btn btn-ghost wc-share" data-coach-action="share" data-id="${esc(r.id)}">Share workout</button>${shareOutHtml(r.id)}` : ''}
      ${nextHtml}
      <div class="wc-foot"><button class="btn wc-finish${nextHtml ? ' wc-secondary' : ''}" data-coach-action="close">Close</button></div></div>`;
  }

  // ── the finish screen's extras and the share card (coach-17) ────────
  // Hard sets per muscle group as bars (SVG attributes only: the CSP allows no inline style), and a picture of the workout to share or
  // save: drawn on a canvas (1080 x 1350, the brand navy and orange), shown as a PNG, shared as a file where the phone can, saved
  // with a download link everywhere. Nothing leaves the phone unless he shares it. window.NBDCoachDrawCard can stand in (tests).
  function musclesHtml(m) {
    if (!m || !m.length) return '';
    const max = Math.max(1, m[0].sets);
    return `<div class="wc-lbl">Hard sets by muscle</div><div class="wc-mus">${m.map((x) => `<div class="wc-mus-row"><span>${esc(x.label)}</span><svg class="wc-mus-bar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect class="wc-mus-t" width="100" height="8" rx="4"/><rect class="wc-mus-f" width="${Math.max(4, Math.round(x.sets / max * 100))}" height="8" rx="4"/></svg><b>${esc(x.sets)}<span class="wc-sr"> set${x.sets === 1 ? '' : 's'}</span></b></div>`).join('')}</div>`;
  }
  const prText = (p) => (p.kind === 'reps' ? p.name + ': ' + p.reps + ' reps' + (p.weight > 0 ? ' at ' + p.weight + ' lb' : '') : p.name + ': est. 1RM ' + Math.round(p.e1rm) + ' lb');
  function shareCardHtml(r) {
    if (!SM() || !r.card) return '';
    const c = r.cardOut;
    if (!c) return '<button class="btn btn-ghost wc-card-make" data-coach-action="card-make">🖼 Make a share card</button>';
    if (c.busy) return '<button class="btn btn-ghost wc-card-make" disabled>Drawing your card…</button>';
    if (c.err) return `<div class="wc-hint" role="alert">${esc(c.err)}</div><button class="btn btn-ghost wc-card-make" data-coach-action="card-make">Try again</button>`;
    const m = r.card, alt = 'Share card: ' + m.title + ', ' + m.date + '. ' + m.stats.map((s) => s.v + ' ' + s.l).join(', ') + '.';
    const nav = typeof navigator !== 'undefined' ? navigator : null;
    let files = false;
    try { files = !!(c.file && nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [c.file] })); } catch (_) { files = false; }
    return `<figure class="wc-share-card"><img class="wc-card-img" src="${esc(c.url)}" alt="${esc(alt)}" width="270" height="338">
      <figcaption class="wc-card-acts">${files ? '<button class="btn" data-coach-action="card-share">Share card</button>' : ''}<a class="btn btn-ghost" href="${esc(c.url)}" download="${esc(c.name)}">Save image</a></figcaption></figure>`;
  }
  function drawCard(m) {
    if (typeof window.NBDCoachDrawCard === 'function') return Promise.resolve(window.NBDCoachDrawCard(m));
    return new Promise((ok, no) => {
      const cv = document.createElement('canvas');
      cv.width = m.w; cv.height = m.h;
      const g = cv.getContext && cv.getContext('2d');
      if (!g) { no(new Error('no canvas')); return; }
      const DEEP = '#12223D', NAVY = '#1A3057', ORANGE = '#BD5728', LIGHT = '#DD875F', WHITE = '#FFFFFF', MUTED = '#AEB8C8';
      const DISP = '"Barlow Condensed", "Arial Narrow", Arial, sans-serif', BODY = 'Lato, "Helvetica Neue", Arial, sans-serif';
      const fit = (t, max) => { let s = String(t); while (s.length > 1 && g.measureText(s).width > max) s = s.slice(0, -2) + '…'; return s; };
      const bg = g.createLinearGradient(0, 0, 0, m.h);
      bg.addColorStop(0, DEEP); bg.addColorStop(1, NAVY);
      g.fillStyle = bg; g.fillRect(0, 0, m.w, m.h);
      g.fillStyle = ORANGE; g.fillRect(0, 0, m.w, 18);
      const X = 80, W = m.w - 160;
      g.fillStyle = WHITE; g.font = '700 104px ' + DISP; g.fillText(fit(m.title.toUpperCase(), W), X, 190);
      g.fillStyle = MUTED; g.font = '400 40px ' + BODY; g.fillText(fit(m.date, W), X, 250);
      const cw = W / Math.max(1, m.stats.length);
      m.stats.forEach((s, k) => {
        const x = X + k * cw;
        g.fillStyle = LIGHT; g.font = '700 92px ' + DISP; g.fillText(fit(s.v, cw - 24), x, 400);
        g.fillStyle = MUTED; g.font = '400 34px ' + BODY; g.fillText(fit(s.l, cw - 24), x, 448);
      });
      g.fillStyle = 'rgba(255, 255, 255, 0.14)'; g.fillRect(X, 500, W, 2);
      let y = 575;
      m.lifts.forEach((l) => {
        g.fillStyle = WHITE; g.font = '700 50px ' + DISP; g.fillText(fit(l.name, W), X, y);
        if (l.line) { g.fillStyle = l.dir === 'up' ? LIGHT : MUTED; g.font = '400 34px ' + BODY; g.fillText(fit(l.line, W), X, y + 44); }
        y += 100;
      });
      if (m.more) { g.fillStyle = MUTED; g.font = '400 32px ' + BODY; g.fillText('+ ' + m.more + ' more lift' + (m.more === 1 ? '' : 's'), X, y - 22); y += 28; }
      m.prs.forEach((p) => {
        if (y > m.h - 120) return;
        g.fillStyle = ORANGE; g.font = '700 34px ' + BODY; g.fillText('PR', X, y);
        g.fillStyle = WHITE; g.font = '400 34px ' + BODY; g.fillText(fit(p, W - 80), X + 72, y);
        y += 54;
      });
      g.fillStyle = MUTED; g.font = '400 30px ' + BODY; g.fillText(fit(m.foot, W), X, m.h - 56);
      let url = '';
      try { url = cv.toDataURL('image/png'); } catch (e) { no(e); return; }
      if (typeof cv.toBlob === 'function') cv.toBlob((b) => ok({ url, blob: b }), 'image/png'); else ok({ url, blob: null });
    });
  }
  function cardMake() {
    if (!summary || !summary.card || !SM()) return;
    const id = summary.id, m = summary.card;
    summary.cardOut = { busy: true }; render();
    Promise.resolve().then(() => drawCard(m)).then((res) => {
      if (!summary || summary.id !== id) return;
      if (!res || !/^data:image\/png;base64,/.test(String(res.url || ''))) throw new Error('no picture');
      const name = 'workout-' + (summary.date || today()) + '.png';
      let file = null;
      try { if (res.blob && typeof File === 'function') file = new File([res.blob], name, { type: 'image/png' }); } catch (_) { file = null; }
      summary.cardOut = { url: res.url, name, file };
      render(); say('Your share card is ready.');
    }).catch(() => {
      if (!summary || summary.id !== id) return;
      summary.cardOut = { err: "Couldn't draw the card on this phone. Share workout still sends it as text." };
      render();
    });
  }
  function cardShare() {
    const c = summary && summary.cardOut, nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!c || !c.file || !nav || typeof nav.share !== 'function') return;
    Promise.resolve(nav.share({ files: [c.file], title: summary.card.title })).catch((err) => { if (!err || err.name !== 'AbortError') toastErr("Couldn't share it - use Save image instead"); });
  }

  // ── rest timer ───────────────────────────────────────────────────────
  const restLeft = () => Math.max(0, Math.round((rest.until - Date.now()) / 1000));
  function restLine() {
    const left = restLeft();
    const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
    return left > 0 ? `Rest ${mm}:${ss} <small>${esc(rest.label)}</small>` : 'Go — next set';
  }
  // The timer text is its own element (role=timer, never announced per tick) next to a button that is built once, so a
  // keyboard / VoiceOver user sitting on Skip is not thrown off it every second.
  // The rest ring (coach-8): drains as the rest runs. Attributes only, so no inline style; pathLength=100 makes the offset a percentage.
  const ringOffset = () => { const total = Math.max(1, (rest && rest.total) || 1), left = rest ? restLeft() : 0; return Math.round(100 - Math.min(1, left / total) * 100); };
  const ringHtml = () => `<svg class="wc-ring" viewBox="0 0 36 36" aria-hidden="true" focusable="false"><circle class="wc-ring-t" cx="18" cy="18" r="15.9" pathLength="100"/><circle class="wc-ring-f" id="wcRestRing" cx="18" cy="18" r="15.9" pathLength="100" stroke-dasharray="100 100" stroke-dashoffset="${ringOffset()}"/></svg>`;
  function restText() {
    return `${ringHtml()}<span class="wc-rest-t" id="wcRestT" role="timer" aria-live="off">${restLine()}</span> <button class="btn btn-ghost" id="wcRestBtn" data-coach-action="skip-rest">${restLeft() > 0 ? 'Skip' : 'OK'}</button><button class="btn btn-ghost wc-rest-add" data-coach-action="rest-add" aria-label="Add 30 seconds of rest">+30 s</button>`;
  }
  // One persistent polite live region (the sheet itself is redrawn, a region inside it would be re-created and missed).
  function say(text) {
    if (!text) return;
    let el = document.getElementById('wcSay');
    if (!el) { el = document.createElement('div'); el.id = 'wcSay'; el.className = 'wc-sr'; el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite'); el.setAttribute('aria-atomic', 'true'); document.body.appendChild(el); }
    el.textContent = '';
    setTimeout(() => { el.textContent = text; }, 60);
  }
  function restTick() {
    if (!rest) return;
    const t = document.getElementById('wcRestT'), b = document.getElementById('wcRestBtn');
    if (t) t.innerHTML = restLine();
    const ring = document.getElementById('wcRestRing');
    if (ring) { ring.setAttribute('stroke-dashoffset', String(ringOffset())); ring.classList.toggle('go', restLeft() <= 0); }
    if (b) b.textContent = restLeft() > 0 ? 'Skip' : 'OK';
    updateRestBar();
    const A = window.NBDA11yLogic;
    if (A) { const r = A.restSay(restLeft(), rest.said || ''); rest.said = r.said; say(r.say); }
  }
  function persistRest() { if (rest) writeJson(REST, { until: rest.until, label: rest.label }); else try { localStorage.removeItem(REST); } catch (_) { /* nothing to clear */ } }
  function runRest() {
    clearInterval(restTimer);
    restTick();
    restTimer = setInterval(() => {
      if (!rest) { clearInterval(restTimer); return; }
      restTick();
      if (!rest.buzzed && Date.now() >= rest.until) { rest.buzzed = true; alertRestDone(); holdAwake(false); }
      // "Go" is on the screen: nothing is left to count, so the 1 Hz tick stops (+30 s starts it again)
      if (rest.buzzed) { clearInterval(restTimer); restTimer = null; }
    }, 1000);
  }
  // +30 s on the rest bar (2026-11-29). After "Go" it starts a fresh 30 s rest.
  function addRest(sec) {
    if (!rest) return;
    const base = rest.buzzed || rest.until <= Date.now() ? Date.now() : rest.until;
    rest = { until: base + sec * 1000, label: rest.label, buzzed: false, said: '', total: Math.max(rest.total || 0, Math.round((base + sec * 1000 - Date.now()) / 1000)) };
    persistRest(); runRest(); holdAwake(true);
    say('Rest extended: ' + mmss(restLeft()) + ' left.');
  }
  // Keep the screen on while a rest runs (audit 2026-11-14 #11): an auto-locked phone stops the page's timers, so the alert never
  // came until Jo unlocked it. A web page cannot alarm through a locked phone; this stops it locking. No wake lock API: no change.
  let wakeLock = null, wakeWant = false;
  function holdAwake(on) {
    wakeWant = !!on;
    try {
      if (!on) { const l = wakeLock; wakeLock = null; if (l && typeof l.release === 'function') Promise.resolve(l.release()).catch(() => {}); return; }
      const W = typeof navigator !== 'undefined' && navigator.wakeLock;
      if (wakeLock || !W || typeof W.request !== 'function') return;
      Promise.resolve(W.request('screen')).then((l) => {
        if (!wakeWant || wakeLock) { try { l.release(); } catch (_) { /* already gone */ } return; }
        wakeLock = l;
        if (l && typeof l.addEventListener === 'function') l.addEventListener('release', () => { if (wakeLock === l) wakeLock = null; });
      }).catch(() => { /* refused (low battery, hidden page): the rest still runs */ });
    } catch (_) { /* the rest still runs */ }
  }
  function startRest(seconds, label) {
    rest = { until: Date.now() + seconds * 1000, label, buzzed: false, said: '', total: seconds };
    persistRest();
    runRest();
    holdAwake(true);
  }
  function stopRest() { rest = null; clearInterval(restTimer); persistRest(); updateRestBar(); holdAwake(false); }
  // A rest that was still running when the page was closed or reloaded. One that has already ended is dropped: its alert is long past,
  // and a "Go" bar that comes back from nowhere would sit on the screen until someone found its OK.
  function restoreRest() {
    const r = readJson(REST, null);
    if (!r || !(Number(r.until) > Date.now())) { if (r) persistRest(); return; }
    rest = { until: Number(r.until), label: String(r.label || ''), buzzed: false, said: '' };
    rest.total = Math.max(1, Math.round((rest.until - Date.now()) / 1000));
    runRest();
    // The beep needs an audio context a tap unlocked; after a reload no set has been ticked yet, so a restored rest ended silent
    // on iPhone (no vibration there). The first tap anywhere unlocks it (audit 2026-11-14 #11).
    const unlockOnce = () => { ['pointerdown', 'keydown', 'click'].forEach((t) => document.removeEventListener && document.removeEventListener(t, unlockOnce, true)); unlockAudio(); };
    ['pointerdown', 'keydown', 'click'].forEach((t) => document.addEventListener(t, unlockOnce, true));
    holdAwake(true);
  }
  // The slim "Rest m:ss - Skip" bar: whenever a rest is running and the coach is closed (the coach shows its own line while open),
  // so the alert is never a mystery. One element, built once; only its two text nodes change.
  function updateRestBar() {
    let b = document.getElementById('dsRestBar');
    if (!rest || isOpen()) { if (b) b.hidden = true; return; }
    if (!b) {
      b = document.createElement('div');
      b.id = 'dsRestBar'; b.className = 'wc-restbar';
      b.innerHTML = '<span class="wc-restbar-t" role="timer" aria-live="off"></span><button type="button" class="wc-restbar-b" data-coach-action="skip-rest"></button><button type="button" class="wc-restbar-b wc-restbar-add" data-coach-action="rest-add" aria-label="Add 30 seconds of rest">+30 s</button>';
      document.body.appendChild(b);
    }
    const left = restLeft();
    b.hidden = false;
    b.firstChild.textContent = left > 0 ? 'Rest ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : 'Go \u2014 next set';
    const skip = b.querySelector('[data-coach-action="skip-rest"]');
    if (skip) skip.textContent = left > 0 ? 'Skip' : 'OK';
  }

  // Rest-over alert. iPhone Safari has no navigator.vibrate, so the default also beeps; WebAudio only plays after a tap,
  // so the audio context is unlocked inside the set's checkmark tap (unlockAudio) and reused when the timer ends.
  let audioCtx = null;
  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
    } catch (_) {}
  }
  function beep() {
    try {
      if (!audioCtx) return;
      [0, 0.22].forEach((t0) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
        const t = audioCtx.currentTime + t0;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        o.start(t); o.stop(t + 0.2);
      });
    } catch (_) {}
  }
  // A set that beats a best (coach-7): confetti and a line over the logger, said aloud for screen readers, a chime and a buzz when the
  // rest alert allows them. Each piece is placed and moved by CSS alone (no inline style). Reduced motion keeps the line only.
  let celebrateTimer = null;
  function chime() {
    try {
      if (!audioCtx) return;
      [660, 880, 1175].forEach((f, n) => {
        const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime + n * 0.11;
        o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(audioCtx.destination);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.start(t); o.stop(t + 0.32);
      });
    } catch (_) {}
  }
  function celebrate(lp, x) {
    if (!Z() || !lp) return;
    const msg = Z().prMessage(lp, x.name);
    const host = overlay();
    const old = host.querySelector('.wc-celebrate');
    if (old) old.remove();
    const el = document.createElement('div');
    el.className = 'wc-celebrate';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<div class="wc-confetti">' + '<i></i>'.repeat(16) + '</div><div class="wc-celebrate-msg"><b>🏆 ' + (lp.kind === 'reps' ? 'Rep PR' : 'New PR') + '</b><span>' + esc(x.name) + '</span></div>';
    host.appendChild(el);
    clearTimeout(celebrateTimer);
    celebrateTimer = setTimeout(() => { el.remove(); }, 2800);
    say(msg);
    speak(msg);
    const plan = C().restAlertPlan(settings().restAlert);
    if (plan.vibrate) { try { navigator.vibrate && navigator.vibrate([60, 40, 60, 40, 140]); } catch (_) {} }
    if (plan.sound) chime();
  }
  // Spoken cues (coach-8): only when he turned Voice cues on. The browser's own voice; nothing is sent anywhere.
  function speak(text) {
    try {
      if (!text || !settings().voice || typeof window.speechSynthesis === 'undefined' || typeof window.SpeechSynthesisUtterance === 'undefined') return;
      window.speechSynthesis.cancel();
      const u = new window.SpeechSynthesisUtterance(String(text));
      u.lang = 'en-US'; u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch (_) { /* silent: the screen still says it */ }
  }
  function alertRestDone() {
    speak('Rest over. ' + (rest && rest.label ? rest.label : 'Next set.'));
    const plan = C().restAlertPlan(settings().restAlert);
    if (plan.vibrate) { try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch (_) {} }
    if (plan.sound) beep();
  }

  // ── his own rotations, days and gyms (coach-5, 2026-11-30) ───────────
  const PO = () => ({ coach: C() });
  function gymChipsHtml(s, label) {
    const p = s.program;
    return `<div class="wc-lbl">${esc(label)}</div><div class="wc-chips wc-gyms" role="group" aria-label="${esc(label)}">${p.profiles.map((g) => `<button class="wc-chip${g.id === p.profile ? ' on' : ''}" aria-pressed="${g.id === p.profile ? 'true' : 'false'}" data-coach-action="gym-pick" data-val="${esc(g.id)}">${esc(g.name)}</button>`).join('')}</div>`;
  }
  // Saves a changed program: the old fields follow it (withProgram), the rest of the settings stay as they are.
  function saveProgram(prog) {
    const raw = readJson(CFG, {}) || {};
    const now = settings();
    const next = Pg().withProgram(Object.assign({}, raw, now, { program: prog, rotation: legacyRotation(now.rotation) }), prog, PO());
    writeJson(CFG, next);
    if (!(setupStep && !cloudSynced()) && typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(CFG);
    settings();   // registers his days and rotations again
  }
  let gymName = '';
  function programHtml(s) {
    const p = s.program, gym = p.profiles.find((g) => g.id === p.profile) || {};
    const days = p.days.filter((d) => !d.hidden);
    const row = (name, sub, edit, del, id, lost) => `<div class="wc-cx"><span><b>${esc(name)}</b>${sub ? ' · ' + esc(sub) : ''}</span><span class="wc-cx-acts"><button class="btn btn-ghost wc-cx-del" data-coach-action="${edit}" data-id="${esc(id)}" aria-label="Edit ${esc(name)}">Edit</button><button class="btn btn-ghost wc-cx-del" data-coach-action="${del}" data-id="${esc(id)}" aria-label="Remove ${esc(name)}">${armed === del + ':' + id ? 'Tap again' + (lost && lost.length ? ': rotation ' + esc(lost.join(', ')) + ' goes too' : '') : 'Remove'}</button></span></div>`;
    return `<div class="wc-lbl">Gyms</div>
      <div class="wc-hint">Each gym keeps its own equipment and plates. Switch with one tap, here or on the card.</div>
      <div class="wc-cx-add"><input class="wc-in wc-cx-name" maxlength="${esc(Pg().LIMITS.name)}" placeholder="New gym, e.g. Home" aria-label="New gym name" value="${esc(gymName)}" data-coach-field="gym-name">
        <button class="btn wc-go" data-coach-action="gym-add">Add gym</button></div>
      ${p.profiles.length > 1 ? `<button class="btn btn-ghost wc-cx-del" data-coach-action="gym-del" data-id="${esc(gym.id)}">${armed === 'gym-del:' + gym.id ? 'Tap again to remove ' + esc(gym.name) : 'Remove ' + esc(gym.name)}</button>` : ''}
      <div class="wc-lbl">My days</div>
      ${days.map((d) => row(d.name, d.slots.length + ' slot' + (d.slots.length === 1 ? '' : 's'), 'day-edit', 'day-del', d.id, p.rotations.filter((r) => r.days.every((x) => x === d.id)).map((r) => r.name))).join('') || '<div class="wc-hint">None yet. Build your own day, an arms day for example, from movements or lifts you choose.</div>'}
      <button class="btn btn-ghost wc-repeat" data-coach-action="day-new">+ New day</button>
      <div class="wc-lbl">My rotations</div>
      ${p.rotations.map((r) => row(r.name, r.days.map((id) => Pg().dayName(p, id, PO())).join(' / '), 'rot-edit', 'rot-del', r.id)).join('') || '<div class="wc-hint">None yet. Put any days in your own order; a day can come up twice.</div>'}
      <button class="btn btn-ghost wc-repeat" data-coach-action="rot-new">+ New rotation</button>`;
  }
  // The editors: a draft that typing changes without a redraw; Save cleans it (normProgram) and puts it in the settings.
  // ── a lift's own plan: the editor (coach-11, overhaul batch 2) ──────────────────────────────────────────────────────────────────
  // rxEdit = { where: 'live', i } or { where: 'routine', id, k }, plus name (the lift), d (the draft: strings, as the boxes hold them),
  // err and field (what fromDraft refused, and which box). Nothing is saved until Save; the X and Cancel drop the draft.
  let rxEdit = null;
  function rxRestOptions(cur, coachTxt) {
    const steps = RX().REST_STEPS.map(String);
    if (cur && steps.indexOf(cur) === -1) steps.push(cur);
    return `<option value="">${esc(coachTxt)}</option>` + steps.map((v) => `<option value="${esc(v)}"${cur === v ? ' selected' : ''}>${esc(RX().fmtRest(v))}</option>`).join('');
  }
  function rxEditHtml() {
    const e = rxEdit, d = e.d, R0 = RX();
    const bad = (f) => (e.field === f ? ' aria-invalid="true"' : '');
    const top = `<div class="wc-top"><button class="wc-x" data-coach-action="rx-cancel" aria-label="Close. Nothing is saved">\u2715</button><div class="wc-title">Plan: ${esc(e.name)}</div><span></span></div>`;
    const sel = (k, opts, label, blankTxt) => `<label class="wc-cardio-f"><span>${label}</span><select class="wc-rpe" data-coach-field="rx" data-k="${k}"${bad(k)}><option value="">${esc(blankTxt)}</option>${opts.map((v) => `<option value="${esc(v)}"${d[k] === v ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>`;
    const lift = `<div class="wc-lbl">The whole lift</div>
      <div class="wc-cardio-row"><label class="wc-cardio-f"><span>Rest between sets</span><select class="wc-rpe" data-coach-field="rx" data-k="rest"${bad('rest')}>${rxRestOptions(d.rest, "Coach's length")}</select></label>
        <label class="wc-cardio-f"><span>Tempo</span><input class="wc-in" inputmode="text" autocomplete="off" maxlength="9" placeholder="3-1-1-0" value="${esc(d.tempo)}" data-coach-field="rx" data-k="tempo"${bad('tempo')}></label></div>
      <div class="wc-cardio-row">${sel('rpe', R0.RPE_STEPS, 'Target RPE', 'None')}${sel('rir', R0.RIR_STEPS, 'Reps in reserve', 'None')}</div>
      <label class="wc-lbl" for="wcRxNote">Note (a cue you see every set)</label><input class="wc-in wc-cx-name" id="wcRxNote" maxlength="${R0.LIMITS.note}" placeholder="Drive through the heels" value="${esc(d.note)}" data-coach-field="rx" data-k="note">
      <div class="wc-hint">Tempo is seconds down, pause, up (and pause at the top), X = explosive.</div>`;
    const timed = d.mode === 'time';
    const mode = `<div class="wc-lbl">Each set is</div><div class="wc-chips" role="group" aria-label="Each set is reps or a timed hold">
      <button class="wc-chip${timed ? '' : ' on'}" aria-pressed="${timed ? 'false' : 'true'}" data-coach-action="rx-mode" data-val="">Reps</button>
      <button class="wc-chip${timed ? ' on' : ''}" aria-pressed="${timed ? 'true' : 'false'}" data-coach-action="rx-mode" data-val="time">Timed hold</button></div>`;
    const own = `${mode}<div class="wc-lbl">Sets</div><div class="wc-chips" role="group" aria-label="Who decides the sets">
      <button class="wc-chip${d.own ? '' : ' on'}" aria-pressed="${d.own ? 'false' : 'true'}" data-coach-action="rx-own" data-val="0">The coach decides</button>
      <button class="wc-chip${d.own ? ' on' : ''}" aria-pressed="${d.own ? 'true' : 'false'}" data-coach-action="rx-own" data-val="1">I set each one</button></div>`;
    let rows = '';
    if (d.own) {
      rows = d.sets.map((s, k) => {
        const n = k + 1, f = (x) => bad('set:' + k + ':' + x);
        return `<div class="wc-rx-set"><div class="wc-plan-h"><b>Set ${n}</b><span class="wc-cx-acts">
            <button class="wc-swap-opt" data-coach-action="rx-set-up" data-s="${k}"${k === 0 ? ' disabled' : ''} aria-label="Move set ${n} up">\u2191</button>
            <button class="wc-swap-opt" data-coach-action="rx-set-down" data-s="${k}"${k === d.sets.length - 1 ? ' disabled' : ''} aria-label="Move set ${n} down">\u2193</button>
            <button class="wc-swap-opt wc-danger" data-coach-action="rx-set-del" data-s="${k}"${d.sets.length < 2 ? ' disabled' : ''} aria-label="Remove set ${n}">\u2715</button></span></div>
          <div class="wc-cardio-row"><label class="wc-cardio-f"><span>Type</span><select class="wc-rpe" data-coach-field="rx-set" data-s="${k}" data-k="kind"${f('kind')}>${R0.KINDS.map((kd) => `<option value="${esc(kd)}"${s.kind === kd ? ' selected' : ''}>${esc(R0.kindLabel(kd))}</option>`).join('')}</select></label>
            ${timed ? `<label class="wc-cardio-f"><span>Hold (seconds)</span><input class="wc-in" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="${R0.HOLD_DEFAULT}" aria-label="Set ${n} hold in seconds" value="${esc(s.hold)}" data-coach-field="rx-set" data-s="${k}" data-k="hold"${f('hold')}></label>` : `<label class="wc-cardio-f"><span>Reps</span><input class="wc-in" inputmode="text" autocomplete="off" maxlength="7" placeholder="coach" aria-label="Set ${n} reps, like 8 or 8-12" value="${esc(s.reps)}" data-coach-field="rx-set" data-s="${k}" data-k="reps"${f('reps')}></label>`}</div>
          <div class="wc-cardio-row"><label class="wc-cardio-f"><span>Weight (lb)</span><input class="wc-in" inputmode="decimal" autocomplete="off" maxlength="7" placeholder="coach" aria-label="Set ${n} weight in pounds" value="${esc(s.weight)}" data-coach-field="rx-set" data-s="${k}" data-k="weight"${f('weight')}></label>
            <label class="wc-cardio-f"><span>Rest after</span><select class="wc-rpe" data-coach-field="rx-set" data-s="${k}" data-k="rest"${f('rest')}>${rxRestOptions(s.rest, 'Lift rest')}</select></label></div></div>`;
      }).join('') + (d.sets.length < R0.LIMITS.sets ? '<button class="wc-add" data-coach-action="rx-set-add">+ Add a set (a copy of the last)</button>' : '')
        + '<div class="wc-hint">Leave reps or weight blank and the coach fills in its target, so progression keeps working.</div>';
    } else rows = timed ? `<div class="wc-hint">Each set is a ${R0.HOLD_DEFAULT} s hold; set each one yourself to change it.</div>` : '<div class="wc-hint">The coach picks how many sets, the reps and the weight from your history.</div>';
    const where = e.where === 'live' ? 'This workout' + (live && live.routineId ? ' (save it as a routine to keep it)' : '') : 'Every time you start this routine';
    return `<div class="wc-box wc-plan wc-rx-ed">${top}<div class="wc-hint">${esc(where)}.</div>${lift}${own}${rows}
      ${e.err ? `<div class="wc-odd" role="alert">${esc(e.err)}</div>` : ''}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="rx-save">Save</button><button class="btn btn-ghost" data-coach-action="rx-clear">Reset to the coach</button><button class="btn btn-ghost" data-coach-action="rx-cancel">Cancel</button></div></div>`;
  }
  function rxOpen(t) {
    if (!RX()) return;
    if (t.dataset.id && t.dataset.k != null) {   // a lift of a saved routine (Settings); otherwise a lift of the live workout
      reloadLists();
      const r = routines.find((x) => x.id === String(t.dataset.id)), k = parseInt(t.dataset.k, 10), l = r && r.lifts[k];
      if (!l) return;
      rxEdit = { where: 'routine', id: r.id, k, name: l.name || (C().BY_ID[l.exId] || {}).name || l.exId, d: RX().draftOf(l.rx, RX().liveSets(l.rx, null, l.sets)), err: '', field: '' };
    } else {
      const i = parseInt(t.dataset.i, 10), x = live && live.exercises[i];
      if (!x) return;
      rxEdit = { where: 'live', i, name: x.name, d: RX().draftOf(x.rx, x.sets), err: '', field: '' };
    }
    swapOpen = -1; render();
  }
  function rxSave() {
    const e = rxEdit, res = RX().fromDraft(e.d);
    if (!res.ok) { e.err = res.error; e.field = res.field; render(); return; }
    if (e.where === 'live') {
      const x = live && live.exercises[e.i];
      if (!x) { rxEdit = null; render(); return; }
      live.exercises[e.i] = RX().applyToLive(x, res.rx, x.target);
      persistLive();
    } else {
      reloadLists();
      const r = routines.find((q) => q.id === e.id), l = r && r.lifts[e.k];
      if (!l) { rxEdit = null; render(); return; }
      const before = routines;
      if (res.rx) l.rx = res.rx; else delete l.rx;
      routines = C().normRoutines(routines);
      if (!writeJson(ROUTINES, routines)) { routines = before; toastErr(SAVE_FAILED); return; }
      stamp(ROUTINES);
    }
    toast(res.rx ? 'Plan saved for ' + e.name : e.name + ' is back to the coach');
    rxEdit = null; render();
  }
  function rxSetMove(s, by) {
    const L = rxEdit.d.sets, k = s + by;
    if (!(s >= 0 && s < L.length && k >= 0 && k < L.length)) return;
    const t = L[s]; L[s] = L[k]; L[k] = t;
  }
  let planEdit = null, planErr = '';   // { kind: 'day' | 'rot', id?, name, slots? | days? }
  const REP_CHOICES = [[3, 5], [5, 8], [6, 10], [8, 12], [10, 15], [12, 20], [15, 30]];
  function planEditHtml() {
    const s = settings(), d = planEdit, p = s.program;
    const top = `<div class="wc-top"><button class="wc-x" data-coach-action="plan-cancel" aria-label="Close. Nothing is saved">\u2715</button><div class="wc-title">${d.kind === 'day' ? (d.id ? 'Edit day' : 'New day') : (d.id ? 'Edit rotation' : 'New rotation')}</div><span></span></div>`;
    const name = `<label class="wc-lbl" for="wcPlanName">Name</label><input class="wc-in wc-cx-name wc-plan-name" id="wcPlanName" maxlength="${esc(Pg().LIMITS.name)}" value="${esc(d.name)}" placeholder="${d.kind === 'day' ? 'Arms' : 'My week'}" data-coach-field="plan" data-k="name">`;
    let body;
    if (d.kind === 'day') {
      const lifts = C().EXERCISES.slice().sort((a, b) => a.name.localeCompare(b.name));
      const pats = Object.keys(C().PATTERN_LABELS);
      const check = Pg().dayCheck({ id: 'x', name: 'x', slots: d.slots.map(slotOut) }, { coach: C(), equip: s.equip, avoid: s.avoid });
      body = d.slots.map((sl, i) => {
        const what = sl.lift ? 'l:' + sl.lift : 'p:' + sl.pattern;
        const cs = check.slots && check.slots[i];
        const warn = cs && sl.lift && !cs.liftOk ? '<div class="wc-hint">Not possible at this gym: the coach picks another lift of the same movement.</div>' : cs && !(cs.options > 0) ? '<div class="wc-hint">Nothing at this gym fits this movement.</div>' : '';
        return `<div class="wc-plan-slot"><div class="wc-plan-h"><b>Slot ${i + 1}</b><span class="wc-cx-acts">
            <button class="wc-swap-opt" data-coach-action="slot-up" data-i="${i}"${i === 0 ? ' disabled' : ''} aria-label="Move slot ${i + 1} up">\u2191</button>
            <button class="wc-swap-opt" data-coach-action="slot-down" data-i="${i}"${i === d.slots.length - 1 ? ' disabled' : ''} aria-label="Move slot ${i + 1} down">\u2193</button>
            <button class="wc-swap-opt wc-danger" data-coach-action="slot-del" data-i="${i}" aria-label="Remove slot ${i + 1}">\u2715</button></span></div>
          <select class="wc-rpe wc-plan-sel" aria-label="Slot ${i + 1}: movement or lift" data-coach-field="plan-slot" data-i="${i}" data-k="what">
            <optgroup label="Any lift of a movement (the coach rotates them)">${pats.map((pt) => `<option value="p:${esc(pt)}"${what === 'p:' + pt ? ' selected' : ''}>${esc(C().PATTERN_LABELS[pt])}</option>`).join('')}</optgroup>
            <optgroup label="Always this lift">${lifts.map((e) => `<option value="l:${esc(e.id)}"${what === 'l:' + e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('')}</optgroup></select>
          <div class="wc-cardio-row"><label class="wc-cardio-f"><span>Reps</span><select class="wc-rpe" data-coach-field="plan-slot" data-i="${i}" data-k="reps">${REP_CHOICES.map((r) => `<option value="${r[0]}-${r[1]}"${sl.reps[0] === r[0] && sl.reps[1] === r[1] ? ' selected' : ''}>${r[0]}-${r[1]}</option>`).join('')}</select></label>
            <label class="wc-cardio-f"><span>Sets</span><select class="wc-rpe" data-coach-field="plan-slot" data-i="${i}" data-k="sets">${[1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}"${sl.sets === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
          <button class="wc-chip${sl.anchor ? ' on' : ''}" aria-pressed="${sl.anchor ? 'true' : 'false'}" data-coach-action="slot-anchor" data-i="${i}">Main lift: keep it a few sessions</button>${warn}</div>`;
      }).join('');
      body += d.slots.length < Pg().LIMITS.slots ? '<button class="wc-add" data-coach-action="slot-add">+ Add a slot</button>' : '';
    } else {
      const all = Pg().model(p, PO()).days;
      body = (d.days.map((id, i) => `<div class="wc-cx"><span><b>${i + 1}.</b> ${esc(Pg().dayName(p, id, PO()))}</span><span class="wc-cx-acts">
          <button class="wc-swap-opt" data-coach-action="rd-up" data-i="${i}"${i === 0 ? ' disabled' : ''} aria-label="Move day ${i + 1} up">\u2191</button>
          <button class="wc-swap-opt" data-coach-action="rd-down" data-i="${i}"${i === d.days.length - 1 ? ' disabled' : ''} aria-label="Move day ${i + 1} down">\u2193</button>
          <button class="wc-swap-opt wc-danger" data-coach-action="rd-del" data-i="${i}" aria-label="Take day ${i + 1} out">\u2715</button></span></div>`).join('') || '<div class="wc-hint">No days yet.</div>')
        + (d.days.length < Pg().LIMITS.rotationDays ? `<label class="wc-lbl" for="wcRotAdd">Add a day</label><select class="wc-rpe wc-plan-sel" id="wcRotAdd" data-coach-field="rot-add"><option value="">Choose a day...</option>${all.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>` : '');
    }
    return `<div class="wc-box wc-plan">${top}${name}${d.kind === 'day' ? '<div class="wc-hint">Each slot is a movement (the coach rotates the lifts in it, least recent first) or one lift you always want.</div>' : ''}${body}
      ${planErr ? `<div class="wc-odd" role="alert">${esc(planErr)}</div>` : ''}
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="plan-save">Save</button><button class="btn btn-ghost" data-coach-action="plan-cancel">Cancel</button></div></div>`;
  }
  const slotOut = (sl) => Object.assign({ pattern: sl.pattern, reps: sl.reps.slice(), sets: sl.sets, anchor: !!sl.anchor }, sl.lift ? { lift: sl.lift } : {});
  function planOpen(kind, id) {
    const p = settings().program;
    if (kind === 'day') {
      const d = id ? p.days.find((x) => x.id === id) : null;
      planEdit = { kind, id: d ? d.id : '', name: d ? d.name : '', slots: d ? d.slots.map((sl) => ({ pattern: Array.isArray(sl.pattern) ? sl.pattern[0] : sl.pattern, lift: sl.lift || '', reps: sl.reps.slice(), sets: sl.sets, anchor: !!sl.anchor })) : [{ pattern: 'biceps', lift: '', reps: [8, 12], sets: 3, anchor: false }] };
    } else {
      const r = id ? p.rotations.find((x) => x.id === id) : null;
      planEdit = { kind, id: r ? r.id : '', name: r ? r.name : '', days: r ? r.days.slice() : [] };
    }
    planErr = ''; render(); focusFirst();
  }
  function planSave() {
    const s = settings(), d = planEdit, o = PO();
    const name = String(d.name || '').replace(/\s+/g, ' ').trim();
    if (!name) { planErr = 'Give it a name.'; render(); say(planErr); return; }
    let next;
    if (d.kind === 'day') {
      if (!d.slots.length) { planErr = 'Add at least one slot.'; render(); say(planErr); return; }
      const taken = Pg().model(s.program, o).days.some((x) => x.id !== d.id && x.name.toLowerCase() === name.toLowerCase());
      if (taken) { planErr = 'There is already a day called ' + name + '.'; render(); say(planErr); return; }
      if (!d.id && s.program.days.filter((x) => !x.hidden).length >= Pg().LIMITS.days) { planErr = 'That is plenty of days. Remove one first.'; render(); return; }
      next = Pg().upsertDay(s.program, Object.assign({ name, slots: d.slots.map(slotOut) }, d.id ? { id: d.id } : {}), o);
    } else {
      if (!d.days.length) { planErr = 'Add at least one day.'; render(); say(planErr); return; }
      if (Pg().model(s.program, o).rotations.some((x) => x.id !== d.id && x.name.toLowerCase() === name.toLowerCase())) { planErr = 'There is already a rotation called ' + name + '.'; render(); say(planErr); return; }
      if (!d.id && s.program.rotations.length >= Pg().LIMITS.rotations) { planErr = 'That is plenty of rotations. Remove one first.'; render(); return; }
      next = Pg().upsertRotation(s.program, Object.assign({ name, days: d.days.slice() }, d.id ? { id: d.id } : {}), o);
      // a new or edited rotation is the one he wants next: put it in use
      const made = next.rotations.find((r) => (d.id ? r.id === d.id : r.name === name));
      if (made) next = Pg().choose(next, { rotation: made.id }, o);
    }
    const saved = d.kind === 'day' ? next.days.some((x) => !x.hidden && x.name === name) : next.rotations.some((x) => x.name === name && JSON.stringify(x.days) === JSON.stringify(d.days));
    if (!saved) { planErr = 'That could not be saved. Check the name and the ' + (d.kind === 'day' ? 'slots' : 'days') + '.'; render(); return; }
    saveProgram(next);
    planEdit = null; planErr = '';
    toast('Saved ' + name + (d.kind === 'rot' ? ' - it is your rotation now' : ''));
    render(); focusFirst();
  }

  // ── cardio and timed holds (coach-4, 2026-11-30) ─────────────────────
  // One short form: what, how long, how far (when it has a distance), which day, a note. Saved as a finished workout of its own
  // (coach-cardio-logic.js), so the weekly count, the heatmap, the streak and the review see it; no lift's targets change.
  let cardioView = false, cardioErr = '';
  let cardioDraft = { kind: 'run', min: '', sec: '', dist: '', unit: 'mi', note: '', date: '' };
  function cardioHtml() {
    const d = cardioDraft, kinds = K().KINDS, k = kinds.find((x) => x.id === d.kind) || kinds[0];
    const chip = (act, val, label, on) => `<button class="wc-chip${on ? ' on' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-coach-action="${act}" data-val="${esc(val)}">${esc(label)}</button>`;
    const box = (key, label, mode, v) => `<label class="wc-cardio-f"><span>${esc(label)}</span><input class="wc-in" inputmode="${mode}" autocomplete="off" value="${esc(v)}" data-coach-field="cardio" data-k="${key}"></label>`;
    return `<div class="wc-box wc-cardio"><div class="wc-top"><button class="wc-x" data-coach-action="close" aria-label="Close. Nothing is saved">✕</button>
      <div class="wc-title">Log cardio</div><span></span></div>
      <div class="wc-lbl" id="wcCxKind">What did you do?</div>
      <div class="wc-chips" role="group" aria-labelledby="wcCxKind">${kinds.map((x) => chip('cardio-kind', x.id, x.name, x.id === k.id)).join('')}</div>
      <div class="wc-lbl">${k.hold ? 'How long did you hold it?' : 'How long?'}</div>
      <div class="wc-cardio-row">${box('min', 'Minutes', 'numeric', d.min)}${box('sec', 'Seconds', 'numeric', d.sec)}</div>
      ${k.dist ? `<div class="wc-lbl">How far? <small>(optional)</small></div><div class="wc-cardio-row">${box('dist', 'Distance', 'decimal', d.dist)}<div class="wc-chips" role="group" aria-label="Distance unit">${chip('cardio-unit', 'mi', 'mi', d.unit !== 'km')}${chip('cardio-unit', 'km', 'km', d.unit === 'km')}</div></div>` : ''}
      <label class="wc-lbl" for="wcCxDay">Day</label>
      <input class="wc-in wc-cardio-day" type="date" id="wcCxDay" max="${esc(today())}" value="${esc(isDkStr(d.date) ? d.date : today())}" data-coach-field="cardio" data-k="date">
      <label class="wc-lbl" for="wcCxNote">Note <small>(optional)</small></label>
      <textarea class="wc-in wc-wnote" id="wcCxNote" rows="2" maxlength="${esc(K().LIMITS.note)}" placeholder="Easy pace, hills, treadmill..." data-coach-field="cardio" data-k="note">${esc(d.note)}</textarea>
      ${cardioErr ? `<div class="wc-odd" role="alert">${esc(cardioErr)}</div>` : ''}
      <div class="wc-hint">Counts as a workout for the week, the heatmap and the Sunday review. It does not change any lift's targets.</div>
      <div class="wc-foot"><button class="btn wc-finish" data-coach-action="cardio-save">Save</button><button class="btn btn-ghost" data-coach-action="close">Cancel</button></div></div>`;
  }
  function cardioSave() {
    const e = K().normEntry(cardioDraft);
    if (!e.ok) { cardioErr = e.error; render(); say(e.error); return; }
    const day = isDkStr(cardioDraft.date) && cardioDraft.date <= today() ? cardioDraft.date : today();
    const now = Date.now();
    const sess = K().cardioSession(e, { id: 'c' + now.toString(36) + Math.random().toString(36).slice(2, 6), date: day, now });
    if (!sess) { cardioErr = 'That could not be saved. Check the time.'; render(); return; }
    if (!writeJson(SESS, C().mergeSessions([sess].concat(sessions()), []))) { toastErr(SAVE_FAILED); return; }
    pushSessions([sess]);
    cardioDraft = { kind: e.kind, min: '', sec: '', dist: '', unit: e.unit, note: '', date: '' }; cardioErr = '';
    close();
    toast('Saved: ' + K().cardioLine(sess));
    // the same "a workout is done" signal Finish sends: Daily Success asks about the floor, the Workout app asks and stores the answer
    try { window.dispatchEvent(new CustomEvent('nbd-ds-did', { detail: { kind: 'workout', dk: sess.date, id: sess.id } })); } catch (_) { /* saved either way */ }
  }

  // ── body weight for bodyweight lifts (coach-4) ──────────────────────
  // The typed weigh-ins on the day pages win over imported ones for the same day (tracker-history-logic.js weightSeries does the
  // same). Read only when a summary or the history is drawn, and kept while the two stored strings are unchanged.
  let bwRaw = null, bwList = [];
  function bodySeries() {
    let raw = '';
    try { raw = String(localStorage.getItem(WEIGHTS)) + '\u0001' + String(localStorage.getItem('nbd_dsp_v1')); } catch (_) { return bwList; }
    if (raw === bwRaw) return bwList;
    bwRaw = raw;
    const imp = readJson(WEIGHTS, {}), pages = readJson('nbd_dsp_v1', []), H = window.NBDTrackerHistory;
    if (H && typeof H.weightSeries === 'function') { try { bwList = H.weightSeries(Array.isArray(pages) ? pages : [], imp); return bwList; } catch (_) { /* read it here instead */ } }
    const typed = (Array.isArray(pages) ? pages : []).filter((p) => p && p.data).map((p) => ({ dk: p.dk, lbs: parseFloat(p.data['bm-wt']) }));
    const days = new Set(typed.filter((p) => p.lbs > 0).map((p) => p.dk));
    const fromImp = imp && typeof imp === 'object' && !Array.isArray(imp) ? Object.keys(imp).filter((dk) => !days.has(dk)).map((dk) => ({ dk, lbs: parseFloat(imp[dk]) })) : [];
    bwList = typed.concat(fromImp);
    return bwList;
  }
  const bodyVol = (s, series) => (K() && s ? K().bodyVolume(s, K().bodyWeightOn(series || bodySeries(), s.date), { coach: C() }) : null);

  // ── share a workout (coach-4) ───────────────────────────────────────
  // The share sheet where the phone has one, else the clipboard; when neither works the text is shown to copy by hand.
  let shareOut = null;   // { id, text } shown under the summary or the history row
  function shareTextOf(s) {
    if (!s) return null;
    if (K() && K().isCardio(s)) return { title: K().LABEL, text: K().LABEL + ', ' + fmtDay(s.date) + ': ' + K().cardioLine(s) + (s.notes ? '\n' + s.notes : '') };
    const t = S() && S().shareText(s, sessions(), { coach: C(), label: splitLabel(s.split) + ' day' });
    return t && t.ok ? { title: t.title, text: t.full } : null;
  }
  function shareWorkout(id) {
    const s = sessions().find((x) => x && !x.deleted && String(x.id) === String(id));
    const t = shareTextOf(s);
    if (!t) { toast('Nothing to share in that workout yet'); return; }
    const shown = () => { shareOut = { id: String(id), text: t.text }; render(); say('The workout text is on the screen to copy.'); };
    const copy = () => {
      const cb = typeof navigator !== 'undefined' && navigator.clipboard;
      if (!cb || typeof cb.writeText !== 'function') { shown(); return; }
      Promise.resolve(cb.writeText(t.text)).then(() => toast('Workout copied. Paste it in a message.'), shown);
    };
    const sh = typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? navigator : null;
    if (!sh) { copy(); return; }
    Promise.resolve(sh.share({ title: t.title, text: t.text })).catch((err) => { if (!err || err.name !== 'AbortError') copy(); });
  }
  const shareOutHtml = (id) => (shareOut && shareOut.id === String(id) ? `<label class="wc-lbl" for="wcShareOut">Copy this</label><textarea class="wc-in wc-wnote" id="wcShareOut" rows="6" readonly>${esc(shareOut.text)}</textarea>` : '');

  // ── import from another app or a spreadsheet (coach-4) ───────────────
  // Choosing a .csv only plans it (workout-import-logic.js planImport, a dry run in plain words). Lift names it cannot place, and its
  // best guesses, wait for his answer; nothing is written until he taps Import. It goes through the history merge: importing the same
  // file twice adds nothing, and a workout already in the history is never overwritten.
  let impText = '', impName = '', impPlan = null, impOpts = {};
  const impPlanNow = () => { impPlan = I().planImport(impText, sessions().concat((readJson(TOMB, []) || []).filter((x) => x && x.id != null).map((x) => ({ id: x.id, deleted: true, mt: x.mt }))), Object.assign({ coach: C(), today: today(), custom: readJson(CUSTOM, []), rotation: settings().rotation }, impOpts)); };
  function importFile(el) {
    const file = el && el.files && el.files[0];
    try { el.value = ''; } catch (_) { /* the same file can still be chosen again on most browsers */ }
    if (!file || !I()) return;
    impName = String(file.name || ''); impOpts = { names: {}, columns: null };
    if (file.size > I().LIMITS.chars * 4) { impText = ''; impPlan = { ok: false, error: 'That file is too big to import here. Export a shorter date range.' }; render(); return; }
    const read = typeof file.text === 'function' ? file.text() : new Promise((ok, no) => { try { const fr = new FileReader(); fr.addEventListener('load', () => ok(String(fr.result || ''))); fr.addEventListener('error', no); fr.readAsText(file); } catch (e) { no(e); } });
    Promise.resolve(read).then((text) => {
      impText = String(text || ''); impPlanNow(); render();
      say(impPlan.ok ? I().summaryLines(impPlan).join(' ') : impPlan.error);
    }, () => { impPlan = { ok: false, error: 'That file could not be read. Try again, or save it to Files first.' }; render(); });
  }
  const liftChoices = (sel) => C().EXERCISES.slice().sort((a, b) => a.name.localeCompare(b.name)).map((e) => `<option value="${esc(e.id)}"${sel === e.id ? ' selected' : ''}>${esc(e.name)}</option>`).join('');
  // A spreadsheet of its own layout: which column is which (with the dry run, and with the error when the guess found none).
  function colPicker(p) {
    if (!p || p.format !== 'generic' || !Array.isArray(p.headers) || !p.headers.length) return '';
    const cols = Object.assign({}, p.columns || {}, impOpts.columns || {});
    const col = (k, label) => `<label class="wc-cardio-f"><span>${esc(label)}</span><select class="wc-rpe" data-coach-field="imp-col" data-k="${k}"><option value="-1">(none)</option>${p.headers.map((h, n) => `<option value="${n}"${cols[k] === n ? ' selected' : ''}>${esc(h)}</option>`).join('')}</select></label>`;
    return `<div class="wc-lbl">Which column is which?</div><div class="wc-imp-cols">${col('date', 'Date')}${col('exercise', 'Exercise')}${col('weight', 'Weight')}${col('reps', 'Reps')}${col('rpe', 'RPE')}${col('notes', 'Notes')}</div>`;
  }
  function importHtml() {
    if (!I()) return '';
    const p = impPlan;
    let box = '';
    if (p && !p.ok) box = `<div class="wc-restore-plan" role="status"><div>${esc(p.error)}</div>${colPicker(p)}<div class="wc-foot"><button class="btn btn-ghost" data-coach-action="imp-cancel">${colPicker(p) ? 'Cancel' : 'OK'}</button></div></div>`;
    else if (p) {
      const chip = (act, val, label, on) => `<button class="wc-chip${on ? ' on' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-coach-action="${act}" data-val="${esc(val)}">${esc(label)}</button>`;
      const parts = [];
      if (p.unitAssumed) parts.push(`<div class="wc-lbl">The file does not say. Its weights are in</div><div class="wc-chips">${chip('imp-unit', 'lb', 'lb', p.unit !== 'kg')}${chip('imp-unit', 'kg', 'kg', p.unit === 'kg')}</div>`);
      if (p.dateOrderAssumed) parts.push(`<div class="wc-lbl">Its dates like 3/4 mean</div><div class="wc-chips">${chip('imp-order', 'mdy', 'March 4', p.dateOrder !== 'dmy')}${chip('imp-order', 'dmy', '3 April', p.dateOrder === 'dmy')}</div>`);
      if (colPicker(p)) parts.push(colPicker(p));
      (p.unknown || []).forEach((n, k) => {
        const sug = (n.suggest || []).map((x) => `<option value="${esc(x.exId)}">${esc(x.name)}</option>`).join('');
        parts.push(`<div class="wc-imp-name"><label class="wc-imp-q" for="wcImpN${k}">“${esc(n.name)}” <small>(${esc(n.rows)} row${n.rows === 1 ? '' : 's'})</small> is</label>
          <select class="wc-rpe" id="wcImpN${k}" data-coach-field="imp-name" data-name="${esc(n.name)}"><option value="">Choose...</option>${n.guess && n.guess.pattern && n.guess.equip ? `<option value="__custom">My own lift: ${esc(n.name)}</option>` : ''}<option value="__skip">Leave it out</option>${sug ? `<optgroup label="Closest">${sug}</optgroup>` : ''}<optgroup label="Every lift">${liftChoices('')}</optgroup></select></div>`);
      });
      (p.needsConfirm || []).forEach((n) => {
        parts.push(`<div class="wc-imp-name"><div>Is “${esc(n.name)}” your <b>${esc(n.liftName)}</b>?</div><div class="wc-chips"><button class="wc-chip" data-coach-action="imp-yes" aria-pressed="false" data-name="${esc(n.name)}">Yes</button></div>
          <select class="wc-rpe" aria-label="Or pick the lift for ${esc(n.name)}" data-coach-field="imp-name" data-name="${esc(n.name)}"><option value="">Or pick another...</option><option value="__skip">Leave it out</option>${liftChoices('')}</select></div>`);
      });
      const dup = p.duplicates || [];
      if (dup.some((d) => d.canReplace)) parts.push(chip('imp-redo', 'replaceImported', 'Replace what I imported before', !!impOpts.replaceImported));
      if (dup.some((d) => d.canRestore)) parts.push(chip('imp-redo', 'restoreDeleted', 'Bring deleted workouts back', !!impOpts.restoreDeleted));
      const n = (p.sessions || []).length + (p.replace || []).length;
      box = `<div class="wc-restore-plan wc-imp" role="status">${I().summaryLines(p).map((l) => `<div>${esc(l)}</div>`).join('')}${parts.join('')}
        <div class="wc-foot">${p.canApply ? `<button class="btn wc-finish" data-coach-action="imp-apply">Import ${esc(n)} workout${n === 1 ? '' : 's'}</button>` : ''}<button class="btn btn-ghost" data-coach-action="imp-cancel">${p.canApply ? 'Cancel' : 'Close'}</button></div></div>`;
    }
    return `<div class="wc-lbl">Import from another app</div>
      <div class="wc-hint">A CSV export from Strong or Hevy, or any spreadsheet with a date, exercise, weight and reps. You see what it would add first. Nothing in your history is changed.</div>
      <label class="btn btn-ghost wc-restore-pick">Choose a CSV file<input type="file" class="wc-file" accept=".csv,text/csv,text/plain" data-coach-field="import-file"></label>
      ${impName && p ? `<div class="wc-hint">${esc(impName)}</div>` : ''}${box}`;
  }
  function importApply() {
    if (!I() || !impPlan || !impPlan.canApply) return;
    impPlanNow();   // planned against the history as it was: plan again now (a sync may have landed since)
    const p = impPlan;
    if (!p.ok || !p.canApply) { render(); return; }
    // his new lifts join the library first (the import reads them), but are stored only once the import itself is sound
    const newLifts = !!(p.customLifts && p.customLifts.length);
    if (newLifts) reloadLists();
    const before = custom, next = newLifts ? C().setCustomExercises(custom.concat(p.customLifts)) : custom;
    const r = I().applyImport(sessions(), p, { coach: C() });
    if (!r.ok) { if (newLifts) C().setCustomExercises(before); toast(r.reason); return; }
    if (newLifts) {
      if (!writeJson(CUSTOM, next)) { C().setCustomExercises(before); toastErr(SAVE_FAILED); return; }
      custom = next; stamp(CUSTOM);
    }
    if (!writeJson(SESS, r.sessions)) { toastErr(SAVE_FAILED); return; }
    pushSessions(r.addedSessions.concat(r.replacedSessions));
    // the files' lift notes, only where that lift has no note for that day
    const N = window.NBDExNotes, notes = p.exerciseNotes || {};
    if (N && Object.keys(notes).length) {
      let map = readJson(NOTES, {}), changed = false;
      Object.keys(notes).forEach((ex) => Object.keys(notes[ex] || {}).forEach((dk) => { if (!N.on(map, ex, dk)) { map = N.set(map, ex, dk, notes[ex][dk]); changed = true; } }));
      if (changed && writeJson(NOTES, map)) stamp(NOTES);
    }
    impPlan = null; impText = ''; impName = ''; impOpts = {};
    toast('Imported ' + r.added + ' workout' + (r.added === 1 ? '' : 's') + (r.replaced ? ', replaced ' + r.replaced : ''));
    render(); focusFirst();
  }

  // ── deep links (coach-4) ─────────────────────────────────────────────
  // #log, #history, #progress and #workout=<id> (workout-share-logic.js parseRoute; anything else is refused). The Workout app calls
  // this on load and on a hash change; the manifest's shortcuts use the first three. true = it opened something.
  function go(hash) {
    if (!S() || !C()) return false;
    const r = S().openTarget(hash, sessions());
    if (!r) return false;
    summary = null; editDraft = null; setView = false; setupStep = 0; cardioView = false; shareOut = null;
    if (r.name === 'log') { histView = false; progView = false; openOrStart(); return true; }
    if (r.name === 'progress' && P()) { progView = true; histView = false; open(); return true; }
    histView = true; progView = false; histId = r.name === 'workout' ? String(r.id) : null;
    histF = { split: '', exId: '' }; histLimit = Math.max(HIST_PAGE, sessions().length);
    open();
    if (r.missing) toast('That workout is not on this phone: deleted, or not synced here yet.');
    return true;
  }

  // ── actions ──────────────────────────────────────────────────────────
  const repeatOpts = () => { const so = settings(); return { today: today(), avoid: so.avoid, equip: so.equip, warmups: so.warmups, plates: so.plates }; };
  // Same lifts and weights as the last time this split was done, reps blank (Previous shows what to beat).
  function repeatLast() {
    if (live) { open(); return; }
    const so = settings();
    const built = C().repeatSession(nextDayOf(so), sessions(), repeatOpts());
    if (!built) { toast('Nothing to repeat yet - do this workout once first'); return; }
    live = Object.assign(built, { id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), seed: Date.now() % 1000000007, startedAt: Date.now() });
    applyDeloadTo(live);
    // Already checked in today? Carry it over (and apply it) like a fresh workout does.
    const rec = readJson(READY, {})[today()];
    if (rec) { live.ready = Object.assign({}, rec); applyReadyTo(live); }
    persistLive();
    open();
    if (built.skipped) toast('Skipped ' + built.skipped + ' lift' + (built.skipped === 1 ? '' : 's') + ' you avoid, can\'t do with your equipment, or have removed');
  }

  // The Workout app's home shows today's plan before Start (workout-home.js). It is built from one seed kept until Start uses it, so
  // the lifts on the plan card are the lifts Start opens. null while a workout runs, before setup, or if it cannot be built.
  let previewSeed = 0;
  function preview() {
    if (live || !C() || needsSetup()) return null;
    if (!previewSeed) previewSeed = (Date.now() % 1000000007) || 1;
    try { return newSession(nextDayOf(settings()), { seed: previewSeed }); } catch (_) { return null; }
  }
  function start() {
    if (needsSetup()) { setupBegan = true; setupStep = 1; setView = false; histView = false; summary = null; open(); return; }
    if (!live) {
      live = newSession(nextDayOf(settings()), previewSeed ? { seed: previewSeed } : undefined); previewSeed = 0; persistLive();
      if (live.swapped) toast(live.swapped + ' of your fixed lift' + (live.swapped === 1 ? '' : 's') + " can't be done at this gym: the coach picked another lift of the same movement");
    }
    open();
  }
  // Every "Workout" button outside the card (Today bar, Next Up, Jump, layouts) and a stale
  // "Resume" tap land here: with no live workout, summary or history to show, open() would draw
  // an empty (black) overlay, so start today's workout instead (audit 2026-11-14 #1).
  function openOrStart() {
    if (!live && !summary && !histView && !progView && !setView && !setupStep && !cardioView && C()) { start(); return; }
    open();
  }

  // Arming a two-tap button re-renders, and the render replaces the button that had focus: focus fell to <body>, so a keyboard,
  // switch or VoiceOver user had to travel back through every set row for the confirming press. Put it on the new button.
  // A step of the setup replaced the whole screen: start the keyboard / VoiceOver user at its top again.
  function focusFirst() { const f = overlay().querySelector(FOCUSABLE); if (f && typeof f.focus === 'function') f.focus(); }
  function armAndRefocus(action) {
    armed = action; render();
    const b = overlay().querySelector('[data-coach-action="' + action + '"]');
    if (b) b.focus();
  }
  function finish() {
    const done = live.exercises.some((x) => (x.sets || []).some((st) => !st.warm && (st.done || parseFloat(st.reps) > 0)));
    if (!done) { toast('Log at least one set first'); return; }
    // Sets still open: one tap must not drop them, file the workout and clear the logger (nothing in the app reopens it). The first
    // tap arms the button and says how many are left, the second finishes - the same two taps Discard takes.
    const left = openSets(live);
    if (left && armed !== 'finish') { armAndRefocus('finish'); say(left + ' set' + (left === 1 ? ' is' : 's are') + ' not done. Tap Finish again to finish anyway.'); return; }
    armed = '';
    const prior = sessions();
    // A set with reps typed counts even if ✓ was never tapped.
    live.exercises.forEach((x) => (x.sets || []).forEach((st) => { if (parseFloat(st.reps) > 0) st.done = true; }));
    const now = Date.now();
    // No set was logged before Finish (reps pre-filled from the target, ticked by Finish): it was done today.
    const day = live.firstSetDay || today();
    // Filed under a later day than it was built for: time it from the first set, not from the night before.
    // Moved to a later day with no logged set to time it from: the start is unknown (0), not the night before (an hours-long
    // "workout"). History already shows no minutes for that; the summary and the day page's duration skip it too.
    const startedAt = day === live.date ? live.startedAt : (live.firstSetAt || 0);
    const session = {
      id: live.id, date: day, split: live.split, startedAt, finishedAt: now, mt: now, inLog: false,
      exercises: live.exercises.map((x, k) => Object.assign({ exId: x.exId, name: x.name, slot: x.slot, repRange: x.repRange,
        sets: (x.sets || []).filter((st) => st.done).map((st) => Object.assign({ reps: parseFloat(st.reps) || 0, weight: st.weight === '' ? '' : (parseFloat(st.weight) || 0), rpe: parseFloat(st.rpe) || '', done: true }, st.warm ? { warm: true } : {}, !st.warm && C().SET_KINDS.indexOf(st.kind) > 0 ? { kind: st.kind } : {}, parseFloat(st.hold) > 0 ? { hold: Math.round(parseFloat(st.hold)) } : {}, Number(st.at) > 0 ? { at: Number(st.at) } : {})) }, x.rx && RX() && RX().packRx(x.rx) ? { rx: RX().packRx(x.rx) } : {}, x.deload ? { deload: true } : {}, x.pair && pairStarts(live.exercises).includes(k) && ((live.exercises[k + 1] || {}).sets || []).some((st) => st.done) ? { pair: true } : {}))
        .filter((x) => x.sets.length),
    };
    if (live.clocks && live.clocks.length) session.clocks = live.clocks.slice(-20);   // coach-12: EMOM / AMRAP / interval blocks done
    // coach-14: how much of the warm-up and cool-down he did, and which moves (the finish summary and the history read these)
    if (live.flow) ['warm', 'cool'].forEach((b) => {
      const f = live.flow[b];
      if (!f || !f.items.length) return;
      const did = f.items.filter((it) => it.done);
      session[b === 'warm' ? 'warmup' : 'cooldown'] = Object.assign({ done: did.length, of: f.items.length, moves: did.map((it) => it.name) }, f.skipped && !did.length ? { skipped: true } : {});
    });
    // The check-in answers, kept on the workout (2026-11-29): they were used for one decision and dropped. Only a complete check-in.
    const rq = live.ready && !live.ready.skipped ? C().readiness(live.ready) : null;
    if (rq && rq.complete) session.ready = Object.assign({ sleep: live.ready.sleep, sore: live.ready.sore, energy: live.ready.energy, total: rq.total, level: rq.level }, live.ready.undone ? { undone: true } : {});
    // The PRs this workout set, kept on it (2026-11-29): the history list reads them instead of comparing every row with all before it.
    const prs = C().detectPRs(session, prior);
    session.prs = C().storedPRs(prs);
    const all = C().mergeSessions([session].concat(prior), []);
    // If the device will not store it (full / blocked storage) keep the workout open instead of showing "done" and losing it.
    if (!writeJson(SESS, all)) { toastErr("Couldn't save this workout on your phone - it's still open. Free some space or try again."); return; }
    try { const pushed = window.NBDDsCloud && typeof window.NBDDsCloud.pushWorkout === 'function' ? window.NBDDsCloud.pushWorkout(session) : null; if (pushed && typeof pushed.catch === 'function') pushed.catch(() => {}); } catch (_) { /* the cloud copy is best-effort; the device copy above is saved */ }
    const wrotePage = writeToPage(session);
    if (wrotePage) { const marked = setInLog([session.id]); if (marked) pushSessions(marked.changed); }
    summary = {
      id: session.id, odd: E() ? E().suspectSets(session, prior, C()) : [],
      label: live.label, prs, vol: C().volume(session), rest: C().restStats ? C().restStats(session) : null,
      minutes: startedAt ? Math.max(1, Math.round((now - startedAt) / 60000)) : null,
      variety: C().variety(all, today(), 28), wrotePage, recap: C().sessionRecap(session, prior),
      bodyV: bodyVol(session),   // coach-4: bodyweight lifts at body weight when a weigh-in is known
    };
    // coach-17: how each lift went against last time, sets per muscle, the warm-up / cool-down line, and the share card's contents
    if (SM()) {
      const vs = session.exercises.map((ex) => SM().vsLast(ex, prior, C())).filter(Boolean);
      const lbs = summary.bodyV && summary.bodyV.bwSets ? summary.bodyV.lbs : summary.vol.lbs;
      summary.date = session.date;
      summary.sm = { vs, muscles: SM().muscleSets(session, C()), flow: SM().flowLine(session) };
      summary.card = SM().card(session, { label: live.label + ' day', date: fmtDay(session.date), minutes: summary.minutes, lbs, sets: summary.vol.sets, prs: prs.map(prText),
        lifts: summary.recap.lifts.map((l, k) => ({ name: l.name, top: l.top, vs: vs[k] })) });
    }
    live = null; persistLive(); stopRest(); swapOpen = -1; armed = ''; resetLayout();
    // Flow batch 3 (D3): tell the page a workout is done, so it can ASK whether to tick the floor (floor-tick-ui.js; it never ticks by itself).
    try { window.dispatchEvent(new CustomEvent('nbd-ds-did', { detail: { kind: 'workout', dk: session.date, id: session.id } })); } catch (_) { /* the summary still shows */ }
    render();
  }

  // One finished workout's lifts onto a day page object (not the DOM table): after the rows already there, blank rows dropped.
  function putOnPage(onScreen, session) {
    const kept = (onScreen.exercises || []).filter((r) => r && Object.values(r).some((v) => String(v || '').trim()));
    onScreen.exercises = kept.concat(C().toPageRows(session));
    onScreen.data = onScreen.data || {};
    // Drop the onScreen's ex-N-* mirror of the old list; the next collect rebuilds it.
    Object.keys(onScreen.data).forEach((k) => { if (/^ex-\d+-/.test(k)) delete onScreen.data[k]; });
    if (!String(onScreen.data['fit-focus'] || '').trim()) onScreen.data['fit-focus'] = (C().SPLITS[session.split] || {}).label || session.split;
    if (session.startedAt && !String(onScreen.data['fit-dur'] || '').trim()) onScreen.data['fit-dur'] = Math.max(1, Math.round((session.finishedAt - session.startedAt) / 60000)) + ' min';
  }

  // ── workouts finished where no day page was on screen (2026-11-17) ──────────
  // The standalone Workout app has no day pages, another device has its own screen, and here Finish only writes when today's page
  // is the one showing. A session says where it stands: `inLog` is false when Finish could not put its lifts in an Exercise Log,
  // true once they are there. Sessions saved before this field have neither and are never copied (their rows may already be on
  // the page, and nothing marks them). The Daily Success page is the only writer of day pages: it copies a pending workout in
  // when that day's own page is on screen, then marks the session so no screen and no other device copies it twice.
  const pendingFor = (dk) => sessions().filter((s) => s && s.inLog === false && !s.deleted && s.date === dk).sort((a, b) => (Number(a.finishedAt) || 0) - (Number(b.finishedAt) || 0));
  // Marks sessions as in the log (a newer mt, so the mark wins every merge). Returns { was, changed }, or null when the phone refused the write.
  function setInLog(ids, patch) {
    const want = new Set(ids.map(String)), now = Date.now(), was = sessions(), changed = [];
    const all = was.map((s) => { if (!s || !want.has(String(s.id))) return s; const n = Object.assign({}, s, patch || { inLog: true }, { mt: Math.max(now, (Number(s.mt) || 0) + 1) }); changed.push(n); return n; });
    if (!changed.length || !writeJson(SESS, all)) return null;
    return { was, changed };
  }
  function pushSessions(list) {
    const cloud = window.NBDDsCloud;
    if (!cloud || typeof cloud.pushWorkout !== 'function') return;
    list.forEach((s) => { try { const p = cloud.pushWorkout(s); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch (_) { /* the next sync sends it */ } });
  }
  function logPending() {
    try {
      if (typeof window.collectPage !== 'function' || typeof window.savePages !== 'function') return false;   // not the Daily Success page
      /* global pages, cur */
      const onScreen = (typeof pages !== 'undefined' && typeof cur !== 'undefined') ? pages[cur] : null;
      if (!onScreen || onScreen.name) return false;   // the Dashboard, or a named page: only a day's own page has that day's log
      const pend = pendingFor(onScreen.dk);
      if (!pend.length) return false;
      // A field has focus: the redraw below would take it away mid-word. The next draw, sync or return to the app tries again.
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable)) return false;
      // Mark first: a workout that is marked but not copied is still in history; one copied but not marked would be copied again.
      const marked = setInLog(pend.map((s) => s.id));
      if (!marked) return false;
      window.collectPage(true);
      const before = { exercises: onScreen.exercises, data: Object.assign({}, onScreen.data || {}) };
      pend.forEach((s) => putOnPage(onScreen, s));
      if (window.savePages() === false) {   // a full phone: put both back, so it is tried again later instead of being lost or doubled
        onScreen.exercises = before.exercises; onScreen.data = before.data;
        writeJson(SESS, marked.was);
        return false;
      }
      pushSessions(marked.changed);
      if (typeof window.renderPage === 'function') window.renderPage();
      // The workout was finished where nothing could ask (the Workout app has no floors or day pages): ask now, the same question Finish
      // raises here (floor-tick-ui.js). It still only asks: an already-met floor, or a Not now for this day, shows nothing.
      // Already answered where it was finished (the Workout app asks at Finish, s.tick): not asked twice. A yes is applied by applyFloorAnswers().
      if (pend.some((s) => !s.tick)) { try { window.dispatchEvent(new CustomEvent('nbd-ds-did', { detail: { kind: 'workout', dk: onScreen.dk } })); } catch (_) { /* the rows are in either way */ } }
      return true;
    } catch (_) { return false; }
  }
  // ── "Tick the floor?" answered where the workout was finished (2026-11-17) ──
  // The Workout app has no floors and no day pages, so it cannot tick anything. It asks the question at Finish and stores the answer on
  // the session: tick 'yes' | 'no'. Daily Success applies a yes (floor-tick-ui.js tickFor: no second question, the usual Undo chip) and
  // then sets tick 'done'; a no is simply never asked again. No answer at all: Daily Success asks when the workout is copied in.
  function answerFloor(id, ans) {
    if (ans !== 'yes' && ans !== 'no') return false;
    const marked = setInLog([id], { tick: ans });
    if (!marked) return false;
    pushSessions(marked.changed);
    return true;
  }
  function applyFloorAnswers() {
    try {
      const T = window.NBDFloorTickUI;
      if (!T || typeof T.tickFor !== 'function') return false;   // not the Daily Success page
      const want = sessions().filter((s) => s && s.tick === 'yes' && !s.deleted);
      if (!want.length) return false;
      const byDay = {}, done = [];
      want.forEach((s) => {
        if (!(s.date in byDay)) byDay[s.date] = T.tickFor('workout', s.date);
        // 'ticked' now, or 'met' (already ticked, or no floor a workout ticks): settled. No page for that day yet, or a refused save: tried again later.
        if (byDay[s.date] === 'ticked' || byDay[s.date] === 'met') done.push(s.id);
      });
      if (!done.length) return false;
      const marked = setInLog(done, { tick: 'done' });
      if (marked) pushSessions(marked.changed);
      return true;
    } catch (_) { return false; }
  }
  // Everything Daily Success owes a workout finished elsewhere: its rows, then its answered floor.
  function catchUp() { logPending(); applyFloorAnswers(); }
  const waiting = (dk) => sessions().some((s) => s && !s.deleted && s.date === dk && (s.inLog === false || s.tick === 'yes'));

  // The day page's Exercise Log (app.js addExercise/collectPage) — only when
  // the page on screen is today's, so a workout never lands on another day.
  function writeToPage(session) {
    try {
      if (typeof window.collectPage !== 'function' || typeof window.savePages !== 'function') return false;
      // app.js's top-level `let pages` / `let cur` share the global lexical
      // scope with this classic script (they are not window properties).
      /* global pages, cur */
      const onScreen = (typeof pages !== 'undefined' && typeof cur !== 'undefined') ? pages[cur] : null;
      if (!onScreen || onScreen.dk !== session.date) return false;
      // Keep anything typed on the page first, then write to the page object
      // itself (not the DOM table), save, and re-render from it.
      window.collectPage(true);
      putOnPage(onScreen, session);
      // A refused save (full storage) must not show "Logged to today's Exercise Log" (the workout itself is saved above).
      const saved = window.savePages() !== false;
      if (typeof window.renderPage === 'function') window.renderPage();
      return saved;
    } catch (_) { return false; }
  }

  function onClick(ev) {
    const t = ev.target.closest && ev.target.closest('[data-coach-action]');
    if (!t || !C()) return;
    const a = t.dataset.coachAction;
    const i = +t.dataset.i, j = +t.dataset.s;
    // A two-tap label elsewhere on the screen ("Sure? Tap again" on a chip or a swap) is cleared below: only a full redraw removes it.
    const armedBefore = armed;
    const patchOr = (list) => { if (armedBefore && armedBefore !== 'finish' && armedBefore !== 'discard') render(); else patch(list); };
    if (a !== 'discard' && a !== 'finish' && !String(a).startsWith('split') && a !== 'swap-to' && a !== 'avoid-ex' && a !== 'hist-del' && a !== 'ex-remove' && a !== 'deload-end' && !/^(day|rot|gym)-del$/.test(a)) armed = '';
    switch (a) {
      case 'start': start(); return;
      case 'vol-range': try { localStorage.setItem(VOL_RANGE, String(t.dataset.range || 'week')); } catch (_) { /* the choice just is not remembered */ } refreshCard(); return;
      case 'repeat': repeatLast(); return;
      case 'open': histView = false; progView = false; setView = false; setupStep = 0; openOrStart(); return;
      case 'hist-open': histView = true; progView = false; histId = null; summary = null; setView = false; setupStep = 0; open(); return;
      case 'prog-open': if (!P()) return; progView = true; histView = false; summary = null; setView = false; setupStep = 0; open(); return;
      case 'hist-split': histF = Object.assign({}, histF, { split: String(t.dataset.val || '') }); histLimit = HIST_PAGE; histId = null; render(); return;
      case 'hist-more': {
        // focus goes to the first of the rows just shown (the button it was on is gone, or moved down)
        const had = focusKey() != null; histLimit += HIST_PAGE; render();
        if (had) { const rows = overlay().querySelectorAll('[data-coach-action="hist-toggle"]'), n = rows[histLimit - HIST_PAGE]; if (n && typeof n.focus === 'function') n.focus(); }
        return;
      }
      case 'settings-open': setView = true; setupStep = 0; histView = false; progView = false; summary = null; open(); return;
      case 'setup-next': if (setupStep) { setupStep = Math.min(SETUP_STEPS, setupStep + 1); render(); focusFirst(); } return;
      case 'setup-back': if (setupStep) { setupStep = Math.max(1, setupStep - 1); render(); focusFirst(); } return;
      case 'setup-skip': case 'setup-done': {
        // Only the setup flag is added: nothing else is written that he did not pick (the full defaults would read as his choice).
        const so = readJson(CFG, {}) || {}; so.setupDone = true; saveSettings(so);
        setupStep = 0; start(); focusFirst(); return;
      }
      case 'hist-toggle': {
        const was = histId; histId = histId === String(t.dataset.id) ? null : String(t.dataset.id);
        // A Delete still saying "Tap again" on another row: only a full redraw puts its label back.
        if (String(armedBefore).startsWith('hdel:')) render(); else patchHist([was, histId].filter((x) => x != null));
        return;
      }
      case 'hist-edit': editStart(String(t.dataset.id || '')); return;
      case 'hist-del': {
        const id = String(t.dataset.id || '');
        if (armed !== 'hdel:' + id) { armed = 'hdel:' + id; render(); say('Tap Delete again to delete this workout. It cannot be undone.'); return; }
        armed = ''; deleteWorkout(id); return;
      }
      case 'ed-cancel': editDraft = null; render(); focusFirst(); return;
      case 'ed-save': if (editDraft && E()) editSave(); return;
      case 'ed-del-set': {
        const x = editDraft && editDraft.exercises[i];
        if (!x || !x.sets[j] || x.sets[j].warm) return;
        x.sets.splice(j, 1); render(); return;
      }
      case 'ed-del-ex': if (editDraft && editDraft.exercises[i]) { editDraft.exercises.splice(i, 1); render(); } return;
      case 'ai-read': askCoach(); return;
      case 'close': close(); return;
      case 'settings': showSettings = !showSettings; render(); return;
      case 'change': changeOpen = !changeOpen; render(); return;
      case 'ex-open': exOpen.add(i); if (justDone === i) justDone = -1; patchLift(i, '[data-coach-action="ex-fold"][data-i="' + i + '"]'); return;
      case 'how': {
        const id = String(t.dataset.ex || '');
        if (!/^[\w-]+$/.test(id)) return;
        if (howOpen.has(id)) howOpen.delete(id); else howOpen.add(id);
        patchLift(i, '[data-coach-action="how"][data-ex="' + id + '"]');
        return;
      }
      case 'ex-fold': exOpen.delete(i); if (justDone === i) justDone = -1; patchLift(i, '[data-coach-action="ex-open"][data-i="' + i + '"]'); return;
      case 'note-open': {
        const id = String(t.dataset.ex || ''); noteOpen.add(id); render();
        const f = /^[\w-]+$/.test(id) ? overlay().querySelector('[data-coach-field="exnote"][data-ex="' + id + '"]') : null;
        if (f && typeof f.focus === 'function') f.focus();
        return;
      }
      case 'note-ok': { const so = settings(); so.noteSeen = true; saveSettings(so); render(); return; }
      case 'routine-save': saveRoutine(); return;
      case 'routine-start': startRoutine(String(t.dataset.id || '')); return;
      case 'rx-open': rxOpen(t); return;
      case 'clk-open': if (TM()) { clkSetup = Object.assign({ kind: 'emom' }, { every: 60, rounds: 10, minutes: 12, work: 40, rest: 20 }); patch([]); } return;
      case 'clk-kind': if (clkSetup && TM().KINDS.indexOf(t.dataset.val) > -1) { clkSetup.kind = t.dataset.val; if (clkSetup.kind === 'hold') clkSetup.work = 60; patch([]); } return;
      case 'clk-cancel': clkSetup = null; patch([]); return;
      case 'clk-start': if (clkSetup) clkStart(clkSetup); return;
      case 'clk-pause': if (clk) { if (clk.pausedAt) { clk.pausedMs += Date.now() - clk.pausedAt; clk.pausedAt = 0; holdAwake(true); } else { clk.pausedAt = Date.now(); holdAwake(false); } patch([]); } return;
      case 'clk-stop': clkFinish(); return;
      case 'clk-round': if (clk) { clk.rounds++; patch([]); } return;
      case 'hold-go': { const x = live && live.exercises[i], st = x && x.sets[j]; if (st && st.holdPlan != null && !st.done && !clk) clkStart({ kind: 'hold', work: st.holdPlan }, i, j); return; }
      case 'rx-cancel': rxEdit = null; render(); return;
      case 'rx-save': if (rxEdit) rxSave(); return;
      case 'rx-clear': if (rxEdit) { rxEdit.d = RX().draftOf(null, rxEdit.d.sets.map((s) => ({ kind: s.kind, warm: s.kind === 'warm' }))); rxEdit.d.sets.forEach((s) => { s.reps = ''; s.weight = ''; s.rest = ''; }); rxEdit.err = ''; rxEdit.field = ''; render(); } return;
      case 'rx-mode': if (rxEdit) { rxEdit.d.mode = t.dataset.val === 'time' ? 'time' : ''; rxEdit.err = ''; rxEdit.field = ''; render(); } return;
      case 'rx-own': if (rxEdit) { rxEdit.d.own = t.dataset.val === '1'; rxEdit.err = ''; rxEdit.field = ''; render(); } return;
      case 'rx-set-add': if (rxEdit && rxEdit.d.sets.length < RX().LIMITS.sets) { const L = rxEdit.d.sets; L.push(Object.assign({ kind: '', reps: '', weight: '', rest: '' }, L[L.length - 1] || {})); render(); } return;
      case 'rx-set-del': if (rxEdit && rxEdit.d.sets.length > 1) { rxEdit.d.sets.splice(parseInt(t.dataset.s, 10), 1); rxEdit.field = ''; render(); } return;
      case 'rx-set-up': case 'rx-set-down': if (rxEdit) { rxSetMove(parseInt(t.dataset.s, 10), a === 'rx-set-up' ? -1 : 1); render(); } return;
      case 'routine-del': {
        reloadLists();
        const before = routines;
        routines = routines.filter((r) => r.id !== String(t.dataset.id || ''));
        if (!writeJson(ROUTINES, routines)) { routines = before; toastErr(SAVE_FAILED); return; }
        stamp(ROUTINES); render(); return;
      }
      case 'custom-add': addCustom(); return;
      case 'custom-del': removeCustom(String(t.dataset.id || '')); return;
      case 'cx-open': cxOpen(String(t.dataset.id || '')); return;
      case 'ex-page': if (XP()) exPageOpen(t); return;
      case 'card-make': cardMake(); return;
      case 'card-share': cardShare(); return;
      case 'guide-on': case 'guide-off': {
        if (!GD() || !live) return;
        live.guided = a === 'guide-on'; delete live.gd; swapOpen = -1;
        const so = settings(); so.guided = live.guided; saveSettings(so);
        persistLive(); render();
        const el = overlay();
        if (el && typeof el.scrollTop === 'number') el.scrollTop = 0;
        return;
      }
      case 'guide-go': {
        if (!GD() || !live || !live.guided) return;
        const at = GD().move(live.exercises, live.gd, t.dataset.d === '-1' ? -1 : 1);
        if (!at) return;
        live.gd = at; persistLive(); patch([]); return;
      }
      case 'ex-back': exPage = exPage ? exPage.back : null; render(); return;
      case 'flow-done': case 'flow-del': case 'flow-skip': case 'flow-open': case 'flow-fold': case 'flow-go': case 'flow-own-add': case 'flow-keep': case 'flow-forget':
        flowAction(a, t); return;
      case 'set-warmblock': case 'set-coolblock': case 'set-flowlen': {
        const s = settings();
        if (a === 'set-flowlen') { if (['short', 'std', 'long'].indexOf(t.dataset.val) === -1) return; s.flowLen = t.dataset.val; }
        else s[a === 'set-warmblock' ? 'warmBlock' : 'coolBlock'] = t.dataset.val === 'on';
        saveSettings(s); refreshFlow(); render(); return;
      }
      case 'cx-cancel': cxEdit = null; render(); return;
      case 'cx-save': cxSave(); return;
      case 'cx-mus': cxMuscle(String(t.dataset.tier || ''), String(t.dataset.g || '')); return;
      case 'cx-compound': if (cxEdit) { cxEdit.d.compound = t.dataset.val === '1'; render(); } return;
      case 'cx-photo-del': if (cxEdit) { cxEdit.photo = ''; cxEdit.err = ''; cxEdit.field = ''; render(); } return;
      case 'cx-remove': if (cxEdit) { const id = cxEdit.id; cxEdit = null; removeCustom(id); } return;
      case 'set-theme': {
        const s = settings(); s.theme = t.dataset.val === 'light' ? 'light' : 'dark'; saveSettings(s); render();
        say(s.theme === 'light' ? 'Light look on.' : 'Dark look on.');
        return;
      }
      case 'set-voice': {
        const s = settings(); s.voice = t.dataset.val === 'on'; saveSettings(s); render();
        if (s.voice) speak('Voice cues on.');
        return;
      }
      case 'wt-step': case 'wt-last': {
        const x = live.exercises[i], st = x && x.sets[j];
        if (!st || st.warm) return;
        const prev = C().previousSets(x.exId, sessions()), prevSet = prev[x.sets.slice(0, j).filter((q) => !q.warm).length] || null;
        const nw = stepWeight(a, t.dataset.d, x, st, prevSet);
        if (isNaN(nw)) return;
        persistLive(); patch([i]);
        const again = overlay().querySelector('[data-coach-action="' + a + '"][data-i="' + i + '"][data-s="' + j + '"]' + (a === 'wt-step' ? '[data-d="' + (t.dataset.d || '1') + '"]' : ''));
        if (again && typeof again.focus === 'function' && focusKey() != null) again.focus();
        say('Weight ' + nw + ' pounds.');
        return;
      }
      case 'set-restalert': {
        const s = settings(); s.restAlert = C().normRestAlert(t.dataset.val); saveSettings(s); render(); return;
      }
      case 'restore-apply': restoreApply(); return;
      case 'restore-cancel': restorePlan = null; restoreName = ''; render(); return;
      case 'set-rest': {
        const s = settings(), k = t.dataset.k;
        if (!(k in s.restLen)) return;
        s.restLen = C().normRestLen(Object.assign({}, s.restLen, { [k]: +t.dataset.val })); saveSettings(s); render(); return;
      }
      case 'rest-add': addRest(30); if (live && isOpen()) patchOr([]); return;
      case 'set-warmups': {
        const s = settings(); s.warmups = t.dataset.val === 'on'; saveSettings(s); render(); return;
      }
      case 'set-rotation': case 'set-freshness': {
        const s = settings(); s[a.slice(4)] = t.dataset.val; saveSettings(s); render(); return;
      }
      case 'toggle-equip': {
        const s = settings(); const v = t.dataset.val;
        s.equip = s.equip.includes(v) ? s.equip.filter((e) => e !== v) : s.equip.concat(v);
        if (!s.equip.length) { toast('Keep at least one'); return; }
        saveSettings(s); render(); return;
      }
      case 'set-bar': {
        const s = settings(); s.plates.bar = +t.dataset.val; saveSettings(s); render(); return;
      }
      case 'toggle-plate': {
        const s = settings(); const v = +t.dataset.val;
        const next = s.plates.plates.includes(v) ? s.plates.plates.filter((p) => p !== v) : s.plates.plates.concat(v);
        if (!next.length) { toast('Keep at least one plate size'); return; }
        s.plates.plates = next; saveSettings(s); render(); return;
      }
      case 'toggle-avoid-pat': {
        const s = settings(); const v = t.dataset.val;
        s.avoid.patterns = s.avoid.patterns.includes(v) ? s.avoid.patterns.filter((p) => p !== v) : s.avoid.patterns.concat(v);
        saveSettings(s); render(); return;
      }
      case 'unavoid-ex': {
        const s = settings(); s.avoid.exercises = s.avoid.exercises.filter((id) => id !== t.dataset.val);
        saveSettings(s); render(); return;
      }
      case 'deload': {
        const x = live && live.exercises[i];
        const st = x && x.target && x.target.stall;
        if (!st || st.deloadWeight == null || doneCount(x)) return;
        const target = { weight: st.deloadWeight, reps: x.target.reps, note: 'Deload: ' + st.deloadWeight + ' lb (' + (st.depth || 10) + '% off) — easy, crisp reps, then build back up' };
        live.exercises[i] = Object.assign({}, x, { target, deload: true, sets: rebuildSets(x, x.exId, target), ready: undefined });
        applyReadyTo(live);
        persistLive(); toast('Deload set: ' + st.deloadWeight + ' lb'); render(); return;
      }
      case 'pair-next': {
        const ex = live && live.exercises;
        if (!ex || !ex[i] || i >= ex.length - 1) return;
        if (ex[i].pair) { delete ex[i].pair; persistLive(); render(); return; }
        if (pairStarts(ex).includes(i - 1)) { toast('That one is already the B of a superset'); return; }
        if (ex[i + 1].pair) { toast('Unpair the next lift first'); return; }
        ex[i].pair = true; persistLive(); render(); return;
      }
      case 'ready-set': {
        if (!live) return;
        live.ready = Object.assign({}, live.ready && !live.ready.skipped ? live.ready : {}, { [t.dataset.k]: +t.dataset.v });
        delete live.ready.undone;
        const q = C().readiness(live.ready);
        if (q.complete) {
          saveReady(live.ready);
          applyReadyTo(live);
          toast(q.level === 'low' ? 'Rough day: lighter plan set (Undo is on the card)' : 'Check-in saved');
        }
        persistLive(); render(); return;
      }
      case 'ready-skip': if (live) { live.ready = { skipped: true }; persistLive(); render(); } return;
      // "Don't ask again": the same switch as the one under the gear, from the card itself.
      case 'ready-off': {
        const s = settings(); s.readyCheck = false; saveSettings(s);
        if (live) { live.ready = { skipped: true }; persistLive(); }
        toast('Check-in switched off. Turn it back on under the gear.'); render(); return;
      }
      case 'set-readycheck': {
        const s = settings(); s.readyCheck = t.dataset.val === 'on'; saveSettings(s);
        // Switched back on mid-workout: this workout's skipped card may be asked again (it still hides once a set is logged).
        if (s.readyCheck && live && live.ready && live.ready.skipped) { live.ready = null; persistLive(); }
        render(); return;
      }
      case 'ready-undo': {
        if (!live || !live.ready) return;
        live.exercises = C().undoReadiness(live.exercises, { plates: settings().plates });
        live.ready.undone = true; persistLive(); render(); return;
      }
      case 'ready-reset': {
        if (!live) return;
        live.exercises = C().undoReadiness(live.exercises, { plates: settings().plates });
        live.ready = null; persistLive(); render(); return;
      }
      case 'show-avoided': swapShowAvoided = true; render(); return;
      case 'add-open': addOpen = !addOpen; addPat = ''; render(); return;
      case 'add-pat': addPat = String(t.dataset.val || ''); render(); return;
      case 'add-lift': {
        if (!addLift(String(t.dataset.ex || ''))) return;
        addOpen = false; addPat = ''; persistLive();
        const x = live.exercises[live.exercises.length - 1];
        toast('Added ' + x.name); say('Added ' + x.name + ' at the end of the workout.');
        const had = focusKey() != null;
        render();
        const n = overlay().querySelector('[data-coach-field="weight"][data-i="' + (live.exercises.length - 1) + '"]');
        if (n && typeof n.focus === 'function' && had) n.focus();
        return;
      }
      case 'ex-up': case 'ex-down': {
        if (!moveLift(i, a === 'ex-up' ? -1 : 1)) return;
        const had = focusKey() != null;
        persistLive(); render();
        // focus stays with the lift that moved (on its other arrow once it reaches the top or the bottom)
        const k = i + (a === 'ex-up' ? -1 : 1), edge = a === 'ex-up' ? k === 0 : k === live.exercises.length - 1;
        const b = overlay().querySelector('[data-coach-action="' + (edge ? (a === 'ex-up' ? 'ex-down' : 'ex-up') : a) + '"][data-i="' + k + '"]');
        if (b && typeof b.focus === 'function' && had) b.focus();
        say((live.exercises[k] || {}).name + ' moved to number ' + (k + 1) + ' of ' + live.exercises.length + '.');
        return;
      }
      case 'ex-remove': {
        const x = live && live.exercises[i]; if (!x) return;
        if (doneCount(x) && armed !== 'rmex:' + i) { armed = 'rmex:' + i; render(); say('Tap Remove again to take ' + x.name + ' and its logged sets out of this workout.'); return; }
        armed = '';
        if (!removeLift(i)) { render(); return; }
        persistLive(); toast('Removed ' + x.name); render(); return;
      }
      case 'avoid-ex': {
        const x = live && live.exercises[i]; if (!x) return;
        if (armed !== 'avoidx:' + i) { armed = 'avoidx:' + i; render(); return; }
        armed = '';
        const s = settings();
        if (!s.avoid.exercises.includes(x.exId)) s.avoid.exercises = s.avoid.exercises.concat(x.exId);
        saveSettings(s);
        // Nothing logged yet: swap it out right away for the best other option.
        const alt = doneCount(x) ? null : C().swapOptions(live.split, x.slot, live.exercises.map((e) => e.exId), sessions(), { today: today(), equip: s.equip, avoid: s.avoid })[0];
        if (alt) {
          const target = C().targetFor(alt.id, x.repRange, sessions(), { plates: s.plates });
          live.exercises[i] = Object.assign({}, x, { exId: alt.id, name: alt.name, target, sets: rebuildSets(x, alt.id, target), ready: undefined });
          applyReadyTo(live);
          persistLive();
          toast('Avoiding ' + x.name + ' — swapped to ' + alt.name);
        } else toast('Avoiding ' + x.name + " — it won't be offered again");
        swapOpen = -1; render(); return;
      }
      case 'split': {
        const k = t.dataset.split;
        if (!live || k === live.split) return;
        if (setsDone(live) && armed !== 'split:' + k) { armed = 'split:' + k; render(); return; }
        armed = ''; live = newSession(k); persistLive(); swapOpen = -1; resetLayout(); render(); return;
      }
      case 'reroll': {
        if (!live) return;
        // Keep any exercise already started; re-roll the rest.
        const kept = live.exercises.filter((x) => doneCount(x));
        const fresh = newSession(live.split, { seed: (live.seed || 1) + 7919, reroll: true, bias: weekBalance().neglected });
        const keepIds = kept.map((x) => x.exId);
        live.seed = fresh.seed;
        live.exercises = live.exercises.map((x) => {
          if (doneCount(x)) return x;
          const alt = fresh.exercises.find((f) => f.slot === x.slot && !keepIds.includes(f.exId));
          if (alt) keepIds.push(alt.exId);
          return alt ? (x.pair ? Object.assign({ pair: true }, alt) : alt) : x;
        });
        applyReadyTo(live);
        persistLive(); swapOpen = -1; render(); return;
      }
      case 'swap': swapOpen = swapOpen === i ? -1 : i; swapShowAvoided = false; render(); return;
      case 'swap-to': {
        const x = live.exercises[i]; const exId = t.dataset.ex; const ex = C().BY_ID[exId];
        if (!x || !ex) return;
        if (doneCount(x)) { toast('Sets already logged on this one'); return; }
        // An exercise Jo is avoiding needs a second, deliberate tap.
        if (C().isAvoided(ex, settings().avoid) && armed !== 'avoid:' + exId) { armed = 'avoid:' + exId; render(); return; }
        armed = '';
        const target = C().targetFor(exId, x.repRange, sessions(), { plates: settings().plates });
        live.exercises[i] = Object.assign({}, x, { exId, name: ex.name, target, sets: rebuildSets(x, exId, target), ready: undefined });
        applyReadyTo(live);
        swapOpen = -1; swapShowAvoided = false; exPage = null; persistLive(); render(); return;
      }
      case 'kind': {
        const st = live.exercises[i] && live.exercises[i].sets[j];
        if (!st || st.warm) return;
        const k = C().nextSetKind(st.kind);
        if (k) st.kind = k; else delete st.kind;
        persistLive(); patchOr([i]); return;
      }
      case 'done': {
        unlockAudio();
        const st = live.exercises[i] && live.exercises[i].sets[j];
        if (!st) return;
        st.done = !st.done;
        if (live.guided) delete live.gd;   // guided: the next open set comes up by itself
        // when it was ticked: the real rest between sets is worked out from these (NBDCoach.restStats)
        if (st.done) { markFirstSet(); st.at = Date.now(); } else delete st.at;
        // The lift this tick finished stays open (its last set may still want an RPE); any other lift that is done folds.
        const wasJust = justDone;
        justDone = st.done && liftDone(live.exercises[i]) ? i : -1;
        if (st.done && st.holdPlan != null) { if (!(parseFloat(st.hold) > 0)) st.hold = String(st.holdPlan); }
        else if (st.done && !(parseFloat(st.reps) > 0)) st.reps = st.warm ? (st.plan || '') : (st.plan && RX() ? RX().defaultReps(st.plan) : '') || (live.exercises[i].target ? live.exercises[i].target.reps : '');
        persistLive();
        if (st.done && !st.warm) { const lpNow = C().livePR(live.exercises[i], sessions()); if (lpNow && lpNow.index === j) celebrate(lpNow, live.exercises[i]); }
        if (st.done) {
          const x = live.exercises[i];
          const pr = st.warm ? null : pairOf(i);
          if (pr) pairRest(pr, i, j);
          else {
            const nextSet = x.sets.findIndex((s2) => !s2.done);
            startRest(restAfterSet(x, j), nextSet > -1 ? 'next: ' + x.name + ' set ' + (nextSet + 1) : 'next exercise');
          }
        }
        patchOr([i, wasJust]); return;
      }
      case 'add-set': {
        const x = live.exercises[i]; if (!x) return;
        const last = x.sets[x.sets.length - 1] || {};
        x.sets.push({ reps: '', weight: last.weight == null ? '' : last.weight, rpe: '', done: false });
        persistLive(); patchOr([i]); return;
      }
      case 'skip-rest': stopRest(); if (live && isOpen()) patchOr([]); else render(); return;
      // ── coach-5 (2026-11-30) ──
      case 'gym-pick': {
        const s = settings(); if (!s.program) return;
        saveProgram(Pg().choose(s.program, { profile: String(t.dataset.val || '') }, PO()));
        const g = settings().program.profiles.find((x) => x.id === settings().program.profile);
        toast('Gym: ' + (g ? g.name : '')); refreshCard(); if (isOpen()) render(); return;
      }
      case 'gym-add': {
        const s = settings(), nm = String(gymName || '').replace(/\s+/g, ' ').trim();
        if (!s.program) return;
        if (!nm) { toast('Type a name for the gym first'); return; }
        if (s.program.profiles.length >= Pg().LIMITS.profiles) { toast('That is plenty of gyms - remove one first'); return; }
        if (s.program.profiles.some((g) => g.name.toLowerCase() === nm.toLowerCase())) { toast('You already have a gym called ' + nm); return; }
        // a new gym starts as a copy of the one in use; switch to it and turn off what it does not have
        let next = Pg().upsertProfile(s.program, { name: nm, equip: s.equip, plates: s.plates }, PO());
        const made = next.profiles.find((g) => g.name === nm);
        if (made) next = Pg().choose(next, { profile: made.id }, PO());
        saveProgram(next); gymName = '';
        toast('Added ' + nm + ' - set its equipment and plates below'); render(); return;
      }
      case 'gym-del': {
        const s = settings(), id = String(t.dataset.id || '');
        if (!s.program || s.program.profiles.length < 2) return;
        if (armed !== 'gym-del:' + id) { armed = 'gym-del:' + id; render(); return; }
        armed = ''; saveProgram(Pg().removeProfile(s.program, id, PO())); render(); return;
      }
      case 'day-new': planOpen('day'); return;
      case 'day-edit': planOpen('day', String(t.dataset.id || '')); return;
      case 'rot-new': planOpen('rot'); return;
      case 'rot-edit': planOpen('rot', String(t.dataset.id || '')); return;
      case 'day-del': case 'rot-del': {
        const s = settings(), id = String(t.dataset.id || '');
        if (!s.program) return;
        if (armed !== a + ':' + id) { armed = a + ':' + id; render(); return; }
        armed = '';
        // a removed day stays known (hidden), so the workouts logged on it keep their name; rotations that used it drop it
        saveProgram(a === 'day-del' ? Pg().removeDay(s.program, id, PO()) : Pg().removeRotation(s.program, id, PO()));
        render(); return;
      }
      case 'plan-cancel': planEdit = null; planErr = ''; render(); focusFirst(); return;
      case 'plan-save': if (planEdit && Pg()) planSave(); return;
      case 'slot-add': if (planEdit && planEdit.slots) { planEdit.slots.push({ pattern: 'biceps', lift: '', reps: [8, 12], sets: 3, anchor: false }); render(); } return;
      case 'slot-del': if (planEdit && planEdit.slots && planEdit.slots[i]) { planEdit.slots.splice(i, 1); render(); } return;
      case 'slot-anchor': if (planEdit && planEdit.slots && planEdit.slots[i]) { planEdit.slots[i].anchor = !planEdit.slots[i].anchor; render(); } return;
      case 'slot-up': case 'slot-down': case 'rd-up': case 'rd-down': {
        const list = planEdit && (a.startsWith('slot') ? planEdit.slots : planEdit.days), k = i + (a.endsWith('up') ? -1 : 1);
        if (!list || !(i in list) || !(k in list)) return;
        const tmp = list[i]; list[i] = list[k]; list[k] = tmp; render(); return;
      }
      case 'rd-del': if (planEdit && planEdit.days && i in planEdit.days) { planEdit.days.splice(i, 1); render(); } return;
      // ── coach-4 (2026-11-30) ──
      case 'deload-start': {
        if (!F()) return;
        const s = settings(); s.deloadWeeks = F().startDeload(s.deloadWeeks, today()); saveSettings(s);
        toast('Lighter week started: 7 days, then back to normal on its own'); refreshCard(); return;
      }
      case 'deload-snooze': { const s = settings(); s.fatigueSnooze = today(); saveSettings(s); refreshCard(); return; }
      case 'deload-end': {
        if (!F()) return;
        if (armed !== 'deload-end') { armed = 'deload-end'; refreshCard(); const b = document.querySelector('[data-coach-action="deload-end"]'); if (b) b.focus(); return; }
        armed = '';
        const s = settings(); s.deloadWeeks = F().endDeload(s.deloadWeeks, today()); saveSettings(s);
        toast('Lighter week ended. The next workout is built at full weight.'); refreshCard(); return;
      }
      case 'deload-live-undo': {
        if (!live || !live.deloadWeek || !F()) return;
        // undoDeload puts each untouched lift back as it was before the week lowered it (that is before the check-in too); a lift with
        // logged sets stays as it is. The check-in is then applied again to the lifts it put back (applyReadiness skips started ones).
        live.exercises = F().undoDeload(live.exercises);
        live.deloadWeek = Object.assign({}, live.deloadWeek, { undone: true });
        applyReadyTo(live); persistLive(); render(); return;
      }
      case 'cardio-open': if (!K()) return; cardioView = true; cardioErr = ''; histView = false; progView = false; setView = false; setupStep = 0; summary = null; open(); return;
      case 'cardio-kind': {
        cardioDraft.kind = String(t.dataset.val || 'run'); cardioErr = '';
        const kd = K() && K().KINDS.find((x) => x.id === cardioDraft.kind);
        if (kd && !kd.dist) cardioDraft.dist = '';   // its distance box is hidden, so a leftover distance could never be cleared
        render(); return;
      }
      case 'cardio-unit': cardioDraft.unit = t.dataset.val === 'km' ? 'km' : 'mi'; render(); return;
      case 'cardio-save': if (K()) cardioSave(); return;
      case 'share': shareWorkout(String(t.dataset.id || '')); return;
      case 'imp-unit': impOpts.unit = t.dataset.val === 'kg' ? 'kg' : 'lb'; impPlanNow(); render(); return;
      case 'imp-order': impOpts.dateOrder = t.dataset.val === 'dmy' ? 'dmy' : 'mdy'; impPlanNow(); render(); return;
      case 'imp-yes': impOpts.names = Object.assign({}, impOpts.names, { [String(t.dataset.name || '')]: true }); impPlanNow(); render(); return;
      case 'imp-redo': { const k = t.dataset.val; if (k !== 'replaceImported' && k !== 'restoreDeleted') return; impOpts[k] = !impOpts[k]; impPlanNow(); render(); return; }
      case 'imp-apply': importApply(); return;
      case 'imp-cancel': impPlan = null; impText = ''; impName = ''; impOpts = {}; render(); return;
      case 'finish': finish(); return;
      case 'discard':
        if (armed !== 'discard') { armAndRefocus('discard'); return; }
        armed = ''; clearInterval(clkTimer); clk = null; clkSetup = null; holdAwake(false); live = null; persistLive(); stopRest(); resetLayout(); close(); toast('Workout discarded'); return;
      default:
    }
  }

  function onField(ev) {
    const el = ev.target;
    if (el && el.dataset && el.dataset.coachField === 'rt-name') {
      // Saved when the box is left, like a note: on every keystroke it rewrote the list and pushed the whole settings document.
      if (ev.type !== 'change') return;
      reloadLists();
      const r = routines.find((x) => x.id === el.dataset.id), nm = String(el.value || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (r && nm) { r.name = nm; if (!writeJson(ROUTINES, routines)) toastErr(SAVE_FAILED); else stamp(ROUTINES); }
      return;
    }
    if (el && el.dataset && el.dataset.coachField === 'exnote') {
      if (ev.type !== 'change' || !window.NBDExNotes) return;
      if (!writeJson(NOTES, window.NBDExNotes.set(readJson(NOTES, {}), el.dataset.ex, today(), el.value))) { toastErr(SAVE_FAILED); return; }
      if (typeof window.dsSettingsChanged === 'function') window.dsSettingsChanged(NOTES);
      return;
    }
    if (el && el.dataset && el.dataset.coachField === 'clk') { if (clkSetup && el.dataset.k in CLK_CHOICES) clkSetup[el.dataset.k] = Number(el.value); if (ev.type === 'change') patch([]); return; }
    if (el && el.dataset && el.dataset.coachField === 'rx') { if (rxEdit && ['rest', 'tempo', 'rpe', 'rir', 'note'].indexOf(el.dataset.k) > -1) rxEdit.d[el.dataset.k] = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'rx-set') {
      const st = rxEdit && rxEdit.d.sets[parseInt(el.dataset.s, 10)];
      if (st && ['kind', 'reps', 'weight', 'rest', 'hold'].indexOf(el.dataset.k) > -1) st[el.dataset.k] = String(el.value == null ? '' : el.value);
      return;
    }
    if (el && el.dataset && el.dataset.coachField === 'cx') { if (el.dataset.k in cxDraft) cxDraft[el.dataset.k] = el.value; return; }
    if (el && el.dataset && el.dataset.coachField === 'cxe') { if (cxEdit && ['name', 'pattern', 'equip', 'steps', 'link'].indexOf(el.dataset.k) > -1) cxEdit.d[el.dataset.k] = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'cx-photo') { if (ev.type === 'change') cxPhotoPick(el); return; }
    if (el && el.dataset && el.dataset.coachField === 'flow-own') { const o = flowOwn[el.dataset.b]; if (o && (el.dataset.k === 'name' || el.dataset.k === 'secs')) o[el.dataset.k] = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'flow-add') {
      if (ev.type !== 'change') return;
      const b = el.dataset.b, f = isFlowB(b) && live && live.flow && live.flow[b], m = FL() && FL().BY_ID[el.value];
      if (!f || !m || m.kind !== b || f.items.some((x) => x.id === m.id) || f.items.length >= FL().LIMITS.items) return;
      f.items.push(Object.assign(FL().normItem(m), { done: false }));
      persistLive(); patch([]); return;
    }
    // The Progress lift picker and the history's lift filter redraw once a choice is made.
    if (el && el.dataset && (el.dataset.coachField === 'prog-lift' || el.dataset.coachField === 'hist-lift')) {
      if (ev.type !== 'change') return;
      if (el.dataset.coachField === 'prog-lift') progLift = String(el.value || '');
      else { histF = Object.assign({}, histF, { exId: String(el.value || '') }); histLimit = HIST_PAGE; histId = null; }
      render(); return;
    }
    if (el && el.dataset && el.dataset.coachField === 'restore-file') { if (ev.type === 'change') restoreFile(el); return; }
    // coach-5: the editors' drafts (no redraw while typing; a picker redraws once chosen)
    if (el && el.dataset && el.dataset.coachField === 'gym-name') { gymName = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'plan') { if (planEdit) planEdit.name = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'rot-add') {
      if (ev.type !== 'change' || !planEdit || !planEdit.days || !el.value) return;
      planEdit.days.push(String(el.value)); render(); return;
    }
    if (el && el.dataset && el.dataset.coachField === 'plan-slot') {
      const sl = planEdit && planEdit.slots && planEdit.slots[+el.dataset.i];
      if (ev.type !== 'change' || !sl) return;
      const v = String(el.value || ''), k = el.dataset.k;
      if (k === 'what') {
        if (v.startsWith('l:') && C().BY_ID[v.slice(2)]) { sl.lift = v.slice(2); sl.pattern = C().BY_ID[sl.lift].pattern; }
        else if (v.startsWith('p:') && C().PATTERN_LABELS[v.slice(2)]) { sl.lift = ''; sl.pattern = v.slice(2); }
      } else if (k === 'reps') { const r = v.split('-').map(Number); if (r[0] > 0 && r[1] >= r[0]) sl.reps = r; }
      else if (k === 'sets') { const n = parseInt(v, 10); if (n >= 1 && n <= 10) sl.sets = n; }
      render(); return;
    }
    // coach-4: the cardio form types into its draft (no redraw, the caret stays); the import's pickers plan again once chosen
    if (el && el.dataset && el.dataset.coachField === 'cardio') { if (el.dataset.k in cardioDraft) cardioDraft[el.dataset.k] = String(el.value == null ? '' : el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'import-file') { if (ev.type === 'change') importFile(el); return; }
    if (el && el.dataset && (el.dataset.coachField === 'imp-name' || el.dataset.coachField === 'imp-col')) {
      if (ev.type !== 'change' || !impPlan || !I() || !impText) return;
      const v = String(el.value || '');
      if (el.dataset.coachField === 'imp-col') {
        const n = parseInt(v, 10);
        impOpts.columns = Object.assign({}, impPlan.columns || {}, impOpts.columns || {}, { [el.dataset.k]: n >= 0 ? n : -1 });
        Object.keys(impOpts.columns).forEach((c) => { if (!(impOpts.columns[c] >= 0)) delete impOpts.columns[c]; });
      } else {
        const name = String(el.dataset.name || ''), entry = (impPlan.names || []).find((x) => x.name === name) || {};
        const g = entry.guess || {};
        if (!v || (v === '__custom' && !(g.pattern && g.equip))) return;
        impOpts.names = Object.assign({}, impOpts.names, { [name]: v === '__skip' ? false : v === '__custom' ? { custom: { name, pattern: g.pattern, equip: g.equip } } : v });
      }
      impPlanNow(); render(); return;
    }
    if (el && el.dataset && el.dataset.coachField === 'wnote') { if (ev.type === 'change') saveWorkoutNote(String(el.dataset.id || ''), el.value); return; }
    if (el && el.dataset && el.dataset.coachField === 'ed-note') { if (editDraft) editDraft.notes = String(el.value == null ? '' : el.value); return; }
    // The edit screen types into its draft only (no redraw, so the caret stays); Save writes it.
    if (el && el.dataset && el.dataset.coachField === 'ed') {
      const x = editDraft && editDraft.exercises[+el.dataset.i], st = x && x.sets[+el.dataset.s];
      if (st && !st.warm && (el.dataset.k === 'weight' || el.dataset.k === 'reps' || el.dataset.k === 'rpe')) st[el.dataset.k] = String(el.value == null ? '' : el.value);
      return;
    }
    if (!el || !el.dataset || !el.dataset.coachField || !live) return;
    const st = live.exercises[+el.dataset.i] && live.exercises[+el.dataset.i].sets[+el.dataset.s];
    if (!st) return;
    st[el.dataset.coachField] = el.value;
    if (el.dataset.coachField === 'reps' && parseFloat(el.value) > 0) markFirstSet();
    persistLive();
  }

  // A weight or reps box holds a number that is replaced far more often than edited (the weight comes pre-filled from the target):
  // tapping into it selects the number, so typing overwrites it instead of tap, clear, retype on every set.
  function onFocusIn(ev) {
    const el = ev.target, f = el && el.dataset && el.dataset.coachField;
    if ((f !== 'weight' && f !== 'reps') || typeof el.select !== 'function') return;
    try { el.select(); } catch (_) { return; }
    // iOS Safari drops a selection made while the tap is still landing: set it again once it has.
    setTimeout(() => { try { if (document.activeElement === el) el.setSelectionRange(0, String(el.value || '').length); } catch (_) { /* the first select() stands */ } }, 0);
  }

  document.addEventListener('click', onClick);
  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && rest && restLeft() > 0) { wakeLock = null; holdAwake(true); } });
  document.addEventListener('keydown', onKey);
  document.addEventListener('input', onField);
  document.addEventListener('change', onField);
  // A layout switch re-draws an open workout so the Log Book row appears or goes away at once.
  if (typeof window.addEventListener === 'function') window.addEventListener('nbd-layout', () => { if (live && overlay().innerHTML) render(); });

  function boot() {
    if (!C()) return;
    restoreRest();
    dropDead();
    if (hookFitness() && typeof window.renderPage === 'function') {
      try { if (document.getElementById('fit-pb')) window.renderPage(); } catch (_) {}
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') catchUp(); });
  // Daily Success opens on the Dashboard, where no day page is drawn: an answered floor is applied from there too (it is set by date).
  if (typeof window.addEventListener === 'function') window.addEventListener('load', () => setTimeout(catchUp, 0));

  // refresh() is what ds-firebase-sync.js calls after it merges the cloud's workouts: the card, then any workout that came in for the day on screen.
  // A workout deleted here that the merge brought back from the cloud copy is taken out again first.
  window.NBDCoachUI = { refresh: () => { dropDead(); refreshCard(); catchUp(); }, open: openOrStart, close, start, preview, answerFloor, go, _render: render, _logPending: logPending, _applyFloorAnswers: applyFloorAnswers };
})();
