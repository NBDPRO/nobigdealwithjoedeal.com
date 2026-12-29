/**
 * review-replies.js: two sections on the Reputation screen (flag reviewReplies, off unless it is
 * switched on; the screen itself needs reputationLoop; 2026-12-29).
 *
 *   Google reviews   the reviews the site already stores (functions/google-reviews.js serves them at
 *                    /api/google-reviews), each with "Draft a reply". The draft comes from claudeProxy
 *                    with its gate and daily budget: the server owns the prompt (functions/ai-prompts.js
 *                    'review-reply') and fences the review as untrusted text. It lands in a box to edit
 *                    and copy. Nothing here posts a reply or sends anything.
 *   Asked and received, by month   counts only, from the stamps already on the leads. It never decides
 *                    who is asked and changes nothing about how or when an ask goes out.
 *
 * A draft is checked before it is shown (replyProblem): money, a claim, a promise or an offer, a link
 * or a number in it means it is not shown at all.
 *
 * Loaded by dark-features.js only with the flag on; reputation.js draws it. The top half is pure:
 * tests/review-replies-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'reviewReplies';
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LIST_MAX = 20;

  // What must never be in a public reply, whatever the model wrote.
  var BLOCKED = [
    [/[$€£]|\d|\b(dollars?|bucks|price[ds]?|cost|paid|deposit|invoice)\b/i, 'a number or money'],
    [/\b(insurance|insurer|claims?|adjuster|deductible|coverage|carrier|supplement|settlement)\b/i, 'insurance or claim wording'],
    [/\b(guarantee[ds]?|warrant(y|ies)|promise[ds]?|refund(ed)?|reimburse[ds]?|discount(ed|s)?|coupon|gift|rebate|for free|free of charge|no charge|special offer|we(['’]ll| will) (fix|repair|replace|redo|make it right|cover))\b/i, 'a promise or an offer'],
    [/https?:|www\.|\S+@\S+\.\S+|\.(com|net|org)\b/i, 'a link or an address'],
    [/\b(remove|delete|change|update|edit|revise) (your|the|this) (review|rating)\b/i, 'asking to change the review']
  ];
  /** Why a draft may not be shown, or ''. */
  function replyProblem(text) {
    var t = String(text || '').trim();
    if (!t) return 'no words';
    if (t.length > 900) return 'too many words';
    var hit = BLOCKED.filter(function (b) { return b[0].test(t); })[0];
    return hit ? hit[1] : '';
  }

  /** The reviews to list, newest first, from the /api/google-reviews body. Only what the page shows. */
  function reviewList(body) {
    return ((body && Array.isArray(body.reviews) && body.empty !== true) ? body.reviews : []).map(function (r) {
      var x = r || {};
      return { author: String(x.author || 'Google user').slice(0, 80), rating: Math.max(0, Math.min(5, Math.round(Number(x.rating) || 0))), text: String(x.text || '').slice(0, 4000), sec: Number(x.time) || 0 };
    }).sort(function (a, b) { return b.sec - a.sec; });
  }
  /** Every review is in the body: the full Business Profile copy, or as many as Google's own total. */
  function isComplete(body) {
    var n = reviewList(body).length;
    return n > 0 && (body.source === 'gbp' || n >= (Number(body.total) || Infinity));
  }

  function monthKey(ms) { var d = new Date(ms); return d.getFullYear() * 12 + d.getMonth(); }
  /**
   * Asks and reviews per month, newest month first.
   * o: { asks: [ms, 0 = no date], received: [ms, 0 = no date], nowMs, months }
   * -> { rows: [{ label, asked, received }], askedNoDate, receivedNoDate }
   */
  function byMonth(o) {
    var now = monthKey(o.nowMs), n = o.months || 6, rows = [];
    for (var i = 0; i < n; i++) { var k = now - i; rows.push({ k: k, label: MONTHS[k % 12] + ' ' + Math.floor(k / 12), asked: 0, received: 0 }); }
    function fill(list, f) {
      var none = 0;
      (list || []).forEach(function (ms) {
        if (!(ms > 0)) { none++; return; }
        var row = rows[now - monthKey(ms)];
        if (row) row[f]++;
      });
      return none;
    }
    return { askedNoDate: fill(o.asks, 'asked'), receivedNoDate: fill(o.received, 'received'), rows: rows };
  }

  /**
   * The two lists of times. leads: live leads; info(lead) and seen(id) are reputation.js's askInfo and
   * seenInfo; body: /api/google-reviews. Google's own dates count only when every review was read:
   * a handful is not a month's total, so then it is the reviews a person marked as received.
   */
  function gather(o) {
    var body = o.body, full = isComplete(body), asks = [], got = [];
    (o.leads || []).forEach(function (l) {
      if (!l || l.deleted === true) return;
      var a = o.info(l), s = o.seen(l.id);
      if (a.status === 'asked') asks.push(a.askedAtMs || 0);
      if (!full && o.isReceived(l, s)) got.push(o.toMs(l.reviewReceivedAt) || (s && s.seen ? s.updatedMs : 0) || 0);
    });
    if (full) got = reviewList(body).map(function (r) { return r.sec * 1000; });
    return { asks: asks, received: got, full: full };
  }

  var pure = { FLAG: FLAG, replyProblem: replyProblem, reviewList: reviewList, isComplete: isComplete, byMonth: byMonth, gather: gather };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document || root.NBDReviewReplies) return;

  var w = root, doc = root.document;
  var list = [];
  var ui = {};   // review key -> { busy, draft, msg }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function on() { return !!(w.NBDFlags && w.NBDFlags.enabled && w.NBDFlags.enabled(FLAG)); }
  function keyOf(r) { return r.sec + '|' + r.author; }

  function reviewHtml(r, i) {
    var s = ui[keyOf(r)] || {};
    var h = '<div class="rep-top"><span class="rep-name">' + esc(r.author) + '</span><span class="rep-chip">' + (r.rating ? r.rating + '★' : 'No stars') + (r.sec ? ' · ' + esc(new Date(r.sec * 1000).toLocaleDateString()) : '') + '</span></div>' +
      '<div class="rep-sub">' + (r.text ? esc(r.text) : 'Stars only, no words.') + '</div>';
    if (s.draft != null) {
      h += '<textarea class="rep-ta" rows="5" data-rr-text="' + i + '" aria-label="Reply to ' + esc(r.author) + '">' + esc(s.draft) + '</textarea>';
    }
    h += '<div class="rep-acts"><button type="button" class="rep-btn" data-rr-act="draft" data-rr-i="' + i + '"' + (s.busy ? ' disabled' : '') + '>' + (s.busy ? 'Writing…' : s.draft != null ? 'Draft again' : 'Draft a reply') + '</button>' +
      (s.draft != null ? '<button type="button" class="rep-btn rep-go" data-rr-act="copy" data-rr-i="' + i + '">Copy reply</button>' : '') + '</div>';
    return h + (s.msg ? '<p class="rep-sub" role="status">' + esc(s.msg) + '</p>' : '');
  }
  function repliesHtml(body) {
    list = reviewList(body).slice(0, LIST_MAX);
    if (!list.length) return '';
    var total = Math.floor(Number(body.total) || 0);
    return '<section class="rep-sec"><h3 class="rep-h">Google reviews</h3>' +
      '<p class="rep-sub">Showing ' + list.length + (total > list.length ? ' of ' + total : '') + '. AI writes a draft; read it, change it, then paste it on Google yourself. Nothing here posts. The CRM can\'t see which reviews already have a reply.</p>' +
      '<ul class="rep-list">' + list.map(function (r, i) { return '<li class="rep-row" data-rr="' + i + '">' + reviewHtml(r, i) + '</li>'; }).join('') + '</ul></section>';
  }
  function monthsHtml(o) {
    var g = gather(o), m = byMonth({ asks: g.asks, received: g.received, nowMs: Date.now(), months: 6 });
    var none = [];
    if (m.askedNoDate) none.push(m.askedNoDate + (m.askedNoDate === 1 ? ' ask has' : ' asks have') + ' no date and ' + (m.askedNoDate === 1 ? 'is' : 'are') + ' not in the table.');
    if (m.receivedNoDate) none.push(m.receivedNoDate + (m.receivedNoDate === 1 ? ' review has' : ' reviews have') + ' no date and ' + (m.receivedNoDate === 1 ? 'is' : 'are') + ' not in the table.');
    return '<section class="rep-sec"><h3 class="rep-h">Asked and received, by month</h3>' +
      '<table class="rep-tbl"><thead><tr><th scope="col">Month</th><th scope="col">Asked</th><th scope="col">' + (g.full ? 'Google reviews' : 'Marked received') + '</th></tr></thead><tbody>' +
      m.rows.map(function (r) { return '<tr><th scope="row">' + r.label + '</th><td>' + r.asked + '</td><td>' + r.received + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<p class="rep-sub">Asked: one per customer, on the day of the ask on file. An ask made in person counts only if someone recorded it. ' +
      (g.full ? 'Google reviews: by the day each was posted. ' : 'Google does not give the CRM every review, so this counts the ones someone marked received, by the day they were marked. ') +
      'Google does not say which ask led to a review, so the two columns can\'t be matched up.' + (none.length ? ' ' + none.join(' ') : '') + '</p></section>';
  }
  /** Both sections, or '' with the flag off. o: see gather(); o.google: this company owns the Google feed. */
  function html(o) {
    if (!on()) return '';
    return monthsHtml(Object.assign({}, o, { body: o.google ? o.body : null })) + (o.google ? repliesHtml(o.body) : '');
  }

  function paint(i) {
    var el = doc.querySelector('[data-rr="' + i + '"]');
    if (el && list[i]) el.innerHTML = reviewHtml(list[i], i);
  }
  async function draft(i) {
    var r = list[i];
    if (!r) return;
    var s = ui[keyOf(r)] = ui[keyOf(r)] || {};
    if (s.busy) return;
    s.busy = true; s.msg = ''; paint(i);
    try {
      if (typeof w.callClaude !== 'function') throw new Error('AI is not ready on this page. Reload and try again.');
      var res = await w.callClaude({
        promptId: 'review-reply', variables: { stars: r.rating || 'none', review: r.text || '(stars only, no words)', author: r.author.split(/\s+/)[0] },
        messages: [{ role: 'user', content: 'Write the reply.' }], max_tokens: 300, feature: 'review-reply'
      });
      var text = ((res && res.content) || []).map(function (c) { return (c && c.text) || ''; }).join('').trim().replace(/^"([\s\S]*)"$/, '$1');
      var bad = replyProblem(text);
      if (bad) s.msg = 'That draft was not shown: it had ' + bad + ', which a public reply should not have. Try again, or use a reply draft below.';
      else { s.draft = text; s.msg = 'Read it before you use it. It is not posted.'; }
    } catch (e) { s.msg = 'No draft: ' + ((e && e.message) || 'try again in a minute.'); }
    s.busy = false;
    paint(i);
  }
  async function copy(i) {
    var r = list[i], s = r && ui[keyOf(r)];
    if (!s || !s.draft) return;
    try { await w.navigator.clipboard.writeText(s.draft); s.msg = 'Copied. Paste it on Google yourself.'; }
    catch (e) { s.msg = 'Press and hold the reply to copy it.'; }
    paint(i);
  }
  doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-rr-act]') : null;
    if (!b || !on()) return;
    var i = Number(b.getAttribute('data-rr-i'));
    if (b.getAttribute('data-rr-act') === 'copy') copy(i); else draft(i);
  });
  doc.addEventListener('input', function (e) {
    var i = e.target && e.target.getAttribute ? e.target.getAttribute('data-rr-text') : null;
    if (i !== null && list[i] && ui[keyOf(list[i])]) ui[keyOf(list[i])].draft = String(e.target.value || '').slice(0, 2000);
  });

  w.NBDReviewReplies = Object.assign({ html: html }, pure);
})(typeof window !== 'undefined' ? window : null);
