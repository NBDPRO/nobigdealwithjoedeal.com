/**
 * call-outcomes.js: one tap on a call says how it went (flag callOutcomes, off unless it is switched
 * on; 2026-12-29). Talked, left voicemail, no answer, wrong number, booked, not interested, or call
 * back with a day. Shown on each call in the Call Center (call-center-view.js) and in Calls on the
 * customer page (customer-calls.js).
 *
 * Only a person's tap saves one. The AI notes never do; their follow-up date only fills in the day of
 * a call back, which is saved when the person presses Save. The server writes it (callCenterAction
 * `outcome`: phone_calls is server-written and it re-checks who may act), brings "last contact" up to
 * the time of the call, and makes the usual "Call back" follow-up. Nothing is sent to anyone.
 *
 * Loaded only with the flag on: dark-features.js on the dashboard, customer-calls.js on the customer page.
 */
(function (root) {
  'use strict';

  var FLAG = 'callOutcomes';
  var CHOICES = [
    ['talked', 'Talked'], ['voicemail', 'Left voicemail'], ['no_answer', 'No answer'], ['wrong_number', 'Wrong number'],
    ['booked', 'Booked'], ['not_interested', 'Not interested'], ['callback', 'Call back']
  ];
  function label(kind) { var h = CHOICES.filter(function (c) { return c[0] === kind; })[0]; return h ? h[1] : ''; }
  function isYmd(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
  function addDays(ymd, n) { var p = ymd.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10); }
  function dayText(ymd) { var p = ymd.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }); }
  /** The day a call back starts on: the follow-up date already on the call when it is still ahead, else tomorrow. */
  function startDay(c, today) { var f = c && c.followUpDate; return isYmd(f) && f >= today ? f : addDays(today, 1); }
  /** What a saved outcome says, or ''. */
  function savedText(o) {
    var t = o ? label(o.kind) : '';
    return t && o.kind === 'callback' && isYmd(o.dueYmd) ? t + ' ' + dayText(o.dueYmd) : t;
  }
  /** Same roles as callCenterAction (functions/call-center.js), which checks again. */
  function canAct(c, claims, uid) {
    var cl = claims || {};
    if (!c || !c.id || cl.role === 'viewer' || c.channel === 'text' || c.mergedInto || c.status === 'personal') return false;
    return cl.role === 'admin' || (!!uid && uid === c.userId) || !!(cl.companyId && cl.companyId === c.companyId && (cl.role === 'company_admin' || cl.role === 'manager'));
  }

  var pure = { FLAG: FLAG, CHOICES: CHOICES, label: label, startDay: startDay, savedText: savedText, canAct: canAct, addDays: addDays };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document || root.NBDCallOutcomes) return;

  var doc = root.document;
  var seen = {};   // call id -> { call, done } as last drawn
  var ui = {};     // call id -> { open, day, busy, msg }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'); }
  function on() { return !!(root.NBDFlags && root.NBDFlags.enabled && root.NBDFlags.enabled(FLAG)); }
  function todayYmd() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  function me() { return root.auth && root.auth.currentUser && root.auth.currentUser.uid; }

  function inner(c) {
    var s = ui[c.id] || {}, saved = c.callOutcome, dis = s.busy ? ' disabled' : '', id = esc(c.id);
    var msg = '<div class="co-msg" role="status">' + esc(s.msg || '') + '</div>';
    if (saved && !s.open) {
      return '<div class="co-line"><span>How it went: <b>' + esc(savedText(saved)) + '</b></span>' +
        '<button type="button" class="btn btn-ghost co-btn" data-co-act="open" data-co-id="' + id + '"' + dis + '>Change</button></div>' + msg;
    }
    var out = '<div class="co-head">How did the call go?</div><div class="co-picks" role="group" aria-label="How did the call go?">' +
      CHOICES.map(function (k) {
        var cur = s.day ? k[0] === 'callback' : !!(saved && saved.kind === k[0]);
        return '<button type="button" class="btn btn-ghost co-btn' + (cur ? ' is-on' : '') + '" aria-pressed="' + cur + '" data-co-act="pick" data-co-kind="' + k[0] + '" data-co-id="' + id + '"' + dis + '>' + k[1] + '</button>';
      }).join('') + '</div>';
    if (s.day) {
      out += '<div class="co-day"><label>Call back on <input type="date" data-co-day="' + id + '" min="' + todayYmd() + '" value="' + esc(s.day) + '"' + dis + '></label>' +
        '<button type="button" class="btn btn-orange co-btn" data-co-act="save" data-co-id="' + id + '"' + dis + '>Save</button></div>';
    }
    return out + msg;
  }
  function paint(id) {
    var v = seen[id];
    if (v) doc.querySelectorAll('[data-co="' + root.CSS.escape(id) + '"]').forEach(function (el) { el.innerHTML = inner(v.call); });
  }
  /** The block for one call, or '' when the flag is off or this person may not act on it. done() runs after a save. */
  function row(c, done) {
    if (!on() || !canAct(c, root._userClaims, me())) return '';
    seen[c.id] = { call: c, done: done };
    return '<div class="co-box" data-co="' + esc(c.id) + '">' + inner(c) + '</div>';
  }

  async function callable(data) {
    if (!root._functions || !root._httpsCallable) {
      var mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      root._functions = mod.getFunctions();
      root._httpsCallable = mod.httpsCallable;
    }
    var res = await root._httpsCallable(root._functions, 'callCenterAction')(data);
    return (res && res.data) || {};
  }
  async function save(id, kind, day) {
    var v = seen[id], s = ui[id] = ui[id] || {};
    if (!v || s.busy) return;
    s.busy = true; s.msg = 'Saving…'; paint(id);
    try {
      var r = await callable(Object.assign({ id: id, action: 'outcome', outcome: kind }, day ? { dueYmd: day } : {}));
      var c = v.call, was = c.callOutcome;
      c.callOutcome = r.callOutcome || { kind: kind, dueYmd: day || null };
      if (r.handled) c.handledAtMs = c.handledAtMs || Date.now();   // a promise task marks its call handled (server)
      else if (day) c.snoozeUntilYmd = day > todayYmd() ? day : null;
      var lead = r.lastContactedAtMs && (root._leads || []).filter(function (l) { return l && l.id === c.leadId; })[0];
      if (lead) { lead.lastContactedAt = r.lastContactedAtMs; lead.lastContactType = 'call'; }
      ui[id] = { msg: kind === 'callback' ? 'Saved. It comes back as a follow-up that day.' : was && was.kind === 'callback' ? 'Saved. The call back you set before stays on your list until you finish it.' : '' };
      paint(id);
      if (typeof v.done === 'function') v.done();
    } catch (e) {
      s.busy = false; s.msg = (e && e.message) || 'That did not save. Try again.';
      paint(id);
    }
  }

  doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-co-act]') : null;
    if (!b) return;
    var id = b.getAttribute('data-co-id'), a = b.getAttribute('data-co-act'), v = seen[id];
    if (!v) return;
    var s = ui[id] = ui[id] || {};
    if (a === 'open') { s.open = true; s.msg = ''; paint(id); return; }
    if (a === 'save') {
      if (!isYmd(s.day) || s.day < todayYmd()) { s.msg = 'Pick today or a later day.'; paint(id); return; }
      save(id, 'callback', s.day);
      return;
    }
    var kind = b.getAttribute('data-co-kind');
    if (kind === 'callback') { s.day = s.day || startDay(v.call, todayYmd()); s.msg = ''; paint(id); return; }
    s.day = ''; save(id, kind);
  });
  doc.addEventListener('change', function (e) {
    var id = e.target && e.target.getAttribute && e.target.getAttribute('data-co-day');
    if (id && ui[id]) ui[id].day = e.target.value || ui[id].day;
  });

  root.NBDCallOutcomes = Object.assign({ row: row }, pure);
  // The calls may already be on screen: ask them to draw again with the buttons.
  try { root.dispatchEvent(new CustomEvent('nbd:call-outcomes-ready')); } catch (_) { /* nothing on screen yet */ }
})(typeof window !== 'undefined' ? window : null);
