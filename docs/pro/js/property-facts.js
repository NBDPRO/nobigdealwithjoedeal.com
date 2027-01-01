/**
 * property-facts.js: "Property facts" on a customer card (flag propertyFacts,
 * off; 2026-12-29).
 *
 * One button under the address. A tap asks the propertyFacts callable and lists
 * what it says: the FEMA flood zone at the map pin and, for the City of
 * Cincinnati, the last building permit, each with its source and the day it was
 * read. Nothing is asked for before the tap and nothing is saved on the
 * customer. The words come from functions/property-facts-logic.js and are
 * printed as text only.
 *
 * production.js loads this file on the customer page only with the flag on.
 */
(function () {
  'use strict';
  if (window.NBDPropertyFacts) return;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function day(ymd) { return new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); }

  function row(r) {
    var d = el('div', 'pf-row');
    d.appendChild(el('dt', '', r.label));
    var v = el('dd');
    v.appendChild(el('span', r.high ? 'pf-value pf-high' : 'pf-value', r.value));
    if (r.note) v.appendChild(el('div', 'pf-note', r.note));
    if (r.source) v.appendChild(el('div', 'pf-source', r.source + ', read ' + day(r.checked)));
    d.appendChild(v);
    return d;
  }

  async function ask(leadId) {
    if (!window._functions || !window._httpsCallable) {
      var m = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
      window._functions = window._functions || m.getFunctions();
      window._httpsCallable = window._httpsCallable || m.httpsCallable;
    }
    var res = await window._httpsCallable(window._functions, 'propertyFacts')({ leadId: leadId });
    return (res && res.data && res.data.rows) || [];
  }

  async function open(btn, out) {
    var id = window._customerId;
    btn.disabled = true;
    out.hidden = false;
    out.replaceChildren(el('p', 'pf-note', 'Looking it up…'));
    var body;
    try {
      body = el('dl', 'pf-list');
      (await ask(id)).forEach(function (r) { body.appendChild(row(r)); });
    } catch (e) {
      body = el('p', 'pf-note', /resource-exhausted/.test((e && e.code) || '') ? 'That is a lot of lookups. Try again in an hour.' : 'Could not look this up. Try again.');
    }
    btn.disabled = false;
    if (window._customerId === id) out.replaceChildren(body); // another customer opened meanwhile: drop it
  }

  function render() {
    var meta = document.querySelector('.customer-meta');
    if (!meta || document.getElementById('propertyFacts')) return;
    var box = el('div', 'pf-box');
    box.id = 'propertyFacts';
    var btn = el('button', 'btn btn-ghost', 'Property facts');
    btn.type = 'button';
    var out = el('div', 'pf-out');
    out.hidden = true;
    out.setAttribute('aria-live', 'polite');
    btn.addEventListener('click', function () { open(btn, out); });
    box.appendChild(btn); box.appendChild(out);
    meta.insertAdjacentElement('afterend', box);
  }

  window.NBDPropertyFacts = { render: render };
  if (window.ScriptLoader) window.ScriptLoader.load('/pro/css/property-facts.css?v=1');
})();
