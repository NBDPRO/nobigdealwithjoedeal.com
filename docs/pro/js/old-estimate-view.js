/**
 * old-estimate-view.js: a saved estimate in the OLD format, open to read and print (flag oldEstimatesReadOnly, off
 * unless it is switched on; 2026-12-29).
 *
 * dashboard-widgets.js viewEstimate used to put these back into the old four-step builder (estimates.js), which worked
 * the price out again from today's rates: the screen, and the PDF, could show another number than the one the customer
 * was given, and one Save wrote it over the saved one. With the flag on, viewEstimate comes here instead. This fills
 * the same review page from what was SAVED (rows, tax, total, deposit), never from a rate, and leaves the step form
 * and Save out. Export PDF is the same estimates.js exportEstimate, with the estimate's own date.
 *
 * "Make a new estimate from this" opens the current builder on the same customer. Nothing else comes along: no line,
 * no price, no package. The old one is never written to.
 *
 * Which estimates: no builder stamp, or builder 'classic', and not an amount-only logged one (_isOldFormat in
 * dashboard-widgets.js). Fetched only when one is opened with the flag on. Tests: tests/old-estimates-read-only-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s]/g, ''));
    return isFinite(n) ? n : null;
  };
  const cents = (n) => Math.round(n * 100);
  const first = (...a) => a.find((v) => v !== null && v !== undefined && v !== '');
  function dateOf(v) {
    const d = v && typeof v.toDate === 'function' ? v.toDate() : v && typeof v.seconds === 'number' ? new Date(v.seconds * 1000) : v ? new Date(v) : null;
    return d && isFinite(d.getTime()) ? d : null;
  }

  /** The saved document as the review page and the PDF read it. Pure: nothing is priced, a figure not saved stays null. */
  function saved(est, total) {
    const src = Array.isArray(est.rows) && est.rows.length ? est.rows : Array.isArray(est.lineItems) ? est.lineItems : [];
    const rows = src.filter(Boolean).map((r) => ({
      code: first(r.code, ''), desc: first(r.desc, r.description, r.name, 'Item'),
      qty: first(r.qty, r.quantity, '') + (r.unit && first(r.qty, r.quantity) !== undefined ? ' ' + r.unit : ''),
      rate: first(r.rate, r.price, ''), total: num(first(r.total, r.amount, r.ext)),
    }));
    const grandTotal = total, tax = num(est.taxAmount) || 0, sub = num(est.subtotal);
    const d = {
      addr: first(est.addr, est.address, ''), owner: first(est.owner, ''), parcel: first(est.parcel, ''), yr: first(est.yr, ''),
      roofType: first(est.roofType, ''), pl: first(est.pitch, ''), sq: num(est.sq), mode: est.mode || '', county: est.county || '',
      taxRate: num(est.taxRate) || 0, taxAmount: tax, rows, grandTotal, tierName: first(est.tierName, est.type, est.package, ''),
      insurance: est.insurance && typeof est.insurance === 'object' ? est.insurance : null,
      deposit: est.deposit && typeof est.deposit === 'object' && num(est.deposit.amount) !== null ? est.deposit : null,
      depositPlan: est.depositPlan && typeof est.depositPlan === 'object' ? est.depositPlan : null,
      version: est.version || 1, revisedFrom: est.revisedFrom || null,
    };
    // The PDF's lines have to add up to the saved total. What is left over is rounding, or the job minimum when the
    // saved subtotal and tax say so; anything else was never explained on the document, so it is only named as such.
    const rest = cents(grandTotal) - rows.reduce((s, r) => s + cents(r.total || 0), 0) - (d.mode === 'cash' ? cents(tax) : 0);
    const lifted = sub !== null && cents(grandTotal) - cents(sub) - (d.mode === 'cash' ? cents(tax) : 0) >= 2500;
    d.readOnly = { on: dateOf(est.createdAt) || dateOf(est.updatedAt), restLabel: Math.abs(rest) < 2500 ? 'Rounding' : lifted ? 'Minimum job charge adjustment' : 'Adjustment' };
    return d;
  }

  const api = { saved };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root || !root.document || root.NBDOldEstimate) return;

  const doc = root.document;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (n === null || n === undefined ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  const long = (d) => d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
  let open = null;

  function html(d, label) {
    const cell = (k, v) => '<div class="erx-bgs2-bd1pxsolid-r7px"><div class="erx-cm-mb3px">' + k + '</div><div class="erx-w700">' + esc(first(v, '—')) + '</div></div>';
    const ins = d.mode === 'insurance' && d.insurance, say = (k, v, money) => (first(v) === undefined ? '' : '<div><span class="erx-cm">' + k + ':</span> ' + (money ? fmt(num(v)) : esc(v)) + '</div>');
    const dep = d.deposit, plan = d.depositPlan || {};
    return '<div class="oe-note"><p><b>This estimate is in the old format.</b> You can read it and print it the way it was saved' + (d.readOnly.on ? ' on ' + esc(long(d.readOnly.on)) : '') + '. To change anything, make a new one.</p>'
      + '<button type="button" class="btn btn-orange" data-old-est="new">Make a new estimate from this</button></div>'
      + '<div class="erx-dflex-jcspacebet-aiflexstar"><div><div class="erx-fs10px-w700-ls15em">Property</div><div class="erx-fs14px-w600-cblue">' + esc(d.addr || '—') + '</div>'
      + '<div class="erx-fs12px-cm">' + esc(d.owner || '—') + ' · Parcel: ' + esc(d.parcel || '—') + ' · Built: ' + esc(d.yr || '—') + '</div></div>'
      + '<div class="erx-taright"><div class="erx-fs10px-w700-ls15em-2">Estimate Total</div><div class="erx-ffmontserr-fs32px-w700">' + fmt(d.grandTotal) + '</div><div class="erx-fs11px-cm">' + esc(label) + '</div></div></div>'
      + '<div class="erx-dgrid-gtcrepeat31-gap10px">' + cell('Roof Type', d.roofType) + cell('Pitch', d.pl) + cell('Squares', d.sq === null ? '—' : d.sq.toFixed(2) + ' SQ') + '</div>'
      + '<table class="li-table"><thead><tr><th>Code</th><th>Description</th><th>Qty</th><th>Rate</th><th>Total</th></tr></thead><tbody>'
      + (d.rows.map((r) => '<tr><td class="code">' + esc(r.code) + '</td><td>' + esc(r.desc) + '</td><td>' + esc(r.qty) + '</td><td>' + esc(r.rate) + '</td><td><strong>' + fmt(r.total) + '</strong></td></tr>').join('') || '<tr><td></td><td colspan="4">No line items were saved on this estimate.</td></tr>')
      + (d.mode === 'cash' && d.taxAmount > 0 ? '<tr><td class="code">TAX</td><td>Sales tax' + (d.county ? ' — ' + esc(d.county) + ' County' : '') + ' (' + (d.taxRate * 100).toFixed(2) + '%)</td><td></td><td></td><td><strong>' + fmt(d.taxAmount) + '</strong></td></tr>' : '')
      + (d.mode === 'insurance' ? '<tr><td class="code erx-cblue">INS</td><td colspan="3" class="erx-cm-fstitalic">Insurance mode — tax covered by adjuster (ACV/RCV)</td><td></td></tr>' : '')
      + '<tr class="total-row grand"><td colspan="4"><strong>ESTIMATE TOTAL</strong></td><td><strong>' + fmt(d.grandTotal) + '</strong></td></tr></tbody></table>'
      + (ins ? '<div class="erx-mt14px-p10px12px-bgrgba7415"><div class="erx-w700-cblue-mb6px">Insurance Claim Details</div><div class="erx-dgrid-gtcrepeat21-gap6px14px">'
        + say('Carrier', ins.carrier) + say('Claim #', ins.claimNumber) + say('Deductible', ins.deductible, true) + say('Date of Loss', ins.dateOfLoss) + say('Adjuster', ins.adjuster) + say('Policy #', ins.policyNumber)
        + say('RCV', ins.rcv, true) + say('ACV', ins.acv, true) + say('O&amp;P', ins.op, true) + say('Depreciation', ins.depreciation, true) + say('Recoverable Dep', ins.recoverableDep, true) + '</div></div>' : '')
      + (dep ? '<div class="erx-mt14px-p10px12px-bgs2"><div class="erx-w700-ct">Deposit Schedule</div><div class="erx-dgrid-gtcrepeat31-gap10px-2">'
        + '<div><div class="erx-cm-fs10px">' + esc(plan.label || 'Due at Signing') + '</div><div class="erx-w700">' + (plan.valueText ? esc(plan.valueText) : fmt(num(dep.amount))) + (num(dep.pct) !== null ? ' (' + num(dep.pct) + '%)' : '') + '</div></div>'
        + '<div><div class="erx-cm-fs10px">Balance at Completion</div><div class="erx-w700">' + fmt(num(dep.remainder)) + '</div></div></div>' + (plan.summary ? '<div class="erx-mt8px-ct">' + esc(plan.summary) + '</div>' : '') + '</div>' : '')
      + '<div class="erx-mt10px-dflex-jcspacebet"><div class="erx-fs10px-cm">Version v' + esc(d.version) + (d.revisedFrom ? ' · revised from prior estimate' : '') + '</div></div>';
  }

  /** Show it. `total` is the figure every list shows for this estimate (dashboard-widgets.js _estVal). */
  function show(est, total) {
    const list = doc.getElementById('est-list'), builder = doc.getElementById('est-builder'), body = doc.getElementById('estReviewBody');
    if (!builder || !body) { if (root.showToast) root.showToast('Estimate view still loading. Try again in a moment.', 'warning'); return; }
    if (list) list.style.display = 'none';
    builder.classList.add('est-readonly');
    builder.style.display = 'flex'; builder.style.flexDirection = 'column';
    open = est;
    // The shared state of the old builder (dashboard-state.js), so its Export PDF prints this. No id to save over.
    root._editingEstimateId = null;
    root._estLinkedLeadId = est.leadId || null;
    selectedTier = est.tier || null;
    estData = saved(est, total);
    body.innerHTML = html(estData, (selectedTier && tierLabel(selectedTier)) || estData.tierName);
    showEstStep(4);
    // After the caller: the ?edit=&est= link writes "Edit Estimate" there right after viewEstimate returns.
    root.requestAnimationFrame(() => { const t = doc.getElementById('estBuilderTitle'); if (t && builder.classList.contains('est-readonly')) t.textContent = 'Old estimate'; });
  }
  function makeNew() {
    if (!open || (root.NBDRole && !root.NBDRole.guard())) return;
    const opts = {};
    if (open.leadId) opts.leadId = open.leadId;
    if (first(open.addr, open.address)) opts.address = first(open.addr, open.address);
    open = null;
    cancelEstimate();
    root.openEstimateV2Builder(opts);
  }
  doc.addEventListener('click', (ev) => { if (ev.target && ev.target.closest && ev.target.closest('[data-old-est="new"]')) makeNew(); });

  root.NBDOldEstimate = Object.assign({ show }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('css/old-estimate-view.css?v=1');
})(typeof window !== 'undefined' ? window : null);
