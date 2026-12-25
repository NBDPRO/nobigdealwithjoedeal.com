/**
 * call-words-panel.js — the "Customer words" panel in the Call Center (game plan row 40, 2026-12-17).
 *
 * Owner / admin only, dark behind the client flag callCustomerWords (call-center-view.js checks both
 * and fetches this file and call-words-logic.js on the first tap, never at boot). It draws into
 * #ccWordsMount from the calls the view already loaded: no read of its own, no AI, no writes.
 *
 *   NBDCallWordsPanel.html({ calls, leads, ownerLabels, capped, nowMs }) → markup (escaped)
 *
 * Period chips (7 / 30 / 90 days / All loaded) and "Copy as text" are handled here by a delegated
 * click listener (no inline handlers, CSP-safe) and redraw only the mount. Copy puts the redacted
 * plain-text list on the clipboard; with no clipboard it shows the text in a read-only box.
 * Styles reuse css/phone-calls.css (pc-card, pc-meta, cc-fchip, pc-transcript); no new CSS.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.NBDCallWordsPanel) return;
  var doc = window.document;

  var PERIODS = [[7, 'Last 7 days'], [30, '30 days'], [90, '90 days'], [0, 'All loaded']];
  var st = { period: 30, ctx: null, copyMsg: '', showText: false, cache: null };

  function W() { return window.NBDCallWords || null; }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // Customer names on the loaded calls (their lead's first / last name, the contact name) are redacted too.
  function namesFor(calls, leads) {
    var byId = {};
    (leads || []).forEach(function (l) { if (l && l.id) byId[l.id] = l; });
    var out = [];
    (calls || []).forEach(function (c) {
      if (!c) return;
      var l = c.leadId ? byId[c.leadId] : null;
      if (l) out.push(l.firstName, l.lastName);
      String(c.contactName || '').split(/\s+/).forEach(function (w) { out.push(w); });
    });
    return out.filter(Boolean);
  }
  function result(ctx) {
    var L = W();
    if (!L) return null;
    var c = st.cache;
    if (c && c.calls === ctx.calls && c.period === st.period && c.leads === ctx.leads) return c.r;
    var r = L.analyze(ctx.calls || [], { days: st.period, nowMs: ctx.nowMs || Date.now(), names: namesFor(ctx.calls, ctx.leads), ownerLabels: ctx.ownerLabels || [] });
    st.cache = { calls: ctx.calls, period: st.period, leads: ctx.leads, r: r };
    return r;
  }
  function textOf(ctx) {
    var L = W();
    return L ? L.exportText(result(ctx), { days: st.period, capped: !!ctx.capped }) : '';
  }

  function chips() {
    return '<div class="cc-fbar" role="group" aria-label="Period">' + PERIODS.map(function (p) {
      var on = st.period === p[0];
      return '<button type="button" class="cc-tab cc-fchip' + (on ? ' is-on' : '') + '" aria-pressed="' + on + '" data-ccw="period" data-arg="' + p[0] + '">' + esc(p[1]) + '</button>';
    }).join('') + '</div>';
  }
  function themeBlock(t) {
    var head = '<summary><strong>' + esc(t.label) + '</strong> · ' + esc(plural(t.mentions, 'mention', 'mentions')) + ' in ' + esc(plural(t.calls, 'call', 'calls')) + '</summary>';
    var terms = '<p class="pc-meta">' + esc(t.terms.map(function (x) { return x.term + ' ' + x.count; }).join(', ')) + '</p>';
    var snips = t.snippets.length ? '<ul class="cc-tag-list">' + t.snippets.map(function (s) { return '<li>\u201c' + esc(s.text) + '\u201d</li>'; }).join('') + '</ul>' : '';
    return '<details class="pc-transcript">' + head + '<div class="pc-transcript-body">' + terms + snips + '</div></details>';
  }
  function list(label, items) {
    return '<p class="pc-meta"><strong>' + esc(label) + ':</strong> ' + (items.length ? esc(items.map(function (x) { return x.term + ' ' + x.count; }).join(' · ')) : 'none repeated yet') + '</p>';
  }

  function html(ctx) {
    st.ctx = ctx || {};
    var r = result(st.ctx);
    var top = '<section class="panel pc-card cc-words" aria-label="Customer words"><div class="pc-head"><strong>Customer words</strong></div>' +
      '<p class="pc-meta">Counted on this device from the transcripts already loaded. No AI, nothing saved or sent. Phone numbers, emails, street addresses and customer names are taken out.</p>' + chips();
    if (!r) return top + '<div class="cc-empty">Customer words could not load. Close and open it again.</div></section>';
    var sum;
    if (!r.calls) sum = '<div class="cc-empty">No transcribed calls in this period' + (st.period ? '. Try a longer one.' : '.') + '</div>';
    else {
      sum = '<p class="pc-meta">' + esc(plural(r.calls, 'call', 'calls')) + ' · ' + r.separated + ' caller side only' +
        (r.mixed ? ' · ' + esc(r.mixed === 1 ? '1 call mixes both sides' : r.mixed + ' calls mix both sides') + ' (the transcript does not say who spoke)' : '') +
        (st.ctx.capped ? ' · older calls were not loaded' : '') + '</p>';
      var heard = r.themes.filter(function (t) { return t.mentions; });
      var quiet = r.themes.filter(function (t) { return !t.mentions; });
      sum += heard.map(themeBlock).join('') +
        (quiet.length ? '<p class="pc-meta">Not heard: ' + esc(quiet.map(function (t) { return t.label; }).join(', ')) + '</p>' : '') +
        list('Most common words', r.words) + list('Most common phrases', r.phrases);
    }
    var copy = '<div class="pc-actions"><button type="button" class="btn btn-ghost" data-ccw="copy">Copy as text</button> <span class="pc-meta" role="status">' + esc(st.copyMsg) + '</span></div>' +
      (st.showText ? '<textarea class="cc-search" readonly rows="10" aria-label="Customer words as text">' + esc(textOf(st.ctx)) + '</textarea>' : '');
    return top + sum + copy + '</section>';
  }

  function redraw() {
    var m = doc && doc.getElementById ? doc.getElementById('ccWordsMount') : null;
    if (m && st.ctx) m.innerHTML = html(st.ctx);
  }
  function copy() {
    var text = textOf(st.ctx || {});
    var nav = window.navigator;
    var clip = nav && nav.clipboard && typeof nav.clipboard.writeText === 'function' ? nav.clipboard : null;
    var byHand = function () { st.showText = true; st.copyMsg = 'Select the text below and copy it.'; redraw(); };
    if (!clip) { byHand(); return; }
    Promise.resolve(clip.writeText(text)).then(function () { st.copyMsg = 'Copied. Paste it into a doc.'; st.showText = false; redraw(); }, byHand);
  }

  if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-ccw]') : null;
    if (!b || !b.closest('#ccWordsMount')) return;
    var a = b.getAttribute('data-ccw');
    if (a === 'period') {
      var d = Number(b.getAttribute('data-arg'));
      if (PERIODS.some(function (p) { return p[0] === d; })) { st.period = d; st.copyMsg = ''; st.showText = false; redraw(); }
    } else if (a === 'copy') copy();
  });

  window.NBDCallWordsPanel = { html: html, PERIODS: PERIODS, _state: st };
})();
