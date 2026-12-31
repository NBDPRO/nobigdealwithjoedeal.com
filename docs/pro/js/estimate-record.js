/**
 * estimate-record.js: a signed estimate opens locked, and every estimate keeps
 * a change log (flag estimateRecord, ADD-01, 2026-12-29).
 *
 * THE LOCK. The signed price was already safe (functions/signed-price.js; only
 * the server writes it, and every bill reads it). What was not: reopening a
 * signed estimate and pressing Save rewrote the estimate around it, so it read
 * "Changed, not signed", even with nothing changed (an online add-on's row is
 * stored a little differently from the builder's). Now:
 *   - the builder shows it read only, with who signed and when, and two ways on:
 *     "Make a change order" and "Make a copy to change";
 *   - an older or amount-only estimate shows a short sheet with the same two;
 *   - the save itself refuses (beforeSave, called by _saveEstimate), whatever
 *     screen asked, from a fresh read. Server writes are not touched.
 *
 * THE LOG. One line per save in leads/{id}/activity (type estimate_change,
 * firestore.rules estimateChangeOk): append only, no cost or margin.
 *
 * Loaded by dark-features.js (dashboard) and production.js (customer page) when
 * the flag is on. Rules: estimate-record-logic.js.
 */
(function () {
  'use strict';
  const w = window;
  var FLAG = 'estimateRecord';
  if (w.NBDEstimateRecord || !(w.NBDFlags && w.NBDFlags.enabled(FLAG))) return;
  const L = () => w.NBDEstimateRecordLogic;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = (m, t) => { if (typeof w.showToast === 'function') w.showToast(m, t || 'info'); };
  const canWrite = () => !(w.NBDRole && !w.NBDRole.guard());
  const LOCKED = 'This estimate is signed, so it can’t be changed. Make a change order, or make a copy to change.';
  let copyOf = null;   // { from }: the next new estimate saved is a copy of this signed one

  const leadOf = (id) => (id && ((w._leads || []).find((l) => l && l.id === id) || (w._leadDoc && w._customerId === id ? Object.assign({ id: id }, w._leadDoc) : null))) || null;
  const lockOf = (est) => (est ? L().lockOf(est, leadOf(est.leadId)) : null);
  async function read(id) {
    const s = await w.getDoc(w.doc(w.db, 'estimates', id));
    return s.exists() ? Object.assign({ id: id }, s.data()) : null;
  }

  // ── saves ─────────────────────────────────────────────────────────────
  /** Before an estimate is written over: the estimate as stored now. Throws (locked: true) when it is signed. */
  async function beforeSave(id) {
    let est;
    try { est = await read(id); }
    catch (e) { throw Object.assign(new Error('Couldn’t check the saved estimate just now, so nothing was saved. Try again in a moment.'), { locked: true }); }
    if (lockOf(est)) throw Object.assign(new Error(LOCKED), { locked: true });
    return est;
  }
  /**
   * A new estimate is saved for a customer whose job runs on a signed one: which of the two should the job use?
   * → true the new one, false the signed one stays, null when the current one is not signed (the usual question).
   */
  async function pickPrimary(lead, leadId) {
    if (!lead || !lead.primaryEstimateId) return null;
    let cur = null;
    try { cur = await read(lead.primaryEstimateId); } catch (e) { return false; }   // unread: the job stays where it is
    if (!cur || cur.deleted === true || !L().lockOf(cur, Object.assign({ id: leadId }, lead))) return null;
    const ask = w.nbdConfirm || ((m) => Promise.resolve(w.confirm(m)));
    return !!(await ask('This customer’s job runs on a signed estimate. Bills follow it. Use this new estimate for the job instead? It is saved either way.',
      { confirmText: 'Use the new one', cancelText: 'Keep the signed one' }));
  }

  /** Append one line to the customer's activity. Never throws: a lost log line must not fail a save. */
  async function write(leadId, change) {
    try {
      const u = w._user || {}, lead = leadOf(leadId);
      if (!leadId || !change || !u.uid || typeof w.addDoc !== 'function') return false;
      const cl = w._userClaims || {}, co = lead ? lead.companyId : (cl.companyId || u.uid);
      await w.addDoc(w.collection(w.db, 'leads', leadId, 'activity'), Object.assign({}, change, { userId: u.uid, source: 'rep', type: 'estimate_change',
        by: String(u.displayName || u.email || '').slice(0, 120), createdAt: w.serverTimestamp() }, co ? { companyId: co } : {}));
      return true;
    } catch (e) { console.warn('[estimate-record] change not logged', e && (e.code || e.message)); return false; }
  }
  /** After a save. prev = what beforeSave returned (null = new). */
  function afterSave(o) {
    const leadId = o.next.leadId || (o.prev && o.prev.leadId) || null;
    const from = !o.prev && copyOf ? copyOf.from : null;
    if (!o.prev) copyOf = null;
    return write(leadId, L().changeOf({ id: o.id, prev: o.prev, next: o.next, fromId: from }));
  }
  const sent = (id, leadId, cents) => write(leadId, { event: 'sent', label: 'Estimate sent for signature', estimateId: id, newCents: Math.round(cents) || 0 });

  // ── signed change order papers ────────────────────────────────────────
  /** Every Change Order document of a customer, as stored. [] when they cannot be read. */
  async function papers(leadId) {
    try {
      const s = await w.getDocs(w.query(w.collection(w.db, 'leads', leadId, 'documents'), w.where('type', '==', 'change_order')));
      return s.docs.map((d) => Object.assign({}, d.data(), { id: d.id }));
    } catch (e) { console.warn('[estimate-record] change order papers not read', e && (e.code || e.message)); return []; }
  }
  const btn = (pick, x, text) => ' <button type="button" class="btn btn-ghost" data-er-settle="' + pick + '" data-doc="' + esc(x.docId) + '" data-lead="' + esc(x.leadId || '') + '">' + text + '</button>';
  /** The buttons under one row of openChangeOrders: only a signed paper with an amount can be settled here. */
  function settleButtons(x) {
    if (x.kind === 'paper' && x.cents != null) return '<div class="er-acts">' + btn('add', x, 'Add it to the job') + '</div>';
    if (x.kind === 'same') return '<div class="er-acts">' + btn('same', x, 'It is the same one') + btn('add', x, 'Add it as another') + '</div>';
    return '';
  }
  const SETTLED = { noprice: 'Add the job price first, on the job.', price: 'The job price isn’t a plain number. Fix it on the job first.', negative: 'That credit is bigger than the job price.', already: 'That one is already on the job.' };
  /** Put one signed paper on the job, from fresh reads. save(patch, lead, label) replaces the plain write (the Catch up screen logs its own Undo). */
  async function settle(leadId, docId, pick, save) {
    if (!canWrite()) return { text: 'Your role is view-only.' };
    const [ls, ds] = await Promise.all([w.getDoc(w.doc(w.db, 'leads', leadId)), w.getDoc(w.doc(w.db, 'leads', leadId, 'documents', docId))]);
    const lead = ls.exists() ? ls.data() : null, d = ds.exists() ? ds.data() : null, co = d && d.changeOrder;
    if (!lead || !co || d.status !== 'signed' || (d.companySignOpen === true && !d.companySignature)) return { text: 'That paper changed. Reload and look again.' };
    const r = w.NBDChangeOrderPaper.fileSigned(lead, Object.assign({}, co, { docId: docId, atMs: L().ms(d.signedAt) || Date.now() }), { pick: pick });
    if (!r.patch) return { text: SETTLED[r.reason] || 'That one could not be added here. Add it on Catch up my numbers.' };
    if (save) { if (!(await save(r.patch, lead, co.label))) return { text: 'Not saved.' }; }
    else await w.updateDoc(w.doc(w.db, 'leads', leadId), Object.assign({}, r.patch, { updatedAt: w.serverTimestamp() }));
    return { patch: r.patch, text: 'On the job as an approved change order ✓' };
  }

  // ── ways on ───────────────────────────────────────────────────────────
  function changeOrder(leadId) {
    if (!leadId) { toast('Attach this estimate to a customer first.', 'warning'); return; }
    if (!canWrite()) return;
    const reg = w.__NBD_CALL_REGISTRY;
    if (reg && typeof reg._generateDocWithPreflight === 'function') { reg._generateDocWithPreflight('change_order', leadId); return; }
    const run = () => (w.DocPreflight ? w.DocPreflight.open('change_order', leadId) : toast('Documents are still loading. Try again in a moment.', 'warning'));
    if (!w.DocPreflight && w.ScriptLoader) w.ScriptLoader.loadBundle('docgen').then(run, run); else run();
  }
  // What the first one's customer did with it is not the copy's.
  const FRESH = { acceptedTier: null, acceptedPrice: null, acceptedAt: null, acceptedDealId: null, acceptedAddOns: null, sharedWithHomeowner: false, customerHidden: false, separateWork: false };
  /** An older or amount-only estimate: a stored copy on the same customer, opened. */
  async function storedCopy(est) {
    if (!canWrite()) return;
    const id = typeof w._duplicateEstimate === 'function' ? await w._duplicateEstimate(est.id) : null;
    if (!id) { toast('The copy was not made. Try again in a moment.', 'error'); return; }
    if (est.leadId) {
      try {
        await w.updateDoc(w.doc(w.db, 'estimates', id), Object.assign({ leadId: est.leadId }, FRESH));
        const e = (w._estimates || []).find((x) => x && x.id === id); if (e) Object.assign(e, FRESH, { leadId: est.leadId });
      } catch (e) { toast('The copy is not on the customer yet. Assign it from the Estimates list.', 'warning'); }
      write(est.leadId, L().changeOf({ id: id, prev: null, next: est, fromId: est.id }));
    }
    if (typeof w.viewEstimate === 'function') w.viewEstimate(id);
  }

  // ── the builder ───────────────────────────────────────────────────────
  function notes(est) {
    const R = w.NBDCustomerEstimateRows, c = R.signedTotalCents(est);
    return R.hasUnsignedChanges(est) ? ' It was changed after signing. Bills use the signed price' + (c != null ? ', ' + L().usd(c) : '') + '.' : '';
  }
  const buttons = '<button type="button" class="btn btn-orange" data-er="co">Make a change order</button><button type="button" class="btn btn-ghost" data-er="copy">Make a copy to change</button>';
  /** V2 builder: est = the estimate it just reopened, null = anything else. */
  function lockBuilder(est) {
    const m = document.getElementById('estV2Modal');
    if (!m) return;
    m.querySelectorAll('[data-er-inert]').forEach((x) => { x.inert = false; x.removeAttribute('data-er-inert'); });
    const old = document.getElementById('erLock'); if (old) old.remove();
    const lock = lockOf(est);
    m.classList.toggle('er-locked', !!lock);
    if (!lock) return;
    // Everything that edits, saves or sends is inert; the steps, the papers and Close still work.
    const keep = m.querySelector('.v2-export-btns'), off = Array.from(m.querySelectorAll('.pane-setup, .pane-items, .v3-extra, #v2custLink'));
    const review = m.querySelector('.pane-review');
    if (review) Array.from(review.children).forEach((x) => { if (!keep || !(x === keep || x.contains(keep))) off.push(x); });
    off.forEach((x) => { x.inert = true; x.setAttribute('data-er-inert', ''); });
    const b = document.createElement('div');
    b.id = 'erLock'; b.className = 'er-lock'; b.setAttribute('role', 'status');
    b.innerHTML = '<div><strong>🔒 ' + esc(L().lockText(lock)) + '</strong> <span>Read only: what they signed does not change.' + esc(notes(est)) + '</span></div><div class="er-acts">' + buttons + '</div>';
    b.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-er]');
      if (!t) return;
      if (t.dataset.er === 'co') { w.closeEstimateV2Builder(); changeOrder(est.leadId); return; }
      if (!canWrite()) return;
      w.EstimateV2UI.startCopy();
      copyOf = { from: est.id };
      lockBuilder(null);
      toast('This is a new estimate now. Change it, then save. The signed one stays as it is.', 'success');
    });
    const hdr = m.querySelector('.v2-hdr');
    hdr.parentNode.insertBefore(b, hdr.nextSibling);
    signerOf(est).then((name) => { const s = name && b.isConnected && b.querySelector('strong'); if (s) s.textContent = '🔒 ' + L().lockText(Object.assign({}, lock, { by: name })); });
  }
  /** The name on the signing record, when there is one to read. */
  async function signerOf(est) {
    const m = /^(doc|env)_([A-Za-z0-9_-]{1,128})$/.exec(String((est.signedPrice || {}).sourceId || ''));
    try {
      if (!m || (m[1] === 'doc' && !est.leadId)) return '';
      const s = await w.getDoc(m[1] === 'doc' ? w.doc(w.db, 'leads', est.leadId, 'documents', m[2]) : w.doc(w.db, 'esign_envelopes', m[2]));
      const d = s.exists() ? (s.data() || {}) : {};
      const names = m[1] === 'doc' ? [d.remoteSignerName] : (Array.isArray(d.signers) ? d.signers.map((x) => x && x.name) : []);
      return names.filter(Boolean).join(' and ').slice(0, 120);
    } catch (e) { return ''; }
  }

  /** Every other way into an editor (viewEstimate): true when the locked sheet took it. */
  function intercept(est) {
    const lock = lockOf(est);
    if (!lock || est.builder === 'v2' || est.estimateVersion === 'v2') return false;
    const R = w.NBDCustomerEstimateRows, v = R.signedView(est), d = document.createElement('dialog');
    const lines = Object.values(L().linesOf(v));
    d.className = 'er-sheet'; d.setAttribute('aria-label', 'Signed estimate');
    d.innerHTML = '<strong>🔒 ' + esc(L().lockText(lock)) + '</strong><p>Read only: what they signed does not change.' + esc(notes(est)) + '</p>'
      + (lines.length ? '<ul>' + lines.map((x) => '<li>' + esc(x.name) + (x.qty ? ' <span>' + esc(x.qty) + '</span>' : '') + '</li>').join('') + '</ul>' : '')
      + '<p class="er-total">Total <b>' + L().usd(lock.totalCents != null ? lock.totalCents : Math.round(R.estimateValue(v) * 100)) + '</b></p>'
      + '<div class="er-acts">' + buttons + '<button type="button" class="btn btn-ghost" data-er="close">Close</button></div>';
    d.addEventListener('click', (ev) => {
      const t = ev.target.closest('[data-er]');
      if (!t) return;
      d.close();
      if (t.dataset.er === 'co') changeOrder(est.leadId);
      if (t.dataset.er === 'copy') storedCopy(est);
    });
    d.addEventListener('close', () => d.remove());
    document.body.appendChild(d);
    d.showModal();
    return true;
  }

  w.NBDEstimateRecord = { LOCKED, lockOf, beforeSave, afterSave, pickPrimary, sent, lockBuilder, intercept, changeOrder, papers, settle, settleButtons };
})();
