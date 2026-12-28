/**
 * weekly-logic.js — pure math for the Weekly tab (2026-12-09). No DOM, no Firestore.
 *
 * Week = Monday 00:00:00.000 through Sunday 23:59:59.999 in the company's time
 * zone (o.tz, an IANA name; default US Eastern). The zone is always an input:
 * this file never reads the device zone, so a phone on Pacific time and the
 * server on UTC get the same weeks, 167 and 169 hour DST weeks included.
 * Per lead-source row: leads that entered the pipeline that week, BOOKED (an inspection
 * appointment is scheduled in the CRM), spend,
 * cost per lead, cost per booked inspection. Booked = a Cal.com booking (appointments/{id} with leadId and a
 * status that is not 'cancelled') for the lead; if every booking for it is cancelled it is NOT booked; a lead with
 * no booking doc falls back to lead.inspectionDate being set. Only bookings starting at or after
 * bookingsFromMs(week) count (BOOKING_LOOKBACK_DAYS before the week's Monday, company zone): the
 * tab and the Monday digest read from there, so what else was read never changes a week (a door-knock
 * prospect is often booked before it is promoted). Source = the owner-confirmed
 * source, else "unconfirmed" (never inferred from the intake hint).
 *
 * When a lead entered the pipeline (2026-12-10 review): promotedAt (a door-knock
 * prospect promoted to customer, crm-portal-bridge.js promoteProspect) else
 * createdAt. A repeat customer's new job (leads/{id}/jobs with origin 'add_job',
 * passed as o.jobsByLead) counts as a lead of the week the job was added, under
 * the customer's confirmed source, and never as booked (bookings are per customer,
 * not per job); a job added in the same week the customer came in is not a second lead. Customers brought in by the CSV importer (data-import.js stamps
 * importedAt and meter: 'import') are not new leads: they are counted in
 * report.imported instead. A lead with no usable date is counted in
 * report.undated, never dropped silently.
 *
 * Spend is a monthly per-platform number (lead_spend). A month is split by
 * calendar day in whole cents: floor(total / days) each day, the remainder on
 * the month's last day, so weeks always add back up to the month exactly.
 * A source with no spend entered has spendCents = null ("Not connected"),
 * never 0. A week that runs into a month with no spend entered for that source
 * has spendCents = null, spendPartialCents = the entered part and
 * spendMissingMonths = ['YYYY-MM', ...]: the screen says which month is missing.
 * The week still running is partial (report.partial): its spend counts only
 * the days so far (today included), and it raises no alerts.
 *
 * Alerts (each threshold blank = that alert is off; never from a partial week):
 *   costPerBookedMaxCents  cost per booked inspection above the ceiling, or
 *                          spend and leads with no inspection booked at all
 *   zeroLeadSpend          (flag) spend with zero leads that week; while that week has leads
 *                          not confirmed yet it says "no confirmed leads" and how many wait
 *   volumeDropPct          leads down by >= N% vs the prior four-week average
 * Each alert carries a plain-words message in dollars with the source's label
 * (alerts({ labelOf }) names a source; otherwise the key in words).
 */
(function (root) {
  'use strict';

  var DEFAULT_TZ = 'America/New_York', DAY = 86400000, BOOKING_LOOKBACK_DAYS = 56;
  var MIN_MS = Date.UTC(2000, 0, 1), MAX_MS = Date.UTC(2100, 0, 1);   // outside = not a real lead date

  // One formatter per zone, built on first use and kept (building one per lead froze the tab).
  var fmts = Object.create(null);
  function fmtFor(tz) {
    if (!Object.prototype.hasOwnProperty.call(fmts, tz)) {
      try {
        fmts[tz] = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
      } catch (e) { fmts[tz] = null; }
    }
    return fmts[tz];
  }
  /** The zone to use: the one given if it exists, else the default. Never the device's. */
  function zoneOf(tz) { return typeof tz === 'string' && tz && fmtFor(tz) ? tz : DEFAULT_TZ; }
  /** Wall-clock parts of an instant in a zone. */
  function wall(ms, tz) {
    var p = {}, parts = fmtFor(zoneOf(tz)).formatToParts(new Date(ms));
    for (var i = 0; i < parts.length; i++) if (parts[i].type !== 'literal') p[parts[i].type] = +parts[i].value;
    return { y: p.year, m: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
  }
  /** The zone's offset from UTC at an instant, in ms (wall minus UTC). */
  function offsetAt(ms, tz) {
    var w = wall(ms, tz), whole = Math.floor(ms / 1000) * 1000;
    return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - whole;
  }
  /** The instant a wall-clock time (given as if UTC) happens in the zone. */
  function wallToMs(asUtc, tz) {
    var t = asUtc - offsetAt(asUtc, tz);
    return asUtc - offsetAt(t, tz);
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dayOf(ms, tz) { var w = wall(ms, tz); return w.y + '-' + pad(w.m) + '-' + pad(w.d); }
  function ymdToUtc(ymd) { var p = ymd.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function utcToYmd(u) { return new Date(u).toISOString().slice(0, 10); }
  function addDays(ymd, n) { return utcToYmd(ymdToUtc(ymd) + n * DAY); }
  /** Monday (YYYY-MM-DD) of the week holding ymd. */
  function mondayOf(ymd) {
    var dow = new Date(ymdToUtc(ymd)).getUTCDay();        // 0 Sun .. 6 Sat
    return addDays(ymd, -((dow + 6) % 7));
  }
  /** First instant of a calendar day in the zone. */
  function dayStartMs(ymd, tz) { return wallToMs(ymdToUtc(ymd), tz); }
  /** The Monday-Sunday week holding ymd: { from, to, startMs, endMs } with endMs the week's last millisecond. */
  function weekBounds(ymd, tz) {
    var z = zoneOf(tz), monday = mondayOf(ymd);
    return { from: monday, to: addDays(monday, 6), startMs: dayStartMs(monday, z), endMs: dayStartMs(addDays(monday, 7), z) - 1 };
  }
  /** The first instant whose bookings count for the week holding ymd: BOOKING_LOOKBACK_DAYS before its Monday. */
  function bookingsFromMs(ymd, tz) { return dayStartMs(addDays(mondayOf(ymd), -BOOKING_LOOKBACK_DAYS), zoneOf(tz)); }
  function daysInMonth(ym) { return new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate(); }

  function inRange(v) { return typeof v === 'number' && isFinite(v) && v >= MIN_MS && v < MAX_MS ? v : null; }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  /**
   * Milliseconds for any date form a lead can carry (Firestore Timestamp, {seconds}, {_seconds}, Date,
   * ISO string, millisecond or second number), or null. Never throws. A string with no offset is a wall
   * time in the company zone; a bare date is that day's midnight there.
   */
  function toMs(t, tz) {
    try {
      if (t == null || t === '' || typeof t === 'boolean') return null;
      if (typeof t === 'number') return inRange(t) != null ? t : (isFinite(t) && t > 0 ? inRange(t * 1000) : null);
      if (t instanceof Date) return inRange(t.getTime());
      if (typeof t === 'string') {
        var s = t.trim(), m;
        if (/^\d+(\.\d+)?$/.test(s)) return toMs(Number(s), tz);
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return inRange(dayStartMs(s, zoneOf(tz)));
        m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
        if (!m) return null;
        if (m[8]) return inRange(Date.parse(s.replace(' ', 'T')));
        return inRange(wallToMs(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), +((m[7] || '0') + '00').slice(0, 3)), zoneOf(tz)));
      }
      if (typeof t !== 'object') return null;
      if (typeof t.toMillis === 'function') return toMs(t.toMillis(), tz);
      if (typeof t.toDate === 'function') return toMs(t.toDate(), tz);
      var sec = num(t.seconds) != null ? t.seconds : num(t._seconds);
      if (sec == null) return null;
      var ns = num(t.nanoseconds) != null ? t.nanoseconds : (num(t._nanoseconds) || 0);
      return inRange(sec * 1000 + Math.floor(ns / 1e6));
    } catch (e) { return null; }
  }

  /** Whole cents the month's spend assigns to one calendar day. */
  function dayShare(monthCents, ymd) {
    var total = Math.round(Number(monthCents) || 0);
    if (total <= 0) return 0;
    var dim = daysInMonth(ymd.slice(0, 7)), d = +ymd.slice(8, 10);
    return Math.floor(total / dim) + (d === dim ? total % dim : 0);
  }
  function own(o, k) { return o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  /**
   * Spend over the given days under one spend key (string or array):
   * { cents (null if no month has any entered), missing: months with none entered while another has }.
   */
  function spendOver(spendMonths, spendKey, days) {
    if (!spendMonths || !spendKey) return { cents: null, missing: [] };
    var keys = Array.isArray(spendKey) ? spendKey : [spendKey], sum = 0, has = {}, order = [];
    days.forEach(function (day) {
      var ym = day.slice(0, 7), mo = own(spendMonths, ym) || {};
      if (!(ym in has)) { has[ym] = false; order.push(ym); }
      keys.forEach(function (k) {
        var v = Number(own(mo, k));
        if (v > 0) { sum += dayShare(v, day); has[ym] = true; }
      });
    });
    if (!order.some(function (ym) { return has[ym]; })) return { cents: null, missing: [] };
    return { cents: sum, missing: order.filter(function (ym) { return !has[ym]; }) };
  }
  function weekDays(monday, n) { var out = []; for (var i = 0; i < n; i++) out.push(addDays(monday, i)); return out; }
  /** Spend cents for the whole week starting at monday; null if none entered or a month of it is missing. */
  function weekSpend(spendMonths, spendKey, monday) {
    var s = spendOver(spendMonths, spendKey, weekDays(monday, 7));
    return s.missing.length ? null : s.cents;
  }
  function per(spend, n) { return spend == null || !n ? null : Math.round(spend / n); }

  function counts(l) { return !!l && l.deleted !== true && !l.e2eTestData && !l.isProspect; }
  function isImported(l) { return l.importedAt != null || l.meter === 'import'; }
  /**
   * Every pipeline entry: { ms (null = undated), lead, repeat, imported }. One per counted lead (promotedAt,
   * else createdAt) plus one per repeat job (origin 'add_job', not deleted) from o.jobsByLead.
   */
  function entries(o, tz) {
    var out = [];
    (o.leads || []).forEach(function (l) {
      if (!counts(l)) return;
      var promoted = toMs(l.promotedAt, tz), at = promoted != null ? promoted : toMs(l.createdAt, tz);
      out.push({ ms: at, lead: l, repeat: false, imported: isImported(l) });
      var js = l.id != null ? own(o.jobsByLead, String(l.id)) : null, wk = at != null ? mondayOf(dayOf(at, tz)) : null;
      (Array.isArray(js) ? js : []).forEach(function (j) {
        if (!j || j.deleted === true || j.origin !== 'add_job') return;
        var jm = toMs(j.createdAt, tz);
        // the customer's own week already counts them: a job added that same week is not a second lead
        // (an imported customer is never counted as a new lead, so their new job always is one)
        if (!isImported(l) && jm != null && wk != null && mondayOf(dayOf(jm, tz)) <= wk) return;
        out.push({ ms: jm, lead: l, repeat: true, imported: false });
      });
    });
    return out;
  }

  /**
   * @param {{leads:Array, appointments:Array, jobsByLead:Object, spendMonths:Object, spendKeyOf:Function,
   *          sourceKeys:Array, isSourceKey:Function, sourceOf:?Function, nowMs:number, tz:string, weekStart:string}} o
   *   spendKeyOf(sourceKey) -> spend key(s) or null.  sourceOf(stored) (optional) -> the key a stored confirmedSource
   *   counts under (a retired key folds into its successor: lead-source-fixer.js LEGACY_SOURCE).  weekStart (YYYY-MM-DD, any day) picks the week; default = the
   *   week holding nowMs in tz.
   * @returns {{week:{from,to,startMs,endMs}, partial:boolean, daysCounted:number, rows:Array, total:Object,
   *            imported:number, undated:number}}
   */
  function weekReport(o) {
    var tz = zoneOf(o.tz), now = o.nowMs || Date.now();
    var week = weekBounds(o.weekStart || dayOf(now, tz), tz), monday = week.from;
    var partial = now <= week.endMs, daysCounted = 7;
    if (partial) { daysCounted = 0; while (daysCounted < 7 && dayStartMs(addDays(monday, daysCounted), tz) <= now) daysCounted++; }
    // No prototype: a source key or lead id such as "__proto__" or "constructor" is just a key here.
    var rows = Object.create(null), imported = 0, undated = 0;
    var appt = Object.create(null);                          // leadId -> true (a live booking) / false (only cancelled ones)
    var bookFrom = bookingsFromMs(monday, tz);
    (o.appointments || []).forEach(function (a) {
      if (!a || !a.leadId) return;
      var at = toMs(a.startTime, tz);
      if (at != null && at < bookFrom) return;               // before this week's look-back: never counts, however far back was read
      var id = String(a.leadId), live = String(a.status || '') !== 'cancelled';
      appt[id] = appt[id] === true || live;
    });
    function isBooked(l) { return l.id != null && appt[String(l.id)] !== undefined ? appt[String(l.id)] : toMs(l.inspectionDate, tz) != null; }
    function row(k) { return rows[k] || (rows[k] = { source: k, leads: 0, booked: 0, repeat: 0, spendCents: null, spendPartialCents: null, spendMissingMonths: [], costPerLeadCents: null, costPerBookedCents: null }); }
    entries(o, tz).forEach(function (e) {
      if (e.ms == null) { if (!e.imported) undated++; return; }
      if (e.ms < week.startMs || e.ms > week.endMs) return;
      if (e.imported) { imported++; return; }
      var l = e.lead;
      var cs = o.sourceOf ? o.sourceOf(l.confirmedSource) : l.confirmedSource;   // sourceOf: a legacy key read as today's
      var k = o.isSourceKey && o.isSourceKey(cs) ? cs : 'unconfirmed';
      var r = row(k);
      r.leads++;
      if (e.repeat) r.repeat++;
      else if (isBooked(l)) r.booked++;
    });
    // sources with spend but no leads still get a row (the zero-lead alert needs them)
    var spendSeen = Object.create(null), days = weekDays(monday, daysCounted);
    if (o.spendKeyOf && o.sourceKeys) {
      o.sourceKeys.forEach(function (k) {
        var s = spendOver(o.spendMonths, o.spendKeyOf(k), days);
        if (s.cents != null) { row(k); spendSeen[k] = s; }
      });
    }
    var list = Object.keys(rows).map(function (k) {
      var r = rows[k], s = spendSeen[k];
      if (s && s.missing.length) { r.spendPartialCents = s.cents; r.spendMissingMonths = s.missing; }
      else if (s) r.spendCents = s.cents;
      r.costPerLeadCents = per(r.spendCents, r.leads);
      r.costPerBookedCents = per(r.spendCents, r.booked);
      return r;
    }).sort(function (a, b) { return b.leads - a.leads || (a.source < b.source ? -1 : 1); });
    var total = { leads: 0, booked: 0, spendCents: null, spendMissingMonths: [] };
    list.forEach(function (r) {
      total.leads += r.leads; total.booked += r.booked;
      if (r.spendCents != null) total.spendCents = (total.spendCents || 0) + r.spendCents;
      r.spendMissingMonths.forEach(function (ym) { if (total.spendMissingMonths.indexOf(ym) < 0) total.spendMissingMonths.push(ym); });
    });
    if (total.spendMissingMonths.length) { total.spendMissingMonths.sort(); total.spendCents = null; }
    total.costPerLeadCents = per(total.spendCents, total.leads);
    total.costPerBookedCents = per(total.spendCents, total.booked);
    return { week: week, partial: partial, daysCounted: daysCounted, rows: list, total: total, imported: imported, undated: undated };
  }

  /** Total leads per week for the four weeks before `monday`, oldest first (same counting as weekReport). */
  function priorLeadCounts(o, monday) {
    var tz = zoneOf(o.tz), all = entries(o, tz), out = [];
    for (var w = 4; w >= 1; w--) {
      var b = weekBounds(addDays(monday, -7 * w), tz), n = 0;
      all.forEach(function (e) { if (!e.imported && e.ms != null && e.ms >= b.startMs && e.ms <= b.endMs) n++; });
      out.push(n);
    }
    return out;
  }

  /** Dollar text for cents, with cents only when there are some: 123456 -> "$1,234.56", 500 -> "$5". */
  function fmtDollars(c) {
    var v = Math.round(Number(c) || 0), a = Math.abs(v), r = a % 100;
    var d = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (v < 0 ? '-' : '') + '$' + d + (r ? '.' + pad(r) : '');
  }
  function defaultLabel(k) {
    if (k === 'unconfirmed') return 'Not confirmed yet';
    var s = String(k).replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function posInt(v) { var n = Number(v); return isFinite(n) && n > 0 ? Math.round(n) : null; }
  /**
   * @param {{report:Object, priorCounts:number[], thresholds:{costPerBookedMaxCents,zeroLeadSpend,volumeDropPct},
   *          labelOf:Function}} a   labelOf(sourceKey) -> the source's display name (optional)
   * @returns {Array<{type,source?,label?,message,...}>} empty while every threshold is blank, and for a partial week
   */
  function alerts(a) {
    var th = a.thresholds || {}, out = [], rep = a.report;
    if (!rep || rep.partial === true) return out;
    var name = function (k) { var l = typeof a.labelOf === 'function' ? a.labelOf(k) : null; return l ? String(l) : defaultLabel(k); };
    var ceil = posInt(th.costPerBookedMaxCents);
    if (ceil) rep.rows.forEach(function (r) {
      if (r.spendCents != null && r.spendCents > 0 && r.leads > 0 && r.booked === 0) {
        var label = name(r.source);
        out.push({ type: 'costPerBooked', source: r.source, label: label, valueCents: null, spendCents: r.spendCents, limitCents: ceil, leads: r.leads, booked: 0,
          message: label + ': ' + fmtDollars(r.spendCents) + ' spent, ' + r.leads + ' lead' + (r.leads === 1 ? '' : 's') + ', no inspections booked.' });
      } else if (r.costPerBookedCents != null && r.costPerBookedCents > ceil) {
        var lb = name(r.source);
        out.push({ type: 'costPerBooked', source: r.source, label: lb, valueCents: r.costPerBookedCents, spendCents: r.spendCents, limitCents: ceil, leads: r.leads, booked: r.booked,
          message: lb + ': ' + fmtDollars(r.costPerBookedCents) + ' per booked inspection, over your ' + fmtDollars(ceil) + ' limit.' });
      }
    });
    // Leads not confirmed yet may be this source's: then the week has no CONFIRMED leads, not no leads.
    var waiting = rep.rows.reduce(function (s, r) { return s + (r.source === 'unconfirmed' ? r.leads : 0); }, 0);
    if (th.zeroLeadSpend === true) rep.rows.forEach(function (r) {
      if (r.spendCents > 0 && r.leads === 0) {   // a month set to $0 is nothing spent
        var label = name(r.source);
        out.push({ type: 'zeroLeadSpend', source: r.source, label: label, spendCents: r.spendCents, unconfirmedLeads: waiting,
          message: label + ': ' + fmtDollars(r.spendCents) + ' spent, ' + (waiting ? 'no confirmed leads that week (' + waiting + ' lead' + (waiting === 1 ? '' : 's') + ' not confirmed yet).' : 'no leads that week.') });
      }
    });
    var drop = posInt(th.volumeDropPct), prior = a.priorCounts || [];
    if (drop && prior.length === 4) {
      var avg = prior.reduce(function (s, n) { return s + n; }, 0) / 4;
      if (avg > 0 && (avg - rep.total.leads) * 100 >= drop * avg) {
        var pct = Math.round((avg - rep.total.leads) * 100 / avg), avg1 = Math.round(avg * 10) / 10;
        out.push({ type: 'volumeDrop', leads: rep.total.leads, average: avg1, pct: pct, limitPct: drop,
          message: 'Leads down ' + pct + '%: ' + rep.total.leads + ' that week, against ' + avg1 + ' a week over the 4 weeks before.' });
      }
    }
    return out;
  }

  var api = { weekReport: weekReport, priorLeadCounts: priorLeadCounts, alerts: alerts, mondayOf: mondayOf, addDays: addDays, dayShare: dayShare, weekSpend: weekSpend, dayOf: dayOf,
    weekBounds: weekBounds, bookingsFromMs: bookingsFromMs, toMs: toMs, fmtDollars: fmtDollars, DEFAULT_TZ: DEFAULT_TZ };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDWeeklyLogic = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
