/**
 * customer-stage-invoice.js — the record page's stage control and the
 * "invoiced outside the CRM" fields (Jo's live test, 2026-12-12).
 *
 * Jo: "No stage control on the record page: the header badge and milestones
 * aren't clickable, and Edit Info has no Stage field." And: "'Won, no invoice
 * yet' fires when I invoiced outside the CRM. Add a way to mark a job
 * invoiced externally (invoice #, date, amount)."
 *
 * What this file adds to customer.html (no markup in the page itself; the
 * fields are built here and placed in #editCustomerModal before its buttons):
 *   - Edit Info → "Pipeline stage": every stage of the lead's own track. A
 *     changed stage is moved through window.progressStage after the save, so
 *     it gets the same required-field gate, confirms and Undo as the
 *     "Next stage" button and the board. Nothing writes lead.stage directly.
 *   - Edit Info → "Invoiced outside the CRM": invoice #, date, amount. Saved
 *     on the lead as externalInvoice { number, date 'YYYY-MM-DD', amountCents }
 *     (money in cents); the job mirror copies it onto the active job. The
 *     board's won check (crm-pipeline.js _externallyInvoiced) then stops
 *     offering "no invoice yet".
 *   - The header stage badge (#customerStage) becomes a button that opens
 *     Edit Info with the stage field focused.
 *
 * customer-edit-modal.js calls NBDCustomerStageInvoice.fill(lead) on open and
 * .read(lead) on save. Nothing here sends anything to anyone.
 */
(function () {
  'use strict';
  if (window.NBDCustomerStageInvoice) return;

  const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  function dayOk(s) {
    const m = DAY_RE.exec(String(s || ''));
    if (!m) return false;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }

  /**
   * PURE: the form's invoice values → { value } (an externalInvoice object, or
   * null when every box is empty) | { error }.
   */
  function normalizeInvoice(v) {
    const number = String((v && v.number) || '').trim().slice(0, 40);
    const date = String((v && v.date) || '').trim();
    const rawAmt = String((v && v.amount) == null ? '' : v.amount).replace(/[$,\s]/g, '');
    // CRM-005 (2026-12-14): paid or still owed. Only 'paid' is stored; empty = awaiting payment.
    const paid = String((v && v.status) || '').trim().toLowerCase() === 'paid';
    if (!number && !date && !rawAmt) return { value: null };
    if (date && !dayOk(date)) return { error: 'Invoice date isn’t a real date.' };
    const out = {};
    if (number) out.number = number;
    if (date) out.date = date;
    if (rawAmt) {
      const n = Number(rawAmt);
      if (!Number.isFinite(n) || n < 0 || n >= 100000000) return { error: 'Invoice amount must be a dollar amount.' };
      out.amountCents = Math.round(n * 100);
    }
    if (paid) out.status = 'paid';
    return { value: out };
  }

  /**
   * PURE (CRM-005): the outside invoices to list on the Invoices panel, from
   * the lead (its active job) and its other jobs, once each, as
   * { number, date, amountCents, paid }.
   */
  function externalInvoicesFor(lead, jobs) {
    const out = [];
    const seen = new Set();
    [lead].concat(Array.isArray(jobs) ? jobs : []).forEach((x) => {
      if (!isInvoiced(x)) return;
      const e = x.externalInvoice;
      const row = { number: e.number ? String(e.number) : '', date: e.date ? String(e.date) : '',
        amountCents: Number(e.amountCents) > 0 ? Math.round(Number(e.amountCents)) : 0, paid: e.status === 'paid' };
      const key = row.number + '|' + row.date + '|' + row.amountCents;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(row);
    });
    return out;
  }

  /** PURE: does this lead or job carry an outside invoice? */
  function isInvoiced(x) {
    const e = x && x.externalInvoice;
    return !!(e && typeof e === 'object' && (e.number || e.date || Number(e.amountCents) > 0));
  }

  // The stages this lead can sit at, in pipeline order.
  function stageKeys(lead) {
    let keys = null;
    try { if (typeof window._leadPipelineFor === 'function') keys = window._leadPipelineFor(lead || {}); } catch (_) { keys = null; }
    keys = Array.isArray(keys) ? keys.filter((k) => typeof k === 'string' && k) : [];
    const cur = lead && lead.stage;
    // A stage outside the track (legacy or custom) stays pickable, so opening
    // Edit Info never silently changes it.
    if (cur && keys.indexOf(cur) < 0) keys.unshift(cur);
    return keys;
  }
  function stageName(k) {
    try { if (typeof window.stageLabel === 'function') { const n = window.stageLabel(k); if (n) return n; } } catch (_) {}
    return String(k).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  }

  function el(tag, attrs, text) {
    const n = document.createElement(tag);
    Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k]));
    if (text != null) n.textContent = text;
    return n;
  }
  function field(labelText, input, hint) {
    const wrap = el('div');
    wrap.appendChild(el('label', { for: input.id, class: 'ui-label' }, labelText));
    wrap.appendChild(input);
    if (hint) wrap.appendChild(el('div', { class: 'csi-hint' }, hint));
    return wrap;
  }

  // Build the two blocks once, before the modal's Cancel / Save row.
  function mount() {
    if (document.getElementById('editStage')) return true;
    const btn = document.getElementById('saveEditBtn');
    const row = btn && btn.parentElement;
    const col = row && row.parentElement;
    if (!col) return false;
    const stageSel = el('select', { id: 'editStage', class: 'ui-field', 'aria-label': 'Pipeline stage' });
    col.insertBefore(field('Pipeline stage', stageSel, 'Changing it moves the job the same way the Next stage button does.'), row);
    const box = el('fieldset', { class: 'csi-inv', id: 'editExternalInvoice' });
    box.appendChild(el('legend', { class: 'ui-label' }, 'Invoiced outside the CRM'));
    box.appendChild(field('Invoice #', el('input', { id: 'editExtInvNumber', class: 'ui-field', type: 'text', maxlength: '40', autocomplete: 'off' })));
    box.appendChild(field('Invoice date', el('input', { id: 'editExtInvDate', class: 'ui-field', type: 'date' })));
    box.appendChild(field('Amount ($)', el('input', { id: 'editExtInvAmount', class: 'ui-field', type: 'number', min: '0', step: '0.01', inputmode: 'decimal' }),
      'Fill this in if you billed the job somewhere else. Leave it empty otherwise.'));
    const st = el('select', { id: 'editExtInvStatus', class: 'ui-field' });
    st.appendChild(el('option', { value: '' }, 'Awaiting payment'));
    st.appendChild(el('option', { value: 'paid' }, 'Paid'));
    box.appendChild(field('Status', st, 'Awaiting payment counts in Total Owed on the Invoices panel.'));
    col.insertBefore(box, row);
    return true;
  }

  function fill(lead) {
    if (!mount()) return;
    const l = lead || {};
    const sel = document.getElementById('editStage');
    while (sel.firstChild) sel.removeChild(sel.firstChild);
    stageKeys(l).forEach((k) => {
      const o = el('option', { value: k }, stageName(k));
      sel.appendChild(o);
    });
    sel.value = l.stage || (sel.options[0] && sel.options[0].value) || '';
    sel.dataset.was = sel.value;
    const e = (l.externalInvoice && typeof l.externalInvoice === 'object') ? l.externalInvoice : {};
    document.getElementById('editExtInvNumber').value = e.number || '';
    document.getElementById('editExtInvDate').value = e.date || '';
    document.getElementById('editExtInvAmount').value = Number(e.amountCents) > 0 ? (Number(e.amountCents) / 100).toFixed(2) : '';
    const st = document.getElementById('editExtInvStatus');
    if (st) st.value = e.status === 'paid' ? 'paid' : '';
  }

  /**
   * The save's extra values → { stage (only when changed), externalInvoice
   * (only when changed; null clears) } | { error, focus }.
   */
  function read(lead) {
    const out = {};
    const sel = document.getElementById('editStage');
    if (sel && sel.value && sel.value !== (sel.dataset.was || '')) out.stage = sel.value;
    const n = document.getElementById('editExtInvNumber');
    if (n) {
      const r = normalizeInvoice({
        number: n.value,
        date: document.getElementById('editExtInvDate').value,
        amount: document.getElementById('editExtInvAmount').value,
        status: (document.getElementById('editExtInvStatus') || {}).value,
      });
      if (r.error) return { error: r.error, focus: 'editExtInvDate' };
      const before = (lead && lead.externalInvoice) || null;
      if (JSON.stringify(before || null) !== JSON.stringify(r.value || null)) out.externalInvoice = r.value;
    }
    return out;
  }

  // The header badge: a real button (Enter / Space too) that opens Edit Info
  // on the stage field.
  function wireBadge() {
    const b = document.getElementById('customerStage');
    if (!b || b.dataset.csiWired) return;
    b.dataset.csiWired = '1';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '0');
    b.setAttribute('title', 'Change stage');
    b.classList.add('csi-stage-btn');
    const open = () => {
      // Another job is showing in the header (customer-jobs.js): Edit Info
      // would change the current job's stage, not this one.
      if (b.dataset.jobFocus) return;
      if (typeof window.openEditCustomerModal !== 'function') return;
      window.openEditCustomerModal();
      setTimeout(() => { const s = document.getElementById('editStage'); if (s) { try { s.focus(); } catch (_) {} } }, 0);
    };
    b.addEventListener('click', open);
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  }

  function boot() { mount(); wireBadge(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.NBDCustomerStageInvoice = { fill, read, normalizeInvoice, isInvoiced, externalInvoicesFor, stageKeys, _mount: mount, _wireBadge: wireBadge };
})();
