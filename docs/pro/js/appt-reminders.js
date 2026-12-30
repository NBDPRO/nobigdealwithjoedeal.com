/**
 * appt-reminders.js — the "Reminders due" section of the Follow-up board
 * (2026-12-17, Stronger Summit game plan row 13).
 *
 * The Follow-up board (follow-up-board.js) asks this module for a section while
 * its overlay is open, the same way it asks opp-approval.js. For every upcoming
 * appointment on the rep's leads (Cal.com bookings in appointments/, and the
 * lead's own timed scheduledDate + scheduledStart) it shows the one reminder
 * due now: the day before, about 2 hours before, or about 10 minutes before
 * ("on my way"). The rules are in appt-reminders-logic.js (loaded first).
 *
 * NOTHING SENDS AND NOTHING IS SCHEDULED. "Draft text" calls the EXISTING
 * fileLeadTextDraft callable with a template KEY (never words, never a time):
 * the server reads the appointment itself, fills the time, runs its STOP /
 * Do-Not-Text / consent / wording gates and files one draft_text in the Agent
 * inbox, which the owner edits and sends himself. "Done" writes one lead field
 * (apptRemindersDone.<key>_<start>) and a timeline note; it sends nothing.
 *
 * Reads, only while the board is open: appointments where userId == me,
 * starting from 15 minutes ago to 29 hours ahead (the (userId, startTime)
 * index weekly-data.js uses). A failed read is said under the list.
 *
 * Ships DARK behind the `apptReminders` flag (feature_flags/_default or per
 * user, absent = off), on top of the Follow-up board's own `followUpBoard`
 * flag. Flag off = renders nothing, reads nothing, writes nothing. Every CRM
 * string goes through esc(). Strict CSP: no inline handler, no inline style;
 * one delegated click listener.
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;
  var w = root, doc = root.document;
  if (w.NBDApptReminders) return;

  var FLAG = 'apptReminders';
  var MIN = 60000, H = 3600000;
  var CACHE_MS = 5 * MIN;
  var st = { bookings: null, readFailed: false, loadedAt: 0, repaint: null, busy: {}, drafted: {}, msg: '' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return w._userClaims || {}; }
  function role() { return String(claims().role || '').toLowerCase(); }
  function uid() { return w._user && w._user.uid; }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function L() { return w.NBDApptRemindersLogic || null; }
  function EB() { return (w.NBDEstimateFollowBoard && w.NBDEstimateFollowBoard._pure) || null; }
  function available() { return flagOn() && !!L() && !!EB() && role() !== 'viewer' && role() !== 'member'; }
  function repaint() { if (typeof st.repaint === 'function') st.repaint(); }
  function myLeads() {
    var all = Array.isArray(w._leads) ? w._leads : [], me = uid();
    return role() === 'sales_rep' ? all.filter(function (l) { return l && l.userId === me; }) : all;
  }
  function validTz(z) {
    if (typeof z !== 'string' || !z) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch (e) { return false; }
  }
  // The company's zone, the way the server picks it (agent-mcp-logic companyTimeZone), else schedule-window's default.
  function tz() {
    var p = w._companyProfile || {}, b = p.brand || {};
    return [p.timezone, p.timeZone, b.timezone, b.timeZone].filter(validTz)[0] || L().DEFAULT_TZ;
  }
  function data() {
    var eb = EB(), ef = w.NBDEstimateFollowups;
    return L().buildReminders(myLeads(), st.bookings || [], Date.now(), {
      tz: tz(), sw: w.NBDScheduleWindow || null,
      isHardStop: eb.isHardStop, canText: eb.canText, taskCache: w._taskCache || {},
      isClosedLead: ef && typeof ef.isClosedLead === 'function' ? ef.isClosedLead : null
    });
  }

  /** Read the rep's bookings once per open (cached 5 minutes). Reads only. */
  async function load(force) {
    if (!available() || !uid()) return false;
    if (!force && st.bookings && Date.now() - st.loadedAt < CACHE_MS) return true;
    if (!(w.getDocs && w.query && w.where && w.collection && (w.db || w._db))) { st.bookings = []; st.readFailed = true; repaint(); return false; }
    var now = Date.now();
    try {
      var snap = await w.getDocs(w.query(w.collection(w.db || w._db, 'appointments'), w.where('userId', '==', uid()),
        w.where('startTime', '>=', new Date(now - 15 * MIN)), w.where('startTime', '<=', new Date(now + 29 * H))));
      var out = [];
      snap.docs.forEach(function (d) { out.push(Object.assign({ id: d.id }, d.data() || {})); });
      st.bookings = out; st.readFailed = false;
    } catch (e) {
      st.bookings = []; st.readFailed = true;
    }
    st.loadedAt = Date.now();
    repaint();
    return !st.readFailed;
  }

  async function draft(leadId, key) {
    if (st.busy[leadId] || !available()) return;
    var ef = w.NBDEstimateFollowups;
    st.busy[leadId] = true; st.msg = ''; repaint();
    try {
      if (!ef || typeof ef.callable !== 'function') throw new Error('Drafting is still loading, try again');
      var out = await ef.callable('fileLeadTextDraft', { leadId: leadId, template: key });
      if (out.status === 'filed' || out.status === 'already_filed') st.drafted[leadId + '|' + key] = true;
      st.msg = String(out.message || (out.status === 'filed' ? 'Draft filed.' : 'Not drafted.'));
    } catch (e) { st.msg = 'Could not draft: ' + ((e && e.message) || 'unknown error'); }
    st.busy[leadId] = false; repaint();
  }

  function patchLocal(leadId, patch) {
    if (!Array.isArray(w._leads)) return;
    var i = w._leads.findIndex(function (l) { return l && l.id === leadId; });
    if (i >= 0) w._leads[i] = Object.assign({}, w._leads[i], patch);
  }
  async function done(leadId, key, startMs) {
    if (st.busy[leadId] || !available()) return;
    var Lg = L();
    var row = data().rows.filter(function (r) { return r.leadId === leadId && r.key === key && r.startMs === startMs; })[0];
    if (!row) return;
    if (!(w.db && w.doc && w.updateDoc)) { st.msg = 'Could not save that. Nothing was changed; try again.'; repaint(); return; }
    st.busy[leadId] = true; st.msg = ''; repaint();
    var now = Date.now();
    try {
      await w.updateDoc(w.doc(w.db, 'leads', leadId), Lg.donePatch(key, startMs, now));
      var lead = myLeads().filter(function (l) { return l && l.id === leadId; })[0];
      patchLocal(leadId, Lg.doneLocal(lead, key, startMs, now));
      st.msg = 'Marked done. Nothing was sent from here.';
      // The touch on the customer's timeline. Best effort, like the other activity notes.
      if (typeof w.addDoc === 'function' && w.collection && uid()) {
        Promise.resolve(w.addDoc(w.collection(w.db, 'notes'), {
          leadId: leadId, userId: uid(), createdBy: uid(), text: Lg.noteText(row),
          type: 'sms', source: 'appt_reminder', reminder: key,
          createdAt: w.serverTimestamp ? w.serverTimestamp() : new Date()
        })).catch(function (e) { console.warn('[appt-reminders] note write failed', e && e.message); });
      }
    } catch (e) {
      console.warn('[appt-reminders] write failed', e && e.message);
      st.msg = 'Could not save that. Nothing was changed; try again.';
    }
    st.busy[leadId] = false; repaint();
  }

  function pointsHtml(points) {
    var words = { done: 'done', due: 'due now', later: 'later', missed: 'passed' };
    return points.map(function (p) {
      var short = p.key === 'ar_day_before' ? 'Day before' : p.key === 'ar_two_hours' ? '2 hours' : '10 min';
      return '<span class="fub-chip">' + esc(short) + ': ' + esc(words[p.state] || p.state) + '</span>';
    }).join('');
  }
  function rowHtml(r) {
    var dis = st.busy[r.leadId] ? ' disabled' : '', id = esc(r.leadId);
    var drafted = st.drafted[r.leadId + '|' + r.key];
    var h = '<li class="fub-row" data-ar-row="' + id + '"><div class="fub-top">'
      + '<a class="fub-name" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>'
      + '<span class="fub-val">' + esc(r.when) + '</span></div>'
      + '<div class="fub-meta"><span class="fub-step">' + esc(r.label) + '</span>'
      + '<span>' + (r.source === 'booking' ? 'Booked online' : r.source === 'event' ? 'Appointment' : 'Scheduled visit') + '</span>' + pointsHtml(r.points) + '</div>';
    if (drafted) h += '<div class="fub-note">Draft waiting in your Agent inbox. Check the time, then send it from your phone.</div>';
    h += '<div class="fub-acts">';
    if (!drafted) h += '<button type="button" class="fub-btn fub-go" data-ar-act="draft" data-ar-id="' + id + '" data-ar-key="' + esc(r.key) + '"' + dis + '>Draft text</button>';
    h += '<button type="button" class="fub-btn" data-ar-act="done" data-ar-id="' + id + '" data-ar-key="' + esc(r.key) + '" data-ar-start="' + esc(String(r.startMs)) + '"' + dis + '>Done</button></div></li>';
    return h;
  }

  /** The section, or '' with the flag off. The board calls this on every paint. */
  function html() {
    if (!available()) return '';
    var h = '<section class="fub-group" data-ar-section="1"><h3 class="fub-gh">Reminders due</h3>';
    if (!st.bookings) return h + '<p class="fub-empty" role="status">Reading appointments…</p></section>';
    var d = data();
    h += '<p class="fub-sub">The day before, about 2 hours before, and about 10 minutes before (on my way). <b>Draft text</b> files a draft with the appointment time in your Agent inbox; nothing sends from here. <b>Done</b> logs the reminder on the customer.</p>';
    if (st.msg) h += '<div class="fub-result" role="status">' + esc(st.msg) + '</div>';
    if (!d.total) h += '<p class="fub-empty">No appointment reminders due right now.</p>';
    else h += '<ul class="fub-list">' + d.rows.map(rowHtml).join('') + '</ul>';
    var foot = [];
    var sk = L().skippedLine(d.skipped);
    if (sk) foot.push(sk);
    if (d.unlinked) foot.push(d.unlinked + (d.unlinked === 1 ? ' online booking is' : ' online bookings are') + ' not linked to a customer yet.');
    if (st.readFailed) foot.push('Online bookings could not be read; only scheduled visits are shown.');
    if (foot.length) h += '<p class="fub-foot">' + esc(foot.join(' ')) + '</p>';
    return h + '</section>';
  }
  function open(repaintFn) {
    st.repaint = repaintFn || null; st.msg = '';
    if (!available()) return;
    load(false);
  }
  function close() { st.repaint = null; }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-ar-act]');
    if (!t || !available()) return;
    var a = t.getAttribute('data-ar-act'), id = t.getAttribute('data-ar-id'), key = t.getAttribute('data-ar-key');
    if (a === 'draft') draft(id, key);
    else if (a === 'done') done(id, key, Number(t.getAttribute('data-ar-start')));
  });

  w.NBDApptReminders = { html: html, open: open, close: close, available: available, load: load };
})(typeof window !== 'undefined' ? window : null);
