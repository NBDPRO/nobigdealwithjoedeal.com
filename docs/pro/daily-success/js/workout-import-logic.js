/**
 * workout-import-logic.js - bring workout history in from another app or a spreadsheet (Workout Coach).
 *
 * Reads a Strong export, a Hevy export, this app's own workouts CSV (export-logic.js) or any CSV with a column picker, and turns
 * it into the coach's own session shape so targets, PRs, history and the volume map can use it. Nothing is saved here: planImport()
 * is a DRY RUN that says exactly what would happen, applyImport() returns the merged list for the caller to store.
 *
 * Rules it keeps
 *   - A session Joe logged, edited or marked himself is NEVER overwritten or changed. A workout already in history (same id, or the
 *     same lifts and sets on the same day) is listed under duplicates and left alone, including one that was deleted earlier.
 *   - REDO (a file imported wrong: kg read as lb, a lift mapped to the wrong lift). Two switches, both off unless Joe asks:
 *       o.replaceImported: a workout in the file whose earlier IMPORTED copy has different sets replaces that copy, same id, but
 *         only while nobody has touched the copy since (its mt is still the import's; a logged, edited or marked workout never is);
 *       o.restoreDeleted: a workout he deleted comes back from the file (under a new id: a deletion never loses a sync merge).
 *     Without the switches such workouts are reported (why 'differs' with canReplace, why 'deleted' with canRestore) so the screen
 *     can offer the redo. The dry run never says "already in your history" for sets that are not.
 *   - A sheet with dates only (no start time, no workout name) gives every file the same id for a day. So for those the id alone
 *     does not make a duplicate: other lifts for a day already imported (one sheet per lift, or a sheet that gained rows) come in
 *     as a second workout holding just the sets that are not logged that day yet; the same lifts with different sets are 'differs'.
 *     So is a day whose shared lifts have other sets (kg read as lb) or whose sets sit under another lift (a corrected name): a redo
 *     then gives each earlier copy the file's version of its own lifts, so the day is never counted twice.
 *   - Ids are STABLE: made from the workout's own date, start time and name, never from its place in the file. Importing the same
 *     file twice adds nothing; a newer export of the same app adds only the new workouts.
 *   - A lift name is only matched to a coach lift when it is the same lift (exact name, a known spelling, or the owner's choice).
 *     Anything else is listed under `unknown` and blocks the import until Joe decides: map it, make it one of his own lifts, or
 *     leave it out. A BEST GUESS (how 'guess' / 'fuzzy', confirm:true: a bare "Bench Press", his shorthand, a near spelling) blocks
 *     it too, listed under `needsConfirm`, until he says yes (o.names[name] = true) or picks a lift (o.names[name] = 'lift_id'). Folding a different lift into a coach lift would corrupt its PRs and targets.
 *   - A set listed twice (two exports pasted together) counts once, where the file numbers its sets.
 *   - High-rep sets are kept as they are (never capped). Warm-ups stay warm-ups. Timed, distance and assisted (negative weight)
 *     rows are not sets the coach understands: they are skipped and counted, with the reason.
 *   - The coach works in lb. kg files are converted (x 2.2046, to 0.1 lb).
 *
 * Pure: no DOM, no storage, no network, no clock. The coach comes in as o.coach (tests) or window.NBDCoach.
 * Optional: o.history or window.NBDTrackerHistory (tracker-history-logic.js, the day-page importer). When it is there, its list of
 * Joe's own shorthand ("bench", "dl", "shoulder press") is used for bare names, as a guess to check, so both importers agree.
 * Load that script wherever the import screen lives (today only Daily Success loads it). No page loads this file yet.
 *
 * WHAT IT PRODUCES - the coach's session (workout-coach.js finish(), stored in nbd_ds_workouts / users/{uid}/ds_workouts):
 *   { id:'imp_s_20231022_1x8k2p' (+ '_<hash>' for a second date-only workout, '_r<hash>' for one brought back), date:'YYYY-MM-DD', split:'push', startedAt, finishedAt, mt,
 *     exercises:[{ exId, name, slot, repRange:[lo,hi], sets:[{ reps, weight (lb, '' = none), rpe ('' = none), done:true, warm?, kind? }] }],
 *     notes?:'workout note', imported:{ from:'strong'|'hevy'|'nbd'|'csv', name?:'Workout name in the file', mt?: the mt a redo gave it } }
 *   - split is the built-in day whose slots cover most of the workout's lifts (ties: the name in the file, then the rotation in use),
 *     slot is that day's matching slot, so "Repeat last", anchors and the recap keep working. No inLog / tick field: an imported
 *     workout is never copied into a day page's Exercise Log.
 *   - startedAt is 0 unless the file gives both a start and a length (the coach shows no minutes for an unknown length);
 *     finishedAt is the end, the start, or noon of that day, in that order. mt = finishedAt, so any later edit wins a merge.
 *
 * API (window.NBDWorkoutImport / module.exports)
 *   parseCsv(text)              -> { delimiter, headers:[string], rows:[{ line, cells:[string] }] }   quotes, "" escapes, BOM, CRLF/LF/CR,
 *                                  comma / semicolon / tab
 *   detectFormat(headers)       -> 'strong' | 'hevy' | 'nbd' | 'generic'
 *   LIMITS, REASONS             the size limits ({ chars, rows, reps:1000, lb:2500, note, exNote, hours:12, setCount:30 }) and the plain words for
 *                                  each skip code: no-name, no-date, future, not-a-set, not-done, no-reps, bad-number, assisted, repeat,
 *                                  unknown, left-out
 *   guessColumns(headers, format) -> { date, end, workout, exercise, set, setCount, setType, weight, unit, reps, rpe, notes, workoutNotes, warmup,
 *                                    duration, done, id, split }   column index or -1 each: the column picker's starting point.
 *                                    done / id / split are only ever offered for format 'nbd' (this app's own file).
 *                                    set = the set's number or letter in its lift (1, 2, W, D); setCount = a "Sets" column that says
 *                                    HOW MANY sets the row stands for (Date, Exercise, Sets, Reps, Weight): the row becomes that many
 *                                    sets (1-30; anything else is skipped as bad-number). If a "Sets" column in fact counts 1, 2, 3
 *                                    down the rows of each lift it is used as the set number instead; plan.setsColumn says which.
 *   parseWhen(text, order)      -> { date:'YYYY-MM-DD', time:'HH:MM:SS'|'', ms } | null   order 'mdy' (default) | 'dmy' for 3/4/2024
 *   guessDateOrder(cells)       -> 'dmy' | 'mdy' when a number over 12 settles it, else null
 *   matchName(name, o)          o: { coach, custom:[his own lifts], history }
 *                               -> { exId, liftName, confidence:0-1, how:'exact'|'alias'|'guess'|'fuzzy', confirm:boolean }
 *                                | { exId:null, how:'unknown', confidence:0, suggest:[{ exId, name }], guess:{ pattern, equip } }
 *   planImport(text, existingSessions, o)
 *        o: { today:'YYYY-MM-DD' (later rows are skipped), unit:'lb'|'kg' (when the file does not say), dateOrder:'mdy'|'dmy',
 *             format (force one), columns:{ date:'Header'|index, exercise, weight, reps, rpe, notes, ... } (the picker's answer),
 *             names:{ 'Name in file': 'coach_lift_id' | true (yes, the guess is right) | { custom:{ name?, pattern, equip } } | false (leave out) },
 *             custom:[...nbd_ds_coach_custom], rotation:'ppl', history: NBDTrackerHistory,
 *             replaceImported:true, restoreDeleted:true (the redo switches above; default off) }
 *     -> { ok, error, format, headers, sample, columns, unit:'lb'|'kg'|'mixed', unitAssumed, dateOrder, dateOrderAssumed,
 *          setsColumn: null | 'count' | 'order'   (how a "Sets" column was read; summary.fromCounts = sets that came from a count),
 *          names:[{ name, rows, exId, liftName, confidence, how, confirm, suggest, guess }],   how also 'chosen'|'custom'|'skip'|'unknown'
 *          unknown:[...the names entries still undecided],
 *          needsConfirm:[...the names entries matched by best guess that he has not said yes to; a confirmed one has confirmed:true],
 *          customLifts:[{ id, name, pattern, equip, compound }],   his own lifts this import would add (ids as NBDCoach.normCustom gives them)
 *          sessions:[...to add], replace:[...sessions that take the place of an untouched earlier import, same id, newer mt],
 *          restored:[ids in sessions that bring back a deleted workout],
 *          duplicates:[{ id, date, why:'imported'|'logged'|'deleted'|'differs', canRestore?, canReplace?, edited?,
 *                        missing?:[{ exId, name, sets }] }],   why 'differs': same workout, different sets; missing = what the file
 *                        has that history has not; canReplace = planning again with replaceImported would replace it
 *          skipped:[{ code, reason, rows, lines:[first line numbers] }],
 *          exerciseNotes:{ exId:{ 'YYYY-MM-DD':'text' } },   lift notes of the workouts being added, in the shape nbd_ds_coach_notes uses
 *                                                            (NBDExNotes.set). Only set one where that lift has no note for that day.
 *          summary:{ rows, sessions, sets, warmups, from, to, duplicates (all whys), differs, deleted, replaced, restored, topUps, skippedRows, unknownNames, needsConfirm, sameDay, customLifts, bytes },
 *          canApply }       canApply = something to add or replace, no undecided name and no best guess waiting for his yes
 *   applyImport(existingSessions, plan, o) -> { ok, reason, added, addedSessions, replaced, replacedSessions, sessions }
 *                                  sessions = the whole list, newest first. It checks every replacement again against the list it is given.
 *   summaryLines(plan)          -> [string]   the dry run in plain words. PLAIN TEXT: escape before using as HTML
 *
 * Example
 *   const I = NBDWorkoutImport, have = readJson('nbd_ds_workouts', []);
 *   let plan = I.planImport(fileText, have, { today: today(), custom: readJson('nbd_ds_coach_custom', []), rotation: settings().rotation });
 *   // show I.summaryLines(plan); for each plan.unknown ask: map / make my own lift / leave out; for each plan.needsConfirm ask
 *   // "is <name> your <liftName>?" (yes -> names[name] = true, or let him pick another lift); then plan again with o.names
 *   if (plan.canApply) {
 *     // 1. add plan.customLifts to nbd_ds_coach_custom and call NBDCoach.setCustomExercises(all) BEFORE saving sessions
 *     const r = I.applyImport(have, plan);
 *     // 2. store r.sessions under nbd_ds_workouts, push r.addedSessions AND r.replacedSessions with NBDDsCloud.pushWorkout
 *   }
 *   // redo: when plan.duplicates has canReplace / canRestore entries, offer "Replace what I imported before" / "Bring deleted
 *   // workouts back" and plan again with { replaceImported: true } / { restoreDeleted: true } (plus unit / names as corrected).
 */
(function (root) {
  'use strict';

  const coachOf = (o) => (o && o.coach) || (root && root.NBDCoach) || null;
  const shorthandOf = (o) => (o && o.history) || (root && root.NBDTrackerHistory) || null;
  const LIMITS = { chars: 12000000, rows: 100000, reps: 1000, lb: 2500, note: 500, exNote: 160, hours: 12, setCount: 30 };
  const KG = 2.2046226218;
  const FORMATS = ['strong', 'hevy', 'nbd', 'generic'];
  const CODE = { strong: 's', hevy: 'h', nbd: 'n', generic: 'c' };
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MON_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const REASONS = {
    'no-name': 'no exercise name',
    'no-date': 'no date that could be read',
    future: 'dated in the future',
    'not-a-set': 'rest timer or note rows',
    'not-done': 'sets that were not ticked',
    'no-reps': 'no reps (timed, distance and cardio work is not imported)',
    'bad-number': 'a weight or rep count that is not a usable number',
    assisted: 'assisted work (a negative weight)',
    repeat: 'the same set listed twice (same lift, set number, weight and reps)',
    unknown: 'exercise names waiting for your decision',
    'left-out': 'lifts you chose to leave out',
  };

  // ── CSV ────────────────────────────────────────────────────────────────
  function parseCsv(text) {
    const s = String(text == null ? '' : text);
    const first = (s.match(/^[^\r\n]*/) || [''])[0];
    const count = (ch) => { let n = 0, q = false; for (let i = 0; i < first.length; i++) { if (first[i] === '"') q = !q; else if (first[i] === ch && !q) n++; } return n; };
    const delimiter = [',', ';', '\t'].reduce((best, ch) => (count(ch) > count(best) ? ch : best), ',');
    const all = [];
    let cells = [], cur = '', q = false, line = 1, start = 1;
    const endRow = () => { cells.push(cur); cur = ''; if (cells.some((c) => c.trim() !== '')) all.push({ line: start, cells }); cells = []; };
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) {
        if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else { if (c === '\n') line++; cur += c; }
      } else if (c === '"' && cur.trim() === '') { cur = ''; q = true; }      // a quote opens a field only at its start
      else if (c === delimiter) { cells.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && s[i + 1] === '\n') i++;
        endRow(); line++; start = line;
      } else cur += c;
    }
    if (cur !== '' || cells.length) endRow();
    const head = all.shift();
    return { delimiter, headers: head ? head.cells.map((h) => h.trim()) : [], rows: all };      // trim() also takes a byte-order mark off the first header
  }

  const normKey = (h) => String(h == null ? '' : h).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

  function detectFormat(headers) {
    const k = (headers || []).map(normKey), has = (x) => k.indexOf(x) > -1;
    if (has('exercise_title') && has('start_time') && k.some((x) => /^weight_(lbs?|kgs?)$/.test(x))) return 'hevy';
    if (has('exercise_name') && has('set_order') && has('date')) return 'strong';
    if (has('session_id') && has('exercise') && has('date') && has('reps') && has('warmup')) return 'nbd';
    return 'generic';
  }

  // Header names each field answers to, best first. The first name that is a header wins, so "date" beats "time".
  const GUESS = {
    date: ['date', 'workout_date', 'day', 'start_time', 'started', 'start', 'timestamp', 'when', 'time'],
    end: ['end_time', 'finished', 'end'],
    workout: ['workout_name', 'workout', 'title', 'session_name', 'session', 'routine'],
    exercise: ['exercise_name', 'exercise_title', 'exercise', 'lift', 'movement', 'activity', 'name'],
    set: ['set_order', 'set_index', 'set_number', 'set_no', 'set'],
    setCount: ['sets', 'set_count', 'num_sets', 'number_of_sets', 'no_of_sets', 'total_sets'],      // HOW MANY sets the row stands for (3 x 10)
    setType: ['set_type', 'type'],
    weight: ['weight', 'weight_lbs', 'weight_lb', 'weight_kg', 'weight_kgs', 'load', 'lbs', 'lb', 'kg', 'kgs', 'pounds'],
    unit: ['weight_unit', 'unit', 'units'],
    reps: ['reps', 'rep', 'repetitions', 'rep_count'],
    rpe: ['rpe', 'effort'],
    notes: ['exercise_notes', 'notes', 'note', 'set_notes', 'comment', 'comments', 'remarks'],
    workoutNotes: ['workout_notes', 'description', 'session_notes'],
    warmup: ['warmup', 'warm_up', 'is_warmup'],
    duration: ['duration', 'duration_sec', 'duration_seconds', 'length'],
    done: ['done'], id: ['session_id'], split: ['split'],
  };
  const FIELDS = Object.keys(GUESS);
  const OWN_ONLY = ['done', 'id', 'split'];          // columns only this app's own export is trusted for

  function guessColumns(headers, format) {
    const k = (headers || []).map(normKey);
    const out = {};
    FIELDS.forEach((f) => {
      let idx = -1;
      if (OWN_ONLY.indexOf(f) === -1 || format === 'nbd') {
        for (const name of GUESS[f]) { idx = k.indexOf(name); if (idx > -1) break; }
        if (idx === -1 && f === 'weight') idx = k.findIndex((x) => /^weight(_|$)/.test(x) && x !== 'weight_unit');
        if (idx === -1 && f === 'duration') idx = k.findIndex((x) => /^duration(_|$)/.test(x));
      }
      out[f] = idx;
    });
    return out;
  }
  // The picker's answer on top of the guess. A value is a column index, a header (exact or loosely spelled), or null/'' for "none".
  function resolveColumns(headers, format, picked) {
    const out = guessColumns(headers, format);
    const k = headers.map(normKey);
    if (picked && typeof picked === 'object') FIELDS.forEach((f) => {
      if (!(f in picked)) return;
      const v = picked[f];
      if (v == null || v === '' || v === -1) { out[f] = -1; return; }
      if (typeof v === 'number') { out[f] = Number.isInteger(v) && v >= 0 && v < headers.length ? v : -1; return; }
      const exact = headers.indexOf(String(v));
      out[f] = exact > -1 ? exact : k.indexOf(normKey(v));
    });
    return out;
  }

  // ── dates and numbers ──────────────────────────────────────────────────
  const pad = (n) => String(n).padStart(2, '0');
  function whenOf(y, m, d, hh, mm, ss, ap) {
    y = +y; m = +m; d = +d;
    if (y < 100) y += 2000;
    let h = hh == null || hh === '' ? null : +hh;
    const mi = mm == null || mm === '' ? 0 : +mm, se = ss == null || ss === '' ? 0 : +ss;
    if (h != null && ap) { const p = String(ap).toLowerCase(); if (h < 1 || h > 12) return null; if (p === 'pm' && h < 12) h += 12; if (p === 'am' && h === 12) h = 0; }
    if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    if (h != null && !(h >= 0 && h <= 23 && mi >= 0 && mi <= 59 && se >= 0 && se <= 59)) return null;
    const dt = new Date(y, m - 1, d, h == null ? 12 : h, mi, se);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;      // Feb 30 is not a day
    return { date: y + '-' + pad(m) + '-' + pad(d), time: h == null ? '' : pad(h) + ':' + pad(mi) + ':' + pad(se), ms: h == null ? 0 : dt.getTime() };
  }
  const TIME = '(?:[T,\\s]+(?:at\\s+)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\.\\d+)?\\s*(am|pm)?)?';
  const RE_ISO = new RegExp('^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})' + TIME, 'i');
  const RE_DMON = new RegExp('^(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+([a-z]{3,9})\\.?,?[\\s-]+(\\d{4})' + TIME, 'i');
  const RE_MOND = new RegExp('^([a-z]{3,9})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})' + TIME, 'i');
  const RE_NUM = new RegExp('^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})' + TIME, 'i');
  const monthOf = (word) => MON.indexOf(String(word).toLowerCase().slice(0, 3)) + 1;
  function parseWhen(text, order) {
    const s = String(text == null ? '' : text).trim().replace(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i, '');
    let m;
    if ((m = RE_ISO.exec(s))) return whenOf(m[1], m[2], m[3], m[4], m[5], m[6], m[7]);
    if ((m = RE_DMON.exec(s))) return monthOf(m[2]) ? whenOf(m[3], monthOf(m[2]), m[1], m[4], m[5], m[6], m[7]) : null;
    if ((m = RE_MOND.exec(s))) return monthOf(m[1]) ? whenOf(m[3], monthOf(m[1]), m[2], m[4], m[5], m[6], m[7]) : null;
    if ((m = RE_NUM.exec(s))) return order === 'dmy' ? whenOf(m[3], m[2], m[1], m[4], m[5], m[6], m[7]) : whenOf(m[3], m[1], m[2], m[4], m[5], m[6], m[7]);
    return null;
  }
  /** 'dmy' / 'mdy' when the numbers settle it (a 13+ in one place), else null. */
  function guessDateOrder(cells) {
    let dmy = false, mdy = false;
    (cells || []).forEach((c) => { const m = RE_NUM.exec(String(c == null ? '' : c).trim()); if (!m) return; if (+m[1] > 12) dmy = true; if (+m[2] > 12) mdy = true; });
    return dmy === mdy ? null : (dmy ? 'dmy' : 'mdy');
  }
  /** "82,5" / "1,250.5" / "100 kg" -> { n, unit }. null when it is not a number. */
  function numberOf(text) {
    let s = String(text == null ? '' : text).trim().toLowerCase();
    if (s === '') return null;
    let unit = null;
    const u = /\s*(kgs?|kilos?|kilograms?|lbs?|pounds?)\.?$/.exec(s);
    if (u) { unit = /^k/.test(u[1]) ? 'kg' : 'lb'; s = s.slice(0, u.index); }
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');            // 1,250.5
    else if (/^-?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');                    // 82,5
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
    return { n: parseFloat(s), unit };
  }
  /** "1h 5m" / "45m" / "1:05:00" / "65:30" / "3600" (seconds) -> seconds, 0 when unreadable. */
  function secondsOf(text) {
    const s = String(text == null ? '' : text).trim().toLowerCase();
    if (!s) return 0;
    let m;
    if ((m = /^(\d+):(\d{2}):(\d{2})$/.exec(s))) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    if ((m = /^(\d+):(\d{2})$/.exec(s))) return +m[1] * 60 + +m[2];
    if (/^\d+(\.\d+)?$/.test(s)) return Math.round(parseFloat(s));
    if ((m = /^(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?\s*(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?$/.exec(s)) && (m[1] || m[2] || m[3])) return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    return 0;
  }
  const cleanText = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

  // cyrb53: a small, well-spread string hash. Only used to make short stable ids.
  function hash(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  // ── lift names ─────────────────────────────────────────────────────────
  // A name is reduced to its words (plurals, spellings and word order ironed out) plus the equipment it names. Two names with the
  // same words and equipment are the same lift; nothing looser than that is matched without Joe.
  const PHRASES = [
    [/\biso lateral\b/g, ' '], [/\b(?:single|one) arm\b/g, 'onearm'], [/\bsingle leg\b/g, 'oneleg'],
    [/\bpull ?ups?\b/g, 'pullup'], [/\bchin ?ups?\b/g, 'chinup'], [/\b(?:push|press) ?ups?\b/g, 'pushup'], [/\bstep ?ups?\b/g, 'stepup'],
    [/\bskull ?crushers?\b/g, 'skullcrusher'], [/\bpull ?downs?\b/g, 'pulldown'], [/\b(?:push|press) ?downs?\b/g, 'pushdown'],
    [/\bt bar\b/g, 'tbar'], [/\be ?z(?: curl)? bar\b/g, 'ezbar'], [/\b(?:trap|hex) bar\b/g, 'trapbar'], [/\bsmith machine\b/g, 'smith'],
    [/\bplate loaded\b/g, 'machine'], [/\bbody ?weight\b/g, 'bodyweight'], [/\bclose grip\b/g, 'closegrip'], [/\bneutral grip\b/g, 'neutralgrip'],
    [/\bpec ?deck\b/g, 'pecdeck'], [/\bleg press\b/g, 'legpress'], [/\bsplit squats?\b/g, 'splitsquat'], [/\bhip thrusts?\b/g, 'hipthrust'],
    [/\bface ?pulls?\b/g, 'facepull'], [/\bab (?:wheel|roller)\b/g, 'abwheel'], [/\bfarmers? (?:carry|carries|walks?)\b/g, 'farmercarry'],
    [/\brdls?\b/g, 'romanian deadlift'], [/\bohp\b/g, 'overhead press'], [/\bdbs?\b/g, 'dumbbell'], [/\bbb\b/g, 'barbell'], [/\bkbs?\b/g, 'kettlebell'],
    [/\b(?:military|shoulder) press\b/g, 'overhead press'], [/\bincline (?:bench|chest) press\b/g, 'incline press'],
    [/\bbent over(?=(?: [a-z0-9]+)* rows?\b)/g, ' '],            // a bent-over row is the row; bent over anything else is its own lift
  ];
  const TOKEN = { tricep: 'triceps', bicep: 'biceps', calves: 'calf', hamstrings: 'hamstring', dumbell: 'dumbbell', dumbells: 'dumbbell', oh: 'overhead', unilateral: 'onearm' };
  const KEEP_S = ['press', 'triceps', 'biceps', 'abs', 'cross', 'legpress'];
  const DROP = ['the', 'a', 'an', 'with', 'on', 'of', 'to', 'and', 'for', 'in', 'weighted', 'grip', 'wide', 'bar', 'straight'];
  // NOT dropped, because each one names a different lift: 'lat' (a lat pushdown is not a triceps pushdown), 'rope' (a rope pulldown
  // is not a lat pulldown), 'bent' / 'over' (a bent over lateral raise is a rear-delt lift). The spellings that ARE the same lift
  // are a phrase above (bent over row) or listed in ALIASES below.
  const EQUIP_OF = { barbell: 'barbell', ezbar: 'barbell', dumbbell: 'dumbbell', kettlebell: 'dumbbell', cable: 'cable', machine: 'machine', smith: 'machine', lever: 'machine', bodyweight: 'bodyweight' };
  // When the first word is there, the others say nothing new ("triceps pushdown" is a pushdown).
  const REDUNDANT = [['pushdown', ['triceps']], ['curl', ['biceps']], ['dip', ['chest', 'triceps']], ['fly', ['chest']], ['extension', ['triceps']],
    ['skullcrusher', ['triceps']], ['overhead', ['seated', 'standing', 'strict']]];
  function singular(t) {
    if (t.length <= 3 || KEEP_S.indexOf(t) > -1) return t;
    if (/ies$/.test(t)) return t.slice(0, -3) + 'y';
    if (/(ch|sh|ss|x)es$/.test(t)) return t.slice(0, -2);
    return /[^s]s$/.test(t) ? t.slice(0, -1) : t;
  }
  function canon(name) {
    let s = String(name == null ? '' : name).toLowerCase();
    if (s.normalize) s = s.normalize('NFKD').replace(/\p{M}/gu, '');                    // accents off: e + combining acute -> e
    s = (' ' + s.replace(/['’‘`]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ') + ' ').replace(/\bfl(?:yes|ies|ys|ye|y)\b/g, 'fly');
    PHRASES.forEach((p) => { s = s.replace(p[0], p[1]); });
    let equip = '';
    const toks = [];
    s.split(' ').forEach((raw) => {
      if (!raw) return;
      let t = TOKEN[raw] || singular(raw);
      t = TOKEN[t] || t;
      if (t === 'trapbar') { if (!equip) equip = 'barbell'; }                       // equipment AND part of the lift's name
      else if (EQUIP_OF[t]) { if (!equip) equip = EQUIP_OF[t]; return; }
      if (DROP.indexOf(t) > -1 || (t.length < 2 && !/\d/.test(t))) return;
      if (toks.indexOf(t) === -1) toks.push(t);
    });
    const cut = (t) => { const i = toks.indexOf(t); if (i > -1) toks.splice(i, 1); };
    REDUNDANT.forEach((r) => { if (toks.indexOf(r[0]) > -1 && toks.length > 1) r[1].forEach(cut); });
    if (toks.indexOf('curl') > -1 && toks.indexOf('hamstring') > -1) { cut('hamstring'); if (toks.indexOf('leg') === -1) toks.push('leg'); }
    toks.sort();
    return { base: toks.join(' '), equip, tokens: toks };
  }
  // Other names for the SAME lift (each is run through canon(), so one entry covers many spellings).
  const ALIASES = {
    bb_bench: ['flat bench press (barbell)'],
    db_bench: ['flat bench press (dumbbell)'],
    machine_chest: ['seated chest press (machine)'],
    pushup: ['push up'],
    cable_fly: ['cable crossover', 'cable crossover fly'],
    face_pull: ['rope face pull'],
    pushdown: ['pushdown (cable)'],
    oh_ext: ['overhead rope extension (cable)'],
    pec_deck: ['fly (machine)', 'butterfly (pec deck)', 'butterfly (machine)', 'pec fly (machine)'],
    reverse_fly: ['reverse fly (machine)', 'rear delt fly (machine)', 'rear delt reverse fly (machine)'],
    db_rear_fly: ['rear delt fly (dumbbell)', 'rear delt reverse fly (dumbbell)', 'reverse fly (dumbbell)'],
    lat_pulldown: ['pulldown (machine)', 'lat pulldown (machine)', 'pulldown (cable)'],
    db_row: ['row (dumbbell)'],
    cable_row: ['row (cable)', 'low row (cable)'],
    chest_supported: ['seated row (machine)', 'row (machine)'],
    back_squat: ['squat (barbell)', 'low bar squat (barbell)', 'high bar squat (barbell)', 'low bar back squat', 'high bar back squat'],
    deadlift: ['conventional deadlift (barbell)'],
    leg_curl: ['prone leg curl (machine)'],
    nordic: ['nordic leg curl'],
    calf_press: ['calf press on leg press', 'calf press (machine)'],
    ab_wheel: ['ab wheel'],
  };
  // A bare name that could be two lifts, where one reading is the everyday one. Offered as a guess to check, never silently.
  const BARE = { 'bench press': 'bb_bench', 'incline press': 'incline_bb', 'overhead press': 'ohp', 'lateral raise': 'db_lateral', 'deadlift romanian': 'rdl' };
  const PATTERN_RULES = [
    [/\bcalf\b/, 'calves'], [/\b(leg curl|curl leg|nordic|glute ham)\b/, 'ham_iso'], [/\b(extension leg|leg extension)\b/, 'quad_iso'],
    [/\b(crunch|plank|situp|abwheel|rollout|pallof|farmercarry|twist|woodchop)\b|\b(leg|knee) raise\b|\braise (hanging )?(leg|knee)\b/, 'core'],
    [/\b(deadlift|hipthrust|hyperextension|swing|bridge)\b|\bback extension\b|\bextension back\b|\bgood morning\b/, 'hinge'],
    [/\b(pushdown|skullcrusher|triceps|kickback|extension)\b/, 'triceps'], [/\bcurl\b/, 'biceps'],
    [/\b(lateral|upright)\b|\b(front|side) raise\b/, 'lateral'], [/\b(reverse fly|fly reverse|facepull)\b|\brear\b/, 'rear_delt'],
    [/\b(fly|crossover|pecdeck)\b/, 'chest_iso'], [/\bincline\b/, 'incline_push'], [/\b(overhead|arnold|shoulder)\b/, 'v_push'],
    [/\b(squat|legpress)\b/, 'squat'], [/\b(lunge|splitsquat|stepup)\b/, 'lunge'], [/\b(pulldown|pullup|chinup)\b/, 'v_pull'],
    [/\b(row|shrug|pullover)\b/, 'h_pull'], [/\b(bench|press|pushup|dip)\b/, 'h_push'],
  ];
  function guessLift(name) {
    const c = canon(name);
    const text = c.tokens.join(' ') + ' ' + String(name == null ? '' : name).toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const hit = PATTERN_RULES.find((r) => r[0].test(text));
    return { pattern: hit ? hit[1] : null, equip: c.equip || (/\b(pushup|pullup|chinup|dip|plank|crunch|situp)\b/.test(c.base) ? 'bodyweight' : null) };
  }
  function libOf(C, custom) {
    const lib = C.EXERCISES.map((e) => ({ id: e.id, name: e.name, pattern: e.pattern, equip: e.equip, compound: !!e.compound }));
    const seen = {}; lib.forEach((e) => { seen[e.id] = true; });
    C.normCustom(custom).forEach((c) => { if (!seen[c.id]) { seen[c.id] = true; lib.push({ id: c.id, name: c.name, pattern: c.pattern, equip: c.equip, compound: !!c.compound, custom: true }); } });
    return lib;
  }
  function registryOf(lib) {
    const byId = {}, byName = {}, byKey = {}, byBase = {}, entries = [];
    const add = (id, c, equip) => {
      const key = c.base + '|' + equip;
      if (!c.base) return;
      if (!byKey[key]) byKey[key] = id;
      if (!byBase[c.base]) byBase[c.base] = [];
      if (byBase[c.base].indexOf(id) === -1) byBase[c.base].push(id);
      entries.push({ id, tokens: c.tokens, equip });
    };
    lib.forEach((e) => { byId[e.id] = e; byName[e.name.toLowerCase().replace(/\s+/g, ' ').trim()] = e.id; add(e.id, canon(e.name.replace(/\([^)]*\)/g, ' ')), e.equip); });
    Object.keys(ALIASES).forEach((id) => { if (byId[id]) ALIASES[id].forEach((a) => { const c = canon(a); add(id, c, c.equip || byId[id].equip); }); });
    return { byId, byName, byKey, byBase, entries };
  }
  const dice = (a, b) => { if (!a.length || !b.length) return 0; let n = 0; a.forEach((t) => { if (b.indexOf(t) > -1) n++; }); return (2 * n) / (a.length + b.length); };
  function matchIn(reg, name, H) {
    const plain = String(name == null ? '' : name).toLowerCase().replace(/\s+/g, ' ').trim();
    const hit = (id, confidence, how, confirm) => ({ exId: id, liftName: reg.byId[id].name, confidence, how, confirm: !!confirm });
    if (reg.byName[plain]) return hit(reg.byName[plain], 1, 'exact');
    const c = canon(name);
    if (c.base) {
      if (c.equip && reg.byKey[c.base + '|' + c.equip]) return hit(reg.byKey[c.base + '|' + c.equip], 0.95, 'alias');
      const same = reg.byBase[c.base] || [];
      if (!c.equip && same.length === 1) return hit(same[0], 0.9, 'alias');
      // Joe's own shorthand ("bench", "dl", "shoulder press"): the list the day-page import already uses (tracker-history-logic.js),
      // so both importers read a name the same way. Its curated list only (an empty library switches its loose word match off).
      const short = H && typeof H.matchExercise === 'function' ? H.matchExercise(name, []) : null;
      if (short && reg.byId[short.exId]) return hit(short.exId, 0.8, 'guess', true);
      if (!c.equip && same.length > 1 && BARE[c.base] && same.indexOf(BARE[c.base]) > -1) return hit(BARE[c.base], 0.8, 'guess', true);
    }
    // Close, not the same: the best candidates are offered, and only a near-identical one is pre-matched (still flagged to check).
    const scored = {};
    reg.entries.forEach((e) => { const sc = dice(c.tokens, e.tokens) * (c.equip && e.equip && c.equip !== e.equip ? 0.6 : 1); if (!(scored[e.id] >= sc)) scored[e.id] = sc; });
    const ranked = Object.keys(scored).filter((id) => scored[id] > 0.5).sort((a, b) => scored[b] - scored[a] || (a < b ? -1 : 1));
    if (ranked.length && scored[ranked[0]] >= 0.85 && (ranked.length === 1 || scored[ranked[1]] <= scored[ranked[0]] - 0.1)) {
      return hit(ranked[0], Math.round(scored[ranked[0]] * 90) / 100, 'fuzzy', true);
    }
    return { exId: null, liftName: '', confidence: 0, how: 'unknown', confirm: false, suggest: ranked.slice(0, 3).map((id) => ({ exId: id, name: reg.byId[id].name })), guess: guessLift(name) };
  }
  function matchName(name, o) {
    const C = coachOf(o);
    return C ? matchIn(registryOf(libOf(C, o && o.custom)), name, shorthandOf(o)) : { exId: null, liftName: '', confidence: 0, how: 'unknown', confirm: false, suggest: [], guess: guessLift(name) };
  }

  // ── which built-in day a workout is ────────────────────────────────────
  const patsOf = (slot) => [].concat(slot.pattern);
  function dayFor(C, patterns, title, rotation) {
    const keys = Object.keys(C.SPLITS);
    const rot = C.ROTATIONS[rotation] || [];
    const t = ' ' + String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
    let best = keys[0], bestScore = -1;
    keys.forEach((k, i) => {
      const has = {}; C.SPLITS[k].slots.forEach((sl) => patsOf(sl).forEach((p) => { has[p] = true; }));
      const cover = patterns.filter((p) => has[p]).length;
      const named = t.indexOf(' ' + k + ' ') > -1 || t.indexOf(' ' + String(C.SPLITS[k].label).toLowerCase() + ' ') > -1;
      const score = cover * 1000 + (named ? 100 : 0) + (rot.indexOf(k) > -1 ? 10 : 0) - i * 0.001;
      if (score > bestScore) { bestScore = score; best = k; }
    });
    return best;
  }

  // ── comparing a workout in the file with what is in history ────────────
  const numOf = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
  const working = (ex) => ((ex && ex.sets) || []).filter((st) => st && !st.warm && st.done !== false && numOf(st.reps) > 0);
  const isImport = (s) => !!(s && s.imported && typeof s.imported === 'object' && s.imported.from);
  // An imported workout nobody has touched since: its mt is still the one the import gave it. Anything Joe logged himself, edited
  // or marked afterwards has a different mt (or no imported tag) and is never replaced.
  const untouched = (s) => isImport(s) && !s.deleted && numOf(s.mt) === numOf(s.imported.mt != null ? s.imported.mt : s.finishedAt);
  /** The lifts and sets of `s` that are not already in `others`, set by set. A lift that is wholly new keeps its warm-ups. */
  function restOf(s, others) {
    const pool = {};
    others.forEach((o) => ((o && o.exercises) || []).forEach((ex) => working(ex).forEach((st) => { const k = ex.exId + '|' + numOf(st.weight) + 'x' + Math.round(numOf(st.reps)); pool[k] = (pool[k] || 0) + 1; })));
    const out = [];
    (s.exercises || []).forEach((ex) => {
      const all = working(ex);
      const left = all.filter((st) => { const k = ex.exId + '|' + numOf(st.weight) + 'x' + Math.round(numOf(st.reps)); if (pool[k] > 0) { pool[k]--; return false; } return true; });
      if (left.length) out.push(Object.assign({}, ex, { sets: left.length === all.length ? ex.sets : left }));
    });
    return out;
  }
  /**
   * A date-only day `s` against the earlier imports of that day (`family`) when no copy has the same lifts. null when the file only
   * brings other lifts (every lift they share has the same working sets): a top-up. Otherwise the file is a new version of that
   * day: a shared lift with other sets, or a lift the copies lack whose sets are exactly those of a copy's lift the file lacks (the
   * same sets under a corrected lift, counted only when Joe mapped that file lift by hand in this import, `remapped`: two lifts
   * on one day often share their working sets, so equal sets alone never say a lift was renamed). Then forMember(copy, isMain) gives that copy's lifts as the file has them; a lift the file
   * says nothing about is kept, and the file's lifts no copy holds go to the main copy, so the day is never counted twice.
   */
  function sameDayFixes(s, family, remapped) {
    const setsKey = (ex) => JSON.stringify(working(ex).map((st) => numOf(st.weight) + 'x' + Math.round(numOf(st.reps))).sort());
    const mine = {}, theirs = {};
    (s.exercises || []).forEach((ex) => { mine[ex.exId] = ex; });
    family.forEach((e) => (e.exercises || []).forEach((ex) => { if (!theirs[ex.exId]) theirs[ex.exId] = ex; }));
    let changed = false;
    Object.keys(mine).forEach((id) => { if (theirs[id] && setsKey(theirs[id]) !== setsKey(mine[id])) changed = true; });
    const moved = {}, taken = {};      // a copy's lift -> the file's lift that holds its sets
    Object.keys(theirs).forEach((id) => {
      if (mine[id]) return;
      const k = setsKey(theirs[id]);
      const to = Object.keys(mine).find((m) => remapped[m] && !theirs[m] && !taken[m] && working(mine[m]).length && setsKey(mine[m]) === k);
      if (to) { moved[id] = to; taken[to] = true; changed = true; }
    });
    if (!changed) return null;
    const used = {};
    return {
      forMember(e, isMain) {
        const out = [];
        (e.exercises || []).forEach((ex) => {
          const to = mine[ex.exId] ? ex.exId : moved[ex.exId];
          if (to && !used[to]) { used[to] = true; out.push(mine[to]); } else if (!to) out.push(ex);
        });
        if (isMain) Object.keys(mine).forEach((id) => { if (!used[id] && !theirs[id] && !taken[id]) { used[id] = true; out.push(mine[id]); } });
        return out;
      },
    };
  }

  // ── the dry run ────────────────────────────────────────────────────────
  function blank() {
    return { ok: false, error: null, format: null, headers: [], sample: [], columns: null, unit: 'lb', unitAssumed: false, dateOrder: 'mdy', dateOrderAssumed: false, setsColumn: null,
      names: [], unknown: [], needsConfirm: [], customLifts: [], sessions: [], replace: [], restored: [], duplicates: [], skipped: [], exerciseNotes: {},
      summary: { rows: 0, sessions: 0, sets: 0, warmups: 0, from: null, to: null, duplicates: 0, skippedRows: 0, unknownNames: 0, needsConfirm: 0, sameDay: 0, customLifts: 0, bytes: 0, fromCounts: 0, replaced: 0, restored: 0, differs: 0, deleted: 0, topUps: 0 }, canApply: false };
  }
  const fail = (plan, msg) => { plan.ok = false; plan.error = msg; return plan; };
  const truthy = (v) => /^(y|yes|true|1|w|warm|warmup|warm-up|x)$/i.test(String(v).trim());

  function planImport(text, existing, o) {
    const opt = o || {};
    const C = coachOf(opt);
    const plan = blank();
    if (!C) return fail(plan, 'The workout coach is not loaded.');
    const rawText = String(text == null ? '' : text);
    if (!rawText.trim()) return fail(plan, 'That file is empty.');
    if (rawText.length > LIMITS.chars) return fail(plan, 'That file is too big to import in one go.');
    const csv = parseCsv(rawText);
    if (!csv.headers.length || !csv.rows.length) return fail(plan, 'No rows found. The first line should name the columns.');
    if (csv.rows.length > LIMITS.rows) return fail(plan, 'That file has more than ' + LIMITS.rows + ' rows. Split it and import the parts.');
    plan.headers = csv.headers;
    plan.sample = csv.rows.slice(0, 5).map((r) => r.cells.slice());
    const format = FORMATS.indexOf(opt.format) > -1 ? opt.format : detectFormat(csv.headers);
    plan.format = format;
    const cols = resolveColumns(csv.headers, format, opt.columns);
    plan.columns = cols;
    if (cols.date < 0 || cols.exercise < 0 || cols.reps < 0) return fail(plan, 'Pick the columns that hold the date, the exercise and the reps.');
    plan.summary.rows = csv.rows.length;

    const own = format === 'nbd';
    const cell = (r, f) => { if (cols[f] < 0 || cols[f] >= r.cells.length) return ''; const v = String(r.cells[cols[f]]).trim(); return own ? v.replace(/^'(?=[=+\-@])/, '') : v; };
    const headerUnit = cols.weight < 0 ? null : (/kg|kilo/.test(normKey(csv.headers[cols.weight])) ? 'kg' : /lb|pound/.test(normKey(csv.headers[cols.weight])) ? 'lb' : null);
    const askedUnit = opt.unit === 'kg' || opt.unit === 'lb' ? opt.unit : null;
    const fallbackUnit = headerUnit || askedUnit || 'lb';
    // A "Sets" column is nearly always a count (one row = 3 sets of 10). Now and then it is the set's own number (1, 2, 3 down the
    // rows of one lift): then it is the set order, and every row is one set.
    if (cols.setCount >= 0) {
      const seen = {};
      let rows = 0, inOrder = 0, runs = 0;
      csv.rows.forEach((r) => {
        const v = cell(r, 'setCount');
        if (v === '') return;
        const k = cell(r, 'date') + '|' + cell(r, 'workout').toLowerCase() + '|' + cell(r, 'exercise').toLowerCase();
        seen[k] = (seen[k] || 0) + 1;
        rows++;
        if (v === String(seen[k])) inOrder++;
        if (seen[k] === 2) runs++;
      });
      if (cols.set < 0 && runs > 0 && inOrder === rows) { cols.set = cols.setCount; cols.setCount = -1; plan.setsColumn = 'order'; }
      else plan.setsColumn = 'count';
    }
    const guessedOrder = guessDateOrder(csv.rows.map((r) => cell(r, 'date')));
    const order = opt.dateOrder === 'dmy' || opt.dateOrder === 'mdy' ? opt.dateOrder : (guessedOrder || 'mdy');
    plan.dateOrder = order;
    plan.dateOrderAssumed = !(opt.dateOrder === 'dmy' || opt.dateOrder === 'mdy') && !guessedOrder && csv.rows.some((r) => RE_NUM.test(cell(r, 'date')));
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(opt.today || '')) ? opt.today : null;

    const skip = {};
    const skipRow = (code, r) => { if (!skip[code]) skip[code] = { code, reason: REASONS[code], rows: 0, lines: [] }; skip[code].rows++; if (skip[code].lines.length < 5) skip[code].lines.push(r.line); };
    const units = {}, seenSet = {};
    let weighed = 0, unitKnown = 0;

    // 1. every row -> a set record, or a counted reason
    const recs = [];
    csv.rows.forEach((r) => {
      const name = cleanText(cell(r, 'exercise'), 80);
      if (!name) return skipRow('no-name', r);
      const when = parseWhen(cell(r, 'date'), order);
      if (!when) return skipRow('no-date', r);
      if (today && when.date > today) return skipRow('future', r);
      const setCell = cell(r, 'set'), typeCell = cell(r, 'setType').toLowerCase();
      if (/^(rest( timer)?|notes?)$/i.test(setCell)) return skipRow('not-a-set', r);
      if (own && /^(no|false|0)$/i.test(cell(r, 'done'))) return skipRow('not-done', r);
      const repsCell = cell(r, 'reps');
      const reps = numberOf(repsCell);
      if (repsCell === '' || (reps && reps.n === 0)) return skipRow('no-reps', r);
      if (!reps || reps.n < 0 || reps.n > LIMITS.reps || Math.abs(reps.n - Math.round(reps.n)) > 1e-9) return skipRow('bad-number', r);
      let times = 1;                                   // "3" in a Sets column: this row is three sets
      const countCell = cell(r, 'setCount');
      if (countCell !== '') {
        const c = numberOf(countCell);
        if (!c || c.unit || !(c.n >= 1 && c.n <= LIMITS.setCount) || c.n !== Math.round(c.n)) return skipRow('bad-number', r);
        times = c.n;
      }
      let weight = '';
      const wCell = cell(r, 'weight');
      if (wCell !== '') {
        const w = numberOf(wCell);
        if (!w) return skipRow('bad-number', r);
        if (w.n < 0) return skipRow('assisted', r);
        const colUnit = /^k/i.test(cell(r, 'unit')) ? 'kg' : /^(lb|pound)/i.test(cell(r, 'unit')) ? 'lb' : null;
        const unit = w.unit || colUnit || fallbackUnit;
        weight = unit === 'kg' ? Math.round(w.n * KG * 10) / 10 : Math.round(w.n * 100) / 100;
        if (weight > LIMITS.lb) return skipRow('bad-number', r);
        if (w.n > 0) { weighed++; units[unit] = true; if (w.unit || colUnit || headerUnit || askedUnit) unitKnown++; }
      }
      const rpeN = numberOf(cell(r, 'rpe'));
      const rpe = rpeN && rpeN.n >= 1 && rpeN.n <= 10 ? Math.round(rpeN.n * 2) / 2 : '';
      const warm = /^w/i.test(setCell) || /^warm/.test(typeCell) || (cols.warmup >= 0 && truthy(cell(r, 'warmup')));
      const kind = warm ? '' : (/^d/i.test(setCell) || /^drop/.test(typeCell) ? 'drop' : /^f/i.test(setCell) || /^fail/.test(typeCell) ? 'fail' : '');
      const end = parseWhen(cell(r, 'end'), order);
      const workout = cleanText(cell(r, 'workout'), 60);
      // Two exports pasted together list their shared workouts twice. Where the file numbers its sets, a set seen before is not a second set.
      if (cols.set >= 0 && setCell !== '') {
        const sig = [when.date, when.time, workout.toLowerCase(), name.toLowerCase(), setCell.toLowerCase(), typeCell, weight, reps.n, rpe].join('|');
        if (seenSet[sig]) return skipRow('repeat', r);
        seenSet[sig] = true;
      }
      const rec = { line: r.line, name, when, workout, reps: Math.round(reps.n), weight, rpe, warm, kind,
        note: cleanText(cell(r, 'notes'), LIMITS.exNote), wnote: cleanText(cell(r, 'workoutNotes'), LIMITS.note), dur: secondsOf(cell(r, 'duration')),
        endMs: end ? end.ms : 0, sid: own && /^[A-Za-z0-9_-]{1,64}$/.test(cell(r, 'id')) ? cell(r, 'id') : '', day: own ? cell(r, 'split') : '' };
      recs.push(rec);
      for (let k = 1; k < times; k++) { recs.push(Object.assign({}, rec, { extra: true })); plan.summary.fromCounts++; }
    });
    const unitList = Object.keys(units);
    plan.unit = unitList.length > 1 ? 'mixed' : (unitList[0] || fallbackUnit);
    plan.unitAssumed = weighed > 0 && unitKnown < weighed;

    // 2. every lift name -> a coach lift, Joe's choice, or a question for him
    const existingCustom = C.normCustom(opt.custom);
    const picks = opt.names && typeof opt.names === 'object' ? opt.names : {};
    const wanted = [];
    Object.keys(picks).forEach((n) => { const p = picks[n]; if (p && typeof p === 'object' && p.custom && typeof p.custom === 'object') wanted.push({ from: n, name: cleanText(p.custom.name || n, 40), pattern: p.custom.pattern, equip: p.custom.equip, compound: !!p.custom.compound }); });
    const allCustom = C.normCustom(existingCustom.concat(wanted.map((w) => ({ name: w.name, pattern: w.pattern, equip: w.equip, compound: w.compound }))));
    const lib = libOf(C, allCustom);
    const reg = registryOf(lib);
    const shorthand = shorthandOf(opt);
    const customFor = {};
    wanted.forEach((w) => { const made = allCustom.find((c) => c.name.toLowerCase() === w.name.toLowerCase() && c.pattern === w.pattern && c.equip === w.equip); if (made) customFor[w.from] = made; });
    const names = [], nameIdx = {};
    recs.forEach((rec) => {
      if (nameIdx[rec.name] != null) { if (!rec.extra) names[nameIdx[rec.name]].rows++; return; }
      const pick = Object.prototype.hasOwnProperty.call(picks, rec.name) ? picks[rec.name] : undefined;
      let n;
      if (pick === false || pick === null) n = { exId: null, liftName: '', confidence: 1, how: 'skip', confirm: false };
      else if (typeof pick === 'string' && reg.byId[pick]) n = { exId: pick, liftName: reg.byId[pick].name, confidence: 1, how: 'chosen', confirm: false };
      else if (pick && typeof pick === 'object' && customFor[rec.name]) n = { exId: customFor[rec.name].id, liftName: customFor[rec.name].name, confidence: 1, how: 'custom', confirm: false };
      else {
        n = matchIn(reg, rec.name, shorthand);
        if (pick === true && n.exId) n = Object.assign({}, n, { confirm: false, confirmed: true });      // Joe said yes to the guess
      }
      nameIdx[rec.name] = names.length;
      names.push(Object.assign({ name: rec.name, rows: 1, suggest: [], guess: null }, n));
    });
    plan.names = names;
    const remapped = {};           // lifts Joe picked by hand for a name in this file (a corrected mapping can only come from him)
    names.forEach((n) => { if (n.exId && (n.how === 'chosen' || n.how === 'custom')) remapped[n.exId] = true; });
    plan.unknown = names.filter((n) => n.how === 'unknown');
    plan.needsConfirm = names.filter((n) => n.confirm);
    const usedCustom = {}; names.forEach((n) => { if (n.how === 'custom') usedCustom[n.exId] = true; });
    plan.customLifts = allCustom.filter((c) => usedCustom[c.id] && !existingCustom.some((e) => e.id === c.id));

    // 3. rows -> workouts (one per start time and name; a date-only sheet gives one per day)
    const groups = [], groupIdx = {};
    recs.forEach((rec) => {
      const n = names[nameIdx[rec.name]];
      if (n.how === 'unknown') return rec.extra ? undefined : skipRow('unknown', rec);
      if (n.how === 'skip') return rec.extra ? undefined : skipRow('left-out', rec);
      const key = rec.sid ? 'id:' + rec.sid : rec.when.date + '|' + rec.when.time + '|' + rec.workout.toLowerCase();
      if (groupIdx[key] == null) { groupIdx[key] = groups.length; groups.push({ key, sid: rec.sid, when: rec.when, title: rec.workout, day: rec.day, recs: [], wnote: '', dur: 0, endMs: 0 }); }
      const g = groups[groupIdx[key]];
      g.recs.push({ rec, exId: n.exId, liftName: n.liftName });
      if (!g.wnote && rec.wnote) g.wnote = rec.wnote;
      if (!g.dur && rec.dur) g.dur = rec.dur;
      if (!g.endMs && rec.endMs) g.endMs = rec.endMs;
    });

    const noon = (dk) => { const p = dk.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], 12, 0, 0).getTime(); };
    const perDay = {}, notesOf = {}, dayOnly = {};
    const built = groups.map((g) => {
      const exercises = [], at = {}, liftNotes = {};
      g.recs.forEach((x) => {
        if (at[x.exId] == null) { at[x.exId] = exercises.length; exercises.push({ exId: x.exId, name: x.liftName, sets: [] }); }
        const st = { reps: x.rec.reps, weight: x.rec.weight, rpe: x.rec.rpe, done: true };
        if (x.rec.warm) st.warm = true;
        if (x.rec.kind) st.kind = x.rec.kind;
        exercises[at[x.exId]].sets.push(st);
        if (x.rec.note) {
          const have = liftNotes[x.exId] || '';
          if (have.split('; ').indexOf(x.rec.note) === -1) liftNotes[x.exId] = cleanText(have ? have + '; ' + x.rec.note : x.rec.note, LIMITS.exNote);
        }
      });
      const split = g.day && C.SPLITS[g.day] ? g.day : dayFor(C, exercises.map((ex) => reg.byId[ex.exId].pattern), g.title, opt.rotation);
      const slots = C.SPLITS[split].slots, taken = {};
      let extra = 0;
      exercises.forEach((ex) => {
        const pat = reg.byId[ex.exId].pattern;
        const i = slots.findIndex((sl, k) => !taken[k] && patsOf(sl).indexOf(pat) > -1);
        if (i > -1) { taken[i] = true; ex.slot = i; ex.repRange = slots[i].reps.slice(); }
        else { ex.slot = slots.length + extra++; ex.repRange = [8, 12]; }
      });
      const seq = perDay[g.when.date] = (perDay[g.when.date] || 0) + 1;
      const start = g.when.ms;
      let len = g.endMs > start && start ? g.endMs - start : g.dur * 1000;
      if (!(len > 0 && len <= LIMITS.hours * 3600000)) len = 0;
      const finishedAt = start ? start + len : noon(g.when.date) + seq;
      const session = {
        id: g.sid || 'imp_' + CODE[format] + '_' + g.when.date.replace(/-/g, '') + '_' + hash(g.when.time + '|' + g.title.toLowerCase()),
        date: g.when.date, split, startedAt: start && len ? start : 0, finishedAt, mt: finishedAt,
        exercises: exercises.map((ex) => ({ exId: ex.exId, name: ex.name, slot: ex.slot, repRange: ex.repRange, sets: ex.sets })),
      };
      if (g.wnote) session.notes = g.wnote;
      session.imported = Object.assign({ from: format === 'generic' ? 'csv' : format }, g.title ? { name: g.title } : {});
      notesOf[session.id] = liftNotes;
      if (!g.sid && !g.when.time && !g.title) dayOnly[session.id] = true;      // the id says the day and nothing else
      return session;
    });

    // 4. what is already there stays exactly as it is, unless Joe asks for a redo (o.replaceImported / o.restoreDeleted)
    const have = {}, byDate = {};
    (existing || []).forEach((s) => { if (!s || s.id == null) return; have[String(s.id)] = s; if (!s.deleted && s.finishedAt) (byDate[s.date] = byDate[s.date] || []).push(s); });
    const prints = new Map();
    const printOf = (s) => {
      if (prints.has(s)) return prints.get(s);
      const row = C.historyList([s], 1)[0];
      const p = row ? JSON.stringify(row.exercises.map((e) => [e.exId, e.sets]).sort()) : '';
      prints.set(s, p);
      return p;
    };
    const redo = opt.replaceImported === true, bringBack = opt.restoreDeleted === true;
    const liftsOf = (s) => (s.exercises || []).map((ex) => ex.exId).sort().join(',');
    const dup = (s, why, more) => { plan.duplicates.push(Object.assign({ id: s.id, date: s.date, why }, more || {})); };
    const offerNotes = (s, from) => {
      // Lift notes are offered only for a workout that is being added or redone: a workout already in history keeps its own.
      const notes = notesOf[from] || {};
      s.exercises.forEach((ex) => {
        if (!notes[ex.exId]) return;
        const byDay = plan.exerciseNotes[ex.exId] || (plan.exerciseNotes[ex.exId] = {});
        byDay[s.date] = cleanText(byDay[s.date] ? byDay[s.date] + '; ' + notes[ex.exId] : notes[ex.exId], LIMITS.exNote);
      });
    };
    // A redone workout must win the merge over the copy it replaces, and must still read as "not edited since".
    const stamp = (s, after) => { const mt = Math.max(numOf(s.finishedAt), numOf(after) + 1); s.mt = mt; if (mt !== s.finishedAt) s.imported.mt = mt; return s; };
    const differs = (s, old) => dup(s, 'differs', { canReplace: untouched(old), edited: !untouched(old), missing: restOf(s, [old]).map((ex) => ({ exId: ex.exId, name: ex.name, sets: working(ex).length })) });
    const replace = (s, old, from) => { s.id = String(old.id); plan.replace.push(stamp(s, old.mt)); offerNotes(s, from); };
    built.forEach((s) => {
      const from = s.id, day = byDate[s.date] || [], mine = printOf(s);
      let old = have[s.id];
      if (old && old.deleted) {
        // He deleted it. If the same sets are in history anyway (brought back before) there is nothing to do; else it stays
        // deleted unless he asks. A tombstone never loses a merge, so a workout that comes back gets an id of its own.
        if (mine && day.some((e) => printOf(e) === mine)) return dup(s, 'imported');
        if (!bringBack) return dup(s, 'deleted', { canRestore: true });
        let id = s.id, n = 0;
        while (have[id] && have[id].deleted && n++ < 50) id = from + '_r' + hash(id + '|' + numOf(have[id].mt));
        s.id = id;
        old = have[id];
        if (!old) { plan.restored.push(id); plan.sessions.push(s); offerNotes(s, from); return; }
      }
      if (old && dayOnly[from]) {
        // A sheet with dates only: every file gives the same id for a day, so the id does not say it is the same workout.
        if (printOf(old) === mine) return dup(s, 'imported');
        const family = day.filter((e) => String(e.id) === s.id || String(e.id).indexOf(s.id + '_') === 0);
        const twin = family.find((e) => liftsOf(e) === liftsOf(s));                // the same lifts: an earlier copy of this workout
        if (twin && printOf(twin) === mine) return dup(s, 'imported');
        if (twin) return redo && untouched(twin) ? replace(s, twin, from) : differs(s, twin);
        // Other lifts, but the day's lifts overlap the earlier copies with different sets (kg read as lb), or the same sets sit under
        // a different lift (a name mapped to the wrong lift): that is the same workout, not one to top up (2026-11-29 review).
        const fixes = sameDayFixes(s, family, remapped);
        if (fixes) {
          const all = family.every(untouched), main = family.find((e) => String(e.id) === s.id) || family[0];
          if (!redo || !all) return dup(s, 'differs', { canReplace: all, edited: !all, missing: restOf(s, family).map((ex) => ({ exId: ex.exId, name: ex.name, sets: working(ex).length })) });
          family.forEach((e) => {
            const exs = fixes.forMember(e, e === main);
            const next = Object.assign({}, s, { exercises: exs, imported: Object.assign({}, s.imported) });
            if (printOf(next) !== printOf(e)) { next.id = String(e.id); plan.replace.push(stamp(next, e.mt)); offerNotes(next, from); }
          });
          return;
        }
        const rest = restOf(s, day);                                              // other lifts that day: bring in what is not there yet
        if (!rest.length) return dup(s, 'imported');
        const part = Object.assign({}, s, { exercises: rest });
        part.id = s.id + '_' + hash(printOf(part));
        if (have[part.id]) return dup(part, have[part.id].deleted ? 'deleted' : 'imported', have[part.id].deleted ? { canRestore: false } : null);
        plan.summary.sameDay++;
        if (rest.length < s.exercises.length || working({ sets: [].concat.apply([], rest.map((ex) => ex.sets)) }).length < working({ sets: [].concat.apply([], s.exercises.map((ex) => ex.sets)) }).length) plan.summary.topUps++;
        plan.sessions.push(part);
        offerNotes(part, from);
        return;
      }
      if (old) {
        if (printOf(old) === mine) return dup(s, 'imported');
        return redo && untouched(old) ? replace(s, old, from) : differs(s, old);
      }
      if (mine && day.some((e) => printOf(e) === mine)) return dup(s, 'logged');
      if (day.length) plan.summary.sameDay++;
      plan.sessions.push(s);
      offerNotes(s, from);
    });

    plan.skipped = Object.keys(skip).map((k) => skip[k]).sort((a, b) => b.rows - a.rows);
    const sum = plan.summary;
    sum.sessions = plan.sessions.length;
    plan.sessions.forEach((s) => s.exercises.forEach((ex) => ex.sets.forEach((st) => { if (st.warm) sum.warmups++; else sum.sets++; })));
    const dates = plan.sessions.map((s) => s.date).sort();
    sum.from = dates[0] || null; sum.to = dates[dates.length - 1] || null;
    sum.duplicates = plan.duplicates.length;
    sum.differs = plan.duplicates.filter((d) => d.why === 'differs').length;
    sum.deleted = plan.duplicates.filter((d) => d.why === 'deleted').length;
    sum.replaced = plan.replace.length;
    sum.restored = plan.restored.length;
    sum.skippedRows = plan.skipped.reduce((n, s) => n + s.rows, 0);
    sum.unknownNames = plan.unknown.length;
    sum.needsConfirm = plan.needsConfirm.length;
    sum.customLifts = plan.customLifts.length;
    sum.bytes = plan.sessions.length + plan.replace.length ? JSON.stringify(plan.sessions.concat(plan.replace)).length : 0;
    plan.ok = true;
    plan.canApply = plan.sessions.length + plan.replace.length > 0 && plan.unknown.length === 0 && plan.needsConfirm.length === 0;
    return plan;
  }

  function applyImport(existing, plan, o) {
    const C = coachOf(o);
    const list = Array.isArray(existing) ? existing : [];
    const no = (reason) => ({ ok: false, reason, added: 0, addedSessions: [], replaced: 0, replacedSessions: [], sessions: list });
    if (!C) return no('The workout coach is not loaded.');
    if (!plan || !plan.ok) return no((plan && plan.error) || 'There is no import to apply.');
    if (plan.unknown && plan.unknown.length) return no('Some exercise names still need your decision.');
    if ((plan.needsConfirm && plan.needsConfirm.length) || (plan.names || []).some((n) => n && n.confirm)) return no('Some best-guess matches still need your OK.');
    const have = {};
    list.forEach((s) => { if (s && s.id != null) have[String(s.id)] = s; });
    const add = (plan.sessions || []).filter((s) => s && s.id != null && !have[String(s.id)]);     // an id that exists is never taken by an added workout
    // A redo replaces only an imported workout nobody has touched since, and only with a newer stamp. Checked again here, against
    // the list as it is NOW: the plan is not trusted for it.
    const swap = {};
    (plan.replace || []).forEach((s) => {
      const old = s && s.id != null ? have[String(s.id)] : null;
      if (old && untouched(old) && isImport(s) && numOf(s.mt) > numOf(old.mt) && !swap[String(s.id)]) swap[String(s.id)] = s;
    });
    const replaced = Object.keys(swap).map((id) => swap[id]);
    if (!add.length && !replaced.length) return no('Nothing new to add.');
    const kept = list.map((s) => (s && s.id != null && swap[String(s.id)]) || s);
    return { ok: true, reason: null, added: add.length, addedSessions: add, replaced: replaced.length, replacedSessions: replaced, sessions: C.mergeSessions(add.concat(kept), []) };
  }

  const niceDay = (dk) => { const p = String(dk).split('-').map(Number); return MON_LABEL[p[1] - 1] + ' ' + p[2] + ', ' + p[0]; };
  const count = (n, one, many) => n.toLocaleString('en-US') + ' ' + (n === 1 ? one : many);
  function summaryLines(plan) {
    if (!plan || !plan.ok) return [(plan && plan.error) || 'Nothing to import.'];
    const s = plan.summary, lines = [];
    const label = { strong: 'Strong export', hevy: 'Hevy export', nbd: 'Daily Success workouts file', generic: 'Spreadsheet' }[plan.format] || 'File';
    lines.push(s.sessions
      ? label + ': ' + count(s.sessions, 'workout', 'workouts') + ' to add, ' + count(s.sets, 'set', 'sets') + (s.warmups ? ' plus ' + count(s.warmups, 'warm-up', 'warm-ups') : '')
        + ', ' + (s.from === s.to ? niceDay(s.from) : niceDay(s.from) + ' to ' + niceDay(s.to)) + '.'
      : label + ': nothing new to add.');
    const sameAs = s.duplicates - s.differs - s.deleted;
    const days = (why) => { const d = plan.duplicates.filter((x) => x.why === why).map((x) => niceDay(x.date)); return d.slice(0, 4).join('; ') + (d.length > 4 ? ' and ' + (d.length - 4) + ' more' : ''); };
    if (s.replaced) lines.push(count(s.replaced, 'workout', 'workouts') + ' imported earlier will be replaced with this file\'s version. A workout you logged or changed yourself is never replaced.');
    if (s.restored) lines.push(count(s.restored, 'workout you deleted comes', 'workouts you deleted come') + ' back from this file.');
    if (s.topUps) lines.push(count(s.topUps, 'workout adds', 'workouts add') + ' only the sets that are not already logged on that day.');
    if (sameAs) lines.push(count(sameAs, 'workout is', 'workouts are') + ' already in your history and will be left exactly as ' + (sameAs === 1 ? 'it is' : 'they are') + '.');
    if (s.differs) {
      const mineToo = plan.duplicates.filter((x) => x.why === 'differs' && !x.canReplace).length;
      lines.push(count(s.differs, 'workout is', 'workouts are') + ' in your history with different sets than this file has (' + days('differs') + '). Nothing is changed'
        + (mineToo === s.differs ? ': you logged or changed ' + (mineToo === 1 ? 'it' : 'them') + ' yourself.' : '. If this file is the right version, choose to replace what was imported earlier'
          + (mineToo ? '; ' + count(mineToo, 'workout', 'workouts') + ' you logged or changed yourself will still be left alone.' : '.')));
    }
    if (s.deleted) lines.push(count(s.deleted, 'workout', 'workouts') + ' you deleted earlier will not come back (' + days('deleted') + ') unless you choose to bring deleted workouts back.');
    if (s.sameDay) lines.push(count(s.sameDay, 'workout falls', 'workouts fall') + ' on a day that already has a different workout. Both are kept.');
    if (plan.unknown.length) lines.push(count(plan.unknown.length, 'exercise name needs', 'exercise names need') + ' your decision before anything is imported: '
      + plan.unknown.slice(0, 6).map((n) => n.name).join(', ') + (plan.unknown.length > 6 ? ' and ' + (plan.unknown.length - 6) + ' more' : '') + '.');
    const check = plan.names.filter((n) => n.confirm);
    if (check.length) lines.push(count(check.length, 'name was', 'names were') + ' matched by best guess, please check: ' + check.slice(0, 6).map((n) => n.name + ' → ' + n.liftName).join(', ') + (check.length > 6 ? ' and ' + (check.length - 6) + ' more' : '')
      + '. Nothing is imported until you say yes or pick another lift.');
    if (s.customLifts) lines.push(count(s.customLifts, 'lift', 'lifts') + ' will be added to your own lifts: ' + plan.customLifts.map((c) => c.name).join(', ') + '.');
    if (s.skippedRows) lines.push(count(s.skippedRows, 'row', 'rows') + ' skipped: ' + plan.skipped.map((k) => k.rows.toLocaleString('en-US') + ' ' + k.reason).join('; ') + '.');
    if (plan.setsColumn === 'count') lines.push('The Sets column is read as how many sets each row stands for (3 sets of 10 on one row is three sets).');
    if (plan.setsColumn === 'order') lines.push('The Sets column counts 1, 2, 3 down the rows, so it is read as the set number: each row is one set.');
    if (plan.unit === 'kg') lines.push('Weights are converted from kg to lb.');
    if (plan.unit === 'mixed') lines.push('This file mixes kg and lb. Each weight is converted by its own unit.');
    if (plan.unitAssumed) lines.push('The file does not say kg or lb, so weights are read as ' + plan.unit + '.');
    if (plan.dateOrderAssumed) lines.push('Dates like 3/4/2024 are read as ' + (plan.dateOrder === 'dmy' ? 'day/month/year' : 'month/day/year') + '.');
    return lines;
  }

  const api = { LIMITS, REASONS, parseCsv, detectFormat, guessColumns, parseWhen, guessDateOrder, matchName, planImport, applyImport, summaryLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWorkoutImport = api;
})(typeof window !== 'undefined' ? window : null);
