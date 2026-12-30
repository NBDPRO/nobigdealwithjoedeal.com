/* ══════════════════════════════════════════════════════════════════════
   send-confirm.js — "Review before it sends" sheet (2026-12-11).

   The Smart follow-up card's SMS and Email buttons used to send the AI's
   draft the moment they were tapped (Jo's live test, 2026-12-10). Now a rep
   sees who it goes to and the exact words, can edit them, and nothing leaves
   until they tap Send.

   NBDSendConfirm.ask({ channel: 'sms'|'email', name, to, draft, subject,
                        from, portalLink, quotes })
     -> Promise<{ draft, subject, addPortalLink } | { openQuote: id }
                | { newQuote: true } | null>
   J-021 bug 14 (2026-12-14), all optional: `from` (email; a string, or a
   Promise of { from, replyTo } | null) shows who it goes out from;
   `portalLink` adds a ticked "add the portal link" box; `quotes` (email;
   [{ id, label }], newest first) offers the newest Quick Quote, whose own send
   screen attaches the PDF and can add a card payment link (or, with an empty
   list, "Make a Quick Quote"). Those two answers send nothing.
   null = cancelled (backdrop, Esc, Cancel) or nothing to send. The caller
   sends only on a non-null answer, and treats a load failure of THIS file
   the same way, so the guard fails closed.

   Lazy-loaded (ScriptLoader.load from customer-smart-followup-panel.js), so
   it costs the customer page no boot bytes. CSP-safe: no inline style or
   handler; the look is .scm-* in css/customer-header.css.
   ══════════════════════════════════════════════════════════════════════ */
(function (root) {
  'use strict';
  if (!root || root.NBDSendConfirm) return;

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  var open = null; // one sheet at a time

  function ask(o) {
    o = o || {};
    var doc = root.document;
    var isEmail = o.channel === 'email';
    var draft = String(o.draft == null ? '' : o.draft);
    var to = String(o.to || '').trim();
    if (!doc || !to) return Promise.resolve(null);
    var sendWord = isEmail ? 'Send email' : 'Send text';
    var quotes = isEmail && Array.isArray(o.quotes) ? o.quotes : null;
    var q = quotes && quotes[0] && quotes[0].id ? quotes[0] : null;
    if (open) open(null);

    return new Promise(function (resolve) {
      var bg = doc.createElement('div');
      bg.className = 'modal-bg';
      bg.id = 'sendConfirmModal';
      bg.innerHTML =
        '<div class="modal scm" role="dialog" aria-modal="true" aria-labelledby="scmTitle">' +
          '<div class="scm-title" id="scmTitle">' + (isEmail ? 'Review this email' : 'Review this text') + '</div>' +
          '<div class="scm-to">To: <b>' + esc(o.name || 'Customer') + '</b> · ' + esc(to) + '</div>' +
          (isEmail
            ? '<div class="scm-to">From: <b id="scmFrom">checking…</b><span id="scmReply"></span></div>' +
              '<div class="scm-note">If the CRM cannot send it, your mail app opens instead and it goes from your own email address.</div>'
            : '') +
          (quotes
            ? '<div class="scm-note">Sending a price? The quote email attaches the PDF and can add a card payment link.</div>' +
              '<div class="scm-btns">' + (q
                ? '<button type="button" class="btn" data-scm="quote" data-qid="' + esc(q.id) + '">Open quote: ' + esc(q.label || 'Quick Quote') + '</button>'
                : '<button type="button" class="btn" data-scm="newquote">Make a Quick Quote</button>') + '</div>'
            : '') +
          (isEmail
            ? '<label class="ui-label" for="scmSubject">Subject</label>' +
              '<input class="ui-field" id="scmSubject" type="text" maxlength="200" value="' + esc(o.subject || '') + '">'
            : '') +
          '<label class="ui-label" for="scmBody">Message</label>' +
          '<textarea class="ui-field scm-body" id="scmBody" rows="7"></textarea>' +
          (o.portalLink
            ? '<label class="scm-note"><input type="checkbox" id="scmPortal"> Add their project portal link at the end (the link is made when you tap ' + sendWord + ')</label>'
            : '') +
          '<div class="scm-note">The AI wrote this draft. Nothing is sent until you tap ' + sendWord + '.</div>' +
          '<div class="scm-btns">' +
            '<button type="button" class="btn" data-scm="cancel">Cancel</button>' +
            '<button type="button" class="btn btn-orange" data-scm="send">' + sendWord + '</button>' +
          '</div>' +
        '</div>';
      var ta = bg.querySelector('#scmBody');
      ta.value = draft; // textContent-safe: set as a value, never parsed as HTML
      var sendBtn = bg.querySelector('[data-scm="send"]');
      var portalBox = bg.querySelector('#scmPortal');
      if (portalBox) portalBox.checked = true;
      // Who it goes out from: the server's answer, shown as text (never parsed).
      var fromEl = bg.querySelector('#scmFrom');
      if (fromEl) {
        var showFrom = function (v) {
          var f = v && typeof v === 'object' ? v.from : v;
          var r = v && typeof v === 'object' ? v.replyTo : '';
          fromEl.textContent = f ? String(f) : 'could not check the sending address just now';
          var rEl = bg.querySelector('#scmReply');
          if (rEl) rEl.textContent = r ? ' · Replies go to ' + String(r) : '';
        };
        if (o.from && typeof o.from.then === 'function') o.from.then(showFrom, function () { showFrom(null); });
        else showFrom(o.from || null);
      }

      var done = false;
      function finish(answer) {
        if (done) return;
        done = true;
        open = null;
        doc.removeEventListener('keydown', onKey, true);
        if (root.nbdModal && root.nbdModal.close) { try { root.nbdModal.close('sendConfirmModal'); } catch (e) {} }
        bg.classList.remove('open');
        setTimeout(function () { if (bg.parentNode) bg.parentNode.removeChild(bg); }, 0);
        resolve(answer);
      }
      function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); finish(null); } }
      function sync() { sendBtn.disabled = !ta.value.trim(); }

      bg.addEventListener('click', function (ev) {
        if (ev.target === bg) return finish(null);
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-scm]') : null;
        if (!b) return;
        if (b.getAttribute('data-scm') === 'cancel') return finish(null);
        if (b.getAttribute('data-scm') === 'quote') return finish({ openQuote: b.getAttribute('data-qid') });
        if (b.getAttribute('data-scm') === 'newquote') return finish({ newQuote: true });
        var text = ta.value.trim();
        if (!text) return;
        var sub = bg.querySelector('#scmSubject');
        // A blank such as "[Your Company]" still in it: say so, select it, stay open
        // (nbd-comms.js refuses it too, but by then this sheet and the edits are gone).
        var C = root.NBDComms;
        if (C && typeof C.unfinished === 'function' && C.unfinished((sub ? sub.value + '\n' : '') + text)) return;
        finish({ draft: text, subject: sub ? sub.value.trim() : undefined, addPortalLink: !!(portalBox && portalBox.checked) });
      });
      ta.addEventListener('input', sync);
      doc.addEventListener('keydown', onKey, true);
      open = finish;

      doc.body.appendChild(bg);
      sync();
      if (root.nbdModal && root.nbdModal.open) { try { root.nbdModal.open('sendConfirmModal'); } catch (e) { bg.classList.add('open'); } }
      else bg.classList.add('open');
      try { ta.focus({ preventScroll: true }); } catch (e) {}
    });
  }

  root.NBDSendConfirm = { ask: ask };
})(typeof window !== 'undefined' ? window : null);
