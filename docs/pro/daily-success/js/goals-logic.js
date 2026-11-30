/**
 * goals-logic.js - persistent goals and the first-of-month review (audit 2026-11-29, expansion 4), the pure half.
 * The screen is goals-ui.js. window.NBDGoals + module.exports (tests).
 *
 * Until now this month's Big 3, the 90-day vision and the long-term why were five fields on ONE day's page. A new page
 * started empty and copied nothing forward, so they were write-once notes nobody measured. They now live in one store
 * (localStorage nbd_ds_goals):
 *
 *   { v: 1,
 *     vision: { text, dk, at },     dk = the day the 90 days started; at = ms of the last hand edit (0 = taken from old pages)
 *     why:    { text, at },
 *     months: { 'YYYY-MM': { big3: { fin, phys, pers }, at, review: null | { marks: { fin, phys, pers }, note, at } } } }
 *
 * Rules:
 *   - Carry forward: a month with no Big 3 of its own shows the latest earlier month that has one (big3For says where from).
 *     The vision and the why are one value each, so every day and every month shows them.
 *   - Old pages are never rewritten. Their g-fin / g-phys / g-pers / g-vis / g-why values are read (fromPages) and absorbed
 *     into the store while the store's copy has never been edited by hand (at = 0). A hand-edited entry is never replaced
 *     by a page value. variants() lists older wording still sitting on day pages, so nothing typed before is out of reach.
 *   - First-of-month review: once the month has turned, reviewDue() asks for the month just finished until it is saved:
 *     what was set (hit / partly / missed), what happened (monthStats), and next month's Big 3.
 */
(function (root) {
  'use strict';

  const KEYS = ['fin', 'phys', 'pers'];
  const LABEL = { fin: 'Financial', phys: 'Physical', pers: 'Personal' };
  const PAGE_KEY = { fin: 'g-fin', phys: 'g-phys', pers: 'g-pers', vision: 'g-vis', why: 'g-why' };
  const MARKS = ['hit', 'part', 'miss'];
  const MARK_LABEL = { hit: 'Hit', part: 'Partly', miss: 'Missed' };
  const MAX_TEXT = 4000, MAX_NOTE = 1000, MAX_MONTHS = 120, VISION_DAYS = 90;
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  // ── dates ──────────────────────────────────────────────────────────────
  function isDk(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
    if (!m) return false;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  }
  function isYm(s) { const m = /^(\d{4})-(\d{2})$/.exec(String(s == null ? '' : s)); return !!m && +m[2] >= 1 && +m[2] <= 12; }
  const ymOf = (dk) => (isDk(dk) ? String(dk).slice(0, 7) : '');
  function addMonths(ym, n) {
    if (!isYm(ym)) return '';
    const t = +ym.slice(0, 4) * 12 + (+ym.slice(5) - 1) + (Number(n) || 0);
    return String(Math.floor(t / 12)).padStart(4, '0') + '-' + String(t % 12 + 1).padStart(2, '0');
  }
  const monthLabel = (ym, short) => (isYm(ym) ? MONTH_NAMES[+ym.slice(5) - 1] + (short ? '' : ' ' + ym.slice(0, 4)) : '');
  const toDate = (dk) => { const [y, m, d] = String(dk).split('-').map(Number); return new Date(y, m - 1, d); };
  const fmtDk = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const addDays = (dk, n) => { const d = toDate(dk); d.setDate(d.getDate() + n); return fmtDk(d); };
  const daysBetween = (a, b) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000);   // rounded: a DST day is 23 or 25 h
  const lastDayOf = (ym) => fmtDk(new Date(+ym.slice(0, 4), +ym.slice(5), 0));

  // ── the store ──────────────────────────────────────────────────────────
  /** Text as stored: line ends unified, capped, trailing space dropped; nothing but space is ''. */
  function clean(v, max) {
    const s = String(v == null ? '' : v).replace(/\r\n?/g, '\n').slice(0, max || MAX_TEXT);
    return s.trim() ? s.replace(/\s+$/, '') : '';
  }
  const stamp = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
  function normBig3(b) { const x = b && typeof b === 'object' ? b : {}; return { fin: clean(x.fin), phys: clean(x.phys), pers: clean(x.pers) }; }
  const hasText = (b) => !!(b && KEYS.some((k) => b[k]));
  function normReview(r) {
    if (!r || typeof r !== 'object') return null;
    const at = stamp(r.at);
    if (!at) return null;
    const m = r.marks && typeof r.marks === 'object' ? r.marks : {};
    const marks = {};
    KEYS.forEach((k) => { marks[k] = MARKS.indexOf(m[k]) >= 0 ? m[k] : ''; });
    return { marks, note: clean(r.note, MAX_NOTE), at };
  }
  /** Whatever is stored (or synced) → the shape above. Never trusts shape. */
  function normalize(raw) {
    const x = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const src = x.months && typeof x.months === 'object' && !Array.isArray(x.months) ? x.months : {};
    const months = {};
    Object.keys(src).filter(isYm).sort().slice(-MAX_MONTHS).forEach((ym) => {
      const m = src[ym] && typeof src[ym] === 'object' ? src[ym] : {};
      const entry = { big3: normBig3(m.big3), at: stamp(m.at), review: normReview(m.review) };
      if (hasText(entry.big3) || entry.review || entry.at) months[ym] = entry;
    });
    const v = x.vision && typeof x.vision === 'object' ? x.vision : {};
    const w = x.why && typeof x.why === 'object' ? x.why : {};
    const vt = clean(v.text);
    return { v: 1, vision: { text: vt, dk: vt && isDk(v.dk) ? v.dk : '', at: stamp(v.at) }, why: { text: clean(w.text), at: stamp(w.at) }, months };
  }

  // ── old pages ──────────────────────────────────────────────────────────
  // Oldest first; pages of one day in entry order, so "the last one wins" is the newest entry of the newest day.
  function pageOrder(pages) {
    return (Array.isArray(pages) ? pages : []).map((p, i) => ({ p, i })).filter((x) => x.p && !x.p.deleted && isDk(x.p.dk))
      .sort((a, b) => (a.p.dk < b.p.dk ? -1 : a.p.dk > b.p.dk ? 1 : ((Number(a.p.suf) || 1) - (Number(b.p.suf) || 1)) || a.i - b.i));
  }
  /**
   * What the day pages hold: per month the latest non-empty Financial / Physical / Personal line, and the latest non-empty
   * vision and why of all. The vision's dk is the first day its current wording was written (the start of its 90 days).
   */
  function fromPages(pages) {
    const out = { months: {}, vision: { text: '', dk: '' }, why: { text: '', dk: '' } };
    pageOrder(pages).forEach(({ p }) => {
      const d = p.data && typeof p.data === 'object' ? p.data : {};
      const ym = ymOf(p.dk);
      KEYS.forEach((k) => {
        const t = clean(d[PAGE_KEY[k]]);
        if (t) { if (!out.months[ym]) out.months[ym] = { fin: '', phys: '', pers: '' }; out.months[ym][k] = t; }
      });
      const v = clean(d[PAGE_KEY.vision]);
      if (v && v !== out.vision.text) out.vision = { text: v, dk: p.dk };
      const w = clean(d[PAGE_KEY.why]);
      if (w && w !== out.why.text) out.why = { text: w, dk: p.dk };
    });
    return out;
  }
  /**
   * Bring page values into the store without ever replacing a hand edit. Safe to run on every load and after every cloud
   * merge: the same pages give the same store. -> { store, changed }
   */
  function absorb(store, pages) {
    const s = normalize(store), f = fromPages(pages);
    let changed = false;
    Object.keys(f.months).forEach((ym) => {
      const cur = s.months[ym];
      if (cur && cur.at) return;
      const next = normBig3(f.months[ym]);
      if (!cur || KEYS.some((k) => cur.big3[k] !== next[k])) { s.months[ym] = { big3: next, at: 0, review: cur ? cur.review : null }; changed = true; }
    });
    if (!s.vision.at && f.vision.text && (s.vision.text !== f.vision.text || s.vision.dk !== f.vision.dk)) { s.vision = { text: f.vision.text, dk: f.vision.dk, at: 0 }; changed = true; }
    if (!s.why.at && f.why.text && s.why.text !== f.why.text) { s.why = { text: f.why.text, at: 0 }; changed = true; }
    return { store: normalize(s), changed };
  }
  /**
   * Older wording still on the day pages that the store does not show: the month's Big 3 lines, and any vision / why.
   * Newest first. -> [{ key, label, text, dk }]
   */
  function variants(pages, store, ym) {
    const s = normalize(store), cur = big3For(s, ym).big3;
    const seen = new Map();
    const note = (key, label, text, now, dk) => { if (text && text !== now) seen.set(key + '|' + text, { key, label, text, dk }); };
    pageOrder(pages).forEach(({ p }) => {
      const d = p.data && typeof p.data === 'object' ? p.data : {};
      if (ymOf(p.dk) === ym) KEYS.forEach((k) => note(k, LABEL[k], clean(d[PAGE_KEY[k]]), cur[k], p.dk));
      note('vision', '90-day vision', clean(d[PAGE_KEY.vision]), s.vision.text, p.dk);
      note('why', 'Long-term why', clean(d[PAGE_KEY.why]), s.why.text, p.dk);
    });
    return [...seen.values()].sort((a, b) => (a.dk < b.dk ? 1 : a.dk > b.dk ? -1 : 0));
  }

  // ── reading ────────────────────────────────────────────────────────────
  /**
   * The Big 3 a month shows. -> { ym, big3, own, carriedFrom, empty }
   * own: the month has its own entry (text, or cleared by hand). Otherwise the latest earlier own month is carried.
   */
  function big3For(store, ym) {
    const months = (store && store.months) || {};
    const isOwn = (m) => !!(m && (m.at || hasText(m.big3)));
    const mine = months[ym];
    if (isOwn(mine)) return { ym, big3: normBig3(mine.big3), own: true, carriedFrom: null, empty: !hasText(mine.big3) };
    const prev = Object.keys(months).filter((k) => isYm(k) && k < ym && isOwn(months[k])).sort().pop();
    if (prev && hasText(months[prev].big3)) return { ym, big3: normBig3(months[prev].big3), own: false, carriedFrom: prev, empty: false };
    return { ym, big3: { fin: '', phys: '', pers: '' }, own: false, carriedFrom: null, empty: true };
  }
  /** Where the 90 days stand. -> { day, of, left, over, startDk, endDk } or null (no vision, or no start day). */
  function visionClock(store, todayDk) {
    const v = store && store.vision;
    if (!v || !v.text || !isDk(v.dk) || !isDk(todayDk)) return null;
    const day = daysBetween(v.dk, todayDk) + 1;   // day 1 is the day it was set
    if (day < 1) return null;                     // "set in the future" (a clock change): no count
    return { day, of: VISION_DAYS, left: Math.max(0, VISION_DAYS - day), over: day > VISION_DAYS, startDk: v.dk, endDk: addDays(v.dk, VISION_DAYS - 1) };
  }

  // ── writing (each returns a new normalized store) ──────────────────────
  /** Set lines of a month's Big 3. A line not in the patch keeps what the month showed (a carried line included). */
  function setBig3(store, ym, patch, nowMs) {
    const s = normalize(store);
    if (!isYm(ym)) return s;
    const next = big3For(s, ym).big3;
    KEYS.forEach((k) => { if (patch && typeof patch[k] === 'string') next[k] = patch[k]; });
    const cur = s.months[ym];
    s.months[ym] = { big3: normBig3(next), at: stamp(nowMs) || 1, review: cur ? cur.review : null };
    return normalize(s);
  }
  /** Set the vision. A wording fix keeps the 90-day clock; a first vision, or restart = true, starts it on todayDk. */
  function setVision(store, text, nowMs, todayDk, restart) {
    const s = normalize(store), t = clean(text);
    const keep = !!(s.vision.text && s.vision.dk && !restart);
    s.vision = { text: t, dk: t ? (keep ? s.vision.dk : (isDk(todayDk) ? todayDk : '')) : '', at: stamp(nowMs) || 1 };
    return s;
  }
  function setWhy(store, text, nowMs) {
    const s = normalize(store);
    s.why = { text: clean(text), at: stamp(nowMs) || 1 };
    return s;
  }

  // ── the first-of-month review ──────────────────────────────────────────
  /** Is the review of the month just finished still open? -> { ym, done, due } */
  function reviewDue(store, todayDk) {
    if (!isDk(todayDk)) return { ym: '', done: false, due: false };
    const s = normalize(store), ym = addMonths(ymOf(todayDk), -1);
    const done = !!(s.months[ym] && s.months[ym].review);
    return { ym, done, due: !done && !big3For(s, ym).empty };
  }
  /** Save a month's review. The month keeps (and now owns) the Big 3 it was showing, carried lines included. */
  function saveReview(store, ym, r, nowMs) {
    const s = normalize(store);
    if (!isYm(ym)) return s;
    const cur = s.months[ym];
    const at = stamp(nowMs) || 1;
    s.months[ym] = { big3: big3For(s, ym).big3, at: (cur && cur.at) || at, review: normReview({ marks: r && r.marks, note: r && r.note, at }) };
    return normalize(s);
  }
  /** -> { hit, part, miss, rated, of } over the lines that have text. */
  function score(big3, review) {
    const b = normBig3(big3), m = (review && review.marks) || {};
    const lines = KEYS.filter((k) => b[k]);
    const n = (mark) => lines.filter((k) => m[k] === mark).length;
    return { hit: n('hit'), part: n('part'), miss: n('miss'), rated: lines.filter((k) => MARKS.indexOf(m[k]) >= 0).length, of: lines.length };
  }

  /**
   * What happened in a month, from what the tracker already keeps. Past months are whole; the current month stops at today.
   * o = { ym, todayDk, pages, floors: [{ id, label }], sessions, weights: [{ dk, lbs }], weeks: { 'YYYY-MM-DD': weeklyReview } }
   * -> { ym, from, to, days, logged, floors: null | { fullDays, workdays, rows: [{ label, hit, of }] }, workouts,
   *      weight: null | { start, end, change, count }, weeks: [{ dk, pct, fullDays, scary, scaryDone }], hard: { set, done }, wins: [{ dk, text }] }
   * Floors count the way the Sunday review does: Mon-Sat are the required days, a met Sunday still counts as a full day.
   */
  function monthStats(o) {
    const x = o || {}, ym = x.ym;
    const empty = { ym: ym || '', from: '', to: '', days: 0, logged: 0, floors: null, workouts: 0, weight: null, weeks: [], hard: { set: 0, done: 0 }, wins: [] };
    if (!isYm(ym)) return empty;
    const from = ym + '-01', last = lastDayOf(ym);
    const to = isDk(x.todayDk) && x.todayDk < last ? x.todayDk : last;
    if (to < from) return Object.assign(empty, { from, to: from });
    const days = [];
    for (let dk = from; dk <= to; dk = addDays(dk, 1)) days.push(dk);
    const inMonth = pageOrder(x.pages).filter(({ p }) => p.dk >= from && p.dk <= to);

    const fl = (Array.isArray(x.floors) ? x.floors : []).filter((f) => f && f.id != null);
    const met = new Map();
    inMonth.forEach(({ p }) => {
      const set = met.get(p.dk) || new Set(), d = p.data || {};
      fl.forEach((f) => { if (d['floormet-' + f.id] === '1') set.add(String(f.id)); });
      met.set(p.dk, set);
    });
    const has = (dk, id) => !!(met.get(dk) && met.get(dk).has(String(id)));
    const workdays = days.filter((dk) => toDate(dk).getDay() !== 0);
    const floors = fl.length ? {
      fullDays: days.filter((dk) => fl.every((f) => has(dk, f.id))).length, workdays: workdays.length,
      rows: fl.map((f) => ({ label: String(f.label == null ? f.id : f.label), hit: workdays.filter((dk) => has(dk, f.id)).length, of: workdays.length })),
    } : null;

    const workouts = (Array.isArray(x.sessions) ? x.sessions : []).filter((s) => s && !s.deleted && s.finishedAt && isDk(s.date) && s.date >= from && s.date <= to).length;

    const pts = (Array.isArray(x.weights) ? x.weights : []).filter((w) => w && isDk(w.dk) && w.dk >= from && w.dk <= to && Number(w.lbs) > 0)
      .sort((a, b) => (a.dk < b.dk ? -1 : a.dk > b.dk ? 1 : 0));
    const weight = pts.length ? { start: pts[0].lbs, end: pts[pts.length - 1].lbs, change: pts.length > 1 ? Math.round((pts[pts.length - 1].lbs - pts[0].lbs) * 10) / 10 : null, count: pts.length } : null;

    const all = x.weeks && typeof x.weeks === 'object' ? x.weeks : {};
    const keys = Object.keys(all).filter(isDk).sort();
    const weeks = [];
    keys.forEach((dk, i) => {
      if (dk < from || dk > to) return;
      const w = all[dk] || {}, nextW = all[keys[i + 1]] || {};
      const numOrNull = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
      const scary = clean(w.scary, 200);
      // a week's hard thing is marked done (or not) in the NEXT review saved
      weeks.push({ dk, pct: numOrNull(w.pct), fullDays: numOrNull(w.fullDays), scary, scaryDone: scary && typeof nextW.lastDone === 'boolean' ? nextW.lastDone : null });
    });
    const hard = { set: weeks.filter((w) => w.scary).length, done: weeks.filter((w) => w.scary && w.scaryDone === true).length };

    const wins = inMonth.map(({ p }) => ({ dk: p.dk, text: clean((p.data || {})['l-win'], 300) })).filter((w) => w.text).reverse().slice(0, 5);

    return { ym, from, to, days: days.length, logged: new Set(inMonth.map(({ p }) => p.dk)).size, floors, workouts, weight, weeks, hard, wins };
  }
  /** monthStats as the rows the review shows. -> [{ label, value }] (only rows that have something to say) */
  function statLines(st) {
    const s = st || {}, rows = [];
    if (!s.days) return rows;
    rows.push({ label: 'Days logged', value: s.logged + ' of ' + s.days });
    if (s.floors) rows.push({ label: 'Every floor met', value: s.floors.fullDays + ' day' + (s.floors.fullDays === 1 ? '' : 's') + ' (' + s.floors.workdays + ' workdays)' });
    rows.push({ label: 'Workouts', value: String(s.workouts) });
    if (s.weight) {
      const c = s.weight.change;
      rows.push({ label: 'Weight', value: s.weight.change == null ? s.weight.end.toFixed(1) + ' lb (one weigh-in)'
        : s.weight.start.toFixed(1) + ' → ' + s.weight.end.toFixed(1) + ' lb (' + (c === 0 ? 'no change' : (c < 0 ? 'down ' : 'up ') + Math.abs(c).toFixed(1)) + ')' });
    }
    if (s.weeks && s.weeks.length) rows.push({ label: 'Weekly reviews', value: s.weeks.length + ' saved' + (s.hard.set ? ' · hard things done ' + s.hard.done + ' of ' + s.hard.set : '') });
    return rows;
  }

  const api = { KEYS, LABEL, PAGE_KEY, MARKS, MARK_LABEL, MAX_TEXT, MAX_NOTE, VISION_DAYS, isDk, isYm, ymOf, addMonths, monthLabel, addDays,
    clean, normalize, fromPages, absorb, variants, big3For, visionClock, setBig3, setVision, setWhy, reviewDue, saveReview, score, monthStats, statLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDGoals = api;
})(typeof window !== 'undefined' ? window : null);
