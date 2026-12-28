/**
 * job-statement.js — one page a customer can keep: what the job costs, what
 * they have paid, and what is left (2026-12-26, J-056).
 *
 * Before this a customer with a deposit, a second payment and a final invoice
 * had only the separate papers. The customer page's "Statement" button
 * (Invoices & Payments) opens this one in the document viewer, where the rep
 * prints, downloads or shares it. Nothing is sent or saved here.
 *
 * Loaded on demand (NBDCustomerInvoices.statement). Pure half first, exported
 * for tests/job-statement-2026-12-26.test.js.
 *
 * The money rules:
 *   - All cents. Total = the signed price + the change orders approved in writing
 *     (customer-estimate-rows.js changeOrderPlan, the rule the invoice bills by), or what has been
 *     invoiced when that is more (or when nothing carries a signed price). A
 *     saved but unsigned estimate and the lead's job value are never a total.
 *   - A final invoice already takes the deposit off, so the invoices of one
 *     job add up to the job.
 *   - Paid = payment lines net of reversals and refunds, as in Total Paid
 *     (customer-tasks-ui.js paidCentsOf). A bank payment still clearing is
 *     named, never counted.
 *   - Drafts and voided invoices are left out.
 *   - It is a record, not a bill: no due date, no pay link. Ohio and Kentucky
 *     limit when a payment may be asked for; the invoice carries those rules.
 */
(function (root) {
  'use strict';

  var DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
  var METHODS = { check: 'Check', zelle: 'Zelle', cash: 'Cash', card: 'Card', ach: 'Bank transfer', us_bank_account: 'Bank transfer',
    stripe: 'Paid online', apple_pay: 'Paid online', google_pay: 'Paid online', link: 'Paid online', cashapp: 'Cash App' };

  function cents(v) { var n = parseFloat(v); return isFinite(n) ? Math.round(n * 100) : 0; }
  function ms(t) {
    if (!t) return 0;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (typeof t.toDate === 'function') return t.toDate().getTime();
    if (typeof t.seconds === 'number') return t.seconds * 1000;
    // A day with no time is read at noon, so it never prints a day early.
    var d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(t) ? t + 'T12:00:00' : t).getTime();
    return isFinite(d) ? d : 0;
  }
  function money(c) { return (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function day(at) { return at ? new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : ''; }
  function status(inv) { return String((inv && inv.status) || '').toLowerCase(); }

  /** One invoice's money lines, newest rules first; their sum is what was paid on it. */
  function paymentsOf(inv) {
    var out = [], pays = Array.isArray(inv.payments) ? inv.payments : [], gone = {};
    // A reversed payment and its negative line print as neither (functions/reversal-pairs.js: same amount, day and method).
    pays.forEach(function (n, j) {
      if (!n || !(cents(n.amount) < 0)) return;
      for (var i = 0; i < j; i++) {
        var p = pays[i];
        if (p && !gone[i] && cents(p.amount) === -cents(n.amount) && ms(p.at) === ms(n.at) && p.method === n.method) { gone[i] = gone[j] = 1; break; }
      }
    });
    pays.forEach(function (p, i) {
      if (!p || gone[i] || !cents(p.amount)) return;
      out.push({ at: ms(p.at || p.date), label: cents(p.amount) < 0 ? 'Correction' : (METHODS[String(p.method || '').toLowerCase()] || 'Payment'), cents: cents(p.amount) });
    });
    if (!pays.length) {
      var totalC = cents(inv.total != null ? inv.total : inv.amount);
      var paidC = cents(inv.amountPaid) || Math.max(0, totalC - (inv.balanceDue != null ? cents(inv.balanceDue) : (status(inv) === 'paid' ? 0 : totalC)));
      if (paidC > 0) out.push({ at: ms(inv.paidAt), label: 'Payment', cents: paidC });
    }
    (Array.isArray(inv.refunds) ? inv.refunds : []).forEach(function (r) {
      if (r && cents(r.amount) > 0 && !{ failed: 1, canceled: 1, won: 1 }[r.status]) out.push({ at: ms(r.at || r.createdAt), label: 'Refund to you', cents: -cents(r.amount) });
    });
    return out;
  }
  function sum(rows) { return rows.reduce(function (s, r) { return s + r.cents; }, 0); }
  function numberOf(inv) {
    var pp = (inv && inv.paper) || {};
    return String(inv.invoiceNumber || (pp.invoice && pp.invoice.instanceId) || inv.externalNumber || inv.stripeInvoiceNumber || '').trim();
  }

  /**
   * Which job each invoice and estimate belongs to. An invoice made from an
   * estimate shares its job, either way round. With one job (or none), what
   * carries no job is that job's — except a PAID invoice older than the job's
   * signed estimate, which is an earlier job's (the job-billing rule).
   */
  function split(d) {
    var jobs = (d.jobs || []).filter(function (j) { return j && j.id && j.deleted !== true; });
    var ests = (d.estimates || []).filter(function (e) { return e && e.deleted !== true; });
    var invs = (d.invoices || []).filter(function (i) { return i && i.deleted !== true && !i.deletedAt; });
    var estJob = {}, known = {};
    jobs.forEach(function (j) { known[j.id] = 1; });
    ests.forEach(function (e) { if (known[e.jobId]) estJob[e.id] = e.jobId; });
    invs.forEach(function (i) { if (known[i.jobId] && i.estimateId && !estJob[i.estimateId]) estJob[i.estimateId] = i.jobId; });
    var sole = jobs.length < 2 ? (jobs[0] ? jobs[0].id : '') : null;
    var list = jobs.length ? jobs : [{ id: '' }];
    var groups = list.map(function (j) {
      return { id: j.id, title: j.title || '', estimates: ests.filter(function (e) { return (estJob[e.id] || sole) === j.id; }), invoices: [] };
    });
    var loose = [];
    invs.forEach(function (i) {
      var own = known[i.jobId] ? i.jobId : estJob[i.estimateId];
      var g = groups.filter(function (x) { return x.id === (own || sole); })[0];
      var signed = g && !own && status(i) === 'paid' ? signedOf(g.estimates, d) : null;
      if (!g || (signed && ms(i.createdAt) && ms(i.createdAt) < ms(signed.est.createdAt))) loose.push(i); else g.invoices.push(i);
    });
    return { groups: groups, loose: loose };
  }

  /** The signed estimate of one job: the primary one, else the newest. */
  function signedOf(ests, d) {
    var rule = d.signedTotalCents || function () { return null; };
    var hit = ests.map(function (e) { return { est: e, cents: rule(e) }; }).filter(function (x) { return x.cents > 0; })
      .sort(function (a, b) { return ms(b.est.signedAt || b.est.createdAt) - ms(a.est.signedAt || a.est.createdAt); });
    if (!hit.length) return null;
    var primary = hit.filter(function (x) { return d.lead && x.est.id === d.lead.primaryEstimateId; })[0];
    return { est: (primary || hit[0]).est, cents: (primary || hit[0]).cents, count: hit.length };
  }

  /** One job's statement: rows that add up to the total, the payments, what is left. */
  function build(group, d) {
    var signed = signedOf(group.estimates, d);
    var warn = [];
    var rows = [], invoices = [], pays = [], pending = 0, drafts = 0;
    group.invoices.forEach(function (inv) {
      var mine = paymentsOf(inv), paidC = sum(mine), st = status(inv);
      if (inv.id && (d.shadowed || {})[inv.id]) return;
      if (st === 'draft' || (st === 'sending' && !inv.sentAt)) { if (!paidC) { drafts++; return; } }
      if (DEAD[st] && !paidC) return;
      var totalC = DEAD[st] ? paidC : cents(inv.total != null ? inv.total : inv.amount);
      var n = numberOf(inv);
      invoices.push({ at: ms(inv.invoiceDate || inv.sentAt || inv.createdAt || inv.date), label: n ? 'Invoice ' + n : 'Invoice', cents: totalC });
      mine.forEach(function (p) { pays.push(Object.assign({}, p, { invoice: n })); });
      pending += (inv.achPending && Math.round(Number(inv.achPending.amountCents))) || 0;
    });
    (group.outside || []).forEach(function (x) {
      if (!x.amountCents) { warn.push('An outside invoice has no amount, so it is not on the statement.'); return; }
      invoices.push({ at: ms(x.date), label: x.number ? 'Invoice ' + x.number : 'Invoice', cents: x.amountCents });
      if (x.paid) pays.push({ at: 0, label: 'Payment', cents: x.amountCents, invoice: x.number });
    });
    var byDay = function (a, b) { return a.at - b.at; };
    invoices.sort(byDay); pays.sort(byDay);
    var billedC = sum(invoices), totalC = billedC;
    if (signed) {
      rows.push({ label: 'Your signed estimate', cents: signed.cents });
      var co = d.changeOrderPlan ? d.changeOrderPlan(d.lead, { est: signed.est, jobs: d.jobs || [] }) : { bill: [] };
      co.bill.forEach(function (c) { rows.push({ label: 'Change order: ' + c.label, cents: c.cents }); });
      if (d.changeOrderNote && d.changeOrderNote(co)) warn.push(d.changeOrderNote(co));
      totalC = Math.max(sum(rows), billedC);
      if (totalC > sum(rows)) rows.push({ label: 'Added on your invoices', cents: totalC - sum(rows) });
      if (signed.count > 1) warn.push('This job has ' + signed.count + ' signed estimates; the statement uses ' + money(signed.cents) + '. Check the total.');
    }
    var paidC = sum(pays);
    if (drafts) warn.push(drafts + ' draft invoice' + (drafts > 1 ? 's are' : ' is') + ' not on the statement until sent.');
    return { title: group.title, signed: !!signed, rows: rows, invoices: invoices, payments: pays, totalCents: totalC, billedCents: billedC, paidCents: paidC,
      leftCents: Math.max(0, totalC - paidC), overCents: Math.max(0, paidC - totalC), toInvoiceCents: totalC - billedC, pendingCents: pending, warnings: warn };
  }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function color(v, d) { return /^#[0-9a-f]{3,8}$/i.test(String(v || '')) ? v : d; }

  /** The page (NBD Document Standard). `co` = company { name, contact, primary, accent }. */
  function html(s, co, who, now) {
    var P = color(co.primary, '#1A3057'), A = color(co.accent, '#BD5728');
    var line = function (a, b, c) { return '<tr' + (c ? ' class="' + c + '"' : '') + '><td>' + a + '</td><td class="n">' + b + '</td></tr>'; };
    var when = function (at) { return at ? '<span class="d">' + esc(day(at)) + '</span>' : ''; };
    var table = function (title, body) { return body ? '<h2>' + title + '</h2><table>' + body + '</table>' : ''; };
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Statement</title><style>'
      + '@page{margin:.5in}*{box-sizing:border-box}body{margin:0;background:#fff;color:#14181F;font:15px/1.5 Lato,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
      + '.p{max-width:7.5in;margin:0 auto;padding:28px 24px}@media print{.p{padding:0}td{padding:5px 0!important}h2{margin-top:16px!important}}h1,h2,.co,.k b{font-family:Montserrat,"Helvetica Neue",Arial,sans-serif;color:' + P + '}'
      + '.top{border-bottom:4px solid ' + A + ';padding-bottom:14px}.co{font-size:20px;font-weight:700}.s{color:#4C4C4D;font-size:13px}h1{font-size:24px;margin:22px 0 2px}'
      + 'h2{font-size:14px;margin:24px 0 6px}.k{display:flex;gap:10px;margin:18px 0 6px}.k div{flex:1;min-width:0;background:#F6F7F8;border-top:3px solid ' + P + ';padding:10px 12px;font-size:13px;color:#4C4C4D}'
      + '.k div:last-child{border-top-color:' + A + '}.k b{display:block;font-size:20px}table{width:100%;border-collapse:collapse}td{border-bottom:1px solid #DFE2E7;padding:8px 0;vertical-align:top;overflow-wrap:anywhere}'
      + '.n{text-align:right;white-space:nowrap;padding-left:12px;font-variant-numeric:tabular-nums}.d{display:block;color:#4C4C4D;font-size:12px}.t td{font-weight:700;border-bottom:0}tr{break-inside:avoid}'
      + '.f{margin-top:24px;border-top:1px solid #DFE2E7;padding-top:12px}@media(max-width:480px){.p{padding:20px 16px}.k{flex-direction:column;gap:6px}.k div{display:flex;justify-content:space-between;align-items:center}}'
      + '</style></head><body><div class="p"><div class="top"><div class="co">' + esc(co.name) + '</div><div class="s">' + esc((co.contact || []).filter(Boolean).join(' · ')) + '</div></div>'
      + '<h1>Statement of your account</h1><div class="s">' + [who.name, who.address, s.title].filter(Boolean).map(esc).join('<br>') + '<br>As of ' + esc(day(now)) + '</div>'
      + '<div class="k"><div>' + (s.signed ? 'Job total' : 'Invoiced') + '<b>' + money(s.totalCents) + '</b></div><div>Paid<b>' + money(s.paidCents) + '</b></div><div>Left<b>' + money(s.leftCents) + '</b></div></div>'
      + table('What makes up the total', s.rows.length ? s.rows.map(function (r) { return line(esc(r.label), money(r.cents)); }).join('') + line('Job total', money(s.totalCents), 't') : '')
      + table('Invoices', s.invoices.map(function (r) { return line(esc(r.label) + when(r.at), money(r.cents)); }).join('')
        + (s.toInvoiceCents > 0 ? line('Not invoiced yet', money(s.toInvoiceCents)) : ''))
      + table('Payments', s.payments.length ? s.payments.map(function (r) { return line(esc(r.label) + (r.invoice ? ' for invoice ' + esc(r.invoice) : '') + when(r.at), money(r.cents)); }).join('') + line('Total paid', money(s.paidCents), 't')
        : line('No payments yet', money(0)))
      + (s.pendingCents ? '<p class="s">A bank payment of ' + money(s.pendingCents) + ' is still clearing. It counts once it clears.</p>' : '')
      + (s.overCents ? '<p class="s">You have paid ' + money(s.overCents) + ' more than the total.</p>' : '')
      + '<p class="s f">This is a summary of your account, not a bill. Each invoice says when and how to pay it.' + ((co.contact || []).filter(Boolean).length ? ' Questions? Reach us at ' + esc(co.contact.filter(Boolean)[0]) + '.' : '') + '</p></div></body></html>';
  }

  var api = { split: split, build: build, html: html, paymentsOf: paymentsOf, signedOf: signedOf, money: money };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  function toast(m, t) { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); }

  function company() {
    var br = root._msgBrand || root._brand, b = (typeof br === 'function' && br()) || {}, c = b.contact || {}, k = b.colors || {};
    return { name: b.legalName || b.displayName || '', contact: [c.phone, c.email, c.address || c.mailingAddress], primary: k.primary, accent: k.accent };
  }

  /** The same invoices the panel lists (loadInvoices): the team's for this customer, else the rep's own. */
  async function readInvoices(leadId) {
    var cl = root._userClaims || {}, uid = (root.auth && root.auth.currentUser && root.auth.currentUser.uid) || (root._user && root._user.uid);
    var team = cl.companyId && (cl.owner === true || ['company_admin', 'manager', 'viewer'].indexOf(cl.role) !== -1);
    var snap = await root.getDocs(root.query(root.collection(root.db, 'invoices'), root.where('leadId', '==', leadId),
      team ? root.where('companyId', '==', cl.companyId) : root.where('createdBy', '==', uid)));
    return snap.docs.map(function (x) { return Object.assign({}, x.data(), { id: x.id }); });
  }

  /** More than one job: the rep picks. Resolves the group, or null. */
  function pick(groups) {
    return new Promise(function (done) {
      var dlg = document.createElement('dialog');
      dlg.setAttribute('aria-label', 'Statement for which job?');
      dlg.style.cssText = 'border:0;border-radius:12px;padding:20px;width:min(360px,92vw);background:var(--s,#fff);color:var(--t,#14181F)';
      dlg.innerHTML = '<strong>Statement for which job?</strong>' + groups.map(function (g, i) {
        return '<button type="button" class="btn btn-ghost" data-i="' + i + '">' + esc(g.title || 'Job ' + (i + 1)) + '</button>';
      }).join('') + '<button type="button" class="btn btn-ghost">Cancel</button>';
      dlg.querySelectorAll('button').forEach(function (b) { b.style.cssText = 'display:block;width:100%;min-height:44px;margin-top:10px'; });
      dlg.addEventListener('click', function (ev) {
        var b = ev.target.closest('button');
        if (b) dlg.close(b.getAttribute('data-i') || '');
      });
      dlg.addEventListener('close', function () { dlg.remove(); done(groups[dlg.returnValue === '' ? -1 : Number(dlg.returnValue)] || null); });
      document.body.appendChild(dlg);
      dlg.showModal();
    });
  }

  async function open(leadId) {
    leadId = leadId || root._customerId;
    var lead = root._currentLead;
    if (!leadId || !lead || !root.db) { toast('Open a customer first.', 'error'); return; }
    var invoices;
    try { invoices = await readInvoices(leadId); }
    catch (e) { console.error('[statement] invoices', e); toast('Could not read the invoices, so no statement was made. Try again.', 'error'); return; }
    var rows = root.NBDCustomerEstimateRows || {}, XI = root.NBDExternalInvoice;
    var jobs = (root.NBDJobs && root.NBDJobs.forLead(String(leadId))) || [];
    var d = { lead: lead, jobs: jobs, estimates: root._customerEstimates || [], invoices: invoices,
      signedTotalCents: rows.signedTotalCents, changeOrderPlan: rows.changeOrderPlan, changeOrderNote: rows.changeOrderNote, shadowed: XI && XI.shadowedExternalIds ? XI.shadowedExternalIds(invoices) : {} };
    var parts = split(d);
    var SI = root.NBDCustomerStageInvoice, key = function (n) { return XI ? XI.numberKey(n) : String(n || '').trim().toUpperCase(); };
    if (SI && SI.externalInvoicesFor) {
      var linked = invoices.filter(function (i) { return i.source === 'external'; }).map(function (i) { return key(i.externalNumber); });
      var outside = parts.groups.length === 1 ? SI.externalInvoicesFor(lead, jobs) : [];
      parts.groups[0].outside = outside.filter(function (x) { return !(x.number && linked.indexOf(key(x.number)) !== -1); });
    }
    var ready = parts.groups.map(function (g) { return { title: g.title, s: build(g, d) }; }).filter(function (x) { return x.s.totalCents > 0 || x.s.payments.length; });
    if (!ready.length) { toast('Nothing to put on a statement yet: it needs a signed estimate or a sent invoice.', 'error'); return; }
    var one = ready.length === 1 ? ready[0] : await pick(ready);
    if (!one) return;
    var warn = one.s.warnings.slice();
    if (parts.loose.length) warn.push(parts.loose.length + ' invoice' + (parts.loose.length > 1 ? 's are' : ' is') + ' not tied to this job, so not on the statement.');
    var name = [lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.name || '';
    var file = 'Statement-' + (name || 'customer').replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) + '.pdf';
    if (typeof root._tenantFileName === 'function') file = await root._tenantFileName(file);
    root.NBDDocViewer.open({ html: html(one.s, company(), { name: name, address: lead.address || '' }, Date.now()), title: 'Statement' + (name ? ' — ' + name : ''), filename: file, leadId: leadId,
      onSave: function () { toast('A statement is not filed, because every payment changes it. Download or print it instead.'); return { notSaved: true }; } });
    if (warn.length) toast(warn.join(' '), 'info');
  }

  api.open = open; api.company = company;
  root.NBDJobStatement = api;
})(typeof window !== 'undefined' ? window : globalThis);
