/**
 * weekly-logic.js — pure math for the Weekly tab (2026-12-09). No DOM, no Firestore.
 *
 * Week = Monday through Sunday in the tenant's time zone (default US Eastern).
 * Per lead-source row: leads created that week, BOOKED (an inspection
 * appointment is scheduled in the CRM), spend,
 * cost per lead, cost per booked inspection. Booked = a Cal.com booking (appointments/{id} with leadId and a
 * status that is not 'cancelled') for the lead; if every booking for it is cancelled it is NOT booked; a lead with
 * no booking doc falls back to lead.inspectionDate being set. Source = the owner-confirmed
 * source, else "unconfirmed" (never inferred from the intake hint).
 *
 * Spend is a monthly per-platform number (lead_spend). A month is split by
 * calendar day in whole cents: floor(total / days) each day, the remainder on
 * the month's last day, so weeks always add back up to the month exactly.
 * A source with no spend entered has spendCents = null ("Not connected"),
 * never 0.
 *
 * Alerts (each threshold blank = that alert is off):
 *   costPerBookedMaxCents  cost per booked inspection above the ceiling
 *   zeroLeadSpend          (flag) spend with zero leads that week
 *   volumeDropPct          leads down by >= N% vs the prior four-week average
 */
(function (root) {
  'use strict';

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return t;
    if (t instanceof Date) return t.getTime();
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.toDate === 'function') return t.toDate().getTime();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return isFinite(v) ? v : 0;
  }
  function dayOf(ms, tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
  }
  function ymdToUtc(ymd) { var p = ymd.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function utcToYmd(u) { return new Date(u).toISOString().slice(0, 10); }
  function addDays(ymd, n) { return utcToYmd(ymdToUtc(ymd) + n * 86400000); }
  /** Monday (YYYY-MM-DD) of the week holding ymd. */
  function mondayOf(ymd) {
    var dow = new Date(ymdToUtc(ymd)).getUTCDay();        // 0 Sun .. 6 Sat
    return addDays(ymd, -((dow + 6) % 7));
  }
  function daysInMonth(ym) { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); }

  /** Whole cents the month's spend assigns to one calendar day. */
  function dayShare(monthCents, ymd) {
    var total = Math.round(Number(monthCents) || 0);
    if (total <= 0) return 0;
    var dim = daysInMonth(ymd.slice(0, 7)), d = +ymd.slice(8, 10);
    return Math.floor(total / dim) + (d === dim ? total % dim : 0);
  }
  /** Spend cents for the week starting at monday under one spend key (string or array); null if none entered. */
  function weekSpend(spendMonths, spendKey, monday) {
    if (!spendMonths || !spendKey) return null;
    var keys = Array.isArray(spendKey) ? spendKey : [spendKey], sum = 0, any = false;
    for (var i = 0; i < 7; i++) {
      var day = addDays(monday, i), mo = (spendMonths[day.slice(0, 7)]) || {};
      keys.forEach(function (k) {
        var v = Number(mo[k]);
        if (v > 0) { sum += dayShare(v, day); any = true; }
      });
    }
    return any ? sum : null;
  }
  function per(spend, n) { return spend == null || !n ? null : Math.round(spend / n); }

  /**
   * @param {{leads:Array, spendMonths:Object, spendKeyOf:Function, isSourceKey:Function, nowMs:number,
   *          tz:string, weeksBack:number, weekStart:string}} o
   *   spendKeyOf(sourceKey) -> spend key(s) or null.  weekStart (YYYY-MM-DD, any day) picks the week; default = current.
   * @returns {{week:{from,to}, rows:Array, total:Object}}
   */
  function weekReport(o) {
    var tz = o.tz || 'America/New_York', now = o.nowMs || Date.now();
    var monday = mondayOf(o.weekStart || dayOf(now, tz)), sunday = addDays(monday, 6);
    var rows = {};
    var appt = {};                                           // leadId -> true (a live booking) / false (only cancelled ones)
    (o.appointments || []).forEach(function (a) {
      if (!a || !a.leadId) return;
      var id = String(a.leadId), live = String(a.status || '') !== 'cancelled';
      appt[id] = appt[id] === true || live;
    });
    function isBooked(l) { return l.id != null && appt[String(l.id)] !== undefined ? appt[String(l.id)] : toMs(l.inspectionDate) > 0; }
    function row(k) { return rows[k] || (rows[k] = { source: k, leads: 0, booked: 0, spendCents: null, costPerLeadCents: null, costPerBookedCents: null }); }
    (o.leads || []).forEach(function (l) {
      if (!l || l.deleted === true || l.e2eTestData || l.isProspect) return;
      var t = toMs(l.createdAt);
      if (!t) return;
      var day = dayOf(t, tz);
      if (day < monday || day > sunday) return;
      var k = o.isSourceKey && o.isSourceKey(l.confirmedSource) ? l.confirmedSource : 'unconfirmed';
      var r = row(k);
      r.leads++;
      if (isBooked(l)) r.booked++;
    });
    // sources with spend but no leads still get a row (the zero-lead alert needs them)
    var spendSeen = {};
    if (o.spendKeyOf && o.sourceKeys) {
      o.sourceKeys.forEach(function (k) {
        var s = weekSpend(o.spendMonths, o.spendKeyOf(k), monday);
        if (s != null) { row(k); spendSeen[k] = s; }
      });
    }
    var list = Object.keys(rows).map(function (k) {
      var r = rows[k];
      r.spendCents = spendSeen[k] != null ? spendSeen[k] : null;
      r.costPerLeadCents = per(r.spendCents, r.leads);
      r.costPerBookedCents = per(r.spendCents, r.booked);
      return r;
    }).sort(function (a, b) { return b.leads - a.leads || (a.source < b.source ? -1 : 1); });
    var total = { leads: 0, booked: 0, spendCents: null };
    list.forEach(function (r) {
      total.leads += r.leads; total.booked += r.booked;
      if (r.spendCents != null) total.spendCents = (total.spendCents || 0) + r.spendCents;
    });
    total.costPerLeadCents = per(total.spendCents, total.leads);
    total.costPerBookedCents = per(total.spendCents, total.booked);
    return { week: { from: monday, to: sunday }, rows: list, total: total };
  }

  /** Total leads per week for the four weeks before `monday`, oldest first. */
  function priorLeadCounts(o, monday) {
    var tz = o.tz || 'America/New_York', out = [];
    for (var w = 4; w >= 1; w--) {
      var from = addDays(monday, -7 * w), to = addDays(from, 6), n = 0;
      (o.leads || []).forEach(function (l) {
        if (!l || l.deleted === true || l.e2eTestData || l.isProspect) return;
        var t = toMs(l.createdAt); if (!t) return;
        var d = dayOf(t, tz); if (d >= from && d <= to) n++;
      });
      out.push(n);
    }
    return out;
  }

  function posInt(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : null; }
  /**
   * @param {{report:Object, priorCounts:number[], thresholds:{costPerBookedMaxCents,zeroLeadSpend,volumeDropPct}}} a
   * @returns {Array<{type,source?,message}>} empty while every threshold is blank
   */
  function alerts(a) {
    var th = a.thresholds || {}, out = [], rep = a.report;
    var ceil = posInt(th.costPerBookedMaxCents);
    if (ceil) rep.rows.forEach(function (r) {
      if (r.costPerBookedCents != null && r.costPerBookedCents > ceil)
        out.push({ type: 'costPerBooked', source: r.source, message: r.source + ': cost per booked inspection ' + r.costPerBookedCents + ' cents is over the ' + ceil + ' cent ceiling' });
    });
    if (th.zeroLeadSpend === true) rep.rows.forEach(function (r) {
      if (r.spendCents != null && r.leads === 0)
        out.push({ type: 'zeroLeadSpend', source: r.source, message: r.source + ': spend this week with zero leads' });
    });
    var drop = posInt(th.volumeDropPct), prior = a.priorCounts || [];
    if (drop && prior.length === 4) {
      var avg = prior.reduce(function (s, n) { return s + n; }, 0) / 4;
      if (avg > 0 && (avg - rep.total.leads) * 100 >= drop * avg)
        out.push({ type: 'volumeDrop', message: 'Leads ' + rep.total.leads + ' vs a four-week average of ' + (Math.round(avg * 10) / 10) + ': down ' + Math.round((avg - rep.total.leads) * 100 / avg) + '%' });
    }
    return out;
  }

  var api = { weekReport: weekReport, priorLeadCounts: priorLeadCounts, alerts: alerts, mondayOf: mondayOf, addDays: addDays, dayShare: dayShare, weekSpend: weekSpend, dayOf: dayOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWeeklyLogic = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
