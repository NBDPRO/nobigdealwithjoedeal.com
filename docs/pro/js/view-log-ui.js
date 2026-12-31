/**
 * view-log-ui.js — a customer's views, as visits (J-129, 2026-12-30).
 * Loaded only when a customer has rows in the view log, by the customer page's
 * Customer Activity panel and the phone card's Activity tab, which share it.
 *
 * A VISIT is everything opened on one device with no more than 30 minutes of
 * quiet in between. Its time is the sum of what was on screen: the portal's
 * count stops while a document is open on top of it, so nothing counts twice.
 * A bare PDF shows as opened, with no time, because its time is not known.
 */
(function (root) {
  'use strict';

  var QUIET_MS = 30 * 60000;
  var MAX_VISITS = 30;
  // What the older portal log called things, for visits from before the view log.
  var OLD = { portal_open: 'Customer portal', estimate_view: 'Estimate shown on the portal', document_view: 'Document' };
  var SAME = { portal_open: /^portal\|/, estimate_view: /^(portal|estimate)\|/, document_view: /^document\|/ };
  var NEAR_MS = 5 * 60000;

  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    return Number(v) || 0;
  }
  function timeText(s) {
    s = Math.max(0, Math.floor(Number(s) || 0));
    if (s < 60) return s + ' sec';
    var m = Math.round(s / 60);
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' hr' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
  }
  function deviceText(r) {
    if (r.os === 'iOS') return r.device === 'tablet' ? 'iPad' : 'iPhone';
    if (r.os === 'Android') return r.device === 'tablet' ? 'Android tablet' : 'Android phone';
    if (r.os === 'Windows') return 'Windows computer';
    if (r.os === 'macOS') return 'Mac or iPad'; // an iPad asks for pages as a Mac
    return r.os || r.device ? 'Other device' : '';
  }

  /** rows: docViews. events: customerAuditEvents. → visits, newest first. Pure. */
  function visits(rows, events) {
    var items = [];
    (rows || []).forEach(function (r) {
      var at = ms(r.openedAt);
      if (!at) return; // fetched by an app or a scanner, never opened
      var sec = Math.max(0, Number(r.readSeconds) || 0);
      items.push({
        at: at, end: Math.max(at + sec * 1000, ms(r.lastPingAt)), sec: sec, timed: r.timed !== false,
        what: String(r.docLabel || 'Document'), key: (r.surface || 'secure') + '|' + (r.refId || r.tokenRef || ''),
        device: deviceText(r), on: [r.device, r.os, r.browser].join('|')
      });
    });
    var logged = items.slice();
    (events || []).forEach(function (e) {
      var at = ms(e.createdAt);
      if (!at) return;
      if (e.type === 'photo_view' || e.type === 'photo_upload') items.push({ at: at, end: at, sec: 0, photo: e.type, on: '' });
      // The older log's word for an open the view log has too is dropped. One it does not have stays, with no time.
      else if (OLD[e.type] && !logged.some(function (i) { return SAME[e.type].test(i.key) && at > i.at - NEAR_MS && at < i.end + NEAR_MS; })) items.push({ at: at, end: at, sec: 0, timed: false, what: OLD[e.type], key: e.type + '|' + (e.resourceId || ''), device: '', on: '' });
    });
    items.sort(function (a, b) { return a.at - b.at; });

    var out = [];
    items.forEach(function (i) {
      var v = null;
      for (var k = out.length - 1; k >= 0 && !v; k--) {
        var o = out[k];
        if (i.at - o.end <= QUIET_MS && (!i.on || !o.on || i.on === o.on)) v = o;
      }
      if (!v) { v = { at: i.at, end: i.end, sec: 0, on: i.on, device: i.device || '', opened: [], photos: 0, sent: 0 }; out.push(v); }
      v.end = Math.max(v.end, i.end);
      if (!v.on && i.on) { v.on = i.on; v.device = i.device; }
      if (i.photo) { if (i.photo === 'photo_view') v.photos++; else v.sent++; return; }
      v.sec += i.sec;
      var had = v.opened.filter(function (x) { return x.key === i.key; })[0];
      if (had) { had.sec += i.sec; had.times++; had.timed = had.timed || i.timed; }
      else v.opened.push({ key: i.key, what: i.what, sec: i.sec, times: 1, timed: i.timed });
    });
    return out.reverse();
  }

  /** The lines under one visit, plain text. */
  function lines(v) {
    var out = v.opened.map(function (o) {
      return o.what + (o.timed ? ', ' + timeText(o.sec) : ', opened') + (o.times > 1 ? ', ' + o.times + ' times' : '');
    });
    if (v.photos) out.push(v.photos + (v.photos === 1 ? ' photo opened' : ' photos opened'));
    if (v.sent) out.push(v.sent + (v.sent === 1 ? ' photo sent to you' : ' photos sent to you'));
    return out;
  }
  function whenText(at) {
    var d = new Date(at), o = { weekday: 'short', month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    return d.toLocaleDateString('en-US', o) + ' at ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  /** o.phone: the phone card's classes. Every value is escaped here. */
  function html(rows, events, o) {
    // Until the log has written a row of its own, the older list is the whole story.
    if (!(rows || []).some(function (r) { return r.surface; })) return '';
    var all = visits(rows, events), phone = !!(o && o.phone);
    if (!all.length) return '';
    var esc = root.nbdEsc || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    var body = all.slice(0, MAX_VISITS).map(function (v) {
      var head = whenText(v.at), sub = (v.sec ? [timeText(v.sec) + ' on screen'] : []).concat(v.device ? [v.device] : []).join(' · ');
      if (phone) {
        return '<div class="m-jd-act-item m-jd-act-item--static"><span class="m-jd-act-item-ico" aria-hidden="true">👀</span><span class="m-jd-act-item-body">'
          + '<span class="m-jd-act-item-t">' + esc(head) + '</span>' + (sub ? '<span class="m-jd-act-item-s">' + esc(sub) + '</span>' : '')
          + lines(v).map(function (l) { return '<span class="m-jd-act-item-s m-jd-act-item-view">' + esc(l) + '</span>'; }).join('') + '</span></div>';
      }
      return '<div class="cbx-act-row cbx-act-visit"><span class="cbx-act-icon" aria-hidden="true">👀</span><span class="cbx-act-label"><strong>' + esc(head) + '</strong>'
        + lines(v).map(function (l) { return '<span class="cbx-act-view">' + esc(l) + '</span>'; }).join('') + '</span>'
        + '<span class="cbx-act-time">' + esc(sub) + '</span></div>';
    }).join('');
    var note = 'Time is how long the page was on screen, not proof it was read. If the link was passed on, someone else’s visit shows here too. Some visits can’t be seen, so nothing here doesn’t mean nothing was opened.';
    return (phone ? '<div class="m-jd-act-list">' + body + '</div>' : body)
      + '<p class="' + (phone ? 'm-jd-view-note' : 'cbx-view-note') + '">' + esc(note) + '</p>';
  }

  var api = { visits: visits, lines: lines, timeText: timeText, deviceText: deviceText, html: html, QUIET_MS: QUIET_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDViewLog = api;
})(typeof window !== 'undefined' ? window : globalThis);
