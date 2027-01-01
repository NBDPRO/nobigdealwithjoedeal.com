/**
 * pay-photos.js: a note and up to six photos on any payment, money in or out (flag jobCrewPay, off unless it is switched
 * on, 2026-12-31). Three things use it: the two "record a payment" forms (invoice-pipeline.js), "Note and photos" on a
 * payment or a cost that is already saved (invoice history, Expenses, the customer page), and a supplier payment on a job.
 *
 * Nothing new is stored: a homeowner's payment keeps note / proofStoragePath / proofPaths on the invoice, a cost keeps
 * note / receiptStoragePath / proofPaths on its /expenses row. The files go where payment proofs already go, through
 * proof-photos.js: the login that added them can open them, nobody else's can. They never go to the job's photos or the
 * customer page, and nothing here reads what is in a picture. An older note is kept when it is changed.
 *
 * Loaded on demand; the first half is pure. Tests: tests/pay-photos-2026-12-31.test.js.
 */
(function (root) {
  'use strict';

  const MAX = 6, NOTE_MAX = 500, SLOW = 45000;
  const str = (v) => String(v == null ? '' : v).trim();
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SP = () => (root && root.NBDSubPaymentsLogic) || (typeof require === 'function' ? require('./sub-payments-logic.js') : null);
  const uniq = (l) => l.filter((x, i, a) => typeof x === 'string' && x && a.indexOf(x) === i);
  const LABOR = ['subcontractor', 'direct_labor'];

  /** Every photo on a homeowner's payment or on a cost, first one first. */
  const photosOf = (x) => uniq([x && x.proofStoragePath, x && x.receiptStoragePath].concat((x && Array.isArray(x.proofPaths) && x.proofPaths) || []));
  // A note nobody touched here stays as it is now, so adding a photo never puts back an older one.
  const noteOf = (what, x) => (what.note == null ? str(x.note) : str(what.note).slice(0, NOTE_MAX));
  const label = (x) => { const n = photosOf(x).length; return 'Note and photos' + (n ? ' (' + n + ')' : ''); };

  /** payments[] with a note and more photos on one of them. what = { note (left out when it wasn't touched), files: [{ path, name }] }, who = { uid, now } */
  function paymentsWith(payments, i, what, who) {
    const p = (payments || [])[i];
    if (!p) return { error: 'That payment changed somewhere else. Close this and open it again.' };
    if (p.method === 'stripe') return { error: 'A card payment made online keeps its own receipt.' };
    const have = photosOf(p), add = (what.files || []).filter((f) => have.indexOf(f.path) === -1), next = Object.assign({}, p), note = noteOf(what, p);
    if (have.length + add.length > MAX) return { error: 'One payment holds ' + MAX + ' photos.' };
    if (add.length) {
      const all = have.concat(add.map((f) => f.path));
      next.proofStoragePath = all[0];
      if (!have.length) next.proofName = str(add[0].name).slice(0, 120) || 'proof';
      if (all.length > 1) next.proofPaths = all.slice(1);
    }
    if (note !== str(p.note)) {
      if (str(p.note)) next.noteLog = (p.noteLog || []).concat({ at: who.now, by: who.uid, was: str(p.note) }).slice(-10);
      if (note) next.note = note; else delete next.note;
    }
    const list = payments.slice(); list[i] = next;
    return { payments: list };
  }

  /** The change to one /expenses row: the note, and photos after the ones it has. The first photo of a supplier cost is its receipt. */
  function costPatch(row, what, who) {
    const have = photosOf(row), add = (what.files || []).map((f) => f.path).filter((p) => have.indexOf(p) === -1), note = noteOf(what, row), out = {};
    let log = row.editLog;
    if (have.length + add.length > MAX) return { error: 'One payment holds ' + MAX + ' photos.' };
    if (note !== str(row.note)) { out.note = note; log = SP().appendLog(log, SP().logEntry(who.uid, 'note', str(row.note) ? 'Note was: ' + str(row.note) : 'Note added', who.now)); }
    if (add.length) {
      const rest = add.slice();
      if (!row.receiptStoragePath && LABOR.indexOf(row.category) === -1) out.receiptStoragePath = rest.shift();
      if (rest.length) out.proofPaths = (row.proofPaths || []).concat(rest);
      log = SP().appendLog(log, SP().logEntry(who.uid, 'add-proof', add.length + (add.length === 1 ? ' photo added' : ' photos added'), who.now));
    }
    return { patch: Object.keys(out).length ? Object.assign(out, { editLog: log }) : null };
  }

  function trayHtml(files, room) {
    return files.map((f, n) => '<span class="jcp-file">' + esc(f.name || 'Photo') + '<button type="button" data-pay-off="' + n + '" aria-label="Take off ' + esc(f.name || 'photo') + '">✕</button></span>').join('')
      + (files.length < room ? '<button type="button" class="btn btn-ghost pr-small" data-pay-add>' + (files.length ? 'Add another' : 'Add a check photo, screenshot or invoice') + '</button>' : '<span class="pr-muted">One payment holds ' + MAX + ' photos.</span>');
  }

  const pure = { MAX, photosOf, label, paymentsWith, costPatch, trayHtml };
  if (typeof module !== 'undefined' && module.exports) module.exports = pure;
  if (!root || !root.document) return;

  // ── the page ──
  const doc = root.document, PP = () => root.NBDProofPhotos, db = () => root._db || root.db;
  const uid = () => { const a = root._auth || root.auth; return (a && a.currentUser && a.currentUser.uid) || (root._user && root._user.uid) || null; };
  const toast = (m, t) => { if (typeof root.showToast === 'function') root.showToast(m, t || 'info'); };
  const NEEDS = ['/pro/css/job-crew-pay.css?v=1', '/pro/css/proof-photos.css?v=1', '/pro/js/proof-photos.js?v=1', '/pro/js/sub-payments-logic.js?v=2'];
  const ready = () => NEEDS.reduce((p, s) => p.then(() => root.ScriptLoader.load(s)), Promise.resolve());

  const at = (folder) => (i, base, ext) => folder + Date.now() + '_' + i + '_' + base + '.' + ext;
  const invoiceFolder = (id) => 'payment-proofs/' + uid() + '/' + str(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) + '/';
  const costFolder = () => 'receipts/' + uid() + '/sub-proofs/';
  /** A weak signal must not hold a payment up for ever. */
  function send(files, folder) {
    if (!files.length) return Promise.resolve([]);
    let t;
    return Promise.race([PP().upload(files, at(folder)), new Promise((_, no) => { t = setTimeout(() => no(new Error('slow')), SLOW); })]).finally(() => clearTimeout(t));
  }

  /** The photo buttons inside a form. host is filled and kept up to date; files() is what is picked. */
  function tray(host, room, changed) {
    let files = [];
    const draw = () => { host.className = 'jcp-files'; host.innerHTML = trayHtml(files, room); };
    host.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest && ev.target.closest('button');
      if (!b || b.disabled) return;
      if (b.hasAttribute('data-pay-off')) { files.splice(+b.getAttribute('data-pay-off'), 1); draw(); if (changed) changed(); return; }
      if (!b.hasAttribute('data-pay-add')) return;
      PP().choose((got) => {
        const bad = got.map((f) => PP().check(f)).find((c) => !c.ok);
        files = files.concat(got.filter((f) => PP().check(f).ok)).slice(0, room);
        draw(); if (changed) changed(); if (bad) toast(bad.reason + '.', 'error');
      });
    });
    draw();
    return { files: () => files.slice() };
  }

  /**
   * On a "record a payment" form (invoice-pipeline.js): a note where the form has none, and several photos in place of one.
   * -> an async (invoiceId, had) => the extra fields for the payment; had = a photo the form's own button already sent up.
   * A photo that won't upload never holds the payment back. A form that was closed meanwhile records nothing.
   */
  async function mount(overlay) {
    await ready();
    const cam = overlay.querySelector('#nbd-mp-proof-cam'), before = overlay.querySelector('[data-rp-receipt-note]') || overlay.querySelector('#nbd-mp-save');
    if (!before || !overlay.isConnected) return null;
    if (cam) {
      // This form's own single photo: the tray takes its place. One picked there while this was loading still counts and still shows.
      const old = overlay.querySelector('#nbd-mp-proof-status'), grid = cam.parentNode, show = () => { old.style.display = /attached$/.test(old.textContent) ? '' : 'none'; };
      grid.style.display = 'none'; if (grid.previousElementSibling) grid.previousElementSibling.style.display = 'none';
      show(); if (root.MutationObserver) new root.MutationObserver(show).observe(old, { childList: true, characterData: true, subtree: true });
    }
    const box = doc.createElement('div'), id = 'payMoreNote';
    box.innerHTML = (cam ? '' : '<label for="' + id + '" class="ipx-label">Note (optional)</label><input id="' + id + '" type="text" class="fi ipx-field ipx-rp-input" maxlength="' + NOTE_MAX + '" autocomplete="off">')
      + '<div class="ipx-label ipx-rp-k">Check photo, screenshot or invoice</div><div data-pay-tray></div>';
    before.parentNode.insertBefore(box, before);
    const t = tray(box.querySelector('[data-pay-tray]'), MAX);
    let sent = null;
    return async (invoiceId, had) => {
      const out = {}, note = box.querySelector('#' + id), files = t.files(), key = invoiceId + '|' + files.map((f) => f.name + f.size).join('|');
      if (note && str(note.value)) out.note = str(note.value);
      if (!files.length) return out;
      try {
        // A second try at the same save uses what already went up.
        if (!sent || sent.key !== key) sent = { key: key, got: await send(files, invoiceFolder(invoiceId)) };
        const all = (had && had.proofStoragePath ? [{ path: had.proofStoragePath, name: had.proofName }] : []).concat(sent.got).slice(0, MAX);
        Object.assign(out, { proofStoragePath: all[0].path, proofName: all[0].name, proofPaths: all.slice(1).map((x) => x.path) });
      } catch (e) {
        console.warn('[pay-photos] not uploaded:', e && (e.code || e.message));
        if (overlay.isConnected) toast('The photo didn’t upload, so the payment was saved without it. Add it from Note and photos on that payment.', 'warning');
      }
      if (!overlay.isConnected) { toast('You closed the form before it saved, so the payment wasn’t recorded.', 'warning'); return new Promise(() => {}); } // the save stops here
      return out;
    };
  }

  // ── "Note and photos" on something already saved ──
  let open = null;
  function shut() { if (!open) return; const o = open; open = null; root.removeEventListener('keydown', o.onKey, true); o.ov.remove(); if (o.back && o.back.isConnected && o.back.focus) o.back.focus(); }
  /** o: { title, note, photos[], folder, locked (why nothing can be added), save: async ({ note, files: [{ path, name }] }) => error text or '' } */
  function sheet(o) {
    shut();
    const ov = doc.createElement('div'), room = MAX - o.photos.length;
    ov.className = 'jcp-overlay'; ov.id = 'payMore';
    ov.innerHTML = '<div class="jcp-sheet" role="dialog" aria-modal="true" aria-labelledby="payMoreTitle"><div class="jcp-top"><h2 id="payMoreTitle" tabindex="-1">Note and photos</h2><button type="button" class="btn btn-ghost pr-small" data-pay="close">Close</button></div>'
      + '<b>' + esc(o.title) + '</b>' + PP().thumbsHtml(o.photos)
      + (o.locked ? (o.note ? '<div>' + esc(o.note) + '</div>' : '') + '<div class="pr-muted">' + esc(o.locked) + '</div><div class="jcp-end"></div>'
        : '<label class="pr-field">Note<textarea id="payMoreText" maxlength="' + NOTE_MAX + '">' + esc(o.note) + '</textarea></label><div data-pay-tray></div>'
          + '<div class="jcp-end"><div class="pr-msg" role="alert"></div><div class="pr-row"><button type="button" class="btn btn-orange pr-small" data-pay="save">Save</button></div><div class="pr-muted">Only the login that adds a photo can open it. The customer never sees these.</div></div>') + '</div>';
    doc.body.appendChild(ov);
    let busy = false, t = null, sent = null;
    const say = (m) => { const e = ov.querySelector('[role="alert"]'); if (e) e.textContent = m; };
    if (!o.locked) t = tray(ov.querySelector('[data-pay-tray]'), room);
    const note = () => (ov.querySelector('#payMoreText') || { value: '' }).value, touched = () => !!t && (str(note()) !== str(o.note) || t.files().length > 0);
    const close = async () => { if (busy) return; if (touched() && !(await (root.nbdConfirm || ((x) => root.confirm(x)))('Close without saving?'))) return; shut(); };
    ov.addEventListener('click', async (ev) => {
      const b = ev.target && ev.target.closest && ev.target.closest('[data-pay]');
      if (!b || b.disabled) return;
      if (b.getAttribute('data-pay') === 'close') { close(); return; }
      if (busy) return;
      if (!touched()) { shut(); return; }
      if (root.navigator && root.navigator.onLine === false) { say('There’s no signal right now, so nothing was saved. Try again when you have one.'); return; }
      busy = true; b.disabled = true; b.textContent = 'Saving…'; say('');
      let bad = '';
      const files = t.files(), key = files.map((f) => f.name + f.size).join('|');
      try {
        // A second try uses what already went up, so a save whose answer got lost doesn't put a photo on twice.
        if (!sent || sent.key !== key) try { sent = { key: key, got: await send(files, o.folder) }; } catch (e) { sent = null; bad = 'The photo didn’t upload. Nothing was saved. Use a photo, screenshot or PDF under 25 MB, or try again with a better signal.'; }
        if (!bad) bad = await o.save({ note: str(note()) === str(o.note) ? undefined : note(), files: sent.got });
      } catch (e) {
        console.warn('[pay-photos] not saved:', e && (e.code || e.message));
        bad = /permission/i.test(String((e && (e.code || e.message)) || '')) ? 'That was refused, so nothing was changed. Open it again and try once more. It may have changed somewhere else, or belong to a teammate.' : 'That didn’t save. Nothing was changed. Check your signal and try again.';
      }
      busy = false; b.disabled = false; b.textContent = 'Save';
      if (bad) { say(bad); return; }
      shut(); toast('Saved.', 'success');
    });
    // Ahead of the form this may have been opened from: Escape and Tab belong to the sheet on top.
    const onKey = (ev) => {
      if (!ov.isConnected || (doc.activeElement && doc.activeElement !== doc.body && !ov.contains(doc.activeElement))) return;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
      if (ev.key !== 'Tab') return;
      const all = Array.from(ov.querySelectorAll('button:not([disabled]),textarea,input')), first = all[0], last = all[all.length - 1];
      if (ev.shiftKey && (doc.activeElement === first || doc.activeElement === ov.querySelector('h2'))) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && doc.activeElement === last) { ev.preventDefault(); first.focus(); }
    };
    open = { ov: ov, onKey: onKey, back: doc.activeElement };
    root.addEventListener('keydown', onKey, true);
    PP().hydrate(ov);
    ov.querySelector('h2').focus({ preventScroll: true });
  }

  const money = (n) => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (v) => { const d = v && typeof v.toDate === 'function' ? v.toDate() : v ? new Date(v) : null; return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'No date'; };

  /** A homeowner's payment on an invoice. recMs is the stamp the button was drawn with, so a list that moved is noticed. */
  async function openPayment(invoiceId, index, recMs, done) {
    const IP = root.InvoicePipeline, ref = root.doc(db(), 'invoices', invoiceId);
    try {
      await ready();
      const s = await root.getDoc(ref), inv = s.exists() ? s.data() : null, p = inv && (inv.payments || [])[index], key = p && IP.paymentKey(p);
      if (!p || (Number.isFinite(recMs) && key.recordedAtMs !== recMs)) { toast('That payment changed. Open the invoice again.', 'error'); return; }
      const back = IP.paymentHistoryRows(inv).find((r) => r.index === index);
      sheet({
        folder: invoiceFolder(invoiceId), title: money(p.amount) + ' ' + IP.paymentMethodLabel(p.method).toLowerCase() + ', ' + day(p.at || p.date), note: str(p.note), photos: photosOf(p),
        locked: p.method === 'stripe' ? 'A card payment made online keeps its own receipt.' : back && back.reversed ? 'This payment was reversed, so nothing can be added.' : '',
        save: async (what) => {
          let bad = '';
          await root.runTransaction(db(), async (tx) => {
            const now = await tx.get(ref);
            if (!now.exists()) { bad = 'That invoice isn’t there any more.'; return; }
            const list = now.data().payments || [], got = paymentsWith(list, IP.findPaymentIndex(list, index, key), what, { uid: uid(), now: Date.now() });
            bad = got.error || '';
            if (!bad) tx.update(ref, { payments: got.payments, updatedAt: new Date() });
          });
          if (bad) return bad;
          if (doc.getElementById('nbd-inv-detail-host')) IP.renderInvoiceDetail('nbd-inv-detail-host', invoiceId);
          if (done) done();
          return '';
        },
      });
    } catch (e) { console.warn('[pay-photos] open failed:', e && (e.code || e.message)); toast('Could not open that payment. Try again.', 'error'); }
  }

  /** A cost: money paid to a sub, a supplier or anyone else. done(patch) after it is saved. */
  async function openCost(id, done) {
    const ref = root.doc(db(), 'expenses', id);
    try {
      await ready();
      const d = await root.getDoc(ref), e = d.exists() ? d.data() : null;
      if (!e) { toast('That payment isn’t there any more.', 'error'); return; }
      sheet({
        folder: costFolder(), title: money(SP().centsOf(e) / 100) + ' to ' + (e.supplier || 'no name') + ', ' + day(e.date), note: str(e.note), photos: photosOf(e),
        locked: e.deleted === true ? 'This payment was crossed out, so nothing can be added.' : e.userId !== uid() ? 'A teammate logged this one, so only they can add to it.' : '',
        save: async (what) => {
          let got = {}, ids = [id];
          // One payment over several jobs has a row on each: the note and the photos go on all of them.
          const parts = e.splitId ? await root.getDocs(root.query(root.collection(db(), 'expenses'), root.where('userId', '==', uid()), root.where('splitId', '==', e.splitId))) : null;
          // A weak signal can answer with only the parts this phone has seen.
          if (parts && parts.metadata && parts.metadata.fromCache) throw new Error('no answer from the server');
          if (parts) parts.forEach((x) => { if (x.id !== id && x.data().deleted !== true) ids.push(x.id); });
          let first = null;
          // As it stands now: another screen may have changed it while this was open.
          await root.runTransaction(db(), async (tx) => {
            const refs = ids.map((x) => root.doc(db(), 'expenses', x)), rows = [];
            for (const x of refs) { const s = await tx.get(x); rows.push(s.exists() ? s.data() : null); }
            const all = rows.map((row, n) => (!row || row.deleted === true ? (n ? {} : { error: 'That payment was changed somewhere else. Close this and open it again.' }) : costPatch(row, what, { uid: uid(), now: Date.now() })));
            got = all.find((x) => x.error) || {}; first = all[0].patch;
            if (!got.error) all.forEach((x, n) => { if (x.patch) tx.update(refs[n], Object.assign({}, x.patch, { updatedAt: root.serverTimestamp() })); });
          });
          if (!got.error && done) done(first || {});
          return got.error || '';
        },
      });
    } catch (e) { console.warn('[pay-photos] open failed:', e && (e.code || e.message)); toast('Could not open that payment. Try again.', 'error'); }
  }

  root.NBDPayPhotos = Object.assign({ ready, mount, tray, send, costFolder, openPayment, openCost }, pure);
})(typeof window !== 'undefined' ? window : null);
