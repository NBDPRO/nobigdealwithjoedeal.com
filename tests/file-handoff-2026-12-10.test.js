/**
 * tests/file-handoff-2026-12-10.test.js — a finished file never traps the
 * installed iPhone app.
 *
 * In an iPhone / iPad Home Screen app a file download, or a blob: page opened
 * "in a new tab", replaces the app's only window with the file and leaves no
 * way back (the owner's "Download PDF" report, 2026-12). docs/pro/js/
 * file-handoff.js (window.NBDFileHandoff) is the one place that hands a file
 * over: the phone's share sheet on that platform, today's plain download
 * everywhere else.
 *
 * Behaviour test. The real file runs in a fake window that records what it
 * ASKS the browser to do (share, download-link clicks, windows, navigations);
 * nothing here reads its text. It cannot show what an iPhone then does with
 * the request: that needs a real phone.
 *
 *   (a) trapped(): which platforms count
 *   (b) trapped: the file goes to the share sheet inside the tap
 *   (c) share refused: the "ready" card, whose button shares from its own tap
 *   (d) share sheet dismissed: a quiet cancel
 *   (e) trapped and files cannot be shared: a message, never a download
 *   (f) everywhere else: one download link, address kept 60 s; an address opens a tab
 *   (g) fetchFile: a File, or null, never a rejection
 *   (h) the net: programmatic download clicks and blob: windows are rerouted
 *   plus the "Preview PDF" seam (the page view itself is the second half)
 *
 * Zero deps. Run: node tests/file-handoff-2026-12-10.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const T = K.suite('FILE HAND-OFF — share sheet in the installed iPhone app, plain download everywhere else');
const { ok, section } = T;

const FILE = 'docs/pro/js/file-handoff.js';
const PDF_BYTES = '%PDF-1.7 sample';
const pdf = (name) => new File([PDF_BYTES], name || 'Smith-Estimate.pdf', { type: 'application/pdf' });
const refusal = (name) => new DOMException('refused', name);
const textOf = async (blob) => Buffer.from(await blob.arrayBuffer()).toString('latin1');
/** Let promise chains settle (no real timers are involved: the clock is fake). */
const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

const PLATFORMS = {
  iphoneApp: { standalone: true, touch: 5 },
  ipadApp: { standalone: true, touch: 5 },
  iphoneSafari: { standalone: false, touch: 5 },
  androidApp: { standalone: undefined, touch: 5, displayMode: true },
  desktop: { standalone: undefined, touch: 0 },
  macDockApp: { standalone: true, touch: 0 },
};

/**
 * A fake window with the real file-handoff.js loaded.
 *   o.platform   a PLATFORMS key (default iphoneApp)
 *   o.shares     what each navigator.share call does, in order: 'ok', an error name, or 'open' (the share sheet stays
 *                open until the test ends it: log.open[i].end(), or .fail(error)) (default: every call 'ok')
 *   o.canShare   false = canShare() says no; 'none' = no share API at all
 *   o.tapLive    false = navigator.userActivation.isActive is false
 *   o.fetch      (url) => Response-like | throws
 *   o.viewer     true = an in-app document viewer (window.NBDDocViewer) exists
 */
function world(o) {
  o = o || {};
  const p = PLATFORMS[o.platform || 'iphoneApp'];
  const dom = K.makeDom();
  const clock = K.fakeClock(Date.UTC(2026, 11, 10, 15, 0, 0));
  const log = { nativeClicks: [], nativeDispatches: [], windows: [], navigations: [], made: [], revoked: [], shares: [], fetched: [], viewer: [], open: [] };

  // The DOM as a browser has it: click() and dispatchEvent() are inherited, not the anchor's own.
  class Base extends dom.El {
    click() { log.nativeClicks.push(this); }                              // a download or navigation would start here
    dispatchEvent(ev) { log.nativeDispatches.push({ el: this, ev }); return true; }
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
    static createObjectURL(b) { const u = 'blob:https://app.test/' + (++n); log.made.push({ u, b }); return u; }
    static revokeObjectURL(u) { log.revoked.push({ u, at: clock.now() }); }
  }
  const nativeCreate = FakeURL.createObjectURL;
  const nativeRevoke = FakeURL.revokeObjectURL;

  const navigator = { standalone: p.standalone, maxTouchPoints: p.touch };
  const plan = (o.shares || []).slice();
  if (o.canShare !== 'none') {
    navigator.share = (data) => {
      log.shares.push(data);
      const what = plan.length ? plan.shift() : 'ok';
      if (what === 'open') return new Promise((end, fail) => { log.open.push({ end, fail }); });
      return what === 'ok' ? Promise.resolve() : Promise.reject(refusal(what));
    };
    navigator.canShare = (data) => o.canShare !== false && !!(data && data.files && data.files.length);
  }
  if (o.tapLive === false) navigator.userActivation = { isActive: false };

  const location = { origin: 'https://app.test' };
  Object.defineProperty(location, 'href', { get: () => 'https://app.test/pro/dashboard', set: (v) => { log.navigations.push(String(v)); } });
  location.assign = location.replace = (v) => { log.navigations.push(String(v)); };

  const globals = {
    console: { log() {}, warn() {}, error() {} },
    document: dom.document, navigator, location, HTMLAnchorElement,
    URL: FakeURL, Blob, File, atob, DOMException,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    matchMedia: () => ({ matches: !!p.displayMode }),
    open: (...a) => { log.windows.push(a); return null; },
    fetch: (url) => { log.fetched.push(url); return o.fetch ? o.fetch(url) : Promise.reject(new TypeError('offline')); },
  };
  if (o.viewer) {
    // Like the real viewer: one overlay, #nbd-doc-viewer-overlay, with the class "open" while a document is up.
    const overlay = () => dom.document.getElementById('nbd-doc-viewer-overlay') || (() => { const v = makeEl('div'); v.id = 'nbd-doc-viewer-overlay'; v.setAttribute('id', v.id); return dom.document.body.appendChild(v); })();
    globals.NBDDocViewer = { open: (opts) => { log.viewer.push(opts); overlay().classList.add('open'); }, close: () => { overlay().classList.remove('open'); } };
  }
  const win = K.loadInVm(FILE, globals);
  const doc = dom.document;
  const anchor = (href, download) => { const a = doc.createElement('a'); if (href != null) a.href = href; if (download != null) a.download = download; return a; };
  return {
    win, H: win.NBDFileHandoff, dom, doc, clock, log, anchor, HTMLAnchorElement, Base, FakeURL, nativeCreate, nativeRevoke,
    dialogs: () => doc.querySelectorAll('[role="dialog"]'),
    downloadLinks: () => doc.querySelectorAll('a').filter((a) => a.hasAttribute('download')),
    button: (label) => doc.querySelectorAll('button').filter((b) => b.textContent === label)[0] || null,
    tap: (el) => K.fire(dom, el, 'click'),
    key: (k) => K.fire(dom, doc.body, 'keydown', { key: k }),
    /** Nothing that could replace the app window was asked for. */
    stayedPut: () => log.nativeClicks.length === 0 && log.nativeDispatches.length === 0 && log.windows.length === 0 && log.navigations.length === 0,
  };
}

// A hand() promise that never settles would end the run early and silently; make that a failure.
let finished = false;
process.on('exit', () => { if (!finished) { console.log('FAILED: the suite stopped before its end (a promise never settled)'); process.exitCode = 1; } });

(async () => {
  // ════════════════════════════════════════════════════════════════════════
  section('(a) trapped(): only an iPhone / iPad Home Screen app');
  {
    const is = (platform) => world({ platform }).H.trapped();
    ok('an installed iPhone app is trapped', is('iphoneApp') === true);
    ok('an installed iPad app is trapped', is('ipadApp') === true);
    ok('an iPhone in a Safari tab is not', is('iphoneSafari') === false);
    ok('an installed Android app (display-mode only) is not', is('androidApp') === false);
    ok('desktop Chrome that can share files is not', is('desktop') === false);
    ok('a Mac Dock app (standalone, no touch) is not', is('macDockApp') === false);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('toFile(): the name, type and bytes as given');
  {
    const { H } = world();
    const csv = H.toFile('﻿Name,Phone\nSmith,555', 'Leads.csv', 'text/csv');
    const bytes = Buffer.from(await csv.arrayBuffer());
    ok('a CSV string keeps its name and type', csv instanceof File && csv.name === 'Leads.csv' && csv.type === 'text/csv');
    ok('...and its byte-order mark', bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF && bytes.length === 23, bytes.length);
    const fromBlob = H.toFile(new Blob([PDF_BYTES], { type: 'application/pdf' }), 'A.pdf');
    ok('a Blob keeps its type and bytes under the new name', fromBlob.name === 'A.pdf' && fromBlob.type === 'application/pdf' && (await textOf(fromBlob)) === PDF_BYTES);
    const fromBuf = H.toFile(new Uint8Array([1, 2, 3]).buffer, 'x.zip', 'application/zip');
    ok('an ArrayBuffer becomes a File of the stated type', fromBuf.name === 'x.zip' && fromBuf.type === 'application/zip' && fromBuf.size === 3);
    ok('a name with no stated type gets the type its extension says', H.toFile('a,b', 'rows.csv').type === 'text/csv' && H.toFile('x', 'notes.pdf').type === 'application/pdf');
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(b) installed iPhone: the file goes to the share sheet, inside the tap');
  {
    const w = world();
    const file = pdf();
    const p = w.H.hand(file, { title: 'Smith estimate' });
    ok('navigator.share is called once before hand() returns', w.log.shares.length === 1);
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('...with one file of the same name and type', !!sent && w.log.shares[0].files.length === 1 && sent.name === 'Smith-Estimate.pdf' && sent.type === 'application/pdf');
    ok('...and the same bytes', !!sent && (await textOf(sent)) === PDF_BYTES);
    const r = await p;
    ok("resolves { how: 'shared' }", r && r.how === 'shared', JSON.stringify(r));
    ok('no download link was created or clicked', w.downloadLinks().length === 0 && w.log.nativeClicks.length === 0 && w.log.made.length === 0);
    ok('no window was opened and the app window was not navigated', w.stayedPut());
    ok('no card was needed', w.dialogs().length === 0);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(c) share refused (the tap went stale): the "ready" card shares from its own tap');
  {
    const w = world({ shares: ['NotAllowedError', 'ok'] });
    const opener = w.doc.createElement('button');
    w.doc.body.appendChild(opener);
    opener.focus();
    const p = w.H.hand(pdf());
    let done = null;
    p.then((r) => { done = r; });
    await settle();
    const d = w.dialogs();
    ok('one dialog is added', d.length === 1 && d[0].getAttribute('aria-modal') === 'true');
    const title = d[0] && w.doc.getElementById(d[0].getAttribute('aria-labelledby'));
    ok('it is labelled "Your PDF is ready" and names the file', !!title && title.textContent === 'Your PDF is ready' && /Smith-Estimate\.pdf/.test(d[0].textContent), d[0] && d[0].textContent);
    const share = w.button('Share PDF');
    ok('it has a "Share PDF" button and a "Not now" button', !!share && !!w.button('Not now'));
    ok('focus moved to the Share button', w.doc.activeElement === share);
    ok('hand() is still waiting on the person', done === null);
    const before = w.log.shares.length;
    w.tap(share);
    ok('tapping the button calls navigator.share inside that tap', w.log.shares.length === before + 1 && w.log.shares[before].files[0].name === 'Smith-Estimate.pdf');
    await settle();
    ok('the dialog is removed', w.dialogs().length === 0);
    ok("resolves { how: 'shared' }", done && done.how === 'shared', JSON.stringify(done));
    ok('focus goes back to where it was', w.doc.activeElement === opener);
    ok('still no download, window or navigation', w.stayedPut() && w.downloadLinks().length === 0);
  }
  {
    const w = world({ shares: ['NotAllowedError'] });
    let done = null;
    w.H.hand(pdf()).then((r) => { done = r; });
    await settle();
    w.tap(w.button('Not now'));
    await settle();
    ok('"Not now" closes the card without sharing again', w.dialogs().length === 0 && w.log.shares.length === 1 && done && done.how === 'cancelled', JSON.stringify(done));
  }
  {
    const w = world({ shares: ['NotAllowedError'] });
    let done = null;
    w.H.hand(pdf()).then((r) => { done = r; });
    await settle();
    const ev = w.key('Escape');
    await settle();
    ok('Escape closes the card', w.dialogs().length === 0 && done && done.how === 'cancelled');
    ok('...and the key does not reach the screen underneath (the viewer would close too)', ev.stopped === true);
  }
  {
    const w = world({ shares: ['NotAllowedError', 'NotAllowedError', 'AbortError', 'ok'] });
    let done = null;
    w.H.hand(pdf()).then((r) => { done = r; });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('refused again from the card: the card stays and says so in plain words', w.dialogs().length === 1 && /did not open/i.test(w.dialogs()[0].textContent) && done === null, w.dialogs()[0] && w.dialogs()[0].textContent);
    w.tap(w.button('Share PDF'));
    await settle();
    ok('share sheet dismissed from the card: the card stays, the file is still ready', w.dialogs().length === 1 && done === null);
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the next tap shares it', w.dialogs().length === 0 && done && done.how === 'shared' && w.log.shares.length === 4);
    ok('through all of it: no download, window or navigation', w.stayedPut());
  }
  {
    const w = world({ shares: ['NotAllowedError', 'NotAllowedError', 'NotAllowedError', 'NotAllowedError', 'ok'] });
    let done = null;
    w.H.hand(pdf()).then((r) => { done = r; });
    await settle();
    const note = () => (w.dialogs()[0] ? w.dialogs()[0].querySelector('[role="status"]').textContent : '(no card)');
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the share sheet refused once from the card: "The share sheet did not open. Tap Share PDF to try again."', note() === 'The share sheet did not open. Tap Share PDF to try again.', note());
    w.tap(w.button('Share PDF'));
    await settle();
    ok('refused a second time: the card also says where else the file can be had', note() === 'The share sheet still did not open. Tap Share PDF to try again, or open the CRM in Safari instead.', note());
    w.tap(w.button('Share PDF'));
    await settle();
    ok('...and keeps saying so, with both buttons still there', note() === 'The share sheet still did not open. Tap Share PDF to try again, or open the CRM in Safari instead.'
      && w.dialogs().length === 1 && !!w.button('Share PDF') && !!w.button('Not now') && done === null, note());
    w.tap(w.button('Share PDF'));
    await settle();
    ok('...and a share that then works closes the card as usual', w.dialogs().length === 0 && !!done && done.how === 'shared');
  }
  {
    const w = world({ tapLive: false });
    let done = null;
    w.H.hand(pdf()).then((r) => { done = r; });
    await settle();
    ok('when the browser says the tap is no longer live, the card comes first (no doomed share call)', w.log.shares.length === 0 && w.dialogs().length === 1 && done === null);
    w.tap(w.button('Share PDF'));
    await settle();
    ok('...and its button shares', w.log.shares.length === 1 && done && done.how === 'shared');
  }
  {
    const w = world({ shares: ['NotAllowedError', 'NotAllowedError'] });
    const first = w.H.hand(pdf('One.pdf'));
    await settle();
    const second = w.H.hand(pdf('Two.pdf'));
    await settle();
    ok('a second file replaces the first card (never two stacked)', w.dialogs().length === 1 && /Two\.pdf/.test(w.dialogs()[0].textContent) && (await first).how === 'cancelled');
    w.tap(w.button('Not now'));
    ok('...and closes on its own', (await second).how === 'cancelled' && w.dialogs().length === 0);
  }
  {
    const w = world({ shares: ['NotAllowedError'] });
    w.H.hand(new File(['a,b'], 'Leads.csv', { type: 'text/csv' }));
    await settle();
    const d = w.dialogs()[0];
    ok('a file that is not a PDF reads "Your file is ready" / "Share file"', !!d && /Your file is ready/.test(d.textContent) && !!w.button('Share file'), d && d.textContent);
  }

  section('the card: reachable by touch and by keyboard, and it fits a small phone');
  {
    const w = world({ shares: ['NotAllowedError'] });
    w.H.hand(pdf());
    await settle();
    const styles = w.doc.querySelectorAll('style');
    const css = styles.map((s) => s.textContent).join('\n');
    const rule = (sel) => K.cssRule(css, sel) || {};
    ok('its styles are one injected <style> element', styles.length === 1);
    const walk = (el, out) => { out.push(el); el.children.forEach((c) => { if (c.attrs) walk(c, out); }); return out; };
    const all = walk(w.dialogs()[0].parentNode, []);
    ok('no element carries a style attribute (classes only)', all.length > 4 && all.every((el) => !('style' in el.attrs)));
    ok('every button is at least 44px tall and wide', rule('.nbd-fh-btn')['min-height'] === '44px' && rule('.nbd-fh-btn')['min-width'] === '44px');
    ok('every button is a real <button type="button">', w.doc.querySelectorAll('button').every((b) => b.getAttribute('type') === 'button'));
    const card = rule('.nbd-fh-card');
    ok('the card is never wider than the screen (320px phones included)', card.width === '100%' && card['box-sizing'] === 'border-box' && /px$/.test(card['max-width'] || ''));
    const back = rule('.nbd-fh-back');
    ok('it keeps clear of the notch and the home bar (safe-area insets on all four sides)',
      ['top', 'right', 'bottom', 'left'].every((side) => (back.padding || '').includes('env(safe-area-inset-' + side + ')')), back.padding);
    ok('long file names wrap instead of pushing the card wider', rule('.nbd-fh-text')['overflow-wrap'] === 'anywhere');
    const tab = w.key('Tab');
    ok('Tab stays inside the card', tab.defaultPrevented === true && w.doc.querySelectorAll('button').includes(w.doc.activeElement));
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(d) share sheet dismissed: a quiet cancel');
  {
    const w = world({ shares: ['AbortError'] });
    const toasts = [];
    w.win.showToast = (m) => toasts.push(m);
    let r = null;
    w.H.hand(pdf()).then((x) => { r = x; });
    await settle();
    ok("resolves { how: 'cancelled' }", r && r.how === 'cancelled', JSON.stringify(r));
    ok('no card, no message, no second attempt', w.dialogs().length === 0 && toasts.length === 0 && w.log.shares.length === 1 && w.stayedPut());
  }
  {
    // Two quick taps on a Share button: the second request arrives while the first share sheet is open, and the
    // browser refuses it with InvalidStateError ("a share is already open"). Nothing failed, so no card.
    const w = world({ shares: ['ok', 'InvalidStateError'] });
    let a = null;
    let b = null;
    w.H.hand(pdf()).then((x) => { a = x; });
    w.H.hand(pdf()).then((x) => { b = x; });
    await settle();
    ok('a second tap while the share sheet is open: no "ready" card is left behind', w.dialogs().length === 0 && !!a && a.how === 'shared' && !!b && b.how === 'cancelled' && w.log.shares.length === 2 && w.stayedPut(),
      JSON.stringify({ a, b, cards: w.dialogs().length }));
  }
  {
    const w = world({ shares: ['NotAllowedError', 'InvalidStateError'] });
    w.H.hand(pdf());
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the same refusal on the card\'s own button: the card stays and does not say the share sheet failed', w.dialogs().length === 1 && !/did not open/i.test(w.dialogs()[0].textContent), w.dialogs()[0] && w.dialogs()[0].textContent);
  }

  {
    // Two quick taps on the card's own Share button: the first share sheet is still open, so the second tap must
    // not ask the browser for another one (it would refuse with InvalidStateError and the card would stay).
    const w = world({ shares: ['NotAllowedError', 'open', 'ok'] });
    let r = null;
    w.H.hand(pdf()).then((x) => { r = x; });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('two taps on the card\'s Share button while its share sheet is open: the share sheet is asked for once', w.log.shares.length === 2 && w.log.open.length === 1, w.log.shares.length);
    ok('...and the card stays up until that sheet is done', w.dialogs().length === 1 && r === null);
    w.log.open[0].end();
    await settle();
    ok("...then it closes: { how: 'shared' }", !!r && r.how === 'shared' && w.dialogs().length === 0, JSON.stringify(r));
  }
  {
    // The card's Share button after a failed attempt can be tapped again (the guard is let go).
    const w = world({ shares: ['NotAllowedError', 'open', 'ok'] });
    let r = null;
    w.H.hand(pdf()).then((x) => { r = x; });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    w.log.open[0].fail(refusal('NotAllowedError'));
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the card\'s Share button works again after a share that failed', w.log.shares.length === 3 && !!r && r.how === 'shared', JSON.stringify({ shares: w.log.shares.length, r }));
  }
  {
    // The same on the Preview sheet's Share PDF button.
    const w = world({ shares: ['open', 'ok'] });
    let r = null;
    w.H.hand(pdf(), { preview: true, title: 'Smith estimate' }).then((x) => { r = x; });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('two taps on the preview sheet\'s Share PDF button while its share sheet is open: the share sheet is asked for once', w.log.shares.length === 1, w.log.shares.length);
    w.log.open[0].end();
    await settle();
    w.tap(w.button('Back'));
    await settle();
    ok("...and Back then closes it: { how: 'shared' }", !!r && r.how === 'shared' && !w.doc.querySelector('.nbd-fh-sheet'), JSON.stringify(r));
  }
  {
    // The preview sheet's Share PDF button after a failed attempt can be tapped again (the guard is let go).
    const w = world({ shares: ['open', 'ok'] });
    let r = null;
    w.H.hand(pdf(), { preview: true, title: 'Smith estimate' }).then((x) => { r = x; });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    w.log.open[0].fail(refusal('NotAllowedError'));
    await settle();
    ok('a share that failed: the sheet says the share sheet did not open', /did not open/i.test(w.doc.querySelector('.nbd-fh-sheet').textContent) && w.log.shares.length === 1, w.doc.querySelector('.nbd-fh-sheet').textContent);
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the preview sheet\'s Share PDF button works again after a share that failed', w.log.shares.length === 2, w.log.shares.length);
    w.tap(w.button('Back'));
    await settle();
    ok("...and that second share counts: Back closes it with { how: 'shared' }", !!r && r.how === 'shared', JSON.stringify(r));
  }
  {
    // ...and after a share that worked: a second Share PDF on the same sheet asks for the share sheet again.
    const w = world({ shares: ['ok', 'ok'] });
    w.H.hand(pdf(), { preview: true, title: 'Smith estimate' });
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    w.tap(w.button('Share PDF'));
    await settle();
    ok('the preview sheet\'s Share PDF button works again after a share that worked: a second share asks for the share sheet again', w.log.shares.length === 2, w.log.shares.length);
    ok('...and the sheet stays up until Back', !!w.doc.querySelector('.nbd-fh-sheet'));
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(e) installed iPhone that cannot share files: a plain message, never a download');
  for (const [label, canShare] of [['canShare() says no', false], ['no share API at all', 'none']]) {
    const w = world({ canShare });
    const r = await w.H.hand(pdf());
    ok(label + ": resolves { how: 'unavailable' }", r && r.how === 'unavailable', JSON.stringify(r));
    ok(label + ': nothing is shared', w.log.shares.length === 0);
    ok(label + ': no download link, no click, no window, no navigation', w.stayedPut() && w.downloadLinks().length === 0 && w.log.made.length === 0);
    const d = w.dialogs()[0];
    ok(label + ': a message says what to do instead', !!d && /can.t share files/i.test(d.textContent) && /Safari/.test(d.textContent), d && d.textContent);
    w.tap(w.button('OK'));
    ok(label + ': OK closes it', w.dialogs().length === 0);
  }
  {
    const w = world({ canShare: false });
    await w.H.hand(pdf(), { openUrl: 'https://storage.example/estimate.pdf' });
    const link = w.button('Share a link instead');
    ok('with a server copy, the message offers to share its link', !!link);
    w.tap(link);
    ok('...from that button\'s own tap, as a link (not a window, not a navigation)',
      w.log.shares.length === 1 && w.log.shares[0].url === 'https://storage.example/estimate.pdf' && !w.log.shares[0].files && w.stayedPut());
    ok('...and no <a> to the file is ever put on the page', w.doc.querySelectorAll('a').length === 0);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(f) every other platform: today\'s plain download');
  for (const platform of ['desktop', 'androidApp', 'iphoneSafari', 'macDockApp']) {
    const w = world({ platform });
    const seen = [];
    const appended = w.doc.body.appendChild.bind(w.doc.body);
    w.doc.body.appendChild = (el) => { seen.push(el); return appended(el); };
    const r = await w.H.hand(pdf());
    ok(platform + ": resolves { how: 'downloaded' }", r && r.how === 'downloaded', JSON.stringify(r));
    const a = w.log.nativeClicks[0];
    ok(platform + ': exactly one link is clicked, by the browser\'s own click', w.log.nativeClicks.length === 1 && w.log.nativeDispatches.length === 0);
    ok(platform + ': it was attached to the page, carries the file name and points at the file',
      !!a && seen.includes(a) && a.getAttribute('download') === 'Smith-Estimate.pdf' && w.log.made.length === 1 && a.href === w.log.made[0].u && w.log.made[0].b.name === 'Smith-Estimate.pdf');
    ok(platform + ': the share sheet is not used, no card, no window', w.log.shares.length === 0 && w.dialogs().length === 0 && w.log.windows.length === 0 && w.log.navigations.length === 0);
    w.clock.tick(59000);
    ok(platform + ': the address is still live 59 s later', w.log.revoked.length === 0);
    w.clock.tick(2000);
    ok(platform + ': ...and is released after 60 s', w.log.revoked.length === 1 && w.log.revoked[0].u === w.log.made[0].u);
    ok(platform + ': the link is not left on the page', w.downloadLinks().length === 0);
  }
  {
    const w = world({ platform: 'desktop' });
    const r = await w.H.hand('https://storage.example/estimate.pdf');
    ok("an address opens in a new tab: window.open(url, '_blank', 'noopener') -> 'opened'",
      r && r.how === 'opened' && w.log.windows.length === 1 && w.log.windows[0].join() === 'https://storage.example/estimate.pdf,_blank,noopener');
  }
  {
    const w = world();
    const p = w.H.hand('https://storage.example/estimate.pdf', { title: 'Smith estimate' });
    ok('installed iPhone: an address is shared as a link, inside the tap, never opened',
      w.log.shares.length === 1 && w.log.shares[0].url === 'https://storage.example/estimate.pdf' && w.log.shares[0].title === 'Smith estimate' && w.stayedPut());
    ok("...-> 'shared'", (await p).how === 'shared');
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(g) fetchFile(): a File, or null, never a rejection');
  {
    const body = new Blob([PDF_BYTES], { type: 'application/pdf' });
    const w = world({ fetch: () => Promise.resolve({ ok: true, status: 200, blob: () => Promise.resolve(body) }) });
    const f = await w.H.fetchFile('https://storage.example/o/est.pdf?token=1', 'Smith-Estimate.pdf');
    ok('200: a File with the given name, the served type and the served bytes', f instanceof File && f.name === 'Smith-Estimate.pdf' && f.type === 'application/pdf' && (await textOf(f)) === PDF_BYTES);
    ok('...fetched from that address', w.log.fetched.join() === 'https://storage.example/o/est.pdf?token=1');
    const g = await w.H.fetchFile('https://storage.example/o/folder/est.pdf?token=1');
    ok('with no name given, the address supplies one', g instanceof File && g.name === 'est.pdf');
  }
  {
    const w = world({ fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
    let threw = false, f;
    try { f = await w.H.fetchFile('https://storage.example/est.pdf', 'a.pdf'); } catch (_) { threw = true; }
    ok('a network or security-policy refusal resolves null', !threw && f === null);
  }
  {
    const w = world({ fetch: () => Promise.resolve({ ok: false, status: 403, blob: () => Promise.resolve(new Blob(['denied'])) }) });
    ok('a 403 resolves null (the error page is not handed over as the file)', (await w.H.fetchFile('https://storage.example/est.pdf', 'a.pdf')) === null);
  }
  {
    const w = world({ fetch: () => { throw new Error('fetch blew up'); } });
    let threw = false, f;
    try { f = await w.H.fetchFile('https://storage.example/est.pdf', 'a.pdf'); } catch (_) { threw = true; }
    ok('a fetch that throws outright still resolves null', !threw && f === null);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('(h) the net, installed iPhone: a programmatic download click is rerouted to the share sheet');
  {
    // The shape most exports use: Blob -> address -> <a download> -> a.click() -> revoke, all in one tick.
    const w = world();
    const blob = new Blob(['﻿Name\nSmith'], { type: 'text/csv' });
    const u = w.win.URL.createObjectURL(blob);
    const a = w.anchor(u, 'Leads-2026-12-10.csv');
    w.doc.body.appendChild(a);
    a.click();
    w.win.URL.revokeObjectURL(u);
    ok('a.click() on the download link never reaches the browser\'s own click', w.log.nativeClicks.length === 0);
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('the Blob behind the address is shared under the download name, in the same tick', w.log.shares.length === 1 && !!sent && sent.name === 'Leads-2026-12-10.csv' && sent.type === 'text/csv');
    ok('...with its bytes, although the address was revoked in that same tick', !!sent && Buffer.from(await sent.arrayBuffer()).length === 13 && w.log.revoked.length === 1);
    ok('the page\'s own createObjectURL / revokeObjectURL still ran', w.log.made.length === 1 && w.log.made[0].b === blob && w.log.revoked[0].u === u);
  }
  {
    // jsPDF's saver: a DETACHED <a download>, clicked with dispatchEvent(new MouseEvent('click')) one tick later.
    const w = world();
    const u = w.win.URL.createObjectURL(new Blob([PDF_BYTES], { type: 'application/pdf' }));
    const a = w.anchor(u, 'Smith-Estimate.pdf');
    const res = a.dispatchEvent({ type: 'click', isTrusted: false });
    ok('dispatchEvent(click) on a detached download link never reaches the browser', w.log.nativeDispatches.length === 0 && res === true);
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('...and shares the PDF under its name', !!sent && sent.name === 'Smith-Estimate.pdf' && sent.type === 'application/pdf' && (await textOf(sent)) === PDF_BYTES);
  }
  {
    const w = world();
    const page = w.anchor('/pro/customer.html?id=7');
    page.click();
    page.dispatchEvent({ type: 'click', isTrusted: false });
    const other = w.anchor('https://example.com/');
    other.dispatchEvent({ type: 'mouseover', isTrusted: false });
    ok('an ordinary link still gets the browser\'s click and events', w.log.nativeClicks.length === 1 && w.log.nativeDispatches.length === 2 && w.log.shares.length === 0);
    const u = w.win.URL.createObjectURL(new Blob(['x'], { type: 'text/plain' }));
    const dl = w.anchor(u, 'notes.txt');
    dl.dispatchEvent({ type: 'mouseover', isTrusted: false });
    ok('a non-click event on a download link passes through', w.log.nativeDispatches.length === 3 && w.log.shares.length === 0);
  }
  {
    const w = world();
    const u = w.win.URL.createObjectURL(new Blob(['x'], { type: 'image/png' }));
    w.anchor(u).click();   // a blob: link with no download attribute
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('a blob: link with no download name is caught too, and named by its type', w.log.nativeClicks.length === 0 && !!sent && sent.name === 'image.png' && sent.type === 'image/png');
  }
  {
    const w = world();
    w.anchor('data:text/csv;base64,' + Buffer.from('a,b\n1,2').toString('base64'), 'rows.csv').click();
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('a data: link is decoded and shared (it cannot be fetched: the security policy blocks data: and blob:)',
      w.log.nativeClicks.length === 0 && w.log.fetched.length === 0 && !!sent && sent.name === 'rows.csv' && sent.type === 'text/csv' && (await textOf(sent)) === 'a,b\n1,2');
  }

  section('(h) the net: how long a Blob is remembered');
  {
    // A cached address (proof-photos.js keeps one per photo and opens it minutes later, never revoking it).
    const w = world();
    const u = w.win.URL.createObjectURL(new Blob(['jpeg'], { type: 'image/jpeg' }));
    w.clock.tick(5 * 60 * 1000);
    w.anchor(u, 'proof.jpg').click();
    ok('an address that is still live hands over its file however old it is', w.log.shares.length === 1 && w.log.shares[0].files[0].name === 'proof.jpg' && w.log.nativeClicks.length === 0);
  }
  {
    const w = world();
    const u = w.win.URL.createObjectURL(new Blob(['x'], { type: 'text/csv' }));
    w.win.URL.revokeObjectURL(u);
    w.clock.tick(9000);
    w.anchor(u, 'late.csv').click();
    ok('9 s after it was revoked the Blob is still there (jsPDF clicks a tick late)', w.log.shares.length === 1);
    w.clock.tick(2000);
    w.anchor(u, 'later.csv').click();
    await settle();
    ok('about 10 s after it was revoked the Blob is let go: a message, and still no native click', w.log.shares.length === 1 && w.log.nativeClicks.length === 0 && w.dialogs().length === 1 && /no longer ready/i.test(w.dialogs()[0].textContent));
  }

  section('(h) the net: the hooks standalone-compat.js calls');
  {
    const w = world({ viewer: true });
    ok('both hooks exist on the installed iPhone', typeof w.win._nbdHandOffAnchor === 'function' && typeof w.win._nbdOpenBlob === 'function');
    const html = '<!doctype html><html><body><h1>Inspection report</h1></body></html>';
    const u = w.win.URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    w.win._nbdOpenBlob(u);
    await settle();
    ok('a blob: window holding HTML opens in the in-app document viewer', w.log.viewer.length === 1 && w.log.viewer[0].html === html && w.log.shares.length === 0 && w.stayedPut());
  }
  {
    // close-board.js: when its window is refused it opens the viewer itself, with the deal's own title and file name.
    const w = world({ viewer: true });
    const html = '<!doctype html><html><body><h1>Deal preview</h1></body></html>';
    w.win._nbdOpenBlob(w.win.URL.createObjectURL(new Blob([html], { type: 'text/html' })));
    w.win.NBDDocViewer.open({ html, title: 'Deal Preview — Smith', filename: 'Deal-Smith.pdf' });
    await settle();
    ok('a caller that opens the viewer itself keeps its own title and file name (the net does not open a second copy over it)',
      w.log.viewer.length === 1 && w.log.viewer[0].title === 'Deal Preview — Smith' && w.log.shares.length === 0 && w.stayedPut(), JSON.stringify(w.log.viewer.map((v) => v.title)));
    w.win.NBDDocViewer.close();
    w.win._nbdOpenBlob(w.win.URL.createObjectURL(new Blob([html], { type: 'text/html' })));
    await settle();
    ok('...and once that viewer is closed, the next built page opens in it as usual', w.log.viewer.length === 2 && w.log.viewer[1].html === html);
  }
  {
    const w = world({ viewer: true });
    const u = w.win.URL.createObjectURL(new Blob([PDF_BYTES], { type: 'application/pdf' }));
    w.win._nbdOpenBlob(u);
    await settle();
    const sent = w.log.shares[0] && w.log.shares[0].files && w.log.shares[0].files[0];
    ok('a blob: window holding any other file goes to the share sheet', w.log.viewer.length === 0 && !!sent && sent.type === 'application/pdf' && /\.pdf$/.test(sent.name) && w.stayedPut());
  }
  {
    const body = new Blob(['mp4'], { type: 'video/mp4' });
    const w = world({ shares: ['NotAllowedError', 'ok'], fetch: () => Promise.resolve({ ok: true, blob: () => Promise.resolve(body) }) });
    const a = w.anchor('https://app.test/api/social-media?k=reel1', 'nbd-reel.mp4');   // a visible "Download MP4" link, tapped
    w.doc.body.appendChild(a);
    w.win._nbdHandOffAnchor(a);
    await settle();
    ok('a tapped download link to a server file: the file is fetched, not navigated to', w.log.fetched.join() === 'https://app.test/api/social-media?k=reel1' && w.stayedPut());
    ok('...and offered under its download name (the fetch outlasted the tap, so through the card)', w.dialogs().length === 1 && /nbd-reel\.mp4/.test(w.dialogs()[0].textContent));
    w.tap(w.button('Share file'));
    ok('...which shares the fetched file', w.log.shares.length === 2 && w.log.shares[1].files[0].name === 'nbd-reel.mp4' && w.log.shares[1].files[0].type === 'video/mp4');
  }
  {
    const w = world();   // fetch refused (default)
    w.win._nbdOpenBlob('https://app.test/pro/price-sheet.pdf');
    await settle();
    ok('a same-site file that cannot be fetched is shared as a link, still never opened', w.log.shares.length === 1 && w.log.shares[0].url === 'https://app.test/pro/price-sheet.pdf' && w.stayedPut());
  }

  section('(h) the net is not installed anywhere else');
  for (const platform of ['desktop', 'androidApp', 'iphoneSafari', 'macDockApp']) {
    const w = world({ platform });
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    ok(platform + ': the anchor prototype is untouched', !own(w.HTMLAnchorElement.prototype, 'click') && !own(w.HTMLAnchorElement.prototype, 'dispatchEvent'));
    ok(platform + ': createObjectURL / revokeObjectURL are the browser\'s own', w.win.URL.createObjectURL === w.nativeCreate && w.win.URL.revokeObjectURL === w.nativeRevoke);
    ok(platform + ': no hooks are published', w.win._nbdHandOffAnchor === undefined && w.win._nbdOpenBlob === undefined);
    const u = w.win.URL.createObjectURL(new Blob(['x'], { type: 'text/csv' }));
    w.anchor(u, 'Leads.csv').click();
    ok(platform + ': a download click downloads, as today', w.log.nativeClicks.length === 1 && w.log.shares.length === 0);
  }

  // ════════════════════════════════════════════════════════════════════════
  section('the "Preview PDF" seam: hand(file, { preview: true })');
  {
    const w = world();
    const drawn = [];
    const cleaned = [];
    w.H.drawPreview = (file, mount, onClose) => { drawn.push({ file, mount }); onClose(() => cleaned.push('closed')); };
    const file = pdf();
    let done = null;
    w.H.hand(file, { preview: true, title: 'Smith estimate' }).then((r) => { done = r; });
    await settle();
    ok('it does not open the share sheet by itself', w.log.shares.length === 0 && done === null);
    const d = w.dialogs();
    ok('one full-screen dialog with Back and Share PDF', d.length === 1 && !!w.button('Back') && !!w.button('Share PDF'));
    ok('focus moved to Back', w.doc.activeElement === w.button('Back'));
    ok('the page view is asked to draw that file into the dialog', drawn.length === 1 && drawn[0].file === file && d[0].contains(drawn[0].mount));
    w.tap(w.button('Share PDF'));
    ok('Share PDF shares the file from its own tap', w.log.shares.length === 1 && w.log.shares[0].files[0] === file);
    await settle();
    ok('...and the preview stays open afterwards', w.dialogs().length === 1 && done === null);
    w.tap(w.button('Back'));
    await settle();
    ok("Back closes it, tells the page view, and resolves { how: 'shared' }", w.dialogs().length === 0 && cleaned.join() === 'closed' && done && done.how === 'shared', JSON.stringify(done));
    ok('nothing was downloaded, opened or navigated', w.stayedPut());
  }
  {
    const w = world();
    let done = null;
    w.H.hand(pdf(), { preview: true }).then((r) => { done = r; });
    await settle();
    ok('with no page view loaded it still shows the file name, Back and Share PDF', w.dialogs().length === 1 && /Smith-Estimate\.pdf/.test(w.dialogs()[0].textContent) && !!w.button('Share PDF'));
    w.key('Escape');
    await settle();
    ok("Escape is Back: { how: 'cancelled' } when nothing was shared", w.dialogs().length === 0 && done && done.how === 'cancelled');
  }
  {
    const w = world();
    w.H.drawPreview = () => Promise.reject(new Error('pdf.js could not load'));
    w.H.hand(pdf(), { preview: true });
    await settle();
    ok('a page view that fails leaves a plain line, and Back and Share PDF still work', w.dialogs().length === 1 && /can.t be shown/i.test(w.dialogs()[0].textContent) && !!w.button('Back') && !!w.button('Share PDF'));
  }

  finished = true;
  T.done();
})().catch((e) => { finished = true; console.error(e); process.exitCode = 1; });
