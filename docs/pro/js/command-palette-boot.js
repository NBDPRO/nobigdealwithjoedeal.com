/**
 * command-palette-boot.js: Cmd+K / Ctrl+K / "/" from the first second, without the palette itself at startup.
 *
 * command-palette.js (about 43 KB of source) used to be read by every page open, though most visits never search.
 * This is the small part that has to be there: the shortcut, and a window.NBDCommand that keeps what other modules
 * register (actions, lead actions, providers) until the real one is in. The palette comes in shortly after the page
 * has settled, which also leaves a copy on the phone for a place with no signal, or at once when someone asks for it.
 *
 * command-palette.js then replaces window.NBDCommand and owns the shortcut; this file stands down.
 */
(function () {
  'use strict';
  if (window.NBDCommand) return;

  const SRC = '/pro/js/command-palette.js?v=11';
  const SETTLE_MS = 4000;
  const kept = [];          // [method, argument], in the order they came
  let coming = null;

  const real = () => (window.NBDCommand && window.NBDCommand !== starter ? window.NBDCommand : null);

  function load() {
    if (real()) return Promise.resolve(real());
    if (coming) return coming;
    const SL = window.ScriptLoader;
    coming = Promise.resolve(SL && SL.load(SRC)).then(() => {
      coming = null;        // a failed fetch can be asked for again
      const C = real();
      if (C) kept.splice(0).forEach(([m, a]) => { try { C[m](a); } catch (e) { console.warn('[command-palette-boot]', m, e); } });
      return C;
    });
    return coming;
  }

  let opening = false;      // Cmd+K again before it is in = never mind
  async function open() {
    opening = true;
    const C = await load();
    if (!opening) return;
    opening = false;
    if (C) C.open();
    else if (typeof window.showToast === 'function') window.showToast('Search could not load. Check your signal and try again.', 'warning');
  }

  const keep = (m) => (a) => { const C = real(); if (C) C[m](a); else kept.push([m, a]); };
  const starter = {
    __sentinel: 'nbd-cmd-boot',
    open: () => (real() ? real().open() : open()),
    close: () => { opening = false; if (real()) real().close(); },
    registerAction: keep('registerAction'),
    registerLeadAction: keep('registerLeadAction'),
    registerProvider: keep('registerProvider'),
    noteUse: keep('noteUse'),
    unregisterAction: (id) => {
      if (real()) { real().unregisterAction(id); return; }
      for (let i = kept.length - 1; i >= 0; i--) if (kept[i][0] === 'registerAction' && kept[i][1] && kept[i][1].id === id) kept.splice(i, 1);
    },
  };
  window.NBDCommand = starter;

  // The same two shortcuts command-palette.js answers, with the same exceptions.
  document.addEventListener('keydown', (e) => {
    if (real()) return;
    if (e.key === 'k' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (opening) opening = false; else open();
    } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const t = e.target;
      if (t && (/^(INPUT|TEXTAREA|SELECT)$/i.test(t.tagName || '') || t.isContentEditable)) return;
      e.preventDefault();
      open();
    }
  });

  const settle = () => setTimeout(load, SETTLE_MS);
  if (document.readyState === 'complete') settle(); else window.addEventListener('load', settle, { once: true });
})();
