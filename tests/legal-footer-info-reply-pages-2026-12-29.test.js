/**
 * tests/legal-footer-info-reply-pages-2026-12-29.test.js
 *
 * Joe, 2026-12-29, taken out of draft #3474 plus one new item:
 *   A. money and claim papers name the registered company ("No Big Deal Solutions LLC") in the footer;
 *      the letterhead, contracts and every other paper keep the brand name. Checks are payable to it too
 *   B. replies to customer emails go to info@ (From and Zelle stay on jd@)
 *   C. Download PDF writes "Page 2 of 3" in the bottom margin, tried here with the shipped PDF engine
 *      (the viewer's side of it is in doc-viewer-installed-pdf-2026-12-10.test.js)
 *
 * Runs the shipped code. Made-up people and places.
 * Run: node tests/legal-footer-info-reply-pages-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const H = require('./helpers/clause-v1-harness');
const { sliceFn } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const file = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 400)));
}

(async () => {
const LLC = 'No Big Deal Solutions LLC', BRAND = 'No Big Deal Home Solutions';

console.log('A. the company in the footer');
const OAKS = { legalName: 'Oaks Roofing', seal: 'ORC', colors: {}, contact: { email: 'office@oaks.example', phone: '(555) 010-0000' } };
const world = (brand) => { const e = H.docs(brand ? { brand } : {}); H.load(e, 'docs/pro/js/document-generator-library.js'); return e.win; };
const nbd = world(), oaks = world(OAKS), oaksLlc = world(Object.assign({ entityName: 'Oaks & Sons LLC' }, OAKS));
const paper = (win, type) => String(win.NBDDocGen.getHTML(type, { homeownerName: 'Jane Smith', address: H.OH_ADDR, claimNumber: 'CLM-8', insuranceCompany: 'State Farm', companyProfile: H.profileFor(win, H.BIZ_ADDR),
  totalPrice: 9000, contractPrice: 9000, invoiceNumber: 'INV-1', receiptNumber: 'RCT-1', amountPaid: 500, paymentDate: 'December 1, 2026', lineItems: [{ description: 'Roof', qty: 1, unit: 'job', unitPrice: 9000 }],
  supplementItems: [], workDescription: 'Roof replacement', completionDate: '2026-11-10' }));
const footerName = (h) => { const all = [...h.replace(/<style[\s\S]*?<\/style>/gi, '').matchAll(/class="footer-brand">([^<]*)</g)]; return all.length ? all[all.length - 1][1].trim() : null; };
for (const t of ['proposal', 'inspectionInsurance', 'supplement_request', 'invoice', 'receipt', 'lien_waiver']) {
  ok(t + ': NBD prints the LLC', footerName(paper(nbd, t)) === LLC, footerName(paper(nbd, t)));
  ok(t + ': a company with a legal name set prints its own, escaped', footerName(paper(oaksLlc, t)) === 'Oaks &amp; Sons LLC', footerName(paper(oaksLlc, t)));
  ok(t + ': a company with none set keeps its brand name', footerName(paper(oaks, t)) === 'Oaks Roofing', footerName(paper(oaks, t)));
}
for (const t of ['contract', 'work_authorization', 'warranty_certificate', 'certificate_of_completion', 'inspectionHomeowner']) {
  ok(t + ': the footer keeps the brand name', footerName(paper(nbd, t)) === BRAND, footerName(paper(nbd, t)));
}
// Checks are payable to the LLC (Joe, 2026-12-29: "The LLC"): the three papers that name a payee.
const payee = (h) => (/payable to (?:<strong>)?([^<]*?)(?:<\/strong>|\. Questions)/.exec(h) || [])[1];
for (const t of ['invoice', 'payment_agreement']) {
  const got = [nbd, oaksLlc, oaks].map((w) => payee(paper(w, t)));
  ok(t + ': checks go to the LLC; another company\'s to its legal name, or its brand name with none set', JSON.stringify(got) === JSON.stringify([LLC, 'Oaks &amp; Sons LLC', 'Oaks Roofing']), got);
}
ok('Stripe invoice: checks go to the LLC, with or without bank payment offered', (() => {
  const src = file('functions/stripe-crm-invoice.js'), run = vm.runInNewContext('(' + sliceFn(src, 'footerFor') + ')');
  return [run('jd@x.test', true), run('', false)].every((h) => payee(h) === LLC);
})());
ok('the invoice letterhead keeps the brand name', /class="letterhead-name">No Big Deal Home Solutions</.test(paper(nbd, 'invoice')));

// The server's own PDFs: the running footer Chromium prints on every page.
const R = file('functions/render-pdf.js');
const constant = (name) => { const a = R.indexOf('const ' + name + ' = {'); return R.slice(a, R.indexOf('\n};', a) + 3); };
const server = (saved) => {
  const sb = { logger: { warn() {}, error() {} }, NBD_OWNER_UID: 'nbd-uid', getFirestore: () => ({ collection: () => ({ doc: (id) => ({ get: async () => ({ exists: id in saved, data: () => saved[id] }) }) }) }) };
  vm.createContext(sb);
  vm.runInContext([constant('NBD_DOC_COMPANY'), constant('NEUTRAL_DOC_COMPANY'), sliceFn(R, 'hbsEsc'), sliceFn(R, 'buildFooterTemplate'), sliceFn(R, 'resolveDocCompany')].join('\n'), sb);
  return async (id, docType) => sb.buildFooterTemplate(await sb.resolveDocCompany(id), { docType }, 'X-1');
};
const plain = server({}), set = server({ 'nbd-uid': { brand: { legalName: BRAND, entityName: 'Renamed Solutions LLC' } }, o1: { brand: OAKS }, o2: { brand: Object.assign({ entityName: 'Oaks & Sons LLC' }, OAKS) } });
for (const t of ['Project Estimate', 'Invoice', 'Payment Receipt']) {
  const h = await plain('nbd-uid', t);
  ok('server ' + t + ': NBD prints the LLC, not the brand', h.includes(LLC) && !h.includes(BRAND), h);
}
ok('server contract, warranty and photo report keep the brand', (await Promise.all(['Project Contract', 'Warranty Certificate', 'Photo Report'].map((t) => plain('nbd-uid', t)))).every((h) => h.includes(BRAND) && !h.includes(LLC)));
ok('server: a legal name saved in NBD\'s Company Profile is the one that prints', (await set('nbd-uid', 'Invoice')).includes('Renamed Solutions LLC'));
ok('server: another company prints its own legal name, or its brand name with none set', (await set('o2', 'Invoice')).includes('Oaks &amp; Sons LLC') && (await set('o1', 'Invoice')).includes('Oaks Roofing'));
ok('server: a company with no profile gets no name of ours', !/No Big Deal/.test(await plain('someone', 'Invoice')));

// The Classic Builder's own estimate export.
const exported = async (brand) => {
  const opened = [], node = () => ({ style: {}, value: '', innerHTML: '', textContent: '', appendChild() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  const document = { head: node(), body: node(), createElement: node, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
  const win = { document, addEventListener() {}, _brand: () => brand, _isNbdPlatformTenant: () => brand !== OAKS && brand.entityName !== 'Oaks & Sons LLC', _tenantFileName: (s) => s, NBDDocViewer: { open: (o) => { opened.push(o); } } };
  win.window = win;
  const store = { getItem: () => null, setItem() {}, removeItem() {} };
  const sb = { window: win, document, localStorage: store, sessionStorage: store, console: { log() {}, warn() {}, error() {}, info() {} }, setTimeout, clearTimeout, navigator: {}, location: { origin: 'https://example.test', hostname: 'x' }, showToast() {} };
  vm.createContext(sb);
  vm.runInContext(file('docs/pro/js/estimates.js'), sb);
  vm.runInContext('selectedTier = "better"; estData = { addr: "1 Elm St", rows: [], grandTotal: 100, sq: 1 };', sb);
  await vm.runInContext('exportEstimate()', sb);
  return (/<div class="footer"><span>([^<]*)</.exec((opened[0] || {}).html || '') || [])[1];
};
const foots = [await exported({ entityName: LLC }), await exported({}), await exported(OAKS), await exported(Object.assign({ entityName: 'Oaks & Sons LLC' }, OAKS))];
ok('Classic Builder export: the LLC, then the brand with none set, then another company\'s own', JSON.stringify(foots) === JSON.stringify([LLC + ' — Greater Cincinnati', BRAND + ' — Greater Cincinnati', 'Oaks Roofing', 'Oaks &amp; Sons LLC']), foots);

console.log('B. replies go to info@');
const INFO = 'info@nobigdealwithjoedeal.com';
const Q = require('../functions/quick-quote.js'), S = require('../functions/storm-tips-logic.js');
ok('quick quote and storm tips: from jd@, replies to info@', Q.NBD_REPLY_TO === INFO && S.REPLY_TO === INFO && /<jd@/.test(Q.NBD_FROM) && /<jd@/.test(S.FROM));
const servers = fs.readdirSync(path.join(ROOT, 'functions')).filter((f) => f.endsWith('.js'));
const replies = (who) => servers.filter((f) => file('functions/' + f).split('\n').some((l) => new RegExp('reply_?to\\b[^=:]*[=:]\\s*\'' + who + '@nobigdealwithjoedeal', 'i').test(l)));
ok('no email sets jd@ as its reply address, and the ten that name one name info@', replies('jd').length === 0 && replies('info').length === 10, { jd: replies('jd'), info: replies('info') });
ok('Zelle stays on jd@', require('../functions/zelle-contact.js').NBD_ZELLE.email === 'jd@nobigdealwithjoedeal.com');

console.log('C. page numbers, with the shipped PDF engine');
{
  // Only the drawing of the document (html2canvas) is stood in for: a blank surface as tall as the pages asked for.
  const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=';
  const mk = (t) => ({ tagName: t, style: {}, childNodes: [], width: 0, height: 0, appendChild() {}, setAttribute() {}, getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => JPG, addEventListener() {}, querySelectorAll: () => [] });
  const w = { console, setTimeout, clearTimeout, navigator: { userAgent: 'x' }, atob, btoa, URL, Blob, TextEncoder, TextDecoder, location: { href: 'https://x.test/', protocol: 'https:' }, addEventListener() {}, HTMLElement: function () {}, Element: function () {}, Node: function () {},
    document: { createElement: mk, createElementNS: (n, t) => mk(t), body: mk('body'), head: mk('head'), documentElement: mk('html'), createTextNode: () => ({}), querySelectorAll: () => [], addEventListener() {} } };
  w.window = w.self = w.globalThis = w; w.document.defaultView = w;
  vm.createContext(w);
  ['jspdf/4.2.1/jspdf.umd.min.js', 'html2pdf/0.14.0/html2pdf.nbd.min.js'].forEach((f) => vm.runInContext(file('docs/assets/vendor/' + f), w));
  vm.runInContext(sliceFn(file('docs/pro/js/nbd-doc-viewer-export.js'), 'numberPages') + '\nwindow.opt = { margin: [10, 10, 10, 10], filename: "x.pdf", image: { type: "jpeg", quality: 0.95 }, jsPDF: { unit: "mm", format: "letter", orientation: "portrait", compress: false } };', w);
  const words = async (pages) => {
    const worker = w.html2pdf().set(w.opt);
    await worker;
    worker.prop.canvas = Object.assign(mk('canvas'), { width: 1482, height: Math.floor(1482 * (259.4 / 195.9) * pages) - 4 });
    await worker.toPdf();
    w.numberPages(worker.prop.pdf);
    const raw = Buffer.from(await (await worker.outputPdf('blob')).arrayBuffer()).toString('latin1');
    // "x y Td" is measured in points from the bottom left corner of the page.
    return { pages: worker.prop.pdf.getNumberOfPages(), text: [...raw.matchAll(/([\d.]+) ([\d.]+) Td\s*\(([^)]*)\) Tj/g)].map((m) => ({ s: m[3], x: +m[1], y: +m[2] })) };
  };
  const three = await words(3), one = await words(1);
  ok('three pages: each carries its own number and the total', three.pages === 3 && three.text.map((t) => t.s).join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', three);
  ok('...inside the empty bottom margin, at the right', three.text.every((t) => t.y > 8 && t.y + 8 < 28.3 && t.x > 500 && t.x < 584), three.text);
  ok('one page: no number', one.pages === 1 && one.text.length === 0, one);
}

console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
if (fails.length) { fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
