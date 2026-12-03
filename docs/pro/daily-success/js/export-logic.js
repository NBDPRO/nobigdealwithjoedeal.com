/**
 * export-logic.js — "Download my data" (tracker idea #8), the pure half.
 *
 * Turns the tracker's own localStorage stores into one JSON file with
 * everything plus CSVs that open cleanly in Excel / Numbers. No DOM, no
 * network: export-ui.js reads the stores and hands the raw strings to
 * buildFiles(); the tests drive this file directly.
 *
 *   JSON  every data set in the DATASETS table below (day pages, workouts,
 *         end-of-day notes, check-ins, measurements, money plan, reviews,
 *         settings, look ...) plus the weight readings worked out from the
 *         pages. It is the complete backup, and the file "Restore from a
 *         backup" reads (restore-logic.js). Progress photos are not in it.
 *   CSV   sessions (one row per set), weight (date, lbs), food (one row per
 *         logged meal).
 *
 * Deleted pages never leave: a page with `deleted` set, or whose id is in the
 * device's tombstone list (nbd_dsp_tomb), is dropped.
 *
 * CSV rules: UTF-8 with a BOM (Excel reads accents), CRLF rows, quote any cell
 * holding a comma / quote / newline, and defuse spreadsheet formulas — a text
 * cell starting with = + - @ (or tab / CR) gets a leading single quote.
 *
 * window.NBDExport + module.exports (tests).
 */
(function (root) {
  'use strict';

  const BOM = '﻿';
  const MEAL_NAMES = ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
  const MEALS = MEAL_NAMES.length;
  const MACROS = ['p', 'c', 'f', 'cal'];
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

  /**
   * THE table of data sets: one row per store the tracker keeps. The download reads every row (buildExport) and
   * "Restore from a backup" (restore-logic.js) merges every row by its `merge` rule. A new data set is ONE new row.
   *
   *   id      its field name in the backup JSON. Never rename one: older backup files are read by it.
   *   key     the localStorage key
   *   label   what the person reads in the restore summary
   *   shape   'array' | 'object' | 'text' | 'number': a stored value of any other shape is exported as the empty value
   *   merge   how a restore combines the backup's copy with what this device holds:
   *             'pages'      day pages by id: the newer `mt` wins, a tie keeps this device's
   *             'sessions'   workout sessions: handed to the Workout Coach's own merge (restore-logic routeSessions)
   *             'byId'       a list of { id }: missing entries are added, an entry already here is kept
   *             'dateSite'   the same, keyed by day + body site
   *             'byDay'      { 'YYYY-MM-DD': record }: missing days are added; a day on both sides keeps the newer `at`
   *             'byLiftDay'  { liftId: { 'YYYY-MM-DD': text } }: missing notes are added
   *             'dayValue'   { 'YYYY-MM-DD': number }: missing days are added, a day already here keeps this device's value
   *             'parts'      an object merged field by field (`parts`: { field: rule })
   *             'whole'      one value: added when this device has none, replaced only when the backup's stamp is newer
   *             'fill'       added when this device has none, never replaced
   *             'none'       saved in the file, never restored (derived, or a moment that has passed)
   *   synced  true when ds-firebase-sync.js sends the key to the cloud; its `<key>_at` stamp rides in the backup's `stamps`
   *   keeps   how many entries the module that owns the store keeps before it drops the oldest at its next save (days;
   *           per lift for 'byLiftDay'; of the `keepsPart` field for 'parts'). A restore that would leave more than that
   *           says so on that row (restore-logic.js capNote). Delete `keeps` from a row when its module's cap is lifted.
   *   empty   null when "nothing stored" is exported as null (the default is [] / {} / null by shape)
   *   alias   an older name for the key in KEYS (tests and export-ui read KEYS)
   *
   * Deliberately NOT in the backup (NOT_EXPORTED): deleted pages (tombstones, the Recently deleted list), values worked
   * out from the pages each time, switches for one screen, and the device's account bookkeeping.
   * Progress photos live in IndexedDB and are saved from their own card (Save all photos).
   */
  const DATASETS = [
    { id: 'pages', key: 'nbd_dsp_v1', label: 'Day pages', shape: 'array', merge: 'pages' },
    { id: 'sessions', key: 'nbd_ds_workouts', label: 'Workouts', shape: 'array', merge: 'sessions' },
    { id: 'coachSettings', alias: 'coach', key: 'nbd_ds_coach', label: 'Workout Coach settings', shape: 'object', merge: 'whole', synced: true },
    { id: 'food', key: 'nbd_ds_food', label: 'Food favorites and targets', shape: 'object', merge: 'whole', synced: true },
    { id: 'userConfig', alias: 'config', key: 'nbd_user_config', label: 'Floors and North Star', shape: 'object', merge: 'whole', synced: true, empty: null },
    { id: 'goalTargets', alias: 'goals', key: 'nbd_gt', label: 'Goal targets', shape: 'object', merge: 'whole', synced: true },
    { id: 'reviews', key: 'nbd_ds_reviews', label: 'Sunday reviews', shape: 'object', merge: 'parts', parts: { weeks: 'byDay', goal: 'fill' }, synced: true, keeps: 60, keepsPart: 'weeks' },
    { id: 'money', key: 'nbd_ds_money', label: 'Money plan', shape: 'object', merge: 'whole', synced: true },
    { id: 'streak', key: 'nbd_streak', label: 'Streak', shape: 'number', merge: 'none' },
    // audit 2026-11-14 #2: these were on the phone only and missing from the download
    { id: 'measurements', key: 'nbd_ds_measurements', label: 'Body measurements', shape: 'array', merge: 'dateSite', synced: true },
    { id: 'routines', key: 'nbd_ds_coach_routines', label: 'Saved routines', shape: 'array', merge: 'byId', synced: true },
    { id: 'customLifts', key: 'nbd_ds_coach_custom', label: 'Custom lifts', shape: 'array', merge: 'byId', synced: true },
    { id: 'checkins', key: 'nbd_ds_coach_ready', label: 'Morning check-ins', shape: 'object', merge: 'byDay', synced: true, keeps: 3660 },
    { id: 'exerciseNotes', key: 'nbd_ds_coach_notes', label: 'Lift notes', shape: 'object', merge: 'byLiftDay', synced: true, keeps: 6 },
    { id: 'liveWorkout', key: 'nbd_ds_coach_live', label: 'A workout in progress', shape: 'object', merge: 'none', empty: null },
    // 2026-11-29: stored by the tool but missing from the download until now
    { id: 'eod', key: 'nbd_ds_eod', label: 'End-of-day notes', shape: 'object', merge: 'byDay', synced: true, keeps: 120 },
    { id: 'look', key: 'nbd_ds_look', label: 'Theme and accent', shape: 'object', merge: 'whole', synced: true, empty: null },
    { id: 'wkLook', key: 'nbd_wk_look', label: 'Workout app theme', shape: 'object', merge: 'whole', synced: true, empty: null },
    { id: 'customThemes', key: 'nbd-customs', label: 'Custom themes', shape: 'array', merge: 'byId' },
    { id: 'layout', key: 'nbd_ds_layout', label: 'Layout', shape: 'text', merge: 'fill' },
    { id: 'font', key: 'nbd-font', label: 'Font', shape: 'text', merge: 'fill' },
    { id: 'measureUnit', key: 'nbd_ds_meas_unit', label: 'Measurement unit', shape: 'text', merge: 'fill' },
    // 2026-11-29 join: the PLAN lane's two stores (goals-ui.js, weight-import-ui.js)
    { id: 'plannedGoals', key: 'nbd_ds_goals', label: 'Goals (Big 3, vision, why, month reviews)', shape: 'object', merge: 'whole', synced: true, empty: null },
    { id: 'importedWeights', key: 'nbd_ds_weights', label: 'Imported weights', shape: 'object', merge: 'dayValue', synced: true },
  ];
  const TOMB_KEY = 'nbd_dsp_tomb';
  /** Keys the tool writes that are left out of the backup on purpose, each with the reason. */
  const NOT_EXPORTED = {
    nbd_dsp_tomb: 'ids of deleted pages (read to keep them out of the download)',
    nbd_dsp_restored: 'ids of pages brought back from Undo, until the cloud is told',
    nbd_ds_deleted: 'Recently deleted pages: a deleted page never leaves the device',
    nbd_ds_snapshot: 'worked out from the pages for the personal bots',
    nbd_ds_config: 'worked out from the floors for the Home widgets',
    nbd_floor_progress_: 'worked out from today\'s page for the Home widgets',
    nbd_ds_xp_high: 'worked out from the pages (highest level reached)',
    nbd_ds_coach_rest: 'the running rest timer',
    nbd_ds_coach_custom_photo: 'photos of his own lifts: this phone only and far bigger than the rest of a backup (like the progress photos); the lifts themselves are backed up',
    nbd_ds_vol_range: 'which range the volume map shows',
    nbd_collapsed: 'which sections are folded on this screen',
    nbd_ds_open_to: 'which view this device opens on (kept on the device, not synced)',
    nbd_ds_errlog: 'the on-device error log (diagnostics for this device only)',
    nbd_ds_workouts_tomb: 'ids of workouts deleted on this device until the cloud has the delete (like the deleted pages list)',
    nbd_dsp_gone:'ids of pages deleted in another window of this device, so a second window cannot bring them back',
    nbd_ds_trends_range: 'which range (30 or 90 days) the trends card shows',
    nbd_ds_accent: 'the accent on this device (the Theme and accent record carries it)',
    'nbd-theme': 'the theme on this device (the Theme and accent record carries it)',
    nbd_pro_theme: 'the same theme, as the CRM names it',
    'ds-theme': 'the theme key of an older version',
    nbd_wk_theme: 'the Workout app theme on this device (its record carries it)',
    nbd_wk_accent: 'the Workout app accent on this device (its record carries it)',
    'nbd-welcome-seen': 'the welcome was shown on this device',
    nbd_last_uid: 'which account last signed in on this device',
    nbd_today_summary: 'written by the CRM, read here',
    nbd_pipeline_cache: 'written by the CRM, read here',
    nbd_user_plan: 'written by the CRM, read here',
  };

  /** name → localStorage key, for the callers that predate DATASETS (the tombstone list plus one entry per row). */
  const KEYS = { tomb: TOMB_KEY };
  DATASETS.forEach((d) => { KEYS[d.alias || d.id] = d.key; });
  const stampKey = (key) => key + '_at';
  /** Every raw localStorage key buildExport reads: each row's key, the stamp of each synced row, and the tombstones. */
  function rawKeys() {
    const out = [TOMB_KEY];
    DATASETS.forEach((d) => { out.push(d.key); if (d.synced) out.push(stampKey(d.key)); });
    return out;
  }

  const parse = (raw, fallback) => {
    if (raw == null || raw === '') return fallback;
    try { const v = JSON.parse(raw); return v == null ? fallback : v; } catch (_) { return fallback; }
  };
  const asArray = (v) => (Array.isArray(v) ? v : []);
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const num = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : null; };

  // ── CSV ────────────────────────────────────────────────────────────────
  /** One cell. Numbers pass through untouched (a real -5 is not a formula). */
  function csvCell(v) {
    if (v == null) return '';
    if (typeof v === 'number') return isFinite(v) ? String(v) : '';
    if (typeof v === 'boolean') return v ? 'yes' : 'no';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  /** header + rows → CSV text, BOM first, CRLF between rows. */
  function toCsv(header, rows) {
    const lines = [header].concat(rows).map((r) => r.map(csvCell).join(','));
    return BOM + lines.join('\r\n') + '\r\n';
  }

  // ── source data ────────────────────────────────────────────────────────
  /** Pages minus anything deleted or tombstoned on this device. */
  function livePages(rawPages, rawTomb) {
    const tomb = new Set(asArray(parse(rawTomb, [])).map(String));
    return asArray(parse(rawPages, [])).filter((p) => isObj(p) && !p.deleted && !tomb.has(String(p.id)));
  }
  const dayOf = (p) => (DAY_RE.test(p.dk || '') ? p.dk : '');
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

  /**
   * [{date, lbs}] every weigh-in typed on a day page, plus the imported ones (nbd_ds_weights, { 'YYYY-MM-DD': lbs }) for days with
   * no typed weight: the typed one wins a day, as in the weight trend (tracker-history-logic.js weightSeries). Raw: no range filter.
   */
  function weightReadings(pages, imported) {
    const out = [], typed = new Set();
    for (const p of pages) {
      const lbs = num(p.data && p.data['bm-wt']);
      if (lbs == null || !(lbs >= 60 && lbs <= 700) || !dayOf(p)) continue;   // a typo is not a weigh-in (the weight trend's own range)
      out.push({ date: p.dk, lbs: Math.round(lbs * 10) / 10 });
      typed.add(p.dk);
    }
    if (isObj(imported)) {
      Object.keys(imported).forEach((dk) => {
        const lbs = imported[dk];
        if (!DAY_RE.test(dk) || typed.has(dk) || typeof lbs !== 'number' || !(lbs >= 60 && lbs <= 700)) return;   // the importer stores numbers in this range
        out.push({ date: dk, lbs: Math.round(lbs * 10) / 10 });
      });
    }
    return out.sort(byDate);
  }

  /** [{date, meal, name, p, c, f, cal}] one per meal row that holds anything. */
  function foodRows(pages) {
    const out = [];
    for (const pg of pages) {
      const d = pg.data || {};
      if (!dayOf(pg)) continue;
      for (let i = 0; i < MEALS; i++) {
        const name = String(d['diet-m' + i + '-name'] == null ? '' : d['diet-m' + i + '-name']).trim();
        const m = { date: pg.dk, meal: MEAL_NAMES[i], name };
        let any = !!name;
        MACROS.forEach((k) => {
          const raw = d['diet-m' + i + '-' + k];
          const t = String(raw == null ? '' : raw).trim();
          if (t) any = true;
          m[k] = t === '' ? '' : (num(t) != null && /^[0-9.\-\s]+(g|kcal|cal)?$/i.test(t) ? num(t) : t);
        });
        if (any) out.push(m);
      }
    }
    return out.sort(byDate);
  }

  /** [{date, split, exercise, set, reps, weight, rpe, done, warm, session}] */
  function setRows(sessions) {
    const out = [];
    for (const s of asArray(sessions)) {
      if (!isObj(s)) continue;
      for (const ex of asArray(s.exercises)) {
        if (!isObj(ex)) continue;
        asArray(ex.sets).forEach((st, i) => {
          if (!isObj(st)) return;
          const n = (v) => { const t = String(v == null ? '' : v).trim(); return t === '' ? '' : (num(t) != null ? num(t) : t); };
          out.push({
            date: s.date || '', split: s.split || '', exercise: ex.name || ex.exId || '', set: i + 1,
            reps: n(st.reps), weight: n(st.weight), rpe: n(st.rpe),
            done: st.done === false ? 'no' : 'yes',
            warm: st.warm || st.isWarmup || st.warmup ? 'yes' : '',
            session: s.id == null ? '' : s.id,
          });
        });
      }
    }
    return out.sort(byDate);
  }

  // ── the JSON ───────────────────────────────────────────────────────────
  /**
   * @param {object} raw  { [storage key]: raw string|null } — keys per KEYS.
   * @param {Date|number|string} now
   */
  /** What a row holds when nothing (or something of the wrong shape) is stored. */
  function emptyOf(d) {
    if (d.empty === null) return null;
    return d.shape === 'array' ? [] : d.shape === 'object' ? {} : d.shape === 'number' ? 0 : null;
  }
  /** One row's value from its raw string, by the row's shape. */
  function valueOf(d, rawValue) {
    if (d.shape === 'text') return typeof rawValue === 'string' && rawValue !== '' ? rawValue : emptyOf(d);
    if (d.shape === 'number') return num(rawValue) || 0;
    const v = parse(rawValue, null);
    if (d.shape === 'array') return Array.isArray(v) ? v : emptyOf(d);
    return isObj(v) ? v : emptyOf(d);
  }
  const FORMAT = 2;   // 1: 2026-10-20 → 2026-11-28 (no end-of-day notes, look, custom themes, layout, font, unit, stamps)

  function buildExport(raw, now) {
    raw = raw || {};
    const when = new Date(now == null ? Date.now() : now);
    const pages = livePages(raw[KEYS.pages], raw[TOMB_KEY]);
    const out = { app: 'No Big Deal Daily Success', format: FORMAT, exportedAt: isNaN(when.getTime()) ? '' : when.toISOString(), counts: {} };
    const stamps = {};
    DATASETS.forEach((d) => {
      out[d.id] = d.id === 'pages' ? pages : valueOf(d, raw[d.key]);
      const at = d.synced ? Number(raw[stampKey(d.key)]) : 0;
      if (at > 0 && isFinite(at)) stamps[d.key] = at;
    });
    out.counts = { pages: pages.length, sessions: out.sessions.length };
    out.weight = weightReadings(pages, out.importedWeights);   // worked out from the pages and the imported weigh-ins, for the reader of the file
    // When each synced data set last changed on this device: a restore compares these with the device it lands on.
    out.stamps = stamps;
    return out;
  }

  const ymd = (now) => {
    const d = new Date(now == null ? Date.now() : now);
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  };

  /**
   * The downloadable files, each { id, name, mime, text, label, count }.
   * Empty stores still give valid files (a header-only CSV, an empty JSON).
   */
  function buildFiles(raw, now) {
    const data = buildExport(raw, now);
    const day = ymd(now);
    const sets = setRows(data.sessions);
    const food = foodRows(data.pages);
    const weight = data.weight;
    const notes = Object.keys(data.eod || {}).length;
    return [
      { id: 'json', name: 'daily-success-everything-' + day + '.json', mime: 'application/json', label: 'Everything (JSON)',
        count: data.pages.length + ' day pages · ' + data.sessions.length + ' workouts · ' + notes + ' end-of-day notes', text: JSON.stringify(data, null, 2) },
      { id: 'sessions', name: 'daily-success-workouts-' + day + '.csv', mime: 'text/csv;charset=utf-8', label: 'Workouts (CSV)',
        count: sets.length + ' sets',
        text: toCsv(['date', 'split', 'exercise', 'set', 'reps', 'weight', 'rpe', 'done', 'warmup', 'session_id'],
          sets.map((r) => [r.date, r.split, r.exercise, r.set, r.reps, r.weight, r.rpe, r.done, r.warm, r.session])) },
      { id: 'weight', name: 'daily-success-weight-' + day + '.csv', mime: 'text/csv;charset=utf-8', label: 'Weight (CSV)',
        count: weight.length + ' weigh-ins', text: toCsv(['date', 'lbs'], weight.map((r) => [r.date, r.lbs])) },
      { id: 'food', name: 'daily-success-food-' + day + '.csv', mime: 'text/csv;charset=utf-8', label: 'Food (CSV)',
        count: food.length + ' meals',
        text: toCsv(['date', 'meal', 'name', 'protein_g', 'carbs_g', 'fat_g', 'calories'], food.map((r) => [r.date, r.meal, r.name, r.p, r.c, r.f, r.cal])) },
    ];
  }

  const api = { KEYS, DATASETS, NOT_EXPORTED, TOMB_KEY, FORMAT, stampKey, rawKeys, emptyOf, valueOf, BOM, csvCell, toCsv, livePages, weightReadings, foodRows, setRows, buildExport, buildFiles, ymd };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.NBDExport = api;
})(typeof window !== 'undefined' ? window : globalThis);
