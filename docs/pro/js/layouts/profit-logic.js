/**
 * layouts/profit-logic.js — the rules behind L18 Job Profit (2026-12-27, J-078).
 * Pure: plain data in, plain data out. window.NBDJobProfitLogic; require()-able.
 *
 * No second set of money rules. It reads the ones the CRM already has:
 *   what a job cost        logged Expenses, summed by job-cost-audit-logic.js
 *   a finished job         jobProfit() there: money collected minus logged costs,
 *                          and a job with no crew / sub cost or no materials is
 *                          "costs missing", never a high margin. The same figures
 *                          as Reports > Lead Sources > Profit by confirmed source.
 *   what a job should cost the cost saved on its estimate (margin-floor.js
 *                          jobFromEstimate + costBuildup): what the company pays,
 *                          not what it charges
 *   the margin colours     the company's own floor and target (Settings), else
 *                          the bands in job-cost-audit-logic.js
 *
 * An unknown is said, never counted as zero and never averaged.
 */
(function (root) {
  'use strict';

  // The estimate's cost kinds (margin-floor.js) beside the kinds an expense is
  // logged as (job-cost-audit-logic.js), so the two can be read on one line.
  var GROUPS = [
    { key: 'materials', label: 'Materials', est: ['materials', 'flashings', 'chimney', 'iceWater'], got: ['materials'] },
    { key: 'crew', label: 'Crew and subs', est: ['labor', 'steepStoryLayer'], got: ['sub', 'labor'] },
    { key: 'haul', label: 'Dumpster and disposal', est: ['dumpster'], got: ['dumpster', 'disposal'] },
    { key: 'permit', label: 'Permit', est: ['permit'], got: ['permit'] },
    { key: 'other', label: 'Everything else', est: ['delivery', 'passThrough'], got: ['other'] },
  ];
  var RANGES = [{ key: 'all', label: 'All time', days: 0 }, { key: 'year', label: 'Last 12 months', days: 365 }, { key: 'quarter', label: 'Last 90 days', days: 90 }];
  var DAY_MS = 86400000;

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function round1(x) { return Math.round(x * 10) / 10; }
  function pct(part, whole) { return whole > 0 ? round1(part / whole * 100) : null; }

  /**
   * The estimate a job was sold on: the primary one, else the newest signed one,
   * else the only one there is. Several and none signed: nobody can say, so null.
   */
  function pickEstimate(lead, list) {
    var all = (list || []).filter(function (e) { return e && e.deleted !== true; });
    var id = lead && lead.primaryEstimateId;
    var main = id && all.filter(function (e) { return e.id === id; })[0];
    if (main) return main;
    var at = function (e) { return Number(e.signedPrice && e.signedPrice.at) || 0; };
    var signed = all.filter(function (e) { return (e.signedPrice && typeof e.signedPrice === 'object') || e.signatureStatus === 'signed' || e.status === 'signed'; })
      .sort(function (a, b) { return at(b) - at(a); });
    return signed[0] || (all.length === 1 ? all[0] : null);
  }

  /**
   * What the estimate says: { soldCents (before tax), costCents, marginPct, groups{} }.
   * costCents is null when any line has no cost, or when the estimate was changed
   * after it was signed (its cost is then for a different job than the price).
   */
  function planOf(est, D) {
    var none = { soldCents: null, costCents: null, marginPct: null, groups: {}, why: 'none' };
    if (!est || !D.MF) return none;
    var R = D.rows, changed = !!(R && R.hasUnsignedChanges && R.hasUnsignedChanges(est));
    var priced = R && R.signedView ? R.signedView(est) : est;
    var sold = D.MF.jobFromEstimate(priced).preTaxCents, j = D.MF.jobFromEstimate(est);
    sold = isNum(sold) && sold > 0 ? sold : null;
    var known = j.costKnown && !changed;
    var out = { soldCents: sold, costCents: known ? j.costCents : null, marginPct: known && sold ? pct(sold - j.costCents, sold) : null, groups: {}, why: known ? '' : changed ? 'changed' : 'no_cost' };
    if (known) {
      var b = D.MF.costBuildup(est).rows || [];
      GROUPS.forEach(function (g) {
        out.groups[g.key] = b.reduce(function (n, r) { return n + (g.est.indexOf(r.kind) !== -1 && isNum(r.cents) ? r.cents : 0); }, 0);
      });
      // a saved estimate can carry one cost figure and no lines to split it by
      var sum = GROUPS.reduce(function (n, g) { return n + out.groups[g.key]; }, 0);
      if (Math.abs(sum - j.costCents) > 100) out.groups = {};
    }
    return out;
  }

  /** The colour of a margin: good | ok | low | bad | '' (unknown). */
  function bandOf(p, D) {
    if (!isNum(p)) return '';
    var s = D.settings;
    if (s && s.on && D.MF) return { target: 'good', between: 'ok', under: 'low', danger: 'bad' }[D.MF.band(p, s)] || '';
    var c = D.A.CONFIG;
    return p >= c.gmTargetPct ? 'good' : p >= c.gmUnderPct ? 'ok' : p >= c.gmRedPct ? 'low' : 'bad';
  }

  /**
   * One row per customer with a sold job (costs and payments are logged per customer).
   * D = { A: NBDJobCostAudit, MF: NBDMarginFloor, rows: NBDCustomerEstimateRows|null, settings,
   *       leads, estimates, costs { leadId: [expense] }, collected { leadId: cents }, owed { leadId: cents still due on sent invoices },
   *       lastPaid { leadId: ms }, roleOf(lead), nameOf(lead) }
   */
  function jobsOf(D) {
    var A = D.A, by = {};
    (D.estimates || []).forEach(function (e) { if (e && e.leadId) (by[e.leadId] = by[e.leadId] || []).push(e); });
    var out = [];
    (D.leads || []).forEach(function (l) {
      if (!l || !l.id || l.deleted === true || l.isProspect) return;
      var got = Math.max(0, Math.round(Number((D.collected || {})[l.id]) || 0));
      var phase = A.phaseFor(D.roleOf(l), got);
      if (!phase) return;
      var all = (D.costs || {})[l.id] || [];
      var costs = all.filter(function (e) { return !(e && A.NOT_JOB_COST.indexOf(e.category) !== -1); });
      var p = A.jobProfit({ id: l.id, collectedCents: got, phase: phase, audit: l.costAudit }, all);
      var s = A.summarize(got, costs), plan = planOf(pickEstimate(l, by[l.id]), D);
      var r = {
        id: l.id, name: D.nameOf(l), phase: phase, done: phase === 'finished',
        soldCents: plan.soldCents, planCents: plan.costCents, planPct: plan.marginPct, planWhy: plan.why,
        collectedCents: got, spentCents: p.costCents, estimated: p.estimated,
        status: p.status, missing: p.missing, missingText: p.missingText,
        profitCents: p.grossProfitCents, pct: p.gmPct, atMs: (D.lastPaid || {})[l.id] || 0,
        expectedCents: null, over: [], groups: [], owedCents: Math.max(0, Math.round(Number((D.owed || {})[l.id]) || 0)),
      };
      // Finished, but part of the money is still due: money in minus costs would read as a thin
      // job or a loss. Shown as it will be once it is paid, and kept out of the finished margin.
      if (r.done && r.owedCents > 0 && (r.status === 'ok' || (r.status === 'no_payment' && !r.missing.length))) {
        r.status = 'owed';
        r.profitCents = got + r.owedCents - r.spentCents;
        r.pct = pct(r.profitCents, got + r.owedCents);
      }
      var split = Object.keys(plan.groups).length > 0;
      GROUPS.forEach(function (g) {
        var spent = g.got.reduce(function (n, k) { return n + (s.byKind[k] || 0); }, 0), est = split ? plan.groups[g.key] : null;
        if (split && spent > est && spent - est >= 100) r.over.push(g.label);
        if (spent || est) r.groups.push({ key: g.key, label: g.label, planCents: est, spentCents: spent });
      });
      costs.forEach(function (e) { if (A.isLiveDirect(e)) { var t = msOf(e.date); if (t > r.atMs) r.atMs = t; } });
      if (!r.done && plan.costCents !== null) {
        // Still building: whatever is not bought yet is taken at the estimate's cost, whatever ran over at what it cost.
        r.expectedCents = split
          ? GROUPS.reduce(function (n, g) { return n + Math.max(plan.groups[g.key], g.got.reduce(function (m, k) { return m + (s.byKind[k] || 0); }, 0)); }, 0)
          : Math.max(plan.costCents, p.costCents);
        if (plan.soldCents) { r.pct = pct(plan.soldCents - r.expectedCents, plan.soldCents); r.profitCents = plan.soldCents - r.expectedCents; }
      }
      r.band = bandOf(r.pct, D);
      out.push(r);
    });
    return out;
  }
  function msOf(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    var t = new Date(v).getTime();
    return isFinite(t) ? t : 0;
  }

  /** Finished jobs inside a range. A job with no dated money is only in "All time". */
  function inRange(rows, key, nowMs) {
    var d = RANGES.filter(function (r) { return r.key === key; })[0];
    if (!d || !d.days) return rows;
    return rows.filter(function (r) { return !r.done || r.atMs >= nowMs - d.days * DAY_MS; });
  }

  var RISK = { bad: 0, low: 1, ok: 2, good: 3 };
  /** open: thinnest margin first, unknown last. done: thinnest first. fix: most money first. */
  function lists(rows) {
    var thin = function (a, b) {
      var x = a.band ? RISK[a.band] : 9, y = b.band ? RISK[b.band] : 9;
      return (x - y) || ((a.pct === null ? 999 : a.pct) - (b.pct === null ? 999 : b.pct)) || String(a.name).localeCompare(String(b.name));
    };
    return {
      open: rows.filter(function (r) { return !r.done; }).sort(thin),
      done: rows.filter(function (r) { return r.done && r.status === 'ok'; }).sort(thin),
      fix: rows.filter(function (r) { return r.done && r.status === 'costs_missing'; }).sort(function (a, b) { return b.collectedCents - a.collectedCents; }),
      owed: rows.filter(function (r) { return r.done && r.status === 'owed'; }).sort(function (a, b) { return b.owedCents - a.owedCents; }),
      unpaid: rows.filter(function (r) { return r.done && r.status === 'no_payment'; }),
    };
  }

  /** The four numbers on top. Only jobs whose costs are known are in a margin; the rest are counted out loud. */
  function totals(rows, D) {
    var L = lists(rows), t = { done: L.done.length, doneCents: 0, doneProfitCents: 0, donePct: null, fix: L.fix.length, fixCents: 0, open: L.open.length, openKnown: 0, openCents: 0, openProfitCents: 0, openPct: null, over: 0 };
    L.done.forEach(function (r) { t.doneCents += r.collectedCents; t.doneProfitCents += r.profitCents; });
    L.fix.forEach(function (r) { t.fixCents += r.collectedCents; });
    L.open.forEach(function (r) {
      if (r.over.length) t.over++;
      if (r.profitCents === null || !r.soldCents) return;
      t.openKnown++; t.openCents += r.soldCents; t.openProfitCents += r.profitCents;
    });
    t.donePct = pct(t.doneProfitCents, t.doneCents); t.openPct = pct(t.openProfitCents, t.openCents);
    t.doneBand = bandOf(t.donePct, D); t.openBand = bandOf(t.openPct, D);
    return t;
  }

  var api = { GROUPS: GROUPS, RANGES: RANGES, pickEstimate: pickEstimate, planOf: planOf, bandOf: bandOf, jobsOf: jobsOf, inRange: inRange, lists: lists, totals: totals };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDJobProfitLogic = api;
})(typeof window !== 'undefined' ? window : null);
