/**
 * arrival-window.js: two-hour arrival windows on new appointments, and a heads-up when a day is full
 * (flag serviceAreaAndWindows, off unless it is switched on; 2026-12-29). Customer page only.
 *
 *   Add Event         a ticked box, "Give the customer a two-hour arrival window". The person picks a
 *                     start; the customer is told that time to two hours later. Saved on the event as
 *                     arrivalWindowMin 120. An appointment made before has no mark and reads as it did.
 *   Open tasks        the window shows under the appointment, with "Inspection email": the CRM's own
 *                     inspection email, filled in, in the compose box. The person presses Send there.
 *   Reminder texts    the day-before, 2-hour and on-my-way drafts say the window (server:
 *                     functions/appt-reminder-templates.js; list: appt-reminders-logic.js), and so do
 *                     the calendar entry's notes (functions/calendar-feed-logic.js).
 *   Daily limit       companyProfile.maxAppointmentsPerDay (Settings, service-area.js). Reaching it
 *                     shows a line in Add Event. It never stops a save. Jobs on the schedule don't count.
 *
 * Times are read in the company's time zone, America/New_York when none is set. The end of a window is
 * two real hours after the start, so a clock change can't stretch it.
 *
 * Loaded by customer-tasks-ui.js only with the flag on. The top half is pure:
 * tests/service-area-and-windows-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'serviceAreaAndWindows';
  var WINDOW_MIN = 120;               // functions/appt-reminder-templates.js ARRIVAL_WINDOW_MIN
  var DEFAULT_TZ = 'America/New_York';

  function clock(ms, tz) {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms)).replace(/\u202f|\u00a0/g, ' ');
  }
  /** '2:00 PM to 4:00 PM' for a start, or ''. */
  function windowText(startMs, tz) {
    return startMs > 0 ? clock(startMs, tz) + ' to ' + clock(startMs + WINDOW_MIN * 60000, tz) : '';
  }
  function hasWindow(t) { return !!t && t.type === 'event' && t.arrivalWindowMin === WINDOW_MIN && Date.parse(t.eventAt) > 0; }
  /** The blanks in the CRM's inspection email (email_system.js inspectionScheduled). */
  function emailFields(t, lead, tz) {
    var ms = Date.parse(t.eventAt), l = lead || {};
    return {
      customerName: ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || 'there',
      address: l.address || 'your property',
      inspectionDate: new Intl.DateTimeFormat('en-US', { timeZone: tz || DEFAULT_TZ, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(ms)),
      inspectionTime: 'arriving between ' + clock(ms, tz) + ' and ' + clock(ms + WINDOW_MIN * 60000, tz)
    };
  }
  /** The company's daily limit, or 0 when none is set. */
  function dailyLimit(profile) {
    var n = Number(profile && profile.maxAppointmentsPerDay);
    return Math.floor(n) === n && n >= 1 && n <= 50 ? n : 0;
  }
  /** Appointments on a day: live events and live online bookings, each once. */
  function countDay(events, bookings) {
    var live = function (x) { return !!x && x.deleted !== true && x.cancelled !== true && x.status !== 'cancelled'; };
    return (events || []).filter(function (t) { return live(t) && t.type === 'event'; }).length + (bookings || []).filter(live).length;
  }
  function limitText(day, count, limit) {
    if (!limit || count < limit) return '';
    return 'Heads up: ' + day + ' already has ' + count + (count === 1 ? ' appointment' : ' appointments') + ', and your limit is ' + limit + ' a day. You can still add this one.';
  }

  var pure = { FLAG: FLAG, WINDOW_MIN: WINDOW_MIN, clock: clock, windowText: windowText, hasWindow: hasWindow, emailFields: emailFields, dailyLimit: dailyLimit, countDay: countDay, limitText: limitText };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document || root.NBDArrivalWindow) return;

  var w = root, doc = root.document;
  function on() { return !!(w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG)); }
  function el(id) { return doc.getElementById(id); }
  function profile() { return w._companyProfile || {}; }
  function tz() {
    var p = profile(), T = w.NBDCompanyTimeZone;
    var z = (T && T.current(p)) || p.timezone || p.timeZone || DEFAULT_TZ;
    try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return String(z); } catch (_) { return DEFAULT_TZ; }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

  /** The box and the day note, put into Add Event the first time it opens. */
  function mount() {
    var when = el('eventWhen');
    if (el('eventWindowRow') || !when) return;
    var host = el('eventNotifyRow');
    if (!host) return;
    host.insertAdjacentHTML('beforebegin', '<div class="ct-mb15" id="eventWindowRow"><label class="ct-row10 ct-muted"><input type="checkbox" id="eventWindow"> ' +
      'Give the customer a two-hour arrival window</label><div id="eventWindowText" class="ct-hint-inline"></div></div>');
    when.insertAdjacentHTML('afterend', '<div id="eventDayNote" class="sa-note" role="status"></div>');
    when.addEventListener('change', function () { show(); checkDay(); });
    el('eventWindow').addEventListener('change', show);
  }
  // Add Event saves the time as this phone reads it, so the preview reads it the same way.
  function startMs() { var v = (el('eventWhen') || {}).value; var t = v ? new Date(v).getTime() : 0; return t > 0 ? t : 0; }
  function show() {
    var t = el('eventWindowText'), b = el('eventWindow');
    if (t) t.textContent = b && b.checked && startMs() ? 'They are told: ' + windowText(startMs(), tz()) : '';
  }
  /** Add Event opened. */
  function open() {
    if (!on()) return;
    mount();
    if (el('eventWindow')) el('eventWindow').checked = true;
    if (el('eventDayNote')) el('eventDayNote').textContent = '';
    show();
  }
  /** NBDLeadEvents.add, with the mark when the box is ticked: its own event and its own duplicate check. */
  async function add(leadId, ev) {
    var E = w.NBDLeadEvents, b = el('eventWindow'), user = (w.auth && w.auth.currentUser) || {};
    if (!on() || !b || !b.checked) return E.add(leadId, ev);
    var event = E.build(leadId, ev, { uid: user.uid || null, email: user.email || 'Unknown', serverTimestamp: w.serverTimestamp });
    if (!event) throw new Error('An event needs a title and a date/time.');
    var dup = await E.findOpenDuplicate(leadId, event);
    if (dup) return dup.id;
    var ref = await w.addDoc(w.collection(w.db, 'leads', leadId, 'tasks'), Object.assign(event, { arrivalWindowMin: WINDOW_MIN }));
    return ref && ref.id;
  }

  var asked = 0;
  async function checkDay() {
    var note = el('eventDayNote'), limit = dailyLimit(profile()), at = startMs(), SW = w.NBDScheduleWindow;
    if (!note) return;
    note.textContent = '';
    if (!on() || !limit || !at || !SW) return;
    var mine = ++asked, zone = tz();
    var ymd = new Date(at).toLocaleDateString('en-CA', { timeZone: zone });
    var from = SW.localToUtcMs(ymd, '00:00', zone), to = SW.localToUtcMs(SW.addDays(ymd, 1), '00:00', zone);
    var c = w._userClaims || {}, uid = w.auth && w.auth.currentUser && w.auth.currentUser.uid;
    var team = ['company_admin', 'manager', 'viewer'].indexOf(c.role || '') !== -1 && c.companyId;
    var text = '';
    try {
      var group = w.collectionGroup || (await import('/assets/vendor/firebase/10.12.2/firebase-firestore.js')).collectionGroup;
      var got = await Promise.all([
        w.getDocs(w.query(group(w.db, 'tasks'), w.where(team ? 'companyId' : 'userId', '==', team ? c.companyId : uid),
          w.where('eventAt', '>=', new Date(from).toISOString()), w.where('eventAt', '<', new Date(to).toISOString()))),
        // Online bookings are readable only by their owner (firestore.rules), so these are yours.
        w.getDocs(w.query(w.collection(w.db, 'appointments'), w.where('userId', '==', uid), w.where('startTime', '>=', new Date(from)), w.where('startTime', '<', new Date(to))))
      ]);
      var rows = got.map(function (s) { return s.docs.map(function (d) { return d.data() || {}; }); });
      var day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(at));
      text = limitText(day, countDay(rows[0], rows[1]), limit);
    } catch (e) {
      console.warn('[arrival-window] day count failed', e && (e.code || e.message));
      text = 'That day\'s appointments could not be counted, so your daily limit was not checked.';
    }
    if (mine === asked) note.textContent = text;
  }

  var shown = {};
  /** Under an appointment in Open tasks: the window, and the email. */
  function rowHtml(t) {
    if (!on() || !hasWindow(t)) return '';
    shown[t.id] = t;
    return '<div class="ot-due">Customer told: ' + esc(windowText(Date.parse(t.eventAt), tz())) + '</div>' +
      '<button type="button" class="ot-btn" data-aw-email="' + esc(t.id) + '">Inspection email</button>';
  }
  doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-aw-email]') : null;
    var t = b && shown[b.getAttribute('data-aw-email')];
    if (!t || !on()) return;
    if (w.NBDRole && !w.NBDRole.guard()) return;
    var lead = w._leadDoc || {}, S = w.emailSystem;
    var m = S && S.populateTemplate('inspectionScheduled', emailFields(t, lead, tz()));
    if (!m || typeof w.openEmailModal !== 'function') return;
    w.openEmailModal({ to: lead.email || '', subject: m.subject, body: m.body, leadId: w._customerId, context: 'general' });
  });

  w.NBDArrivalWindow = Object.assign({ open: open, add: add, rowHtml: rowHtml, checkDay: checkDay }, pure);
  try { doc.dispatchEvent(new CustomEvent('nbd:arrival-window-ready')); } catch (_) { /* nothing drawn yet */ }
})(typeof window !== 'undefined' ? window : null);
