/**
 * lead-cadence.js — the "Touch cadence" section of the Follow-up board (2026-12-17, rows 8 + 9).
 *
 * The Follow-up board (follow-up-board.js) asks this module for a section while its overlay is open,
 * the same way it asks opp-approval.js. For every open lead still inside its cadence window it shows the
 * lead's bucket (Branded / Aggregator / Canvass / referral), how many touches are logged against how
 * many are due by now, and when the next touch is due. The rules and the defaults are in
 * lead-cadence-logic.js (loaded first).
 *
 * A REMINDER FOR THE REP ONLY. NOTHING SENDS AND NOTHING IS SCHEDULED: this file has no send, no draft,
 * no task and no write of any kind. It only READS what is already logged, once per open (cached 5 min):
 *   phone_calls  userId == me, last 31 days   (the index speed-to-lead.js already uses)
 *   phone_texts  userId == me, last 31 days   (outbound texts from the phone's backup)
 *   sms_log      companyId == mine, last 31 days (texts sent from the CRM; skipped if not readable)
 *   notes        leadId == each lead in the window (newest 40 leads), the query the customer page uses
 * A read that fails is named under the list ("Not counted: texts from the CRM"), never guessed.
 *
 * Ships DARK behind the `leadCadence` feature flag (feature_flags/_default or per user, absent = off), on
 * top of the Follow-up board's own `followUpBoard` flag. Flag off = renders nothing, reads nothing.
 * Every CRM string goes through esc(). Strict CSP: no inline handler, no inline style; one delegated
 * click listener.
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;
  var w = root, doc = root.document;
  if (w.NBDLeadCadence) return;

  var FLAG = 'leadCadence';
  var CACHE_MS = 5 * 60000;
  var NOTE_LEADS = 40;     // per-lead note reads, newest leads first
  var PAGE = 25;
  var st = { events: null, missing: [], loading: false, loadedAt: 0, repaint: null, active: false, show: PAGE, seq: 0 };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return w._userClaims || {}; }
  function role() { return String(claims().role || '').toLowerCase(); }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function L() { return w.NBDLeadCadenceLogic || null; }
  // The Follow-up board is never offered to a viewer or member; neither is this section.
  function available() { return flagOn() && !!L() && role() !== 'viewer' && role() !== 'member'; }
  function repaint() { if (typeof st.repaint === 'function') st.repaint(); }
  function uid() { return w._user && w._user.uid; }
  function myLeads() {
    var all = Array.isArray(w._leads) ? w._leads : [], me = uid();
    return role() === 'sales_rep' ? all.filter(function (l) { return l && l.userId === me; }) : all;
  }
  function cfg() { return L().config(w._companyProfile || null); }
  function helpers() {
    var ef = w.NBDEstimateFollowups, eb = w.NBDEstimateFollowBoard && w.NBDEstimateFollowBoard._pure;
    return {
      isClosedLead: ef && ef.isClosedLead, isSnoozed: ef && ef.isSnoozed,
      isSigned: eb && eb.isSigned, isHardStop: eb && eb.isHardStop
    };
  }
  function fbReady() { return !!(w.db && w.getDocs && w.query && w.where && w.collection); }
  function rows(snap) { var out = []; if (snap && typeof snap.forEach === 'function') snap.forEach(function (d) { out.push(d.data() || {}); }); return out; }

  async function read(label, fn) {
    try { return await fn(); }
    catch (e) { st.missing.push(label); return []; }
  }

  /** Read the logged touches once (cached 5 minutes). Reads only; writes nothing. */
  async function load(force) {
    if (!available() || !fbReady() || !uid()) return false;
    if (!force && st.events && Date.now() - st.loadedAt < CACHE_MS) return true;
    var seq = ++st.seq, Lg = L(), c = cfg(), now = Date.now();
    var cut = now - Lg.lookbackMs(c) - 86400000;
    var me = uid(), key = claims().companyId || me;
    st.loading = true; st.missing = []; repaint();
    var orderOk = typeof w.orderBy === 'function' && typeof w.limit === 'function';
    var inWindow = Lg.buildCadence(myLeads(), [], now, c, helpers()).rows
      .slice().sort(function (a, b) { return b.receivedMs - a.receivedMs; }).slice(0, NOTE_LEADS);
    var jobs = [
      read('calls', async function () {
        if (!orderOk) throw new Error('no query');
        return Lg.eventsFromCalls(rows(await w.getDocs(w.query(w.collection(w.db, 'phone_calls'), w.where('userId', '==', me),
          w.where('startedAtMs', '>=', cut), w.orderBy('startedAtMs', 'desc'), w.limit(500)))));
      }),
      read('texts from your phone', async function () {
        if (!orderOk) throw new Error('no query');
        return Lg.eventsFromPhoneTexts(rows(await w.getDocs(w.query(w.collection(w.db, 'phone_texts'), w.where('userId', '==', me),
          w.where('sentAtMs', '>=', cut), w.orderBy('sentAtMs', 'desc'), w.limit(500)))));
      }),
      read('texts from the CRM', async function () {
        if (!orderOk) throw new Error('no query');
        return Lg.eventsFromSmsLog(rows(await w.getDocs(w.query(w.collection(w.db, 'sms_log'), w.where('companyId', '==', key),
          w.where('date', '>=', new Date(cut)), w.orderBy('date', 'desc'), w.limit(300)))));
      })
    ];
    var noteFails = 0;
    inWindow.forEach(function (r) {
      jobs.push(w.getDocs(w.query(w.collection(w.db, 'notes'), w.where('leadId', '==', r.leadId)))
        .then(function (snap) { return Lg.eventsFromNotes(rows(snap)); }, function () { noteFails++; return []; }));
    });
    var got = await Promise.all(jobs);
    if (seq !== st.seq) return false;   // a newer load started
    if (noteFails) st.missing.push(noteFails === 1 ? 'notes on 1 lead' : 'notes on ' + noteFails + ' leads');
    st.events = [].concat.apply([], got);
    st.loadedAt = Date.now();
    st.loading = false;
    repaint();
    return true;
  }

  function when(ms) {
    if (!ms) return '';
    try { return new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    catch (e) { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); }
  }

  function rowHtml(r) {
    var next = r.done ? 'All ' + r.total + ' touches logged' : 'Next touch: ' + r.dueLabel + ' (' + when(r.nextDueMs) + ')';
    // Follow-up guard (follow-up-guard.js, flag followUpGuard, off): they answered, or this week's most already went.
    var g = w.NBDFollowUpGuard, c = g && g.on() ? g.check(myLeads().filter(function (l) { return l && l.id === r.leadId; })[0], 'lead') : null;
    if (c && c.ok === false) next = 'On hold: ' + c.why;
    return '<li class="fub-row" data-lcad-id="' + esc(r.leadId) + '"><div class="fub-top">'
      + '<a class="fub-name" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>'
      + '<span class="fub-chip">' + esc(r.bucketLabel) + '</span></div>'
      + '<div class="fub-meta"><span>' + r.logged + ' logged · ' + r.due + ' due by now · ' + r.total + ' in the cadence</span>'
      + '<span class="' + (r.overdue && !(c && c.ok === false) ? 'opp-flag' : 'fub-step') + '">' + esc(next) + '</span></div></li>';
  }

  /** The section, or '' when the flag is off. */
  function html() {
    if (!available() || !st.active) return '';
    var h = '<section class="fub-group lcad-section"><h3 class="fub-gh">Touch cadence</h3>'
      + '<p class="fub-sub">A reminder for you only. Touches are counted from the calls, texts and notes already logged on each lead. Nothing is sent or scheduled from here.</p>';
    if (!st.events) return h + '<p class="fub-empty" role="status">' + (st.loading ? 'Counting touches…' : 'Touches not read yet.') + '</p></section>';
    var d = L().buildCadence(myLeads(), st.events, Date.now(), cfg(), helpers());
    if (!d.total) h += '<p class="fub-empty">No open lead is inside its cadence right now.</p>';
    else {
      h += '<div class="fub-total">' + d.total + (d.total === 1 ? ' open lead' : ' open leads') + ' · ' + d.overdue + ' with a touch overdue</div>'
        + '<p class="fub-hint">' + L().BUCKET_ORDER.map(function (b) { return esc(L().BUCKETS[b].label) + ' ' + d.byBucket[b]; }).join(' · ') + '</p>'
        + '<ul class="fub-list">' + d.rows.slice(0, st.show).map(rowHtml).join('') + '</ul>';
      if (d.rows.length > st.show) h += '<div class="fub-acts"><button type="button" class="fub-btn" data-lcad-act="more">Show ' + Math.min(PAGE, d.rows.length - st.show) + ' more</button></div>';
    }
    var foot = [];
    if (d.held.dnc) foot.push(d.held.dnc + ' marked do-not-contact');
    if (d.held.snoozed) foot.push(d.held.snoozed + ' snoozed');
    if (d.undated) foot.push(d.undated + ' with no date');
    if (foot.length) h += '<p class="fub-foot">Not shown: ' + esc(foot.join(' · ')) + '.</p>';
    if (st.missing.length) h += '<p class="fub-foot" role="status">Not counted (could not be read just now): ' + esc(st.missing.join(', ')) + '.</p>';
    return h + '</section>';
  }

  function open(repaintFn) {
    st.repaint = repaintFn || null; st.active = true; st.show = PAGE;
    if (!available()) return Promise.resolve(false);
    return load(false).catch(function () { st.loading = false; st.missing = ['everything']; repaint(); return false; });
  }
  function close() { st.active = false; st.repaint = null; }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-lcad-act]');
    if (!t || !st.active || !available()) return;
    if (t.getAttribute('data-lcad-act') === 'more') { st.show += PAGE; repaint(); }
  });

  w.NBDLeadCadence = { open: open, close: close, html: html, available: available, reload: function () { return load(true); } };
})(typeof window !== 'undefined' ? window : null);
