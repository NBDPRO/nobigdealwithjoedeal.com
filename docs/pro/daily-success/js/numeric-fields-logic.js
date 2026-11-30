/**
 * numeric-fields-logic.js - which day-page fields are numbers (audit 2026-11-29, quick win 2).
 *
 * The day page's number fields (macros, sets / reps / weight, duration, intensity, the 1-10 ratings, PR lifts, body metrics) are plain
 * text inputs built from template strings in app.js, so on a phone every one opened the letter keyboard. This names the kind of each
 * field from its data-k key; app.js sets the attributes after a render (dsNumericFields), so a template another module rebuilds keeps
 * them as long as it keeps the key. The food log's own entry fields (food-log.js, food-search-ui.js) set their own and are not listed.
 *
 *   'decimal'  digits and a decimal point  (weights, macros, body metrics)
 *   'numeric'  digits only                 (sets, minutes, 1-10 ratings)
 *   ''         not a number field          (names, notes, exercise-log reps, the monthly scorecard, which also takes a key result in words)
 *
 * Nothing here validates or changes a value: a field that already holds "45 min" or "8/10" keeps it. Pure. window.NBDNumericFields +
 * module.exports.
 */
(function () {
  'use strict';
  const DECIMAL = [
    /^diet-m\d+-(p|c|f|cal)$/,   // the four meal rows: protein, carbs, fat, calories
    /^ex-\d+-weight$/,           // exercise log weight
    /^pr-(?!.*-stamp$).+$/,      // PR lifts (pr-bench-press ...), never the stamp
    /^bm-(wt|bf|chest|waist|arms|legs)$/, // weekly body metrics
  ];
  // Exercise-log reps stay on the full keyboard on purpose: the Workout Coach writes them as "10/10/8" (toPageRows), and the digit pad has
  // no slash, so a number pad there would stop a hand edit of a row the coach wrote.
  const NUMERIC = [
    /^ex-\d+-sets$/,
    /^fit-(dur|int|rate)$/,      // minutes, intensity 1-10, session rating
    /^l-(ov|en|fo)$/,            // day ratings 1-10
  ];

  /** 'decimal' | 'numeric' | '' for a data-k key. */
  function kindFor(key) {
    const k = String(key == null ? '' : key);
    if (!k) return '';
    if (DECIMAL.some((re) => re.test(k))) return 'decimal';
    if (NUMERIC.some((re) => re.test(k))) return 'numeric';
    return '';
  }

  /**
   * The attributes for a key, or null when it is not a number field. inputmode picks the keyboard; pattern="[0-9]*" is what older iOS
   * needs for the digit pad; autocomplete off keeps the suggestion bar from covering the pad.
   */
  function attrsFor(key) {
    const kind = kindFor(key);
    if (!kind) return null;
    return kind === 'decimal'
      ? { inputmode: 'decimal', pattern: '[0-9]*[.,]?[0-9]*', autocomplete: 'off' }
      : { inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off' };
  }

  const api = { kindFor, attrsFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.NBDNumericFields = api;
})();
