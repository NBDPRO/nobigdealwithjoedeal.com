/**
 * near-jobs.js — "Near my jobs" on the CRM board toolbar (2026-12-17, Stronger
 * Summit row 15 / Q6, the geo-reactivation list).
 *
 * Pick a job in production and a radius (1, 2 or 3 miles): the screen lists the
 * open and lost leads that have been quiet 30+ days, and the past customers,
 * within that distance of the job's address, newest first. It says how many were
 * left out as Do Not Contact / STOP / opted out, and how many have no map
 * location (never placed, never guessed). The rules are near-jobs-logic.js.
 *
 * NOTHING SENDS FROM HERE. "Draft text" calls the EXISTING fileLeadTextDraft
 * callable with one fixed template key (functions/near-job-templates.js): the
 * server files ONE pending draft in the Agent inbox after its own STOP / Do Not
 * Text / consent checks, and the owner edits it and sends it himself. The
 * browser never sends words. Internal only: no customer sees this screen.
 *
 * Shipped dark behind the feature flag nearJobsList: dark-features.js fetches this
 * file only when the flag is on, so with the flag off nothing is downloaded, the
 * toolbar button (#nearJobsBtn, dashboard.html) stays hidden and nothing changes.
 * Viewers never see it. The list is built from window._leads (already tenant-scoped).
 * No inline handlers (CSP): one delegated click + change listener.
 */
(function () {
  'use strict';
  // belt and braces: dark-features.js only fetches this file with the flag on, but the file checks too
  var FLAG = 'nearJobsList';
  var w = window, doc = w.document;
  var F = w.NBDFlags;
  if (!(F && typeof F.enabled === 'function' && F.enabled(FLAG))) return;
  var LOADED = w.__NBD_LOADED = w.__NBD_LOADED || {};
  if (LOADED['near-jobs']) return;
  LOADED['near-jobs'] = true;

  var CSS_HREF = 'css/near-jobs.css?v=1';
  var overlay = null;
  var st = { jobId: '', miles: 3, busy: {}, said: {} };

  function L() { return w.NBDNearJobsLogic; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return w._userClaims || {}; }
  function flagOn() { return !!(w.NBDFlags && typeof w.NBDFlags.enabled === 'function' && w.NBDFlags.enabled(FLAG)); }
  function available() { return flagOn() && !!L() && (claims().role || '') !== 'viewer'; }
  function roleFn() { return typeof w.stageRole === 'function' ? w.stageRole : null; }
  function leads() { return Array.isArray(w._leads) ? w._leads : []; }
  function leadById(id) { var all = leads(); for (var i = 0; i < all.length; i++) if (all[i] && String(all[i].id) === id) return all[i]; return null; }
  function fmtDate(ms) {
    if (!ms) return 'date unknown';
    try { return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch (_) { return 'date unknown'; }
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  function ensureCss() {
    if (doc.getElementById('nearJobsCss')) return;
    var link = doc.createElement('link');
    link.id = 'nearJobsCss';
    link.rel = 'stylesheet';
    link.href = CSS_HREF;
    doc.head.appendChild(link);
  }

  // ── toolbar button ───────────────────────────────────────────────────
  // The button is built here, not written in dashboard.html, to keep the page under its boot budget. It goes in the
  // CRM board toolbar right after the Speed to lead button (or before Estimate follow-ups). Built once, hidden until
  // available(); nothing is built when neither neighbour is on the page.
  function ensureButton() {
    var b = doc.getElementById('nearJobsBtn');
    if (b || typeof doc.createElement !== 'function') return b;
    var prev = doc.getElementById('speedToLeadBtn'), next = doc.getElementById('estimateFollowBoardBtn');
    var host = (prev && prev.parentNode) || (next && next.parentNode);
    if (!host) return null;
    b = doc.createElement('button');
    b.className = 'btn btn-ghost crm-hdr-btn';
    b.id = 'nearJobsBtn';
    b.type = 'button';
    b.hidden = true;
    b.title = 'Old leads and past customers within a few miles of a job in production, with a draft text for you to send';
    var label = doc.createElement('span');
    label.className = 'crm-hdr-btn-label';
    label.textContent = 'Near my jobs';
    b.appendChild(doc.createTextNode('\uD83D\uDCCD '));
    b.appendChild(label);
    host.insertBefore(b, prev ? prev.nextSibling : next);
    return b;
  }
  function syncButton() {
    var b = ensureButton();
    if (b) b.hidden = !available();
  }

  // ── the screen ───────────────────────────────────────────────────────
  function rowHtml(r) {
    var N = L(), busy = !!st.busy[r.id], said = st.said[r.id] || '';
    return '<tr class="nj-row">' +
      '<td class="nj-c-name" data-label="Name"><a href="/pro/customer.html?id=' + encodeURIComponent(r.id) + '">' + esc(r.name) + '</a>' +
        (r.address ? '<div class="nj-addr">' + esc(r.address) + '</div>' : '') + '</td>' +
      '<td data-label="Who">' + esc(N.KIND_LABEL[r.kind] || '') + '</td>' +
      '<td data-label="Distance">' + esc(r.miles) + ' mi</td>' +
      '<td data-label="Last activity">' + esc(fmtDate(r.lastMs)) + '</td>' +
      '<td class="nj-c-act" data-label="">' +
        '<button type="button" class="nj-btn" data-nj-act="draft" data-nj-id="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? 'Drafting…' : 'Draft text') + '</button>' +
        (said ? '<div class="nj-said" role="status">' + esc(said) + '</div>' : '') +
      '</td></tr>';
  }

  function bodyHtml() {
    var N = L(), role = roleFn();
    var jobs = N.activeJobs(leads(), { roleOf: role });
    if (st.jobId && !jobs.some(function (j) { return j.id === st.jobId; })) st.jobId = '';
    if (!st.jobId) { var first = jobs.filter(function (j) { return j.located; })[0] || jobs[0]; st.jobId = first ? first.id : ''; }
    var h = '<div class="nj-head"><h2 class="nj-title" id="njTitle">Near my jobs</h2>' +
      '<button type="button" class="nj-x" data-nj-act="close" aria-label="Close">×</button></div>' +
      '<p class="nj-sub">Open and lost leads quiet for ' + N.QUIET_DAYS + '+ days, and past customers, close to a job in production. Newest first. ' +
      '<b>Nothing is sent from here</b>: Draft text puts a draft in your Agent inbox for you to edit and send yourself.</p>';
    if (!jobs.length) return h + '<p class="nj-empty">No jobs in production right now.</p>';
    h += '<div class="nj-filters">' +
      '<label class="nj-f">Job <select class="nj-sel" data-nj-f="job">' +
        jobs.map(function (j) {
          return '<option value="' + esc(j.id) + '"' + (j.id === st.jobId ? ' selected' : '') + '>' + esc(j.name + (j.address ? ' · ' + j.address : '') + (j.located ? '' : ' (no map location)')) + '</option>';
        }).join('') + '</select></label>' +
      '<label class="nj-f">Within <select class="nj-sel" data-nj-f="miles">' +
        N.RADII.map(function (m) { return '<option value="' + m + '"' + (m === st.miles ? ' selected' : '') + '>' + plural(m, 'mile', 'miles') + '</option>'; }).join('') + '</select></label>' +
      '</div>';
    var job = leadById(st.jobId);
    var out = N.nearby(job, leads(), { nowMs: Date.now(), miles: st.miles, roleOf: role });
    if (!out.jobLocated) return h + '<p class="nj-empty">This job has no map location yet, so nothing can be measured from it. Add or fix its address on the customer page.</p>';
    var total = out.counts.open_lead + out.counts.lost_lead + out.counts.past_customer;
    var notes = [];
    if (out.excluded) notes.push(plural(out.excluded, 'left out as Do Not Contact or opted out', 'left out as Do Not Contact or opted out'));
    if (out.noLocation) notes.push(plural(out.noLocation, 'lead or customer has no map location, so it could not be placed', 'leads or customers have no map location, so they could not be placed'));
    h += '<div class="nj-bar"><span class="nj-count">' + plural(total, 'match', 'matches') + ' within ' + plural(out.miles, 'mile', 'miles') +
      ' (' + out.counts.open_lead + ' open, ' + out.counts.lost_lead + ' lost, ' + out.counts.past_customer + ' past customers)</span></div>';
    if (notes.length) h += '<p class="nj-note">' + esc(notes.join(' · ')) + '</p>';
    if (!out.rows.length) return h + '<p class="nj-empty">Nobody to list within ' + plural(out.miles, 'mile', 'miles') + ' of this job.</p>';
    h += '<table class="nj-table"><thead><tr><th>Name</th><th>Who</th><th>Distance</th><th>Last activity</th><th><span class="nj-sr">Draft</span></th></tr></thead><tbody>' +
      out.rows.map(rowHtml).join('') + '</tbody></table>';
    if (out.more) h += '<p class="nj-note">' + plural(out.more, 'more is', 'more are') + ' not shown. Pick a smaller radius to see the closest.</p>';
    return h;
  }

  function paint() {
    if (!overlay) return;
    var keep = overlay.scrollTop || 0;
    overlay.innerHTML = '<div class="nj-box" role="dialog" aria-modal="true" aria-labelledby="njTitle">' + bodyHtml() + '</div>';
    overlay.scrollTop = keep;
  }
  function open() {
    if (!available()) return false;
    ensureCss();
    if (overlay) { paint(); return true; }
    st.busy = {}; st.said = {};
    overlay = doc.createElement('div');
    overlay.className = 'nj-overlay';
    doc.body.appendChild(overlay);
    paint();
    return true;
  }
  function close() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  // ── the draft: the EXISTING callable, a template key, nothing else ───
  async function draft(leadId) {
    if (!leadId || st.busy[leadId] || !available()) return;
    var ef = w.NBDEstimateFollowups;
    if (!ef || typeof ef.callable !== 'function') { st.said[leadId] = 'Drafting is still loading. Try again in a moment.'; paint(); return; }
    st.busy[leadId] = true; st.said[leadId] = ''; paint();
    try {
      var out = await ef.callable('fileLeadTextDraft', { leadId: leadId, template: L().TEMPLATE_KEY });
      st.said[leadId] = String((out && out.message) || (out && out.status === 'filed' ? 'Draft filed in your Agent inbox. Nothing was texted.' : 'Not drafted.'));
    } catch (e) {
      st.said[leadId] = 'Could not draft: ' + ((e && e.message) || 'unknown error');
    }
    st.busy[leadId] = false; paint();
  }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest ? ev.target.closest('[data-nj-act],#nearJobsBtn') : null;
    if (!t) return;
    if (t.id === 'nearJobsBtn') { ev.preventDefault(); open(); return; }
    if (!overlay || !overlay.contains(t)) return;
    var act = t.getAttribute('data-nj-act');
    if (act === 'close') close();
    else if (act === 'draft') draft(t.getAttribute('data-nj-id'));
  });
  doc.addEventListener('change', function (ev) {
    if (!overlay || !ev.target || !overlay.contains(ev.target)) return;
    var f = ev.target.getAttribute && ev.target.getAttribute('data-nj-f');
    if (f === 'job') st.jobId = String(ev.target.value || '');
    else if (f === 'miles') st.miles = L().milesOf(ev.target.value);
    else return;
    paint();
  });
  doc.addEventListener('keydown', function (ev) { if (overlay && ev.key === 'Escape') close(); });
  // A click on the dimmed backdrop closes it, a click inside the box does not.
  doc.addEventListener('click', function (ev) { if (overlay && ev.target === overlay) close(); });

  w.addEventListener('nbd:data-refreshed', function () { syncButton(); if (overlay) paint(); });
  w.addEventListener('nbd:flags-loaded', syncButton);
  syncButton();
  setInterval(syncButton, 60000);

  w.NBDNearJobs = { open: open, close: close, sync: syncButton, available: available };
})();
