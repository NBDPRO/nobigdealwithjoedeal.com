#!/usr/bin/env node
/*
 * roof-brand-real-pdf-2026-12-22.test.js — a GAF quote and a TAMKO quote, printed.
 *
 * The estimate builder makes each quote the way a rep does (preset, maker button,
 * Customer Total copy) and the payload it would send is printed by
 * functions/render-pdf.js itself: real Handlebars, real Chromium. The PDFs are then
 * read back with the pdf.js we ship. The customer and the job are made up.
 *
 * NBD_PDF_OUT=<folder> keeps the PDFs, so a person can look at them.
 * Wired by name in ci.yml (E-sign suites job: it has functions/ deps and a browser).
 * Run from tests/: node roof-brand-real-pdf-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const Module = require('module');
const { suite } = require('./lib/src-kit');
const world = require('./lib/estimate-world');

const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const NBD = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const { ok, section, done } = suite('A GAF quote and a TAMKO quote, printed');

// ── The quote, from the builder ───────────────────────────────────
async function quote(maker) {
  const W = world(true);
  let sent = null;
  W._functions = {};
  W._httpsCallable = () => async (a) => { sent = a; return { data: { ok: true, url: 'x' } }; };
  W.NBDDocViewer = { open() {} };
  W._companyProfileLoaded = true;
  const V = W.EstimateV2UI, S = V._test.getState();
  Object.assign(S, { jobMode: 'cash', mode: 'per-sq', tier: 'better', customer: { name: 'Pat Sample', address: '123 Example Street, Cincinnati, OH 45202' } });
  Object.assign(S.measurements, { rawSqft: 2000, eaveLf: 120, ridgeLf: 40, rakeLf: 100, valleyLf: 30, pipes: 3, chimneys: 1, stories: 2 });
  V.loadPreset('standard-reroof');
  V.setRoofBrand(maker);
  await V.finalize('retail-quote');
  return JSON.parse(JSON.stringify(sent.payload));
}

// ── Firebase, stood in for ────────────────────────────────────────
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const db = { collection: () => ({ doc: () => ({ get: async () => ({ exists: false }) }) }) };
const quiet = { info() {}, warn() {}, error: (...a) => console.log('  · log', ...a) };
let running = null;
const realLoad = Module._load;
const stubs = {
  'firebase-functions/v2/https': { onCall: (_o, fn) => fn, HttpsError }, 'firebase-functions/v2': { logger: quiet },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue: {} }, 'firebase-admin/storage': { getStorage: () => ({}) },
  './shared': { callableRateLimit: async () => {}, assertNotViewer() {} }, './integrations/sentry': { withSentry: (_n, fn) => fn },
};

// ── Reading a PDF back ────────────────────────────────────────────
const READER = `<!doctype html><meta charset="utf-8"><script type="module">
import * as pdfjs from '/assets/vendor/pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
window.readPdf = async (b64) => {
  const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) }).promise, out = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n), v = page.getViewport({ scale: 1 }), items = (await page.getTextContent()).items.filter((i) => i.str.trim());
    out.push({ text: items.map((i) => i.str).join(' ').replace(/\\s+/g, ' '), off: items.filter((i) => i.transform[4] < -1 || i.transform[4] + i.width > v.width + 1).map((i) => i.str) });
  }
  return out;
};
window.ready = true;
</script>`;

(async () => {
  const payloads = { gaf: await quote('gaf'), tamko: await quote('tamko') };
  Module._load = function (q) {
    if (q === 'puppeteer-core') return { launch: async (o) => { running = await realLoad(path.join(FN, 'node_modules', 'puppeteer-core'), module, false).launch(o); return running; } };
    return Object.prototype.hasOwnProperty.call(stubs, q) ? stubs[q] : realLoad.apply(this, arguments);
  };
  const { chromium } = require('playwright');
  const R = require(path.join(FN, 'render-pdf.js')), pdf = {};
  for (const k of Object.keys(payloads)) {
    const d = await R.buildDocHtml('estimate', payloads[k], NBD);
    pdf[k] = await R.htmlToPdf(d.html, d.company, d.tmplCfg, d.docNumber);
  }
  await running.close();
  if (process.env.NBD_PDF_OUT) {
    fs.mkdirSync(process.env.NBD_PDF_OUT, { recursive: true });
    Object.keys(pdf).forEach((k) => fs.writeFileSync(path.join(process.env.NBD_PDF_OUT, k + '-quote.pdf'), pdf[k]));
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
  const pages = {};
  for (const k of Object.keys(pdf)) pages[k] = await page.evaluate((b) => window.readPdf(b), Buffer.from(pdf[k]).toString('base64'));
  const all = (k) => pages[k].map((p) => p.text).join(' ');
  Object.keys(pages).forEach((k) => console.log(`  · ${k}: ${pages[k].length} pages, characters on each: ${pages[k].map((p) => p.text.length).join(' ')}`));

  section('Each quote names its own maker');
  ok('GAF: NS, HDZ and UHDZ with System Plus, and no TAMKO line but HailGuard', ['Timberline NS', 'Timberline HDZ', 'Timberline UHDZ', 'GAF System Plus'].every((w) => all('gaf').includes(w)) && !/Heritage|Titan XT|StormFighter/.test(all('gaf')));
  ok('TAMKO: Heritage, Titan XT and StormFighter FLEX with TAMKO Shield, and no GAF product or warranty', ['TAMKO Heritage', 'TAMKO Titan XT', 'TAMKO StormFighter FLEX', 'TAMKO Shield'].every((w) => all('tamko').includes(w)) && !/Timberline|FeltBuster|Tiger Paw|Deck-Armor|System Plus/.test(all('tamko')));
  section('Both');
  for (const k of Object.keys(pages)) {
    ok(`${k}: the vent plan prints`, /Two flow attic vents/.test(all(k)) && /One Roto attic turbine/.test(all(k)) && !/ridge vent/i.test(all(k)));
    ok(`${k}: the cover is on page one`, /Pat Sample/.test(pages[k][0].text), pages[k][0].text.slice(0, 200));
    ok(`${k}: all five packages are there, nothing past an edge`, ['Economy', 'Standard', 'Preferred', 'Elite', 'Beyond'].every((w) => all(k).toLowerCase().includes(w.toLowerCase())) && pages[k].every((p) => !p.off.length), JSON.stringify(pages[k].map((p) => p.off)));
  }
  ok('the same prices on both', JSON.stringify(payloads.gaf.tierList.map((t) => t.total)) === JSON.stringify(payloads.tamko.tierList.map((t) => t.total)));
  await browser.close(); server.close();
  done();
  process.exit(process.exitCode || 0); // Chromium's helpers can hold the run open
})().catch((e) => { console.error(e); process.exit(1); });
