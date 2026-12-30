/**
 * NBD Pro — Buying-Intent Strike Alert (Phase 1)
 *
 * customerAuditEvents / estimate.viewedAt already capture the single highest-
 * intent buying signal the product has: the homeowner is looking at their
 * quote RIGHT NOW. notif-bell surfaces it passively (Wave 95, inside the bell
 * dropdown). This escalates it into a can't-miss strike card with a one-tap
 * CALL — "Sarah is viewing your $18k estimate, call while it's hot" — reusing
 * the same window._estimates / window._leads caches and the same
 * nbd:data-refreshed / focus refresh triggers the bell listens to. It does NOT
 * touch the load-bearing single-owner notif-bell.
 *
 * Phase 1 = client-side, driven by the existing refresh cadence (not a true
 * server push — that's Phase 2's customerAuditEvents trigger). One card per
 * customer (every estimate / portal / notification match for a lead is
 * coalesced, and the name and phone the alert docs lack come from the lead the
 * rep already has loaded), at most 1 card on a phone and 2 on a wide screen
 * (the rest wait their turn, and wait out any open modal or the command
 * palette: both sit above the card), and a customer is struck once per
 * 30-minute cooldown. The memory is localStorage `nbd_bis_v2` plus an
 * in-memory copy for when storage throws, so a refresh, refocus, reload or cold
 * start doesn't re-nag.
 *
 * detectFreshViews() is a pure function (dual browser/node export) so the
 * signal logic is unit-tested; the DOM/card layer only renders what it returns.
 */
(function (root) {
  'use strict';

  var FRESH_WINDOW_MS = 6 * 60 * 60 * 1000; // mirror notif-bell Wave 95

  function toMs(v) {
    if (v == null) return NaN;
    if (typeof v === 'object' && typeof v.toDate === 'function') { try { return v.toDate().getTime(); } catch (_) { return NaN; } }
    if (typeof v === 'object' && typeof v.seconds === 'number') return v.seconds * 1000;
    var t = Date.parse(v);
    return Number.isFinite(t) ? t : NaN;
  }
  function leadName(lead) {
    var n = ((lead.firstName || '') + ' ' + (lead.lastName || '')).trim();
    return n || lead.address || 'Customer';
  }

  /**
   * Pure: which estimates are being viewed RIGHT NOW and deserve a strike.
   * Same predicate as notif-bell Wave 95 — fresh view (≤ window), not yet
   * responded, parent lead not terminal — returned newest-first.
   *
   * Also strikes on a fresh lead.lastPortalOpenAt (2026-09-16, extends the
   * 2026-09-16 view-tracking fix here too — estimate.viewedAt only fires
   * from the standalone estimate-view.html link, never from the homeowner
   * opening the main portal). Skips a lead already matched by an estimate
   * view above — one strike per lead per fresh window — and uses a
   * synthetic `'portal:' + leadId` estId (mirrors pickFreshViewNotifs'
   * `'lead:' + leadId` fallback below) so scan() can tell a portal open from
   * a real estimate view when there is no estimate id to key on.
   */
  function detectFreshViews(estimates, leads, nowMs, windowMs) {
    windowMs = windowMs > 0 ? windowMs : FRESH_WINDOW_MS;
    var byId = new Map();
    (Array.isArray(leads) ? leads : []).forEach(function (l) { if (l && l.id) byId.set(l.id, l); });
    var ests = Array.isArray(estimates) ? estimates : [];
    var out = [];
    var matchedLeadIds = new Set();
    ests.forEach(function (est) {
      if (!est || est.respondedAt) return;
      var v = toMs(est.viewedAt);
      if (!Number.isFinite(v)) return;
      var age = nowMs - v;
      if (age <= 0 || age > windowMs) return;
      var lead = byId.get(est.leadId);
      if (!lead || lead.deleted) return;
      var stage = String(lead.stage || '').toLowerCase();
      if (stage === 'closed' || stage === 'lost' || stage === 'complete') return;
      matchedLeadIds.add(lead.id);
      out.push({
        estId: est.id,
        leadId: lead.id,
        name: leadName(lead),
        phone: String(lead.phone || ''),
        amount: Number(est.total || est.grandTotal || est.amount || 0) || 0,
        viewedAtMs: v,
        source: 'estimate',
      });
    });
    byId.forEach(function (lead) {
      if (!lead || lead.deleted || matchedLeadIds.has(lead.id)) return;
      var stage = String(lead.stage || '').toLowerCase();
      if (stage === 'closed' || stage === 'lost' || stage === 'complete') return;
      if (ests.some(function (e) { return e && e.leadId === lead.id && e.respondedAt; })) return;
      var v = toMs(lead.lastPortalOpenAt);
      if (!Number.isFinite(v)) return;
      var age = nowMs - v;
      if (age <= 0 || age > windowMs) return;
      out.push({
        estId: 'portal:' + lead.id,
        leadId: lead.id,
        name: leadName(lead),
        phone: String(lead.phone || ''),
        amount: 0,
        viewedAtMs: v,
        source: 'portal',
      });
    });
    out.sort(function (a, b) { return b.viewedAtMs - a.viewedAtMs; });
    return out;
  }

  /**
   * Pure: which entries on the live `notifications` feed are real-time
   * fresh-view strikes (idea #3 Phase 2). The onEstimateViewedStrike trigger
   * pushes a `type:'estimate_viewed'` notification onto the owner's feed the
   * moment the homeowner opens their estimate; this maps the fresh ones (≤
   * window) to the same match shape detectFreshViews returns, keyed by
   * estimateId so a notif-driven strike and a cache-driven strike for the same
   * estimate dedupe against one another. Newest-first.
   */
  function pickFreshViewNotifs(notifs, nowMs, windowMs) {
    windowMs = windowMs > 0 ? windowMs : FRESH_WINDOW_MS;
    var out = [];
    (Array.isArray(notifs) ? notifs : []).forEach(function (n) {
      if (!n || n.type !== 'estimate_viewed' || !n.leadId) return;
      var v = toMs(n.createdAt);
      if (!Number.isFinite(v)) return;
      var age = nowMs - v;
      if (age <= 0 || age > windowMs) return;
      out.push({
        estId: n.estimateId || ('lead:' + n.leadId),
        leadId: n.leadId,
        name: (n.customerName && String(n.customerName)) || 'A customer',
        phone: String(n.customerPhone || ''),
        amount: Number(n.estimateAmount || 0) || 0,
        viewedAtMs: v,
        what: openedWhat(n),
      });
    });
    out.sort(function (a, b) { return b.viewedAtMs - a.viewedAtMs; });
    return out;
  }

  // What they opened, in the alert's own terms: only a portal open says "portal" (Joe, 2026-12-30).
  function openedWhat(n) {
    var t = String(n.title || '');
    return n.source === 'deal_room' ? 'proposal' : n.source === 'remote_sign' ? 'document to sign'
      : n.source === 'secure_link' ? 'document' : /^Report/.test(t) ? 'report'
      : n.estimateId || /estimate/i.test(t) ? 'estimate' : 'portal';
  }

  var api = { detectFreshViews: detectFreshViews, pickFreshViewNotifs: pickFreshViewNotifs, FRESH_WINDOW_MS: FRESH_WINDOW_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || typeof root !== 'object') return;
  root.BuyingIntentStrike = api;

  // ── DOM layer (browser only) ─────────────────────────────────────────────
  if (typeof document === 'undefined') return;

  // One strike per CUSTOMER (lead), not per estimate: a single visit leaves an
  // estimate match per fresh viewedAt, the portal stamp, the fv_ doc and the
  // auto-id doc, and they all fold into one card. What was shown lives in
  // { leadId: [strikeAtMs, coveredViewedAtMs] }: localStorage (it outlives the
  // iOS home-screen cold start that empties sessionStorage) merged with `mem`
  // (blocked, full or throwing storage must not make cards re-fire). A lead
  // strikes again only for a view that happened after the 30 min cooldown that
  // followed its last strike (the server drops views inside that window too:
  // FRESH_VIEW_COOLDOWN_MS, functions/customer-audit.js) and is newer than the
  // view the last card covered.
  // A lead id can come from a notification (a user can plant their own): the maps keyed by one (cards, by in scan(), and the record map ld() builds) have no prototype, so "__proto__" is just a key.
  var D = document, SID = 'nbd-buying-intent-stack', KEY = 'nbd_bis_v2', COOL = 18e5, mem = {}, cards = Object.create(null), tm;

  function ld() {
    var s = Object.create(null), a, n = Date.now();
    try { a = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
    [a, mem].forEach(function (o) {
      for (var k in o) {
        var r = o[k];
        if (!r || !isFinite(r[0] + r[1])) continue;
        if (r[0] > n && r[1] <= n) r = [r[1], r[1]]; // stamped in the future (a clock that ran ahead, or was set back since): the strike came after the view it covered, not tomorrow. A view that is itself ahead (the clock was stepped back) leaves the record as written
        if (!(s[k] && s[k][0] > r[0])) s[k] = r;
      }
    });
    return s;
  }
  function rec(id, v) {
    var s = ld(), n = Date.now(), k;
    s[id] = [Math.max(n, v), v]; // never earlier than the view it covers: a clock set back while the card was up would date it a day early, and the prune below would drop it once the clock is right
    for (k in s) if (n - s[k][0] > FRESH_WINDOW_MS + COOL) delete s[k]; // can no longer suppress anything
    mem = s;
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }

  function mk(t, c, x, p, f, l) {
    var e = D.createElement(t);
    e.className = 'nbd-bis-' + c;
    if (x) e.textContent = x;
    if (f) { e.type = 'button'; e.addEventListener('click', f); }
    if (l) e.setAttribute('aria-label', l);
    if (p) p.appendChild(e);
    return e;
  }
  function money(n) { return n >= 1000 ? '$' + Math.round(n / 1000) + 'K' : '$' + Math.round(n); }

  // A name that names nobody: what the alert docs and a lead with no name fall back to.
  function gen(n) { return /^(A c|C)ustomer$/.test(n); }
  // `a` learns the name and phone it lacks from `b`. True when it learned something.
  function fill(a, b) {
    var c = 0;
    if (gen(a.name) && !gen(b.name)) { a.name = b.name; c = 1; }
    if (!a.phone && b.phone) { a.phone = b.phone; c = 1; }
    return c;
  }

  // A modal, dialog or the command palette is up (z-index 10000 and over): a card shown now would sit
  // behind it with its 45 s running down unseen, so it waits. Same two checks as shortcuts-help.js.
  function busy() {
    try {
      var p = D.getElementById('cmdPalette'), n = root.nbdModal;
      return !!(p && p.style.display == 'flex' || n && n.anyOpen());
    } catch (e) { return false; }
  }

  // Close one customer's card: record it (so every duplicate or queued match for
  // that lead stays quiet), fade it, then hand the slot to whoever is waiting.
  function close(id) {
    var r = cards[id];
    if (!r || r.x) return;
    r.x = 1;
    clearTimeout(r.t);
    rec(id, r.m.viewedAtMs);
    r.e.className += ' nbd-bis-out';
    setTimeout(function () { r.e.remove(); delete cards[id]; scan(); }, 170);
  }

  // Write (or refresh in place) what the card says, and restart its 45 s retire (unless `keep`: same view,
  // only a name or phone learned, so the clock keeps running).
  function paint(r, m, keep) {
    var n = (Date.now() - m.viewedAtMs) / 6e4 | 0;
    r.m = m;
    // A portal-open match (no specific estimate — the homeowner may be looking
    // at photos, documents, or the timeline) says "portal" rather than claiming
    // they're on the estimate specifically.
    r.a.textContent = m.name + ' is viewing your' + (m.source == 'estimate' ? (m.amount > 0 ? ' ' + money(m.amount) : '') + ' estimate' : ' ' + (m.what || 'portal'));
    // "Call now" is only true while they are on the page; older views say when.
    r.b.textContent = n < 5 ? "Call now — they're on the page" : 'Viewed ' + (n < 60 ? n + ' min' : (n / 60 | 0) + ' h') + ' ago';
    r.c.setAttribute('aria-label', 'Call ' + m.name);
    r.v.setAttribute('aria-label', 'Open ' + m.name);
    if (keep) return;
    rec(m.leadId, m.viewedAtMs);
    clearTimeout(r.t);
    r.t = setTimeout(function () { close(m.leadId); }, 45e3);
  }

  function show(m) {
    var id = m.leadId, r = cards[id] = {}, c = r.e = mk('div', 'card'), s = D.getElementById(SID), t, a;
    mk('span', 'ico', '🔥', c).setAttribute('aria-hidden', 'true');
    t = mk('div', 'txt', 0, c);
    r.a = mk('div', 't', 0, t);
    r.b = mk('div', 's', 0, t);
    a = mk('div', 'act', 0, c);
    // The Call / View labels ("Call <name>") are written by paint(), so they follow a name learned later.
    r.c = mk('button', 'call', '📞 Call', a, function () {
      var d = r.m.phone.replace(/\D/g, '');
      if (d) root.location.href = 'tel:' + d;
      else if (root.showToast) root.showToast('No phone number on this lead', 'info');
      close(id);
    });
    r.v = mk('button', 'view', 'View', a, function () {
      // openCardDetailModal is the real global (window.openCardDetail never existed).
      if (typeof root.openCardDetailModal == 'function') { try { root.openCardDetailModal(id); close(id); return; } catch (e) {} }
      root.location.href = '/pro/customer.html?id=' + encodeURIComponent(id);
    });
    mk('button', 'x', '✕', a, function () { close(id); }, 'Dismiss');
    paint(r, m);
    if (!s) {
      s = D.createElement('div');
      s.id = SID;
      s.setAttribute('role', 'status');
      s.setAttribute('aria-live', 'polite');
      D.body.appendChild(s);
    }
    s.appendChild(c);
  }

  // One pass over both feeds (the estimates cache and the live notifications):
  // fold the matches into one entry per customer, newest view first, then refresh
  // the cards that are up and strike for the customers whose turn it is.
  function scan() {
    if (D.hidden) return;
    var now = Date.now(), st = ld(), by = Object.create(null), list = [], free, wait, k;
    try { free = root.matchMedia('(max-width: 768px), (max-height: 500px)').matches ? 1 : 2; } catch (e) { free = 2; } // a phone held sideways is short, not narrow
    for (k in cards) free--; // a fading card keeps its slot until it is removed
    detectFreshViews(root._estimates, root._leads, now).concat(pickFreshViewNotifs(root._notifications, now))
      .sort(function (a, b) { return b.viewedAtMs - a.viewedAtMs; })
      .forEach(function (m) {
        var g = by[m.leadId];
        if (!g) list.push(g = by[m.leadId] = m);
        fill(g, m);
        if (!(g.amount > 0)) g.amount = m.amount;
        if (m.source ? m.source == 'estimate' : !/^\w+:/.test(m.estId)) g.source = 'estimate'; // names a real estimate
      });
    list.forEach(function (m) {
      var r = cards[m.leadId], z = st[m.leadId], l = (!m.phone || gen(m.name)) && (Array.isArray(root._leads) ? root._leads : []).find(function (x) { return x && x.id === m.leadId; });
      if (l) fill(m, { name: leadName(l), phone: String(l.phone || '') }); // the alert docs carry no name or phone: the lead does
      if (r) { if (!r.x) { if (m.viewedAtMs > r.m.viewedAtMs) paint(r, m); else if (fill(r.m, m)) paint(r, r.m, 1); } } // a newer view: same card, no second one
      else if (free > 0 && (!z || m.viewedAtMs > z[1] && m.viewedAtMs >= z[0] + COOL)) { if (busy()) wait = 1; else { free--; show(m); } }
    });
    if (wait) { clearTimeout(tm); tm = setTimeout(scan, 2e3); } // nothing closes an overlay we can hear: look again shortly
  }

  function sched() { clearTimeout(tm); tm = setTimeout(scan, 400); }
  ['nbd:data-refreshed', 'focus', 'nbd:notifs-updated'].forEach(function (e) { root.addEventListener(e, sched); });
  D.addEventListener('DOMContentLoaded', function () { setTimeout(scan, 3000); });

  api.scan = api.scanNotifs = scan; // exposed for manual/testing triggers
})(typeof window !== 'undefined' ? window : this);
