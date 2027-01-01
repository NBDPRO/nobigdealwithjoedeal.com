(function () {
  'use strict';
  // Localhost-only emulator switch (same Audit #3 rule as
  // nbd-emulator-connect.js): the rep-side pages already point their SDK at
  // the emulators when served from localhost, but the public token pages
  // hardcoded prod — leaving the homeowner surface untestable in the
  // hermetic e2e harness. Any hostname other than localhost/127.0.0.1
  // keeps prod.
  const FUNCTIONS_BASE = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)
    ? 'http://127.0.0.1:5001/nobigdeal-pro/us-central1'
    : 'https://us-central1-nobigdeal-pro.cloudfunctions.net';
  // Signed in to the CRM on this browser: say so, and the server counts no customer view (functions/viewer-kind.js).
  function viewer() {
    try { var m = /(?:^|;\s*)__session=(staff\.[\w.-]+)/.exec(document.cookie); return m ? { viewer: m[1] } : {}; } catch (_) { return {}; }
  }
  const params = new URLSearchParams(window.location.search);
  const token = (params.get('token') || '').trim();
  const estimateId = (params.get('estimateId') || params.get('id') || '').trim();
  const root = document.getElementById('evRoot');
  // A photo with no safe copy, or taken off since, answers "not found" (functions/portal-files.js):
  // leave it out of the page and the print. 'error' does not bubble, so it is caught on the way down.
  document.addEventListener && document.addEventListener('error', function (ev) {
    const img = ev.target;
    if (img && img.tagName === 'IMG' && String(img.getAttribute('src') || '').indexOf('/portal-file/') === 0) img.remove();
  }, true);

  // Customer-facing tier name (GBB audit, 2026-09-09). This page is a
  // minimal standalone homeowner viewer and does not load estimate-config.js
  // (no rep bundle), so it can't call window.NBD_ESTIMATE_CONFIG.tierLabel()
  // directly — falls back to the same canonical labels by hand.
  function tierLabel(key) {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && typeof cfg.tierLabel === 'function') return cfg.tierLabel(key);
    return ({ economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' })[key] || key;
  }
  // Every tier, cheapest first (five since 2026-10-02) — same config-or-copy
  // rule as tierLabel above.
  function tierOrder() {
    const cfg = window.NBD_ESTIMATE_CONFIG;
    if (cfg && Array.isArray(cfg.TIER_ORDER)) return cfg.TIER_ORDER.slice();
    return ['economy', 'good', 'better', 'best', 'beyond'];
  }

  function nextStepHtml(ns) {
    if (!ns || !ns.text) return '';
    const url = ns.kind === 'sign' && /^https:\/\/nobigdealwithjoedeal\.com\/(deal\/|pro\/esign\.html\?t=)[A-Za-z0-9]{10,64}$/.test(String(ns.url || '')) ? ns.url : '';
    return '<div class="ev-next" data-next="' + escHtml(ns.kind) + '"><strong>' + escHtml(ns.title) + '</strong><p>' + escHtml(ns.text) + '</p>'
      + (url ? '<a class="ev-next-btn" href="' + escHtml(url) + '">' + escHtml(ns.button || 'Review and sign') + '</a>' : '') + '</div>';
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // Whole dollars as before; cents when the amount has them. Review of #1763
  // (2026-09-25): an upgraded estimate's total carries exact upgrade tax, so
  // a whole-dollar Project Total disagreed with the proposal and invoice.
  function money(n) {
    const v = Number(n);
    if (!isFinite(v)) return '$0';
    const c = Math.round(v * 100);
    const d = (c % 100 === 0) ? 0 : 2;
    // Sign before the $ — a Rounding line can be negative ('−$0.80', not '$-0.80').
    return (c < 0 ? '−' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  // ─── "Back to your project" (phone audit, 2026-09-25) ───────────
  // The Back button used to be a bare history.back(). That only works when
  // this page was reached in the SAME tab, and it almost never is: the
  // portal's "See what's included →" opens it with target=_blank, and the
  // rep's share builders (customer-bootstrap.module.js shareEstimateViewLink,
  // job-templates-ui.js) text or email this URL straight to the homeowner,
  // who opens it in a fresh tab. Both land with history.length === 1, where
  // history.back() does nothing at all — a labelled button that silently
  // ignores the tap, measured at 412 and 360.
  //
  // So Back is now a real link to the homeowner's portal. The token in this
  // URL IS a portal token (getEstimateForView validates it against
  // portal_tokens and refuses an estimate on any other lead), so the link
  // grants nothing the homeowner does not already hold — the same argument
  // portal.js makes for the link in the other direction. Relative on
  // purpose: both pages live under /pro/, so it resolves whether this page
  // was reached as /pro/estimate-view or /pro/estimate-view.html.
  function portalHref() {
    return 'portal.html?token=' + encodeURIComponent(token);
  }
  // The one case history.back() is still right: the portal opened this page
  // in the same tab (a long-press "open here", or a future same-tab link).
  // Going back restores the portal where the homeowner left it instead of
  // stacking a second copy of it on top.
  function cameFromPortalInThisTab() {
    try {
      if (history.length < 2 || !document.referrer) return false;
      var ref = new URL(document.referrer);
      return ref.origin === location.origin && /\/pro\/portal(\.html)?$/.test(ref.pathname);
    } catch (e) { return false; }
  }
  function backLinkHtml() {
    return '<a class="ghost" data-ev-action="back" href="' + escHtml(portalHref()) + '">Back to your project</a>';
  }

  // ─── Error states (phone audit, 2026-09-25) ─────────────────────
  // The .catch used to print err.message first, so a dropped connection —
  // the everyday case on a phone — showed the browser's own TypeError text,
  // "Failed to fetch", as one small red line on a blank page with nothing
  // to tap. The server's own strings were not much better ("Invalid token").
  // Copy is now keyed on WHAT failed, mirroring portal.js _errorStateFor so
  // both homeowner pages say the same thing about the same link, and each
  // state only offers the actions that can actually help:
  //   retry — only where trying again can succeed (network, 5xx, the
  //           per-IP rate limiter);
  //   back  — only where the portal itself can still open, i.e. not for a
  //           truncated (400) or expired (410) token, which the portal
  //           would refuse with the same message.
  // Deliberately no brand header here: company identity arrives with the
  // estimate payload, and a tenant's homeowner must never see NBD's.
  function errorStateFor(status, code) {
    // A link past its open cap (portal-authz.js: 429 too_many_opens) never
    // clears on its own, unlike the per-IP limiter's 429 (2026-11-14).
    if (code === 'too_many_opens') {
      return { title: 'This link has reached its limit', retry: false, back: false,
        body: 'Ask your rep for a fresh link — it only takes them a second.' };
    }
    switch (status) {
      case 400:
        return { title: 'This link looks incomplete', retry: false, back: false,
          body: 'Links sometimes get cut short in a text message. Ask your rep to send it again.' };
      case 403:
      case 404:
        return { title: 'We can’t find this estimate', retry: false, back: true,
          body: 'It may have been replaced by a newer one. Your project page always has the latest.' };
      case 410:
        return { title: 'This link has expired', retry: false, back: false,
          body: 'Ask your rep for a new one — they can send a fresh link right away.' };
      case 429:
        return { title: 'Too many requests right now', retry: true, back: true,
          body: 'Give it a minute and try again. If it keeps happening, ask your rep for a fresh link.' };
      case 0:
        return { title: 'Couldn’t load your estimate', retry: true, back: true,
          body: 'Check your connection and try again. If it keeps happening, contact your rep.' };
      default:
        return { title: 'Couldn’t load your estimate', retry: true, back: true,
          body: 'Something went wrong on our end. Try again in a moment — if it keeps happening, contact your rep.' };
    }
  }
  function showError(state) {
    var actions = '';
    if (state.retry) actions += '<button type="button" data-ev-action="retry">Try again</button>';
    if (state.back && token) actions += backLinkHtml();
    root.innerHTML = '<div class="ev-error" role="alert">'
      + '<h1 class="ev-error-title">' + escHtml(state.title) + '</h1>'
      + '<p class="ev-error-body">' + escHtml(state.body) + '</p>'
      + (actions ? '<div class="ev-cta-row">' + actions + '</div>' : '')
      + '</div>';
  }

  // One delegate for every state this page renders (the estimate, and the
  // error card's Try again / Back). Was bound inside renderEstimate, so the
  // error state had no handler at all — and a retry that re-rendered would
  // have bound a second one.
  // Wave 28: button delegates (replaces inline onclick="window.print()" etc.)
  root.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-ev-action]');
    if (!t) return;
    var act = t.getAttribute('data-ev-action');
    if (act === 'print') { window.print(); }
    else if (act === 'retry') { load(); }
    else if (act === 'back' && cameFromPortalInThisTab()) {
      // Otherwise the anchor's own href navigates to the portal.
      ev.preventDefault();
      history.back();
    }
  });

  if (!token || !estimateId) {
    showError({ title: 'This link looks incomplete', retry: false, back: true,
      body: 'It’s missing some information. Please ask your rep to send it again.' });
    return;
  }

  // A load that never answers (Grok QA 2026-12-20: "Loading your estimate…"
  // sat 4-8 s, with no way out if it hung) gives up after 10 s with Try again.
  // While it loads, grey placeholder bars in the estimate's shape (header,
  // customer, three lines, the total) instead of one line of text.
  var LOAD_TIMEOUT_MS = 10000;
  function load() {
    root.innerHTML = '<div class="ev-loading" aria-busy="true" role="status">'
      + '<span class="ev-sr">Loading your estimate…</span>'
      + '<div class="ev-skel ev-skel-title"></div><div class="ev-skel ev-skel-meta"></div>'
      + '<div class="ev-skel ev-skel-line"></div><div class="ev-skel ev-skel-line"></div><div class="ev-skel ev-skel-line"></div>'
      + '<div class="ev-skel ev-skel-total"></div></div>';
    var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, LOAD_TIMEOUT_MS) : null;
    var done = function () { if (timer) clearTimeout(timer); };
    fetch(FUNCTIONS_BASE + '/getEstimateForView', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ token: token, estimateId: estimateId }, viewer())),
      signal: ctl ? ctl.signal : undefined,
    })
      .then(function (res) { done(); return res; }, function (e) { done(); throw e; })
      .then(function (res) {
        if (!res.ok) {
          // Best-effort read of the machine-readable code (as portal.js does);
          // a missing or non-JSON body falls back to the status alone.
          return res.clone().json().then(function (b) { return (b && b.code) || null; }, function () { return null; })
            .then(function (code) { showError(errorStateFor(res.status, code)); });
        }
        return res.json().then(function (data) {
          renderEstimate(data.estimate || {}, data.company || null);
        });
      })
      // Only a request that never got a response lands here (offline, DNS,
      // CORS, a body that is not JSON) — never a server-chosen message.
      .catch(function () { showError(errorStateFor(0)); });
  }
  load();

  function renderEstimate(est, company) {
    // Full white-label (2026-07-19): tenant estimates rendered under NBD's
    // identity. company comes from getEstimateForView (server-guarded:
    // tenant-set https logo / hex colors only; null-ish name for NBD).
    // 2026-11-08 (ED-F11): portal.js's blank-name rule — a blank name is NBD
    // only when the server did not send isNbd:false (decided by tenant key).
    var _coNamed = !!(company && company.name);
    var _coNotNbd = !_coNamed && !!company && company.isNbd === false;
    var coName = _coNamed ? company.name : (_coNotNbd ? '' : 'No Big Deal Home Solutions');
    var isNbd = _coNotNbd ? false : (!_coNamed || company.name === 'No Big Deal Home Solutions');
    // The page ships a neutral "Your Estimate" title — it used to say
    // "— No Big Deal" until this ran, so another contractor's homeowner saw
    // NBD's name while the estimate loaded. Set it for every company here.
    document.title = coName ? 'Your Estimate — ' + coName : 'Your Estimate';
    if (!isNbd) {
      try {
        if (company.colors && company.colors.accent) {
          // Certification: body carries .nbd-brand, whose token block SHADOWS
          // an html-only override — set on BOTH roots, override the derived
          // ramp, and pick a readable foreground for accent fills (a light
          // tenant accent would render white-on-light otherwise).
          // 2026-12-22: portal.js's rule (WCAG AA, 4.5:1) in place of a rough
          // light/dark cut-off, so both pages show a company the same buttons.
          var toRgb = function (h) {
            h = h.replace('#', '');
            if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
            return [0, 2, 4].map(function (i) { return parseInt(h.slice(i, i + 2), 16); });
          };
          var toHex = function (rgb) { return '#' + rgb.map(function (v) { return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'); }).join(''); };
          var lum = function (rgb) {
            var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
            return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
          };
          var ratio = function (a, b) { a = lum(toRgb(a)); b = lum(toRgb(b)); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };
          var darken = function (hex, step, ok) {
            var c = toRgb(hex);
            for (var i = 0; i < 60 && !ok(hex); i++) { c = c.map(function (v) { return v * step; }); hex = toHex(c); }
            return hex;
          };
          var acc = darken(company.colors.accent, 0.9, function (h) { return ratio(h, '#ffffff') >= 4.5 || ratio(h, '#12223D') >= 4.5; });
          var fg = ratio(acc, '#ffffff') >= ratio(acc, '#12223D') ? '#ffffff' : '#12223D';
          // The accent as type on the page's cream and white: darker until it reads.
          var asText = function (k) {
            return darken(toHex(toRgb(acc).map(function (v) { return v * k; })), 0.95, function (h) { return ratio(h, '#f0ede7') >= 4.5; });
          };
          var applyAccent = function (st) {
            st.setProperty('--nbd-orange', acc);
            st.setProperty('--nbd-orange-cta', acc);
            st.setProperty('--nbd-orange-cta-deep', 'color-mix(in srgb, ' + acc + ' 85%, ' + (fg === '#ffffff' ? '#000' : '#fff') + ')');
            st.setProperty('--nbd-orange-text', asText(1));
            st.setProperty('--nbd-orange-deep', asText(0.78));
            st.setProperty('--nbd-orange-medium', 'color-mix(in srgb, ' + acc + ' 88%, #000)');
            st.setProperty('--nbd-orange-ink', asText(0.6));
            st.setProperty('--nbd-orange-soft', 'color-mix(in srgb, ' + acc + ' 12%, transparent)');
            st.setProperty('--nbd-orange-glow', 'color-mix(in srgb, ' + acc + ' 30%, transparent)');
            st.setProperty('--nbd-ink-on-orange', fg);
          };
          applyAccent(document.documentElement.style);
          if (document.body) applyAccent(document.body.style);
        }
      } catch (e) { /* chrome is best-effort */ }
    }

    const total = est.grandTotal || est.total || 0;
    // No total on file, or signed with no signed price: say so in the portal
    // card's own words, never "$0" (2026-12-22).
    const noTotal = est.pricePending ? 'Your rep is confirming the signed price.'
      : (est.grandTotal == null && est.total == null) ? 'Your rep is still putting the numbers together.' : '';
    const lines = Array.isArray(est.lines) ? est.lines : [];
    const tiers = est.tiers || null;
    // Two whole options (js/two-option-page.js): the box it fills. Unpicked, there is no scope and no total to print here.
    const two = est.twoOptions || null, choosing = !!(two && two.open);

    let html = '';
    html += '<div class="ev-header">';
    html +=   '<div>';
    if (isNbd) {
      html +=   '<div class="ev-brand"><span>NBD</span> · No Big Deal</div>';
      html +=   '<div class="ev-badge">Roofing &amp; Restoration</div>';
    } else if (company && company.logoUrl) {
      html +=   '<img class="ev-brand-logo" src="' + escHtml(company.logoUrl) + '" alt="' + escHtml(coName) + '" style="max-height:44px;max-width:min(220px,100%);display:block;">';
    } else if (coName) {
      html +=   '<div class="ev-brand">' + escHtml(coName) + '</div>';
    }
    html +=   '</div>';
    html +=   '<div>';
    html +=     '<h1 class="ev-doc-title">Estimate</h1>';
    // The day it was issued (the server already sends createdAt), so the
    // homeowner can tell which estimate this is.
    var _issued = '';
    // And the day it stops being good, in the same words and from the same date
    // as the footer and the proposal (Lincoln, J-049 X2): the estimate's saved
    // validThrough (YYYY-MM-DD, a real calendar day) first, else 30 days from the
    // estimate's created day read as a local calendar day.
    var _validTo = '';
    var _dOpts = { month: 'long', day: 'numeric', year: 'numeric' };
    try { if (est.createdAt) { var _d = new Date(est.createdAt); if (!isNaN(_d.getTime())) _issued = 'Issued ' + _d.toLocaleDateString('en-US', _dOpts); } } catch (_) { _issued = ''; }
    try {
      var _vm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(est.validThrough || ''));
      var _vt = null;
      if (_vm) { var _vy = +_vm[1], _vmo = +_vm[2] - 1, _vd = +_vm[3], _vx = new Date(Date.UTC(_vy, _vmo, _vd)); if (_vx.getUTCFullYear() === _vy && _vx.getUTCMonth() === _vmo && _vx.getUTCDate() === _vd) _vt = _vx.getTime(); }
      if (_vt == null && est.createdAt) { var _c = new Date(est.createdAt); if (!isNaN(_c.getTime())) _vt = Date.UTC(_c.getFullYear(), _c.getMonth(), _c.getDate() + 30); }
      if (_vt != null) _validTo = 'Valid through ' + new Date(_vt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    } catch (_) { _validTo = ''; }
    html +=     '<div class="ev-doc-meta">' + escHtml([est.number || '', _issued, _validTo].filter(Boolean).join(' · ')) + '</div>';
    html +=   '</div>';
    html += '</div>';

    if (est.owner || est.addr) {
      html += '<dl class="ev-customer">';
      if (est.owner) html += '<dt>Prepared for</dt><dd>' + escHtml(est.owner) + '</dd>';
      if (est.addr)  html += '<dt>Property</dt><dd>' + escHtml(est.addr) + '</dd>';
      html += '</dl>';
    }
    // A Quick Quote prints its PDF's own note, add-ons and terms (est.quote).
    const quote = est.quote || null;
    const paras = function (t) {
      return String(t || '').split(/\n{2,}/).filter(Boolean).map(function (p) { return '<p class="ev-pay-terms">' + escHtml(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
    };
    if (quote && quote.intro) html += paras(quote.intro);
    if (est.coverNote) html += paras(est.coverNote);   // the approved cover note (2026-12-29)

    if (two) html += '<div id="evTwo"><p class="ev-pay-terms">Your options did not load. Reload the page, or call us.</p></div>';

    // Tier comparison cards if the estimate carries a tiers object
    // Five tiers (2026-10-02): every tier in TIER_ORDER the estimate carries.
    // 2026-12-16 (Joe): in the company's proposal order — the server sends
    // est.tierOrder (getEstimateForView, the packages to show, in order);
    // without it the cards print cheapest first as before.
    const sentOrder = Array.isArray(est.tierOrder)
      ? est.tierOrder.filter(function (k) { return tierOrder().indexOf(k) !== -1 && tiers && tiers[k]; }) : [];
    const shownOrder = sentOrder.length ? sentOrder : tierOrder();
    if (tiers && shownOrder.some(function (k) { return tiers[k]; })) {
      html += '<h2 class="ev-section-title">Your packages</h2>';
      shownOrder.forEach(function (k) {
        const t = tiers[k];
        if (!t) return;
        const featured = (k === est.tier);
        const tName = tierLabel(k);
        html += '<div class="ev-tier-card' + (featured ? ' featured' : '') + '">';
        html +=   '<div class="ev-tier-name">' + escHtml(tName) + '</div>';
        html +=   '<div class="ev-tier-total">' + money(t.grandTotal || t.total || 0) + '</div>';
        html += '</div>';
      });
      if (est.roofMinNote) html += '<p class="ev-pay-terms">' + escHtml(est.roofMinNote) + '</p>';
      // What the packages cover (2026-12-22): names only. The page opened from
      // "See what's included" and listed nothing but prices.
      const names = Array.isArray(est.included) && est.included.length ? est.included
        : lines.map(function (l) { return l && (l.name || l.description); });
      const inc = names.filter(Boolean);
      if (inc.length) {
        html += '<h2 class="ev-section-title">What&#39;s included</h2><ul class="ev-line-list">';
        inc.forEach(function (n) { html += '<li class="ev-line"><span class="ev-line-name">' + escHtml(n) + '</span></li>'; });
        html += '</ul>';
      }
    } else if (!choosing) {
      // Single-tier line-item view
      html += '<h2 class="ev-section-title">Scope of work</h2>';
      if (lines.length) {
        html += '<ul class="ev-line-list">';
        lines.forEach(function (l) {
          // est.linesPicked: the rep chose what shows (estimate-line-view.js). A number left out prints nothing,
          // never $0; a kind is a section's name or total, the subtotal, tax or rounding.
          if (est.linesPicked) {
            html += '<li class="ev-line' + (l.kind ? ' ev-line-sum' : '') + '"><span class="ev-line-name">' + escHtml(l.name || 'Line item') + '</span>';
            const q = [l.quantity, l.unitPrice ? 'at ' + l.unitPrice : ''].filter(Boolean).join(' ');
            if (q) html += '<span class="ev-line-qty">' + escHtml(q) + '</span>';
            if (l.lineTotal != null) html += '<span class="ev-line-amt">' + money(l.lineTotal) + '</span>';
            html += '</li>';
            return;
          }
          html += '<li class="ev-line">';
          html +=   '<span class="ev-line-name">' + escHtml(l.name || l.description || l.code || 'Line item') + '</span>';
          if (l.quantity != null) {
            html += '<span class="ev-line-qty">' + escHtml(String(l.quantity)) + ' ' + escHtml(l.unit || '') + '</span>';
          }
          html +=   '<span class="ev-line-amt">' + (est.pricePending ? '' : money(l.lineTotal || l.amount || 0)) + '</span>';
          html += '</li>';
        });
        html += '</ul>';
      } else {
        html += '<p style="color:var(--nbd-ink-muted);font-style:italic;">Detailed line items will be reviewed in person.</p>';
      }
    }

    // Add-ons accepted online with a per-square package (2026-12-29): the
    // package, each add-on and their tax, adding up to the total below.
    if (Array.isArray(est.priceLines) && est.priceLines.length && !est.pricePending) {
      html += '<h2 class="ev-section-title">Your price</h2>';
      html += '<p class="ev-pay-terms">The package prices above include the upgrades listed here, and the breakdown below shows the package, each upgrade, and the sales tax on the upgrades.</p><ul class="ev-line-list">';
      est.priceLines.forEach(function (l) {
        html += '<li class="ev-line"><span class="ev-line-name">' + escHtml(l.name || 'Line item') + '</span>'
          + (l.quantity ? '<span class="ev-line-qty">' + escHtml(String(l.quantity)) + '</span>' : '')
          + '<span class="ev-line-amt">' + money(l.lineTotal || 0) + '</span></li>';
      });
      html += '</ul>';
    }

    // Photo embeds (2026-07): the rep-selected job photos ride the shared
    // view — "here's YOUR roof" right above the number. URL-only entries
    // from the server whitelist; print-safe grid.
    if (Array.isArray(est.photos) && est.photos.length) {
      html += '<h2 class="ev-section-title">Your Property</h2>';
      html += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;margin:10px 0 4px;">';
      est.photos.forEach(function (p) {
        if (!p || !p.url) return;
        html += '<img src="' + escHtml(p.url) + '" alt="Job site photo" loading="lazy" '
          + 'style="width:100%;border-radius:8px;display:block;break-inside:avoid;page-break-inside:avoid;'
          + '-webkit-print-color-adjust:exact;print-color-adjust:exact;">';
      });
      html += '</div>';
    }

    if (!choosing) {
    html += '<div class="ev-grand">';
    html +=   '<span class="ev-grand-lbl">Project Total</span>';
    html +=   noTotal ? '<span class="ev-grand-note">' + noTotal + '</span>' : '<span class="ev-grand-val">' + money(total) + '</span>';
    html += '</div>';
    }

    // The estimate builder's options and add-ons (2026-12-31), in the words the
    // PDF and the printed estimate already use (customer-estimate-pdf.js).
    const listRow = function (o) {
      return '<li class="ev-line"><span class="ev-line-name">' + escHtml(o.name) + '</span><span class="ev-line-amt">' + money(o.lineTotal) + '</span></li>';
    };
    const picked = (est.quoteOptions || []).filter(function (o) { return o.picked; })[0];
    if (picked) {
      html += '<h2 class="ev-section-title">Your Options</h2><ul class="ev-line-list">' + est.quoteOptions.map(function (o) {
        return listRow({ name: 'Option ' + o.n + ': ' + o.name + (o.picked ? ' (in this estimate)' : ''), lineTotal: o.total });
      }).join('') + '</ul>';
      html += '<p class="ev-pay-terms">' + escHtml('This estimate is priced with Option ' + picked.n + '. If you want another option, tell us before you sign and we will send an updated estimate.') + '</p>';
    }
    if ((est.addOns || []).length) {
      html += '<h2 class="ev-section-title">Optional add-on' + (est.addOns.filter(function (o) { return !o.tax; }).length > 1 ? 's' : '') + '</h2>';
      html += '<p class="ev-pay-terms">Not included in the total above.</p><ul class="ev-line-list">' + est.addOns.map(listRow).join('') + '</ul>';
    }

    if (quote) {
      const many = quote.optionCount > 1 ? 's' : '';
      if (quote.optionCount > 0) {
        html += '<h2 class="ev-section-title">Optional add-on' + many + '</h2>';
        html += '<p class="ev-pay-terms">Not included in the total above.</p><ul class="ev-line-list">';
        (quote.options || []).concat([{ name: 'Total with option' + many, lineTotal: quote.totalWithOption }]).forEach(function (o) {
          html += '<li class="ev-line"><span class="ev-line-name">' + escHtml(o.name) + '</span><span class="ev-line-amt">' + money(o.lineTotal) + '</span></li>';
        });
        html += '</ul>';
      }
      if (quote.terms) html += '<h2 class="ev-section-title">Payment terms</h2>' + paras(quote.terms) + paras(quote.cardFeeNote);
    }

    // Payment terms (2026-09-25): the deposit rule's plan as the rep's builder
    // stamped it (docs/pro/js/deposit-rule.js), validated server-side by
    // functions/deposit-plan-view.js — the same stages and sentence the quote,
    // contract and invoice print. Older estimates carry none: nothing prints.
    var dp = est.depositPlan;
    if (dp && dp.summary) {
      html += '<h2 class="ev-section-title">Payment terms</h2>';
      if (Array.isArray(dp.rows) && dp.rows.length) {
        html += '<ul class="ev-line-list ev-pay-list">';
        dp.rows.forEach(function (r) {
          html += '<li class="ev-line">';
          html +=   '<span class="ev-line-name">' + escHtml(r.label || '') + '</span>';
          html +=   '<span class="ev-line-qty">' + escHtml(r.due || '') + '</span>';
          html +=   '<span class="ev-line-amt">' + (r.amountCents != null ? money(r.amountCents / 100) : escHtml(r.amountText || '')) + '</span>';
          html += '</li>';
        });
        html += '</ul>';
      }
      html += '<p class="ev-pay-terms">' + escHtml(dp.summary) + '</p>';
    }

    // What to do with it, in the server's words (functions/estimate-next-step.js): sign, wait, ask for a new one.
    if (!two) html += nextStepHtml(est.nextStep);   // the two-option box says its own
    html += '<div class="ev-cta-row">';
    html +=   '<button type="button" class="ghost" data-ev-action="print">Print / Save PDF</button>';
    html +=   backLinkHtml();
    html += '</div>';

    // CRM-046 follow-up (2026-12-14): the estimate's saved valid-through date
    // (YYYY-MM-DD, getEstimateForView). Lincoln's third look: without one, 30
    // days from the estimate's own created day (its createdAt read as a local
    // calendar day, the day doc-preflight.js gives the proposal), so the two
    // print the same date; with neither, a line with no date in it.
    // Lincoln's gate (2026-12-14): a saved date must be a real calendar day,
    // as the proposal checks (2027-02-30 is not one); a bare YYYY-MM-DD
    // createdAt is taken as written, never shifted a day by a UTC parse.
    var vt = String(est.validThrough || '');
    var ymdUtc = function (s, plusDays) {
      var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (!m) return null;
      var y = +m[1], mo = +m[2] - 1, d = +m[3], t = Date.UTC(y, mo, d), x = new Date(t);
      return (x.getUTCFullYear() === y && x.getUTCMonth() === mo && x.getUTCDate() === d) ? t + plusDays * 86400000 : null;
    };
    var vtUtc = ymdUtc(vt, 0);
    if (vtUtc == null && est.createdAt) {
      var made = String(est.createdAt);
      if (/^\d{4}-\d{2}-\d{2}$/.test(made)) vtUtc = ymdUtc(made, 30);
      else {
        made = new Date(est.createdAt);
        if (!isNaN(made.getTime())) vtUtc = Date.UTC(made.getFullYear(), made.getMonth(), made.getDate() + 30);
      }
    }
    var vtLabel = (vtUtc == null || isNaN(vtUtc)) ? '' : new Date(vtUtc)
      .toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    html += '<div class="ev-foot">';
    html +=   (vtLabel && vtLabel !== 'Invalid Date')
      ? 'This estimate is valid through ' + escHtml(vtLabel) + '. '
      : 'This estimate is valid for 30 days from the date issued. ';
    html +=   'Questions? Reply to your rep&#39;s message or call them directly.';
    // How to reach the company (Grok QA 2026-12-20, 4D): the server sends the
    // tenant's own phone / email, NBD's only on NBD's estimates.
    var _ph = company && company.phone ? String(company.phone) : '';
    var _em = company && company.email ? String(company.email) : '';
    if (_ph || _em) {
      html += '<span class="ev-foot-contact">' + (coName ? escHtml(coName) : '')
        + (_ph ? (coName ? ' · ' : '') + '<a href="tel:' + escHtml(_ph.replace(/[^\d+]/g, '')) + '">' + escHtml(_ph) + '</a>' : '')
        + (_em ? (coName || _ph ? ' · ' : '') + '<a href="mailto:' + escHtml(_em) + '">' + escHtml(_em) + '</a>' : '')
        + '</span>';
    }
    html += '</div>';

    root.innerHTML = html;
    var _two = document.getElementById('evTwo');
    if (two && _two && window.NBDTwoOptionPage) {
      window.NBDTwoOptionPage.mount({ box: _two, two: two, phone: company && company.phone, url: FUNCTIONS_BASE + '/sendPortalMessage',
        token: token, estimateId: estimateId, viewer: viewer(), reload: load });
    }
    if (window.NBDViewBeacon) window.NBDViewBeacon.page('estimate', token, estimateId); // time on screen (J-129)

    // "Ask a question" / "Request a change" (2026-12-22, js/quote-question.js),
    // above Print and Back. The same thread as the project page's messages.
    var _qq = window.NBDQuoteQuestion;
    var _cta = root.querySelector('.ev-cta-row');
    if (_qq && _cta) {
      _cta.parentNode.insertBefore(_qq.build({
        url: FUNCTIONS_BASE + '/sendPortalMessage', link: { token: token, estimateId: estimateId },
        note: 'This does not change your estimate.', className: 'ev-ask', rowClass: 'ev-cta-row', ghostClass: 'ghost',
      }), _cta);
    }

    // ev-brand-logo error → hide (CSP-blocked/404 tenant logos must not
    // paint the broken-image icon). Property listener, not inline attr (CSP).
    var _bl = root.querySelector('.ev-brand-logo');
    if (_bl) _bl.addEventListener('error', function () { _bl.style.display = 'none'; });
  }
})();
