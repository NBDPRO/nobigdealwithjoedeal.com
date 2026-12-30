/**
 * view-beacon.js — tells the customer view log what a customer has on screen
 * and for how long (J-129, 2026-12-30). Loaded by the pages a customer opens
 * from a link: portal, estimate, signing, photo report. The page itself says
 * when its content is up (page()), so an expired or already signed link is
 * never a view.
 *
 * Counts ONLY seconds the page is on screen. After 3 of them it sends one
 * `open`; the server answers 200 when it logged it and 204 when it did not
 * (switched off, our own preview, a link that no longer works), and on a 204
 * nothing more is sent. Then the seconds since the last word every 45 s, and
 * when the page is hidden or closed. "On screen" is not proof of reading.
 *
 * A page left open and looked at again after 30 minutes out of sight is a new
 * view, with its own time and date.
 *
 * Sets no cookie, no storage, no pixel, nothing from another site, and no detail of
 * the person or the device: functions/view-log.js keeps "iPhone", never more.
 */
(function (root) {
  'use strict';

  var OPEN_AFTER = 3;
  var SEND_EVERY = 45;

  /** io.send(message, isOpen) → for an open, a promise of true (logged) or false. tick() runs once a second. */
  function createCounter(io) {
    var seen = 0, unsent = 0, state = 'new'; // new → asking → on | off
    function flush() {
      if (state !== 'on' || unsent <= 0) return;
      io.send({ k: 'ping', s: unsent }, false);
      unsent = 0;
    }
    return {
      tick: function () {
        if (state === 'off' || !io.visible()) return;
        if (state === 'new') {
          seen += 1;
          if (seen < OPEN_AFTER) return;
          state = 'asking';
          Promise.resolve(io.send({ k: 'open', s: seen }, true)).then(function (ok) { state = ok ? 'on' : 'off'; }, function () { state = 'off'; });
          return;
        }
        unsent += 1;
        if (unsent >= SEND_EVERY) flush();
      },
      flush: flush,
      state: function () { return { state: state, seen: seen, unsent: unsent }; }
    };
  }

  function newId(cryptoObj) {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', b = new Uint8Array(16), s = '';
    cryptoObj.getRandomValues(b);
    for (var i = 0; i < 16; i++) s += a[b[i] % 36];
    return s;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createCounter: createCounter, newId: newId, OPEN_AFTER: OPEN_AFTER, SEND_EVERY: SEND_EVERY };
  if (!root || !root.document || !root.fetch || !root.crypto) return;

  var URL_PING = '/api/doc-link-ping';
  var doc = root.document;
  var AWAY_MS = 30 * 60000;
  var token = '', page = null, over = null, what = {}, hiddenAt = 0;

  function counterFor(surface, refId) {
    var id = newId(root.crypto);
    return createCounter({
      visible: function () { return doc.visibilityState === 'visible'; },
      send: function (m, isOpen) {
        var body = JSON.stringify({ p: surface, t: token, v: id, k: m.k, s: m.s, r: refId || undefined });
        if (!isOpen && root.navigator && root.navigator.sendBeacon) { root.navigator.sendBeacon(URL_PING, body); return null; }
        return root.fetch(URL_PING, { method: 'POST', body: body, keepalive: true, credentials: 'same-origin' }) // the CRM's own marker, when this browser has it: then it is our look (viewer-kind.js)
          .then(function (r) { return r.status === 200; });
      }
    });
  }
  function flush() { if (over) over.flush(); if (page) page.flush(); }

  function seen() {
    if (doc.visibilityState === 'hidden') { hiddenAt = Date.now(); flush(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) {
      page = counterFor(what.page[0], what.page[1]);
      if (over) over = counterFor(what.over[0], what.over[1]);
    }
    hiddenAt = 0;
  }

  root.NBDViewBeacon = {
    /** The page's own content is up. Once per page load. */
    page: function (surface, linkToken, refId) {
      try {
        if (page || !linkToken || root.self !== root.top) return; // framed = our own preview
        token = String(linkToken);
        what.page = [surface, refId];
        page = counterFor(surface, refId);
        // Only one of the two counts at a time, so the times add up.
        root.setInterval(function () { (over || page).tick(); }, 1000);
        doc.addEventListener('visibilitychange', seen);
        root.addEventListener('pagehide', flush);
      } catch (e) { /* never fail the page */ }
    },
    /** A document opened on top of the page, and closed again. */
    over: function (surface, refId) { try { if (page) { flush(); what.over = [surface, refId]; over = counterFor(surface, refId); } } catch (e) { /* never fail the page */ } },
    back: function () { try { if (over) over.flush(); over = null; } catch (e) { /* never fail the page */ } }
  };
})(typeof window !== 'undefined' ? window : null);
