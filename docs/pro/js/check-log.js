/**
 * check-log.js: Money -> Check log (flag progressBills, off; 2026-12-29). The checks customers paid with.
 *
 * Every row is a payment somebody already recorded as a check on an invoice: its number, the day it came in, the
 * amount and the invoice. Three things are typed here, onto that same payment: the check number when it is missing,
 * the name on the check, and the day it was deposited. The amount, the day and who recorded it are never changed
 * (firestore.rules payKept holds that too).
 *
 * NEVER a bank number. The routing and account numbers printed along the bottom of a check are not asked for, not
 * read and not kept: text that looks like one is refused here, and an old one is not shown. A photo of a check is
 * never opened, read or sent to anything by this file.
 *
 * Loaded by money-dashboard.js on the first press. The top half is pure: tests/check-log-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cents = (v) => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : 0; };
  const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const PAYER = { homeowner: 'Homeowner', insurance: 'Insurance carrier', mortgage: 'Mortgage company' };
  const DEAD = /^(void|voided|cancell?ed)$/i;

  function msOf(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : 0;
  }
  const dayText = (ms) => (ms ? new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date');
  function localDay(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /** Nine digits that pass the routing-number check, or a run too long to be a check number. */
  function looksLikeBankNumber(v) {
    return (String(v == null ? '' : v).replace(/[ .\-:|]/g, '').match(/\d+/g) || []).some((d) => {
      if (d.length > 10) return true;
      if (d.length !== 9) return false;
      const n = d.split('').map(Number);
      return (3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + n[2] + n[5] + n[8]) % 10 === 0;
    });
  }
  const safe = (v) => (looksLikeBankNumber(v) ? '' : String(v == null ? '' : v).trim());

  /**
   * invoices → the check rows, newest first. pairs(payments) says which payments were reversed
   * (invoice-pipeline.js reversalPairs). A bounced or mistyped check stays listed, marked, and counts for nothing.
   */
  function rowsOf(invoices, pairs) {
    const out = [];
    (invoices || []).forEach((inv) => {
      if (!inv || inv.deleted === true || DEAD.test(String(inv.status || ''))) return;
      const list = Array.isArray(inv.payments) ? inv.payments : [], gone = pairs(list);
      list.forEach((p, i) => {
        if (!p || p.method !== 'check' || !(cents(p.amount) > 0)) return;
        out.push({ invoiceId: inv.id, index: i, leadId: inv.leadId || '', customer: String(inv.customerName || 'Customer'),
          invoice: String(inv.invoiceNumber || (inv.paper && inv.paper.invoice && inv.paper.invoice.instanceId) || inv.stripeInvoiceNumber || '').trim(),
          number: safe(p.reference), hidden: !!p.reference && !safe(p.reference), atMs: msOf(p.at || p.date), cents: cents(p.amount),
          from: safe(p.checkFrom) || PAYER[p.payer] || '', typedFrom: safe(p.checkFrom), depositedOn: DAY.test(String(p.depositedOn || '')) ? p.depositedOn : '', reversed: gone.has(i) });
      });
    });
    return out.sort((a, b) => b.atMs - a.atMs || b.cents - a.cents);
  }
  function totals(rows) {
    const live = rows.filter((r) => !r.reversed), sum = (l) => l.reduce((s, r) => s + r.cents, 0), wait = live.filter((r) => !r.depositedOn);
    return { count: live.length, cents: sum(live), waiting: wait.length, waitingCents: sum(wait) };
  }

  /** The typed fields, checked. today = 'YYYY-MM-DD'. → { ok, value } | { ok: false, why } */
  function check(input, row, today) {
    const number = String(input.number || '').trim().replace(/^#\s*/, ''), from = String(input.from || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(), on = String(input.depositedOn || '').trim();
    if (looksLikeBankNumber(number) || looksLikeBankNumber(from)) return { ok: false, why: 'That looks like a bank number. Type only the check number, from the top right corner. NBD Pro never keeps bank numbers.' };
    if (number && !/^[A-Za-z0-9-]{1,12}$/.test(number)) return { ok: false, why: 'A check number is up to 12 letters and numbers.' };
    if (from.length > 80) return { ok: false, why: 'That name is too long.' };
    if (on) {
      if (!DAY.test(on) || localDay(new Date(on + 'T12:00:00')) !== on) return { ok: false, why: 'Pick the day it was deposited.' };
      if (on > today) return { ok: false, why: 'That day has not come yet.' };
      if (row && row.atMs && on < localDay(new Date(row.atMs))) return { ok: false, why: 'That is before the day the check came in.' };
    }
    return { ok: true, value: { number, from, depositedOn: on } };
  }
  /** payments[] with the three typed fields on one check. The money on it is copied as it is. */
  function patch(payments, index, value) {
    const next = payments.slice(), p = Object.assign({}, next[index]);
    const put = (k, v) => { if (v) p[k] = v; else delete p[k]; };
    put('reference', value.number); put('checkFrom', value.from); put('depositedOn', value.depositedOn);
    next[index] = p;
    return next;
  }

  function html(S) {
    if (S.error) return '<p class="pb-warn" role="alert">' + esc(S.error) + '</p>';
    if (!S.rows) return '<p class="pb-sub">Loading…</p>';
    const t = totals(S.rows), show = S.rows.filter((r) => S.show !== 'wait' || (!r.depositedOn && !r.reversed));
    const chip = (k, label) => '<button type="button" class="btn ' + (S.show === k ? 'btn-orange' : 'btn-ghost') + '" data-ck="show" data-id="' + k + '" aria-pressed="' + (S.show === k) + '">' + label + '</button>';
    return '<div class="pb-top"><span>Checks<b>' + t.count + '</b></span><span>Received<b>' + money(t.cents) + '</b></span><span>Not deposited<b>' + money(t.waitingCents) + '</b></span></div>'
      + '<div class="pb-chips">' + chip('wait', 'Not deposited (' + t.waiting + ')') + chip('all', 'All checks') + '</div>'
      + (show.length ? '<ul class="pb-list">' + show.slice(0, S.max).map((r) => {
        const key = r.invoiceId + ':' + r.index, on = S.edit === key;
        return '<li><span><b>' + (r.number ? 'Check ' + esc(r.number) : 'No check number') + '</b><small>' + esc(dayText(r.atMs)) + ' · ' + esc(r.from ? r.from + ', ' + r.customer : r.customer) + '</small><small>' + (r.invoice ? 'Invoice ' + esc(r.invoice) : 'Invoice with no number yet')
          + ' · ' + (r.reversed ? 'Reversed, not counted' : r.depositedOn ? 'Deposited ' + esc(dayText(new Date(r.depositedOn + 'T12:00:00').getTime())) : 'Not deposited') + '</small></span><b class="pb-amt">' + money(r.cents) + '</b>'
          + (r.reversed || on ? '' : '<button type="button" class="btn btn-ghost" data-ck="edit" data-id="' + esc(key) + '">' + (r.depositedOn ? 'Edit' : 'Fill in') + '</button>')
          + (on ? '<div class="pb-form"><label>Check number<input class="ui-input-lg" id="ckNum" maxlength="20" autocomplete="off" value="' + esc(r.number) + '"></label><label>Name on the check<input class="ui-input-lg" id="ckFrom" maxlength="100" autocomplete="off" value="' + esc(r.typedFrom) + '"></label><label>Deposited on<input class="ui-input-lg" id="ckOn" type="date" max="' + esc(localDay(new Date())) + '" value="' + esc(r.depositedOn) + '"></label></div>'
            + '<div class="pb-msg" role="alert">' + esc(S.msg) + '</div><div class="pb-foot"><button type="button" class="btn btn-ghost" data-ck="cancel">Cancel</button><button type="button" class="btn btn-orange" data-ck="save"' + (S.busy ? ' disabled' : '') + '>Save</button></div>' : '') + '</li>';
      }).join('') + '</ul>' + (show.length > S.max ? '<button type="button" class="btn btn-ghost" data-ck="more">Show more</button>' : '') : '<p class="pb-sub">' + (S.show === 'wait' && S.rows.length ? 'Every check is marked deposited.' : 'No checks recorded yet. Record payment on a customer adds them here.') + '</p>')
      + '<p class="pb-sub">Never type the bank numbers from the bottom of a check. Refresh Money to load new payments.</p>';
  }

  const api = { looksLikeBankNumber, rowsOf, totals, check, patch, html, localDay };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (!root || !root.document || root.NBDCheckLog) return;

  const doc = root.document;
  let S = null;
  const draw = () => { const el = doc.getElementById('ckBody'); if (el && S) el.innerHTML = html(S); };
  async function save() {
    const st = S, r = st.rows.find((x) => x.invoiceId + ':' + x.index === st.edit), IP = root.InvoicePipeline;
    if (!r || st.busy) return;
    const typed = { number: doc.getElementById('ckNum').value, from: doc.getElementById('ckFrom').value, depositedOn: doc.getElementById('ckOn').value };
    const c = check(typed, r, localDay(new Date()));
    const keep = (m) => { st.msg = m; draw(); doc.getElementById('ckNum').value = typed.number; doc.getElementById('ckFrom').value = typed.from; doc.getElementById('ckOn').value = typed.depositedOn; };
    if (!c.ok) { keep(c.why); return; }
    const inv = st.invoices.find((x) => x.id === r.invoiceId), key = IP.paymentKey(inv.payments[r.index]), ref = root.doc(root.db || root._db, 'invoices', r.invoiceId);
    st.busy = true;
    try {
      // Read, match and write in one step: a payment recorded meanwhile is never lost, and only the check that was opened changes.
      inv.payments = await root.runTransaction(root.db || root._db, async (tx) => {
        const snap = await tx.get(ref), pays = (snap.exists() && snap.data().payments) || [], i = IP.findPaymentIndex(pays, r.index, key);
        if (i < 0 || pays[i].method !== 'check') throw new Error('That payment changed. Refresh Money and try again.');
        const next = patch(pays, i, c.value);
        tx.update(ref, { payments: next, updatedAt: new Date() });
        return next;
      });
      st.rows = rowsOf(st.invoices, IP.reversalPairs); st.edit = null; st.msg = ''; st.busy = false;
      if (S === st) draw();
    } catch (e) {
      st.busy = false;
      if (S === st) keep(/permission/i.test(String((e && (e.code || e.message)) || '')) ? 'Not saved: you can\'t change this invoice.' : 'Not saved. ' + ((e && e.message) || 'Try again.'));
    }
  }
  /** invoices = the ones Money already read (null = they could not be read). */
  function open(invoices) {
    if (!root._user || doc.getElementById('ckOverlay')) return;
    const IP = root.InvoicePipeline;
    S = { invoices, rows: invoices && IP ? rowsOf(invoices, IP.reversalPairs) : null, error: invoices && IP ? '' : 'The invoices could not be read just now. Refresh Money and try again.', show: 'wait', max: 50, edit: null, msg: '', busy: false };
    const ov = doc.createElement('div');
    ov.id = 'ckOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal pb-modal"><button type="button" class="modal-close" data-ck="close" title="Close" aria-label="Close">✕</button><h3 class="pb-title">Check log</h3><div id="ckBody"></div></div>';
    doc.body.appendChild(ov);
    ov.addEventListener('click', (ev) => {
      const t = ev.target.closest && ev.target.closest('[data-ck]');
      if (!t || !S) return;
      const a = t.dataset.ck;
      if (a === 'close') close();
      else if (a === 'show') { S.show = t.dataset.id; S.edit = null; S.msg = ''; draw(); }
      else if (a === 'edit') { S.edit = t.dataset.id; S.msg = ''; draw(); }
      else if (a === 'cancel') { S.edit = null; S.msg = ''; draw(); }
      else if (a === 'more') { S.max += 50; draw(); }
      else if (a === 'save') save();
    });
    draw();
    if (root.nbdModal) root.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
  }
  function teardown() { const ov = doc.getElementById('ckOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = doc.getElementById('ckOverlay'); if (ov && root.nbdModal) root.nbdModal.close(ov); teardown(); }
  root.NBDCheckLog = Object.assign({ open }, api);
})(typeof window !== 'undefined' ? window : null);
