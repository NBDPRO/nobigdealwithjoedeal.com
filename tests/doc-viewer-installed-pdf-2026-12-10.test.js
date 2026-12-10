/**
 * tests/doc-viewer-installed-pdf-2026-12-10.test.js — the document viewer's
 * PDF buttons, by platform.
 *
 * The owner tapped "Download PDF" on an estimate in the iPhone Home Screen app
 * and landed on a page with no buttons and no way back (2026-12). That app has
 * one window: a file download, or a PDF opened "in a new tab", replaces it.
 * So in the installed iPhone / iPad app the viewer's footer shows
 *   Share PDF     the PDF goes to the phone's share sheet (Save to Files, Print, Mail ...)
 *   Preview PDF   the real PDF pages are drawn inside the app, with Back and Share PDF
 * in place of "Print" and "Download PDF". Every other platform keeps the two
 * buttons, the download and the messages it has today.
 *
 * Also here: the wait for the signature pad's answer. Its 3 second limit could
 * never fire, so Save / Print / Download PDF did nothing at all, with no
 * message, when the pad did not answer. The wait now ends on every platform.
 *
 * Behaviour test. The real nbd-doc-viewer.js, script-loader.js, file-handoff.js
 * and nbd-doc-viewer-export.js run in a fake window that records what they ASK
 * the browser to do (share, download-link clicks, windows, navigations, script
 * tags). Nothing here reads their text. The PDF engine and the page drawer
 * (pdf.js) are stand-ins. It cannot show what an iPhone then does with a share
 * request: that needs a real phone.
 *
 * Zero deps. Run: node tests/doc-viewer-installed-pdf-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('DOCUMENT VIEWER — Share PDF and Preview PDF in the installed iPhone app, Download PDF everywhere else');
const { ok, section } = T;

const VIEWER = 'docs/pro/js/nbd-doc-viewer.js';
const LOADER = 'docs/pro/js/script-loader.js';
const HANDOFF = 'docs/pro/js/file-handoff.js';
const ORIGIN = 'https://app.test';
const SERVER_PDF = 'https://files.test/estimates/smith-estimate.pdf';   // a made-up address
const TAP_LASTS_MS = 5000;                                              // how long a browser lets a tap open the share sheet

const PLAIN = '<!doctype html><html><head><style>p{margin:0}</style></head><body><p>Estimate for Smith</p></body></html>';
const TO_SIGN = '<!doctype html><html><body><p>Contract</p><div data-nbd-sig="homeowner"></div></body></html>';
const SIGNED = '<!doctype html><html><body><p>Contract</p><img alt="Signed by the homeowner"></body></html>';
const BUILT = '%PDF-1.3 built on this device';
const FROM_SERVER = '%PDF-1.7 from the server';

const PLATFORMS = {
  iphoneApp: { standalone: true, touch: 5, ios: true },
  ipadApp: { standalone: true, touch: 5, ios: true },
  iphoneTab: { standalone: false, touch: 5, ios: undefined },
  androidApp: { standalone: undefined, touch: 5, ios: false },
  desktopApp: { standalone: undefined, touch: 0, ios: false },
  macDockApp: { standalone: true, touch: 0, ios: false },
  desktopTab: { standalone: undefined, touch: 0, ios: undefined },
};

const refusal = (name) => new DOMException('refused', name);
const textOf = async (blob) => Buffer.from(await blob.arrayBuffer()).toString('latin1');
/** Let promise chains and file reads settle (real turns of the event loop; the clock the code sees is fake). */
const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const serverSays = (body) => () => Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob([body], { type: 'application/pdf' })) });

/**
 * A fake window with the real viewer and script loader loaded; the lazy files arrive as script tags, like a browser.
 *   o.platform   a PLATFORMS key (default iphoneApp). `ios` is window._iosApp, as standalone-compat.js sets it.
 *   o.startup    'failed' = the start-up tag for file-handoff.js is on the page but the file never ran
 *   o.flagLate   true = window._iosApp is not set at start-up (the test sets it later)
 *   o.script     (path, nth) => 'fail' to make that script tag fail to load
 *   o.build      { ms, fails, never }: how the stand-in PDF engine behaves
 *   o.fetch      (url) => Response-like (default: every fetch is refused)
 *   o.shares     what each navigator.share call does, in order: 'ok' or an error name (default 'ok')
 *   o.canShare   false = this phone cannot share files
 *   o.pdfjs      'fails' | 'slow' | 'real' (default: a stand-in that draws); o.pages, o.badPages, o.dpr
 */
function world(o) {
  o = o || {};
  const p = PLATFORMS[o.platform || 'iphoneApp'];
  const dom = K.makeDom();
  const doc = dom.document;
  doc.baseURI = ORIGIN + '/pro/dashboard';
  const clock = K.fakeClock(Date.UTC(2026, 11, 10, 15, 0, 0));
  const log = {
    shares: [], refusedShares: 0, windows: [], navigations: [], linkClicks: [], scripts: [], builds: [], toasts: [],
    posted: [], fetched: [], pdfjsLoads: 0, opened: [], destroyed: 0, drawn: [], observers: [], errors: [],
  };
  const listeners = {};
  let win = null;

  // ── elements a browser gives special powers ──────────────────────────────
  class Anchor extends dom.El {
    constructor() { super('a'); }
    click() { log.linkClicks.push(this); }                               // a download or a navigation would start here
    dispatchEvent(ev) { log.linkClicks.push({ el: this, ev }); return true; }
    get href() { return this.getAttribute('href') || ''; }
    set href(v) { this.setAttribute('href', v); }
    get download() { return this.getAttribute('download') || ''; }
    set download(v) { this.setAttribute('download', v); }
  }
  class Script extends dom.El {
    constructor() { super('script'); }
    get src() { return this.getAttribute('src') || ''; }
    set src(v) { this.setAttribute('src', v); }
  }
  class Frame extends dom.El {
    constructor() { super('iframe'); this.contentWindow = { postMessage: (m) => { log.posted.push(m); } }; }
  }
  class Canvas extends dom.El {
    constructor() { super('canvas'); this.width = 300; this.height = 150; }
    getContext(kind) { return { kind, canvas: this }; }
  }
  const SPECIAL = { a: Anchor, script: Script, iframe: Frame, canvas: Canvas };
  const makeEl = doc.createElement;
  doc.createElement = (t) => { const C = SPECIAL[String(t).toLowerCase()]; return C ? new C() : makeEl(t); };

  // ── script tags are "fetched" and run, a moment later, like a browser ────
  const headAppend = doc.head.appendChild.bind(doc.head);
  function serve(tag) {
    const path = new URL(tag.src, doc.baseURI).pathname;
    log.scripts.push(path);
    const nth = log.scripts.filter((x) => x === path).length;
    Promise.resolve().then(() => {
      const fails = o.script && o.script(path, nth) === 'fail';
      if (/^\/assets\/vendor\/jspdf\//.test(path)) { if (!fails) win.jspdf = {}; }
      else if (/^\/assets\/vendor\/html2pdf\//.test(path)) { if (!fails) win.html2pdf = html2pdf; }
      else if (fails || !K.exists('docs' + path)) { if (tag.onerror) tag.onerror(); return; }
      else {
        vm.runInContext(K.read('docs' + path), win, { filename: 'docs' + path });
        if (/nbd-doc-viewer-export\.js$/.test(path) && win.NBDDocViewerExport && o.pdfjs !== 'real') win.NBDDocViewerExport.pdfjs = pdfjs;
      }
      if (fails) { if (tag.onerror) tag.onerror(); } else if (tag.onload) tag.onload();
    });
  }
  doc.head.appendChild = (c) => { headAppend(c); if (c.tagName === 'SCRIPT' && c.src) serve(c); return c; };

  // ── the PDF engine (html2pdf) stand-in: same calls, same cover element, same hidden download link ──
  const build = o.build || {};
  function html2pdf() {
    const prop = {};
    const run = (kind) => new Promise((resolve, reject) => {
      const made = { kind, html: prop.src && prop.src.html, opt: prop.opt };
      log.builds.push(made);
      const cover = doc.createElement('div');
      cover.className = 'html2pdf__overlay';
      doc.body.appendChild(cover);
      prop.overlay = made.cover = cover;
      const finish = () => {
        if (build.fails) { reject(new Error('canvas too large')); return; }   // the real engine leaves its cover behind
        cover.remove();
        if (kind !== 'save') { resolve(new Blob([BUILT], { type: 'application/pdf' })); return; }
        const a = doc.createElement('a');
        a.href = 'blob:' + ORIGIN + '/built';
        a.download = prop.opt.filename;
        a.click();
        resolve();
      };
      if (build.never) return;
      if (build.ms) clock.setTimeout(finish, build.ms); else finish();
    });
    const worker = {
      prop,
      set(opt) { prop.opt = opt; return worker; },
      from(src) { prop.src = src; return worker; },
      save() { return run('save'); },
      outputPdf(type) { return run('outputPdf:' + type); },
    };
    return worker;
  }
  class Parser {
    parseFromString(html) {
      const body = { html, firstChild: null, querySelectorAll: () => [], insertBefore() {}, cloneNode() { return { html }; } };
      return { head: { querySelectorAll: () => [] }, body };
    }
  }

  // ── the page drawer (pdf.js) stand-in ────────────────────────────────────
  let letPdfjsArrive = null;
  const lib = {
    GlobalWorkerOptions: {},
    getDocument(src) {
      log.opened.push(src);
      const pdfDoc = {
        numPages: o.pages || 3,
        getPage: (n) => Promise.resolve({
          getViewport: (v) => ({ width: 612 * v.scale, height: 792 * v.scale }),
          render(r) {
            log.drawn.push({ n, canvas: r.canvasContext.canvas, width: r.viewport.width });
            return { promise: (o.badPages || []).indexOf(n) !== -1 ? Promise.reject(new Error('page failed')) : Promise.resolve() };
          },
          cleanup() {},
        }),
      };
      return { promise: Promise.resolve(pdfDoc), destroy() { log.destroyed++; return Promise.resolve(); } };
    },
  };
  const pdfjs = () => {
    log.pdfjsLoads++;
    if (o.pdfjs === 'fails') return Promise.reject(new Error('the module did not load'));
    if (o.pdfjs === 'slow') return new Promise((r) => { letPdfjsArrive = () => r(lib); });
    return Promise.resolve(lib);
  };
  class Watcher {
    constructor(cb) { this.cb = cb; this.watched = []; this.off = false; log.observers.push(this); }
    observe(el) { this.watched.push(el); }
    unobserve(el) { this.watched = this.watched.filter((x) => x !== el); }
    disconnect() { this.off = true; this.watched = []; }
  }

  // ── the browser: taps, the share sheet, windows, navigation ──────────────
  let tapAt = -Infinity;
  const tapIsLive = () => clock.now() - tapAt < TAP_LASTS_MS;
  const sharePlan = (o.shares || []).slice();
  const navigator = { standalone: p.standalone, maxTouchPoints: p.touch, userActivation: { get isActive() { return tapIsLive(); } } };
  navigator.share = (data) => {
    if (!tapIsLive()) { log.refusedShares++; return Promise.reject(refusal('NotAllowedError')); }   // no tap, no share sheet
    tapAt = -Infinity;                                                                              // one tap opens one sheet
    log.shares.push(data);
    const what = sharePlan.length ? sharePlan.shift() : 'ok';
    return what === 'ok' ? Promise.resolve() : Promise.reject(refusal(what));
  };
  navigator.canShare = (data) => o.canShare !== false && !!(data && data.files && data.files.length);
  const location = { origin: ORIGIN };
  Object.defineProperty(location, 'href', { get: () => doc.baseURI, set: (v) => { log.navigations.push(String(v)); } });
  location.assign = location.replace = (v) => { log.navigations.push(String(v)); };
  let n = 0;
  class FakeURL extends URL {
    static createObjectURL() { return 'blob:' + ORIGIN + '/' + (++n); }
    static revokeObjectURL() {}
  }

  const globals = {
    console: { log() {}, warn() {}, group() {}, groupEnd() {}, error: (...a) => { log.errors.push(a.map(String).join(' ')); } },
    document: doc, navigator, location, HTMLAnchorElement: Anchor, URL: FakeURL, Blob, File, atob, DOMException,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    matchMedia: () => ({ matches: false }),
    open: (...a) => { log.windows.push(a); return null; },
    fetch: (url) => { log.fetched.push(String(url)); return o.fetch ? o.fetch(url) : Promise.reject(new TypeError('Failed to fetch')); },
    addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
    showToast: (msg, kind) => { log.toasts.push({ msg: String(msg), kind }); },
    nbdConfirm: () => Promise.resolve(true),
    DOMParser: Parser, IntersectionObserver: Watcher, devicePixelRatio: o.dpr || 3,
  };
  if (p.ios !== undefined && !o.flagLate) globals._iosApp = p.ios;
  win = K.loadInVm([LOADER, VIEWER], globals);
  // The installed iPhone app puts file-handoff.js on the page as a tag at start-up (standalone-compat.js).
  if (p.ios) {
    const tag = doc.createElement('script');
    tag.src = '/pro/js/file-handoff.js?v=1';
    headAppend(tag);
    if (o.startup !== 'failed') vm.runInContext(K.read(HANDOFF), win, { filename: HANDOFF });
  }

  const overlay = () => doc.getElementById('nbd-doc-viewer-overlay');
  const pillEl = () => doc.getElementById('nbdv-status');
  const w = {
    win, doc, dom, clock, log,
    openDoc: (extra) => win.NBDDocViewer.open(Object.assign({ html: PLAIN, title: 'Smith Estimate', filename: 'Smith-Estimate.pdf' }, extra || {})),
    viewerOpen: () => !!overlay() && overlay().classList.contains('open'),
    /** The footer as the person sees it: the labels of the buttons that are not hidden. */
    footer: () => (overlay() ? overlay().querySelectorAll('.nbdv-action-btn').filter((b) => b.style.display !== 'none').map((b) => b.textContent) : []),
    /** A viewer footer button, by the words on it. */
    btn: (words) => (overlay() ? overlay().querySelectorAll('.nbdv-action-btn').filter((b) => b.textContent.indexOf(words) !== -1)[0] : null) || null,
    /** Any button on the page with exactly this label (the card and the preview sheet). */
    button: (label) => doc.querySelectorAll('button').filter((b) => b.textContent === label)[0] || null,
    /** The viewer's status pill: its words, and whether it is on screen (either of the two classes that display it). */
    pill: () => { const e = pillEl(); return { text: e ? e.textContent : '', on: !!e && (e.classList.contains('show') || e.classList.contains('nbdv-hold')) }; },
    dialogs: () => doc.querySelectorAll('[role="dialog"]'),
    sheet: () => doc.querySelector('.nbd-fh-sheet'),
    pagesArea: () => doc.querySelector('.nbd-fh-pages'),
    /** The line above the pages ("Page 2 of 5"). */
    pageLine: () => { const e = doc.querySelector('.nbd-fh-pages [role="status"]'); return e ? e.textContent : ''; },
    pageBoxes: () => (doc.querySelector('.nbd-fh-pages') ? doc.querySelector('.nbd-fh-pages').querySelectorAll('[role="img"]') : []),
    covers: () => doc.querySelectorAll('.html2pdf__overlay'),
    tap(el) { tapAt = clock.now(); return K.fire(dom, el, 'click'); },
    key: (k) => K.fire(dom, doc.body, 'keydown', { key: k }),
    /** The signature pad inside the frame answers. */
    padAnswers: (data) => (listeners.message || []).slice().forEach((fn) => fn({ data })),
    /** A page box scrolls near the screen (true) or away from it (false). */
    scroll: (box, near) => log.observers.filter((io) => !io.off && io.watched.indexOf(box) !== -1).forEach((io) => io.cb([{ target: box, isIntersecting: near }], io)),
    pdfjsArrives: () => { if (letPdfjsArrive) letPdfjsArrive(); },
    /** Time passes, a quarter second at a time, with everything waiting on it allowed to run. */
    async pass(ms) { await settle(); for (let t = 0; t < ms; t += 250) { clock.tick(250); await settle(); } },
    /** Nothing that could replace the app window, or start a download, was asked for. */
    stayedPut: () => log.linkClicks.length === 0 && log.windows.length === 0 && log.navigations.length === 0,
    sharedFile: (i) => { const s = log.shares[i || 0]; return (s && s.files && s.files[0]) || null; },
    asked: (name) => log.scripts.filter((path) => path.indexOf(name) !== -1).length,
  };
  return w;
}

// A promise that never settles would end the run early and silently; make that a failure. Same for a stray rejection.
let finished = false;
const stray = [];
process.on('unhandledRejection', (e) => { stray.push(e); });
process.on('exit', () => { if (!finished) { console.log('FAILED: the suite stopped before its end (a promise never settled)'); process.exitCode = 1; } });

/** One block of checks. If it throws, that is one failure and the run goes on. */
let scenes = 0;
async function scene(fn) {
  scenes++;
  try { await fn(); } catch (e) { ok('block ' + scenes + ' ran to its end', false, (e && e.stack) || e); }
}

const DESKTOP_FOOTER = ['Save to Customer', 'Email', 'Print', 'Download PDF'];
const IPHONE_FOOTER = ['Save to Customer', 'Email', 'Share PDF', 'Preview PDF'];
const sameFooter = (labels, want) => labels.length === want.length && want.every((words, i) => labels[i].indexOf(words) !== -1);
const saysDownload = (w) => w.log.toasts.some((t) => /download/i.test(t.msg)) || /download/i.test(w.pill().text);

(async () => {
  // ════════════════════════════════════════════════════════════════════════
  section('The wait for the signature pad ends, on every platform');
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(2750);
    ok('Save asks the pad in the frame for the signatures', w.log.posted.some((m) => m && m.__nbd_sig === 'finalize'), JSON.stringify(w.log.posted));
    ok('nothing is saved while the pad still has time to answer', saved.length === 0);
    await w.pass(500);
    ok('Save: after 3 seconds with no answer the save goes ahead', saved.length === 1 && saved[0] === TO_SIGN, saved.length);
    ok('...and the status ends on a result', w.pill().text === '✓ Saved', w.pill().text);
    await w.pass(3000);
    ok('...once (the limit does not fire a second save)', saved.length === 1, saved.length);
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Print'));
    await w.pass(3250);
    ok('Print: after 3 seconds with no answer the print request is sent to the frame', w.log.posted.some((m) => m && m.__nbdv === 'print'), JSON.stringify(w.log.posted));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 2250);
    ok('Download PDF: after 3 seconds with no answer the PDF is made and downloaded', w.log.builds.length === 1 && w.log.builds[0].kind === 'save' && w.log.linkClicks.length === 1,
      JSON.stringify({ builds: w.log.builds.length, clicks: w.log.linkClicks.length, pill: w.pill().text }));
    ok('...and the status says so', w.pill().text === '✓ PDF downloaded', w.pill().text);
  });
  await scene(async () => {
    // Two buttons while the pad is silent: the second used to take the first one's place in line, and both hung.
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(1000);
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 2250);
    ok('two buttons tapped while the pad is silent both end', saved.length === 1 && w.log.builds.length === 1, JSON.stringify({ saved: saved.length, builds: w.log.builds.length }));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    const kept = [];
    w.openDoc({ html: TO_SIGN, onPersistFinalized: (html, signers) => { kept.push({ html, signers }); } });
    w.tap(w.btn('Download PDF'));
    await w.pass(1000);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2250);
    ok('an answer in time is used: the PDF is made from the signed document', w.log.builds.length === 1 && w.log.builds[0].html === SIGNED, w.log.builds[0] && w.log.builds[0].html);
    ok('...and the signed copy is handed to the record keeper once', kept.length === 1 && kept[0].html === SIGNED && kept[0].signers[0] === 'homeowner', JSON.stringify(kept));
    await w.pass(4000);
    ok('...and the 3 second limit does nothing afterwards', w.log.builds.length === 1 && kept.length === 1);
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    const kept = [];
    w.openDoc({ html: TO_SIGN, onPersistFinalized: (html) => { kept.push(html); } });
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 2250);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(500);
    ok('an answer that comes after the limit is ignored', kept.length === 0 && w.log.builds.length === 1 && w.log.builds[0].html === TO_SIGN, JSON.stringify({ kept: kept.length, builds: w.log.builds.length }));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Download PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: false, missing: ['homeowner', 'rep'] });
    await w.pass(2500);
    ok('a required signature that is missing: a message names it, and no PDF is made', w.pill().text === 'Sign required: homeowner, rep'
      && w.log.toasts.some((t) => t.msg === 'Required signatures missing: homeowner, rep' && t.kind === 'error') && w.log.builds.length === 0, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  ok('nothing was left unhandled along the way', stray.length === 0, stray.map((e) => (e && e.stack) || String(e)).join('\n'));
  finished = true;
  T.done();
})();
