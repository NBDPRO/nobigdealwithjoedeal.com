/**
 * reengage-queue.js - the Call Center's "Re-engage" section (2026-12-10), drawn under the Next steps rows.
 *
 * It lists this company's open leads that nobody has touched for N calendar days (N is the company's own setting,
 * 21 unless an owner changes it), freshest first, and offers three drafts per lead: a project photo, a testimonial
 * and a seasonal check. The rep edits a draft and hands it to their own Messages or Mail app, where they press
 * Send. Nothing in this file sends, schedules or logs a message, and it writes to no lead: Done / Snooze / Not this
 * are the Call Center's own buttons and handlers, and Lost is the pipeline's own moveCard. The one read it makes
 * of its own is a single document of the company's email unsubscribe register, when the rep taps Open in Mail.
 *
 *   NBDReengageQueue.section(o)   { html, ids } for call-center-view.js, or null when there is nothing to draw
 *                                 (switched off, a viewer, or the rules are not loaded).
 *                                 o = { leads, calls, q, busy, snoozeId, nowMs, todayYmd }
 *
 * Rules: reengage-logic.js (pure). The leads are the caller's (window._leads, already this company's). The one
 * setting is companyProfile.reengage.days: read from window._companyProfile, saved through
 * window._saveCompanyProfile by an owner or company admin. Feature flag reengageQueue: false switches it off.
 * Loaded by call-center-view.js on the first Next steps render. Pinned by tests/reengage-queue-2026-12-10.test.js.
 */
(function () {
  'use strict';
  if (window.NBDReengageQueue) return;

  var MAX_TEXT = 600;                        // the draft box's cap, and the most a hand-off carries
  var DEBT_MS = 400;                         // how long after the rep leaves a box a list that was held back is drawn
  var NO_SOURCE = 'Source not confirmed';    // reengage-logic.js sourceLabel's sentence for a lead with no source
  var TOUCH = { call: 'call', text: 'text', email: 'email', contact: 'contact logged', reply: 'message sent', customer: 'they reached out', file: 'file shared', stage: 'stage moved' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SENT_TEXT = 'Sent from your phone. Tap ✓ Done to clear them from this list.';
  var SENT_MAIL = 'Sent from your mail app. Tap ✓ Done to clear them from this list.';
  var NOT_SENT = 'Not sent. The message is still here.';
  var NO_HANDOFF = 'Messages and Mail cannot be opened from this page.';
  var LOST_ELSEWHERE = 'Open their page to mark them lost.';
  var BAD_DAYS = 'Enter a whole number of days from 7 to 365.';
  var NOT_SAVED = 'That did not save. Try again.';
  var MOVED = 'Your company changed while this was open. Nothing was saved.';
  var CANNOT_SAVE = 'You cannot change this right now. Nothing was saved.';
  var UNSUBSCRIBED = 'They unsubscribed from email, so Mail was not opened.';
  var CANNOT_CHECK = 'Could not check the email unsubscribe list, so Mail was not opened. Try again, or call them.';
  var FILL_FIRST = 'Fill in the parts in [brackets] first.';
  var FILL_CALL = 'Fill in the parts in [brackets] as you talk.';

  // What is open on the screen. It belongs to one signed-in account and one loaded company: sameAccount() drops
  // all of it when either changes, so nothing typed or opened for one company is ever shown under another.
  var draft = null;     // { id, kind, label, hint, subject, text, busy }: the one open draft
  var editor = null;    // { tenant, value, busy }: the open "days" editor and the company it was opened for
  var said = null;      // { id, text }: the words on one row's status line
  var setNote = '';     // the words on the settings status line
  var listed = Object.create(null);   // lead ids in the section as last drawn
  var losing = Object.create(null);   // lead ids with a Lost move still out
  var seen = null;      // { uid, tenant } as last looked at
  var owed = false;     // the list still shows a settings editor that has finished: its save came back while the rep typed in another box
  var caret = null;     // { d, from, to, dir }: where the cursor was in the open draft's box when the screen was redrawn, until it is put back

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function rules() { return window.NBDReengage; }
  function claims() { return window._userClaims || {}; }
  function isViewer() { return claims().role === 'viewer'; }
  function myUid() { return String((window._user && window._user.uid) || ''); }
  function off() {
    var F = window.NBDFlags;
    try { return !!(F && typeof F.get === 'function' && F.get('reengageQueue') === false); } catch (_) { return false; }
  }
  /** The company whose saved profile is the one in memory, '' when none has loaded. */
  function loadedTenant() {
    try {
      var t = typeof window._companyProfileLoadedKey === 'function' ? window._companyProfileLoadedKey() : null;
      return t == null ? '' : String(t);
    } catch (_) { return ''; }
  }
  function forget() {
    draft = null; editor = null; said = null; setNote = ''; owed = false; caret = null;
    listed = Object.create(null); losing = Object.create(null);
  }
  /** Is this still the account and company the screen state was built for? If not, the state is dropped. */
  function sameAccount() {
    var uid = myUid(), tenant = loadedTenant();
    if (!seen) { seen = { uid: uid, tenant: tenant }; return true; }
    var same = uid === seen.uid && (!tenant || !seen.tenant || tenant === seen.tenant);
    seen.uid = uid;
    if (tenant) seen.tenant = tenant;
    if (!same) forget();
    return same;
  }
  /** The tenant's own zone (ky-insurance-law.js resolveTimeZone reads it from their profile). */
  function zone() {
    var J = window.NBDJurisdiction;
    try { if (J && typeof J.resolveTimeZone === 'function') return J.resolveTimeZone(window._companyProfile); } catch (_) { /* the default below */ }
    return rules().DEFAULT_TZ;
  }
  // The same rule as stale-leads-cleanup.js canChange: a rep sees their own leads, a manager or company admin
  // their company's.
  function canChange(l) {
    var c = claims(), role = c.role || '', uid = (window._user && window._user.uid) || null;
    if (role === 'viewer') return false;
    if (role === 'admin' || !l.userId || !uid || l.userId === uid) return true;
    return (role === 'company_admin' || role === 'manager') && !!c.companyId && l.companyId === c.companyId;
  }
  // Who may change the number of days: the roles call-center-view.js canSetAutoBrief allows, and only once the
  // claims have loaded (an empty claims object looks like a solo owner) and the profile in memory is the saved
  // copy of this account's own company.
  function canEdit() {
    var c = window._userClaims;
    if (c == null || typeof c !== 'object') return false;
    var me = window._user && window._user.uid, r = String(c.role || '');
    if (!me || r === 'viewer') return false;
    var allowed = r === 'admin' ? true : r === 'company_admin' ? !!c.companyId : (!r || r === 'owner') && (!c.companyId || c.companyId === me);
    if (!allowed) return false;
    var tenant = loadedTenant();
    return !!tenant && tenant === String(c.companyId || me);
  }
  // The company's name for a draft. A tenant that never named itself gets the platform's defaults back from
  // _brand(); only the platform's own tenant may use those, everyone else reads as "our team" (the rules' word
  // for an empty name).
  function companyName() {
    var b = null, platform = false;
    try { b = typeof window._brand === 'function' ? window._brand() : null; } catch (_) { b = null; }
    try { platform = typeof window._isNbdPlatformTenant === 'function' && window._isNbdPlatformTenant() === true; } catch (_) { platform = false; }
    if (!b || typeof b !== 'object') return '';
    var D = window.NBD_COMPANY_PROFILE_DEFAULTS, d = D && D.brand ? [D.brand.displayName, D.brand.legalName] : [];
    var names = [b.displayName, b.legalName];
    for (var i = 0; i < names.length; i++) {
      var n = typeof names[i] === 'string' ? names[i].trim() : '';
      if (n && (platform || d.indexOf(n) === -1)) return n;
    }
    return '';
  }
  function repName() {
    var u = window._user || {}, s = window._userSettings || {};
    return String(s.displayName || u.displayName || '').trim().split(/\s+/)[0] || '';
  }
  /**
   * The key the company's unsubscribe register files under, '' when it cannot be told: the company claim (the server files the
   * register under that same claim), or the uid of a solo owner. Claims with no company are a solo owner's only while the company
   * profile in memory is that owner's own: {} is also what a failed read of the claims leaves behind, and a member of a company
   * would then look up a register of their own, find it empty, and open Mail for an address on the company's list.
   */
  function registerKey() {
    var c = window._userClaims;
    if (c == null || typeof c !== 'object') return '';
    if (c.companyId) return String(c.companyId);
    var me = myUid();
    return me && loadedTenant() === me ? me : '';
  }
  function sha256Hex(text) {
    return window.crypto.subtle.digest('SHA-256', new window.TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    });
  }
  /**
   * Is this address on the company's unsubscribe register (email_suppressions, one document per address, the key the
   * customer page and Docs to review use)? 'yes', 'no', or 'unknown' when it could not be read. Mail opens in the rep's
   * own app, where no server can refuse it, so this read is the only check that an unsubscribe is honoured: an answer
   * that cannot be had is never taken for a "no".
   */
  function unsubscribed(email) {
    var w = window, e = String(email || '').trim().toLowerCase(), key = registerKey();
    if (!e || !key || !(w.crypto && w.crypto.subtle) || typeof w.TextEncoder !== 'function' || !w.db || typeof w.doc !== 'function' || typeof w.getDoc !== 'function') return Promise.resolve('unknown');
    try {
      return sha256Hex(e)
        .then(function (h) { return w.getDoc(w.doc(w.db, 'email_suppressions', key + '__' + h)); })
        .then(function (snap) { return snap && typeof snap.exists === 'function' ? (snap.exists() ? 'yes' : 'no') : 'unknown'; })
        .catch(function () { return 'unknown'; });
    } catch (_) { return Promise.resolve('unknown'); }
  }
  function leadName(l) { return ((l.firstName || '') + ' ' + (l.lastName || '')).trim() || l.address || 'Customer'; }
  function fmtPhone(d) {
    var s = String(d || '');
    return /^\d{10}$/.test(s) ? '(' + s.slice(0, 3) + ') ' + s.slice(3, 6) + '-' + s.slice(6) : s;
  }
  function uriPart(v) { try { return encodeURIComponent(v); } catch (_) { return ''; } }
  /** "Nov 17" in the tenant's zone, with the year when it is not this year. */
  function dayWords(ms, tz, nowMs) {
    var R = rules(), day = R.ymdIn(ms, tz);
    if (!day) return '';
    var out = MONTHS[+day.slice(5, 7) - 1] + ' ' + (+day.slice(8, 10));
    return day.slice(0, 4) === R.ymdIn(nowMs, tz).slice(0, 4) ? out : out + ', ' + day.slice(0, 4);
  }
  // What leaves this page as a message: at most MAX_TEXT characters, and no half of a two-unit character (an
  // emoji cut in two cannot be URL-encoded, so an sms: or mailto: link built from it would throw).
  function clean(v) {
    var s = typeof v === 'string' ? v : '', out = '';
    for (var i = 0; i < s.length && out.length < MAX_TEXT; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF) {
        var next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
        if (next < 0xDC00 || next > 0xDFFF) continue;
        if (out.length + 2 > MAX_TEXT) break;
        out += s.charAt(i) + s.charAt(i + 1);
        i++;
      } else if (c < 0xDC00 || c > 0xDFFF) out += s.charAt(i);
    }
    return out;
  }

  // ── Drawing ────────────────────────────────────────────────────────────────
  function settingsHtml(days) {
    var can = canEdit();
    var note = '<span class="rq-set-note" role="status">' + esc(setNote) + '</span>';
    if (editor && can) {
      var dis = editor.busy ? ' disabled' : '';
      return '<div class="pc-meta rq-set" data-hold-redraw><label class="rq-lbl" for="rqDays">Days with no activity before a lead is listed here (7 to 365)</label>' +
        '<input type="number" class="rq-days" id="rqDays" min="7" max="365" step="1" inputmode="numeric" data-rq-in="days" value="' + esc(editor.value) + '"' + dis + '>' +
        '<button type="button" class="btn btn-orange pc-play" id="rqSave" data-rq="save"' + dis + '>Save</button>' +
        '<button type="button" class="btn btn-ghost pc-play" id="rqCancel" data-rq="cancel"' + dis + '>Cancel</button>' + note + '</div>';
    }
    return '<div class="pc-meta rq-set"><span>Quiet after ' + days + ' days.</span>' +
      (can ? '<button type="button" class="btn btn-ghost pc-play" id="rqChange" data-rq="change">Change</button>' : '') + note + '</div>';
  }
  function draftHtml(lead, name) {
    var R = rules(), d = draft, id = String(lead.id);
    var tg = R.textGate(lead), eg = R.emailGate(lead);
    var use = tg.ok || eg.ok;
    var gap = R.hasPlaceholder(d.text);
    var dis = d.busy || !d.text.trim() || gap ? ' disabled' : '';
    // With no texting consent the draft goes by email, so the photo tip must not point at Messages.
    var hint = !use || !d.hint ? '' : tg.ok ? d.hint : d.hint.replace('in Messages', 'to the email');
    // With no email address either, "Use the email draft or call them." / "Call or email them." point at a draft that is not there.
    var textWhy = tg.ok || eg.ok ? tg.why : tg.why.replace(/ (?:Use the email draft or call them|Call or email them)\.$/, ' Call them.');
    return '<div class="rq-draft" data-hold-redraw role="group" aria-label="' + esc(d.label + ' draft for ' + name) + '">' +
      '<label class="rq-lbl" for="rqText-' + esc(id) + '">' + (use ? 'Message (edit before you use it)' : 'What to say on a call') + '</label>' +
      // The box is editable on a call script too: its [brackets] are the rep's to fill in. Only a text or an email has a hand-off.
      '<textarea class="rq-text" id="rqText-' + esc(id) + '" rows="5" maxlength="' + MAX_TEXT + '" data-rq-in="text"' + (gap ? ' aria-describedby="rqFill-' + esc(id) + '"' : '') + '>' + esc(d.text) + '</textarea>' +
      (hint ? '<div class="pc-meta rq-hint">' + esc(hint) + '</div>' : '') +
      '<div class="pc-meta rq-fill" id="rqFill-' + esc(id) + '"' + (gap ? '' : ' hidden') + '>' + (use ? FILL_FIRST : FILL_CALL) + '</div>' +
      '<div class="cc-row-acts pc-actions">' +
      (tg.ok ? '<button type="button" class="btn btn-orange pc-play" id="rqSms-' + esc(id) + '" data-rq="sms"' + dis + '>Check and open in Messages</button>' : '') +
      (eg.ok ? '<button type="button" class="btn ' + (tg.ok ? 'btn-ghost' : 'btn-orange') + ' pc-play" id="rqMail-' + esc(id) + '" data-rq="mail"' + dis + '>Open in Mail</button>' : '') +
      (use ? '<button type="button" class="btn btn-ghost pc-play" id="rqCopy-' + esc(id) + '" data-rq="copy"' + dis + '>Copy</button>' : '') +
      '<button type="button" class="btn btn-ghost pc-play" id="rqClose-' + esc(id) + '" data-rq="close">Close</button></div>' +
      '<div class="pc-meta">' + (tg.ok ? 'Checks Do Not Text, consent and texting hours first, then opens Messages with this written. You press Send there.' : esc(textWhy)) + '</div>' +
      '<div class="pc-meta">' + (eg.ok ? 'Mail opens your own mail app with this written. You press Send there.' : esc(eg.why)) + '</div></div>';
  }
  function rowHtml(row, o, kinds, tz, nowMs) {
    var lead = row.lead, id = String(lead.id), sid = 'L:' + id, name = leadName(lead);
    var dis = o.busy && o.busy[sid] ? ' disabled' : '';
    var open = !!draft && draft.id === id;
    var M = window.STAGE_META || {}, st = lead.stage ? ((M[lead.stage] && M[lead.stage].label) || lead.stage) : '';
    var town = lead.city || (String(lead.address || '').split(',')[1] || '').trim();
    var meta = [st, town, fmtPhone(String(lead.phone || '').replace(/\D/g, '').slice(-10))].filter(Boolean).join(' · ');
    var tel = String(lead.phone || lead.altPhone || '').replace(/\D/g, '').slice(-10);
    var when = dayWords(row.touch.atMs, tz, nowMs);
    var touch = row.touch.kind === 'added' ? 'no contact logged since it was added' + (when ? ' ' + when : '')
      : (TOUCH[row.touch.kind] || 'contact logged') + (when ? ', ' + when : '');
    var sum = (row.source === NO_SOURCE ? NO_SOURCE : 'Source: ' + row.source) + ' · Last touch: ' + touch;
    var snoozing = o.snoozeId === sid;
    return '<div class="panel cc-card cc-nrow rq-row' + (open ? ' is-open' : '') + '" data-rq-row="' + esc(id) + '">' +
      '<div class="rq-main"><span class="cc-row-top"><span class="pc-who">' + esc(name) + '</span><span class="cc-next-due">' + (row.quietDays === 1 ? '1 day quiet' : row.quietDays + ' days quiet') + '</span></span>' +
      (meta ? '<span class="cc-nrow-meta">' + esc(meta) + '</span>' : '') +
      '<span class="cc-row-sum">' + esc(sum) + '</span></div>' +
      '<div class="cc-row-acts pc-actions">' +
      kinds.map(function (k) {
        return '<button type="button" class="btn btn-ghost pc-play rq-kind" id="rqDraft-' + esc(k.id + '-' + id) + '" data-rq="draft" data-rq-id="' + esc(id) + '" data-rq-kind="' + esc(k.id) + '" aria-expanded="' + (open && draft.kind === k.id) + '"' + (open && draft.kind === k.id ? ' aria-controls="rqText-' + esc(id) + '"' : '') + dis + '>' + esc(k.label) + '</button>';
      }).join('') +
      (tel.length === 10 ? '<a class="btn btn-ghost pc-play cc-reach" href="tel:+1' + tel + '" aria-label="' + esc('Call ' + name) + '">Call</a>' : '') +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="ndone" data-id="' + esc(sid) + '"' + dis + '>✓ Done</button>' +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnooze" data-id="' + esc(sid) + '" aria-expanded="' + snoozing + '"' + dis + '>Snooze ▾</button>' +
      '<button type="button" class="btn btn-ghost pc-play" data-cc="nskip" data-id="' + esc(sid) + '"' + dis + ' title="Hide from this list for 30 days">Not this</button>' +
      '<button type="button" class="btn btn-ghost pc-play" id="rqLost-' + esc(id) + '" data-rq="lost" data-rq-id="' + esc(id) + '"' + dis + '>Lost…</button></div>' +
      // the same snooze choices a Next steps row prints (call-center-view.js nextRowHtml)
      (snoozing ? '<div class="cc-nsnooze" role="group" aria-label="Snooze until">' +
        [[1, 'Tomorrow'], [3, '3 days'], [7, '1 week']].map(function (x) { return '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnoozeset" data-id="' + esc(sid) + '" data-arg="' + x[0] + '">' + x[1] + '</button>'; }).join('') +
        '<button type="button" class="btn btn-ghost pc-play" data-cc="nsnooze" data-id="' + esc(sid) + '">Cancel</button></div>' : '') +
      (open ? draftHtml(lead, name) : '') +
      '<a class="cc-nopen-page" href="/pro/customer.html?id=' + uriPart(id) + '" aria-label="' + esc('Open customer page for ' + name) + '">Open customer page</a>' +
      '<div class="pc-meta pc-status" data-cc-status="' + esc(sid) + '">' + (said && said.id === id ? esc(said.text) : '') + '</div></div>';
  }
  /**
   * The section for one Next steps render: { html, ids } (ids = the leads with a row, so the caller can route
   * their Done / Snooze / Not this), or null when it should not be drawn at all.
   */
  function section(o) {
    var opt = o && typeof o === 'object' ? o : {};
    var R = rules(), NS = window.NBDNextStep;
    if (off() || isViewer() || !R || typeof R.list !== 'function' || !NS || typeof NS.forPerson !== 'function') { forget(); return null; }
    sameAccount();
    owed = false;   // this render draws what was held back
    var nowMs = typeof opt.nowMs === 'number' ? opt.nowMs : Date.now();
    var tz = zone(), days = R.config(window._companyProfile).days;
    var calls = Array.isArray(opt.calls) ? opt.calls : [], q = typeof opt.q === 'string' ? opt.q.trim() : '';
    var byLead = Object.create(null);
    calls.forEach(function (c) { if (c && c.leadId != null) (byLead[String(c.leadId)] = byLead[String(c.leadId)] || []).push(c); });
    var F = window.NBDLeadSourceFixer, N = window.NBDNumbers;
    var res = R.list(opt.leads, {
      nowMs: nowMs, tz: tz, days: days, calls: calls, q: q,
      isOpen: function (l) { return R.isOpenLead(l, window.stageRole); },
      canChange: canChange,
      // a lead with a Next step of its own stays a Next steps row (the same call the view's own list makes)
      hasStep: function (l) { return NS.forPerson(l, byLead[String(l.id)] || [], nowMs, opt.todayYmd) != null; },
      labelOf: F && F._pure && typeof F._pure.labelOf === 'function' ? F._pure.labelOf : null,
      normalize: N && typeof N.normalizeSource === 'function' ? N.normalizeSource : null,
    });
    var ids = res.rows.map(function (r) { return String(r.lead.id); });
    listed = Object.create(null);
    ids.forEach(function (id) { listed[id] = true; });
    // A lead that left the list takes its draft and its status words with it (a search only hides them).
    if (!q) {
      if (draft && !listed[draft.id]) draft = null;
      if (said && !listed[said.id]) said = null;
    }
    if (editor && (!canEdit() || editor.tenant !== loadedTenant())) editor = null;
    keepCaret();
    var kinds = R.drafts(null, { nowMs: nowMs, tz: tz });
    // rq-some: there are rows under this heading (the stylesheet hides the view's own "nothing is listed" sentence above them)
    var html = '<div class="rq-sec' + (res.rows.length ? ' rq-some' : '') + '" role="region" aria-label="Re-engage">' +
      '<div class="cc-ncalls-h rq-h">Re-engage (' + days + '+ days quiet) <span class="cc-count">' + res.total + '</span></div>' +
      '<div class="cc-empty cc-rescue-note">Open leads with no activity for ' + days + ' days or more, freshest first. Each draft is yours to edit; nothing is sent until you send it from your own phone or mail.</div>' +
      settingsHtml(days) +
      res.rows.map(function (r) { return rowHtml(r, opt, kinds, tz, nowMs); }).join('') +
      (res.total > res.rows.length ? '<div class="cc-empty">Showing ' + res.rows.length + ' of ' + res.total + '. Search to find someone else.</div>' : '') +
      (res.held > 0 ? '<div class="cc-empty">' + (res.held === 1 ? '1 marked Do Not Contact is left out.' : res.held + ' marked Do Not Contact are left out.') + '</div>' : '') +
      // An empty list is all this knows: a quiet lead can still be a Next steps row above, or left out on purpose.
      (res.total === 0 ? '<div class="cc-empty">' + (q ? 'No one in this list matches your search.' : 'No one to re-engage right now. Leads with a next step, a snooze or a follow-up date still ahead are not listed here.') + '</div>' : '') +
      '</div>';
    return { html: html, ids: ids };
  }

  // ── Acting ─────────────────────────────────────────────────────────────────
  function rerender() {
    var CC = window.NBDCallCenter, s = CC && CC._state;
    if (CC && typeof CC.setFilter === 'function' && s && s.loaded && s.filter === 'nextsteps') CC.setFilter('nextsteps');
  }
  function focusOn(id) {
    var el = document.getElementById(id);
    if (el && typeof el.focus === 'function') { try { el.focus(); } catch (_) { /* nothing to focus */ } }
  }
  /** A text box of the Call Center has the cursor and it is not the days box: the rep is typing something else. */
  function typingElsewhere() {
    try {
      var a = document.activeElement, view = document.getElementById('view-calls'), tag = a && a.tagName ? String(a.tagName).toUpperCase() : '';
      if (!a || !view || !view.contains(a)) return false;
      if (!(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || a.isContentEditable === true)) return false;
      return !a.closest('.rq-set');
    } catch (_) { return false; }
  }
  /** The cursor is nowhere in particular, or still in the days editor: only then may a late save put it back on Change. */
  function cursorIsFree() {
    try {
      var a = document.activeElement;
      if (!a || a === document.body) return true;
      return !!(a.closest && a.closest('#view-calls .rq-set'));
    } catch (_) { return false; }
  }
  function flag(el, name, on) { if (on) el.setAttribute(name, ''); else el.removeAttribute(name); }
  /** A lead the section is showing, read fresh from the loaded leads. null for anyone else. */
  function leadFor(id) {
    var all = window._leads;
    if (!id || !listed[id] || !Array.isArray(all)) return null;
    for (var i = 0; i < all.length; i++) if (all[i] && String(all[i].id) === id) return all[i];
    return null;
  }
  // Status words are written after any redraw: a status line announces what changes inside it, not what it
  // already held when it was drawn. They are kept so a later redraw shows them again.
  function say(id, text) {
    said = text ? { id: id, text: text } : null;
    var rows = document.querySelectorAll('#view-calls [data-rq-row]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-rq-row') !== id) continue;
      var line = rows[i].querySelector('[data-cc-status]');
      if (line) line.textContent = text || '';
    }
  }
  function saySet(text) {
    setNote = text || '';
    var line = document.querySelector('#view-calls .rq-set-note');
    if (line) line.textContent = setNote;
  }
  // The hand-off buttons follow the text as it is typed, with no redraw (a redraw would move the caret).
  function paintDraft() {
    var wrap = draft ? document.querySelector('#view-calls .rq-draft') : null;
    if (!wrap) return;
    var gap = rules().hasPlaceholder(draft.text), stuck = draft.busy || !draft.text.trim() || gap;
    wrap.querySelectorAll('[data-rq="sms"],[data-rq="mail"],[data-rq="copy"]').forEach(function (b) { flag(b, 'disabled', stuck); });
    var fill = wrap.querySelector('.rq-fill'), box = wrap.querySelector('textarea');
    if (fill) flag(fill, 'hidden', !gap);
    // A line that is hidden is still read out if the box points at it, so the box points at it only while it shows.
    if (box && fill && fill.id) { if (gap) box.setAttribute('aria-describedby', fill.id); else box.removeAttribute('aria-describedby'); }
  }
  function paintEditor() {
    document.querySelectorAll('#view-calls .rq-set [data-rq="save"],#view-calls .rq-set [data-rq="cancel"],#view-calls .rq-set [data-rq-in="days"]')
      .forEach(function (el) { flag(el, 'disabled', !!(editor && editor.busy)); });
  }
  /**
   * The view redraws the whole screen on events of its own (flags loading, a label changing), and a redraw makes a new message
   * box. The view gives the new box the cursor, but at the start of the words: where the rep was typing is kept here when the
   * section is built, and put back as soon as the screen has been drawn. Only a box that has the cursor is looked after.
   */
  function keepCaret() {
    var d = draft, box = d ? document.getElementById('rqText-' + d.id) : null;
    // (a redraw already waiting to put one back holds the right place: a box drawn since then has not been given it yet)
    if (caret || !box || document.activeElement !== box || typeof box.selectionStart !== 'number' || typeof box.selectionEnd !== 'number') return;
    caret = { d: d, from: box.selectionStart, to: box.selectionEnd, dir: box.selectionDirection };
    Promise.resolve().then(putCaret);
  }
  function putCaret() {
    var c = caret, box = c && draft === c.d ? document.getElementById('rqText-' + c.d.id) : null;
    caret = null;
    if (!box || document.activeElement !== box || typeof box.setSelectionRange !== 'function') return;
    try { box.setSelectionRange(c.from, c.to, typeof c.dir === 'string' ? c.dir : undefined); } catch (_) { /* a box that takes no selection */ }
  }
  function openDraft(lead, kind) {
    var R = rules(), tz = zone();
    var d = R.drafts(lead, { company: companyName(), rep: repName(), nowMs: Date.now(), tz: tz }).filter(function (x) { return x.id === kind; })[0];
    if (!d) return null;
    // No texting consent on file: the draft starts in its email form (no STOP line). With no email either it is what to say on a
    // call, which has words of its own: nothing can be attached or pasted into a call.
    var text = R.textGate(lead).ok ? d.text : R.emailGate(lead).ok ? R.emailBody(d.text) : typeof d.call === 'string' ? d.call : R.emailBody(d.text);
    return { id: String(lead.id), kind: kind, label: d.label, hint: d.hint, subject: d.subject, text: text, busy: false };
  }
  function toggleDraft(id, kind, byKey) {
    var lead = leadFor(id);
    if (!lead) return;
    draft = draft && draft.id === id && draft.kind === kind ? null : openDraft(lead, kind);
    rerender();
    // Opened from the keyboard, the box is the next thing to use and it sits after the row's other buttons: the cursor goes
    // there, as it does into the days box. A tap or a click leaves it on the button (a phone's keyboard would rise over the draft).
    if (draft && byKey) focusOn('rqText-' + id);
  }
  function closeDraft() {
    var d = draft;
    if (!d) return;
    draft = null;
    rerender();
    focusOn('rqDraft-' + d.kind + '-' + d.id);
  }
  /**
   * Hand the open draft to the rep's own phone or mail. The gates are asked again now, the text is what is in the
   * box now, and NBDPhoneShare does the rest: for a text it asks the server first (Do Not Text, consent, texting
   * hours), opens Messages, and logs the text only after the rep says it went out. Nothing is stamped on the lead.
   */
  async function handOff(act) {
    var d = draft, lead = d ? leadFor(d.id) : null, R = rules();
    if (!d || !lead || d.busy) return;
    var tg = R.textGate(lead), eg = R.emailGate(lead);
    if (act === 'sms' && !tg.ok) { say(d.id, tg.why); return; }
    if (act === 'mail' && !eg.ok) { say(d.id, eg.why); return; }
    if (act === 'copy' && !tg.ok && !eg.ok) return;
    var box = document.getElementById('rqText-' + d.id);
    if (box && typeof box.value === 'string') d.text = clean(box.value);
    var text = d.text;
    if (!text.trim() || R.hasPlaceholder(text)) { paintDraft(); return; }
    var words = '';
    if (act === 'copy') {
      try {
        var clip = window.navigator && window.navigator.clipboard;
        if (!clip || typeof clip.writeText !== 'function') throw new Error('no clipboard');
        await clip.writeText(text);
        words = 'Copied.';
      } catch (_) { words = 'Could not copy. Select the text and copy it.'; }
    } else {
      var ps = window.NBDPhoneShare, args = null;
      if (!ps || typeof ps.share !== 'function') { say(d.id, NO_HANDOFF); return; }
      if (act === 'sms') args = { text: text, phone: lead.phone || lead.phoneDigits, leadId: d.id, preferSms: true, source: 'reengage' };
      else {
        // No phone number goes with an email, so the hand-off opens Mail and asks the server nothing. Check the
        // link can be built first: without one the hand-off would fall back to copying the text.
        var email = String(lead.email || '').trim(), body = R.emailBody(text), href = '';
        try { href = typeof ps.mailtoHref === 'function' ? ps.mailtoHref(email, d.subject, body) : ''; } catch (_) { href = ''; }
        if (!body || !href) { say(d.id, body ? 'Mail could not be opened for this address. Copy the message instead.' : 'Write the message first.'); return; }
        args = { text: body, email: email, subject: d.subject, leadId: d.id, preferSms: true, source: 'reengage' };
      }
      d.busy = true;
      paintDraft();
      var r = null, stop = '';
      if (act === 'mail') {
        var known = await unsubscribed(email);
        // The rep may have changed account, or closed this draft, while the register was being read.
        if (!sameAccount()) { rerender(); return; }
        if (draft !== d) { d.busy = false; return; }
        // ...or the customer may have changed: the answer is about the address and the flags the lead had when the rep tapped.
        var now = leadFor(d.id), again = now ? R.emailGate(now) : { ok: false, why: NOT_SENT };
        stop = !again.ok ? again.why : String(now.email || '').trim() !== email ? NOT_SENT
          : known === 'yes' ? UNSUBSCRIBED : known === 'no' ? '' : CANNOT_CHECK;
      }
      if (!stop) { try { r = await ps.share(args); } catch (_) { r = null; } }
      d.busy = false;
      words = stop ? stop
        : r && r.shared === true ? (act === 'sms' ? SENT_TEXT : SENT_MAIL)
          : r && r.needsTap ? 'Tap the button again to open it.'
            : r && (r.blocked || r.reason) ? String(r.reason || NOT_SENT) : NOT_SENT;
    }
    if (!sameAccount()) { rerender(); return; }
    paintDraft();
    say(d.id, words);
  }
  /** Lost is the pipeline's own move (it asks for the reason and writes the lead). The row leaves only on a yes. */
  async function lose(id) {
    if (!leadFor(id) || losing[id]) return;
    if (typeof window.moveCard !== 'function') { say(id, LOST_ELSEWHERE); return; }
    losing[id] = true;
    var moved = false, failed = false;
    try { moved = (await window.moveCard(id, 'lost')) === true; } catch (_) { failed = true; }
    delete losing[id];
    if (!sameAccount() || moved) { rerender(); return; }
    if (failed) say(id, 'That did not go through. ' + LOST_ELSEWHERE);
  }
  function openEditor() {
    if (!canEdit() || editor) return;
    editor = { tenant: loadedTenant(), value: String(rules().config(window._companyProfile).days), busy: false };
    setNote = '';
    rerender();
    focusOn('rqDays');
  }
  function closeEditor() {
    if (!editor || editor.busy) return;
    editor = null;
    setNote = '';
    rerender();
    focusOn('rqChange');
  }
  function denied(err) {
    var code = err && typeof err.code === 'string' ? err.code : '', msg = err && typeof err.message === 'string' ? err.message : '';
    return code.indexOf('permission-denied') !== -1 || /permission/i.test(msg);
  }
  /**
   * Save the number of days for the whole company. It is written only to the company the editor was opened for:
   * that company's saved profile must still be the one in memory, the account must still resolve to it, and the
   * user must still be allowed. "Saved" is said only once the profile in memory holds the new number.
   */
  async function saveDays() {
    var e = editor, R = rules();
    if (!e || e.busy) return;
    var box = document.getElementById('rqDays');
    var typed = String(box && typeof box.value === 'string' ? box.value : e.value).trim();
    var n = !(box && box.validity && box.validity.badInput) && /^\d{1,3}$/.test(typed) ? Number(typed) : NaN;
    if (!R.validDays(n)) { saySet(BAD_DAYS); focusOn('rqDays'); return; }
    e.value = typed;
    // window.db: without it the profile's save only changes the copy in memory, which would read as saved.
    if (!canEdit() || window._companyProfileLoaded !== true || e.tenant !== loadedTenant() || !window.db ||
      typeof window._resolveCompanyKey !== 'function' || typeof window._saveCompanyProfile !== 'function') {
      editor = null; setNote = ''; rerender(); saySet(CANNOT_SAVE);
      return;
    }
    e.busy = true;
    paintEditor();
    var words = '', saved = false, gone = false;
    try {
      var now = await window._resolveCompanyKey();
      if (String(now == null ? '' : now) !== e.tenant || !sameAccount() || editor !== e || !canEdit() || loadedTenant() !== e.tenant) { gone = true; words = MOVED; }
      else {
        await window._saveCompanyProfile({ reengage: { days: n } });
        var map = window._companyProfile && window._companyProfile.reengage;
        saved = sameAccount() && loadedTenant() === e.tenant && !!map && typeof map === 'object' && map.days === n;
        if (!saved) words = NOT_SAVED;
      }
    } catch (err) {
      words = denied(err) ? 'Only an owner or company admin can change this.' : NOT_SAVED;
    }
    e.busy = false;
    // The account or company may have changed while this was out (sameAccount() drops the open editor when it does).
    // The screen now belongs to someone else: none of these words are theirs, and no editor of ours is left to close.
    if (editor !== e || !sameAccount()) { rerender(); return; }
    if (saved || gone) editor = null;
    setNote = '';
    var told = saved ? 'Saved for your whole company.' : words;
    // This can land long after the tap. If the rep has gone on to type in another box, that box keeps its caret and the
    // list is not drawn over it: the words go on the line where it is, and the finished editor is drawn when they step
    // out of the box (or at the next render). If the cursor is on a button elsewhere the list is still drawn, because
    // the editor has to close, but the cursor is left where it is.
    if (typingElsewhere()) {
      owed = true;
      if (editor) paintEditor();
      saySet(told);
      return;
    }
    var free = cursorIsFree();
    rerender();
    saySet(told);
    if (free) focusOn(editor ? 'rqDays' : 'rqChange');
  }
  /** Draw what was held back, once the rep is out of the box that held it. */
  function payDebt() {
    if (!owed || typingElsewhere()) return;
    owed = false;
    rerender();
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-rq]') : null;
    if (!b || !b.closest('#view-calls') || b.hasAttribute('disabled')) return;
    // A button drawn for another account or company does nothing: the screen is redrawn for this one instead.
    if (!sameAccount()) { rerender(); return; }
    if (off() || isViewer() || !rules()) return;
    var act = b.getAttribute('data-rq');
    if (act === 'draft') toggleDraft(b.getAttribute('data-rq-id'), b.getAttribute('data-rq-kind'), e.detail === 0);
    else if (act === 'close') closeDraft();
    else if (act === 'sms' || act === 'mail' || act === 'copy') handOff(act);
    else if (act === 'lost') lose(b.getAttribute('data-rq-id'));
    else if (act === 'change') openEditor();
    else if (act === 'cancel') closeEditor();
    else if (act === 'save') saveDays();
  });
  // Typing only updates what is kept: the box is never redrawn under the caret.
  document.addEventListener('input', function (e) {
    var t = e.target, kind = t && t.getAttribute ? t.getAttribute('data-rq-in') : null;
    if (!kind || !t.closest || !t.closest('#view-calls')) return;
    if (!sameAccount()) { rerender(); return; }
    if (kind === 'text' && draft && !draft.busy) { draft.text = clean(String(t.value == null ? '' : t.value)); paintDraft(); }
    else if (kind === 'days' && editor && !editor.busy) editor.value = String(t.value == null ? '' : t.value).slice(0, 12);
  });
  // Enter in the days box is Save, as the Go key of a phone's number pad expects.
  document.addEventListener('keydown', function (e) {
    var t = e && e.target;
    if (!e || e.key !== 'Enter' || e.isComposing || !t || !t.getAttribute || t.getAttribute('data-rq-in') !== 'days' || !t.closest || !t.closest('#view-calls')) return;
    e.preventDefault();
    if (!sameAccount()) { rerender(); return; }
    if (off() || isViewer() || !rules()) return;
    saveDays();
  });
  // A company profile landed: it may be another company's (drop what was open) or bring this one's number and zone.
  // For the same account it waits while the rep types in another box, like a save that comes back late.
  if (typeof window.addEventListener === 'function') window.addEventListener('nbd:company-profile-loaded', function () {
    if (sameAccount() && typingElsewhere()) { owed = true; return; }
    rerender();
  });
  // Stepping out of the box a held-back draw was waiting for pays it, after a short wait (a tap on a button is still arriving).
  document.addEventListener('focusout', function () { if (owed) setTimeout(payDebt, DEBT_MS); }, true);

  window.NBDReengageQueue = { section: section };
})();
