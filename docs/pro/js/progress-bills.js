/**
 * progress-bills.js: Billing stages on the customer page (flag progressBills, off; 2026-12-29).
 *
 * The office names the stages of a job with a share or an amount; the last stage is always the rest. One tap
 * makes ONE draft invoice for a stage, and a second tap opens it. The last stage is the job's ordinary final
 * invoice. Every rule and every amount comes from functions/progress-bills.js: this screen shows what the server
 * worked out, and the sums it shows while somebody types are a preview.
 *
 * Nothing here sends or charges anything, and nothing here changes a contract.
 * Loaded by customer-tasks-ui.js on the first press. The top half is pure: tests/progress-bills-2026-12-29.test.js.
 */
(function (root) {
  'use strict';

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => (c < 0 ? '-$' : '$') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  /** "1,234.5" → 123450 (cents, or hundredths of a percent). Anything else, or a third decimal, → null. */
  function hundredths(v) {
    const m = /^\s*\$?\s*(\d[\d,]*|)(?:\.(\d{0,2}))?\s*%?\s*$/.exec(String(v == null ? '' : v));
    if (!m || (!m[1] && !m[2])) return null;
    const n = Number((m[1] || '0').replace(/,/g, '')) * 100 + Number(((m[2] || '') + '00').slice(0, 2));
    return Number.isSafeInteger(n) ? n : null;
  }
  const plain = (n) => (n % 100 ? (n / 100).toFixed(2) : String(n / 100));

  /** The rows being typed, worked out the way the server will: every share rounded, the last row the rest. */
  function preview(rows, contractCents) {
    let used = 0;
    const out = rows.map((r, i) => {
      if (i === rows.length - 1) return { rest: true, cents: contractCents - used };
      const v = r.billed ? r.cents : hundredths(r.text);
      const c = v == null ? null : r.billed || r.kind === 'amt' ? v : Math.round(contractCents * v / 10000);
      used += c || 0;
      return { cents: c };
    });
    return { rows: out, restCents: contractCents - used, ok: contractCents - used > 0 && out.every((r) => r.cents > 0) };
  }
  const WORD = { open: 'Not billed', draft: 'Draft, not sent', sent: 'Sent', viewed: 'Sent', partial: 'Part paid', overdue: 'Overdue', paid: 'Paid', sending: 'Sending', on_final: 'On the final invoice' };

  function scheduleHtml(v) {
    const c = v.contract, body = c.rows.map((r) => '<li><span>' + esc(r.label) + '<small>' + esc(r.due) + '</small></span><b>' + (r.cents == null ? '' : money(r.cents)) + '</b></li>').join('');
    return '<div class="pb-box"><h4>' + (c.signed ? 'What the signed contract says' : 'What the estimate says about payment') + '</h4><ul class="pb-list">' + body + '</ul>'
      + (c.text ? '<p class="pb-sub">Typed on the contract: ' + esc(c.text) + '</p>' : '') + (c.signed ? '<p class="pb-sub">Billing stages never change the contract.</p>' : '') + '</div>';
  }
  function listHtml(v, S) {
    const rows = v.stages.map((s, i) => {
      const last = i === v.stages.length - 1, live = s.invoiceId;
      return '<li><span><b>' + esc(s.name) + '</b><small>' + esc(WORD[s.status] || s.status) + (s.number ? ' · ' + esc(s.number) : '') + (s.before ? ' · due before work begins' : '') + (last ? ' · the rest, on the final invoice' : '') + '</small></span><b class="pb-amt">' + money(s.cents) + '</b>'
        + '<button type="button" class="btn ' + (live ? 'btn-ghost' : 'btn-orange') + '" data-pb="' + (live ? 'open' : 'bill') + '" data-id="' + esc(live || s.id) + '"' + (S.busy ? ' disabled' : '') + '>' + (live ? 'Open invoice' : last ? 'Make final invoice' : 'Make invoice') + '</button></li>';
    }).join('');
    return '<ul class="pb-list pb-stages">' + rows + '</ul>';
  }
  function editHtml(v, S) {
    const p = preview(S.rows, v.contractCents);
    return '<ul class="pb-list pb-edit">' + S.rows.map((r, i) => {
      const last = i === S.rows.length - 1, dis = r.billed ? ' disabled' : '';
      return '<li data-row="' + i + '"><input class="ui-input-lg" data-pb-f="name" maxlength="60" aria-label="Stage name" placeholder="' + (last ? 'Finished' : 'Stage name') + '" value="' + esc(r.name) + '"' + dis + '>'
        + (last ? '<span class="pb-rest">The rest</span>' : '<input class="ui-input-lg pb-num" data-pb-f="text" inputmode="decimal" aria-label="Share or amount" value="' + esc(r.text) + '"' + dis + '><select class="ui-input-lg pb-kind" data-pb-f="kind" aria-label="Percent or dollars"' + dis + '><option value="pct"' + (r.kind === 'pct' ? ' selected' : '') + '>%</option><option value="amt"' + (r.kind === 'amt' ? ' selected' : '') + '>$</option></select>')
        + '<b class="pb-amt" data-pb-out="' + i + '">' + (p.rows[i].cents == null ? '' : money(p.rows[i].cents)) + '</b>'
        + (r.billed || last ? '' : '<button type="button" class="btn btn-ghost pb-x" data-pb="drop" data-id="' + i + '" aria-label="Take this stage off">✕</button>')
        + (i === 0 && !r.billed && !last && v.maxFirstCents > 0 ? '<label class="pb-tick"><input type="checkbox" data-pb-f="before"' + (r.before ? ' checked' : '') + '> Due before work begins (up to ' + money(v.maxFirstCents) + ')</label>' : '') + '</li>';
    }).join('') + '</ul><button type="button" class="btn btn-ghost" data-pb="add">+ Add a stage</button>'
      + (v.maxFirstCents > 0 ? '' : '<p class="pb-sub">Nothing can be due before work begins on this job.</p>');
  }
  function html(S) {
    const v = S.view;
    if (!v) return '<p class="pb-sub">' + esc(S.msg || 'Loading…') + '</p>';
    const head = '<div class="pb-top"><span>Contract price<b>' + money(v.contractCents) + '</b></span><span>Billed<b>' + money(v.billedCents) + '</b></span><span>Left to bill<b>' + money(v.leftCents) + '</b></span></div>';
    const warn = v.warnings.concat(v.notes).map((n) => '<p class="pb-warn">' + esc(n) + '</p>').join('');
    const msg = '<div class="pb-msg" role="alert">' + esc(S.msg) + '</div>';
    if (v.whole && !v.stages.length) {
      return head + '<p class="pb-warn">This job already has an invoice for the whole contract price. ' + (v.whole.paid ? 'Money is recorded on it, so keep using that invoice.' : 'To bill by stage, void that invoice first.') + '</p>' + scheduleHtml(v);
    }
    if (S.rows) {
      return head + editHtml(v, S) + scheduleHtml(v) + (S.ackMsg ? '<div class="pb-warn" role="alert">' + esc(S.ackMsg) + '</div>' : '') + msg
        + '<div class="pb-foot"><button type="button" class="btn btn-ghost" data-pb="cancel">Cancel</button><button type="button" class="btn btn-orange" data-pb="save"' + (S.busy ? ' disabled' : '') + '>' + (S.ackMsg ? 'I checked the contract. Save' : 'Save stages') + '</button></div>';
    }
    if (!v.stages.length) return head + '<p class="pb-sub">No billing stages on this job. It is billed the usual way.</p>' + scheduleHtml(v) + msg + (v.canEdit && !v.finalId ? '<div class="pb-foot"><button type="button" class="btn btn-orange" data-pb="edit">Set up stages</button></div>' : '');
    return head + warn + listHtml(v, S) + scheduleHtml(v) + msg
      + (v.canEdit && !v.finalId ? '<div class="pb-foot">' + (v.stages.some((s) => s.invoiceId) ? '' : '<button type="button" class="btn btn-ghost" data-pb="clear">Take the stages off</button>') + '<button type="button" class="btn btn-ghost" data-pb="edit">Change stages</button></div>' : '');
  }
  /** The rows the editor starts from: what is saved, then bills made outside the stages are counted by the server. */
  function startRows(v) {
    if (!v.stages.length) return [{ name: '', kind: 'pct', text: '', before: false }, { name: 'Finished', kind: 'rest', text: '' }];
    return v.stages.map((s) => ({ id: s.id, name: s.name, kind: s.kind === 'amt' ? 'amt' : 'pct', text: s.kind === 'rest' ? '' : plain(s.value), before: s.before, billed: !!s.invoiceId, cents: s.cents }));
  }
  function payload(rows) {
    return rows.map((r, i) => (r.billed ? { id: r.id } : Object.assign({ name: r.name, before: r.before === true }, r.id ? { id: r.id } : {}, i === rows.length - 1 ? {} : { kind: r.kind, value: hundredths(r.text) })));
  }

  const api = { hundredths, preview, html, startRows, payload };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  if (!root || !root.document || root.NBDProgressBills) return;

  const doc = root.document;
  let S = null;
  const draw = () => { const el = doc.getElementById('pbBody'); if (el && S) el.innerHTML = html(S); };
  /** The estimate the job was sold on: the signed one, else the customer's main one, else the only one. */
  function estimateIdOf(leadId) {
    const list = (root._customerEstimates || []).filter((e) => e && e.id && e.deleted !== true && (!e.leadId || e.leadId === leadId));
    const R = root.NBDCustomerEstimateRows, signed = R ? list.filter(R.hasSignedPrice) : [], main = (root._leadDoc || root._currentLead || {}).primaryEstimateId;
    if (signed.length === 1) return signed[0].id;
    if (main) return main;
    return list.length === 1 ? list[0].id : '';
  }
  async function call(st, data) {
    st.busy = true; st.msg = ''; draw();
    try {
      if (!(root._functions && root._httpsCallable)) {
        const mod = await (root.__importFunctions ? root.__importFunctions() : import('/assets/vendor/firebase/10.12.2/firebase-functions.js'));
        root._functions = root._functions || mod.getFunctions();
        root._httpsCallable = root._httpsCallable || mod.httpsCallable;
      }
      return (await root._httpsCallable(root._functions, 'progressBills')(Object.assign({ leadId: st.leadId, estimateId: st.estimateId }, data))).data;
    } catch (e) { st.msg = e && e.message && !/^internal$/i.test(e.message) ? e.message : 'That did not go through. Try again in a minute.'; return null; }
    finally { st.busy = false; if (S === st) draw(); }
  }
  async function refresh(st) { const v = await call(st, { action: 'get' }); if (v) { st.view = v; if (S === st) draw(); } }
  const ask = (q) => (root.nbdConfirm || ((m) => Promise.resolve(root.confirm(m))))(q);

  async function bill(id) {
    const st = S, s = st.view.stages.find((x) => x.id === id);
    if (!s || st.busy) return;
    if (!s.before && !(await ask('Has the job reached "' + s.name + '"? This makes a draft invoice for ' + money(s.cents) + '. Nothing is sent.'))) return;
    const r = await call(st, { action: 'bill', stageId: id, reached: true });
    if (!r) return;
    let invoiceId = r.invoiceId;
    if (r.useInvoicePath) {
      try { invoiceId = await root.NBDCustomerInvoices.fromEstimate(st.estimateId); }
      catch (e) { st.msg = (e && e.message) || 'The invoice was not made. Try again.'; draw(); return; }
    }
    if (typeof root.loadInvoices === 'function') Promise.resolve(root.loadInvoices(st.leadId)).catch(() => {});
    close();
    root.NBDCustomerInvoices.review(invoiceId);
  }
  async function save() {
    const st = S;
    if (st.busy) return;
    const r = await call(st, { action: 'save', stages: payload(st.rows), ack: !!st.ackMsg });
    if (!r) return;
    if (r.needsAck) { st.ackMsg = r.message; draw(); return; }
    st.view = r; st.rows = null; st.ackMsg = ''; draw();
  }
  function onClick(ev) {
    const t = ev.target.closest && ev.target.closest('[data-pb]');
    if (!t || !S) return;
    const a = t.dataset.pb, id = t.dataset.id;
    if (a === 'close') close();
    else if (a === 'open') { close(); root.NBDCustomerInvoices.review(id); }
    else if (a === 'bill') bill(id);
    else if (a === 'save') save();
    else if (a === 'edit') { S.rows = startRows(S.view); S.ackMsg = S.msg = ''; draw(); }
    else if (a === 'cancel') { S.rows = null; S.ackMsg = S.msg = ''; draw(); }
    else if (a === 'add') { S.rows.splice(S.rows.length - 1, 0, { name: '', kind: 'pct', text: '', before: false }); S.ackMsg = ''; draw(); }
    else if (a === 'drop') { S.rows.splice(Number(id), 1); S.ackMsg = ''; draw(); }
    else if (a === 'clear') { const st = S; ask('Take the billing stages off this job? It goes back to being billed the usual way.').then(async (y) => { if (!y) return; const v = await call(st, { action: 'clear' }); if (v) { st.view = v; if (S === st) draw(); } }); }
  }
  function onType(ev) {
    const f = ev.target.dataset && ev.target.dataset.pbF, li = f && ev.target.closest('[data-row]');
    if (!li || !S || !S.rows) return;
    const r = S.rows[Number(li.dataset.row)];
    r[f] = f === 'before' ? ev.target.checked : ev.target.value;
    S.ackMsg = '';
    // Only the amounts repaint, so the field being typed in keeps its place.
    preview(S.rows, S.view.contractCents).rows.forEach((x, i) => { const o = doc.querySelector('[data-pb-out="' + i + '"]'); if (o) o.textContent = x.cents == null ? '' : money(x.cents); });
  }
  function open(leadId) {
    if (!root._user || doc.getElementById('pbOverlay')) return;
    S = { leadId, estimateId: estimateIdOf(leadId), view: null, rows: null, msg: '', ackMsg: '', busy: false };
    const ov = doc.createElement('div');
    ov.id = 'pbOverlay'; ov.className = 'modal-bg';
    ov.innerHTML = '<div class="modal pb-modal"><button type="button" class="modal-close" data-pb="close" title="Close" aria-label="Close">✕</button><h3 class="pb-title">Billing stages</h3><div id="pbBody"></div></div>';
    doc.body.appendChild(ov);
    ov.addEventListener('click', onClick);
    ov.addEventListener('input', onType);
    if (root.nbdModal) root.nbdModal.open(ov, { onClose: teardown }); else ov.classList.add('open');
    if (S.estimateId) refresh(S); else S.msg = 'Stages split the price of the estimate this job was sold on. Mark one as the main estimate first.';
    draw();
  }
  function teardown() { const ov = doc.getElementById('pbOverlay'); if (ov) ov.remove(); S = null; }
  function close() { const ov = doc.getElementById('pbOverlay'); if (ov && root.nbdModal) root.nbdModal.close(ov); teardown(); }
  root.NBDProgressBills = Object.assign({ open }, api);
})(typeof window !== 'undefined' ? window : null);
