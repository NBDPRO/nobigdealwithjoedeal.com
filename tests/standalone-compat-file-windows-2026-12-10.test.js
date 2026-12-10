/**
 * tests/standalone-compat-file-windows-2026-12-10.test.js — in the installed
 * iPhone app a file never takes over the app's only window.
 *
 * docs/pro/js/standalone-compat.js keeps window.open() and tapped links inside
 * the installed app. It let three things through that an iPhone / iPad Home
 * Screen app cannot come back from (one window, no browser bar; the owner had
 * to force close the CRM, 2026-12):
 *   - window.open() of a blob: or data: address went to the browser's own open
 *   - a same-site address that is a file (…/guide.pdf) became a navigation of
 *     the app window
 *   - a tapped download link was left to the browser
 *   - a tapped plain link to a same-site file (no download attribute) became a
 *     navigation of the app window, and so did a same-site address with no
 *     file extension that still answers with a file (/assets/…/LICENSE, /api/…)
 * On that platform only, each now goes to the file net (file-handoff.js, which
 * this file loads at start-up) and no window opens. Installed apps on Android
 * and desktop, and every ordinary browser tab, behave exactly as before.
 *
 * Behaviour test: the real file runs in a fake window that records what it
 * asks the browser to do; nothing here reads its text. The last section runs
 * the real file-handoff.js beside it. It cannot show what an iPhone then does
 * with a share request: that needs a real phone.
 *
 * Zero deps. Run: node tests/standalone-compat-file-windows-2026-12-10.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const T = K.suite('INSTALLED iPHONE APP — a file never replaces the app window');
const { ok, section } = T;

const COMPAT = 'docs/pro/js/standalone-compat.js';
const NET = 'docs/pro/js/file-handoff.js';
const ORIGIN = 'https://app.test';
const PAGE = '/pro/dashboard';
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const textOf = async (blob) => Buffer.from(await blob.arrayBuffer()).toString('latin1');

const PLATFORMS = {
  iphone: { standalone: true, touch: 5, displayMode: true, label: 'installed iPhone app' },
  ipad: { standalone: true, touch: 5, displayMode: true, label: 'installed iPad app' },
  android: { standalone: undefined, touch: 5, displayMode: true, label: 'installed Android app' },
  desktopApp: { standalone: undefined, touch: 0, displayMode: true, label: 'installed desktop app' },
  macDock: { standalone: true, touch: 0, displayMode: true, label: 'a Mac app with no touch screen' },
  iphoneTab: { standalone: false, touch: 5, displayMode: false, label: 'iPhone Safari tab' },
  tab: { standalone: undefined, touch: 0, displayMode: false, label: 'desktop browser tab' },
};

/**
 * A fake window with the real standalone-compat.js loaded.
 *   o.platform   a PLATFORMS key (default iphone)
 *   o.net        'spy' (default): the two net hooks exist and record their calls
 *                'none': file-handoff.js has not arrived, the hooks are missing
 *                'real': the real file-handoff.js is loaded after it, as the injected tag would
 */
function world(o) {
  o = o || {};
  const p = PLATFORMS[o.platform || 'iphone'];
  const net = o.net || 'spy';
  const dom = K.makeDom();
  const clock = K.fakeClock(Date.UTC(2026, 11, 10, 15, 0, 0));
  const log = { native: [], went: [], openBlob: [], anchors: [], shares: [], viewer: [], nativeClicks: [], fetched: [] };

  class Base extends dom.El {
    click() { log.nativeClicks.push(this); }
    dispatchEvent() { log.nativeClicks.push(this); return true; }
  }
  class HTMLAnchorElement extends Base {
    constructor() { super('a'); }
    get href() { return this.getAttribute('href') || ''; }
    set href(v) { this.setAttribute('href', v); }
    get download() { return this.getAttribute('download') || ''; }
    set download(v) { this.setAttribute('download', v); }
  }
  const makeEl = dom.document.createElement;
  dom.document.createElement = (t) => (String(t).toLowerCase() === 'a' ? new HTMLAnchorElement() : makeEl(t));

  let n = 0;
  class FakeURL extends URL {
    static createObjectURL() { return 'blob:' + ORIGIN + '/' + (++n); }
    static revokeObjectURL() {}
  }
  const navigator = {
    standalone: p.standalone, maxTouchPoints: p.touch,
    share: (data) => { log.shares.push(data); return Promise.resolve(); },
    canShare: (data) => !!(data && data.files && data.files.length),
  };
  const location = { origin: ORIGIN };
  Object.defineProperty(location, 'href', { get: () => ORIGIN + PAGE, set: (v) => { log.went.push(String(v)); } });
  location.assign = location.replace = (v) => { log.went.push(String(v)); };

  const NATIVE_WINDOW = { closed: false };   // what the browser's own window.open hands back
  const nativeOpen = function (url, target, features) { log.native.push([url, target, features]); return NATIVE_WINDOW; };
  const globals = {
    console: { log() {}, warn() {}, error() {} },
    document: dom.document, navigator, location, HTMLAnchorElement,
    URL: FakeURL, Blob, File, atob, DOMException,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    matchMedia: () => ({ matches: !!p.displayMode }),
    innerHeight: 800, addEventListener() {},
    open: nativeOpen,
    fetch: (url) => { log.fetched.push(String(url)); return Promise.reject(new TypeError('offline')); },
    NBDDocViewer: { open: (opts) => { log.viewer.push(opts); } },
  };
  if (net === 'spy') {
    globals._nbdOpenBlob = (address) => { log.openBlob.push(address); };
    globals._nbdHandOffAnchor = (a) => { log.anchors.push(a); };
  }
  const win = K.loadInVm(net === 'real' ? [COMPAT, NET] : COMPAT, globals);
  const doc = dom.document;
  const link = (href, download) => {
    const a = doc.createElement('a');
    a.setAttribute('href', href);
    if (download != null) a.setAttribute('download', download);
    doc.body.appendChild(a);
    return a;
  };
  return {
    win, self: vm.runInContext('window', win), dom, doc, log, clock, link, nativeOpen, NATIVE_WINDOW, FakeURL,
    scripts: () => doc.querySelectorAll('script').map((s) => String(s.src || s.getAttribute('src') || '')),
    tap: (el) => K.fire(dom, el, 'click'),
    /** Nothing that could replace the app window was asked for. */
    stayedPut: () => log.native.length === 0 && log.went.length === 0 && log.nativeClicks.length === 0,
  };
}

const BLOB = 'blob:' + ORIGIN + '/3f2a9c1e-0000-4000-8000-000000000001';
const DATA_HTML = 'data:text/html;charset=utf-8,%3Ch1%3EEstimate%3C%2Fh1%3E';
const DATA_PDF = 'data:application/pdf;base64,JVBERi0xLjc=';

let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAILED: the suite stopped before its end (a promise never settled)'); process.exitCode = 1; } });

(async () => {
  // ════════════════════════════════════════════════════════════════════════
  section('which platform counts: window._iosApp, and the net is loaded there only');
  for (const key of ['iphone', 'ipad']) {
    const w = world({ platform: key, net: 'none' });
    const tags = w.scripts().filter((s) => /file-handoff\.js/.test(s));
    ok(PLATFORMS[key].label + ': window._iosApp is true', w.win._iosApp === true, String(w.win._iosApp));
    ok(PLATFORMS[key].label + ': file-handoff.js is added to the page once, from /pro/js/', tags.length === 1 && /^\/pro\/js\/file-handoff\.js\?v=\w+$/.test(tags[0]), JSON.stringify(w.scripts()));
    ok(PLATFORMS[key].label + ': ...and that address is a real file', tags.length === 1 && K.exists('docs' + tags[0].split('?')[0]));
  }
  for (const key of ['android', 'desktopApp', 'macDock', 'iphoneTab', 'tab']) {
    const w = world({ platform: key, net: 'none' });
    ok(PLATFORMS[key].label + ': window._iosApp is not true and no script is added', !w.win._iosApp && w.scripts().length === 0, String(w.win._iosApp) + ' ' + JSON.stringify(w.scripts()));
  }
  ok('an installed app that is not an iPhone / iPad says so with false (not just "unset")', world({ platform: 'android' }).win._iosApp === false);

  // ════════════════════════════════════════════════════════════════════════
  section('installed iPhone: window.open() of a file never opens a window');
  for (const [what, address] of [['a blob: address', BLOB], ['a data: page', DATA_HTML], ['a data: PDF', DATA_PDF]]) {
    const w = world();
    const r = w.win.open(address, '_blank', 'noopener');
    ok(what + ' does not reach the browser open and does not move the app', w.stayedPut(), JSON.stringify([w.log.native, w.log.went]));
    ok(what + ' goes to the net, once, as given', w.log.openBlob.length === 1 && w.log.openBlob[0] === address, JSON.stringify(w.log.openBlob));
    ok(what + ': the caller gets null (no window)', r === null, String(r));
  }
  {
    const w = world();
    w.win.open('BLOB:' + ORIGIN + '/x');
    w.win.open(BLOB);
    ok('with no target or features, and in capitals, the same holds', w.stayedPut() && w.log.openBlob.length === 2, JSON.stringify(w.log));
  }
  {
    const w = world({ net: 'none' });
    let r = 'unset';
    let threw = null;
    try { r = w.win.open(BLOB, '_blank'); w.win.open(DATA_HTML, '_blank'); } catch (e) { threw = e; }
    ok('before file-handoff.js has arrived a file window is still refused: null, no error, nothing opened', !threw && r === null && w.stayedPut(), String(threw || r));
  }

  section('installed iPhone: a same-site address that is a file is not turned into a page change');
  for (const [given, resolved] of [
    ['files/guide.pdf', ORIGIN + '/pro/files/guide.pdf'],
    ['/assets/docs/warranty.PDF?dl=1', ORIGIN + '/assets/docs/warranty.PDF?dl=1'],
    [ORIGIN + '/exports/leads.csv#top', ORIGIN + '/exports/leads.csv#top'],
    ['/assets/photos/roof.jpg', ORIGIN + '/assets/photos/roof.jpg'],
  ]) {
    const w = world();
    const r = w.win.open(given, '_blank');
    ok(given + ' leaves the app where it is and opens no window', w.stayedPut(), JSON.stringify([w.log.native, w.log.went]));
    ok(given + ' goes to the net as a full address', w.log.openBlob.join() === resolved && r === null, JSON.stringify(w.log.openBlob));
  }
  {
    const w = world({ net: 'none' });
    const r = w.win.open('/assets/docs/warranty.pdf', '_blank');
    ok('...and is refused the same way before file-handoff.js has arrived', r === null && w.stayedPut());
  }

  section('installed iPhone: a same-site address under /assets/ or /api/ is a file even with no extension');
  for (const [given, resolved] of [
    ['/assets/vendor/pdfjs/LICENSE', ORIGIN + '/assets/vendor/pdfjs/LICENSE'],
    ['/api/social-media?k=reel-1', ORIGIN + '/api/social-media?k=reel-1'],
    [ORIGIN + '/api/storm-report?lat=39.1&lon=-84.5', ORIGIN + '/api/storm-report?lat=39.1&lon=-84.5'],
  ]) {
    const w = world();
    const r = w.win.open(given, '_blank');
    ok(given + ' leaves the app where it is and opens no window', w.stayedPut(), JSON.stringify([w.log.native, w.log.went]));
    ok(given + ' goes to the net as a full address', w.log.openBlob.join() === resolved && r === null, JSON.stringify(w.log.openBlob));
  }
  {
    const w = world();
    w.win.open('/pro/assets/overview', '_blank');
    w.win.open('/pro/api/keys', '_blank');
    w.win.open('/apidocs', '_blank');
    ok('only at the top of the site: /pro/assets/…, /pro/api/… and /apidocs are still pages', w.log.went.join() === [ORIGIN + '/pro/assets/overview', ORIGIN + '/pro/api/keys', ORIGIN + '/apidocs'].join() && w.log.openBlob.length === 0,
      JSON.stringify([w.log.went, w.log.openBlob]));
  }

  section('installed iPhone: everything else is as it was');
  {
    const w = world();
    const r1 = w.win.open('how-to.html', '_blank');
    const r2 = w.win.open('/pro/customer.html?id=7', '_blank');
    const r3 = w.win.open('/pro/explore', '_blank');
    const r4 = w.win.open('/sign.htm', '_blank');
    const r5 = w.win.open('/pro/v1.2/customer', '_blank');
    const r6 = w.win.open('/pro/HOW-TO.HTML', '_blank');
    ok('a same-site page still opens in the app window',
      w.log.went.join() === [ORIGIN + '/pro/how-to.html', ORIGIN + '/pro/customer.html?id=7', ORIGIN + '/pro/explore', ORIGIN + '/sign.htm', ORIGIN + '/pro/v1.2/customer', ORIGIN + '/pro/HOW-TO.HTML'].join()
      && [r1, r2, r3, r4, r5, r6].every((r) => r === w.self) && w.log.native.length === 0 && w.log.openBlob.length === 0, JSON.stringify(w.log.went));
  }
  {
    const w = world();
    const r = w.win.open('https://maps.google.com/?q=1', '_blank', 'noopener');
    w.win.open('https://files.example.com/storm-report.pdf', '_blank');
    ok('another site, a file there included, still goes to the browser open with its arguments',
      w.log.native.length === 2 && w.log.native[0].join() === 'https://maps.google.com/?q=1,_blank,noopener' && w.log.native[1][0] === 'https://files.example.com/storm-report.pdf'
      && r === w.NATIVE_WINDOW && w.log.went.length === 0 && w.log.openBlob.length === 0, JSON.stringify(w.log.native));
  }
  {
    const w = world();
    const a = w.win.open('', '_blank');
    const b = w.win.open();
    const c = w.win.open('about:blank', '_blank', 'width=400');
    ok("window.open('') , window.open() and about:blank are left alone: the browser's own window comes back",
      a === w.NATIVE_WINDOW && b === w.NATIVE_WINDOW && c === w.NATIVE_WINDOW && w.log.native.length === 3
      && w.log.native[0][0] === '' && w.log.native[1][0] === undefined && w.log.native[2].join() === 'about:blank,_blank,width=400'
      && w.log.went.length === 0 && w.log.openBlob.length === 0, JSON.stringify(w.log.native));
  }
  {
    const w = world();
    w.win.open('tel:+15135550100');
    w.win.open('mailto:office@example.com');
    w.win.open('sms:+15135550100');
    ok('tel:, mailto: and sms: still go to the phone', w.log.native.map((x) => x[0]).join() === 'tel:+15135550100,mailto:office@example.com,sms:+15135550100' && w.log.went.length === 0);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('installed iPhone: a tapped download link goes to the net');
  for (const [what, href, download] of [
    ['a link with a download attribute', '/api/social-media?k=reel-1', 'reel.mp4'],
    ['a download link with an empty attribute', '/exports/leads.csv', ''],
    ['a blob: link', BLOB, null],
    ['a data: link', DATA_PDF, null],
  ]) {
    const w = world();
    const a = w.link(href, download);
    const ev = w.tap(a);
    ok(what + ': the browser does not follow it and the app does not move', ev.defaultPrevented === true && w.log.went.length === 0 && w.log.native.length === 0, JSON.stringify([ev.defaultPrevented, w.log.went]));
    ok(what + ': the net gets that link, once', w.log.anchors.length === 1 && w.log.anchors[0] === a);
  }
  {
    const w = world();
    const a = w.link('/api/social-media?k=reel-1', 'reel.mp4');
    const icon = w.doc.createElement('span');
    a.appendChild(icon);
    const ev = w.tap(icon);
    ok('a tap on the icon inside the link counts as a tap on the link', ev.defaultPrevented === true && w.log.anchors.length === 1 && w.log.anchors[0] === a);
  }
  {
    const w = world({ net: 'none' });
    let threw = null;
    let ev = null;
    try { ev = w.tap(w.link(BLOB, 'Estimate.pdf')); } catch (e) { threw = e; }
    ok('before file-handoff.js has arrived the download is still stopped (no error, nothing followed)', !threw && ev && ev.defaultPrevented === true && w.log.went.length === 0, String(threw));
  }
  // ════════════════════════════════════════════════════════════════════════
  section('installed iPhone: a tapped plain link to a same-site file goes to the net');
  for (const [given, resolved] of [
    ['/guides/pdf/hail-photo-baseline-sheet.pdf', ORIGIN + '/guides/pdf/hail-photo-baseline-sheet.pdf'],
    ['files/guide.PDF?dl=1', ORIGIN + '/pro/files/guide.PDF?dl=1'],
    [ORIGIN + '/assets/photos/roof.jpg', ORIGIN + '/assets/photos/roof.jpg'],
    ['/assets/vendor/zxing/LICENSE', ORIGIN + '/assets/vendor/zxing/LICENSE'],
    ['/api/social-media?k=reel-1', ORIGIN + '/api/social-media?k=reel-1'],
  ]) {
    const w = world();
    const ev = w.tap(w.link(given));
    ok(given + ': the browser does not follow it and the app does not move', ev.defaultPrevented === true && w.stayedPut(), JSON.stringify([ev.defaultPrevented, w.log.went]));
    ok(given + ': it goes to the net as a full address, once', w.log.openBlob.join() === resolved && w.log.anchors.length === 0, JSON.stringify(w.log.openBlob));
  }
  {
    const w = world();
    const a = w.link('/guides/pdf/hail-photo-baseline-sheet.pdf');
    a.setAttribute('target', '_blank');
    const ev = w.tap(a);
    ok('the same with target="_blank" on the link', ev.defaultPrevented === true && w.stayedPut() && w.log.openBlob.length === 1, JSON.stringify([w.log.went, w.log.openBlob]));
  }
  {
    const w = world({ net: 'none' });
    let threw = null;
    let ev = null;
    try { ev = w.tap(w.link('/guides/pdf/hail-photo-baseline-sheet.pdf')); } catch (e) { threw = e; }
    ok('before file-handoff.js has arrived the link is still stopped (no error, the app does not move)', !threw && ev && ev.defaultPrevented === true && w.stayedPut(), String(threw));
  }
  {
    const w = world();
    const evs = [w.tap(w.link('/pro/v1.2/customer')), w.tap(w.link('/sign.htm')), w.tap(w.link('/pro/HOW-TO.HTML')), w.tap(w.link('/pro/assets/overview'))];
    ok('links to same-site pages still open in the app window', evs.every((e) => e.defaultPrevented)
      && w.log.went.join() === [ORIGIN + '/pro/v1.2/customer', ORIGIN + '/sign.htm', ORIGIN + '/pro/HOW-TO.HTML', ORIGIN + '/pro/assets/overview'].join() && w.log.openBlob.length === 0, JSON.stringify(w.log.went));
  }

  {
    const w = world();
    const page = w.tap(w.link('customer.html?id=7'));
    const out = w.tap(w.link('https://example.com/a'));
    const hash = w.tap(w.link('#top'));
    const tel = w.tap(w.link('tel:+15135550100'));
    ok('ordinary links are as they were: a same-site page opens in the app, another site, #part and tel: are left to the browser',
      page.defaultPrevented && w.log.went.join() === ORIGIN + '/pro/customer.html?id=7'
      && !out.defaultPrevented && !hash.defaultPrevented && !tel.defaultPrevented && w.log.anchors.length === 0, JSON.stringify(w.log.went));
  }

  // ════════════════════════════════════════════════════════════════════════
  for (const key of ['android', 'desktopApp', 'macDock']) {
    section(PLATFORMS[key].label + ': unchanged');
    const w = world({ platform: key });
    const r1 = w.win.open(BLOB, '_blank', 'noopener');
    const r2 = w.win.open(DATA_HTML, '_blank');
    ok('blob: and data: windows still go to the browser open, arguments and result intact',
      r1 === w.NATIVE_WINDOW && r2 === w.NATIVE_WINDOW && w.log.native.length === 2 && w.log.native[0].join() === BLOB + ',_blank,noopener' && w.log.native[1][0] === DATA_HTML, JSON.stringify(w.log.native));
    const r3 = w.win.open('/assets/docs/warranty.pdf', '_blank');
    ok('a same-site file still opens in the app window, as before', w.log.went.join() === ORIGIN + '/assets/docs/warranty.pdf' && r3 === w.self, JSON.stringify(w.log.went));
    const evs = [w.tap(w.link('/api/social-media?k=reel-1', 'reel.mp4')), w.tap(w.link(BLOB)), w.tap(w.link(DATA_PDF))];
    ok('tapped download, blob: and data: links are left to the browser', evs.every((e) => !e.defaultPrevented) && w.log.went.length === 1);
    ok('the net is never called, even if its hooks exist', w.log.openBlob.length === 0 && w.log.anchors.length === 0);
    const w2 = world({ platform: key });
    const plain = w2.tap(w2.link('/guides/pdf/hail-photo-baseline-sheet.pdf'));
    w2.win.open('/assets/vendor/pdfjs/LICENSE', '_blank');
    ok('a plain link to a same-site file, and an /assets/ address with no extension, still open in the app window, as before', plain.defaultPrevented === true
      && w2.log.went.join() === [ORIGIN + '/guides/pdf/hail-photo-baseline-sheet.pdf', ORIGIN + '/assets/vendor/pdfjs/LICENSE'].join() && w2.log.openBlob.length === 0, JSON.stringify(w2.log.went));
  }

  for (const key of ['iphoneTab', 'tab']) {
    section(PLATFORMS[key].label + ' (not installed): nothing is patched');
    const w = world({ platform: key });
    ok("window.open is the browser's own", w.win.open === w.nativeOpen);
    const evs = [w.tap(w.link('/exports/leads.csv', 'leads.csv')), w.tap(w.link(BLOB)), w.tap(w.link('how-to.html'))];
    ok('no tapped link is touched', evs.every((e) => !e.defaultPrevented) && w.log.went.length === 0 && w.log.anchors.length === 0);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('installed iPhone, with the real file-handoff.js beside it: start to finish');
  {
    const w = world({ net: 'real' });
    ok('the net is on: both hooks are published', typeof w.win._nbdOpenBlob === 'function' && typeof w.win._nbdHandOffAnchor === 'function');

    const pdf = new Blob(['%PDF-1.7 sample'], { type: 'application/pdf' });
    const address = w.win.URL.createObjectURL(pdf);
    const r = w.win.open(address, '_blank');
    await settle();
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('a PDF opened "in a new tab" goes to the share sheet as a PDF file', r === null && w.log.shares.length === 1 && !!sent && sent.type === 'application/pdf' && /\.pdf$/.test(sent.name), sent && sent.name);
    ok('...with the same bytes', !!sent && (await textOf(sent)) === '%PDF-1.7 sample');
    ok('...and nothing replaced the app window', w.stayedPut() && w.log.viewer.length === 0);
  }
  {
    const w = world({ net: 'real' });
    const page = new Blob(['<h1>Inspection report</h1>'], { type: 'text/html' });
    const r = w.win.open(w.win.URL.createObjectURL(page), '_blank');
    await settle();
    ok('a built page opened "in a new tab" opens in the in-app document viewer instead',
      r === null && w.log.viewer.length === 1 && w.log.viewer[0].html === '<h1>Inspection report</h1>' && w.log.shares.length === 0 && w.stayedPut(), JSON.stringify(w.log.viewer));
  }
  {
    const w = world({ net: 'real' });
    const csv = new Blob(['name,phone\nSmith,555'], { type: 'text/csv' });
    const a = w.link(w.win.URL.createObjectURL(csv), 'leads.csv');
    const ev = w.tap(a);
    await settle();
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('a tapped download link shares its file under the name on the link', ev.defaultPrevented && w.log.shares.length === 1 && !!sent && sent.name === 'leads.csv' && sent.type === 'text/csv' && w.stayedPut(), sent && sent.name);
  }
  {
    const w = world({ net: 'real' });
    const a = w.doc.createElement('a');           // the hidden link ~25 export buttons build and click
    a.href = w.win.URL.createObjectURL(new Blob(['a,b'], { type: 'text/csv' }));
    a.download = 'jobs.csv';
    w.doc.body.appendChild(a);
    a.click();
    await settle();
    ok('a hidden download link clicked by code is shared too, and never followed', w.log.shares.length === 1 && w.log.shares[0].files[0].name === 'jobs.csv' && w.stayedPut());
  }

  {
    const w = world({ net: 'real' });
    const ev = w.tap(w.link('/guides/pdf/hail-photo-baseline-sheet.pdf'));
    await settle();
    await settle();
    const sent = w.log.shares[0] || {};
    ok('a tapped plain link to a same-site PDF: the file is asked for, and when it cannot be fetched its address goes to the share sheet', ev.defaultPrevented
      && w.log.fetched.join() === ORIGIN + '/guides/pdf/hail-photo-baseline-sheet.pdf' && w.log.shares.length === 1 && sent.url === ORIGIN + '/guides/pdf/hail-photo-baseline-sheet.pdf' && !sent.files,
      JSON.stringify([w.log.fetched, w.log.shares]));
    ok('...and the app window never moved', w.stayedPut(), JSON.stringify(w.log.went));
  }

  finished = true;
  T.done();
})();
