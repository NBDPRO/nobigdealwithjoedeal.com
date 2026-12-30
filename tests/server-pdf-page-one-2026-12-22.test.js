#!/usr/bin/env node
/*
 * server-pdf-page-one-2026-12-22.test.js — page one of every server PDF holds the
 * letterhead AND the cover.
 *
 * The shared cover (`.cover-v2`, functions/print/design-system.css) was 8.4in tall,
 * about 10pt more than the room under the letterhead, so on all eight documents it
 * moved to page two whole and page one printed nearly empty. Nothing caught it: every
 * other suite reads the HTML, and the HTML was right.
 *
 * So this prints all eight with functions/render-pdf.js itself (real Handlebars, the
 * function's own Chromium), for NBD and for a company with a long name, then reads the
 * PDFs back with the pdf.js we ship. Customers, prices and companies are made up.
 *
 * NBD_PDF_OUT=<folder> keeps the PDFs, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has functions/ deps and a browser).
 * Run from tests/: node server-pdf-page-one-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const Module = require('module');
const { suite } = require('./lib/src-kit');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const { ok, section, done } = suite('Page one of every server PDF');
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1', LONG = 'Greater Example Roofing, Siding and Exterior Restoration of Southwest Ohio LLC';

// ── Firebase and the picture addresses, stood in for ──────────────
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const profile = { brand: { legalName: LONG, tagline: 'Roofing, siding, gutters and storm repair', logoUrl: 'https://nobigdealwithjoedeal.com/assets/images/apple-touch-icon.png', contact: { phone: '555-0100', email: 'office@example.com', address: '1 Sample Way' }, colors: { primary: '#224466' } } };
const db = { collection: () => ({ doc: (id) => ({ get: async () => ({ exists: id === 'co', data: () => profile }) }) }) };
const quiet = { info() {}, warn() {}, error: (...a) => console.log('  · log', ...a) };
const PHOTO = (n) => `https://photos.example/${n}.jpg`;
const PHOTOS = ['projects/brick-colonial-full-reroof-1.jpg', 'drone-hero-crew-portrait.webp', 'projects/aerial-dual-property.jpg'];
const answer = (req) => {
  const u = new URL(req.url()), p = u.hostname === 'photos.example' && path.join(ROOT, 'docs/assets/images', PHOTOS[+u.pathname.slice(1, 2)]);
  const file = p || (u.hostname === 'nobigdealwithjoedeal.com' && path.join(ROOT, 'docs', u.pathname));
  if (!file) return req.continue();
  if (!fs.existsSync(file)) return req.abort();
  return req.respond({ status: 200, contentType: { '.webp': 'image/webp', '.png': 'image/png' }[path.extname(file)] || 'image/jpeg', body: fs.readFileSync(file) });
};
let running = null, launches = 0;
const realLoad = Module._load;
const stubs = {
  'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError }, 'firebase-functions/v2': { logger: quiet },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue: {} }, 'firebase-admin/storage': { getStorage: () => ({}) },
  './shared': { callableRateLimit: async () => {}, assertNotViewer() {} }, './integrations/sentry': { withSentry: (_n, fn) => fn },
  'puppeteer-core': { launch: async (o) => {
    launches++;
    running = await realLoad(path.join(FN, 'node_modules', 'puppeteer-core'), module, false).launch(o);
    const newPage = running.newPage.bind(running);
    running.newPage = async () => { const page = await newPage(); await page.setRequestInterception(true); page.on('request', (r) => { Promise.resolve(answer(r)).catch(() => {}); }); return page; };
    return running;
  } },
};
Module._load = function (q) { return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : realLoad.apply(this, arguments); };

// ── One made-up job on every document ─────────────────────────────
const row = (description, quantity, unit, unitPrice) => ({ code: 'S1', description, quantity, unit, unitPrice, lineTotal: quantity * unitPrice, category: 'Roofing' });
const ROWS = [row('Tear off the old roof and haul it away', 24, 'SQ', 100), row('Architectural shingles', 24, 'SQ', 300), row('Ridge vent', 50, 'LF', 8)];
const pics = [0, 1, 2].map((n) => ({ url: PHOTO(n), caption: 'Sample photo', area: 'Front slope', location: 'Front slope', n: n + 1 }));
const cover = (tagline, sub, meta) => ({
  coverTagline: tagline, coverSub: sub,
  preparedFor: { name: 'Pat Sample', address: '123 Example Street, Cincinnati, OH 45202', projectLine: 'Roof replacement', customerId: 'SAMPLE-1' },
  preparedBy: { name: 'Sam Rep', role: 'Project manager', phone: '555-0101', email: 'sam@example.com' },
  projectMeta: meta.map((m) => ({ label: m[0], value: m[1] })),
});
const DAY = 'December 22, 2026', SUM = { headline: 'What this covers.', body: 'Sample text.' };
const DOCS = {
  estimate: Object.assign(cover('Built to last.<br>Priced to fit.', 'A clear estimate, with the scope written out.', [['Estimate Date', DAY], ['Estimate No.', 'S-1'], ['Valid For', '30 days']]), { summary: SUM, lines: ROWS, linePricing: true, subtotal: 10000, tax: 0, total: 10000, terms: { validityDays: 30, validUntil: 'January 21, 2027' } }),
  contract: Object.assign(cover('The work,<br>in writing.', 'What we will do, what it costs and when it happens.', [['Contract Date', DAY], ['Contract No.', 'S-2'], ['Price', '$10,000']]), { contract: { number: 'S-2', date: DAY, startDate: 'January 11, 2027' }, scope: ['Tear off the old roof', 'Install new shingles'], contractPrice: 10000, paymentSchedule: [{ stage: 'Deposit', amount: 5000, dueDescription: 'At signing' }, { stage: 'Balance', amount: 5000, dueDescription: 'At completion' }], paymentTerms: 'As scheduled.', materials: 'Architectural shingles.', warranty: 'See the certificate.', rightToCancel: 'See the attached Notice of Cancellation form.', additionalTerms: [], transactionDate: '2026-12-22', jurisdiction: { address: '123 Example Street, Cincinnati, OH 45202', zip: '45202', jobType: 'retail' } }),
  invoice: Object.assign(cover('Thanks for<br>your business.', 'What was done and what is due.', [['Invoice No.', 'S-3'], ['Due', 'December 29, 2026'], ['Status', 'DUE']]), { summary: SUM, invoice: { number: 'S-3', date: DAY, dueDate: 'December 29, 2026', status: 'DUE' }, lines: ROWS, subtotal: 10000, tax: 0, total: 10000, paymentsReceived: 5000, balanceDue: 5000 }),
  changeOrder: Object.assign(cover('A change<br>to the plan.', 'What is added, what comes off and the new total.', [['Date', DAY], ['Change Order', 'S-4'], ['Contract', 'S-2']]), { changeOrder: { number: 'S-4', originalContractNumber: 'S-2', originalDate: DAY }, description: 'Replace two sheets of decking.', itemsAdded: [row('Decking', 2, 'EA', 100)], itemsRemoved: [], originalTotal: 10000, netChange: 200, newTotal: 10200, scheduleImpact: 'None.' }),
  receipt: Object.assign(cover('Payment<br>received.', 'Keep this with your project records.', [['Date', DAY], ['Receipt No.', 'S-5'], ['Amount', '$5,000']]), { payment: { number: 'S-5', date: DAY, method: 'Check', reference: '1001' }, amount: 5000, contractTotal: 10000, priorPayments: 0, balanceRemaining: 5000, appliedTo: 'Roof replacement' }),
  warranty: Object.assign(cover('', '', [['Installed', DAY], ['Certificate', 'S-6'], ['Package', 'Preferred']]), { owner: 'Pat Sample', address: '123 Example Street, Cincinnati, OH 45202', dateFormatted: DAY, work: 'Roof replacement', tier: 'preferred', tierLabel: 'Preferred', tierLabelLong: 'Preferred', tierTerms: 'Sample terms.', certNumber: 'S-6', isPreferred: true, manufacturerLine: 'Per manufacturer.', workmanshipLine: 'Sample line.' }),
  inspection: Object.assign(cover('Your roof,<br>top to bottom.', 'What was seen, with photos.', [['Inspection Date', DAY], ['Report No.', 'S-7'], ['Claim No.', '—']]), { leadName: 'Pat Sample', address: '123 Example Street', inspectionDate: '2026-12-22', inspectorName: 'Sam Rep', reportNumber: 'S-7', summary: SUM, stats: [{ label: 'Slopes', value: '4' }], property: [{ label: 'Stories', value: '2' }], findings: [{ component: 'Shingles', condition: 'Fair', notes: 'Some wear.' }], photos: pics, recommendations: 'Sample text.' }),
  photoReport: Object.assign(cover('Your project,<br>in photos.', 'Before, during and after.', [['Report Date', DAY], ['Photos', '3'], ['Job', 'S-8']]), { opts: { cover: 'hero' }, summary: SUM, stats: [{ label: 'Photos', value: '3' }], sections: [{ id: 'a', title: 'Before', photos: pics }] }),
  // The paid-job packet's own template is its cover; the parts behind it are the documents above (job-packet.js).
  packet: cover('Paid in full.<br>Thank you.', 'Keep this with your home records.', [['Job total', '$10,000'], ['Paid in full', DAY], ['Packet No.', 'S-9']]),
};
const WITH_PHOTO = ['estimate', 'inspection', 'photoReport', 'packet'];
const ONE_PAGE = ['receipt']; // a receipt is one page, heading and all (Joe, 2026-12-25)

// ── Reading a PDF back ────────────────────────────────────────────
const READER = `<!doctype html><meta charset="utf-8"><script type="module">
import * as pdfjs from '/assets/vendor/pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
window.readPdf = async (b64) => {
  const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }).promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), items = (await page.getTextContent()).items.filter((i) => i.str.trim()), ops = await page.getOperatorList();
    out.push({ text: items.map((i) => i.str).join('').replace(/\\s+/g, ''), images: ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length,
      body: items.filter((i) => i.transform[5] > 45).map((i) => i.str).join('').length, // words above the running footer
      low: Math.min(...items.filter((i) => i.transform[5] > 45).map((i) => i.transform[5])),
      off: items.filter((i) => i.transform[4] < -1 || i.transform[4] + i.width > v.width + 1).map((i) => i.str) });
  }
  return out;
};
window.ready = true;
</script>`;

(async () => {
  const R = require(path.join(FN, 'render-pdf.js')), out = {};
  const print = async (name, key, company, more, css) => {
    const d = await R.buildDocHtml(key, Object.assign({}, DOCS[key], more), company);
    out[name] = { key, bytes: await R.htmlToPdf(css ? d.html.replace('</style>', css + '</style>') : d.html, d.company, d.tmplCfg, d.docNumber) };
  };
  // The crew sheet and the supplement packet are working papers with no cover page (2026-12-30): nothing here applies to them.
  const NO_COVER = ['crewSheet', 'supplement'], KEYS = Object.keys(R.TEMPLATES).filter((k) => !NO_COVER.includes(k));
  for (const key of KEYS) {
    await print(key, key, NBD);
    await print(key + '-other', key, 'co');
    if (WITH_PHOTO.includes(key)) await print(key + '-photo', key, NBD, { coverPhoto: PHOTO(0), coverCaption: '123 Example Street' });
  }
  await print('estimate-other-photo', 'estimate', 'co', { coverPhoto: PHOTO(1), coverTagline: 'Clear prices, careful crews, and one person to call from the first day to the last' });
  await print('control', 'estimate', NBD, null, '.cover-v2{min-height:8.4in!important}');
  await running.close();
  if (process.env.NBD_PDF_OUT) {
    fs.mkdirSync(process.env.NBD_PDF_OUT, { recursive: true });
    Object.keys(out).forEach((k) => fs.writeFileSync(path.join(process.env.NBD_PDF_OUT, k + '.pdf'), out[k].bytes));
  }

  const server = http.createServer((q, s) => {
    if (q.url === '/r.html') { s.writeHead(200, { 'Content-Type': 'text/html' }); return s.end(READER); }
    const f = /^\/assets\/vendor\/pdfjs\/[a-z.]+$/.test(q.url) && path.join(ROOT, 'docs', q.url);
    if (!f || !fs.existsSync(f)) { s.writeHead(404); return s.end(); }
    s.writeHead(200, { 'Content-Type': 'text/javascript' }); return s.end(fs.readFileSync(f));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(), page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/r.html`);
  await page.waitForFunction('window.ready === true');
  for (const k of Object.keys(out)) out[k].pages = await page.evaluate((b) => window.readPdf(b), Buffer.from(out[k].bytes).toString('base64'));

  const isCover = (p) => /PreparedFor/i.test(p.text) && /PatSample/.test(p.text);
  section('The check can see the bug');
  ok('control: at the old height the cover is on page two and page one is only the letterhead', !isCover(out.control.pages[0]) && isCover(out.control.pages[1]) && out.control.pages[0].text.length < 200, out.control.pages.map((p) => p.text.slice(0, 60)).join(' | '));
  delete out.control;

  section('Every document');
  ok('one browser printed all of them', launches === 1, String(launches));
  ok('all nine are here', new Set(Object.keys(out).map((k) => out[k].key)).size === 9 && Object.keys(DOCS).length === KEYS.length);
  for (const k of Object.keys(out)) {
    const ps = out[k].pages, name = /-other/.test(k) ? 'GreaterExample' : 'NoBigDeal', last = DOCS[out[k].key].projectMeta[2].value.replace(/\s+/g, '');
    console.log(`  · ${k}: ${ps.length} pages, lowest words on page one ${ps[0].low.toFixed(0)}pt up, ${ps[0].images} pictures there`);
    ok(`${k}: letterhead and the whole cover on page one`, isCover(ps[0]) && ps[0].text.toLowerCase().startsWith(name.toLowerCase()) && ps[0].text.includes(last) && (ONE_PAGE.includes(out[k].key) ? ps.length === 1 : !(ps[1] && isCover(ps[1]))), ps.map((p) => p.text.slice(0, 80)).join(' | '));
    ok(`${k}: no empty page, no words past an edge`, ps.every((p) => (p.images || p.body > 20) && !p.off.length), JSON.stringify(ps.map((p) => [p.body, p.off])));
    ok(`${k}: the cover stays above the footer`, ps[0].low > 60, String(ps[0].low));
    if (/-photo/.test(k)) ok(`${k}: the cover photo is there`, ps[0].images >= 2, String(ps[0].images));
  }
  await browser.close(); server.close();
  done();
  process.exit(process.exitCode || 0); // Chromium's helpers can hold the run open
})().catch((e) => { console.error(e); process.exit(1); });
