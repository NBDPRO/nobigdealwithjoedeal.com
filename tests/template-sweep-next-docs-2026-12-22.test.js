/**
 * tests/template-sweep-next-docs-2026-12-22.test.js
 *
 * Second batch of the 2026-12-22 template sweep, on papers a customer, a crew
 * or an adjuster reads. Every check runs the shipped code and reads what it
 * prints. Made-up people, places and prices.
 *
 * Run: node tests/template-sweep-next-docs-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFn } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const js = (f) => fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  failed++; fails.push(name);
  console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)));
}
function section(t) { console.log('\n' + t); }
const cents = (v) => Math.round(Number(String(v).replace(/[$,]/g, '')) * 100);
const text = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const ADDR = '1420 Birch Ridge Rd, Cincinnati, OH 45230';
const OAKS = { legalName: 'Oaks Roofing LLC', displayName: 'Oaks Roofing', docPrefix: 'OAK', seal: 'OR', tagline: 'Roofs done right',
  colors: { primary: '#333333', secondary: '#1A1A1A', accent: '#C2410C' },
  contact: { phone: '(513) 555-0100', email: 'office@oaks.example', website: 'oaks.example', address: '12 Mill St, Goshen, OH 45122' } };

// One page of the app, signed in as NBD or as another company.
function page(tenant, files) {
  const nbd = tenant !== 'oaks';
  const uid = nbd ? NBD_UID : 'oaks1';
  const els = {};
  const node = () => ({ style: {}, dataset: {}, value: '', innerHTML: '', textContent: '', appendChild() {}, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, focus() {}, remove() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} } });
  const document = { head: node(), body: node(), createElement: node, addEventListener() {}, removeEventListener() {}, getElementById: (id) => els[id] || null, querySelector() { return null; }, querySelectorAll() { return []; } };
  const store = { getItem() { return null; }, setItem() {}, removeItem() {} };
  const opened = [], asked = [];
  const win = { document, localStorage: store, addEventListener() {}, removeEventListener() {}, _user: { uid, displayName: nbd ? 'Joe Deal' : 'Pat Oaks' }, _userClaims: { companyId: uid }, _companyProfileLoaded: true,
    NBDDocViewer: { open: (o) => { opened.push(o); } }, showToast() {}, _functions: {},
    _httpsCallable: () => async (arg) => { asked.push(arg); return { data: { ok: true, url: 'https://example.test/x.pdf', filename: arg.filename } }; } };
  win.window = win;
  const sb = { window: win, document, localStorage: store, navigator: {}, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout, clearTimeout, Date, Math, JSON, Promise, Intl,
    location: { hostname: 'x', origin: 'https://example.test' }, showToast() {}, CSS: { escape: String } };
  vm.createContext(sb);
  files.forEach((f) => vm.runInContext(js(f), sb, { filename: f }));
  if (!nbd) win._companyProfile = Object.assign(JSON.parse(JSON.stringify(win._companyProfile || {})), { brand: OAKS });
  return { win, sb, els, opened, asked, set: (id, value) => { els[id] = Object.assign(node(), { value: String(value), textContent: String(value) }); return els[id]; } };
}
const DOC_FILES = ['ky-insurance-law.js', 'deposit-rule.js', 'tenant-rules.js', 'company-profile.js', 'estimate-config.js', 'customer-estimate-rows.js',
  'document-generator.js', 'document-generator-templates.js', 'document-generator-library.js'];
const JT_FILES = ['product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js'];

(async () => {
section('1. Another company\'s paper never promises NBD\'s workmanship years');
{
  const SIDING = 'jt_ex_siding_replace_elevation', GUTTER = 'jt_gi_k5_seamless_full', BOOT = 'jt_rr_pipe_boot_1';
  const TERMS = 'Workmanship warranty terms are as stated in your written agreement.';
  const of = (p) => (ids, o) => {
    const JT = p.win.JobTemplates;
    return p.win.NBDCustomerEstimateRows.estimateWarranty(JT.buildEstimatePayload(JT.resolveSelection(ids.map((templateId) => ({ templateId })), o || {}), o || {}));
  };
  const nbd = page('nbd', DOC_FILES.concat(JT_FILES)), oaks = page('oaks', DOC_FILES.concat(JT_FILES));
  const N = of(nbd), O = of(oaks);
  const templates = oaks.win.NBD_JOB_TEMPLATES;
  const wrong = templates.filter((t) => { const w = O([t.id], { warrantyPackage: 'elite' }); return w && w.text && w.text !== TERMS; }).map((t) => t.id);
  ok('another company: no template prints a length (was 5, 10 or 20 years)', templates.length > 50 && wrong.length === 0, wrong);
  ok('another company: a job with no warranty still prints none', O([BOOT]).text === '');
  ok('another company: the "1-year" box its rep ticked still prints', O([BOOT], { repairWarranty: true }).text === '1-year workmanship warranty.');
  const mixed = O([GUTTER, BOOT], { repairWarranty: true });
  ok('another company: gutters + a ticked repair names only the repair\'s year', /^1-year workmanship warranty on [^.]+\. Workmanship warranty terms are as stated in your written agreement\.$/.test(mixed.text) && !/5-year/.test(mixed.text), mixed);
  ok('NBD is unchanged', N([GUTTER]).text === '5-year workmanship warranty.' && N([GUTTER]).years === 5 && /^10-year workmanship warranty \(Preferred package\)/.test(N([SIDING], { warrantyPackage: 'preferred' }).text), N([GUTTER]));
  const paper = (p, type, w) => text(p.win.NBDDocGen.getHTML(type, { homeownerName: 'Margaret Testworth', address: ADDR, totalPrice: 4000, contractPrice: 4000, workmanshipWarranty: w.text, workmanshipWarrantyYears: w.years }));
  for (const type of ['contract', 'warranty_certificate']) {
    const o = paper(oaks, type, O([GUTTER])), n = paper(nbd, type, N([GUTTER]));
    ok(type + ': another company\'s copy says its own agreement sets the terms', o.indexOf(TERMS) !== -1 && !/\d+-year|within that period/i.test(o), (o.match(/.{60}orkmanship.{80}/g) || []).join(' | '));
    ok(type + ': NBD\'s copy still says 5-year', /5-year workmanship warranty\./.test(n));
  }
  const picker = (p) => vm.runInNewContext(sliceFn(js('job-templates-ui.js'), 'selectionHasSiding') + ';selectionHasSiding()', {
    window: p.win, state: { selected: [SIDING] }, getTpl: (id) => templates.find((t) => t.id === id), engine: () => p.win.JobTemplates });
  ok('the "5 / 10 / 20 yr" siding buttons show for NBD, not for another company', picker(nbd) === true && picker(oaks) === false);
  ok('both copies of customer-estimate-rows.js are the same file', js('customer-estimate-rows.js') === fs.readFileSync(path.join(ROOT, 'functions/customer-estimate-rows.js'), 'utf8'));
}

section('2. The manufacturer warranty names the shingle being installed, not the tear-off');
{
  const TR = page('oaks', DOC_FILES).win.NBDTenantRules, NBDTR = page('nbd', DOC_FILES).win.NBDTenantRules;
  const li = (...names) => names.map((n) => (Array.isArray(n) ? { code: n[0], name: n[1] } : { name: n }));
  const line = (T, items, tier) => T.manufacturerWarranty({ tier: tier || 'better', lineItems: items });
  const OC = 'Owens Corning’s standard limited warranty on the Owens Corning Duration shingles (manufacturer terms apply)';
  ok('tear-off line first: the Owens Corning line still prints', line(TR, li('Tear off existing shingles, haul away', 'Owens Corning Duration shingles')) === OC, line(TR, li('Tear off existing shingles, haul away', 'Owens Corning Duration shingles')));
  ok('labor, starter and cap lines first: the same', line(TR, li(['LAB TO1', 'Tear-off comp shingles, 1 layer'], ['', 'GAF starter shingles'], ['', 'TAMKO hip and ridge shingles'], 'Shingle installation labor', 'Owens Corning Duration shingles')) === OC);
  const hail = li('Remove existing shingles', 'TAMKO HailGuard shingles');
  ok('TAMKO HailGuard keeps its hail warranty line', /^TAMKO HailGuard hail warranty/.test(line(TR, hail)), line(TR, hail));
  ok('one line that does both still counts', /^GAF’s standard limited warranty/.test(line(TR, li('Remove and replace shingles, GAF Timberline HDZ'))));
  ok('taking off a GAF roof is not a GAF warranty', line(TR, li('Tear off GAF Timberline shingles', 'Standing seam metal roof')) === TR.MFG_UNKNOWN);
  ok('NBD: tear-off first no longer hides GAF System Plus', /^GAF System Plus/.test(line(NBDTR, li('Tear off existing shingles', 'GAF Timberline HDZ'))), line(NBDTR, li('Tear off existing shingles', 'GAF Timberline HDZ')));
  ok('NBD: the same with catalog lines (LAB TO1, then the shingle)', /^GAF System Plus/.test(line(NBDTR, li(['LAB TO1', 'Tear-Off Comp Shingle'], ['RFG 240-GAF-HDZ', 'GAF Timberline HDZ']))));
}

section('3. Classic Builder PDF: the lines add up to the total');
{
  // Fill the Classic form, build the review, export; read the printed table.
  const run = async (o) => {
    const p = page(o.tenant || 'nbd', ['estimate-config.js', 'deposit-rule.js', 'company-profile.js', 'estimates.js']);
    const set = { estReviewBody: '', estMode: o.mode || 'cash', estCounty: o.county || '', estRidge: 40, estEave: 150, estHip: 0, estPipes: 2, estAddr: ADDR, estOwner: 'Margaret Testworth' };
    Object.keys(set).forEach((k) => p.set(k, set[k]));
    p.sb.R = new Proxy({}, { get: () => 0.1 }); // the internal cost rates, not printed
    vm.runInContext('estData = {}; selectedTier = "better"; estCurrentStep = 0; updateEstCalc = function () { estData.sq = ' + o.sq + '; estData.pl = "6/12"; }; collectAddOns = function () { return { totalCents: 18550, permitCents: 18550 }; };', p.sb);
    vm.runInContext('buildReview()', p.sb);
    const total = vm.runInContext('estData.grandTotal', p.sb), saved = vm.runInContext('estData.rows.length', p.sb);
    await vm.runInContext('exportEstimate()', p.sb);
    const html = p.opened[0].html;
    const rows = [...html.matchAll(/<tr><td class="code">([\s\S]*?)<\/tr>/g)].map((m) => ({ label: text('<b>' + m[1]), amount: cents(/total-cell">\$([\d,.]+)</.exec(m[1])[1]) }));
    return { rows, sum: rows.reduce((s, r) => s + r.amount, 0), printed: cents(/ESTIMATE TOTAL<\/strong><\/td><td><strong>\$([\d,.]+)/.exec(html)[1]), total: cents(total), kept: vm.runInContext('estData.rows.length', p.sb) === saved };
  };
  const cash = await run({ sq: 23.4, county: 'Hamilton' });
  ok('cash job: lines + sales tax + rounding = the total', cash.sum === cash.printed && cash.printed === cash.total && cash.rows.some((r) => /^TAX Sales tax — Hamilton County \(\d\.\d\d%\)/.test(r.label)) && cash.rows.some((r) => /^Rounding/.test(r.label)), cash);
  const ins = await run({ sq: 23.4, mode: 'insurance' });
  ok('insurance job: no tax row, and it still adds up', ins.sum === ins.printed && !ins.rows.some((r) => /Sales tax/.test(r.label)), ins);
  const small = await run({ sq: 1.5, county: 'Hamilton' });
  ok('a job lifted to the job minimum says so', small.sum === small.printed && small.rows.some((r) => /^Minimum job charge adjustment/.test(r.label)), small);
  ok('the rows saved with the estimate are not touched', cash.kept && ins.kept && small.kept);
}

section('8. Itemized insurance scope: the Date of Loss is written out, same day');
{
  const p = page('nbd', DOC_FILES.concat(['claim-wording-filter.js', 'estimate-finalization.js']));
  const field = (dateOfLoss) => {
    const out = p.win.EstimateFinalization.formatInsuranceScope({ mode: 'insurance', jobMode: 'insurance', insurance: true, lines: [], total: 1000, subtotal: 1000 }, { customer: { name: 'Margaret Testworth', address: ADDR }, claim: { carrier: 'Test Mutual', number: 'CLM-1', dateOfLoss }, estimate: {} });
    return /Date of Loss<\/label><div class="v">([^<]*)</.exec(out.html || out)[1];
  };
  ok('2026-05-01 prints May 1, 2026', field('2026-05-01') === 'May 1, 2026', field('2026-05-01'));
  ok('words the rep typed stay as typed, and blank stays a dash', field('Spring 2026') === 'Spring 2026' && field('') === '—' && field(undefined) === '—', [field('Spring 2026'), field('')]);
}

section('9. Final bill: the deposit line carries the invoice number, never a database id');
{
  const SRV = require(path.join(ROOT, 'functions/invoice-from-estimate.js'));
  const p = page('nbd', ['invoice-pipeline.js']);
  const ID = '8fK2LmQx7RtbVw3ZpY0c';
  for (const [who, L] of [['screen', p.win.InvoicePipeline], ['server draft', SRV]]) {
    const bill = (dep) => {
      const plan = L.planJobInvoice(1000000, [Object.assign({ id: ID, status: 'paid', total: 4000, jobId: 'J1' }, dep)], 'J1');
      const inv = L.applyJobCredits({ items: [{ description: 'Roof', quantity: 1, unitPrice: 10000, total: 10000 }], subtotal: 10000, tax: 0, total: 10000 }, plan.credits);
      return { inv, label: L.invoiceDisplayRows(inv).find((r) => r.kind === 'credit').label };
    };
    const plain = bill({});
    ok(who + ': no number yet → "Less deposit paid"', plain.label === 'Less deposit paid' && JSON.stringify(plain.inv.items).indexOf('(invoice') === -1, plain.label);
    ok(who + ': its own number prints, whichever field holds it', bill({ invoiceNumber: 'NBD-2026-0012' }).label === 'Less deposit paid (invoice NBD-2026-0012)'
      && bill({ paper: { invoice: { instanceId: 'NBD-500-7' } } }).label === 'Less deposit paid (invoice NBD-500-7)' && bill({ stripeInvoiceNumber: 'A1B2-0003' }).label === 'Less deposit paid (invoice A1B2-0003)');
    ok(who + ': the money is unchanged and the link to the deposit is kept', plain.inv.total === 6000 && plain.inv.items[1].creditInvoiceId === ID);
    const old = { items: [{ description: 'Roof', quantity: 1, unitPrice: 10000, total: 10000 }, { description: 'Less deposit paid (invoice 8fK2LmQx7Rtb)', quantity: 1, unitPrice: -4000, total: -4000, credit: true, creditInvoiceId: ID }], subtotal: 10000, tax: 0, total: 6000 };
    ok(who + ': a bill saved before today prints without the id', L.invoiceDisplayRows(old).find((r) => r.kind === 'credit').label === 'Less deposit paid');
  }
}

section('4. Blank forms: a line to write the amount on, never $0');
{
  const p = page('nbd', DOC_FILES.concat(['attic-ack-text.js', 'attic-ack.js']));
  const DG = p.win.NBDDocGen;
  const blank = async (type) => { p.opened.length = 0; p.asked.length = 0; await DG.generateBlank(type); return { html: (p.opened[0] || {}).html || '', url: (p.opened[0] || {}).url, asked: p.asked.length }; };
  const zeros = [];
  for (const type of Object.keys(DG.DOCUMENT_TYPES)) { const r = await blank(type); if (/\$0(?:\.00)?(?![\d.,]*\d)/.test(text(r.html))) zeros.push(type); }
  ok('no blank form prints $0', zeros.length === 0, zeros);
  for (const [type, want] of [['invoice', /Balance Due \$_{10}/], ['receipt', /Amount Received \$_{10}/], ['change_order', /Original Total \$_{10} Change Amount \$_{10} New Total \$_{10}/], ['payment_agreement', /Total Contract Amount: \$_{10}/], ['contract', /Contract Price: \$_{10}/]]) {
    const r = await blank(type);
    ok(type + ': the amount is a line, on the copy that prints and downloads', want.test(text(r.html)) && r.asked === 0 && !r.url, text(r.html).slice(0, 400));
  }
  p.opened.length = 0; p.asked.length = 0;
  await DG.generate('receipt', { homeownerName: 'Margaret Testworth', address: ADDR, amountPaid: 0, contractTotal: 500 });
  ok('a filled form is untouched: a real $0.00 still prints, and the PDF still comes from the server', /Amount Received \$0\.00/.test(text(p.opened[0].html)) && p.asked.length === 1);
}

section('5. Materials list: NBD\'s supplier is not every company\'s');
{
  const list = (tenant) => {
    const p = page(tenant, ['tenant-rules.js', 'company-profile.js', 'estimate-catalog-xactimate.js', 'materials-list.js', 'price-materials.js']);
    const M = p.win.NBDMaterials;
    const L = M.buildList([{ code: 'RFG 240-GAF-HDZ', quantity: 20, unit: 'SQ', materialTotal: 100, desc: 'Shingles' }, { code: 'RFG DRPE-AL', quantity: 100, unit: 'LF', materialTotal: 50, desc: 'Drip edge' }]);
    const repriced = p.win.NBDPriceMaterials.supplierView(L, [{ state: 'no_price' }, { state: 'no_price' }], [{ supplierId: 's1', label: 'Testco Supply', type: 'distributor', active: true }], () => null, M.DISTRIBUTOR, M.HOME_DEPOT);
    return { text: M.toText(L, 'Materials'), stores: L.groups.map((g) => g.store), own: repriced.groups.map((g) => g.store) };
  };
  const n = list('nbd'), o = list('oaks');
  ok('NBD: no supplier by name either (live since 2026-12-25)', n.stores.join() === 'Your roofing distributor,Home Depot', n.stores);
  ok('another company: "Your roofing distributor", listed first', o.stores.join() === 'Your roofing distributor,Home Depot' && !/Gulf Eagle/.test(o.text), o);
  ok('another company that has added its supplier still gets that name', o.own.indexOf('Testco Supply') !== -1, o.own);
}

// The drawing tool's two papers, run from the shipped functions.
async function drawing(counts) {
  const p = page('oaks', ['tenant-rules.js', 'company-profile.js']);
  const set = { drawSearch: ADDR, 'cr-base': '2310 sf', 'cr-pitched': '2583 sf', 'cr-sq': '28.9 sq' };
  Object.keys(set).forEach((k) => p.set(k, set[k]));
  const src = js('maps-routing.js');
  const specs = src.slice(src.indexOf('const MATERIAL_SPECS'), src.indexOf('};', src.indexOf('const MATERIAL_SPECS')) + 2);
  vm.runInContext('var _esc = String, slopeLfOn = false, drawnLines = [[0, 42], [4, 61], [5, 88]].map(function (l) { return { type: l[0], dist: l[1] }; });'
    + 'var ACCESSORIES = ' + JSON.stringify(['pipe', 'skylight', 'chimney'].map((id) => ({ id }))) + ', placedAccessories = ' + JSON.stringify([].concat(...Object.keys(counts).map((type) => Array(counts[type]).fill({ type })))) + ';'
    + 'function calcSmartWaste() { return { multiplier: 1.1, label: "10%", complexity: "Simple" }; } function _totals() { return { combined: { downspouts: 0 } }; }' + specs
    + ['_mrDocBrand', '_mrBrandHtml', '_mrFootFull', '_mrFootShort', 'getAccessoryCounts', 'generateScopeFromDrawing', 'generateMaterialTakeoff', 'showMaterialTakeoff'].map((n) => sliceFn(src, n)).join('\n'), p.sb);
  await vm.runInContext('generateScopeFromDrawing()', p.sb);
  await vm.runInContext('showMaterialTakeoff()', p.sb);
  return { scope: text(p.opened[0].html), takeoff: text(p.opened[1].html) };
}

section('6. Drawing scope of work: no brand or layer count nobody picked');
{
  const { scope } = await drawing({ pipe: 3 });
  ok('the shingle line names no maker', /Install architectural shingles 28\.9 sq/.test(scope) && !/GAF|Timberline/.test(scope), scope.slice(0, 900));
  ok('the tear-off line claims no layer count', /Remove existing roof covering 28\.9 sq/.test(scope) && !/layer/i.test(scope));
}

section('6b. Drawing-tool supplement letter: no on-site check claimed (Lincoln, J-049 flag D, 2026-12-25)');
{
  const src = js('maps-routing.js');
  const p = page('oaks', ['tenant-rules.js', 'company-profile.js']);
  p.set('drawSearch', ADDR); p.set('cr-pitched', '2583 sf');
  vm.runInContext('var _esc = String, drawnLines = [{ type: 0, dist: 42 }], comparisonData = { source: "Report", measurements: { totalArea: 2000, ridgeLF: 30 } };'
    + ['_mrDocBrand', '_mrBrandHtml', '_mrFootFull', '_mrFootShort', 'generateSupplementFromComparison'].map((n) => sliceFn(src, n)).join('\n'), p.sb);
  await vm.runInContext('generateSupplementFromComparison()', p.sb);
  const letter = text(p.opened[0].html);
  ok('the note says how the measurements were made, and nothing more', /taken using satellite imagery analysis with the NBD Pro Drawing Tool\. All measurements/.test(letter) && !/verified against/i.test(letter), letter.slice(0, 900));
}

section('7. Material takeoff: the pipe boots marked on the drawing');
{
  const boots = async (counts) => Number(/Pipe Boots (\d+) pc/.exec((await drawing(counts)).takeoff)[1]);
  ok('3 marked → 3, 1 marked → 1', (await boots({ pipe: 3 })) === 3 && (await boots({ pipe: 1 })) === 1, [await boots({ pipe: 3 }), await boots({ pipe: 1 })]);
  ok('none marked → the usual 2 to check on site', (await boots({})) === 2 && (await boots({ skylight: 1 })) === 2);
}

section('10. A very long company name prints smaller in the server PDF letterhead');
{
  // How tall that leaves the page is checked by eye: it needs a real browser.
  const Module = require('module');
  const load = Module._load;
  const NAMES = { long1: 'Cincinnati and Northern Kentucky Residential Roofing Siding and Gutter Restoration Company LLC', oaks1: OAKS.legalName };
  Module._load = function (r) {
    return r === 'firebase-admin/firestore' ? { getFirestore: () => ({ collection: () => ({ doc: (id) => ({ get: async () => ({ exists: !!NAMES[id], data: () => ({ brand: Object.assign({}, OAKS, { legalName: NAMES[id] }) }) }) }) }) }), FieldValue: {}, Timestamp: {} }
      : load.apply(this, arguments);
  };
  const file = path.join(ROOT, 'functions/render-pdf.js');
  delete require.cache[require.resolve(file)];
  const R = require(file);
  const band = async (co) => /<div class="(brand-name[^"]*)">([^<]*)/.exec((await R.buildDocHtml('receipt', { payment: {}, amount: 5 }, co)).html);
  const long = await band('long1'), oaks = await band('oaks1'), nbd = await band(NBD_UID);
  Module._load = load;
  ok('over 70 characters: the smaller type', long[1] === 'brand-name brand-name--long' && long[2] === NAMES.long1, long && long.slice(1));
  ok('NBD and ordinary names: exactly as before', oaks[1] === 'brand-name' && oaks[2] === OAKS.legalName && nbd[1] === 'brand-name', [oaks && oaks[1], nbd && nbd[1]]);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
