/**
 * quickjump-logic.js — the pure half of "jump anywhere" (audit M6 / M7 and the ?go= links of Q1, 2026-11-09).
 *
 * One registry of places in Daily Success. It drives the ?go= / #go= deep links (the NBD OS widget and the Coach link to them), the Go
 * sheet's "Go to" list, and the section chip row under the Today bar. Also here: date words ("yesterday", "nov 7", "fri"), the field
 * labels, and the text search that lists hits newest day first. No DOM, no storage: quickjump-ui.js renders and opens things.
 */
(function (root) {
  'use strict';

  // id, label, group, keywords. `link` marks the ones a ?go= link may name.
  const DESTS = [
    { id: 'today', label: 'Today', group: 'go', link: true, keywords: ['day', 'now', 'page', 'open today'] },
    { id: 'floors', label: 'Floors', group: 'go', link: true, keywords: ['score', 'tick', 'habits', 'daily floors'] },
    { id: 'food', label: 'Food', group: 'go', link: true, keywords: ['diet', 'protein', 'calories', 'meal', 'macros', 'eat'] },
    { id: 'workout', label: 'Workout', group: 'go', link: true, keywords: ['train', 'coach', 'lift', 'gym', 'exercise', 'start'] },
    { id: 'weigh', label: 'Weigh-in', group: 'go', link: false, keywords: ['weight', 'body', 'scale'] },
    { id: 'wrap', label: 'Wrap up the day', group: 'go', link: true, keywords: ['wrap-up', 'evening', 'journal', 'end of day', 'reflect'] },
    { id: 'review', label: 'Sunday review', group: 'go', link: true, keywords: ['week', 'weekly', 'scorecard'] },
    { id: 'reviews', label: 'Past reviews', group: 'go', link: false, keywords: ['old reviews', 'hard thing', 'follow-through', 'weeks'] },
    { id: 'money', label: 'Money', group: 'go', link: true, keywords: ['revenue', 'budget', 'cash', 'expenses'] },
    { id: 'measure', label: 'Measurements', group: 'go', link: false, keywords: ['body', 'chest', 'waist', 'photos'] },
    { id: 'notebook', label: 'Notebook', group: 'go', link: false, keywords: ['pages', 'days', 'history', 'deleted'] },
    { id: 'data', label: 'Download my data', group: 'go', link: false, keywords: ['export', 'backup', 'csv'] },
    { id: 'appearance', label: 'Appearance', group: 'go', link: false, keywords: ['theme', 'font', 'colors', 'look'] },
    { id: 'customize', label: 'Customize', group: 'go', link: false, keywords: ['settings', 'goals', 'floors setup'] },
    { id: 'dash', label: 'Dashboard', group: 'go', link: true, keywords: ['dash', 'home', 'overview', 'stats'] },
    { id: 'crm', label: 'Back to the CRM', group: 'go', link: false, keywords: ['nbd pro', 'leads', 'dashboard'] },
  ];

  // The section chip row under the Today bar: label, and the selector that finds the section on the day page.
  const CHIPS = [
    { id: 'floors', label: 'Floors', sel: '#day-score-wrap' },
    { id: 'food', label: 'Food', sel: '.pc[data-sec="diet"]' },
    { id: 'train', label: 'Train', sel: '.pc[data-sec="fitness"]' },
    { id: 'body', label: 'Body', sel: '.pc[data-sec="pr"]' },
    { id: 'wins', label: 'Wins', sel: '.pc[data-sec="log"]' },
    { id: 'wrap', label: 'Wrap-up', sel: '.eod-wrap' },
    { id: 'habits', label: 'Habits', sel: '.pc[data-sec="habits"]' },
  ];

  const LINKS = DESTS.filter((d) => d.link).map((d) => d.id);

  /** The target a ?go= or #go= link names ('' when none, unknown, or junk). The router's own hashes (#dash, #day-1, #ov-coach) are not links. */
  function parseGo(search, hash) {
    const pick = (s, re) => { const m = re.exec(String(s || '')); return m ? m[1].toLowerCase() : ''; };
    const id = pick(search, /[?&]go=([A-Za-z-]{1,16})(?:&|#|$)/) || pick(hash, /^#?(?:.*&)?go=([A-Za-z-]{1,16})(?:&|$)/);
    return LINKS.indexOf(id) >= 0 ? id : '';
  }

  /** Go-to destinations matching what was typed: label starts, then label contains, then keywords. Empty -> all places. */
  function filterDests(q) {
    const n = String(q || '').trim().toLowerCase();
    const list = DESTS.filter((d) => d.group === 'go');
    if (!n) return list.slice();
    const score = (d) => {
      const lab = d.label.toLowerCase();
      if (lab.indexOf(n) === 0 || d.id.indexOf(n) === 0) return 0;
      if (lab.indexOf(n) > 0) return 1;
      if (d.keywords.some((k) => k.indexOf(n) === 0)) return 2;
      if (d.keywords.some((k) => k.indexOf(n) > -1)) return 3;
      return 9;
    };
    return list.map((d, i) => ({ d, s: score(d), i })).filter((x) => x.s < 9).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.d);
  }

  // ── dates ──────────────────────────────────────────────────────────────────────
  const pad = (n) => String(n).padStart(2, '0');
  const isDk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const fromDk = (dk) => { const [y, m, d] = dk.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const toDk = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const valid = (y, m, d) => { const t = new Date(y, m - 1, d, 12); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d; };
  const nameIndex = (list, s) => { if (s.length < 3) return -1; return list.findIndex((n) => n.indexOf(s) === 0); };

  /** A date word -> 'YYYY-MM-DD', or null. today, yesterday, a weekday (its most recent day), "nov 7" / "november 7" / "11/7" (this year, or last when still ahead), 2026-11-07. */
  function dateWord(q, todayDk) {
    const s = String(q || '').trim().toLowerCase();
    if (!s || !isDk(todayDk)) return null;
    const today = fromDk(todayDk), ty = today.getFullYear();
    if (s === 'today') return todayDk;
    if (s === 'yesterday') return toDk(new Date(today.getTime() - 86400000));
    if (isDk(s)) { const [y, m, d] = s.split('-').map(Number); return valid(y, m, d) ? s : null; }
    const wd = nameIndex(WEEKDAYS, s);
    if (wd >= 0) { const back = (today.getDay() - wd + 7) % 7; return toDk(new Date(today.getTime() - back * 86400000)); }
    let m = null, d = null;
    let r = /^([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?$/.exec(s);
    if (r) { const mi = nameIndex(MONTHS, r[1]); if (mi >= 0) { m = mi + 1; d = +r[2]; } }
    if (m == null) { r = /^(\d{1,2})\/(\d{1,2})$/.exec(s); if (r) { m = +r[1]; d = +r[2]; } }
    if (m == null || !valid(ty, m, d)) return null;
    const cand = new Date(ty, m - 1, d, 12);
    return toDk(cand.getTime() > today.getTime() ? new Date(ty - 1, m - 1, d, 12) : cand);
  }

  // ── field labels and text search ──────────────────────────────────────────────
  const LABELS = {
    'l-win': 'Win', 'l-les': 'Lesson', 'l-ov': 'Overall', 'l-en': 'Energy', 'l-fo': 'Focus',
    'ms-nonneg': 'Non-negotiable', 'ms-mantra': 'Mantra', 'reg-notes': 'Schedule notes', 'diet-notes': 'Diet notes',
    'fit-focus': 'Training focus', 'fit-pre': 'Pre-workout', 'fit-dur': 'Workout length', 'fit-notes': 'Workout notes', 'fit-int': 'Intensity', 'fit-rate': 'Rating', 'bm-notes': 'Body notes',
    'g-fin': 'Financial goal', 'g-pers': 'Personal goal', 'g-phys': 'Physical goal', 'g-sun': 'Sunday goal', 'g-vis': 'Vision', 'g-why': 'Why',
    'journal-intention': 'Intention', 'journal-note': 'Journal note', 's-territory': 'Territory', 's-weather': 'Weather',
  };
  function fieldLabel(key) {
    const k = String(key || '');
    if (LABELS[k]) return LABELS[k];
    const t = k.replace(/[-_]+/g, ' ').replace(/\s*\d+\s*/g, ' ').trim();
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Note';
  }
  // not words Jo typed: floor ticks, habit cells, macro numbers, stamps, the exercise-log mirror
  const SKIP = /^(floormet-|habit-|diet-m\d+-(p|c|f|cal|items)$|ex-\d|.*-stamp$|bm-(wt|bf|chest|waist|arms|legs)$|s-(doors|hours|revenue)$|pr-)/;

  /**
   * Text hits for q across the pages, newest day first (then the later entry). Each hit:
   *   { pi (index into pages), dk, key (the data-k field), label (field label), pageLabel, text (short preview around the match) }
   * Returns { hits (capped, default 20), total }. A query under two characters finds nothing.
   */
  function searchNotes(pages, q, opt) {
    const o = opt || {};
    const needle = String(q || '').trim().toLowerCase();
    if (needle.length < 2) return { hits: [], total: 0 };
    const cap = o.cap > 0 ? o.cap : 20;
    const all = [];
    (pages || []).forEach((p, pi) => {
      if (!p || !p.data) return;
      Object.keys(p.data).forEach((key) => {
        const v = p.data[key];
        if (typeof v !== 'string' || !v || SKIP.test(key)) return;
        const at = v.toLowerCase().indexOf(needle);
        if (at < 0) return;
        const from = Math.max(0, at - 24);
        const text = (from > 0 ? '…' : '') + v.slice(from, from + 80).replace(/\s+/g, ' ');
        all.push({ source: 'page', pi, dk: isDk(p.dk) ? p.dk : '', suf: Number(p.suf) || 1, key, label: fieldLabel(key), pageLabel: typeof o.label === 'function' ? o.label(p) : (p.name || p.dk || ''), text: text.length > 88 ? text.slice(0, 88) : text });
      });
    });
    all.sort((a, b) => (a.dk === b.dk ? b.suf - a.suf : a.dk < b.dk ? 1 : -1));
    return { hits: all.slice(0, cap), total: all.length };
  }

  // ── search beyond the day pages (2026-11-29): wrap-ups, workouts, weekly reviews ────────────────
  // The same hit shape as searchNotes plus `source` ('wrap' | 'workout' | 'liftnote' | 'review') and `sourceLabel`, newest day first.
  // Each takes the store as its owning module hands it over; nothing here reads storage, and nothing is ever written.
  const SOURCES = { page: 'Day page', wrap: 'Wrap-up', workout: 'Workout', liftnote: 'Lift note', review: 'Review' };
  const needleOf = (q) => { const n = String(q || '').trim().toLowerCase(); return n.length < 2 ? '' : n; };
  /** A short preview around the match (the whole text when it is short), on one line. */
  function preview(v, at, n) {
    const max = n > 0 ? n : 120, s = String(v).replace(/\s+/g, ' ');
    if (s.length <= max) return s;
    const from = Math.max(0, Math.min(at - 24, s.length - max));
    return (from > 0 ? '…' : '') + s.slice(from, from + max) + (from + max < s.length ? '…' : '');
  }
  const newestFirst = (a, b) => (a.dk === b.dk ? 0 : a.dk < b.dk ? 1 : -1);
  const capped = (all, o) => ({ hits: all.slice(0, o && o.cap > 0 ? o.cap : 5), total: all.length });
  function textHits(source, dk, fields, needle, out) {
    fields.forEach(([key, label, v]) => {
      if (typeof v !== 'string' || !v) return;
      const at = v.toLowerCase().indexOf(needle);
      if (at >= 0) out.push({ source, sourceLabel: SOURCES[source], dk, key, label, text: preview(v, at) });
    });
  }

  /** Evening wrap-ups ({ 'YYYY-MM-DD': { win, tomorrow, body, skipped } }): the win and tomorrow's non-negotiable. A skipped night has no words. */
  function searchEod(map, q, opt) {
    const needle = needleOf(q), all = [];
    if (!needle || !map || typeof map !== 'object') return { hits: [], total: 0 };
    Object.keys(map).forEach((dk) => {
      const r = map[dk];
      if (!isDk(dk) || !r || typeof r !== 'object' || r.skipped) return;
      textHits('wrap', dk, [['win', 'Win', r.win], ['tomorrow', 'Tomorrow', r.tomorrow]], needle, all);
    });
    return capped(all.sort(newestFirst), opt);
  }

  /** Saved weekly reviews ({ 'YYYY-MM-DD': { scary, kept, bailed } }): the hard thing and the promise audit. */
  function searchReviews(weeks, q, opt) {
    const needle = needleOf(q), all = [];
    if (!needle || !weeks || typeof weeks !== 'object') return { hits: [], total: 0 };
    Object.keys(weeks).forEach((dk) => {
      const r = weeks[dk];
      if (!isDk(dk) || !r || typeof r !== 'object') return;
      textHits('review', dk, [['scary', 'Hard thing', r.scary], ['kept', 'Kept', r.kept], ['bailed', 'Bailed', r.bailed]], needle, all);
    });
    return capped(all.sort(newestFirst), opt);
  }

  /**
   * Lifts by name. `lifts` is one row per lift ever finished: { exId, name, dk (the last day it was done), text (that day's sets),
   * count (days it was done), id (that session) }, built by the UI from the Workout Coach's own history functions. Every word typed
   * has to be in the lift's name or id, in any order ("romanian deadlift", "deadlift rom", "rdl", "db bench"). One hit per lift: the
   * LAST time it was done, newest first.
   * `notes` ({ exId: { dk: text } }, the per-lift notes) are searched for the words as a phrase; a note hit carries its lift's name.
   */
  function searchWorkouts(lifts, notes, q, opt) {
    const needle = needleOf(q), all = [];
    if (!needle) return { hits: [], total: 0 };
    const words = needle.split(/\s+/).filter(Boolean);
    const list = Array.isArray(lifts) ? lifts.filter((l) => l && l.exId && isDk(l.dk)) : [];
    const nameOf = {};
    list.forEach((l) => {
      nameOf[l.exId] = String(l.name || l.exId);
      const hay = (nameOf[l.exId] + ' ' + String(l.exId)).toLowerCase().replace(/[_-]+/g, ' ');
      if (!words.every((w) => hay.indexOf(w) >= 0)) return;
      all.push({ source: 'workout', sourceLabel: SOURCES.workout, dk: l.dk, key: String(l.exId), id: l.id == null ? '' : String(l.id), label: nameOf[l.exId], text: String(l.text || ''), count: l.count > 0 ? Math.round(l.count) : 1 });
    });
    if (notes && typeof notes === 'object') {
      Object.keys(notes).forEach((exId) => {
        const days = notes[exId];
        if (!days || typeof days !== 'object') return;
        Object.keys(days).forEach((dk) => {
          const v = days[dk];
          if (!isDk(dk) || typeof v !== 'string' || !v) return;
          const at = v.toLowerCase().indexOf(needle);
          if (at >= 0) all.push({ source: 'liftnote', sourceLabel: SOURCES.liftnote, dk, key: exId, id: '', label: (nameOf[exId] || exId) + ' note', text: preview(v, at) });
        });
      });
    }
    return capped(all.sort(newestFirst), opt);
  }

  /**
   * Run `run` at once on the first call after a quiet spell, then at most once more when the calls stop for `wait` ms. So a
   * single change paints immediately, and a burst of typing paints on its first key and once at the end instead of on every key.
   * flush() runs a held-back call now (before Enter or an arrow key reads the list); cancel() drops it.
   * t = { setTimeout, clearTimeout } for tests; the real timers by default.
   */
  function debouncer(run, wait, t) {
    const set = (t && t.setTimeout) || setTimeout, clear = (t && t.clearTimeout) || clearTimeout;
    let timer = null, held = false;
    const fire = () => { timer = null; if (held) { held = false; run(); } };
    return {
      call() { if (timer === null) run(); else { held = true; clear(timer); } timer = set(fire, wait); },
      flush() { if (timer !== null) { clear(timer); timer = null; } if (held) { held = false; run(); } },
      cancel() { if (timer !== null) clear(timer); timer = null; held = false; },
      held: () => held,
    };
  }

  const api = { DESTS, CHIPS, LINKS, SOURCES, parseGo, filterDests, dateWord, fieldLabel, searchNotes, searchEod, searchReviews, searchWorkouts, debouncer };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDQuickJump = Object.assign(root.NBDQuickJump || {}, api);
})(typeof window !== 'undefined' ? window : null);
