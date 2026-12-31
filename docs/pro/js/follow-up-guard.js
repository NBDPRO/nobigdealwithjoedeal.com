/**
 * follow-up-guard.js: "may the next follow-up go to this customer?" on the CRM screens (2026-12-29).
 *
 * The rules are in follow-up-guard-logic.js (loaded first; the server sweeps run a byte-identical copy).
 * This file reads what is already logged and answers for one customer:
 *   check(lead, kind)  → { ok: true } or { ok: false, stop, why, nextAtMs? }; kind is estimate | lead | doc | review
 *                        (left out: estimate when an estimate is out, else lead)
 *   hold(lead, kind)         that answer when it is "not now", else null
 *   sentLog(lead, kind, ms)  the followUpSentLog a send stamps on the lead (the estimate stamp keeps one moment only)
 *   skip(lead, kind)         "Skip" on the approval list: hides this step, sends nothing, counts as nothing
 * estimate-followups.js, the two follow-up boards, the review deck and the customer page's Smart follow-up card
 * ask it. A person can always write anyway: nothing here blocks a send, and it replaces no STOP / Do Not Text /
 * consent / hours check (phone-share.js, agentDraftAction and the platform senders still run all of them).
 *
 * Reads, only with the switch on: the last 31 days of phone_texts, phone_calls and sms_log for the whole list
 * (the queries lead-cadence.js already uses), or for one customer on the customer page. Kept 5 minutes. A read
 * that fails is named in missing(), never guessed. A customer's EMAIL reply is not visible to the browser.
 *
 * Ships DARK behind the `followUpGuard` flag (dark-features.js; off = none of this is fetched).
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;
  var w = root;
  if (w.NBDFollowUpGuard) return;

  var FLAG = 'followUpGuard';
  var DAY = 86400000, CACHE_MS = 5 * 60000, LOOK_BACK = 31 * DAY;
  var st = { by: {}, extra: {}, missing: [], loadedAt: 0, loading: null, scope: '' };

  function L() { return w.NBDFollowUpGuardLogic || null; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function claims() { return w._userClaims || {}; }
  function role() { return String(claims().role || '').toLowerCase(); }
  function uid() { return w._user && w._user.uid; }
  function companyKey() { return claims().companyId || uid() || ''; }
  function on() { return !!(L() && w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function profile() { return w._companyProfile || {}; }
  function max() { return L().maxFor(profile()); }
  function tz() { return profile().timeZone || profile().timezone || undefined; }

  function logsFor(id) { return L().merge([st.by[id], st.extra[id]]); }
  function kindOf(lead) { var ef = w.NBDEstimateFollowups; return ef && ef.isEstimateLead(lead) ? 'estimate' : 'lead'; }
  function check(lead, kind) {
    if (!on() || !lead || !lead.id) return { ok: true };
    return L().decide({ lead: lead, kind: kind || kindOf(lead), logs: logsFor(lead.id), nowMs: Date.now(), max: max(), tz: tz() });
  }
  /** The answer when it is "not now", else null: what the screens ask. */
  function hold(lead, kind) { var c = check(lead, kind); return c.ok === false ? c : null; }
  /** Today's "Follow-ups on hold" rows: who, why, and Write anyway (estimate-followups.js owns the button). */
  function todayRows(readOnly) {
    var ef = w.NBDEstimateFollowups, res = on() && ef && ef.computeFollowups ? ef.computeFollowups(w._leads || [], Date.now(), { guard: w.NBDFollowUpGuard }) : null;
    return ((res && res.held) || []).map(function (r) {
      var id = esc(r.leadId);
      return '<div class="tp-row ef-row" data-lead-id="' + id + '"><div class="tp-main"><div class="tp-name">' + esc(r.name) + '</div><div class="tp-sub">' + esc(r.hold.why) + '</div></div><div class="tp-acts">'
        + (readOnly || r.hold.code === 'dnc' ? '' : '<button type="button" class="tp-btn" ' + (ef.isPending(r.leadId) ? 'data-ef-share-now' : 'data-ef-send') + '="' + id + '">Write anyway</button>')
        + '<a class="tp-btn" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">Open</a></div></div>';
    });
  }
  /** A send that just happened, before its log row can be read back. */
  function noteSent(leadId, kind, atMs) {
    var x = st.extra[leadId] || (st.extra[leadId] = { sent: [], replies: [] });
    x.sent.push({ atMs: atMs || Date.now(), kind: kind });
  }
  // The Smart follow-up card's own send: the CRM's text log does not say which texts were follow-ups, so the lead keeps it.
  async function noteFollowUp(lead) {
    if (!on()) return;
    var kind = kindOf(lead), log = sentLog(lead, kind);
    lead.followUpSentLog = log;
    try { await w.updateDoc(w.doc(w.db, 'leads', lead.id), { followUpSentLog: log }); } catch (e) { /* counted on this page only */ }
    announce();
  }
  function sentLog(lead, kind, atMs) { return L().sentLog(lead, kind, atMs || Date.now()); }

  function skippedAt(lead, kind) { var s = lead && lead.followUpSkipped; return s && typeof s === 'object' ? L().toMs(s[kind]) : 0; }
  async function skip(lead, kind) {
    if (!on() || !lead || !lead.id || !(w.db && w.doc && w.updateDoc)) return false;
    var next = Object.assign({}, lead.followUpSkipped || {}); next[kind] = Date.now();
    try { await w.updateDoc(w.doc(w.db, 'leads', lead.id), { followUpSkipped: next }); } catch (e) { return false; }
    var i = (w._leads || []).findIndex(function (l) { return l && l.id === lead.id; });
    if (i >= 0) w._leads[i] = Object.assign({}, w._leads[i], { followUpSkipped: next });
    return true;
  }

  // ── reads ──
  function rows(snap) { var out = []; if (snap && typeof snap.forEach === 'function') snap.forEach(function (d) { out.push(d.data() || {}); }); return out; }
  function group(by, list, pick) {
    var per = {};
    list.forEach(function (r) { if (r.leadId) (per[r.leadId] = per[r.leadId] || []).push(r); });
    Object.keys(per).forEach(function (id) { by[id] = L().merge([by[id], pick(per[id])]); });
  }
  async function read(leadId) {
    var q = w.query, c = w.collection, wh = w.where, by = {}, missing = [], cut = Date.now() - LOOK_BACK, me = uid(), key = companyKey();
    var one = leadId ? [wh('leadId', '==', leadId)] : [];
    var get = async function (label, pick, name, parts) {
      try { group(by, rows(await w.getDocs(q.apply(null, [c(w.db, name)].concat(one, parts)))), pick); } catch (e) { missing.push(label); }
    };
    await Promise.all([
      get('texts on your phone', L().fromPhoneTexts, 'phone_texts', [wh('userId', '==', me)].concat([wh('sentAtMs', '>=', cut), w.orderBy('sentAtMs', 'desc'), w.limit(500)])),
      get('calls', L().fromCalls, 'phone_calls', [wh('userId', '==', me)].concat(leadId ? [] : [wh('startedAtMs', '>=', cut), w.orderBy('startedAtMs', 'desc'), w.limit(500)])),
      get('texts from the CRM', L().fromTexts, 'sms_log', [wh('companyId', '==', key), wh('date', '>=', new Date(cut)), w.orderBy('date', 'desc'), w.limit(500)]),
      get('emails from the CRM', L().fromEmails, 'email_log', [wh('companyId', '==', key), wh('date', '>=', new Date(cut)), w.orderBy('date', 'desc'), w.limit(300)])
    ]);
    return { by: by, missing: missing };
  }
  /** Read the logs once (kept 5 minutes), then repaint whoever listens. leadId = the customer page. */
  function load(leadId, force) {
    var ready = on() && uid() && role() !== 'viewer' && w.db && w.getDocs && w.query && w.where && w.collection && w.orderBy && w.limit;
    if (!ready) return Promise.resolve(false);
    var scope = leadId || '*';
    if (!force && st.scope === scope && Date.now() - st.loadedAt < CACHE_MS) return Promise.resolve(true);
    if (st.loading) return st.loading;
    st.loading = read(leadId).then(function (r) {
      st.by = r.by; st.missing = r.missing; st.loadedAt = Date.now(); st.scope = scope; st.loading = null;
      announce();
      return true;
    }, function () { st.loading = null; return false; });
    return st.loading;
  }
  function announce() {
    var ef = w.NBDEstimateFollowups;
    if (ef && typeof ef.render === 'function') { try { ef.render(); } catch (e) { /* the next refresh repaints */ } }   // Home, Today and the layouts repaint on its event
    try { w.dispatchEvent(new CustomEvent('nbd:follow-up-guard')); } catch (e) { /* no DOM events */ }
  }

  w.NBDFollowUpGuard = { on: on, check: check, hold: hold, todayRows: todayRows, noteSent: noteSent, noteFollowUp: noteFollowUp, sentLog: sentLog, skip: skip, skippedAt: skippedAt, load: load,
    max: max, companyKey: companyKey, missing: function () { return st.missing.slice(); }, loaded: function () { return !!st.loadedAt; } };

  var onDashboard = !/\/pro\/customer(?:\.html)?$/.test((w.location && w.location.pathname) || '');
  if (onDashboard) {
    var tries = 0;
    (function boot() {
      if (uid() && w._leadsLoaded === true) { load(); return; }
      if (++tries < 120) setTimeout(boot, 1000);
    })();
    w.addEventListener('nbd:data-refreshed', function () { load(); });
  }
  if (on()) announce();
})(typeof window !== 'undefined' ? window : null);
