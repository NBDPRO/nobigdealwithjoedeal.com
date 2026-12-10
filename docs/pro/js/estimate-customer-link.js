/**
 * estimate-customer-link.js — an estimate and its customer (2026-12-10).
 *
 * Loaded on demand with the `estimates` bundle (script-loader.js), never at
 * start-up. Called only at event time by estimate-v2-ui.js and
 * estimate-entry.js, so its place in the bundle is not load-bearing.
 *
 *   ask(opts)          one small dialog above the estimate builder
 *   openCardLeadId()   the customer whose card is OPEN right now, else null
 *   unsavedLabel(d)    who an unsaved estimate is for, in words
 *
 * Every piece of text is placed with textContent: a typed name never becomes
 * markup. Nothing here logs.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NBDEstimateCustomerLink = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  function str(v) { return typeof v === 'string' ? v.trim() : ''; }

  // The name on an unsaved estimate, else its address, else ''.
  function unsavedLabel(draft) {
    var c = (draft && draft.customer) || {};
    return str(c.name) || str(c.address);
  }

  // window._cardDetailLeadId outlives the card it was set for (the phone job
  // sheet and the inspection sheet close without clearing it), so it counts
  // only while one of those is really open: the same test the dashboard's own
  // "call" action uses.
  var CARD_IDS = ['mJobDetail', 'cardDetailModal', 'mInspection'];
  function openCardLeadId() {
    var id = root && root._cardDetailLeadId;
    var doc = root && root.document;
    if (!id || !doc || typeof doc.getElementById !== 'function') return null;
    for (var i = 0; i < CARD_IDS.length; i++) {
      var el = doc.getElementById(CARD_IDS[i]);
      if (el && el.classList && el.classList.contains('open') && !el.hidden) return String(id);
    }
    return null;
  }

  var _open = [];   // dialogs on screen, the top one last
  var _seq = 0;

  function el(doc, tag, cls, text) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null && text !== '') n.textContent = String(text);
    return n;
  }

  /**
   * opts = {
   *   title, body (a string, or an array of lines), note,
   *   rows:    [{ id, title, sub, tag, acts: [{ id, label }] }],
   *   search:  { placeholder, onQuery(q) -> rows (or a promise of rows) },
   *   buttons: [{ id, label, primary }],
   *   escId
   * }
   * Resolves the id that was tapped: a button's, a row's, or one of a row's
   * own buttons (acts; a row that has them is not itself a button). Esc and a
   * tap on the backdrop resolve escId (null when not given).
   */
  function ask(opts) {
    opts = opts || {};
    var doc = root && root.document;
    var escId = opts.escId === undefined ? null : opts.escId;
    if (!doc || !doc.body || typeof doc.createElement !== 'function') return Promise.resolve(escId);

    return new Promise(function (resolve) {
      var opener = doc.activeElement || null;
      var back = el(doc, 'div', 'dlg-back ecl-back');
      back.setAttribute('role', 'dialog');
      back.setAttribute('aria-modal', 'true');
      var box = el(doc, 'div', 'dlg ecl-dlg');
      back.appendChild(box);
      var me = { back: back };
      var done = false;

      function finish(id) {
        if (done) return;
        done = true;
        doc.removeEventListener('keydown', onKey, true);
        var i = _open.indexOf(me);
        if (i !== -1) _open.splice(i, 1);
        if (back.parentNode) back.parentNode.removeChild(back);
        try { if (opener && typeof opener.focus === 'function') opener.focus(); } catch (_) { /* the opener is gone */ }
        resolve(id);
      }
      function onKey(ev) {
        if (_open[_open.length - 1] !== me) return;   // a dialog above this one owns the key
        if (!ev) return;
        // Tab stays inside the dialog.
        if (ev.key === 'Tab' && typeof back.querySelectorAll === 'function') {
          var f = back.querySelectorAll('button, input');
          var at = doc.activeElement;
          var to = !f.length ? null
            : !back.contains(at) ? f[0]
            : (ev.shiftKey && at === f[0]) ? f[f.length - 1]
            : (!ev.shiftKey && at === f[f.length - 1]) ? f[0]
            : null;
          if (to) { ev.preventDefault(); to.focus(); }
          return;
        }
        if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
        // The builder underneath closes on Esc too: this press is ours only.
        if (typeof ev.preventDefault === 'function') ev.preventDefault();
        if (typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
        finish(escId);
      }
      function button(cls, label, id) {
        var b = el(doc, 'button', cls, label);
        b.setAttribute('type', 'button');
        b.addEventListener('click', function () { finish(id); });
        return b;
      }

      if (opts.title) {
        var h = el(doc, 'h3', 'dlg-h', opts.title);
        var hid = 'eclTitle' + (++_seq);
        h.setAttribute('id', hid);
        back.setAttribute('aria-labelledby', hid);
        box.appendChild(h);
      }
      [].concat(opts.body == null ? [] : opts.body).forEach(function (line) {
        if (line != null && line !== '') box.appendChild(el(doc, 'p', 'ecl-body', line));
      });

      var first = null;
      var list = null;
      function paintRows(rows) {
        while (list.children.length) list.removeChild(list.children[0]);
        (Array.isArray(rows) ? rows : []).forEach(function (r) {
          if (!r) return;
          var acts = Array.isArray(r.acts) && r.acts.length ? r.acts : null;
          var row = acts ? el(doc, 'div', 'ecl-row ecl-row-acts') : button('ecl-row', '', r.id);
          var txt = el(doc, 'span', 'ecl-row-txt');
          txt.appendChild(el(doc, 'span', 'ecl-row-t', r.title));
          if (r.sub) txt.appendChild(el(doc, 'span', 'ecl-row-s', r.sub));
          row.appendChild(txt);
          if (r.tag) row.appendChild(el(doc, 'span', 'ecl-tag', r.tag));
          if (acts) {
            var bar = el(doc, 'span', 'ecl-acts');
            acts.forEach(function (a) { if (a) bar.appendChild(button('btn btn-ghost ecl-act', a.label, a.id)); });
            row.appendChild(bar);
          }
          list.appendChild(row);
        });
      }
      if (opts.search && typeof opts.search.onQuery === 'function') {
        var input = el(doc, 'input', 'dlg-in ecl-search');
        input.setAttribute('type', 'search');
        input.setAttribute('autocomplete', 'off');
        if (opts.search.placeholder) {
          input.setAttribute('placeholder', opts.search.placeholder);
          input.setAttribute('aria-label', opts.search.placeholder);
        }
        var turn = 0;
        input.addEventListener('input', function () {
          var mine = ++turn;
          Promise.resolve(opts.search.onQuery(String(input.value || ''))).then(function (rows) {
            if (mine === turn && !done && list) paintRows(rows);
          }, function () { /* keep the rows that are showing */ });
        });
        box.appendChild(input);
      }
      if (Array.isArray(opts.rows) || opts.search) {
        list = el(doc, 'div', 'ecl-rows');
        box.appendChild(list);
        paintRows(opts.rows);
      }
      if (opts.note) box.appendChild(el(doc, 'p', 'dlg-note', opts.note));
      if (Array.isArray(opts.buttons) && opts.buttons.length) {
        var bar = el(doc, 'div', 'dlg-row ecl-btns');
        opts.buttons.forEach(function (b) {
          if (!b) return;
          var n = button('btn ' + (b.primary ? 'btn-orange' : 'btn-ghost'), b.label, b.id);
          if (!first) first = n;
          bar.appendChild(n);
        });
        box.appendChild(bar);
      }

      back.addEventListener('click', function (ev) { if (ev && ev.target === back) finish(escId); });
      doc.addEventListener('keydown', onKey, true);
      _open.push(me);
      doc.body.appendChild(back);
      if (!first && list && list.children.length) {
        var r0 = list.children[0];
        first = r0.tagName === 'BUTTON' ? r0 : null;
      }
      try { if (first && typeof first.focus === 'function') first.focus(); } catch (_) { /* focus is a nicety */ }
    });
  }

  return { ask: ask, openCardLeadId: openCardLeadId, unsavedLabel: unsavedLabel };
});
