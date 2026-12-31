/**
 * follow-up-approve.js: "Ready for your OK", the first section of the Follow-up board (2026-12-29).
 *
 * One list of every follow-up waiting on a person, of every kind, each with the words, who it goes to, why now, and
 * Send / Edit / Skip:
 *   drafts in the Agent inbox (texts and emails: estimate, lead, visit recap, storm, review ask)
 *   estimate follow-ups at 2, 5 and 10 days   (estimate-followups.js)
 *   a document link that was opened and went quiet (the doc-link-followup.js reminder)
 *   review asks for jobs paid in full          (review-deck.js candidates)
 * A customer who answered, or already got this week's most (follow-up-guard.js), sits under "On hold" with the
 * reason and "Write anyway". Appointment reminders are not follow-ups and stay in their own section.
 *
 * NOTHING SENDS BY ITSELF and there is no "send all". Send goes down the path that exists today for that kind:
 *   inbox draft   agentDraftAction 'check' then 'sent' (STOP, Do Not Text, consent, hours, claim wording, the fact
 *                 check gate), and only then the owner's own Messages or Mail opens, exactly as the Agent inbox does
 *   estimate/doc  NBDEstimateFollowups.shareFor (phone-share.js asks the server first, then the share sheet)
 *   review ask    ReviewEngine.sendReviewSMS / sendReviewEmail (the platform sender and its own checks)
 * Skip sends nothing: a draft is tossed, an estimate step or a review ask is hidden (followUpSkipped on the lead).
 *
 * Ships DARK behind the `followUpGuard` flag, inside the Follow-up board (its own flag, followUpBoard). Every CRM
 * string goes through esc(). Strict CSP: no inline handler or style, one delegated click and one input listener.
 */
(function (root) {
  'use strict';
  var FLAG = 'followUpGuard';
  var DAY = 86400000, SKIP_REVIEW_MS = 7 * DAY, REVIEW_CAP = 10;
  var REVIEW_LINK = /\bg\.page\/r\/[A-Za-z0-9_-]+\/review\b|\bsearch\.google\.com\/local\/writereview\b/i;
  var REFER_LINK = /https:\/\/nobigdealwithjoedeal\.com\/pro\/refer\.html\S*/;

  // ── pure ─────────────────────────────────────────────────────────────
  function nameOf(l) {
    var n = l ? (String(l.firstName || '') + ' ' + String(l.lastName || '')).trim() : '';
    return n || String((l && (l.name || l.address)) || 'Customer');
  }
  /** What a waiting inbox item is: { kind, answer } or null (not a follow-up to a customer). */
  function inboxKind(it, G) {
    var id = String((it && it.id) || '');
    if (!it || !it.leadId) return null;
    if (id.indexOf('doclink_') === 0) return { kind: 'doc' };
    if (it.kind !== 'draft_text' && it.kind !== 'draft_email') return null;
    if (/^pxd_ar_/.test(id)) return null;
    if (it.purpose === 'review_ask' || REVIEW_LINK.test(String(it.title || '') + ' ' + String(it.text || ''))) return { kind: 'review' };
    return { kind: G.ESTIMATE_DRAFT.test(id) ? 'estimate' : 'lead', answer: G.NOT_A_FOLLOW_UP.test(id) };
  }
  /** The person's edit, with the customer's own refer link as it was finished at send. */
  function finalWords(shown, edited, built) {
    if (edited === shown) return built;
    var a = REFER_LINK.exec(shown), b = REFER_LINK.exec(built);
    return a && b ? edited.split(a[0]).join(b[0]) : edited;
  }
  /**
   * The list. x: { inbox, est: {rows, held}, reviews: [lead], leadById, words: {leadId: {text}}, check(lead, kind), EF, from, G, now }
   * → { ready: [item], held: [item] }; item: { id, src, kind, leadId, name, to, channel, words, subject, why, hold }
   */
  function buildItems(x) {
    var out = [], used = {};
    var add = function (it, lead, answer) {
      var c = answer ? { ok: true } : x.check(lead, it.kind);
      it.hold = c && c.ok === false ? c : null;
      it.name = nameOf(lead); it.leadId = lead.id;
      it.to = String((it.channel === 'email' ? lead.email : lead.phone) || lead.phone || lead.email || '');
      used[it.kind + ':' + lead.id] = true;
      out.push(it);
    };
    (x.inbox || []).forEach(function (d) {
      var k = inboxKind(d, x.G), lead = d && x.leadById[d.leadId];
      if (!k || !lead) return;
      if (k.kind === 'doc') {
        // The customer wording that exists for "you had a look" is the estimate one: any other paper starts blank.
        var est = /opened "[^"]*(estimate|proposal|quote)[^"]*"/i.test(String(d.text || ''));
        add({ id: 'doc:' + d.id, src: 'doc', itemId: d.id, kind: 'doc', channel: 'text', why: String(d.text || d.title || ''),
          words: est ? x.EF.followupMessage({ firstName: String(lead.firstName || '').trim().split(/\s+/)[0], from: x.from, bucket: 'd2', opened: true }) : '' }, lead);
        return;
      }
      add({ id: 'inbox:' + d.id, src: 'inbox', itemId: d.id, kind: k.kind, channel: d.kind === 'draft_email' ? 'email' : 'text',
        words: String(d.text || ''), subject: String(d.title || ''), why: String(d.reason || 'Drafted by ' + (d.bot || 'your bot team')) }, lead, k.answer);
    });
    ((x.est && x.est.rows) || []).concat((x.est && x.est.held) || []).forEach(function (r) {
      var lead = x.leadById[r.leadId];
      if (!lead || used['estimate:' + r.leadId] || used['doc:' + r.leadId]) return;
      add({ id: 'est:' + r.leadId, src: 'est', kind: 'estimate', channel: lead.phone ? 'text' : 'email', words: r.message,
        why: 'Estimate sent ' + r.daysOut + ' days ago. ' + r.openedLabel + '.' }, lead);
    });
    (x.reviews || []).forEach(function (lead) {
      var w = x.words[lead.id];
      if (!w || used['review:' + lead.id]) return;
      add({ id: 'rev:' + lead.id, src: 'review', kind: 'review', channel: lead.phone ? 'text' : 'email', words: w.text, subject: w.subject || '',
        why: 'Paid in full, not asked for a review yet.' }, lead);
    });
    return { ready: out.filter(function (i) { return !i.hold; }), held: out.filter(function (i) { return i.hold; }) };
  }

  var pure = { FLAG: FLAG, inboxKind: inboxKind, finalWords: finalWords, buildItems: buildItems };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── browser ──────────────────────────────────────────────────────────
  var w = root, doc = root.document;
  if (w.NBDFollowUpApprove) return;
  var st = fresh(null);
  function fresh(repaint) { return { active: !!repaint, repaint: repaint, loading: false, inbox: [], checks: {}, words: {}, ui: {}, msg: '' }; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function role() { return String((w._userClaims || {}).role || '').toLowerCase(); }
  function guard() { var g = w.NBDFollowUpGuard; return g && g.on() ? g : null; }
  function EF() { return w.NBDEstimateFollowups || null; }
  function available() { return !!guard() && !!EF() && !!w.NBDFollowUpGuardLogic && role() !== 'viewer' && role() !== 'member'; }
  function canSet() { var c = w._userClaims || {}, u = w._user && w._user.uid; return role() === 'admin' || role() === 'company_admin' || !c.companyId || c.companyId === u; }
  function myLeads() {
    var all = Array.isArray(w._leads) ? w._leads : [], u = w._user && w._user.uid;
    return role() === 'sales_rep' ? all.filter(function (l) { return l && l.userId === u; }) : all;
  }
  function repaint() { if (st.repaint) st.repaint(); }
  function ui(id) { return st.ui[id] || (st.ui[id] = {}); }
  function reviewsDue() {
    var g = guard(), D = w.NBDReviewDeck, now = Date.now();
    var list = D && typeof D.candidates === 'function' ? D.candidates(myLeads()) : [];
    return list.filter(function (l) { return (l.phone || l.email) && now - g.skippedAt(l, 'review') > SKIP_REVIEW_MS; }).slice(0, REVIEW_CAP);
  }
  function items() {
    var by = {}, last = EF().current ? EF().current() : null, g = guard();
    myLeads().forEach(function (l) { if (l && l.id && l.deleted !== true) by[l.id] = l; });
    return buildItems({ inbox: st.inbox, est: last, reviews: reviewsDue(), leadById: by, words: st.words, check: g.check, EF: EF(),
      from: EF().currentFrom ? EF().currentFrom() : '', G: w.NBDFollowUpGuardLogic });
  }
  function find(id) { var d = items(); return d.ready.concat(d.held).filter(function (i) { return i.id === id; })[0] || null; }

  // ── reads ──
  async function load() {
    st.loading = true; repaint();
    var me = st, key = guard().companyKey();
    guard().load();
    try {
      var snap = await w.getDocs(w.query(w.collection(w.db, 'agent_inbox'), w.where('companyId', '==', key), w.where('status', '==', 'pending')));
      me.inbox = snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
    } catch (e) { me.inbox = []; }   // a rep may not read the inbox: their own estimates and reviews still list
    try { if (w.NBDRevenue && w.NBDRevenue.loadInvoices) await w.NBDRevenue.loadInvoices(); } catch (e) { /* no invoices = no review asks listed */ }
    var RE = w.ReviewEngine;
    if (RE && RE.sendReviewSMS) await Promise.all(reviewsDue().map(async function (l) {
      try { me.words[l.id] = await (l.phone ? RE.sendReviewSMS(l.id, { preview: true }) : RE.sendReviewEmail(l.id, { preview: true })); } catch (e) { /* not listed without its words */ }
    }));
    me.loading = false;
    if (me !== st) return;
    repaint();
    var ids = me.inbox.filter(function (d) { return d.kind === 'draft_text' || d.kind === 'draft_email'; }).map(function (d) { return d.id; });
    if (!ids.length) return;
    try { me.checks = ((await EF().callable('agentDraftAction', { action: 'check', ids: ids })) || {}).results || {}; }
    catch (e) { ids.forEach(function (id) { me.checks[id] = { ok: false, reason: 'Could not check the Do Not Text and unsubscribe lists. Close this and open it again.' }; }); }
    if (me === st) repaint();
  }

  // ── actions ──
  function wordsOf(it) { var u = ui(it.id); return typeof u.text === 'string' ? u.text : it.words; }
  async function closeItem(itemId, patch) {
    await w.updateDoc(w.doc(w.db, 'agent_inbox', itemId), Object.assign({ decidedAt: w.serverTimestamp(), decidedBy: w._user.uid }, patch));
    st.inbox = st.inbox.filter(function (d) { return d.id !== itemId; });
  }
  async function sendInbox(it, text) {
    var chk = st.checks[it.itemId], I = w.NBDAgentInbox, u = ui(it.id);
    if (!chk || !chk.ok || !I) return 'Not sent: ' + ((chk && chk.reason) || 'still checking the Do Not Text and unsubscribe lists.');
    if (chk.quinn && !u.confirmed) {
      if (!(await (w.nbdConfirm || function (m) { return Promise.resolve(w.confirm(m)); })(chk.quinn + '. Send?'))) return '';
      u.confirmed = true;
    }
    if (it.channel === 'email' && !u.mailOpened) {
      u.mailOpened = true;
      w.location.assign(I.mailtoHref(chk.to, it.subject, text));
      return 'Your mail app has it. Tap Mark sent once it has gone.';
    }
    await EF().callable('agentDraftAction', { action: 'sent', id: it.itemId, body: text, subject: it.subject, confirmUnverified: !!chk.quinn });
    st.inbox = st.inbox.filter(function (d) { return d.id !== it.itemId; });
    if (/^pxd_(est_follow_|pt_)/.test(it.itemId)) await EF().stampNudge(it.leadId, 'followup_' + it.channel);
    else guard().noteSent(it.leadId, it.kind);
    if (it.channel === 'text') w.location.assign(I.smsHref(chk.to, text, I.isIOS(w.navigator.userAgent, w.navigator.maxTouchPoints)));
    return 'Logged on their card.' + (it.channel === 'text' ? ' Your Messages app has the text: tap send there.' : '');
  }
  async function sendShare(it, text) {
    var lead = myLeads().filter(function (l) { return l && l.id === it.leadId; })[0] || {}, u = ui(it.id);
    var r = await EF().shareFor(it.leadId, text, Object.assign({ phone: lead.phone, email: lead.email }, u.tapAgain ? { noRetry: true } : {}));
    u.tapAgain = !!(r && r.needsTap);
    if (u.tapAgain) return 'Tap Send once more to open your share sheet.';
    if (!r || !r.shared) return 'Not sent. Nothing was marked.';
    if (it.src === 'doc') { try { await closeItem(it.itemId, { status: 'approved', result: 'sent' }); } catch (e) { /* the reminder stays in the inbox */ } }
    return 'Sent from your phone.';
  }
  async function sendReview(it, text) {
    if (it.channel === 'text' && !/\bSTOP\b/.test(text)) return 'Not sent: keep the line that says Reply STOP to opt out.';
    var RE = w.ReviewEngine, o = { text: function (built) { return finalWords(it.words, text, built); } };
    var sent = await (it.channel === 'text' ? RE.sendReviewSMS(it.leadId, o) : RE.sendReviewEmail(it.leadId, o));
    if (sent) guard().noteSent(it.leadId, 'review');
    return sent ? 'Review ask sent.' : 'Not sent.';
  }
  async function act(a, id) {
    var it = find(id), u = ui(id), me = st;
    if (!it || u.busy) return;
    if (a === 'edit') { u.editing = !u.editing; if (typeof u.text !== 'string') u.text = it.words; repaint(); return; }
    if (a === 'anyway') { if (it.hold && it.hold.code !== 'dnc') u.anyway = true; repaint(); return; }
    var text = String(wordsOf(it) || '').trim();
    if (a === 'send' && (!text || (it.hold && (!u.anyway || it.hold.code === 'dnc')))) return;
    if (a === 'send' && w.NBDRole && typeof w.NBDRole.guard === 'function' && !w.NBDRole.guard()) return;
    u.busy = true; st.msg = '';
    if (a !== 'send') repaint();    // a repaint before the share sheet would spend the tap
    try {
      if (a === 'send') st.msg = await (it.src === 'inbox' ? sendInbox : it.src === 'review' ? sendReview : sendShare)(it, text);
      else if (it.itemId) { await closeItem(it.itemId, { status: 'dismissed', result: null }); st.msg = 'Skipped. Nothing was sent.'; }
      else st.msg = (await guard().skip(myLeads().filter(function (l) { return l && l.id === it.leadId; })[0], it.kind)) ? 'Skipped. Nothing was sent.' : 'Could not save that. Try again.';
      if (a === 'skip' && EF().render) EF().render();
    } catch (e) { st.msg = (a === 'send' ? 'Not sent: ' : 'Could not save: ') + ((e && e.message) || 'unknown error'); }
    u.busy = false;
    if (me === st) repaint();
  }
  async function saveMax(v) {
    var n = Number(v), G = w.NBDFollowUpGuardLogic, patch = {};
    if (!canSet() || !(n >= G.MIN_MAX && n <= G.MAX_MAX)) return;
    patch[G.SETTING] = n;
    try {
      await w.setDoc(w.doc(w.db, 'companyProfile', guard().companyKey()), patch, { merge: true });
      w._companyProfile = Object.assign({}, w._companyProfile, patch);
      st.msg = 'Saved: at most ' + n + (n === 1 ? ' follow-up' : ' follow-ups') + ' per customer in 7 days.';
      if (EF().render) EF().render();
    } catch (e) { st.msg = 'Could not save that. Nothing changed.'; }
    repaint();
  }

  // ── rendering ──
  function btn(a, id, label, cls, off) { return '<button type="button" class="fub-btn' + (cls || '') + '" data-fua-act="' + a + '" data-fua-id="' + esc(id) + '"' + (off ? ' disabled' : '') + '>' + label + '</button>'; }
  function rowHtml(it) {
    var u = ui(it.id), show = !it.hold || u.anyway, chk = it.src === 'inbox' ? st.checks[it.itemId] : { ok: true };
    var h = '<li class="fub-row" data-fua-row="' + esc(it.id) + '"><div class="fub-top"><a class="fub-name" href="/pro/customer.html?id=' + encodeURIComponent(it.leadId) + '">' + esc(it.name) + '</a>'
      + '<span class="fub-chip">' + esc(w.NBDFollowUpGuardLogic.KIND_LABEL[it.kind]) + '</span></div>';
    if (it.hold) h += '<div class="opp-flag">' + esc(it.hold.why) + '</div>';
    if (!show) return h + '<div class="fub-acts">' + (it.hold.code === 'dnc' ? '' : btn('anyway', it.id, 'Write anyway')) + btn('skip', it.id, 'Skip', '', u.busy) + '</div></li>';
    h += '<div class="fub-meta"><span>' + (it.channel === 'email' ? 'Email' : 'Text') + ' to ' + esc((chk && chk.to) || it.to || 'no number on file') + '</span></div>'
      + '<div class="fub-note">' + esc(it.why) + '</div>';
    if (it.subject) h += '<div class="opp-label">' + esc(it.subject) + '</div>';
    if (u.editing || !it.words) h += '<label class="fub-sr" for="fuaT_' + esc(it.id) + '">Message to ' + esc(it.name) + '</label><textarea id="fuaT_' + esc(it.id) + '" class="fub-in opp-ta" maxlength="1600" data-fua-text="' + esc(it.id) + '">' + esc(wordsOf(it)) + '</textarea>';
    else h += '<p class="opp-text">' + esc(wordsOf(it)) + '</p>';
    if (chk && chk.ok === false) h += '<div class="opp-flag">' + esc(chk.reason || 'This customer cannot be written to right now.') + '</div>';
    if (chk && chk.quinn) h += '<div class="opp-flag">' + esc(chk.quinn) + '</div>';
    return h + '<div class="fub-acts">' + btn('send', it.id, it.src === 'inbox' && it.channel === 'email' ? (u.mailOpened ? 'Mark sent' : 'Open in Mail') : 'Send', ' fub-go', u.busy || !chk || chk.ok !== true)
      + btn('edit', it.id, u.editing ? 'Done editing' : 'Edit', '', !it.words) + btn('skip', it.id, 'Skip', '', u.busy) + '</div></li>';
  }
  /** The section, or '' when the flag is off. */
  function html() {
    if (!available() || !st.active) return '';
    var d = items(), g = guard(), G = w.NBDFollowUpGuardLogic, max = g.max(), opts = '', gone = g.missing();
    var h = '<section class="fub-group opp-section" data-fua="1"><h3 class="fub-gh">Ready for your OK <span class="fub-gv">' + d.ready.length + '</span></h3>'
      + '<p class="fub-sub">Every follow-up waiting on you, with the words. Nothing sends until you tap Send on that one.</p>';
    if (st.msg) h += '<div class="fub-result" role="status">' + esc(st.msg) + '</div>';
    if (st.loading) h += '<p class="fub-hint" role="status">Reading the waiting drafts…</p>';
    if (d.ready.length) h += '<ul class="fub-list">' + d.ready.map(rowHtml).join('') + '</ul>';
    else if (!st.loading) h += '<p class="fub-empty">No follow-up is waiting on you.</p>';
    if (d.held.length) h += '<h4 class="opp-sub">On hold (' + d.held.length + ')</h4><ul class="fub-list">' + d.held.map(rowHtml).join('') + '</ul>';
    if (canSet()) {
      for (var i = G.MIN_MAX; i <= G.MAX_MAX; i++) opts += '<option value="' + i + '"' + (i === max ? ' selected' : '') + '>' + i + '</option>';
      h += '<p class="fub-hint"><label>Most follow-ups per customer in 7 days, all kinds together: <select data-fua-max="1">' + opts + '</select></label></p>';
    }
    if (gone.length) h += '<p class="fub-foot" role="status">Could not check just now: ' + esc(gone.join(', ')) + '. Someone who answered there may still be listed.</p>';
    return h + '<p class="fub-foot">Answers by text, call and the portal are seen here. An email answer is not.</p></section>';
  }

  doc.addEventListener('click', function (ev) {
    var t = ev.target && ev.target.closest && ev.target.closest('[data-fua-act]');
    if (!t || !st.active || !available()) return;
    ev.preventDefault();
    act(t.getAttribute('data-fua-act'), t.getAttribute('data-fua-id'));
  });
  doc.addEventListener('input', function (ev) {
    var t = ev.target, id = t && t.getAttribute && t.getAttribute('data-fua-text');
    if (id && st.active) ui(id).text = String(t.value);   // kept so a repaint never loses what was typed
  });
  doc.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t && t.getAttribute && t.getAttribute('data-fua-max') && st.active && available()) saveMax(t.value);
  });

  function open(repaintFn) { st = fresh(repaintFn); if (!available()) return Promise.resolve(false); return load().then(function () { return true; }); }
  function close() { st = fresh(null); }
  w.NBDFollowUpApprove = { open: open, close: close, html: html, available: available, act: act };
})(typeof window !== 'undefined' ? window : null);
