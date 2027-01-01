/**
 * job-payments.js: "Payments on this job" on the customer page, under "Crew and pay" (flag jobCrewPay, off unless it is
 * switched on, 2026-12-31). What the homeowner paid and what suppliers were paid, each with its note and photos, and a
 * "+ Payment" button for each. Crew and sub pay is in the panel above it (job-crew-pay.js), which loads this one, checks
 * the login (the owner's only) and hands over the job and its costs.
 *
 * No second store: money in is the invoice's own payments (the same Record payment form as everywhere else), money out is
 * an /expenses row like any other cost. Saving moves no money and sends nothing.
 *
 * The first half is pure. Tests: tests/pay-photos-2026-12-31.test.js.
 */
(function (root) {
  'use strict';

  const L = () => (root && root.NBDJobCrewPayLogic) || (typeof require === 'function' ? require('./job-crew-pay-logic.js') : null);
  const SP = () => (root && root.NBDSubPaymentsLogic) || (typeof require === 'function' ? require('./sub-payments-logic.js') : null);
  const PH = () => (root && root.NBDPayPhotos) || (typeof require === 'function' ? require('./pay-photos.js') : null);
  const str = (v) => String(v == null ? '' : v).trim();
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const KINDS = [['materials', 'Materials'], ['equipment_dumpster', 'Dumpster or equipment'], ['permits_fees', 'Permit or fee'], ['disposal', 'Dump fee'], ['other_direct', 'Something else for the job']];
  const DUP_DAYS = 5;

  const cents = (v) => Math.round((parseFloat(v) || 0) * 100), when = (v) => { const d = v == null || v === '' ? null : typeof v.toDate === 'function' ? v.toDate() : new Date(v); return d && !isNaN(d.getTime()) ? d.getTime() : NaN; };
  /** What an invoice says beside its list of payments, by the job statement's rule: money sent back, and a paid invoice that has no list. */
  function besides(inv) {
    const out = (Array.isArray(inv.refunds) ? inv.refunds : []).filter((r) => r && cents(r.amount) > 0 && ['failed', 'canceled', 'won'].indexOf(r.status) === -1).map((r) => ({ amount: -cents(r.amount) / 100, atMs: when(r.at || r.createdAt), methodLabel: 'Sent back to them' }));
    const total = cents(inv.total != null ? inv.total : inv.amount), paid = (inv.payments || []).length ? 0 : cents(inv.amountPaid) || Math.max(0, total - (inv.balanceDue != null ? cents(inv.balanceDue) : str(inv.status).toLowerCase() === 'paid' ? 0 : total));
    return (paid > 0 ? [{ amount: paid / 100, atMs: when(inv.paidAt || inv.lastPaymentAt), methodLabel: 'Payment, no details saved' }] : []).concat(out).map((r) => Object.assign({ plain: true, note: '', reference: '' }, r));
  }
  /** The homeowner's payments on this job, newest first. rowsOf = invoice-pipeline.js paymentHistoryRows. */
  function moneyIn(invoices, jobId, jobs, rowsOf) {
    const out = [];
    L().rowsForJob(invoices, jobId, jobs).filter((i) => i && i.deleted !== true && !/^(void|voided|cancell?ed)$/.test(str(i.status).toLowerCase()))
      .forEach((inv) => ((inv.payments || []).length ? rowsOf(inv) : []).concat(besides(inv)).forEach((r) => out.push(Object.assign({ invoiceId: inv.id, entry: (inv.payments || [])[r.index] || {} }, r))));
    return out.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
  }
  /** What this job paid to anyone who isn't crew or a sub, newest first. An estimate is not a payment. */
  const costsOf = (rows) => (rows || []).filter((e) => e && e.deleted !== true && e.estimated !== true && e.costType === 'direct' && ['subcontractor', 'direct_labor'].indexOf(e.category) === -1 && SP().centsOf(e) !== 0)
    .sort((a, b) => (SP().dayNum(b.date) || 0) - (SP().dayNum(a.date) || 0));

  /** A supplier payment that may be on the books already: the same total within five days, for the same name or on this job. */
  function alreadyThere(rows, f, cents, leadId) {
    const d = SP().dayNum(f.date), key = SP().payeeKey(f.who);
    return (rows || []).find((e) => {
      if (!e || e.deleted === true || e.estimated === true || SP().centsOf(e) !== cents) return false;
      const x = SP().dayNum(e.date), k = SP().payeeKey(e.supplier);
      return x != null && d != null && Math.abs(x - d) <= DUP_DAYS && (k === key || SP().similarKeys(k, key) || e.leadId === leadId);
    }) || null;
  }
  /** The form -> an /expenses row's fields, or { error }. */
  function costFields(f, o) {
    const G = L(), who = str(f.who).slice(0, 120), cents = G.cents(f.amount);
    if (!who) return { error: 'Who did you pay?' };
    if (!(cents > 0)) return { error: 'Put in an amount greater than $0.' };
    if (cents > 99999999) return { error: 'That amount is too large.' };
    if (!G.HOW.some((h) => h[0] === f.how)) return { error: 'Say how you paid.' };
    if (f.how === 'card' && !G.CARDS.some((c) => c[0] === f.card)) return { error: 'Which card did you use?' };
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(f.date));
    if (!m) return { error: 'Pick the day it was paid.' };
    if (str(f.date) > o.today) return { error: 'The day it was paid can’t be in the future.' };
    const out = {
      leadId: o.leadId, jobId: str(o.jobId) || null, category: KINDS.some((k) => k[0] === f.kind) ? f.kind : 'materials', costType: 'direct', supplier: who, amountCents: cents, taxCents: 0, currency: 'USD',
      date: new Date(+m[1], +m[2] - 1, +m[3]), note: str(f.note).slice(0, 500), paymentMethod: f.how === 'card' ? 'other' : f.how, paidFrom: f.how === 'card' ? f.card : f.how === 'cash' || f.how === 'check' ? f.how : 'other',
      receiptStoragePath: (o.paths || [])[0] || null, needsReview: false,
    };
    if ((o.paths || []).length > 1) out.proofPaths = o.paths.slice(1);
    const no = f.how === 'check' ? str(f.checkNo).replace(/[^0-9A-Za-z-]/g, '').slice(0, 20) : '';
    if (no) out.checkNumber = no;
    return { fields: out };
  }

  // ── the screens, as text ──
  const act = (a, words, cls, more) => '<button type="button" class="btn ' + (cls || 'btn-ghost') + ' pr-small" data-jp="' + a + '"' + (more || '') + '>' + words + '</button>';
  const day = (v) => { const d = v == null || v === '' ? null : typeof v.toDate === 'function' ? v.toDate() : new Date(v); return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No date'; };
  const thumbs = (x) => (root && root.NBDProofPhotos ? root.NBDProofPhotos.thumbsHtml(PH().photosOf(x)) : '');
  const card = (left, amount, note, photos, btn, off) => '<div class="jcp-pay"><div class="jcp-row"><span>' + left + '</span><b>' + (off ? '<s>' + amount + '</s>' : amount) + '</b></div>' + (note ? '<div class="pr-muted">' + esc(note) + '</div>' : '') + photos + btn + '</div>';
  const more = (x) => '📎 ' + (PH().photosOf(x).length || x.note ? PH().label(x) : 'Add a note or photo');

  /** v: { state, ins, costs, uid, busy, current (false: another of their jobs is on the page) } */
  function cardHtml(v) {
    const G = L(), dis = v.busy ? ' disabled' : '';
    if (v.state === 'error') return '<div class="pr-warn">The payments didn’t load.</div>' + act('retry', 'Try again');
    const inSum = v.ins.reduce((n, r) => n + (r.reversed ? 0 : Math.round(r.amount * 100)), 0), outSum = v.costs.reduce((n, e) => n + SP().centsOf(e), 0);
    const sec = (title, sum, body, none, btn) => '<div class="jcp-person"><div class="jcp-row"><b>' + title + '</b><b>' + (body ? G.usd(sum) : '') + '</b></div>' + (body || '<div class="pr-muted">' + none + '</div>') + '<div class="pr-row">' + btn + '</div></div>';
    return sec('Homeowner paid you', inSum, v.ins.map((r) => card(esc(day(r.atMs)) + ', ' + esc(r.methodLabel) + (r.reference ? ' ' + esc(r.reference) : '') + (r.reversed ? ', reversed' : ''), G.usd(Math.round(r.amount * 100)), r.note, thumbs(r.entry),
      r.plain || r.isStripe || (r.reversed && !PH().photosOf(r.entry).length) ? '' : '<div class="pr-row">' + act('in-more', more(r.entry), '', ' data-id="' + esc(r.invoiceId) + '" data-n="' + r.index + '" data-rec="' + (Number.isFinite(r.keyRecordedAtMs) ? r.keyRecordedAtMs : '') + '"' + dis) + '</div>', r.reversed)).join(''), 'Nothing yet.', v.current === false ? '<div class="pr-muted">Record payment goes on their current job. For this one, use Mark paid on its own invoice.</div>' : act('in', '+ Payment from the homeowner', '', dis))
      + sec('You paid suppliers and others', outSum, v.costs.map((e) => card(esc(day(e.date)) + ', ' + esc(e.supplier || 'No name') + (e.checkNumber ? ', check ' + esc(e.checkNumber) : ''), G.usd(SP().centsOf(e)), e.note, thumbs(e),
        e.userId === v.uid ? '<div class="pr-row">' + act('out-more', more(e), '', ' data-id="' + esc(e.id) + '"' + dis) + '</div>' : '')).join(''), 'Nothing yet.', act('out', '+ Payment to a supplier', '', dis))
      + '<div class="pr-muted">Fix an amount or take one off in Expenses. Only the login that added a photo can open it, and the customer never sees them.</div>';
  }

  /** The supplier form. f: { who, amount, date, kind, how, card, checkNo, note }, sh: { today, err, wait, dup, busy } */
  function formHtml(f, sh) {
    const G = L(), dis = sh.busy ? ' disabled' : '';
    const field = (k, name, more2, wide) => '<label class="pr-field' + (wide ? ' pr-field-wide' : '') + '">' + name + '<input id="jp-' + k + '" data-jp-in="' + k + '" autocomplete="off" ' + (more2 || 'type="text"') + ' value="' + esc(f[k]) + '"' + dis + '></label>';
    const pick = (k, name, pairs) => '<label class="pr-field">' + name + '<select id="jp-' + k + '" data-jp-in="' + k + '"' + dis + '>' + pairs.map((p) => '<option value="' + p[0] + '"' + (f[k] === p[0] ? ' selected' : '') + '>' + esc(p[1]) + '</option>').join('') + '</select></label>';
    return '<div class="jcp-sheet" role="dialog" aria-modal="true" aria-labelledby="jpTitle"><div class="jcp-top"><h2 id="jpTitle" tabindex="-1">Payment to a supplier</h2>' + act('close', 'Close', '', dis) + '</div>'
      + '<div class="pr-edit">' + field('who', 'Paid to', 'type="text" maxlength="120"', true) + field('amount', 'Total, with tax', 'type="text" inputmode="decimal"') + field('date', 'Day paid', 'type="date" max="' + sh.today + '"') + pick('kind', 'What for?', KINDS) + '</div>'
      + '<div class="jcp-lab">How did you pay?</div><div class="jcp-chips" role="group" aria-label="How did you pay?">' + G.HOW.map((h) => '<button type="button" class="jcp-chip" data-jp="how" data-v="' + h[0] + '" aria-pressed="' + (f.how === h[0]) + '"' + dis + '>' + h[1] + '</button>').join('') + '</div>'
      + '<div class="pr-edit">' + (f.how === 'card' ? pick('card', 'Which card?', [['', 'Pick one']].concat(G.CARDS)) : '') + (f.how === 'check' ? field('checkNo', 'Check number', 'type="text" inputmode="numeric" maxlength="20"') : '') + field('note', 'Note', 'type="text" maxlength="500"', true) + '</div><div id="jpTray"></div>'
      + (sh.dup ? '<div class="jcp-ask" role="alert"><div class="jcp-q">You may already have this one</div><div>' + esc(sh.dup.supplier || 'No name') + ', ' + G.usd(SP().centsOf(sh.dup)) + ', ' + esc(day(sh.dup.date)) + (sh.dup.where ? ', ' + sh.dup.where : '') + '.</div><div class="pr-row">' + act('dup-same', 'Same payment, don’t add it', 'btn-orange', dis) + act('dup-new', 'No, this is another one', '', dis) + '</div></div>' : '')
      + '<div class="jcp-end"><div class="pr-msg" role="alert">' + esc(sh.err || '') + '</div><div class="pr-muted" role="status">' + esc(sh.wait || '') + '</div><div class="pr-row">' + act('save', sh.busy ? 'Saving…' : 'Save payment', 'btn-orange', dis) + '</div></div></div>';
  }

  const pure = { KINDS, moneyIn, costsOf, alreadyThere, costFields, cardHtml, formHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── the page ──
  const doc = root.document, $ = (id) => doc.getElementById(id);
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); };
  const S = { ctx: null, key: '', seen: null, state: '', invoices: [], sheet: null, form: null, tray: null, busy: false };

  /**
   * ctx: { after (the element to sit under), leadId, jobId, current (is that their current job), jobs[], rows[] (this customer's costs), quiet, uid, companyId,
   *        today, fresh(query), mine(), reload() }. The caller has already checked who is asking.
   */
  function render(ctx) {
    S.ctx = ctx;
    const key = ctx ? ctx.leadId : '';
    if (S.key !== key) { Object.assign(S, { key: key, state: 'loading', invoices: [] }); shut(); if (ctx) load(); }
    // One that is already saving finishes on the job it was opened for, and says so itself.
    if (S.sheet && !S.sheet.busy && S.sheet.job !== (ctx && ctx.jobId)) { shut(); toast('The page moved to another job, so that payment wasn’t saved.', 'warn'); }
    draw();
  }
  function hide() {
    if (S.sheet) return; // a form is open: what is typed in it stays
    S.ctx = null; S.key = ''; const el = $('jobPayments'); if (el) el.remove();
  }
  function draw() {
    const c = S.ctx; let el = $('jobPayments');
    if (!c) return;
    const IP = root.InvoicePipeline, ins = moneyIn(S.invoices, c.jobId, c.jobs, IP ? IP.paymentHistoryRows : () => []), costs = costsOf(L().rowsForJob(c.rows, c.jobId, c.jobs));
    if (S.state === 'loading' || (c.quiet && !ins.length && !costs.length)) { if (el) el.hidden = true; return; }
    if (!el) { el = doc.createElement('div'); el.className = 'panel'; el.id = 'jobPayments'; }
    if (c.after.nextSibling !== el) c.after.parentNode.insertBefore(el, c.after.nextSibling);
    el.hidden = false;
    el.innerHTML = '<div class="panel-head pr-head"><div class="panel-title">Payments on this job</div></div>' + cardHtml({ state: S.state, ins: ins, costs: costs, uid: c.uid, busy: S.busy, current: c.current });
    if (root.NBDProofPhotos) root.NBDProofPhotos.hydrate(el);
  }
  async function load() {
    const key = S.key, c = S.ctx;
    try {
      const got = await c.fresh(root.query(root.collection(root.db, 'invoices'), c.companyId ? root.where('companyId', '==', c.companyId) : root.where('createdBy', '==', c.uid), root.where('leadId', '==', c.leadId)));
      // The invoice code is big, so it only comes in when there is a payment to read.
      if (got.some((i) => (i.payments || []).length) && !root.InvoicePipeline) { if (!root._db) root._db = root.db; await root.ScriptLoader.load('js/invoice-pipeline.js?v=59'); }
      if (S.key !== key) return;
      S.invoices = got; S.state = 'ready';
    } catch (e) { if (S.key !== key) return; S.state = 'error'; console.warn('[job-payments] load failed:', e && (e.code || e.message)); }
    draw();
  }

  // ── the supplier form ──
  function shut() { const ov = $('jpOverlay'); if (ov) { ov.remove(); doc.body.classList.remove('jcp-lock'); } S.sheet = null; S.form = null; S.tray = null; }
  function paint() {
    let ov = $('jpOverlay'); const y = ov ? ov.scrollTop : 0, a = doc.activeElement, id = ov && a && ov.contains(a) ? a.id : '', first = !ov;
    if (!ov) { ov = doc.createElement('div'); ov.id = 'jpOverlay'; ov.className = 'jcp-overlay'; doc.body.appendChild(ov); doc.body.classList.add('jcp-lock'); }
    const kept = $('jpTray');
    ov.innerHTML = formHtml(S.form, S.sheet);
    // The picked photos stay picked while the rest of the form is drawn again.
    if (kept && S.tray) $('jpTray').replaceWith(kept); else S.tray = PH().tray($('jpTray'), PH().MAX, () => { S.sheet.touched = true; S.sheet.paths = null; });
    ov.scrollTop = y;
    const to = (!first && id && $(id)) || $('jpTitle'); if (to) to.focus({ preventScroll: true });
  }
  function openForm() {
    const c = S.ctx;
    S.form = { who: '', amount: '', date: c.today, kind: 'materials', how: '', card: '', checkNo: '', note: '' };
    S.sheet = { job: c.jobId, today: c.today, err: '', wait: '', dup: null, sure: false, busy: false, touched: false, paths: null };
    paint();
  }
  async function close() {
    if (!S.sheet || S.sheet.busy) return;
    if (S.sheet.touched && !(await (root.nbdConfirm || ((x) => root.confirm(x)))('Close without saving?'))) return;
    shut();
    const b = $('jobPayments') && $('jobPayments').querySelector('[data-jp="out"]'); if (b) b.focus();
  }
  async function save() {
    // As it was when Save was tapped: typing meanwhile changes nothing.
    const c = S.ctx, sh = S.sheet, f = Object.assign({}, S.form), me = c.uid, o = { leadId: c.leadId, jobId: c.jobId, today: sh.today };
    const got = costFields(f, o);
    if (got.error) { sh.err = got.error; paint(); return; }
    if (root.navigator && root.navigator.onLine === false) { sh.err = 'There’s no signal right now, so nothing was saved. Try again when you have one.'; paint(); return; }
    sh.busy = true; sh.err = ''; sh.dup = null; paint();
    const t = setTimeout(() => { if (S.sheet === sh) { sh.wait = 'Still waiting for a signal. Leave this open: it saves when the signal comes back, so don’t put it in twice.'; paint(); } }, 12000);
    let step = 'look';
    try {
      if (!sh.sure) {
        // By date, not by amount: a scanned or imported receipt keeps its tax apart from its amount.
        const d = got.fields.date, by = (n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
        const same = await c.fresh(root.query(root.collection(root.db, 'expenses'), c.mine(), root.where('date', '>=', by(-DUP_DAYS)), root.where('date', '<', by(DUP_DAYS + 1)), root.orderBy('date', 'desc')));
        const hit = alreadyThere(same.concat(c.rows), f, got.fields.amountCents, c.leadId);
        if (hit) { sh.dup = Object.assign({}, hit, { where: hit.leadId === c.leadId ? 'on this customer' : hit.leadId ? 'on another job' : 'with no job on it yet' }); return; }
      }
      const files = S.tray.files();
      step = 'photo';
      if (files.length && !sh.paths) sh.paths = (await PH().send(files, PH().costFolder())).map((x) => x.path);
      step = 'save';
      await root.addDoc(root.collection(root.db, 'expenses'), Object.assign(costFields(f, Object.assign({ paths: sh.paths || [] }, o)).fields, {
        userId: me, companyId: c.companyId || me, source: 'job_payments', editLog: [], createdAt: root.serverTimestamp(), createdBy: me, updatedAt: root.serverTimestamp(),
      }));
      step = '';
    } catch (e) {
      console.warn('[job-payments] not saved:', step, e && (e.code || e.message));
      sh.err = step === 'photo' ? 'The photo didn’t upload. Nothing was saved. Use a photo, screenshot or PDF under 25 MB, or take it off.' : 'That didn’t save. Nothing was added. Check your signal and try again.';
    } finally {
      clearTimeout(t); sh.busy = false; sh.wait = '';
      if (S.sheet === sh && step) paint();
    }
    if (step && S.sheet !== sh) toast(sh.err || 'That payment wasn’t saved.', 'error');
    if (step) return;
    if (S.sheet === sh) shut();
    toast('Payment saved.', 'success');
    try { root.dispatchEvent(new CustomEvent('nbd:crew-pay-saved', { detail: { leadId: c.leadId } })); } catch (e) { /* the cost screens read again when opened */ }
    c.reload();
  }

  function onClick(ev) {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-jp]');
    if (!t || t.disabled || !S.ctx) return;
    const a = t.getAttribute('data-jp'), id = t.getAttribute('data-id'), c = S.ctx;
    if (a === 'retry') { S.state = 'loading'; draw(); load(); return; }
    if (a === 'in') { root.NBDCustomerInvoices.recordPayment(c.leadId); return; }
    if (a === 'in-more') { const r = t.getAttribute('data-rec'); PH().openPayment(id, +t.getAttribute('data-n'), r ? +r : NaN, () => load()); return; }
    if (a === 'out-more') { PH().openCost(id, () => c.reload()); return; }
    if (a === 'out') { openForm(); return; }
    if (!S.sheet || S.sheet.busy) return;
    if (a === 'close') { close(); return; }
    if (a === 'how') { S.form.how = t.getAttribute('data-v'); S.sheet.touched = true; S.sheet.err = ''; paint(); const b = doc.querySelector('#jpOverlay [data-v="' + S.form.how + '"]'); if (b) b.focus({ preventScroll: true }); return; }
    if (a === 'dup-same') { shut(); toast('Nothing added. It’s the one you already have.', 'info'); return; }
    if (a === 'dup-new') { S.sheet.sure = true; save(); return; }
    if (a === 'save') save();
  }
  function onInput(ev) {
    const k = ev.target && ev.target.getAttribute && ev.target.getAttribute('data-jp-in');
    if (!k || !S.sheet || S.sheet.busy) return;
    S.form[k] = ev.target.value; S.sheet.touched = true;
    if (k === 'who' || k === 'amount' || k === 'date') S.sheet.sure = false;
  }
  // The page's own invoice list is drawn again after a payment is recorded anywhere on it: read the payments again then.
  const list = $('invoiceList');
  if (list && root.MutationObserver) new root.MutationObserver(() => { if (S.ctx && S.state === 'ready') load(); }).observe(list, { childList: true });
  doc.addEventListener('click', onClick);
  doc.addEventListener('input', onInput);
  doc.addEventListener('change', onInput);
  doc.addEventListener('keydown', (ev) => {
    const ov = $('jpOverlay');
    if (!ov || !ov.contains(doc.activeElement)) return;
    if (ev.key === 'Escape') { close(); return; }
    if (ev.key !== 'Tab') return;
    const all = Array.from(ov.querySelectorAll('button:not([disabled]),input,select')), first = all[0], last = all[all.length - 1];
    if (ev.shiftKey && (doc.activeElement === first || doc.activeElement === $('jpTitle'))) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && doc.activeElement === last) { ev.preventDefault(); first.focus(); }
  });

  root.NBDJobPayments = Object.assign({ render, hide, _s: S }, pure);
})(typeof window !== 'undefined' ? window : null);
