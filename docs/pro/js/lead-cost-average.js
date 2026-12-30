/**
 * lead-cost-average.js — what one lead cost when the platform bills by the month (2026-12-29, J-100).
 * Pure: no DOM, no Firestore. docs/pro/js/lead-cost-average.js is a byte-identical copy
 * (tests/yelp-cost-report-2026-12-29.test.js keeps the two equal).
 *
 * Yelp sends no price with a lead, so a lead's cost is that month's bill split evenly over that month's
 * leads. The bill is kept ONCE, in the owner's lead_spend doc; the per-lead figure is worked out from it
 * each time and never stored on a lead. So it corrects itself when a bill or a lead comes in late, and the
 * same dollar can't be counted twice (once on the bill, once on the leads).
 *
 * lead_spend: { months:     { 'YYYY-MM': { yelp: cents } },   cash billed for the whole month
 *               credits:    { 'YYYY-MM': { yelp: cents } },   free ad credit used: never part of the cost
 *               leadCounts: { 'YYYY-MM': { yelp: n } } }      the platform's own count (it sees calls we don't)
 *
 * A month's leads = cards that came from the source, plus new requests from past customers
 * (lead.externalRequests), or the platform's own count when that is higher.
 *
 * Status of a month's figure:
 *   'final'        the month is over and its bill is in
 *   'provisional'  the month is still running: the bill's share of the days so far over the leads so far
 *   'carried'      no bill yet (or no lead yet): the last month with a figure stands in for it
 *   'unknown'      nothing to go on. Never $0.
 * A month with a bill and no leads has no per-lead cost of its own (noLeads): the money stays with the source.
 */
(function (root) {
  'use strict';
  var WL = root && root.NBDWeeklyLogic ? root.NBDWeeklyLogic
    : (typeof module !== 'undefined' && module.exports ? require('./weekly-logic') : null);
  var YM = /^\d{4}-(0[1-9]|1[0-2])$/;

  function own(o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function amount(map, ym, key) { var n = Math.round(Number(own(own(map, ym), key))); return isFinite(n) && n > 0 ? n : null; }
  function slug(s) { return String(s == null ? '' : s).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
  function daysIn(ym) { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); }

  /** Is this card from the source? The owner's confirmed answer wins; the source it arrived with is used until there is one. */
  function isFrom(lead, key) {
    var c = lead && lead.confirmedSource;
    return typeof c === 'string' && c ? c === key : slug(lead && lead.source) === key;
  }
  /**
   * Every lead the source sent: [{ ms, lead, repeat }]. repeat = a past customer's new request, added to the
   * card they already had. Imported, deleted and door-knock cards are not leads (weekly-logic.js rules).
   */
  function requests(leads, key, tz) {
    var out = [];
    (leads || []).forEach(function (l) {
      if (!l || l.deleted === true || l.e2eTestData || l.isProspect) return;
      if (isFrom(l, key) && l.importedAt == null && l.meter !== 'import') {
        var at = WL.toMs(l.promotedAt, tz);
        out.push({ ms: at != null ? at : WL.toMs(l.createdAt, tz), lead: l, repeat: false });
      }
      (Array.isArray(l.externalRequests) ? l.externalRequests : []).forEach(function (r) {
        if (r && slug(r.source) === key) out.push({ ms: WL.toMs(r.at, tz), lead: l, repeat: true });
      });
    });
    return out.filter(function (r) { return r.ms != null; });
  }

  /**
   * One row per month that has a lead, a bill, a credit or a count, plus the month now running, oldest first:
   * { month, billCents|null, creditCents|null, counted, typedLeads|null, leads, perLeadCents|null, status, from|null, noLeads }
   * o: { leads, spend: { months, credits, leadCounts }, key, nowMs, tz }
   */
  function months(o) {
    var tz = o.tz, key = o.key, spend = o.spend || {}, nowMonth = WL.dayOf(o.nowMs, tz).slice(0, 7), n = Object.create(null), seen = Object.create(null);
    seen[nowMonth] = true;
    requests(o.leads, key, tz).forEach(function (r) { var ym = WL.dayOf(r.ms, tz).slice(0, 7); n[ym] = (n[ym] || 0) + 1; seen[ym] = true; });
    [spend.months, spend.credits, spend.leadCounts].forEach(function (map) {
      Object.keys(map || {}).forEach(function (ym) { if (YM.test(ym) && amount(map, ym, key) != null) seen[ym] = true; });
    });
    var last = null;
    return Object.keys(seen).sort().map(function (ym) {
      var bill = amount(spend.months, ym, key), typed = amount(spend.leadCounts, ym, key), counted = n[ym] || 0;
      var row = { month: ym, billCents: bill, creditCents: amount(spend.credits, ym, key), counted: counted, typedLeads: typed,
        leads: Math.max(counted, typed || 0), perLeadCents: null, status: 'unknown', from: null, noLeads: false };
      var running = ym >= nowMonth, soFar = bill;
      if (bill != null && running) {
        soFar = 0;
        var today = WL.dayOf(o.nowMs, tz), dim = daysIn(ym);
        for (var d = 1; d <= dim; d++) { var day = ym + '-' + (d < 10 ? '0' : '') + d; if (day <= today) soFar += WL.dayShare(bill, day); }
      }
      if (soFar > 0 && row.leads > 0) { row.perLeadCents = Math.max(1, Math.round(soFar / row.leads)); row.status = running ? 'provisional' : 'final'; }
      else {
        row.noLeads = bill != null && !row.leads;
        if (last) { row.perLeadCents = last.perLeadCents; row.status = 'carried'; row.from = last.month; }
      }
      if (row.status === 'final') last = row;
      return row;
    });
  }
  /** The row that prices a lead that came in at ms, or null when it is outside every month known. */
  function monthOf(rows, ms, tz) {
    var ym = WL.dayOf(ms, tz).slice(0, 7);
    return (rows || []).filter(function (r) { return r.month === ym; })[0] || null;
  }

  var api = { isFrom: isFrom, requests: requests, months: months, monthOf: monthOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && typeof window !== 'undefined') root.NBDLeadCostAverage = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
