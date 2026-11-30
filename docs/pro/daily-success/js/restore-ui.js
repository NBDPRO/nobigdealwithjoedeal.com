/**
 * restore-ui.js — "Restore from a backup file", inside the 💾 Your data card (export-ui.js draws the card and the
 * button; this file fills #rsPanel). Rules: restore-logic.js (window.NBDRestore).
 *
 * The order is fixed: pick a file → it is read and checked → a summary of what WOULD change is shown and nothing has
 * been written → "Restore now" writes it → the result is shown with "Undo this restore". A file that is damaged, or is
 * not a Daily Success backup, stops at the first step with the reason.
 *
 * Everything happens on the device: the file is read with the File API and written to localStorage. Nothing is
 * uploaded. If any write fails (storage full) the ones already made are put back, so a restore is all or nothing.
 *
 * Classic script after export-ui.js. Delegated listeners; every value into innerHTML is escaped.
 */
(function () {
  'use strict';
  if (window.NBDRestoreUI) return;
  const R = () => window.NBDRestore;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAX_BYTES = 40 * 1024 * 1024;

  // step: idle | error | review | done | undone
  let step = 'idle', message = '', fileName = '', backup = null, shown = null, done = null, snap = null, undone = null, useBackup = {}, focusNext = false, sentUp = false;
  // Signed in, a restore is sent to the account (refreshApp), so undoing it has to reach the account too (restore-logic undo, opts.cloud).
  const signedIn = () => { try { return !!(window.NBDDsAuth && typeof window.NBDDsAuth.uid === 'function' && window.NBDDsAuth.uid()); } catch (_) { return false; } };

  function readRaw() {
    const raw = {};
    R().localKeys().forEach((key) => { try { raw[key] = localStorage.getItem(key); } catch (_) { raw[key] = null; } });
    return raw;
  }
  const opts = () => ({ now: Date.now(), coach: window.NBDCoach, coachRestore: window.NBDCoachRestore, edit: window.NBDCoachEdit, customTheme: window.NBDCustomTheme, useBackup });
  function when(ms) {
    if (!ms) return 'date unknown';
    try { return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch (_) { return new Date(ms).toISOString().slice(0, 16).replace('T', ' '); }
  }

  /* ---------- drawing ---------- */
  function rowsHtml(view, withChoice) {
    return '<ul class="rs-rows">' + view.rows.map((r) =>
      '<li class="rs-row"><b>' + esc(r.label) + '</b><span>' + esc(r.text) + '</span>' +
      (withChoice && r.canForce ? '<label class="rs-force"><input type="checkbox" data-rs-force="' + esc(r.id) + '"' + (useBackup[r.id] ? ' checked' : '') + '> <span>Use the backup\'s copy instead</span></label>' : '') +
      '</li>').join('') + '</ul>' +
      (view.notes.length ? '<ul class="rs-notes">' + view.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>' : '');
  }
  function panelHtml() {
    if (step === 'error') {
      return '<div class="rs-box rs-err" role="alert" tabindex="-1"><div class="rs-h">That file was not restored</div><p class="rs-head">' + esc(message) + '</p>' +
        '<p class="rs-fine">Nothing was changed on this device.</p>' +
        '<div class="rs-actions"><button type="button" class="btn btn-ghost rs-btn" data-rs-action="cancel">OK</button></div></div>';
    }
    if (step === 'review' && shown) {
      const view = R().lines(shown, false);
      return '<div class="rs-box" role="group" aria-labelledby="rsTitle" tabindex="-1"><div class="rs-h" id="rsTitle">Check this before restoring</div>' +
        '<p class="rs-fine">' + esc(fileName) + ' · backup made ' + esc(when(backup.exportedAt)) + '</p>' +
        (message ? '<p class="rs-warn" role="status">' + esc(message) + '</p>' : '') +
        '<p class="rs-head">' + esc(view.head) + '</p>' + rowsHtml(view, true) +
        '<div class="rs-actions">' +
        (shown.nothing ? '' : '<button type="button" class="btn rs-btn rs-go" data-rs-action="apply">Restore now</button><button type="button" class="btn btn-ghost rs-btn" data-rs-action="save-first">Save a copy of this device first</button>') +
        '<button type="button" class="btn btn-ghost rs-btn" data-rs-action="cancel">' + (shown.nothing ? 'Close' : 'Cancel') + '</button></div>' +
        (shown.nothing ? '' : '<p class="rs-fine">Nothing has been changed yet. Anything newer on this device is kept. You can undo a restore until you close or reload the app.</p>') + '</div>';
    }
    if (step === 'done' && done) {
      const view = R().lines(done, true);
      return '<div class="rs-box rs-ok" role="status" tabindex="-1"><div class="rs-h">Restore finished</div><p class="rs-head">' + esc(view.head) + '</p>' + rowsHtml(view, false) +
        (message ? '<p class="rs-fine">' + esc(message) + '</p>' : '') +
        '<div class="rs-actions"><button type="button" class="btn btn-ghost rs-btn" data-rs-action="undo">Undo this restore</button>' +
        '<button type="button" class="btn btn-ghost rs-btn" data-rs-action="cancel">Done</button></div>' +
        '<p class="rs-fine">Undo puts this device back to how it was at ' + esc(when(snap && snap.at)) + '. It is available until you close or reload the app.</p>' +
        (sentUp || signedIn() ? '<p class="rs-fine">You are signed in, so this restore is also sent to your account.</p>' : '') + '</div>';
    }
    if (step === 'undone' && undone) {
      return '<div class="rs-box" role="status" tabindex="-1"><div class="rs-h">Restore undone</div>' +
        '<p class="rs-head">' + (undone.put.length ? 'Put back as it was: ' + esc(undone.put.join(', ')) + '.' : 'Nothing was put back.') + '</p>' +
        (undone.left.length ? '<p class="rs-warn">Left as it is now, because it changed after the restore: ' + esc(undone.left.join(', ')) + '.</p>' : '') +
        (undone.cloud && undone.put.length > undone.stays.length ? '<p class="rs-fine">You are signed in, so your account is being told too: what the restore added there is taken out again.</p>' : '') +
        (undone.stays.length ? '<p class="rs-warn">Your account already has a copy of: ' + esc(undone.stays.join(', ')) + '. It was taken off this device, but it will come back the next time this device syncs.</p>' : '') +
        '<div class="rs-actions"><button type="button" class="btn btn-ghost rs-btn" data-rs-action="cancel">Done</button></div></div>';
    }
    return '';
  }
  function render() {
    const p = document.getElementById('rsPanel');
    if (!p || !R()) return;
    p.innerHTML = panelHtml();
    if (focusNext) {
      focusNext = false;
      const box = p.querySelector('.rs-box');
      if (box && typeof box.focus === 'function') { try { box.focus(); } catch (_) { /* focus is a courtesy */ } }
    }
  }
  const show = (next) => { step = next; focusNext = true; render(); };
  const fail = (reason) => { message = reason; backup = null; shown = null; show('error'); };

  /* ---------- reading the file ---------- */
  function review() {
    try { if (typeof window.flushDirty === 'function') window.flushDirty(); } catch (_) { /* nothing typed is waiting */ }
    shown = R().plan(backup, readRaw(), opts());
  }
  function onText(text) {
    let res;
    try { res = R().readBackup(text); } catch (_) { res = { ok: false, reason: 'That file could not be read.' }; }
    if (!res.ok) { fail(res.reason); return; }
    backup = res; useBackup = {}; message = '';
    try { review(); } catch (_) { fail('That backup could not be compared with this device.'); return; }
    show('review');
  }
  function onFile(file) {
    if (!file || !R()) return;
    fileName = String(file.name || 'backup file');
    if (file.size > MAX_BYTES) { fail('That file is too big to be a Daily Success backup.'); return; }
    const bad = () => fail('That file could not be opened.');
    try {
      if (typeof file.text === 'function') { file.text().then(onText, bad); return; }
      const fr = new FileReader();
      fr.onload = () => onText(String(fr.result || ''));
      fr.onerror = bad;
      fr.readAsText(file);
    } catch (_) { bad(); }
  }

  /* ---------- writing ---------- */
  /** All or nothing: when a write throws (storage full, private mode) the ones already made are put back. */
  function write(writes, before) {
    const made = [];
    try {
      for (const w of writes) {
        if (w.value == null) localStorage.removeItem(w.key); else localStorage.setItem(w.key, w.value);
        made.push(w.key);
      }
      return true;
    } catch (_) {
      // Newest first: each step returns to a state the storage already held on the way in, so every one of them fits.
      made.reverse().forEach((key) => {
        try { const b = before[key]; if (b == null) localStorage.removeItem(key); else localStorage.setItem(key, b); } catch (e) { /* see above */ }
      });
      return false;
    }
  }
  /** The app holds pages, routines, custom lifts and custom themes in memory: reload them from what is now stored, then redraw. */
  function refreshApp() {
    const safe = (fn) => { try { fn(); } catch (_) { /* each step stands alone */ } };
    safe(() => { if (typeof window.loadPages === 'function') window.loadPages(); });
    safe(() => {
      /* global _nbd_customs */
      if (typeof _nbd_customs === 'undefined' || !Array.isArray(_nbd_customs)) return;
      const list = JSON.parse(localStorage.getItem('nbd-customs') || '[]');
      _nbd_customs.splice(0, _nbd_customs.length, ...(Array.isArray(list) ? list : []));
    });
    safe(() => { window.dispatchEvent(new CustomEvent('nbd-ds-settings-restored')); });   // the coach reloads its lists, look-sync applies the theme
    safe(() => { if (localStorage.getItem('nbd_user_config') && typeof window.hideBanner === 'function') window.hideBanner(); });
    safe(() => { if (window.NBDCoachUI && typeof window.NBDCoachUI.refresh === 'function') window.NBDCoachUI.refresh(); });
    safe(() => { if (typeof window.dsRefreshView === 'function') window.dsRefreshView(); });
    // Signed in: send it to the cloud (pages, settings, workouts). Signed out this does nothing.
    safe(() => { if (window.NBDDsCloud && typeof window.NBDDsCloud.retry === 'function') window.NBDDsCloud.retry(); });
  }
  const LATER = { layout: 1, font: 1, measureUnit: 1 };
  // app.js holds every page in memory and writes that copy back on its next save. If it cannot be told to read storage again,
  // a restore would be overwritten seconds later, so without that hook nothing is written at all.
  const appCanReload = () => typeof window.loadPages === 'function';
  const NO_RELOAD = 'This screen cannot restore a backup right now: the app could not be asked to reload its pages. Close the app, open it again and try once more.';

  function apply() {
    if (!backup || !shown || shown.nothing) return;
    if (!appCanReload()) { fail(NO_RELOAD); return; }
    const was = shown.sig;
    let raw, p;
    try {
      if (typeof window.flushDirty === 'function') window.flushDirty();
      raw = readRaw();
      p = R().plan(backup, raw, opts());
    } catch (_) { fail('That backup could not be compared with this device.'); return; }
    // The summary on screen is the contract: if the device changed since it was drawn (a sync, an edit), show the new one first.
    if (p.sig !== was) { shown = p; message = 'This device changed while you were reading. Check the summary again, then tap Restore now.'; show('review'); return; }
    const before = {};
    p.writes.forEach((w) => { before[w.key] = raw[w.key] == null ? null : raw[w.key]; });
    const s = R().snapshot(p, raw, Date.now());
    if (!write(p.writes, before)) { fail('This device is out of storage space, so the backup could not be restored. Free some space (or leave private mode) and try again.'); return; }
    snap = s; done = p; sentUp = signedIn();
    message = p.writes.some((w) => LATER[w.set]) ? 'The layout, font or unit from the backup shows the next time you open the app.' : '';
    refreshApp();
    show('done');
  }
  function undoNow() {
    if (!snap) return;
    if (!appCanReload()) { message = NO_RELOAD; show('done'); return; }
    const raw = readRaw();
    const cloud = sentUp || signedIn();
    const u = R().undo(snap, raw, { now: Date.now(), cloud });
    u.cloud = cloud;
    const before = {};
    u.writes.forEach((w) => { try { before[w.key] = localStorage.getItem(w.key); } catch (_) { before[w.key] = null; } });
    if (!write(u.writes, before)) { message = 'This device is out of storage space, so the restore could not be undone. Nothing was changed.'; show('done'); return; }
    undone = u; snap = null; done = null;
    refreshApp();
    show('undone');
  }
  function reset() { step = 'idle'; message = ''; backup = null; shown = null; done = null; undone = null; useBackup = {}; render(); }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest && ev.target.closest('[data-rs-action]');
    if (!t) return;
    const a = t.dataset.rsAction;
    if (a === 'pick') { const f = document.getElementById('rsFile'); if (f) f.click(); }
    else if (a === 'apply') apply();
    else if (a === 'undo') undoNow();
    else if (a === 'cancel') { if (step === 'done') snap = null; reset(); }
    else if (a === 'save-first') { if (window.NBDExportUI && typeof window.NBDExportUI.saveBackup === 'function') window.NBDExportUI.saveBackup(); }
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (!t) return;
    if (t.id === 'rsFile' && t.files && t.files[0]) { const file = t.files[0]; t.value = ''; onFile(file); return; }
    if (t.dataset && t.dataset.rsForce && backup) {
      if (t.checked) useBackup[t.dataset.rsForce] = true; else delete useBackup[t.dataset.rsForce];
      const id = t.dataset.rsForce;
      try { review(); } catch (_) { fail('That backup could not be compared with this device.'); return; }
      message = '';
      render();
      const again = document.querySelector('[data-rs-force="' + id + '"]');
      if (again) { try { again.focus(); } catch (_) { /* focus is a courtesy */ } }
    }
  });

  function boot() { render(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.NBDRestoreUI = { render, onText, state: () => ({ step, message, shown, done, undone }) };
})();
