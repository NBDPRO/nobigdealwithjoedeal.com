/* log-estimate-lines.js — line items for the customer page's Log Estimate
 * (2026-12-14, J-021 Bug 13). Pure: rows in, lines and a total in CENTS out.
 * customer-photo-report-generator.js builds the rows and saves the estimate;
 * this file only reads and checks them, so tests can run it with no DOM.
 *
 *   NBDLogEstimateLines.parse([{ text, price }]) ->
 *     { lines: [{ description, cents }], totalCents, error }
 *   NBDLogEstimateLines.recordFields(parsed) ->
 *     { lineItems, amount, grandTotal }   (dollars, the classic shape the
 *     estimate readers and the document line items already understand)
 */
(function (root) {
  'use strict';

  // Room for a whole scope description; 300 cut a real one off mid-sentence (2026-12-26).
  var MAX_TEXT = 600;

  /** "$1,250.50" / "1250.5" -> 125050. Blank, unreadable or negative -> null. */
  function toCents(v) {
    var s = String(v == null ? '' : v).replace(/[$,\s]/g, '');
    if (s === '' || s === '.' || !/^\d*(\.\d{0,2})?$/.test(s)) return null;
    var parts = s.split('.');
    var cents = (parts[0] === '' ? 0 : parseInt(parts[0], 10)) * 100
      + (parts[1] ? parseInt((parts[1] + '0').slice(0, 2), 10) : 0);
    return isFinite(cents) ? cents : null;
  }

  function parse(rows) {
    var lines = [];
    var list = Array.isArray(rows) ? rows : [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i] || {};
      var text = String(r.text == null ? '' : r.text).trim().slice(0, MAX_TEXT);
      var raw = String(r.price == null ? '' : r.price).trim();
      if (!text && !raw) continue; // a blank row is not a line
      if (!text) return { lines: [], totalCents: 0, error: 'Line ' + (i + 1) + ' needs a description.' };
      var cents = toCents(raw);
      if (cents === null) return { lines: [], totalCents: 0, error: 'Line ' + (i + 1) + ' needs a price, like 450 or 450.00.' };
      lines.push({ description: text, cents: cents });
    }
    var total = 0;
    for (var j = 0; j < lines.length; j++) total += lines[j].cents;
    return { lines: lines, totalCents: total, error: null };
  }

  function recordFields(parsed) {
    var p = parsed || { lines: [], totalCents: 0 };
    return {
      lineItems: p.lines.map(function (l) {
        return { description: l.description, quantity: 1, unit: 'ea', unitPrice: l.cents / 100, amount: l.cents / 100, amountCents: l.cents };
      }),
      amount: p.totalCents / 100,
      grandTotal: p.totalCents / 100
    };
  }

  function fmtCents(c) {
    var n = Math.max(0, Math.round(Number(c) || 0));
    var d = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var r = n % 100;
    return '$' + d + '.' + (r < 10 ? '0' : '') + r;
  }

  var api = { MAX_TEXT: MAX_TEXT, toCents: toCents, parse: parse, recordFields: recordFields, fmtCents: fmtCents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDLogEstimateLines = api;
})(typeof window !== 'undefined' ? window : null);
