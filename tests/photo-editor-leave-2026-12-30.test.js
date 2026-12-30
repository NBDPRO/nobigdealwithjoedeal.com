#!/usr/bin/env node
/**
 * Leaving the photo editor (Joe, 2026-12-30): "it asks are you sure you want to
 * leave. I click okay, and then it doesn't let me leave, it just closes it and
 * I'm stuck there."
 *
 * The editor reads the photo's record and loads the picture before anything
 * shows, so a second tap on the tile started a second open, and both built an
 * editor. Back closed the top one. The one underneath looked the same, and its
 * Back asked again and closed nothing, because the editor had already let go of
 * it. Only a reload got out.
 *
 * Runs the real photo-editor.js on a small page stub that keeps what is on the
 * page, presses the editor's own Back button, and plays the phone's or
 * browser's Back through a small history.
 *
 * Run: node tests/photo-editor-leave-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/photo-editor.js'), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : '')); }
}
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
const A = 'https://x.test/a.jpg', B = 'https://x.test/b.jpg';

function env() {
  const page = [], docOn = {}, winOn = {}, asked = [], saved = [], held = {}, slow = {};
  const add = (on) => (t, fn) => { (on[t] = on[t] || new Set()).add(fn); };
  const off = (on) => (t, fn) => { if (on[t]) on[t].delete(fn); };
  const fire = (on, t, e) => Array.from(on[t] || []).forEach((fn) => fn(e));
  const ctx2d = () => new Proxy({}, { get: (t, k) => (k === 'getImageData' ? () => ({ data: [] }) : k === 'measureText' ? () => ({ width: 1 }) : (k in t ? t[k] : () => {})), set: (t, k, v) => { t[k] = v; return true; } });
  const el = (tag) => {
    const base = { tagName: String(tag).toUpperCase(), style: {}, dataset: {}, innerHTML: '', textContent: '', value: '', width: 0, height: 0, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, on: {}, buttons: null };
    const p = new Proxy(base, { get: (t, k) => {
      if (k in t) return t[k];
      if (k === 'getContext') return ctx2d;
      if (k === 'toBlob') return (cb) => cb({ size: 9 });
      if (k === 'remove') return () => { const i = page.indexOf(p); if (i >= 0) page.splice(i, 1); };
      if (k === 'addEventListener') return add(t.on);
      if (k === 'querySelector' || k === 'closest') return () => el('div');
      if (k === 'querySelectorAll') return (sel) => {
        if (sel !== '[data-act]') return [];
        if (!t.buttons) t.buttons = (t.innerHTML.match(/data-act="[^"]+"/g) || []).map((m) => { const b = el('button'); b.dataset.act = m.slice(10, -1); return b; });
        return t.buttons;
      };
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 800, height: 600 });
      return () => {};
    }, set: (t, k, v) => { t[k] = v; return true; } });
    return p;
  };
  class Image { set src(v) { this._src = v; this.width = 1200; this.height = 900; const go = () => this.onload && this.onload(); if (slow[v]) (held[v] = held[v] || []).push(go); else go(); } get src() { return this._src; } }
  // The browser's history: one entry for the customer page, and one before it.
  const hist = { entries: [{ page: 'pipeline' }, { page: 'customer', state: null }], at: 1, left: false };
  const back = () => setImmediate(() => {
    if (hist.entries[hist.at - 1].page !== 'customer') { hist.left = true; return; }
    hist.at--; fire(winOn, 'popstate', { state: hist.entries[hist.at].state });
  });
  let answer = null;
  const w = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: () => 0, clearTimeout() {}, requestAnimationFrame() {}, Image, URL: { createObjectURL: () => 'b', revokeObjectURL() {} }, navigator: {}, CanvasRenderingContext2D: function () {}, devicePixelRatio: 1, innerWidth: 1200,
    history: { get state() { return hist.entries[hist.at].state; }, pushState: (s) => { hist.entries.length = hist.at + 1; hist.entries.push({ page: 'customer', state: s }); hist.at++; }, back },
    document: { createElement: el, body: Object.assign(el('body'), { appendChild: (c) => { if (/nbd-editor-overlay/.test(c.className)) page.push(c); } }), head: el('head'), addEventListener: add(docOn), removeEventListener: off(docOn), getElementById: (id) => (!answer ? null : id === 'nbd-dialog' ? {} : id === 'nbd-dialog-cancel' ? { click: () => answer(false) } : null), querySelector: () => null, readyState: 'complete' },
    addEventListener: add(winOn), removeEventListener: off(winOn),
    nbdConfirm: (m) => { asked.push(m); return new Promise((r) => { answer = (v) => { answer = null; r(v); }; }); },
    auth: { currentUser: { uid: 'u1' } }, db: {}, doc: (_d, _c, id) => id,
    getDoc: async (id) => { await new Promise((r) => setImmediate(r)); return { exists: () => true, data: () => ({ url: id === 'pb' ? B : A, notes: 'notes of ' + id }) }; },
    updateDoc: async () => {},
    engine: { enqueueEdit: async (o) => { saved.push(o); return { status: 'saved' }; } },
  };
  w.PhotoEngine = w.engine;
  w.window = w; vm.createContext(w);
  vm.runInContext(SRC.replace('window.NBDPhotoEditor = {', 'window.__t = { S, draw: pushUndo, switchPhoto };\n  window.NBDPhotoEditor = {'), w, { filename: 'photo-editor.js' });
  return {
    w, page, asked, saved, hist, slow, held, t: w.__t,
    open: (u, id, all) => w.NBDPhotoEditor.open(u, id, 'L1', null, all),
    press: async (act) => { page[page.length - 1].querySelectorAll('[data-act]').find((b) => b.dataset.act === act).on.click.forEach((fn) => fn({})); await tick(); },
    say: async (v) => { if (answer) answer(v); await tick(); },
    back: async () => { back(); await tick(); },
    key: async (key) => { let stopped = false; fire(docOn, 'keydown', { key, target: { tagName: 'DIV' }, preventDefault() { stopped = true; } }); await tick(); return stopped; },
    warns: () => { const e = { preventDefault() { this.hit = true; } }; fire(winOn, 'beforeunload', e); return !!e.hit; },
  };
}

(async () => {
  console.log('\ntwo quick taps on a photo');
  {
    const e = env();
    e.open(A, 'pa'); e.open(A, 'pa'); await tick();
    ok('open one editor, not two', e.page.length === 1, e.page.length);
    e.t.draw();
    await e.press('back');
    ok('unsaved marks still get the question', e.asked.length === 1);
    await e.say(true);
    ok('OK leaves the editor', e.page.length === 0, e.page.length);
    ok('and nothing warns on the customer page after that', e.warns() === false);
  }

  console.log('\nthe question');
  {
    const e = env();
    e.open(A, 'pa'); await tick();
    await e.press('back');
    ok('nothing changed: Back leaves without asking', e.page.length === 0 && e.asked.length === 0);
    e.open(A, 'pa'); await tick(); e.t.draw();
    await e.press('back'); await e.say(false);
    ok('Cancel stays, marks still unsaved', e.page.length === 1 && e.t.S.hasUnsaved === true);
    await e.press('save-over');
    await e.press('back');
    ok('after Save, Back leaves without asking', e.page.length === 0 && e.asked.length === 1, e.asked.length);
  }
  {
    const e = env();
    e.open(A, 'pa'); await tick(); e.t.draw();
    await e.key('Escape');
    ok('Escape asks', e.asked.length === 1);
    await e.key('Escape');
    ok('Escape while the question is up does not ask a second time', e.asked.length === 1, e.asked.length);
    const tool = e.t.S.tool; await e.key('r');
    ok('keys pressed at the question do not reach the tools behind it', e.t.S.tool === tool, e.t.S.tool);
    await e.say(true);
    ok('OK leaves', e.page.length === 0);
  }

  console.log('\ntwo different photos, the first one slow');
  {
    const e = env(); e.slow[A] = true;
    e.open(A, 'pa'); await tick();
    e.open(B, 'pb'); await tick();
    ok('the second photo opens', e.page.length === 1 && e.t.S.originalImage._src === B);
    (e.held[A] || []).forEach((go) => go()); await tick();
    ok('the first one arriving late does not open, or put its picture on the second', e.page.length === 1 && e.t.S.originalImage._src === B && e.t.S.photoId === 'pb', [e.page.length, e.t.S.originalImage._src]);
    ok('nor its notes', e.t.S.notes === 'notes of pb', e.t.S.notes);
    await e.press('back');
    ok('Back leaves', e.page.length === 0);
  }
  {
    const e = env(); e.slow[A] = true;
    e.open(A, 'pa'); await tick();
    e.w.NBDPhotoEditor.close();
    (e.held[A] || []).forEach((go) => go()); await tick();
    ok('closed before it finished loading: it does not pop up later', e.page.length === 0);
    ok('and no warning is left behind', !e.warns());
  }
  {
    const e = env(); const all = [{ id: 'p0', url: 'https://x.test/0.jpg' }, { id: 'pa', url: A }, { id: 'pb', url: B }];
    e.open(all[0].url, 'p0', all); await tick();
    e.slow[A] = true;
    e.t.switchPhoto(1); await tick(); e.t.switchPhoto(2); await tick();
    (e.held[A] || []).forEach((go) => go()); await tick();
    ok('photo strip: a slow photo tapped first does not replace the one tapped last', e.t.S.originalImage._src === B && e.t.S.photoId === 'pb', e.t.S.originalImage._src);
  }

  console.log('\nSave, then leave before the saving code has loaded');
  {
    const e = env(); let arrive;
    delete e.w.PhotoEngine;
    e.w.ScriptLoader = { loadBundle: () => new Promise((r) => { arrive = () => { e.w.PhotoEngine = e.w.engine; r(); }; }) };
    e.open(A, 'pa'); await tick(); e.t.draw();
    await e.press('save-over'); await e.press('back'); await e.say(true);
    e.open(B, 'pb'); await tick(); arrive(); await tick();
    ok('the save goes to the photo it was made on, not the one opened next', e.saved.length === 1 && e.saved[0].photoId === 'pa', e.saved.map((s) => s.photoId));
  }

  console.log('\nthe phone\'s or browser\'s Back');
  {
    const e = env();
    e.open(A, 'pa'); await tick();
    await e.back();
    ok('closes the editor and stays on the customer', e.page.length === 0 && !e.hist.left && e.hist.at === 1, e.hist);
    await e.back();
    ok('the next Back leaves the customer, as before', e.hist.left === true);
  }
  {
    const e = env();
    e.open(A, 'pa'); await tick(); e.t.draw();
    await e.back();
    ok('unsaved marks: it asks', e.asked.length === 1 && e.page.length === 1);
    await e.say(false);
    ok('Cancel stays in the editor', e.page.length === 1);
    await e.back();
    ok('and Back asks again', e.asked.length === 2 && !e.hist.left);
    await e.say(true);
    ok('OK leaves the editor, still on the customer', e.page.length === 0 && !e.hist.left && e.hist.at === 1, e.hist);
  }
  {
    const e = env();
    e.open(A, 'pa'); await tick(); e.t.draw();
    await e.press('back'); await e.back();
    ok('phone Back at the question answers Cancel: still in the editor, nothing lost', e.page.length === 1 && e.asked.length === 1 && e.t.S.hasUnsaved === true && !e.hist.left);
    await e.press('back'); await e.say(true);
    ok('and OK still leaves', e.page.length === 0 && e.hist.at === 1, e.hist);
  }
  {
    const e = env();
    e.open(A, 'pa'); await tick();
    await e.press('back');
    ok('the editor\'s own Back leaves no extra step behind', e.hist.at === 1, e.hist.at);
    e.open(A, 'pa'); await tick(); await e.press('back');
    await e.back();
    ok('so one press of the phone\'s Back leaves the customer', e.hist.left === true);
  }
  {
    const e = env();
    e.open(A, 'pa'); await tick();
    e.w.NBDPhotoEditor.close(); e.open(B, 'pb'); await tick();
    ok('closed and opened again at once: the new editor stays', e.page.length === 1 && e.t.S.photoId === 'pb');
    await e.back();
    ok('and Back still closes it first', e.page.length === 0 && !e.hist.left);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
