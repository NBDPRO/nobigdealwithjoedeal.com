/* tests/installed-iphone-file-handoff-2026-12-10.test.js
 *
 * A file in the installed iPhone app, in a real browser, on the sample account.
 *
 * The owner tapped "Download PDF" on an estimate in the iPhone Home Screen app
 * and landed on a page with no buttons and no way back (2026-12). That app has
 * one window: a download, or a PDF opened in a new tab, replaces it. This walk
 * forces the two things that make a page "the installed iPhone app"
 * (navigator.standalone and a touch screen) in Chromium and checks what the CRM
 * then ASKS the browser to do:
 *   1. The CRM's CSV export goes to the share sheet as a file, not a download.
 *   2. The document viewer's footer reads Share PDF and Preview PDF; nothing
 *      says Print or Download.
 *   3. Share PDF hands the share sheet one PDF file. A second tap shares the
 *      same file at once.
 *   4. A PDF that takes longer to make than a tap lasts ends in the
 *      "Your PDF is ready" card, and one tap on it shares the file. While it
 *      is being made the status line stays up, clear of the footer buttons.
 *   5. Preview PDF draws the real pages inside the app (pdf.js, fetched only
 *      now); Back returns to the viewer.
 *   6. The customer page's estimate export goes to the share sheet too.
 *   7. The Warranty Certificate button on an estimate opens the certificate in
 *      the document viewer; it used to ask for a new window.
 *   8. A message from the page never lies on a button: not on the viewer's
 *      footer, and not on the "Your PDF is ready" card.
 *   9. A plain link to a file on this site (no download attribute) goes to
 *      the share sheet as a file; the app window does not go to the file.
 *  10. The "Your PDF is ready" card and the Preview sheet lie over every CRM
 *      overlay (up to z-index 100001, and over a message that arrives after
 *      them), so a download tapped inside an overlay shows its card at once;
 *      and they stay under the confirm dialogs, the app's own notices
 *      (standalone-compat, 999999) and the load-status banner.
 *   And across all of it: no download, no new window, the page never changes
 *   address, no CSP violation, no uncaught error.
 * Then the same document with the flag off, as an iPhone Safari tab and as a
 * desktop browser: the footer reads Print and Download PDF, and Download PDF
 * starts a real download under the name the iPhone shared.
 * Last, a desktop browser under the CRM's real offline worker (/pro/sw.js):
 * the PDF buttons' code reaches the offline store a few seconds after the page
 * loads, with no tap, so Download PDF still downloads once the signal is gone.
 *
 * Same server and Chromium recipe as pdf-export-walk-2026-10-16. Chromium is
 * not an iPhone: this proves what the CRM asks for, not what iOS does with it.
 * The real-phone checklist is in
 * documentation/audit/INSTALLED-APP-FILE-TRAP-2026-12-10.md.
 *
 * How a tap is measured: Playwright's own waits and page.evaluate() make the
 * browser treat the page as freshly tapped, which would hide a tap that has
 * gone stale. So after a tap nothing is asked of the page until the page
 * itself has reported what happened (ctx.exposeBinding), and taps are made by
 * coordinates.
 *
 * CI: ci.yml pro-demo-zero-network job, on the readable tree and again on the
 * minified build the deploy ships.
 * Run: cd tests && node installed-iphone-file-handoff-2026-12-10.test.js
 */
'use strict';
const { start } = require('./lib/demo-hosting-server');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; fails.push(name); console.log('  FAIL ' + name + (detail ? '\n       ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600) : '')); }
}
function report() {
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
  process.exit(0);
}
/** One part of the walk; a part that cannot run is one failure, and the parts after it still run. */
async function part(name, fn) {
  console.log(name);
  try { await fn(); } catch (e) { ok(name + ' ran to its end', false, e && e.stack || e); }
}

const FONT_HOST = /^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: IPHONE_UA };
const PLATFORMS = {
  iphoneApp: Object.assign({ standalone: true }, PHONE),
  iphoneTab: Object.assign({ standalone: false }, PHONE),
  desktop: { viewport: { width: 1440, height: 900 } },
};
const SLOWER_MS = 6500;   // longer than Chromium lets a tap open the share sheet (5 s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));   // a plain timer: asks nothing of the page
const waitFor = (page, fn, arg, ms) => page.waitForFunction(fn, arg, { timeout: ms || 30000, polling: 200 });

// Runs before any page script, in the top window only.
function beforePageScripts(standalone) {
  if (window !== window.top) return;
  if (standalone !== null) Object.defineProperty(Navigator.prototype, 'standalone', { get() { return standalone; }, configurable: true });
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (e) => {
    window.__cspViolations.push({ directive: e.effectiveDirective, blocked: String(e.blockedURI || '').slice(0, 200) });
  });
  const open = window.open;
  window.open = function (u) { window.__nbdSaw({ kind: 'window', url: String(u).slice(0, 120) }); return open.apply(this, arguments); };
}

// Runs after start-up (the sample account puts its own stand-in on navigator.share). Reports to the test
// through window.__nbdSaw, so the test never has to ask the page what happened.
function watchThePage() {
  const live = () => !!(navigator.userActivation && navigator.userActivation.isActive);
  Object.defineProperty(navigator, 'canShare', { configurable: true, writable: true, value: (d) => !!(d && (d.files ? d.files.length : (d.url || d.text || d.title))) });
  // A phone's share sheet: refuses a request that does not follow a tap.
  Object.defineProperty(navigator, 'share', { configurable: true, writable: true, value: function (d) {
    const f = d && d.files && d.files[0];
    const rec = { kind: 'share', live: live(), files: d && d.files ? d.files.length : 0, isFile: f instanceof File, name: f && f.name, type: f && f.type, size: f && f.size };
    if (!rec.live) { window.__nbdSaw(rec); return Promise.reject(new DOMException('Must be handling a user gesture to perform a share request.', 'NotAllowedError')); }
    return (f ? f.slice(0, 5).text() : Promise.resolve('')).then((head) => { rec.head = head; window.__nbdSaw(rec); });
  } });
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  new MutationObserver(() => {
    const card = document.querySelector('.nbd-fh-card');
    if (card && !card.__seen) { card.__seen = true; window.__nbdSaw({ kind: 'card', text: card.textContent }); }
    // The viewer's status line, each time its words change while it is on screen: where it is, and how many
    // footer buttons it lies over.
    const pill = document.getElementById('nbdv-status');
    if (!pill) return;
    if (getComputedStyle(pill).display === 'none') { pill.__said = null; return; }
    if (pill.__said !== pill.textContent) {
      pill.__said = pill.textContent;
      const p = box(pill);
      const over = Array.prototype.filter.call(document.querySelectorAll('#nbd-doc-viewer-overlay .nbdv-action-btn'), (b) => {
        if (getComputedStyle(b).display === 'none') return false;
        const r = box(b);
        return p.left < r.right && r.left < p.right && p.top < r.bottom && r.top < p.bottom;
      }).length;
      window.__nbdSaw({ kind: 'status', text: pill.textContent, over: over });
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], characterData: true });
}

/**
 * Runs in the page. Stand-in overlays (full-screen, fixed, at the z-index a CRM screen uses) go up before the card
 * or the Preview sheet (`under`: a download tapped inside that overlay) and after it (`over`: a screen or a message
 * that arrives later, which wins a tie by coming later in the page). Then: what is on top at the middle of the
 * button a person has to tap. The share request is refused, so the file ends in the card.
 */
async function probeStacking(a) {
  const stand = [];
  const raise = (z) => {
    const o = document.createElement('div');
    o.className = 'walk-stand-in';
    o.setAttribute('data-z', String(z));
    o.style.cssText = 'position:fixed;top:0;right:0;bottom:0;left:0;background:#246;z-index:' + z;
    document.body.appendChild(o);
    stand.push(o);
  };
  const realShare = navigator.share;
  navigator.share = function () { return Promise.reject(new DOMException('The share sheet did not open.', 'NotAllowedError')); };
  const sheet = a.what === 'sheet';
  const selector = sheet ? '.nbd-fh-sheet' : '.nbd-fh-card';
  try {
    (a.under || []).forEach(raise);
    window.NBDFileHandoff.hand(new File(['%PDF-1.4 stacking probe'], 'Probe.pdf', { type: 'application/pdf' }), sheet ? { preview: true, title: 'Probe' } : {});
    for (let i = 0; i < 100 && !document.querySelector(selector); i++) await new Promise((r) => setTimeout(r, 20));
    (a.over || []).forEach(raise);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const root = document.querySelector(selector);
    if (!root) return { found: false };
    const back = sheet ? root : root.parentNode;   // the card's full-screen backdrop is what carries the z-index
    const button = Array.prototype.find.call(root.querySelectorAll('button'), (b) => b.textContent === a.button);
    const r = button.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { found: true, hit: top === button || button.contains(top), z: Number(getComputedStyle(back).zIndex), top: top ? (top.getAttribute('data-z') ? 'stand-in at ' + top.getAttribute('data-z') : (top.className || top.tagName)) : 'nothing' };
  } finally {
    stand.forEach((o) => o.remove());
    navigator.share = realShare;
    const quiet = Array.prototype.find.call(document.querySelectorAll('.nbd-fh-card button, .nbd-fh-sheet button'), (b) => b.textContent === (sheet ? 'Back' : 'Not now'));
    if (quiet) quiet.click();
  }
}

/** The sample account in one browser context, as one platform; ends on the sample customer's page. */
async function enter(browser, O, platformName, onDashboard) {
  const pf = PLATFORMS[platformName];
  const options = Object.assign({ serviceWorkers: 'allow', acceptDownloads: true }, pf);
  delete options.standalone;
  const ctx = await browser.newContext(options);
  const saw = [];           // what the page reported, in order
  const left = [];          // downloads, new windows, changes of address
  const offsite = [];
  const cspLines = [];
  const pageErrors = [];
  const pdfjs = [];
  await ctx.exposeBinding('__nbdSaw', (_source, rec) => { saw.push(rec); });
  await ctx.addInitScript(beforePageScripts, pf.standalone === undefined ? null : pf.standalone);
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith(O + '/')) return route.continue();
    if (FONT_HOST.test(u)) return route.fulfill({ status: 200, contentType: /googleapis/.test(u) ? 'text/css' : 'font/woff2', body: '' });
    offsite.push(u);
    return route.abort('blockedbyclient');
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e && e.message || e).slice(0, 300)));
  page.on('console', (m) => { const s = m.text(); if (/Content Security Policy/i.test(s)) cspLines.push(s.slice(0, 300)); });
  page.on('request', (r) => { if (/\/assets\/vendor\/pdfjs\//.test(r.url())) pdfjs.push(r.url().slice(O.length)); });
  page.on('download', (d) => left.push({ kind: 'download', file: d.suggestedFilename() }));
  ctx.on('page', (p) => { if (p !== page) left.push({ kind: 'new window', url: p.url().slice(0, 120) }); });
  let watchAddress = false;
  page.on('framenavigated', (f) => { if (watchAddress && f === page.mainFrame()) left.push({ kind: 'address changed', url: f.url().slice(0, 120) }); });

  const phone = !!pf.hasTouch;
  const w = {
    ctx, page, saw, left, offsite, cspLines, pageErrors, pdfjs, phone,
    /** Where a visible element is; null when there is none. */
    rectOf: (selector, text) => page.evaluate(([s, t]) => {
      const el = Array.prototype.find.call(document.querySelectorAll(s), (x) => (!t || x.textContent.indexOf(t) !== -1) && getComputedStyle(x).display !== 'none');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    }, [selector, text || '']),
    /** A finger tap (a mouse click on desktop) at the middle of the element, by coordinates. */
    async tap(selector, text) {
      const r = await w.rectOf(selector, text);
      if (!r) throw new Error('nothing to tap: ' + selector + (text ? ' "' + text + '"' : ''));
      if (phone) await page.touchscreen.tap(r.x, r.y); else await page.mouse.click(r.x, r.y);
    },
    /** The first thing the page reports that `match` accepts, from saw[from] on; null after `ms`. Plain timers only. */
    async next(from, match, ms) {
      const t0 = Date.now();
      for (;;) {
        const hit = saw.slice(from).find(match);
        if (hit) return hit;
        if (Date.now() - t0 > (ms || 90000)) return null;
        await sleep(100);
      }
    },
    /**
     * After a tap that should end in the share sheet: the share request, or the "ready" card and then the share
     * request its button makes. Returns { share, card, direct }.
     */
    async shared(from) {
      const first = await w.next(from, (r) => (r.kind === 'share' && r.live) || r.kind === 'card');
      if (!first || first.kind === 'share') return { share: first, card: null, direct: true };
      const at = saw.length;
      await w.tap('.nbd-fh-card button', 'Share');
      return { share: await w.next(at, (r) => r.kind === 'share' && r.live, 10000), card: first, direct: false };
    },
    /** The visible buttons that something else lies on: the middle of a button and of each of its edges must be its own. */
    covered: (selector) => page.evaluate((s) => Array.prototype.filter.call(document.querySelectorAll(s), (b) => getComputedStyle(b).display !== 'none').map((b) => {
      const r = b.getBoundingClientRect();
      const mx = r.left + r.width / 2, my = r.top + r.height / 2;
      const over = [[mx, my], [mx, r.top + 4], [mx, r.bottom - 4], [r.left + 4, my], [r.right - 4, my]].map((at) => document.elementFromPoint(at[0], at[1])).filter((top) => !(top === b || b.contains(top)))[0];
      return over === undefined ? '' : b.textContent + ' is under: ' + (over ? (over.id || over.className || over.tagName) + ' "' + (over.textContent || '').slice(0, 60) + '"' : 'nothing (off screen)');
    }).filter(Boolean), selector),
    /** The page's messages now on screen (the customer page's toasts). */
    messages: () => page.evaluate(() => Array.prototype.map.call(document.querySelectorAll('#toastContainer > *'), (t) => t.textContent)),
    /** Close the viewer; a document that was not saved to the customer asks first (the app's own dialog): answer OK. */
    async closeViewer() {
      await w.tap('#nbdv-close');
      await sleep(400);
      if (await w.rectOf('#nbd-dialog-confirm')) { await w.tap('#nbd-dialog-confirm'); await sleep(400); }
      return page.evaluate(() => !document.querySelector('#nbd-doc-viewer-overlay.open'));
    },
    footer: () => page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('#nbd-doc-viewer-overlay .nbdv-action-btn'), (b) => getComputedStyle(b).display !== 'none').map((b) => b.textContent.replace(/^[^A-Za-z]+/, ''))),
    /** Customer page -> Documents -> one document type -> Generate: the viewer opens on it (as pdf-export-walk does). */
    async generateDoc(type) {
      await page.evaluate(() => { const v = document.getElementById('nbd-doc-viewer-overlay'); if (v) v.classList.remove('open'); });
      await page.locator('[data-action="generateCustomerDoc"][data-doc-type="' + type + '"]').first().evaluate((el) => el.click());
      await page.waitForSelector('.dpf-card', { timeout: 20000 });
      await page.evaluate(() => { const s = document.getElementById('nbdv-iframe'); if (s) s.srcdoc = ''; });
      await page.locator('.dpf-card button', { hasText: /Generate/i }).last().evaluate((el) => el.click());
      await page.waitForSelector('#nbd-doc-viewer-overlay.open', { timeout: 20000 });
      await waitFor(page, () => ((document.getElementById('nbdv-iframe') || {}).srcdoc || '').length > 2000, null, 20000);
      // The customer page's "Rendering ..." toast lies over the viewer's footer for a few seconds on a phone
      // (as it did before this change): wait until every footer button can be tapped.
      await waitFor(page, () => Array.prototype.every.call(document.querySelectorAll('#nbd-doc-viewer-overlay .nbdv-action-btn'), (b) => {
        if (getComputedStyle(b).display === 'none') return true;
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
      }), null, 30000);
    },
  };

  await page.goto(O + '/pro/explore');
  await page.waitForURL(O + '/pro/explore/dashboard', { timeout: 30000 });
  await waitFor(page, () => Array.isArray(window._leads) && window._leads.length >= 20);
  if (onDashboard) { await page.evaluate(watchThePage); await onDashboard(w); }
  await page.evaluate(() => { window.location.href = '/pro/customer.html?id=sample-lead-01'; });
  await page.waitForURL(/\/pro\/explore\/customer\?id=sample-lead-01$/, { timeout: 30000 });
  await waitFor(page, () => /Jordan Avery/.test(document.body.innerText) && typeof window.exportCustomerEstimate === 'function' && !!window.NBDDocViewer, null, 30000);
  await page.evaluate(watchThePage);
  watchAddress = true;   // from here on the page must stay where it is
  return w;
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch (_) {
    if (process.env.CI) { ok('playwright is installed (required in CI)', false); return report(); }
    console.log('  ! playwright unavailable — SKIPPED'); return report();
  }
  const srv = await start();
  const O = srv.origin;
  const browser = await chromium.launch();
  let sharedName = '';
  try {
    // ── the installed iPhone app ───────────────────────────────────────────
    let csv = null;
    const app = await enter(browser, O, 'iphoneApp', async (w) => {
      const from = w.saw.length;
      await w.page.evaluate(() => window.exportLeadsCSV());
      csv = { out: await w.shared(from), left: w.left.slice() };
    });
    const { page } = app;

    await part('1. installed iPhone app: the CSV export', async () => {
      ok('this page counts as the installed iPhone app', await page.evaluate(() => window._iosApp === true && !!window.NBDFileHandoff && window.NBDFileHandoff.trapped() === true));
      const s = csv && csv.out.share;
      ok('the CSV goes to the share sheet as one file', !!s && s.files === 1 && s.isFile && /\.csv$/.test(s.name || '') && s.size > 20, csv && csv.out);
      ok('...and nothing was downloaded and no window opened', !!csv && csv.left.length === 0, csv && csv.left);
    });

    await part('2. the document viewer\'s footer', async () => {
      await app.generateDoc('invoice');
      const footer = await app.footer();
      ok('the footer reads Save to Customer, Email, Share PDF, Preview PDF', footer.join(' | ') === 'Save to Customer | Email | Share PDF | Preview PDF', footer);
      ok('nothing in the footer says Print or Download', !footer.some((t) => /print|download/i.test(t)), footer);
      const fit = await page.evaluate(() => Array.prototype.filter.call(document.querySelectorAll('#nbd-doc-viewer-overlay .nbdv-action-btn'), (b) => getComputedStyle(b).display !== 'none').map((b) => { const r = b.getBoundingClientRect(); return { right: Math.round(r.right), h: Math.round(r.height), cut: b.scrollWidth > b.clientWidth + 1 }; }));
      ok('the four buttons fit a 390 px screen, each at least 44 px tall, no label cut off', fit.length === 4 && fit.every((b) => b.right <= 390 && b.h >= 44 && !b.cut), fit);
    });

    await part('3. Share PDF', async () => {
      let from = app.saw.length;
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Share PDF');
      const out = await app.shared(from);
      const s = out.share;
      sharedName = (s && s.name) || '';
      ok('Share PDF ends in the share sheet (at once, or through the "ready" card)', !!s, out);
      ok('...with one file, a real PDF', !!s && s.files === 1 && s.isFile && s.type === 'application/pdf' && s.head === '%PDF-' && s.size > 10000, s);
      ok('...named as the viewer names the document', !!s && /\.pdf$/.test(s.name) && s.name === (await page.evaluate(() => document.getElementById('nbdv-filename').textContent)), s && s.name);
      const said = app.saw.slice(from).filter((r) => r.kind === 'status').map((r) => r.text);
      ok('the status line said "Preparing PDF…" and never "downloaded"', said.indexOf('Preparing PDF…') !== -1 && !said.some((t) => /download/i.test(t)), said);
      await sleep(400);
      ok('the viewer is still open, with no status left up and no cover over the page',
        await page.evaluate(() => !!document.querySelector('#nbd-doc-viewer-overlay.open') && getComputedStyle(document.getElementById('nbdv-status')).display === 'none' && !document.querySelector('.html2pdf__overlay') && !document.querySelector('.nbd-fh-card')));

      from = app.saw.length;
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Share PDF');
      const again = await app.next(from, (r) => r.kind === 'share' || r.kind === 'card', 10000);
      ok('a second tap shares the same PDF at once, inside the tap', !!again && again.kind === 'share' && again.live && again.name === sharedName && again.head === '%PDF-', again);
    });

    await part('4. a PDF that takes longer to make than a tap lasts', async () => {
      await page.evaluate((ms) => {
        const W = window.html2pdf.Worker.prototype;
        window.__realOutputPdf = W.outputPdf;
        W.outputPdf = function () { const made = window.__realOutputPdf.apply(this, arguments); return new Promise((res, rej) => { made.then((v) => setTimeout(() => res(v), ms), rej); }); };
      }, SLOWER_MS);
      await app.generateDoc('invoice');   // a new document: nothing is kept for it yet
      const from = app.saw.length;
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Share PDF');
      const first = await app.next(from, (r) => r.kind === 'share' || r.kind === 'card');
      ok('it ends with the "Your PDF is ready" card, naming the file', !!first && first.kind === 'card' && /Your PDF is ready/.test(first.text) && first.text.indexOf(sharedName) !== -1, first);
      const held = app.saw.slice(from).filter((r) => r.kind === 'status' && r.text === 'Preparing PDF…');
      ok('while it was being made the status line read "Preparing PDF…"', held.length >= 1, app.saw.slice(from).filter((r) => r.kind === 'status'));
      ok('...and lay over none of the footer buttons', held.length >= 1 && held.every((r) => r.over === 0), held);
      const at = app.saw.length;
      await app.tap('.nbd-fh-card button', 'Share PDF');
      const s = await app.next(at, (r) => r.kind === 'share', 10000);
      ok('one tap on the card shares the PDF file', !!s && s.live && s.files === 1 && s.name === sharedName && s.head === '%PDF-', s);
      await sleep(400);
      ok('the card is gone and the viewer is still open', await page.evaluate(() => !document.querySelector('.nbd-fh-card') && !!document.querySelector('#nbd-doc-viewer-overlay.open')));
      await page.evaluate(() => { window.html2pdf.Worker.prototype.outputPdf = window.__realOutputPdf; });
    });

    await part('5. Preview PDF', async () => {
      ok('pdf.js has not been fetched so far', app.pdfjs.length === 0, app.pdfjs);
      const title = await page.evaluate(() => document.getElementById('nbdv-title').textContent);
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Preview PDF');
      await waitFor(page, () => { const s = document.querySelector('.nbd-fh-sheet'); return !!s && (!!s.querySelector('canvas') || /can.t be shown/.test(s.textContent)); }, null, 90000);
      await sleep(300);
      const v = await page.evaluate(() => {
        const sheet = document.querySelector('.nbd-fh-sheet');
        const r = sheet.getBoundingClientRect();
        const c = sheet.querySelector('canvas');
        let ink = 0, paper = 0;
        if (c) {
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          for (let i = 0; i < d.length; i += 4 * 53) { if (d[i] < 128 && d[i + 1] < 128 && d[i + 2] < 160) ink++; else if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) paper++; }
        }
        return {
          role: sheet.getAttribute('role'), full: Math.round(r.left) === 0 && Math.round(r.top) === 0 && Math.round(r.width) === innerWidth && Math.round(r.height) === innerHeight,
          title: sheet.querySelector('h2').textContent, buttons: Array.prototype.map.call(sheet.querySelectorAll('button'), (b) => b.textContent),
          line: (sheet.querySelector('.nbd-fh-pages [role="status"]') || {}).textContent, boxes: sheet.querySelectorAll('.nbd-fh-pages [role="img"]').length,
          canvas: c && { w: c.width, shown: Math.round(c.getBoundingClientRect().width) }, ink: ink, paper: paper,
        };
      });
      ok('a full-screen sheet opens over the viewer, named after the document', v.role === 'dialog' && v.full && v.title === title, v);
      ok('it has Back and Share PDF', v.buttons.join(' | ') === 'Back | Share PDF', v.buttons);
      ok('page 1 is drawn on a canvas: dark ink on white paper', !!v.canvas && v.ink > 50 && v.paper > 500, v);
      ok('...no wider than the screen, drawn at no more than 2x', !!v.canvas && v.canvas.shown <= 390 && v.canvas.w <= 2 * 390, v.canvas);
      ok('a line reads "Page 1 of N", with one box per page', /^Page 1 of \d+$/.test(v.line || '') && v.boxes === Number((v.line || '').split(' of ')[1]), v);
      ok('pdf.js and its worker were fetched now, from this site', app.pdfjs.some((u) => /\/pdf\.min\.mjs$/.test(u)) && app.pdfjs.some((u) => /\/pdf\.worker\.min\.mjs$/.test(u)), app.pdfjs);

      const from = app.saw.length;
      await app.tap('.nbd-fh-sheet button', 'Share PDF');
      const s = await app.next(from, (r) => r.kind === 'share', 10000);
      ok('Share PDF on the sheet shares the same PDF', !!s && s.live && s.name === sharedName && s.head === '%PDF-', s);

      await app.tap('.nbd-fh-sheet button', 'Back');
      await sleep(400);
      ok('Back returns to the viewer, as it was', await page.evaluate((t) => !document.querySelector('.nbd-fh-sheet') && !!document.querySelector('#nbd-doc-viewer-overlay.open') && document.getElementById('nbdv-title').textContent === t && (document.getElementById('nbdv-iframe').srcdoc || '').length > 2000, title));
      await app.tap('#nbdv-close');
      await sleep(400);
      // The invoice has not been saved to the customer, so Close asks first (the app's own dialog); answer OK.
      if (await app.rectOf('#nbd-dialog-confirm')) { await app.tap('#nbd-dialog-confirm'); await sleep(400); }
      ok('...and the viewer\'s Close button closes it', await page.evaluate(() => !document.querySelector('#nbd-doc-viewer-overlay.open')));
    });

    await part('6. the customer page\'s estimate export', async () => {
      const estId = await page.evaluate(() => { const b = document.querySelector('[data-est-id]'); return b && b.dataset.estId; });
      ok('the sample customer has an estimate to export', !!estId);
      const from = app.saw.length;
      await page.evaluate((id) => { window.exportCustomerEstimate(id); }, estId);
      const out = await app.shared(from);
      ok('the estimate PDF goes to the share sheet as a file', !!out.share && out.share.files === 1 && out.share.isFile && /\.pdf$/.test(out.share.name || '') && out.share.head === '%PDF-', out);
      await sleep(400);
    });

    await part('7. the Warranty Certificate button on an estimate', async () => {
      ok('the sample customer\'s estimate has a Warranty Certificate button', await page.evaluate(() => { const b = document.querySelector('.nbd-est-cert'); if (b) b.scrollIntoView({ block: 'center' }); return !!b; }));
      const from = app.saw.length;
      await app.tap('.nbd-est-cert');
      await sleep(1500);
      ok('no window is asked for', !app.saw.slice(from).some((r) => r.kind === 'window'), app.saw.slice(from));
      const v = await page.evaluate(() => {
        const frame = document.getElementById('nbdv-iframe');
        const page1 = (frame && frame.srcdoc) || '';
        return { open: !!document.querySelector('#nbd-doc-viewer-overlay.open'), title: (document.getElementById('nbdv-title') || {}).textContent, chars: page1.length, print: page1.indexOf('certPrintBtn') !== -1 };
      });
      ok('the certificate opens in the document viewer', v.open && v.title === 'Warranty Certificate' && v.chars > 2000, v);
      ok('...without the Print button it has in a browser window', v.open && !v.print, v);
      const footer = await app.footer();
      ok('...and the footer offers Share PDF and Preview PDF', footer.indexOf('Share PDF') !== -1 && footer.indexOf('Preview PDF') !== -1 && !footer.some((t) => /print|download/i.test(t)), footer);
      ok('the viewer\'s Close button closes it', await app.closeViewer());
    });

    await part('8. a message from the page never lies on a button', async () => {
      // A filed PDF opens in the viewer as a link (installed-iphone-open-buttons suite). This link cannot be
      // fetched, so Preview PDF can only answer with a message; on a phone the page's messages sat on the footer.
      await page.evaluate((u) => { window.NBDDocViewer.open({ url: u, title: 'Filed estimate', filename: 'Filed-estimate.pdf' }); }, O + '/pro/no-such-file.pdf');
      await waitFor(page, () => !!document.querySelector('#nbd-doc-viewer-overlay.open') && /Your PDF is ready/.test((document.getElementById('nbdv-iframe') || {}).srcdoc || ''), null, 20000);
      const words = await page.evaluate(() => document.getElementById('nbdv-iframe').srcdoc.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      ok('a document that is only a link names the buttons that are there', /Tap Preview PDF below to look at it, or Share PDF/.test(words) && !/new tab|download/i.test(words), words);
      ok('...and before any message, nothing lies on the footer buttons', (await app.covered('#nbd-doc-viewer-overlay .nbdv-action-btn')).length === 0);
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Preview PDF');
      await waitFor(page, () => Array.prototype.some.call(document.querySelectorAll('#toastContainer > *'), (t) => /can.t be shown here/.test(t.textContent)), null, 30000);
      await sleep(400);   // its slide-in has ended
      ok('Preview PDF answers "This PDF can’t be shown here. Tap Share PDF instead."', (await app.messages()).some((t) => t.indexOf('This PDF can’t be shown here. Tap Share PDF instead.') === 0), await app.messages());
      const under = await app.covered('#nbd-doc-viewer-overlay .nbdv-action-btn');
      ok('...and the message lies on none of the footer buttons', under.length === 0, under);
      let from = app.saw.length;
      await app.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Share PDF');
      const link = await app.next(from, (r) => r.kind === 'share', 5000);
      ok('...so a tap on Share PDF, with the message still up, reaches the share sheet', !!link && link.live && (await app.messages()).length >= 1, link);
      await sleep(400);
      ok('the viewer closes', await app.closeViewer());

      // The "Your PDF is ready" card, with a message arriving while it is up. A plain timer longer than a tap
      // lasts, so the file cannot go straight to the share sheet.
      from = app.saw.length;
      await page.evaluate((ms) => {
        setTimeout(() => {
          window.NBDFileHandoff.hand(new File(['%PDF-1.4 kept for the card'], 'Kept.pdf', { type: 'application/pdf' }));
          window.showToast('Estimate PDF exported', 'success');
        }, ms);
      }, SLOWER_MS);
      const card = await app.next(from, (r) => r.kind === 'card', SLOWER_MS + 5000);
      await sleep(600);
      ok('the "Your PDF is ready" card is up and a message arrived with it', !!card && /Your PDF is ready/.test(card.text) && (await app.messages()).indexOf('Estimate PDF exported✕') !== -1, { card, messages: await app.messages() });
      const hidden = await app.covered('.nbd-fh-card button');
      ok('the message lies on neither of the card\'s buttons', hidden.length === 0, hidden);
      from = app.saw.length;
      await app.tap('.nbd-fh-card button', 'Share PDF');
      const s = await app.next(from, (r) => r.kind === 'share', 5000);
      ok('...and one tap on the card shares the file', !!s && s.live && s.files === 1 && s.name === 'Kept.pdf', s);
      await sleep(400);
    });

    await part('9. a plain link to a file on this site', async () => {
      // No CRM screen has such a link today (the guides are on the public site). One that is added later must
      // not take the app's only window: without the check in standalone-compat.js this tap is a download.
      await page.evaluate(() => {
        const a = document.createElement('a');
        a.id = 'walk-file-link';
        a.href = '/guides/pdf/hail-photo-baseline-sheet.pdf';
        a.textContent = 'Open the guide';
        a.style.cssText = 'position:fixed;top:140px;left:20px;z-index:99999;padding:14px;background:#fff;color:#000';
        document.body.appendChild(a);
      });
      const from = app.saw.length;
      await app.tap('#walk-file-link');
      const first = await app.next(from, (r) => r.kind === 'share' || r.kind === 'card', 15000);
      ok('the file goes to the share sheet, as a PDF file under its own name', !!first && first.kind === 'share' && first.live && first.files === 1 && first.isFile && first.name === 'hail-photo-baseline-sheet.pdf' && first.head === '%PDF-', first);
      await sleep(400);
      ok('...and nothing was downloaded and the app window stayed on the customer', app.left.length === 0 && /\/pro\/explore\/customer\?id=sample-lead-01$/.test(page.url()), { left: app.left, at: page.url() });
      await page.evaluate(() => { const a = document.getElementById('walk-file-link'); if (a) a.remove(); });
    });

    await part('10. (installed app) the card and the Preview sheet lie over every CRM overlay', async () => {
      // CRM overlays sit at 10000 (the viewer), 10040-10100 (Month Close, price book, payment backfill ...) and up to
      // 100001 (the canvasser sheet); its messages at 10002 and 100000 (role-gate). A download tapped inside one of
      // them must show its card at once. Above them all, but under the confirm dialog (2147483000), the app's own
      // notices (standalone-compat .sa-overlay, 999999) and the load-status banner (2147483646).
      const seen = {};
      const from = app.saw.length;
      for (const [what, button, label] of [['card', 'Share PDF', 'the "Your PDF is ready" card'], ['sheet', 'Back', 'the Preview sheet']]) {
        for (const z of [10050, 10100, 100001]) {
          const r = await page.evaluate(probeStacking, { what, button, under: [z] });
          seen[what] = r.z;
          ok(label + ': opened inside an overlay at z-index ' + z + ', its button is what a tap reaches', r.found && r.hit, r);
        }
        const later = await page.evaluate(probeStacking, { what, button, over: [10002, 10050, 100000, 100001] });
        ok(label + ': a message or screen that comes up AFTER it (10002 ... 100001) does not lie over its button', later.found && later.hit, later);
        for (const z of [999999, 2147483000]) {
          const above = await page.evaluate(probeStacking, { what, button, under: [z] });
          ok(label + ': a stand-in at ' + z + ' (confirm dialog / app notice) stays above it', above.found && !above.hit && above.top === 'stand-in at ' + z, above);
          const after = await page.evaluate(probeStacking, { what, button, over: [z] });
          ok(label + ': ...also when it comes up after it', after.found && !after.hit && after.top === 'stand-in at ' + z, after);
        }
      }
      ok('the card is above the Preview sheet, which is above every CRM overlay with room to spare, and both are under the app\'s own notices',
        seen.card > seen.sheet && seen.sheet >= 100001 + 50000 && seen.card < 999999, seen);
      ok('the card and the sheet are gone again, and nothing was shared, downloaded or opened',
        await page.evaluate(() => !document.querySelector('.nbd-fh-card, .nbd-fh-sheet, .walk-stand-in')) && app.left.length === 0 && !app.saw.slice(from).some((r) => r.kind === 'share'), { left: app.left });
    });

    await part('across the installed iPhone app walk', async () => {
      ok('nothing was downloaded, no window opened, the page never changed address', app.left.length === 0, app.left);
      ok('window.open was never asked for', !app.saw.some((r) => r.kind === 'window'), app.saw.filter((r) => r.kind === 'window'));
      const csp = await page.evaluate(() => window.__cspViolations || []);
      ok('no CSP violation in the page', csp.length === 0, csp);
      // The viewer's own frame refuses one inline script on every platform (it did before this change); nothing else may be refused.
      const other = app.cspLines.filter((s) => !/inline script/i.test(s) && !/apply inline style/i.test(s));
      ok('nothing else was refused by the security policy (pdf.js, its worker, the share tools)', other.length === 0, other);
      ok('no uncaught page error', app.pageErrors.length === 0, app.pageErrors.join(' | '));
      ok('nothing left this machine', app.offsite.length === 0, app.offsite.join(', '));
    });
    await app.ctx.close();

    // ── the flag off: every other platform keeps Download PDF ──────────────
    for (const [name, label] of [['iphoneTab', 'an iPhone Safari tab'], ['desktop', 'a desktop browser']]) {
      await part('10. ' + label + ' (not the installed app)', async () => {
        const tab = await enter(browser, O, name);
        try {
          ok(label + ': this page does not count as the installed iPhone app', await tab.page.evaluate(() => !window._iosApp));
          await tab.generateDoc('invoice');
          const footer = await tab.footer();
          ok(label + ': the footer reads Save to Customer, Email, Print, Download PDF', footer.join(' | ') === 'Save to Customer | Email | Print | Download PDF', footer);
          const dl = tab.page.waitForEvent('download', { timeout: 90000 });
          await tab.tap('#nbd-doc-viewer-overlay .nbdv-action-btn', 'Download PDF');
          const d = await dl;
          const head = require('fs').readFileSync(await d.path()).toString('latin1', 0, 5);
          ok(label + ': Download PDF starts a real download of a real PDF', head === '%PDF-', head);
          ok(label + ': ...under the name the installed iPhone app shared', !!sharedName && d.suggestedFilename() === sharedName, d.suggestedFilename() + ' vs ' + sharedName);
          await sleep(600);
          const said = tab.saw.filter((r) => r.kind === 'status').map((r) => r.text);
          ok(label + ': the status line ends "✓ PDF downloaded"', said[said.length - 1] === '✓ PDF downloaded', said);
          ok(label + ': the share sheet was never asked, no card, no preview sheet', !tab.saw.some((r) => r.kind === 'share' || r.kind === 'card') && await tab.page.evaluate(() => !document.querySelector('.nbd-fh-card, .nbd-fh-sheet')), tab.saw.filter((r) => r.kind !== 'status'));
          ok(label + ': the browser\'s own link and address functions are untouched', await tab.page.evaluate(() => !Object.prototype.hasOwnProperty.call(HTMLAnchorElement.prototype, 'click') && /\[native code\]/.test(Function.prototype.toString.call(URL.createObjectURL))));
          ok(label + ': pdf.js was never fetched', tab.pdfjs.length === 0, tab.pdfjs);
          ok(label + ': one download, no new window, the page never changed address', tab.left.length === 1 && tab.left[0].kind === 'download', tab.left);
          const csp = await tab.page.evaluate(() => window.__cspViolations || []);
          ok(label + ': no CSP violation, no uncaught page error', csp.length === 0 && tab.pageErrors.length === 0, JSON.stringify(csp) + ' ' + tab.pageErrors.join(' | '));
        } finally {
          await tab.ctx.close().catch(() => {});
        }
      });
    }

    // ── no signal: the real offline worker, a desktop browser ──────────────
    // The PDF buttons' code was part of the viewer until 2026-12-10, so Download PDF worked with no signal once
    // the PDF engine was in the offline store. It is a separate file now. This part checks, with the CRM's real
    // offline worker (/pro/sw.js), that the worker has that file before anyone taps: a bare page under /pro/
    // with the real loader and viewer, an update (the store has the engine but not the new file), then no signal.
    await part('11. a desktop browser that loses signal after the page loaded (the real offline worker)', async () => {
      const BARE = '/pro/pdf-offline-check';
      const DOC = '<!doctype html><html><head><title>Invoice</title></head><body><h1>Invoice 1001</h1><p>Roof repair, one line.</p><p>Total $1,250.00</p></body></html>';
      const site = await start({ port: Number(process.env.NBD_BARE_PORT || 0) });
      const serve = site.server.listeners('request')[0];
      let signal = true;
      site.server.removeAllListeners('request');
      site.server.on('request', (req, res) => {
        if (!signal) { req.socket.destroy(); return; }
        if (req.url.split('?')[0] !== BARE) { serve(req, res); return; }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('<!doctype html><html><head><meta charset="utf-8"><title>PDF with no signal</title><script defer src="js/script-loader.js"></script><script defer src="js/nbd-doc-viewer.js"></script></head><body></body></html>');
      });
      const ctx = await browser.newContext({ serviceWorkers: 'allow', acceptDownloads: true, viewport: { width: 1440, height: 900 } });
      try {
        await ctx.addInitScript(() => { window.__toasts = []; window.showToast = (msg, kind) => { window.__toasts.push((kind || '') + ': ' + msg); }; });
        const page = await ctx.newPage();
        const ready = () => waitFor(page, () => !!window.ScriptLoader && !!window.NBDDocViewer, null, 60000);
        const stored = (what) => page.evaluate(async (pattern) => {
          const hit = [];
          for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) if (new RegExp(pattern).test(req.url)) hit.push(new URL(req.url).pathname);
          return hit;
        }, what);
        const openDoc = async () => {
          await page.evaluate((html) => { window.__toasts.length = 0; window.NBDDocViewer.open({ html: html, title: 'Invoice', filename: 'Invoice-1001.pdf' }); }, DOC);
          await page.waitForSelector('#nbd-doc-viewer-overlay.open', { timeout: 30000 });
        };
        /** Click Download PDF; the file name of the download, or null after `ms`, with what the status line and the toasts said. */
        const download = async (ms) => {
          const got = page.waitForEvent('download', { timeout: ms }).then((d) => d.suggestedFilename(), () => null);
          await page.evaluate(() => Array.prototype.find.call(document.querySelectorAll('#nbd-doc-viewer-overlay .nbdv-action-btn'), (b) => /Download PDF/.test(b.textContent)).click());
          const file = await got;
          await sleep(500);
          return { file: file, said: await page.evaluate(() => ({ status: document.getElementById('nbdv-status').textContent, toasts: window.__toasts.slice() })) };
        };

        await page.goto(site.origin + BARE);
        await page.evaluate(() => navigator.serviceWorker.register('/pro/sw.js', { scope: '/pro/' }).then(() => navigator.serviceWorker.ready).then(() => true));
        for (let i = 0; i < 5; i++) {
          await sleep(1500);
          await page.reload();
          await ready();
          if (await page.evaluate(() => !!navigator.serviceWorker.controller)) break;
        }
        ok('the page runs under the CRM\'s offline worker', await page.evaluate(() => !!navigator.serviceWorker.controller));

        // With signal: one Download PDF, so the PDF engine is in the offline store (as it is for anyone who has made a PDF before).
        await openDoc();
        const first = await download(90000);
        ok('with signal, Download PDF downloads', first.file === 'Invoice-1001.pdf', first);
        await waitFor(page, async () => { for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) if (/html2pdf/.test(req.url)) return true; return false; }, null, 20000).catch(() => {});
        ok('...and the offline store now holds the PDF engine', (await stored('/assets/vendor/(jspdf|html2pdf)/')).length >= 2, await stored('/assets/vendor/'));

        // The update: the store has never seen the new file. The page is loaded again, with signal.
        await page.evaluate(async () => { for (const name of await caches.keys()) { const c = await caches.open(name); for (const req of await c.keys()) if (/nbd-doc-viewer-export/.test(req.url)) await c.delete(req); } });
        ok('after an update the offline store does not have the PDF buttons\' code yet', (await stored('nbd-doc-viewer-export')).length === 0);
        await page.reload();
        await ready();
        // Nothing is tapped and no document is opened: a plain wait.
        let has = [];
        for (let t = 0; t < 20000 && !has.length; t += 500) { await sleep(500); has = await stored('nbd-doc-viewer-export'); }
        ok('a few seconds after the page loads, with no tap, the offline store has the PDF buttons\' code', has.length === 1, has);

        signal = false;
        if (site.server.closeAllConnections) site.server.closeAllConnections();
        await openDoc();
        const second = await download(45000);
        ok('with no signal, Download PDF still downloads the PDF', second.file === 'Invoice-1001.pdf', second);
        ok('...and says so, with no error', second.said.status === '✓ PDF downloaded' && !second.said.toasts.some((t) => /^error/.test(t)), second.said);
      } finally {
        await ctx.close().catch(() => {});
        signal = false;
        if (site.server.closeAllConnections) site.server.closeAllConnections();
        await site.close().catch(() => {});
      }
    });
  } catch (e) {
    ok('the walk ran to the end', false, e && e.stack || e);
  } finally {
    await browser.close().catch(() => {});
    await srv.close().catch(() => {});
  }
  report();
})();
