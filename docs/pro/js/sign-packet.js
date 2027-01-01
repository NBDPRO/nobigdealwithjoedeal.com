/**
 * sign-packet.js: pick several papers of a customer and make one signing link for them (ADD-05, 2026-12-29).
 *
 * Client side of the `contractPacket` flag (default OFF, read by the server too: functions/sign-packet.js).
 * customer-documents.js loads this only when the flag is on; it adds one button under Generated Documents. The papers
 * are the unsigned ones already generated for this customer. The server runs every send check on each paper and makes all
 * of the links or none. Nothing is emailed: the signing link panel shows the code and the Text and Copy buttons.
 * "Turn off signing link" on any paper of the packet turns off all of its unsigned papers.
 */
(function (root) {
  'use strict';

  /** The papers that can go in: generated here, still unsigned. The contract first, then newest first. */
  function choices(docs) {
    return (docs || []).filter(function (d) { return d && d.generated && d.htmlPath && !d.legacy && !d.signed && d.status !== 'wet_signed_uploaded'; })
      .map(function (d) { return { docId: d.id, name: d.typeName || d.name || 'Document', type: d.docType || '', on: false, required: true, when: d.date ? d.date.getTime() : 0 }; })
      .sort(function (a, b) { return (b.type === 'contract') - (a.type === 'contract') || b.when - a.when; });
  }
  /** What is sent to the server, or { error }. */
  function payload(leadId, rows) {
    var on = rows.filter(function (r) { return r.on; });
    if (on.length < 2) return { error: 'Tick at least two papers.' };
    if (on.length > 8) return { error: 'Up to 8 papers in one link.' };
    if (!on.some(function (r) { return r.required; })) return { error: 'At least one paper has to be required.' };
    return { leadId: leadId, papers: on.map(function (r) { return { docId: r.docId, required: r.required }; }) };
  }
  if (typeof module === 'object' && module.exports) module.exports = { choices: choices, payload: payload };
  var doc = root && root.document;
  if (!doc || root.NBDSignPacket) return;

  function el(tag, cls, text, attrs) {
    var n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  function button(text, cls, run) {
    var b = el('button', 'btn ' + (cls || ''), text, { type: 'button' });
    b.addEventListener('click', run);
    return b;
  }

  function open() {
    if (root.NBDRole && !root.NBDRole.guard()) return;
    if (doc.querySelector('.spk-host')) return;
    var leadId = root._customerId, rows = choices(root._customerDocs), back = doc.activeElement, busy = false;
    var host = el('div', 'spk-host'), box = el('div', 'spk-pick', '', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Several papers in one signing link' });
    function close() { doc.removeEventListener('keydown', onKey); host.remove(); if (back && back.focus) back.focus(); }
    function onKey(e) { if (e.key === 'Escape' && !busy) close(); }
    var list = el('div'), err = el('div', 'spk-err', '', { role: 'alert' });
    var make = button('Make one signing link', 'btn-orange', send), cancel = button('Cancel', 'btn-ghost', function () { if (!busy) close(); });
    box.append(el('div', 'panel-title', 'Several papers in one signing link'),
      el('p', '', rows.length > 1 ? 'Tick the papers, in the order the homeowner should read them. Each one is shown whole and signed on its own.' : 'Generate at least two papers for this customer first. Signed papers are not listed.'), list, err);
    var foot = el('div', 'spk-foot');
    foot.append(cancel);
    if (rows.length > 1) foot.append(make);
    box.append(foot);
    host.append(box);
    doc.body.appendChild(host);
    doc.addEventListener('keydown', onKey);
    paint();
    cancel.focus();

    function tick(text, on, set, name) {
      var l = el('label'), c = el('input', '', '', { type: 'checkbox' });
      if (name) c.setAttribute('aria-label', name);
      c.checked = on;
      c.addEventListener('change', function () { set(c.checked); });
      l.append(c, el('span', '', text));
      return l;
    }
    function paint() {
      list.replaceChildren.apply(list, rows.map(function (r, i) {
        var row = el('div', 'spk-row');
        row.append(tick(r.name + (r.when ? ', ' + new Date(r.when).toLocaleDateString() : ''), r.on, function (v) { r.on = v; paint(); }));
        if (r.on) {
          row.append(tick('Required', r.required, function (v) { r.required = v; }, 'Required: ' + r.name));
          if (i) { var up = button('Move up', 'btn-ghost', function () { rows.splice(i - 1, 0, rows.splice(i, 1)[0]); paint(); }); up.setAttribute('aria-label', 'Move up: ' + r.name); row.append(up); }
        }
        return row;
      }));
    }

    async function send() {
      var data = payload(leadId, rows);
      if (data.error) { err.textContent = data.error; return; }
      if (busy) return;
      if (!leadId || root._customerId !== leadId) { err.textContent = 'A different customer is open now. Close this and start again.'; return; }
      busy = true; make.disabled = true; cancel.disabled = true; make.textContent = 'Checking the papers…'; err.textContent = '';
      try {
        var made = await root.NBDCustomerDocs.call('createSignPacket', data);
        await showLink(data, made);
        close();
      } catch (e) {
        err.textContent = (e && e.message) || 'That did not work. Nothing was sent.';
      }
      busy = false; make.disabled = false; cancel.disabled = false; make.textContent = 'Make one signing link';
      root.NBDCustomerDocs.refresh();
    }

    async function showLink(data, made) {
      var SL = root.ScriptLoader, lead = root._currentLead || {}, brand = null;
      await SL.load('js/qr-code.js?v=1');
      await SL.load('js/sign-link-panel.js?v=9');
      if (!root.NBDSignLinkPanel) throw new Error('The link is made, but it could not be shown. Close this and make a new one.');
      try { brand = typeof root._brand === 'function' ? root._brand() : null; } catch (e) { brand = null; }
      // The panel closes itself when its host loses "open"; the host goes when the panel does.
      var stage = el('div', 'spk-host open');
      doc.body.appendChild(stage);
      new root.MutationObserver(function () { if (!stage.firstChild) stage.remove(); }).observe(stage, { childList: true });
      var first = made;
      root.NBDSignLinkPanel.open({
        host: stage, email: false,
        // The link just made is shown first; "Make a new link" makes a new packet, and the old one ends.
        mint: function () { var r = first; first = null; return r ? Promise.resolve(r) : root.NBDCustomerDocs.call('createSignPacket', data); },
        phone: lead.phone || '', leadId: data.leadId, firstName: lead.firstName || '', docLabel: 'paperwork', brand: (brand && (brand.legalName || brand.name)) || '',
      });
    }
  }

  function mount() {
    var under = doc.getElementById('generatedDocList');
    if (!under || doc.getElementById('signPacketBtn')) return;
    var b = button('Several papers in one signing link', 'spk-start', open);
    b.id = 'signPacketBtn';
    under.insertAdjacentElement('afterend', b);
  }
  root.NBDSignPacket = { open: open, choices: choices, payload: payload };
  if (root.ScriptLoader) root.ScriptLoader.load('css/sign-packet.css?v=1');
  mount();
})(typeof window !== 'undefined' ? window : null);
