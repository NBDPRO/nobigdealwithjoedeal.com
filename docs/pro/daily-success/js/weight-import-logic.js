/**
 * weight-import-logic.js - paste-or-pick weight CSV import (audit 2026-11-29, expansion 8), the pure half.
 * The screen is weight-import-ui.js. window.NBDWeightImport + module.exports (tests).
 *
 * The weight trend, the goal bar, the Sunday weigh-in rule and the maintenance-calorie estimate only knew weights typed
 * day by day. This reads a scale app's export (any CSV: comma, semicolon or tab), finds the date and the weight column
 * (pounds or kilograms), and plans the import as a DRY RUN: what would be added, what would change, what is skipped and why.
 * Nothing is written until the owner taps Import.
 *
 * Imported weights go into their own store (localStorage nbd_ds_weights), a plain map { 'YYYY-MM-DD': lbs }. They are
 * never written onto a day page, so a weight the owner typed cannot be overwritten: tracker-history-logic.js weightSeries
 * reads both and the typed one wins. plan() also leaves out every day that already has a typed weight, and says so.
 *
 * Dates are taken as written in the file (no time-zone shift). One weigh-in per day: the earliest reading of the day
 * (by its time when the file has one, else by its place in the file).
 */
(function (root) {
  'use strict';

  const LB_PER_KG = 2.2046226218;
  const MIN_LB = 60, MAX_LB = 700;          // the same range tracker-history-logic.js weightSeries accepts
  const MAX_ROWS = 20000, MAX_DAYS = 3660, MAX_CHARS = 2000000;
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
    january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
  const REASONS = {
    'bad-date': 'No date we can read',
    'bad-weight': 'No weight we can read',
    range: 'Outside ' + MIN_LB + ' to ' + MAX_LB + ' lb',
    future: 'Dated after today',
    dup: 'Another reading the same day (the earliest is kept)',
    typed: 'You typed a weight that day (yours is kept)',
    same: 'Already imported',
    'too-many': 'Past the first ' + MAX_ROWS + ' rows',
  };

  const pad = (n) => String(n).padStart(2, '0');
  function validDk(y, m, d) {
    const t = new Date(y, m - 1, d);
    return y >= 1990 && y <= 2100 && t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? y + '-' + pad(m) + '-' + pad(d) : '';
  }
  const isDk = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s)); return !!m && !!validDk(+m[1], +m[2], +m[3]); };
  const year4 = (y) => (y < 100 ? (y < 70 ? 2000 + y : 1900 + y) : y);
  const round1 = (v) => Math.round(v * 10) / 10;

  // ── CSV ────────────────────────────────────────────────────────────────
  /** The separator a text uses: the one that appears the same number of times (at least once) on the most sample lines. */
  function delimiterOf(text) {
    const lines = String(text).split('\n').map((l) => l.trim()).filter((l) => l && l[0] !== '#').slice(0, 12);
    let best = '', bestScore = 0;   // '' = none found: a list typed with spaces ("2026-11-01 212.4")
    // a tie goes to the earlier one: a semicolon file usually has decimal commas, the reverse is rare
    ['\t', ';', ',', '|'].forEach((d) => {
      const counts = lines.map((l) => l.replace(/"[^"]*"/g, '').split(d).length - 1);
      const top = counts.length ? counts.slice().sort((a, b) => a - b)[Math.floor(counts.length / 2)] : 0;   // the median count
      const score = top > 0 ? counts.filter((c) => c === top).length : 0;
      if (score > bestScore) { best = d; bestScore = score; }
    });
    return best;
  }
  /**
   * Text → { rows: [[cell, ...]], lines: [source line number of each row], notes: ['#' comment lines], delimiter }.
   * Quoted cells may hold the separator, a doubled quote, or a line break. Blank lines are dropped.
   * spaced = true reads the text as a typed list instead: the last thing on each line is the weight.
   */
  function parseCsv(text, spaced) {
    let src = String(text == null ? '' : text).slice(0, MAX_CHARS).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    let delim = spaced ? '' : delimiterOf(src);
    if (!delim) {
      // no separator at all: the weight is the last thing on each line ("2026-11-01 212.4", "Nov 3, 2026 212.4 lb")
      delim = '\t';
      src = src.split('\n').map((l) => l.replace(/\s+(\S+(?:\s+(?:kgs?|lbs?|pounds?|kilograms?))?)\s*$/i, '\t$1')).join('\n');
    }
    const rows = [], lines = [], notes = [];
    let row = [], cell = '', quoted = false, line = 1, startLine = 1;
    const endCell = () => { row.push(cell.trim()); cell = ''; };
    const endRow = () => {
      endCell();
      if (row.length === 1 && row[0] === '') { /* blank line */ }
      else if (row[0].charAt(0) === '#' && !/date|time|day|weight/i.test(row.join(' '))) notes.push(row.join(' '));
      else { rows.push(row); lines.push(startLine); }
      row = []; startLine = line + 1;
    };
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (quoted) {
        if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
        else { if (ch === '\n') line++; cell += ch; }
      } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
      else if (ch === delim) endCell();
      else if (ch === '\n') { endRow(); line++; }
      else cell += ch;
    }
    if (cell !== '' || row.length) endRow();
    return { rows, lines, notes, delimiter: delim };
  }

  // ── cells ──────────────────────────────────────────────────────────────
  /** A time of day inside a cell → minutes since midnight, or null. */
  function timeOf(s) {
    const m = /(\d{1,2}):(\d{2})(?::\d{2})?(?:\.\d+)?\s*([AaPp])?\.?[Mm]?\.?/.exec(String(s || ''));
    if (!m) return null;
    let h = +m[1];
    const ap = (m[3] || '').toLowerCase();
    if (ap === 'p' && h < 12) h += 12;
    if (ap === 'a' && h === 12) h = 0;
    return h <= 23 && +m[2] <= 59 ? h * 60 + +m[2] : null;
  }
  /**
   * A date cell → { dk, time } or null. order ('mdy' | 'dmy') only matters for all-number dates like 3/4/2026.
   * Reads: 2026-11-03, 2026/11/03, 20261103, 2026-11-03T07:14:00Z, 11/3/2026, 3.11.2026, 11/3/26, Nov 3 2026,
   * November 3, 2026, Tue, Nov 3, 2026, 3 Nov 2026 - each with or without a time after it.
   */
  function parseDate(s, order) {
    const str = String(s == null ? '' : s).trim().replace(/^#/, '');
    if (!str) return null;
    let dk = '', rest = '', m;
    if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(str))) { dk = validDk(+m[1], +m[2], +m[3]); rest = str.slice(m[0].length); }
    else if ((m = /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(str))) { dk = validDk(+m[1], +m[2], +m[3]); rest = str.slice(m[0].length); }
    else if ((m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?!\d)/.exec(str))) {
      const a = +m[1], b = +m[2], y = year4(+m[3]);
      dk = order === 'dmy' ? validDk(y, b, a) : validDk(y, a, b);
      rest = str.slice(m[0].length);
    } else if ((m = /^(?:[A-Za-z]{3,9}\.?,?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/.exec(str)) && MONTHS[m[1].toLowerCase()]) {
      dk = validDk(+m[3], MONTHS[m[1].toLowerCase()], +m[2]); rest = str.slice(m[0].length);
    } else if ((m = /^(?:[A-Za-z]{3,9}\.?,?\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})(?!\d)/.exec(str)) && MONTHS[m[2].toLowerCase()]) {
      dk = validDk(+m[3], MONTHS[m[2].toLowerCase()], +m[1]); rest = str.slice(m[0].length);
    }
    return dk ? { dk, time: timeOf(rest) } : null;
  }
  /** Is this an all-number day/month date (the kind whose order is a guess)? → [first, second] or null. */
  function numericParts(s) { const m = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4}|\d{2})(?!\d)/.exec(String(s == null ? '' : s).trim()); return m ? [+m[1], +m[2]] : null; }
  /** Month first or day first? Decided by any date whose first or second number is over 12. → { order, sure, numeric } */
  function detectOrder(cells) {
    let firstBig = 0, secondBig = 0, numeric = 0;
    (cells || []).forEach((c) => { const p = numericParts(c); if (!p) return; numeric++; if (p[0] > 12) firstBig++; if (p[1] > 12) secondBig++; });
    if (firstBig && !secondBig) return { order: 'dmy', sure: true, numeric };
    if (secondBig && !firstBig) return { order: 'mdy', sure: true, numeric };
    return { order: 'mdy', sure: numeric === 0, numeric };
  }
  const unitOf = (s) => { const t = String(s || '').toLowerCase(); return /\b(kgs?|kilos?|kilograms?)\b/.test(t) ? 'kg' : /\b(lbs?|pounds?)\b|#/.test(t) ? 'lb' : ''; };
  /**
   * A weight cell → { value, unit ('' when the cell does not say) } or null.
   * Reads 212.4, 212,4 (decimal comma), 1,212.4, "212.4 lb", "96.3kg", "15 st 2 lb".
   */
  function parseWeight(s) {
    const str = String(s == null ? '' : s).trim().toLowerCase();
    if (!str) return null;
    const st = /^(\d{1,2})\s*st(?:one)?s?\.?\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:lbs?|pounds?)?)?$/.exec(str);
    if (st) return { value: +st[1] * 14 + (st[2] ? +st[2] : 0), unit: 'lb' };
    const m = /^(-?\d[\d.,]*)\s*([a-z#]*)\.?$/.exec(str);
    if (!m) return null;
    let n = m[1];
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(n)) n = n.replace(/,/g, '');            // 1,212.4
    else if (/^\d+,\d{1,2}$/.test(n)) n = n.replace(',', '.');                   // 212,4
    else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(n)) n = n.replace(/\./g, '').replace(',', '.');   // 1.212,4
    const value = /^\d+(\.\d+)?$/.test(n) ? parseFloat(n) : NaN;
    if (!(value > 0)) return null;
    const unit = m[2] ? unitOf(m[2]) : '';
    return m[2] && !unit ? null : { value, unit };
  }

  // ── columns ────────────────────────────────────────────────────────────
  const NOT_WEIGHT = /goal|target|trend|change|diff|lean|muscle|bone|fat|water|bmi|height|visceral|protein|bmr|age|score/i;
  const WEIGHT_NAME = /weight|body ?mass|\bmass\b|peso|gewicht|poids|^(lbs?|kgs?|pounds|kilograms?)$/i;
  const DATE_NAME = /date|^day$|time|measured|recorded|^when$|created|weigh.?in/i;
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

  /**
   * Which column is the date, which is the weight, and in what unit. o: { order, unit } force a choice (the screen's
   * toggles); typedMedianLb is the owner's own typical weight, used to tell kg from lb when the file does not say.
   * -> { ok, error, header, dateCol, timeCol, weightCol, dateName, weightName, unit, unitSure, unitFrom, order, orderSure }
   */
  function detect(parsed, o) {
    const opt = o || {}, rows = (parsed && parsed.rows) || [];
    const out = { ok: false, error: '', header: false, dateCol: -1, timeCol: -1, weightCol: -1, dateName: '', weightName: '', unit: 'lb', unitSure: false, unitFrom: 'default', order: 'mdy', orderSure: true };
    if (!rows.length) { out.error = 'empty'; return out; }
    const width = Math.max.apply(null, rows.slice(0, 50).map((r) => r.length));
    const anyDate = (c) => !!(parseDate(c, 'mdy') || parseDate(c, 'dmy'));
    const head = rows[0].map((c) => String(c).replace(/^#/, '').trim());
    out.header = !rows[0].some(anyDate) && rows[0].some((c) => /[A-Za-z]/.test(c));
    const data = rows.slice(out.header ? 1 : 0, 200);
    const share = (col, test) => { const cells = data.map((r) => r[col]).filter((c) => c != null && c !== ''); return cells.length ? cells.filter(test).length / cells.length : 0; };

    // the date column: a header that says so and whose cells are dates; else the column with the most dates
    const dateShare = Array.from({ length: width }, (_, c) => share(c, anyDate));
    let dateCol = -1;
    if (out.header) dateCol = head.findIndex((h, c) => DATE_NAME.test(h) && dateShare[c] >= 0.6);
    if (dateCol < 0) { const best = Math.max.apply(null, dateShare); if (best >= 0.6) dateCol = dateShare.indexOf(best); }
    if (dateCol < 0) { out.error = 'no-date'; return out; }
    out.dateCol = dateCol; out.dateName = out.header ? head[dateCol] : 'column ' + (dateCol + 1);
    if (out.header) out.timeCol = head.findIndex((h, c) => c !== dateCol && /^time\b/i.test(h));

    // the weight column: a header that says weight (and is not a goal, a trend, fat mass ...); else the column whose numbers look most like weights
    const plausible = (c) => { const w = parseWeight(c); return !!w && w.value >= 20 && w.value <= MAX_LB; };
    const weightShare = Array.from({ length: width }, (_, c) => (c === dateCol || c === out.timeCol ? 0 : share(c, plausible)));
    let weightCol = -1;
    if (out.header) {
      const named = head.map((h, c) => c).filter((c) => c !== dateCol && WEIGHT_NAME.test(head[c]) && !NOT_WEIGHT.test(head[c]) && weightShare[c] >= 0.5);
      if (named.length) weightCol = named.find((c) => /^(body ?)?weight\b/i.test(head[c])) != null ? named.find((c) => /^(body ?)?weight\b/i.test(head[c])) : named[0];
    }
    if (weightCol < 0) {
      const cand = weightShare.map((s, c) => ({ s, c })).filter((x) => x.s >= 0.6 && !(out.header && NOT_WEIGHT.test(head[x.c])));
      if (cand.length) weightCol = cand.sort((a, b) => b.s - a.s || a.c - b.c)[0].c;
    }
    if (weightCol < 0) { out.error = 'no-weight'; return out; }
    out.weightCol = weightCol; out.weightName = out.header ? head[weightCol] : 'column ' + (weightCol + 1);

    // month first or day first
    const ord = detectOrder(data.map((r) => r[dateCol]));
    out.order = opt.order === 'dmy' || opt.order === 'mdy' ? opt.order : ord.order;
    out.orderSure = ord.sure;

    // the unit: what the file says (header, a unit column, the cells, a "#Units:" line), else the owner's own weights, else the size of the numbers
    const cells = data.map((r) => parseWeight(r[weightCol])).filter(Boolean);
    const cellUnits = cells.map((w) => w.unit).filter(Boolean);
    const unitCol = out.header ? head.findIndex((h) => /^units?$/i.test(h)) : -1;
    const colUnit = unitCol >= 0 ? unitOf((data.find((r) => unitOf(r[unitCol])) || [])[unitCol]) : '';
    const noteUnit = unitOf(((parsed.notes || []).find((n) => /unit/i.test(n) && unitOf(n)) || ''));
    const med = median(cells.map((w) => w.value));
    const say = (unit, from, sure) => { out.unit = unit; out.unitFrom = from; out.unitSure = sure; };
    if (out.header && unitOf(head[weightCol])) say(unitOf(head[weightCol]), 'the column name', true);
    else if (cellUnits.length) say(cellUnits.filter((u) => u === 'kg').length > cellUnits.length / 2 ? 'kg' : 'lb', 'the numbers', true);
    else if (colUnit) say(colUnit, 'the unit column', true);
    else if (noteUnit) say(noteUnit, 'the file', true);
    else if (opt.typedMedianLb > 0 && med > 0) {
      const asLb = Math.abs(Math.log(med / opt.typedMedianLb)), asKg = Math.abs(Math.log(med * LB_PER_KG / opt.typedMedianLb));
      say(asKg < asLb ? 'kg' : 'lb', 'your own weights', Math.min(asLb, asKg) < Math.log(1.3));
    } else if (med >= 181) say('lb', 'the size of the numbers', true);
    else if (med > 0 && med < 100) say('kg', 'the size of the numbers', true);
    else say('lb', 'a guess', false);
    if (opt.unit === 'kg' || opt.unit === 'lb') out.unit = opt.unit;
    out.ok = true;
    return out;
  }

  // ── the store ──────────────────────────────────────────────────────────
  /** Whatever is stored → { 'YYYY-MM-DD': lbs }: real days, 60-700 lb, one decimal, the newest MAX_DAYS days. */
  function normalizeStore(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(raw).filter((k) => isDk(k) && typeof raw[k] === 'number' && raw[k] >= MIN_LB && raw[k] <= MAX_LB).sort().slice(-MAX_DAYS).forEach((k) => { out[k] = round1(raw[k]); });
    return out;
  }

  // ── the dry run ────────────────────────────────────────────────────────
  /**
   * o = { text, todayDk, typed: [dk, ...] days that already hold a weight the owner typed, imported: the current store,
   *       unit, order (forced by the screen's toggles), typedMedianLb }
   * -> { ok, error, detect, rowsRead, add: [{ dk, lbs }], update: [{ dk, lbs, was }], skipped: [{ reason, label, count, samples }],
   *      skippedCount, range: { from, to } | null }
   * Nothing is written. add / update are oldest first; a skipped sample is "line N: the row as it was in the file".
   */
  function plan(o) {
    const opt = o || {};
    let parsed = parseCsv(opt.text);
    let det = detect(parsed, opt);
    // a typed list whose dates hold a comma ("Nov 3, 2026 212.4") is not a comma file: read it as a list
    if (!det.ok && det.error !== 'empty') { const p2 = parseCsv(opt.text, true), d2 = detect(p2, opt); if (d2.ok) { parsed = p2; det = d2; } }
    const res = { ok: false, error: det.error, detect: det, rowsRead: 0, add: [], update: [], skipped: [], skippedCount: 0, range: null };
    if (!det.ok) return res;
    const typed = new Set(Array.isArray(opt.typed) ? opt.typed : (opt.typed instanceof Set ? [...opt.typed] : []));
    const have = normalizeStore(opt.imported);
    const today = isDk(opt.todayDk) ? opt.todayDk : '9999-12-31';
    const skips = new Map();
    const skip = (reason, i) => {
      const g = skips.get(reason) || { reason, label: REASONS[reason], count: 0, samples: [] };
      g.count++;
      if (g.samples.length < 3) g.samples.push('line ' + parsed.lines[i] + ': ' + parsed.rows[i].join(parsed.delimiter === '\t' ? ' | ' : parsed.delimiter + ' ').slice(0, 80));
      skips.set(reason, g);
    };
    const byDay = new Map();   // dk → { lbs, time, i }
    const first = det.header ? 1 : 0;
    for (let i = first; i < parsed.rows.length; i++) {
      res.rowsRead++;
      if (res.rowsRead > MAX_ROWS) { skip('too-many', i); continue; }
      const r = parsed.rows[i];
      const d = parseDate(r[det.dateCol], det.order);
      if (!d) { skip('bad-date', i); continue; }
      const w = parseWeight(r[det.weightCol]);
      if (!w) { skip('bad-weight', i); continue; }
      const lbs = round1(w.value * ((w.unit || det.unit) === 'kg' ? LB_PER_KG : 1));
      if (!(lbs >= MIN_LB && lbs <= MAX_LB)) { skip('range', i); continue; }
      if (d.dk > today) { skip('future', i); continue; }
      const time = d.time != null ? d.time : (det.timeCol >= 0 ? timeOf(r[det.timeCol]) : null);
      const cur = byDay.get(d.dk);
      if (!cur) { byDay.set(d.dk, { lbs, time, i }); continue; }
      // one weigh-in a day: the earliest by time; with no times, the first in the file
      if (time != null && cur.time != null && time < cur.time) { skip('dup', cur.i); byDay.set(d.dk, { lbs, time, i }); }
      else skip('dup', i);
    }
    [...byDay.keys()].sort().forEach((dk) => {
      const row = byDay.get(dk);
      if (typed.has(dk)) skip('typed', row.i);
      else if (have[dk] === row.lbs) skip('same', row.i);
      else if (have[dk] != null) res.update.push({ dk, lbs: row.lbs, was: have[dk] });
      else res.add.push({ dk, lbs: row.lbs });
    });
    const order = Object.keys(REASONS);
    res.skipped = [...skips.values()].sort((a, b) => order.indexOf(a.reason) - order.indexOf(b.reason));
    res.skippedCount = res.skipped.reduce((s, g) => s + g.count, 0);
    const all = res.add.concat(res.update).map((x) => x.dk).sort();
    res.range = all.length ? { from: all[0], to: all[all.length - 1] } : null;
    res.ok = true;
    return res;
  }
  /** Write a plan into the store: its adds and updates, nothing else. Returns the new store (the old one is not changed). */
  function apply(store, p) {
    const next = normalizeStore(store);
    ((p && p.add) || []).concat((p && p.update) || []).forEach((x) => { if (x && isDk(x.dk) && x.lbs >= MIN_LB && x.lbs <= MAX_LB) next[x.dk] = round1(x.lbs); });
    return normalizeStore(next);
  }

  const api = { LB_PER_KG, MIN_LB, MAX_LB, MAX_ROWS, MAX_DAYS, REASONS, isDk, delimiterOf, parseCsv, timeOf, parseDate, detectOrder, parseWeight, detect, normalizeStore, plan, apply };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWeightImport = api;
})(typeof window !== 'undefined' ? window : null);
