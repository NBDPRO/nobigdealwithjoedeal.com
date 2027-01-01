/* two-option-editor.js: the "Two options" side of the Quick Quote sheet (J-135
 * Part B, 2026-12-30, flag quickQuoteTwoOptions, off).
 * documentation/projects/TWO-OPTION-QUOTES-2026-12-30.md
 *
 * quick-quote.js owns the sheet, the save and the send. It loads this file (and
 * two-option-logic.js, the rules) only when the switch is on or the quote being
 * opened already has two options, and calls fields() to draw them.
 *
 * CSP: external file, no inline handlers, every typed value goes in through
 * .value or textContent.
 */
(function () {
  'use strict';
  if (window.NBDTwoOptionEditor) return;
  var TO = function () { return window.NBDTwoOptions; };

  // Starting points: names and what is included, never a price (this file is public).
  var STARTS = [
    { label: 'Roof: full or repair', options: [
      { name: 'Full roof replacement', items: ['Take off the old shingles and haul them away', 'New underlayment, starter and ridge cap', 'New shingles in the color you pick', 'New pipe boots and flashing', 'Clean up the yard and gutters'] },
      { name: 'Roof repair', items: ['Replace the damaged shingles', 'Reseal the flashing and pipe boots', 'Haul away the old shingles'] }] },
    { label: 'Two roof packages', options: [
      { name: 'Preferred roof package', items: ['Take off the old roof and haul it away', 'Preferred shingles in the color you pick', 'New underlayment, pipe boots and flashing', 'Clean up the yard and gutters'] },
      { name: 'Standard roof package', items: ['Take off the old roof and haul it away', 'Standard shingles in the color you pick', 'New underlayment, pipe boots and flashing', 'Clean up the yard and gutters'] }] },
    { label: 'Gutters, with or without screens', options: [
      { name: 'New gutters with screens', items: ['Take down and haul away the old gutters', 'New seamless gutters and downspouts', 'Mesh screens on every new gutter'] },
      { name: 'New gutters only', items: ['Take down and haul away the old gutters', 'New seamless gutters and downspouts'] }] }
  ];

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(label, cls, fn) { var b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function field(label, control) { var f = el('label', 'qq-field'); f.appendChild(el('span', 'ui-label-plain', label)); f.appendChild(control); return f; }

  function on() { return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('quickQuoteTwoOptions')); }

  function blank() { return { options: [{ name: '', price: '', items: '' }, { name: '', price: '', items: '' }], recommended: null }; }
  /** The saved options as the boxes hold them. */
  function fromRecord(rec) {
    var t = TO().read(rec);
    return t && !t.picked ? {
      options: t.options.map(function (o) { return { name: o.name, price: o.cents == null ? '' : (o.cents / 100).toFixed(2), items: o.items.join('\n') }; }),
      recommended: t.recommended
    } : null;
  }
  function typed(two) { return two.options.some(function (o) { return o.name.trim() || o.price.trim() || o.items.trim(); }); }

  /** "One price" and "Two options". pick(true|false) when the other one is pressed. */
  function kindSwitch(isTwo, pick) {
    var g = el('div', 'qq-kind');
    g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Kind of quote');
    [['One price', false], ['Two options', true]].forEach(function (k) {
      var b = button(k[0], 'btn btn-ghost btn-sm', function () { if (k[1] !== isTwo) pick(k[1]); });
      b.setAttribute('aria-pressed', String(k[1] === isTwo));
      g.appendChild(b);
    });
    return g;
  }

  /**
   * two: { options: [{ name, price, items }], recommended }, changed in place.
   * h: { changed(), redraw(), who }. Each option's payment terms land in #qqTwoTerms0 / 1 (terms()).
   */
  function fields(two, h) {
    var box = el('div', 'qq-two');
    box.appendChild(el('div', 'ui-hint', 'The customer sees both and picks one. Each is a whole job at its own price. The quote has no total until they pick.'));
    if (!typed(two)) {
      var starts = el('div', 'qq-kind');
      STARTS.forEach(function (s) {
        starts.appendChild(button(s.label, 'btn btn-ghost btn-sm', function () {
          two.options = s.options.map(function (o) { return { name: o.name, price: '', items: o.items.join('\n') }; });
          h.redraw();
        }));
      });
      starts.setAttribute('role', 'group'); starts.setAttribute('aria-label', 'Start from');
      box.appendChild(el('div', 'ui-label-plain', 'Start from'));
      box.appendChild(starts);
    }
    two.options.forEach(function (o, i) {
      var n = 'Option ' + (i + 1), id = TO().IDS[i], sec = el('section', 'ui-panel qq-opt');
      sec.setAttribute('aria-label', n);
      sec.appendChild(el('div', 'ui-sec-title', n));
      var row = el('div', 'qq-row');
      var name = el('input', 'ui-input'); name.type = 'text'; name.maxLength = TO().MAX_NAME; name.value = o.name;
      name.setAttribute('aria-label', n + ' name'); name.placeholder = i ? 'Roof repair' : 'Full roof replacement';
      name.addEventListener('input', function () { o.name = name.value; h.changed(); });
      var price = el('input', 'ui-input qq-price'); price.type = 'text'; price.setAttribute('inputmode', 'decimal'); price.value = o.price;
      price.setAttribute('aria-label', n + ' price'); price.placeholder = '$0.00';
      price.addEventListener('input', function () { o.price = price.value; h.changed(); });
      row.appendChild(name); row.appendChild(price); sec.appendChild(row);
      var items = el('textarea', 'ui-input qq-text'); items.rows = 5; items.maxLength = 2000; items.value = o.items;
      items.addEventListener('input', function () { o.items = items.value; h.changed(); });
      sec.appendChild(field('What\u2019s included, one per line (up to ' + TO().MAX_ITEMS + ')', items));
      var t = el('div', 'ui-hint'); t.id = 'qqTwoTerms' + i; sec.appendChild(t);
      var rec = el('input'); rec.type = 'checkbox'; rec.id = 'qqTwoRec' + i; rec.checked = two.recommended === id;
      rec.addEventListener('change', function () { two.recommended = rec.checked ? id : null; h.redraw(); });
      var lbl = el('label', 'qq-check', 'Mark this one \u201C' + (h.who ? h.who + ' recommends' : 'Recommended') + '\u201D'); lbl.setAttribute('for', rec.id);
      var line = el('div', 'qq-tax'); line.appendChild(rec); line.appendChild(lbl); sec.appendChild(line);
      box.appendChild(sec);
    });
    box.appendChild(button('Swap which one comes first', 'ui-btn-quiet ui-btn-sm', function () {
      two.options.reverse();
      if (two.recommended) two.recommended = two.recommended === 'a' ? 'b' : 'a';
      h.redraw();
    }));
    return box;
  }

  function money(cents) { return window.NBDQuickQuote.fmtCents(cents); }
  /**
   * Who picked what, or what they are choosing between, on a saved quote. saved: two-option-logic.js read().
   * h: { signed, main (the job's primary estimate, which a contract reads), record(option, words) }. Recording one is the server's to do (quick-quote.js 'pick').
   */
  function pickPanel(saved, h) {
    var box = el('div', 'ui-panel qq-opt'), p = saved.picked;
    // h.ranOut: the last day these prices were good, once it has passed. A pick by phone is still the company's call, so say so first.
    var past = h.ranOut ? 'These prices ran out on ' + h.ranOut + '. ' : '';
    var one = function (o, label, words) { return button(label, 'btn btn-ghost btn-sm', function () { h.record(o, past + words); }); };
    var warn = function () { if (past) box.appendChild(el('div', 'ui-hint qq-warn', past + 'Record a pick only if you still stand by them, and set a new valid through date before you send a contract.')); };
    if (!p) {
      box.appendChild(el('div', 'ui-sec-title', 'Waiting on their pick'));
      box.appendChild(el('div', 'ui-hint', 'If they tell you by phone, record it here. The quote and the job value change to that price. A pick isn\u2019t a signature.'));
      warn();
      var row = el('div', 'qq-kind');
      saved.options.forEach(function (o) { row.appendChild(one(o, 'They picked ' + o.name + ', ' + money(o.cents), 'Record that they picked ' + o.name + ' at ' + money(o.cents) + '? The quote and the job value change to that price.')); });
      box.appendChild(row);
      return box;
    }
    var other = saved.options.filter(function (o) { return o.id !== p.id; })[0];
    var when = Number(p.atMs) ? ' on ' + new Date(Number(p.atMs)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    box.appendChild(el('div', 'ui-sec-title', h.signed ? 'Picked and signed' : 'Picked, not signed'));
    box.appendChild(el('div', '', p.name + ', ' + money(p.cents) + '. ' + (p.by === 'staff' ? 'Recorded by your team' : 'Picked by the customer') + when + '.'));
    box.appendChild(el('div', 'ui-hint', 'Not picked: ' + other.name + ', ' + money(other.cents) + '.'));
    if (!h.signed) {
      box.appendChild(el('div', 'ui-hint', h.main ? 'Go over the details with them, then send the contract. It carries this quote\u2019s price.'
        : 'This isn\u2019t the job\u2019s primary estimate. Make it primary before you send a contract, so the contract carries this price.'));
      warn();
      var sw = el('div', 'qq-kind'); sw.appendChild(one(other, 'Switch to ' + other.name, 'Switch their pick to ' + other.name + ' at ' + money(other.cents) + '? The quote and the job value change to that price.'));
      box.appendChild(sw);
    }
    return box;
  }

  /** Payment terms under each option, from the built quote. */
  function terms(model) {
    model.options.forEach(function (o, i) {
      var t = document.getElementById('qqTwoTerms' + i);
      if (t) t.textContent = o.cents > 0 ? o.terms + (o.warning ? ' ' + o.warning : '') : '';
    });
  }

  window.NBDTwoOptionEditor = { on: on, blank: blank, fromRecord: fromRecord, kindSwitch: kindSwitch, fields: fields, terms: terms, pickPanel: pickPanel };
})();
