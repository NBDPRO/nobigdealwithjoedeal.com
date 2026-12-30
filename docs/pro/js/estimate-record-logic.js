/**
 * estimate-record-logic.js: what was signed, what was approved since, and what
 * changed on an estimate (flag estimateRecord, ADD-01, 2026-12-29). Rules only,
 * no DOM and no reads; whole cents; nothing here is stored.
 *
 *   lockOf         is this estimate signed, by whom, when
 *   changeOf       what one save changed, as the log line it writes
 *   approvedSheet  signed estimate + approved change orders + approved
 *                  supplements = what the invoice code bills, by its own rules
 *   openChangeOrders  signed or approved change orders that are on no invoice
 *
 * Screens: estimate-record.js (builder lock, log), approved-sheet.js (customer
 * page), catchup.js. Tests: tests/estimate-record-2026-12-29.test.js.
 */
(function (root) {
  'use strict';
  const need = (n, f) => (root && root[n]) || (typeof require === 'function' ? require(f) : null);
  const CER = () => need('NBDCustomerEstimateRows', './customer-estimate-rows.js');
  const PAPER = () => need('NBDChangeOrderPaper', './change-order-paper.js');

  function ms(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const t = new Date(v).getTime();
    return isFinite(t) ? t : 0;
  }
  const str = (v) => (v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();
  const cents = (v) => { const n = Math.round(Number(v) * 100); return isFinite(n) ? n : 0; };

  // ── the lock ──────────────────────────────────────────────────────────
  /**
   * → null, or { by, atMs, how, totalCents }.
   * Signed = the server's signed price (every signing path stamps it: link, e-sign, deal page, in person, certified
   * paper), else an e-sign status, else the contract ticked as signed on the customer for the estimate the job runs on.
   */
  function lockOf(est, lead) {
    if (!est) return null;
    const l = lead || {}, R = CER(), sp = R.hasSignedPrice(est) ? est.signedPrice : null;
    const by = str(est.owner) || str([l.firstName, l.lastName].filter(Boolean).join(' ')) || str(l.name);
    const out = (at, how) => ({ by: by, atMs: ms(at), how: how, totalCents: R.signedTotalCents(est) });
    if (sp) return out(sp.at, sp.source === 'deal_accepted' ? 'Accepted online' : sp.from === 'envelope' ? 'E-signed' : 'Signed contract');
    if (est.signatureStatus === 'signed') return out(est.signedAt || est.signatureUpdatedAt, 'E-signed');
    const filed = ms(l.contractFiledAt);
    if (filed && est.id && l.primaryEstimateId === est.id && ms(est.createdAt) <= filed) return out(filed, 'Marked signed by hand');
    return null;
  }
  const day = (at) => (at ? new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '');
  function lockText(lock) {
    return (lock.how === 'Marked signed by hand' ? 'Marked signed' : 'Signed') + (lock.by ? (lock.how === 'Marked signed by hand' ? ' for ' : ' by ') + lock.by : '') + (lock.atMs ? ' on ' + day(lock.atMs) : '') + '.';
  }

  // ── the change log ────────────────────────────────────────────────────
  const NAMES = 5;
  const short = (s) => str(s).replace(/ ?\$\s?\d[\d,]*(\.\d+)?/g, '').trim().slice(0, 60);
  /** The lines of an estimate as { key: { name, qty } }. A repeated line counts on its own. */
  function linesOf(est) {
    const list = est && Array.isArray(est.rows) && est.rows.length ? est.rows : (est && Array.isArray(est.lineItems) ? est.lineItems : []);
    const out = {}, seen = {};
    list.forEach((r) => {
      if (!r) return;
      const name = r.desc || r.description || r.name || r.code, k = str(r.code || name).toLowerCase();
      if (!k) return;
      seen[k] = (seen[k] || 0) + 1;
      out[k + '#' + seen[k]] = { name: short(name) || 'Line', qty: str(r.quantity != null ? r.quantity : r.qty) };
    });
    return out;
  }
  /**
   * What a save changed: { event, label, estimateId, oldCents?, newCents, added… }, or null when nothing a customer pays
   * for moved. o = { id, prev, next, fromId }. prev null = a new estimate. No cost or margin is read.
   */
  function changeOf(o) {
    const R = CER(), next = o.next || {}, prev = o.prev || null;
    const out = { estimateId: String(o.id), newCents: cents(R.estimateValue(next)) };
    if (!prev) {
      const copy = !!o.fromId;
      return Object.assign(out, { event: copy ? 'copied' : 'created', label: copy ? 'Copied from a signed estimate' : 'Estimate created' }, copy ? { fromId: String(o.fromId) } : {});
    }
    const a = linesOf(prev), b = linesOf(Object.assign({}, prev, next));
    const pick = (keys, from) => ({ n: keys.length, names: keys.slice(0, NAMES).map((k) => from[k].name) });
    const added = pick(Object.keys(b).filter((k) => !a[k]), b), removed = pick(Object.keys(a).filter((k) => !b[k]), a);
    const moved = pick(Object.keys(b).filter((k) => a[k] && Number(a[k].qty) !== Number(b[k].qty) && a[k].qty !== b[k].qty), b);
    const old = cents(R.estimateValue(prev));
    if (old === out.newCents && !added.n && !removed.n && !moved.n) return null;
    const put = (k, x) => { if (x.n) { out[k] = x.n; out[k + 'Names'] = x.names; } };
    put('added', added); put('removed', removed); put('changed', moved);
    return Object.assign(out, { event: 'changed', label: old === out.newCents ? 'Lines changed' : 'Price changed', oldCents: old });
  }
  const usd = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  /** One log line in words. */
  function changeText(c) {
    const bits = [];
    if (c.oldCents != null && c.newCents != null && c.oldCents !== c.newCents) bits.push(usd(c.oldCents) + ' to ' + usd(c.newCents));
    else if (c.event !== 'changed' && c.newCents) bits.push(usd(c.newCents));
    [['added', 'added'], ['removed', 'removed'], ['changed', 'new quantity']].forEach((x) => {
      const n = Number(c[x[0]]) || 0, names = (Array.isArray(c[x[0] + 'Names']) ? c[x[0] + 'Names'] : []).map(str).filter(Boolean);
      if (n) bits.push(n + ' line' + (n === 1 ? '' : 's') + ' ' + x[1] + (names.length ? ' (' + names.join(', ') + (n > names.length ? ' and ' + (n - names.length) + ' more' : '') + ')' : ''));
    });
    return bits.join('. ');
  }

  // ── what was approved ─────────────────────────────────────────────────
  const LEFT = { price: 'Already in the estimate price', taken: 'Same amount already billed on this job', jobs: 'More than one job here: add it to the right one by hand', unsigned: 'Not approved yet' };
  /**
   * ctx = what InvoicePipeline.recordPaymentContext read: { lead, estimate (signed view), invoices, supplements, jobs }.
   * IP = the invoice code itself (invoice-pipeline.js), so every amount goes through the rule that bills it.
   * → { rows: [{ kind, label, cents, atMs, how, runningCents }], totalCents, waiting: [{ label, cents, why }] }
   */
  function approvedSheet(ctx, IP, opts) {
    const R = CER(), H = PAPER().HOW, lead = ctx.lead || {}, est = ctx.estimate, lock = lockOf(est, lead);
    if (!est || !lock) return { rows: [], totalCents: 0, waiting: [] };
    const rows = [], waiting = [];
    let run = 0;
    const add = (kind, label, c, atMs, how) => { run += c; rows.push({ kind: kind, label: label, cents: c, atMs: atMs, how: how, runningCents: run }); };
    add('estimate', 'Signed estimate', cents(IP.invoiceTotalsFromEstimate(est, opts || {}).total), lock.atMs, lock.how);
    const jobId = lead.activeJobId || null, sups = (ctx.supplements || []).filter((s) => s && s.deleted !== true);
    const jobOpts = { estimateId: est.id, soleJob: IP.soleJobOf(ctx.jobs, jobId), since: est.createdAt };
    const supC = sups.map((s) => cents(IP.supplementBillableAmount(s)));
    const taken = IP.jobEarlierBills(ctx.invoices, jobId, jobOpts).takenCents.concat(supC.filter(Boolean));
    // One at a time, so each keeps its own date: the plan's answers come back in the list's own order.
    const list = (Array.isArray(lead.changeOrders) ? lead.changeOrders : []).filter((c) => c && Math.round(Number(c.cents)));
    const plan = R.changeOrderPlan(lead, { est: est, jobs: ctx.jobs, takenCents: taken }), bill = plan.bill.slice(), left = plan.left.slice();
    list.forEach((c) => {
      const n = Math.round(Number(c.cents)), is = (x) => x && x.cents === n && x.label === String(c.label || 'Change').trim().slice(0, 80);
      if (c.signed === true && is(bill[0])) { bill.shift(); add('change', 'Change order: ' + str(c.label), n, ms(c.signedAt || c.at), H[c.how] || 'Marked by hand'); }
      else if (is(left[0])) waiting.push({ label: str(c.label), cents: n, why: LEFT[left.shift().why] });
    });
    sups.forEach((s, i) => {
      const label = 'Insurance supplement #' + (s.version || 1);
      if (supC[i] > 0) add('supplement', label, supC[i], ms(s.approvedAt), s.approvalEvidence && s.approvalEvidence.path ? 'Carrier letter on file' : 'Carrier approval noted');
    });
    return { rows: rows, totalCents: run, waiting: waiting };
  }

  // ── change orders on no invoice ───────────────────────────────────────
  const FINISHED = { install_complete: 1, final_photos: 1, deductible_collected: 1, final_payment: 1, closed: 1, complete: 1, warranty_claim: 1, collections: 1, invoiced: 1 };
  const DEAD = { void: 1, voided: 1, cancelled: 1, canceled: 1, uncollectible: 1 };
  const liveInvoice = (i) => !!i && i.deleted !== true && !i.deletedAt && !DEAD[str(i.status).toLowerCase()];
  const isDeposit = (i) => !!(i.autoDraft && i.autoDraft.kind === 'deposit_on_sign') || i.source === 'deposit_draft' || i.source === 'stripe';
  /** Is it time to ask: the work is done, or the bill that should hold the change orders is made. */
  function dueForCheck(lead, invoices) {
    const st = str(lead && (lead._stageKey || lead.stage)).toLowerCase().replace(/[\s-]+/g, '_');
    return !!FINISHED[st] || (invoices || []).some((i) => liveInvoice(i) && !isDeposit(i));
  }
  /**
   * ctx = { lead, est (as saved), invoices, jobs, papers: leads/{id}/documents of type change_order }.
   * → [{ kind, label, cents, atMs, docId?, why }], [] before dueForCheck. kind:
   *   'bill'   approved, and no invoice has it
   *   'paper'  signed by both sides and not on the job (cents null = the paper is older than this and has no amount on file)
   *   'same'   signed, and an approved line has the same amount: one change or two?
   *   'sign'   the customer signed; the company's own box is still open
   */
  function openChangeOrders(ctx) {
    const R = CER(), lead = ctx.lead || {}, invs = (ctx.invoices || []).filter(liveInvoice);
    if (!dueForCheck(lead, invs)) return [];
    const out = [], list = (Array.isArray(lead.changeOrders) ? lead.changeOrders : []).filter((c) => c && Math.round(Number(c.cents)));
    const billed = [];
    invs.forEach((i) => (Array.isArray(i.items) ? i.items : []).forEach((it) => { if (it && it.changeOrder === true) billed.push(str(it.description) + '|' + cents(it.total)); }));
    const left = list.filter((c) => {
      const i = c.signed === true ? billed.indexOf('Change order: ' + str(str(c.label).slice(0, 80)) + '|' + Math.round(Number(c.cents))) : -1;
      if (i !== -1) billed.splice(i, 1);
      return c.signed === true && i === -1;
    });
    const plan = R.changeOrderPlan(Object.assign({}, lead, { changeOrders: left }), { est: ctx.est ? R.signedView(ctx.est) : null, jobs: ctx.jobs });
    const open = plan.bill.concat(plan.left.filter((x) => x.why === 'jobs'));
    left.forEach((c) => {
      const i = open.findIndex((x) => x.cents === Math.round(Number(c.cents)) && x.label === String(c.label || 'Change').trim().slice(0, 80));
      if (i === -1) return;
      out.push({ kind: 'bill', label: str(c.label), cents: open[i].cents, atMs: ms(c.signedAt || c.at), why: open[i].why ? LEFT.jobs : 'Approved, and not on any invoice' });
      open.splice(i, 1);
    });
    // Signed papers with no line of their own. A paper from before this keeps no amount: each approved line answers for one.
    let spare = list.filter((c) => c.signed === true && !c.docId).length;
    (ctx.papers || []).filter((d) => d && d.deleted !== true && d.status === 'signed' && d.signedSaveFailed !== true && !list.some((c) => c.docId === d.id && c.signed === true)).forEach((d) => {
      const co = d.changeOrder && Math.round(Number(d.changeOrder.cents)) ? d.changeOrder : null;
      const row = { docId: d.id, label: str(co && co.label) || 'Signed change order', cents: co ? Math.round(Number(co.cents)) : null, atMs: ms(d.signedAt) };
      if (d.companySignOpen === true && !d.companySignature) out.push(Object.assign(row, { kind: 'sign', why: 'The customer signed. Your signature is next: open it in the customer’s Files' }));
      else if (!co && spare > 0) spare--;
      else if (co && list.some((c) => c.signed === true && !c.docId && Math.round(Number(c.cents)) === row.cents)) out.push(Object.assign(row, { kind: 'same', why: 'Signed. The job already has an approved change order for this amount' }));
      else out.push(Object.assign(row, { kind: 'paper', why: co ? 'Signed, and not on the job' : 'Signed. Its amount is on the paper: check that the job has it' }));
    });
    return out;
  }

  const api = { ms, usd, day, lockOf, lockText, changeOf, changeText, linesOf, approvedSheet, openChangeOrders, dueForCheck };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NBDEstimateRecordLogic = api;
})(typeof window !== 'undefined' ? window : null);
