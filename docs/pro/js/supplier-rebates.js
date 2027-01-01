/**
 * supplier-rebates.js: the company's own list of supplier and maker rebates (flag supplierBillCheck, off
 * unless it is switched on; 2026-12-29).
 *
 * The owner types each rebate: its name, whose it is, what qualifies, a dollar amount or a percent, the days
 * it runs, the last day to claim, a link and notes, and marks it claimed with the day. A line on Today and on
 * the Expenses page says which one is due in the next 14 days, or ended in the last 30 and was not claimed.
 * No rebate ships in the code: the list starts empty for every company.
 *
 * It is a list. It claims nothing, sends nothing and changes no expense.
 *
 * Saved: companies/{tenant}/rebates/{id} { name, maker, qualifies, amountCents, percentBp, starts, ends,
 * claimBy, link, notes, claimedOn, updatedAt, updatedBy }. firestore.rules: the owner and company admins read
 * and write; nobody else does.
 *
 * Loaded by dark-features.js on the dashboard, only with the flag on; expenses.js asks it for its card. The
 * top half is pure and require()-able: tests/supplier-bills-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  var FLAG = 'supplierBillCheck';
  const SOON = 14, MISSED = 30;
  const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
  const dayNum = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(ymd)); if (!m) return null; const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return new Date(t).toISOString().slice(0, 10) === str(ymd) ? t / 86400000 : null; };
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = (ymd) => (dayNum(ymd) === null ? '' : MON[+ymd.slice(5, 7) - 1] + ' ' + Number(ymd.slice(8)) + ', ' + ymd.slice(0, 4));
  const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

  /** The form → { ok, rebate } or { ok: false, message }. worth: "$250", "250" or "3%". */
  function clean(input) {
    const i = input || {}, name = str(i.name).slice(0, 120), worth = str(i.worth).replace(/[\s,]/g, '');
    if (!name) return { ok: false, message: 'Give the rebate a name.' };
    let amountCents = null, percentBp = null;
    if (worth) {
      const pct = /^(\d+(?:\.\d{1,2})?)%$/.exec(worth), usd = /^\$?(\d+(?:\.\d{1,2})?)$/.exec(worth);
      if (pct && Number(pct[1]) > 0 && Number(pct[1]) <= 100) percentBp = Math.round(Number(pct[1]) * 100);
      else if (usd && Number(usd[1]) > 0 && Number(usd[1]) <= 1000000) amountCents = Math.round(Number(usd[1]) * 100);
      else return { ok: false, message: 'Type what it is worth as dollars, like 250, or a percent, like 3%.' };
    }
    const days = {};
    for (const [k, label] of [['starts', 'first day'], ['ends', 'last day'], ['claimBy', 'last day to claim']]) {
      days[k] = str(i[k]);
      if (days[k] && dayNum(days[k]) === null) return { ok: false, message: 'Pick the ' + label + ' again.' };
    }
    if (days.starts && days.ends && days.ends < days.starts) return { ok: false, message: 'The last day is before the first day.' };
    const link = str(i.link).slice(0, 500);
    if (link && !/^https:\/\/[^\s]+\.[^\s]+$/i.test(link)) return { ok: false, message: 'Paste the whole link, starting with https://' };
    return { ok: true, rebate: Object.assign({ name, maker: str(i.maker).slice(0, 80), qualifies: str(i.qualifies).slice(0, 500), amountCents, percentBp, link, notes: str(i.notes).slice(0, 1000) }, days) };
  }
  const worthOf = (r) => (r.percentBp ? r.percentBp / 100 + '%' : r.amountCents ? money(r.amountCents) : '');
  /** The day that matters: the last day to claim, else the last day it runs. */
  const deadline = (r) => str(r && r.claimBy) || str(r && r.ends);
  /** 'claimed' | 'soon' (due in 14 days) | 'missed' (passed in the last 30) | 'over' | 'open'. */
  function stateOf(r, today) {
    if (str(r.claimedOn)) return 'claimed';
    const d = dayNum(deadline(r)), t = dayNum(today);
    if (d === null || t === null) return 'open';
    return d < t ? (t - d <= MISSED ? 'missed' : 'over') : d - t <= SOON ? 'soon' : 'open';
  }
  /** "Rebate due Jan 9: Spring starter (in 3 days)." '' when nothing is. */
  function dueLine(list, today) {
    const due = (list || []).filter((r) => ['soon', 'missed'].indexOf(stateOf(r, today)) !== -1).sort((a, b) => ((stateOf(a, today) === 'missed') - (stateOf(b, today) === 'missed')) || deadline(a).localeCompare(deadline(b)));
    if (!due.length) return '';
    const r = due[0], left = dayNum(deadline(r)) - dayNum(today), when = left < 0 ? 'its last day was ' + day(deadline(r)) : left === 0 ? 'today is the last day' : left === 1 ? 'tomorrow is the last day' : left + ' days left, until ' + day(deadline(r));
    return 'Rebate not claimed: ' + r.name + (worthOf(r) ? ' (' + worthOf(r) + ')' : '') + ', ' + when + '.' + (due.length > 1 ? ' And ' + (due.length - 1) + ' more.' : '');
  }

  const api = { FLAG, clean, worthOf, deadline, stateOf, dueLine };
  if (typeof module === 'object' && module.exports) module.exports = api;
  const doc = root && root.document;
  if (!doc || root.NBDSupplierRebates) return;

  // ═══ the screen ══════════════════════════════════════════════════════
  const $ = (id) => doc.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, k) => { if (typeof root.showToast === 'function') root.showToast(m, k); };
  const on = () => !!(root.NBDFlags && typeof root.NBDFlags.enabled === 'function' && root.NBDFlags.enabled(FLAG));
  const claims = () => root._userClaims || {};
  const uid = () => (root._user && root._user.uid) || null;
  const tenant = () => claims().companyId || uid();
  const mayUse = () => on() && !!uid() && (claims().role === 'company_admin' || (tenant() === uid() && ['', 'admin'].indexOf(claims().role || '') !== -1));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const S = { list: null, form: null, said: '', busy: false, failed: false };
  const col = () => root.collection(root.db, 'companies', tenant(), 'rebates');

  async function load() {
    if (!mayUse() || !root.db || !root.getDocs) return;
    try {
      const snap = await root.getDocs(col()), out = [];
      snap.forEach((d) => out.push(Object.assign({}, d.data(), { id: d.id })));
      S.list = out; S.failed = false;
    } catch (e) { S.failed = true; console.warn('[supplier-rebates] not loaded', e && e.code); }
    paint();
  }

  const btn = (act, label, cls, extra) => '<button type="button" class="btn ' + (cls || 'btn-ghost') + '" data-srb-act="' + act + '"' + (extra || '') + (S.busy ? ' disabled' : '') + '>' + label + '</button>';
  const field = (label, name, value, extra, wide) => '<label class="srb-field' + (wide ? ' srb-field-wide' : '') + '">' + label + '<input data-srb="' + name + '" value="' + esc(value) + '" ' + (extra || 'type="text"') + '></label>';
  const area = (label, name, value, max) => '<label class="srb-field srb-field-wide">' + label + '<textarea data-srb="' + name + '" rows="2" maxlength="' + max + '">' + esc(value) + '</textarea></label>';
  function cardHtml(r) {
    const st = stateOf(r, today()), at = ' data-srb-id="' + esc(r.id) + '"';
    const when = [r.starts ? 'from ' + day(r.starts) : '', r.ends ? 'to ' + day(r.ends) : '', r.claimBy ? 'claim by ' + day(r.claimBy) : ''].filter(Boolean).join(', ');
    return '<div class="srb-card"><div class="srb-row srb-top"><b>' + esc(r.name) + '</b><span>' + esc(worthOf(r)) + '</span></div>'
      + (r.maker ? '<div>' + esc(r.maker) + '</div>' : '') + (when ? '<div class="' + (st === 'soon' || st === 'missed' ? 'srb-soon' : 'srb-muted') + '">' + esc(when) + (st === 'missed' || st === 'over' ? ', the last day has passed' : '') + '</div>' : '')
      + (r.qualifies ? '<div class="srb-muted">What qualifies: ' + esc(r.qualifies) + '</div>' : '') + (r.notes ? '<div class="srb-muted">' + esc(r.notes) + '</div>' : '')
      + (/^https:\/\//i.test(str(r.link)) ? '<div><a href="' + esc(r.link) + '" target="_blank" rel="noopener noreferrer">Open the rebate page</a></div>' : '')
      + '<div class="srb-row">' + (r.claimedOn ? '<span>✓ Claimed ' + esc(day(r.claimedOn)) + '</span>' + btn('unclaim', 'Not claimed after all', '', at)
        : field('Day you claimed it', 'claim.' + r.id, today(), 'type="date"') + btn('claim', 'Mark as claimed', 'btn-orange', at)) + btn('edit', 'Edit', '', at) + btn('drop', 'Remove', '', at) + '</div></div>';
  }
  function formHtml() {
    const f = S.form;
    return '<div class="srb-card"><b>' + (f.id ? 'Edit the rebate' : 'New rebate') + '</b><div class="srb-row">' + field('Name', 'name', f.name, 'type="text" maxlength="120"', true) + field('Maker or supplier', 'maker', f.maker, 'type="text" maxlength="80"')
      + field('Worth, in dollars or a percent', 'worth', f.worth, 'type="text" maxlength="14" placeholder="250 or 3%"') + field('First day', 'starts', f.starts, 'type="date"') + field('Last day', 'ends', f.ends, 'type="date"')
      + field('Last day to claim, if it is different', 'claimBy', f.claimBy, 'type="date"') + field('Link', 'link', f.link, 'type="url" maxlength="500" placeholder="https://"', true) + area('What qualifies', 'qualifies', f.qualifies, 500) + area('Notes', 'notes', f.notes, 1000) + '</div>'
      + '<div class="srb-row">' + btn('save', 'Save rebate', 'btn-orange') + btn('cancel', 'Cancel') + '</div></div>';
  }
  function sheetHtml() {
    const rank = { missed: 0, soon: 1, open: 2, over: 3, claimed: 4 }, t = today(), list = (S.list || []).slice().sort((a, b) => rank[stateOf(a, t)] - rank[stateOf(b, t)] || (deadline(a) || '9').localeCompare(deadline(b) || '9') || str(a.name).localeCompare(str(b.name)));
    return '<div class="srb-sheet" role="dialog" aria-modal="true" aria-labelledby="srbTitle"><div class="srb-row srb-top"><h2 class="srb-title" id="srbTitle">Rebates</h2>' + btn('close', 'Close') + '</div>'
      + '<p class="srb-muted">Rebates you type in yourself. This list claims nothing for you. It reminds you before the last day.</p>'
      + (S.form ? formHtml() : '<div>' + btn('new', '+ Add a rebate', 'btn-orange') + '</div>')
      + (S.failed ? '<p class="srb-soon">The list did not load. Close this and try again.</p>' : S.list === null ? '<p class="srb-muted">Loading…</p>' : list.length ? list.map(cardHtml).join('') : '<p class="srb-muted">No rebates yet.</p>')
      + '<div class="srb-msg" aria-live="polite">' + esc(S.said) + '</div></div>';
  }

  /** The line on Today, and the dialog when it is open. */
  function paint() {
    const line = mayUse() ? dueLine(S.list, today()) : '', plan = $('todayPlan');
    let el = $('srbDue');
    if (!line || !plan || !plan.parentNode) { if (el) el.remove(); }
    else {
      if (!el) { el = doc.createElement('button'); el.setAttribute('type', 'button'); el.id = 'srbDue'; el.className = 'srb-due'; el.setAttribute('data-srb-act', 'open'); plan.parentNode.insertBefore(el, plan.nextSibling); }
      if (el.textContent !== line) el.textContent = line;
    }
    const said = $('srbCount'), back = $('srbBack');
    if (said) said.textContent = line || countText();
    if (!back) return;
    const at = doc.activeElement, name = at && back.contains(at) ? at.getAttribute('data-srb') : '';
    back.innerHTML = sheetHtml();
    if (name) { const again = back.querySelector('[data-srb="' + name + '"]'); if (again) again.focus(); }
  }
  const countText = () => { const n = (S.list || []).filter((r) => !str(r.claimedOn)).length; return S.list && S.list.length ? n + (n === 1 ? ' rebate' : ' rebates') + ' not claimed' : 'Type in your supplier and maker rebates, and see which one is due.'; };
  function panelHtml() {
    if (!mayUse()) return '';
    if (S.list === null && !S.failed) load();
    return '<section class="ui-card srb-panel" id="srbPanel" aria-label="Rebates"><div><h3 class="srb-title">Rebates</h3><p class="srb-muted" id="srbCount">' + esc(dueLine(S.list, today()) || countText()) + '</p></div>' + btn('open', 'Open') + '</section>';
  }

  function open() {
    if (!mayUse()) return;
    if (!$('srbBack')) { const b = doc.createElement('div'); b.id = 'srbBack'; b.className = 'srb-back'; doc.body.appendChild(b); }
    S.form = null; S.said = ''; paint();
    if (S.list === null || S.failed) load();
  }
  function close() { const b = $('srbBack'); if (b) b.remove(); S.form = null; }
  const stamp = () => ({ updatedAt: typeof root.serverTimestamp === 'function' ? root.serverTimestamp() : new Date(), updatedBy: uid() });
  const find = (t) => (S.list || []).find((r) => r.id === t.dataset.srbId);
  const setClaim = async (r, claimedOn) => { await root.updateDoc(root.doc(col(), r.id), Object.assign({ claimedOn }, stamp())); await load(); };
  const ACTS = {
    open, close,
    new: () => { S.form = { id: '' }; },
    cancel: () => { S.form = null; },
    edit: (t) => { const r = find(t); if (r) S.form = Object.assign({}, r, { worth: r.percentBp ? r.percentBp / 100 + '%' : r.amountCents ? String(r.amountCents / 100) : '' }); },
    async save() {
      const f = S.form, r = clean(f);
      if (!r.ok) return r.message;
      if (f.id) await root.updateDoc(root.doc(col(), f.id), Object.assign(r.rebate, stamp()));
      else await root.addDoc(col(), Object.assign(r.rebate, { claimedOn: '' }, stamp()));
      S.form = null; toast('Rebate saved ✓', 'success'); await load();
    },
    async claim(t) {
      const r = find(t), box = r && doc.querySelector('[data-srb="claim.' + r.id + '"]'), on1 = str(box && box.value);
      if (!r) return;
      if (dayNum(on1) === null || on1 > today()) return 'Pick the day you claimed it.';
      await setClaim(r, on1); toast('Marked as claimed ✓', 'success');
    },
    async unclaim(t) { const r = find(t); if (r) await setClaim(r, ''); },
    async drop(t) {
      const r = find(t), q = window.nbdConfirm || ((m) => Promise.resolve(window.confirm(m)));
      if (!r || !(await q('Remove the rebate "' + r.name + '" from the list?'))) return;
      await root.deleteDoc(root.doc(col(), r.id)); await load();
    },
  };
  async function run(work) {
    if (S.busy || !mayUse()) return;
    S.busy = true; S.said = '';
    let said = '';
    try { said = (await work()) || ''; } catch (e) { said = 'Not saved: ' + ((e && e.message) || 'try again') + '.'; }
    S.busy = false; S.said = said; paint();
  }
  doc.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest && ev.target.closest('[data-srb-act]');
    if (t && ACTS[t.dataset.srbAct]) run(() => ACTS[t.dataset.srbAct](t)); else if (ev.target && ev.target.id === 'srbBack') close();
  });
  doc.addEventListener('input', (ev) => { const k = ev.target && ev.target.dataset && ev.target.dataset.srb; if (k && S.form && k.indexOf('claim.') !== 0) S.form[k] = ev.target.value; });
  doc.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && $('srbBack')) close(); });
  ['nbd:data-refreshed', 'nbd:view-entered'].forEach((n) => root.addEventListener(n, () => { if (S.list === null) load(); else paint(); }));

  root.NBDSupplierRebates = Object.assign({ panelHtml, open, close, reload: load, _s: S }, api);
  if (root.ScriptLoader) root.ScriptLoader.load('/pro/css/supplier-bills.css?v=1');
  let tries = 0;
  (function kick() { if (uid() && root.db) load(); else if (++tries < 60) root.setTimeout(kick, 1000); })();
})(typeof window !== 'undefined' ? window : null);
