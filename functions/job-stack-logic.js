/**
 * layouts/job-stack-logic.js — one job's money, top to bottom (2026-12-29,
 * flag jobProfitStack). Pure: plain data in, plain data out.
 * window.NBDJobStackLogic; require()-able.
 *
 * No second set of money rules. Every figure is read with the code that already
 * owns it, handed in as x:
 *   the signed price, jobs     job-statement.js (the customer's own statement)
 *   change orders              customer-estimate-rows.js changeOrderPlan
 *   supplements                invoice-pipeline.js: what bills, and what an approval needs
 *   collected, still owed      collected-revenue.js, the money pages' own
 *   costs and what is missing  job-cost-audit-logic.js, through the screen's row
 *   card fees                  stripeLedger.feeCents, Stripe's own balance transaction
 *
 * The approved total is what the server bills a job from (supplement-invoice.js):
 * signed price + approved supplements + change orders approved in writing. When
 * the invoices bill more than that, the invoices win, as on the statement.
 * What cannot be known is null with a reason, never zero and never a guess.
 */
(function (root) {
  'use strict';

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function cents(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; }
  function sum(list, f) { return list.reduce(function (n, r) { return n + (f ? f(r) : r.cents); }, 0); }
  function pct(part, whole) { return whole > 0 ? Math.round(part / whole * 1000) / 10 : null; }
  function low(v) { return String(v == null ? '' : v).toLowerCase(); }
  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    // a day with no time is read at noon, so it never shows a day early
    var t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T12:00:00' : v).getTime();
    return isFinite(t) ? t : 0;
  }
  var DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
  function numberOf(inv) { return String(inv.invoiceNumber || (inv.paper && inv.paper.invoice && inv.paper.invoice.instanceId) || inv.externalNumber || inv.stripeInvoiceNumber || '').trim(); }

  // ── money in ─────────────────────────────────────────────────────────
  var CO_WHY = { unsigned: 'not marked approved in writing', jobs: 'this customer has more than one job, so nobody can say which it is for',
    price: 'the estimate price already moved by that much', taken: 'the same amount is already billed' };

  /** The supplements of one signed estimate, counted as the invoice counts them; est null = why these are on none. */
  function supplementsOf(list, est, d, x) {
    var out = { items: [], left: [] }, live = {};
    d.invoices.forEach(function (i) { if (i.id && i.deleted !== true && !i.deletedAt && !DEAD[low(i.status)]) live[i.id] = 1; });
    list.forEach(function (s) {
      if (!s || s.deleted === true) return;
      var c = cents(x.IP.supplementBillableAmount(s));
      var it = { id: s.id || '', label: 'Supplement #' + (Number(s.version) || 1) + (s.status === 'partial' ? ' (part approved)' : ''), note: String(s.reason || '').trim().slice(0, 120), at: ms(s.approvedAt || s.createdAt), cents: c };
      if (!est) it.why = 'it is not on a signed estimate';
      else if (s.parentEstimateId !== est.id) return;
      else if (c <= 0) it.why = s.status === 'denied' ? 'denied' : 'not approved yet';
      else if (!live[s.invoicedInvoiceId] && !(s.companyId === d.companyId && x.IP.supplementApprovalOk(s, s.companyId))) it.why = 'marked approved, but the owner has not recorded the approval';
      if (c <= 0) it.cents = null;
      (it.why ? out.left : out.items).push(it);
    });
    return out;
  }

  // An estimate marked signed with no stamped copy of its price (signed on paper) counts at the
  // price saved on it, which is what an invoice made from it bills.
  function onPaper(e, x) { return !x.R.hasSignedPrice(e) && (e.signatureStatus === 'signed' || e.status === 'signed'); }

  function moneyIn(d, x) {
    var out = { totalCents: null, why: '', rows: [], notes: [], signedEsts: [], notPlannedCents: 0, taxCents: 0 };
    var S = x.JS, dd = { lead: d.lead, signedTotalCents: function (e) { return onPaper(e, x) ? cents(x.R.estimateValue(e)) : x.R.signedTotalCents(e); }, shadowed: d.shadowed || {} };
    // a voided invoice bills nothing. One that Stripe voided keeps its total beside a zero balance, which reads as paid.
    var real = d.invoices.filter(function (i) { return !DEAD[low(i.status)] || sum(x.RV.paymentsOf(i), function (p) { return cents(p.amount); }) > 0; });
    var parts = S.split({ jobs: d.jobs || [], estimates: d.estimates, invoices: real });
    var signed = [], cos = [], coLeft = [], sups = [], supLeft = [], added = 0, plain = 0, billed = 0;
    parts.groups.forEach(function (g) {
      var bill = S.build(g, dd).billedCents, hit = S.signedOf(g.estimates, dd);
      billed += bill;
      if (!hit) { plain += bill; return; }
      var est = hit.est, view = x.R.signedView(est);
      var sup = supplementsOf(d.supplements || [], est, d, x);
      var jobId = est.jobId || (d.lead && d.lead.activeJobId) || null;
      var earlier = x.IP.jobEarlierBills(d.invoices, jobId, { soleJob: x.IP.soleJobOf(d.jobs, jobId), since: est.createdAt, estimateId: est.id });
      var plan = x.R.changeOrderPlan(d.lead, { est: view, jobs: d.jobs || [], takenCents: earlier.takenCents.concat(sup.items.map(function (s) { return s.cents; })) });
      signed.push({ id: est.id, label: String(x.R.estimateName(est)).slice(0, 80), at: ms((est.signedPrice && est.signedPrice.at) || est.signedAt), cents: hit.cents, note: onPaper(est, x) ? 'marked signed, at the price saved on it' : '' });
      cos = cos.concat(plan.bill.map(function (c) { return { label: c.label, cents: c.cents }; }));
      // with several jobs every estimate leaves the same change orders off: say each once
      if (signed.length === 1) coLeft = plan.left.map(function (c) { return { label: c.label, cents: c.cents, why: CO_WHY[c.why] || c.why }; });
      sups = sups.concat(sup.items);
      supLeft = supLeft.concat(sup.left);
      added += Math.max(0, bill - (hit.cents + plan.cents + sum(sup.items)));
      out.taxCents += Math.max(0, cents(view.taxAmount != null ? view.taxAmount : view.tax));
      out.signedEsts.push(est);
      if (hit.count > 1) out.notes.push('This job has ' + hit.count + ' signed estimates. This uses the main one, or the newest.');
    });
    supLeft = supLeft.concat(supplementsOf((d.supplements || []).filter(function (s) { return s && !out.signedEsts.some(function (e) { return e.id === s.parentEstimateId; }); }), null, d, x).left);
    var loose = parts.loose.length ? S.build({ title: '', estimates: [], invoices: parts.loose }, dd).billedCents : 0;
    billed += loose;
    var row = function (key, label, items, left) { out.rows.push({ key: key, label: label, cents: sum(items), items: items, left: left || [] }); };
    if (signed.length) {
      row('signed', signed.length > 1 ? 'Signed estimates' : 'Signed estimate', signed);
      row('change', 'Approved change orders', cos, coLeft);
      row('supplement', 'Approved supplements', sups, supLeft);
    }
    var fromInvoices = function (label, c, note) { if (c > 0) out.rows.push({ key: 'billed', label: label, cents: c, items: null, left: [], note: note }); };
    fromInvoices('Added on the invoices', added, 'The invoices bill this much more than the signed papers add up to.');
    fromInvoices('Invoiced, no signed estimate', plain, 'No signed estimate is on file for it, so the invoices are the only total there is.');
    fromInvoices('Other invoices of this customer', loose, 'Paid before this job’s estimate, or not tied to one of the jobs.');
    var total = sum(out.rows);
    out.billedCents = billed;
    out.notPlannedCents = sum(cos) + sum(sups) + added;
    if (d.jobs === null || d.supplements === null) out.why = 'load';
    else if (!(total > 0)) out.why = 'nothing';
    else out.totalCents = total;

    // collected: the figure the screen, Reports and Money already show, with the payments it is made of
    out.payments = [];
    var undated = 0;
    d.invoices.forEach(function (inv) {
      if (inv.deleted === true) return;
      var pays = x.RV.paymentsOf(inv);
      pays.forEach(function (p) { if (ms(p.at) > 0) out.payments.push({ at: ms(p.at), cents: cents(p.amount), label: p.refund ? 'Refund' : p.reversal ? 'Payment taken back' : 'Payment', number: numberOf(inv), invoiceId: inv.id || '' }); });
      if (!pays.length && !DEAD[low(inv.status)]) undated += Math.max(0, cents(x.RV.collectedDollarsOf(inv)));
      if ((d.shadowed || {})[inv.id] && pays.length) out.notes.push('Invoice ' + numberOf(inv) + ' is on file twice and both copies hold a payment, so collected may be counted twice. Money counts it the same way.');
    });
    out.payments.sort(function (a, b) { return b.at - a.at; });
    if (undated) out.notes.push({ cents: undated, text: 'was paid on an invoice with no payment date, so it isn’t in collected. The money pages leave it out too.' });
    out.collectedCents = d.row.collectedCents;

    var drafts = 0;
    out.invoices = d.invoices.filter(function (i) { return i.deleted !== true && !i.deletedAt; }).map(function (i) {
      var st = low(i.status), copy = !!(d.shadowed || {})[i.id];
      var paid = cents(x.RV.collectedDollarsOf(i)) > 0;
      if (st === 'draft' && !paid) drafts++;
      return { id: i.id || '', number: numberOf(i), at: ms(i.invoiceDate || i.sentAt || i.createdAt), cents: cents(i.total != null ? i.total : i.amount), status: st || 'sent',
        why: copy ? 'a second copy of the same invoice' : DEAD[st] ? 'voided' : st === 'draft' && !paid ? 'still a draft' : '' };
    }).sort(function (a, b) { return b.at - a.at; });
    if (drafts) out.notes.push(drafts + (drafts === 1 ? ' draft invoice isn’t' : ' draft invoices aren’t') + ' counted until it is sent.');
    out.owedCents = sum(d.invoices.filter(function (i) { return !(d.shadowed || {})[i.id]; }), function (i) { return cents(x.RV.owedDollarsOf(i)); });
    if (out.totalCents !== null) {
      out.leftCents = Math.max(0, total - out.collectedCents);
      out.overCents = Math.max(0, out.collectedCents - total);
      out.notInvoicedCents = Math.max(0, total - billed);
      // a refund, or an invoice closed without its money: neither open nor waiting to be billed
      out.looseOwedCents = Math.max(0, out.leftCents - out.owedCents - out.notInvoicedCents);
    }
    return out;
  }

  // ── money out ────────────────────────────────────────────────────────
  function costsOut(d, x) {
    var row = d.row, by = {}, miss = row.missing || [];
    row.groups.forEach(function (g) { by[g.key] = g; });
    var live = d.costs.filter(function (e) { return x.A.isLiveDirect(e) && x.A.NOT_JOB_COST.indexOf(e.category) === -1; });
    var out = { rows: [], totalCents: row.spentCents, stripeCents: 0 };
    x.GROUPS.forEach(function (g) {
      var items = live.filter(function (e) { return g.got.indexOf(x.A.kindOf(e)) !== -1; }).map(function (e) {
        return { id: e.id || '', label: String(e.supplier || e.vendor || x.A.KIND_LABEL[x.A.kindOf(e)] || 'Cost').slice(0, 80), at: ms(e.date), cents: x.A.centsOf(e),
          note: [e.entryType === 'credit' ? 'money back' : '', e.estimated === true ? 'a guess, not a bill' : '', e.crewPay ? 'you still owe this' : ''].filter(Boolean).join(', '),
          path: typeof e.receiptStoragePath === 'string' ? e.receiptStoragePath : '', url: /^https:\/\//.test(e.receiptUrl || '') ? e.receiptUrl : '' };
      }).sort(function (a, b) { return b.at - a.at; });
      var missing = miss.indexOf(g.key === 'crew' ? 'sub' : g.key) !== -1;
      if (!items.length && !missing && !by[g.key] && g.key !== 'materials' && g.key !== 'crew') return;
      out.rows.push({ key: g.key, label: g.label, cents: sum(items), planCents: by[g.key] ? by[g.key].planCents : null, items: items, missing: missing });
    });
    live.forEach(function (e) { if (/^stripe\b/i.test(String(e.supplier || e.vendor || '').trim())) out.stripeCents += x.A.centsOf(e); });
    return out;
  }

  function onlinePayment(p) {
    if (!p || !(Number(p.amount) > 0) || p.method === 'marked_paid_in_stripe' || /:oob$/.test(p.stripeRef || '')) return false;
    return !!(p.stripeRef || p.paymentIntentId || p.source === 'stripe_ledger' || p.method === 'stripe');
  }
  /**
   * What card and online payments cost, from what Stripe reported and nothing else.
   * state: none (no online payment) | ok | partial | unknown (paid online, no fee on
   * record) | failed (the ledger did not load). takenCents is what the profit takes off:
   * 0 when the fee is also logged as a cost, so it never comes off twice.
   */
  function feesOf(d, stripeCents) {
    var out = { state: 'none', cents: null, takenCents: 0, items: [], unrecorded: 0, dispute: false, logged: stripeCents !== 0 };
    if (d.ledger === null) { out.state = 'failed'; return out; }
    var charges = d.ledger.filter(function (r) { return r && r.kind === 'charge' && r.status === 'succeeded' && Number(r.amountCents) > 0; });
    out.dispute = d.ledger.some(function (r) { return r && r.kind === 'dispute'; });
    var used = [], known = 0, net = 0;
    charges.forEach(function (c) {
      var fee = isNum(c.feeCents) ? Math.round(c.feeCents) : null, top = Math.max(0, Math.round(Number(c.cardSurchargeCents) || 0));
      if (fee === null) out.unrecorded++; else { known++; net += fee - top; }
      out.items.push({ id: c.id || '', at: Number(c.atMs) || 0, paidCents: Math.round(Number(c.amountCents)), cents: fee, onTopCents: top });
    });
    d.invoices.forEach(function (inv) {
      if (inv.deleted === true) return;
      (Array.isArray(inv.payments) ? inv.payments : []).forEach(function (p) {
        if (!onlinePayment(p)) return;
        var c = charges.filter(function (r) {
          if (used.indexOf(r) !== -1) return false;
          return (p.stripeRef && p.stripeRef === r.id) || (p.paymentIntentId && p.paymentIntentId === r.paymentIntentId)
            || (r.match && r.match.invoiceId === inv.id && Math.round(Number(r.amountCents)) - Math.round(Number(r.cardSurchargeCents) || 0) === cents(p.amount));
        })[0];
        if (c) { used.push(c); return; }
        out.unrecorded++;
        out.items.push({ id: '', at: ms(p.at || p.date), paidCents: cents(p.amount), cents: null, onTopCents: 0 });
      });
    });
    out.items.sort(function (a, b) { return b.at - a.at; });
    if (known) { out.cents = Math.max(0, net); out.state = out.unrecorded ? 'partial' : 'ok'; }
    else if (out.unrecorded) out.state = 'unknown';
    else out.cents = 0;
    out.takenCents = out.logged ? 0 : (out.cents || 0);
    return out;
  }

  // ── what's left ──────────────────────────────────────────────────────
  function leftOver(d, inn, fees, x) {
    var r = d.row, miss = (r.missing || []).length > 0, total = inn.totalCents;
    var far = { cents: null, pct: null, why: '' }, end = { cents: null, pct: null, why: '', costCents: null };
    if (r.done && miss) far.why = end.why = 'missing';
    else { far.cents = inn.collectedCents - r.spentCents - fees.takenCents; far.pct = total === null ? null : pct(far.cents, total); }
    if (end.why) return { soFar: far, final: end };
    if (total === null) end.why = 'total';
    else if (r.done) end.costCents = r.spentCents;
    else if (!inn.signedEsts.length) end.why = 'unsigned';
    else if (inn.signedEsts.length > 1) end.why = 'many';
    else {
      // the planned costs on the row must be this signed estimate's own
      var plan = x.pickEstimate(d.lead, d.estimates);
      if (!plan || plan.id !== inn.signedEsts[0].id) end.why = 'other';
      else if (!isNum(r.expectedCents)) end.why = r.planWhy === 'changed' ? 'changed' : 'no_cost';
      else end.costCents = r.expectedCents;
    }
    if (end.costCents !== null) { end.cents = total - end.costCents - fees.takenCents; end.pct = pct(end.cents, total); }
    return { soFar: far, final: end };
  }

  // ── crew days ────────────────────────────────────────────────────────
  /**
   * Crew days on the job: one entry = one crew on one date, a full day or a half.
   * A count, never hours. At the company's own day rates when it has set them
   * (margin-floor.js dayPayCents), as a check only: it is in no total here.
   */
  function crewDays(d, est, x) {
    var out = { state: d.crewDays === null ? 'failed' : 'ok', items: [], days: 0, plan: null, overDays: null, payCents: null };
    var plan = est && est.crewPlan ? x.MF.crewPlan(est.crewPlan) : null;
    if (plan && plan.days) out.plan = { days: plan.days, people: plan.people };
    if (d.crewDays === null) return out;
    out.items = d.crewDays.slice().sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(a.name).localeCompare(String(b.name)); });
    out.days = out.items.reduce(function (n, e) { return n + (e.half === true ? 0.5 : 1); }, 0);
    if (out.plan && out.items.length) out.overDays = out.days - out.plan.days;
    if (d.rates && out.items.length && !(plan && plan.kind === 'sub')) {
      var pay = out.items.map(function (e) { return x.MF.dayPayCents({ people: Math.max(1, Math.round(Number(e.people)) || 1), days: e.half === true ? 0.5 : 1 }, d.rates); });
      if (pay.every(isNum)) out.payCents = pay.reduce(function (n, c) { return n + c; }, 0);
    }
    return out;
  }
  /** What was typed → { ok, entry } or { ok: false, say }. today = 'YYYY-MM-DD'. */
  function crewEntry(f, have, today) {
    var date = String((f && f.date) || ''), name = String((f && f.name) || '').replace(/\s+/g, ' ').trim(), people = Number(f && f.people);
    var t = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T12:00:00Z') : null;
    if (!t || isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== date) return { ok: false, say: 'Pick the day.' };
    if (date > today) return { ok: false, say: 'That day hasn’t happened yet.' };
    if (!name || name.length > 80) return { ok: false, say: 'Type the crew or sub’s name.' };
    if (!(people >= 1 && people <= 30 && Math.floor(people) === people)) return { ok: false, say: 'Type how many people, 1 to 30.' };
    if ((have || []).some(function (e) { return e.date === date && low(e.name) === low(name); })) return { ok: false, say: name + ' is already down for that day.' };
    return { ok: true, entry: { date: date, name: name, people: people, half: !!(f && f.half === true) } };
  }

  /**
   * d = { row (profit row), lead, jobs|null, estimates, invoices, supplements|null, costs, ledger|null,
   *       crewDays|null, rates|null, companyId, shadowed }: null = it did not load.
   * x = { A, MF, R, IP, JS, RV, GROUPS, pickEstimate }.
   */
  function build(d, x) {
    var inn = moneyIn(d, x), out = costsOut(d, x), fees = feesOf(d, out.stripeCents);
    var est = inn.signedEsts.length === 1 ? inn.signedEsts[0] : inn.signedEsts.length ? null : x.pickEstimate(d.lead, d.estimates);
    return { money: inn, costs: out, fees: fees, left: leftOver(d, inn, fees, x), crew: crewDays(d, est, x) };
  }

  var api = { build: build, moneyIn: moneyIn, costsOut: costsOut, feesOf: feesOf, crewDays: crewDays, crewEntry: crewEntry, supplementsOf: supplementsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDJobStackLogic = api;
})(typeof window !== 'undefined' ? window : null);
