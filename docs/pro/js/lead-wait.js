/**
 * lead-wait.js: the lead wait timer on screen (window.NBDLeadWaitUI), 2026-12-10.
 *
 * The words and the numbers come from lead-wait-logic.js (window.NBDLeadWait). This file reads what the page already
 * holds (window._leads, the company profile, Home's call rows) and paints three things:
 *   - a chip on a new lead's card: the kanban card, the desktop list row, the phone list card and a Call Center
 *     Next steps row. A chip is text. It takes no clicks. A late chip also says "past the limit" to a screen reader, and a
 *     Next steps row's button (whose aria-label hides what is inside it) is described by its chip.
 *   - a count beside "Call Center" in the sidebar: the new leads past the reply limit. Hidden at 0 and for a viewer.
 *   - nextSteps(rows): the "Uncontacted > N min" group the Call Center prints on its Next steps tab, with the reply
 *     clock line and, for an owner or a company admin, the editor for it.
 *
 * It sends nothing and it writes nothing to a lead. Its one write is the tenant's own setting, companyProfile.leadWait
 * (the whole map), through window._saveCompanyProfile, and only on a Save tap.
 * Off when feature_flags leadWait === false: every chip and the count are taken away.
 * Loaded lazily (home-strips.js registers the bundle), so it costs no boot script tag.
 */
(function (root) {
  'use strict';
  if (!root || !root.document || root.NBDLeadWaitUI) return;
  var w = root, doc = root.document;

  var DAY = 86400000;
  var VIEW = '#view-calls';
  var QUIET_MS = 2500;   // how long the rep's hands must be off the Call Center before its list is drawn again by the clock
  // Where a chip goes: the card, then the place inside it.
  var HOSTS = [['.k-card[data-id]', '.kc-tags'], ['tr.crm-list-row[data-id]', 'td.cl-name'], ['.cl-card[data-id]', '.cl-card-meta']];
  var LATE_SAY = ', past the limit';   // what a reader hears after a late chip's words; the eye has the red and the ring
  var CHIP_ID = /^lw-c\d+$/;           // the ids this file gives a chip that describes a Next steps button
  var NEEDS = ['config', 'sanitize', 'toMs', 'callBook', 'status', 'chip', 'overdue', 'hoursLabel'];
  var SAY = {
    role: 'Only an owner or company admin can change the reply clock.',
    moved: 'The company changed while this was open. Nothing was saved.',
    loading: 'Company settings are still loading. Try again in a moment.',
    retry: 'Could not save. Refresh and try again.',
    offline: 'Could not save. Check your connection and try again.',
    noop: 'That did not save. Refresh and try again.',
    saving: 'Saving...',
    saved: 'Saved.',
  };

  var model = null;    // the last build: the chips and the overdue leads, by lead id
  var handed = null;   // the overdue leads as of the last nextSteps() call (null: never asked)
  var editor = null;   // the open reply clock editor: { company, sla, open, close, busy }
  var note = '';       // the line under the editor, kept while it is open
  var seen;            // the company whose profile was in memory when this file last looked
  var touchedAt = 0;   // when the rep last pressed, touched, scrolled or typed inside the Call Center
  var owed = false;    // the list still shows a closed editor: a save landed while the rep was typing in another box
  var chipSeq = 0;     // the last number used in a chip's id

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function logic() {
    var L = w.NBDLeadWait;
    if (!L) return null;
    for (var i = 0; i < NEEDS.length; i++) if (typeof L[NEEDS[i]] !== 'function') return null;
    return L;
  }
  function off() {
    try { return !!w.NBDFlags && typeof w.NBDFlags.get === 'function' && w.NBDFlags.get('leadWait') === false; } catch (_) { return false; }
  }
  function isViewer() { var c = w._userClaims; return !!c && c.role === 'viewer'; }
  // Who may change the reply clock: the rule the Call Center's own owner-only setting uses (canSetAutoBrief).
  // Claims not loaded yet means read-only.
  function canEdit() {
    var c = w._userClaims;
    if (c == null || typeof c !== 'object') return false;
    var r = String(c.role || ''), me = w._user && w._user.uid;
    if (!me || r === 'viewer') return false;
    if (r === 'admin') return true;
    if (r === 'company_admin') return !!c.companyId;
    return (!r || r === 'owner') && (!c.companyId || c.companyId === me);
  }
  /** The company whose profile is in memory, or null while none has loaded. */
  function loadedCompany() {
    try {
      if (w._companyProfileLoaded !== true || typeof w._companyProfileLoadedKey !== 'function') return null;
      var co = w._companyProfileLoadedKey();
      return co == null || co === '' ? null : String(co);
    } catch (_) { return null; }
  }
  function zoneOf(profile) {
    try {
      var J = w.NBDJurisdiction, z = J && typeof J.resolveTimeZone === 'function' ? J.resolveTimeZone(profile) : '';
      return typeof z === 'string' ? z : '';
    } catch (_) { return ''; }
  }
  function callRows() { try { var A = w.NBDHomeAttention; return A ? A.lastRows : undefined; } catch (_) { return undefined; } }
  /** Who is signed in on this page right now ('' when nobody is). */
  function uidNow() { try { var u = w._user && w._user.uid; return u ? String(u) : ''; } catch (_) { return ''; } }
  function count(list) { return Array.isArray(list) ? list.length : -1; }
  /** The day Next steps counts as today when it parks a lead for a later follow-up (call-center-view.js todayYmd(): always Eastern). */
  function callCenterDay(ms) {
    try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); } catch (_) { return ''; }
  }

  // ── the model ───────────────────────────────────────────────────────────────────────────────────────────────────
  /** Read the page once: which leads get a chip, and which of them are past the limit and not parked. */
  function build() {
    var LW = logic(), leads = w._leads, at = Date.now(), me = uidNow();
    var m = {
      at: at, LW: LW, leads: leads, n: count(leads), profile: w._companyProfile, rows: callRows(), uid: me, off: off(), loaded: w._leadsLoaded === true,
      cfg: null, tz: '', chips: new Map(), late: new Map(), sig: '[]',
    };
    if (!LW || m.off) return m;
    m.cfg = LW.config(m.profile);
    m.tz = zoneOf(m.profile);
    if (!m.loaded || !Array.isArray(leads)) return m;
    var rows = Array.isArray(m.rows) ? m.rows : [], book = [];
    // Home keeps its rows until it counts again, so after another account signs in on this page they are still the last
    // account's. Home reads each one with where('userId', '==', uid): only a row that says it is this account's is used.
    if (rows.length) rows = rows.filter(function (r) { return !!me && !!r && r.userId === me; });
    // The book walks every lead's numbers (shared lines), so it is only built when there are calls to ask about.
    if (rows.length) { try { book = LW.callBook(rows, leads); } catch (_) { book = []; } }
    // The reply clock runs in the tenant's zone, but "parked until a later day" is decided by the Call Center's own day, so
    // the count and the group agree with the list it prints whatever zone this tenant is in.
    var o = { nowMs: at, cfg: m.cfg, tz: m.tz, calls: book, todayYmd: callCenterDay(at) };
    // Only a lead created inside the waiting window can have a chip: skip the rest before any clock work.
    var floor = at - (LW.WAITING_DAYS || 30) * DAY;
    for (var i = 0; i < leads.length; i++) {
      try {
        var l = leads[i];
        if (!l || typeof l !== 'object' || l.id == null || l.id === '') continue;
        var born = LW.toMs(l.createdAt);
        if (!born || born < floor) continue;
        var c = LW.chip(l, o);
        if (!c) continue;
        var id = String(l.id);
        m.chips.set(id, c);
        if (c.state === 'late' && LW.overdue(l, o)) { var s = LW.status(l, o); m.late.set(id, s ? s.waitedMs : 0); }
      } catch (_) { /* one odd lead never stops the rest */ }
    }
    m.sig = JSON.stringify(Array.from(m.late.keys()).sort());
    return m;
  }
  /**
   * May a paint the observer asked for reuse the last build? Yes while nothing it read was swapped out and it is under
   * two seconds old (a lead changed in place leaves no trace, so the age bounds how long that can go unseen).
   */
  function fresh() {
    var m = model, at = Date.now();
    return !!m && m.leads === w._leads && m.n === count(w._leads) && m.profile === w._companyProfile && m.rows === callRows() && m.uid === uidNow() &&
      m.off === off() && m.loaded === (w._leadsLoaded === true) && m.LW === logic() && at >= m.at && at - m.at < 2000;
  }
  /**
   * Another company's profile is in memory now (or none is): nothing kept for the last one may be used. `drawing` is
   * true when the Call Center is drawing its list right now, so it is not asked to draw again from inside that draw.
   */
  function sync(drawing) {
    var now = loadedCompany();
    if (now === seen) return;
    seen = now;
    var open = !!editor;
    editor = null; note = ''; model = null; handed = null;
    if (open && !drawing) rerender();
  }

  // ── chips and the sidebar count ─────────────────────────────────────────────────────────────────────────────────
  /** What a reader hears on a chip: its words, and for a late one that it is past the limit (a span the eye never sees). */
  function heard(c) { return c.text + (c.state === 'late' ? LATE_SAY : ''); }
  function setWords(chip, c) {
    chip.textContent = c.text;
    if (c.state !== 'late') return;
    var sr = doc.createElement('span');
    sr.className = 'lw-sr';
    sr.textContent = LATE_SAY;
    chip.appendChild(sr);
  }
  /** The ids a button names as its description, not counting the ones this file gave. */
  function describedByOthers(button) {
    return String(button.getAttribute('aria-describedby') || '').split(/\s+/).filter(function (t) { return t && !CHIP_ID.test(t); });
  }
  /**
   * A Next steps row's button carries an aria-label ("Open Lee Late"), and a label stands in for what is inside the
   * button, so a screen reader never reached the chip in it. The button is described by its chip instead: the wait,
   * and "past the limit" for a late one. The label stays the view's own; a description someone else put there stays too.
   */
  function describe(button, chip) {
    var id = chip.getAttribute('id');
    if (!id) { id = 'lw-c' + (++chipSeq); chip.setAttribute('id', id); }
    var want = describedByOthers(button).concat(id).join(' ');
    if (button.getAttribute('aria-describedby') !== want) button.setAttribute('aria-describedby', want);
  }
  /** A chip is about to leave: its button stops pointing at it. */
  function undescribe(chip) {
    var id = chip.getAttribute('id'), button = chip.parentNode && chip.parentNode.parentNode;
    if (!id || !CHIP_ID.test(id) || !button || typeof button.getAttribute !== 'function' || button.getAttribute('aria-describedby') === null) return;
    var rest = describedByOthers(button).join(' ');
    if (rest) { if (button.getAttribute('aria-describedby') !== rest) button.setAttribute('aria-describedby', rest); } else button.removeAttribute('aria-describedby');
  }
  function isRowButton(e) { return !!e && typeof e.className === 'string' && /(^|\s)cc-row-main(\s|$)/.test(e.className); }
  /**
   * One chip in `host`, made or brought up to date; `button` is the Next steps row button the host sits in, if it is one.
   * Nothing is written when it already reads right.
   */
  function put(host, c, before, button) {
    var chip = host.querySelector('[data-lw-chip]');
    var cls = 'lw-chip lw-' + c.state;
    if (!chip) {
      chip = doc.createElement('span');
      chip.setAttribute('data-lw-chip', '');
      chip.className = cls;
      setWords(chip, c);
      chip.setAttribute('title', c.title);
      if (before && before.parentNode === host) host.insertBefore(chip, before); else host.appendChild(chip);
    } else {
      if (chip.className !== cls) chip.className = cls;
      if (chip.textContent !== heard(c)) setWords(chip, c);
      if (chip.getAttribute('title') !== c.title) chip.setAttribute('title', c.title);
    }
    if (button) describe(button, chip);
    return chip;
  }
  /** The count inside the sidebar's Call Center entry. Its own element: never the Call Center's badge. */
  function paintCount(m) {
    var nav = doc.querySelector('#nav-calls');
    if (!nav) return;
    var pill = nav.querySelector('.lw-nav');
    if (m.off) { if (pill && pill.parentNode) pill.parentNode.removeChild(pill); return; }
    // A viewer has no Next steps tab to act on; before the claims load the role is not known.
    var n = w._userClaims != null && !isViewer() ? m.late.size : 0;
    if (!pill) {
      if (!n) return;
      pill = doc.createElement('span');
      pill.className = 'lw-nav';
      nav.appendChild(pill);
    }
    if (n) {
      var text = String(n), label = n + (n === 1 ? ' new lead' : ' new leads') + ' past the reply limit';
      if (pill.textContent !== text) pill.textContent = text;
      if (pill.getAttribute('aria-label') !== label) pill.setAttribute('aria-label', label);
      if (pill.getAttribute('title') !== label) pill.setAttribute('title', label);
    }
    if (pill.hidden !== !n) pill.hidden = !n;
  }
  /**
   * Put every chip where it belongs and take away the ones that no longer do. Safe to call on every DOM change: a
   * second call with nothing new writes nothing, which is what lets the observer below call it.
   */
  function paint() {
    try {
      sync();
      if (!fresh()) model = build();
      var m = model, kept = new Set(), i;
      if (m.chips.size) {
        HOSTS.forEach(function (h) {
          var cards = doc.querySelectorAll(h[0]);
          for (var k = 0; k < cards.length; k++) {
            var card = cards[k], c = m.chips.get(String(card.getAttribute('data-id')));
            // A job has its own card for the same lead id: the list row says so on its stage select.
            if (!c || card.getAttribute('data-job-id') !== null || card.querySelector('.cl-stage-select[data-job-id]')) continue;
            var host = card.querySelector(h[1]);
            if (host) kept.add(put(host, c, null));
          }
        });
        var rows = doc.querySelectorAll(VIEW + ' [data-cc-nrow]'), byCall = null;
        for (i = 0; i < rows.length; i++) {
          var rowId = String(rows[i].getAttribute('data-cc-nrow') || ''), leadId = null;
          if (rowId.slice(0, 2) === 'L:') leadId = rowId.slice(2);
          else {
            if (!byCall) byCall = callLeads();
            leadId = byCall.get(rowId);
          }
          var chip = leadId == null ? null : m.chips.get(leadId), top = chip ? rows[i].querySelector('.cc-row-top') : null;
          // Beside the name, ahead of the due line; the row's button is described by it.
          if (top) kept.add(put(top, chip, top.querySelector('.cc-next-due'), isRowButton(top.parentNode) ? top.parentNode : null));
        }
      }
      var all = doc.querySelectorAll('[data-lw-chip]');
      for (i = 0; i < all.length; i++) {
        if (kept.has(all[i]) || !all[i].parentNode) continue;
        undescribe(all[i]);
        all[i].parentNode.removeChild(all[i]);
      }
      paintCount(m);
    } catch (_) { /* a paint never breaks the page */ }
  }
  /** The Call Center's loaded calls: call id to lead id (a Next steps row that stands on a call carries the call's id). */
  function callLeads() {
    var map = new Map(), C = w.NBDCallCenter, calls = C && C._state && C._state.calls;
    if (Array.isArray(calls)) {
      for (var i = 0; i < calls.length; i++) {
        var c = calls[i];
        if (c && c.id != null && c.leadId) map.set(String(c.id), String(c.leadId));
      }
    }
    return map;
  }

  // ── the Call Center's Next steps tab ────────────────────────────────────────────────────────────────────────────
  /** Have the Call Center draw its Next steps list again (it calls nextSteps() while it does). */
  function rerender() {
    var C = w.NBDCallCenter, st = C && C._state;
    if (!st || st.loaded !== true || st.filter !== 'nextsteps' || typeof C.setFilter !== 'function') return;
    try { C.setFilter('nextsteps'); } catch (_) { /* the list keeps what it shows */ }
  }
  /**
   * The list is drawn again when the overdue set is not the one last handed out, and only when that cannot cost the
   * rep anything: the tab is on screen, nobody is typing in it, no row is open, snoozing or being dated, the editor
   * is closed, no recording is playing, nothing in the view carries data-hold-redraw (an open draft does) and no hand
   * has been on the list for 2.5 seconds (a tap aimed a moment ago must never land on the row that took its place).
   * A debt left by a late save (owed) is paid the same way, at the first moment all of that allows. It never reloads
   * the calls.
   */
  function regroup() {
    var C = w.NBDCallCenter, st = C && C._state, m = model;
    if (!st || !m || m.off || !m.LW || !m.loaded || isViewer() || (m.sig === handed && !owed)) return;
    if (st.loaded !== true || st.filter !== 'nextsteps' || st.nextSnooze || st.nextSched || st.nextOpen || editor || doc.hidden) return;
    if (Date.now() - touchedAt < QUIET_MS) return;
    var view = doc.querySelector(VIEW);
    if (!view || (' ' + String(view.className || '') + ' ').indexOf(' active ') === -1) return;
    if (view.querySelector('[data-hold-redraw]')) return;   // something on the list (an open draft) asks not to be moved
    var a = doc.activeElement, tag = a && a.tagName ? String(a.tagName).toUpperCase() : '';
    if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (a && a.isContentEditable === true)) && view.contains(a)) return;
    var players = view.querySelectorAll('audio');
    for (var i = 0; i < players.length; i++) if (players[i].paused === false && !players[i].ended) return;
    handed = m.sig;   // set first: a list that never asks back is not drawn twice
    owed = false;
    rerender();
  }
  function hhmm(min) { return min === 1440 ? '00:00' : pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
  /** "07:30" to minutes of the day, or null. A closing time of 00:00 is midnight, the end of the day. */
  function minutesOf(text, closing) {
    var m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(String(text == null ? '' : text).trim());
    if (!m) return null;
    var n = +m[1] * 60 + +m[2];
    return closing && n === 0 ? 1440 : n;
  }
  function field(id, label, attrs, name, value) {
    return '<label class="lw-field" for="' + id + '"><span class="lw-label">' + label + '</span>' +
      '<input class="lw-in" id="' + id + '" ' + attrs + ' data-lw-in="' + name + '" value="' + esc(value) + '"></label>';
  }
  function headHtml(m, lateN) {
    var cfg = m.cfg, may = canEdit(), inner = '';
    if (may && editor) {
      inner = '<div class="lw-edit" role="group" aria-label="Reply clock settings">' +
        field('lwSla', 'Reply within (minutes)', 'type="number" min="1" max="1440" step="1" inputmode="numeric"', 'sla', editor.sla) +
        field('lwOpen', 'Opens at', 'type="time"', 'open', editor.open) +
        field('lwClose', 'Closes at', 'type="time"', 'close', editor.close) +
        '<button type="button" class="btn btn-orange pc-play lw-btn" id="lwSave" data-lw="save">Save</button>' +
        '<button type="button" class="btn btn-ghost pc-play lw-btn" id="lwCancel" data-lw="cancel">Cancel</button></div>';
    } else if (may) {
      inner = '<button type="button" class="btn btn-ghost pc-play lw-btn" id="lwEdit" data-lw="edit" aria-label="Change the reply clock">Change</button>';
    }
    return '<div class="cc-empty lw-strip"><span class="lw-clock">' + esc('Reply clock: ' + cfg.slaMinutes + ' min, ' + m.LW.hoursLabel(cfg, m.tz) + '.') + '</span>' + inner +
      '<span class="lw-status" role="status" data-lw-status>' + esc(may && editor ? note : '') + '</span></div>' +
      (lateN ? '<div class="cc-ncalls-h lw-h">Uncontacted &gt; ' + esc(cfg.slaMinutes) + ' min (' + lateN + ')</div>' : '');
  }
  /**
   * The Call Center hands in its Next steps rows ([{ c, lead, s }]) and gets back { head, late, rest }: `late` is the
   * rows whose lead is past the reply limit, longest wait first; `rest` is the others in the order given; `head` is
   * the reply clock line and, when anyone is late, the group heading. The same row objects, never changed.
   * null when the feature is off, for a viewer, or without the logic file: the list is then drawn as it always was.
   */
  function nextSteps(rows) {
    sync(true);
    if (!logic() || off() || isViewer()) return null;
    if (editor && !canEdit()) { editor = null; note = ''; }
    var m = model = build();
    handed = m.sig;
    owed = false;
    var late = [], rest = [], list = Array.isArray(rows) ? rows : [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i], id = null;
      try { id = r && r.lead && r.lead.id != null ? String(r.lead.id) : null; } catch (_) { id = null; }
      if (id !== null && m.late.has(id)) late.push(r); else rest.push(r);
    }
    late.sort(function (x, y) { return m.late.get(String(y.lead.id)) - m.late.get(String(x.lead.id)); });
    return { head: headHtml(m, late.length), late: late, rest: rest };
  }

  // ── the reply clock editor ──────────────────────────────────────────────────────────────────────────────────────
  /** A text box of the Call Center has the cursor and it is not one of this editor's own: the rep is typing something else. */
  function typingElsewhere() {
    try {
      var a = doc.activeElement, view = doc.querySelector(VIEW), tag = a && a.tagName ? String(a.tagName).toUpperCase() : '';
      if (!a || !view || !view.contains(a)) return false;
      if (!(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || a.isContentEditable === true)) return false;
      return !a.closest('.lw-strip');
    } catch (_) { return false; }
  }
  /** The cursor is nowhere in particular, or still in this editor's line: only then may a late save put it back on Change. */
  function cursorIsFree() {
    try {
      var a = doc.activeElement;
      if (!a || a === doc.body) return true;
      return !!(a.closest && a.closest(VIEW + ' .lw-strip'));
    } catch (_) { return false; }
  }
  function focusOn(sel) {
    try { var el = doc.querySelector(VIEW + ' ' + sel); if (el && typeof el.focus === 'function') el.focus(); } catch (_) { /* focus is a courtesy */ }
  }
  /** Write the status line in place (a screen reader hears a change to a line it already knows). */
  function say(msg) {
    note = editor ? msg : '';
    var el = doc.querySelector(VIEW + ' [data-lw-status]');
    if (el && el.textContent !== msg) el.textContent = msg;
  }
  /** After the list was drawn again the status line is a new element: write it a beat later so it is announced. */
  function sayLater(msg) { setTimeout(function () { if (!editor) say(msg); }, 80); }
  /** Close the editor and say why. */
  function shut(msg) {
    editor = null; note = '';
    sync();
    rerender();
    sayLater(msg);
  }
  function openEditor() {
    sync();
    var LW = logic();
    if (!LW || off() || !canEdit()) return;
    var co = loadedCompany();
    if (!co) { say(SAY.loading); return; }
    var cfg = LW.config(w._companyProfile);
    editor = { company: co, sla: String(cfg.slaMinutes), open: hhmm(cfg.openMin), close: hhmm(cfg.closeMin), busy: false };
    note = '';
    rerender();
    focusOn('#lwSla');
  }
  function cancelEditor() {
    if (!editor) return;
    editor = null; note = '';
    rerender();
    focusOn('#lwEdit');
  }
  /** What the three boxes hold, as the map to save, or which box is wrong. The same limits config() reads back. */
  function readForm(e) {
    var s = String(e.sla == null ? '' : e.sla).trim();
    if (!/^\d{1,4}$/.test(s) || +s < 1 || +s > 1440) return { bad: 'Reply within needs a whole number from 1 to 1440.', at: '#lwSla' };
    var open = minutesOf(e.open, false), close = minutesOf(e.close, true);
    if (open == null) return { bad: 'Pick an opening time.', at: '#lwOpen' };
    if (close == null) return { bad: 'Pick a closing time.', at: '#lwClose' };
    if (close <= open) return { bad: 'The closing time has to be after the opening time.', at: '#lwClose' };
    return { map: { slaMinutes: +s, openMin: open, closeMin: close } };
  }
  function keep(box) {
    var f = box.getAttribute('data-lw-in');
    if (editor && typeof box.value === 'string' && (f === 'sla' || f === 'open' || f === 'close')) editor[f] = box.value.slice(0, 40);
  }
  function save() {
    var e = editor;
    if (!e || e.busy) return;
    if (!canEdit()) { shut(SAY.role); return; }
    // The profile in memory has to be the one this editor was opened on.
    if (w._companyProfileLoaded !== true || e.company !== loadedCompany()) { shut(SAY.moved); return; }
    var boxes = doc.querySelectorAll(VIEW + ' [data-lw-in]');
    for (var i = 0; i < boxes.length; i++) keep(boxes[i]);
    var LW = logic(), form = readForm(e);
    if (form.bad) { say(form.bad); focusOn(form.at); return; }
    var map = form.map, back = LW ? LW.sanitize(map) : null;
    if (!back || back.slaMinutes !== map.slaMinutes || back.openMin !== map.openMin || back.closeMin !== map.closeMin) { say(SAY.retry); return; }
    // Without a database the profile's save keeps the change in memory and writes nothing: never call it then.
    if (!w.db || typeof w._saveCompanyProfile !== 'function' || typeof w._resolveCompanyKey !== 'function') { say(SAY.retry); return; }
    e.busy = true;
    say(SAY.saving);
    Promise.resolve().then(function () { return w._resolveCompanyKey(); }).then(function (co) {
      if (editor !== e) return false;   // cancelled, or the company changed, while that was out
      if (co == null || co === '') { e.busy = false; say(SAY.retry); return false; }
      // The signed-in account has to resolve to that same company, right now.
      if (String(co) !== e.company || e.company !== loadedCompany()) { shut(SAY.moved); return false; }
      return Promise.resolve(w._saveCompanyProfile({ leadWait: { slaMinutes: map.slaMinutes, openMin: map.openMin, closeMin: map.closeMin } })).then(function () { return true; });
    }).then(function (wrote) {
      if (!wrote) return;
      // The save can return without saving: believe only what the profile now holds, for this same company.
      var held = null;
      try { held = w._companyProfile && w._companyProfile.leadWait; } catch (_) { held = null; }
      if (!held || held.slaMinutes !== map.slaMinutes || held.openMin !== map.openMin || held.closeMin !== map.closeMin || loadedCompany() !== e.company) {
        e.busy = false;
        if (editor === e) say(SAY.noop);
        return;
      }
      var mine = editor === e;
      if (mine) { editor = null; note = ''; }
      model = null;
      // This can land long after the tap. If the rep has gone on to type in another box, that box keeps its caret and
      // the list is not drawn over it: the new numbers are painted on the chips and the count, the line says Saved where
      // it is, and the closed editor is drawn when they step out (or at the next tick). If the cursor is on a button
      // elsewhere the list is still drawn, because the editor has to close, but the cursor is left where it is.
      if (typingElsewhere()) {
        owed = true;
        try { refresh(); } catch (_) { /* the save stands whatever the repaint does */ }
        if (mine) say(SAY.saved);
        return;
      }
      var free = cursorIsFree();
      try { rerender(); refresh(); } catch (_) { /* the save stands whatever the repaint does */ }
      if (mine) { sayLater(SAY.saved); if (free) focusOn('#lwEdit'); }
    }, function (err) {
      // The company check or the write itself failed: nothing was saved (the profile's save rolls its memory back).
      e.busy = false;
      if (editor === e) say(err && err.code === 'permission-denied' ? SAY.role : SAY.offline);
    }).catch(function () { /* nothing left to report */ });
  }

  // ── when it runs ────────────────────────────────────────────────────────────────────────────────────────────────
  /** Read the page again, repaint, and regroup the Call Center's list if the overdue set moved. */
  function refresh() {
    sync();
    model = build();
    paint();
    regroup();
  }
  var pending = 0;
  function schedule() { if (pending) return; pending = setTimeout(function () { pending = 0; refresh(); }, 200); }

  w.NBDLeadWaitUI = { nextSteps: nextSteps, refresh: refresh };

  doc.addEventListener('click', function (ev) {
    var t = ev && ev.target, btn = t && typeof t.closest === 'function' ? t.closest('[data-lw]') : null;
    if (!btn || !btn.closest(VIEW)) return;
    var act = btn.getAttribute('data-lw');
    if (act === 'edit') openEditor(); else if (act === 'cancel') cancelEditor(); else if (act === 'save') save();
  });
  // A debt left by a late save is paid when the rep steps out of the box they were typing in (once the quiet period is over).
  doc.addEventListener('focusout', function () { if (owed) setTimeout(regroup, QUIET_MS + 100); }, true);
  // Note when a hand is on the Call Center (a hint for regroup() only: it changes nothing and takes no click).
  function touched(ev) {
    var now = Date.now();
    if (now - touchedAt < 250) return;
    var t = ev && ev.target;
    try { if (t && typeof t.closest === 'function' && t.closest(VIEW)) touchedAt = now; } catch (_) { /* a hint only */ }
  }
  ['pointerdown', 'pointermove', 'mousedown', 'touchstart', 'touchmove', 'wheel', 'keydown'].forEach(function (type) {
    doc.addEventListener(type, touched, { capture: true, passive: true });
  });
  // What is typed lives here, so it survives the Call Center drawing itself again.
  ['input', 'change'].forEach(function (type) {
    doc.addEventListener(type, function (ev) {
      var t = ev && ev.target, box = t && typeof t.closest === 'function' ? t.closest('[data-lw-in]') : null;
      if (box && box.closest(VIEW)) keep(box);
    });
  });
  if (typeof w.addEventListener === 'function') {
    ['nbd:data-refreshed', 'nbd:view-entered', 'nbd:flags-loaded', 'nbd:company-profile-loaded', 'nbd:attention-loaded'].forEach(function (name) {
      w.addEventListener(name, function () { sync(); schedule(); });
    });
  }
  // leadsChanged fires just before the board draws its columns again: wait for that.
  doc.addEventListener('leadsChanged', schedule);
  doc.addEventListener('visibilitychange', function () { if (!doc.hidden) schedule(); });
  setInterval(function () { if (!doc.hidden) refresh(); }, 60000);
  // A card drawn after the last paint (a column redrawn, a list page turned) gets its chip on the next frame.
  var queued = false;
  try {
    new MutationObserver(function () {
      if (queued) return;
      queued = true;
      (w.requestAnimationFrame || setTimeout)(function () { queued = false; paint(); });
    }).observe(doc.body, { childList: true, subtree: true });
  } catch (_) { /* no observer: the events and the minute tick still paint */ }
  var tries = 0;
  (function kick() {
    if (w._leadsLoaded === true) { refresh(); return; }
    if (++tries < 120) setTimeout(kick, 500);
  })();
})(typeof window !== 'undefined' ? window : null);
