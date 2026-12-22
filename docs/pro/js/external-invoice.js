/**
 * external-invoice.js — invoices made outside the CRM, linked into A/R
 * (Joe, 2026-12-16, board J-024).
 *
 * Joe's bug log: "Won — has no invoice yet. Create Invoice" fired on jobs he
 * had billed outside the CRM, and there was no way to link that invoice. Edit
 * Info's "Invoiced outside the CRM" fields (customer-stage-invoice.js) stop
 * the nudge, but they live on the lead, so the money never reached A/R or
 * Money → Collections.
 *
 * "Link outside invoice" (customer page → Invoices & Payments) writes the
 * invoice into the SAME invoices collection as every CRM invoice, marked
 * source:'external', so Total Owed, Money's A/R tiles and Collections queue,
 * Record payment and the won-stage check all see it with no reader of their
 * own:
 *   { source:'external', externalNumber, externalKey, invoiceNumber,
 *     externalAmountCents, total, balanceDue (dollars, the collection's
 *     shape, = externalAmountCents / 100), amountPaid:0, payments:[],
 *     status:'sent', invoiceDate 'YYYY-MM-DD', dueDate (Date | null),
 *     externalPdfUrl (https | null), leadId, jobId, customerName,
 *     companyId, createdBy, createdAt, updatedAt }
 * Money math is in cents (externalAmountCents); total / balanceDue are that
 * figure in dollars because every invoice reader already reads them.
 *
 * One invoice, once (dedupe):
 *   - Linking reads the customer's invoices first. The same number (case,
 *     spaces and a leading # ignored) already on that customer, linked or a
 *     CRM invoice, is the same invoice: nothing new is written.
 *   - The doc id is ext_<leadId>_<NUMBER>, so two taps race to ONE doc.
 *   - A CRM invoice made later for the job (invoice-pipeline.js
 *     planJobInvoice) opens the linked one when it bills the whole job, or
 *     credits it, the way it treats any earlier invoice on the job.
 *   - A CRM invoice that turns up later with the same number on the same
 *     customer (a Stripe invoice mirrored in by the ledger) shadows the
 *     linked one: shadowedExternalIds() drops the linked copy from Money's
 *     A/R and the customer's Total Owed, so it is counted once.
 *
 * Aging: days past the due date; a linked invoice with no due date ages from
 * its invoice date (due on receipt). Buckets: current, 1–30, 31–60, 61–90,
 * over 90 days past due.
 *
 * Nothing here sends anything to anyone: no email, no text, no Stripe call,
 * no reminder. The server's overdue task (functions/invoice-overdue-logic.js)
 * skips linked invoices too, so linking an old invoice starts nothing.
 *
 * Pure half exported for tests (module.exports); browser half: openLinkSheet.
 */
(function (root) {
  'use strict';

  var NUMBER_MAX = 40;
  var URL_MAX = 2000;
  var MAX_CENTS = 10000000000; // $100,000,000.00, the Edit Info field's ceiling
  var DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };

  // ── Pure half ─────────────────────────────────────────────────────────

  /** The comparable form of an invoice number: trimmed, upper case, one space, no leading '#'. '' when empty. */
  function numberKey(s) {
    return String(s == null ? '' : s).trim().replace(/^#\s*/, '').replace(/\s+/g, ' ').toUpperCase().slice(0, NUMBER_MAX);
  }

  function dayParts(s) {
    var m = DAY_RE.exec(String(s || ''));
    if (!m) return null;
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    var dt = new Date(y, mo - 1, d, 12, 0, 0);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  /** 'YYYY-MM-DD' → a Date at local noon (no day slip in any US zone), or null. */
  function dayDate(s) { return dayParts(s); }

  /** An https link with a host, or ''. Never javascript:, data:, http: or a relative path. */
  function safePdfUrl(s) {
    var v = String(s == null ? '' : s).trim();
    if (!v || v.length > URL_MAX) return '';
    if (!/^https:\/\/[^\s/?#]+\.[^\s/?#]+(?:[/?#][^\s]*)?$/i.test(v)) return '';
    return v;
  }

  /**
   * The sheet's values → { value: { number, key, amountCents, invoiceDate, dueDate, pdfUrl } } | { error, field }.
   * Amount in dollars as typed ('1,250.00', '$1250'); stored in cents.
   */
  function normalizeLink(v) {
    v = v || {};
    var number = String(v.number == null ? '' : v.number).trim();
    var key = numberKey(number);
    if (!key) return { error: 'Enter the invoice number.', field: 'number' };
    if (number.length > NUMBER_MAX) return { error: 'The invoice number is too long (' + NUMBER_MAX + ' characters at most).', field: 'number' };
    var raw = String(v.amount == null ? '' : v.amount).replace(/[$,\s]/g, '');
    if (!raw) return { error: 'Enter the invoice amount.', field: 'amount' };
    if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(raw)) return { error: 'The amount must be a dollar amount, like 1250.00.', field: 'amount' };
    // Cents from the digits, not from a float (0.29 * 100 is 28.999…).
    var parts = raw.split('.');
    var cents = Number(parts[0] || '0') * 100 + Number(((parts[1] || '') + '00').slice(0, 2));
    if (!(cents > 0)) return { error: 'The amount must be more than $0.', field: 'amount' };
    if (cents >= MAX_CENTS) return { error: 'The amount is too large.', field: 'amount' };
    var invoiceDate = String(v.invoiceDate == null ? '' : v.invoiceDate).trim();
    if (!invoiceDate) return { error: 'Enter the invoice date.', field: 'invoiceDate' };
    if (!dayParts(invoiceDate)) return { error: 'The invoice date isn’t a real date.', field: 'invoiceDate' };
    var dueDate = String(v.dueDate == null ? '' : v.dueDate).trim();
    if (dueDate && !dayParts(dueDate)) return { error: 'The due date isn’t a real date.', field: 'dueDate' };
    if (dueDate && dueDate < invoiceDate) return { error: 'The due date is before the invoice date.', field: 'dueDate' };
    var pdfRaw = String(v.pdfUrl == null ? '' : v.pdfUrl).trim();
    var pdfUrl = safePdfUrl(pdfRaw);
    if (pdfRaw && !pdfUrl) return { error: 'The PDF link must be a full https:// address.', field: 'pdfUrl' };
    return { value: { number: number, key: key, amountCents: cents, invoiceDate: invoiceDate, dueDate: dueDate || '', pdfUrl: pdfUrl } };
  }

  /** The doc id a linked invoice is written at: ext_<leadId>_<NUMBER> (+ _2, _3 … when that id is taken). */
  function docIdFor(leadId, key, n) {
    var lid = String(leadId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128);
    var k = numberKey(key).replace(/[^A-Z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, NUMBER_MAX) || 'X';
    return 'ext_' + lid + '_' + k + (n > 1 ? '_' + n : '');
  }

  /**
   * The invoices doc for a link. v: normalizeLink's value. ctx: { leadId,
   * jobId, companyId, uid, customerName, now }. A new invoice carries no money
   * (the /invoices create rule): status 'sent', nothing paid.
   */
  function buildDoc(v, ctx) {
    ctx = ctx || {};
    var now = ctx.now || new Date();
    var dollars = v.amountCents / 100;
    var jobId = (typeof ctx.jobId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(ctx.jobId)) ? ctx.jobId : null;
    return {
      source: 'external',
      externalNumber: v.number,
      externalKey: v.key,
      invoiceNumber: v.number,
      description: 'Invoice ' + v.number,
      externalAmountCents: v.amountCents,
      total: dollars,
      balanceDue: dollars,
      amountPaid: 0,
      payments: [],
      status: 'sent',
      invoiceDate: v.invoiceDate,
      dueDate: v.dueDate ? dayDate(v.dueDate) : null,
      externalPdfUrl: v.pdfUrl || null,
      leadId: ctx.leadId || null,
      jobId: jobId,
      customerName: String(ctx.customerName || '').slice(0, 120),
      companyId: ctx.companyId || ctx.uid || null,
      createdBy: ctx.uid || null,
      createdAt: now,
      updatedAt: now,
    };
  }

  function isExternal(inv) { return !!inv && inv.source === 'external'; }
  function isDead(inv) { return !inv || inv.deleted === true || !!inv.deletedAt || !!DEAD[String(inv.status || '').toLowerCase()]; }

  /** Every number an invoice is known by, as keys (linked number, CRM number, filed NBD-500, Stripe number). */
  function numberKeysOf(inv) {
    if (!inv) return [];
    var pp = (inv.paper && typeof inv.paper === 'object') ? inv.paper : {};
    var out = [];
    [inv.externalNumber, inv.invoiceNumber, inv.nbdInvoiceNumber, inv.stripeInvoiceNumber, pp.invoice && pp.invoice.instanceId]
      .forEach(function (n) { var k = numberKey(n); if (k && out.indexOf(k) < 0) out.push(k); });
    return out;
  }

  /** The customer's live invoice already known by this number (linked or CRM), or null. */
  function findDuplicate(invoices, key) {
    var k = numberKey(key);
    if (!k) return null;
    var list = Array.isArray(invoices) ? invoices : [];
    for (var i = 0; i < list.length; i++) {
      var inv = list[i];
      if (isDead(inv)) continue;
      if (numberKeysOf(inv).indexOf(k) >= 0) return inv;
    }
    return null;
  }

  /**
   * Linked invoices that are a second copy of another live invoice on the same
   * customer with the same number → { id: true }. A CRM invoice always wins; of
   * two linked copies the first one stays. Counted once in A/R.
   */
  function shadowedExternalIds(invoices) {
    var list = (Array.isArray(invoices) ? invoices : []).filter(function (inv) { return inv && !isDead(inv) && inv.leadId; });
    var out = {};
    var crmKeys = {};
    list.forEach(function (inv) {
      if (isExternal(inv)) return;
      numberKeysOf(inv).forEach(function (k) { crmKeys[inv.leadId + '|' + k] = true; });
    });
    var seen = {};
    list.forEach(function (inv) {
      if (!isExternal(inv) || !inv.id) return;
      var k = numberKey(inv.externalNumber || inv.invoiceNumber);
      if (!k) return;
      var key = inv.leadId + '|' + k;
      if (crmKeys[key] || seen[key]) { out[inv.id] = true; return; }
      seen[key] = true;
    });
    return out;
  }

  /** The date a past-due count starts from: the due date; a linked invoice with none, its invoice date. */
  function agingDueOf(inv) {
    if (!inv) return null;
    if (inv.dueDate != null && inv.dueDate !== '') return inv.dueDate;
    if (isExternal(inv)) return dayDate(inv.invoiceDate);
    return null;
  }

  /** Days past due → current | d1_30 | d31_60 | d61_90 | d91_plus. */
  function ageBucket(days) {
    var n = Number(days) || 0;
    return n <= 0 ? 'current' : n <= 30 ? 'd1_30' : n <= 60 ? 'd31_60' : n <= 90 ? 'd61_90' : 'd91_plus';
  }

  // ── Browser half ──────────────────────────────────────────────────────
  function w() { return root || {}; }
  function toast(m, k) { if (typeof w().showToast === 'function') w().showToast(m, k || 'info'); }
  function money(c) { return '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function uid() {
    var W = w();
    return (W.auth && W.auth.currentUser && W.auth.currentUser.uid) || (W._auth && W._auth.currentUser && W._auth.currentUser.uid)
      || (W._user && W._user.uid) || '';
  }
  function db() { var W = w(); return W.db || W._db || null; }

  // The customer's invoices this user may read: the panel's own scope
  // (customer-tasks-ui.js loadInvoices, mirroring the /invoices read rule).
  async function loadLeadInvoices(leadId) {
    var W = w();
    var c = W._userClaims || {};
    var teamScope = !!(c.companyId && (c.role === 'company_admin' || c.role === 'manager' || c.role === 'viewer' || c.owner === true));
    var ref = W.collection(db(), 'invoices');
    var q = teamScope
      ? W.query(ref, W.where('leadId', '==', leadId), W.where('companyId', '==', c.companyId))
      : W.query(ref, W.where('leadId', '==', leadId), W.where('createdBy', '==', uid()));
    var snap = await W.getDocs(q);
    return snap.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
  }

  /**
   * Check, dedupe and write one link. → { status: 'linked', id } |
   * { status: 'duplicate', invoice } | { status: 'error', error, field }.
   * deps (tests): { loadInvoices, write(id, doc), now }.
   */
  async function linkInvoice(leadId, values, ctx, deps) {
    deps = deps || {};
    var r = normalizeLink(values);
    if (r.error) return { status: 'error', error: r.error, field: r.field };
    var existing;
    try { existing = await (deps.loadInvoices || loadLeadInvoices)(leadId); }
    catch (e) { return { status: 'error', error: 'Could not check this customer’s other invoices, so nothing was linked. Try again.' }; }
    var dup = findDuplicate(existing, r.value.key);
    if (dup) return { status: 'duplicate', invoice: dup };
    var taken = {};
    (existing || []).forEach(function (inv) { if (inv && inv.id) taken[inv.id] = true; });
    var n = 1;
    while (taken[docIdFor(leadId, r.value.key, n)] && n < 50) n++;
    var id = docIdFor(leadId, r.value.key, n);
    var doc = buildDoc(r.value, Object.assign({}, ctx, { leadId: leadId, now: deps.now || new Date() }));
    await deps.write(id, doc);
    return { status: 'linked', id: id, doc: doc };
  }

  function close() { var s = document.getElementById('xiLinkSheet'); if (s) s.remove(); }

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function row(form, id, label, input, hint) {
    form.appendChild(el('label', { 'for': id, 'class': 'cj-label' }, label));
    input.id = id;
    input.className = 'cj-field';
    form.appendChild(input);
    if (hint) form.appendChild(el('div', { 'class': 'cj-hint' }, hint));
  }

  /**
   * The "Link outside invoice" sheet for this customer. Prefills from Edit
   * Info's outside invoice when it is still awaiting payment. → Promise<boolean>
   * (true once something was linked).
   */
  function openLinkSheet(leadId) {
    var W = w();
    if (!leadId || !db()) return Promise.resolve(false);
    if (((W._userClaims || {}).role || '') === 'viewer') { toast('Viewers can’t link invoices.', 'error'); return Promise.resolve(false); }
    close();
    var lead = (W._currentLead && typeof W._currentLead === 'object' && (!W._customerId || W._customerId === leadId)) ? W._currentLead : {};
    var pre = (lead.externalInvoice && typeof lead.externalInvoice === 'object' && lead.externalInvoice.status !== 'paid') ? lead.externalInvoice : {};
    return new Promise(function (resolve) {
      var ov = el('div', { id: 'xiLinkSheet', 'class': 'xi-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'xiTitle' });
      var form = el('form', { 'class': 'xi-sheet', novalidate: '' });
      form.appendChild(el('div', { id: 'xiTitle', 'class': 'xi-title' }, 'Link an invoice made outside the CRM'));
      form.appendChild(el('div', { 'class': 'cj-hint' }, 'It counts in what this customer owes and in Money → Collections. Nothing is sent to the customer.'));
      var num = el('input', { type: 'text', maxlength: String(NUMBER_MAX), autocomplete: 'off' });
      num.value = pre.number || '';
      row(form, 'xiNumber', 'Invoice #', num);
      var amt = el('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00' });
      amt.value = Number(pre.amountCents) > 0 ? (Number(pre.amountCents) / 100).toFixed(2) : '';
      row(form, 'xiAmount', 'Amount ($)', amt);
      var idt = el('input', { type: 'date' });
      idt.value = pre.date || '';
      row(form, 'xiInvDate', 'Invoice date', idt);
      var due = el('input', { type: 'date' });
      row(form, 'xiDueDate', 'Due date (optional)', due, 'Leave it empty if the invoice had no due date: it then counts as due on the invoice date.');
      var pdf = el('input', { type: 'url', inputmode: 'url', autocomplete: 'off', placeholder: 'https://', maxlength: String(URL_MAX) });
      row(form, 'xiPdf', 'PDF link (optional)', pdf, 'Where the invoice PDF lives, for example its Google Drive link.');
      var msg = el('div', { 'class': 'xi-error', role: 'alert' });
      msg.hidden = true;
      form.appendChild(msg);
      var btns = el('div', { 'class': 'xi-actions' });
      var cancel = el('button', { type: 'button', 'class': 'btn' }, 'Cancel');
      var save = el('button', { type: 'submit', 'class': 'btn btn-orange' }, 'Link invoice');
      btns.appendChild(cancel);
      btns.appendChild(save);
      form.appendChild(btns);
      ov.appendChild(form);
      document.body.appendChild(ov);
      try { num.focus(); } catch (_) {}

      var done = function (v) { close(); resolve(v); };
      cancel.addEventListener('click', function () { done(false); });
      ov.addEventListener('click', function (ev) { if (ev.target === ov) done(false); });
      ov.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') done(false); });
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        msg.hidden = true;
        save.disabled = true;
        var claims = W._userClaims || {};
        var me = uid();
        var res;
        try {
          res = await linkInvoice(leadId, {
            number: num.value, amount: amt.value, invoiceDate: idt.value, dueDate: due.value, pdfUrl: pdf.value,
          }, {
            uid: me,
            companyId: claims.companyId || me,
            jobId: lead.activeJobId || null,
            customerName: [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name || '',
          }, {
            write: function (id, d) { return W.setDoc(W.doc(db(), 'invoices', id), d); },
          });
        } catch (e) {
          res = { status: 'error', error: /permission/i.test(String((e && (e.code || e.message)) || ''))
            ? 'Not linked: you don’t have permission to add invoices for this customer.'
            : 'Could not link the invoice: ' + ((e && e.message) || 'try again') };
        }
        save.disabled = false;
        if (res.status === 'linked') {
          toast('Invoice ' + res.doc.externalNumber + ' (' + money(res.doc.externalAmountCents) + ') linked. Nothing was sent.', 'success');
          done(true);
          return;
        }
        if (res.status === 'duplicate') {
          var d = res.invoice || {};
          var amtC = Math.round((Number(d.total) || 0) * 100);
          msg.textContent = 'This customer already has invoice ' + num.value.trim() + (amtC > 0 ? ' (' + money(amtC) + ')' : '')
            + (isExternal(d) ? ' linked.' : ' in the CRM.') + ' Nothing new was added, so it counts once.';
          msg.hidden = false;
          return;
        }
        msg.textContent = res.error || 'Could not link the invoice.';
        msg.hidden = false;
        var f = { number: num, amount: amt, invoiceDate: idt, dueDate: due, pdfUrl: pdf }[res.field];
        if (f) { try { f.focus(); } catch (_) {} }
      });
    });
  }

  var api = {
    numberKey: numberKey, normalizeLink: normalizeLink, safePdfUrl: safePdfUrl, docIdFor: docIdFor, buildDoc: buildDoc,
    isExternal: isExternal, numberKeysOf: numberKeysOf, findDuplicate: findDuplicate, shadowedExternalIds: shadowedExternalIds,
    agingDueOf: agingDueOf, ageBucket: ageBucket, dayDate: dayDate, linkInvoice: linkInvoice, openLinkSheet: openLinkSheet,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.document) root.NBDExternalInvoice = api;
})(typeof window !== 'undefined' ? window : this);
