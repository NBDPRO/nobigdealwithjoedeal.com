/**
 * lead-qualify.js — "Qualify new leads": the four first-call questions on the dashboard
 * (2026-12-21, J-045, flag qualifyLeads).
 *
 * A toolbar button (added next to Speed to lead, only with the flag on) opens a list of leads
 * still at New or Contacted that have not been sorted. On the call the owner taps the four
 * answers; the sort (lead-qualify-logic.js) shows live. Save writes lead.qualify on that lead,
 * nothing else. For a ready-now or later lead a second button moves it to the Qualified stage
 * through the board's own moveCard (the one safe stage write). A renter or an out-of-area lead
 * says "Not a fit" and stays where it is: the owner decides what to do with it.
 *
 * NOTHING SENDS: no text, no email, no form to the homeowner, no wait. Viewers read only.
 * Strict CSP: no inline handlers or styles; one delegated listener; every CRM string escaped.
 * Reuses the estimate follow-up board's styles (css/estimate-follow-board.css, efb-*).
 * Off (flag absent or false): dark-features.js never fetches this file.
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;
  var w = root, doc = root.document;
  if (w.NBDLeadQualify) return;

  var FLAG = 'qualifyLeads';
  var BTN_ID = 'qualifyLeadsBtn';
  var st = { open: '', answers: {}, busy: false, msg: '' };
  var overlay = null;

  function Q() { return w.NBDLeadQualifyLogic || null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return w._userClaims || {}; }
  function role() { return String(claims().role || '').toLowerCase(); }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && Q() && w.NBDFlags.enabled(FLAG)); }
  function readOnly() { return role() === 'viewer' || role() === 'member'; }
  function uid() { return (w._user && w._user.uid) || ''; }
  function myLeads() {
    var all = Array.isArray(w._leads) ? w._leads : [];
    return role() === 'sales_rep' ? all.filter(function (l) { return l && l.userId === uid(); }) : all;
  }
  function leadById(id) { return myLeads().filter(function (l) { return l && l.id === id; })[0] || null; }
  function data() { return Q().list(myLeads(), Date.now(), { keepId: st.open }); }

  function ensureButton() {
    var b = doc.getElementById(BTN_ID);
    if (!b) {
      var anchor = doc.getElementById('speedToLeadBtn');
      if (!anchor || !anchor.parentNode) return null;
      b = doc.createElement('button');
      b.type = 'button'; b.id = BTN_ID; b.className = 'btn btn-ghost crm-hdr-btn'; b.hidden = true;
      b.title = 'Ask the four first-call questions and sort new leads';
      b.innerHTML = '✅ <span class="crm-hdr-btn-label">Qualify</span><span class="stl-badge" id="qualifyLeadsBadge" hidden>0</span>';
      anchor.parentNode.insertBefore(b, anchor.nextSibling);
    }
    return b;
  }
  function syncButton() {
    var on = flagOn();
    var b = on ? ensureButton() : doc.getElementById(BTN_ID);
    if (!b) return;
    b.hidden = !on;
    var badge = doc.getElementById('qualifyLeadsBadge');
    if (badge) { var n = on ? data().total : 0; badge.textContent = String(n); badge.hidden = !n; }
  }

  // ── writes: lead.qualify only, then (on its own button) the stage ────────
  async function save(id) {
    if (st.busy || readOnly() || !flagOn()) return;
    var rec = Q().record(st.answers, Date.now(), uid());
    if (!rec) { st.msg = 'Pick at least one answer first.'; paint(); return; }
    if (!w.updateDoc || !w.doc || !w.db) { st.msg = 'Not signed in yet. Reload and try again.'; paint(); return; }
    st.busy = true; st.msg = ''; paint();
    try {
      await w.updateDoc(w.doc(w.db, 'leads', id), { qualify: rec, updatedAt: typeof w.serverTimestamp === 'function' ? w.serverTimestamp() : new Date() });
      var l = leadById(id);
      if (l) l.qualify = rec;
      st.msg = rec.segment ? 'Saved: ' + Q().SEGMENTS[rec.segment] + '.' : 'Saved. Finish the questions to sort this lead.';
      if (!rec.segment || !Q().canMoveToQualified(l || {}, rec.segment)) st.open = '';
    } catch (e) { st.msg = 'Not saved: ' + ((e && e.message) || 'unknown error'); }
    st.busy = false; syncButton(); paint();
  }
  async function moveToQualified(id) {
    if (st.busy || readOnly() || !flagOn()) return;
    if (typeof w.moveCard !== 'function') { st.msg = 'The board is still loading. Try again.'; paint(); return; }
    st.busy = true; paint();
    try {
      await w.moveCard(id, 'qualified');
      st.msg = 'Moved to Qualified.'; st.open = '';
    } catch (e) { st.msg = 'Stage not changed: ' + ((e && e.message) || 'unknown error'); }
    st.busy = false; syncButton(); paint();
  }

  // ── rendering ───────────────────────────────────────────────────────────
  function formHtml(r) {
    var L = Q(), a = st.answers, seg = L.segment(a), dis = st.busy || readOnly() ? ' disabled' : '';
    var h = '<div class="efb-copy">';
    L.QUESTIONS.forEach(function (q) {
      h += '<div class="efb-meta"><b>' + esc(q.label) + '</b></div><div class="efb-acts">';
      q.options.forEach(function (o) {
        var on = a[q.key] === o[0];
        h += '<button type="button" class="efb-btn' + (on ? ' efb-go' : '') + '" aria-pressed="' + (on ? 'true' : 'false') + '" data-lq-act="pick" data-lq-q="' + esc(q.key) + '" data-lq-v="' + esc(o[0]) + '"' + dis + '>' + esc(o[1]) + '</button>';
      });
      h += '</div>';
    });
    h += '<label class="efb-sr" for="lqNote">Note on what is going on</label>'
      + '<input id="lqNote" class="efb-ta" type="text" maxlength="' + L.NOTE_MAX + '" placeholder="Short note (optional)" value="' + esc(a.issueNote || '') + '" data-lq-note="1"' + dis + '>';
    h += '<div class="efb-note" role="status">' + esc(seg.key ? seg.label : 'Not sorted yet') + (seg.why ? '. ' + esc(seg.why) : '') + '</div>';
    if (!readOnly()) {
      h += '<div class="efb-acts"><button type="button" class="efb-btn efb-go" data-lq-act="save" data-lq-id="' + esc(r.leadId) + '"' + dis + '>Save answers</button>';
      var l = leadById(r.leadId);
      if (l && l.qualify && L.canMoveToQualified(l, l.qualify.segment)) {
        h += '<button type="button" class="efb-btn" data-lq-act="move" data-lq-id="' + esc(r.leadId) + '"' + dis + '>Move to Qualified</button>';
      }
      h += '<button type="button" class="efb-btn" data-lq-act="cancel"' + dis + '>Cancel</button></div>';
    }
    return h + '</div>';
  }
  function rowHtml(r) {
    var h = '<li class="efb-row"><div class="efb-top">'
      + '<a class="efb-name" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>'
      + '<span class="efb-val">' + esc(r.stage === 'contacted' ? 'Contacted' : 'New') + '</span></div>'
      + '<div class="efb-meta">' + (r.source ? '<span>' + esc(r.source) + '</span>' : '')
      + (r.ageDays != null ? '<span>Added ' + (r.ageDays ? r.ageDays + 'd ago' : 'today') + '</span>' : '') + '</div>';
    if (st.open === r.leadId) h += formHtml(r);
    else h += '<div class="efb-acts"><button type="button" class="efb-btn efb-go" data-lq-act="open" data-lq-id="' + esc(r.leadId) + '">Ask the 4 questions</button></div>';
    return h + '</li>';
  }
  function paint() {
    if (!overlay) return;
    var d = data(), keep = overlay.scrollTop || 0;
    var h = '<div class="efb-box" role="dialog" aria-modal="true" aria-labelledby="lqTitle">'
      + '<div class="efb-head"><h2 class="efb-title" id="lqTitle">Qualify new leads</h2><button type="button" class="efb-x" data-lq-act="close" aria-label="Close">×</button></div>'
      + '<p class="efb-sub">Ask these live on the first call: own the home, in your area, what is going on, and when. Nothing is sent to the customer.</p>';
    if (st.msg) h += '<div class="efb-result" role="status">' + esc(st.msg) + '</div>';
    if (!d.total) h += '<p class="efb-empty">Every new lead is sorted.</p>';
    else h += '<ul class="efb-list">' + d.rows.map(rowHtml).join('') + '</ul>';
    var foot = [];
    if (d.total > d.rows.length) foot.push((d.total - d.rows.length) + ' more not shown');
    if (d.held) foot.push(d.held + ' marked do-not-contact');
    if (foot.length) h += '<p class="efb-foot">' + esc(foot.join(' · ')) + '.</p>';
    overlay.innerHTML = h + '</div>';
    overlay.scrollTop = keep;
  }
  function openBoard() {
    if (!flagOn()) return;
    if (!overlay) {
      overlay = doc.createElement('div');
      overlay.className = 'efb-overlay';
      doc.body.appendChild(overlay);
    }
    st.msg = ''; paint();
  }
  function closeBoard() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null; st.open = ''; st.answers = {};
  }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-lq-act],#' + BTN_ID);
    if (!t) return;
    if (t.id === BTN_ID) { ev.preventDefault(); openBoard(); return; }
    if (!overlay || !flagOn()) return;
    var act = t.getAttribute('data-lq-act'), id = t.getAttribute('data-lq-id');
    if (act === 'close') closeBoard();
    else if (act === 'open') {
      var l = leadById(id);
      st.open = id; st.msg = '';
      st.answers = Q().clean(l && l.qualify && typeof l.qualify === 'object' ? l.qualify : {});
      paint();
    } else if (act === 'cancel') { st.open = ''; st.answers = {}; paint(); }
    else if (act === 'pick') {
      var q = t.getAttribute('data-lq-q'), v = t.getAttribute('data-lq-v');
      st.answers[q] = st.answers[q] === v ? '' : v;
      st.answers = Q().clean(st.answers);
      paint();
    } else if (act === 'save') save(id);
    else if (act === 'move') moveToQualified(id);
  });
  doc.addEventListener('input', function (ev) {
    var el = ev.target;
    if (!overlay || !el || !el.getAttribute || el.getAttribute('data-lq-note') !== '1') return;
    st.answers.issueNote = el.value;
  });
  doc.addEventListener('keydown', function (ev) { if (overlay && ev.key === 'Escape') closeBoard(); });

  function init() {
    syncButton();
    if (w.NBDFlags && typeof w.NBDFlags.load === 'function') Promise.resolve(w.NBDFlags.load()).then(syncButton, function () {});
  }
  w.addEventListener('nbd:data-refreshed', function () { syncButton(); if (overlay && !st.open) paint(); });
  w.addEventListener('nbd:flags-loaded', syncButton);
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();

  w.NBDLeadQualify = { open: openBoard, close: closeBoard, sync: syncButton, _state: function () { return st; } };
})(typeof window !== 'undefined' ? window : this);
