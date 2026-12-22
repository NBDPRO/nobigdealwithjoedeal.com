/**
 * booking-playlist-settings.js — Settings › Company Profile › "Videos for booked
 * customers" (Joe, 2026-12-16, post-booking videos).
 *
 * companyProfile.bookingPlaylistUrl: an optional unlisted YouTube playlist link.
 * When it is set, the appointment confirmation drafts the server parks in a
 * customer's "Docs to review" queue (schedule_confirm and crew_reminder,
 * functions/doc-drafts-logic.js) carry one extra line with the link. When it is
 * empty, those drafts read exactly as before. Nothing here or there sends: a
 * draft goes out only when someone presses Send on it.
 *
 * Only an https YouTube playlist link is accepted: youtube.com/playlist?list=…
 * (www., m. or bare host) or a youtu.be/<video>?list=… share link. Anything else
 * is refused before it is saved, and the server applies the same rule again when
 * it builds a draft (playlistUrl in doc-drafts-logic.js; the test holds the two
 * to the same answers). The saved value is the link rebuilt from its ids, so
 * tracking text like &si=… is dropped.
 *
 * The panel is built here, under the Letterhead panel (found by
 * #cp_businessLicense), so dashboard.html carries no new markup. Loaded from
 * tenant-account-ui.js in the lazy `tenantsettings` bundle; repaints when a
 * Settings tab opens and when the company profile lands. No inline handlers, no
 * style attributes; every value escaped. Saves through window._saveCompanyProfile
 * (a merge of this one top-level field).
 *
 * Pure half (playlistUrl / current / saveFields) is require()-able for
 * tests/booking-playlist-2026-12-16.test.js.
 */
(function (root) {
  'use strict';

  var PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;
  /** The canonical https YouTube playlist link, or '' when the input is not one. */
  function playlistUrl(raw) {
    if (typeof raw !== 'string') return '';
    var s = raw.trim();
    if (!s || s.length > 300) return '';
    var yt = /^https:\/\/(?:www\.|m\.)?youtube\.com\/playlist\?([^#\s]+)(?:#\S*)?$/.exec(s);
    var short = yt ? null : /^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})\?([^#\s]+)(?:#\S*)?$/.exec(s);
    var query = yt ? yt[1] : (short ? short[2] : null);
    if (query == null) return '';
    var list = '';
    var parts = query.split('&');
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].slice(0, 5) === 'list=') { list = parts[i].slice(5); break; }
    }
    if (!PLAYLIST_ID_RE.test(list)) return '';
    return yt ? 'https://www.youtube.com/playlist?list=' + list : 'https://youtu.be/' + short[1] + '?list=' + list;
  }
  /** The saved link ('' when none or not a valid playlist link). */
  function current(profile) {
    return playlistUrl(profile && profile.bookingPlaylistUrl);
  }
  /**
   * What Save writes. '' clears the field. → { ok: true, fields } | { ok: false }
   * An invalid link is refused, never saved.
   */
  function saveFields(raw) {
    var s = typeof raw === 'string' ? raw.trim() : '';
    if (!s) return { ok: true, fields: { bookingPlaylistUrl: '' } };
    var url = playlistUrl(s);
    return url ? { ok: true, fields: { bookingPlaylistUrl: url } } : { ok: false };
  }
  var api = { playlistUrl: playlistUrl, current: current, saveFields: saveFields };
  if (typeof module === 'object' && module.exports) module.exports = api;

  var W = root;
  var doc = W && W.document;
  if (!W || !doc || W.NBDBookingPlaylist) return;
  W.NBDBookingPlaylist = api;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function toast(m, k) { if (typeof W.showToast === 'function') W.showToast(m, k); }
  /** The owner (solo, or the company keyed by their uid) or a company_admin: the companyProfile writers. */
  function canEdit() {
    var c = W._userClaims || {}, uid = (W._user && W._user.uid) || '';
    var r = String(c.role || '').toLowerCase();
    if (r === 'company_admin' || r === 'admin') return true;
    if (r === 'viewer' || r === 'sales_rep' || r === 'manager') return false;
    return !!uid && (!c.companyId || c.companyId === uid);
  }

  var panel = null;
  function render() {
    var anchor = doc.getElementById('cp_businessLicense');
    var host = anchor && anchor.closest ? anchor.closest('.panel') : null;
    if (!host || !host.parentNode) return;
    if (!panel || !panel.parentNode) {
      panel = doc.createElement('div');
      panel.className = 'panel mb-md';
      panel.setAttribute('data-bkpl', 'panel');
      host.parentNode.insertBefore(panel, host.nextElementSibling || null);
      panel.addEventListener('click', onClick);
    }
    var cur = current(W._companyProfile);
    var edit = canEdit();
    panel.innerHTML =
      '<div class="panel-hdr"><div><div class="panel-label">Optional. An unlisted YouTube playlist added to the schedule confirmation and crew date drafts.</div>' +
        '<div class="panel-title">Videos for booked customers</div></div></div>' +
      '<div class="panel-body"><div class="sf"><label for="cp_bookingPlaylistUrl">YouTube playlist link</label>' +
        '<input type="url" id="cp_bookingPlaylistUrl" maxlength="300" inputmode="url" autocomplete="off" spellcheck="false"' +
        ' placeholder="https://www.youtube.com/playlist?list=..." value="' + esc(cur) + '"' + (edit ? '' : ' disabled') + '></div>' +
        '<p class="fs-11">' + (cur
          ? 'Set. Those drafts get one line with this link. Nothing sends on its own: you review each draft and press Send.'
          : 'Not set. Those drafts carry no video link. Only a youtube.com/playlist?list= or youtu.be link with a list is accepted.') + '</p>' +
        (edit ? '<div><button type="button" class="btn btn-ghost" data-bkpl="save">Save playlist link</button>' +
          (cur ? ' <button type="button" class="btn btn-ghost" data-bkpl="clear">Remove link</button>' : '') + '</div>'
          : '<p class="fs-11">Only the owner or an admin can change this.</p>') +
      '</div>';
  }
  function save(raw) {
    var r = saveFields(raw);
    if (!r.ok) { toast('Not saved: use an https YouTube playlist link (youtube.com/playlist?list=...)', 'error'); return; }
    if (typeof W._saveCompanyProfile !== 'function') { toast('Not saved: the company profile is still loading', 'error'); return; }
    Promise.resolve().then(function () { return W._saveCompanyProfile(r.fields); }).then(function () {
      toast(r.fields.bookingPlaylistUrl ? 'Playlist link saved' : 'Playlist link removed', 'success');
      render();
    }, function (err) {
      toast('Playlist link not saved: ' + ((err && err.message) || 'error'), 'error');
    });
  }
  function onClick(e) {
    var t = e && e.target && e.target.closest ? e.target.closest('[data-bkpl="save"],[data-bkpl="clear"]') : null;
    if (!t || !canEdit()) return;
    if (t.getAttribute('data-bkpl') === 'clear') { save(''); return; }
    var input = doc.getElementById('cp_bookingPlaylistUrl');
    save(input ? input.value : '');
  }

  function hook() {
    var prev = W.switchSettingsTab;
    if (typeof prev !== 'function') return false;
    if (prev.__bkplWrapped) return true;
    var wrapped = function () {
      var out = prev.apply(this, arguments);
      try { render(); } catch (e) { /* never break the tab switch */ }
      return out;
    };
    Object.keys(prev).forEach(function (k) { try { wrapped[k] = prev[k]; } catch (_) { /* read-only flag */ } });
    wrapped.__bkplWrapped = true;
    W.switchSettingsTab = wrapped;
    return true;
  }
  if (typeof W.addEventListener === 'function') W.addEventListener('nbd:company-profile-loaded', function () { try { render(); } catch (e) {} });
  hook();
  try { render(); } catch (e) { /* the tab hook paints it later */ }
})(typeof window !== 'undefined' ? window : null);
