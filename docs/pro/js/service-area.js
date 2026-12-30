/**
 * service-area.js: "about 45 miles away" on a lead that came in online from outside the company's
 * service area, and the settings for it (flag serviceAreaAndWindows, off unless it is switched on;
 * 2026-12-29).
 *
 *   Setting   companyProfile.serviceArea { address, lat, lng, radiusMiles }: the company's own address
 *             and how far it goes. Settings > Company Profile, owner or admin. Nothing set = no badge.
 *             companyProfile.maxAppointmentsPerDay sits beside it (arrival-window.js reads it).
 *   Badge     on the board card and the customer page. Straight-line miles, so it says "about". It only
 *             informs: it never hides, sorts, blocks or answers a lead.
 *   Where a lead is   its stored lat/lng (the website's estimate form saves them). For a new online lead
 *             without them the dashboard asks the CRM's own free address lookup (property-intel.js
 *             geocode, the one the map uses), a few per visit, and saves nothing.
 *
 * Loaded only with the flag on: dark-features.js on the dashboard, customer-tasks-ui.js on the customer
 * page. The top half is pure: tests/service-area-and-windows-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'serviceAreaAndWindows';
  var LOOKUPS_MAX = 10, LOOKUP_DAYS = 30;

  function coord(lat, lng) {
    if (lat === null || lng === null || lat === '' || lng === '' || lat === undefined || lng === undefined) return null;
    var a = Number(lat), b = Number(lng);
    return isFinite(a) && isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0) ? { lat: a, lng: b } : null;
  }
  /** Straight-line miles between two points. */
  function miles(p, q) {
    var r = Math.PI / 180, dLat = (q.lat - p.lat) * r, dLng = (q.lng - p.lng) * r;
    var h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(p.lat * r) * Math.cos(q.lat * r) * Math.pow(Math.sin(dLng / 2), 2);
    return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  /** The saved service area, or null when it is not fully set. */
  function areaOf(profile) {
    var s = profile && profile.serviceArea, at = s && coord(s.lat, s.lng), r = Number(s && s.radiusMiles);
    return at && r >= 1 && r <= 500 ? { lat: at.lat, lng: at.lng, radiusMiles: r } : null;
  }
  /** A lead that came in by itself: a website form or an online lead service. */
  function isOnline(l) { return !!l && (!!l.publicLeadId || /^website\b/i.test(String(l.source || ''))); }
  /** Whole miles for a point outside the area, else 0. */
  function outsideMiles(area, at) {
    if (!area || !at) return 0;
    var d = miles(area, at);
    return d > area.radiusMiles ? Math.max(1, Math.round(d)) : 0;
  }
  function badgeText(n) { return 'about ' + n + (n === 1 ? ' mile' : ' miles') + ' away'; }
  function whole(v, lo, hi) { var n = Number(v); return String(v).trim() !== '' && Math.floor(n) === n && n >= lo && n <= hi ? n : null; }

  var pure = { FLAG: FLAG, coord: coord, miles: miles, areaOf: areaOf, isOnline: isOnline, outsideMiles: outsideMiles, badgeText: badgeText, whole: whole };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document || root.NBDServiceArea) return;

  var w = root, doc = root.document;
  function on() { return !!(w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG)); }
  function profile() { return w._companyProfile || {}; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function toast(m, k) { if (typeof w.showToast === 'function') w.showToast(m, k); }

  // ── where a lead is ───────────────────────────────────────────────────
  var found = {}, queue = [], running = false, asked = 0;
  function createdMs(l) { var t = l.createdAt; return !t ? 0 : typeof t === 'number' ? t : typeof t.toMillis === 'function' ? t.toMillis() : t.seconds ? t.seconds * 1000 : Date.parse(t) || 0; }
  function keyOf(l) { return l.id + '|' + l.address; }
  function place(l) {
    var at = coord(l.lat, l.lng);
    if (at) return at;
    var k = keyOf(l);
    if (k in found) return found[k];
    if (typeof w.geocode !== 'function' || asked >= LOOKUPS_MAX || String(l.address || '').trim().length < 8 || Date.now() - createdMs(l) > LOOKUP_DAYS * 86400000) return null;
    found[k] = null; asked++;
    queue.push({ k: k, address: String(l.address) });
    if (!running) { running = true; setTimeout(next, 1500); }
    return null;
  }
  // One at a time, over a second apart: the free lookup's own rule.
  async function next() {
    var job = queue.shift();
    if (!job) {
      running = false;
      if (typeof w.renderLeads === 'function' && Array.isArray(w._leads)) w.renderLeads(w._leads, w._filteredLeads);
      return;
    }
    try { var g = await w.geocode(job.address, { quiet: true }); found[job.k] = g ? coord(g.lat, g.lon) : null; } catch (_) { /* no answer: no badge */ }
    setTimeout(next, 1200);
  }

  /** The badge for a lead, or ''. */
  function badge(l) {
    if (!on() || !l || !l.id || !isOnline(l)) return '';
    var area = areaOf(profile());
    var n = area ? outsideMiles(area, place(l)) : 0;
    return n ? '<span class="kc-tag sa-far" title="Outside your ' + area.radiusMiles + '-mile service area, in a straight line from your address">📍 ' + badgeText(n) + '</span>' : '';
  }

  // ── customer page ─────────────────────────────────────────────────────
  function customerPage() {
    var stage = doc.getElementById('customerStage'), old = doc.getElementById('saChip');
    if (!stage) return;
    if (old) old.remove();
    var l = w._leadDoc, h = l && w._customerId ? badge(Object.assign({}, l, { id: w._customerId })) : '';
    if (!h) return;
    var s = doc.createElement('span');
    s.id = 'saChip'; s.innerHTML = h;
    stage.insertAdjacentElement('afterend', s);
  }

  // ── settings (under the letterhead panel, like Time zone) ─────────────
  function canEdit() {
    var c = w._userClaims || {}, uid = (w._user && w._user.uid) || '', r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r) return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }
  var panel = null;
  function render() {
    var a = doc.getElementById('cp_businessLicense'), host = a && a.closest ? a.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    if (!on()) { if (panel) panel.hidden = true; return; }
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      host.parentNode.insertBefore(panel, host.nextElementSibling || null);
      panel.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('[data-sa-save]')) save(); });
    }
    panel.hidden = false;
    var p = profile(), s = p.serviceArea || {}, dis = canEdit() ? '' : ' disabled';
    var home = s.address || ((p.brand || {}).contact || {}).address || '';
    panel.innerHTML = '<div class="panel-hdr"><div><div class="panel-label">Marks an online lead that is farther away than you go, and warns when a day is full. Neither one stops anything.</div>' +
      '<div class="panel-title">Service area and daily limit</div></div></div><div class="panel-body">' +
      '<div class="sf"><label for="sa_address">Measure from this address</label><input type="text" id="sa_address" maxlength="200" value="' + esc(home) + '"' + dis + '></div>' +
      '<div class="sf"><label for="sa_radius">How far you go, in miles (blank for no limit)</label><input type="number" id="sa_radius" min="1" max="500" step="1" value="' + esc(s.radiusMiles || '') + '"' + dis + '></div>' +
      '<div class="sf"><label for="sa_daily">Appointments a day before a warning (blank for none)</label><input type="number" id="sa_daily" min="1" max="50" step="1" value="' + esc(p.maxAppointmentsPerDay || '') + '"' + dis + '></div>' +
      (canEdit() ? '<button type="button" class="btn btn-ghost sa-save" data-sa-save>Save service area</button>' : '<p class="sa-note">Only the owner or an admin can change this.</p>') + '</div>';
  }
  async function save() {
    if (!canEdit()) return;
    var val = function (id) { return String((doc.getElementById(id) || {}).value || '').trim(); };
    var address = val('sa_address'), rTyped = val('sa_radius'), dTyped = val('sa_daily');
    var radius = rTyped ? whole(rTyped, 1, 500) : null, daily = dTyped ? whole(dTyped, 1, 50) : null;
    if (rTyped && !radius) { toast('Miles must be a whole number from 1 to 500', 'error'); return; }
    if (dTyped && !daily) { toast('Appointments a day must be a whole number from 1 to 50', 'error'); return; }
    if (typeof w._saveCompanyProfile !== 'function') { toast('Not saved: the company profile is still loading', 'error'); return; }
    var old = profile().serviceArea || {}, at = address && address === old.address ? coord(old.lat, old.lng) : null;
    if (radius && !at) {
      if (!address) { toast('Type the address to measure from', 'error'); return; }
      var g = typeof w.geocode === 'function' ? await w.geocode(address, { quiet: true }) : null;
      at = g ? coord(g.lat, g.lon) : null;
      if (!at) { toast('That address was not found on the map, so nothing was saved. Check it, or use a nearby one.', 'error'); return; }
    }
    try {
      await w._saveCompanyProfile({ serviceArea: { address: address, lat: at ? at.lat : null, lng: at ? at.lng : null, radiusMiles: radius }, maxAppointmentsPerDay: daily });
      toast('Service area and daily limit saved', 'success');
      render(); redraw();
    } catch (e) { toast('Not saved: ' + ((e && e.message) || 'try again'), 'error'); }
  }
  function hook() {
    var prev = w.switchSettingsTab;
    if (typeof prev !== 'function' || prev.__saWrapped) return;
    var wrapped = function () { var out = prev.apply(this, arguments); try { render(); } catch (e) { /* never break the tab switch */ } return out; };
    Object.keys(prev).forEach(function (k) { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__saWrapped = true;
    w.switchSettingsTab = wrapped;
  }

  function redraw() {
    customerPage();
    if (typeof w.renderLeads === 'function' && Array.isArray(w._leads)) w.renderLeads(w._leads, w._filteredLeads);
  }
  w.NBDServiceArea = Object.assign({ badge: badge, render: render, save: save }, pure);
  w.addEventListener('nbd:company-profile-loaded', function () { render(); redraw(); });
  w.addEventListener('nbd:data-refreshed', customerPage);
  hook(); render(); redraw();
  // The customer record lands after this file on a cold load.
  var tries = 0;
  (function wait() { if (!doc.getElementById('customerStage')) return; if (w._leadDoc) customerPage(); else if (++tries < 40) setTimeout(wait, 300); })();
})(typeof window !== 'undefined' ? window : null);
