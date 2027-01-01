/**
 * after-signing.js: the "What happens next" block on the screen right after a
 * signature. Shared by sign.html (sign-page.js) and esign.html (esign-sign.js),
 * 2026-12-22. The server says which steps are true for this job
 * (functions/after-signing.js); this file only holds their words, so an answer
 * without steps shows none. "See what you signed" brings back the document
 * already on the page; nothing is fetched. Styles: css/after-signing.css.
 *
 * NBDAfterSigning.show({ panel, card, title, next, portalUrl, onView, onBack })
 *   panel      the notice that covers the document
 *   card       the box inside it the block is added to
 *   title      the notice's heading, which takes the focus
 *   onView / onBack   show the document / show the notice again
 */
(function () {
  'use strict';

  var STEPS = {
    contractor_signs: 'Your contractor looks it over and signs their part.',
    contractor_reviews: 'Your contractor looks over what you signed.',
    deposit: 'This job has a deposit. Your contractor sends you an invoice for it. There is nothing to pay on this page.',
    schedule: 'Your contractor contacts you to set the date for the work.'
  };
  var PORTAL_RE = /^https:\/\/nobigdealwithjoedeal\.com\/pro\/portal\.html\?token=[A-Za-z0-9]{10,64}$/;

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function focusOn(n) {
    if (!n) return;
    if (!n.hasAttribute('tabindex') && n.tagName !== 'BUTTON') n.setAttribute('tabindex', '-1');
    n.focus({ preventScroll: true });
  }

  function show(o) {
    var box = node('div', 'as');
    var steps = (Array.isArray(o.next) ? o.next : []).filter(function (k) { return Object.prototype.hasOwnProperty.call(STEPS, k); });
    if (steps.length) {
      box.appendChild(node('h3', 'as-title', 'What happens next'));
      var list = node('ol', 'as-steps');
      steps.forEach(function (k) { list.appendChild(node('li', '', STEPS[k])); });
      box.appendChild(list);
    }
    if (typeof o.portalUrl === 'string' && PORTAL_RE.test(o.portalUrl)) {
      var a = node('a', 'as-btn as-main', 'Open your project page');
      a.href = o.portalUrl;
      box.appendChild(a);
    }

    // After several papers (sign-packet-page.js) no single one is "what you signed": no onView, no button.
    if (o.onView) {
      var view = node('button', 'as-btn', 'See what you signed');
      view.type = 'button';
      box.appendChild(view);
      var bar = node('div', 'as-bar');
      bar.hidden = true;
      var back = node('button', 'as-btn', 'Back');
      back.type = 'button';
      bar.appendChild(back);
      document.body.appendChild(bar);
      view.addEventListener('click', function () { o.onView(); bar.hidden = false; back.focus(); });
      back.addEventListener('click', function () { bar.hidden = true; o.onBack(); view.focus(); });
    }

    o.panel.classList.add('as-on');
    o.card.appendChild(box);
    focusOn(o.title);
  }

  window.NBDAfterSigning = { show: show };
})();
