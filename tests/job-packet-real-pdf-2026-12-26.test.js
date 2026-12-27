#!/usr/bin/env node
/*
 * job-packet-real-pdf-2026-12-26.test.js: the paid-job packet printed for real
 * and read back page by page (J-056, functions/job-packet.js).
 *
 * renderPdf runs as deployed: real Handlebars, real Chromium, real pdf-lib. Only
 * Firebase is stood in for, and picture addresses are answered from this repo.
 * Every customer, price and date is made up.
 *
 * NBD_PDF_OUT=<folder> keeps the PDFs, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has functions/ deps and a browser).
 * Run from tests/: node job-packet-real-pdf-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const Module = require('module');
const { suite } = require('./lib/src-kit');
const W = require('./lib/job-packet-world.js');

const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const { ok, section, done } = suite('A real paid-job packet PDF');

// ── Firebase, stood in for ────────────────────────────────────────
class HttpsError extends Error { constructor(code, m, d) { super(m); this.code = code; this.details = d; } }
const saved = [], logs = [];
const world = W.world();
const bucket = { name: W.BUCKET, file: () => ({ save: async (b) => { saved.push(Buffer.from(b)); }, getSignedUrl: async () => ['https://signed.example/x.pdf'] }) };
const log = (level) => (...a) => logs.push(level + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

// ── Pictures come from this repo, not the internet ────────────────
const IMG = path.join(ROOT, 'docs/assets/images');
const missed = [];
async function answer(req) {
  const u = req.url(), p = /\/o\/photos%2Fsample%2F(\d+)\.jpg/.exec(u);
  const file = p ? path.join(IMG, W.PICTURES[+p[1]]) : /^https:\/\/nobigdealwithjoedeal\.com\/assets\//.test(u) ? path.join(ROOT, 'docs', new URL(u).pathname) : null;
  if (!file) return req.continue();
  if (!fs.existsSync(file)) { missed.push(u); return req.abort(); }
  return req.respond({ status: 200, contentType: { '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'image/jpeg', body: fs.readFileSync(file) });
}
let running = null;
const realLoad = Module._load;
const puppeteer = { launch: async (o) => {
  const P = realLoad(path.join(FN, 'node_modules', 'puppeteer-core'), module, false);
  try { running = await P.launch(o); }
  catch (e) { // The function's build is made for its own machine; Playwright's is the same engine.
    running = await P.launch({ headless: true, executablePath: require('playwright').chromium.executablePath(), args: ['--no-sandbox'], defaultViewport: o.defaultViewport });
  }
  const newPage = running.newPage.bind(running);
  running.plainPage = newPage;
  running.newPage = async () => { const page = await newPage(); await page.setRequestInterception(true); page.on('request', (r) => { answer(r).catch(() => {}); }); return page; };
  return running;
} };
const stubs = {
  'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError },
  'firebase-functions/v2': { logger: { info: log('info'), warn: log('warn'), error: log('error') } },
  'firebase-admin/firestore': { getFirestore: () => world.db, FieldValue: { serverTimestamp: () => 0, increment: () => 0, delete: () => 0 } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  './shared': { callableRateLimit: async () => {}, assertNotViewer() {} },
  './integrations/sentry': { withSentry: (_n, fn) => fn },
  'puppeteer-core': puppeteer,
};
Module._load = function (q) { return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : realLoad.apply(this, arguments); };

// ── Reading a PDF back: the pdf.js we ship ────────────────────────
const READER = `<!doctype html><meta charset="utf-8"><canvas id="c"></canvas><script type="module">
import * as pdfjs from '/assets/vendor/pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
window.readPdf = async (b64) => {
  const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }).promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), items = (await page.getTextContent()).items.filter((i) => i.str.trim());
    const ops = await page.getOperatorList(), c = document.getElementById('c'), g = c.getContext('2d', { willReadFrequently: true });
    c.width = v.width; c.height = v.height; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: v }).promise;
    const px = g.getImageData(0, 0, c.width, Math.floor(c.height - 62)).data; let ink = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] < 215 || px[i + 1] < 215 || px[i + 2] < 215) ink++;
    out.push({ text: items.map((i) => i.str).join(' ').replace(/\\s+/g, ' '), ink: ink / (px.length / 4),
      images: ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject || f === pdfjs.OPS.paintInlineImageXObject).length,
      off: items.filter((i) => i.transform[4] < -1 || i.transform[4] + i.width > v.width + 1 || i.transform[5] < 0 || i.transform[5] > v.height).map((i) => i.str) });
  }
  return out;
};
window.ready = true;
</script>`;

(async () => {
  const R = require(path.join(FN, 'render-pdf.js'));
  const out = {};
  const print = async (k, auth, packet) => {
    saved.length = 0;
    await R.renderPdf({ auth, data: { template: 'packet', packet, payload: { coverTagline: 'Not this' } } });
    out[k] = { bytes: saved[0] };
  };
  try {
    await print('nbd', W.rep(W.NBD), W.ask('lead1', { warranty: W.nbdWarranty(), photos: W.photos(7) }));
    await print('other', W.rep('co'), W.ask('lead2', { warranty: W.otherWarranty(), photos: W.photos(2), prefix: 'SRL', repName: 'Pat Rep' }));
    await print('receiptOnly', W.rep('co'), W.ask('lead2', { prefix: 'SRL' }));
  } catch (e) { console.log(logs.join('\n')); throw e; }
  if (process.env.NBD_PDF_OUT) {
    fs.mkdirSync(process.env.NBD_PDF_OUT, { recursive: true });
    Object.keys(out).forEach((k) => fs.writeFileSync(path.join(process.env.NBD_PDF_OUT, k + '.pdf'), out[k].bytes));
  }

  const server = http.createServer((q, s) => {
    if (q.url === '/r.html') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end(READER); }
    const f = /^\/assets\/vendor\/pdfjs\/[a-z.]+$/.test(q.url) && path.join(ROOT, 'docs', q.url);
    if (!f || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'text/javascript' }); s.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const page = await running.plainPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/r.html`);
  await page.waitForFunction('window.ready === true');
  for (const k of Object.keys(out)) out[k].pages = await page.evaluate((b) => window.readPdf(b), out[k].bytes.toString('base64'));

  // ── The rep's side: the real card, dialog and certificate wording, on a phone and a desktop ──
  const lead = Object.assign({ id: 'lead1' }, W.lead({ companyId: W.NBD, stageRole: 'won', stageHistory: [{ to: 'install_complete', timestamp: Date.parse('2026-10-01T16:00:00Z') }] }));
  const est = Object.assign({ id: 'e1' }, W.estimate(W.NBD));
  const pics = W.photos(7).map((p, i) => ({ id: 'p' + i, urls: { full: p.url, med: p.url }, phase: p.phase, description: p.caption, location: p.location, damageType: 'hail', takenAt: Date.parse('2026-09-1' + i + 'T16:00:00Z') }));
  const HOST = `<!doctype html><html lang="en" data-theme="nbd-original"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    ${['theme-system', 'ui-primitives', 'job-closeout'].map((c) => `<link rel="stylesheet" href="/pro/css/${c}.css">`).join('')}<body style="background:var(--bg);margin:0;padding:12px"><div id="closeoutPanel" class="panel"></div>
    ${['claim-wording-filter', 'collected-revenue', 'review-engine', 'customer-estimate-rows', 'tenant-rules', 'photo-report', 'warranty-cert', 'job-closeout'].map((c) => `<script src="/pro/js/${c}.js"></script>`).join('')}</body></html>`;
  const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const ui = {};
  for (const [size, width, height] of [['phone', 390, 844], ['desktop', 1280, 900]]) {
    const pg = await running.plainPage(), errors = [];
    pg.on('pageerror', (e) => errors.push(String(e.message)));
    await pg.setViewport({ width, height, deviceScaleFactor: size === 'phone' ? 2 : 1 });
    await pg.setRequestInterception(true);
    pg.on('request', (r) => {
      const u = new URL(r.url());
      if (u.hostname !== 'nbd.test') return /photos%2Fsample/.test(u.pathname) ? answer(r).catch(() => {}) : r.abort();
      if (u.pathname === '/') return r.respond({ status: 200, contentType: 'text/html', body: HOST });
      const f = path.join(ROOT, 'docs', u.pathname);
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.respond({ status: 200, contentType: MIME[path.extname(f)] || 'text/plain', body: fs.readFileSync(f) }) : r.respond({ status: 404, body: '' });
    });
    await pg.exposeFunction('__render', async (data) => {
      saved.length = 0;
      try { const r = await R.renderPdf({ auth: W.rep(W.NBD), data }); if (saved[0]) out['ui-' + size] = { bytes: saved[0] }; return { r }; }
      catch (e) { return { code: 'functions/' + e.code, message: e.message }; }
    });
    await pg.goto('http://nbd.test/');
    const shot = (n) => process.env.NBD_PDF_OUT && pg.screenshot({ path: path.join(process.env.NBD_PDF_OUT, `ui-${size}-${n}.png`) });
    await pg.evaluate((l, e, ph) => {
      window._user = { uid: 'x', displayName: 'Joe Deal' }; window._userClaims = { companyId: l.companyId };
      window._leads = [l]; window._currentLead = l; window._customerId = l.id; window._customerEstimates = [e]; window._customerPhotos = ph;
      window.NBDRevenue.cached = () => [{ leadId: l.id, status: 'paid', total: 8400, balanceDue: 0 }];
      window._brand = () => ({ legalName: 'No Big Deal Home Solutions' }); window._companyProfileLoaded = true;
      window._tenantIdPrefix = async () => 'NBD'; window._tenantFileName = async (f) => 'NBD-' + f;
      window.ScriptLoader = { loadBundle: async () => {}, load: (src) => new Promise((ok) => { const s = document.createElement('script'); s.src = src; s.onload = ok; document.body.appendChild(s); }) };
      window._functions = {}; window._httpsCallable = () => async (d) => { const a = await window.__render(d); if (a.code) throw Object.assign(new Error(a.message), { code: a.code }); return { data: a.r }; };
      window.showToast = (m) => { window.__toast = m; }; window.NBDDocViewer = { open: (o) => { window.__opened = o; } };
      window.JobCloseout.render(l, { photosLoaded: true });
    }, lead, est, pics);
    await shot('card');
    await pg.click('[data-jco-packet]');
    await pg.waitForSelector('.jpk-pics', { timeout: 15000 });
    await new Promise((r) => setTimeout(r, 400));
    await shot('dialog');
    ui[size] = await pg.evaluate(() => {
      const d = document.querySelector('.jpk'), b = d.querySelector('.jpk-body'), small = [...d.querySelectorAll('button,input:not([type=checkbox])')].filter((x) => x.offsetHeight && x.offsetHeight < 44).map((x) => x.outerHTML.slice(0, 60));
      return { wide: b.scrollWidth - b.clientWidth, fits: d.getBoundingClientRect().right <= innerWidth && d.getBoundingClientRect().bottom <= innerHeight, small, date: d.querySelector('#jpkDate').value, work: d.querySelector('#jpkWork').value, words: b.innerText, on: d.querySelectorAll('[aria-pressed=true]').length };
    });
    await pg.evaluate(() => { document.querySelector('.jpk-pics').scrollIntoView(); });
    await shot('photos');
    await pg.click('.jpk-pic[data-i="1"]');
    await pg.click('[data-go]');
    await pg.waitForFunction('window.__opened || (document.getElementById("jpkErr") || {}).textContent', { timeout: 40000 });
    Object.assign(ui[size], await pg.evaluate(() => ({ opened: window.__opened, toast: window.__toast, left: !!document.querySelector('.jpk'), err: (document.getElementById('jpkErr') || {}).textContent })), { errors });
    await pg.close();
    const k = 'ui-' + size;
    if (out[k]) { out[k].pages = await page.evaluate((b) => window.readPdf(b), out[k].bytes.toString('base64')); if (process.env.NBD_PDF_OUT) fs.writeFileSync(path.join(process.env.NBD_PDF_OUT, k + '.pdf'), out[k].bytes); }
  }
  await running.close(); server.close();
  Object.keys(out).forEach((k) => out[k].pages.forEach((p, i) => console.log(`  · ${k} ${i + 1}: ink ${(p.ink * 100).toFixed(1)}% images ${p.images} "${p.text.slice(0, 110)}"`)));

  const flat = (p) => p.text.replace(/\s+/g, ''), all = (o) => o.pages.map(flat).join('\n');
  // Small capitals print spaced out, so spaces are dropped before reading.
  const kind = (p) => (/Preparedfor/i.test(flat(p)) ? 'cover' : /PaymentDetail|AmountReceived|ProjectBalance/i.test(flat(p)) ? 'receipt' : /Property&Installation|HomeownerSignature|What'sGuaranteed/i.test(flat(p)) ? 'warranty' : p.images ? 'photos' : 'other');
  const runs = (o) => o.pages.map(kind).filter((k, i, a) => k !== a[i - 1]).join(', ');

  section('NBD');
  ok('cover, receipt, warranty, photos, in that order', runs(out.nbd) === 'cover, receipt, warranty, photos', runs(out.nbd));
  ok('one cover, and it says paid in full', out.nbd.pages.filter((p) => kind(p) === 'cover').length === 1 && /Paidinfull\.Thankyou\./i.test(flat(out.nbd.pages[0])));
  ok('the job total, both payments and a zero balance', /\$8,400/.test(all(out.nbd)) && /Check,September3,2026/.test(all(out.nbd)) && /Balanceremaining\$0/i.test(all(out.nbd)));
  ok('the certificate has its own words', all(out.nbd).includes(W.nbdWarranty().workmanshipLine.replace(/\s+/g, '')));
  ok('the receipt and the certificate each keep to one page, signatures included', ['nbd', 'other'].every((k) => ['receipt', 'warranty'].every((t) => out[k].pages.filter((p) => kind(p) === t).length === 1)) && /HOMEOWNERSIGNATURE/i.test(flat(out.nbd.pages[2])));
  ok('all seven photos', out.nbd.pages.filter((p) => kind(p) === 'photos').reduce((n, p) => n + p.images, 0) >= 7);

  section('Another company');
  ok('cover, receipt, warranty, photos', runs(out.other) === 'cover, receipt, warranty, photos', runs(out.other));
  ok('its own name, and nothing of NBD\'s', /SampleRoofingLLC/i.test(all(out.other)) && !/NoBigDeal|\bNBD|Pledge|Joe|GAF|TAMKO/i.test(all(out.other)));
  ok('with no warranty and no photos, the cover names only the receipt', runs(out.receiptOnly) === 'cover, receipt' && /Inside:yourreceipt\.Keep/.test(flat(out.receiptOnly.pages[0])));

  for (const size of Object.keys(ui)) {
    const u = ui[size], o = out['ui-' + size];
    section('From the Finished-job card, ' + size);
    ok('the dialog fits the screen, nothing cut off, every button a full tap', u.fits && u.wide <= 0 && !u.small.length, JSON.stringify([u.fits, u.wide, u.small]));
    ok('the install date is the day the job was finished, and the work is not the damage', u.date === '2026-10-01' && u.work === 'Roof replacement', u.date + ' ' + u.work);
    ok('it shows the server\'s money and the package\'s own years', /\$8,400\.00, paid in full/.test(u.words) && /Written workmanship \(labor\) warranty: 10 years/.test(u.words) && /subject to registration with GAF/.test(u.words), u.words);
    ok('the printed certificate says the same, and claims no registration or filing', /subjecttoregistrationwithGAF/.test(all(o)) && /onesubsequentownerwithin30daysofsale/.test(all(o)) && !/registeredwith|Recordedonfile/i.test(all(o)));
    ok('it opens the PDF and says nothing was sent', !!u.opened && /^NBD-Paid-job-packet-Pat-Sample\.pdf$/.test(u.opened.filename) && /hasn’t been sent/.test(u.toast) && !u.left, JSON.stringify(u));
    ok('the photo tapped off is not in it, the other six are', u.on === 7 && !!o && o.pages.filter((p) => kind(p) === 'photos').reduce((n, p) => n + p.images, 0) === 6 && !/BACKSLOPE/i.test(all(o)));
    ok('no page errors', !u.errors.length, u.errors.join(' | '));
  }

  section('Every page of every print');
  for (const k of Object.keys(out)) {
    const ps = out[k].pages, n = ps.length;
    ok(`${k}: nothing about a claim, the damage or the job type`, !W.PRIVATE.test(ps.map((p) => p.text).join(' ')) && !W.PRIVATE.test(all(out[k])), (ps.map((p) => p.text).join(' ').match(W.PRIVATE) || [])[0]);
    ok(`${k}: no blank page`, ps.every((p) => p.ink > 0.01), ps.map((p) => p.ink.toFixed(4)).join(' '));
    ok(`${k}: no words past an edge`, ps.every((p) => !p.off.length), JSON.stringify(ps.map((p) => p.off)));
    ok(`${k}: page numbers run 1 to ${n}`, ps.every((p, i) => p.text.includes(`Page ${i + 1} of ${n}`)));
    ok(`${k}: the caller's own cover words are ignored`, !/Notthis/i.test(all(out[k])));
  }
  ok('every picture address was answered', !missed.length, missed.join(' '));
  done();
  process.exit(process.exitCode || 0); // Chromium's helpers can hold the run open
})().catch((e) => { console.error(e); process.exit(1); });
