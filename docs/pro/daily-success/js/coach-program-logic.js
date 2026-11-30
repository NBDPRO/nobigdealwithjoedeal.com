/**
 * coach-program-logic.js - Joe's own rotations, split days and gym profiles (Workout Coach).
 *
 * Today the coach has three fixed rotations, six fixed days, one equipment list and one plate set. This is the model that lets
 * him add his own next to them:
 *   - a DAY is a name and a list of slots. A slot is a movement (the coach keeps picking the lift done least recently, as now)
 *     or one fixed lift of his choosing, with a rep range, a set count and whether the coach holds it for a few sessions (anchor);
 *   - a ROTATION is any number of days in his own order (a day may appear more than once);
 *   - a GYM PROFILE is a name, the equipment that gym has and its bar and plates. Switching gym switches all three at once.
 * The three built-in rotations and six built-in days are not copied anywhere: they are READ from NBDCoach.SPLITS / ROTATIONS and
 * expressed in this same shape (builtin: true), so they stay the default and can never drift from the coach.
 *
 * Pure: no DOM, no storage, no network. Nothing here mutates what it is given, the coach included. The coach comes in as o.coach
 * (tests) or window.NBDCoach, so load this AFTER workout-coach-logic.js. No page loads this file yet.
 *
 * WHAT IS STORED - one new key inside the coach settings object (nbd_ds_coach, which already syncs). Every key that is there
 * today (rotation, freshness, equip, avoid, plates, warmups, restAlert, noteSeen, workoutsPerWeek, anything newer) is kept as it is:
 *   settings.program = {
 *     v: 1,
 *     days:      [{ id:'day_arms', name:'Arms', hidden?:true,
 *                   slots:[{ pattern:'biceps' | ['squat','hinge'], reps:[lo,hi], sets:3, anchor:false, lift?:'bb_curl' }] }],   his own days only
 *     rotations: [{ id:'rot_my_week', name:'My week', days:['push','pull','legs','day_arms'] }],                                his own only
 *     rotation:  'ppl' | 'ul' | 'full' | 'rot_...',        the one in use
 *     profiles:  [{ id:'gym_main', name:'My gym', equip:['barbell',...], plates:{ bar:45, plates:[45,35,...] } }],
 *     profile:   'gym_main' }                              the one in use
 *   Ids of his own things always start day_ / rot_ / gym_, so nothing stored can ever replace a built-in. A session's `split` is
 *   the day id, as today ('push', or 'day_arms').
 *   A deleted day is kept as hidden:true (out of every picker and rotation) so the workouts already logged on it keep their name.
 *   HIS OWN LIFTS IN A SLOT: a slot may be fixed to one of his own lifts (lift:'my_...', from nbd_ds_coach_custom). Call
 *   NBDCoach.setCustomExercises(customList) BEFORE migrate() / normProgram() / any upsert, so the coach knows them. If that order is
 *   ever missed nothing is lost: an unknown my_ id stays on the slot with the movement it was stored with, the slot is filled by
 *   that movement meanwhile (buildDay counts it in swapped, dayCheck lists it in swapped with liftOk false), and it is his lift
 *   again as soon as the lift is registered. An unknown id that is NOT my_ (a built-in that left the library) is dropped as before.
 *
 * API (window.NBDCoachProgram / module.exports). o always takes { coach }.
 *   LIMITS                               { days:20, hiddenDays:40, slots:12, rotations:12, rotationDays:14, profiles:8, name:30, sets:10, reps:100, patterns:3 }
 *   ROTATION_NAMES                       { ppl:'Push / Pull / Legs', ul:'Upper / Lower', full:'Full Body' }   the settings panel's wording
 *   builtinDays(o)                       -> [{ id, name, builtin:true, slots:[...exact copies of NBDCoach.SPLITS[id].slots] }]
 *   builtinRotations(o)                  -> [{ id, name, builtin:true, days:[...] }]
 *   normProgram(raw, o)                  -> the stored shape above, cleaned: junk dropped, ids namespaced, limits kept. Never throws.
 *   validate(raw, o)                     -> { ok, problems:[string], program }   the same cleaning, saying in plain words what it changed
 *   migrate(settings, o)                 -> settings + program. LOSSLESS and idempotent: no existing key is touched; today's equipment
 *                                           and plates become the one profile "My gym"; today's rotation stays the one in use.
 *   legacyView(settings, o)              -> { rotation, equip, plates }   what today's code should read (the profile in use)
 *   withProgram(settings, program, o)    -> settings to store: program cleaned, and rotation / equip / plates kept in step with it so
 *                                           a device still on the old code keeps working
 *   model(program, o)                    -> { days:[built-in..., his own (not hidden)...], rotations:[...], rotation:{ id, name, days },
 *                                             profiles:[...], profile:{ id, name, equip, plates } }
 *   dayById(program, id, o)              -> a day (built-in, his own or hidden) | null
 *   dayName(program, id, o)              -> 'Push' / 'Arms' / the id itself when unknown
 *   nextDay(sessions, program, o)        -> day id: the day after the last finished one in the rotation in use. Same answer as
 *                                           NBDCoach.nextSplit for the built-ins; when a day appears twice it reads further back.
 *   profileOpts(program, o)              -> { equip, plates }   pass straight into the coach's own functions
 *   dayCheck(day, o)                     o: { equip, avoid }  -> { ok, slots:[{ index, options, lift, liftOk }], empty:[index], swapped:[index] }
 *                                           what this gym can fill: options = lifts available for the slot, liftOk = his fixed lift is one,
 *                                           empty = slots left over when every slot must get a DIFFERENT lift, swapped = fixed lifts it cannot do.
 *                                           It answers "can this gym fill the day at all". The coach fills slots in order, so on a given
 *                                           day a two-way slot placed ahead of a scarce one can still leave that one out, as it does today.
 *   buildDay(day, sessions, o)           o: as NBDCoach.buildSession (today, equip, avoid, warmups, plates, freshness, seed, reroll, bias)
 *                                        -> { split, label, date, exercises, swapped? }   identical to buildSession for a built-in day; a
 *                                           fixed lift is used when the gym and the avoid list allow it, else the slot falls back to
 *                                           its movement and swapped counts it
 *   swapOptionsFor(day, slotIdx, currentIds, sessions, o) -> other lifts for the slot, least recent first (NBDCoach.swapOptions for any day)
 *   coachTables(program, o)              -> { SPLITS:{ day_x:{ label, slots } }, ROTATIONS:{ rot_x:[...] } }   his own days and rotations in
 *                                           the coach's table shape (hidden days included, for history names)
 *   upsertDay(program, day, o)  removeDay(program, id, o)            add or change by id (no id = new) / hide
 *   upsertRotation(program, rotation, o)  removeRotation(program, id, o)
 *   upsertProfile(program, gym, o)  removeProfile(program, id, o)        the last gym cannot be removed
 *   choose(program, { rotation?, profile? }, o)                          put one in use; an id that does not exist changes nothing
 *                                        -> each returns a new cleaned program
 *
 * Example (what the wiring batch does)
 *   const P = NBDCoachProgram, C = NBDCoach;
 *   C.setCustomExercises(readJson('nbd_ds_coach_custom', []));             // FIRST: his own lifts, so slots fixed to them are understood
 *   let s = P.migrate(readJson('nbd_ds_coach', {}));                       // once per load; store it back when it changed
 *   const t = P.coachTables(s.program);                                    // register his days so labels, Repeat last, routines work:
 *   Object.keys(C.SPLITS).forEach((k) => { if (/^day_/.test(k)) delete C.SPLITS[k]; }); Object.assign(C.SPLITS, t.SPLITS);
 *   Object.keys(C.ROTATIONS).forEach((k) => { if (/^rot_/.test(k)) delete C.ROTATIONS[k]; }); Object.assign(C.ROTATIONS, t.ROTATIONS);
 *   const gym = P.profileOpts(s.program);
 *   const day = P.dayById(s.program, P.nextDay(sessions(), s.program));
 *   const live = P.buildDay(day, sessions(), { today: today(), equip: gym.equip, plates: gym.plates, avoid: s.avoid, warmups: s.warmups,
 *                                              freshness: s.freshness, seed });
 *   // switching gym: saveSettings(P.withProgram(s, P.choose(s.program, { profile: 'gym_home' })));
 */
(function (root) {
  'use strict';

  const LIMITS = { days: 20, hiddenDays: 40, slots: 12, rotations: 12, rotationDays: 14, profiles: 8, name: 30, sets: 10, reps: 100, patterns: 3 };
  const ROTATION_NAMES = { ppl: 'Push / Pull / Legs', ul: 'Upper / Lower', full: 'Full Body' };       // the settings panel's own wording
  const DEFAULT_ROTATION = 'ppl';
  const DEFAULT_PROFILE = { id: 'gym_main', name: 'My gym' };

  const coachOf = (o) => (o && o.coach) || (root && root.NBDCoach) || null;
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const clean = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);
  const slug = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  const uniq = (list) => list.filter((v, i) => list.indexOf(v) === i);
  const isOwnDay = (id) => /^day_[a-z0-9_]+$/.test(String(id));
  const isOwnRot = (id) => /^rot_[a-z0-9_]+$/.test(String(id));
  const copySlot = (sl) => Object.assign({}, sl, { pattern: Array.isArray(sl.pattern) ? sl.pattern.slice() : sl.pattern, reps: sl.reps.slice() });

  // ── the built-ins, read from the coach ─────────────────────────────────
  function builtinDays(o) {
    const C = coachOf(o);
    if (!C) return [];
    return Object.keys(C.SPLITS).filter((k) => !isOwnDay(k)).map((k) => ({ id: k, name: C.SPLITS[k].label, builtin: true, slots: C.SPLITS[k].slots.map(copySlot) }));
  }
  function builtinRotations(o) {
    const C = coachOf(o);
    if (!C) return [];
    return Object.keys(C.ROTATIONS).filter((k) => !isOwnRot(k)).map((k) => ({ id: k, name: ROTATION_NAMES[k] || C.ROTATIONS[k].map((d) => (C.SPLITS[d] || {}).label || d).join(' / '), builtin: true, days: C.ROTATIONS[k].slice() }));
  }

  // ── cleaning what is stored ────────────────────────────────────────────
  // An id keeps its own value when it is already in the right namespace, else it is made from the name. Never a built-in's.
  function ownId(prefix, raw, name, taken) {
    let id = String(raw == null ? '' : raw).replace(/[^a-z0-9_]/g, '');
    if (id.indexOf(prefix) !== 0 || id.length <= prefix.length) id = prefix + (slug(name) || 'x');
    let out = id, k = 2;
    while (taken[out]) out = id + '_' + (k++);
    taken[out] = true;
    return out;
  }
  function normSlot(sl, C, say, where) {
    if (!isObj(sl)) return null;
    const lift = typeof sl.lift === 'string' && C.BY_ID[sl.lift] ? sl.lift : null;
    // One of his own lifts (my_...) that the coach does not know right now is KEPT on the slot: it may only be that his lifts were
    // not registered yet (NBDCoach.setCustomExercises), and dropping it here would be made permanent by the next save.
    const parked = !lift && typeof sl.lift === 'string' && /^my_[a-z0-9_]{1,60}$/.test(sl.lift) ? sl.lift : null;
    if (sl.lift && !lift) say(where + ': the lift "' + clean(sl.lift) + '" is not in the library ' + (parked ? 'right now, so the slot goes by its movement until it is.' : 'any more, so the slot goes by its movement.'));
    let pats = uniq([].concat(sl.pattern == null ? [] : sl.pattern).filter((p) => typeof p === 'string' && !!C.PATTERN_LABELS[p])).slice(0, LIMITS.patterns);
    if (lift) pats = [C.BY_ID[lift].pattern];              // a fixed lift fills its own movement; if the gym cannot do it, that movement is the fallback
    if (!pats.length) { say(where + ' has no movement or lift the coach knows, so it was left out.'); return null; }
    const r = Array.isArray(sl.reps) ? sl.reps.map((v) => Math.round(num(v))) : [];
    let lo = r[0], hi = r[1];
    if (!(lo >= 1 && lo <= LIMITS.reps) || !(hi >= 1)) { if (sl.reps != null) say(where + ': the rep range was not usable, so it is 8-12.'); lo = 8; hi = 12; }
    else if (hi < lo) { const t = lo; lo = hi; hi = t; }                 // 12-8 was meant as 8-12
    if (hi > LIMITS.reps) { say(where + ': the top of the rep range is capped at ' + LIMITS.reps + '.'); hi = LIMITS.reps; }
    const n = Math.round(num(sl.sets));
    if (n > LIMITS.sets) say(where + ': a slot plans at most ' + LIMITS.sets + ' sets (more can still be added while training).');
    const out = { pattern: pats.length === 1 ? pats[0] : pats, reps: [lo, hi], sets: n >= 1 ? Math.min(LIMITS.sets, n) : 3, anchor: !!sl.anchor };
    if (lift || parked) out.lift = lift || parked;
    return out;
  }
  function normDays(list, C, say) {
    const out = [], taken = {}, names = {};
    Object.keys(C.SPLITS).filter((k) => !isOwnDay(k)).forEach((k) => { names[String(C.SPLITS[k].label).toLowerCase()] = true; });
    (Array.isArray(list) ? list : []).forEach((d, i) => {
      if (!isObj(d)) return;
      const name = clean(d.name);
      if (!name) { say('Day ' + (i + 1) + ' has no name, so it was left out.'); return; }
      const hidden = d.hidden === true;
      if (!hidden && names[name.toLowerCase()]) { say('There is already a day called "' + name + '", so the second one was left out.'); return; }
      const slots = (Array.isArray(d.slots) ? d.slots : []).map((sl, k) => normSlot(sl, C, say, '"' + name + '" slot ' + (k + 1))).filter(Boolean).slice(0, LIMITS.slots);
      if (!slots.length) { say('"' + name + '" has no usable slots, so it was left out.'); return; }
      if (!hidden) names[name.toLowerCase()] = true;
      const day = { id: ownId('day_', d.id, name, taken), name, slots };
      if (hidden) day.hidden = true;
      out.push(day);
    });
    const shown = out.filter((d) => !d.hidden), gone = out.filter((d) => d.hidden);
    if (shown.length > LIMITS.days) say('Only ' + LIMITS.days + ' of your own days are kept.');
    const keep = shown.slice(0, LIMITS.days).concat(gone.slice(-LIMITS.hiddenDays));
    return out.filter((d) => keep.indexOf(d) > -1);
  }
  function normRotations(list, dayIds, C, say) {
    const out = [], taken = {}, names = {};
    builtinRotations({ coach: C }).forEach((r) => { names[r.name.toLowerCase()] = true; });
    (Array.isArray(list) ? list : []).forEach((r, i) => {
      if (!isObj(r)) return;
      const name = clean(r.name);
      if (!name) { say('Rotation ' + (i + 1) + ' has no name, so it was left out.'); return; }
      if (names[name.toLowerCase()]) { say('There is already a rotation called "' + name + '", so the second one was left out.'); return; }
      const asked = Array.isArray(r.days) ? r.days.map(String) : [];
      const days = asked.filter((d) => dayIds.indexOf(d) > -1);
      if (days.length < asked.length) say('"' + name + '" named a day that no longer exists; that day was taken out of it.');
      if (!days.length) { say('"' + name + '" has no days, so it was left out.'); return; }
      if (days.length > LIMITS.rotationDays) say('"' + name + '" is longer than ' + LIMITS.rotationDays + ' days; the rest was cut.');
      names[name.toLowerCase()] = true;
      out.push({ id: ownId('rot_', r.id, name, taken), name, days: days.slice(0, LIMITS.rotationDays) });
    });
    if (out.length > LIMITS.rotations) say('Only ' + LIMITS.rotations + ' of your own rotations are kept.');
    return out.slice(0, LIMITS.rotations);
  }
  function normProfiles(list, C, say) {
    const out = [], taken = {}, names = {};
    (Array.isArray(list) ? list : []).forEach((g, i) => {
      if (!isObj(g)) return;
      const name = clean(g.name);
      if (!name) { say('Gym ' + (i + 1) + ' has no name, so it was left out.'); return; }
      if (names[name.toLowerCase()]) { say('There is already a gym called "' + name + '", so the second one was left out.'); return; }
      let equip = uniq((Array.isArray(g.equip) ? g.equip : []).filter((e) => C.EQUIP.indexOf(e) > -1));
      if (!equip.length) { if (Array.isArray(g.equip) && g.equip.length) say('"' + name + '" listed no equipment the coach knows, so it has everything.'); equip = C.EQUIP.slice(); }
      names[name.toLowerCase()] = true;
      out.push({ id: ownId('gym_', g.id, name, taken), name, equip, plates: C.normPlates(g.plates) });
    });
    if (out.length > LIMITS.profiles) say('Only ' + LIMITS.profiles + ' gyms are kept.');
    return out.slice(0, LIMITS.profiles);
  }
  function cleanProgram(raw, C, say) {
    const p = isObj(raw) ? raw : {};
    const days = normDays(p.days, C, say);
    const dayIds = Object.keys(C.SPLITS).filter((k) => !isOwnDay(k)).concat(days.filter((d) => !d.hidden).map((d) => d.id));
    const rotations = normRotations(p.rotations, dayIds, C, say);
    const rotIds = Object.keys(C.ROTATIONS).filter((k) => !isOwnRot(k)).concat(rotations.map((r) => r.id));
    let rotation = rotIds.indexOf(p.rotation) > -1 ? p.rotation : null;
    if (!rotation) { if (p.rotation != null && p.rotation !== '') say('The rotation in use no longer exists, so it is back to ' + (ROTATION_NAMES[DEFAULT_ROTATION] || DEFAULT_ROTATION) + '.'); rotation = rotIds.indexOf(DEFAULT_ROTATION) > -1 ? DEFAULT_ROTATION : rotIds[0]; }
    let profiles = normProfiles(p.profiles, C, say);
    if (!profiles.length) profiles = [{ id: DEFAULT_PROFILE.id, name: DEFAULT_PROFILE.name, equip: C.EQUIP.slice(), plates: C.normPlates(null) }];
    let profile = profiles.some((g) => g.id === p.profile) ? p.profile : null;
    if (!profile) { if (p.profile != null && p.profile !== '' && Array.isArray(p.profiles) && p.profiles.length) say('The gym in use no longer exists, so it is back to "' + profiles[0].name + '".'); profile = profiles[0].id; }
    return { v: 1, days, rotations, rotation, profiles, profile };
  }
  const EMPTY = { v: 1, days: [], rotations: [], rotation: DEFAULT_ROTATION, profiles: [], profile: '' };
  function normProgram(raw, o) { const C = coachOf(o); return C ? cleanProgram(raw, C, () => {}) : JSON.parse(JSON.stringify(EMPTY)); }
  function validate(raw, o) {
    const C = coachOf(o), problems = [];
    if (!C) return { ok: false, problems: ['The workout coach is not loaded.'], program: JSON.parse(JSON.stringify(EMPTY)) };
    const program = cleanProgram(raw, C, (m) => { if (problems.indexOf(m) === -1) problems.push(m); });
    return { ok: problems.length === 0, problems, program };
  }

  // ── today's settings -> the new model, and back ────────────────────────
  function migrate(settings, o) {
    const C = coachOf(o);
    const s = isObj(settings) ? settings : {};
    if (!C) return Object.assign({}, s);
    if (isObj(s.program) && s.program.v === 1) return Object.assign({}, s, { program: cleanProgram(s.program, C, () => {}) });
    const program = cleanProgram({
      rotation: s.rotation,                                   // cleanProgram keeps it only when it is a real rotation
      profiles: [{ id: DEFAULT_PROFILE.id, name: DEFAULT_PROFILE.name, equip: s.equip, plates: s.plates }], profile: DEFAULT_PROFILE.id,
    }, C, () => {});
    return Object.assign({}, s, { program });
  }
  function legacyView(settings, o) {
    const C = coachOf(o);
    if (!C) return null;
    const s = migrate(settings, o), p = s.program;
    const gym = p.profiles.find((g) => g.id === p.profile);
    // An old device only knows the built-in rotations: while one of his own is in use it keeps the built-in it had.
    const rotation = !isOwnRot(p.rotation) ? p.rotation : (C.ROTATIONS[s.rotation] && !isOwnRot(s.rotation) ? s.rotation : DEFAULT_ROTATION);
    return { rotation, equip: gym.equip.slice(), plates: { bar: gym.plates.bar, plates: gym.plates.plates.slice() } };
  }
  function withProgram(settings, program, o) {
    const C = coachOf(o);
    const s = isObj(settings) ? settings : {};
    if (!C) return Object.assign({}, s);
    const next = Object.assign({}, s, { program: cleanProgram(program, C, () => {}) });
    return Object.assign(next, legacyView(next, o));
  }

  // ── reading the model ──────────────────────────────────────────────────
  function model(program, o) {
    const C = coachOf(o);
    if (!C) return { days: [], rotations: [], rotation: null, profiles: [], profile: null };
    const p = cleanProgram(program, C, () => {});
    const days = builtinDays(o).concat(p.days.filter((d) => !d.hidden).map((d) => ({ id: d.id, name: d.name, slots: d.slots.map(copySlot) })));
    const rotations = builtinRotations(o).concat(p.rotations.map((r) => ({ id: r.id, name: r.name, days: r.days.slice() })));
    return { days, rotations, rotation: rotations.find((r) => r.id === p.rotation) || rotations[0], profiles: p.profiles, profile: p.profiles.find((g) => g.id === p.profile) };
  }
  function dayById(program, id, o) {
    const C = coachOf(o);
    if (!C || id == null) return null;
    const k = String(id);
    if (!isOwnDay(k)) return builtinDays(o).find((d) => d.id === k) || null;
    const d = cleanProgram(program, C, () => {}).days.find((x) => x.id === k);
    return d ? Object.assign({}, d, { slots: d.slots.map(copySlot) }) : null;
  }
  function dayName(program, id, o) { const d = dayById(program, id, o); return d ? d.name : String(id == null ? '' : id); }
  function profileOpts(program, o) {
    const m = model(program, o);
    return m.profile ? { equip: m.profile.equip.slice(), plates: { bar: m.profile.plates.bar, plates: m.profile.plates.plates.slice() } } : { equip: [], plates: null };
  }

  /** The day after the last finished one in the rotation in use. */
  function nextDay(sessions, program, o) {
    const m = model(program, o);
    const rot = m.rotation ? m.rotation.days : [];
    if (!rot.length) return null;
    // newest first, by the coach's own order: the day, then the finish time
    const fin = (sessions || []).filter((s) => s && !s.deleted && s.finishedAt).slice()
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (num(b.finishedAt) - num(a.finishedAt))));
    const seq = fin.map((s) => s.split).filter((k) => rot.indexOf(k) > -1);
    if (!seq.length) return rot[0];
    // Which place in the rotation is he at? With a day that appears twice, the place whose run-up matches his most recent days.
    let best = -1, bestLen = 0;
    for (let i = 0; i < rot.length; i++) {
      if (rot[i] !== seq[0]) continue;
      let len = 1;
      while (len < seq.length && len < rot.length && rot[(((i - len) % rot.length) + rot.length) % rot.length] === seq[len]) len++;
      if (len > bestLen) { bestLen = len; best = i; }
    }
    return rot[(best + 1) % rot.length];
  }

  // ── what a gym can do, and building a day in it ────────────────────────
  const canDo = (C, lift, o, exclude) => C.candidatesFor({ pattern: lift.pattern }, { equip: o.equip, avoid: o.avoid, exclude: exclude || [] }).some((c) => c.id === lift.id);

  function dayCheck(day, o) {
    const C = coachOf(o), opt = o || {};
    if (!C || !day || !Array.isArray(day.slots)) return { ok: false, slots: [], empty: [], swapped: [] };
    const held = {};                                        // his fixed lifts, each used once
    const slots = day.slots.map((slot, index) => {
      const fixed = slot.lift ? C.BY_ID[slot.lift] : null;
      const liftOk = fixed ? canDo(C, fixed, opt) && !held[fixed.id] : (slot.lift ? false : null);
      if (liftOk) held[fixed.id] = true;
      return { index, options: C.candidatesFor(slot, { equip: opt.equip, avoid: opt.avoid }).length, lift: slot.lift || null, liftOk };
    });
    // The other slots each need a lift of their own (the coach never uses one twice in a day): fill as many as can be filled at
    // once. Two biceps slots and one biceps lift in this gym is one slot short, though each slot alone has an option.
    const cands = day.slots.map((slot, i) => (slots[i].liftOk ? [] : C.candidatesFor(slot, { equip: opt.equip, avoid: opt.avoid }).map((c) => c.id).filter((id) => !held[id])));
    const owner = {};
    const fill = (i, seen) => cands[i].some((id) => { if (seen[id]) return false; seen[id] = true; if (owner[id] == null || fill(owner[id], seen)) { owner[id] = i; return true; } return false; });
    const empty = slots.filter((s, i) => !(s.liftOk || fill(i, {}))).map((s) => s.index);
    return { ok: empty.length === 0, slots, empty, swapped: slots.filter((s) => s.lift && !s.liftOk).map((s) => s.index) };
  }

  function buildDay(day, sessions, o) {
    const C = coachOf(o);
    if (!C || !day || !Array.isArray(day.slots)) return null;
    const opt = Object.assign({ freshness: 'mixed' }, o || {});
    const rng = C.rngFrom(opt.seed || 1);
    const used = [], exercises = [];
    let swapped = 0;
    // His fixed lifts are spoken for: a movement slot earlier in the day must not take one of them.
    const reserved = [];
    day.slots.forEach((slot) => { const f = slot.lift ? C.BY_ID[slot.lift] : null; if (f && reserved.indexOf(f.id) === -1 && canDo(C, f, opt, opt.exclude || [])) reserved.push(f.id); });
    day.slots.forEach((slot, i) => {
      let pick = null;
      if (slot.lift) {
        if (reserved.indexOf(slot.lift) > -1 && used.indexOf(slot.lift) === -1) pick = C.BY_ID[slot.lift];   // his own pick, when this gym and the avoid list allow it
        else swapped++;
      }
      if (!pick) pick = C.pickForSlot(slot, i, day.id, sessions, Object.assign({}, opt, { rng, exclude: used.concat(opt.exclude || [], reserved) }));
      if (!pick) return;
      used.push(pick.id);
      const target = C.targetFor(pick.id, slot.reps, sessions, { plates: opt.plates });
      exercises.push({ exId: pick.id, name: pick.name, slot: i, repRange: slot.reps.slice(), target, sets: C.setsFor(slot, pick.id, target, slot.sets, opt) });
    });
    const out = { split: day.id, label: day.name, date: opt.today, exercises };
    if (swapped) out.swapped = swapped;
    return out;
  }

  function swapOptionsFor(day, slotIdx, currentIds, sessions, o) {
    const C = coachOf(o), opt = o || {};
    const slot = C && day && Array.isArray(day.slots) ? day.slots[slotIdx] : null;
    if (!slot) return [];
    return C.candidatesFor(slot, Object.assign({}, opt, { exclude: currentIds || [] }))
      .map((c) => ({ c, age: C.daysSince(c.id, sessions, opt.today) }))
      .sort((a, b) => b.age - a.age || a.c.name.localeCompare(b.c.name))
      .slice(0, opt.limit || 5)
      .map((x) => x.c);
  }

  function coachTables(program, o) {
    const C = coachOf(o), out = { SPLITS: {}, ROTATIONS: {} };
    if (!C) return out;
    const p = cleanProgram(program, C, () => {});
    p.days.forEach((d) => { out.SPLITS[d.id] = { label: d.name, slots: d.slots.map(copySlot) }; });
    p.rotations.forEach((r) => { out.ROTATIONS[r.id] = r.days.slice(); });
    return out;
  }

  // ── small edits (each returns a new, cleaned program) ──────────────────
  const base = (program, o) => { const C = coachOf(o); return C ? cleanProgram(program, C, () => {}) : JSON.parse(JSON.stringify(EMPTY)); };
  function upsert(list, item) { const i = item && item.id != null ? list.findIndex((x) => x.id === item.id) : -1; return i > -1 ? list.map((x, k) => (k === i ? item : x)) : list.concat([item]); }
  function upsertDay(program, day, o) { const p = base(program, o); return normProgram(Object.assign({}, p, { days: upsert(p.days, Object.assign({}, day, { hidden: false })) }), o); }
  function removeDay(program, id, o) { const p = base(program, o); return normProgram(Object.assign({}, p, { days: p.days.map((d) => (d.id === id ? Object.assign({}, d, { hidden: true }) : d)) }), o); }
  function upsertRotation(program, rot, o) { const p = base(program, o); return normProgram(Object.assign({}, p, { rotations: upsert(p.rotations, rot) }), o); }
  function removeRotation(program, id, o) { const p = base(program, o); return normProgram(Object.assign({}, p, { rotations: p.rotations.filter((r) => r.id !== id) }), o); }
  function upsertProfile(program, gym, o) { const p = base(program, o); return normProgram(Object.assign({}, p, { profiles: upsert(p.profiles, gym) }), o); }
  function removeProfile(program, id, o) { const p = base(program, o); return p.profiles.length <= 1 ? p : normProgram(Object.assign({}, p, { profiles: p.profiles.filter((g) => g.id !== id) }), o); }
  function choose(program, what, o) {
    const p = base(program, o), w = what || {};
    const m = model(p, o);
    return normProgram(Object.assign({}, p, {
      rotation: w.rotation != null && m.rotations.some((r) => r.id === w.rotation) ? w.rotation : p.rotation,
      profile: w.profile != null && p.profiles.some((g) => g.id === w.profile) ? w.profile : p.profile,
    }), o);
  }

  const api = { LIMITS, ROTATION_NAMES, builtinDays, builtinRotations, normProgram, validate, migrate, legacyView, withProgram, model, dayById, dayName, nextDay, profileOpts,
    dayCheck, buildDay, swapOptionsFor, coachTables, upsertDay, removeDay, upsertRotation, removeRotation, upsertProfile, removeProfile, choose };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDCoachProgram = api;
})(typeof window !== 'undefined' ? window : null);
