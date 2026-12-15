/* ══════════════════════════════════════════════════════════════════════
   send-confirm.js — "Review before it sends" sheet (2026-12-11).

   The Smart follow-up card's SMS and Email buttons used to send the AI's
   draft the moment they were tapped (Jo's live test, 2026-12-10). Now a rep
   sees who it goes to and the exact words, can edit them, and nothing leaves
   until they tap Send.

   NBDSendConfirm.ask({ channel: 'sms'|'email', name, to, draft, subject, note })
   (note: the line under the message; default says the AI wrote the draft.)
     -> Promise<{ draft, subject } | null>
   null = cancelled (backdrop, Esc, Cancel) or nothing to send. The caller
   sends only on a non-null answer, and treats a load failure of THIS file
   the same way, so the guard fails closed.

   Lazy-loaded (ScriptLoader.load from customer-smart-followup-panel.js and
   portal-link-helpers.js), so it costs no boot bytes. CSP-safe: no inline
   style or handler; the look is .scm-* in css/send-confirm.css, linked once
   here so the dashboard (which has no customer-header.css) gets it too.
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

  function linkCss(doc) {
    if (!doc.head || doc.getElementById('sendConfirmCss')) return;
    var l = doc.createElement('link');
    l.id = 'sendConfirmCss';
    l.rel = 'stylesheet';
    l.href = '/pro/css/send-confirm.css?v=1';
    doc.head.appendChild(l);
  }

  function ask(o) {
    o = o || {};
    var doc = root.document;
    var isEmail = o.channel === 'email';
    var draft = String(o.draft == null ? '' : o.draft);
    var to = String(o.to || '').trim();
    if (!doc || !to) return Promise.resolve(null);
    if (open) open(null);
    try { linkCss(doc); } catch (e) {}

    return new Promise(function (resolve) {
      var bg = doc.createElement('div');
      bg.className = 'modal-bg';
      bg.id = 'sendConfirmModal';
      bg.innerHTML =
        '<div class="modal scm" role="dialog" aria-modal="true" aria-labelledby="scmTitle">' +
          '<div class="scm-title" id="scmTitle">' + (isEmail ? 'Review this email' : 'Review this text') + '</div>' +
          '<div class="scm-to">To: <b>' + esc(o.name || 'Customer') + '</b> · ' + esc(to) + '</div>' +
          (isEmail
            ? '<label class="ui-label" for="scmSubject">Subject</label>' +
              '<input class="ui-field" id="scmSubject" type="text" maxlength="200" value="' + esc(o.subject || '') + '">'
            : '') +
          '<label class="ui-label" for="scmBody">Message</label>' +
          '<textarea class="ui-field scm-body" id="scmBody" rows="7"></textarea>' +
          '<div class="scm-note">' + (o.note ? esc(o.note) : 'The AI wrote this draft. Nothing is sent until you tap ' + (isEmail ? 'Send email' : 'Send text') + '.') + '</div>' +
          '<div class="scm-btns">' +
            '<button type="button" class="btn" data-scm="cancel">Cancel</button>' +
            '<button type="button" class="btn btn-orange" data-scm="send">' + (isEmail ? 'Send email' : 'Send text') + '</button>' +
          '</div>' +
        '</div>';
      var ta = bg.querySelector('#scmBody');
      ta.value = draft; // textContent-safe: set as a value, never parsed as HTML
      var sendBtn = bg.querySelector('[data-scm="send"]');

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
        var text = ta.value.trim();
        if (!text) return;
        var sub = bg.querySelector('#scmSubject');
        finish({ draft: text, subject: sub ? sub.value.trim() : undefined });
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
