/**
 * homeowner-videos.js — "Before we meet" videos on the lead confirmation
 * screens (Joe, 2026-12-17, Stronger Summit row 38).
 *
 * One static data file, /assets/data/homeowner-videos.json, holds one field:
 *
 *   { "playlistUrl": "" }
 *
 * It ships EMPTY. While it is empty (or holds anything that is not a YouTube
 * playlist link) every slot stays hidden and the page reads exactly as it did
 * before. Once Joe records the videos and puts the playlist link in that file,
 * the slot on each confirmation screen shows a short "Before we meet" note and
 * one link out to the playlist.
 *
 * Slots: any element carrying data-nbd-videos (the /inspect thank-you screen
 * inside #inspectSuccess, and the /roof-check result step). Both sit inside a
 * screen that is itself hidden until the form succeeds, so the note is only
 * ever seen after a request goes in. The page owns the slot's classes; this
 * file only fills it with text nodes and one <a>, then removes `hidden`.
 *
 * LINK OUT, NO EMBED. The site CSP's frame-src does not list YouTube, and this
 * change does not loosen it: the playlist opens in a new tab as a plain anchor
 * with rel="noopener noreferrer".
 *
 * URL RULE: the same rule as the CRM's "Videos for booked customers" setting
 * (docs/pro/js/booking-playlist-settings.js and functions/doc-drafts-logic.js,
 * PR #3496): only an https youtube.com/playlist?list=… (www., m. or bare host)
 * or youtu.be/<video>?list=… link, at most 300 characters, list id 10–64 of
 * [A-Za-z0-9_-]. The href is REBUILT from the ids, so tracking text such as
 * &si=… never reaches the page and nothing from the file is interpolated raw.
 * tests/homeowner-videos-2026-12-17.test.js holds this copy to the CRM copy's
 * answers whenever that file is present.
 *
 * No inline script, no style attribute, no innerHTML. A fetch or parse failure
 * leaves the slots hidden; it never breaks the page. Pure half (playlistUrl /
 * fromManifest / fill) is require()-able for the test.
 */
(function (root) {
  'use strict';

  var MANIFEST = '/assets/data/homeowner-videos.json';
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

  /** The playlist link the data file names, or '' (empty, missing, malformed). */
  function fromManifest(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return '';
    return playlistUrl(data.playlistUrl);
  }

  var TEXT = {
    title: 'Before we meet',
    body: 'A few short videos on what to expect when Joe comes out to look at your roof.',
    link: 'Watch the videos',
    linkNote: ' (opens YouTube in a new tab)'
  };

  /**
   * Fill one slot with the note and the link, then show it. Does nothing (the
   * slot stays hidden) when url is not a valid playlist link.
   */
  function fill(slot, url, doc) {
    var href = playlistUrl(url);
    if (!slot || !href || !doc) return false;
    while (slot.firstChild) slot.removeChild(slot.firstChild);
    // Heading level follows the page's outline: data-nbd-videos-heading="h3"
    // where the slot sits beside h3 sections; h4 otherwise.
    var lvl = slot.getAttribute && slot.getAttribute('data-nbd-videos-heading') === 'h3' ? 'h3' : 'h4';
    var h = doc.createElement(lvl);
    h.className = 'nbd-videos-title';
    h.textContent = TEXT.title;
    var p = doc.createElement('p');
    p.className = 'nbd-videos-body';
    p.textContent = TEXT.body;
    var a = doc.createElement('a');
    a.className = 'nbd-videos-link';
    a.setAttribute('href', href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.setAttribute('data-nbd-videos-link', '');
    a.textContent = TEXT.link;
    var note = doc.createElement('span');
    note.className = 'nbd-videos-note';
    note.textContent = TEXT.linkNote;
    a.appendChild(note);
    slot.appendChild(h);
    slot.appendChild(p);
    slot.appendChild(a);
    slot.hidden = false;
    slot.removeAttribute('hidden');
    return true;
  }

  var api = { playlistUrl: playlistUrl, fromManifest: fromManifest, fill: fill, TEXT: TEXT, MANIFEST: MANIFEST };
  if (typeof module === 'object' && module.exports) module.exports = api;

  var W = root;
  var doc = W && W.document;
  if (!W || !doc || W.NBDHomeownerVideos) return;
  W.NBDHomeownerVideos = api;

  function init() {
    var slots = doc.querySelectorAll('[data-nbd-videos]');
    if (!slots.length || typeof W.fetch !== 'function') return; // no slot on this page
    W.fetch(MANIFEST, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var url = fromManifest(data);
        if (!url) return; // empty by default: every slot stays hidden
        for (var i = 0; i < slots.length; i++) fill(slots[i], url, doc);
      })
      .catch(function () { /* network/parse fail: stay hidden, never break the page */ });
  }

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
  else init();
})(typeof window !== 'undefined' ? window : null);
