/**
 * customer-calls.js — "Calls" section on the customer card (2026-09-26).
 *
 * Lists the Thursday (Bland AI receptionist) calls attached to this lead:
 * when, how long, what the caller wanted, URGENT / possible-match chips, the
 * transcript, and the recording. Server side: functions/integrations/thursday.js
 * (vault: documentation/architecture/THURSDAY-BLAND-2026-09-26.md).
 *
 *   - Reads thursday_calls with the repo's two-scope shape (own userId always;
 *     companyId added for company_admin / manager / viewer), matching the
 *     firestore.rules read on that collection.
 *   - The recording is never a URL: getThursdayRecording streams it as base64,
 *     played from a blob: URL (CSP media-src 'self' blob:).
 *   - A possible-match call shows "Yes, it's them" / "Not them — new lead",
 *     which go through the thursdayCallAction callable (viewers are refused
 *     there; the buttons are hidden for them here too).
 *
 * Phone calls (2026-10-01): Jo's own calls recorded by Cube ACR and filed by
 * functions/call-center.js into phone_calls (matched to this lead by phone
 * number) list here too, newest first alongside Thursday's. Their audio sits
 * in Storage calls/{owner}/cube-acr/ (owner-only read) and plays through
 * getBlob → blob: URL, never a download link.
 *
 * No inline handlers (CSP script-src-attr 'none'): one delegated listener.
 */
(function () {
  'use strict';

  var LOADED = window.__NBD_LOADED = window.__NBD_LOADED || {};
  if (LOADED['customer-calls']) return;
  LOADED['customer-calls'] = true;
  if (!/\/pro\/customer(?:\.html)?$/.test(window.location.pathname || '')) return;

  var FUNCTIONS_SDK = '/assets/vendor/firebase/10.12.2/firebase-functions.js';
  var calls = [];
  // Texts from Jo's phone (functions/text-inbox.js → phone_texts), 2026-10-01.
  var texts = [];
  var failed = [];   // what the last load could not read, by name (the Conversation section says so)
  var blobUrls = {};

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  }
  function toDate(v) {
    if (!v) return null;
    if (typeof v.toDate === 'function') return v.toDate();
    var d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  function fmtDur(sec) {
    var s = Math.max(0, Math.round(Number(sec) || 0));
    return Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's';
  }
  function claims() { return window._userClaims || {}; }
  function isViewer() { return claims().role === 'viewer'; }
  // Call to Close P0 (2026-11-09): may this card offer "Draft from this call"?
  // 'draft' | 'confirm' (auto-matched or a shared number: a person files it
  // first) | ''. Mirrors functions/call-brief-logic.js canActOnCall +
  // humanFiledProblem; the server re-checks both.
  function briefGate(c) {
    var cl = claims(), me = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    if (isViewer() || !(cl.role === 'admin' || me === c.userId || (cl.companyId && cl.companyId === c.companyId && (cl.role === 'company_admin' || cl.role === 'manager')))) return '';
    if (c.status !== 'noted' || !c.transcript || c.callType === 'personal' || c.callType === 'spam') return '';
    return !c.leadId || (c.alternateLeadIds || []).length || !(c.attachedBy || c.movedBy) ? 'confirm' : 'draft';
  }
  // P1: "Transcribe now" on a stored call with no transcript, same roles
  // (functions/call-transcribe-now.js re-checks). P2: not while the call's
  // tenant feed is off (txOff, kept by call-center.js syncTenantTxFlags).
  function txGate(c) {
    var cl = claims(), me = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    return !isViewer() && (cl.role === 'admin' || me === c.userId || !!(cl.companyId && cl.companyId === c.companyId && (cl.role === 'company_admin' || cl.role === 'manager'))) && c.status === 'stored' && !!c.storagePath && !c.transcript && !c.txOff;
  }

  async function callable(name, data) {
    if (!window._functions || !window._httpsCallable) {
      var mod = await import(FUNCTIONS_SDK);
      window._functions = mod.getFunctions();
      window._httpsCallable = mod.httpsCallable;
    }
    var res = await window._httpsCallable(window._functions, name)(data);
    return res && res.data;
  }

  function root() { return document.getElementById('callsList'); }

  // This customer's 10-digit number, the key functions/call-center.js stamps on
  // every phone_calls doc (phoneDigits). '' when the lead has no usable number.
  function leadDigits() {
    var L = window._leadDoc || {};
    var d = String(L.phoneDigits || L.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    return /^\d{10}$/.test(d) ? d : '';
  }

  async function fetchCalls(leadId) {
    var db = window.db, auth = window.auth;
    var uid = auth && auth.currentUser && auth.currentUser.uid;
    var c = claims();
    // A viewer reads no call (firestore.rules, Call to Close Q11, 2026-11-09:
    // phone_calls, then thursday_calls); render() says why.
    if (!db || !uid || (c.role || '') === 'viewer') return [];
    // Own rows always; the company's too for its admins and managers (a viewer has already left).
    function scoped(field, value) {
      var out = [[window.where(field, '==', value), window.where('userId', '==', uid)]];
      if (/^(company_admin|manager)$/.test(c.role || '') && c.companyId) out.push([window.where(field, '==', value), window.where('companyId', '==', c.companyId)]);
      return out;
    }
    var scopes = scoped('leadId', leadId);
    var byId = {};
    var sources = [['thursday_calls', 'thursday'], ['phone_calls', 'phone']];
    for (var k = 0; k < sources.length; k++) {
      for (var i = 0; i < scopes.length; i++) {
        try {
          var q = window.query.apply(null, [window.collection(db, sources[k][0])].concat(scopes[i]));
          var snap = await window.getDocs(q);
          snap.docs.forEach(function (d) { byId[sources[k][1] + ':' + d.id] = Object.assign({ _id: d.id, _kind: sources[k][1] }, d.data()); });
        } catch (e) {
          console.warn('[calls] read failed', sources[k][0], e && e.code);
          failed.push(k ? 'recorded calls' : 'calls the phone assistant took');
        }
      }
    }
    // Calls matched by NUMBER (approved additive feature, CRM audit
    // 2026-11-06, CU-F06): most recorded calls carry leadId null, so the
    // leadId queries above missed them. Read-only, same two scopes the rules
    // allow, and only calls not already attached to a DIFFERENT customer —
    // a shared household number never claims someone else's call.
    var pd = leadDigits();
    if (pd) {
      var pScopes = scoped('phoneDigits', pd);
      for (var j = 0; j < pScopes.length; j++) {
        try {
          var pq = window.query.apply(null, [window.collection(db, 'phone_calls')].concat(pScopes[j]).concat(window.limit ? [window.limit(50)] : []));
          var psnap = await window.getDocs(pq);
          psnap.docs.forEach(function (d) {
            var data = d.data() || {};
            if (data.leadId && data.leadId !== leadId) return;
            var key = 'phone:' + d.id;
            if (!byId[key]) byId[key] = Object.assign({ _id: d.id, _kind: 'phone', _byNumber: !data.leadId }, data);
          });
        } catch (e) {
          console.warn('[calls] by-number read failed', e && e.code);
        }
      }
      // Thursday calls from this number (gap 2026-12-11 #7): a call Thursday
      // could not file (an unclear match, an adjuster, a hang-up) carries no
      // leadId, and its phone_calls copy was dropped below as a duplicate of a
      // thursday_calls row that was never read. Read thursday_calls by the
      // caller's number too, same rules: never a call filed on someone else.
      var tScopes = scoped('fromDigits', pd);
      for (var t = 0; t < tScopes.length; t++) {
        try {
          var tq = window.query.apply(null, [window.collection(db, 'thursday_calls')].concat(tScopes[t]).concat(window.limit ? [window.limit(50)] : []));
          var tsnap = await window.getDocs(tq);
          tsnap.docs.forEach(function (d) {
            var data = d.data() || {};
            if (data.leadId && data.leadId !== leadId) return;
            var key = 'thursday:' + d.id;
            if (!byId[key]) byId[key] = Object.assign({ _id: d.id, _kind: 'thursday', _byNumber: !data.leadId }, data);
          });
        } catch (e) {
          console.warn('[calls] Thursday by-number read failed', e && e.code);
        }
      }
    }
    // A merged redial (Call to Close P2) shows through its first call. A
    // Thursday call's phone_calls projection (source 'thursday', roadmap step
    // 17C) is already here from thursday_calls: one row, not two. A copy whose
    // Thursday doc could not be read stays, so the call is never lost.
    Object.keys(byId).forEach(function (k) {
      var copy = byId[k], t = copy._kind === 'phone' && copy.source === 'thursday' ? byId['thursday:' + copy.thursdayDocId] : null;
      if (t) t._copy = copy;
    });
    return Object.keys(byId).map(function (k) { return byId[k]; }).filter(function (x) { return !x.mergedInto && !(x._kind === 'phone' && x.source === 'thursday' && (!x.thursdayDocId || byId['thursday:' + x.thursdayDocId])); }).sort(function (a, b) {
      return callTime(b) - callTime(a);
    });
  }

  function callTime(c) {
    if (c._kind === 'phone') return Number(c.startedAtMs) || 0;
    var d = toDate(c.startedAt) || toDate(c.createdAt);
    return d ? d.getTime() : 0;
  }
  function fmtPhone(d) {
    var s = String(d || '');
    return /^\d{10}$/.test(s) ? '(' + s.slice(0, 3) + ') ' + s.slice(3, 6) + '-' + s.slice(6) : s;
  }

  function chip(text, bg, fg) {
    return '<span style="display:inline-block;font-size:10px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:2px 7px;border-radius:999px;background:' +
      bg + ';color:' + fg + ';margin-right:4px;">' + esc(text) + '</span>';
  }

  var TYPE_LABEL = {
    new_lead: 'New lead', existing_customer: 'Existing customer', adjuster: 'Adjuster', supplier_sub: 'Supplier / sub',
    job_seeker: 'Job seeker', spam: 'Spam', test: 'Test', silent: 'Silent', unknown: 'Needs review',
  };

  // "How did the call go?" (js/call-outcomes.js, flag callOutcomes): fetched only with the flag on, then
  // drawn on each call. A Thursday call saves on its phone_calls copy, so it shows once that copy is read.
  function outcomeRow(c) {
    var O = window.NBDCallOutcomes, copy = c._kind === 'phone' ? c : c._copy;
    return O && copy ? O.row(Object.assign(copy, { id: copy._id }), render) : '';
  }
  function loadOutcomes() {
    var F = window.NBDFlags, SL = window.ScriptLoader;
    if (window.NBDCallOutcomes || !(F && F.enabled && F.enabled('callOutcomes')) || !(SL && SL.load)) return;
    SL.load('/pro/css/call-outcomes.css?v=1'); SL.load('/pro/js/call-outcomes.js?v=1');
  }
  window.addEventListener('nbd:flags-loaded', loadOutcomes);
  window.addEventListener('nbd:call-outcomes-ready', function () { if (calls.length) render(); });
  loadOutcomes();

  // A Cube ACR call: Jo's own phone, either direction.
  function renderPhoneCall(c) {
    var id = 'phone:' + c._id;
    var when = c.startedAtMs ? new Date(c.startedAtMs) : null;
    var dir = c.direction === 'outbound' ? '↗ Outgoing' : c.direction === 'inbound' ? '↙ Incoming' : 'Call';
    var chips = chip(dir, 'var(--s3,rgba(255,255,255,.08))', 'var(--m,#9ca3af)');
    if (c._byNumber) chips += chip('Matched by number', 'var(--s3,rgba(255,255,255,.08))', 'var(--m,#9ca3af)');
    if ((c.alternateLeadIds || []).length) chips += chip('Number on ' + (c.alternateLeadIds.length + 1) + ' customers', '#78350f', '#fde68a');
    var who = c.contactName || fmtPhone(c.phoneDigits) || 'Phone call';
    var summary = c.summary || (c.transcript ? '' : c.status === 'short' ? 'Short call (under 15 seconds).' : 'Recorded on your phone. Notes appear here once it is transcribed.');
    if (c.urgent) chips += chip('Urgent', '#7f1d1d', '#fecaca');
    if (c.mergedFrom) chips += chip('Merged with the redial', 'var(--s3,rgba(255,255,255,.08))', 'var(--m,#9ca3af)');
    // AI notes (functions/call-center.js stage 2): who promised what.
    var promises = Array.isArray(c.promises) ? c.promises : [];
    var promisesHtml = promises.length ? '<ul class="pc-promises">' + promises.map(function (p) {
      return '<li class="pc-promise pc-promise-' + (p.who === 'jo' ? 'jo' : 'them') + '"><span class="pc-promise-who">' + (p.who === 'jo' ? 'You' : 'They') + '</span> ' +
        esc(p.text) + (p.due ? ' <span class="pc-meta">by ' + esc(p.due) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '';
    if (c.followUpDate) promisesHtml += '<div class="pc-meta pc-follow">Follow up ' + esc(c.followUpDate) + '</div>';
    if (c.handledAtMs) chips += chip('Handled', '#14532d', '#bbf7d0');
    // ✓ Handled and "Wrong customer → move to…" (2026-10-03) go through the
    // callCenterAction callable (phone_calls is server-written; the move
    // re-checks both customers are in the caller's company).
    var acts = c.storagePath ? '<button type="button" class="btn pc-play" data-calls-act="play" data-call-id="' + esc(id) + '">▶ Play recording</button>' : '';
    if (!isViewer()) {
      acts += '<button type="button" class="btn pc-play" data-calls-act="' + (c.handledAtMs ? 'pc-unhandled' : 'pc-handled') + '" data-call-id="' + esc(id) + '">' + (c.handledAtMs ? 'Not handled' : '✓ Handled') + '</button>' +
        // A call matched only by number is not filed on any customer, and the
        // server refuses to move it (steward review of #2946): no move button.
        (c._byNumber ? '' : '<button type="button" class="btn pc-play" data-calls-act="pc-moveopen" data-call-id="' + esc(id) + '">Wrong customer → move to…</button>');
      var bg = briefGate(c);
      if (bg === 'draft') acts += '<button type="button" class="btn pc-play" data-calls-act="pc-brief" data-call-id="' + esc(id) + '">📝 Draft from this call</button>';
      else if (bg === 'confirm') acts += '<button type="button" class="btn pc-play" data-calls-act="pc-confirm" data-call-id="' + esc(id) + '">Confirm the customer first</button>';
      if (txGate(c)) acts += '<button type="button" class="btn pc-play" data-calls-act="pc-tx" data-call-id="' + esc(id) + '">Transcribe now</button>';
    }
    // Styled by css/phone-calls.css (no inline style attributes).
    return '<div class="panel pc-card" data-call-card="' + esc(id) + '">' +
      '<div class="pc-head">' +
        '<div class="pc-who">📱 ' + esc(who) + '</div>' +
        '<div class="pc-meta">' + esc(when ? when.toLocaleString() : '') + '</div>' +
      '</div>' +
      '<div class="pc-chips">' + chips + '</div>' +
      (summary ? '<div class="pc-summary">' + esc(summary) + '</div>' : '') + promisesHtml +
      outcomeRow(c) + (acts ? '<div class="pc-actions">' + acts + '</div>' : '') +
      '<div class="pc-move" data-calls-move="' + esc(id) + '" hidden></div>' +
      '<div class="pc-audio" data-calls-audio="' + esc(id) + '"></div>' +
      (c.transcript ? '<details class="pc-transcript"><summary>Transcript</summary>' +
        '<div class="pc-transcript-body">' + esc(c.transcript) + '</div></details>' : '') +
      '<div class="pc-meta pc-status" data-calls-status="' + esc(id) + '"></div>' +
    '</div>';
  }

  function renderCall(c) {
    if (c._kind === 'phone') return renderPhoneCall(c);
    var when = toDate(c.startedAt) || toDate(c.createdAt);
    var ex = c.extraction || {};
    var callId = c.callId || String(c._id || '').replace(/^bland_calls__/, '');
    // The caller-type chip only adds information when it is not implied by the
    // route: a possible match or an attach is not a 'New lead' on this card.
    var action = c.route && c.route.action;
    var showType = !(c.callerType === 'new_lead' && action !== 'create_lead');
    var chips = showType ? chip(TYPE_LABEL[c.callerType] || 'Call', 'var(--s3,rgba(255,255,255,.08))', 'var(--m,#9ca3af)') : '';
    if (c.urgent) chips += chip('Urgent', '#7f1d1d', '#fecaca');
    var possible = action === 'possible_match';
    if (possible) chips += chip('Possible match', '#78350f', '#fde68a');
    if (c._byNumber) chips += chip('Matched by number', 'var(--s3,rgba(255,255,255,.08))', 'var(--m,#9ca3af)');
    if (c.status === 'failed') chips += chip('Needs review', '#7f1d1d', '#fecaca');

    var facts = [];
    if (ex.callback_number) facts.push('📱 ' + esc(ex.callback_number.replace(/(\d{3})(\d{3})(\d{4})/, '($1) $2-$3')));
    else if (c.from) facts.push('📱 ' + esc(c.from));
    if (ex.callback_window) facts.push('🕑 ' + esc(ex.callback_window));
    if (ex.insurance && ex.insurance.involved === 'yes') {
      facts.push('🛡 ' + esc(ex.insurance.carrier || 'Insurance') + (ex.insurance.claim_filed === 'yes' ? ' · claim filed' : ''));
    }
    if (ex.heard_about_us) facts.push('🔎 ' + esc(ex.heard_about_us));

    var actions = '';
    if (c.recordingPath) {
      actions += '<button type="button" class="btn" data-calls-act="play" data-call-id="' + esc(callId) + '">▶ Play recording</button>';
    }
    // A call matched only by number offers "Yes, it's them" only when this
    // customer is one of Thursday's possible matches (the server refuses any
    // other lead), and never "Not them": that choice belongs to the inbox.
    var mine = !c._byNumber || ((c.route && c.route.possibleMatches) || []).some(function (p) { return p && p.leadId === window._customerId; });
    if (possible && !isViewer() && mine) {
      actions += '<button type="button" class="btn btn-orange" data-calls-act="confirm" data-call-id="' + esc(callId) + '">Yes, it\'s them</button>' +
        (c._byNumber ? '' : '<button type="button" class="btn" data-calls-act="not-them" data-call-id="' + esc(callId) + '">Not them — new lead</button>');
    }

    var transcript = (c.call && c.call.transcript) || '';
    return '<div class="panel" style="margin-bottom:12px;padding:14px 16px;" data-call-card="' + esc(callId) + '">' +
      '<div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;align-items:center;">' +
        '<div style="font-weight:700;">📞 ' + esc(ex.caller_name || c.callerName || 'Caller') + '</div>' +
        '<div style="font-size:12px;color:var(--m);">' + esc(when ? when.toLocaleString() : '') + ' · ' + esc(fmtDur(c.durationSec)) + '</div>' +
      '</div>' +
      '<div style="margin:6px 0;">' + chips + '</div>' +
      '<div style="font-size:14px;line-height:1.45;">' + esc(c.issue || (c.call && c.call.summary) || 'No summary yet.') + '</div>' +
      (ex.urgent_reason ? '<div style="font-size:13px;color:#fca5a5;margin-top:4px;">' + esc(ex.urgent_reason) + '</div>' : '') +
      (facts.length ? '<div style="font-size:12px;color:var(--m);margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">' + facts.join('') + '</div>' : '') +
      outcomeRow(c) + (actions ? '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">' + actions + '</div>' : '') +
      '<div data-calls-audio="' + esc(callId) + '" style="margin-top:8px;"></div>' +
      (transcript ? '<details style="margin-top:8px;"><summary style="cursor:pointer;font-size:12px;color:var(--m);">Transcript</summary>' +
        '<div style="white-space:pre-wrap;font-size:13px;line-height:1.5;margin-top:6px;max-height:320px;overflow-y:auto;">' + esc(transcript) + '</div></details>' : '') +
      '<div data-calls-status="' + esc(callId) + '" style="font-size:12px;color:var(--m);margin-top:6px;"></div>' +
    '</div>';
  }

  async function fetchTexts(leadId) {
    var db = window.db, uid = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    // nor texts (phone_texts, 2026-11-09)
    if (!db || !uid || !window.orderBy || !window.limit || isViewer()) return [];
    try {
      var q = window.query(window.collection(db, 'phone_texts'), window.where('leadId', '==', leadId), window.where('userId', '==', uid),
        window.orderBy('sentAtMs', 'desc'), window.limit(80));
      var snap = await window.getDocs(q);
      return snap.docs.map(function (d) { return Object.assign({}, d.data(), { _id: d.id }); }).reverse();
    } catch (e) {
      console.warn('[calls] texts read failed', e && e.code);
      return [];
    }
  }

  // The phone's text thread with this customer, oldest → newest, newest in view.
  function renderTexts() {
    if (!texts.length) return '';
    var lastDay = '';
    var rows = texts.map(function (t) {
      var d = t.sentAtMs ? new Date(t.sentAtMs) : null;
      var day = d ? d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      var sep = day && day !== lastDay ? '<div class="pt-day">' + esc(day) + '</div>' : '';
      lastDay = day || lastDay;
      return sep + '<div class="pt-msg pt-' + (t.direction === 'outbound' ? 'out' : 'in') + '">' +
        '<div class="pt-body">' + esc(t.body || '') + '</div>' +
        '<div class="pt-time">' + esc(d ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '') + (t.group ? ' · group' : '') + '</div></div>';
    }).join('');
    return '<details class="panel pt-panel" open><summary class="pt-summary">💬 Texts from your phone <span class="pc-meta">' + texts.length + (texts.length >= 80 ? '+ (newest 80)' : '') + '</span></summary>' +
      '<div class="pt-thread" data-pt-thread>' + rows + '</div></details>';
  }

  function render() {
    var el = root();
    if (!el) return;
    if (typeof window.nbdNavCount === 'function') window.nbdNavCount('navCountCalls', calls.length + (texts.length ? 1 : 0));
    var top = notice ? '<div class="panel pc-notice" data-calls-notice>' + esc(notice) +
      (noticeLead ? ' <a class="cc-link" href="/pro/customer.html?id=' + encodeURIComponent(noticeLead) + '">Open them →</a>' : '') + '</div>' : '';
    if (isViewer()) top += '<div class="pc-meta pc-hidden-note" role="status">Calls and texts are hidden for your role.</div>';
    // The section subtitle promises a summary, transcript and recording; a viewer gets none.
    var sub = document.getElementById('callsSub');
    if (sub) sub.hidden = isViewer();
    if (!calls.length && !texts.length && isViewer()) { el.innerHTML = top; return; }
    if (!calls.length && !texts.length) {
      el.innerHTML = top + '<div style="color:var(--m);font-size:13px;text-align:center;padding:24px 12px;">No calls yet. Calls Thursday answers, and calls recorded on your phone, show up here with the recording.</div>';
      return;
    }
    el.innerHTML = top + renderTexts() + calls.map(renderCall).join('');
    var th = el.querySelector('[data-pt-thread]');
    if (th) th.scrollTop = th.scrollHeight;
  }

  function status(callId, text) {
    var s = document.querySelector('[data-calls-status="' + CSS.escape(callId) + '"]');
    if (s) s.textContent = text;
  }

  /** A blob: URL of the recording, fetched once. step(text) hears how far a long one is. Throws when it can't be read. */
  async function audioUrl(callId, step) {
    if (blobUrls[callId]) return blobUrls[callId];
    if (callId.indexOf('phone:') === 0) {
      var pc = calls.find(function (c) { return c._kind === 'phone' && 'phone:' + c._id === callId; });
      var st = await import('/assets/vendor/firebase/10.12.2/firebase-storage.js');
      var blob = await st.getBlob(st.ref(window.storage, pc.storagePath));
      return (blobUrls[callId] = URL.createObjectURL(blob));
    }
    // Streamed in parts (5 MB each; a 10-minute WAV is two).
    var chunks = [], type = 'audio/mpeg', parts = 1;
    for (var part = 0; part < parts; part++) {
      var r = await callable('getThursdayRecording', { callId: callId, part: part });
      parts = r.parts || 1;
      type = r.contentType || type;
      var bin = atob(r.base64);
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      chunks.push(bytes);
      if (parts > 1 && step) step('Loading recording… ' + (part + 1) + '/' + parts);
    }
    return (blobUrls[callId] = URL.createObjectURL(new Blob(chunks, { type: type })));
  }

  async function play(callId) {
    var slot = document.querySelector('[data-calls-audio="' + CSS.escape(callId) + '"]');
    if (!slot) return;
    if (!blobUrls[callId]) {
      status(callId, 'Loading recording…');
      try {
        await audioUrl(callId, function (t) { status(callId, t); });
        status(callId, '');
      } catch (e) {
        status(callId, 'Could not load the recording' + (e && e.message ? ': ' + e.message : '') + '.');
        return;
      }
    }
    slot.innerHTML = '';
    var audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'auto';
    audio.style.width = '100%';
    audio.src = blobUrls[callId];
    slot.appendChild(audio);
    audio.play().catch(function () { /* user can press play */ });
  }

  async function act(callId, action) {
    var call = calls.find(function (c) { return (c.callId || '') === callId; }) || {};
    var leadId = window._customerId;
    var data = { callId: callId, action: action };
    if (action === 'confirm_match') data.leadId = leadId;
    status(callId, 'Working…');
    try {
      var r = await callable('thursdayCallAction', data);
      if (action === 'create_lead' && r && r.leadId) {
        status(callId, 'New lead created — opening it…');
        window.location.href = '/pro/customer.html?id=' + encodeURIComponent(r.leadId);
        return;
      }
      status(callId, action === 'confirm_match' ? 'Confirmed — the call is attached to this customer.' : 'Done.');
      await load();
    } catch (e) {
      status(callId, (e && e.message) || 'That did not work.');
    }
    return call;
  }

  // ── A phone call on this customer: ✓ Handled, or move it to the right one ──
  function phoneCall(id) { return calls.find(function (c) { return c._kind === 'phone' && 'phone:' + c._id === id; }); }
  function leadLabel(l) { return (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer'); }
  var moveLeads = null; // this tenant's customers, read once on the first "move" tap
  async function loadMoveLeads() {
    if (moveLeads) return moveLeads;
    var db = window.db, uid = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    var c = claims();
    var qs = [window.query(window.collection(db, 'leads'), window.where('userId', '==', uid))];
    if (['company_admin', 'manager'].indexOf(c.role || '') !== -1 && c.companyId) qs.push(window.query(window.collection(db, 'leads'), window.where('companyId', '==', c.companyId)));
    var byId = {};
    for (var i = 0; i < qs.length; i++) {
      try { (await window.getDocs(qs[i])).docs.forEach(function (d) { var v = d.data() || {}; if (v.deleted !== true) byId[d.id] = Object.assign({ id: d.id }, v); }); }
      catch (e) { console.warn('[calls] leads read failed', e && e.code); }
    }
    moveLeads = Object.keys(byId).map(function (k) { return byId[k]; }).sort(function (a, b) { return leadLabel(a).localeCompare(leadLabel(b)); });
    return moveLeads;
  }
  async function openMove(id) {
    var box = document.querySelector('[data-calls-move="' + CSS.escape(id) + '"]');
    var pc = phoneCall(id);
    if (!box || !pc) return;
    if (!box.hidden) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<div class="pc-meta">Loading your customers…</div>';
    var here = window._customerId;
    var all = (await loadMoveLeads()).filter(function (l) { return l.id !== here; });
    var byId = {};
    all.forEach(function (l) { byId[l.id] = l; });
    // The other customers this number is on come first (the ingest's alternates).
    var alts = (pc.alternateLeadIds || []).filter(function (x) { return byId[x]; });
    box.innerHTML = (alts.length ? '<div class="pc-meta">This number is also on:</div><div class="pc-move-picks">' + alts.map(function (x) {
      return '<button type="button" class="btn pc-play" data-calls-act="pc-move" data-call-id="' + esc(id) + '" data-lead="' + esc(x) + '">Move to ' + esc(leadLabel(byId[x])) + '</button>';
    }).join('') + '</div>' : '') +
      '<label class="pc-meta" for="pcMove-' + esc(pc._id) + '">Type the right customer\'s name or address</label>' +
      '<div class="cc-attach-row"><input class="cc-search" id="pcMove-' + esc(pc._id) + '" list="pcMoveList-' + esc(pc._id) + '" autocomplete="off">' +
      '<button type="button" class="btn btn-orange pc-play" data-calls-act="pc-move" data-call-id="' + esc(id) + '">Move</button></div>' +
      '<datalist id="pcMoveList-' + esc(pc._id) + '">' + all.slice(0, 800).map(function (l) {
        return '<option value="' + esc(leadLabel(l) + ' — ' + (l.address || '') + ' #' + l.id) + '"></option>';
      }).join('') + '</datalist>';
    var input = box.querySelector('input');
    if (input) input.focus();
  }
  var notice = '';
  async function moveCall(id, b) {
    var pc = phoneCall(id);
    if (!pc) return;
    var to = b.getAttribute('data-lead');
    if (!to) {
      var input = document.getElementById('pcMove-' + pc._id);
      var m = input && /#([A-Za-z0-9_-]{6,})\s*$/.exec(input.value || '');
      to = m ? m[1] : '';
    }
    if (!to) { status(id, 'Pick a customer from the list.'); return; }
    var name = (moveLeads || []).filter(function (l) { return l.id === to; }).map(leadLabel)[0] || 'the other customer';
    b.disabled = true;
    status(id, 'Moving…');
    try {
      await callable('callCenterAction', { id: pc._id, action: 'move', leadId: to });
      notice = 'Moved the ' + (pc.startedAtMs ? new Date(pc.startedAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' : '') + 'call to ' + name + ', with its notes and follow-up task.';
      noticeLead = to;
      await load();
    } catch (e) {
      b.disabled = false;
      status(id, (e && e.message) || 'Could not move it — try again.');
    }
  }
  var noticeLead = '';
  async function setHandled(id, on) {
    var pc = phoneCall(id);
    if (!pc) return;
    status(id, 'Saving…');
    try {
      await callable('callCenterAction', { id: pc._id, action: on ? 'handled' : 'unhandled' });
      pc.handledAtMs = on ? Date.now() : null;
      render();
    } catch (e) {
      status(id, (e && e.message) || 'That did not save.');
    }
  }

  // The Call Brief sheet (call-brief-ui.js) loads on the first tap only.
  async function openBrief(id, tx) {
    var pc = phoneCall(id);
    if (!pc) return;
    try {
      if (!window.NBDCallBrief && window.ScriptLoader) await window.ScriptLoader.load('/pro/js/call-brief-ui.js?v=8');
    } catch (_) { /* reported below */ }
    if (!window.NBDCallBrief) { status(id, 'Could not open the call brief. Try again in a moment.'); return; }
    window.NBDCallBrief[tx ? 'transcribe' : 'open']({ callId: pc._id, call: pc, lead: window._leadDoc || {}, leadId: window._customerId, page: 'customer', onChange: load });
  }
  async function confirmCustomer(id) {
    var pc = phoneCall(id);
    if (!pc) return;
    var msg = 'File this call on ' + leadLabel(window._leadDoc || {}) + '? A shared number can belong to someone else, so check it is them.';
    var yes = typeof window.nbdConfirm === 'function' ? await window.nbdConfirm(msg) : window.confirm(msg);
    if (!yes) return;
    status(id, 'Filing…');
    try { await callable('callCenterAction', { id: pc._id, action: 'attach', leadId: window._customerId }); await load(); }
    catch (e) { status(id, (e && e.message) || 'That did not save.'); }
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-calls-act]') : null;
    if (!b) return;
    var id = b.getAttribute('data-call-id');
    var a = b.getAttribute('data-calls-act');
    if (a === 'pc-brief') { openBrief(id); return; }
    if (a === 'pc-tx') { openBrief(id, 1); return; }
    if (a === 'pc-confirm') { confirmCustomer(id); return; }
    if (a === 'pc-handled' || a === 'pc-unhandled') { setHandled(id, a === 'pc-handled'); return; }
    if (a === 'pc-moveopen') { openMove(id); return; }
    if (a === 'pc-move') { moveCall(id, b); return; }
    if (a === 'play') play(id);
    else if (a === 'confirm') act(id, 'confirm_match');
    else if (a === 'not-them') act(id, 'create_lead');
  });

  async function load() {
    var leadId = window._customerId;
    if (!leadId) return;
    failed = [];
    var both = await Promise.all([fetchCalls(leadId), fetchTexts(leadId)]);
    calls = both[0];
    texts = both[1];
    render();
    window._nbdCalls = { leadId: leadId, calls: calls, failed: failed, audio: audioUrl };
    conversation();
  }
  // The Conversation section (flag customerConversation, off): it reads these calls, so it loads after them.
  function conversation() {
    if (!window._nbdCalls || !window.NBDFlags || !window.NBDFlags.enabled('customerConversation')) return;
    window.ScriptLoader.load('js/conversation-panel.js?v=1').then(function () { if (window.NBDConversation) window.NBDConversation.show(); });
  }

  // The bootstrap module sets window.db / auth / _customerId asynchronously;
  // wait for all three (max ~30 s) rather than racing it.
  var tries = 0;
  (function wait() {
    var ready = window.db && window.auth && window.auth.currentUser && window._customerId && window.getDocs && window.collection;
    if (ready) {
      load();
      // The by-number half reads the lead's phones from window._leadDoc, which
      // lands after _customerId on a cold load, so that first load had no
      // number to match (steward review of #2946). Load once more when the lead
      // doc lands (checked for ~12 s); filed calls show straight away.
      if (!window._leadDoc) {
        var leadTries = 0;
        (function waitLead() {
          if (window._leadDoc) { load(); return; }
          if (++leadTries < 40) setTimeout(waitLead, 300);
        })();
      }
      return;
    }
    if (++tries < 100) setTimeout(wait, 300);
  })();
  window.addEventListener('nbd:data-refreshed', function () { load(); });
  window.addEventListener('nbd:flags-loaded', conversation);
})();
