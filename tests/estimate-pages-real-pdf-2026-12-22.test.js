#!/usr/bin/env node
/*
 * estimate-pages-real-pdf-2026-12-22.test.js — an estimate with the company's own
 * pages, printed for real and read back page by page (J-055, flag templateBuilder).
 *
 * renderPdf (functions/render-pdf.js) runs as deployed: real Handlebars, real
 * Chromium, real pdf-lib. Only Firebase is stood in for, and picture addresses are
 * answered from this repo. The customer, the prices and the About us text are made up.
 *
 *   - pages come out in the order that was set, none blank, nothing past an edge
 *   - the cover shares page one with the letterhead, with and without a cover photo
 *   - the estimate's own words and prices are the ones it prints without the pages
 *
 * NBD_PDF_OUT=<folder> keeps the PDFs, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has functions/ deps and a browser).
 * Run from tests/: node estimate-pages-real-pdf-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const { suite, read } = require('./lib/src-kit');
const FORMATS = require('../docs/pro/js/template-builder-formats.js');

const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const { ok, section, done } = suite('A real estimate PDF with the company\'s own pages');
const { chromium } = require('playwright');
const pdfLib = require(path.join(FN, 'node_modules', 'pdf-lib'));

// ── Firebase, stood in for ────────────────────────────────────────
class HttpsError extends Error { constructor(code, m, d) { super(m); this.code = code; this.details = d; } }
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1', BUCKET = 'nobigdeal-pro.firebasestorage.app';
const docs = new Map(), files = {}, saved = [], logs = [];
const ref = (k) => ({ get: async () => ({ exists: docs.has(k), data: () => docs.get(k) }), set: async () => {}, collection: (c) => ({ doc: (id) => ref(k + '/' + c + '/' + id) }) });
const db = { doc: ref, collection: (c) => ({ doc: (id) => ref(c + '/' + id) }) };
const bucket = { name: BUCKET, file: (p) => ({ getMetadata: async () => [{ size: (files[p] || '').length }], download: async () => [files[p]], save: async (b) => { saved.push(Buffer.from(b)); }, getSignedUrl: async () => ['https://signed.example/x.pdf'] }) };
const log = (level) => (...a) => logs.push(level + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));

// ── Pictures come from this repo, not the internet ────────────────
const IMG = path.join(ROOT, 'docs/assets/images');
const PHOTOS = ['projects/active-brick-underlayment.jpg', 'projects/active-culdescac-crew.jpg', 'drone-hero-crew-portrait.webp', 'projects/aerial-dual-property.jpg', 'projects/brick-colonial-full-reroof-1.jpg', 'projects/apartment-complex-complete-1.jpg', 'projects/apartment-complex-tearoff-1.jpg'];
const photoUrl = (i) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/photos%2Fsample%2F${i}.jpg?alt=media&token=x`;
let missed = [];
async function answer(req) {
  const u = req.url();
  let file = null;
  const p = /\/o\/photos%2Fsample%2F(\d+)\.jpg/.exec(u);
  if (p) file = path.join(IMG, PHOTOS[+p[1]]);
  else if (/^https:\/\/nobigdealwithjoedeal\.com\/assets\//.test(u)) file = path.join(ROOT, 'docs', new URL(u).pathname);
  if (!file) return req.continue();
  if (!fs.existsSync(file)) { missed.push(u); return req.abort(); }
  return req.respond({ status: 200, contentType: { '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'image/jpeg', body: fs.readFileSync(file) });
}

let running = null, engine = 'the Chromium the function ships';
const realLoad = Module._load;
const puppeteer = { launch: async (o) => {
  const P = realLoad(path.join(FN, 'node_modules', 'puppeteer-core'), module, false);
  try { running = await P.launch(o); }
  catch (e) { // The function's build is made for its own machine; Playwright's is the same engine.
    engine = 'Playwright\'s Chromium (' + String(e.message).split('\n')[0].slice(0, 90) + ')';
    running = await P.launch({ headless: true, executablePath: chromium.executablePath(), args: ['--no-sandbox'], defaultViewport: o.defaultViewport });
  }
  const newPage = running.newPage.bind(running);
  running.newPage = async () => { const page = await newPage(); await page.setRequestInterception(true); page.on('request', (r) => { answer(r).catch(() => {}); }); return page; };
  return running;
} };
const stubs = {
  'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError },
  'firebase-functions/v2': { logger: { info: log('info'), warn: log('warn'), error: log('error') } },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => 0, increment: () => 0, delete: () => 0 } },
  'firebase-admin/storage': { getStorage: () => ({ bucket: () => bucket }) },
  './shared': { callableRateLimit: async () => {}, assertNotViewer() {} },
  './integrations/sentry': { withSentry: (_n, fn) => fn },
  'puppeteer-core': puppeteer,
};
Module._load = function (q) { return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : realLoad.apply(this, arguments); };

// ── The estimate, as the builder in the browser hands it over ─────
function payload() {
  const win = {}; win.window = win;
  const quiet = { log() {}, warn() {}, error() {} };
  const el = () => ({ style: {}, appendChild() {}, addEventListener() {} });
  const box = { window: win, console: quiet, Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
    document: { createElement: el, addEventListener() {}, getElementById: () => null, querySelector: () => null } };
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  win.NBDCustomerEstimateRows = require('../docs/pro/js/customer-estimate-rows.js');
  ['estimate-finalization', 'estimate-v2-ui'].forEach((f) => vm.runInNewContext(read('docs/pro/js/' + f + '.js'), box, { filename: f + '.js' }));
  const line = (code, name, category, quantity, unit, cost) => ({ code, name, category, quantity, unit, materialCostPerUnit: cost, laborCostPerUnit: 0, materialTotal: cost * quantity, laborTotal: 0, lineTotal: cost * quantity, codeRefs: {} });
  const lines = [
    line('S1', 'Tear off the old roof and haul it away', 'Tear-off', 24, 'SQ', 100), line('S2', 'Architectural shingles', 'Roofing', 24, 'SQ', 200),
    line('S3', 'Synthetic underlayment', 'Roofing', 24, 'SQ', 25), line('S4', 'Ice and water shield, eaves and valleys', 'Roofing', 4, 'RL', 100),
    line('S5', 'Starter strip', 'Roofing', 180, 'LF', 2), line('S6', 'Ridge cap', 'Roofing', 50, 'LF', 6), line('S7', 'Ridge vent', 'Ventilation', 50, 'LF', 8),
    line('S8', 'Drip edge', 'Flashing', 180, 'LF', 2), line('S9', 'Pipe boots', 'Flashing', 3, 'EA', 60), line('S10', 'Step flashing at the wall', 'Flashing', 30, 'LF', 10),
    line('S11', 'Chimney flashing', 'Flashing', 1, 'EA', 400), line('S12', 'Cleanup with a magnet sweep', 'Cleanup', 1, 'EA', 200),
  ];
  const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
  const estimate = { method: 'line-item', tier: 'better', mode: 'cash', priceMode: 'line-item', context: { rawSqft: 2200, sq: 24, waste: 1.1 }, lines, materialCost: subtotal, laborCost: 0, materialRetail: subtotal, materialMarkupPct: 0, retailBeforeOHP: subtotal, overhead: 0, profit: 0, subtotal, tax: 0, taxRate: 0, total: subtotal, deposit: 0, prices: null };
  const meta = { customer: { firstName: 'Pat', lastName: 'Sample', address: '123 Example Street, Cincinnati, OH 45202' }, measurements: { rawSqft: 2200 }, estimate: { number: 'SAMPLE-1', date: '2026-12-22', preparedBy: 'Joe Deal' } };
  return { data: JSON.parse(JSON.stringify(win.EstimateV2UI._test.buildEstimatePayload('retail-quote', estimate, meta))), total: '$' + subtotal.toLocaleString('en-US') };
}

// ── What the company saved ────────────────────────────────────────
const about = (extra) => FORMATS.find((f) => f.id === 'about').blocks.map((b) => (/^Write here: how you price/.test(b.text || '') ? Object.assign({}, b, { text: 'This is sample text about how the work is priced and finished.' }) : /^Write here/.test(b.text || '') ? Object.assign({}, b, { text: 'This is sample text. Your own story goes here: how you got started, the work you do, and where you do it.' + (extra || '') }) : b));
async function samplePdf() {
  const d = await pdfLib.PDFDocument.create(), font = await d.embedFont(pdfLib.StandardFonts.HelveticaBold);
  [[612, 792, 'Sample color sheet, page one'], [792, 612, 'Sample color sheet, page two']].forEach(([w, h, words]) => {
    const p = d.addPage([w, h]);
    p.drawText(words, { x: 54, y: h - 80, size: 22, font });
    [[0.27, 0.3, 0.33], [0.45, 0.36, 0.28], [0.55, 0.55, 0.52], [0.2, 0.25, 0.35]].forEach(([r, g, b], i) => p.drawRectangle({ x: 54 + i * 130, y: h - 260, width: 110, height: 120, color: pdfLib.rgb(r, g, b) }));
  });
  return Buffer.from(await d.save());
}
function setUp(company, blocks, aboutBlocks) {
  docs.set(`companies/${company}/docFormats/estimate-pages`, { kind: 'estimatePages', status: 'active', blocks });
  docs.set(`companies/${company}/docFormats/about`, { kind: 'template', status: 'active', name: 'About us', look: { showDate: false }, blocks: aboutBlocks });
  docs.set('pdfTemplates/colors', { ownerUid: 'own', companyId: company, shared: true, title: 'Color sheet', sourcePath: 'doc-templates/own/colors/template.pdf', pageCount: 2, fields: [] });
}

// ── Reading a PDF back: the pdf.js we ship, in a browser ──────────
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
    // Ink above the running footer, so a page with only a footer counts as blank.
    const px = g.getImageData(0, 0, c.width, Math.floor(c.height - 62)).data; let ink = 0;
    for (let i = 0; i < px.length; i += 4) if (px[i] < 215 || px[i + 1] < 215 || px[i + 2] < 215) ink++;
    out.push({ w: v.width, h: v.height, text: items.map((i) => i.str).join(' ').replace(/\\s+/g, ' '), ink: ink / (px.length / 4),
      foot: items.filter((i) => /^Page \\d/.test(i.str) || i.str === 'Project Estimate').filter((i) => i.transform[5] < 40).map((i) => i.transform[5]),
      images: ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject || f === pdfjs.OPS.paintInlineImageXObject).length,
      off: items.filter((i) => i.transform[4] < -1 || i.transform[4] + i.width > v.width + 1 || i.transform[5] < 0 || i.transform[5] > v.height).map((i) => i.str) });
  }
  return out;
};
window.ready = true;
</script>`;

(async () => {
  files['doc-templates/own/colors/template.pdf'] = await samplePdf();
  docs.set('companyProfile/co', { brand: { legalName: 'Sample Roofing LLC', contact: { phone: '555-0100', email: 'office@example.com' }, colors: { primary: '#224466' } } });
  const R = require(path.join(FN, 'render-pdf.js')), PAY = payload();
  const print = async (company, pages, more) => {
    saved.length = 0;
    const r = await R.renderPdf({ auth: { uid: 'rep', token: { companyId: company, role: 'sales_rep' } }, data: Object.assign({ template: 'estimate', payload: Object.assign(JSON.parse(JSON.stringify(PAY.data)), more || {}) }, pages ? { pages } : {}) });
    return { bytes: saved[0], own: r.ownPages };
  };
  const customer = { firstName: 'Pat', lastName: 'Sample', address: '123 Example Street, Cincinnati, OH 45202' };
  const pics = (n) => Array.from({ length: n }, (_, i) => ({ url: photoUrl(i) }));

  const C = (on, line) => ({ type: 'cover', on, line: line || '' }), E = { type: 'estimate' };
  const A = { type: 'template', ref: 'about', title: 'About us' }, X = { type: 'pdf', ref: 'colors', title: 'Color sheet' }, PH = { type: 'photos', on: true, title: 'Your roof today' };
  const out = {};
  try {
    out.plain = await print(NBD);
    setUp(NBD, [C(true, 'A clear price, and who would do the work.'), A, E, PH, X], about());
    out.full = await print(NBD, { customer, photos: pics(7), today: '2026-12-22', userName: 'Joe Deal' }, { photos: pics(7) });
    out.picked = await print(NBD, null, { photos: pics(5) });
    out.photoCover = await print(NBD, null, { coverPhoto: photoUrl(3) });
    out.longPhotoCover = await print(NBD, null, { coverPhoto: photoUrl(2), coverTagline: 'Clear prices, careful crews, and one person to call from the first day to the last' });
    out.otherPlain = await print('co');
    setUp('co', [C(false), PH, E, X, A], about('\n\n' + Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1} of a long story, so this page has to run on to the next one. It keeps going to fill the width of the sheet and wrap on to a second line.`).join('\n\n')));
    out.other = await print('co', { customer, photos: pics(1), today: '2026-12-22', userName: 'Pat Rep' });
  } catch (e) { console.log(logs.join('\n')); throw e; }
  if (running) await running.close();
  if (process.env.NBD_PDF_OUT) {
    fs.mkdirSync(process.env.NBD_PDF_OUT, { recursive: true });
    Object.keys(out).forEach((k) => fs.writeFileSync(path.join(process.env.NBD_PDF_OUT, k + '.pdf'), out[k].bytes));
  }
  console.log('  · printed with ' + engine);

  const server = http.createServer((q, s) => {
    if (q.url === '/r.html') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end(READER); }
    const f = /^\/assets\/vendor\/pdfjs\/[a-z.]+$/.test(q.url) && path.join(ROOT, 'docs', q.url);
    if (!f || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'text/javascript' }); s.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/r.html`);
  await page.waitForFunction('window.ready === true');
  for (const k of Object.keys(out)) out[k].pages = await page.evaluate((b) => window.readPdf(b), out[k].bytes.toString('base64'));
  await browser.close(); server.close();
  Object.keys(out).forEach((k) => out[k].pages.forEach((p, i) => console.log(`  · ${k} ${i + 1}: ${p.w}x${p.h} ink ${(p.ink * 100).toFixed(1)}% images ${p.images} "${p.text.slice(0, 90)}"`)));

  // One word that says what a page is.
  // Small capitals print spaced out ("P R E P A R E D"), so spaces are dropped before reading.
  const flat = (p) => p.text.replace(/\s+/g, '');
  const kind = (p) => (/Samplecolorsheet/.test(flat(p)) ? 'pdf' : /Goodquestionsforanycontractor|Thispageisaboutthepeople|Paragraph\d+ofalongstory|Reachus:/.test(flat(p)) ? 'about' : /PreparedFor/i.test(flat(p)) ? 'cover'
    : /Yourrooftoday/.test(flat(p)) || (p.images && !/ProjectSummary|ProjectTotal|Acceptance|ScopeofWork/i.test(flat(p))) ? 'photos' : 'estimate');
  const runs = (o) => o.pages.map(kind).filter((k, i, a) => k !== a[i - 1]).join(', ');
  const words = (o) => o.pages.filter((p) => ['cover', 'estimate'].includes(kind(p)));
  const bare = (list) => list.map((p) => p.text.replace(/Page \d+ of \d+/g, '')).join(' ').replace(/\s+/g, '');

  section('Your own company');
  ok('cover, about us, estimate, photos, PDF, in that order', runs(out.full) === 'cover, about, estimate, photos, pdf', runs(out.full));
  ok('your line is on the cover', /A clear price, and who would do the work\./i.test(out.full.pages[0].text));
  const swap = (s) => s.replace(/Aclearprice,andwhowoulddothework\.|Builttolast\.Pricedtofit\./i, '');
  ok('the estimate\'s words and prices are exactly the ones it prints on its own', swap(bare(words(out.full))) === swap(bare(words(out.plain))));
  ok('the page number sits on the same line as the rest of the footer', out.full.pages.concat(out.other.pages).filter((p) => kind(p) !== 'pdf').every((p) => p.foot.length === 2 && Math.abs(p.foot[0] - p.foot[1]) < 0.6), JSON.stringify(out.full.pages.map((p) => p.foot)));
  ok('all seven photos are there', out.full.pages.filter((p) => kind(p) === 'photos').reduce((n, p) => n + p.images, 0) >= 7);

  // Against the plain print, because the credential badges by the signature are pictures too.
  const pictures = (list) => list.reduce((n, p) => n + p.images, 0), badges = pictures(out.plain.pages.slice(1));
  ok('and only once: the estimate leaves them to the photo page', pictures(out.full.pages.filter((p) => kind(p) === 'estimate')) === badges);
  ok('with no photo page, the photos picked print in the estimate itself', pictures(out.picked.pages.slice(1)) === badges + 5 && /PhotoDocumentation/i.test(out.picked.pages.map(flat).join('')));

  section('Another company, cover off, a long page');
  ok('photos, estimate, PDF, about us, in that order', runs(out.other) === 'photos, estimate, pdf, about', runs(out.other));
  ok('the estimate is the same one there too, under their letterhead', bare(words(out.other)).endsWith(bare(out.otherPlain.pages.filter((p) => kind(p) === 'estimate'))) && /Sample Roofing LLC/i.test(words(out.other)[0].text));
  ok('nothing of NBD\'s is on their pages', out.other.pages.filter((p) => ['about', 'photos'].includes(kind(p))).every((p) => !/No Big Deal|\bNBD\b/i.test(p.text)));

  section('Every page of every print');
  for (const k of Object.keys(out)) {
    const ps = out[k].pages, n = ps.length;
    ok(`${k}: the total is on it`, ps.some((p) => p.text.includes(PAY.total)), PAY.total);
    // Words past the running footer, or a picture: a page that ran over by one line still counts as a page.
    const has = (p) => p.images || flat(p).replace(/(NoBigDealHomeSolutions|SampleRoofingLLC)·[\d()-]+ProjectEstimatePage\d+of\d+/, '').length > 10;
    ok(`${k}: no blank page`, ps.every((p) => p.ink > 0.001 && has(p)), ps.map((p) => p.ink.toFixed(4)).join(' '));
    if (k !== 'other') ok(`${k}: the cover is on page one, under the letterhead`, kind(ps[0]) === 'cover' && /projectestimate/i.test(flat(ps[0])) && ps.filter((p) => kind(p) === 'cover').length === 1);
    ok(`${k}: no words past an edge`, ps.every((p) => !p.off.length), JSON.stringify(ps.map((p) => p.off)));
    ok(`${k}: page numbers run 1 to ${n}`, ps.every((p, i) => kind(p) === 'pdf' || p.text.includes(`Page ${i + 1} of ${n}`)));
  }
  ok('every picture address was answered', !missed.length, missed.join(' '));
  done();
  process.exit(process.exitCode || 0); // Chromium's helpers can hold the run open
})().catch((e) => { console.error(e); process.exit(1); });
