/**
 * customer-share-panel.js — what this customer can see right now (J-127 items
 * 1, 2, 4 and J-128 C5, 2026-12-30). Fetched by customer-bootstrap.module.js
 * through ScriptLoader once the lead is painted, so it costs no boot time.
 *
 * Under the action bar (on a phone, after the invoices): is the customer's
 * link live and until when, "Turn off link", what no longer agrees between the
 * stage and the job's records, and the signed papers their page lists (each can
 * be hidden). On each estimate row: whether the customer can see it, and the
 * switch.
 *
 * All of it comes from getPortalStatus (functions/portal-share.js), which reads
 * the same rules the customer's page uses. Looking at it makes no link and
 * marks nothing viewed.
 *
 * window.NBDSharePanel = { refresh, paint, html }
 */
(function () {
  'use strict';
  if (window.NBDSharePanel) return;
  var BOX = 'custSharePanel';
  var state = null, forLead = null, seq = 0, timer = null;

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; });
  };
  var toast = function (m, t) { if (typeof window.showToast === 'function') window.showToast(m, t || 'info'); };
  var ask = function (m) { return (window.nbdConfirm || function (x) { return Promise.resolve(window.confirm(x)); })(m); };
  var day = function (ms) { return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };
  async function call(name, data) {
    var mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
    return ((await mod.httpsCallable(mod.getFunctions(), name)(data)) || {}).data;
  }

  // ── words ─────────────────────────────────────────────────────────────
  var TURN_OFF = 'Turn off this customer’s link?\n\n'
    + 'Their project page stops working right away, on every copy of the link you’ve sent. So do the estimates, photos and files opened from it, and any contract signing link that is still waiting.\n\n'
    + 'These have links of their own and keep working: a document you emailed for e-signature, a package page, and a report you shared. A photo link someone saved from inside a report they opened may keep working too.\n\n'
    + 'No new link is made. Copy Portal Link makes one when you want it.';

  var HIDE_PAPER = 'Hide this signed paper from the customer’s page?\n\n'
    + 'Does the customer already have a copy? Not every signer gets the emailed one. Hide duplicates and replaced papers, and keep the current signed contract on their page.';

  function linkLine(l) {
    if (l.live) {
      return '<span class="csp-dot is-live"></span><span><b>Customer’s link is live</b>' + (l.expiresAtMs ? ' until ' + esc(day(l.expiresAtMs)) : '')
        + (l.count > 1 ? ' (' + l.count + ' copies out)' : '') + '</span>'
        + '<button type="button" class="btn btn-ghost csp-btn" data-csp="off">Turn off link</button>';
    }
    return '<span class="csp-dot"></span><span><b>No live link.</b> '
      + (l.turnedOffAtMs ? 'You turned it off ' + esc(day(l.turnedOffAtMs)) + '.' : l.everMade ? 'The last one ran out.' : 'None has been made yet.') + '</span>';
  }

  function paperLine(p) {
    var was = p.fileTitle && p.fileTitle !== p.title ? ' <span class="csp-was">(' + esc(p.fileTitle) + ')</span>' : '';
    return '<li><span>' + esc(p.title) + was + (p.signedAtMs ? ', signed ' + esc(day(p.signedAtMs)) : '') + ': <b>' + (p.shown ? 'on their page' : 'hidden') + '</b></span>'
      + '<button type="button" class="btn btn-ghost csp-btn" data-csp="paper" data-id="' + esc(p.id) + '" data-to="' + (p.shown ? '0' : '1') + '">' + (p.shown ? 'Hide' : 'Show') + '</button></li>';
  }

  /** Pure: the panel's markup for one answer of getPortalStatus. */
  function html(s) {
    var warn = (s.warnings || []).map(function (w) { return '<p class="csp-warn">' + esc(w.text) + '</p>'; }).join('');
    var papers = (s.papers || []);
    var ph = s.photos || {};
    return '<div class="csp-link">' + linkLine(s.link) + '</div>'
      + (s.step ? '<p class="csp-note">Their page says: ' + esc(s.step) + (ph.shared ? ' · ' + ph.shared + (ph.shared === 1 ? ' photo' : ' photos') + ' shared' : '') + '</p>' : '')
      + warn
      + (ph.waiting ? '<p class="csp-warn">' + (ph.waiting === 1 ? '1 shared photo has' : ph.waiting + ' shared photos have') + ' no clean copy on file yet. The page makes one as it loads; if a photo can’t be converted, the customer sees “This photo isn’t available right now”. Upload that one again as a JPG.</p>' : '')
      + (papers.length ? '<p class="csp-head">Signed papers the customer can open</p><ul class="csp-papers">' + papers.map(paperLine).join('') + '</ul>' : '');
  }

  /** Pure: one estimate row's line. */
  function estimateHtml(id, e) {
    var btn = function (to, text) { return '<button type="button" class="cbx-mini cbx-mini-nw" data-csp="estimate" data-id="' + esc(id) + '" data-to="' + to + '">' + text + '</button>'; };
    if (e.signed) return '<span class="csp-chip is-on">Visible to customer</span><span class="csp-where">Signed. It stays on their page as their record.</span>';
    if (!e.shown) return '<span class="csp-chip">Hidden from customer</span><span class="csp-where">' + (e.stopped ? 'You stopped sharing it. Its link and signing are off.' : '') + '</span>' + btn('1', 'Show to customer');
    var where = e.replaced ? 'Its work is already signed on another estimate, so it can’t be signed.'
      : e.waiting ? 'Out for signature.'
        : e.place === 'main' ? 'The main estimate on their page. They can read it; Send for Signature asks them to sign.'
          : e.place === 'beside' ? 'Also listed on their page. They can read it; Send for Signature asks them to sign.'
            : 'Not listed on their page. It opens only from its own link.';
    return '<span class="csp-chip is-on">Visible to customer</span><span class="csp-where">' + where + '</span>' + btn('0', 'Stop sharing');
  }

  // ── drawing ───────────────────────────────────────────────────────────
  // Under the action bar on a computer. On a phone that spot belongs to notes, estimates and payments
  // (css/customer-phone-order.css), so the panel follows Invoices & Payments there.
  var PHONE = window.matchMedia ? window.matchMedia('(max-width: 900px)') : null;
  function place(el) {
    var after = (PHONE && PHONE.matches && document.getElementById('invoicesPanel')) || document.querySelector('.quick-actions');
    after.parentNode.insertBefore(el, after.nextSibling);
  }
  function box() {
    var el = document.getElementById(BOX);
    if (el) return el;
    var bar = document.querySelector('.quick-actions');
    if (!bar || !bar.parentNode) return null;
    if (!document.getElementById('cspCss')) {
      var css = document.createElement('link');
      css.id = 'cspCss'; css.rel = 'stylesheet'; css.href = '/pro/css/customer-share-panel.css?v=1';
      document.head.appendChild(css);
    }
    el = document.createElement('section');
    el.id = BOX; el.className = 'csp'; el.setAttribute('aria-label', 'What this customer can see');
    place(el);
    el.addEventListener('click', onClick);
    if (PHONE && PHONE.addEventListener) PHONE.addEventListener('change', function () { place(el); });
    return el;
  }

  function paint() {
    var el = box();
    if (!el || !state || forLead !== window._customerId) return;
    el.innerHTML = html(state);
    var list = document.getElementById('estimateList');
    if (!list) return;
    if (!list._cspWired) { list._cspWired = true; list.addEventListener('click', onClick, true); }
    var rows = list.querySelectorAll('.nbd-est-row');
    for (var i = 0; i < rows.length; i++) {
      var old = rows[i].querySelector('.csp-est');
      if (old) old.remove();
      var id = rows[i].getAttribute('data-est-id'), e = state.estimates && state.estimates[id];
      if (!e) continue;
      var line = document.createElement('div');
      line.className = 'csp-est';
      line.innerHTML = estimateHtml(id, e);
      (rows[i].firstElementChild || rows[i]).appendChild(line);
    }
  }

  async function refresh() {
    var leadId = window._customerId, my = ++seq;
    if (!leadId || (window.NBDRole && window.NBDRole.isViewer && window.NBDRole.isViewer())) return;
    try {
      var s = await call('getPortalStatus', { leadId: leadId });
      if (my !== seq || !s || !s.link) return;
      state = s; forLead = leadId;
      paint();
    } catch (e) {
      if (my !== seq) return;
      console.warn('[share-panel] status failed', e && e.message);
      var code = String((e && e.code) || '');
      if (/permission-denied|unauthenticated|not-found|failed-precondition/.test(code)) return;   // not this person's to share
      var el = box();
      if (el) el.innerHTML = '<p class="csp-note">Couldn’t check what this customer can see. <button type="button" class="btn btn-ghost csp-btn" data-csp="retry">Try again</button></p>';
    }
  }
  function soon() { clearTimeout(timer); timer = setTimeout(refresh, 400); }

  // ── the switches ──────────────────────────────────────────────────────
  /** Nothing on this device may hand the dead link out again. */
  function forgetLinks(leadId) {
    [window.sessionStorage, window.localStorage].forEach(function (st) {
      try {
        for (var i = st.length - 1; i >= 0; i--) {
          var k = st.key(i);
          if (k && k.indexOf('nbd_view_token_') === 0 && k.slice(-leadId.length) === leadId) st.removeItem(k);
        }
      } catch (_) { /* storage blocked */ }
    });
    var input = document.getElementById('fullPortalUrl');
    if (input) input.value = '';
  }

  async function onClick(ev) {
    var b = ev.target && ev.target.closest && ev.target.closest('[data-csp]');
    if (!b) return;
    ev.preventDefault(); ev.stopPropagation();   // the row itself opens the estimate
    var what = b.getAttribute('data-csp'), leadId = window._customerId, to = b.getAttribute('data-to') === '1', id = b.getAttribute('data-id');
    if (what === 'retry') { refresh(); return; }
    if (window.NBDRole && window.NBDRole.guard && !window.NBDRole.guard()) return;
    if (what === 'off' && (await ask(TURN_OFF)) !== true) return;
    if (what === 'estimate' && !to && (await ask('Stop sharing this estimate?\n\nIt leaves the customer’s page, its own link stops, and a signing request that is still open is closed. You can show it again later.')) !== true) return;
    if (what === 'estimate' && to && (await ask('Show this estimate to the customer?\n\nThey can read it on their page. This doesn’t ask them to sign: use Send for Signature for that.')) !== true) return;
    if (what === 'paper' && !to && (await ask(HIDE_PAPER)) !== true) return;
    b.disabled = true;
    try {
      if (what === 'off') {
        var r = await call('revokePortalToken', { leadId: leadId });
        forgetLinks(leadId);
        toast(r && r.revoked ? 'The customer’s link is off' : 'There was no live link', 'success');
      } else {
        await call('setPortalVisibility', { leadId: leadId, kind: what, id: id, visible: to });
        var est = what === 'estimate' && (window._customerEstimates || []).find(function (x) { return x && String(x.id) === id; });
        if (est) { est.customerHidden = !to; if (to) est.sharedWithHomeowner = true; }
        toast(to ? 'The customer can see it now' : 'The customer can’t see it any more', 'success');
      }
    } catch (e) {
      toast((e && e.message) || 'That didn’t save. Try again.', 'error');
    }
    b.disabled = false;
    refresh();
  }

  window.addEventListener('nbd:data-refreshed', function (e) {
    var src = e && e.detail && e.detail.source;
    if (src === 'estimates') setTimeout(paint, 0);
    if (src === 'estimates' || src === 'share-recorded') soon();
  });

  window.NBDSharePanel = { refresh: refresh, paint: paint, html: html, estimateHtml: estimateHtml, forgetLinks: forgetLinks, TURN_OFF: TURN_OFF };
})();
