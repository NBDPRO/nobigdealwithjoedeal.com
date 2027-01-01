/**
 * call-center-view.js — the Call Center view (#/calls), 2026-10-01.
 *
 * Every phone call Jo's phone recorded (Cube ACR → functions/call-center.js
 * → phone_calls), newest first:
 *   - filters: Needs attention / All / Customers / Insurance / Contacts /
 *     Unknown, plus search over name, number, summary and transcript, plus
 *     when (Today / Yesterday / Last 24 hours / 7 / 30 days / a date range),
 *     who called (They called / You called) and the order (call-center-filters-logic.js)
 *   - each call: who, when, direction, the AI notes (summary, You/They
 *     promises, follow-up, urgent), the transcript, and Play (Storage
 *     getBlob → blob: <audio>, owner-only path — never a download URL)
 *   - actions through the callCenterAction callable (phone_calls is
 *     server-written only): Mark handled / Not handled, Attach to customer,
 *     and New lead (window._saveLead, then attach) for a number the CRM
 *     doesn't know yet
 *
 * "Needs attention" = not handled, not personal, and either Jo promised
 * something, a follow-up date has come, it's urgent, or there's no
 * customer on file.
 *
 * "Needs a next step" (Call to Close P1, 2026-11-09; call-rescue-logic.js) =
 * a customer whose last call, 2-30 days ago, got no promise, follow-up or
 * stage move: Brief / Follow-up / Dismiss (callCenterAction rescueDismiss).
 *
 * "Looks like one call" (Call to Close P2, 2026-11-09; call-merge-logic.js):
 * two calls from one number, the second within 10 minutes of the first's
 * end, get a Merge button (callCenterAction merge; Undo = unmerge). The
 * redial (mergedInto) leaves every list (except Needs attention / Old
 * promises while a promise of Jo's on it is open: never forget); the first
 * call's card says so, still plays it, and its Call Brief reads both.
 *
 * Reads mirror firestore.rules on phone_calls: own userId always, plus
 * companyId for company_admin / manager / viewer. Viewers get no buttons.
 * Lazy bundle 'callcenter' (script-loader.js); goTo('calls') calls init().
 * Styles: css/phone-calls.css (pc-*, cc-*). No inline handlers.
 *
 * "Customer words" (game plan row 40, 2026-12-17; client flag callCustomerWords, default off,
 * owner / admin only): the words and phrases callers use, by theme, from the transcripts loaded
 * here. call-words-logic.js + call-words-panel.js load on the first tap; no AI, no writes.
 */
(function () {
  'use strict';
  if (window.NBDCallCenter) return;

  var FUNCTIONS_SDK = '/assets/vendor/firebase/10.12.2/firebase-functions.js';
  var STORAGE_SDK = '/assets/vendor/firebase/10.12.2/firebase-storage.js';
  var LIMIT = 300;
  var PROMISE_WINDOW_MS = 45 * 86400000;   // = NBDHomeAttention.PROMISE_WINDOW
  // readFailed: which reads came back as errors on the last load (QA 2026-10-13).
  // A list built from a failed read is NOT "nothing needs you"; render says so.
  var state = { calls: [], filter: 'attention', q: '', loading: false, loaded: false, error: '', readFailed: [], cappedBefore: 0, blobUrls: {}, busy: {}, mergedAway: {} };

  // Date / direction / sort filters (call-center-filters-logic.js, Jo 2026-10-21). They narrow the same list the tabs and the
  // search narrow; the choice is saved between visits. customOpen keeps the two date boxes showing while Jo picks.
  var FX = window.NBDCallCenterFilters || null;
  function lsStore() { try { return window.localStorage || null; } catch (_) { return null; } }
  var flt = FX ? FX.load(lsStore()) : { range: 'all', from: '', to: '', dir: 'all', status: 'all', sort: 'new' };
  state.customOpen = false;
  function fltSave() { if (FX) FX.save(lsStore(), flt); }
  function fltPass(c) { return !FX || FX.passes(c, flt, todayYmd(), Date.now()); }
  function setFlt(patch) {
    if (!FX) return;
    var n = {};
    Object.keys(flt).forEach(function (k) { n[k] = flt[k]; });
    Object.keys(patch).forEach(function (k) { n[k] = patch[k]; });
    flt = FX.normalize(n);
    state.customOpen = patch.range === 'custom' ? true : (patch.range ? false : state.customOpen);
    state.focusId = null;
    fltSave();
    render();
  }
  // A view shows calls, so it opens the All tab (Needs attention groups by person and hides the handled / short ones a view may want).
  // Tapping the view that is already on turns just that view off (its range and status; the order stays).
  function applyViewNow(id) {
    if (!FX || !FX.applyView) return;
    var n = FX.matchView(flt) === id ? FX.normalize(Object.assign({}, flt, { range: 'all', status: 'all', from: '', to: '' })) : FX.applyView(id, flt);
    if (!n) return;
    flt = n; state.filter = 'all'; state.customOpen = false; state.focusId = null; fltSave(); render();
  }
  function clearFlt() { if (!FX) return; flt = FX.defaults(); state.customOpen = false; state.focusId = null; fltSave(); render(); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function claims() { return window._userClaims || {}; }
  function isViewer() { return claims().role === 'viewer'; }
  // SWP-027 (Joe, 2026-12-20: owner and admins only, never crew or reps): the pipeline
  // health line and "Said you'd do" are the owner's. They show for a platform admin,
  // an account with no team role, and a company's own owner (company_admin whose
  // companyId is their uid). A teammate (another company admin, manager, rep,
  // viewer) never calls them (no silent 403) and never sees them.
  function ownerPanels() {
    var c = claims(), r = c.role || '';
    var me = (window._user && window._user.uid) || (window.auth && window.auth.currentUser && window.auth.currentUser.uid) || null;
    return r === '' || r === 'admin' || (r === 'company_admin' && !!me && c.companyId === me);
  }
  // A Thursday call's phone_calls copy (source 'thursday', roadmap step 17C):
  // filed, confirmed and reprocessed from the Thursday inbox on Home, so its
  // card offers only what callCenterAction takes for it (Handled, labels, tasks).
  function isThu(c) { return !!c && c.source === 'thursday'; }
  // 2026-12-11: a Thursday card plays her recording (saved by the server,
  // streamed by getThursdayRecording; the projection has no storagePath) and
  // shows what she wrote down: best time, carrier, claim #, language. The
  // first callNotes line repeats the summary, so it is left off.
  function thuAudio(c) { return isThu(c) && !c.storagePath && !!c.hasThursdayRecording && !!c.thursdayCallId && !isViewer(); }
  function thuNotes(c) {
    var lines = String(c.callNotes || '').split('\n').slice(1).filter(function (l) { return l.trim(); });
    if (!lines.length) return '';
    return '<ul class="pc-meta cc-thu-facts">' + lines.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul>';
  }
  var THU_NOTE = '<div class="pc-meta cc-thu-note">Thursday took this call. File it, confirm the customer or add a promise from the Thursday inbox on Home.</div>';
  // Call to Close P0 (2026-11-09): 'draft' | 'confirm' | '' for "Draft from
  // this call" (functions/call-brief-logic.js canActOnCall + humanFiledProblem; the server re-checks).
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
  // P2: Merge / Undo merge, same roles (functions/call-center.js mergeAction re-checks both calls).
  function canActOn(c) {
    var cl = claims(), me = window.auth && window.auth.currentUser && window.auth.currentUser.uid;
    return !isViewer() && (cl.role === 'admin' || me === c.userId || !!(cl.companyId && cl.companyId === c.companyId && (cl.role === 'company_admin' || cl.role === 'manager')));
  }
  function todayYmd() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  function fmtPhone(d) {
    var s = String(d || '');
    return /^\d{10}$/.test(s) ? '(' + s.slice(0, 3) + ') ' + s.slice(3, 6) + '-' + s.slice(6) : s;
  }
  function fmtDur(sec) {
    var s = Math.round(Number(sec) || 0);
    return s ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's' : '';
  }
  function leadsById() {
    var m = {};
    (window._leads || []).forEach(function (l) { if (l && l.id) m[l.id] = l; });
    return m;
  }
  function leadName(l) { return l ? (((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer') : ''; }

  // ── Matching a caller to a customer (2026-10-03) ─────────────────────
  // Last-10 digits, the same key the server files by (phone-utils.js).
  function digits10(v) { var d = String(v || '').replace(/\D/g, ''); if (d.length === 11 && d[0] === '1') d = d.slice(1); return d.length === 10 ? d : ''; }
  // Leads made from a call screen this session, by number — so a second
  // card for the same caller can't make a second lead before _leads refreshes.
  var madeLeads = {};
  /** The customer this number is already on, or null. Never creates. */
  function leadForNumber(num) {
    var d = digits10(num);
    if (!d) return null;
    var hits = (window._leads || []).filter(function (l) {
      return l && l.id && !l.deleted && [l.phoneDigits, l.phone, l.phone2, l.altPhone, l.mobilePhone, l.secondaryPhone].some(function (p) { return digits10(p) === d; });
    });
    var hit = hits[0];
    // A number on 3+ customers is a proxy line (functions/call-center-logic.js
    // proxyNumbers): it says nothing about who this caller is.
    if (hit && hits.length < 3) return { leadId: hit.id, name: leadName(hit) };
    if (hit) return null;
    return madeLeads[d] || null;
  }
  /**
   * What a number points at (call-center-loop-logic.js): { one } a sure thing, { many } two customers share it (a couple, a
   * duplicate lead) so the card must ask. A relay line (3+) and no match are both empty. A lead made on this screen counts.
   */
  function numberMatch(num) {
    var LP = window.NBDCallCenterLoop;
    if (!LP) { var o = leadForNumber(num); return { one: o, many: [] }; }
    var r = LP.candidatesForNumber(window._leads || [], num);
    if (r.candidates.length > 1) return { one: null, many: r.candidates };
    if (r.candidates.length === 1) return { one: r.candidates[0], many: [] };
    return { one: r.proxy ? null : (madeLeads[digits10(num)] || null), many: [] };
  }
  /** The customers a shared number is on (2+), for the "which one?" row; [] otherwise. */
  function fileChoices(c) {
    if (!c || c.leadId || c.channel === 'text') return [];
    return numberMatch(c.phoneDigits).many;
  }
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** The reminder filing this call sets, in words ('' when none) - the server writes it on attach (follow-up task cube-<callId>). */
  function reminderText(c) {
    var LP = window.NBDCallCenterLoop;
    if (!LP || !c) return '';
    var p = LP.followUpPreview(c, Date.now(), todayYmd());
    if (!p) return '';
    var m = /^\d{4}-(\d{2})-(\d{2})$/.exec(p.dueDate || '');
    return 'Reminder: ' + p.title + (m ? ' · due ' + MON[+m[1] - 1] + ' ' + (+m[2]) : '');
  }
  /**
   * "File on X" for a call on no customer: the customer its number is
   * already on (a sure thing), else the one the notes point at (stored by
   * the server as suggestedLeadId when the notes were written). Never
   * filed by itself — the card offers it, Jo taps it.
   */
  function fileTarget(c) {
    if (!c || c.leadId || c.channel === 'text') return null;
    var nm = numberMatch(c.phoneDigits);
    if (nm.many.length) return null;                                  // a shared number: ask (fileChoices), never pick the first
    var byNum = nm.one;
    if (byNum) return { leadId: byNum.leadId, name: byNum.name, why: 'this number is already on them' };
    if (!c.suggestedLeadId) return null;
    var L = leadsById(), l = L[c.suggestedLeadId], any = Object.keys(L).length;
    if (any && (!l || l.deleted)) return null;
    return { leadId: c.suggestedLeadId, name: l ? leadName(l) : (c.suggestedLeadName || 'the customer'), why: c.suggestedWhy || '' };
  }
  // A phone contact Jo tagged "NBD Customer" that no lead carries.
  function taggedNotInCrm(c) { return !!(c && !c.leadId && c.channel !== 'text' && (c.tags || []).indexOf('customer') !== -1); }
  // The one-tap row on a card: "Looks like X — why. [File on X]", or for a
  // tagged contact on no lead, "Not in CRM yet — [＋ Make lead]".
  function fileRow(c, ids) {
    if (!c || isViewer() || c.leadId || c.channel === 'text' || isThu(c)) return '';
    var t = fileTarget(c);
    var idsAttr = ids && ids.length > 1 ? ' data-ids="' + esc(ids.join(',')) + '"' : '';
    var rem = ids && ids.length > 1 ? '' : reminderText(c);
    var remRow = rem ? '<span class="cc-suggest-note">' + esc(rem) + '</span>' : '';
    if (t) {
      return '<div class="cc-suggest" data-cc-suggest="' + esc(c.id) + '"><span>Looks like <b>' + esc(t.name) + '</b>' + (t.why ? ' — ' + esc(t.why) : '') + '.</span>' + remRow +
        '<button type="button" class="btn btn-orange pc-play cc-suggest-btn" data-ccp="suggest" data-id="' + esc(c.id) + '" data-lead="' + esc(t.leadId) + '" data-name="' + esc(t.name) + '"' + idsAttr + '>File on ' + esc(t.name) + '</button></div>';
    }
    var many = fileChoices(c);
    if (many.length) {
      return '<div class="cc-suggest cc-suggest-many" data-cc-suggest="' + esc(c.id) + '"><span>This number is on <b>' + many.length + ' customers</b> — which one?</span>' + remRow +
        many.slice(0, 4).map(function (m) {
          return '<button type="button" class="btn btn-orange pc-play cc-suggest-btn" data-ccp="suggest" data-id="' + esc(c.id) + '" data-lead="' + esc(m.leadId) + '" data-name="' + esc(m.name) + '"' + idsAttr + '>File on ' + esc(m.name) + '</button>';
        }).join('') + '</div>';
    }
    if (taggedNotInCrm(c)) {
      return '<div class="cc-suggest cc-suggest-new" data-cc-suggest="' + esc(c.id) + '"><span>Tagged “NBD Customer” in your phone — not in the CRM yet.</span>' +
        '<button type="button" class="btn btn-orange pc-play cc-suggest-btn" data-ccp="newlead" data-id="' + esc(c.id) + '"' + idsAttr + '>＋ Make lead</button></div>';
    }
    return '';
  }

  // THE rule lives in home-attention.js (callNeedsYou), shared with the Home
  // strip so the two never disagree. The fallback is only for a page without it.
  // Who Jo has reached since a missed call (home-attention.js reachIndex),
  // rebuilt whenever the call list is reloaded.
  var reach = { rows: null, ctx: null, ver: -1 };
  // Per-number labels (2026-10-12; contact-labels.js, lazy bundle): a label
  // can take a number off "needs attention", and every card shows its chip.
  var labelsVer = 0;
  function labelsNow() { return window.NBDContactLabels ? window.NBDContactLabels.current() : null; }
  function labelFor(c) { return window.NBDContactLabels && c ? window.NBDContactLabels.get(c.phoneDigits) : null; }
  function labelChip(c) {
    var lab = labelFor(c), LG = window.NBDContactLabelsLogic, ch = lab && LG ? LG.chipFor(lab) : null;
    return ch ? '<span class="cl-chip cl-chip-' + esc(ch.tone) + '" title="' + esc(ch.title) + '">🏷 ' + esc(ch.text) + '</span>' : '';
  }
  function labelBtn(c) {
    if (isViewer() || claims().role === 'sales_rep' || !digits10(c && c.phoneDigits)) return '';
    return '<button type="button" class="btn btn-ghost pc-play" data-cc="label" data-id="' + esc(c.id) + '">🏷 ' + (labelFor(c) ? 'Relabel' : 'Label') + '</button>';
  }
  async function ensureLabels() {
    try {
      if (window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') await window.ScriptLoader.loadBundle('contactlabels');
      if (window.NBDContactLabels) await window.NBDContactLabels.load(true);
    } catch (_) { /* no labels = the old rule */ }
  }
  /** One suggestion line on a card (contact-suggest.js), '' when none. */
  function suggestRow(c) {
    var CS = window.NBDContactSuggest;
    if (!CS || isViewer() || !c || c.channel === 'text') return '';
    try { var s = CS.forNumber(c.phoneDigits, state.calls); return s ? CS.chipHtml(s) : ''; } catch (_) { return ''; }
  }
  function reachCtx() {
    var HA = window.NBDHomeAttention;
    if (!HA || typeof HA.reachIndex !== 'function') return null;
    if (reach.rows !== state.calls || reach.ver !== labelsVer) {
      reach.rows = state.calls; reach.ver = labelsVer; reach.ctx = HA.reachIndex(state.calls);
      var lb = labelsNow();
      if (lb) reach.ctx.labels = lb;
    }
    return reach.ctx;
  }
  function needsAttention(c) {
    if (window.NBDHomeAttention && typeof window.NBDHomeAttention.callNeedsYou === 'function') return window.NBDHomeAttention.callNeedsYou(c, Date.now(), reachCtx());
    if (c.handledAtMs || c.status === 'personal' || c.taskDone === true || c.callType === 'spam') return false;
    var mine =(c.promises || []).some(function (p) { return p && p.who === 'jo'; });
    var dueNow = c.followUpDate && c.followUpDate <= todayYmd();
    return !!(mine || dueNow || c.urgent);
  }

  // "Needs attention" is grouped by person (home-attention.js groupNeeds —
  // the same grouping Home and callWatch count). The fallback mirrors it.
  function groupNeeds(rows) {
    var HA = window.NBDHomeAttention;
    if (HA && typeof HA.groupNeeds === 'function') return HA.groupNeeds(rows, Date.now(), labelsNow());
    var by = {}, order = [];
    rows.filter(needsAttention).forEach(function (c) {
      var k = c.leadId ? 'lead:' + c.leadId : (c.phoneDigits ? 'num:' + String(c.phoneDigits).slice(-10) : 'id:' + c.id);
      if (!by[k]) { by[k] = { key: k, calls: [] }; order.push(k); }
      by[k].calls.push(c);
    });
    return order.map(function (k) { return by[k]; });
  }

  var FILTERS = [
    ['attention', 'Needs attention', needsAttention],
    // Call to Close P1 (2026-11-09): customers whose last call led nowhere (call-rescue-logic.js).
    ['rescue', 'Needs a next step', function (c) { return !!rescueIdx()[c.id]; }, rescueOn],
    // AI next step (2026-12-03): every customer ranked by their one next step (nextList). Lists people, not calls.
    ['nextsteps', 'Next steps', function () { return false; }, nextOn],
    ['all', 'All', function () { return true; }],
    // Promises of Jo's past the 45-day window: one review list, never a silent drop (2026-10-12).
    ['oldpromises', 'Old promises', function (c) { var HA = window.NBDHomeAttention; return !!(HA && HA.isOldPromise && HA.isOldPromise(c, Date.now())); }],
    ['customer', 'Customers', function (c) { return !!c.leadId; }],
    ['insurance', 'Insurance', function (c) { return c.bucket === 'insurance' || c.callType === 'insurance'; }],
    ['contact', 'Contacts', function (c) { return !c.leadId && c.bucket === 'contact'; }],
    ['unknown', 'Unknown', function (c) { return !c.leadId && c.bucket === 'unknown' && c.channel !== 'text'; }],
    // A day of texts with one person (phone_text_days, AI-noted; 2026-10-02).
    ['texts', 'Texts', function (c) { return c.channel === 'text'; }],
    // Every number Jo labeled, including the ones a label keeps off Today
    // (2026-10-12) — so a hidden person is never lost.
    ['labeled', 'Labeled', function (c) { return !!labelFor(c); }],
    // Thursday label playbooks (2026-10-12; js/thursday-handled.js, flag-gated):
    // numbers Jo handed to Thursday, and the spam list he can copy to his phone.
    ['thandled', 'Thursday-handled', function (c) { var T = window.NBDThursdayHandled; return !!(T && T.isHandled(c.phoneDigits)); }, thEnabled],
    ['blocklist', 'Block list', function (c) { var T = window.NBDThursdayHandled; return !!(T && T.isBlocked(c.phoneDigits)); }, thEnabled],
  ];
  function thEnabled() { var T = window.NBDThursdayHandled; return !!(T && T.enabled()); }
  function nextOn() { return !isViewer() && !!window.NBDNextStep; }
  // Lead wait (lead-wait.js, 2026-12-10): the "Uncontacted > N min" group on Next steps. home-strips.js registers the
  // bundle at boot; asking again here gives a failed fetch its retry. Absent or off: null, and the list is unchanged.
  var leadWaitAsked = false;
  function leadWaitSplit(rows) {
    // The bundle is three requests (the stylesheet, the logic, the screen). The screen alone does nothing, so it is the
    // module only while the logic it stands on is in too.
    var U = window.NBDLeadWaitUI;
    if (U && window.NBDLeadWait && typeof U.nextSteps === 'function') { try { return U.nextSteps(rows) || null; } catch (_) { return null; } }
    var SL = window.ScriptLoader;
    if (!leadWaitAsked && SL && SL.bundles && SL.bundles.leadwait && typeof SL.loadBundle === 'function') {
      leadWaitAsked = true;
      try {
        Promise.resolve(SL.loadBundle('leadwait')).then(function () {
          if (!window.NBDLeadWaitUI || !window.NBDLeadWait) { leadWaitAsked = false; return; }
          if (state.loaded && state.filter === 'nextsteps') render();
        }, function () { leadWaitAsked = false; });
      } catch (_) { leadWaitAsked = false; }
    }
    return null;
  }

  // The Next steps tab: one row per customer, their best step (an open call's,
  // the lead's copy of one, or a lead rule), highest score first. A row with
  // no loaded call behind it gets a stand-in { id: 'L:<leadId>' } that byId
  // resolves, so the same buttons and handlers serve both kinds of row.
  var NEXT_MAX = 60;
  function nextList(L) {
    var NS = window.NBDNextStep;
    if (!NS) return [];
    var now = Date.now(), today = todayYmd();
    var callsBy = {};
    state.calls.forEach(function (c) { if (c.leadId) (callsBy[c.leadId] = callsBy[c.leadId] || []).push(c); });
    var out = [];
    state.nextRows = {};
    Object.keys(L).forEach(function (id) {
      var lead = L[id];
      var s = NS.forPerson(lead, callsBy[id] || [], now, today);
      if (!s) return;
      var call = s.callId && s.source === 'call' ? byId(s.callId) : null;
      if (call && call.leadId !== id) call = null;
      var c = call || { id: 'L:' + id, leadId: id, nextStep: { action: s.action, why: s.why, by: s.by } };
      if (state.nextDone && state.nextDone[c.id]) return;
      if (!call) state.nextRows[c.id] = c;
      out.push({ c: c, lead: lead, s: s });
    });
    var q = state.q.trim().toLowerCase();
    if (q) out = out.filter(function (r) { return leadName(r.lead).toLowerCase().indexOf(q) !== -1 || String(r.lead.address || '').toLowerCase().indexOf(q) !== -1; });
    out.sort(function (a, b) { return b.s.score - a.s.score; });
    return out;
  }
  // One Next steps row (UI upgrade 2026-12-03, Jo): name, due line, stage / town / phone, the step and why, then one
  // row of buttons: the step's own action, ✓ Done, Snooze ▾, Not this. Tapping the row opens the customer and their
  // calls in place. Done / Snooze / Not this write lead.nextStepHold (next-step-logic.js held / holdFor).
  function nextRowHtml(r, today) {
    var c = r.c, lead = r.lead, NS = window.NBDNextStep, d = NS && NS.describe(r.s, today);
    if (!d) return '';
    var id = c.id, open = state.nextOpen === id, busy = !!state.busy[id];
    var M = window.STAGE_META || {}, st = lead.stage ? ((M[lead.stage] && M[lead.stage].label) || lead.stage) : '';
    var town = lead.city || (String(lead.address || '').split(',')[1] || '').trim();
    var meta = [st, town, fmtPhone(String(lead.phone || '').replace(/\D/g, '').slice(-10))].filter(Boolean).join(' · ');
    var acts = nextStepButton(c, lead, r.s.action, d) +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="ndone" data-id="' + esc(id) + '"' + (busy ? ' disabled' : '') + '>✓ Done</button>' +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnooze" data-id="' + esc(id) + '" aria-expanded="' + (state.nextSnooze === id) + '"' + (busy ? ' disabled' : '') + '>Snooze ▾</button>' +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nskip" data-id="' + esc(id) + '"' + (busy ? ' disabled' : '') + ' title="Hide this step for 30 days">Not this</button>';
    var snooze = state.nextSnooze === id ? '<div class="cc-nsnooze" role="group" aria-label="Snooze until">' +
      [[1, 'Tomorrow'], [3, '3 days'], [7, '1 week']].map(function (o) { return '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnoozeset" data-id="' + esc(id) + '" data-arg="' + o[0] + '">' + o[1] + '</button>'; }).join('') +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnooze" data-id="' + esc(id) + '">Cancel</button></div>' : '';
    return '<div class="panel cc-card cc-nrow' + (open ? ' is-open' : '') + (d.due.state ? ' cc-next-' + d.due.state : '') + '" data-cc-nrow="' + esc(id) + '">' +
      '<button type="button" class="cc-row-main" data-cc="nopen" data-id="' + esc(id) + '" aria-expanded="' + open + '" aria-label="' + (open ? 'Close ' : 'Open ') + esc(leadName(lead)) + '">' +
      '<span class="cc-row-top"><span class="pc-who">' + esc(leadName(lead)) + '</span>' + (d.due.text ? '<span class="cc-next-due">' + esc(d.due.text) + '</span>' : '') + '</span>' +
      (meta ? '<span class="cc-nrow-meta">' + esc(meta) + '</span>' : '') +
      '<span class="cc-row-sum"><b>' + esc(d.icon + ' ' + d.label) + '</b>' + (d.why ? ' · ' + esc(d.why) : '') + '</span></button>' +
      (state.nextSched === id ? nextSchedForm(c, r.s) : '<div class="cc-row-acts pc-actions">' + acts + '</div>') + snooze +
      '<div class="pc-meta pc-status" data-cc-status="' + esc(id) + '"></div>' +
      (open ? nextDetail(lead, id) : '') + '</div>';
  }
  // The opened row: the customer's facts, then their newest calls as the Call Center's own full cards.
  var MAPS = 'https://www.google.com/maps/search/?api=1&query=';
  function tsMs(v) { if (!v) return 0; if (typeof v === 'number') return v; if (typeof v.toMillis === 'function') return v.toMillis(); if (typeof v.seconds === 'number') return v.seconds * 1000; var t = Date.parse(v); return isFinite(t) ? t : 0; }
  function nextDetail(lead, ownId) {
    var facts = [], ph = String(lead.phone || '').replace(/\D/g, '').slice(-10);
    if (lead.address) facts.push(['Address', '<a href="' + MAPS + encodeURIComponent(lead.address) + '" target="_blank" rel="noopener">' + esc(lead.address) + '</a>']);
    if (ph.length === 10) facts.push(['Phone', '<a href="tel:+1' + ph + '">' + esc(fmtPhone(ph)) + '</a>']);
    var lc = tsMs(lead.lastContactedAt);
    if (lc) facts.push(['Last contact', esc(new Date(lc).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }))]);
    if (lead.followUp) facts.push(['Follow-up', esc(lead.followUp)]);
    var notes = typeof lead.notes === 'string' ? lead.notes.trim() : '';
    var L = leadsById();
    var calls = state.calls.filter(function (x) { return x.leadId === lead.id; }).sort(function (a, b) { return (b.id === ownId) - (a.id === ownId) || (b.startedAtMs || 0) - (a.startedAtMs || 0); });
    return '<div class="cc-ndetail">' + (facts.length ? '<dl class="cc-nfacts">' + facts.map(function (f) { return '<dt>' + f[0] + '</dt><dd>' + f[1] + '</dd>'; }).join('') + '</dl>' : '') +
      (notes ? '<div class="cc-nnotes">' + esc(notes.slice(0, 280)) + (notes.length > 280 ? '…' : '') + '</div>' : '') +
      '<a class="btn btn-ghost pc-play cc-nopen-page" href="/pro/customer.html?id=' + encodeURIComponent(lead.id) + '">Open customer page</a>' +
      (calls.length ? '<div class="cc-ncalls-h">Calls (' + calls.length + ')</div>' + calls.slice(0, 3).map(function (x) { return renderCall(x, L); }).join('') +
        (calls.length > 3 ? '<div class="cc-empty">' + (calls.length - 3) + ' more on their customer page.</div>' : '') : '<div class="cc-empty">No calls on file with them.</div>') + '</div>';
  }
  // Re-engage queue (reengage-queue.js, 2026-12-10): open leads quiet for N days, listed under the Next steps rows.
  // Fetched on the first Next steps render; absent or off: no section. Its rows have no step, so ✓ Done / Snooze /
  // Not this reach holdStep through stand-ins in state.nextRows.
  var REENGAGE_FILES = ['/pro/css/reengage.css?v=1', '/pro/js/reengage-logic.js?v=1', '/pro/js/reengage-queue.js?v=1'];
  var reengageAsked = false, reengageShown = 0;   // reengageShown: the rows the last section drew, for the screen-reader count
  function reengageSection(L) {
    var Q = window.NBDReengageQueue;
    reengageShown = 0;
    if (!Q || typeof Q.section !== 'function' || !window.NBDReengage) {   // the loader resolves on a failed fetch, so either file can be the one missing
      var SL = window.ScriptLoader;
      if (!reengageAsked && SL && typeof SL.load === 'function') {
        reengageAsked = true;
        REENGAGE_FILES.reduce(function (p, f) { return p.then(function () { return SL.load(f); }); }, Promise.resolve()).then(function () {
          if (!window.NBDReengageQueue || !window.NBDReengage) { reengageAsked = false; return; }
          if (state.loaded && state.filter === 'nextsteps') render();
        }, function () { reengageAsked = false; });
      }
      return '';
    }
    var out = null;
    try { out = Q.section({ leads: L, calls: state.calls, q: state.q, busy: state.busy, snoozeId: state.nextSnooze, nowMs: Date.now(), todayYmd: todayYmd() }); } catch (_) { out = null; }
    if (!out) return '';
    (out.ids || []).forEach(function (id) { state.nextRows['L:' + id] = { id: 'L:' + id, leadId: id, reengage: true }; });
    reengageShown = (out.ids || []).length;
    return out.html || '';
  }
  function filtersNow() { return FILTERS.filter(function (f) { return !f[3] || f[3](); }); }

  // "Needs a next step" (Call to Close P1, design §6 #7): counted from the
  // calls already loaded, no query of its own. A closed customer (won, lost,
  // a job) is not a lost lead.
  function rescueOn() { return !isViewer() && !!window.NBDCallRescue; }
  function closedLead(l) {
    var r = String((l && l.stageRole) || '');
    if (r === 'won' || r === 'lost' || r === 'job') return true;
    return typeof window.isTerminalStage === 'function' && !!window.isTerminalStage(l && l.stage);
  }
  var rescueMemo = { calls: null, leads: null, idx: {} };
  function rescueIdx() {
    if (!rescueOn()) return {};
    if (rescueMemo.calls === state.calls && rescueMemo.leads === window._leads && rescueMemo.ver === state.rescueVer) return rescueMemo.idx;
    var idx = {};
    window.NBDCallRescue.list(state.calls, leadsById(), { nowMs: Date.now(), isClosed: closedLead }).forEach(function (r) { idx[r.call.id] = r; });
    rescueMemo = { calls: state.calls, leads: window._leads, ver: state.rescueVer, idx: idx };
    return idx;
  }
  function rescueRow(c, L) {
    var lead = L[c.leadId];
    var r = rescueIdx()[c.id] || {};
    var who = leadName(lead) || c.contactName || fmtPhone(c.phoneDigits) || 'Customer';
    var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
    var days = Number(r.days) || 0;
    var acts = '';
    if (briefGate(c) === 'draft') acts += '<button type="button" class="btn btn-ghost pc-play" data-cc="brief" data-id="' + esc(c.id) + '">📝 Brief</button>';
    if (!isThu(c)) acts += '<button type="button" class="btn btn-ghost pc-play" data-cc="promise" data-id="' + esc(c.id) + '">📌 Follow-up</button>';
    acts += '<button type="button" class="btn btn-ghost pc-play" data-cc="rescuedismiss" data-id="' + esc(c.id) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>Dismiss</button>' +
      '<a class="btn btn-ghost pc-play cc-link" href="/pro/customer.html?id=' + encodeURIComponent(c.leadId) + '">Open ' + esc(who) + '</a>';
    return '<div class="panel pc-card cc-card cc-rescue" data-call-id="' + esc(c.id) + '">' +
      '<div class="pc-head"><div class="pc-who">' + esc(who) + '</div><div class="pc-meta">' + esc(when) + '</div></div>' +
      '<div class="pc-meta">No promise, follow-up or stage change in ' + esc(days) + ' days since this call.</div>' +
      (c.summary ? '<div class="pc-summary">' + esc(c.summary) + '</div>' : '') +
      '<div class="pc-actions">' + acts + '</div>' +
      '<div class="pc-meta pc-status" data-cc-status="' + esc(c.id) + '"></div>' +
      '</div>';
  }

  async function fetchCalls() {
    var rows = await fetchFrom('phone_calls', 'call');
    var texts = await fetchFrom('phone_text_days', 'text');
    return rows.concat(texts).sort(function (a, b) { return (b.startedAtMs || 0) - (a.startedAtMs || 0); });
  }

  async function fetchFrom(name, channel) {
    var db = window.db, uid = window._user && window._user.uid;
    if (!db || !uid || !window.query) {
      // The data layer never came up (load() gave up waiting): that is a read
      // that did not happen, not "No calls yet".
      state.readFailed.push('your ' + (channel === 'text' ? 'texts' : 'calls'));
      if (channel === 'call') state.error = 'Could not load calls (not signed in yet).';
      return [];
    }
    // A viewer cannot read phone_calls or phone_text_days (firestore.rules,
    // Call to Close Q11, 2026-11-09): no read, so no "Could not load" banner;
    // render says why.
    if (isViewer()) return [];
    var col = window.collection(db, name);
    var c = claims();
    var qs = [window.query(col, window.where('userId', '==', uid), window.orderBy('startedAtMs', 'desc'), window.limit(LIMIT))];
    if (['company_admin', 'manager', 'viewer'].indexOf(c.role || '') !== -1 && c.companyId) {
      qs.push(window.query(col, window.where('companyId', '==', c.companyId), window.orderBy('startedAtMs', 'desc'), window.limit(LIMIT)));
    }
    var byId = {};
    for (var i = 0; i < qs.length; i++) {
      try {
        var snap = await window.getDocs(qs[i]);
        var oldest = Infinity;
        snap.docs.forEach(function (d) {
          var row = Object.assign({}, d.data(), { id: d.id, channel: channel });
          byId[d.id] = row;
          if ((row.startedAtMs || 0) < oldest) oldest = row.startedAtMs || 0;
        });
        // The newest-N read hit its cap INSIDE the 45-day promise window: an
        // open promise older than the oldest row loaded is not on this list.
        if (snap.docs.length >= LIMIT && oldest > Date.now() - PROMISE_WINDOW_MS) state.cappedBefore = Math.max(state.cappedBefore, oldest);
      } catch (e) {
        console.warn('[call-center] read failed', name, e && e.code);
        // Sent before the claims hydrated, denied for a viewer: hidden, not failed.
        if (isViewer()) continue;
        if (i === 0 && channel === 'call') state.error = 'Could not load calls (' + ((e && e.code) || 'error') + ').';
        var what = channel === 'text' ? 'texts' : 'calls';
        state.readFailed.push(i === 0 ? 'your ' + what : "your team's " + what);
      }
    }
    return Object.keys(byId).map(function (k) { return byId[k]; })
      .sort(function (a, b) { return (b.startedAtMs || 0) - (a.startedAtMs || 0); });
  }

  function root() {
    var v = document.querySelector('#view-calls .view-scroll');
    return v;
  }

  function matchesSearch(c, L) {
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    var digits = q.replace(/\D/g, '');
    // CRM audit 2026-11-06 (VW-F14): "+1 513…" is 11 digits; phoneDigits is the
    // last 10 (digits10). Drop the country code so it matches.
    if (digits.length === 11 && digits[0] === '1') digits = digits.slice(1);
    var lab = labelFor(c);
    var hay = [c.contactName, leadName(L[c.leadId]), lab ? lab.kind + ' ' + (lab.name || '') : '', c.summary, c.transcript, (c.promises || []).map(function (p) { return p.text; }).join(' ')].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1 || (digits.length >= 3 && String(c.phoneDigits || '').indexOf(digits) !== -1);
  }

  // Call / Text straight from a card (2026-10-03): the call's number, else
  // the customer's. Plain tel: / sms: links — no handler needed.
  var SMS_HREF_RE = /^sms:\+1[0-9]{10}\?&?body=[A-Za-z0-9%._~!*'()-]{1,600}$/;
  // Drafts stored before 2026-11-25 say ?body=, which some iPhones drop.
  function iosSafeSms(h) { return String(h).replace('?body=', '?&body='); }
  function telOf(c, lead) {
    var d = String((c && c.phoneDigits) || '').replace(/\D/g, '').slice(-10);
    if (d.length !== 10 && lead) d = String(lead.phone || lead.altPhone || '').replace(/\D/g, '').slice(-10);
    return d.length === 10 ? '+1' + d : '';
  }
  function reachButtons(c, lead) {
    var t = telOf(c, lead);
    if (!t) return '';
    return '<a class="btn btn-ghost pc-play cc-reach" href="tel:' + t + '" data-cc-reach="call">📞 Call</a>' +
      '<a class="btn btn-ghost pc-play cc-reach" href="sms:' + t + '" data-cc-reach="text">💬 Text</a>';
  }
  function reachMenu(c, lead) {
    var t = telOf(c, lead);
    return t ? [{ label: '📞 Call', href: 'tel:' + t }, { label: '💬 Text', href: 'sms:' + t }] : [];
  }

  function chip(text, cls) { return '<span class="cc-chip ' + (cls || '') + '">' + esc(text) + '</span>'; }

  // A day of texts: who, how many messages, the AI notes, Handled.
  function renderTextDay(c, L) {
    var lead = c.leadId ? L[c.leadId] : null;
    var who = c.contactName || leadName(lead) || fmtPhone(c.phoneDigits) || 'Unknown number';
    var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '';
    var chips = chip('💬 ' + (c.messageCount || 0) + ' text' + (c.messageCount === 1 ? '' : 's')) + (lead ? chip('Customer', 'cc-chip-customer') : '') +
      (c.urgent ? chip('Urgent', 'cc-chip-urgent') : '') + (c.handledAtMs ? chip('Handled', 'cc-chip-done') : '') + (c.status === 'personal' ? chip('Personal', '') : '') + labelChip(c);
    var promises = (c.promises || []).length ? '<ul class="pc-promises">' + c.promises.map(function (p) {
      return '<li class="pc-promise pc-promise-' + (p.who === 'jo' ? 'jo' : 'them') + '"><span class="pc-promise-who">' + (p.who === 'jo' ? 'You' : 'They') + '</span> ' +
        esc(p.text) + (p.due ? ' <span class="pc-meta">by ' + esc(p.due) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '';
    var actions = reachButtons(c, lead);
    if (lead) actions += '<a class="btn btn-ghost pc-play cc-link" href="/pro/customer.html?id=' + encodeURIComponent(c.leadId) + '">Open ' + esc(leadName(lead)) + '</a>';
    if (!isViewer()) actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="' + (c.handledAtMs ? 'unhandled' : 'handled') + '" data-id="' + esc(c.id) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>' + (c.handledAtMs ? 'Not handled' : '✓ Handled') + '</button>' + labelBtn(c) +
      (c.handledAtMs ? '' : '<button type="button" class="btn btn-ghost pc-play" data-cc="promise" data-id="' + esc(c.id) + '">📌 Promise</button>');
    return '<div class="panel pc-card cc-card cc-text' + (c.handledAtMs ? ' is-handled' : '') + '" data-call-id="' + esc(c.id) + '">' +
      '<div class="pc-head"><div class="pc-who">' + esc(who) + (c.contactName && c.phoneDigits ? ' <span class="pc-meta">' + esc(fmtPhone(c.phoneDigits)) + '</span>' : '') + '</div>' +
      '<div class="pc-meta">' + esc(when) + '</div></div>' +
      '<div class="pc-chips">' + chips + '</div>' +
      (c.summary ? '<div class="pc-summary">' + esc(c.summary) + '</div>' : '') + promises +
      (c.followUpDate ? '<div class="pc-meta pc-follow">Follow up ' + esc(c.followUpDate) + '</div>' : '') +
      '<div class="pc-actions">' + actions + '</div>' +
      '<div class="pc-meta pc-status" data-cc-status="' + esc(c.id) + '"></div>' +
      '</div>';
  }

  // ── Split calls (Call to Close P2) ─────────────────────────────────
  // Pairs the open list suggests (call-merge-logic.js), indexed both ways.
  var mergeCache = { rows: null, idx: {} };
  function mergeIdx() {
    var MG = window.NBDCallMerge;
    if (!MG || isViewer()) return {};
    if (mergeCache.rows !== state.calls) {
      var idx = {};
      try {
        MG.candidates(state.calls).forEach(function (p) {
          idx[p.primaryId] = { other: p.secondaryId, first: true, gapMs: p.gapMs };
          idx[p.secondaryId] = { other: p.primaryId, first: false, gapMs: p.gapMs };
        });
      } catch (_) { idx = {}; }
      mergeCache = { rows: state.calls, idx: idx };
    }
    return mergeCache.idx;
  }
  function clock(ms) { return ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''; }
  function gapText(ms) { var m = Math.round(Math.max(0, Number(ms) || 0) / 60000); return m < 1 ? 'under a minute' : m + ' min'; }
  // The calls plus the merged redials (the needs-you rule keeps a redial only while a promise of Jo's on it is open).
  function withAway(rows, narrowed) {
    var away = Object.keys(state.mergedAway).map(function (k) { return state.mergedAway[k]; });
    if (narrowed) away = away.filter(fltPass);
    return away.length ? rows.concat(away) : rows;
  }
  function mergeRow(c) {
    if (!c || c.channel === 'text' || !canActOn(c)) return '';
    if (c.mergedInto) {
      var first = byId(c.mergedInto);
      return '<div class="cc-suggest cc-merge" data-cc-merge="' + esc(c.id) + '"><span>Merged into the ' + (first ? esc(clock(first.startedAtMs)) + ' ' : 'earlier ') +
        'call. It shows here while your promise on it is open.</span></div>';
    }
    if (c.mergedFrom) {
      // The redial may be older than the calls loaded: the card still says so and can split them.
      var away = state.mergedAway[c.id] && state.mergedAway[c.id].id === c.mergedFrom ? state.mergedAway[c.id] : null;
      // The brief reads both only on the rule call-brief.js briefInput keeps: the redial found, not on another customer, not personal.
      var both = !!(away && (!away.leadId || away.leadId === c.leadId) && away.status !== 'personal' && away.callType !== 'personal' && away.callType !== 'spam');
      return '<div class="cc-suggest cc-merge" data-cc-merge="' + esc(c.id) + '"><span>Merged with the redial' + (away ? ' at ' + esc(clock(away.startedAtMs)) +
        (away.durationSec ? ' (' + esc(fmtDur(away.durationSec)) + ')' : '') : '') + (both ? '. One call now: the brief reads both.' : ', but ' + (!away ? 'the redial is not in this list' : away.leadId && away.leadId !== c.leadId
        ? 'it is filed on another customer' : 'it is marked personal or spam') + ', so the brief reads this call alone.') + '</span>' +
        '<span class="pc-actions">' + (away && away.storagePath ? '<button type="button" class="btn btn-ghost pc-play" data-cc="play" data-id="' + esc(away.id) + '">▶ Play the redial</button>' : '') +
        '<button type="button" class="btn btn-ghost pc-play cc-suggest-btn" data-cc="unmerge" data-id="' + esc(c.id) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>Undo merge</button></span>' +
        (away ? '<div class="pc-audio" data-cc-audio="' + esc(away.id) + '"></div><div class="pc-meta pc-status" data-cc-status="' + esc(away.id) + '"></div>' : '') + '</div>';
    }
    var m = mergeIdx()[c.id];
    var o = m ? byId(m.other) : null;
    if (!o || !canActOn(o) || isThu(c) || isThu(o)) return '';
    var note = m.first ? 'The line may have dropped: the same number called again at ' + clock(o.startedAtMs) + ', ' + gapText(m.gapMs) + ' after this call ended.'
      : 'This may be a redial of the ' + clock(o.startedAtMs) + ' call from the same number, ' + gapText(m.gapMs) + ' after it ended.';
    return '<div class="cc-suggest cc-merge" data-cc-merge="' + esc(c.id) + '"><span>Looks like one call. Merge?</span><span class="cc-suggest-note">' + esc(note) +
      ' Both recordings and notes stay; the redial leaves the list and the brief reads both.</span>' +
      '<button type="button" class="btn btn-ghost pc-play cc-suggest-btn" data-cc="merge" data-id="' + esc(c.id) + '" data-arg="' + esc(o.id) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>Merge into one call</button></div>';
  }

  // AI next step (2026-12-03): the one thing to do next after this call, from
  // the shared brain (next-step-logic.js, the same rule Home and the customer
  // page read). The button opens the CRM's own flow; nothing is sent from here.
  function nextStepRow(c, lead) {
    var NS = window.NBDNextStep;
    if (!NS || isViewer()) return '';
    var today = todayYmd();
    return nextStepBlock(c, lead, NS.fromCall(c, lead, Date.now(), today), today);
  }
  // The box itself, for a call card and for a Next steps row. c may be a lead
  // row's stand-in ({ id: 'L:<leadId>', leadId, nextStep }): no call behind it.
  function nextStepBlock(c, lead, s, today) {
    var NS = window.NBDNextStep;
    var d = s && NS && NS.describe(s, today);
    if (!d) return '';
    return '<div class="cc-next' + (d.due.state ? ' cc-next-' + d.due.state : '') + '" data-cc-next="' + esc(c.id) + '">' +
      '<div class="cc-next-head"><span class="cc-next-tag">Next step</span>' + (d.due.text ? '<span class="cc-next-due">' + esc(d.due.text) + '</span>' : '') + '</div>' +
      (d.why ? '<div class="cc-next-why">' + esc(d.why) + '</div>' : '') +
      (state.nextSched === c.id ? nextSchedForm(c, s) : nextStepButton(c, lead, s.action, d)) +
      '</div>';
  }

  // Call back / Text back are plain phone links (the phone dials or texts;
  // the CRM sends nothing). Text back starts from the drafted reply when the
  // server wrote one. Every other action is a button the click handler maps.
  function nextStepButton(c, lead, action, d) {
    var label = esc(d.icon + ' ' + d.label), t = telOf(c, lead);
    if ((action === 'call_back' || action === 'follow_up_estimate') && t) return '<a class="btn btn-orange cc-next-btn cc-reach" href="tel:' + t + '" data-cc-reach="call">' + label + '</a>';
    if (action === 'text_back' && t) {
      var href = c.replyDraft && SMS_HREF_RE.test(String(c.replyDraft.smsHref || '')) ? iosSafeSms(c.replyDraft.smsHref) : 'sms:' + t;
      return '<a class="btn btn-orange cc-next-btn cc-reach" href="' + esc(href) + '" data-cc-reach="text">' + label + '</a>';
    }
    return '<button type="button" class="btn btn-orange cc-next-btn" data-cc="nextstep" data-id="' + esc(c.id) + '" data-arg="' + esc(action) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>' + label + '</button>';
  }

  // Schedule inspection / Set adjuster meeting: one date-and-time box, then
  // the CRM's one appointment writer (lead-events.js NBDLeadEvents.add: a
  // leads/{id}/tasks event the Schedule view, calendar and timeline all show).
  var SCHED_TITLE = { schedule_inspection: 'Inspection', meet_adjuster: 'Adjuster meeting' };
  function nextSchedForm(c, s) {
    var v = s.by ? s.by + 'T10:00' : '';
    return '<div class="cc-next-sched"><label class="cc-next-when">When <input type="datetime-local" data-cc-next-when="' + esc(c.id) + '" value="' + esc(v) + '"></label>' +
      '<button type="button" class="btn btn-orange cc-next-btn" data-cc="nextsave" data-id="' + esc(c.id) + '" data-arg="' + esc(s.action) + '"' + (state.busy[c.id] ? ' disabled' : '') + '>Save to calendar</button>' +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nextcancel" data-id="' + esc(c.id) + '">Cancel</button></div>';
  }

  function renderCall(c, L) {
    if (c.channel === 'text') return renderTextDay(c, L);
    var lead = c.leadId ? L[c.leadId] : null;
    var who = c.contactName || leadName(lead) || fmtPhone(c.phoneDigits) || 'Unknown caller';
    var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    var dir = c.direction === 'outbound' ? '↗ You called' : c.direction === 'inbound' ? '↙ They called' : 'Call';
    var bucketLabel = { customer: 'Customer', insurance: 'Insurance', contact: 'Contact', unknown: 'Unknown number' }[c.bucket] || '';
    var chips = chip(dir) + (bucketLabel ? chip(bucketLabel, 'cc-chip-' + esc(c.bucket)) : '') +
      (c.urgent ? chip('Urgent', 'cc-chip-urgent') : '') +
      (c.handledAtMs ? chip('Handled', 'cc-chip-done') : '') +
      (c.status === 'personal' ? chip('Personal', '') : '') +
      ((c.alternateLeadIds || []).length ? chip('Number on ' + (c.alternateLeadIds.length + 1) + ' customers', 'cc-chip-warn') : '') + labelChip(c);
    var status = c.status === 'noted' || c.status === 'personal' ? '' :
      c.status === 'too_large' ? 'Too long to transcribe automatically.' : c.status === 'short' ? 'Short call (under 15 seconds), not transcribed.' :
      (c.transcribeAttempts ? 'Transcription failed; it will retry.' : 'Notes appear here once it is transcribed.');
    var promises = (c.promises || []).length ? '<ul class="pc-promises">' + c.promises.map(function (p) {
      return '<li class="pc-promise pc-promise-' + (p.who === 'jo' ? 'jo' : 'them') + '"><span class="pc-promise-who">' + (p.who === 'jo' ? 'You' : 'They') + '</span> ' +
        esc(p.text) + (p.due ? ' <span class="pc-meta">by ' + esc(p.due) + '</span>' : '') + '</li>';
    }).join('') + '</ul>' : '';
    var busy = state.busy[c.id];
    // Speed-to-lead (2026-10-15): a missed call that is still open leads with
    // the reply already typed (functions/missed-call-reply-logic.js).
    var textBack = (!c.handledAtMs && c.replyDraft && SMS_HREF_RE.test(String(c.replyDraft.smsHref || '')))
      ? '<a class="btn btn-ghost pc-play cc-reach cc-textback" href="' + esc(iosSafeSms(c.replyDraft.smsHref)) + '" data-cc-reach="textback">💬 Text back</a>' : '';
    var actions = textBack + reachButtons(c, lead);
    if (c.storagePath || thuAudio(c)) actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="play" data-id="' + esc(c.id) + '">▶ Play</button>';
    if (lead) actions += '<a class="btn btn-ghost pc-play cc-link" href="/pro/customer.html?id=' + encodeURIComponent(c.leadId) + '">Open ' + esc(leadName(lead)) + '</a>';
    var thu = isThu(c);
    if (!isViewer()) {
      actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="' + (c.handledAtMs ? 'unhandled' : 'handled') + '" data-id="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>' + (c.handledAtMs ? 'Not handled' : '✓ Handled') + '</button>' + labelBtn(c);
      if (thu) { if (c.leadId && briefGate(c) === 'draft') actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="brief" data-id="' + esc(c.id) + '">📝 Draft from this call</button>'; }
      else {
      // Promise capture (2026-10-12): what did you promise? A dated task, never forgotten.
      if (!c.handledAtMs && c.status !== 'personal') actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="promise" data-id="' + esc(c.id) + '">📌 Promise</button>';
      var bg = c.leadId ? briefGate(c) : '';
      if (bg === 'draft') actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="brief" data-id="' + esc(c.id) + '">📝 Draft from this call</button>';
      else if (bg === 'confirm') actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="attachopen" data-id="' + esc(c.id) + '">Confirm the customer first</button>';
      if (txGate(c)) actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="tx" data-id="' + esc(c.id) + '">Transcribe now</button>';
      if (c.status === 'personal') {
        actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="notpersonal" data-id="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>It wasn\'t personal</button>';
      }
      if (!c.leadId) {
        // No "+ New lead" when the number is already a customer's (that's
        // a duplicate — the File on row above offers them instead).
        actions += (leadForNumber(c.phoneDigits) || taggedNotInCrm(c) ? '' : '<button type="button" class="btn btn-ghost pc-play" data-cc="newlead" data-id="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>+ New lead</button>') +
          '<button type="button" class="btn btn-ghost pc-play" data-cc="attachopen" data-id="' + esc(c.id) + '">Attach to customer…</button>';
      }
      }
    }
    return '<div class="panel pc-card cc-card' + (c.handledAtMs ? ' is-handled' : '') + '" data-call-id="' + esc(c.id) + '">' +
      '<div class="pc-head"><div class="pc-who">' + esc(who) + (c.contactName && c.phoneDigits ? ' <span class="pc-meta">' + esc(fmtPhone(c.phoneDigits)) + '</span>' : '') + '</div>' +
      '<div class="pc-meta">' + esc(when) + (c.durationSec ? ' · ' + esc(fmtDur(c.durationSec)) : '') + '</div></div>' +
      '<div class="pc-chips">' + chips + '</div>' +
      (c.summary ? '<div class="pc-summary">' + esc(c.summary) + '</div>' : '') + nextStepRow(c, lead) + promises +
      (c.followUpDate ? '<div class="pc-meta pc-follow">Follow up ' + esc(c.followUpDate) + '</div>' : '') +
      (status ? '<div class="pc-meta">' + esc(status) + '</div>' : '') + (thu && !isViewer() ? thuNotes(c) + THU_NOTE : '') +
      fileRow(c) + suggestRow(c) + mergeRow(c) + outcomeRow(c) +
      '<div class="pc-actions">' + actions + '</div>' +
      '<div class="cc-attach" data-cc-attach="' + esc(c.id) + '" hidden></div>' +
      '<div class="pc-audio" data-cc-audio="' + esc(c.id) + '"></div>' +
      transcriptBlock(c) +
      '<div class="pc-meta pc-status" data-cc-status="' + esc(c.id) + '"></div>' +
      '</div>';
  }

  // The "Transcript" expander, shared by the single-call card and each call
  // in a grouped card (a native <details>: no handler, CSP-safe). Text days
  // have no transcript and never show one.
  // "How did the call go?" (js/call-outcomes.js): '' until flag callOutcomes loads it.
  function outcomeRow(c) { return window.NBDCallOutcomes ? window.NBDCallOutcomes.row(c, render) : ''; }
  function transcriptBlock(c) {
    if (!c || c.channel === 'text' || !c.transcript) return '';
    return '<details class="pc-transcript"><summary>Transcript</summary><div class="pc-transcript-body">' + esc(c.transcript) + '</div></details>';
  }

  // One person's open calls and text days in one card, newest first, with
  // one ✓ Handled for all of them. A person with a single open call keeps
  // the ordinary call card.
  function renderGroup(g, L) {
    var latest = g.calls[0];
    var lead = latest.leadId ? L[latest.leadId] : null;
    var who = leadName(lead) || latest.contactName || fmtPhone(latest.phoneDigits) || 'Unknown caller';
    var ids = g.calls.map(function (c) { return c.id; });
    var busy = ids.some(function (id) { return state.busy[id]; });
    var bucketLabel = lead ? 'Customer' : ({ insurance: 'Insurance', contact: 'Contact', unknown: 'Unknown number' }[latest.bucket] || '');
    var chips = chip(g.calls.length + ' open') + (bucketLabel ? chip(bucketLabel, 'cc-chip-' + esc(lead ? 'customer' : latest.bucket)) : '') +
      (g.calls.some(function (c) { return c.urgent; }) ? chip('Urgent', 'cc-chip-urgent') : '') + labelChip(latest);
    var items = g.calls.map(function (c) {
      var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      var kind = c.channel === 'text' ? '💬 ' + (c.messageCount || 0) + ' text' + (c.messageCount === 1 ? '' : 's')
        : c.direction === 'outbound' ? '↗ You called' : c.direction === 'inbound' ? '↙ They called' : 'Call';
      var promises = (c.promises || []).length ? '<ul class="pc-promises">' + c.promises.map(function (p) {
        return '<li class="pc-promise pc-promise-' + (p.who === 'jo' ? 'jo' : 'them') + '"><span class="pc-promise-who">' + (p.who === 'jo' ? 'You' : 'They') + '</span> ' +
          esc(p.text) + (p.due ? ' <span class="pc-meta">by ' + esc(p.due) + '</span>' : '') + '</li>';
      }).join('') + '</ul>' : '';
      return '<li class="cc-group-call" data-call-id="' + esc(c.id) + '">' +
        '<div class="pc-meta">' + esc(when) + ' · ' + esc(kind) + (c.durationSec ? ' · ' + esc(fmtDur(c.durationSec)) : '') + (c.urgent ? ' · <b>urgent</b>' : '') + '</div>' +
        (c.summary ? '<div class="pc-summary">' + esc(c.summary) + '</div>' : '') + promises +
        (c.followUpDate ? '<div class="pc-meta pc-follow">Follow up ' + esc(c.followUpDate) + '</div>' : '') + mergeRow(c) + outcomeRow(c) +
        (c.storagePath ? '<div class="pc-actions"><button type="button" class="btn btn-ghost pc-play" data-cc="play" data-id="' + esc(c.id) + '">▶ Play</button></div>' +
          '<div class="pc-audio" data-cc-audio="' + esc(c.id) + '"></div><div class="pc-meta pc-status" data-cc-status="' + esc(c.id) + '"></div>' : '') +
        // 2026-12-01: each call in a group gets its own transcript, as a single-call card has (left out when groups were added in #2049).
        transcriptBlock(c) +
        '</li>';
    }).join('');
    var actions = reachButtons(latest, lead);
    // Filing goes through a CALL (texts are matched by the text ingest; the
    // server re-files the number's texts with it).
    var anchor = g.calls.filter(function (c) { return c.channel !== 'text' && !isThu(c); })[0] || null;
    var promiseIds = g.calls.filter(function (c) { return !isThu(c); }).map(function (c) { return c.id; });
    var withTarget = g.calls.filter(function (c) { return fileTarget(c); })[0] || anchor;
    if (lead) actions += '<a class="btn btn-ghost pc-play cc-link" href="/pro/customer.html?id=' + encodeURIComponent(latest.leadId) + '">Open ' + esc(leadName(lead)) + '</a>';
    if (!isViewer()) {
      actions += '<button type="button" class="btn btn-ghost pc-play" data-cc="handledgroup" data-ids="' + esc(ids.join(',')) + '" data-id="' + esc(latest.id) + '"' + (busy ? ' disabled' : '') + '>✓ Handled (all ' + g.calls.length + ')</button>' +
        (promiseIds.length ? '<button type="button" class="btn btn-ghost pc-play" data-cc="promise" data-ids="' + esc(promiseIds.join(',')) + '" data-id="' + esc(promiseIds[0]) + '">📌 Promise</button>' : '') + labelBtn(latest);
      if (!latest.leadId && anchor) {
        actions += (leadForNumber(anchor.phoneDigits) || taggedNotInCrm(anchor) ? '' : '<button type="button" class="btn btn-ghost pc-play" data-cc="newlead" data-ids="' + esc(ids.join(',')) + '" data-id="' + esc(anchor.id) + '"' + (busy ? ' disabled' : '') + '>+ New lead</button>') +
          '<button type="button" class="btn btn-ghost pc-play" data-cc="attachopen" data-id="' + esc(anchor.id) + '">Attach to customer…</button>';
      }
    }
    return '<div class="panel pc-card cc-card cc-group" data-call-id="' + esc(latest.id) + '" data-group="' + esc(g.key) + '">' +
      '<div class="pc-head"><div class="pc-who">' + esc(who) + (!lead && latest.contactName && latest.phoneDigits ? ' <span class="pc-meta">' + esc(fmtPhone(latest.phoneDigits)) + '</span>' : '') + '</div>' +
      '<div class="pc-meta">' + g.calls.length + ' open · latest ' + esc(latest.startedAtMs ? new Date(latest.startedAtMs).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '') + '</div></div>' +
      '<div class="pc-chips">' + chips + '</div>' +
      '<ul class="cc-group-calls">' + items + '</ul>' +
      (latest.leadId ? '' : fileRow(withTarget, ids)) +
      '<div class="pc-actions">' + actions + '</div>' +
      '<div class="cc-attach" data-cc-attach="' + esc((anchor || latest).id) + '" data-ids="' + esc(ids.join(',')) + '" hidden></div>' +
      '<div class="pc-meta pc-status" data-cc-status="' + esc((anchor || latest).id) + '"></div>' +
      '</div>';
  }

  // Reads that failed this load: never rendered as an empty / all-clear list.
  function readProblems() {
    var out = state.readFailed.slice();
    if (promises.error) out.push("the 'said you'd do' list");
    return out;
  }
  function readBanner() {
    return '<div class="panel pc-card cc-health cc-health-bad cc-readfail" role="status">⚠ Could not load ' + esc(readProblems().join(', ')) +
      ' just now. What you see may be missing people - this is NOT an all-clear. <button type="button" class="btn btn-ghost" data-cc="reload">Try again</button></div>';
  }
  function capBanner() {
    var d = new Date(state.cappedBefore).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return '<div class="panel pc-card cc-health cc-health-warn cc-capnote" role="status">Showing only your newest ' + LIMIT + ' calls and texts (back to ' + esc(d) +
      '). An open promise from before that is not on this list - Home counts it.</div>';
  }

  // "When" chips (Today / Yesterday / Last 24 hours / 7 / 30 days / Pick dates), two date boxes while picking, direction and
  // order chips, status chips (Unhandled / Handled / Urgent / Has promise / Short calls), and a one-line summary with a Clear button whenever something narrows the list.
  // Needs attention never holds a handled call, so Handled there is always empty: the chip is off and says why.
  var HANDLED_OFF = 'Handled calls are never on Needs attention. Open the All tab to see them.';
  function filterBar(shown, people, inSheet) {
    if (!FX) return '<div class="cc-filter-sum cc-filter-down" role="alert">Filters could not load, so the list below is NOT filtered. Reload the page to try again.</div>';
    function chipBtn(kind, id, label, on, off) {
      return '<button type="button" class="cc-tab cc-fchip' + (on ? ' is-on' : '') + '" aria-pressed="' + (on ? 'true' : 'false') + '" data-cc="' + kind + '" data-arg="' + id + '"' + (off ? ' disabled aria-disabled="true" title="' + esc(off) + '"' : '') + '>' + esc(label) + '</button>';
    }
    var cur = FX.matchView ? FX.matchView(flt) : null;
    var views = FX.VIEWS ? '<div class="cc-fbar cc-views" role="group" aria-label="Views">' + FX.VIEWS.map(function (w) { return chipBtn('view', w.id, w.label, cur === w.id); }).join('') + '</div>' : '';
    var when = FX.RANGES.map(function (r) { return chipBtn('range', r[0], r[1], flt.range === r[0] || (r[0] === 'custom' && state.customOpen)); }).join('');
    var dates = (flt.range === 'custom' || state.customOpen)
      ? '<div class="cc-date-row"><label class="cc-date-lbl">From <input type="date" class="cc-date" data-cc-date="from" value="' + esc(flt.from) + '" aria-label="From date"></label>' +
        '<label class="cc-date-lbl">To <input type="date" class="cc-date" data-cc-date="to" value="' + esc(flt.to) + '" aria-label="To date"></label></div>'
      : '';
    var dirs = FX.DIRS.map(function (d) { return chipBtn('dir', d[0], d[1], flt.dir === d[0]); }).join('');
    var stats = FX.STATUSES ? '<div class="cc-fbar cc-status" role="group" aria-label="Status">' + FX.STATUSES.map(function (s) { return chipBtn('status', s[0], s[1], flt.status === s[0], s[0] === 'handled' && state.filter === 'attention' ? HANDLED_OFF : ''); }).join('') + '</div>' : '';
    var sorts = state.filter === 'attention' || inSheet ? '' : '<span class="cc-sep" aria-hidden="true"></span>' + FX.SORTS.map(function (o) { return chipBtn('sort', o[0], o[1], flt.sort === o[0]); }).join('');
    var sum = !inSheet && FX.isActive(flt)
      ? '<div class="cc-filter-sum">Showing ' + shown + (people ? (shown === 1 ? ' person' : ' people') : ' of ' + state.calls.length) + ' \u00b7 ' + esc(FX.describe(flt, todayYmd()).join(' \u00b7 ')) + ' <button type="button" class="cc-clear" data-cc="clearfilters">Clear</button></div>'
      : '';
    return views + '<div class="cc-fbar cc-when" role="group" aria-label="When">' + when + '</div>' + dates +
      '<div class="cc-fbar cc-dirsort" role="group" aria-label="Direction and order">' + dirs + sorts + '</div>' + stats + sum;
  }

  // CRM audit 2026-11-06 (VW-F15): a Handled / attach re-renders the list.
  // Carry any recording player across, so a call that is playing keeps playing.
  function render() {
    var el = root();
    var live = {};
    var canQ = !!(el && typeof el.querySelectorAll === 'function');
    if (canQ) el.querySelectorAll('[data-cc-audio] audio').forEach(function (a) { live[a.parentNode.getAttribute('data-cc-audio')] = a; });
    renderList();
    Object.keys(live).forEach(function (id) {
      var slot = canQ && el.querySelector('[data-cc-audio="' + CSS.escape(id) + '"]');
      if (slot && !slot.querySelector('audio')) slot.appendChild(live[id]);
    });
  }
  // VW-F15: the recordings are blobs held in memory; free them when the page goes.
  if (typeof window.addEventListener === 'function') window.addEventListener('pagehide', function () {
    Object.keys(state.blobUrls).forEach(function (k) { try { URL.revokeObjectURL(state.blobUrls[k]); } catch (_) {} });
    state.blobUrls = {};
  });
  state.expanded = {}; state.sheet = ''; state.panels = false; state.moreTabs = false; state.info = false;
  // the flag arrives after the view may already be drawn; Escape closes the sheet
  if (typeof window.addEventListener === 'function') window.addEventListener('nbd:flags-loaded', function () { if (state.loaded) render(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.sheet) { state.sheet = ''; render(); } });
  // ── Compact view (2026-11-20, phone sweep; behind the feature flag callCenterCompact) ─────────────────────────
  // The Call Center took 1,197 px of controls before the first call and 400+ px per call at 393 px wide. With the flag on:
  // a slim header (the explainer is behind an info button, status and settings fold into one row), four tabs plus "More",
  // ONE "Sort / Filter" row that opens a bottom sheet, and each call is a collapsed row (name, time, chips, a two-line summary,
  // Call / Text / Handled / More). "More" opens the same full card as before. With the flag off none of this runs.
  function compactOn() {
    // 2026-12-03 (Jo): compact is the default on phone and desktop. callCenterCompact: false brings the full layout back.
    var F = window.NBDFlags;
    var off = !!(F && typeof F.get === 'function' && F.get('callCenterCompact') === false);
    return !off && !!(FX && FX.sortListBy);
  }
  var sortSel = FX && FX.loadSort ? FX.loadSort(lsStore()) : { list: 'new', people: 'smart' };
  function sortSave() { if (FX && FX.saveSort) FX.saveSort(lsStore(), sortSel); }
  function nameOfCall(c) { var lead = c.leadId ? leadsById()[c.leadId] : null; return c.contactName || leadName(lead) || ''; }
  function nameOfGroup(g) { var c = g.calls[0], lead = c.leadId ? leadsById()[c.leadId] : null; return leadName(lead) || c.contactName || ''; }
  var PRIMARY_TABS = ['attention', 'nextsteps', 'all', 'rescue'];

  function compactPanels(html) {
    if (!html) return '';
    return '<button type="button" class="cc-panels-btn" data-cc="panels" aria-expanded="' + (!!state.panels) + '">' + (health && health.error ? '⚠ ' : '') +
      'Status and settings <span aria-hidden="true">' + (state.panels ? '▴' : '▾') + '</span></button>' + (state.panels ? '<div class="cc-panels">' + html + '</div>' : '');
  }
  function compactTab(f, active, counts) {
    return '<button type="button" role="tab" id="ccTab-' + f[0] + '" aria-controls="ccPanel" tabindex="' + (active[0] === f[0] ? '0' : '-1') + '" class="cc-tab' + (state.filter === f[0] ? ' is-on' : '') +
      '" aria-selected="' + (state.filter === f[0]) + '" data-cc="filter" data-arg="' + f[0] + '">' + esc(f[1]) + ' <span class="cc-count">' + counts[f[0]] + '</span></button>';
  }
  function compactTabs(active, counts) {
    var all = filtersNow();
    var prim = all.filter(function (f) { return PRIMARY_TABS.indexOf(f[0]) > -1; });
    var rest = all.filter(function (f) { return PRIMARY_TABS.indexOf(f[0]) === -1; });
    var on = rest.filter(function (f) { return f[0] === state.filter; })[0];
    var more = rest.length ? '<button type="button" class="cc-tab cc-tab-more' + (on || state.moreTabs ? ' is-on' : '') + '" data-cc="moretabs" aria-expanded="' + (!!state.moreTabs) + '">' +
      esc(on ? on[1] : 'More') + ' <span aria-hidden="true">▾</span></button>' : '';
    return prim.map(function (f) { return compactTab(f, active, counts); }).join('') + more;
  }
  function compactMoreTabs(active, counts) {
    var rest = filtersNow().filter(function (f) { return PRIMARY_TABS.indexOf(f[0]) === -1; });
    return state.moreTabs && rest.length ? '<div class="cc-more-tabs" role="group" aria-label="More categories">' + rest.map(function (f) { return compactTab(f, active, counts); }).join('') + '</div>' : '';
  }
  function compactBar(shownN, people) {
    if (!FX) return filterBar(shownN, people);   // says the filters could not load
    var list = people ? FX.SORT_PEOPLE : FX.SORT_LIST, cur = people ? sortSel.people : sortSel.list;
    var curLabel = String((list.filter(function (s) { return s[0] === cur; })[0] || list[0])[1]).split(':')[0];
    var n = FX.describe(flt, todayYmd()).length;
    var sum = FX.isActive(flt)
      ? '<div class="cc-filter-sum">Showing ' + shownN + (people ? (shownN === 1 ? ' person' : ' people') : ' of ' + state.calls.length) + ' · ' + esc(FX.describe(flt, todayYmd()).join(' · ')) +
        ' <button type="button" class="cc-clear" data-cc="clearfilters">Clear</button></div>'
      : '';
    return '<div class="cc-cbar"><button type="button" class="cc-cbtn" data-cc="sheet" data-arg="sort" aria-haspopup="dialog">Sort: ' + esc(curLabel) + ' <span aria-hidden="true">▾</span></button>' +
      '<button type="button" class="cc-cbtn' + (n ? ' is-on' : '') + '" data-cc="sheet" data-arg="filter" aria-haspopup="dialog">Filter' + (n ? ' (' + n + ')' : '') + ' <span aria-hidden="true">▾</span></button></div>' + sum;
  }
  function compactSheet(people) {
    if (!state.sheet || !FX) return '';
    var body;
    if (state.sheet === 'sort') {
      var list = people ? FX.SORT_PEOPLE : FX.SORT_LIST, cur = people ? sortSel.people : sortSel.list;
      body = '<div class="cc-sheet-h">Sort ' + (people ? 'people' : 'calls') + '</div><div role="radiogroup" aria-label="Sort order">' + list.map(function (s) {
        return '<button type="button" class="cc-sheet-opt' + (s[0] === cur ? ' is-on' : '') + '" role="radio" aria-checked="' + (s[0] === cur) + '" data-cc="cxsort" data-arg="' + s[0] + '">' + esc(s[1]) + (s[0] === cur ? ' ✓' : '') + '</button>';
      }).join('') + '</div>';
    } else {
      body = '<div class="cc-sheet-h">Filter</div>' + filterBar(0, people, true);
    }
    return '<div class="cc-sheet-back" data-cc="sheet" data-arg=""></div><div class="cc-sheet" role="dialog" aria-modal="true" aria-label="' + (state.sheet === 'sort' ? 'Sort' : 'Filter') + '">' + body +
      '<button type="button" class="btn btn-orange cc-sheet-done" data-cc="sheet" data-arg="">Done</button></div>';
  }

  // One collapsed row for a call (calls.length 1) or for a person with several open calls (g).
  function compactRow(c, L, calls, key, g) {
    var lead = c.leadId ? L[c.leadId] : null;
    var who = (g ? (leadName(lead) || c.contactName) : (c.contactName || leadName(lead))) || fmtPhone(c.phoneDigits) || 'Unknown caller';
    var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    var dir = c.direction === 'outbound' ? '↗ ' : c.direction === 'inbound' ? '↙ ' : '';
    var np = calls.reduce(function (n, x) { return n + ((x.promises || []).length); }, 0);
    var chips = (calls.some(function (x) { return x.urgent; }) ? chip('Urgent', 'cc-chip-urgent') : '') + (g ? chip(calls.length + ' open') : '') + (np ? chip('📌 ' + np) : '') +
      (!g && c.handledAtMs ? chip('Handled', 'cc-chip-done') : '') + (c.status === 'personal' ? chip('Personal', '') : '') + labelChip(c);
    var why = state.filter === 'attention' && sortSel.people === 'smart' && FX.smartReason ? FX.smartReason(g || { calls: calls }, Date.now()) : '';
    if (why && why !== 'Urgent') chips += chip(why, 'cc-chip-why');
    var sum = c.summary || (c.status === 'short' ? 'Short call, not transcribed.' : '');
    // The person's AI next step as one line (2026-12-03): compact rows hid it; its button is in the opened card.
    var NS = window.NBDNextStep, tdy = todayYmd();
    var st = NS && !isViewer() ? (lead ? NS.forPerson(lead, calls, Date.now(), tdy) : NS.fromCall(c, null, Date.now(), tdy)) : null;
    var sd = st && NS.describe(st, tdy);
    var nextLine = sd ? '<span class="cc-row-next' + (sd.due.state ? ' cc-next-' + sd.due.state : '') + '"><b>' + esc(sd.icon + ' ' + sd.label) + '</b>' + (sd.due.text ? ' · <span class="cc-next-due">' + esc(sd.due.text) + '</span>' : '') + '</span>' : '';
    var busy = calls.some(function (x) { return state.busy[x.id]; });
    var ids = calls.map(function (x) { return x.id; });
    var acts = reachButtons(c, lead);
    if (!isViewer()) {
      if (g) acts += '<button type="button" class="btn btn-ghost pc-play" data-cc="handledgroup" data-ids="' + esc(ids.join(',')) + '" data-id="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>✓ Handled (all ' + calls.length + ')</button>';
      else acts += '<button type="button" class="btn btn-ghost pc-play" data-cc="' + (c.handledAtMs ? 'unhandled' : 'handled') + '" data-id="' + esc(c.id) + '"' + (busy ? ' disabled' : '') + '>' + (c.handledAtMs ? 'Not handled' : '✓ Handled') + '</button>';
    }
    acts += '<button type="button" class="btn btn-ghost pc-play cc-more" data-cc="expand" data-id="' + esc(key) + '" aria-expanded="false">More ▾</button>';
    return '<div class="panel pc-card cc-card cc-row' + (!g && c.handledAtMs ? ' is-handled' : '') + '" data-call-id="' + esc(c.id) + '"' + (g ? ' data-group="' + esc(g.key) + '"' : '') + '>' +
      '<button type="button" class="cc-row-main" data-cc="expand" data-id="' + esc(key) + '" aria-expanded="false" aria-label="Show everything for ' + esc(who) + '">' +
      '<span class="cc-row-top"><span class="pc-who">' + esc(who) + '</span><span class="pc-meta">' + esc(dir + when) + (!g && c.durationSec ? ' · ' + esc(fmtDur(c.durationSec)) : '') + '</span></span>' +
      (chips ? '<span class="pc-chips">' + chips + '</span>' : '') + (sum ? '<span class="cc-row-sum">' + esc(sum) + '</span>' : '') + nextLine + '</button>' +
      '<div class="cc-row-acts pc-actions">' + acts + '</div></div>';
  }
  function compactCall(c, L) {
    if (c.channel === 'text') return renderCall(c, L);   // a day of texts keeps its own card
    if (state.expanded['c:' + c.id]) return '<div class="cc-exp">' + renderCall(c, L) + '<button type="button" class="cc-less" data-cc="expand" data-id="' + esc('c:' + c.id) + '">Show less ▴</button></div>';
    return compactRow(c, L, [c], 'c:' + c.id, null);
  }
  function compactPerson(g, L) {
    if (g.calls.length === 1) return compactCall(g.calls[0], L);
    if (state.expanded['g:' + g.key]) return '<div class="cc-exp">' + renderGroup(g, L) + '<button type="button" class="cc-less" data-cc="expand" data-id="' + esc('g:' + g.key) + '">Show less ▴</button></div>';
    return compactRow(g.calls[0], L, g.calls, 'g:' + g.key, g);
  }

  function renderList() {
    var el = root();
    if (!el) return;
    var L = leadsById();
    var counts = {};
    // base = the list after the date / direction filters; the tab counts, the list and the people-grouping all read it.
    var base = FX && FX.isActive(flt) ? state.calls.filter(fltPass) : state.calls;
    // A merged redial is off every list but the promise ones (Needs attention, Old promises) while it carries an open promise of Jo's.
    var promiseBase = withAway(base, FX && FX.isActive(flt));
    filtersNow().forEach(function (f) { counts[f[0]] = (f[0] === 'oldpromises' ? promiseBase : base).filter(f[2]).length; });
    // Needs attention counts PEOPLE (Jo, 2026-10-02), like Home and the alert.
    counts.attention = groupNeeds(promiseBase).length;
    var nextRows = nextOn() ? nextList(L) : [];
    counts.nextsteps = nextRows.length;
    // The sidebar badge and the "One at a time" deck are never narrowed by the filters: they are the real open list.
    var navCount = base === state.calls ? counts.attention : groupNeeds(withAway(state.calls)).length;
    var badge = document.getElementById('callsNavBadge');
    if (badge) { badge.textContent = navCount ? String(navCount) : ''; badge.classList.toggle('dn', !navCount); }
    var active = filtersNow().filter(function (f) { return f[0] === state.filter; })[0] || FILTERS[0];
    var rows = (state.filter === 'attention' || state.filter === 'oldpromises' ? promiseBase : base).filter(active[2]).filter(function (c) { return matchesSearch(c, L); });
    var CX = compactOn();
    if (FX && state.filter !== 'attention') rows = CX ? FX.sortListBy(rows, sortSel.list, nameOfCall) : FX.sortCalls(rows, flt.sort);
    // what the filter line reports: the people shown on Needs attention, the rows everywhere else
    var shownN = rows.length;
    if (state.filter === 'attention') {
      var seen = {};
      rows.forEach(function (c) { seen[c.id] = true; });
      shownN = groupNeeds(promiseBase).filter(function (g) { return g.calls.some(function (c) { return seen[c.id]; }); }).length;
    }
    var head = '<div class="page-hdr cc-hdr"><h1 class="cc-title"><span aria-hidden="true">📞</span> Call Center</h1>' +
      (CX ? '<button type="button" class="cc-info" data-cc="info" aria-expanded="' + (!!state.info) + '" aria-label="About this screen">ⓘ</button>' : '') +
      ((!CX || state.info) ? '<p class="cc-sub">Calls and texts from your phone, filed automatically. AI notes list who promised what. "Needs attention" covers the last 14 days.</p>' : '') +
      (navCount && !isViewer() && window.NBDTriageDeck ? '<button type="button" class="btn btn-orange pc-play cc-deck-btn" data-cc="deck">One at a time (' + navCount + ')</button>' : '') +
      (promises.items.length && !isViewer() && window.NBDTriageDeck ? ' <button type="button" class="btn btn-orange pc-play cc-deck-btn" data-cc="promises">Said you\'d do (' + groupPromises(promises.items).length + ')</button>' : '') +
      // Owner only (the callable refuses anyone else; promises.denied = not the owner).
      (promises.loaded && !promises.denied && !isViewer() ? ' <button type="button" class="btn btn-ghost pc-play cc-deck-btn" data-cc="tagmatch">Match my tagged contacts</button>' : '') +
      (wordsOn() ? ' <button type="button" class="btn btn-ghost pc-play cc-deck-btn" data-cc="words" aria-expanded="' + !!state.words + '">Customer words</button>' : '') +
      '</div>' + (CX ? compactPanels(healthPanel() + tagPanel() + autoBriefPanel()) : healthPanel() + tagPanel() + autoBriefPanel());
    // A viewer reads no calls or texts (Call to Close Q11): with nothing to search or
    // filter, the "hidden for your role" note shows without the toolbar's tabs and chips.
    var viewerNote = state.loaded && !state.error && !state.calls.length && isViewer();
    if (!viewerNote) head += '<div class="cc-toolbar"><input type="search" class="cc-search" id="ccSearch" placeholder="Search name, number, notes…" aria-label="Search calls" value="' + esc(state.q) + '">' +
      '<div class="cc-filters" role="tablist" aria-label="Call categories">' + (CX ? compactTabs(active, counts) : filtersNow().map(function (f) {
        return '<button type="button" role="tab" id="ccTab-' + f[0] + '" aria-controls="ccPanel" tabindex="' + (active[0] === f[0] ? '0' : '-1') + '" class="cc-tab' + (state.filter === f[0] ? ' is-on' : '') + '" aria-selected="' + (state.filter === f[0]) + '" data-cc="filter" data-arg="' + f[0] + '">' +
          esc(f[1]) + ' <span class="cc-count">' + counts[f[0]] + '</span></button>';
      }).join('')) + '</div>' + (CX ? compactMoreTabs(active, counts) : '') +
      // Next steps lists people by their step: the date / direction / status filters and the sort do not apply there.
      (state.filter === 'nextsteps' && nextOn() ? '' : CX ? compactBar(shownN, state.filter === 'attention') : filterBar(shownN, state.filter === 'attention')) + '</div>';
    var body;
    if (!state.loaded) body = '<div class="cc-empty">Loading calls…</div>';
    else if (state.filter === 'nextsteps' && nextOn()) {
      var tdy = todayYmd();
      var lw = leadWaitSplit(nextRows) || { head: '', late: [], rest: nextRows };
      var lateShown = lw.late.slice(0, NEXT_MAX);
      var restShown = lw.rest.slice(0, NEXT_MAX - lateShown.length);   // none when the late rows alone fill the list
      body = lw.head + lateShown.map(function (r) { return nextRowHtml(r, tdy); }).join('') +
        (restShown.length ? '<div class="cc-empty cc-rescue-note">Everyone with a next step, most pressing first. Each button opens the CRM\'s own screen; nothing is sent until you confirm it.</div>' +
        restShown.map(function (r) { return nextRowHtml(r, tdy); }).join('')
        : lateShown.length ? '' : '<div class="cc-empty">' + (state.q ? 'No one matches.' : 'No next steps right now. Every customer is either waiting on a date you set or has nothing due.') + '</div>') +
        (nextRows.length > NEXT_MAX ? '<div class="cc-empty">Showing the top ' + NEXT_MAX + ' of ' + nextRows.length + '. Search to find someone else.</div>' : '');
      shownN = Math.min(nextRows.length, NEXT_MAX);
    }
    else if (state.error && !state.calls.length) body = '<div class="cc-empty">' + esc(state.error) + '</div>';
    else if (!state.calls.length && isViewer()) body = '<div class="cc-empty cc-hidden-note" role="status">Calls and texts are hidden for your role.</div>';
    else if (!state.calls.length) body = '<div class="cc-empty">No calls yet. Recordings from your phone (Cube ACR) show up here within about 30 minutes of the call.</div>';
    else if (state.filter === 'rescue') body = rows.length ? '<div class="cc-empty cc-rescue-note">Calls 2-30 days old where nothing happened next' + (state.cappedBefore ? ', from the calls loaded' : '') + '. Brief it, set a follow-up, or dismiss it.</div>' + rows.map(function (c) { return rescueRow(c, L); }).join('')
      : '<div class="cc-empty">' + (state.q || (FX && FX.isActive(flt)) ? 'No calls match.' : 'Every customer call from the last 30 days has a next step.') + '</div>';
    else if (!rows.length && state.filter === 'attention' && flt.status === 'handled') body = '<div class="cc-empty">' + esc(HANDLED_OFF) + ' <button type="button" class="cc-clear" data-cc="filter" data-arg="all">Open All</button></div>';
    else if (!rows.length) body = '<div class="cc-empty">' + (state.filter === 'attention' && !state.q ? (readProblems().length ? 'Nothing in what loaded needs you.' : 'Nothing needs you. Every call is handled or filed.') : (FX && FX.isActive(flt) ? 'No calls match these filters. <button type="button" class="cc-clear" data-cc="clearfilters">Clear filters</button>' : 'No calls match.')) + '</div>';
    else if (state.filter === 'attention') {
      // A person shows when any of their open calls matches the search.
      var hit = {};
      rows.forEach(function (c) { hit[c.id] = true; });
      var people = groupNeeds(promiseBase).filter(function (g) { return g.calls.some(function (c) { return hit[c.id]; }); });
      if (CX) people = FX.sortPeopleBy(people, sortSel.people, nameOfGroup);
      body = people.map(function (g) { return CX ? compactPerson(g, L) : (g.calls.length === 1 ? renderCall(g.calls[0], L) : renderGroup(g, L)); }).join('');
    }
    else body = rows.slice(0, 150).map(function (c) { return CX ? compactCall(c, L) : renderCall(c, L); }).join('') +
      (rows.length > 150 ? '<div class="cc-empty">Showing the ' + (FX && flt.sort === 'old' ? 'oldest' : 'newest') + ' 150. Search or filter to narrow it down.</div>' : '');
    if (state.loaded && state.filter === 'nextsteps' && nextOn()) { body += reengageSection(L); shownN += reengageShown; }
    if (state.loaded && state.cappedBefore) body = capBanner() + body;
    if (state.loaded && readProblems().length) body = readBanner() + body;
    var hadFocus = document.activeElement && document.activeElement.id === 'ccSearch';
    // The Thursday-handled / Block list panels list NUMBERS (a number with no call yet still shows).
    var thPanel = (state.filter === 'thandled' || state.filter === 'blocklist') && window.NBDThursdayHandled ? window.NBDThursdayHandled.panelHtml(state.filter) : '';
    // A redraw drops keyboard focus: remember which control had it (or which one an arrow key is moving to) and put it back.
    var fk = state.refocus || focusKeyOf(document.activeElement);
    state.refocus = '';
    el.innerHTML = '<div class="cc-wrap' + (CX ? ' cc-compact' : '') + '">' + head + wordsMount() + (viewerNote ? '<div id="ccPanel" tabindex="-1">' : '<div id="ccPanel" role="tabpanel" aria-labelledby="ccTab-' + active[0] + '" tabindex="-1">') + thPanel + '<div class="cc-list">' + body + '</div></div>' + (CX ? compactSheet(state.filter === 'attention') : '') + '</div>';
    focusedCard();
    a11yPass(el, shownN, active);
    if (hadFocus) { var s = document.getElementById('ccSearch'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }
    else if (fk && typeof el.querySelector === 'function') restoreFocus(el, fk);
  }

  // ── accessibility (2026-10-23 audit) ─────────────────────────────────
  function focusKeyOf(a) {
    if (!FX || !a || !a.getAttribute || !a.closest || !a.closest('#view-calls')) return '';
    var attrs = {};
    ['data-cc', 'data-arg', 'data-id', 'data-ids', 'data-cc-date', 'data-ccp'].forEach(function (k) { attrs[k] = a.getAttribute(k); });
    attrs.id = a.id || '';
    return FX.focusKey(attrs);
  }
  function restoreFocus(el, fk) {
    var t = null;
    try { t = el.querySelector(fk); } catch (_) { t = null; }
    // the control is gone (a card was handled and left the list): land on the list, not at the top of the page
    if (!t) t = el.querySelector('#ccPanel');
    if (t && !t.disabled) { try { t.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
  }
  function a11yPass(el, shownN, active) {
    if (!FX || typeof el.querySelectorAll !== 'function' || !document.body) return;
    try { a11yApply(el, shownN, active); } catch (_) { /* best effort: never block the list */ }
  }
  function a11yApply(el, shownN, active) {
    el.querySelectorAll('[data-cc-status]').forEach(function (s) { s.setAttribute('role', 'status'); });
    el.querySelectorAll('.cc-card').forEach(function (card) {
      var whoEl = card.querySelector('.pc-who');
      var who = whoEl ? whoEl.firstChild && whoEl.firstChild.nodeType === 3 ? whoEl.firstChild.nodeValue : whoEl.textContent : '';
      card.querySelectorAll('.pc-actions button').forEach(function (b) {
        if (b.getAttribute('aria-label')) return;
        var l = FX.actionLabel(b.textContent, who);
        if (l) b.setAttribute('aria-label', l);
      });
    });
    // One polite line after the list changes: "Showing 3 people, Needs attention, Today".
    if (!state.loaded) return;
    var live = document.getElementById('ccLive');
    if (!live) {
      live = document.createElement('div');
      live.id = 'ccLive'; live.className = 'cc-sr'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite'); live.setAttribute('aria-atomic', 'true');
      document.body.appendChild(live);
    }
    var say = FX.liveSummary(shownN, state.filter === 'attention', active[1], FX.isActive(flt) ? FX.describe(flt, todayYmd()) : []);
    if (live.getAttribute('data-said') !== say) { live.setAttribute('data-said', say); live.textContent = say; }
  }

  function status(id, text) {
    var k = CSS.escape(id);
    document.querySelectorAll('[data-cc-status="' + k + '"],[data-ccp-status="' + k + '"]').forEach(function (s) { s.textContent = text || ''; });
  }

  // What attach did on the server, mirrored here: the call, and every other
  // call / day of texts from its number still on no customer (refileNumber).
  function mirrorFiled(id, leadId) {
    var c = byId(id);
    var p0 = promises.items.filter(function (x) { return x.callId === id; })[0];
    var num = digits10((c && c.phoneDigits) || (p0 && p0.phoneDigits));
    state.calls.forEach(function (x) {
      if (x.id === id || (num && !x.leadId && digits10(x.phoneDigits) === num)) { x.leadId = leadId; x.bucket = 'customer'; x.alternateLeadIds = []; }
    });
    promises.items.forEach(function (x) {
      if (x.callId === id || (num && !x.leadId && digits10(x.phoneDigits) === num)) { x.leadId = leadId; x.suggest = null; }
    });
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

  function byId(id) {
    if (String(id).indexOf('L:') === 0) return (state.nextRows || {})[id];
    var c = state.calls.filter(function (x) { return x.id === id; })[0];
    if (c) return c;
    // A merged redial is off every list but still plays from its first call's card.
    return Object.keys(state.mergedAway).map(function (k) { return state.mergedAway[k]; }).filter(function (x) { return x.id === id; })[0];
  }

  async function play(id) {
    var c = byId(id);
    var slot = document.querySelector('[data-cc-audio="' + CSS.escape(id) + '"]');
    if (!c || !slot || !(c.storagePath || thuAudio(c))) return;
    if (!state.blobUrls[id]) {
      status(id, 'Loading recording…');
      try {
        if (c.storagePath) {
          var st = await import(STORAGE_SDK);
          var blob = await st.getBlob(st.ref(window.storage, c.storagePath));
          state.blobUrls[id] = URL.createObjectURL(blob);
        } else {
          // Thursday's recording, in 5 MB parts (as customer-calls.js plays it).
          var chunks = [], type = 'audio/mpeg', parts = 1;
          for (var part = 0; part < parts; part++) {
            var r = await callable('getThursdayRecording', { callId: c.thursdayCallId, part: part });
            parts = r.parts || 1;
            type = r.contentType || type;
            var bin = atob(r.base64);
            var bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            chunks.push(bytes);
          }
          state.blobUrls[id] = URL.createObjectURL(new Blob(chunks, { type: type }));
        }
        status(id, '');
      } catch (e) {
        status(id, 'Could not load the recording' + (e && e.message ? ': ' + e.message : '') + '.');
        return;
      }
    }
    slot.innerHTML = '';
    var a = document.createElement('audio');
    a.controls = true; a.preload = 'auto'; a.src = state.blobUrls[id]; a.setAttribute('aria-label', 'Call recording');
    slot.appendChild(a);
    a.play().catch(function () {});
  }

  // A handled / unhandled here must reach Home and Today now, not on their next
  // 60 s tick (UX walk H4), and a Handled can be taken back from a toast.
  function refreshHome() {
    try { if (window.NBDHomeAttention && typeof window.NBDHomeAttention.render === 'function') window.NBDHomeAttention.render(true); } catch (_) { /* best effort */ }
  }
  function undoToast(message, fn) {
    if (typeof window.showToast === 'function') window.showToast({ message: message, type: 'success', duration: 6000, undoAction: fn });
  }
  async function act(id, action, extra) {
    state.busy[id] = true;
    status(id, 'Saving…');
    try {
      var r = await callable('callCenterAction', Object.assign({ id: id, action: action }, extra || {}));
      var c = byId(id);
      if (c) {
        if (action === 'handled') c.handledAtMs = Date.now();
        if (action === 'unhandled') c.handledAtMs = null;
        if (action === 'attach' && r && r.leadId) mirrorFiled(id, r.leadId);
        if (action === 'notpersonal' && r && r.requeued) { c.status = 'stored'; c.notPersonal = true; c.summary = null; }
        if (action === 'rescueDismiss') c.rescueDismissedAtMs = Date.now();
        if (action === 'rescueUndismiss') c.rescueDismissedAtMs = null;
        if (action === 'rescueDismiss' || action === 'rescueUndismiss') state.rescueVer = (state.rescueVer || 0) + 1;
      }
      delete state.busy[id];
      render();
      if (action === 'handled' || action === 'unhandled') refreshHome();
      if (action === 'handled') undoToast('Marked handled', function () { return act(id, 'unhandled'); });
      if (action === 'rescueDismiss') undoToast('Dismissed from Needs a next step', function () { return act(id, 'rescueUndismiss'); });
      if (action === 'notpersonal') status(id, 'Got it. The recording is back and the notes will be redone within about 30 minutes.');
      if (action === 'attach') status(id, 'Filed on the customer' + refiledText(r) + (r && r.phoneAdded ? '; their number is saved so the next call matches by itself.' : '.'));
      if (action === 'merge' || action === 'unmerge') {
        await load();
        var keep = r && r.primaryId ? r.primaryId : id;
        if (action === 'merge' && r && r.merged) undoToast('Merged into one call', function () { return act(keep, 'unmerge'); });
        status(keep, action === 'merge' ? 'Merged. Draft from this call to read both.' : 'Split back into two calls.');
      }
      return r;
    } catch (e) {
      delete state.busy[id];
      render();
      status(id, (e && e.message) || 'That did not work.');
      return null;
    }
  }

  // The same action on every call in a person's group (✓ Handled all, or
  // filing all of an unknown number's calls on one customer). Status shows
  // on the group's card (keyed by its newest call).
  async function actMany(ids, action, extra, quiet) {
    var lead = ids[0];
    ids.forEach(function (id) { state.busy[id] = true; });
    status(lead, 'Saving ' + ids.length + '…');
    var ok = 0, failed = 0, last = null, okIds = [];
    for (var i = 0; i < ids.length; i++) {
      try {
        last = await callable('callCenterAction', Object.assign({ id: ids[i], action: action }, extra || {}));
        var c = byId(ids[i]);
        if (c && action === 'handled') c.handledAtMs = Date.now();
        if (c && action === 'unhandled') c.handledAtMs = null;
        if (c && action === 'attach' && last && last.leadId) mirrorFiled(ids[i], last.leadId);
        okIds.push(ids[i]);
        ok++;
      } catch (e) { failed++; }
    }
    ids.forEach(function (id) { delete state.busy[id]; });
    render();
    if (okIds.length && (action === 'handled' || action === 'unhandled')) refreshHome();
    if (okIds.length && action === 'handled' && !quiet) undoToast('Marked ' + okIds.length + ' handled', function () { return actMany(okIds, 'unhandled'); });
    if (failed) status(lead, ok + ' saved, ' + failed + ' did not — try again.');
    return { ok: ok, failed: failed, last: last };
  }
  function idsOf(b) { return String(b.getAttribute('data-ids') || '').split(',').filter(Boolean); }
  function refiledText(r) {
    var f = r && r.refiled, n = f ? (Number(f.calls) || 0) + (Number(f.textDays) || 0) : 0;
    return n ? ' (plus ' + n + ' more from this number)' : '';
  }

  // One at a time (Jo, 2026-10-02): the Needs attention people as a deck —
  // swipe right = everything open for that person is handled (saved right
  // away, Undo puts it back), left = later, ⋯ = open the customer.
  function deckCard(g) {
    var L = leadsById();
    var latest = g.calls[0];
    var lead = latest.leadId ? L[latest.leadId] : null;
    var who = leadName(lead) || latest.contactName || fmtPhone(latest.phoneDigits) || 'Unknown caller';
    return '<div class="deck-name">' + esc(who) + '</div>' +
      '<div class="deck-sub">' + g.calls.length + ' open' + (lead ? ' · customer' : (latest.phoneDigits && who !== fmtPhone(latest.phoneDigits) ? ' · ' + esc(fmtPhone(latest.phoneDigits)) : '')) +
        (g.calls.some(function (c) { return c.urgent; }) ? ' · <b>urgent</b>' : '') + '</div>' +
      g.calls.map(function (c) {
        var when = c.startedAtMs ? new Date(c.startedAtMs).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
        var kind = c.channel === 'text' ? '💬 texts' : c.direction === 'outbound' ? '↗ you called' : '↙ they called';
        var mine = (c.promises || []).filter(function (p) { return p && p.who === 'jo'; });
        return '<div class="deck-why"><div class="deck-sub">' + esc(when) + ' · ' + esc(kind) + '</div>' +
          (c.summary ? '<div>' + esc(c.summary) + '</div>' : '') +
          (mine.length ? '<div class="deck-big">You: ' + mine.map(function (p) { return esc(p.text); }).join(' · ') + '</div>' : '') +
          (c.followUpDate ? '<div class="deck-sub">Follow up ' + esc(c.followUpDate) + '</div>' : '') + '</div>';
      }).join('') + deckFileRow(g.calls);
  }
  // "Looks like X" / "Not in CRM yet" on a deck card for a caller on no
  // customer, through one of their CALLS (texts can't be attached).
  function deckFileRow(calls) {
    if (!calls.length || calls[0].leadId) return '';
    var anchor = calls.filter(function (c) { return fileTarget(c); })[0] || calls.filter(function (c) { return c.channel !== 'text'; })[0];
    var row = anchor ? fileRow(anchor) : '';
    return row ? row + '<div class="deck-sub" data-ccp-status="' + esc(anchor.id) + '"></div>' : '';
  }
  function openDeck() {
    if (!window.NBDTriageDeck) return;
    var groups = groupNeeds(withAway(state.calls)).map(function (g) { return Object.assign({ id: g.key }, g); });
    window.NBDTriageDeck.open({
      id: 'calls-attention',
      title: 'Needs attention',
      items: groups,
      card: deckCard,
      right: function (g) {
        var ids = g.calls.map(function (c) { return c.id; });
        return {
          label: g.calls.length > 1 ? 'Handled (all ' + g.calls.length + ')' : 'Handled',
          act: async function () {
            // quiet: the deck has its own Undo button (no second toast).
            var r = await actMany(ids, 'handled', null, true);
            if (r.failed) throw new Error(r.failed + ' did not save — try again.');
            return { undo: async function () {
              var u = await actMany(ids, 'unhandled', null, true);   // mirrors only the ids that saved
              render();
              if (u.failed) throw new Error(u.failed + ' could not be undone — they are still handled.');
            } };
          },
        };
      },
      left: { label: 'Later' },
      more: function (g) {
        var latest = g.calls[0];
        var lead = latest.leadId ? leadsById()[latest.leadId] : null;
        return reachMenu(latest, lead).concat(latest.leadId ? [{ label: 'Open customer ↗', href: '/pro/customer.html?id=' + encodeURIComponent(latest.leadId) }] : []);
      },
      doneText: 'Nothing needs you. Every call is handled or filed.',
      onClose: function () { render(); },
    });
  }

  // ── "Said you'd do" (2026-10-03) ─────────────────────────────────────
  // The twice-daily email's list, worked one at a time. Same server logic as
  // the email (callPromisesList → gatherSweep), uncapped. Right = Done (ticks
  // the call's follow-up task, or marks a call with no customer handled);
  // Left = Later; ⋯ = snooze 1 / 3 / 7 days, call or text them, open the
  // customer, mark the whole call handled. A call with no customer gets a
  // "file on a customer" picker on its card. Every action has an Undo.
  // The email links here: dashboard.html?open=promises[&item=<callId>[&do=done|snooze1|snooze3|snooze7]]#calls.
  var promises = { items: [], counts: null, loaded: false, denied: false, loading: false, error: false };

  // The never-forget chain at a glance (2026-10-12 audit): owner / admin only,
  // read through callPipelineHealth (the integrations status docs are not client-readable).
  // One line when all is well; a red line naming what stopped otherwise. A
  // failed read says so - it never renders as green.
  var health = { data: null, error: false, denied: false, loading: false, open: false };

  async function loadHealth() {
    if (health.loading || health.denied || isViewer() || !ownerPanels()) return;
    health.loading = true;
    try {
      health.data = await callable('callPipelineHealth', {});
      health.error = false;
    } catch (e) {
      if (e && /permission-denied/.test(e.code || e.message || '')) health.denied = true;
      else health.error = true;
    }
    health.loading = false;
    render();
  }

  function healthPanel() {
    if (health.denied || isViewer() || !ownerPanels()) return '';
    if (health.error) return '<div class="panel pc-card cc-health cc-health-bad" role="status">⚠ Could not check the call pipeline just now. <button type="button" class="btn btn-ghost" data-cc="health-reload">Try again</button></div>';
    var d = health.data;
    if (!d) return '';
    var icon = d.overall === 'ok' ? '🟢' : (d.overall === 'warn' ? '🟡' : '🔴');
    var bad = (d.rows || []).filter(function (r) { return r.status !== 'ok'; });
    var line = d.overall === 'ok' ? 'Call pipeline healthy: recordings, transcripts, the 2-hour check and alerts are all running.'
      : bad.map(function (r) { return r.label + ' — ' + r.detail; }).slice(0, 2).join(' · ');
    var rows = health.open ? '<ul class="cc-health-rows">' + (d.rows || []).map(function (r) {
      return '<li class="cc-health-' + esc(r.status) + '">' + (r.status === 'ok' ? '🟢' : (r.status === 'warn' ? '🟡' : '🔴')) + ' <strong>' + esc(r.label) + '</strong> — ' + esc(r.detail) + '</li>';
    }).join('') + '</ul>' : '';
    return '<div class="panel pc-card cc-health cc-health-' + esc(d.overall) + '" role="status">' + icon + ' ' + esc(line) +
      ' <button type="button" class="btn btn-ghost" data-cc="health-toggle">' + (health.open ? 'Hide' : 'Details') + '</button>' + rows + '</div>';
  }

  // ── Auto-brief switch (Call to Close P1, 2026-11-09) ──────────────────
  // companies/{companyId}/settings/callBrief.autoBrief (firestore.rules: the
  // owner or a company_admin writes it; absent = off, Jo's Q2 default). On:
  // functions/call-brief.js callBriefAuto drafts a brief when a person files a
  // call, through the same gates and daily caps as the Draft button.
  var autoBrief = { loaded: false, on: false, busy: false, error: '' };
  function autoBriefCid() { var me = window._user && window._user.uid; return claims().companyId || me || ''; }
  function canSetAutoBrief() {
    var c = claims(), r = String(c.role || ''), me = window._user && window._user.uid;
    if (!me || isViewer()) return false;
    // The owner accounts carry mintOwnerClaims' { owner: true, role: 'admin' }
    // (functions/handlers/auth.js); the rules let isAdmin() write it.
    if (r === 'admin') return true;
    if (r === 'company_admin') return !!c.companyId;
    return (!r || r === 'owner') && (!c.companyId || c.companyId === me);
  }
  function autoBriefRef() { return window.doc(window.db, 'companies', autoBriefCid(), 'settings', 'callBrief'); }
  async function loadAutoBrief() {
    if (!canSetAutoBrief() || !window.db || typeof window.getDoc !== 'function' || typeof window.doc !== 'function') return;
    try {
      var cid = autoBriefCid();
      var snap = await window.getDoc(window.doc(window.db, 'companies', cid, 'settings', 'callBrief'));
      autoBrief.on = !!(snap && snap.exists() && (snap.data() || {}).autoBrief === true);
      autoBrief.error = '';
    } catch (e) { autoBrief.error = 'Could not read the auto-brief setting.'; }
    autoBrief.loaded = true;
    if (state.loaded) render();
  }
  async function toggleAutoBrief() {
    if (!canSetAutoBrief() || autoBrief.busy || typeof window.setDoc !== 'function') return;
    var next = !autoBrief.on, me = window._user && window._user.uid;
    if (next) {
      var ask = window.nbdConfirm || function (m) { return Promise.resolve(typeof window.confirm === 'function' && window.confirm(m)); };
      var yes = await ask('Turn on auto-brief? Each call a person files on a customer drafts its brief right away, and counts toward the 20 briefs a day.');
      if (yes !== true) return;
    }
    autoBrief.busy = true; render();
    try {
      await window.setDoc(autoBriefRef(), { autoBrief: next, updatedBy: me, updatedAt: window.serverTimestamp() });
      autoBrief.on = next; autoBrief.error = '';
    } catch (e) { autoBrief.error = 'Could not save: ' + ((e && e.code) || 'error') + '.'; }
    autoBrief.busy = false; render();
  }
  function autoBriefPanel() {
    if (!autoBrief.loaded || !canSetAutoBrief() || !state.calls.some(function (c) { return c.channel !== 'text'; })) return '';
    return '<div class="panel pc-card cc-health cc-autobrief" role="group" aria-label="Auto-brief">' +
      '<strong>Auto-brief filed calls: ' + (autoBrief.on ? 'On' : 'Off') + '</strong> ' +
      '<span class="pc-meta">When a person files a call on a customer, its brief is drafted right away, within the same 20 briefs a day. Nothing is filled in, sent or moved: you still review it. Off by default.</span> ' +
      '<button type="button" class="btn btn-ghost" data-cc="autobrief"' + (autoBrief.busy ? ' disabled' : '') + '>' + (autoBrief.on ? 'Turn off' : 'Turn on') + '</button>' +
      (autoBrief.error ? ' <span class="pc-meta" role="alert">' + esc(autoBrief.error) + '</span>' : '') + '</div>';
  }
  // ── end auto-brief switch

  async function loadPromises() {
    if (promises.loading || promises.denied || isViewer() || !ownerPanels()) return;
    promises.loading = true;
    try {
      var r = await callable('callPromisesList', {});
      promises.items = (r && r.items) || [];
      promises.counts = (r && r.counts) || null;
      promises.loaded = true;
      promises.error = false;
    } catch (e) {
      if (e && /permission-denied/.test(e.code || e.message || '')) promises.denied = true;
      else promises.error = true;   // not "no promises": the banner says the list did not load
    }
    promises.loading = false;
    render();
  }

  // Said-you'd-do cards are grouped by CALLER (2026-10-03): two open calls
  // from one number used to be two cards, and "Make this a lead" on each
  // made two leads. One card per customer / number; Done ticks them all.
  function promiseKey(p) {
    if (p.leadId) return 'lead:' + p.leadId;
    var d = digits10(p.phoneDigits);
    return d ? 'num:' + d : 'id:' + p.callId;
  }
  function groupPromises(items) {
    var by = {}, order = [];
    (items || []).forEach(function (p) {
      var k = promiseKey(p);
      if (!by[k]) { by[k] = { key: k, items: [] }; order.push(k); }
      by[k].items.push(p);
    });
    // The deck card's id is its most pressing call (the email's deep links
    // and the deck's own bookkeeping name calls, not callers).
    return order.map(function (k) { return Object.assign(by[k], { id: by[k].items[0].callId }); });
  }

  function promiseLabel(p) {
    return p.kind === 'urgent' ? 'Urgent' : p.kind === 'due' ? 'Due ' + p.due : 'No customer on file' + (p.due ? ' · ' + p.due : '');
  }
  function promiseCard(g) {
    var L = leadsById();
    var first = g.items[0];
    var lead = first.leadId ? L[first.leadId] : null;
    var many = g.items.length > 1;
    var leads = (window._leads || []).filter(function (l) { return l && l.id && !l.deleted; });
    // Filing goes through one of the caller's CALLS; the server files the
    // rest of the number's calls and texts with it.
    var anchor = g.items.filter(function (p) { return p.channel !== 'text' && !/^thursday_/.test(p.callId); })[0] || null;
    var withSuggest = g.items.filter(function (p) { return p.suggest; })[0];
    var byNum = anchor ? numberMatch(anchor.phoneDigits).one : null;
    var target = byNum ? { leadId: byNum.leadId, name: byNum.name, why: 'this number is already on them' }
      : (withSuggest ? withSuggest.suggest : (anchor ? fileTarget(byId(anchor.callId)) : null));
    var isLead = g.items.some(function (p) { return p.callType === 'lead'; });
    var tagged = g.items.some(function (p) { return taggedNotInCrm(byId(p.callId)); });
    var subType = g.items.map(function (p) { return p.callType; }).filter(function (t) { return t === 'sub' || t === 'supplier'; })[0];
    var open = !first.leadId && anchor && !isViewer();
    return '<div class="deck-sub' + (first.kind === 'urgent' ? ' deck-urgent' : '') + '">' + esc(promiseLabel(first)) + (many ? ' · ' + g.items.length + ' open' : '') + '</div>' +
      '<div class="deck-name">' + esc(lead ? leadName(lead) : first.who) + '</div>' +
      g.items.map(function (p) {
        var when = p.startedAtMs ? new Date(p.startedAtMs).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
        return '<div class="cc-deck-item" data-ccp-item="' + esc(p.callId) + '">' +
          '<div class="deck-sub">' + esc((p.channel === 'text' ? 'Texts · ' : 'Call · ') + when) + (many ? ' · ' + esc(promiseLabel(p)) : '') + '</div>' +
          (p.promises && p.promises.length ? '<div class="deck-big">You said: ' + p.promises.map(esc).join(' · ') + '</div>' : '') +
          (p.summary ? '<div class="deck-why">' + esc(p.summary) + '</div>' : '') + '</div>';
      }).join('') +
      // One-tap fixes for a caller with no customer (2026-10-03): the one
      // existing customer it matches, or — for a prospect — a new lead.
      (open && target ? '<div class="cc-deck-hint">Looks like <b>' + esc(target.name) + '</b> — ' + esc(target.why) + '.</div>' +
        '<button type="button" class="btn btn-orange pc-play cc-deck-one" data-ccp="suggest" data-id="' + esc(anchor.callId) + '" data-lead="' + esc(target.leadId) + '" data-name="' + esc(target.name) + '">File on ' + esc(target.name) + '</button>' : '') +
      (open && !target && (isLead || tagged) ? '<div class="cc-deck-hint">' + (tagged ? 'Tagged “NBD Customer” in your phone — not in the CRM yet.' : '🆕 Sounds like a new lead — not in the CRM yet.') + '</div>' +
        '<button type="button" class="btn btn-orange pc-play cc-deck-one" data-ccp="newlead" data-id="' + esc(anchor.callId) + '">＋ Make this a lead</button>' : '') +
      (!first.leadId && subType ? '<div class="cc-deck-hint">' + (subType === 'sub' ? 'A sub' : 'A supplier') + ' — not a customer. Mark it done when it\'s done.</div>' : '') +
      (open ? '<div class="cc-attach-row cc-deck-attach">' +
        '<input class="cc-search" id="ccpAttach-' + esc(anchor.callId) + '" list="ccpAttachList" autocomplete="off" placeholder="File on a customer…" aria-label="File this call on a customer">' +
        '<button type="button" class="btn btn-ghost pc-play" data-ccp="attach" data-id="' + esc(anchor.callId) + '">File</button></div>' +
        '<div class="deck-sub" data-ccp-status="' + esc(anchor.callId) + '"></div>' +
        '<datalist id="ccpAttachList">' + leads.slice(0, 600).map(function (l) {
          return '<option value="' + esc(leadName(l) + ' — ' + (l.address || '') + ' #' + l.id) + '"></option>';
        }).join('') + '</datalist>' : '');
  }

  // The same action on every item of a caller's card; undo reverses them all.
  function eachItem(g, pick) {
    return async function () {
      var done = [];
      for (var i = 0; i < g.items.length; i++) {
        var on = pick(g.items[i]);
        if (!on) continue;
        await callable('callCenterAction', Object.assign({ id: g.items[i].callId, action: on[0] }, on[2] || {}));
        done.push([g.items[i].callId, on[1]]);
      }
      return { undo: async function () { for (var j = 0; j < done.length; j++) await callable('callCenterAction', { id: done[j][0], action: done[j][1] }); } };
    };
  }
  function snoozeOpt(g, days, label) {
    return { label: label, act: eachItem(g, function () { return ['snooze', 'unsnooze', { days: days }]; }) };
  }
  // The deck's Done: a call with a follow-up task ticks the task, one without is marked handled.
  function doneAct(g) {
    return eachItem(g, function (p) { return p.hasTask ? ['taskDone', 'taskUndone'] : ['handled', 'unhandled']; });
  }

  // One tap from the email (2026-12-10): ?open=promises&item=<callId>&do=done|snooze1|snooze3|snooze7.
  // Runs the deck's own Done / snooze on THAT call as the signed-in user (callCenterAction, the
  // same server rules and roles as the deck) and shows the usual Undo toast. The link itself
  // changes nothing: a mail scanner that fetches it has no session, so it can never act.
  var EMAIL_DAYS = { snooze1: 1, snooze3: 3, snooze7: 7 };
  function isEmailAction(w) { return w === 'done' || Object.prototype.hasOwnProperty.call(EMAIL_DAYS, w); }
  function emailActionFor(what, g) {
    if (what === 'done') return { verb: 'Done', act: doneAct(g) };
    var days = isEmailAction(what) ? EMAIL_DAYS[what] : 0;
    return days ? { verb: days === 1 ? 'Snoozed until tomorrow' : 'Snoozed ' + (days === 7 ? 'a week' : days + ' days'), act: snoozeOpt(g, days, '').act } : null;
  }
  function plainToast(message) {
    if (typeof window.showToast === 'function') window.showToast(message, 'info');
  }
  async function runEmailAction(itemId, what) {
    var p = promises.items.filter(function (x) { return x.callId === itemId; })[0];
    if (!p) { plainToast('That one is already cleared - nothing left to do.'); return; }
    var opt = isViewer() ? null : emailActionFor(what, { items: [p] });
    if (!opt) return openPromiseDeck(itemId);
    try {
      var r = await opt.act();
      undoToast(opt.verb + ': ' + (p.who || 'that call'), r && r.undo ? function () { return r.undo().then(function () { promises.loaded = false; loadPromises(); load(); }); } : null);
    } catch (e) {
      plainToast('Could not do that from the email - open "Said you\'d do" and tap it there.');
      return;
    }
    promises.loaded = false; loadPromises(); load();
  }

  function openPromiseDeck(startId) {
    if (!window.NBDTriageDeck) return;
    var items = groupPromises(promises.items);
    if (startId) {
      var i = items.findIndex(function (g) { return g.items.some(function (p) { return p.callId === startId; }); });
      if (i > 0) items.unshift(items.splice(i, 1)[0]);
    }
    window.NBDTriageDeck.open({
      id: 'calls-promises',
      title: 'Said you\'d do',
      items: items,
      card: promiseCard,
      right: function (g) {
        if (isViewer()) return null;
        var tasks = g.items.every(function (p) { return p.hasTask; });
        return {
          label: g.items.length > 1 ? '✓ Done (all ' + g.items.length + ')' : (tasks ? '✓ Done' : '✓ Handled'),
          act: doneAct(g),
        };
      },
      left: { label: 'Later' },
      more: function (g) {
        var p = g.items[0];
        var out = [];
        if (!isViewer()) out.push(snoozeOpt(g, 1, '💤 Tomorrow'), snoozeOpt(g, 3, '💤 In 3 days'), snoozeOpt(g, 7, '💤 Next week'));
        if (p.phoneDigits) {
          var tel = '+1' + String(p.phoneDigits).replace(/\D/g, '').slice(-10);
          out.push({ label: '📞 Call', href: 'tel:' + tel }, { label: '💬 Text', href: 'sms:' + tel });
        }
        if (p.leadId) out.push({ label: 'Open customer ↗', href: '/pro/customer.html?id=' + encodeURIComponent(p.leadId) });
        if (g.items.some(function (x) { return x.hasTask; }) && !isViewer()) {
          out.push({
            label: g.items.length > 1 ? 'Mark all these calls handled' : 'Mark the whole call handled',
            act: eachItem(g, function (x) { return x.hasTask ? ['handled', 'unhandled'] : null; }),
          });
        }
        return out;
      },
      doneText: 'That\'s everything you said you\'d do. Nice.',
      onClose: function () { promises.loaded = false; loadPromises(); load(); },
    });
  }

  // ── One way to file a caller or make them a lead, on every call screen ──
  // (main cards, both decks; 2026-10-03). Filing never happens by itself:
  // every path is a tap. A lead is never made for a number that is already
  // a customer's — that offers "File on <name>" instead.
  function callInfo(id) {
    var c = byId(id);
    var p = promises.items.filter(function (x) { return x.callId === id; })[0];
    if (c) {
      return { phoneDigits: c.phoneDigits, contactName: c.contactName, summary: c.summary, callType: c.callType || '',
        promises: (c.promises || []).filter(function (x) { return x && x.who === 'jo'; }).map(function (x) { return x.text; }),
        insurance: c.callType === 'insurance' || c.bucket === 'insurance' };
    }
    if (p) return { phoneDigits: p.phoneDigits, contactName: p.contactName, summary: p.summary, callType: p.callType || '', promises: p.promises || [], insurance: p.callType === 'insurance' };
    return null;
  }
  async function leadFromCall(info) {
    var have = leadForNumber(info.phoneDigits);
    if (have) return { existing: have };
    if (typeof window._saveLead !== 'function') throw new Error('Leads are still loading — try again in a moment.');
    var name = String(info.contactName || '').replace(/\bNBD\b|\blead\b/gi, ' ').replace(/\s+/g, ' ').trim();
    var parts = name ? name.split(/\s+/) : [];
    var data = {
      firstName: parts.length ? parts[0] : 'Caller',
      lastName: parts.length > 1 ? parts.slice(1).join(' ') : fmtPhone(info.phoneDigits),
      phone: fmtPhone(info.phoneDigits),
      source: 'Phone call',
      stage: 'new',
      notes: (info.summary ? 'From a phone call: ' + info.summary : 'From a phone call.') + (info.promises && info.promises.length ? '\nYou said you would: ' + info.promises.join('; ') : ''),
    };
    if (info.insurance) data.jobType = 'insurance';
    var leadId = await window._saveLead(data);
    if (!leadId) return { leadId: null };
    var d = digits10(info.phoneDigits);
    if (d) madeLeads[d] = { leadId: leadId, name: (data.firstName + ' ' + data.lastName).trim() };
    return { leadId: leadId };
  }
  async function fileOn(id, leadId) {
    var r = await callable('callCenterAction', { id: id, action: 'attach', leadId: leadId });
    mirrorFiled(id, leadId);
    return r;
  }
  // A "File on X" / "Make lead" tap, wherever it sits (the decks are an
  // overlay outside #view-calls). Status lands on every slot for the call.
  document.addEventListener('click', async function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-ccp="suggest"],[data-ccp="newlead"]') : null;
    if (!b) return;
    var id = b.getAttribute('data-id');
    var info = callInfo(id);
    if (!info) return;
    var inView = !!b.closest('#view-calls');
    var after = inView ? '' : ' Swipe it done when it\'s done.';
    b.disabled = true;
    try {
      if (b.getAttribute('data-ccp') === 'suggest') {
        var name = b.getAttribute('data-name') || 'the customer';
        var rem = reminderText(byId(id));
        var r = await fileOn(id, b.getAttribute('data-lead'));
        if (inView) render();
        status(id, 'Filed on ' + name + refiledText(r) + '.' + (rem ? ' ' + rem + '.' : '') + after);
      } else {
        status(id, 'Creating the lead…');
        var made = await leadFromCall(info);
        if (made.existing) {
          // Already a customer: offer them instead of a duplicate lead.
          b.setAttribute('data-ccp', 'suggest');
          b.setAttribute('data-lead', made.existing.leadId);
          b.setAttribute('data-name', made.existing.name);
          b.textContent = 'File on ' + made.existing.name;
          b.disabled = false;
          status(id, 'This number is already on ' + made.existing.name + ' — no new lead made. File it on them?');
          return;
        }
        if (!made.leadId) throw new Error('Lead not created.');
        var r2 = await fileOn(id, made.leadId);
        if (inView) render();
        status(id, 'New lead created and the call' + refiledText(r2) + ' filed on it — it\'s in your pipeline with a follow-up task.');
      }
      // Gone, not [hidden]: .btn's display rule beats the hidden attribute,
      // and a second tap must not be on offer.
      b.hidden = true;
      if (b.remove) b.remove();
    } catch (err) {
      status(id, (err && err.message) || 'That did not save — try again.');
      b.disabled = false;
    }
  });

  // "File on a customer" on a deck card (the deck overlay sits outside #view-calls).
  document.addEventListener('click', async function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-ccp="attach"]') : null;
    if (!b) return;
    var id = b.getAttribute('data-id');
    var input = document.getElementById('ccpAttach-' + id);
    var m = /#([A-Za-z0-9_-]{5,})\s*$/.exec((input && input.value) || '');
    var out = document.querySelector('[data-ccp-status="' + CSS.escape(id) + '"]');
    if (!m) { if (out) out.textContent = 'Pick a customer from the list.'; return; }
    b.disabled = true;
    try {
      var r = await fileOn(id, m[1]);
      if (out) out.textContent = 'Filed on the customer' + refiledText(r) + '. Swipe it done when it\'s done.';
    } catch (err) {
      if (out) out.textContent = (err && err.message) || 'Could not file it — try again.';
    }
    b.disabled = false;
  });

  // Deep link from the email: ?open=promises[&item=<callId>[&do=<one tap action>]].
  // One call's card (2026-10-03): ?call=<callId> — the urgent push, callWatch
  // with one person, the sweep email's names. Opens the tab the call shows
  // on (Needs attention when it is still open, else All), scrolls its card
  // into view and marks it (.cc-focus). Pure part exported for the test.
  function focusTarget(calls, id, needs) {
    var c = (calls || []).filter(function (x) { return x && x.id === id; })[0];
    if (!c) return null;
    return { call: c, filter: needs(c) ? 'attention' : 'all' };
  }
  // The opened card keeps its mark through later re-renders (render() calls this).
  function focusedCard() {
    if (!state.focusId) return null;
    var row = document.querySelector('#view-calls [data-call-id="' + CSS.escape(state.focusId) + '"]');
    var card = row && row.closest('.cc-card');
    if (card) card.classList.add('cc-focus');
    return card;
  }
  function focusCall(id) {
    var tries = 0, refetch = 0;
    (function wait() {
      if (!state.loaded) { if (++tries <= 80) setTimeout(wait, 250); return; }
      var t = focusTarget(withAway(state.calls), id, needsAttention);
      // A cold-boot read can come back from the empty local cache (Firestore
      // still connecting): read again a few times before giving up.
      if (!t) {
        if (++refetch <= 4) setTimeout(function () { load().then(wait); }, 1500);
        return;
      }
      state.filter = t.filter; state.q = ''; state.focusId = id;
      if (FX) { flt = FX.defaults(); state.customOpen = false; fltSave(); }
      render();
      var card = focusedCard();
      if (!card) return;
      try { card.scrollIntoView({ block: 'start' }); } catch (_) { card.scrollIntoView(); }
    })();
  }

  function deepLink() {
    var q;
    try { q = new URLSearchParams(window.location.search); } catch (_) { return; }
    var callId = q.get('call') || '';
    if (callId && /^[A-Za-z0-9_-]{5,140}$/.test(callId)) {
      try {
        q.delete('call');
        var left = q.toString();
        history.replaceState(null, '', window.location.pathname + (left ? '?' + left : '') + window.location.hash);
      } catch (_) {}
      focusCall(callId);
      return;
    }
    if (q.get('open') !== 'promises') return;
    var item = q.get('item') || '';
    // do= only means something with an item, and only these four words (anything else just opens the deck).
    var what = /^[A-Za-z0-9_-]{5,140}$/.test(item) && isEmailAction(q.get('do')) ? q.get('do') : '';
    try {
      q.delete('open'); q.delete('item'); q.delete('do');
      var rest = q.toString();
      history.replaceState(null, '', window.location.pathname + (rest ? '?' + rest : '') + window.location.hash);
    } catch (_) {}
    // Wait out the boot splash (#nbd-loader, z-index 99999) too, or the deck
    // opens underneath it on a cold start from the email.
    var splashGone = function () {
      var l = document.getElementById('nbd-loader');
      if (!l) return true;
      var cs = getComputedStyle(l);
      return cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0;
    };
    var tries = 0;
    (function wait() {
      if (promises.loaded && window.NBDTriageDeck && splashGone()) return what ? runEmailAction(item, what) : openPromiseDeck(item);
      if (promises.denied || !ownerPanels() || ++tries > 60) { if (what && !promises.denied && !isViewer()) plainToast('Could not do that from the email - open "Said you\'d do" and tap it there.'); return; }
      setTimeout(wait, 250);
    })();
  }

  function openAttach(id) {
    var box = document.querySelector('[data-cc-attach="' + CSS.escape(id) + '"]');
    if (!box) return;
    if (!box.hidden) { box.hidden = true; return; }
    var leads = (window._leads || []).filter(function (l) { return l && l.id && !l.deleted; });
    box.innerHTML = '<label class="pc-meta" for="ccAttach-' + esc(id) + '">Type a customer\'s name or address</label>' +
      '<div class="cc-attach-row"><input class="cc-search" id="ccAttach-' + esc(id) + '" list="ccAttachList-' + esc(id) + '" autocomplete="off">' +
      '<button type="button" class="btn btn-orange pc-play" data-cc="attach" data-id="' + esc(id) + '">Attach</button></div>' +
      '<datalist id="ccAttachList-' + esc(id) + '">' + leads.slice(0, 600).map(function (l) {
        return '<option value="' + esc(leadName(l) + ' — ' + (l.address || '') + ' #' + l.id) + '"></option>';
      }).join('') + '</datalist>';
    box.hidden = false;
    var input = box.querySelector('input');
    if (input) input.focus();
  }

  function pickedLeadId(id) {
    var input = document.getElementById('ccAttach-' + id);
    var m = input && /#([A-Za-z0-9_-]{6,})\s*$/.exec(input.value || '');
    return m ? m[1] : '';
  }

  // "+ New lead" on a main card. Never a second lead for a number that is
  // already a customer's (leadFromCall); one attach files the number's other
  // calls and texts with it (server: refileNumber).
  async function newLead(id) {
    var info = callInfo(id);
    if (!info) return;
    state.busy[id] = true; render();
    status(id, 'Creating the lead…');
    try {
      var made = await leadFromCall(info);
      delete state.busy[id];
      if (made.existing) { render(); status(id, 'This number is already on ' + made.existing.name + ' — no new lead made. Tap File on ' + made.existing.name + '.'); return; }
      if (!made.leadId) { render(); status(id, 'Lead not created.'); return; }
      var r = await act(id, 'attach', { leadId: made.leadId });
      status(id, 'New lead created and the call' + refiledText(r) + ' filed on it. Give it a job type on the customer page.');
    } catch (e) {
      delete state.busy[id];
      render();
      status(id, (e && e.message) || 'Could not create the lead.');
    }
  }

  // ── "Match my tagged contacts" (owner, 2026-10-03) ──────────────────
  // Calls to phone contacts Jo tagged "NBD Customer" that sit on no
  // customer: a preview first (callTaggedMatch {} writes nothing), each row
  // tickable, then one confirm tap files only the ticked rows.
  function tagPanel() {
    var t = state.tag;
    if (!t) return '';
    var body;
    if (t.loading) body = '<div class="pc-meta">Looking through your tagged contacts…</div>';
    else if (t.error) body = '<div class="pc-meta">' + esc(t.error) + '</div>';
    else if (t.done) body = '<div class="pc-meta">' + esc(t.done) + '</div>';
    else {
      var on = t.rows.filter(function (r) { return !t.off[r.key]; }).length;
      body = (t.rows.length ? '<ul class="cc-tag-list">' + t.rows.map(function (r, i) {
        return '<li><label class="cc-tag-row" for="ccTag-' + i + '"><input type="checkbox" id="ccTag-' + i + '" data-cc-tag="' + esc(r.key) + '"' + (t.off[r.key] ? '' : ' checked') + '>' +
          '<span><b>' + esc(r.contactName || fmtPhone(r.phoneDigits)) + '</b> (' + r.callIds.length + ' call' + (r.callIds.length === 1 ? '' : 's') + ') → <b>' + esc(r.leadName) + '</b>' +
          '<span class="pc-meta"> — ' + esc(r.why) + '</span></span></label></li>';
      }).join('') + '</ul>' : '<div class="pc-meta">No tagged contact matches a customer.</div>') +
        (t.notInCrm ? '<div class="pc-meta">' + t.notInCrm + ' tagged contact' + (t.notInCrm === 1 ? ' isn\'t' : 's aren\'t') + ' in the CRM yet — their calls show “Make lead”.</div>' : '') +
        '<div class="pc-actions">' + (t.rows.length ? '<button type="button" class="btn btn-orange pc-play" data-cc="tagconfirm"' + (on && !t.saving ? '' : ' disabled') + '>' + (t.saving ? 'Filing…' : 'File ' + on + ' on their customers') + '</button>' : '') +
        '<button type="button" class="btn btn-ghost pc-play" data-cc="tagcancel">' + (t.rows.length ? 'Cancel' : 'Close') + '</button></div>';
    }
    if (t.loading || t.error || t.done) body += '<div class="pc-actions"><button type="button" class="btn btn-ghost pc-play" data-cc="tagcancel">Close</button></div>';
    return '<div class="panel pc-card cc-tagmatch"><div class="pc-who">Tagged “NBD Customer” contacts on no customer</div>' + body + '</div>';
  }
  async function tagPreview() {
    state.tag = { loading: true, rows: [], off: {} };
    render();
    try {
      var r = await callable('callTaggedMatch', {});
      state.tag = { rows: (r && r.matches) || [], notInCrm: ((r && r.notInCrm) || []).length, off: {} };
    } catch (e) {
      state.tag = { error: (e && e.message) || 'Could not check your tagged contacts.', rows: [], off: {} };
    }
    render();
  }
  async function tagConfirm() {
    var t = state.tag;
    if (!t || !t.rows || t.saving) return;
    var pick = t.rows.filter(function (r) { return !t.off[r.key]; }).map(function (r) { return { key: r.key, leadId: r.leadId }; });
    if (!pick.length) return;
    t.saving = true; render();
    try {
      var r = await callable('callTaggedMatch', { confirm: pick });
      state.tag = { done: 'Filed ' + ((r && r.calls) || 0) + ' call' + ((r && r.calls) === 1 ? '' : 's') + ' on ' + ((r && r.filed) || 0) + ' customer' + ((r && r.filed) === 1 ? '' : 's') + '.' + (r && r.skipped ? ' ' + r.skipped + ' skipped (changed since the preview).' : ''), rows: [], off: {} };
      render();
      load();
    } catch (e) {
      t.saving = false;
      t.error = (e && e.message) || 'Could not file them — try again.';
      render();
    }
  }
  document.addEventListener('change', function (e) {
    var k = e.target && e.target.getAttribute && e.target.getAttribute('data-cc-tag');
    if (!k || !state.tag) return;
    state.tag.off[k] = !e.target.checked;
    render();
  });


  // A cold start straight onto #/calls (a push, the email, a bookmark) runs
  // init() before Firestore and the signed-in user exist: fetchFrom() then
  // read nothing and the screen said "No calls yet". Wait for them (up to
  // ~30 s) so a ?call= link lands on a loaded list.
  var bootWait = 0;
  function dataReady() { return !!(window.db && window._user && window._user.uid && window.query && window.getDocs); }
  async function load() {
    if (state.loading) { state.again = true; return; }   // asked mid-load (a promise saved, Try again): run it after
    if (!dataReady() && bootWait < 120) {
      bootWait++;
      render();
      setTimeout(load, 250);
      return;
    }
    state.loading = true; state.error = ''; state.readFailed = []; state.cappedBefore = 0;
    render();
    // Labels load beside the calls; either failing leaves the old rule.
    var got = await Promise.all([fetchCalls(), ensureLabels()]);
    // A merged redial (mergedInto) is hidden from every list and count; its first call's card carries it.
    var away = {};
    state.calls = got[0].filter(function (c) { if (c.mergedInto && c.channel !== 'text') { away[c.mergedInto] = c; return false; } return true; });
    state.mergedAway = away;
    state.loading = false; state.loaded = true;
    render();
    if (state.again) { state.again = false; load(); }
  }

  // Promise capture (2026-10-12): the lazy 'promise' bundle owns the sheet.
  // A promise from a customer's call is a dated task and the call is handled;
  // a call on no customer keeps its promise on the call and stays open.
  async function openPromise(ids, id) {
    if (isViewer()) return;
    var c = byId(id) || {};
    var lead = c.leadId ? leadsById()[c.leadId] : null;
    var mine = (c.promises || []).filter(function (p) { return p && p.who === 'jo'; }).map(function (p) { return p.text; });
    try {
      if (!window.NBDPromise && window.ScriptLoader && typeof window.ScriptLoader.loadBundle === 'function') await window.ScriptLoader.loadBundle('promise');
    } catch (_) { /* reported below */ }
    if (!window.NBDPromise) { status(id, "Couldn't load the promise tools - try again in a moment."); return; }
    window.NBDPromise.openSheet({
      mode: 'promise', name: c.contactName || leadName(lead) || fmtPhone(c.phoneDigits) || '', leadId: c.leadId || '', lead: lead,
      callIds: ids.slice(), summary: c.summary || '', why: mine[0] || '',
      onDone: function () { load(); },
    });
  }

  // "Needs a next step" reads call-rescue-logic.js, fetched once when the
  // Call Center opens (never at boot; the tab shows once it has arrived).
  function loadRescue() {
    if (window.NBDCallRescue || isViewer() || !window.ScriptLoader || typeof window.ScriptLoader.load !== 'function') return;
    Promise.resolve(window.ScriptLoader.load('/pro/js/call-rescue-logic.js?v=1')).then(function () { if (state.loaded) render(); }, function () { /* the tab stays hidden */ });
  }

  // "Looks like one call" reads call-merge-logic.js, fetched once when the
  // Call Center opens (never at boot; no suggestion until it has arrived).
  function loadMerge() {
    if (window.NBDCallMerge || isViewer() || !window.ScriptLoader || typeof window.ScriptLoader.load !== 'function') return;
    Promise.resolve(window.ScriptLoader.load('/pro/js/call-merge-logic.js?v=1')).then(function () { if (state.loaded) render(); }, function () { /* no suggestions */ });
  }

  // The AI next step reads next-step-logic.js, fetched once when the Call
  // Center opens (never at boot; no next-step row until it has arrived).
  var NEXT_STEP_JS = '/pro/js/next-step-logic.js?v=5';
  function loadNextStep() {
    if (window.NBDNextStep || isViewer() || !window.ScriptLoader || typeof window.ScriptLoader.load !== 'function') return;
    Promise.resolve(window.ScriptLoader.load(NEXT_STEP_JS)).then(function () { if (state.loaded) render(); }, function () { /* no next-step rows */ });
  }

  // ── AI next step: one tap → the CRM's existing flow ──────────────────
  // What each button does, with its gates (review confirm, consent-checked
  // referral with no dollar amount), lives in next-step-actions.js, shared with
  // Home's opened Today card. This view keeps only its own parts: "file this
  // call first", the date box, and what a saved appointment does to the call.
  var NEXT_ACTIONS_JS = '/pro/js/next-step-actions.js?v=4';
  function nextActions() {
    if (window.NBDNextStepActions) return Promise.resolve(window.NBDNextStepActions);
    if (!window.ScriptLoader || typeof window.ScriptLoader.load !== 'function') return Promise.resolve(null);
    return Promise.resolve(window.ScriptLoader.load(NEXT_ACTIONS_JS)).then(function () { return window.NBDNextStepActions || null; }, function () { return null; });
  }
  var NEEDS_LEAD = { schedule_inspection: 1, meet_adjuster: 1, schedule_job: 1, send_estimate: 1, collect_payment: 1, ask_review: 1, ask_referral: 1, order_materials: 1 };
  async function runNextStep(id, action) {
    var c = byId(id);
    if (!c) return;
    var lead = c.leadId ? leadsById()[c.leadId] : null;
    if (NEEDS_LEAD[action] && !lead) { status(id, 'File this call on a customer first, then tap again.'); openAttach(id); return; }
    if (SCHED_TITLE[action]) { state.nextSched = id; render(); return; }
    var NA = await nextActions();
    if (!NA) { status(id, 'That could not load. Try again in a moment.'); return; }
    await NA.run({ action: action, leadId: c.leadId, lead: lead, phone: telOf(c, lead), say: function (t) { status(id, t); } });
  }
  // ✓ Done / Snooze / Not this on a Next steps row (2026-12-03): one write to the lead. Done also stamps today's
  // contact and marks an open call behind the row handled; Snooze sets the follow-up date too. Each has Undo.
  function ymdIn(days) { return new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }); }
  async function holdStep(id, kind, days) {
    var c = byId(id), NS = window.NBDNextStep;
    var lead = c && c.leadId ? leadsById()[c.leadId] : null;
    if (!lead || !NS || !NS.holdFor || !window.updateDoc || !window.db || !window.doc) { status(id, 'That could not save. Refresh and try again.'); return; }
    var now = Date.now();
    var s = NS.forPerson(lead, state.calls.filter(function (x) { return x.leadId === lead.id; }), now, todayYmd());
    var until = kind === 'snooze' ? ymdIn(days) : '';
    var hold = NS.holdFor(kind, s && s.action, now, until ? Date.parse(until + 'T00:00:00') : 0);
    if (!hold && c.reengage && window.NBDReengage) hold = window.NBDReengage.holdFor(kind, now);   // a re-engage row has no step of its own
    if (!hold) return;
    var prior = { nextStepHold: lead.nextStepHold || null, lastContactedAt: lead.lastContactedAt || null, followUp: lead.followUp == null ? '' : lead.followUp };
    var patch = { nextStepHold: hold };
    if (kind === 'done') patch.lastContactedAt = typeof window.serverTimestamp === 'function' ? window.serverTimestamp() : now;
    if (kind === 'snooze') patch.followUp = until;
    var ref = window.doc(window.db, 'leads', lead.id);
    state.busy[id] = true;
    status(id, 'Saving…');
    try {
      await window.updateDoc(ref, patch);
      lead.nextStepHold = hold;
      if (kind === 'done') lead.lastContactedAt = now;
      if (kind === 'snooze') lead.followUp = until;
      delete state.busy[id];
      state.nextSnooze = null;
      if (state.nextOpen === id) state.nextOpen = null;
      render();
      undoToast(kind === 'done' ? 'Done: ' + leadName(lead) : kind === 'snooze' ? 'Snoozed ' + leadName(lead) + ' to ' + until : 'Hidden for 30 days', async function () {
        await window.updateDoc(ref, prior);
        Object.assign(lead, prior);
        render();
      });
      if (kind === 'done' && String(id).indexOf('L:') !== 0 && !c.handledAtMs) await act(id, 'handled');
    } catch (e) {
      delete state.busy[id];
      status(id, 'Could not save it. Try again.');
    }
  }
  async function saveNextSched(id, action) {
    var c = byId(id);
    var box = document.querySelector('[data-cc-next-when="' + CSS.escape(id) + '"]');
    var when = box && box.value ? String(box.value) : '';
    if (!c || !c.leadId) return;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(when)) { status(id, 'Pick a date and time first.'); return; }
    var lead = leadsById()[c.leadId];
    state.busy[id] = true;
    status(id, 'Saving…');
    try {
      var NA = await nextActions();
      if (!NA) throw new Error('The calendar could not load. Try again in a moment.');
      var done = await NA.addEvent({ leadId: c.leadId, lead: lead, why: c.nextStep && c.nextStep.why }, when, action);
      state.nextSched = null;
      state.busy[id] = false;
      if (String(id).indexOf('L:') === 0) {
        // A lead row has no call to mark handled: the follow-up date quiets the
        // rules until the appointment, and the row leaves this session's list.
        if (window.NBDFollowUpDeck && typeof window.NBDFollowUpDeck.setFollowUp === 'function' && lead) {
          try { await window.NBDFollowUpDeck.setFollowUp(lead, when.slice(0, 10)); } catch (_) { done += ' The follow-up date did not save; set it on their page.'; }
        }
        state.nextDone = state.nextDone || {};
        state.nextDone[id] = true;
        render();
        if (typeof window.showToast === 'function') window.showToast(done, 'success');
        return;
      }
      // The next step is done: the call is handled (Home and the badge follow).
      await act(id, 'handled');
      status(id, done);
    } catch (e) {
      state.busy[id] = false;
      status(id, (e && e.message) || 'Could not save it. Try again.');
    }
  }

  // ── Customer words (game plan row 40, 2026-12-17) ─────────────────────
  // Client flag callCustomerWords (feature_flags, default off) and owner / admin only, the same
  // client-side gate as Settings → prod flags: platform admin, company_admin, or the company's own
  // owner (companyId === uid, or a solo owner with no role). Reads only state.calls; no AI, no writes.
  var WORDS_JS = ['/pro/js/call-words-logic.js?v=1', '/pro/js/call-words-panel.js?v=1'];
  function wordsOn() {
    var F = window.NBDFlags;
    if (!(F && typeof F.enabled === 'function' && F.enabled('callCustomerWords'))) return false;
    var cl = claims(), r = String(cl.role || '').toLowerCase(), me = window._user && window._user.uid;
    if (!me || r === 'viewer') return false;
    if (r === 'admin' || r === 'company_admin') return true;
    if (cl.companyId) return cl.companyId === me;
    return !r;
  }
  // The owner's own first name, so a transcript labelled "Joe: … / Kim: …" counts only the caller's lines.
  function ownerLabels() {
    var n = String((window._user && window._user.displayName) || '').trim().split(/\s+/)[0];
    return n ? [n] : [];
  }
  function wordsMount() {
    if (!state.words || !wordsOn()) return '';
    var P = window.NBDCallWordsPanel;
    var inner = P && window.NBDCallWords
      ? P.html({ calls: state.calls, leads: window._leads || [], ownerLabels: ownerLabels(), capped: !!state.cappedBefore, nowMs: Date.now() })
      : '<div class="cc-empty">' + (state.wordsFailed ? 'Customer words could not load. Tap Customer words to try again.' : 'Loading customer words\u2026') + '</div>';
    return '<div id="ccWordsMount" class="cc-words-mount">' + inner + '</div>';
  }
  function toggleWords() {
    state.words = !state.words;
    state.wordsFailed = false;
    render();
    if (!state.words || (window.NBDCallWords && window.NBDCallWordsPanel)) return;
    var SL = window.ScriptLoader;
    if (!SL || typeof SL.load !== 'function') { state.wordsFailed = true; render(); return; }
    WORDS_JS.reduce(function (p, u) { return p.then(function () { return SL.load(u); }); }, Promise.resolve())
      .then(function () { render(); }, function () { state.wordsFailed = true; render(); });
  }

  // The Call Brief sheet (call-brief-ui.js) loads on the first tap only.
  async function openBrief(id, tx) {
    var c = byId(id);
    if (!c) return;
    try {
      if (!window.NBDCallBrief && window.ScriptLoader) await window.ScriptLoader.load('/pro/js/call-brief-ui.js?v=8');
    } catch (_) { /* reported below */ }
    if (!window.NBDCallBrief) { status(id, 'Could not open the call brief. Try again in a moment.'); return; }
    var lead = c.leadId ? leadsById()[c.leadId] : null;
    window.NBDCallBrief[tx ? 'transcribe' : 'open']({ callId: id, call: c, lead: lead || {}, leadId: c.leadId, page: 'calls', onChange: load });
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-cc]') : null;
    if (!b || !b.closest('#view-calls')) return;
    var a = b.getAttribute('data-cc'), id = b.getAttribute('data-id');
    if (a === 'filter') { state.filter = b.getAttribute('data-arg') || 'attention'; state.moreTabs = false; state.focusId = null; render(); }
    else if (a === 'range') setFlt({ range: b.getAttribute('data-arg') });
    else if (a === 'dir') setFlt({ dir: b.getAttribute('data-arg') });
    else if (a === 'status') setFlt({ status: b.getAttribute('data-arg') });
    else if (a === 'sort') setFlt({ sort: b.getAttribute('data-arg') });
    else if (a === 'view') applyViewNow(b.getAttribute('data-arg'));
    else if (a === 'sheet') { state.sheet = b.getAttribute('data-arg') || ''; render(); }
    else if (a === 'cxsort') { if (state.filter === 'attention') sortSel.people = b.getAttribute('data-arg'); else sortSel.list = b.getAttribute('data-arg'); sortSel = FX.normalizeSort(sortSel); sortSave(); state.sheet = ''; render(); }
    else if (a === 'expand') { state.expanded[id] = !state.expanded[id]; render(); }
    else if (a === 'panels') { state.panels = !state.panels; render(); }
    else if (a === 'words') toggleWords();
    else if (a === 'moretabs') { state.moreTabs = !state.moreTabs; render(); }
    else if (a === 'info') { state.info = !state.info; render(); }
    else if (a === 'clearfilters') clearFlt();
    else if (a === 'play') play(id);
    else if (a === 'handled' || a === 'unhandled' || a === 'notpersonal') act(id, a);
    else if (a === 'handledgroup') actMany(idsOf(b), 'handled');
    else if (a === 'promise') openPromise(idsOf(b).length ? idsOf(b) : [id], id);
    else if (a === 'brief') openBrief(id);
    else if (a === 'nextstep') runNextStep(id, b.getAttribute('data-arg'));
    else if (a === 'nextsave') saveNextSched(id, b.getAttribute('data-arg'));
    else if (a === 'nextcancel') { state.nextSched = null; render(); }
    else if (a === 'nopen') { state.nextOpen = state.nextOpen === id ? null : id; render(); }
    else if (a === 'nsnooze') { state.nextSnooze = state.nextSnooze === id ? null : id; render(); }
    else if (a === 'nsnoozeset') holdStep(id, 'snooze', Number(b.getAttribute('data-arg')) || 1);
    else if (a === 'ndone') holdStep(id, 'done');
    else if (a === 'nskip') holdStep(id, 'skip');
    else if (a === 'tx') openBrief(id, 1);
    else if (a === 'rescuedismiss') act(id, 'rescueDismiss');
    else if (a === 'merge') act(id, 'merge', { withId: b.getAttribute('data-arg') });
    else if (a === 'unmerge') act(id, 'unmerge');
    else if (a === 'autobrief') toggleAutoBrief();
    else if (a === 'label') {
      var lc = byId(id);
      if (lc && window.NBDContactLabels) {
        var ll = lc.leadId ? leadsById()[lc.leadId] : null;
        window.NBDContactLabels.openSheet({ digits: lc.phoneDigits, name: lc.contactName || leadName(ll), leadName: leadName(ll), callIds: [lc.id], leadId: lc.leadId ? String(lc.leadId) : '' });
      }
    }
    else if (a === 'reload') { loadPromises(); load(); }
    else if (a === 'deck') openDeck();
    else if (a === 'promises') openPromiseDeck();
    else if (a === 'attachopen') openAttach(id);
    else if (a === 'attach') {
      var leadId = pickedLeadId(id);
      if (!leadId) { status(id, 'Pick a customer from the list.'); return; }
      // One attach files every other unfiled call and text from the number
      // too (server: refileNumber), so a group card needs just its one call.
      act(id, 'attach', { leadId: leadId });
    }
    else if (a === 'newlead') newLead(id);
    else if (a === 'tagmatch') tagPreview();
    else if (a === 'health-toggle') { health.open = !health.open; render(); }
    else if (a === 'health-reload') { health.error = false; loadHealth(); }
    else if (a === 'tagconfirm') tagConfirm();
    else if (a === 'tagcancel') { state.tag = null; render(); }
  });
  // The category tabs are one tab stop; the arrow keys (and Home / End) move between them and open the one they land on.
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!FX || !t || !t.closest || t.getAttribute('role') !== 'tab' || !t.closest('#view-calls .cc-filters')) return;
    var tabs = Array.prototype.slice.call(t.closest('.cc-filters').querySelectorAll('[role="tab"]'));
    var to = FX.rove(e.key, tabs.indexOf(t), tabs.length);
    if (to < 0) return;
    e.preventDefault();
    state.refocus = '[data-cc="filter"][data-arg="' + tabs[to].getAttribute('data-arg') + '"]';
    tabs[to].click();
  });
  // A label was applied, undone or rolled back: the chips and the
  // needs-attention grouping both read it.
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('nbd:labels-changed', function () { labelsVer++; if (state.loaded) render(); });
    window.addEventListener('nbd:thursday-handled-changed', function () { if (state.loaded) render(); });
    window.addEventListener('nbd:call-outcomes-ready', function () { if (state.loaded) render(); });
    window.addEventListener('nbd:suggestions-changed', function () { if (state.loaded) render(); });
  }
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'ccSearch') { state.q = e.target.value || ''; render(); }
  });
  // The two date boxes of "Pick dates": a change re-filters (an empty box means open-ended on that side).
  document.addEventListener('change', function (e) {
    var t = e.target, k = t && t.getAttribute ? t.getAttribute('data-cc-date') : null;
    if (!k || !t.closest || !t.closest('#view-calls')) return;
    var p = { range: 'custom', from: flt.from, to: flt.to };
    p[k] = t.value || '';
    setFlt(p);
    state.customOpen = true;
  });

  window.NBDCallCenter = {
    init: function () { load(); loadPromises(); loadHealth(); loadRescue(); loadMerge(); loadNextStep(); loadAutoBrief(); deepLink(); },
    reload: load,
    openPromises: openPromiseDeck,
    _groupPromises: groupPromises,
    _leadForNumber: leadForNumber,
    _fileTarget: fileTarget,
    _fileChoices: fileChoices,
    _reminderText: reminderText,
    _promises: promises,
    _state: state,
    _needsAttention: needsAttention,
    _focusTarget: focusTarget,
    _telOf: telOf,
    _renderCall: renderCall,
    _renderGroup: renderGroup,
    _rescueRow: rescueRow,
    focusCall: focusCall,
    setFilter: function (f) { state.filter = f; state.focusId = null; render(); },
    _flt: function () { return flt; },
    _setFlt: setFlt,
    _clearFlt: clearFlt,
  };
})();
