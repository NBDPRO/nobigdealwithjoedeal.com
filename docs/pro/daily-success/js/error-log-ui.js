/**
 * error-log-ui.js - the on-device error log (audit 2026-11-29, quick win 12). Rules: error-log-logic.js.
 *
 * Listens for uncaught errors, unhandled promise rejections and scripts / stylesheets that fail to load, and keeps the last 50 in
 * localStorage (nbd_ds_errlog). NOTHING is sent anywhere: this file makes no request, and the key is not in the cloud sync list.
 * "Error log" in the header menu opens the list; Copy puts it on the clipboard as plain text so it can be pasted into a message.
 *
 * Loaded as a plain (not deferred) script BEFORE app.js on purpose: a deferred logger would start after the page's own scripts had
 * already run and would miss exactly the startup failure it is there to show. It depends on nothing but error-log-logic.js, and it
 * opens and closes its own sheet, so the log can still be read when app.js itself did not start.
 * Modules that catch their own failures can record them with NBDErrLog.note('Stats card', err).
 * Every string reaches the page through textContent. No inline style or handler.
 */
(function () {
  'use strict';
  if (window.NBDErrLog) return;
  const L = window.NBDErrLogLogic;
  if (!L) return;
  const KEY = 'nbd_ds_errlog';
  let mem = null;   // this visit's copy: a full or blocked storage still shows what happened since the page opened

  function load() {
    if (mem) return mem;
    try { mem = L.normalize(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch (_) { mem = []; }
    return mem;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (_) { /* storage full or blocked: kept in memory for this visit */ } }
  function record(kind, info) {
    // the logger must never throw, and must never log its own failure in a loop
    try { mem = L.add(load(), L.entry(kind, info, Date.now(), location.origin), L.MAX); save(); if (isOpen()) render(); } catch (_) { /* ignore */ }
  }

  // Capture phase: a failed <script> / <link> load is an "error" event on the element that never bubbles up to window.
  window.addEventListener('error', (ev) => {
    const t = ev && ev.target;
    if (t && t !== window && t.tagName) {
      const tag = String(t.tagName);
      if (tag === 'SCRIPT' || tag === 'LINK') record('load', { tag: tag === 'LINK' ? 'stylesheet' : 'script', src: t.src || t.href || '' });
      return;
    }
    if (L.ignorable(ev && ev.message)) return;
    record('error', { message: ev && ev.message, filename: ev && ev.filename, lineno: ev && ev.lineno, colno: ev && ev.colno, error: ev && ev.error });
  }, true);
  window.addEventListener('unhandledrejection', (ev) => { record('promise', { reason: ev && ev.reason }); });

  // ── the sheet ────────────────────────────────────────────────────────────────────────────
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const say = (msg, bad) => { const f = bad ? window.toastErr : window.toast; if (typeof f === 'function') { try { f(msg); } catch (_) { /* optional */ } } };
  const host = () => document.getElementById('mErrLog');
  function isOpen() { const h = host(); return !!h && h.classList.contains('open'); }

  function build() {
    let h = host();
    if (h) return h;
    h = el('div', 'mbg');
    h.id = 'mErrLog';
    const box = el('div', 'mbox el-box');
    box.appendChild(el('h3', '', 'Error log'));
    const sub = el('p', '', 'The last ' + L.MAX + ' problems this page ran into. Kept on this device only; nothing here is sent anywhere.');
    sub.id = 'elSub';
    box.appendChild(sub);
    const list = el('div', 'el-list');
    list.id = 'elList';
    list.tabIndex = 0;
    list.setAttribute('role', 'log');
    list.setAttribute('aria-label', 'Recorded errors, newest first');
    box.appendChild(list);
    const btns = el('div', 'mbtns');
    const mk = (cls, action, text) => { const b = el('button', cls, text); b.type = 'button'; b.dataset.elAction = action; return b; };
    btns.appendChild(mk('btn btn-ghost', 'clear', 'Clear'));
    btns.appendChild(mk('btn btn-ghost', 'copy', 'Copy'));
    btns.appendChild(mk('btn btn-red', 'close', 'Close'));
    box.appendChild(btns);
    h.appendChild(box);
    document.body.appendChild(h);
    return h;
  }

  function render() {
    const h = build(), list = h.querySelector('#elList');
    const items = load().slice().reverse();
    list.textContent = '';
    if (!items.length) { list.appendChild(el('div', 'el-none', 'No errors recorded on this device.')); }
    items.forEach((e) => {
      const row = el('div', 'el-e');
      row.appendChild(el('div', 'el-t', (L.stamp(e.t) || 'no time') + ' · ' + L.label(e.kind) + (e.n > 1 ? ' ×' + e.n : '')));
      row.appendChild(el('div', 'el-m', e.msg));
      const at = L.where(e);
      if (at) row.appendChild(el('div', 'el-w', at));
      list.appendChild(row);
    });
    h.querySelectorAll('[data-el-action="clear"],[data-el-action="copy"]').forEach((b) => { b.disabled = !items.length; });
  }
  function open() { const h = build(); render(); h.classList.add('open'); }
  function close() { const h = host(); if (h) h.classList.remove('open'); }
  function clear() { mem = []; try { localStorage.removeItem(KEY); } catch (_) { /* ignore */ } if (isOpen()) render(); }

  function text() {
    let installed;
    try { installed = !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; } catch (_) { installed = undefined; }
    return L.text(load(), { now: Date.now(), page: location.pathname, agent: navigator.userAgent, installed: installed, online: navigator.onLine });
  }
  // The clipboard API needs a secure page and a tap; the textarea route covers the places it is missing.
  function fallbackCopy(s) {
    try {
      const ta = el('textarea', 'el-copy');
      ta.value = s;
      ta.setAttribute('readonly', '');
      (host() || document.body).appendChild(ta);
      ta.select();
      const done = document.execCommand('copy');
      ta.remove();
      return !!done;
    } catch (_) { return false; }
  }
  function copy() {
    const s = text();
    const done = (good) => say(good ? 'Error log copied' : 'Could not copy. Press and hold the list to select it instead.', !good);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(s).then(() => done(true), () => done(fallbackCopy(s)));
    } else done(fallbackCopy(s));
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    if (t.closest('[data-action="errlog-open"]')) { open(); return; }
    const b = t.closest('[data-el-action]');
    if (b) {
      const a = b.dataset.elAction;
      if (a === 'close') close(); else if (a === 'copy') copy(); else if (a === 'clear') clear();
      return;
    }
    if (t.id === 'mErrLog') close();   // a tap on the dimmed backdrop
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && isOpen()) close(); });

  window.NBDErrLog = {
    /** For a module's own catch block: NBDErrLog.note('Stats card', err). */
    note: (where, err) => record('note', { where: where, error: err }),
    list: () => load().slice(),
    text, clear, open, close, KEY,
  };
})();
