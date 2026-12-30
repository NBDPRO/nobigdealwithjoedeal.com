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
 * message, when the pad did not answer. The wait now ends on every platform,
 * and when it ends with no answer the action STOPS and says so: a contract is
 * never saved, printed, downloaded or shared unsigned because the pad was slow.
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
const NO_PAD = 'The signature box did not answer. Wait a moment and try again.';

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
 *   o.script     (path, nth) => 'fail' to make that script tag fail to load, 'hang' to make it never answer
 *   o.parser     'throws' = the browser's HTML parser throws (something nobody planned for);
 *                'unsafe' = the parsed document holds a script, a frame, and elements with on* and srcdoc attributes
 *   o.build      { ms, fails, never, pages }: how the stand-in PDF engine behaves (pages: how long the document
 *                lays out, default 2 Letter pages)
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
    posted: [], fetched: [], pdfjsLoads: 0, opened: [], destroyed: 0, drawn: [], observers: [], errors: [], laidOut: 0,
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
  doc.importNode = (n, deep) => n.cloneNode(deep);
  doc.createElement = (t) => { const C = SPECIAL[String(t).toLowerCase()]; return C ? new C() : makeEl(t); };

  // ── script tags are "fetched" and run, a moment later, like a browser ────
  const headAppend = doc.head.appendChild.bind(doc.head);
  function serve(tag) {
    const path = new URL(tag.src, doc.baseURI).pathname;
    log.scripts.push(path);
    const nth = log.scripts.filter((x) => x === path).length;
    Promise.resolve().then(() => {
      const plan = o.script ? o.script(path, nth) : '';
      if (plan === 'hang') return;                                         // the request never answers
      const fails = plan === 'fail';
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
  // The jsPDF document the engine leaves behind: a Letter page in mm. What is written on it is kept in made.words.
  const pdfPages = (made, total, throws) => {
    let at = total;
    made.words = [];
    return {
      internal: { pageSize: { getWidth: () => 215.9, getHeight: () => 279.4 } },
      getNumberOfPages() { if (throws) throw new Error('no page list'); return total; },
      setPage(n) { at = n; }, setFont() {}, setFontSize() {}, setTextColor() {},
      text(words, x, y, how) { made.words.push({ page: at, words, x, y, align: how && how.align }); },
    };
  };
  function html2pdf() {
    const prop = {};
    let made = null;
    // toPdf() draws the document (the cover, the wait, a failure); save() / outputPdf() then only hand it over, and
    // draw it themselves when nothing is drawn yet, as the real engine does.
    const draw = () => new Promise((resolve, reject) => {
      made = { kind: null, html: prop.src && prop.src.html, left: prop.src && prop.src.left, opt: prop.opt, container: prop.container || { offsetWidth: 741, offsetHeight: 980 * (build.pages || 2) } };
      log.builds.push(made);
      const cover = doc.createElement('div');
      cover.className = 'html2pdf__overlay';
      doc.body.appendChild(cover);
      prop.overlay = made.cover = cover;
      const finish = () => {
        if (build.fails) { reject(new Error('canvas too large')); return; }   // the real engine leaves its cover behind
        cover.remove();
        prop.pdf = pdfPages(made, build.pages || 2, build.pagesThrow);
        resolve(worker);
      };
      if (build.never) return;
      if (build.ms) clock.setTimeout(finish, build.ms); else finish();
    });
    const run = async (kind) => {
      if (!prop.pdf) await draw();
      made.kind = kind;
      if (kind !== 'save') return new Blob([BUILT], { type: 'application/pdf' });
      const a = doc.createElement('a');
      a.href = 'blob:' + ORIGIN + '/built';
      a.download = prop.opt.filename;
      a.click();
    };
    const worker = {
      prop,
      set(opt) { prop.opt = Object.assign({}, prop.opt, opt); return worker; },
      from(src) { prop.src = src; return worker; },
      // The real engine lays the document out at the width of a Letter page less its margins (741 px); a page is 980 px tall.
      toContainer() { log.laidOut++; prop.container = { offsetWidth: 741, offsetHeight: 980 * (build.pages || 2) }; return Promise.resolve(worker); },
      toPdf() { return prop.pdf ? Promise.resolve(worker) : draw(); },
      save() { return run('save'); },
      outputPdf(type) { return run('outputPdf:' + type); },
    };
    return worker;
  }
  class Parser {
    parseFromString(html) {
      if (o.parser === 'throws') throw new Error('parser blew up');
      // 'unsafe': what a document with live content parses to. The copy handed to the PDF engine lists what is left in it.
      let nodes = o.parser !== 'unsafe' ? [] : [
        ['script', ['src']], ['iframe', ['src']], ['object', ['data']], ['embed', ['src']],
        ['img', ['src', 'onerror', 'ONLOAD']], ['div', ['class', 'onclick', 'srcdoc']], ['a', ['href', 'OnMouseOver']],
      ].map(([tag, names]) => {
        const node = { tag, attributes: names.map((name) => ({ name })), remove() { nodes = nodes.filter((x) => x !== node); } };
        node.removeAttribute = (name) => { node.attributes = node.attributes.filter((a) => a.name !== name); };
        return node;
      });
      const body = {
        html, firstChild: null, insertBefore() {},
        querySelectorAll: (sel) => (sel === '*' ? nodes.slice() : nodes.filter((x) => sel.split(/,\s*/).indexOf(x.tag) !== -1)),
        cloneNode() { return { html, left: nodes.map((x) => x.tag + ':' + x.attributes.map((a) => a.name).join(',')) }; },
      };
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
  section('The wait for the signature pad: it answers in time, or the action stops and says so, on every platform');
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(2750);
    ok('Save asks the pad in the frame for the signatures', w.log.posted.some((m) => m && m.__nbd_sig === 'finalize'), JSON.stringify(w.log.posted));
    ok('nothing is saved while the pad still has time to answer', saved.length === 0 && w.log.toasts.length === 0);
    await w.pass(500);
    ok('Save: after 3 seconds with no answer nothing is saved', saved.length === 0, saved.length);
    ok('...and a message says the signature box did not answer', w.pill().text === NO_PAD && w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD && w.log.toasts[0].kind === 'error',
      w.pill().text + ' ' + JSON.stringify(w.log.toasts));
    await w.pass(3000);
    ok('...and nothing is saved later either', saved.length === 0 && w.log.toasts.length === 1, saved.length);
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Print'));
    await w.pass(3250 + 1500);
    ok('Print: after 3 seconds with no answer nothing is printed (no print request to the frame, no second window)',
      !w.log.posted.some((m) => m && m.__nbdv === 'print') && w.log.windows.length === 0, JSON.stringify({ posted: w.log.posted, windows: w.log.windows.length }));
    ok('...and a message says the signature box did not answer', w.pill().text === NO_PAD && w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD && w.log.toasts[0].kind === 'error',
      w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 2250);
    ok('Download PDF: after 3 seconds with no answer no PDF is made and nothing is downloaded', w.log.builds.length === 0 && w.log.linkClicks.length === 0,
      JSON.stringify({ builds: w.log.builds.length, clicks: w.log.linkClicks.length, pill: w.pill().text }));
    ok('...and a message says the signature box did not answer', w.pill().text === NO_PAD && w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD && w.log.toasts[0].kind === 'error',
      w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    // Two buttons while the pad is silent: the second used to take the first one's place in line, and both hung.
    // Each one ends with the message, and neither saves or makes anything.
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(1000);
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 2250);
    ok('two buttons tapped while the pad is silent: both end with the message, and nothing is saved or made',
      saved.length === 0 && w.log.builds.length === 0 && w.log.toasts.length === 2 && w.log.toasts.every((t) => t.msg === NO_PAD && t.kind === 'error'),
      JSON.stringify({ saved: saved.length, builds: w.log.builds.length, toasts: w.log.toasts }));
  });
  await scene(async () => {
    // Save, then Download PDF 1.5 seconds later: the second one takes the pad's place in line, and the pad answers at
    // 3.2 seconds, after the first one's 3 second limit has run out. That limit must not free the second one's place:
    // the answer is the second one's, so it makes the signed PDF. (The first one still stops with its message.)
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(1500);
    w.tap(w.btn('Download PDF'));
    await w.pass(1700);                                                   // 3.2 seconds after the first tap
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('Save then Download PDF, the pad answers at 3.2 s: the second one makes the signed PDF and downloads it',
      w.log.builds.length === 1 && w.log.builds[0].html === SIGNED && w.log.linkClicks.length === 1 && w.log.toasts.some((t) => t.msg === '✓ PDF saved to downloads'),
      JSON.stringify({ builds: w.log.builds.map((b) => b.html), clicks: w.log.linkClicks.length, toasts: w.log.toasts }));
    ok('...the first one (Save) stopped at its own 3 seconds with the message, and saved nothing',
      saved.length === 0 && w.log.toasts.filter((t) => t.msg === NO_PAD && t.kind === 'error').length === 1, JSON.stringify({ saved: saved.length, toasts: w.log.toasts }));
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
    ok('...with no message about the signature box', w.log.toasts.every((t) => t.msg !== NO_PAD) && w.pill().text !== NO_PAD, JSON.stringify(w.log.toasts));
    await w.pass(4000);
    ok('...and the 3 second limit does nothing afterwards', w.log.builds.length === 1 && kept.length === 1 && w.log.toasts.every((t) => t.msg !== NO_PAD), JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    // The pad answers, but after the limit: the person was told to try again, so that late answer changes nothing.
    const w = world({ platform: 'desktopTab' });
    const kept = [];
    w.openDoc({ html: TO_SIGN, onPersistFinalized: (html) => { kept.push(html); } });
    w.tap(w.btn('Download PDF'));
    await w.pass(3250 + 1250);                                          // 4.5 seconds after the tap
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('an answer 4.5 seconds after the tap: no PDF is made, nothing is downloaded, nothing is handed to the record keeper',
      kept.length === 0 && w.log.builds.length === 0 && w.log.linkClicks.length === 0, JSON.stringify({ kept: kept.length, builds: w.log.builds.length, clicks: w.log.linkClicks.length }));
    ok('...and the message about the signature box is what was shown', w.pill().text === NO_PAD && w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    // "Wait a moment and try again": the second try, with a pad that answers in time, makes the signed PDF.
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await w.pass(3250);
    ok('Save with a silent pad: the message, nothing saved', saved.length === 0 && w.pill().text === NO_PAD);
    w.tap(w.btn('Save to Customer'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(500);
    ok('...and the next tap, with a pad that answers in time, saves the signed document', saved.length === 1 && saved[0] === SIGNED && w.pill().text === '✓ Saved', JSON.stringify({ saved, pill: w.pill().text }));
    ok('...with only the one message about the signature box', w.log.toasts.filter((t) => t.msg === NO_PAD).length === 1, JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    // A document with no signature boxes asks nobody and waits for nothing.
    const w = world({ platform: 'desktopTab' });
    const saved = [];
    w.openDoc({ html: PLAIN, onSave: (ctx) => { saved.push(ctx.html); } });
    w.tap(w.btn('Save to Customer'));
    await settle();
    ok('a document with no signature boxes: Save goes ahead at once, without asking the frame or waiting', saved.length === 1 && saved[0] === PLAIN && !w.log.posted.some((m) => m && m.__nbd_sig === 'finalize'),
      JSON.stringify({ saved: saved.length, posted: w.log.posted }));
    await w.pass(3500);
    ok('...and there is no message about a signature box', w.pill().text !== NO_PAD && w.log.toasts.every((t) => t.msg !== NO_PAD), w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: PLAIN });
    w.tap(w.btn('Print'));
    await settle();
    ok('a document with no signature boxes: Print is sent to the frame at once', w.log.posted.some((m) => m && m.__nbdv === 'print') && !w.log.posted.some((m) => m && m.__nbd_sig === 'finalize'), JSON.stringify(w.log.posted));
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
  await scene(async () => {
    const w = world({ platform: 'iphoneApp' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Share PDF'));
    await w.pass(3250 + 2250);
    ok('installed iPhone, pad silent: Share PDF makes no PDF and opens no share sheet and no card', w.log.builds.length === 0 && w.log.shares.length === 0 && w.dialogs().length === 0 && w.stayedPut(),
      JSON.stringify({ builds: w.log.builds.length, shares: w.log.shares.length, dialogs: w.dialogs().length }));
    ok('...and a message says the signature box did not answer', w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD && w.log.toasts[0].kind === 'error' && w.pill().text === NO_PAD, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
    await w.pass(3000);
    ok('...and no status stays on screen', w.pill().on === false, JSON.stringify(w.pill()));
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('...and the next tap, with a pad that answers in time, shares the signed PDF', w.log.builds.length === 1 && w.log.builds[0].html === SIGNED && w.log.shares.length === 1 && !!w.sharedFile(),
      JSON.stringify({ builds: w.log.builds.map((b) => b.html), shares: w.log.shares.length }));
  });
  await scene(async () => {
    const w = world({ platform: 'iphoneApp' });
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Preview PDF'));
    await w.pass(3250 + 2250);
    ok('installed iPhone, pad silent: Preview PDF makes no PDF and opens no sheet', w.log.builds.length === 0 && !w.sheet() && w.dialogs().length === 0 && w.log.shares.length === 0, JSON.stringify({ builds: w.log.builds.length, sheet: !!w.sheet() }));
    ok('...and the message says the signature box did not answer', w.log.toasts.length === 1 && w.log.toasts[0].msg === NO_PAD, JSON.stringify(w.log.toasts));
  });


  // ════════════════════════════════════════════════════════════════════════
  section('The footer, by platform');
  for (const platform of Object.keys(PLATFORMS)) {
  await scene(async () => {
    const w = world({ platform });
    w.openDoc();
    const labels = w.footer();
    if (PLATFORMS[platform].ios) ok(platform + ': Save to Customer, Email, Share PDF, Preview PDF', sameFooter(labels, IPHONE_FOOTER), JSON.stringify(labels));
    else ok(platform + ': Save to Customer, Email, Print, Download PDF (as today)', sameFooter(labels, DESKTOP_FOOTER), JSON.stringify(labels));
  });
  }
  // Page numbers (2026-12-29): the PDF engine's pages carry none, so the viewer writes them before the file is handed over.
  for (const [platform, button] of [['desktopTab', 'Download PDF'], ['iphoneTab', 'Download PDF'], [undefined, 'Share PDF']]) {
  await scene(async () => {
    const who = (platform || 'installed iPhone') + ', ' + button, setUp = (build) => world(Object.assign({ build }, platform ? { platform } : {}));
    const made = async (build) => { const w = setUp(build); w.openDoc(); w.tap(w.btn(button)); await w.pass(3000); return w; };
    const four = await made({ pages: 4 }), words = four.log.builds[0].words;
    ok(who + ': a 4-page PDF says "Page 1 of 4" to "Page 4 of 4", each on its own page', words.map((x) => x.page + ':' + x.words).join('|') === '1:Page 1 of 4|2:Page 2 of 4|3:Page 3 of 4|4:Page 4 of 4', JSON.stringify(words));
    ok(who + ': ...in the empty 10 mm margin at the bottom right', words.every((x) => x.align === 'right' && x.x === 205.9 && x.y > 269.4 + 3 && x.y < 279.4), JSON.stringify(words));
    ok(who + ': ...and it is drawn once', four.log.builds.length === 1 && four.log.linkClicks.length + four.log.shares.length === 1);
    const one = await made({ pages: 1 });
    ok(who + ': a one-page PDF has no number', one.log.builds.length === 1 && one.log.builds[0].words.length === 0, JSON.stringify(one.log.builds[0].words));
    const odd = await made({ pages: 4, pagesThrow: true });
    ok(who + ': if the pages cannot be numbered, the PDF is still made', odd.log.linkClicks.length + odd.log.shares.length === 1 && !/failed/i.test(odd.pill().text), odd.pill().text);
  });
  }
  await scene(async () => {
    const w = world();
    w.openDoc();
    ok('installed iPhone: nothing in the footer says Print or Download', !w.footer().some((l) => /print|download/i.test(l)), JSON.stringify(w.footer()));
    await w.pass(5000);
    // The buttons' own small file is fetched ahead of the tap (see the no-signal section below); the two big ones are not.
    ok('...and the page drawer and the PDF engine are not fetched until a button is tapped', w.log.pdfjsLoads === 0 && w.asked('/assets/vendor/') === 0 && w.asked('nbd-doc-viewer-export') === 1, JSON.stringify(w.log.scripts));
  });

  // ════════════════════════════════════════════════════════════════════════
  section('Installed iPhone — Share PDF: the PDF goes to the share sheet and the viewer stays');
  await scene(async () => {
    const w = world();
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await settle();
    ok('a status shows at once: "Preparing PDF…"', w.pill().on && w.pill().text === 'Preparing PDF…', JSON.stringify(w.pill()));
    await w.pass(2500);
    const file = w.sharedFile();
    ok('the share sheet is asked for once, with one file', w.log.shares.length === 1 && !!file && w.log.shares[0].files.length === 1, JSON.stringify({ shares: w.log.shares.length }));
    ok('...the file and nothing else (no title, text or link beside it)', w.log.shares.length === 1 && Object.keys(w.log.shares[0]).join() === 'files', w.log.shares[0] && Object.keys(w.log.shares[0]).join());
    ok('...a PDF named as the document is', !!file && file.name === 'Smith-Estimate.pdf' && file.type === 'application/pdf', file && file.name + ' ' + file.type);
    ok('...with the bytes the PDF engine made', !!file && (await textOf(file)) === BUILT);
    ok('the PDF was made as a file, never as a download', w.log.builds.length === 1 && w.log.builds[0].kind === 'outputPdf:blob', JSON.stringify(w.log.builds.map((b) => b.kind)));
    ok('...with the page set-up the download uses', JSON.stringify(w.log.builds[0] && w.log.builds[0].opt) === JSON.stringify({
      margin: [10, 10, 10, 10], filename: 'Smith-Estimate.pdf', image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#fff' }, jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' },
    }), JSON.stringify(w.log.builds[0] && w.log.builds[0].opt));
    ok('no download link was clicked, no window opened, the app window was not navigated', w.stayedPut(), JSON.stringify({ c: w.log.linkClicks.length, w: w.log.windows, n: w.log.navigations }));
    ok('no card was needed and no status is left on screen', w.dialogs().length === 0 && w.pill().on === false, JSON.stringify(w.pill()));
    ok('nothing on screen says "download"', !saysDownload(w), JSON.stringify(w.log.toasts));
    ok('the viewer is still open', w.viewerOpen());
    w.tap(w.doc.getElementById('nbdv-close'));
    await settle();
    ok('...and its Close button closes it', !w.viewerOpen());
  });
  await scene(async () => {
    // The second tap: the PDF is already made, so the share sheet opens straight away.
    const w = world();
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    w.tap(w.btn('Share PDF'));
    await settle();
    ok('a second tap shares the same PDF at once, without making it again', w.log.shares.length === 2 && w.log.builds.length === 1 && w.sharedFile(1) === w.sharedFile(0),
      JSON.stringify({ shares: w.log.shares.length, builds: w.log.builds.length }));
    w.openDoc({ html: PLAIN.replace('Smith', 'Jones'), filename: 'Jones-Estimate.pdf' });
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    const third = w.sharedFile(2);
    ok('another document gets its own PDF', w.log.builds.length === 2 && !!third && third.name === 'Jones-Estimate.pdf' && /Jones/.test(w.log.builds[1].html), JSON.stringify({ builds: w.log.builds.length }));
  });
  // The last PDF is kept so a second Share PDF (or Preview PDF after it) of the same open document does not make it
  // again. A customer's PDF and contract must not stay in the app's memory after that document is gone: the viewer
  // closing, or another document opening, lets it go. The test calls the PDF file itself, with a document of its
  // own, so it can ask for the same document again; a PDF made again is how "let go" shows.
  const FRESH_MS = 2500;
  async function keepsFor(w, mine, isLive, tapped) {
    /** One Share PDF for `mine`: how many PDFs were made and how many files were fetched by the end of it. */
    return async () => {
      w.tap(w.doc.body);
      const env = { ctx: mine, now: () => (isLive() ? mine : null), finalize: async () => ({ ok: true, skipped: true }), flash() {}, isCurrent: isLive, preview: false, button: null };
      const done = w.win.NBDDocViewerExport.pdf(env);
      await w.pass(FRESH_MS);
      await done;
      tapped.push({ builds: w.log.builds.length, fetched: w.log.fetched.length, shares: w.log.shares.length });
      return tapped[tapped.length - 1];
    };
  }
  for (const how of ['the viewer closes', 'another document opens']) {
    await scene(async () => {
      const w = world({ fetch: serverSays(FROM_SERVER) });
      w.openDoc();
      w.tap(w.btn('Share PDF'));
      await w.pass(FRESH_MS);                            // loads the PDF file; the viewer's own document is shared
      const mine = { html: PLAIN, title: 'Mine', filename: 'Mine.pdf', pdfUrl: null };
      const rows = [];
      const share = await keepsFor(w, mine, () => true, rows);
      const base = w.log.builds.length;
      await share();
      await share();
      ok('(' + how + ') a PDF is made once and a second Share PDF of the same document reuses it', rows[0].builds === base + 1 && rows[1].builds === base + 1 && rows[1].shares === rows[0].shares + 1,
        JSON.stringify({ base, rows }));
      if (how === 'the viewer closes') w.win.NBDDocViewer.close(); else w.openDoc({ html: PLAIN.replace('Smith', 'Jones'), filename: 'Jones-Estimate.pdf' });
      await share();
      ok('(' + how + ') ...and once that happens the PDF is not kept: asking for it again makes it again', rows[2].builds === base + 2, JSON.stringify({ base, rows }));
      await share();
      ok('(' + how + ') ...and that new one is kept again for the document still on screen', rows[3].builds === base + 2, JSON.stringify({ base, rows }));
    });
    await scene(async () => {
      // The same for a document that is only a link: the server's copy is fetched, and let go the same way.
      const w = world({ fetch: serverSays(FROM_SERVER) });
      w.openDoc();
      w.tap(w.btn('Share PDF'));
      await w.pass(FRESH_MS);
      const mine = { html: '', title: 'Mine', filename: 'Mine.pdf', pdfUrl: SERVER_PDF };
      const rows = [];
      const share = await keepsFor(w, mine, () => true, rows);
      await share();
      await share();
      ok('(' + how + ') the server\'s copy is fetched once for the same document', rows[1].fetched === rows[0].fetched && rows[0].fetched === 1, JSON.stringify(rows));
      if (how === 'the viewer closes') w.win.NBDDocViewer.close(); else w.openDoc({ html: PLAIN.replace('Smith', 'Jones'), filename: 'Jones-Estimate.pdf' });
      await share();
      ok('(' + how + ') ...and once that happens it is fetched again, not kept', rows[2].fetched === 2, JSON.stringify(rows));
    });
  }
  await scene(async () => {
    // The viewer closes while the PDF is still being made: nothing is shown for it, and nothing of it is kept.
    const w = world({ build: { ms: 4000 } });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(9000);                                  // loads the PDF file; the viewer's own PDF takes longer than a tap lasts
    w.tap(w.button('Not now'));
    await settle();
    const mine = { html: PLAIN, title: 'Mine', filename: 'Mine.pdf', pdfUrl: null };
    let live = true;
    const env = { ctx: mine, now: () => (live ? mine : null), finalize: async () => ({ ok: true, skipped: true }), flash() {}, isCurrent: () => live, preview: false, button: null };
    const base = w.log.builds.length;
    w.tap(w.doc.body);
    const first = w.win.NBDDocViewerExport.pdf(env);
    await w.pass(1000);
    live = false;
    w.win.NBDDocViewer.close();
    await w.pass(6500);
    await first;
    ok('closed while it was being made: no share sheet and no card open for it', w.log.builds.length === base + 1 && w.dialogs().length === 0 && w.log.refusedShares === 0 && w.log.shares.length === 0,
      JSON.stringify({ builds: w.log.builds.length - base, dialogs: w.dialogs().length, shares: w.log.shares.length }));
    live = true;
    w.tap(w.doc.body);
    const again = w.win.NBDDocViewerExport.pdf(env);
    await w.pass(6500);
    w.tap(w.button('Not now'));
    await again;
    ok('...and that PDF was not kept: asking for the same document again makes it again', w.log.builds.length === base + 2, JSON.stringify({ builds: w.log.builds.length - base }));
  });
  await scene(async () => {
    // The same for the server's copy: the viewer closes while it is being fetched.
    const answers = [];
    const w = world({ fetch: () => new Promise((resolve) => { answers.push(() => resolve({ ok: true, blob: () => Promise.resolve(new Blob([FROM_SERVER], { type: 'application/pdf' })) })); }) });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(FRESH_MS);                              // loads the PDF file; the viewer's own PDF is built on the phone
    const mine = { html: '', title: 'Mine', filename: 'Mine.pdf', pdfUrl: SERVER_PDF };
    let live = true;
    const env = { ctx: mine, now: () => (live ? mine : null), finalize: async () => ({ ok: true, skipped: true }), flash() {}, isCurrent: () => live, preview: false, button: null };
    w.tap(w.doc.body);
    const first = w.win.NBDDocViewerExport.pdf(env);
    await w.pass(500);
    live = false;
    w.win.NBDDocViewer.close();
    answers[0]();
    await w.pass(500);
    await first;
    ok('closed while the server\'s copy was being fetched: it is fetched once and nothing is shared', w.log.fetched.length === 1 && w.log.shares.length === 1 && w.dialogs().length === 0, JSON.stringify({ fetched: w.log.fetched.length, shares: w.log.shares.length }));
    live = true;
    w.tap(w.doc.body);
    const again = w.win.NBDDocViewerExport.pdf(env);
    await w.pass(500);
    ok('...and it was not kept: asking for the same document again fetches it again', w.log.fetched.length === 2, w.log.fetched.length);
    if (answers[1]) answers[1]();
    await w.pass(500);
    await again;
  });
  await scene(async () => {
    // A slow build: the tap is too old to open the share sheet, so a card asks for one more tap.
    const w = world({ build: { ms: 6000 } });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    w.tap(w.btn('Share PDF'));
    await w.pass(5000);
    ok('while the PDF is being made the status stays on screen', w.pill().on && w.pill().text === 'Preparing PDF…', JSON.stringify(w.pill()));
    await w.pass(3500);
    ok('two quick taps make one PDF', w.log.builds.length === 1, w.log.builds.length);
    const d = w.dialogs();
    const title = d[0] && w.doc.getElementById(d[0].getAttribute('aria-labelledby'));
    ok('a slow build ends with the "Your PDF is ready" card', d.length === 1 && !!title && title.textContent === 'Your PDF is ready' && w.log.shares.length === 0, title && title.textContent);
    ok('...and the status is gone', w.pill().on === false, JSON.stringify(w.pill()));
    const go = w.button('Share PDF');
    if (go) w.tap(go);
    await settle();
    ok('its Share PDF button opens the share sheet with the PDF', w.log.shares.length === 1 && !!w.sharedFile() && w.sharedFile().name === 'Smith-Estimate.pdf');
    ok('the card closes, the viewer is still open, nothing replaced the app window', w.dialogs().length === 0 && w.viewerOpen() && w.stayedPut());
  });
  await scene(async () => {
    const w = world({ build: { fails: true } });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('a PDF that cannot be made: a plain message, and no share sheet', w.pill().text === 'PDF failed' && w.log.toasts.some((t) => t.msg === 'PDF failed: canvas too large' && t.kind === 'error') && w.log.shares.length === 0,
      w.pill().text + ' ' + JSON.stringify(w.log.toasts));
    ok("...and the PDF engine's see-through cover is taken off the page", w.covers().length === 0, w.covers().length);
    await w.pass(3000);
    ok('...and the message goes away by itself', w.pill().on === false, JSON.stringify(w.pill()));
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('...and the button can be tapped again', w.log.builds.length === 2, w.log.builds.length);
    ok('nothing replaced the app window', w.stayedPut() && w.viewerOpen());
  });
  await scene(async () => {
    const w = world({ build: { never: true } });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(60000);
    ok('a build that hangs: the status is still on screen after a minute', w.pill().on && w.pill().text === 'Preparing PDF…', JSON.stringify(w.pill()));
    await w.pass(35000);
    ok('...and it ends with a plain message, not a status that stays', w.log.toasts.length === 1 && w.log.toasts[0].kind === 'error' && /too long/i.test(w.log.toasts[0].msg), JSON.stringify(w.log.toasts));
    ok("...with the PDF engine's cover unable to block taps", w.covers().every((c) => c.style.pointerEvents === 'none'), w.covers().length);
    await w.pass(3000);
    ok('...the status is gone', w.pill().on === false, JSON.stringify(w.pill()));
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('...and the button can be tapped again', w.log.builds.length === 2, w.log.builds.length);
  });
  await scene(async () => {
    const w = world({ build: { ms: 4000 } });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(3000);
    w.win.NBDDocViewer.close();
    await w.pass(4000);
    ok('the viewer closed while the PDF was being made: no share sheet and no card appear over the CRM', w.log.shares.length === 0 && w.log.refusedShares === 0 && w.dialogs().length === 0,
      JSON.stringify({ shares: w.log.shares.length, dialogs: w.dialogs().length }));
  });
  await scene(async () => {
    const w = world({ canShare: false });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('a phone that cannot share files: a plain message, no download, no window', w.dialogs().length === 1 && /can’t share files/.test(w.dialogs()[0].textContent) && w.log.shares.length === 0 && w.stayedPut(),
      w.dialogs()[0] && w.dialogs()[0].textContent);
  });
  await scene(async () => {
    const w = world({ script: (path) => (/html2pdf/.test(path) ? 'fail' : '') });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(1000);
    ok('the PDF engine did not load: a plain message', w.pill().text === 'PDF engine unavailable' && w.log.toasts.some((t) => /check your connection/i.test(t.msg) && t.kind === 'error') && w.log.shares.length === 0, w.pill().text);
    await w.pass(3000);
    ok('...that goes away by itself', w.pill().on === false, JSON.stringify(w.pill()));
  });
  await scene(async () => {
    const w = world({ script: (path) => (/nbd-doc-viewer-export/.test(path) ? 'fail' : '') });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(1000);
    ok('the PDF buttons\' own file did not load: a plain message', w.pill().text === 'PDF engine unavailable' && w.log.toasts.some((t) => /check your connection/i.test(t.msg) && t.kind === 'error') && w.stayedPut(), w.pill().text);
  });
  await scene(async () => {
    // file-handoff.js failed at start-up (its tag is on the page, so the loader counts it as loaded).
    const w = world({ startup: 'failed' });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('the share tools missed start-up: they are asked for once more, and the PDF is shared', w.asked('file-handoff') === 1 && w.log.shares.length === 1 && !!w.sharedFile(), JSON.stringify({ asked: w.log.scripts, shares: w.log.shares.length }));
    const w2 = world({ startup: 'failed', script: (path) => (/file-handoff/.test(path) ? 'fail' : '') });
    w2.openDoc();
    w2.tap(w2.btn('Share PDF'));
    await w2.pass(2500);
    ok('...and when they still cannot load: a plain message, nothing else', w2.log.toasts.length === 1 && w2.log.toasts[0].kind === 'error' && /check your connection/i.test(w2.log.toasts[0].msg)
      && w2.log.builds.length === 0 && w2.stayedPut(), JSON.stringify(w2.log.toasts));
    await w2.pass(3000);
    ok('...and no status that stays', w2.pill().on === false, JSON.stringify(w2.pill()));
  });
  await scene(async () => {
    // The share tools missed start-up and the second request for them never answers at all.
    const w = world({ startup: 'failed', script: (path) => (/file-handoff/.test(path) ? 'hang' : '') });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(60000);
    ok('the share tools never arrive: the status is still on screen after a minute', w.pill().on && w.pill().text === 'Preparing PDF…', JSON.stringify(w.pill()));
    await w.pass(35000);
    ok('...and it ends with a plain message', w.log.toasts.length === 1 && w.log.toasts[0].kind === 'error' && /too long/i.test(w.log.toasts[0].msg) && w.stayedPut(), JSON.stringify(w.log.toasts));
    await w.pass(3000);
    ok('...and no status that stays', w.pill().on === false, JSON.stringify(w.pill()));
  });
  await scene(async () => {
    // Something nobody planned for goes wrong while the PDF is prepared.
    const w = world({ parser: 'throws' });
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('an unexpected error: a plain message, not a status that stays or a silent stop', w.pill().text === 'PDF failed' && w.log.toasts.length === 1 && w.log.toasts[0].kind === 'error' && /^PDF failed/.test(w.log.toasts[0].msg)
      && w.log.shares.length === 0 && w.stayedPut(), w.pill().text + ' ' + JSON.stringify(w.log.toasts));
    await w.pass(3000);
    ok('...the message goes away by itself', w.pill().on === false, JSON.stringify(w.pill()));
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    ok('...and the buttons still answer afterwards', w.log.toasts.length === 2 && !w.sheet(), JSON.stringify(w.log.toasts));
  });

  // ════════════════════════════════════════════════════════════════════════
  section('Installed iPhone — a long document is drawn on a surface an iPhone will accept');
  // The PDF engine draws the whole document on ONE surface, 2x sharp: 741 x 980 px a page, so 1482 x 1960 a page.
  // iPhones are widely reported to refuse a surface over 16,777,216 pixels (that is 5.7 pages) and hand back a
  // blank one. Not checked on a phone; this proves what the engine is asked for.
  const IPHONE_SURFACE = 16777216;
  const surface = (b) => Math.floor(741 * b.opt.html2canvas.scale) * Math.floor(b.container.offsetHeight * b.opt.html2canvas.scale);
  const sharePdfOf = async (pages, platform) => {
    const w = world({ platform: platform || 'iphoneApp', build: { pages } });
    w.openDoc();
    w.tap(w.btn(platform ? 'Download PDF' : 'Share PDF'));
    await w.pass(2500);
    return w;
  };
  await scene(async () => {
    const w = await sharePdfOf(5);
    const b = w.log.builds[0] || { opt: { html2canvas: {} }, container: {} };
    ok('5 pages (14.5 million pixels at 2x): drawn at 2x, as before', w.log.builds.length === 1 && b.opt.html2canvas.scale === 2 && surface(b) === 1482 * 9800 && w.log.shares.length === 1, JSON.stringify(b.opt.html2canvas));
  });
  for (const [pages, least] of [[6, 1.9], [12, 1.3], [24, 0.9], [60, 0.55]]) {
    await scene(async () => {
      const w = await sharePdfOf(pages);
      const b = w.log.builds[0] || { opt: { html2canvas: {} }, container: {} };
      const scale = b.opt.html2canvas.scale;
      ok(pages + ' pages (' + (1482 * 1960 * pages / 1e6).toFixed(1) + ' million pixels at 2x): the surface asked for is under the iPhone limit', w.log.builds.length === 1 && surface(b) <= IPHONE_SURFACE,
        JSON.stringify({ scale, surface: surface(b) }));
      ok(pages + ' pages: ...and no softer than it has to be (' + least + 'x or better)', scale < 2 && scale >= least, String(scale));
      ok(pages + ' pages: the rest of the page set-up is the download\'s, and the PDF is shared', b.kind === 'outputPdf:blob' && JSON.stringify(Object.assign({}, b.opt, { html2canvas: Object.assign({}, b.opt.html2canvas, { scale: 2 }) })) === JSON.stringify({
        margin: [10, 10, 10, 10], filename: 'Smith-Estimate.pdf', image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#fff' }, jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' },
      }) && w.log.shares.length === 1 && !!w.sharedFile(), JSON.stringify(b.opt));
    });
  }
  for (const platform of ['desktopTab', 'androidApp', 'iphoneTab']) {
    await scene(async () => {
      const w = await sharePdfOf(12, platform);
      const b = w.log.builds[0] || { opt: { html2canvas: {} } };
      ok(platform + ': a 12-page Download PDF is still drawn at 2x, and the engine is driven exactly as before', w.log.builds.length === 1 && b.kind === 'save' && b.opt.html2canvas.scale === 2 && w.log.laidOut === 0,
        JSON.stringify({ kind: b.kind, scale: b.opt.html2canvas.scale, laidOut: w.log.laidOut }));
    });
  }

  // ════════════════════════════════════════════════════════════════════════
  section('Installed iPhone — a document that has a PDF made by the server');
  await scene(async () => {
    const w = world({ fetch: serverSays(FROM_SERVER) });
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    const file = w.sharedFile();
    ok("the server's PDF is fetched, once", w.log.fetched.length === 1 && w.log.fetched[0] === SERVER_PDF, JSON.stringify(w.log.fetched));
    ok('...and shared as a file under the document\'s name', !!file && file.name === 'Smith-Estimate.pdf' && file.type === 'application/pdf' && (await textOf(file)) === FROM_SERVER, file && file.name);
    ok('...the PDF engine is never loaded', w.asked('/assets/vendor/') === 0 && w.log.builds.length === 0, JSON.stringify(w.log.scripts));
    ok('...and the link is not opened in a window', w.stayedPut(), JSON.stringify(w.log.windows));
    w.tap(w.btn('Share PDF'));
    await settle();
    ok('a second tap shares it at once without fetching again', w.log.shares.length === 2 && w.log.fetched.length === 1, JSON.stringify({ shares: w.log.shares.length, fetched: w.log.fetched.length }));
  });
  await scene(async () => {
    const w = world();   // every fetch is refused
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    const file = w.sharedFile();
    ok('the fetch is refused: the PDF is made on the phone instead, and shared', w.log.fetched.length === 1 && w.log.builds.length === 1 && !!file && (await textOf(file)) === BUILT && w.stayedPut(),
      JSON.stringify({ fetched: w.log.fetched.length, builds: w.log.builds.length }));
  });
  await scene(async () => {
    const w = world({ fetch: () => new Promise(() => {}) });   // a fetch that never answers
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(20000 + 2500 + 500);
    ok('the fetch never answers: after 20 seconds the PDF is made on the phone instead', w.log.builds.length === 1 && w.dialogs().length === 1 && w.pill().on === false, JSON.stringify({ builds: w.log.builds.length, dialogs: w.dialogs().length }));
  });
  await scene(async () => {
    const w = world({ fetch: serverSays(FROM_SERVER) });
    w.openDoc({ html: TO_SIGN, url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('a document signed here: the PDF is made from the signed copy, not fetched from the server', w.log.fetched.length === 0 && w.log.builds.length === 1 && w.log.builds[0].html === SIGNED && w.log.shares.length === 1,
      JSON.stringify({ fetched: w.log.fetched.length, builds: w.log.builds.length }));
  });
  await scene(async () => {
    // The customer signs between two taps of Share PDF: the second must not hand over the copy made before signing.
    const w = world();
    w.openDoc({ html: TO_SIGN });
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: TO_SIGN, signers: [] });
    await w.pass(2500);
    ok('Share PDF before anyone has signed: the PDF is made from the unsigned document', w.log.builds.length === 1 && w.log.builds[0].html === TO_SIGN && w.log.shares.length === 1, JSON.stringify(w.log.builds.map((b) => b.html)));
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('Share PDF again after the customer signed: the PDF is made again, from the signed document', w.log.builds.length === 2 && w.log.builds[1].html === SIGNED && w.log.shares.length === 2,
      JSON.stringify({ builds: w.log.builds.map((b) => b.html), shares: w.log.shares.length }));
    w.tap(w.btn('Preview PDF'));
    await w.pass(500);
    w.padAnswers({ __nbd_sig: 'finalized', ok: true, html: SIGNED, signers: ['homeowner'] });
    await w.pass(2500);
    ok('...and with nothing changed since, Preview PDF shows that signed PDF without making it a third time', w.log.builds.length === 2 && !!w.sheet(), w.log.builds.length);
  });
  await scene(async () => {
    // This phone cannot share files, and the document has a PDF made by the server: the link is offered instead.
    const w = world({ fetch: serverSays(FROM_SERVER), canShare: false });
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    const link = w.button('Share a link instead');
    ok('a phone that cannot share files: the message offers to share the document\'s link instead', w.dialogs().length === 1 && !!link && w.log.shares.length === 0, JSON.stringify(w.dialogs().map((d) => d.textContent)));
    w.tap(link);
    await settle();
    ok('...and that button shares the link to the server\'s PDF', w.log.shares.length === 1 && w.log.shares[0].url === SERVER_PDF && w.stayedPut(), JSON.stringify(w.log.shares));
  });
  for (const platform of ['iphoneApp', 'desktopTab']) {
  await scene(async () => {
    // A document carrying live content. The copy handed to the PDF engine has none of it left.
    const w = world({ platform, parser: 'unsafe' });
    w.openDoc();
    w.tap(w.btn(platform === 'iphoneApp' ? 'Share PDF' : 'Download PDF'));
    await w.pass(2500);
    const left = (w.log.builds[0] && w.log.builds[0].left) || null;
    ok(platform + ': scripts, frames, objects and embeds are taken out of the copy the PDF is made from', !!left && !left.some((x) => /^(script|iframe|object|embed):/.test(x)), JSON.stringify(left));
    ok(platform + ': ...and so is every on* attribute and srcdoc, whatever its capitals; other attributes stay', !!left && left.join(' ') === 'img:src div:class a:href', JSON.stringify(left));
  });
  }
  await scene(async () => {
    // A document that is only a link (a Photo Report made by the server): the page inside the viewer is a short note.
    const w = world();
    w.openDoc({ html: '', url: SERVER_PDF });
    const note = String(w.doc.getElementById('nbdv-iframe').srcdoc || '');
    ok('only a link: the note inside the viewer says the PDF is ready', /Your PDF is ready/.test(note), note.slice(0, 200));
    ok('...it points at the two buttons that are there: Preview PDF and Share PDF', /Preview PDF/.test(note) && /Share PDF/.test(note), note.replace(/\s+/g, ' ').slice(-400));
    ok('...it does not speak of a new tab, a toolbar or a Download button (the installed app has none)', !/new tab|toolbar|download/i.test(note), note.replace(/\s+/g, ' ').slice(-400));
    ok('...and it has no link that would open the PDF in a window', !/<a\b/i.test(note) && note.indexOf(SERVER_PDF) === -1, note.replace(/\s+/g, ' ').slice(-400));
  });
  for (const platform of ['desktopTab', 'androidApp', 'iphoneTab']) {
  await scene(async () => {
    const w = world({ platform });
    w.openDoc({ html: '', url: SERVER_PDF + '?a=1&b=2' });
    const note = String(w.doc.getElementById('nbdv-iframe').srcdoc || '');
    ok(platform + ': only a link: the note is the one it was (open in a new tab, or Download)', note.indexOf('Inline preview isn\'t available for server PDFs — open it in a new tab to view, print, or save.') !== -1
      && note.indexOf('<a href="' + SERVER_PDF + '?a=1&amp;b=2" target="_blank" rel="noopener"') !== -1 && note.indexOf('Open PDF in new tab &#8599;</a>') !== -1
      && note.indexOf('You can also use Download in the toolbar above.') !== -1 && !/Preview PDF|Share PDF/.test(note), note.replace(/\s+/g, ' ').slice(-500));
  });
  }
  await scene(async () => {
    // A document that is only a link (no page to build from), and the fetch is refused.
    const w = world();
    w.openDoc({ html: '', url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    await w.pass(500);
    ok('only a link, fetch refused: Share PDF shares the link', w.log.shares.length === 1 && w.log.shares[0].url === SERVER_PDF && !w.log.shares[0].files && w.stayedPut(), JSON.stringify(w.log.shares));
    w.tap(w.btn('Preview PDF'));
    await w.pass(500);
    ok('...and Preview PDF says plainly that it cannot be shown here', w.log.toasts.length === 1 && /Share PDF/.test(w.log.toasts[0].msg) && !w.sheet() && w.log.shares.length === 1 && w.stayedPut(), JSON.stringify(w.log.toasts));
    await w.pass(3000);
    ok('...with no status that stays', w.pill().on === false, JSON.stringify(w.pill()));
  });

  // ════════════════════════════════════════════════════════════════════════
  section('Installed iPhone — Preview PDF: the real pages, inside the app, with Back');
  await scene(async () => {
    const w = world({ pages: 5, dpr: 3 });
    w.openDoc();
    const preview = w.btn('Preview PDF');
    w.tap(preview);
    await w.pass(2500);
    const sheet = w.sheet();
    ok('a full-screen sheet opens over the viewer, named after the document', !!sheet && sheet.getAttribute('role') === 'dialog' && /Smith Estimate/.test(sheet.textContent), sheet && sheet.textContent);
    ok('it has a Back button and a Share PDF button', !!w.button('Back') && !!sheet && sheet.querySelectorAll('button').some((b) => b.textContent === 'Share PDF'));
    ok('the share sheet was not opened', w.log.shares.length === 0 && w.log.refusedShares === 0);
    ok('the page drawer was fetched now, and only now', w.log.pdfjsLoads === 1);
    const given = w.log.opened[0] && w.log.opened[0].data;
    ok('it is given the bytes of the very PDF that Share PDF would send', !!given && Buffer.from(given).toString('latin1') === BUILT, given && given.length);
    // pdf.js would otherwise build code from text (new Function) for some fonts, which the CRM's security policy refuses.
    ok('...and is told never to build code from text', w.log.opened.length === 1 && w.log.opened[0].isEvalSupported === false, w.log.opened[0] && String(w.log.opened[0].isEvalSupported));
    const boxes = w.pageBoxes();
    ok('one page-shaped box per page, each named for a screen reader', boxes.length === 5 && boxes[0].getAttribute('aria-label') === 'Page 1 of 5' && boxes[4].getAttribute('aria-label') === 'Page 5 of 5', boxes.length);
    ok('a line reads "Page 1 of 5"', w.pageLine() === 'Page 1 of 5', w.pageLine());
    ok('page 1 is drawn on a canvas inside its box', w.log.drawn.length === 1 && w.log.drawn[0].n === 1 && !!boxes[0] && boxes[0].querySelectorAll('canvas').length === 1, JSON.stringify(w.log.drawn.map((d) => d.n)));
    ok('...at the width of the screen, with the sharpness capped at 2x (a 3x phone)', w.log.drawn[0] && w.log.drawn[0].canvas.width === 720, w.log.drawn[0] && w.log.drawn[0].canvas.width);
    ok('the other pages are not drawn yet', boxes.slice(1).every((b) => b.querySelectorAll('canvas').length === 0));

    w.scroll(boxes[1], true);
    w.scroll(boxes[2], true);
    await settle();
    ok('pages are drawn as they come near the screen', w.log.drawn.map((d) => d.n).join() === '1,2,3' && boxes[2].querySelectorAll('canvas').length === 1, w.log.drawn.map((d) => d.n).join());
    ok('the line follows: "Page 3 of 5"', w.pageLine() === 'Page 3 of 5', w.pageLine());
    const firstCanvas = w.log.drawn[0].canvas;
    w.scroll(boxes[0], false);
    await settle();
    ok('a page that scrolls far away gives its memory back', firstCanvas.width === 0 && firstCanvas.height === 0 && boxes[0].querySelectorAll('canvas').length === 0, firstCanvas.width);
    w.scroll(boxes[0], true);
    await settle();
    ok('...and is drawn again when it comes back', boxes[0].querySelectorAll('canvas').length === 1 && w.log.drawn.length === 4, w.log.drawn.length);

    const shareInSheet = sheet.querySelectorAll('button').filter((b) => b.textContent === 'Share PDF')[0];
    w.tap(shareInSheet);
    ok('Share PDF on the sheet opens the share sheet inside that tap, with the PDF', w.log.shares.length === 1 && !!w.sharedFile() && w.sharedFile().name === 'Smith-Estimate.pdf');
    await settle();

    const live = w.log.drawn.map((d) => d.canvas).filter((c) => c.width > 0);
    w.doc.activeElement = null;
    w.tap(w.button('Back'));
    await settle();
    ok('Back takes the sheet away', !w.sheet() && w.dialogs().length === 0);
    ok('...the viewer is exactly where it was', w.viewerOpen() && w.doc.getElementById('nbdv-title').textContent === 'Smith Estimate' && sameFooter(w.footer(), IPHONE_FOOTER));
    ok('...with the Preview PDF button holding the focus', w.doc.activeElement === preview);
    ok('...the PDF is let go of: document closed, page watchers stopped, canvases emptied', w.log.destroyed === 1 && w.log.observers.length > 0 && w.log.observers.every((io) => io.off) && live.length > 0 && live.every((c) => c.width === 0),
      JSON.stringify({ destroyed: w.log.destroyed, off: w.log.observers.map((io) => io.off) }));
    ok('nothing replaced the app window, and nothing says "download"', w.stayedPut() && !saysDownload(w));
    w.tap(w.doc.getElementById('nbdv-close'));
    await settle();
    ok("the viewer's Close still works", !w.viewerOpen());
  });
  await scene(async () => {
    const w = world({ dpr: 1 });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    ok('on a 1x screen the page is drawn at 1x', w.log.drawn[0] && w.log.drawn[0].canvas.width === 360, w.log.drawn[0] && w.log.drawn[0].canvas.width);
    w.key('Escape');
    await settle();
    ok('Escape closes the preview and leaves the viewer open', !w.sheet() && w.viewerOpen());
    w.tap(w.btn('Preview PDF'));
    await settle();
    ok('a second Preview opens at once, without making the PDF again', !!w.sheet() && w.log.builds.length === 1, w.log.builds.length);
    w.tap(w.button('Back'));
    w.tap(w.btn('Share PDF'));
    await settle();
    ok('...and Share PDF after a preview shares that same PDF at once', w.log.shares.length === 1 && w.log.builds.length === 1, JSON.stringify({ shares: w.log.shares.length, builds: w.log.builds.length }));
  });
  await scene(async () => {
    const w = world({ pdfjs: 'slow', build: { ms: 1000 } });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2750);
    ok('while the PDF is being made: "Preparing PDF…" stays on screen', w.pill().on && w.pill().text === 'Preparing PDF…' && !w.sheet(), JSON.stringify(w.pill()));
    await w.pass(750);
    ok('while the pages are on their way the sheet says so in plain words', !!w.sheet() && /Getting the pages ready/.test(w.pageLine()) && w.pill().on === false, w.pageLine());
    w.tap(w.button('Back'));
    w.pdfjsArrives();
    await settle();
    ok('Back before the pages arrive: nothing is drawn afterwards', w.log.drawn.length === 0 && !w.sheet() && w.viewerOpen());
  });
  await scene(async () => {
    const w = world({ fetch: serverSays(FROM_SERVER) });
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Preview PDF'));
    await w.pass(500);
    const given = w.log.opened[0] && w.log.opened[0].data;
    ok("a document with a server PDF: the preview shows the server's own pages", !!w.sheet() && !!given && Buffer.from(given).toString('latin1') === FROM_SERVER && w.log.builds.length === 0 && w.stayedPut());
  });
  await scene(async () => {
    // pdf.js cannot load at all. (The real loader is left in place here: this test window cannot import modules.)
    const w = world({ pdfjs: 'real' });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    const sheet = w.sheet();
    ok('the page drawer cannot load: the sheet says so and points at Share PDF', !!sheet && /The pages can’t be shown here\. Tap Share PDF/.test(w.pagesArea().textContent), w.pagesArea() && w.pagesArea().textContent);
    const shareInSheet = sheet && sheet.querySelectorAll('button').filter((b) => b.textContent === 'Share PDF')[0];
    if (shareInSheet) w.tap(shareInSheet);
    await settle();
    ok('...Share PDF on the sheet still sends the PDF', w.log.shares.length === 1 && !!w.sharedFile());
    ok('...and the PDF is never opened in a window, navigated to or downloaded', w.stayedPut());
    w.tap(w.button('Back'));
    await settle();
    ok('...Back returns to the viewer', !w.sheet() && w.viewerOpen());
  });
  await scene(async () => {
    const w = world({ pdfjs: 'fails' });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    ok('the page drawer fails to arrive: the same plain line', !!w.sheet() && /The pages can’t be shown here/.test(w.pagesArea().textContent) && w.stayedPut(), w.pagesArea() && w.pagesArea().textContent);
  });
  await scene(async () => {
    const w = world({ badPages: [1] });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    ok('the first page cannot be drawn: the same plain line, and the PDF is let go of', !!w.sheet() && /The pages can’t be shown here/.test(w.pagesArea().textContent) && w.log.destroyed === 1 && w.pageBoxes().length === 0,
      w.pagesArea() && w.pagesArea().textContent);
  });
  await scene(async () => {
    const w = world({ badPages: [2] });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    const boxes = w.pageBoxes();
    w.scroll(boxes[1], true);
    w.scroll(boxes[2], true);
    await settle();
    ok('one later page cannot be drawn: that box says so, the rest are drawn', boxes.length === 3 && /can’t be shown/.test(boxes[1].textContent) && boxes[2].querySelectorAll('canvas').length === 1 && boxes[0].querySelectorAll('canvas').length === 1,
      boxes[1] && boxes[1].textContent);
  });
  await scene(async () => {
    const w = world({ canShare: false });
    w.openDoc();
    w.tap(w.btn('Preview PDF'));
    await w.pass(2500);
    ok('a phone that cannot share files can still preview', !!w.sheet() && w.log.drawn.length === 1 && !!w.button('Back'));
  });

  // ════════════════════════════════════════════════════════════════════════
  section('Installed iPhone — Print can never open a window');
  await scene(async () => {
    // Whatever the footer shows: here it was built before the app knew it was installed.
    const w = world({ flagLate: true });
    w.openDoc();
    const print = w.btn('Print');
    w.win._iosApp = true;
    w.tap(print);
    await w.pass(3500);
    ok('a Print tap in the installed iPhone app opens no window', w.log.windows.length === 0, JSON.stringify(w.log.windows));
    ok('...it hands the PDF to the share sheet (which has Print)', w.log.shares.length === 1 && !!w.sharedFile(), w.log.shares.length);
  });

  // ════════════════════════════════════════════════════════════════════════
  section('Everywhere else — Download PDF and Print are what they were');
  for (const platform of ['desktopTab', 'desktopApp', 'macDockApp', 'androidApp', 'iphoneTab']) {
  await scene(async () => {
    const w = world({ platform });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    const first = w.pill().text;
    await w.pass(1000);
    const second = w.pill().text;
    await w.pass(1500);
    ok(platform + ': Download PDF makes the PDF and downloads it, once', w.log.builds.length === 1 && w.log.builds[0].kind === 'save' && w.log.linkClicks.length === 1
      && w.log.linkClicks[0].download === 'Smith-Estimate.pdf', JSON.stringify({ builds: w.log.builds.map((b) => b.kind), clicks: w.log.linkClicks.length }));
    ok(platform + ': the status reads "Loading PDF engine…", "Generating PDF...", "✓ PDF downloaded"', first === 'Loading PDF engine…' && second === 'Generating PDF...' && w.pill().text === '✓ PDF downloaded',
      JSON.stringify([first, second, w.pill().text]));
    ok(platform + ': the toast reads "✓ PDF saved to downloads"', w.log.toasts.length === 1 && w.log.toasts[0].msg === '✓ PDF saved to downloads' && w.log.toasts[0].kind === 'success', JSON.stringify(w.log.toasts));
    ok(platform + ': no share sheet, no card, no window', w.log.shares.length === 0 && w.log.refusedShares === 0 && w.dialogs().length === 0 && w.log.windows.length === 0);
    // The share tools are the installed iPhone app's: nobody else pays for them on the way to a download.
    ok(platform + ': the share tools (file-handoff.js) are never fetched', w.asked('file-handoff') === 0, JSON.stringify(w.log.scripts));
  });
  }
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok('the page set-up handed to the PDF engine is unchanged', JSON.stringify(w.log.builds[0] && w.log.builds[0].opt) === JSON.stringify({
      margin: [10, 10, 10, 10], filename: 'Smith-Estimate.pdf', image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#fff' }, jsPDF: { unit: 'mm', format: 'letter', orientation: 'portrait' },
    }) && w.log.builds[0].html === PLAIN, JSON.stringify(w.log.builds[0] && w.log.builds[0].opt));
    ok('the page drawer is never fetched', w.log.pdfjsLoads === 0);
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok('a second Download PDF makes and downloads it again (as today)', w.log.builds.length === 2 && w.log.linkClicks.length === 2, w.log.builds.length);
  });
  await scene(async () => {
    // The PDF engine is already on the page (the customer page's estimate export loads it): as today, no "Loading" line.
    const w = world({ platform: 'desktopTab' });
    w.openDoc();
    await w.win.ScriptLoader.loadBundle('pdfexport');
    await settle();
    const said = [];
    const flash = w.win.NBDDocViewer.flashStatus;
    w.tap(w.btn('Download PDF'));
    said.push(w.pill().text);
    await w.pass(250);
    said.push(w.pill().text);
    await w.pass(2500);
    said.push(w.pill().text);
    ok('desktop, PDF engine already loaded: the status goes straight to "Generating PDF..." (no "Loading PDF engine…")', typeof flash === 'function' && said.join('|') === '|Generating PDF...|✓ PDF downloaded', JSON.stringify(said));
    ok('...and the PDF is downloaded once', w.log.builds.length === 1 && w.log.linkClicks.length === 1, w.log.builds.length);
  });
  for (const platform of ['desktopTab', 'androidApp', 'iphoneTab']) {
  await scene(async () => {
    const w = world({ platform, fetch: serverSays(FROM_SERVER) });
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Download PDF'));
    ok(platform + ': a document with a server PDF opens it in a new tab, inside the click', w.log.windows.length === 1 && w.log.windows[0][0] === SERVER_PDF && w.log.windows[0][1] === '_blank' && w.log.windows[0][2] === 'noopener',
      JSON.stringify(w.log.windows));
    ok(platform + ': ...with the status "✓ Opening PDF…"', w.pill().text === '✓ Opening PDF…', w.pill().text);
    await w.pass(1000);
    ok(platform + ': ...and nothing is fetched or built for it (no PDF engine)', w.log.fetched.length === 0 && w.asked('/assets/vendor/') === 0 && w.log.builds.length === 0, JSON.stringify(w.log.scripts));
  });
  }
  await scene(async () => {
    const w = world({ platform: 'desktopTab', build: { fails: true } });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok('desktop, a PDF that cannot be made: the same message as today', w.pill().text === 'PDF failed' && w.log.toasts.length === 1 && w.log.toasts[0].msg === 'PDF failed: canvas too large' && w.log.toasts[0].kind === 'error',
      w.pill().text + ' ' + JSON.stringify(w.log.toasts));
    ok("...and the PDF engine's see-through cover no longer stays over the page", w.covers().length === 0, w.covers().length);
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab', script: (path) => (/html2pdf/.test(path) ? 'fail' : '') });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    await w.pass(1000);
    ok('desktop, the PDF engine did not load: the same message as today', w.pill().text === 'PDF engine unavailable'
      && w.log.toasts.length === 1 && w.log.toasts[0].msg === 'PDF engine failed to load — check your connection and try again.', w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc();
    w.tap(w.btn('Print'));
    await w.pass(1000);
    ok('desktop: Print still asks the frame to print, then tries its second window', w.log.posted.some((m) => m && m.__nbdv === 'print') && w.log.windows.length === 1 && w.log.windows[0][0] === '' && w.log.shares.length === 0,
      JSON.stringify({ posted: w.log.posted, windows: w.log.windows }));
  });

  // ════════════════════════════════════════════════════════════════════════
  // The PDF buttons' code used to be part of the viewer, so it was on the page from start-up and Download PDF
  // worked with no signal once the PDF engine had been used. Now that it is a separate file, it is fetched ahead
  // of the first tap, so the browser has it (and the offline store keeps it) before anyone can tap with no signal.
  section('The PDF buttons work with no signal: their code is fetched ahead of the first tap');
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    await w.pass(3750);
    ok('nothing is fetched while the page is starting up', w.log.scripts.length === 0, JSON.stringify(w.log.scripts));
    await w.pass(500);
    ok('a few seconds after start-up the PDF buttons\' code is fetched, once, with no tap', w.asked('nbd-doc-viewer-export') === 1, JSON.stringify(w.log.scripts));
    ok('...and nothing else: not the PDF engine, not the page drawer, not the share tools', w.log.scripts.length === 1 && w.log.pdfjsLoads === 0, JSON.stringify(w.log.scripts));
    w.openDoc();
    await w.pass(1000);
    ok('...and opening a document does not fetch it again', w.asked('nbd-doc-viewer-export') === 1, JSON.stringify(w.log.scripts));
  });
  for (const platform of ['desktopTab', 'androidApp']) {
  await scene(async () => {
    // The signal goes after the page has loaded. The PDF engine is in the browser's offline store (it was used
    // before); nothing else can be fetched any more.
    let signal = true;
    const w = world({ platform, script: (path) => (!signal && path.indexOf('/assets/vendor/') === -1 ? 'fail' : '') });
    await w.pass(4500);
    signal = false;
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok(platform + ': signal lost after the page loaded: Download PDF still makes the PDF and downloads it', w.log.builds.length === 1 && w.log.builds[0].kind === 'save' && w.log.linkClicks.length === 1
      && w.pill().text === '✓ PDF downloaded', JSON.stringify({ builds: w.log.builds.length, pill: w.pill().text, toasts: w.log.toasts, scripts: w.log.scripts }));
  });
  }
  await scene(async () => {
    let signal = true;
    const w = world({ platform: 'desktopTab', script: (path) => (!signal && path.indexOf('/assets/vendor/') === -1 ? 'fail' : '') });
    w.openDoc();
    await w.pass(250);
    ok('a document opened in the first seconds fetches the PDF buttons\' code then, without waiting', w.asked('nbd-doc-viewer-export') === 1, JSON.stringify(w.log.scripts));
    signal = false;
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok('...so losing signal with the document open does not stop Download PDF', w.log.builds.length === 1 && w.log.linkClicks.length === 1, JSON.stringify({ pill: w.pill().text, toasts: w.log.toasts }));
    await w.pass(4000);
    ok('...and it is fetched once in all', w.asked('nbd-doc-viewer-export') === 1, JSON.stringify(w.log.scripts));
  });
  await scene(async () => {
    // No signal at start-up, signal back by the time of the tap: the early fetch failing must not spoil the tap.
    const w = world({ platform: 'desktopTab', script: (path, nth) => (/nbd-doc-viewer-export/.test(path) && nth === 1 ? 'fail' : '') });
    await w.pass(4500);
    ok('no signal at start-up: the early fetch fails and nothing is said', w.asked('nbd-doc-viewer-export') === 1 && w.log.toasts.length === 0 && !w.pill().on, JSON.stringify(w.log.toasts));
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    await w.pass(2500);
    ok('...and Download PDF, with signal back, asks again and downloads', w.asked('nbd-doc-viewer-export') >= 2 && w.log.builds.length === 1 && w.log.linkClicks.length === 1,
      JSON.stringify({ scripts: w.log.scripts, pill: w.pill().text }));
  });
  await scene(async () => {
    const w = world();
    await w.pass(4500);
    ok('installed iPhone: the PDF buttons\' code is fetched ahead of the first tap too', w.asked('nbd-doc-viewer-export') === 1 && w.log.pdfjsLoads === 0 && w.asked('/assets/vendor/') === 0, JSON.stringify(w.log.scripts));
    w.openDoc();
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('...and Share PDF then shares the file as before', w.log.shares.length === 1 && !!w.sharedFile() && w.stayedPut(), JSON.stringify({ shares: w.log.shares.length }));
  });

  // ════════════════════════════════════════════════════════════════════════
  // The document on screen changes while a PDF tap is still waiting (for the PDF engine, or for the signature pad).
  // Everywhere but the installed iPhone app this is what it was before the PDF code moved: the tap carries on with
  // whatever document is on screen by then. In the installed iPhone app nothing is made for a document that is no
  // longer on screen, and nothing pops up over the new one.
  const OTHER = '<!doctype html><html><body><p>Invoice for Jones</p></body></html>';
  section('Another document opens while a PDF tap is still waiting');
  for (const platform of ['desktopTab', 'desktopApp', 'macDockApp', 'androidApp', 'iphoneTab']) {
  await scene(async () => {
    const w = world({ platform });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
    await w.pass(2500);
    ok(platform + ': another document opened right after the tap: the one on screen is downloaded, under its own name (as before)', w.log.builds.length === 1 && w.log.builds[0].kind === 'save'
      && w.log.builds[0].html === OTHER && w.log.linkClicks.length === 1 && w.log.linkClicks[0].download === 'Jones-Invoice.pdf', JSON.stringify({ builds: w.log.builds.map((b) => b.html), pill: w.pill().text }));
    ok(platform + ': ...and it says so', w.pill().text === '✓ PDF downloaded' && w.log.toasts.length === 1 && w.log.toasts[0].msg === '✓ PDF saved to downloads', w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  }
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc({ html: TO_SIGN });
    await w.win.ScriptLoader.loadBundle('pdfexport');
    w.tap(w.btn('Download PDF'));
    await w.pass(1000);                                   // waiting for the signature pad, which never answers
    w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
    await w.pass(5000);
    ok('desktop: another document opened while the signature pad was being asked: nothing is made for either, and no message about a signature box appears over the new one',
      w.log.builds.length === 0 && w.log.linkClicks.length === 0 && w.log.toasts.length === 0 && w.pill().text !== NO_PAD, JSON.stringify({ builds: w.log.builds.map((b) => b.html), pill: w.pill().text, toasts: w.log.toasts }));
  });
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.openDoc();
    w.tap(w.btn('Download PDF'));
    w.win.NBDDocViewer.close();
    await w.pass(2500);
    ok('desktop: the viewer closed right after the tap: nothing is made, and the status reads "PDF failed: empty document" (as before)', w.log.builds.length === 0 && w.log.linkClicks.length === 0
      && w.pill().text === 'PDF failed: empty document' && w.log.toasts.length === 0, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
  });
  await scene(async () => {
    const w = world({ fetch: serverSays(FROM_SERVER) });
    w.openDoc({ url: SERVER_PDF });
    w.tap(w.btn('Share PDF'));
    w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
    await w.pass(8000);
    ok('installed iPhone: another document opened right after the tap: no PDF is fetched or made for the one that left the screen', w.log.builds.length === 0 && w.log.fetched.length === 0,
      JSON.stringify({ builds: w.log.builds.map((b) => b.html), fetched: w.log.fetched }));
    ok('...nothing pops up over the new document, and no status stays', w.log.shares.length === 0 && w.log.refusedShares === 0 && w.dialogs().length === 0 && !w.pill().on && w.stayedPut(), JSON.stringify(w.pill()));
    w.tap(w.btn('Share PDF'));
    await w.pass(2500);
    ok('...and Share PDF on the new document shares the new document', w.log.shares.length === 1 && !!w.sharedFile() && w.sharedFile().name === 'Jones-Invoice.pdf' && w.log.builds.length === 1 && w.log.builds[0].html === OTHER,
      JSON.stringify({ shares: w.log.shares.length, builds: w.log.builds.map((b) => b.html) }));
  });
  await scene(async () => {
    const w = world();
    w.openDoc({ html: TO_SIGN });
    await w.pass(500);
    w.tap(w.btn('Share PDF'));
    await w.pass(1000);                                   // waiting for the signature pad, which never answers
    w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
    await w.pass(8000);
    ok('installed iPhone: another document opened while the signature pad was being asked: no PDF is made', w.log.builds.length === 0, JSON.stringify(w.log.builds.map((b) => b.html)));
    ok('...nothing pops up (no message about the old document\'s signature box either), and no status stays', w.log.shares.length === 0 && w.log.refusedShares === 0 && w.dialogs().length === 0 && w.log.toasts.length === 0 && !w.pill().on && w.stayedPut(),
      JSON.stringify({ pill: w.pill(), toasts: w.log.toasts }));
  });

  // Save and Print follow the same rule as Download PDF: the message about a silent signature box belongs to the
  // document it was asked about. Closed, or another document opened, before the 3 seconds are up: no message and no
  // toast over what is on screen now. With the document still open the message still appears.
  for (const action of ['Save to Customer', 'Print']) {
    for (const how of ['the viewer closes', 'another document opens', 'the document stays open']) {
      await scene(async () => {
        const w = world({ platform: 'desktopTab' });
        const saved = [];
        w.openDoc({ html: TO_SIGN, onSave: (ctx) => { saved.push(ctx.html); } });
        w.tap(w.btn(action));
        await w.pass(1000);                                 // waiting for the signature pad, which never answers
        if (how === 'the viewer closes') w.win.NBDDocViewer.close();
        else if (how === 'another document opens') w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
        await w.pass(2500);                                 // 3.5 seconds after the tap
        const said = w.log.toasts.filter((t) => t.msg === NO_PAD).length;
        if (how === 'the document stays open') {
          ok(action + ' (' + how + '): the message appears, in the status and as an error toast', said === 1 && w.log.toasts[0].kind === 'error' && w.pill().text === NO_PAD, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
        } else {
          ok(action + ' (' + how + '): no message over what is on screen now, in the status or as a toast', said === 0 && w.log.toasts.length === 0 && w.pill().text !== NO_PAD, w.pill().text + ' ' + JSON.stringify(w.log.toasts));
        }
        ok(action + ' (' + how + '): nothing is saved or printed', saved.length === 0 && !w.log.posted.some((m) => m && m.__nbdv === 'print') && w.log.windows.length === 0, JSON.stringify({ saved: saved.length, posted: w.log.posted, windows: w.log.windows.length }));
      });
    }
  }

  // An older export file (cached on the phone) can lack forget(): the viewer opens, opens another document and
  // closes all the same. Calls run back to back so the export file the viewer asks for cannot arrive in between.
  await scene(async () => {
    const w = world({ platform: 'desktopTab' });
    w.win.NBDDocViewerExport = { pdf() {} };
    let threw = '';
    let opened = false;
    try {
      w.openDoc();
      w.openDoc({ html: OTHER, title: 'Jones Invoice', filename: 'Jones-Invoice.pdf' });
      opened = w.viewerOpen();
      w.win.NBDDocViewer.close();
    } catch (e) { threw = String((e && e.message) || e); }
    ok('an export object with no forget(): the viewer opens, opens another document and closes without an error', threw === '' && opened && !w.viewerOpen(), threw + ' ' + opened);
    await settle();
    ok('...and nothing was logged or left unhandled', w.log.errors.length === 0 && stray.length === 0, JSON.stringify(w.log.errors));
  });

  ok('nothing was left unhandled along the way', stray.length === 0, stray.map((e) => (e && e.stack) || String(e)).join('\n'));
  finished = true;
  T.done();
})();
