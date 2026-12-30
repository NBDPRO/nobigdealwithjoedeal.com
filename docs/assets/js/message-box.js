/**
 * message-box.js: the "Send Joe a message" button and panel (2026-12-29).
 *
 * A message box, not a chatbot. It saves a lead through the same gateway every
 * public form uses (public-lead-submit.js -> submitPublicLead: bot check, limits
 * per visitor, honeypot, repeat check) with its own source, "message-box:<page>".
 * Nothing typed here goes to an AI and nothing answers by itself: the server
 * sends no automatic email or text for this source (functions/lead-bridge-logic.js
 * isMessageBox). Joe reads it and replies himself.
 *
 * Loaded by nbd-nav.js, which holds the on/off switch and the list of pages that
 * don't get it.
 *
 * The texting box below is the site's one consent wording, word for word
 * (functions/tcpa-consent.js v3, tests/tcpa-consent.test.js). Never edit it here.
 *
 * Same browser floor as nbd-nav.js: no optional chaining, no nullish coalescing.
 */
(function () {
  'use strict';
  if (window.__nbdMessageBox || !document.body) return;
  window.__nbdMessageBox = true;

  var root, btn, panel, form, err, ok, opened = false;

  function track(name, extra) {
    try {
      if (typeof window.gtag !== 'function') return;
      var p = { form: 'message' };
      for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) p[k] = extra[k];
      window.gtag('event', name, p);   // never a value a visitor typed
    } catch (e) { /* analytics must never break the box */ }
  }
  function $(id) { return document.getElementById(id); }
  function val(id) { return $(id).value.trim(); }

  // The shared gateway client. Fetched on first focus: that also starts the bot-check download.
  function ensureGateway() {
    if (typeof window.submitPublicLead === 'function') return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = '/assets/js/public-lead-submit.js';
      s.onload = resolve;
      s.onerror = function () { reject(new Error('gateway load failed')); };
      document.head.appendChild(s);
    });
  }

  function build() {
    root = document.createElement('div');
    root.className = 'nmb';
    root.innerHTML =
      '<button type="button" class="nmb-btn" id="nmbBtn" aria-label="Send Joe a message" aria-expanded="false" aria-controls="nmbPanel">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M8 9h8M8 12.5h5"/></svg>' +
      '</button>' +
      '<div class="nmb-panel" id="nmbPanel" role="dialog" aria-labelledby="nmbTitle" hidden>' +
        '<div class="nmb-head"><h2 class="nmb-title" id="nmbTitle">Send Joe a message</h2>' +
          '<button type="button" class="nmb-x" id="nmbClose" aria-label="Close the message box">&times;</button></div>' +
        '<p class="nmb-sub">Joe reads every message himself. Active leak? Call or text <a href="tel:+18594207382">(859) 420-7382</a>.</p>' +
        '<div class="nmb-msg nmb-err" id="nmbErr" role="alert"></div>' +
        '<div class="nmb-msg nmb-ok" id="nmbOk" role="status" tabindex="-1"></div>' +
        '<form class="nmb-form" id="nmbForm" novalidate aria-labelledby="nmbTitle">' +
          '<label class="nmb-field"><span>Name *</span><input id="nmbName" type="text" name="name" autocomplete="name" maxlength="200" required></label>' +
          '<label class="nmb-field"><span>Phone (or email below) *</span><input id="nmbPhone" type="tel" name="tel" autocomplete="tel" inputmode="tel" maxlength="30"></label>' +
          '<label class="nmb-field"><span>Email</span><input id="nmbEmail" type="email" name="email" autocomplete="email" inputmode="email" maxlength="200"></label>' +
          '<label class="nmb-field"><span>Message *</span><textarea id="nmbText" name="message" maxlength="1500" required></textarea></label>' +
          '<label class="nmb-field"><span>Address (optional)</span><input id="nmbAddr" type="text" name="street-address" autocomplete="street-address" maxlength="500"></label>' +
          // Honeypot, named nbd_hp like every other form (a field named "website" gets autofilled).
          '<input class="nmb-hp" id="nmbHp" type="text" name="nbd_hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
          '<label class="sc-consent"><input type="checkbox" id="nmb-consent" data-consent-version="tcpa-v4-2026-12-29"><span>I agree to receive text messages and calls from No Big Deal Home Solutions (No Big Deal Solutions LLC) at the number above about my request, including my results, appointment confirmations and reminders, estimate and project updates, an automated text if we miss a call from that number, and replies to my questions. Message frequency varies. Message &amp; data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. <a href="/privacy#sms-terms">Privacy Policy</a> &middot; <a href="/terms">Terms</a></span></label>' +
          '<button type="submit" class="nmb-send" id="nmbSend">Send message</button>' +
        '</form>' +
      '</div>';
    document.body.appendChild(root);
    btn = $('nmbBtn'); panel = $('nmbPanel'); form = $('nmbForm'); err = $('nmbErr'); ok = $('nmbOk');
  }

  // Sit above whatever this page fixes to its bottom edge: the phone call bar, the homepage's, the pledge page's.
  function measure() {
    var h = 0, bars = document.querySelectorAll('.mobile-cta-strip,.stickybar');
    for (var i = 0; i < bars.length; i++) {
      if (window.getComputedStyle(bars[i]).position !== 'fixed') continue;
      h = Math.max(h, bars[i].getBoundingClientRect().height);   // 0 when it is hidden at this width
    }
    if (h) root.style.setProperty('--nmb-bottom', Math.round(h) + 'px');
    else root.style.removeProperty('--nmb-bottom');
  }

  // A page's own form always wins: the button leaves while one is on screen, so it can't sit on its Send button.
  function yieldToForms() {
    if (typeof window.IntersectionObserver !== 'function') return;
    var seen = [], io = new window.IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        var at = seen.indexOf(e.target);
        if (e.isIntersecting && at < 0) seen.push(e.target);
        else if (!e.isIntersecting && at >= 0) seen.splice(at, 1);
      });
      root.classList.toggle('nmb-away', seen.length > 0);
    });
    var forms = document.querySelectorAll('form');
    for (var i = 0; i < forms.length; i++) if (!root.contains(forms[i])) io.observe(forms[i]);
  }

  function open() {
    if (opened) return;
    opened = true;
    measure();
    panel.hidden = false;
    root.classList.add('nmb-open');
    btn.setAttribute('aria-expanded', 'true');
    (panel.classList.contains('is-sent') ? ok : $('nmbName')).focus();
    track('message_box_open');
  }
  function close() {
    if (!opened) return;
    opened = false;
    panel.hidden = true;
    root.classList.remove('nmb-open');
    btn.setAttribute('aria-expanded', 'false');
    btn.focus();
  }

  function mark(el, bad) {
    if (bad) { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', 'nmbErr'); }
    else { el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); }
  }
  /** What is missing, as [{ el, text, field }], in the order of the form. */
  function problems(v) {
    var out = [];
    if (!v.name) out.push({ el: $('nmbName'), text: 'your name', field: 'name' });
    var phoneOk = v.phone.replace(/\D/g, '').replace(/^1/, '').length === 10;
    var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email);
    if (!v.phone && !v.email) out.push({ el: $('nmbPhone'), text: 'a phone number or an email', field: 'contact' });
    else if (v.phone && !phoneOk) out.push({ el: $('nmbPhone'), text: 'a 10-digit phone number', field: 'phone' });
    else if (v.email && !emailOk) out.push({ el: $('nmbEmail'), text: 'a full email address', field: 'email' });
    if (!v.message) out.push({ el: $('nmbText'), text: 'your message', field: 'message' });
    return out;
  }
  function list(p) { return p.length < 3 ? p.join(' and ') : p.slice(0, -1).join(', ') + ', and ' + p[p.length - 1]; }

  function submit(e) {
    e.preventDefault();
    var send = $('nmbSend');
    if (send.disabled) return;
    err.textContent = '';
    var v = { name: val('nmbName'), phone: val('nmbPhone'), email: val('nmbEmail'), message: val('nmbText'), address: val('nmbAddr') };
    var bad = problems(v);
    ['nmbName', 'nmbPhone', 'nmbEmail', 'nmbText'].forEach(function (id) { mark($(id), false); });
    if (bad.length) {
      bad.forEach(function (b) { mark(b.el, true); });
      err.textContent = 'Please add ' + list(bad.map(function (b) { return b.text; })) + '.';
      bad[0].el.focus();
      track('form_error', { fields: bad.map(function (b) { return b.field; }).join(',') });
      return;
    }
    // Consent is to "the number above": with no number there is nothing to agree to.
    var consentEl = document.getElementById('nmb-consent');
    var consent = !!v.phone && document.getElementById('nmb-consent').checked === true;
    // The gateway keeps first and last name apart; a one-word name is a first name.
    var parts = v.name.split(/\s+/);
    var fields = {
      firstName: parts[0], lastName: parts.slice(1).join(' '), email: v.email, address: v.address, message: v.message,
      nbd_hp: $('nmbHp').value,
      tcpaConsent: consent === true,
      // Which wording this copy of the form showed (tcpa-consent.js consentVersionShown).
      tcpaConsentShown: consentEl.getAttribute('data-consent-version'),
      source: 'message-box:' + (window.location.pathname || '/')
    };
    if (v.phone) fields.phone = v.phone;
    send.disabled = true; send.textContent = 'Sending…';
    ensureGateway().then(function () { return window.submitPublicLead('contact', fields); }).then(function (out) {
      if (!out || !out.ok) { var fail = new Error((out && out.reason) || 'failed'); fail.friendly = !!(out && out.friendly); throw fail; }
      form.reset();
      panel.classList.add('is-sent');
      ok.textContent = 'Got your message. Joe will get back to you.';
      ok.focus();
      track('form_step_complete', { step: 1, step_name: 'message' });
    }).catch(function (e2) {
      console.warn('[message-box] send failed:', e2 && e2.message);
      err.textContent = e2 && e2.friendly ? e2.message : 'Could not send. Please call or text (859) 420-7382.';
      track('form_error', { fields: 'submit' });
    }).then(function () { send.disabled = false; send.textContent = 'Send message'; });
  }

  build();
  measure();
  yieldToForms();
  window.addEventListener('resize', measure);
  btn.addEventListener('click', open);
  $('nmbClose').addEventListener('click', close);
  document.addEventListener('keydown', function (e) { if (opened && e.key === 'Escape') close(); });
  var started = false;
  form.addEventListener('focusin', function () {
    if (started) return;
    started = true;
    ensureGateway().catch(function () { /* Send tries again */ });
    track('form_start');
  });
  form.addEventListener('input', function (e) { if (e.target.getAttribute('aria-invalid')) mark(e.target, false); });
  form.addEventListener('submit', submit);
})();
