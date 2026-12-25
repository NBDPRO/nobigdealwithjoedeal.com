/* inspect-analytics.js — GA4 drop-off events for /inspect (CRO review #10,
 * 2026-10-06). Until now the page sent only `generate_lead` on success, so
 * nobody could see who started the form, which check stopped them, or how
 * many tapped Call/Text instead.
 *
 *   inspect_form_start   first focus inside #inspectForm (once per page view)
 *   inspect_form_error   each time inspect-form.js shows #inspectFormError;
 *                        `fields` = the ids it marked aria-invalid (ids only)
 *   contact_tap          any tel:/sms: link; method 'tel'|'sms', place =
 *                        'hero' | 'form' | 'thanks' | 'sticky' | 'other'
 *   phone_click          tel: taps only (2026-12-20): {link_location: place,
 *                        page_path: '/inspect'}; a repeat tap on the same link
 *                        within 2 s sends no second one (same as contact-tap.js)
 *
 * Shared form-funnel names (2026-11-26, same on /inspect, the quick form,
 * /storm-check and /estimate; documentation/projects/FORM-FUNNEL-EVENTS-2026-11-26.md):
 *   form_step_view       {form:'inspect', step:1, step_name:'contact'} on load
 *   form_start           next to inspect_form_start
 *   form_error           next to inspect_form_error, same `fields`
 * inspect-form.js sends the step completes and the thank-you details step.
 * Each event also goes to Clarity as a custom event when Clarity is loaded
 * (clarity-loader.js keeps its own DNT/GPC and domain gate).
 *
 * No PII: never reads an input's value, a phone number or the error text.
 * Read-only on the page: it only listens and observes, so the form works the
 * same with this file missing. GA4's gtag uses sendBeacon, so the tap event
 * survives the hand-off to the dialer.
 */
(function () {
  'use strict';

  function send(name, params) {
    try {
      if (typeof window.gtag === 'function') window.gtag('event', name, params || {});
    } catch (e) {}
    try {
      if (typeof window.clarity === 'function') window.clarity('event', name);
    } catch (e) {}
  }

  function placeOf(el) {
    if (!el || !el.closest) return 'other';
    if (el.closest('.mobile-cta-strip')) return 'sticky';
    if (el.closest('#inspectSuccess')) return 'thanks';
    if (el.closest('#inspectForm, .form-panel')) return 'form';
    if (el.closest('.hero-left')) return 'hero';
    return 'other';
  }

  var lastPhoneLink = null, lastPhoneAt = 0;
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="tel:"], a[href^="sms:"]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    var isSms = href.indexOf('sms:') === 0;
    var place = placeOf(a);
    send('contact_tap', { method: isSms ? 'sms' : 'tel', place: place, page: 'inspect' });
    if (isSms) return;
    var now = Date.now();
    if (a !== lastPhoneLink || now - lastPhoneAt > 2000) {
      send('phone_click', { link_location: place, page_path: '/inspect' });
    }
    lastPhoneLink = a;
    lastPhoneAt = now;
  });

  function onReady() {
    var form = document.getElementById('inspectForm');
    if (!form) return;

    send('form_step_view', { form: 'inspect', step: 1, step_name: 'contact' });

    var started = false;
    form.addEventListener('focusin', function () {
      if (started) return;
      started = true;
      send('inspect_form_start', { page: 'inspect' });
      send('form_start', { form: 'inspect' });
    });

    if (typeof MutationObserver !== 'function') return;
    new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes || [];
        for (var j = 0; j < added.length; j++) {
          if (added[j] && added[j].id === 'inspectFormError') {
            var ids = [];
            form.querySelectorAll('[aria-invalid="true"]').forEach(function (el) { if (el.id) ids.push(el.id); });
            // The SMS box is optional (2026-10-15), so it never blocks a
            // submit and is never the field to blame.
            if (!ids.length) ids.push('submit');
            send('form_error', { form: 'inspect', step: 1, step_name: 'contact', fields: ids.join(',') });
            send('inspect_form_error', { fields: ids.join(','), page: 'inspect' });
            return;
          }
        }
      }
    // subtree (2026-11-26): since 2026-10-26 inspect-form.js puts the error
    // under the first bad field, not at the form's end, so watching only the
    // form's own children missed every validation error.
    }).observe(form, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onReady);
  else onReady();
})();
