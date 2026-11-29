/**
 * focus-logic.js — the pure half of the Focus layout (data-ui="focus", 2026-11-29; audit big upgrade 3).
 *
 * Focus is an opt-in way to show a day page, picked like any other layout (Appearance -> Layouts). It shows one morning block
 * (check-in, the non-negotiable and the top 3, floors), the day's logging (food, training, a money shortcut) and one evening block
 * (the wrap-up), each thing written in exactly one place. Nothing is stored differently: every field keeps its data-k key on the
 * same page, and the other sections are only hidden, so switching back to any other layout shows the page exactly as it was.
 * No DOM here: focus-ui.js applies it, tests/ds-layout-focus-2026-11-29.test.js drives this.
 */
(function (root) {
  'use strict';

  /** The page fields the morning block holds (moved there from Mindset and the Daily Log; same keys, so they save as before). */
  const MORNING_KEYS = ['ms-nonneg', 'l-p1', 'l-p2', 'l-p3'];

  /** The plan fields, as the day page has always stored them (the Goals section). */
  const PLAN_FIELDS = [
    { id: 'fin', key: 'g-fin', label: 'Financial' },
    { id: 'phys', key: 'g-phys', label: 'Physical' },
    { id: 'pers', key: 'g-pers', label: 'Personal' },
    { id: 'vision', key: 'g-vis', label: '90-day vision' },
    { id: 'why', key: 'g-why', label: 'Why' },
  ];

  const clean = (v) => String(v == null ? '' : v).trim();
  const isDk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

  /**
   * The plan as of day dk, read from the day pages: for each field, the newest page on or before dk that has it filled in.
   * The plan repeats on every page and is often typed once and left blank after, so the newest filled-in copy is the plan.
   * -> { rows: [{ id, label, text, dk }], any }   (rows in PLAN_FIELDS order, empty fields left out)
   */
  function planFromPages(pages, dk) {
    const list = (Array.isArray(pages) ? pages : []).filter((p) => p && isDk(p.dk) && (!isDk(dk) || p.dk <= dk));
    list.sort((a, b) => (a.dk < b.dk ? 1 : a.dk > b.dk ? -1 : (Number(b.suf) || 1) - (Number(a.suf) || 1)));
    const rows = [];
    PLAN_FIELDS.forEach((f) => {
      const hit = list.find((p) => clean(p.data && p.data[f.key]));
      if (hit) rows.push({ id: f.id, label: f.label, text: clean(hit.data[f.key]), dk: hit.dk });
    });
    return { rows, any: rows.length > 0 };
  }

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "Nov 20" for a date key; '' for anything else. */
  function shortDate(dk) {
    if (!isDk(dk)) return '';
    const [, m, d] = dk.split('-').map(Number);
    return MON[m - 1] + ' ' + d;
  }

  /** Is this layout id Focus? */
  const isFocus = (ui) => ui === 'focus';

  const api = { MORNING_KEYS, PLAN_FIELDS, planFromPages, shortDate, isFocus };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDFocus = api;
})(typeof window !== 'undefined' ? window : null);
