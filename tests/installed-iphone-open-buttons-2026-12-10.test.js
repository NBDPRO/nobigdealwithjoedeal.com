/**
 * tests/installed-iphone-open-buttons-2026-12-10.test.js — buttons outside the
 * document viewer that open a blank window and then point a file into it.
 *
 * The installed iPhone / iPad app has one window and no browser bar. "View" on
 * a filed PDF in a customer's document list (customer-documents.js) opened a
 * blank window in the tap and, once the server sent the signed link, pointed
 * it at the PDF; when the blank window was refused it pointed the app's own
 * window at the PDF: the dead end the owner reported (2026-12).
 * In the installed iPhone app (window._iosApp === true, set by
 * standalone-compat.js) it no longer asks for a blank window, and the app's
 * own window is never pointed at the file. The PDF opens in the in-app
 * document viewer, as a link: its footer there reads Share PDF and Preview PDF
 * (doc-viewer-installed-pdf suite). Every other platform does what it did.
 *
 * Behaviour test: the real file runs in a fake window that records what it
 * ASKS the browser to do. Nothing here reads its text. What an iPhone does
 * with a blank window was never established; this proves the app no longer
 * asks for one.
 *
 * Zero deps. Run: node tests/installed-iphone-open-buttons-2026-12-10.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('INSTALLED iPHONE APP — buttons that opened a blank window for a file');
const { ok, section } = T;

const DOCS_JS = 'docs/pro/js/customer-documents.js';
const LINK = 'https://storage.test/filed/NBD-500.pdf?X-Goog-Signature=abc';
const PAGE = 'https://app.test/pro/customer?id=lead-1';
// window._iosApp, as standalone-compat.js sets it: true in the installed iPhone app, false in other installed apps, unset in a tab.
const PLATFORMS = { iphoneApp: true, androidApp: false, desktopTab: undefined };
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

/** What a page asks its browser for: windows, changes of address, toasts. */
function recorder(o) {
  const log = { windows: [], tabs: [], navigations: [], viewer: [], toasts: [], calls: [] };
  const location = { origin: 'https://app.test' };
  Object.defineProperty(location, 'href', { get: () => PAGE, set: (v) => { log.navigations.push(String(v)); } });
  const open = (...a) => {
    log.windows.push(a);
    if (o.blankWindow === 'refused') return null;
    const tab = { closed: false, location: {}, wentTo: null, close() { tab.closed = true; } };
    Object.defineProperty(tab.location, 'href', { set: (v) => { tab.wentTo = String(v); } });
    log.tabs.push(tab);
    return tab;
  };
  return { log, location, open, showToast: (msg, kind) => { log.toasts.push({ msg: String(msg), kind }); } };
}

/**
 * The customer page's document list, with the real customer-documents.js.
 *   o.platform     a PLATFORMS key
 *   o.blankWindow  'refused' = window.open answers null
 *   o.server       'fails' | 'no link' (default: the signed link comes back)
 *   o.viewer       'missing' = the in-app document viewer is not on the page
 */
function customerPage(o) {
  const dom = K.makeDom();
  const doc = dom.document;
  const r = recorder(o);
  const globals = {
    console: { log() {}, warn() {}, error() {} },
    document: doc, location: r.location, navigator: {}, open: r.open, showToast: r.showToast,
    setTimeout, clearTimeout,
    _customerId: 'lead-1',
    _user: { uid: 'user-1' },
    _customerDocs: [{ id: 'doc-1', name: 'NBD-500 Smith Estimate', typeName: 'Estimate', pdfPath: 'documents/user-1/lead-1/nbd-500.pdf' }],
    _functions: {},
    _httpsCallable: (_fns, name) => (args) => {
      r.log.calls.push({ name, args });
      if (o.server === 'fails') return Promise.reject(new Error('unavailable'));
      return Promise.resolve({ data: { url: o.server === 'no link' ? '' : LINK } });
    },
    // Firestore, just enough for the list of signature requests: one finished request with a signed PDF on file.
    db: {},
    collection: (_db, name) => ({ name }),
    where: () => ({}),
    query: (c) => c,
    getDocs: (q) => Promise.resolve({
      docs: [], empty: true, size: 0,
      forEach(fn) { if (q && q.name === 'esign_envelopes') fn({ id: 'env-1', data: () => ({ status: 'completed', signedPath: 'esign/user-1/env-1/signed.pdf', title: 'Roof contract' }) }); },
    }),
  };
  if (o.viewer !== 'missing') globals.NBDDocViewer = { open: (opts) => { r.log.viewer.push(opts); } };
  if (PLATFORMS[o.platform] !== undefined) globals._iosApp = PLATFORMS[o.platform];
  const box = doc.createElement('div');
  box.id = 'esignEnvelopeList';
  doc.body.appendChild(box);
  const view = doc.createElement('button');
  view.setAttribute('data-doc-pdf', 'doc-1');
  view.textContent = 'View';
  doc.body.appendChild(view);
  const win = K.loadInVm([DOCS_JS], globals);
  return { win, doc, dom, log: r.log, view, tap: (el) => K.fire(dom, el, 'click') };
}

// A promise that never settles would end the run early and silently; make that a failure.
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAILED: the suite stopped before its end (a promise never settled)'); process.exitCode = 1; } });

(async () => {
  // ════════════════════════════════════════════════════════════════════════
  section('"View" on a filed PDF — installed iPhone app');
  {
    const p = customerPage({ platform: 'iphoneApp' });
    p.tap(p.view);
    ok('no blank window is asked for in the tap', p.log.windows.length === 0, JSON.stringify(p.log.windows));
    ok('the button reads "Opening…" while the link is fetched', p.view.textContent === 'Opening…' && p.view.disabled === true, p.view.textContent);
    await settle();
    ok('the server is asked for this document\'s link', p.log.calls.length === 1 && p.log.calls[0].name === 'getDocumentPdfUrl' && p.log.calls[0].args.leadId === 'lead-1' && p.log.calls[0].args.docId === 'doc-1',
      JSON.stringify(p.log.calls));
    ok('the PDF opens in the in-app document viewer, as a link', p.log.viewer.length === 1 && p.log.viewer[0].url === LINK && !p.log.viewer[0].html, JSON.stringify(p.log.viewer));
    ok('...under the document\'s own name, as a .pdf', p.log.viewer.length === 1 && p.log.viewer[0].title === 'Estimate' && p.log.viewer[0].filename === 'NBD-500 Smith Estimate.pdf', JSON.stringify(p.log.viewer));
    ok('the app\'s own window is never pointed at the PDF, and no window is opened', p.log.navigations.length === 0 && p.log.windows.length === 0, JSON.stringify({ nav: p.log.navigations, win: p.log.windows }));
    ok('the button is "View" again, with no error', p.view.textContent === 'View' && p.view.disabled === false && p.log.toasts.length === 0, p.view.textContent + ' ' + JSON.stringify(p.log.toasts));
  }
  {
    // The blank window is what an installed iPhone app may refuse; it is not even asked for, so the answer cannot matter.
    const p = customerPage({ platform: 'iphoneApp', blankWindow: 'refused' });
    p.tap(p.view);
    await settle();
    ok('a phone that refuses new windows: still the viewer, still no change of address', p.log.viewer.length === 1 && p.log.navigations.length === 0 && p.log.windows.length === 0,
      JSON.stringify({ viewer: p.log.viewer.length, nav: p.log.navigations }));
  }
  {
    const p = customerPage({ platform: 'iphoneApp', viewer: 'missing' });
    p.tap(p.view);
    await settle();
    ok('the viewer is not on the page: a plain error, and still no window and no change of address', p.log.toasts.length === 1 && p.log.toasts[0].kind === 'error' && /Could not open document/.test(p.log.toasts[0].msg)
      && p.log.navigations.length === 0 && p.log.windows.length === 0, JSON.stringify({ toasts: p.log.toasts, nav: p.log.navigations, win: p.log.windows }));
  }
  for (const server of ['fails', 'no link']) {
    const p = customerPage({ platform: 'iphoneApp', server });
    p.tap(p.view);
    await settle();
    ok('the server ' + (server === 'fails' ? 'call fails' : 'sends no link') + ': a plain error, nothing opened, the button is "View" again', p.log.toasts.length === 1 && p.log.toasts[0].kind === 'error'
      && p.log.viewer.length === 0 && p.log.navigations.length === 0 && p.log.windows.length === 0 && p.view.textContent === 'View', JSON.stringify(p.log.toasts));
  }

  // ════════════════════════════════════════════════════════════════════════
  section('"View" on a filed PDF — everywhere else, as it was');
  for (const platform of ['desktopTab', 'androidApp']) {
    const p = customerPage({ platform });
    p.tap(p.view);
    ok(platform + ': a blank tab is opened inside the click', p.log.windows.length === 1 && p.log.windows[0][0] === 'about:blank' && p.log.windows[0][1] === '_blank', JSON.stringify(p.log.windows));
    await settle();
    ok(platform + ': ...and pointed at the signed link once it comes back', p.log.tabs.length === 1 && p.log.tabs[0].wentTo === LINK && p.log.tabs[0].closed === false, p.log.tabs[0] && p.log.tabs[0].wentTo);
    ok(platform + ': the page itself stays where it is, and the in-app viewer is not used', p.log.navigations.length === 0 && p.log.viewer.length === 0, JSON.stringify(p.log.navigations));
  }
  {
    const p = customerPage({ platform: 'desktopTab', blankWindow: 'refused' });
    p.tap(p.view);
    await settle();
    ok('desktop, pop-ups blocked: the page goes to the signed link (as before)', p.log.navigations.length === 1 && p.log.navigations[0] === LINK && p.log.viewer.length === 0, JSON.stringify(p.log.navigations));
  }
  {
    const p = customerPage({ platform: 'desktopTab', server: 'fails' });
    p.tap(p.view);
    await settle();
    ok('desktop, the server call fails: the blank tab is closed and an error is shown (as before)', p.log.tabs.length === 1 && p.log.tabs[0].closed === true && p.log.toasts.length === 1 && p.log.toasts[0].kind === 'error',
      JSON.stringify(p.log.toasts));
  }

  finished = true;
  T.done();
})();
