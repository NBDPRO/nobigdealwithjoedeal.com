/* quick-quote.js — Quick Quote on the customer page (2026-12-14, J-021).
 *
 * A flat-price quote built in front of the customer: free-text lines with one
 * price each, optional add-ons kept out of the base total, opt-in tax, no
 * overhead or profit line, payment terms from the house rule, a PDF in the
 * proposal style, and a send screen that shows the From address before it
 * sends. The math, wording check and PDF HTML live in quick-quote-logic.js
 * (window.NBDQuickQuote), shared byte-for-byte with functions/, so the
 * screen, the PDF and the email always agree.
 *
 * Flow: openQuickQuote() → edit → Save (estimates/{id}, type 'quick_quote')
 *       → Send screen (quickQuote function: preview → optional test card
 *       link → send). The server re-reads the saved quote and the customer,
 *       re-checks the wording, picks the From address and the recipient, and
 *       decides from the customer's record and jobs whether it is an
 *       insurance job. Nothing here is trusted for those.
 *
 * CSP: external file, fetched on first open by the stand-in in
 * customer-bootstrap.module.js (window.openQuickQuote._lazy); no inline handlers; every user value
 * reaches the page through textContent or .value, never innerHTML.
 */
(function () {
  'use strict';
  if (window.openQuickQuote && !window.openQuickQuote._lazy) return;

  // The shared logic (window.NBDQuickQuote) is fetched on the first open, so
  // the customer page boots without it (dashboard-boot-budget tag ceiling).
  var QQ = window.NBDQuickQuote || null;
  var LOGIC_SRC = '/pro/js/quick-quote-logic.js?v=10';
  // Two whole choices on one quote (flag quickQuoteTwoOptions, off): fetched only then, or for a quote that has them.
  var TWO_SRC = ['/pro/js/two-option-logic.js?v=1', '/pro/js/two-option-editor.js?v=1'];
  var FUNCTIONS_BASE = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname || '')
    ? 'http://127.0.0.1:5001/nobigdeal-pro/us-central1'
    : 'https://us-central1-nobigdeal-pro.cloudfunctions.net';

  var state = null; // { estId, lead, kind: customerKind(), ky, ins, lines:[], options:[], photos:{id:caption}, ... }

  // ── tiny DOM helpers (textContent only) ────────────────────────────────
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function input(type, cls, attrs) {
    var e = document.createElement('input');
    e.type = type;
    if (cls) e.className = cls;
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function button(label, cls, onClick) {
    var b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function toast(msg, type) { if (window.showToast) window.showToast(msg, type || 'info'); }
  function $(id) { return document.getElementById(id); }

  // ── tenant + customer ──────────────────────────────────────────────────
  function tenantKey() {
    var c = window._userClaims || {};
    var u = window.auth && window.auth.currentUser;
    return c.companyId || (u && u.uid) || '';
  }
  // Is this customer's work an insurance job? Their record and their open jobs.
  async function kindFor(lead) {
    var slow = new Promise(function (res) { setTimeout(function () { res(null); }, 8000); });
    var jobs = await Promise.race([QQ.readJobs(window, window._customerId), slow]);
    var N = window.NBDJobs;
    return QQ.customerKind(lead, jobs, window.NBDJurisdiction, N && N.isOpen);
  }
  var UNREAD = 'This customer\u2019s jobs could not be checked for insurance, so the payment terms may be wrong. Close Quick Quote and open it again.';

  // ── modal shell (built once) ───────────────────────────────────────────
  function shell() {
    var bg = $('qqModal');
    if (bg) return bg;
    bg = el('div', 'modal-bg qq-bg');
    bg.id = 'qqModal';
    bg.setAttribute('role', 'dialog');
    bg.setAttribute('aria-modal', 'true');
    bg.setAttribute('aria-labelledby', 'qqTitle');
    var card = el('div', 'modal qq-modal');
    var head = el('div', 'modal-header');
    var title = el('div', 'modal-title', 'Quick Quote');
    title.id = 'qqTitle';
    var x = button('×', 'modal-close', close);
    x.setAttribute('aria-label', 'Close Quick Quote');
    head.appendChild(title); head.appendChild(x);
    var body = el('div', 'qq-body'); body.id = 'qqBody';
    card.appendChild(head); card.appendChild(body);
    bg.appendChild(card);
    document.body.appendChild(bg);
    return bg;
  }
  function close() { if (window.nbdModal) window.nbdModal.close('qqModal'); }

  // ── editor ─────────────────────────────────────────────────────────────
  function blankRows(n) { var a = []; for (var i = 0; i < n; i++) a.push({ text: '', price: '' }); return a; }

  // Quantity, unit and unit price on each line, and a box each for color and
  // scope (J-135 A7), while the flag quickQuoteQty is on. A quote saved with
  // any of them opens with the boxes either way, so nothing on it is hidden.
  var UNITS = ['EA', 'LF', 'SQ FT', 'SQ'];
  function detailOn(s) {
    return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('quickQuoteQty'))
      || !!s.color || !!s.scope || s.lines.concat(s.options).some(function (l) { return !!l.qty; });
  }

  function fromRecord(rec) {
    var qq = (rec && rec.quickQuote) || {};
    var rows = function (arr) {
      return (arr || []).map(function (l) {
        var row = { text: l.text || '', price: l.cents != null ? (l.cents / 100).toFixed(2) : '' };
        if (l.qty) { row.qty = String(l.qty); row.unit = l.unit || ''; row.unitPrice = l.unitCents ? (l.unitCents / 100).toFixed(2) : ''; }
        return row;
      });
    };
    var ids = Array.isArray(qq.photoIds) ? qq.photoIds : [];
    var caps = Array.isArray(qq.photoCaptions) ? qq.photoCaptions : [];
    var photos = {};
    ids.forEach(function (id, i) { photos[id] = caps[i] || ''; });
    return {
      lines: rows(qq.lines).concat(blankRows(1)),
      options: rows(qq.options).concat(blankRows(qq.options && qq.options.length ? 0 : 1)),
      taxOn: qq.taxOn === true, taxPct: qq.taxPct ? String(qq.taxPct) : '', taxHeld: !!rec && (rec.taxToConfirm === true || !!rec.heldTax), heldState: (rec && typeof rec.heldTax === 'string' && rec.heldTax) || '', heldKey: (rec && rec.heldTaxKey) || '',
      quoteDate: qq.quoteDate, validThrough: qq.validThrough,
      intro: qq.intro || '', color: qq.color || '', scope: qq.scope || '', termsText: qq.termsText || '', termsEdited: qq.termsDefault !== true && QQ.termsEdited(qq.termsText),
      number: qq.number || '', photos: photos,
      breakdown: Array.isArray(qq.breakdown) ? qq.breakdown : []
    };
  }

  // ── two options (two-option-logic.js, two-option-editor.js) ────────────
  function twoSaved(rec) { return !!(rec && rec.quickQuote && rec.quickQuote.twoOptions); }
  function twoFlag() { return !!(window.NBDFlags && typeof window.NBDFlags.enabled === 'function' && window.NBDFlags.enabled('quickQuoteTwoOptions')); }
  function twoInput() { return Object.assign(inputForModel(), { two: state.two, who: window.NBDTwoOptions.whoFor(tenantKey(), QQ.companyFor(tenantKey(), tenantProfile())) }); }
  /** What stops a two-option quote: what is missing, words we don't use, an insurance job, the switch. */
  function twoErrors(model) {
    var TO = window.NBDTwoOptions, errs = [];
    if (!twoFlag()) errs.push(TO.OFF);
    if (state.ins || TO.insuranceJob(state.lead, window.NBDJurisdiction)) errs.push(TO.INSURANCE);
    errs = errs.concat(TO.validate(state.two, { validThrough: state.validThrough }));
    QQ.scanForbidden(TO.customerText(model)).forEach(function (h) { errs.push('Change "' + h.word + '": ' + h.hint + '.'); });
    return errs;
  }

  // Another company's own deposit rule (none set = no deposit) and no NBD card
  // fee line. The server reads the same rule (tenant-ops-logic.js).
  function tenantTerms(key) {
    if (!key || key === QQ.NBD_OWNER_UID) return {};
    var TR = window.NBDTenantRules;
    return { depositConfig: (TR && typeof TR.depositConfig === 'function' && TR.depositConfig()) || { CASH_DEPOSIT_PCT: 0 }, cardFee: false };
  }
  // The brand with NBD's defaults already blanked (company-profile.js _brand).
  function tenantProfile() {
    var p = window._companyProfile || null;
    return p && typeof window._brand === 'function' ? Object.assign({}, p, { brand: window._brand() }) : p;
  }

  // NBD's quote saved at some time with its tax to be confirmed (heldTax on the saved quote,
  // for good): each time its address comes to a clear state, that state's rate goes in the
  // tax box (held-tax.js), and the rep can change it. With no such state the tax is held.
  function correctHeldTax(s) {
    var H = window.NBDHeldTax;
    if (!s.taxHeld || !s.taxOn || !isNbd()) return false;
    var now = H ? H.rateFor(QQ.customerFromLead(s.lead).address, s.lead) : null;
    if (now && now.state !== s.heldState) { s.taxPct = String(Math.round(now.rate * 100000) / 1000); s.heldState = now.state; if ($('qqTaxPct')) $('qqTaxPct').value = s.taxPct; }
    return !now;
  }
  function isNbd() { var key = tenantKey(); return !key || key === QQ.NBD_OWNER_UID; }

  function inputForModel() {
    var s = state;
    var wait = correctHeldTax(s);
    return Object.assign({
      taxToConfirm: wait,
      lines: s.lines, options: s.options, taxOn: s.taxOn, taxPct: s.taxPct,
      quoteDate: s.quoteDate, validThrough: s.validThrough, intro: s.intro, color: s.color, scope: s.scope,
      termsText: s.termsEdited ? s.termsText : '', kyInsurance: s.ky, insurance: s.ins,
      lead: s.lead, number: s.number,
      company: QQ.companyFor(tenantKey(), tenantProfile()),
      photos: selectedPhotos().map(function (p) { return { src: p.url || '', caption: state.photos[p.id] || '' }; })
    }, tenantTerms(tenantKey()));
  }

  function customerPhotos() {
    return (window._customerPhotos || []).filter(function (p) { return p && p.id && p.url && !p.deleted; });
  }
  function selectedPhotos() {
    var all = customerPhotos();
    return Object.keys(state.photos).map(function (id) { return all.filter(function (p) { return p.id === id; })[0]; }).filter(Boolean);
  }

  // "Quantity, unit, unit price" under a line. The unit price is the company's
  // own: with it, the line's price is worked out and its box is read only.
  function detailRow(row, name, p) {
    var d = el('div', 'qq-detail');
    var q = input('text', 'ui-input', { 'aria-label': name + ' quantity', placeholder: 'Quantity', inputmode: 'decimal', maxlength: '12' });
    q.value = row.qty || '';
    var u = el('select', 'ui-input');
    u.setAttribute('aria-label', name + ' unit');
    [''].concat(UNITS, row.unit && UNITS.indexOf(row.unit) === -1 ? [row.unit] : []).forEach(function (v) {
      var o = el('option', '', v || 'Unit'); o.value = v; u.appendChild(o);
    });
    u.value = row.unit || '';
    var up = input('text', 'ui-input qq-price', { 'aria-label': name + ' unit price, only your team sees it', placeholder: '$ per unit', inputmode: 'decimal' });
    up.value = row.unitPrice || '';
    function work() {
      row.qty = q.value.trim(); row.unit = u.value; row.unitPrice = up.value.trim();
      var worked = !!row.unitPrice;
      if (worked) {
        var l = QQ.normalizeLines([{ text: 'x', price: '', qty: row.qty, unit: row.unit, unitPrice: row.unitPrice }])[0];
        row.price = l && l.cents != null ? (l.cents / 100).toFixed(2) : '';
        p.value = row.price;
      }
      p.readOnly = worked;
      refresh();
    }
    q.addEventListener('input', work); u.addEventListener('change', work); up.addEventListener('input', work);
    p.readOnly = !!row.unitPrice;
    [q, u, up].forEach(function (x) { d.appendChild(x); });
    return d;
  }

  function rowEditor(list, kind) {
    var wrap = el('div', 'qq-rows'), detail = detailOn(state);
    list.forEach(function (row, i) {
      var r = el('div', 'qq-row');
      var t = input('text', 'ui-input qq-desc', { 'aria-label': (kind === 'opt' ? 'Option ' : 'Line ') + (i + 1) + ' description', placeholder: kind === 'opt' ? 'Optional add-on' : 'Work description', maxlength: '300' });
      t.value = row.text;
      t.addEventListener('input', function () { row.text = t.value; refresh(); });
      var p = input('text', 'ui-input qq-price', { 'aria-label': (kind === 'opt' ? 'Option ' : 'Line ') + (i + 1) + ' price', placeholder: '$0.00', inputmode: 'decimal' });
      p.value = row.price;
      p.addEventListener('input', function () { row.price = p.value; refresh(); });
      var rm = button('Remove', 'ui-btn-quiet ui-btn-sm qq-rm', function () { list.splice(i, 1); renderEditor(); });
      rm.setAttribute('aria-label', 'Remove ' + (kind === 'opt' ? 'option ' : 'line ') + (i + 1));
      r.appendChild(t); r.appendChild(p); r.appendChild(rm);
      if (detail) r.appendChild(detailRow(row, (kind === 'opt' ? 'Option ' : 'Line ') + (i + 1), p));
      wrap.appendChild(r);
    });
    var add = button(kind === 'opt' ? '+ Add option' : '+ Add line', 'btn btn-ghost btn-sm', function () { list.push({ text: '', price: '' }); renderEditor(); });
    wrap.appendChild(add);
    return wrap;
  }

  function field(label, control) {
    var f = el('label', 'qq-field');
    f.appendChild(el('span', 'ui-label-plain', label));
    f.appendChild(control);
    return f;
  }

  function renderEditor() {
    var body = $('qqBody');
    body.textContent = '';
    var s = state;
    var c = QQ.customerFromLead(s.lead);

    // Customer (read from the record, never typed here)
    var cust = el('div', 'qq-cust ui-panel');
    cust.appendChild(el('div', 'ui-eyebrow', 'Customer'));
    [['Name', c.name], ['Address', c.address], ['Email', c.email], ['Phone', c.phone], ['CRM ID', c.crmId]].forEach(function (kv) {
      var row = el('div', 'qq-kv');
      row.appendChild(el('span', 'qq-k', kv[0]));
      // An empty CRM ID is a record not given one yet (Joe, 2026-12-21, J-006 SWP-019).
      row.appendChild(el('span', kv[1] ? 'qq-v' : 'qq-v qq-missing', kv[1] || (kv[0] === 'CRM ID' ? 'Not assigned yet' : 'Not on the record')));
      cust.appendChild(row);
    });
    if (!c.email) cust.appendChild(el('div', 'ui-hint qq-warn', 'No email on the record, so the quote can be saved and printed but not emailed. Add it with Edit Info.'));
    var why = s.kind.job ? ' (from the job \u201c' + s.kind.job + '\u201d)' : '';
    if (s.ky) cust.appendChild(el('div', 'ui-hint', 'Kentucky insurance job' + why + ': nothing is due at signing, and the payment terms stay on the required wording.'));
    else if (s.ins) cust.appendChild(el('div', 'ui-hint', 'Insurance job' + why + ': the payment terms stay on your contract\u2019s schedule, not the cash deposit.'));
    body.appendChild(cust);

    var TOE = window.NBDTwoOptionEditor;
    // Saved with two options: who picked what, or the buttons to record a pick told by phone.
    if (TOE && s.savedTwo && twoFlag() && (s.savedTwo.picked || s.wasSent)) body.appendChild(TOE.pickPanel(s.savedTwo, { signed: s.signed, main: String(s.lead.primaryEstimateId || '') === String(s.estId), ranOut: s.validThrough && s.validThrough < QQ.defaultDates().quoteDate ? QQ.longDate(s.validThrough) : '', record: recordPick }));
    if (TOE && !s.picked && (s.two || twoFlag()) && !(s.paidCents > 0)) {
      body.appendChild(TOE.kindSwitch(!!s.two, function (two) {
        if (two && s.out) { toast('This quote is signed or out to be signed, so it stays at one price. Make a new quote for two options.', 'warn'); return; }
        if (two && s.kind.unread) { toast(UNREAD, 'warn'); return; }
        if (two && (s.ins || window.NBDTwoOptions.insuranceJob(s.lead, window.NBDJurisdiction))) { toast(window.NBDTwoOptions.INSURANCE, 'warn'); return; }
        // What was typed on the other side stays in this sheet until it closes.
        if (two) s.two = s.twoKept || TOE.blank(); else { s.twoKept = s.two; s.two = null; }
        renderEditor();
      }));
    }
    if (s.two) {
      body.appendChild(TOE.fields(s.two, { changed: refresh, redraw: renderEditor, who: window.NBDTwoOptions.whoFor(tenantKey(), QQ.companyFor(tenantKey(), tenantProfile())) }));
    } else {   // one price, as it always was (the block keeps its own indent)
    body.appendChild(el('div', 'ui-sec-title qq-h', 'Work'));
    if (detailOn(s)) body.appendChild(el('div', 'ui-hint', 'The customer sees each quantity and the line\u2019s price. The unit price stays with your team. For one flat price, leave the quantity empty.'));
    body.appendChild(rowEditor(s.lines, 'line'));
    // A Quick Proposal shows the customer one price per job; the lines behind
    // it stay here (Joe, 2026-12-26).
    if (s.breakdown && s.breakdown.length) {
      var how = el('details', 'qq-field');
      how.appendChild(el('summary', 'ui-label-plain', 'How this was priced, only your team sees it'));
      s.breakdown.forEach(function (r) {
        var line = el('div', 'qq-kv');
        line.appendChild(el('span', 'qq-v', r.name + (r.qty > 1 ? ', ' + r.qty + ' ' + r.unit : '')));
        line.appendChild(el('span', 'qq-v', r.included ? 'Included' : QQ.fmtCents(r.cents)));
        how.appendChild(line);
      });
      body.appendChild(how);
    }
    body.appendChild(el('div', 'ui-sec-title qq-h', 'Optional add-ons'));
    body.appendChild(el('div', 'ui-hint', 'Shown on their own and not counted in the total.'));
    body.appendChild(rowEditor(s.options, 'opt'));

    // Tax: off unless ticked
    var taxRow = el('div', 'qq-tax');
    var taxBox = input('checkbox', '', { id: 'qqTaxOn' });
    taxBox.checked = s.taxOn;
    var taxLbl = el('label', 'qq-check', 'Add sales tax');
    taxLbl.setAttribute('for', 'qqTaxOn');
    var taxPct = input('text', 'ui-input qq-pct', { id: 'qqTaxPct', 'aria-label': 'Sales tax percent', placeholder: '%', inputmode: 'decimal' });
    taxPct.value = s.taxPct;
    taxPct.hidden = !s.taxOn;
    taxBox.addEventListener('change', function () { s.taxOn = taxBox.checked; taxPct.hidden = !s.taxOn; refresh(); });
    taxPct.addEventListener('input', function () { s.taxPct = taxPct.value; refresh(); });
    taxRow.appendChild(taxBox); taxRow.appendChild(taxLbl); taxRow.appendChild(taxPct);
    body.appendChild(taxRow);
    }

    // Dates
    var dates = el('div', 'qq-grid2');
    var qd = input('date', 'ui-input', { 'aria-label': 'Quote date' }); qd.value = s.quoteDate;
    var vt = input('date', 'ui-input', { 'aria-label': 'Valid through' }); vt.value = s.validThrough; vt.max = QQ.lastDayMax();
    qd.addEventListener('change', function () { s.quoteDate = qd.value; refresh(); });
    vt.addEventListener('change', function () { s.validThrough = vt.value; refresh(); });
    dates.appendChild(field('Quote date', qd)); dates.appendChild(field('Valid through', vt));
    body.appendChild(dates);

    var intro = el('textarea', 'ui-input qq-text');
    intro.rows = 3; intro.maxLength = 2000; intro.value = s.intro;
    intro.placeholder = 'A short note at the top of the proposal (optional)';
    intro.addEventListener('input', function () { s.intro = intro.value; refresh(); });
    body.appendChild(field('Intro note', intro));
    if (!s.two && detailOn(s)) {
      var color = input('text', 'ui-input', { maxlength: '300', placeholder: 'Dark gray (final color to be confirmed)' });
      color.value = s.color;
      color.addEventListener('input', function () { s.color = color.value; refresh(); });
      body.appendChild(field('Color', color));
      var scope = el('textarea', 'ui-input qq-text');
      scope.rows = 3; scope.maxLength = 2000; scope.value = s.scope;
      scope.placeholder = 'What comes off, what goes on, and what is hauled away';
      scope.addEventListener('input', function () { s.scope = scope.value; refresh(); });
      body.appendChild(field('Scope', scope));
    }

    if (!s.two) {
    var terms = el('textarea', 'ui-input qq-text');
    terms.id = 'qqTerms'; terms.rows = 3; terms.maxLength = 2000;
    terms.addEventListener('input', function () { s.termsText = terms.value; s.termsEdited = true; refresh(); });
    var termsWrap = field('Payment terms', terms);
    var useDefault = button('Use the default terms', 'ui-btn-quiet ui-btn-sm', function () { s.termsEdited = false; refresh(); });
    useDefault.id = 'qqTermsDefault';
    termsWrap.appendChild(useDefault);
    var limit = el('div', 'ui-hint', 'Ohio job over $25,000: no more than 10% may be taken before work begins, so the payment terms stay on that schedule.');
    limit.id = 'qqTermsLimit';
    termsWrap.appendChild(limit);
    body.appendChild(termsWrap);
    }

    // Photos (optional page)
    var photos = customerPhotos();
    if (photos.length) {
      body.appendChild(el('div', 'ui-sec-title qq-h', 'Photo page (optional)'));
      body.appendChild(el('div', 'ui-hint', 'Pick up to ' + QQ.MAX_PHOTOS + '. Each gets a caption on the photo page.'));
      var grid = el('div', 'qq-photos');
      photos.slice(0, 60).forEach(function (p) {
        var cell = el('div', 'qq-photo' + (p.id in s.photos ? ' is-on' : ''));
        var img = el('img'); img.src = p.thumbUrl || p.url; img.alt = p.phase ? p.phase + ' photo' : 'Customer photo'; img.loading = 'lazy';
        var pick = button(p.id in s.photos ? 'Remove' : 'Add', 'ui-btn-quiet ui-btn-sm', function () {
          if (p.id in s.photos) delete s.photos[p.id];
          else if (Object.keys(s.photos).length >= QQ.MAX_PHOTOS) { toast('Up to ' + QQ.MAX_PHOTOS + ' photos fit on the photo page.', 'warn'); return; }
          else s.photos[p.id] = '';
          renderEditor();
        });
        cell.appendChild(img); cell.appendChild(pick);
        if (p.id in s.photos) {
          var cap = input('text', 'ui-input ui-input-sm', { 'aria-label': 'Photo caption', placeholder: 'Caption', maxlength: '160' });
          cap.value = s.photos[p.id];
          cap.addEventListener('input', function () { s.photos[p.id] = cap.value; refresh(); });
          cell.appendChild(cap);
        }
        grid.appendChild(cell);
      });
      body.appendChild(grid);
    }

    // Totals, wording check, errors
    var tot = el('div', 'qq-totals ui-panel'); tot.id = 'qqTotals';
    body.appendChild(tot);
    var warn = el('div', 'qq-alert'); warn.id = 'qqWarn'; warn.setAttribute('role', 'status');
    body.appendChild(warn);

    var actions = el('div', 'qq-actions');
    actions.appendChild(button('Preview PDF', 'btn btn-ghost', previewLocal));
    var saveBtn = button('Save quote', 'btn btn-ghost', function () { save(false); });
    saveBtn.id = 'qqSave';
    actions.appendChild(saveBtn);
    var sendBtn = button('Save and open send screen', 'btn btn-orange', function () { save(true); });
    sendBtn.id = 'qqSaveSend';
    actions.appendChild(sendBtn);
    body.appendChild(actions);
    var prev = el('iframe', 'qq-preview'); prev.id = 'qqPreview'; prev.hidden = true;
    prev.setAttribute('sandbox', ''); prev.setAttribute('title', 'Proposal preview');
    body.appendChild(prev);
    refresh();
  }

  function refresh() {
    var s = state;
    if (s.two) { refreshTwo(); return; }
    var model = QQ.buildModel(inputForModel());
    var t = model.totals;
    var terms = $('qqTerms');
    var locked = model.terms.locked;
    if (terms) {
      terms.readOnly = locked;
      // Typed terms are kept while they are locked, and come back if the price drops.
      if (!s.termsEdited) s.termsText = model.terms.text;
      if (locked || document.activeElement !== terms) terms.value = locked ? model.terms.text : s.termsText;
      $('qqTermsDefault').hidden = locked;
      $('qqTermsLimit').hidden = !locked || s.ins || model.terms.kind === 'unclear';
    }
    var tot = $('qqTotals');
    if (tot) {
      tot.textContent = '';
      var rows = [];
      if (t.taxNote) rows.push([t.taxNote, '']);
      else if (t.taxPct > 0) { rows.push(['Subtotal', QQ.fmtCents(t.baseSubtotalCents)]); rows.push(['Sales tax (' + t.taxPct + '%)', QQ.fmtCents(t.baseTaxCents)]); }
      rows.push([t.taxNote ? 'Total before sales tax' : 'Total', QQ.fmtCents(t.baseTotalCents)]);
      if (t.options.length) { rows.push(['Option(s)', QQ.fmtCents(t.optionTotalCents)]); rows.push(['Total with option', QQ.fmtCents(t.totalWithOptionCents)]); }
      if (model.terms.depositCents > 0) rows.push([model.terms.kind === 'schedule' ? 'Due before work begins' : 'Deposit to schedule', QQ.fmtCents(model.terms.depositCents)]);
      rows.forEach(function (r) {
        var row = el('div', 'qq-kv');
        row.appendChild(el('span', 'qq-k', r[0]));
        row.appendChild(el('span', 'qq-v ui-money', r[1]));
        tot.appendChild(row);
      });
    }
    var warn = $('qqWarn');
    if (warn) {
      warn.textContent = '';
      var errs = QQ.validate(s).filter(function (e) { return !/^Add at least one line/.test(e) || !hasAnyRow(); });
      var hits = QQ.scanForbidden(QQ.customerText(model));
      hits.forEach(function (h) { errs.push('Change "' + h.word + '": ' + h.hint + '.'); });
      if (s.kind.unread) errs.unshift(UNREAD);
      errs.forEach(function (e) { warn.appendChild(el('div', 'ui-hint qq-warn', e)); });
      s.blocked = errs.length > 0;
      // Not a blocker: the Ohio deposit limit could not be checked, or the terms are left off.
      if (model.terms.warning) warn.appendChild(el('div', 'ui-hint qq-warn', model.terms.warning));
    }
  }
  function refreshTwo() {
    var TO = window.NBDTwoOptions, model = TO.buildModel(twoInput()), tot = $('qqTotals'), warn = $('qqWarn');
    window.NBDTwoOptionEditor.terms(model);
    if (tot) {
      tot.textContent = '';
      model.options.forEach(function (o, i) {
        var row = el('div', 'qq-kv');
        row.appendChild(el('span', 'qq-k', o.name || 'Option ' + (i + 1)));
        row.appendChild(el('span', 'qq-v ui-money', o.cents == null ? '' : QQ.fmtCents(o.cents)));
        tot.appendChild(row);
      });
    }
    if (!warn) return;
    warn.textContent = '';
    // Nothing typed yet is not a mistake: the reminders start once a box has something in it.
    var began = state.two.options.some(function (o) { return o.name.trim() || o.price.trim(); });
    var errs = twoErrors(model);
    state.blocked = errs.length > 0;
    if (began) errs.forEach(function (e) { warn.appendChild(el('div', 'ui-hint qq-warn', e)); });
  }
  function hasAnyRow() { return state.lines.some(function (l) { return [l.text, l.price, l.qty, l.unitPrice].some(function (v) { return String(v || '').trim(); }); }); }

  function previewLocal() {
    var TO = window.NBDTwoOptions, f = $('qqPreview');
    f.srcdoc = state.two ? TO.renderHtml(TO.buildModel(twoInput())) : QQ.renderHtml(QQ.buildModel(inputForModel()));
    f.hidden = false;
    f.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ── save ───────────────────────────────────────────────────────────────
  async function save(thenSend) {
    if (window.NBDRole && !window.NBDRole.guard()) return;
    var s = state, TO = window.NBDTwoOptions;
    var build = function () { return s.two ? TO.buildModel(twoInput()) : QQ.buildModel(inputForModel()); };
    var model = build();
    var errs = s.two ? twoErrors(model) : QQ.validate(s);
    if (s.kind.unread) errs.unshift(UNREAD);
    if (errs.length) { toast(errs[0], 'error'); refresh(); return; }
    var hits = s.two ? [] : QQ.scanForbidden(QQ.customerText(model));
    if (hits.length) { toast('Change "' + hits[0].word + '" before saving: ' + hits[0].hint + '.', 'error'); refresh(); return; }
    var u = window.auth && window.auth.currentUser;
    if (!u || !window.db) { toast('Sign in again, then try once more.', 'error'); return; }
    // Both save buttons wait for the write: a second press before s.estId was
    // set made a second quote document.
    var btns = [$('qqSaveSend'), $('qqSave')].filter(Boolean);
    btns.forEach(function (b) { b.disabled = true; });
    try {
      var ref = s.estId ? window.doc(window.db, 'estimates', s.estId) : window.doc(window.collection(window.db, 'estimates'));
      if (!s.number) s.number = QQ.quoteNumber(model.customer.crmId, model.quoteDate, ref.id);
      model = build();
      var ids = Object.keys(s.photos), extra = { photoIds: ids, photoCaptions: ids.map(function (id) { return s.photos[id]; }) };
      var rec = (s.two ? TO : QQ).toEstimateRecord(model, extra);
      if (s.picked) TO.scopeOnLine(rec);
      rec.leadId = window._customerId || null;
      if (isNbd() && (s.taxHeld || rec.taxToConfirm === true)) {
        rec.heldTax = s.heldState || true;
        // Its price or address changed: papers made before this save are out of date (held-tax.js stamp).
        if (window.NBDHeldTax) Object.assign(rec, window.NBDHeldTax.stamp(s.heldKey, QQ.moneyKey(rec), QQ.customerFromLead(s.lead).address, s.lead));
      }
      rec.updatedAt = window.serverTimestamp();
      var ER = window.NBDEstimateRecord, prev = null;   // signed = locked, and the change log (flag estimateRecord)
      if (s.estId) {
        if (ER) prev = await ER.beforeSave(s.estId);
        var patch = s.two ? TO.updatePatch(rec) : QQ.updatePatch(rec, s.savedMoney);
        // Back to one price: the two options it had come off with it.
        if (s.hadTwo && !s.two && !s.picked) patch['quickQuote.twoOptions'] = null;
        if (s.hadTwo && !s.picked) await writeUnpicked(ref, patch);
        else await window.updateDoc(ref, patch);
      } else {
        rec.userId = u.uid;
        var cid = (window._userClaims || {}).companyId;
        if (cid) rec.companyId = cid;
        rec.createdAt = window.serverTimestamp();
        await window.setDoc(ref, rec);
        s.estId = ref.id;
      }
      if (ER) ER.afterSave({ id: ref.id, prev: prev, next: rec });
      var repriced = s.paidCents > 0 && QQ.moneyKey(rec) !== s.savedMoney;
      s.savedMoney = QQ.moneyKey(rec);
      if (rec.heldTaxKey) s.heldKey = rec.heldTaxKey;
      s.hadTwo = !!s.two || !!s.picked;
      if (!s.picked) s.savedTwo = s.two ? TO.read(rec) : null;
      s.opened = snap();
      toast('Quote saved: ' + (s.two ? TO.priceWords(model) : QQ.fmtCents(model.totals.baseTotalCents))
        + (repriced ? '. The customer already paid ' + QQ.fmtCents(s.paidCents) + ' on the earlier price.' : ''), repriced ? 'warn' : 'success');
      if (typeof window.loadEstimates === 'function') { try { window.loadEstimates(window._customerId); } catch (_) { /* list refresh is best-effort */ } }
      // "Save quote" closes the sheet so the toast and the refreshed list are
      // what the rep sees (J-006 SWP-020: it stayed open, looking unsaved).
      if (thenSend) openSend(); else close();
    } catch (e) {
      console.error('Quick Quote save failed', e);
      toast('Could not save the quote: ' + ((e && e.message) || 'unknown error'), 'error');
    } finally {
      btns.forEach(function (b) { b.disabled = false; });
    }
  }

  // The customer can pick while this sheet is open. Their pick wins: saving over
  // it would put two prices back on a quote they already answered.
  function writeUnpicked(ref, patch) {
    return window.runTransaction(window.db, async function (tx) {
      var snap = await tx.get(ref), now = snap.exists() ? snap.data() : null;
      if (now && window.NBDTwoOptions.isPicked(now)) throw new Error('the customer picked an option while this was open. Close it and open the quote again to see their pick.');
      tx.update(ref, patch);
    });
  }

  // What was typed in this sheet: a pick goes on the saved quote, so unsaved changes are saved first.
  function snap() { var s = state; return JSON.stringify([s.two || s.lines, s.options, s.quoteDate, s.validThrough, s.intro, s.photos, s.color, s.scope, s.taxOn, s.taxPct]); }
  async function recordPick(o, words) {
    if (window.NBDRole && !window.NBDRole.guard()) return;
    var ask = window.nbdConfirm || function (m) { return Promise.resolve(window.confirm(m)); };
    if (snap() !== state.opened) { toast('Save your changes first, then record the pick.', 'warn'); return; }
    if (state.picking || (await ask(words)) !== true) return;
    state.picking = true;
    var leadId = window._customerId, r = await call({ action: 'pick', quoteId: state.estId, optionId: o.id, cents: o.cents });
    state.picking = false;
    if (!r.ok) { toast(r.status ? r.error : 'No connection, so this may not have saved. Open the quote again to check.', 'error'); return; }
    if (r.data.jobValueSet) {
      var v = { jobValue: o.cents / 100, primaryEstimateId: state.estId }, jv = document.getElementById('infoJobValue');
      [window._currentLead, window._leadDoc].forEach(function (l) { if (l) Object.assign(l, v); });
      if (jv) jv.textContent = '$' + v.jobValue.toLocaleString();
    }
    close();
    toast('Pick recorded: ' + o.name + ', ' + QQ.fmtCents(o.cents) + (r.data.held ? '. The job value stayed as it was, because other work on this job is signed or out to be signed.' : ''), 'success');
    if (typeof window.loadEstimates === 'function') { try { await window.loadEstimates(leadId); } catch (_) { /* list refresh is best-effort */ } }
    if (typeof window.loadTimeline === 'function') { try { await window.loadTimeline(leadId, window._leadDoc); } catch (_) { /* same */ } }
  }

  // ── server calls ───────────────────────────────────────────────────────
  async function call(body) {
    var u = window.auth && window.auth.currentUser;
    if (!u) return { ok: false, status: 401, error: 'Sign in again.' };
    var headers = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await u.getIdToken()) };
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 100000) : null;
    try {
      var res = await fetch(FUNCTIONS_BASE + '/quickQuote', { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      var data = (await res.json().catch(function () { return null; })) || {};
      if (!res.ok) return { ok: false, status: res.status, code: data.code || null, error: data.error || ('HTTP ' + res.status) };
      return { ok: true, data: data };
    } catch (e) {
      return { ok: false, status: 0, error: 'No connection. Nothing was sent.' };
    } finally { if (timer) clearTimeout(timer); }
  }

  // ── send screen ────────────────────────────────────────────────────────
  async function openSend() {
    var body = $('qqBody');
    body.textContent = '';
    body.appendChild(el('div', 'ui-hint', 'Making the PDF…'));
    var r = await call({ action: 'preview', quoteId: state.estId });
    body.textContent = '';
    if (!r.ok) {
      body.appendChild(el('div', 'ui-hint qq-warn', r.error));
      body.appendChild(button('Back to the quote', 'btn btn-ghost', renderEditor));
      return;
    }
    renderSend(r.data);
  }

  function renderSend(p) {
    var body = $('qqBody');
    body.textContent = '';
    var hdr = el('div', 'qq-send ui-panel');
    [['From', p.from || 'No sending address is set up'], ['Reply-to', p.replyTo || ''], ['To', p.to || 'No email on the record']].forEach(function (kv) {
      if (!kv[1]) return;
      var row = el('div', 'qq-kv' + (kv[0] === 'From' ? ' qq-from' : ''));
      row.appendChild(el('span', 'qq-k', kv[0]));
      row.appendChild(el('span', 'qq-v', kv[1]));
      hdr.appendChild(row);
    });
    if (p.from) {
      hdr.appendChild(el('div', 'ui-hint', 'The CRM sends this through its own mail service using the From address above, not through the iCloud Mail app, so it will not show in iCloud\u2019s Sent folder.'
        + (p.replyTo ? ' Replies come back to ' + p.replyTo + '.' : '')));
    }
    body.appendChild(hdr);

    var subj = input('text', 'ui-input', { 'aria-label': 'Subject', maxlength: '200' }); subj.value = p.subject || '';
    body.appendChild(field('Subject', subj));
    var msg = el('textarea', 'ui-input qq-text'); msg.rows = 9; msg.maxLength = 5000; msg.value = p.text || '';
    body.appendChild(field('Message', msg));

    var att = el('div', 'qq-kv');
    att.appendChild(el('span', 'qq-k', 'Attached'));
    var a = el('a', 'qq-v', (p.pdfName || 'Proposal.pdf') + (p.pdfBytes ? ' (' + Math.max(1, Math.round(p.pdfBytes / 1024)) + ' KB)' : ''));
    if (p.pdfUrl) { a.href = p.pdfUrl; a.target = '_blank'; a.rel = 'noopener'; }
    att.appendChild(a);
    body.appendChild(att);

    // Two options: nothing to pay yet, and the customer's own page goes in as it sends.
    if (p.twoOptions) {
      var both = el('div', 'ui-panel');
      p.twoOptions.options.forEach(function (o) {
        var line = el('div', 'qq-kv');
        line.appendChild(el('span', 'qq-k', o.name)); line.appendChild(el('span', 'qq-v ui-money', QQ.fmtCents(o.cents)));
        both.appendChild(line);
      });
      both.appendChild(el('div', 'ui-hint', 'The link to the customer\u2019s page, where they pick, is added to this email when it sends. A card link can be made after they pick.'));
      body.appendChild(both);
    }
    if (p.terms && p.terms.kind === 'unclear') body.appendChild(el('div', 'ui-hint qq-warn', p.terms.warning));

    // Card payment link
    var link = p.paymentLink;
    var payBox = el('div', 'qq-pay ui-panel');
    payBox.appendChild(el('div', 'ui-eyebrow', 'Card payment link'));
    var include = input('checkbox', '', { id: 'qqIncludeLink' });
    include.checked = !!link;
    include.disabled = !link;
    if (link) {
      payBox.appendChild(el('div', 'qq-v', 'Link ready: ' + QQ.fmtCents(link.amountCents) + ' on a debit card, ' + QQ.fmtCents(link.totalCents) + ' on a credit card' + (link.livemode ? '' : ' (Stripe test mode)')));
    } else if (p.linkStale && !p.kyInsurance && (p.linkChoices || []).length) {
      payBox.appendChild(el('div', 'ui-hint qq-warn', 'The quote changed after the last link was made, so that link will not be sent. Make a new one.'));
    }
    if (p.kyInsurance) {
      payBox.appendChild(el('div', 'ui-hint', 'Kentucky insurance job: nothing is due at signing, so this quote goes out with no payment link.'));
    } else if (!p.linkMode || !p.linkMode.allowed) {
      payBox.appendChild(el('div', 'ui-hint', p.linkMode && p.linkMode.reason === 'live_links_off'
        ? 'Stripe is on a live key and live Quick Quote links are off, so no link can be made here yet.'
        : (p.linkMode && p.linkMode.message) || 'Stripe is not set up, so no link can be made.'));
    } else if ((p.linkChoices || []).length) {
      var sel = el('select', 'ui-input'); sel.setAttribute('aria-label', 'Payment link amount');
      p.linkChoices.forEach(function (c) {
        var o = el('option', '', c.label + ': ' + QQ.fmtCents(c.amountCents) + (c.feeCents ? ' (+ ' + QQ.fmtCents(c.feeCents) + ' on a credit card)' : ''));
        o.value = c.choice; sel.appendChild(o);
      });
      payBox.appendChild(sel);
      payBox.appendChild(button(p.linkMode.livemode ? 'Make card link' : 'Make test card link', 'btn btn-ghost btn-sm', async function () {
        var r = await call({ action: 'link', quoteId: state.estId, choice: sel.value });
        if (!r.ok) { toast(r.error, 'error'); return; }
        toast('Card link made' + (r.data.paymentLink.livemode ? '' : ' in Stripe test mode') + '.', 'success');
        openSend();
      }));
    }
    // Ohio's 10% limit over $25,000, or no clear state (quick-quote.js limitText).
    if (p.linkLimit && p.linkMode && p.linkMode.allowed && !p.kyInsurance) payBox.appendChild(el('div', 'ui-hint qq-warn', p.linkLimit));
    var incLbl = el('label', 'qq-check', 'Put the card link in the email');
    incLbl.setAttribute('for', 'qqIncludeLink');
    var incRow = el('div', 'qq-tax'); incRow.appendChild(include); incRow.appendChild(incLbl);
    payBox.appendChild(incRow);
    if (!p.twoOptions) body.appendChild(payBox);

    var err = el('div', 'qq-alert'); err.setAttribute('role', 'status');
    body.appendChild(err);
    var actions = el('div', 'qq-actions');
    actions.appendChild(button('Back to the quote', 'btn btn-ghost', renderEditor));
    if (p.to && p.from) {
      var send = button('Send to ' + p.to, 'btn btn-orange', async function () {
        if (window.NBDRole && !window.NBDRole.guard()) return;
        send.disabled = true;
        err.textContent = '';
        var r = await call({ action: 'send', quoteId: state.estId, from: p.from, to: p.to, subject: subj.value, message: msg.value, includeLink: include.checked && !!link });
        send.disabled = false;
        if (!r.ok) { err.appendChild(el('div', 'ui-hint qq-warn', r.error)); return; }
        toast('Sent from ' + r.data.from + ' to ' + r.data.to + '.', 'success');
        if (typeof window.loadEstimates === 'function') { try { window.loadEstimates(window._customerId); } catch (_) { /* best-effort */ } }
        close();
      });
      actions.appendChild(send);
    }
    body.appendChild(actions);
  }

  // ── entry points ───────────────────────────────────────────────────────
  var opening = false;
  /** Open a new quote, or an existing quick quote by its estimate record. */
  window.openQuickQuote = function (rec) {
    if (window.NBDRole && !window.NBDRole.guard()) return;
    if (!QQ) QQ = window.NBDQuickQuote || null;
    var SL = window.ScriptLoader, canLoad = SL && typeof SL.load === 'function';
    if (!QQ && canLoad) {
      SL.load(LOGIC_SRC).then(function () {
        QQ = window.NBDQuickQuote || null;
        if (QQ) withTwo(rec);
        else toast('Quick Quote did not load. Refresh the page.', 'error');
      }, function () { toast('Quick Quote did not load. Refresh the page.', 'error'); });
      return;
    }
    if (!QQ) { toast('Quick Quote did not load. Refresh the page.', 'error'); return; }
    return withTwo(rec);
  };
  function withTwo(rec) {
    var SL = window.ScriptLoader;
    if (window.NBDTwoOptionEditor || !(twoFlag() || twoSaved(rec))) return openNow(rec);
    var lost = function () {
      // A one-price quote opens without them. A quote that has two options can't: it would show as empty.
      if (twoSaved(rec)) toast('This quote did not load. Refresh the page.', 'error'); else return openNow(rec);
    };
    if (!SL || typeof SL.load !== 'function') return lost();
    return SL.load(TWO_SRC[0]).then(function () { return SL.load(TWO_SRC[1]); }).then(function () { return window.NBDTwoOptionEditor ? openNow(rec) : lost(); }, lost);
  }
  async function openNow(rec) {
    var lead = window._currentLead || window._leadDoc || null;
    if (!lead || !window._customerId) { toast('The customer is still loading. Try again in a moment.', 'warn'); return; }
    if (opening) return;
    opening = true;
    var kind, who = window._customerId;
    try {
      kind = await kindFor(lead);
      if (rec && (rec.taxToConfirm === true || rec.heldTax) && !window.NBDHeldTax && window.ScriptLoader && isNbd()) {
        await window.ScriptLoader.load('/pro/js/held-tax.js?v=1');
        if (!window.NBDHeldTax) throw new Error('held-tax.js');   // the loader answers the same when a file does not load
      }
    } catch (e) {
      if (!kind) throw e;
      toast('Quick Quote did not load. Refresh the page.', 'error');   // never at the old rate
      return;
    } finally { opening = false; }
    if (window._customerId !== who) return;   // the page moved to another customer meanwhile
    var d = QQ.defaultDates();
    var base = { lines: blankRows(3), options: blankRows(1), taxOn: false, taxPct: '', quoteDate: d.quoteDate, validThrough: d.validThrough, intro: '', color: '', scope: '', termsText: '', termsEdited: false, number: '', photos: {} };
    var from = rec && rec.type === 'quick_quote' ? fromRecord(rec) : {};
    if (twoSaved(rec)) {
      var was = window.NBDTwoOptions.read(rec);
      Object.assign(from, { two: window.NBDTwoOptionEditor.fromRecord(rec), picked: was && was.picked, hadTwo: true, savedTwo: was, wasSent: !!(rec.sentAt || rec.sharedWithHomeowner), signed: rec.signatureStatus === 'signed' });
      if (from.two) from.lines = blankRows(3);
    }
    state = Object.assign(base, from, { estId: (rec && rec.id) || null, savedMoney: rec && rec.id ? QQ.moneyKey(rec) : null,
      paidCents: (rec && rec.quickQuote && rec.quickQuote.paid && Number(rec.quickQuote.paid.amountCents)) || 0, lead: lead, kind: kind, ky: kind.ky, ins: kind.insurance,
      out: !!(rec && rec.id) && /^(sent|viewed|signed)$/.test(String(rec.signatureStatus || '')) });
    if (!state.quoteDate) state.quoteDate = d.quoteDate;
    if (!state.validThrough) state.validThrough = d.validThrough;
    state.opened = snap();
    shell();
    renderEditor();
    window.nbdModal.open('qqModal', { static: true });
  }

  // Buttons use data-action="openQuickQuote": the customer page's own
  // delegate (customer-tasks-ui.js _nbdCustomerActionDispatch) calls it, so
  // no listener of our own (that would open it twice).

  // Job Templates "Send" hand-off (2026-12-14, J-021; job-templates-ui.js
  // sendViaQuickQuote). The dashboard leaves the template quote's customer
  // lines in sessionStorage and opens this customer's page; once the
  // customer has loaded, they open here as a NEW quick quote (no id), so
  // saving makes a quick quote and never writes over the template estimate.
  // One use: read and removed at once. Only for this customer, and only for
  // ten minutes.
  var PREFILL_SLOT = 'nbd_qq_prefill_v1';
  function takePrefill() {
    var raw = null;
    try {
      raw = window.sessionStorage && window.sessionStorage.getItem(PREFILL_SLOT);
      if (raw) window.sessionStorage.removeItem(PREFILL_SLOT);
    } catch (_) { return null; }
    if (!raw) return null;
    var p = null;
    try { p = JSON.parse(raw); } catch (_) { return null; }
    if (!p || !p.rec || p.rec.type !== 'quick_quote' || !p.leadId) return null;
    if (!(Date.now() - Number(p.at) < 10 * 60 * 1000)) return null;
    return { leadId: String(p.leadId), rec: { type: 'quick_quote', quickQuote: p.rec.quickQuote || {} } };
  }
  var prefill = takePrefill();
  if (prefill) {
    var tries = 0;
    (function waitForCustomer() {
      var ready = window._customerId && (window._currentLead || window._leadDoc) && window.nbdModal;
      if (ready) {
        if (String(window._customerId) === prefill.leadId) window.openQuickQuote(prefill.rec);
        return;
      }
      if (++tries < 100) setTimeout(waitForCustomer, 300);
    })();
  }
})();
