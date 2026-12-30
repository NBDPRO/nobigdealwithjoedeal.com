/**
 * speed-to-lead.js — measure and improve first-response time to new leads (2026-10-19).
 *
 * Jo answers most leads OUTSIDE the CRM (texting or calling from his phone,
 * replying inside Thumbtack or Yelp), so the CRM never learns when he
 * responded and the inbox timer chips are wrong. Thumbtack bills when the
 * customer replies, so fast first response matters. This adds:
 *
 *   1. a one-tap "Replied" per new lead that stamps leads/{id}.firstRespondedAt
 *      (+ firstRespondedChannel: text | call | thumbtack | yelp | other,
 *      firstRespondedSource: 'manual'), only if not already set, with Undo;
 *   2. automatic call matching: an OUTBOUND row in phone_calls (filed by
 *      functions/call-center.js, already matched to a lead by phone, grouped by
 *      customer) stamps firstRespondedAt from the call's own start time, only
 *      when firstRespondedAt is unset (source 'call-match');
 *   3. a summary: median and p90 minutes to first response by lead source for
 *      leads created in the last 30 days. Only STAMPED leads are counted;
 *      unstamped ones are shown as their own "not recorded" column, never as slow;
 *   4. a response target (2026-12-16): each waiting lead shows how long it has
 *      waited, and the app shows an in-app alert (toast + red badge) once a lead
 *      has waited longer than the company's target. The target is a company
 *      setting, companyProfile.responseTargetMinutes (a whole number 1..1440,
 *      default 5), saved by an owner or company admin from this panel. The
 *      alert is on screen only; it never messages the customer or anyone else.
 *
 * Lead-received time (receivedMs): leads/{id}.receivedAt when it holds a real
 * moment, else leads/{id}.createdAt. receivedAt is written by the public-lead
 * bridge (functions/lead-bridge.js) from the source record: Thumbtack's webhook
 * arrival time (thumbtack_leads.receivedAt) or the website form's server time
 * (createdAt). Every other lead (typed in the CRM, AI receptionist, inbound
 * text, Cal.com) has createdAt, the moment the CRM card was made. A lead with
 * neither has no timer. No time is ever guessed. Imported leads (CSV backlog:
 * meter 'import' / importedAt) get no waiting timer and no alert.
 *
 * It never sends anything: no text, no email, no call, no messaging code.
 * Ships DARK behind the `speedToLead` feature flag (feature_flags/_default).
 * Absent / false = the toolbar button stays hidden and nothing is read or written.
 *
 * Time is epoch milliseconds; minutes are (stamp - createdAt) / 60000, never
 * below 0. firstRespondedAt is written as a Date (Firestore Timestamp).
 *
 * Pure logic is exported for tests (module.exports under Node).
 */
(function (root) {
  'use strict';

  // ── pure ─────────────────────────────────────────────────────────────
  var MIN = 60000, DAY = 86400000;
  var FLAG = 'speedToLead';
  // 2026-12-16: Yelp is active again (Joe), so it is a reply channel once more.
  // A firstRespondedChannel stored as 'yelp' reads as Yelp.
  var CHANNELS = ['text', 'call', 'thumbtack', 'yelp', 'other'];
  var CHANNEL_LABEL = { text: 'Text', call: 'Call', thumbtack: 'Thumbtack', yelp: 'Yelp', other: 'Other' };
  // The response target: companyProfile.responseTargetMinutes, whole minutes 1..1440, default 5.
  var TARGET_FIELD = 'responseTargetMinutes';
  var DEFAULT_TARGET_MIN = 5, TARGET_MIN_LO = 1, TARGET_MIN_HI = 1440;
  var WAITING_DAYS = 7;          // the inbox's "new lead" window
  var SUMMARY_DAYS = 30;
  var MATCH_WINDOW_DAYS = 14;    // an outbound call later than this is not the first response to that lead
  var MATCH_BATCH = 50;          // call-match writes per run

  function toMs(t) {
    if (t == null || t === '') return 0;
    if (typeof t === 'number') return t;
    if (t instanceof Date) return t.getTime();
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.toDate === 'function') return t.toDate().getTime();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    var v = Date.parse(t); return isFinite(v) ? v : 0;
  }
  function digits10(v) {
    var d = String(v == null ? '' : v).replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    return d.length === 10 ? d : '';
  }
  function sourceLabel(lead) {
    var s = String((lead && lead.source) == null ? '' : lead.source).trim();
    if (/^yelp$/i.test(s)) return 'Yelp';
    return s || 'Unknown';
  }
  function nameOf(lead) {
    var n = ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim() || String(lead.name || '').trim();
    return n || String(lead.address || '').split(',')[0] || 'Customer';
  }
  function stageKeyOf(lead) { return String(lead._stageKey || lead.stage || 'new').toLowerCase(); }

  /** A stamp counts only when it is a real moment. null / absent / 0 = unstamped. */
  function stampMs(lead) { return toMs(lead && lead.firstRespondedAt); }

  /** Default channel for the one-tap button, from where the lead came from. */
  function guessChannel(lead) {
    var s = String((lead && lead.source) || '').toLowerCase();
    if (s.indexOf('thumbtack') >= 0) return 'thumbtack';
    if (s.indexOf('yelp') >= 0) return 'yelp';
    return 'text';
  }

  /**
   * When the lead reached us, in ms: receivedAt when it is a real moment, else
   * createdAt, else 0 (no timer). See the header for where each comes from.
   */
  function receivedMs(lead) {
    if (!lead) return 0;
    return toMs(lead.receivedAt) || toMs(lead.createdAt);
  }
  /** A CSV-imported backlog lead: it "arrived" at import time and was never waiting on a reply. */
  function isImported(lead) { return !!lead && (lead.meter === 'import' || !!lead.importedAt); }

  /** The company's response target in whole minutes, from its profile; 5 when unset or not a whole number in 1..1440. */
  function targetMinutes(profile) {
    var v;
    try { v = profile && typeof profile === 'object' ? profile[TARGET_FIELD] : undefined; } catch (_) { v = undefined; }
    return typeof v === 'number' && Math.floor(v) === v && v >= TARGET_MIN_LO && v <= TARGET_MIN_HI ? v : DEFAULT_TARGET_MIN;
  }
  /** What the target box holds, read back: { minutes } or { bad: message }. Same limits as targetMinutes. */
  function parseTarget(text) {
    var t = String(text == null ? '' : text).trim();
    if (!/^\d{1,4}$/.test(t) || +t < TARGET_MIN_LO || +t > TARGET_MIN_HI) return { bad: 'The response target needs a whole number of minutes from 1 to 1440.' };
    return { minutes: +t };
  }
  /** The one write for the setting (companyProfile, merged). */
  function targetPatch(minutes) { var p = {}; p[TARGET_FIELD] = minutes; return p; }

  function isLive(lead) { return !!(lead && lead.id && lead.deleted !== true && !lead.isProspect); }

  /**
   * New leads still waiting for a recorded reply: stage new, received in the last
   * 7 days, no stamp, not an import. Newest first (the one most at risk of going cold).
   * Each row says how long it has waited and whether that is past the target
   * (opts.targetMin, default 5): late = waited LONGER than the target.
   */
  function waitingLeads(leads, opts, env) {
    opts = opts || {}; env = env || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var target = opts.targetMin == null ? DEFAULT_TARGET_MIN : opts.targetMin;
    var out = [];
    (leads || []).forEach(function (l) {
      if (!isLive(l) || stageKeyOf(l) !== 'new' || isImported(l)) return;
      var got = receivedMs(l);
      if (!got || now - got > WAITING_DAYS * DAY || got > now) return;
      if (stampMs(l)) return;
      if (typeof env.canChange === 'function' && !env.canChange(l)) return;
      var waited = now - got;
      out.push({ id: l.id, lead: l, name: nameOf(l), source: sourceLabel(l), receivedMs: got, createdMs: got, ageMin: Math.max(0, Math.floor(waited / MIN)), late: waited > target * MIN, channel: guessChannel(l) });
    });
    out.sort(function (a, b) { return b.receivedMs - a.receivedMs || (a.id < b.id ? -1 : 1); });
    return out;
  }

  /**
   * The in-app alert for leads past the target. `seen` holds the ids already
   * alerted (the caller keeps it; this only reads it). The first check of a page
   * load folds everything already late into one line, so opening the app never
   * stacks a toast per old lead. Returns null when there is nothing new to say.
   * @returns {{ids:Array<string>, message:string}|null}
   */
  function alertPlan(rows, seen, opts) {
    opts = opts || {};
    var target = opts.targetMin == null ? DEFAULT_TARGET_MIN : opts.targetMin;
    var fresh = (rows || []).filter(function (r) { return r && r.late && !(seen && seen[r.id]); });
    if (!fresh.length) return null;
    var ids = fresh.map(function (r) { return r.id; });
    if (opts.first || fresh.length > 1) {
      return { ids: ids, message: fresh.length + ' new lead' + (fresh.length === 1 ? ' has' : 's have') + ' waited longer than your ' + target + ' min response target. Open Speed to lead to see ' + (fresh.length === 1 ? 'it' : 'them') + '.' };
    }
    var r = fresh[0];
    return { ids: ids, message: r.name + ' (' + r.source + ') has waited ' + fmtMin(r.ageMin) + ' for a reply. Your response target is ' + target + ' min.' };
  }

  /** Nearest-rank percentile of a numeric list (p in 0..1). null when empty. */
  function percentile(vals, p) {
    if (!vals || !vals.length) return null;
    var s = vals.slice().sort(function (a, b) { return a - b; });
    return s[Math.max(0, Math.ceil(p * s.length) - 1)];
  }
  function median(vals) {
    if (!vals || !vals.length) return null;
    var s = vals.slice().sort(function (a, b) { return a - b; }), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /**
   * Median and p90 minutes to first response, by source, for leads created in the
   * last 30 days. Leads with no stamp are counted in `unstamped` only; they never
   * enter the median or p90. A stamp before createdAt reads as 0 minutes.
   * @returns {{rows:Array<{source,stamped,unstamped,total,medianMin,p90Min}>, all:Object}}
   *   rows biggest-total first; `all` is the same shape across every source.
   */
  function summarize(leads, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var days = opts.days > 0 ? opts.days : SUMMARY_DAYS;
    var target = opts.targetMin == null ? DEFAULT_TARGET_MIN : opts.targetMin;
    var by = {}, order = [];
    function bucket(label) {
      var k = label.toLowerCase();
      if (!by[k]) { by[k] = { source: label, mins: [], unstamped: 0 }; order.push(k); }
      return by[k];
    }
    var all = { source: 'All sources', mins: [], unstamped: 0 };
    (leads || []).forEach(function (l) {
      if (!isLive(l)) return;
      var made = receivedMs(l);
      if (!made || made > now || now - made > days * DAY) return;
      var b = bucket(sourceLabel(l)), st = stampMs(l);
      if (st) { var m = Math.max(0, (st - made) / MIN); b.mins.push(m); all.mins.push(m); }
      else { b.unstamped++; all.unstamped++; }
    });
    function fin(b) {
      return {
        source: b.source, stamped: b.mins.length, unstamped: b.unstamped, total: b.mins.length + b.unstamped,
        medianMin: median(b.mins), p90Min: percentile(b.mins, 0.9),
        // Of the RECORDED replies, how many came within the target. Unstamped leads are not in it either way.
        withinTarget: b.mins.filter(function (m) { return m <= target; }).length,
      };
    }
    var rows = order.map(function (k) { return fin(by[k]); });
    rows.sort(function (a, b) { return b.total - a.total || (a.source < b.source ? -1 : 1); });
    return { rows: rows, all: fin(all) };
  }

  /** "12 min", "1h 5m", "2d 3h"; '—' when there is no number. */
  function fmtMin(m) {
    if (m == null || !isFinite(m)) return '—';
    var r = Math.round(m);
    if (r < 60) return r + ' min';
    var h = Math.floor(r / 60);
    if (h < 24) return h + 'h' + (r % 60 ? ' ' + (r % 60) + 'm' : '');
    return Math.floor(h / 24) + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
  }

  /** What the one-tap writes. `at` is a Firestore server timestamp in the browser. */
  function stampPatch(channel, at) {
    var ch = CHANNELS.indexOf(channel) >= 0 ? channel : 'other';
    return { firstRespondedAt: at, firstRespondedChannel: ch, firstRespondedSource: 'manual' };
  }
  /** Only an unstamped lead may be stamped (null / absent / 0 all mean unstamped). */
  function canStamp(cur) { return !!cur && !stampMs(cur); }
  /** Undo clears only a MANUAL stamp, never a call-match one, and never a lead changed since. */
  function undoPatch(cur, channel) {
    if (!cur || !stampMs(cur) || cur.firstRespondedSource !== 'manual' || cur.firstRespondedChannel !== channel) return null;
    return { firstRespondedAt: null, firstRespondedChannel: null, firstRespondedSource: null };
  }

  // ── call matching ────────────────────────────────────────────────────
  function leadPhones(l) {
    var out = [];
    [l.phoneDigits, l.phone, l.phone2, l.altPhone, l.mobilePhone, l.secondaryPhone].forEach(function (p) {
      var d = digits10(p); if (d && out.indexOf(d) < 0) out.push(d);
    });
    return out;
  }
  function isOutbound(c) { return !!c && c.direction === 'outbound' && c.channel !== 'text'; }

  /**
   * The earliest OUTBOUND call that answers this lead: same customer (the call's
   * own leadId, else the phone number), started at or after the lead was created
   * and within 14 days of it. null when there is none.
   * @returns {{id, startedAtMs}|null}
   */
  function matchCall(lead, calls) {
    var made = receivedMs(lead);
    if (!made) return null;
    var phones = leadPhones(lead), best = null;
    (calls || []).forEach(function (c) {
      if (!isOutbound(c)) return;
      var at = toMs(c.startedAtMs);
      if (!at || at < made || at - made > MATCH_WINDOW_DAYS * DAY) return;
      var same = (c.leadId != null && String(c.leadId) === String(lead.id)) ||
        (!c.leadId && phones.indexOf(digits10(c.phoneDigits)) >= 0);
      if (!same) return;
      if (!best || at < best.startedAtMs) best = { id: c.id || null, startedAtMs: at };
    });
    return best;
  }

  /** Unstamped live leads from the last 30 days that have a matching outbound call. */
  function planCallMatches(leads, calls, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var out = [];
    (leads || []).forEach(function (l) {
      if (!isLive(l) || stampMs(l)) return;
      var made = receivedMs(l);
      if (!made || made > now || now - made > SUMMARY_DAYS * DAY) return;
      var m = matchCall(l, calls);
      if (m) out.push({ id: l.id, startedAtMs: m.startedAtMs, callId: m.id });
    });
    return out.slice(0, MATCH_BATCH);
  }
  function matchPatch(m) {
    return { firstRespondedAt: new Date(m.startedAtMs), firstRespondedChannel: 'call', firstRespondedSource: 'call-match', firstRespondedCallId: m.callId || null };
  }

  var pure = {
    summarize: summarize, waitingLeads: waitingLeads, percentile: percentile, median: median, fmtMin: fmtMin,
    stampPatch: stampPatch, undoPatch: undoPatch, canStamp: canStamp, stampMs: stampMs, guessChannel: guessChannel,
    matchCall: matchCall, planCallMatches: planCallMatches, matchPatch: matchPatch,
    receivedMs: receivedMs, targetMinutes: targetMinutes, parseTarget: parseTarget, targetPatch: targetPatch, alertPlan: alertPlan,
    CHANNELS: CHANNELS, CHANNEL_LABEL: CHANNEL_LABEL, FLAG: FLAG, WAITING_DAYS: WAITING_DAYS, SUMMARY_DAYS: SUMMARY_DAYS, MATCH_WINDOW_DAYS: MATCH_WINDOW_DAYS,
    TARGET_FIELD: TARGET_FIELD, DEFAULT_TARGET_MIN: DEFAULT_TARGET_MIN,
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (!root || !root.document) return;

  // ── browser ──────────────────────────────────────────────────────────
  var w = root, doc = root.document;
  if (w.NBDSpeedToLead) return;

  var overlay = null;
  var st = { busy: false, result: '', chosen: {}, undo: null, calls: [], targetText: null, targetBusy: false };
  // Leads already alerted on this page load (ids only), and whether the first check has run.
  var alerted = {}, primed = false;
  // The toolbar button's own title (dashboard.html), put back when nothing is late.
  var BTN_TITLE = 'Mark new leads as replied, and see how fast you answer by source';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m, t) { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); }
  function claims() { return w._userClaims || {}; }
  function isViewer() { return (claims().role || '') === 'viewer'; }
  // Same mutable-lead rule as commitBulkLeadOp / the stale-leads cleanup.
  function canChange(l) {
    var c = claims(), role = c.role || '', uid = (w._user && w._user.uid) || null;
    if (role === 'viewer') return false;
    if (role === 'admin' || !l.userId || !uid || l.userId === uid) return true;
    return (role === 'company_admin' || role === 'manager') && !!c.companyId && l.companyId === c.companyId;
  }
  function flagOn() {
    return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG));
  }
  function available() { return flagOn() && !isViewer(); }
  function leadById(id) { return (w._leads || []).filter(function (l) { return l && l.id === id; })[0] || null; }
  function fbReady() { return typeof w.runTransaction === 'function' && !!w.db && typeof w.doc === 'function'; }

  // ── the response target (companyProfile.responseTargetMinutes) ─────────
  function profile() { return w._companyProfileLoaded === true && w._companyProfile && typeof w._companyProfile === 'object' ? w._companyProfile : null; }
  function target() { return targetMinutes(profile()); }
  /** True when the company has saved its own target (not the default). */
  function targetSaved() { var p = profile(); return !!p && p[TARGET_FIELD] === targetMinutes(p); }
  // Who may change it: the companyProfile writers in firestore.rules (owner, company admin, platform admin).
  function canSetTarget() {
    var c = claims(), r = String(c.role || ''), me = w._user && w._user.uid;
    if (!me || r === 'viewer') return false;
    if (r === 'admin') return true;
    if (r === 'company_admin') return !!c.companyId;
    return (!r || r === 'owner') && (!c.companyId || c.companyId === me);
  }

  function waiting() { return waitingLeads(w._leads || [], { targetMin: target() }, { canChange: canChange }); }

  /** The in-app alert: a toast for leads that have just gone past the target. Never a message to anyone. */
  function alertLate(rows) {
    var leadsIn = Array.isArray(w._leads) && (w._leadsLoaded === true || w._leads.length > 0);
    if (!leadsIn) return;
    var plan = alertPlan(rows, alerted, { targetMin: target(), first: !primed });
    primed = true;
    if (!plan) return;
    plan.ids.forEach(function (id) { alerted[id] = true; });
    toast(plan.message, 'warning');
  }

  function syncButton() {
    var b = doc.getElementById('speedToLeadBtn');
    if (!b) return;
    var on = available();
    b.hidden = !on;
    var rows = on ? waiting() : [];
    var late = rows.filter(function (r) { return r.late; }).length;
    var badge = doc.getElementById('speedToLeadBadge');
    if (badge) {
      var n = rows.length;
      badge.textContent = String(n);
      badge.hidden = !n;
      if (badge.classList && typeof badge.classList.toggle === 'function') badge.classList.toggle('stl-late', late > 0);
    }
    if (typeof b.setAttribute === 'function') {
      b.setAttribute('title', late ? late + ' new lead' + (late === 1 ? '' : 's') + ' past your ' + target() + ' min response target' : BTN_TITLE);
    }
    if (on) alertLate(rows);
  }

  // ── writes: one lead at a time, in a transaction, only while unstamped ─
  async function stampOne(id, channel) {
    if (!fbReady()) { toast('Not signed in yet — reload the board', 'error'); return false; }
    var ref = w.doc(w.db, 'leads', id), applied = false;
    await w.runTransaction(w.db, async function (tx) {
      applied = false;
      var s = await tx.get(ref);
      if (!s.exists() || !canStamp(s.data())) return;
      tx.update(ref, stampPatch(channel, w.serverTimestamp()));
      applied = true;
    });
    if (applied) {
      var l = leadById(id);
      if (l) { l.firstRespondedAt = new Date(); l.firstRespondedChannel = channel; l.firstRespondedSource = 'manual'; }
    }
    return applied;
  }
  async function undoOne(id, channel) {
    if (!fbReady()) return false;
    var ref = w.doc(w.db, 'leads', id), applied = false;
    await w.runTransaction(w.db, async function (tx) {
      applied = false;
      var s = await tx.get(ref);
      if (!s.exists()) return;
      var p = undoPatch(s.data(), channel);
      if (!p) return;
      tx.update(ref, p);
      applied = true;
    });
    if (applied) {
      var l = leadById(id);
      if (l) { l.firstRespondedAt = null; l.firstRespondedChannel = null; l.firstRespondedSource = null; }
    }
    return applied;
  }

  async function onReplied(id) {
    if (st.busy || !available()) return;
    var ch = st.chosen[id] || guessChannel(leadById(id));
    st.busy = true; st.result = ''; paint();
    try {
      var done = await stampOne(id, ch);
      if (done) { st.undo = { id: id, channel: ch }; st.result = 'Marked replied by ' + CHANNEL_LABEL[ch] + '.'; }
      else st.result = 'Already has a recorded reply, left alone.';
    } catch (e) { st.result = 'Could not save: ' + (e && (e.code || e.message) || 'unknown error'); }
    st.busy = false;
    syncButton(); w.dispatchEvent(new CustomEvent('nbd:data-refreshed')); paint();
  }
  async function onUndo() {
    var u = st.undo;
    if (!u || st.busy) return;
    st.busy = true; st.undo = null; paint();
    try { st.result = (await undoOne(u.id, u.channel)) ? 'Undone.' : 'Left alone (it changed since).'; }
    catch (e) { st.result = 'Undo failed: ' + (e && (e.code || e.message) || 'unknown error'); }
    st.busy = false;
    syncButton(); w.dispatchEvent(new CustomEvent('nbd:data-refreshed')); paint();
  }

  /** Save the target from the panel's box. One company setting, merged into the profile. */
  async function onSaveTarget() {
    if (st.targetBusy || st.busy || !available()) return;
    if (!canSetTarget()) { st.result = 'Only an owner or company admin can change the response target.'; paint(); return; }
    var box = overlay && overlay.querySelector ? overlay.querySelector('[data-stl-target]') : null;
    var raw = box ? box.value : st.targetText;
    st.targetText = raw == null ? null : String(raw).slice(0, 8);
    var parsed = parseTarget(raw);
    if (parsed.bad) { st.result = parsed.bad; paint(); return; }
    if (!profile() || typeof w._saveCompanyProfile !== 'function' || !w.db) { st.result = 'Company settings are still loading. Try again in a moment.'; paint(); return; }
    st.targetBusy = true; st.result = 'Saving...'; paint();
    try {
      await w._saveCompanyProfile(targetPatch(parsed.minutes));
      // Believe only what the profile now holds.
      var held = profile();
      if (held && held[TARGET_FIELD] === parsed.minutes) { st.result = 'Response target saved: ' + parsed.minutes + ' min.'; st.targetText = null; }
      else st.result = 'That did not save. Refresh and try again.';
    } catch (e) {
      st.result = e && e.code === 'permission-denied' ? 'Only an owner or company admin can change the response target.' : 'Could not save the response target. Check your connection and try again.';
    }
    st.targetBusy = false;
    syncButton(); paint();
  }

  // ── call matching (read phone_calls, stamp only unstamped leads) ──────
  var matching = false;
  async function matchCalls() {
    if (matching || !available() || !fbReady() || typeof w.getDocs !== 'function' || !w._user) return 0;
    matching = true;
    var n = 0;
    try {
      var snap = await w.getDocs(w.query(w.collection(w.db, 'phone_calls'), w.where('userId', '==', w._user.uid), w.orderBy('startedAtMs', 'desc'), w.limit(300)));
      st.calls = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      var plan = planCallMatches((w._leads || []).filter(canChange), st.calls, {});
      for (var i = 0; i < plan.length; i++) {
        var m = plan[i], ref = w.doc(w.db, 'leads', m.id), applied = false;
        try {
          await w.runTransaction(w.db, async function (tx) {
            applied = false;
            var s = await tx.get(ref);
            if (!s.exists() || !canStamp(s.data())) return;   // never overwrite a stamp
            tx.update(ref, matchPatch(m));
            applied = true;
          });
        } catch (e) { console.warn('[speed-to-lead] call match failed', m.id, e && (e.code || e.message)); continue; }
        if (applied) {
          n++;
          var l = leadById(m.id);
          if (l) { l.firstRespondedAt = new Date(m.startedAtMs); l.firstRespondedChannel = 'call'; l.firstRespondedSource = 'call-match'; }
        }
      }
    } catch (e) { console.warn('[speed-to-lead] call match read failed', e && (e.code || e.message)); }
    matching = false;
    if (n) { syncButton(); try { w.dispatchEvent(new CustomEvent('nbd:data-refreshed')); } catch (_) {} }
    return n;
  }

  // ── modal ────────────────────────────────────────────────────────────
  function summaryHtml() {
    var t = target();
    var s = summarize(w._leads || [], { targetMin: t });
    var h = '<h3 class="stl-h">Last ' + SUMMARY_DAYS + ' days, by source</h3>';
    if (!s.all.total) return h + '<p class="stl-empty">No leads created in the last ' + SUMMARY_DAYS + ' days.</p>';
    function tr(r, strong) {
      return '<tr' + (strong ? ' class="stl-all"' : '') + '><td data-label="Source">' + esc(r.source) + '</td>' +
        '<td data-label="Median">' + esc(fmtMin(r.medianMin)) + '</td>' +
        '<td data-label="Slowest 1 in 10 (p90)">' + esc(fmtMin(r.p90Min)) + '</td>' +
        '<td data-label="Replied (recorded)">' + r.stamped + '</td>' +
        '<td data-label="Within ' + t + ' min">' + r.withinTarget + '</td>' +
        '<td data-label="Not recorded">' + r.unstamped + '</td></tr>';
    }
    h += '<table class="stl-table"><thead><tr><th>Source</th><th>Median</th><th>p90</th><th>Recorded</th><th>Within ' + t + ' min</th><th>Not recorded</th></tr></thead><tbody>' +
      tr(s.all, true) + s.rows.map(function (r) { return tr(r, false); }).join('') + '</tbody></table>' +
      '<p class="stl-note">Only leads with a recorded reply are timed. "Not recorded" leads are not counted as slow; they just have no reply on file yet.</p>';
    return h;
  }
  function waitingHtml() {
    var list = waiting(), t = target();
    var late = list.filter(function (r) { return r.late; }).length;
    var h = '<h3 class="stl-h">New leads waiting for a recorded reply (' + list.length + (late ? ', ' + late + ' past the ' + t + ' min target' : '') + ')</h3>';
    if (!list.length) return h + '<p class="stl-empty">Nothing waiting. Every new lead from the last ' + WAITING_DAYS + ' days has a reply on file.</p>';
    h += '<ul class="stl-list">';
    list.forEach(function (r) {
      var ch = st.chosen[r.id] || r.channel;
      h += '<li class="stl-item' + (r.late ? ' stl-item-late' : '') + '"><div class="stl-who"><b>' + esc(r.name) + '</b><span class="stl-meta">' + esc(r.source) + ' · waiting ' + esc(fmtMin(r.ageMin)) +
        (r.late ? ' · <span class="stl-late-txt">past the ' + t + ' min target</span>' : '') + '</span></div>' +
        '<label class="stl-ch"><span class="stl-sr">How you replied to ' + esc(r.name) + '</span><select class="stl-sel" data-stl-ch="' + esc(r.id) + '"' + (st.busy ? ' disabled' : '') + '>' +
        CHANNELS.map(function (c) { return '<option value="' + c + '"' + (c === ch ? ' selected' : '') + '>' + CHANNEL_LABEL[c] + '</option>'; }).join('') + '</select></label>' +
        '<button type="button" class="stl-btn stl-go" data-stl-act="replied" data-stl-id="' + esc(r.id) + '"' + (st.busy ? ' disabled' : '') + '>Replied</button></li>';
    });
    return h + '</ul>';
  }
  function targetHtml() {
    var t = target();
    var said = 'Response target: ' + t + ' min' + (targetSaved() ? '' : ' (default)') + '. A lead waiting longer than this turns the badge red and shows an alert in the app. Nothing is sent to the customer.';
    if (!canSetTarget()) return '<p class="stl-target">' + esc(said) + '</p>';
    var val = st.targetText != null ? st.targetText : String(t);
    var off = st.targetBusy || st.busy ? ' disabled' : '';
    return '<div class="stl-target"><p class="stl-target-say">' + esc(said) + '</p>' +
      '<label class="stl-target-lbl" for="stlTarget">Response target (minutes)</label>' +
      '<span class="stl-target-row"><input class="stl-target-in" id="stlTarget" type="number" inputmode="numeric" min="' + TARGET_MIN_LO + '" max="' + TARGET_MIN_HI + '" step="1" data-stl-target value="' + esc(val) + '"' + off + '>' +
      '<button type="button" class="stl-btn" data-stl-act="savetarget"' + off + '>Save target</button></span></div>';
  }
  function bodyHtml() {
    var h = '<div class="stl-head"><h2 class="stl-title" id="stlTitle">Speed to lead</h2>' +
      '<button type="button" class="stl-x" data-stl-act="close" aria-label="Close">×</button></div>' +
      '<p class="stl-sub">Tap <b>Replied</b> after you answer a lead on your phone, in Thumbtack or in Yelp. Calls you make from your phone are matched automatically. This only records the time; nothing is sent to anyone.</p>' +
      targetHtml();
    if (st.result) {
      h += '<div class="stl-result" role="status"><span>' + esc(st.result) + '</span>' +
        (st.undo ? '<button type="button" class="stl-btn" data-stl-act="undo"' + (st.busy ? ' disabled' : '') + '>Undo</button>' : '') + '</div>';
    }
    return h + waitingHtml() + summaryHtml();
  }
  function paint() {
    if (!overlay) return;
    var keep = overlay.scrollTop || 0;
    overlay.innerHTML = '<div class="stl-box" role="dialog" aria-modal="true" aria-labelledby="stlTitle">' + bodyHtml() + '</div>';
    overlay.scrollTop = keep;
  }
  function open() {
    if (!available()) return false;           // flag off / viewer: nothing renders
    if (overlay) { paint(); return true; }
    st.result = ''; st.undo = null; st.busy = false; st.targetText = null;
    overlay = doc.createElement('div');
    overlay.className = 'stl-overlay';
    overlay.setAttribute('data-stl-overlay', '1');
    doc.body.appendChild(overlay);
    paint();
    matchCalls().then(function (n) { if (n && overlay) { st.result = 'Matched ' + n + ' lead' + (n === 1 ? '' : 's') + ' to your outbound calls.'; paint(); } });
    return true;
  }
  function close() {
    if (st.busy) return;
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    else if (overlay && typeof overlay.remove === 'function') overlay.remove();
    overlay = null;
  }

  // ── events (delegated, no inline handlers) ───────────────────────────
  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-stl-act],#speedToLeadBtn');
    if (!t) return;
    if (t.id === 'speedToLeadBtn') { ev.preventDefault(); open(); return; }
    if (!overlay || !available()) return;
    var act = t.getAttribute('data-stl-act');
    if (act === 'close') close();
    else if (act === 'replied') onReplied(t.getAttribute('data-stl-id'));
    else if (act === 'undo') onUndo();
    else if (act === 'savetarget') onSaveTarget();
  });
  doc.addEventListener('input', function (ev) {
    var el = ev.target;
    if (overlay && el && el.hasAttribute && el.hasAttribute('data-stl-target')) st.targetText = String(el.value == null ? '' : el.value).slice(0, 8);
  });
  doc.addEventListener('change', function (ev) {
    var el = ev.target, id = el && el.getAttribute && el.getAttribute('data-stl-ch');
    if (!overlay || !id) return;
    if (CHANNELS.indexOf(el.value) >= 0) st.chosen[id] = el.value;
  });
  doc.addEventListener('keydown', function (ev) { if (overlay && ev.key === 'Escape') close(); });

  function init() {
    syncButton();
    if (w.NBDFlags && typeof w.NBDFlags.load === 'function') {
      Promise.resolve(w.NBDFlags.load()).then(function () { syncButton(); matchCalls(); }, function () {});
    }
  }
  w.addEventListener('nbd:data-refreshed', syncButton);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { setTimeout(init, 2000); });
  else setTimeout(init, 2000);
  setInterval(syncButton, 60000);

  w.NBDSpeedToLead = { open: open, close: close, sync: syncButton, available: available, matchCalls: matchCalls, saveTarget: onSaveTarget, target: target, _pure: pure };
})(typeof window !== 'undefined' ? window : this);
