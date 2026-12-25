/**
 * seven-basics-logic.js — Reports → "Seven basics" and the funnel check
 * (2026-12-17, Stronger Summit rows 45 + 46). Pure rules, no DOM, no Firestore.
 *
 * For the leads that came in during the chosen period (last 30 or 90 days, by
 * createdAt; deleted, test, door-knock prospect and CSV-imported leads left
 * out, the same as the Weekly tab):
 *
 *   1. Leads
 *   2. Qualified leads   leads minus the ones marked not a fit / spam, or
 *                        renter / out of area / work we don't do, on the
 *                        lead's disposition (leads/{id}.disposition, when set)
 *   3. Appointments set  leads with appointmentSetAt (stage-write.js and the
 *                        server spine stamp it from 2026-12-17 on)
 *   4. Close rate        THE close rate, numbers-logic.js closeRate: won ÷ (won + lost)
 *   5. CAC               spend in the period ÷ jobs won, only when spend is
 *                        recorded (monthly spend split by day, plus a lead's own
 *                        leadCost where its month has none, numbers-logic.js's rule)
 *   6. Average sale      booked job value ÷ jobs won with a value (projected)
 *   7. Gross profit      only from won jobs whose costs are logged, worked out by
 *                        job-cost-audit-logic.js jobProfit (the profit scoreboard's
 *                        own math, PR #3494). A job without its crew / sub cost or
 *                        materials is "costs missing" and never guessed; without
 *                        that function there is no gross profit at all.
 *
 * Funnel check (same leads): set rate = set ÷ qualified, demo rate = held ÷
 * set, close rate = won ÷ held. The weakest stage is the lowest of the three
 * that has at least MIN_DENOMINATOR leads behind it.
 *
 * Set and held were never dated before the stamps: "tracked since" is the
 * earliest stamp on any lead, and the funnel counts only leads that came in on
 * or after it (no migration, no backfill). Before any stamp: not tracked yet.
 *
 * Money is integer cents. Gross profit, margin and CAC are cost figures:
 * owner / admin only, never on a customer surface (reports-basics.js gates it).
 *
 * window.NBDSevenBasics in the browser; module.exports for tests.
 */
(function (root) {
  'use strict';

  var DAY = 86400000;
  var PERIODS = [30, 90];
  var MIN_DENOMINATOR = 3;
  // Disposition answers that mean "never a real prospect" (lead-disposition.js keys).
  var NOT_QUALIFIED_OUTCOMES = ['not_a_fit', 'spam'];
  var NOT_QUALIFIED_OBJECTIONS = ['renter', 'out_of_area', 'wrong_service'];
  var STAGES = [
    { key: 'set', label: 'Set rate', num: 'set', den: 'qualified', help: 'appointments set ÷ qualified leads' },
    { key: 'demo', label: 'Demo rate', num: 'held', den: 'set', help: 'appointments held ÷ set' },
    { key: 'close', label: 'Close rate', num: 'won', den: 'held', help: 'jobs won ÷ appointments held' },
  ];

  function defaultToMs(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    if (v instanceof Date) return v.getTime();
    if (typeof v.toMillis === 'function') { try { return v.toMillis(); } catch (_) { return 0; } }
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    if (typeof v === 'string') { var t = Date.parse(v); return isFinite(t) ? t : 0; }
    return 0;
  }
  function int(n) { n = Number(n); return isFinite(n) ? Math.round(n) : 0; }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function monthOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }

  function counts(l) { return !!l && l.deleted !== true && !l.e2eTestData && !l.isProspect; }
  function isImported(l) { return l.importedAt != null || l.meter === 'import'; }
  function isQualified(l) {
    var d = l && l.disposition && typeof l.disposition === 'object' ? l.disposition : null;
    if (!d) return true;
    return NOT_QUALIFIED_OUTCOMES.indexOf(d.outcome) === -1 && NOT_QUALIFIED_OBJECTIONS.indexOf(d.objection) === -1;
  }
  function periodDays(days) { return PERIODS.indexOf(Number(days)) !== -1 ? Number(days) : 30; }
  function rate(num, den) { return { num: num, den: den, rate: den > 0 ? num / den : null }; }

  /** The earliest appointment stamp on any lead (ms), or null: tracking has not started. */
  function trackedSince(leads, toMs) {
    var tm = toMs || defaultToMs, min = null;
    (leads || []).forEach(function (l) {
      if (!l) return;
      [l.appointmentSetAt, l.appointmentHeldAt].forEach(function (v) {
        var t = tm(v);
        if (t > 0 && (min === null || t < min)) min = t;
      });
    });
    return min;
  }

  /**
   * Spend in [startMs, endMs] in cents, or null when nothing is recorded.
   * A month's entered spend (spendMonths['YYYY-MM'][spendKey], cents) is split
   * by calendar day in whole cents: floor(total / days) a day, the remainder on
   * the month's last day, so the days add back up to the month exactly. A lead
   * whose month has no spend entered for its source adds its own leadCost.
   */
  function spendBetween(o, startMs, endMs, leads) {
    var months = o.spendMonths || null, N = o.N || {};
    var any = false, sum = 0, entered = Object.create(null);
    if (months) {
      var d = new Date(startMs); d.setHours(0, 0, 0, 0);
      for (; d.getTime() <= endMs; d.setDate(d.getDate() + 1)) {
        var mk = monthOf(d), row = months[mk];
        if (!row || typeof row !== 'object') continue;
        var dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        Object.keys(row).forEach(function (k) {
          var total = int(row[k]);
          if (total <= 0) return;
          entered[mk + '|' + k] = true;
          var per = Math.floor(total / dim);
          sum += per + (d.getDate() === dim ? total - per * dim : 0);
          any = true;
        });
      }
    }
    if (N.spendKey && N.dollarsToCents) {
      (leads || []).forEach(function (l) {
        var c = N.dollarsToCents(l.leadCost);
        if (!(c > 0)) return;
        var t = (o.toMs || defaultToMs)(l.createdAt);
        var mk = t ? monthOf(new Date(t)) : '';
        if (mk && entered[mk + '|' + N.spendKey(l.source)]) return;   // covered by the month's bill
        sum += c; any = true;
      });
    }
    return any ? sum : null;
  }

  /**
   * o = {
   *   leads, nowMs, days (30 | 90),
   *   N: numbers-logic.js (isSale, isLostLead, bookedCents, dollarsToCents, spendKey, toMs),
   *   collectedCentsByLead {id: cents} | null (payments not read yet),
   *   costsByLead {id: [expense]} | null (job costs not read, or the read failed),
   *   jobProfit: job-cost-audit-logic.js jobProfit | null, phaseOf(lead, collectedCents),
   *   spendMonths {'YYYY-MM': {spendKey: cents}} | null
   * }
   */
  function sevenBasics(o) {
    var opt = o || {}, N = opt.N || {};
    var tm = opt.toMs || N.toMs || defaultToMs;
    var isSale = function (l) { return !!(N.isSale && N.isSale(l)); };
    var isLost = function (l) { return !!(N.isLostLead && N.isLostLead(l)); };
    var days = periodDays(opt.days);
    var now = Number(opt.nowMs) || Date.now();
    var startMs = now - days * DAY, endMs = now;
    var since = trackedSince(opt.leads, tm);

    var cohort = [];
    (opt.leads || []).forEach(function (l) {
      if (!counts(l) || isImported(l)) return;
      var t = tm(l.createdAt);
      if (t >= startMs && t <= endMs) cohort.push(l);
    });

    var out = {
      period: { days: days, startMs: startMs, endMs: endMs },
      leads: cohort.length, qualified: 0, notQualified: 0,
      won: 0, lost: 0, closeRate: null,
      spendCents: null, cacCents: null, cacStatus: 'no_spend',
      avgSaleCents: null, salesWithoutValue: 0,
      grossProfit: { status: 'none', cents: null, counted: 0, costsMissing: 0, notFinished: 0, unpaid: 0, collectedCents: 0 },
      tracking: { since: since, startsInPeriod: since != null && since > startMs, trackedLeads: 0, untrackedLeads: 0 },
      appointmentsSet: null, appointmentsHeld: null,
      funnel: { stages: [], weakest: null, weakestStatus: 'not_tracked', minDenominator: MIN_DENOMINATOR }
    };

    var bookedSum = 0, bookedN = 0, wonLeads = [];
    cohort.forEach(function (l) {
      if (isQualified(l)) out.qualified++; else out.notQualified++;
      if (isSale(l)) {
        out.won++; wonLeads.push(l);
        var b = N.bookedCents ? int(N.bookedCents(l)) : 0;
        if (b > 0) { bookedSum += b; bookedN++; } else out.salesWithoutValue++;
      } else if (isLost(l)) out.lost++;
    });
    out.closeRate = (out.won + out.lost) ? out.won / (out.won + out.lost) : null;
    out.avgSaleCents = bookedN ? Math.round(bookedSum / bookedN) : null;

    out.spendCents = spendBetween(opt, startMs, endMs, cohort);
    out.cacStatus = out.spendCents == null || out.spendCents <= 0 ? 'no_spend' : !out.won ? 'no_sales' : 'ok';
    out.cacCents = out.cacStatus === 'ok' ? Math.round(out.spendCents / out.won) : null;

    // Gross profit: the profit scoreboard's math, never a guess.
    var gp = out.grossProfit;
    if (typeof opt.jobProfit !== 'function') gp.status = 'unavailable';
    else if (opt.collectedCentsByLead == null) gp.status = 'payments_unknown';
    else if (opt.costsByLead == null) gp.status = 'costs_unknown';
    else {
      var sum = 0;
      wonLeads.forEach(function (l) {
        var c = Math.max(0, int(opt.collectedCentsByLead[l.id]));
        var phase = typeof opt.phaseOf === 'function' ? opt.phaseOf(l, c) : null;
        var p = opt.jobProfit({ id: l.id, collectedCents: c, phase: phase, audit: l.costAudit }, opt.costsByLead[l.id] || []) || {};
        if (p.status === 'ok' && p.grossProfitCents != null) { gp.counted++; sum += int(p.grossProfitCents); gp.collectedCents += int(p.collectedCents); }
        else if (p.status === 'costs_missing') gp.costsMissing++;
        else if (p.status === 'no_payment') gp.unpaid++;
        else gp.notFinished++;
      });
      gp.status = gp.counted ? 'ok' : (wonLeads.length ? 'no_complete_jobs' : 'none');
      gp.cents = gp.counted ? sum : null;
    }

    // Funnel: only leads that came in once set / held were being recorded.
    if (since != null) {
      var f = { qualified: 0, set: 0, held: 0, won: 0 };
      cohort.forEach(function (l) {
        if (tm(l.createdAt) < since) { out.tracking.untrackedLeads++; return; }
        out.tracking.trackedLeads++;
        if (!isQualified(l)) return;
        f.qualified++;
        if (!(tm(l.appointmentSetAt) > 0)) return;
        f.set++;
        if (!(tm(l.appointmentHeldAt) > 0)) return;
        f.held++;
        if (isSale(l)) f.won++;
      });
      out.appointmentsSet = f.set;
      out.appointmentsHeld = f.held;
      out.funnel.stages = STAGES.map(function (s) {
        var r = rate(f[s.num], f[s.den]);
        return { key: s.key, label: s.label, help: s.help, num: r.num, den: r.den, rate: r.rate };
      });
      var best = null;
      out.funnel.stages.forEach(function (s) {
        if (s.rate == null || s.den < MIN_DENOMINATOR) return;
        if (best === null || s.rate < best.rate) best = s;   // ties keep the earlier stage
      });
      out.funnel.weakest = best ? best.key : null;
      out.funnel.weakestStatus = best ? 'ok' : 'not_enough_data';
    }
    return out;
  }

  var API = {
    PERIODS: PERIODS, MIN_DENOMINATOR: MIN_DENOMINATOR, STAGES: STAGES,
    NOT_QUALIFIED_OUTCOMES: NOT_QUALIFIED_OUTCOMES, NOT_QUALIFIED_OBJECTIONS: NOT_QUALIFIED_OBJECTIONS,
    isQualified: isQualified, trackedSince: trackedSince, spendBetween: spendBetween, sevenBasics: sevenBasics
  };
  if (root && typeof root === 'object') root.NBDSevenBasics = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : this);
