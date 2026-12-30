/**
 * approved-sheet.js: "What was approved" on the customer page (flag
 * estimateRecord, ADD-01, 2026-12-29). Owner and admin only.
 *
 * The signed estimate, each approved change order and each approved supplement,
 * with the date, how it was approved and the running total, then the estimate's
 * change log. It stores nothing: it reads the records the invoice reads, through
 * the invoice code (InvoicePipeline.recordPaymentContext), so the total here is
 * the total that gets billed. Loaded by production.js after a job is opened.
 */
(function () {
  'use strict';
  const w = window;
  if (w.NBDApprovedSheet) return;
  const L = () => w.NBDEstimateRecordLogic, ER = () => w.NBDEstimateRecord;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); };
  let turn = 0;

  /** The people who already see every price and invoice here: the owner and an admin (invoice-pipeline.js _isOwnerSide). */
  function mayRead() {
    const c = w._userClaims || {}, u = (w._user && w._user.uid) || null, role = c.role || '';
    if (role) return !!u && (role === 'admin' || role === 'company_admin');
    return !!u && (c.owner === true || !c.companyId || c.companyId === u);
  }
  async function pipeline() {
    if (!w._db && w.db) w._db = w.db;
    if (!w._auth && w.auth) w._auth = w.auth;
    if (!w.InvoicePipeline) await w.ScriptLoader.load('js/invoice-pipeline.js?v=59');
    if (!w.InvoicePipeline) throw new Error('invoice code did not load');
    return w.InvoicePipeline;
  }
  async function logOf(leadId) {
    const s = await w.getDocs(w.query(w.collection(w.db, 'leads', leadId, 'activity'), w.where('type', '==', 'estimate_change')));
    return s.docs.map((d) => d.data()).sort((a, b) => L().ms(b.createdAt) - L().ms(a.createdAt));
  }

  // ── markup ────────────────────────────────────────────────────────────
  const sub = (bits) => '<span class="er-sub">' + bits.filter(Boolean).map(esc).join(' · ') + '</span>';
  function sheetHtml(s) {
    const usd = L().usd, day = L().day;
    return '<table><thead><tr><th>Approved</th><th class="er-n">Amount</th><th class="er-n">Total so far</th></tr></thead><tbody>'
      + s.rows.map((r) => '<tr><td>' + esc(r.label) + sub([day(r.atMs), r.how]) + '</td><td class="er-n">' + usd(r.cents) + '</td><td class="er-n">' + usd(r.runningCents) + '</td></tr>').join('')
      + '</tbody><tfoot><tr><td>Approved total</td><td></td><td class="er-n">' + usd(s.totalCents) + '</td></tr></tfoot></table>'
      + (s.waiting.length ? '<p class="er-note">Not in the total: ' + s.waiting.map((x) => esc(x.label) + ', ' + usd(x.cents) + ' (' + esc(x.why) + ')').join('. ') + '.</p>' : '');
  }
  function openHtml(list) {
    return list.map((x) => '<div class="er-open"><strong>' + esc(x.label) + (x.cents != null ? ', ' + L().usd(x.cents) : '') + '</strong><br>' + esc(x.why) + '.' + ER().settleButtons(x) + '</div>').join('');
  }
  function logHtml(log) {
    return '<details><summary>Estimate changes (' + log.length + ')</summary><ul class="er-log">' + log.map((c) => {
      const more = L().changeText(c);
      return '<li><strong>' + esc(c.label) + '</strong>' + (more ? '. ' + esc(more) : '') + sub([L().ms(c.createdAt) ? new Date(L().ms(c.createdAt)).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '', c.by]) + '</li>';
    }).join('') + '</ul></details>';
  }

  // ── the panel ─────────────────────────────────────────────────────────
  async function render() {
    const id = w._customerId, before = document.getElementById('invoicesPanel');
    if (!id || !before || !w.db || !mayRead()) return;
    const mine = ++turn;
    let body = '';
    try {
      const IP = await pipeline();
      const [ctx, log, papers] = await Promise.all([IP.recordPaymentContext(id), logOf(id).catch(() => []), ER().papers(id)]);
      if (mine !== turn || w._customerId !== id) return;
      if (ctx.supErr) throw ctx.supErr;
      const s = L().approvedSheet(ctx, IP, ctx.totalsOpts);
      const open = s.rows.length ? L().openChangeOrders({ lead: ctx.lead, est: ctx.estimate, invoices: ctx.invoices, jobs: ctx.jobs || [{ id: ctx.lead.activeJobId || 'j1' }], papers: papers }) : [];
      body = (s.rows.length ? sheetHtml(s) + openHtml(open) : '') + (log.length ? logHtml(log) : '');
    } catch (e) {
      if (mine !== turn) return;
      console.warn('[approved-sheet]', e && (e.code || e.message));
      body = '<p class="er-note">' + esc(e && e.code === 'SUPPLEMENTS_UNREADABLE' ? String(e.message).replace(/^Invoice not made: /, 'No total shown: ') : 'Could not read what was approved just now. Reload to try again.') + '</p>';
    }
    let p = document.getElementById('approvedSheet');
    if (!body) { if (p) p.remove(); return; }
    if (!p) {
      p = document.createElement('div');
      p.id = 'approvedSheet'; p.className = 'panel cpo-money er-panel';
      p.addEventListener('click', onClick);
      before.parentNode.insertBefore(p, before);
    }
    p.innerHTML = '<div class="panel-title">What was approved</div>' + body;
  }
  async function onClick(ev) {
    const b = ev.target.closest('[data-er-settle]');
    if (!b || b.disabled) return;
    b.disabled = true;
    try {
      const r = await ER().settle(w._customerId, b.dataset.doc, b.dataset.erSettle);
      if (r.patch && w._leadDoc) Object.assign(w._leadDoc, r.patch);
      toast(r.text, r.patch ? 'success' : 'warning');
    } catch (e) { toast('Could not save: ' + ((e && (e.code || e.message)) || 'error'), 'error'); }
    render();
  }

  w.addEventListener('nbd:data-refreshed', (e) => { if (!e || !e.detail || !e.detail.source || /estimates|invoices|leads/.test(e.detail.source)) render(); });
  w.NBDApprovedSheet = { render, mayRead, sheetHtml, logHtml };
})();
