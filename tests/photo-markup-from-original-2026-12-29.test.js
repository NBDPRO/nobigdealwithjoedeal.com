#!/usr/bin/env node
/**
 * Reopening a marked photo edits the marks, not a picture of them
 * (2026-12-29, plan item 4.2b).
 *
 * Saving over a photo draws the shapes into the picture and keeps the shapes
 * and the clean original on the record. The editor then opened the drawn-in
 * picture and drew the shapes on top again, so moving or deleting one left the
 * old one behind. Opening from the customer page's photo grid was worse: that
 * row has no shapes and no original, so the next save stored the marked
 * picture as the "original" and dropped the saved shapes and scale note.
 *
 * Runs the real photo-editor.js against a small page stub and reads what it
 * loads, draws at, and saves.
 *
 * Run: node tests/photo-markup-from-original-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/photo-editor.js'), 'utf8');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400) : '')); }
}

const FLAT = 'https://x.test/flat.jpg', ORIG = 'https://x.test/orig.jpg', PLAIN = 'https://x.test/plain.jpg';
const SIZES = { [FLAT]: [1200, 900], [ORIG]: [4000, 3000], [PLAIN]: [4000, 3000], 'https://x.test/cropped.jpg': [3000, 1000] };
const SHAPE = { id: 's1', type: 'pen', points: [{ x: 1, y: 1 }, { x: 5, y: 5 }], color: '#f00', lineWidth: 3, opacity: 100 };

function env(records, opts) {
  opts = opts || {};
  const log = { loaded: [], drew: [], saved: [], updated: [], toasts: [], canvases: [] };
  const ctx2d = () => new Proxy({}, { get: (t, k) => (k === 'drawImage' ? (im, x, y, w, h) => log.drew.push([im && im._src, w, h]) : k === 'getImageData' ? () => ({ data: [] }) : k === 'measureText' ? () => ({ width: 1 }) : (k in t ? t[k] : () => {})), set: (t, k, v) => { t[k] = v; return true; } });
  const el = (tag) => {
    const base = { tagName: tag, style: {}, dataset: {}, children: [], innerHTML: '', textContent: '', value: '', width: 0, height: 0, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
    const p = new Proxy(base, { get: (t, k) => {
      if (k in t) return t[k];
      if (k === 'getContext') return ctx2d;
      if (k === 'toBlob') return (cb) => cb({ size: 9 });
      if (k === 'querySelector' || k === 'closest') return () => el('div');
      if (k === 'querySelectorAll') return () => [];
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, width: 800, height: 600 });
      return () => {};
    }, set: (t, k, v) => { t[k] = v; return true; } });
    if (tag === 'canvas') log.canvases.push(base);
    return p;
  };
  class Image { set src(v) { this._src = v; const s = SIZES[v]; if (s && !(opts.broken || []).includes(v)) { this.width = s[0]; this.height = s[1]; this.onload && this.onload(); } else if (this.onerror) this.onerror(); } get src() { return this._src; } }
  const w = {
    console: { log() {}, warn() {}, error() {} }, setTimeout: (fn, ms) => 0, clearTimeout() {}, requestAnimationFrame() {}, Image, URL: { createObjectURL: () => 'b', revokeObjectURL() {} }, navigator: {}, CanvasRenderingContext2D: function () {}, devicePixelRatio: 1, innerWidth: 1200,
    document: { createElement: el, body: Object.assign(el('body'), { appendChild: (c) => { if (c && /nbd-toast/.test(c.className)) log.toasts.push(c.textContent); } }), head: el('head'), addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, readyState: 'complete' },
    addEventListener() {}, removeEventListener() {},
    auth: { currentUser: { uid: 'u1' } }, db: {}, doc: (_d, c, id) => id,
    getDoc: async (id) => { if (opts.offline) throw new Error('client is offline'); const d = records[id]; return { exists: () => !!d, data: () => JSON.parse(JSON.stringify(d)) }; },
    updateDoc: async (id, v) => { log.updated.push([id, v]); },
    PhotoEngine: { enqueueEdit: async (o) => { log.saved.push(JSON.parse(JSON.stringify(o))); return { status: 'saved' }; } },
  };
  w.window = w; vm.createContext(w);
  // Two functions the buttons call, reached without clicking through the page.
  vm.runInContext(SRC.replace('window.NBDPhotoEditor = {', 'window.__t = { S, shapes: () => annotations, setShapes: (a) => { annotations = a; }, saveTagsOnly, flattenAndSaveOver, flattenAndSaveAs, switchPhoto };\n  window.NBDPhotoEditor = {'), w, { filename: 'photo-editor.js' });
  return { w, log, t: w.__t, open: (...a) => w.NBDPhotoEditor.open(...a) };
}
const tick = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const MARKED = { url: FLAT, storagePath: 'photos/u1/L1/photo_p1.jpg', isAnnotated: true, originalUrl: ORIG, originalStoragePath: 'photos/u1/L1/orig.jpg', annotations: [SHAPE], scaleNote: 'chalk circle = 1 square', markupBrightness: 20, markupContrast: -5, damageType: 'hail' };
// What the customer page's photo grid passes: no shapes, no original, no scale note.
const ROW = { id: 'p1', url: FLAT, storagePath: 'photos/u1/L1/photo_p1.jpg', isAnnotated: true, tags: [], damageType: 'hail' };

(async () => {
  console.log('\nreopen a marked photo from the photo grid');
  {
    const e = env({ p1: MARKED });
    await e.open(FLAT, 'p1', 'L1', ROW); await tick();
    ok('the clean original is on the canvas', e.t.S.fromOriginal === true && e.t.S.originalImage._src === ORIG, e.t.S.originalImage && e.t.S.originalImage._src);
    ok('at the size the shapes were drawn at (1200 by 900)', e.t.S.imgW === 1200 && e.t.S.imgH === 900, [e.t.S.imgW, e.t.S.imgH]);
    ok('the saved shape is back and can be edited', e.t.shapes().length === 1 && e.t.shapes()[0].id === 's1');
    ok('with the light and contrast it was saved with', e.t.S.brightness === 20 && e.t.S.contrast === -5);
    e.t.setShapes([]);
    await e.t.flattenAndSaveOver(); await tick();
    const s = e.log.saved[0];
    ok('deleting the shape and saving stores no shapes', !!s && s.mode === 'over' && s.meta.annotations.length === 0, s);
    ok('the marked picture is never stored as the original', !!s && !s.originalUrl && !s.originalStoragePath);
    ok('the scale note survives', !!s && s.meta.scaleNote === 'chalk circle = 1 square');
    ok('the light it was drawn with is kept for next time', !!s && s.meta.markupBrightness === 20 && s.meta.brightness === 0);
  }

  console.log('\nfirst marks on a plain photo');
  {
    const e = env({ p2: { url: PLAIN, storagePath: 'photos/u1/L1/a.jpg' } });
    await e.open(PLAIN, 'p2', 'L1', { id: 'p2', url: PLAIN }); await tick();
    ok('opens the photo itself, capped to the working size', e.t.S.fromOriginal === false && e.t.S.imgW === 1333 && e.t.S.imgH === 1000, [e.t.S.imgW, e.t.S.imgH]);
    e.t.setShapes([SHAPE]);
    await e.t.flattenAndSaveOver(); await tick();
    ok('the first save keeps the clean original', e.log.saved[0].originalUrl === PLAIN && e.log.saved[0].originalStoragePath === 'photos/u1/L1/a.jpg', e.log.saved[0]);
    await e.t.flattenAndSaveOver(); await tick();
    ok('the second save in the same sitting does not replace it', !e.log.saved[1].originalUrl);
  }

  console.log('\na saved copy');
  {
    const e = env({ c1: { url: FLAT, storagePath: 'photos/u1/L1/photo_c1.jpg', isAnnotated: true, originalPhotoId: 'p2', annotations: [SHAPE] }, p2: { url: PLAIN } });
    await e.open(FLAT, 'c1', 'L1'); await tick();
    ok('opens on the photo it was copied from', e.t.S.fromOriginal === true && e.t.S.originalImage._src === PLAIN);
    await e.t.flattenAndSaveOver(); await tick();
    ok('saving over the copy never calls the marked picture an original', !e.log.saved[0].originalUrl);
  }

  console.log('\nwhen the original cannot be used');
  for (const [why, rec, o] of [
    ['it will not load', MARKED, { broken: [ORIG] }],
    ['it has another shape', Object.assign({}, MARKED, { originalUrl: 'https://x.test/cropped.jpg' }), {}],
    ['the source photo is gone', { url: FLAT, isAnnotated: true, originalPhotoId: 'gone', annotations: [SHAPE] }, {}],
  ]) {
    const e = env({ p1: rec }, o);
    await e.open(FLAT, 'p1', 'L1'); await tick();
    ok(why + ': the marked picture opens as before', e.t.S.fromOriginal === false && e.t.S.originalImage._src === FLAT && e.t.shapes().length === 1);
  }

  console.log('\nno signal');
  {
    const e = env({}, { offline: true });
    await e.open(FLAT, 'p1', 'L1', ROW); await tick();
    ok('a marked photo does not open half read, and says why', /need a signal/.test(e.log.toasts.join()) && !e.t.S.originalImage, e.log.toasts);
    const f = env({}, { offline: true });
    await f.open(PLAIN, 'p2', 'L1', { id: 'p2', url: PLAIN, storagePath: 'photos/u1/L1/a.jpg' }); await tick();
    await f.t.saveTagsOnly(); await tick();
    const m = f.log.saved[0] && f.log.saved[0].meta;
    ok('a plain photo opens; its tags save without blanking what could not be read', !!m && !('annotations' in m) && !('scaleNote' in m), m);
    f.t.setShapes([SHAPE]); await f.t.saveTagsOnly(); await tick();
    ok('new shapes still save', f.log.saved[1].meta.annotations.length === 1);
  }

  console.log('\nswitching photos');
  {
    const e = env({ p2: { url: PLAIN, storagePath: 'photos/u1/L1/a.jpg' } });
    await e.open(PLAIN, 'p2', 'L1', null, [{ id: 'p2', url: PLAIN }, Object.assign({ id: 'p1' }, MARKED)]); await tick();
    await e.t.switchPhoto(1); await tick();
    ok('the next photo opens on its own clean original', e.t.S.originalImage._src === ORIG && e.t.shapes().length === 1);
    await e.t.flattenAndSaveOver(); await tick();
    ok('and is not given the first photo\'s original', e.log.saved[0].photoId === 'p1' && !e.log.saved[0].originalUrl, e.log.saved[0]);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
