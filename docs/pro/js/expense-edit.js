/**
 * expense-edit.js: Expenses -> Edit on one saved cost (J-094, 2026-12-28).
 *
 * A wrong amount used to mean delete and log again, which lost the bank reference, the receipt and the
 * history. This corrects the row in place: amount, sales tax, date, category, supplier, paid from, job
 * and note. Every save adds one entry to the row's editLog (who, when, each old and new value, and why
 * if they say so). A credit stays a credit and a voided cost stays voided: neither is offered here.
 *
 * firstSaved: the first time a payee, day, amount or way of paying is changed, the values the row was
 * saved with are kept on it. The CSV import looks at them too (expense-import-logic.js ledgerRow), so
 * the file it came from still finds it and never loads it a second time.
 *
 * costType is worked out the way the Log Expense form and the receipt sorter do it, and only when the
 * category or the job changes, so nothing moves between job cost and overhead by itself.
 *
 * Loaded by expenses.js on the first press (openEdit). Exposes window.NBDExpenseEdit { open } and the
 * pure rules for tests { read, buildPatch }.
 */
(function (root) {
  'use strict';
  if (root.NBDExpenseEdit) return;

  const MAX_CENTS = 999999999;  // under the rules' ceiling (amountCents < 1000000000)
  const MAX_LOG = 25;           // the rules' editLog bound
  const OVERHEAD = '__overhead__';
  const C = () => root.ExpenseConfig;
  const EX = () => root.Expenses;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const int = (v) => parseInt(v, 10) || 0;
  const str = (v) => String(v == null ? '' : v).trim();
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t); };
  const flag = (n) => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(n));

  function toMs(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    if (typeof v.seconds === 'number') return v.seconds * 1000;
    const t = new Date(v).getTime();
    return isNaN(t) ? 0 : t;
  }
  function ymd(v) {
    const ms = toMs(v);
    if (!ms) return '';
    const d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dayFrom(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(s));
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] && +m[1] >= 2000 && +m[1] <= 2100 ? d : null;
  }
  /** '$1,234.50' -> 123450. Blank -> 0. Anything else that is not plain money -> null. */
  function cents(v) {
    const s = str(v).replace(/^\$/, '').replace(/,/g, '');
    if (!s) return 0;
    if (!/^(\d+(\.\d{0,2})?|\.\d{1,2})$/.test(s)) return null;
    return Math.round(parseFloat(s) * 100);
  }

  // -- one row, as the form shows it --------------------------------------------
  /** What the form opens with, and what a save is compared against. */
  function read(row) {
    const c = C(), type = row.costType || c.costTypeFor(row.category);
    return {
      amountCents: int(row.amountCents), taxCents: int(row.taxCents), date: ymd(row.date), category: row.category || '',
      supplier: str(row.supplier), paidFrom: row.paidFrom || '', note: str(row.note), miles: row.miles == null ? '' : String(row.miles),
      job: row.leadId || (type === 'overhead' ? OVERHEAD : '')
    };
  }
  function paidLabel(k) { const p = C().PAID_FROM.find((x) => x.key === k); return p ? p.label : ''; }

  /**
   * The form -> what to write. Pure.
   * form: { amount, tax, date, category, supplier, paidFrom, job, note, miles, why } as typed
   * ctx:  { by, nowMs, jobName(id), jobIdFor(id) }
   * -> { error } | { same: true } | { patch, changes: [{ field, from, to }] }
   */
  function buildPatch(row, form, ctx) {
    const c = C(), was = read(row), patch = {}, changes = [];
    const money = (n) => c.formatCents(n);
    const said = (field, from, to) => changes.push({ field, from: String(from || 'none').slice(0, 120), to: String(to || 'none').slice(0, 120) });
    const mileage = row.category === 'mileage';

    const day = dayFrom(form.date);
    if (!day) return { error: 'Pick a date.' };
    const category = mileage ? 'mileage' : str(form.category);
    if (!c.byKey[category] && category !== was.category) return { error: 'Pick a category.' };
    if (category === 'mileage' && !mileage) return { error: 'Mileage is worked out from miles. Log it as a new expense.' };

    let amount = was.amountCents;
    const tax = mileage ? was.taxCents : cents(form.tax);
    if (tax == null || tax > MAX_CENTS) return { error: 'Sales tax must be an amount like 8.40.' };
    if (mileage) {
      const miles = parseFloat(form.miles);
      if (!isFinite(miles) || miles <= 0) return { error: 'Enter miles greater than 0.' };
      const rate = was.date === str(form.date) && row.mileageRateCents ? row.mileageRateCents : c.mileageRateCents(day);
      if (miles !== Number(row.miles) || rate !== row.mileageRateCents) {
        amount = c.mileageAmountCents(miles, rate);
        if (miles !== Number(row.miles)) said('Miles', was.miles, String(miles));
        patch.miles = miles; patch.mileageRateCents = rate;
      }
    } else {
      amount = cents(form.amount);
      if (amount == null) return { error: 'The amount must be a number like 120.00.' };
      if (amount !== was.amountCents && amount <= 0) return { error: 'Enter an amount greater than $0. To take a cost out, delete it.' };
    }
    if (amount > MAX_CENTS) return { error: 'That amount is too large.' };
    // Its other jobs carry the rest of the same payment, so what makes it that payment only changes all together.
    if (row.splitId && (amount !== was.amountCents || tax !== was.taxCents || str(form.date) !== was.date || str(form.supplier).slice(0, 120) !== was.supplier)) return { error: 'This is part of one payment over several jobs. To change the amount, day or name, cross it out from Crew and pay on the job and put it in again.' };
    if (amount !== was.amountCents) { patch.amountCents = amount; said('Amount', money(was.amountCents), money(amount)); }
    if (tax !== was.taxCents) { patch.taxCents = tax; said('Sales tax', money(was.taxCents), money(tax)); }
    if (str(form.date) !== was.date) { patch.date = day; said('Date', was.date, str(form.date)); }

    const supplier = str(form.supplier).slice(0, 120);
    if (supplier !== was.supplier) {
      patch.supplier = supplier; said('Supplier', was.supplier, supplier);
      // The sub it was tied to is no longer who was paid (sub-payments-logic.js resolveSub goes by name then).
      if (row.subId && c.normVendor(supplier) !== c.normVendor(was.supplier)) patch.subId = null;
    }
    if (form.paidFrom != null && form.paidFrom !== was.paidFrom) {
      const paid = c.paidFromKey(form.paidFrom);
      if (!paid) return { error: 'Pick how this was paid.' };
      patch.paidFrom = paid; said('Paid from', paidLabel(was.paidFrom), paidLabel(paid));
    }
    const note = str(form.note).slice(0, 500);
    if (note !== was.note) { patch.note = note; said('Note', was.note, note); }

    const job = str(form.job);
    const jobSaid = (v) => (v === OVERHEAD ? 'Overhead' : v ? ctx.jobName(v) : 'No job yet');
    if (category !== was.category) {
      patch.category = category; said('Category', c.labelFor(was.category), c.labelFor(category));
      if (row.auditKind) patch.auditKind = null; // the auditor's label for the old category; it reads the category without one
    }
    if (job !== was.job) said('Job', jobSaid(was.job), jobSaid(job));
    if (category !== was.category || job !== was.job) {
      const leadId = job && job !== OVERHEAD ? job : null, sorted = !!row.reviewState;
      if (leadId !== (row.leadId || null)) { patch.leadId = leadId; patch.jobId = leadId ? ctx.jobIdFor(leadId) : null; if (Array.isArray(row.matchEvidence)) patch.matchEvidence = ['Picked by hand']; }
      const type = job === OVERHEAD ? 'overhead' : c.costTypeFor(category);
      if (type !== row.costType) patch.costType = type;
      // The receipt sorter's words for the same three answers, and the sub payments page's one.
      const state = leadId ? 'assigned' : type === 'overhead' ? 'overhead' : 'unsorted';
      if ((sorted || (state === 'overhead' && c.costTypeFor(category) === 'direct')) && state !== row.reviewState) patch.reviewState = state;
      if (row.source === 'sub_payments' && (row.notJobCost === true) !== (type === 'overhead')) patch.notJobCost = type === 'overhead';
    }

    if (!changes.length) return { same: true };
    if (!row.firstSaved && ['amountCents', 'taxCents', 'date', 'supplier', 'paidFrom'].some((k) => k in patch)) {
      patch.firstSaved = { supplier: was.supplier, date: was.date, amountCents: was.amountCents, taxCents: was.taxCents, paidFrom: was.paidFrom };
    }
    patch.editLog = (Array.isArray(row.editLog) ? row.editLog : []).concat([
      { at: ctx.nowMs, by: ctx.by, what: 'edit', source: 'expenses', note: str(form.why).slice(0, 300), changes }]).slice(-MAX_LOG);
    return { patch, changes };
  }

  // -- the form --------------------------------------------------------------
  let S = null; // { row }
  const val = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
  const uid = () => (root._user && root._user.uid) || null;
  const leads = () => (root._leads || []).filter((l) => l && l.id);
  function leadName(l) { return str(l.name) || str((l.firstName || '') + ' ' + (l.lastName || '')) || str(l.address) || 'Unnamed job'; }
  function jobName(id) { const l = leads().find((x) => x.id === id); return l ? leadName(l) : 'A job not in your list'; }
  function jobIdFor(id) { const l = leads().find((x) => x.id === id), j = l && l.activeJobId; return typeof j === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(j) ? j : null; }
  const typed = () => ({ amount: val('xeAmount'), tax: val('xeTax'), date: val('xeDate'), category: val('xeCategory'), supplier: val('xeSupplier'), paidFrom: val('xePaidFrom'), job: val('xeJob'), note: val('xeNote'), miles: val('xeMiles'), why: val('xeWhy') });
  const opt = (v, label, on) => '<option value="' + esc(v) + '"' + (on ? ' selected' : '') + '>' + esc(label) + '</option>';
  const field = (id, label, input) => '<div><label class="ui-label-caps" for="' + id + '">' + label + '</label>' + input + '</div>';

  function historyHtml(row) {
    const log = (Array.isArray(row.editLog) ? row.editLog : []).slice().reverse();
    if (!log.length) return '';
    const when = (ms) => new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    return '<details class="xe-log"><summary>History (' + log.length + ')</summary><ul>' + log.map((h) => {
      const what = Array.isArray(h.changes) ? h.changes.map((x) => '<li>' + esc(x.field) + ': ' + esc(x.from) + ' to ' + esc(x.to) + '</li>').join('') : '';
      return '<li><b>' + esc(h.at ? when(toMs(h.at)) : 'Earlier') + '</b> ' + (h.by && h.by === uid() ? 'by you' : h.by ? 'by a teammate' : '') +
        (what ? '<ul>' + what + '</ul>' : '') + (h.note ? '<div>' + esc(h.note) + '</div>' : '') + '</li>';
    }).join('') + '</ul></details>';
  }

  function formHtml(row) {
    const c = C(), w = read(row), mileage = row.category === 'mileage', credit = c.isCredit(row);
    const cats = c.CATEGORIES.filter((x) => x.key !== 'mileage' || mileage).map((x) => opt(x.key, x.label + (x.costType === 'direct' ? ' (job cost)' : ' (overhead)'), x.key === w.category)).join('');
    const list = leads().filter((l) => !l.deleted || l.id === row.leadId).map((l) => ({ id: l.id, name: leadName(l) })).sort((a, b) => a.name.localeCompare(b.name));
    if (row.leadId && !list.some((l) => l.id === row.leadId)) list.unshift({ id: row.leadId, name: jobName(row.leadId) });
    const refunds = !credit && EX().list().filter((e) => e.relatedExpenseId === row.id).length;
    const num = (id, v) => '<input id="' + id + '" type="text" inputmode="decimal" autocomplete="off" class="ui-input-lg" value="' + esc(v) + '">';
    return '<div class="modal exx-maxw440px xe-modal"><button type="button" class="modal-close" data-xe="close" title="Close" aria-label="Close">✕</button>' +
      '<h3 class="exx-m0016px-ct-fs18px">' + (credit ? 'Edit credit' : 'Edit expense') + '</h3>' +
      (credit ? '<p class="xe-hint">This is a credit. Keep the amount positive: it comes off your costs.</p>' : '') +
      (refunds ? '<p class="xe-hint">' + (refunds === 1 ? 'A refund is' : refunds + ' refunds are') + ' tied to this cost. Changing the job here does not move ' + (refunds === 1 ? 'it' : 'them') + '.</p>' : '') +
      '<div class="exx-dgrid-gtc1fr1fr-gap12px">' +
        (mileage ? field('xeMiles', 'Miles', num('xeMiles', w.miles))
          : field('xeAmount', 'Amount before tax ($)', num('xeAmount', (w.amountCents / 100).toFixed(2))) + field('xeTax', 'Sales tax ($)', num('xeTax', w.taxCents ? (w.taxCents / 100).toFixed(2) : ''))) +
      '</div><div class="xe-total" id="xeTotal" role="status"></div>' +
      '<div class="xe-fields">' +
        field('xeDate', 'Date', '<input id="xeDate" type="date" class="ui-input-lg" value="' + esc(w.date) + '">') +
        field('xeSupplier', 'Supplier / vendor', '<input id="xeSupplier" type="text" maxlength="120" autocomplete="off" class="ui-input-lg" value="' + esc(w.supplier) + '">') +
        (mileage ? '' : field('xeCategory', 'Category', '<select id="xeCategory" class="ui-input-lg">' + (c.byKey[w.category] ? '' : opt(w.category, c.labelFor(w.category), true)) + cats + '</select>')) +
        field('xeJob', 'Job', '<select id="xeJob" class="ui-input-lg">' + opt(OVERHEAD, 'Overhead, no job', w.job === OVERHEAD) + opt('', 'No job yet', w.job === '') + list.map((l) => opt(l.id, l.name, l.id === w.job)).join('') + '</select>') +
        (flag('costsPaidFrom') || w.paidFrom ? field('xePaidFrom', 'Paid from', '<select id="xePaidFrom" class="ui-input-lg">' + (w.paidFrom ? '' : opt('', 'Not said', true)) + c.PAID_FROM.map((p) => opt(p.key, p.label, p.key === w.paidFrom)).join('') + '</select>') : '') +
        field('xeNote', 'Note', '<input id="xeNote" type="text" maxlength="500" autocomplete="off" class="ui-input-lg" value="' + esc(w.note) + '">') +
        field('xeWhy', 'Why the change (optional)', '<input id="xeWhy" type="text" maxlength="300" autocomplete="off" placeholder="e.g. the receipt says 128.40" class="ui-input-lg">') +
      '</div><div class="xe-err" id="xeErr" role="alert"></div>' +
      '<button type="button" class="btn btn-orange xe-save" data-xe="save">Save changes</button>' + historyHtml(row) + '</div>';
  }

  // What the job and the totals will count, before anything is saved: tax is added on top of the amount.
  function drawTotal() {
    const el = document.getElementById('xeTotal');
    if (!el || !S) return;
    const c = C(), w = read(S.row), f = typed();
    let sum = null;
    if (S.row.category === 'mileage') {
      const mi = parseFloat(f.miles), d = dayFrom(f.date);
      if (mi > 0 && d) sum = w.taxCents + c.mileageAmountCents(mi, f.date === w.date && S.row.mileageRateCents ? S.row.mileageRateCents : c.mileageRateCents(d));
    } else if (cents(f.amount) != null && cents(f.tax) != null) sum = cents(f.amount) + cents(f.tax);
    const old = w.amountCents + w.taxCents;
    el.innerHTML = sum == null ? '&nbsp;' : 'Total: <b>' + esc(c.formatCents(sum)) + '</b>' + (sum !== old ? ' (was ' + esc(c.formatCents(old)) + ')' : '');
  }

  function open(id) {
    const row = EX() && EX().list().find((e) => e && e.id === id);
    if (!row || document.getElementById('expEditOverlay')) return;
    if (!uid() || row.userId !== uid() || (root._userClaims || {}).role === 'viewer') { toast('Only the person who logged this cost can edit it', 'error'); return; }
    S = { row, busy: false };
    const ov = document.createElement('div');
    ov.id = 'expEditOverlay';
    ov.className = 'modal-bg';
    ov.innerHTML = formHtml(row);
    document.body.appendChild(ov);
    ov.addEventListener('input', () => { drawTotal(); const er = document.getElementById('xeErr'); if (er) er.textContent = ''; });
    ov.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-xe]');
      if (b) { if (b.dataset.xe === 'save') save(b); else close(); }
      else if (ev.target === ov && !root.nbdModal) close();
    });
    drawTotal();
    if (root.nbdModal) root.nbdModal.open(ov, { static: true, onClose: teardown }); // a stray tap outside must not lose what was typed
    else ov.classList.add('open');
  }
  function teardown() { const ov = document.getElementById('expEditOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = document.getElementById('expEditOverlay'); if (ov && root.nbdModal) root.nbdModal.close(ov); teardown(); }

  // The saved row must still be the one on the screen: an import undone or a cost corrected on another
  // device meanwhile is never written over, and a voided cost is never brought back.
  const WATCH = ['leadId', 'category', 'costType', 'supplier', 'amountCents', 'taxCents', 'paidFrom', 'note', 'miles', 'reviewState', 'notJobCost', 'deleted'];
  function moved(a, b) { return toMs(a.date) !== toMs(b.date) || WATCH.some((k) => String(a[k] == null ? '' : a[k]) !== String(b[k] == null ? '' : b[k])); }

  async function save(btn) {
    if (!S || S.busy) return;
    const row = S.row, form = typed(), err = (m) => { const el = document.getElementById('xeErr'); if (el) el.textContent = m; };
    const make = (r) => buildPatch(r, form, { by: uid(), nowMs: Date.now(), jobName, jobIdFor });
    const first = make(row);
    if (first.error) return err(first.error);
    if (first.same) return err('Nothing has changed yet.');
    if (!root.db || !root.doc || !root.runTransaction || !root.serverTimestamp) return err('Not connected. Try again.');
    S.busy = true; err(''); btn.disabled = true; btn.textContent = 'Saving…';
    let problem = '';
    try {
      const ref = root.doc(root.db, 'expenses', row.id);
      problem = await root.runTransaction(root.db, async (tx) => {
        const snap = await tx.get(ref);
        const now = snap.exists() ? snap.data() : null;
        if (!now) return 'This cost was deleted meanwhile. Nothing was saved.';
        if (now.deleted === true) return 'This cost was taken out meanwhile. Nothing was saved.';
        if (moved(row, now)) return 'This cost was changed somewhere else since you opened it. Close this and open it again.';
        tx.update(ref, Object.assign(make(Object.assign({}, now, { id: row.id })).patch, { updatedAt: root.serverTimestamp() }));
        return '';
      });
    } catch (e) {
      console.warn('[expense-edit] save failed', e && e.code);
      problem = /permission/i.test((e && (e.code || e.message)) || '') ? 'Only the person who logged this cost can edit it. Nothing changed.' : 'Could not save. Check your connection and try again. Nothing changed.';
    }
    if (problem) {
      if (S) S.busy = false;
      btn.disabled = false; btn.textContent = 'Save changes';
      return err(problem);
    }
    close();
    toast('Saved. The old values are in its history.', 'ok');
    await EX().refresh();
    try { root.dispatchEvent(new CustomEvent('nbd:expenses-changed')); } catch (_) { /* old browser */ }
  }

  root.NBDExpenseEdit = { open, read, buildPatch, OVERHEAD };
})(window);
