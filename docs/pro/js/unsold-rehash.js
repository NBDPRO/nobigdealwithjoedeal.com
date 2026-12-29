/**
 * unsold-rehash.js — the Rehash and Draft recap sections of the Follow-up board
 * (2026-12-17, Stronger Summit game plan rows 11 + 12).
 *
 * The DOM half; the rules are in unsold-rehash-logic.js (loaded first). Two
 * sections at the bottom of the Follow-ups overlay (follow-up-board.js asks for
 * them, the way it asks for the Thumbtack opportunity cards):
 *   - "Visits with no yes yet": the visit happened in the last 30 days and
 *     nothing is sold. Draft recap.
 *   - "Rehash: unsold, 30 to 90 days": oldest first, the estimate total
 *     (internal), the last touch, and the Rehash count beside the sources the
 *     leads came from. The lead's stored source is never written.
 *
 * NOTHING SENDS FROM HERE. "Draft recap" calls the EXISTING fileLeadTextDraft
 * callable with the template KEY recap_after_visit and the lead id (never
 * words); the server builds the recap from fixed lines, runs the STOP / Do Not
 * Text / consent / unsubscribe gates, and files ONE pending draft in the Agent
 * inbox for the owner to edit and send himself. Nothing else is written.
 *
 * Ships DARK behind the `rehashRecap` flag (its own ScriptLoader bundle in
 * dark-features.js, so a boot with the flag off fetches none of this), inside
 * the Follow-up board (flag followUpBoard). Strict CSP: no inline handlers, one
 * delegated listener, every CRM string escaped.
 */
(function (root) {
  'use strict';
  if (!root || !root.document) return;
  var w = root, doc = root.document;
  if (w.NBDUnsoldRehash) return;

  var FLAG = 'rehashRecap';
  var st = { busy: {}, waitingIds: {}, drafted: {}, msg: '', repaint: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return w._userClaims || {}; }
  function role() { return String(claims().role || '').toLowerCase(); }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function L() { return w.NBDUnsoldRehashLogic || null; }
  function available() { return flagOn() && !!L() && role() !== 'viewer' && role() !== 'member'; }
  function mine(list) {
    var all = Array.isArray(list) ? list : [], uid = w._user && w._user.uid;
    return role() === 'sales_rep' ? all.filter(function (x) { return x && x.userId === uid; }) : all;
  }
  function data() { return L().build(mine(w._leads), Array.isArray(w._estimates) ? w._estimates : [], Date.now(), { waitingDraftIds: st.waitingIds }); }
  function money(c) { return '$' + String(Math.round((Number(c) || 0) / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function repaint() { if (typeof st.repaint === 'function') st.repaint(); }

  async function loadWaiting() {
    st.waitingIds = {};
    try {
      var key = claims().companyId || (w._user && w._user.uid);
      if (!key || !w.getDocs || !w.query || !w.where || !w.collection || !(w.db || w._db)) return;
      var snap = await w.getDocs(w.query(w.collection(w.db || w._db, 'agent_inbox'), w.where('companyId', '==', key), w.where('status', '==', 'pending')));
      snap.docs.forEach(function (d) {
        var x = d.data() || {};
        if ((x.kind === 'draft_text' || x.kind === 'draft_email') && x.leadId) st.waitingIds[x.leadId] = true;
      });
    } catch (e) { /* not readable for this role: the callable's once-a-day item id still holds */ }
  }

  async function draft(leadId) {
    if (!leadId || st.busy[leadId] || !available()) return;
    var ef = w.NBDEstimateFollowups;
    st.busy[leadId] = true; st.msg = ''; repaint();
    try {
      if (!ef || typeof ef.callable !== 'function') throw new Error('Drafting is still loading, try again');
      var out = await ef.callable('fileLeadTextDraft', { leadId: leadId, template: L().RECAP_TEMPLATE });
      if (out && (out.status === 'filed' || out.status === 'already_filed')) { st.drafted[leadId] = true; st.waitingIds[leadId] = true; }
      st.msg = String((out && out.message) || 'Not drafted.');
    } catch (e) { st.msg = 'Could not draft: ' + ((e && e.message) || 'unknown error'); }
    st.busy[leadId] = false; repaint();
  }

  function rowHtml(r, showRehash) {
    var id = esc(r.leadId), dis = st.busy[r.leadId] ? ' disabled' : '';
    // Follow-up guard (follow-up-guard.js, flag followUpGuard, off): answered since, or this week's most already went.
    var g = w.NBDFollowUpGuard, hold = g && g.on() ? g.check((w._leads || []).filter(function (l) { return l && l.id === r.leadId; })[0], 'estimate') : null;
    // A lost lead is what a rehash is for, so "lost" alone does not hold it here.
    if (hold && (hold.ok !== false || hold.code === 'lost')) hold = null;
    var h = '<li class="fub-row" data-urh-row="' + id + '"><div class="fub-top">'
      + '<a class="fub-name" href="/pro/customer.html?id=' + encodeURIComponent(r.leadId) + '">' + esc(r.name) + '</a>'
      + '<span class="fub-val">' + (r.estimateCents ? esc(money(r.estimateCents)) + ' <span class="fub-proj">estimate, internal</span>' : 'No estimate') + '</span></div>'
      + '<div class="fub-meta">' + (showRehash ? '<span class="fub-chip">' + esc(r.bucket) + '</span>' : '')
      + '<span class="fub-chip">From ' + esc(r.source) + '</span>' + (r.lost ? '<span class="fub-chip">Lost</span>' : '')
      + '<span>' + esc(r.milestoneLabel) + '</span><span>' + esc(r.lastTouch) + '</span></div>';
    var waiting = r.draftWaiting || st.drafted[r.leadId];
    if (waiting) h += '<div class="fub-note">Draft waiting in your Agent inbox. Edit it there and send it yourself.</div>';
    if (hold) h += '<div class="opp-flag">' + esc(hold.why) + '</div>';
    h += '<div class="fub-acts">';
    if (r.canRecap && !waiting) h += '<button type="button" class="fub-btn' + (hold ? '' : ' fub-go') + '" data-urh-act="recap" data-urh-id="' + id + '"' + dis + '>' + (hold ? 'Write anyway: ' : '') + 'Draft recap ' + (r.recapChannel === 'email' ? 'email' : 'text') + '</button>';
    else if (!waiting && r.recapEligible) h += '<span class="fub-chan">No text consent or email on file: call</span>';
    return h + '</div></li>';
  }

  /** The two sections, or '' when the flag is off or there is nothing to show. */
  function html() {
    if (!available()) return '';
    var d = data(), h = '';
    if (st.msg) h += '<div class="fub-result" role="status">' + esc(st.msg) + '</div>';
    if (d.recent.length) {
      h += '<section class="fub-group" data-urh="recent"><h3 class="fub-gh">Visits with no yes yet <span class="fub-gv">' + d.recent.length + '</span></h3>'
        + '<p class="fub-sub">Draft recap files a draft in your Agent inbox from the visit and the estimate: their first name, what you looked at, the options they saw, and one question. No prices. Nothing sends from here.</p>'
        + '<ul class="fub-list">' + d.recent.map(function (r) { return rowHtml(r, false); }).join('') + '</ul></section>';
    }
    var c = d.counts;
    h += '<section class="fub-group" data-urh="rehash"><h3 class="fub-gh">Rehash: unsold, 30 to 90 days <span class="fub-gv">' + c.bucket + ' ' + c.total + '</span></h3>';
    if (!c.total) h += '<p class="fub-empty">No unsold leads from 30 to 90 days ago.</p>';
    else {
      h += '<p class="fub-sub">Oldest first. Came in from: ' + esc(c.sources.map(function (s) { return s.source + ' ' + s.n; }).join(' · ')) + '. Their lead source is not changed.</p>'
        + '<ul class="fub-list">' + d.rehash.map(function (r) { return rowHtml(r, true); }).join('') + '</ul>';
    }
    var held = [];
    if (d.held.dnc) held.push(d.held.dnc + ' marked do-not-contact');
    if (d.held.snoozed) held.push(d.held.snoozed + ' snoozed');
    if (held.length) h += '<p class="fub-foot">Not shown: ' + esc(held.join(' · ')) + '.</p>';
    return h + '</section>';
  }

  async function open(paintFn) {
    st.repaint = typeof paintFn === 'function' ? paintFn : null;
    st.msg = '';
    if (!available()) return false;
    await loadWaiting();
    repaint();
    return true;
  }
  function close() { st.repaint = null; st.msg = ''; }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-urh-act]');
    if (!t || !available()) return;
    if (t.getAttribute('data-urh-act') === 'recap') { ev.preventDefault(); draft(t.getAttribute('data-urh-id')); }
  });

  w.NBDUnsoldRehash = { html: html, open: open, close: close, available: available };
})(typeof window !== 'undefined' ? window : null);
