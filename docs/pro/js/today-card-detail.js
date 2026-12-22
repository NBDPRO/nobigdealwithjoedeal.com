/**
 * today-card-detail.js - an opened card on Home's Today list (Jo, 2026-12-03:
 * "click a card and open it and see more details in depth right there").
 *
 * A lazy bundle (today-home.js registers 'todaydetail' and loads it on the
 * first tap): nothing here runs at boot. today-home.js keeps which card is open
 * and moves this panel across its repaints (a playing recording keeps playing).
 *
 * The panel shows, from what Home already holds (no new list reads):
 *   - the AI next step with its one-tap button (next-step-logic.js decides,
 *     next-step-actions.js acts, with the same gates as the Call Center)
 *   - the customer: stage, address, last contact, follow-up, estimate, money owed, notes
 *   - each recent call: when, which way, how long, the full AI notes, every
 *     promise, Play (the recording, fetched from Storage on the tap) and the transcript
 * Recordings are fetched only on Play. Nothing is sent from here.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDTodayDetail) return;
  var w = window, doc = document;
  var STORAGE_SDK = '/assets/vendor/firebase/10.12.2/firebase-storage.js';
  var MAPS = 'https://www.google.com/maps/search/?api=1&query=';
  var MAX_CALLS = 5;
  var blobs = {};       // call id → object URL of its recording (this session)
  var sched = '';       // the card key whose date box is open

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function isViewer() { return ((w._userClaims || {}).role || '') === 'viewer'; }
  function tsMs(v) { if (!v) return 0; if (typeof v === 'number') return v; if (typeof v.toMillis === 'function') return v.toMillis(); if (typeof v.seconds === 'number') return v.seconds * 1000; var t = Date.parse(v); return isFinite(t) ? t : 0; }
  function today() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  function day(ms) { return ms ? new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : ''; }
  function when(ms) { return ms ? new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
  function dur(sec) { var s = Math.round(Number(sec) || 0); return s ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : ''; }
  function digits(v) { var d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : ''; }
  function leadOf(id) { return id ? (w._leads || []).filter(function (l) { return l && l.id === id; })[0] || null : null; }
  function nameOf(l) { return l ? (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer') : ''; }

  // Every list a Today card can come from (today-plan.js), nested calls included.
  function rowFor(p, key) {
    if (!p || !key) return null;
    var lists = [p.appointments, p.calls, p.promises, p.promised, p.estimates, p.money, p.waitingPeople, p.waiting, p.stalled];
    for (var i = 0; i < lists.length; i++) {
      var L = lists[i] || [];
      for (var j = 0; j < L.length; j++) {
        if (L[j] && L[j].key === key) return L[j];
        var pc = (L[j] && L[j].phoneCalls) || [];
        for (var k = 0; k < pc.length; k++) if (pc[k].key === key) return pc[k];
      }
    }
    return null;
  }
  // The card's own open calls first, then the customer's other recent calls.
  function callsFor(r) {
    var HA = w.NBDHomeAttention, rows = (HA && HA.lastRows) || [];
    var ids = {};
    (r.callIds || []).forEach(function (id) { ids[id] = 1; ids['text:' + id] = 1; });
    (r.phoneCalls || []).forEach(function (u) { (u.callIds || []).forEach(function (id) { ids[id] = 1; ids['text:' + id] = 1; }); });
    var ph = digits(r.phone);
    var out = rows.filter(function (c) { return c && (ids[c.id] || (r.leadId && c.leadId === r.leadId) || (!r.leadId && ph && c.phoneDigits === ph)); });
    out.sort(function (a, b) { return (b.startedAtMs || 0) - (a.startedAtMs || 0); });
    return out;
  }

  // ── the next step ────────────────────────────────────────────────────
  function stepFor(r, lead, calls) {
    var NS = w.NBDNextStep;
    if (!NS || isViewer()) return null;
    return NS.forPerson(lead, calls.filter(function (c) { return c.channel !== 'text'; }), Date.now(), today());
  }
  function telOf(r, lead) { var d = digits(r.phone) || digits(lead && (lead.phone || lead.altPhone)); return d ? '+1' + d : ''; }
  function nextHtml(key, r, lead, s) {
    var NS = w.NBDNextStep;
    var d = s && NS ? NS.describe(s, today()) : null;
    if (!d) return '';
    var t = telOf(r, lead), label = esc(d.icon + ' ' + d.label), go;
    if (sched === key) {
      var v = s.by ? s.by + 'T10:00' : '';
      go = '<div class="tdd-sched"><label class="tdd-when">When <input type="datetime-local" data-tdd-when value="' + esc(v) + '"></label>' +
        '<button type="button" class="tp-btn tp-go" data-tdd="save" data-arg="' + esc(s.action) + '">Save to calendar</button>' +
        '<button type="button" class="tp-btn" data-tdd="cancel">Cancel</button></div>';
    } else if ((s.action === 'call_back' || s.action === 'follow_up_estimate') && t) go = '<a class="tp-btn tp-go" href="tel:' + t + '">' + label + '</a>';
    else if (s.action === 'text_back' && t) go = '<a class="tp-btn tp-go" href="sms:' + t + '">' + label + '</a>';
    else go = '<button type="button" class="tp-btn tp-go" data-tdd="next" data-arg="' + esc(s.action) + '">' + label + '</button>';
    return '<div class="tdd-next' + (d.due.state ? ' tdd-' + d.due.state : '') + '"><div class="tdd-hd"><span class="tdd-tag">Next step</span>' + (d.due.text ? '<span class="tdd-due">' + esc(d.due.text) + '</span>' : '') + '</div>' +
      (d.why ? '<div class="tdd-why">' + esc(d.why) + '</div>' : '') + go + '</div>';
  }

  // ── the customer ─────────────────────────────────────────────────────
  function snapHtml(r, lead, p) {
    if (!lead) return '';
    var M = w.STAGE_META || {}, st = lead.stage ? ((M[lead.stage] && M[lead.stage].label) || lead.stage) : '';
    var facts = [];
    if (st) facts.push(['Stage', esc(st)]);
    if (lead.address) facts.push(['Address', '<a href="' + MAPS + encodeURIComponent(lead.address) + '" target="_blank" rel="noopener">' + esc(lead.address) + '</a>']);
    var ph = digits(lead.phone);
    if (ph) facts.push(['Phone', '<a href="tel:+1' + ph + '">(' + ph.slice(0, 3) + ') ' + ph.slice(3, 6) + '-' + ph.slice(6) + '</a>']);
    var lc = tsMs(lead.lastContactedAt);
    if (lc) facts.push(['Last contact', esc(day(lc))]);
    if (lead.followUp) facts.push(['Follow-up', esc(lead.followUp)]);
    var est = (w._estimates || []).filter(function (e) { return e && e.leadId === lead.id; });
    est.sort(function (a, b) { return tsMs(b.updatedAt || b.createdAt) - tsMs(a.updatedAt || a.createdAt); });
    var P = w.NBDTodayPlan;
    if (est.length) {
      var tot = Number(est[0].total);
      facts.push(['Estimate', (tot > 0 && P && P.fmtCents ? '<span class="ui-money">' + esc(P.fmtCents(Math.round(tot * 100))) + '</span> · ' : '') + esc(day(tsMs(est[0].updatedAt || est[0].createdAt)) || 'saved')]);
    }
    var owed = ((p && p.money) || []).filter(function (m) { return m.leadId === lead.id && m.kind !== 'deposit' && m.cents > 0; }).reduce(function (a, m) { return a + m.cents; }, 0);
    if (owed && P && P.fmtCents) facts.push(['Owes', '<span class="ui-money">' + esc(P.fmtCents(owed)) + '</span>']);
    var notes = typeof lead.notes === 'string' ? lead.notes.trim() : '';
    return '<div class="tdd-snap"><dl class="tdd-facts">' + facts.map(function (f) { return '<dt>' + f[0] + '</dt><dd>' + f[1] + '</dd>'; }).join('') + '</dl>' +
      (notes ? '<div class="tdd-notes">' + esc(notes.slice(0, 280)) + (notes.length > 280 ? '…' : '') + '</div>' : '') +
      '<a class="tp-btn" href="/pro/customer.html?id=' + encodeURIComponent(lead.id) + '">Open customer page</a></div>';
  }

  // ── each call ────────────────────────────────────────────────────────
  function callHtml(c) {
    var text = c.channel === 'text';
    var head = [text ? 'Texts' : c.direction === 'outbound' ? 'You called' : c.direction === 'inbound' ? 'They called' : 'Call', when(c.startedAtMs), text ? '' : dur(c.durationSec)].filter(Boolean).join(' · ');
    var tags = (c.urgent ? '<b class="tp-hot">urgent</b> ' : '') + (c.handledAtMs ? '<span class="tdd-done">handled</span> ' : '');
    var proms = (c.promises || []).filter(function (x) { return x && x.text; });
    // Stored promises carry `due` (call-center-logic.js sanitizeNotes); `dueYmd`
    // is kept for older shapes. "them" promises are the caller's, not yours.
    var pdue = function (x) { return x.due || x.dueYmd || ''; };
    return '<div class="tdd-call" data-tdd-call="' + esc(c.id) + '"><div class="tdd-call-hd">' + tags + esc(head) + '</div>' +
      (c.summary ? '<div class="tdd-sum">' + esc(c.summary) + '</div>' : (c.status === 'noted' ? '' : '<div class="tdd-sum tp-dim">Notes are not ready yet.</div>')) +
      (proms.length ? '<ul class="tdd-proms">' + proms.map(function (x) { return '<li>' + (x.who === 'them' ? '<span class="tp-dim">They said:</span> ' : '') + esc(x.text) + (pdue(x) ? ' <span class="tp-dim">by ' + esc(pdue(x)) + '</span>' : '') + '</li>'; }).join('') + '</ul>' : '') +
      (!text && c.storagePath ? '<button type="button" class="tp-btn" data-tdd="play" data-id="' + esc(c.id) + '">▶ Play</button><div class="tdd-audio" data-tdd-audio="' + esc(c.id) + '"></div>' : '') +
      (c.transcript ? '<details class="tdd-tx"><summary>Transcript</summary><div class="tdd-tx-body">' + esc(c.transcript) + '</div></details>' : '') +
      '</div>';
  }

  // The whole panel for one card, or '' when the card names no one to show.
  function html(key, p) {
    var r = rowFor(p, key);
    if (!r) return '';
    var lead = leadOf(r.leadId);
    var calls = callsFor(r);
    if (!lead && !calls.length) return '';
    var shown = calls.slice(0, MAX_CALLS);
    var more = calls.length > MAX_CALLS ? '<button type="button" class="tp-more" data-tp-act="goto" data-tp-key="calls">' + (calls.length - MAX_CALLS) + ' more in the Call Center</button>' : '';
    return '<div class="tdd" data-tdd-root="' + esc(key) + '">' +
      '<div data-tdd-next>' + nextHtml(key, r, lead, stepFor(r, lead, calls)) + '</div>' +
      '<div class="tdd-status tp-sub" data-tdd-status role="status"></div>' +
      snapHtml(r, lead, p) +
      (shown.length ? '<div class="tdd-calls"><div class="tdd-label">' + (shown.length === 1 ? 'Call' : 'Recent calls') + '</div>' + shown.map(callHtml).join('') + more + '</div>' : '') +
      '</div>';
  }

  // ── taps inside an open panel ────────────────────────────────────────
  function ctx(el) {
    var root = el.closest('[data-tdd-root]');
    if (!root) return null;
    var key = root.getAttribute('data-tdd-root');
    var p = w.NBDToday && w.NBDToday.last ? w.NBDToday.last() : null;
    var r = rowFor(p, key);
    if (!r) return null;
    var lead = leadOf(r.leadId), calls = callsFor(r);
    return { root: root, key: key, p: p, r: r, lead: lead, calls: calls, s: stepFor(r, lead, calls) };
  }
  function say(x, t) { var s = x.root.querySelector('[data-tdd-status]'); if (s) s.textContent = t || ''; }
  // Repaint the next-step box only (the calls below, and a playing recording, stay put).
  function repaintNext(x) { var n = x.root.querySelector('[data-tdd-next]'); if (n) n.innerHTML = nextHtml(x.key, x.r, x.lead, x.s); }

  async function play(x, id) {
    var c = x.calls.filter(function (k) { return k.id === id; })[0];
    var slot = x.root.querySelector('[data-tdd-audio="' + id.replace(/"/g, '') + '"]');
    if (!c || !slot || !c.storagePath) return;
    if (!blobs[id]) {
      say(x, 'Loading recording…');
      try {
        var st = await import(STORAGE_SDK);
        blobs[id] = URL.createObjectURL(await st.getBlob(st.ref(w.storage, c.storagePath)));
        say(x, '');
      } catch (e) { say(x, 'Could not load the recording' + (e && e.message ? ': ' + e.message : '') + '.'); return; }
    }
    slot.innerHTML = '';
    var a = doc.createElement('audio');
    a.controls = true; a.preload = 'auto'; a.src = blobs[id]; a.setAttribute('aria-label', 'Call recording');
    slot.appendChild(a);
    a.play().catch(function () {});
  }

  async function onTap(b) {
    var x = ctx(b);
    if (!x) return;
    var a = b.getAttribute('data-tdd');
    if (a === 'play') { play(x, b.getAttribute('data-id') || ''); return; }
    if (isViewer() || !x.s) return;
    var NA = w.NBDNextStepActions;
    if (!NA) { say(x, 'That could not load. Try again in a moment.'); return; }
    if (a === 'cancel') { sched = ''; repaintNext(x); return; }
    if (a === 'next') {
      var res = await NA.run({ action: b.getAttribute('data-arg'), leadId: x.r.leadId || null, lead: x.lead, phone: telOf(x.r, x.lead), say: function (t) { say(x, t); } });
      if (res === 'schedule') { sched = x.key; repaintNext(x); }
      if (res === 'needs_lead') say(x, 'File this call on a customer first (Call Center), then tap again.');
      return;
    }
    if (a === 'save') {
      var box = x.root.querySelector('[data-tdd-when]');
      var at = box && box.value ? String(box.value) : '';
      b.disabled = true;
      say(x, 'Saving…');
      try {
        var done = await NA.addEvent({ leadId: x.r.leadId, lead: x.lead, why: x.s.why }, at, b.getAttribute('data-arg'));
        // The follow-up date quiets the lead's rules until the appointment; a call
        // step stays until the call is marked Handled (the card's own button).
        var D = w.NBDFollowUpDeck;
        if (x.lead && D && typeof D.setFollowUp === 'function') {
          try { await D.setFollowUp(x.lead, at.slice(0, 10)); } catch (_) { done += ' The follow-up date did not save; set it on their page.'; }
        }
        if (x.s.source === 'call') done += ' Tap ✓ Handled when this call is done.';
        sched = '';
        x.s = stepFor(x.r, x.lead, x.calls);
        repaintNext(x);
        say(x, done);
      } catch (e) {
        b.disabled = false;
        say(x, (e && e.message) || 'Could not save it. Try again.');
      }
    }
  }
  doc.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('[data-tdd]') : null;
    if (b) onTap(b).catch(function (e) { console.warn('[today-detail] tap failed', e); });
  });

  // today-home.js calls this after every repaint while a card is open. The
  // panel already on screen moves into the new row (a playing recording keeps
  // playing); otherwise it is built fresh. Returns the key still open, or ''.
  function paint(el, keep, key, node, p) {
    if (!node) return '';
    var reuse = !!(keep && keep.getAttribute('data-tdd-root') === key);
    var h = reuse ? '' : html(key, p);
    if (!reuse && !h) {
      if (typeof w.showToast === 'function') w.showToast('Nothing more to show for this one', 'info');
      return '';
    }
    node.classList.add('tp-open');
    var m = node.querySelector('.tp-main');
    if (m) m.setAttribute('aria-expanded', 'true');
    if (reuse) node.appendChild(keep); else node.insertAdjacentHTML('beforeend', h);   // built escaped above
    return key;
  }

  // The next step's brain and its buttons are the Call Center's own files,
  // fetched here (not at boot). When they arrive, the open panel's next-step
  // box fills in; the calls below it are left alone.
  var NEXT_FILES = ['/pro/js/next-step-logic.js?v=5', '/pro/js/next-step-actions.js?v=3'];
  (function loadNext() {
    var SL = w.ScriptLoader;
    if (isViewer() || (w.NBDNextStep && w.NBDNextStepActions) || !SL || typeof SL.load !== 'function') return;
    Promise.all(NEXT_FILES.map(function (f) { return SL.load(f); })).then(function () {
      var root = doc.querySelector ? doc.querySelector('[data-tdd-root]') : null;
      var x = root && root.getAttribute('data-tdd-root') ? ctx(root) : null;
      if (x) repaintNext(x);
    }, function () { /* no next step in the panel; the rest still shows */ });
  })();

  w.NBDTodayDetail = { html: html, paint: paint, _rowFor: rowFor, _callsFor: callsFor };
})();
