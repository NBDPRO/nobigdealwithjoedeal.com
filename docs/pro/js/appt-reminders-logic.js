/**
 * appt-reminders-logic.js — which appointment reminders are due (2026-12-17,
 * Stronger Summit game plan row 13). Pure: UMD, no DOM, injected clock.
 *
 * Three reminder points for every upcoming appointment on a lead:
 *   ar_day_before  about a day before        (due 28 h to 3 h before)
 *   ar_two_hours   about 2 hours before      (due 3 h to 30 min before)
 *   ar_on_my_way   about 10 minutes before   (due 30 min before to 10 min after; "on my way")
 * The windows do not overlap, so at any moment an appointment has at most one
 * reminder due. functions/appt-reminder-templates.js holds the same numbers
 * (the server picks the appointment and fills the time from them); a test pins
 * that the two agree.
 *
 * Appointments come from two places, the ones the CRM already keeps:
 *   - Cal.com bookings, appointments/{id} { leadId, startTime, status } (cancelled ones out)
 *   - the lead's own timed visit, scheduledDate + scheduledStart (wall-clock in the company's zone)
 *
 *   - an event added on the customer page with a two-hour arrival window (2026-12-29,
 *     tasks/{id}.arrivalWindowMin 120); an event without that mark is not listed, as before
 *
 * A reminder the rep ticked Done is stamped on the lead as
 * apptRemindersDone[<key>_<start ms>] and is never offered again for that start
 * (a moved appointment has a new start, so it is offered again).
 *
 * Skipped and COUNTED, never shown: do-not-contact (isHardStop) and leads the
 * existing text check refuses (no textable phone, declined texting on the form,
 * STOP / Do Not Text on the lead) — estimate-follow-board.js isHardStop/canText,
 * the cheap client half of the server's textGate; the server stays the judge.
 *
 * NOTHING SENDS. The screen only offers a draft (fileLeadTextDraft with a key).
 * Ships dark behind the `apptReminders` flag.
 */
(function (root) {
  'use strict';

  var H = 3600000, MIN = 60000;
  var FLAG = 'apptReminders';
  var REMINDERS = [
    { key: 'ar_day_before', label: 'Day before', openMs: 28 * H, closeMs: 3 * H },
    { key: 'ar_two_hours', label: 'About 2 hours before', openMs: 3 * H, closeMs: 30 * MIN },
    { key: 'ar_on_my_way', label: 'About 10 minutes before (on my way)', openMs: 30 * MIN, closeMs: -10 * MIN }
  ];
  var ARRIVAL_WINDOW_MIN = 120;
  var DEFAULT_TZ = 'America/New_York';
  var DONE_FIELD = 'apptRemindersDone';

  function toMs(t) {
    if (t == null) return 0;
    if (typeof t === 'number') return isFinite(t) ? t : 0;
    if (t instanceof Date) return t.getTime() || 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.toDate === 'function') return t.toDate().getTime() || 0;
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var n = Date.parse(t);
    return isFinite(n) ? n : 0;
  }
  function byKey(key) { return REMINDERS.filter(function (r) { return r.key === key; })[0] || null; }
  // windowMin: an appointment with an arrival window keeps on-my-way due until the window ends.
  function isDue(key, startMs, nowMs, windowMin) {
    var r = byKey(key);
    if (!r || typeof startMs !== 'number' || !isFinite(startMs)) return false;
    var closeMs = key === 'ar_on_my_way' && windowMin > 0 ? -windowMin * MIN : r.closeMs;
    return nowMs >= startMs - r.openMs && nowMs < startMs - closeMs;
  }
  /** The one reminder due now for this start, or null. */
  function dueKey(startMs, nowMs, windowMin) {
    for (var i = 0; i < REMINDERS.length; i++) if (isDue(REMINDERS[i].key, startMs, nowMs, windowMin)) return REMINDERS[i].key;
    return null;
  }
  function doneKey(key, startMs) { return key + '_' + Math.round(startMs); }
  function isDone(lead, key, startMs) {
    var m = lead && lead[DONE_FIELD];
    return !!(m && typeof m === 'object' && Object.prototype.hasOwnProperty.call(m, doneKey(key, startMs)) && m[doneKey(key, startMs)]);
  }
  /** Each point's state for one start: done | due | later | missed. */
  function points(lead, startMs, nowMs, windowMin) {
    return REMINDERS.map(function (r) {
      var state = isDone(lead, r.key, startMs) ? 'done'
        : isDue(r.key, startMs, nowMs, windowMin) ? 'due'
          : nowMs < startMs - r.openMs ? 'later' : 'missed';
      return { key: r.key, label: r.label, state: state };
    });
  }
  function firstNameOf(l) {
    var f = String((l && l.firstName) || '').trim();
    return f ? f.split(/\s+/)[0] : '';
  }
  function nameOf(l) {
    var n = (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim();
    return n || String(l.name || l.customerName || '').trim() || String(l.address || '').split(',')[0] || 'Customer';
  }

  /** The lead's own timed visit as an instant, or 0. sw = schedule-window.js. */
  function scheduledMs(lead, tz, sw) {
    var l = lead || {};
    if (!sw || typeof sw.localToUtcMs !== 'function') return 0;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(l.scheduledDate || '')) || !/^\d{2}:\d{2}$/.test(String(l.scheduledStart || ''))) return 0;
    var ms = sw.localToUtcMs(l.scheduledDate, l.scheduledStart, tz || DEFAULT_TZ);
    return typeof ms === 'number' && isFinite(ms) ? ms : 0;
  }

  /** "Today · 2:00 PM" / "Tomorrow · 9:30 AM" / "Fri, Dec 19 · 8:00 AM", in tz. */
  function whenLabel(startMs, nowMs, tz, windowMin) {
    var zone = tz || DEFAULT_TZ;
    var ymd = function (t) { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)); };
    var dayNo = function (s) { return Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000); };
    var diff = dayNo(ymd(startMs)) - dayNo(ymd(nowMs));
    var day = diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow'
      : new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(startMs));
    var time = function (t) { return new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(t)).replace(/\u202f|\u00a0/g, ' '); };
    return day + ' · ' + time(startMs) + (windowMin > 0 ? ' to ' + time(startMs + windowMin * MIN) : '');
  }

  /** The live events that carry an arrival window, from tasks.js's cache { leadId: [task] }. Same test as the server's eventWindows. */
  function windowEvents(cache) {
    var out = [];
    Object.keys(cache || {}).forEach(function (id) {
      (cache[id] || []).forEach(function (t) {
        if (!t || t.type !== 'event' || t.arrivalWindowMin !== ARRIVAL_WINDOW_MIN || t.done || t.deleted === true || t.cancelled === true || t.status === 'cancelled') return;
        var ms = toMs(t.eventAt);
        if (ms) out.push({ leadId: id, ms: ms });
      });
    });
    return out;
  }

  /**
   * @param {object[]} leads  the rep's leads (window._leads, a rep's own only)
   * @param {object[]} bookings appointments/{id} docs the rep can read
   * @param {number} nowMs
   * @param {{tz?:string, sw?:object, isHardStop:function, canText:function, isClosedLead?:function}} opts
   * @returns {{rows:object[], total:number, skipped:{dnc:number, noText:number}, unlinked:number}}
   */
  function buildReminders(leads, bookings, nowMs, opts) {
    var o = opts || {};
    var out = { rows: [], total: 0, skipped: { dnc: 0, noText: 0 }, unlinked: 0 };
    var byId = {};
    (leads || []).forEach(function (l) {
      if (!l || !l.id || l.deleted === true || l.e2eTestData) return;
      if (typeof o.isClosedLead === 'function' && o.isClosedLead(l)) return;
      byId[l.id] = l;
    });
    var starts = {};   // leadId -> [{ms, source}]
    function add(id, ms, source, windowMin) {
      if (!ms) return;
      var list = starts[id] || (starts[id] = []);
      if (list.some(function (x) { return Math.abs(x.ms - ms) <= 5 * MIN; })) return;
      list.push({ ms: ms, source: source, windowMin: windowMin || 0 });
    }
    // Made on the customer page with a two-hour arrival window. First, so the same time in another list keeps its window.
    windowEvents(o.taskCache).forEach(function (e) { if (byId[e.leadId]) add(e.leadId, e.ms, 'event', ARRIVAL_WINDOW_MIN); });
    (bookings || []).forEach(function (b) {
      if (!b || b.status === 'cancelled') return;
      var ms = toMs(b.startTime);
      if (!ms || !dueKey(ms, nowMs)) return;
      if (!b.leadId) { out.unlinked++; return; }   // booked online, not matched to a customer card
      var l = byId[b.leadId];
      if (!l) return;                                // closed, deleted or a teammate's lead
      add(l.id, ms, 'booking');
    });
    Object.keys(byId).forEach(function (id) { add(id, scheduledMs(byId[id], o.tz, o.sw), 'scheduled'); });

    Object.keys(starts).forEach(function (id) {
      var l = byId[id];
      starts[id].forEach(function (s) {
        var key = dueKey(s.ms, nowMs, s.windowMin);
        if (!key || isDone(l, key, s.ms)) return;
        if (typeof o.isHardStop === 'function' && o.isHardStop(l)) { out.skipped.dnc++; return; }
        if (typeof o.canText === 'function' && !o.canText(l)) { out.skipped.noText++; return; }
        out.rows.push({
          leadId: id, name: nameOf(l), firstName: firstNameOf(l), key: key, label: byKey(key).label,
          startMs: s.ms, source: s.source, when: whenLabel(s.ms, nowMs, o.tz, s.windowMin), points: points(l, s.ms, nowMs, s.windowMin)
        });
      });
    });
    out.rows.sort(function (a, b) { return (a.startMs - b.startMs) || (a.leadId < b.leadId ? -1 : 1); });
    out.total = out.rows.length;
    return out;
  }

  /** The lead write for a Done tick: one map entry, the time it was ticked. */
  function donePatch(key, startMs, nowMs) {
    var p = {};
    p[DONE_FIELD + '.' + doneKey(key, startMs)] = nowMs;
    return p;
  }
  /** The same, as the local lead copy should look after it (nested map, other entries kept). */
  function doneLocal(lead, key, startMs, nowMs) {
    var m = Object.assign({}, (lead && lead[DONE_FIELD]) || {});
    m[doneKey(key, startMs)] = nowMs;
    var p = {};
    p[DONE_FIELD] = m;
    return p;
  }
  /** The internal timeline note for a Done tick (never shown to the customer). */
  function noteText(row) {
    return 'Appointment reminder logged (' + (byKey(row.key) || { label: row.key }).label.toLowerCase() + ') for ' + row.when + '.';
  }
  /** "2 skipped: 1 do-not-contact, 1 with no text on file" or ''. */
  function skippedLine(skipped) {
    var s = skipped || {}, n = (s.dnc || 0) + (s.noText || 0);
    if (!n) return '';
    var parts = [];
    if (s.dnc) parts.push(s.dnc + ' do-not-contact');
    if (s.noText) parts.push(s.noText + ' with no text consent or no textable phone');
    return n + ' skipped: ' + parts.join(', ') + '.';
  }

  var pure = {
    FLAG: FLAG, REMINDERS: REMINDERS, DONE_FIELD: DONE_FIELD, DEFAULT_TZ: DEFAULT_TZ,
    toMs: toMs, isDue: isDue, dueKey: dueKey, doneKey: doneKey, isDone: isDone, points: points,
    scheduledMs: scheduledMs, windowEvents: windowEvents, whenLabel: whenLabel, buildReminders: buildReminders,
    donePatch: donePatch, doneLocal: doneLocal, noteText: noteText, skippedLine: skippedLine
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (root && root.document) root.NBDApptRemindersLogic = pure;
})(typeof window !== 'undefined' ? window : this);
