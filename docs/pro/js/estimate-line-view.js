/**
 * estimate-line-view.js — what the homeowner sees on each line of a quote
 * (ADD-03b, 2026-12-29, flag quoteLineSwitches).
 *
 * Four picks saved on the estimate as `lineView`: { qty, unit, line, section }.
 * One answer for every paper made from that estimate: the Customer Total copy and
 * its PDF, the estimate link, the deal page, the contracts and the customer page's
 * PDF all print customerLines(est).rows and nothing else. A number that is off is
 * left out of the rows here, so it is never in the page, the JSON or the PDF.
 *
 *   null (no lineView)   every paper prints exactly as it did before this file
 *   a package roof       (priced per square) one price, never lines: always null
 *   an insurance job     keeps its own scope: always null
 *
 * Rules, so nothing hidden can be worked out and nothing shown fails to add up:
 *   - Unit price needs BOTH quantity and line total. Any two of the three give the
 *     third away, so with one of them off the unit price is off too.
 *   - The lines, tax and rounding must add up to the price to the cent. If they do
 *     not (an old estimate), no line, unit or section money prints.
 *   - Subtotal, sales tax, rounding and the total always print. Hiding a line never
 *     hides those, the deposit or the payment terms.
 *   - A section is the line's category, under the same headings the Itemized copy
 *     uses. An estimate with only one has no section totals: that is the subtotal.
 *
 * Money comes from customer-estimate-rows.js buildDisplayRows, the one reader every
 * homeowner surface uses; nothing is priced here. functions/estimate-line-view.js is
 * a byte-identical copy (tests/quote-line-switches-2026-12-29.test.js).
 */
(function (root, factory) {
  var node = typeof module === 'object' && module && module.exports;
  var api = factory(function () { return node ? require('./customer-estimate-rows') : root.NBDCustomerEstimateRows; });
  if (node) module.exports = api;
  if (root) root.NBDEstimateLineView = api;
})(typeof window !== 'undefined' ? window : null, function (rowsApi) {
  'use strict';

  var KEYS = ['qty', 'unit', 'line', 'section'];
  // What the estimate link and the contract print when nobody has picked.
  var START = { qty: true, unit: false, line: true, section: false };

  // The Itemized copy's headings and order (estimate-finalization.js CAT_ORDER; the test pins the two).
  var SECTIONS = [
    ['labor', 'Labor — Removal & Installation'],
    ['roofing', 'Roofing Materials'],
    ['gutters', 'Gutters & Drainage'],
    ['exterior', 'Exterior — Fascia & Soffit'],
    ['code-upgrade', 'Code Upgrades'],
    ['specialty', 'Specialty Items'],
    ['disposal', 'Disposal'],
    ['permits', 'Permits & Inspection'],
    ['protection', 'Jobsite Protection'],
    ['equipment', 'Equipment & Staging'],
    ['emergency', 'Emergency Services'],
    ['interior', 'Interior Repair'],
    ['warranty', 'Warranty & Documentation'],
    ['other', 'Other']
  ];

  /** Four true/false picks, or null for anything that is not a pick. */
  function clean(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    var out = {};
    KEYS.forEach(function (k) { out[k] = v[k] === true; });
    if (!(out.qty && out.line)) out.unit = false;
    return out;
  }

  /** Can this estimate's lines be picked at all? 'package' | 'insurance' | '' (yes). */
  function blocked(est) {
    var e = est || {};
    if (e.priceMode === 'per-sq' || e.prices != null) return 'package';
    var mode = String(e.mode || e.jobMode || '').trim().toLowerCase();
    // The deposit rule also reads a claim on the customer as insurance (a Kentucky hold).
    if (mode === 'insurance' || /^insurance/.test(String((e.depositPlan && e.depositPlan.rule) || ''))) return 'insurance';
    return '';
  }

  /** The picks this estimate's papers follow, or null: print as before. */
  function viewOf(est) { return est && !blocked(est) ? clean(est.lineView) : null; }

  function cents(v) { return Math.round((Number(v) || 0) * 100); }
  /** 123450 → "$1,234.50"; -496 → "−$4.96". Always with cents, so a column lines up. */
  function money(c) {
    var n = Math.round(Number(c) || 0), a = Math.abs(n);
    return (n < 0 ? '−$' : '$') + String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + String(a % 100).padStart(2, '0');
  }
  /** "20.00SQ" → "20 SQ". */
  function qtyText(q) {
    var s = String(q == null ? '' : q).trim(), m = /^(-?[\d,]*\.?\d+)\s*(.*)$/.exec(s);
    if (!m) return s;
    var n = Math.round(parseFloat(m[1].replace(/,/g, '')) * 100) / 100;
    return n.toLocaleString('en-US') + (m[2] ? ' ' + m[2] : '');
  }
  function isFoot(r) { return !!r && (r.code === 'TAX' || r.code === 'ADJ') && !r.category; }

  function sectionLabel(key) {
    for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i][0] === key) return SECTIONS[i][1];
    return String(key).replace(/[-_]+/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  }
  function groupsOf(lines) {
    var by = {}, order = [];
    lines.forEach(function (r) {
      var k = r.category || 'other';
      if (!Object.prototype.hasOwnProperty.call(by, k)) { by[k] = []; order.push(k); }
      by[k].push(r);
    });
    var known = SECTIONS.map(function (s) { return s[0]; });
    return known.filter(function (k) { return order.indexOf(k) !== -1; })
      .concat(order.filter(function (k) { return known.indexOf(k) === -1; }))
      .map(function (k) { return { label: sectionLabel(k), lines: by[k] }; });
  }

  /**
   * The rows a paper prints for a list of priced lines.
   *   list        [{ code, desc, qty, rate, total, category?, note? }], tax and rounding rows last
   *   view        the picks (clean() or null)
   *   totalCents  the price on that paper
   * → { show, numbers, amounts, rows, totalCents }
   *   show     what really prints, after the rules above
   *   numbers  false when a line carries no number at all (a list of names)
   *   amounts  false when no row has an amount
   *   rows     [{ k, desc, note?, qty?, rate?, amount?, cents? }]; k: 'line' | 'head' (a section's
   *            name) | 'section' (its total) | 'sub' (Subtotal) | 'foot' (tax, rounding).
   *            A number that does not print has no key at all.
   */
  function shape(list, view, totalCents) {
    var v = clean(view), total = Math.round(Number(totalCents) || 0);
    if (!v) return null;
    var lines = [], foot = [];
    (list || []).forEach(function (r) { if (r) (isFoot(r) ? foot : lines).push(r); });
    var sum = function (rs) { return rs.reduce(function (s, r) { return s + cents(r.total); }, 0); };
    var addsUp = total > 0 && sum(lines) + sum(foot) === total;
    var groups = groupsOf(lines);
    var show = { qty: v.qty, unit: v.unit && addsUp, line: v.line && addsUp, section: v.section && addsUp && groups.length > 1 };

    var rows = [], named = {};
    var put = function (r) {
      var o = { k: 'line', desc: String(r.desc || 'Line item') };
      // A name with no number beside it is listed once, as on the Customer Total copy.
      if (!show.qty && !show.line) { if (Object.prototype.hasOwnProperty.call(named, o.desc)) return; named[o.desc] = 1; }
      if (r.note) o.note = String(r.note);
      if (show.qty && r.qty) o.qty = qtyText(r.qty);
      if (show.unit) { var rate = rowsApi().numFrom(r.rate); if (isFinite(rate)) o.rate = money(Math.round(rate * 100)); }
      if (show.line) { o.cents = cents(r.total); o.amount = money(o.cents); }
      rows.push(o);
    };
    var sumRow = function (k, desc, c) { rows.push({ k: k, desc: desc, cents: c, amount: money(c) }); };
    if (show.section) {
      groups.forEach(function (g) {
        rows.push({ k: 'head', desc: g.label });
        g.lines.forEach(put);
        sumRow('section', g.label + ' total', sum(g.lines));
      });
    } else lines.forEach(put);
    var amounts = show.line || show.section || foot.length > 0;
    if (total > 0 && amounts) {
      sumRow('sub', 'Subtotal', total - sum(foot));
      foot.forEach(function (r) { sumRow('foot', String(r.desc || ''), cents(r.total)); });
    }
    return { show: show, numbers: show.qty || show.line || show.section, amounts: amounts, rows: rows, totalCents: total };
  }

  // buildDisplayRows drops a saved row's category and note, and leaves some rows out
  // but never reorders them: walk the saved rows beside it to put them back.
  function pricedLines(est) {
    var src = Array.isArray(est.rows) ? est.rows : [], at = 0;
    return rowsApi().buildDisplayRows(est).map(function (r) {
      if (isFoot(r)) return r;
      while (at < src.length && !(String(src[at].code == null ? '' : src[at].code) === r.code && String(src[at].desc || src[at].description || '') === r.desc)) at++;
      var s = src[at++] || {};
      return Object.assign({}, r, { category: s.category || 'other', note: s.note || '' });
    });
  }

  /** What every paper prints for a saved estimate, or null: print as before. */
  function customerLines(est) {
    var v = viewOf(est);
    if (!v || !Array.isArray(est.rows) || !est.rows.length) return null;
    return shape(pricedLines(est), v, cents(rowsApi().estimateValue(est)));
  }

  /** The company's own starting picks for a new estimate (Settings, Business rules), or null. */
  function companyDefault(profile) {
    return clean(profile && profile.businessRules && profile.businessRules.estimateLines);
  }

  return {
    KEYS: KEYS, START: START, SECTIONS: SECTIONS,
    clean: clean, blocked: blocked, viewOf: viewOf, shape: shape, customerLines: customerLines,
    companyDefault: companyDefault, money: money
  };
});
