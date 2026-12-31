/**
 * tests/estimate-custom-save-and-pdf-2026-12-26.test.js — J-074, from a live
 * test of a small repair quote on Dec 26. Every name, price and job here is
 * made up.
 *
 *   A. The builder: an estimate made only of flat-price lines saves (Firestore
 *      refuses a document with one undefined field, and three were), the review
 *      step shows no $NaN, and no roof package or warranty rides on it.
 *   B. window._saveEstimate: an undefined figure becomes null, never a refusal.
 *   C. The customer page's estimate PDF, drawn by the vendored jsPDF: each
 *      line's own total, whole descriptions, the real title, the number, how
 *      to reach the company and a place to accept. No cost, on any shape.
 *   D. Log Estimate: a title, "No package", room for a whole description.
 *   E. A repair, service, financed or warranty customer opens on Cash, so the
 *      quote never asks them for an insurance deductible.
 *
 * Zero deps. Run: node tests/estimate-custom-save-and-pdf-2026-12-26.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');

const ROOT = path.join(__dirname, '..');
const t = K.suite('Flat-price estimates save, and the customer PDF is whole (J-074)');
const ok = t.ok;

// Every path in a value that holds undefined or NaN.
function badPaths(v, at) {
  if (v === undefined) return [at + ' undefined'];
  if (typeof v === 'number' && Number.isNaN(v)) return [at + ' NaN'];
  if (!v || typeof v !== 'object') return [];
  return [].concat(...Object.keys(v).map((k) => badPaths(v[k], at ? at + '.' + k : k)));
}

// ── A. the builder ─────────────────────────────────────────────────────────
const LONG = 'Take down and haul away the rotted fascia board along the back of the garage, about 24 feet, '
  + 'then check the rafter tails behind it, treat any bare wood, and install new primed board wrapped in white aluminum';
function builder(platform) {
  const W = world(platform);
  const byId = {};
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  return { W, V2, byId, est: () => V2._test.effectiveEstimate(), save: () => V2._test.buildSavePayload(V2._test.effectiveEstimate(), V2.getState()) };
}
{
  const b = builder(true);
  for (const mode of ['cash', 'insurance']) {
    b.V2.setJobMode(mode);
    if (mode === 'cash') {
      ok('control: two flat-price lines are added', b.V2.addCustomLine({ desc: LONG, amount: '640' }) && b.V2.addCustomLine({ desc: 'Paint the cut ends', amount: '285.50' }));
    }
    const p = b.save();
    ok(mode + ': nothing in the saved estimate is undefined or NaN', badPaths(p, '').length === 0, badPaths(p, ''));
    ok(mode + ': the total and subtotal are the two prices', p.grandTotal === 925.5 && p.subtotal === 925.5, [p.grandTotal, p.subtotal]);
    ok(mode + ': no cost is claimed (null, never $0)', p.materialCost === null && p.laborCost === null, [p.materialCost, p.laborCost]);
    const roll = b.byId.v2rollup ? b.byId.v2rollup.innerHTML : Object.values(b.byId).map((e) => e.innerHTML).find((h) => /Flat-price lines|Labor:/.test(h)) || '';
    ok(mode + ': the review step shows the flat price and no $NaN', /Flat-price lines: <strong>\$926<\/strong>/.test(roll) && !/NaN|undefined/.test(roll), roll);
  }
  b.V2.setJobMode('cash');
  const p = b.save();
  ok('the whole description is saved, not the first 120 characters', p.rows[0].desc === LONG && LONG.length > 200, p.rows[0].desc);
  const list = Object.values(b.byId).map((e) => e.innerHTML).join('');
  ok('…and the scope list shows it whole', list.indexOf(LONG) !== -1);

  // With tax switched back on, and with an optional line.
  Object.assign(b.V2.getState(), { noSalesTax: false, county: 'hamilton-oh' });
  b.V2.addCustomLine({ desc: 'Second coat of paint', amount: '90', optional: true });
  const taxed = b.save();
  ok('taxed, with an option: still whole numbers all the way down', badPaths(taxed, '').length === 0 && taxed.tax > 0 && taxed.taxRate > 0, badPaths(taxed, ''));
  b.V2.getState().noSalesTax = p.noSalesTax = true;

  // Reopen what was saved with tax off, then save it again.
  const doc = Object.assign({ id: 'e1' }, JSON.parse(JSON.stringify(p)));
  b.W._estimates = [doc];
  ok('control: the saved estimate reopens (by its id)', b.V2._test.rehydrateFromSaved('e1') !== false);
  const again = b.save();
  ok('reopened and saved again: the same total, nothing undefined', again.grandTotal === 925.5 && badPaths(again, '').length === 0, [again.grandTotal, badPaths(again, '')]);

  // No roof package and no roof warranty on a job nobody said was a roof.
  const R = b.W.NBDCustomerEstimateRows;
  for (const [what, e] of [['live', b.est()], ['saved', doc]]) {
    const w = R.estimateWarranty(e);
    ok(what + ': no package name and no workmanship sentence of its own', R.tierApplies(e) === false && w && w.text === '', [R.tierApplies(e), w]);
  }
  ok('a repair with the 1-year box ticked keeps its sentence', R.estimateWarranty(Object.assign({}, doc, { workKind: 'repair', repairWarranty: true })).text === '1-year workmanship warranty.');
  ok('one catalog line brings the package back', R.tierApplies(Object.assign({}, doc, { rows: doc.rows.concat([{ code: 'RFG 240', total: 100 }]) })) === true);
  ok('a logged estimate reads as it did', R.tierApplies({ lineItems: [{ description: 'x' }], tier: 'good' }) === true && R.estimateWarranty({ lineItems: [{ description: 'x' }] }) === null);
  const html = b.W.EstimateFinalization.formatRetailQuote(b.est(), { customer: { name: 'Pat Sample', address: '100 Example St' }, estimate: { number: 'T-1' } }).html;
  ok('the builder\'s own quote for it makes no package-warranty promise', !/labor warranty by package|NBD Pledge/i.test(html) && /925\.50/.test(html));
}
{
  // A priced scope keeps saving the figures it always saved.
  const b = builder(true);
  b.V2.setJobMode('cash');
  b.V2.loadPreset('small-repair');
  const e = b.est(), p = b.save();
  ok('a catalog estimate saves its own cost, tax and rate unchanged', p.materialCost === e.materialCost && p.laborCost === e.laborCost && p.tax === e.tax && p.taxRate === e.taxRate
    && p.subtotal === e.subtotal && p.grandTotal === e.total && e.laborCost > 0, [p.materialCost, p.laborCost, p.tax, p.taxRate]);
}

// ── B. the write boundary ──────────────────────────────────────────────────
{
  const fn = K.sliceFn(K.read('docs/pro/js/dashboard-bootstrap.module.js'), '_noUndefined', { unique: true });
  const warned = [];
  class Stamp { constructor() { this.seconds = undefined; } }
  const stamp = new Stamp(), day = new Date(0);
  // Run whole in one context, so plain objects are plain there as they are in a page.
  const own = vm.runInNewContext('(function () {' + fn + '; return _noUndefined({ a: undefined, b: 0, c: "", d: null, rows: [{ x: undefined, y: 2 }], stamp: stamp, day: day }, ""); })()', { console: { warn: (m) => warned.push(m) }, stamp, day });
  ok('an undefined figure is saved as null, at any depth', own.a === null && own.rows[0].x === null && own.rows[0].y === 2, own);
  ok('0, an empty string and null stay what they are', own.b === 0 && own.c === '' && own.d === null, own);
  ok('a Timestamp, a Date or a field sentinel is passed through untouched', own.stamp === stamp && own.day === day);
  ok('the console names each field that had no value', warned.some((m) => / a,/.test(m)) && warned.some((m) => /rows\[0\]\.x/.test(m)), warned);
  const save = K.read('docs/pro/js/dashboard-bootstrap.module.js');
  const i = save.indexOf('window._saveEstimate = async (data) => {');
  const at = save.indexOf("data = _noUndefined(data, '')", i);
  ok('_saveEstimate cleans the document before either write', at > i && at < save.indexOf('await updateDoc(', i) && at < save.indexOf('await addDoc(', i));
}

// ── C. the PDF ─────────────────────────────────────────────────────────────
const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const L = require(path.join(ROOT, 'docs/pro/js/log-estimate-lines.js'));
const LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', phone: '(555) 010-0199' };
const NBD = { legalName: 'No Big Deal Home Solutions', entityName: 'No Big Deal Solutions LLC', contact: { phone: '(859) 420-7382', email: 'info@nobigdealwithjoedeal.com' } };
function print(est, opts) {
  const pdf = new jsPDF('p', 'mm', 'letter');
  PDF.draw(pdf, est, Object.assign({ lead: LEAD, brand: NBD, rows: CR }, opts));
  const raw = Buffer.from(pdf.output('arraybuffer')).toString('latin1');
  // Each text operator, in drawing order: the words and where they sit (mm from the left, points from the bottom).
  const words = [...raw.matchAll(/([\d.]+) ([\d.]+) Td\s*\n?\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), s: m[3].replace(/\\([()\\])/g, '$1') }));
  return { words, all: words.map((w) => w.s).join('\n'), flat: words.map((w) => w.s).join(' ').replace(/\s+/g, ' '), pages: pdf.getNumberOfPages() };
}
const logged = (rows, extra) => Object.assign({ id: 'abc123def456', title: 'Garage fascia repair', estimateNumber: 'T-2026-001', estimateDate: '2026-12-26', validThrough: '2027-01-25' }, L.recordFields(L.parse(rows)), extra);
{
  const d = print(logged([{ text: LONG, price: '640' }, { text: 'Paint the cut ends', price: '285.50' }]));
  ok('control: the real jsPDF drew text this test can read', d.words.length > 15, d.words.length);
  ok('each line prints its own total, never $0.00', d.words.filter((w) => w.s === '$640.00').length === 2 && d.words.filter((w) => w.s === '$285.50').length === 2 && !/\$0\.00/.test(d.all), d.all);
  ok('the grand total prints with its cents', /^Total: \$925\.50$/m.test(d.all), d.all);
  ok('the long description wraps and prints to its last word', d.flat.indexOf(LONG) !== -1, d.flat);
  ok('the heading is the title, once', d.words.filter((w) => w.s === 'Garage fascia repair').length === 1);
  ok('the estimate number, date and valid-through print', /Estimate #T-2026-001/.test(d.all) && /^12\/26\/2026$/m.test(d.all) && /Valid through 1\/25\/2027/.test(d.all));
  ok('the footer names the business and how to reach it', /No Big Deal Solutions LLC.+\(859\) 420-7382.+info@nobigdealwithjoedeal\.com/.test(d.all));
  ok('there is a line to sign and a line for the date', /Homeowner signature \(Pat Sample\)/.test(d.all) && /^Date$/m.test(d.all));
  ok('no d/b/a prints', !/d\/b\/a|doing business as/i.test(d.all));
  ok('one page', d.pages === 1);
}
{
  const old = print(logged([{ text: 'Paint the cut ends', price: '285.50' }], { title: 'Good Estimate', type: 'Good' }));
  ok('an estimate logged before titles prints the address, not "Good Estimate"', !/Good Estimate/.test(old.all) && /Estimate for 100 Example Street/.test(old.all), old.all);
  ok('no number saved: the short record id prints, as on the e-sign copy', /Estimate #ABC123DE/.test(print({ id: 'abc123def456', amount: 100 }).all));
}
{
  const many = [];
  for (let i = 1; i <= 34; i++) many.push({ text: 'Item ' + i + '. ' + LONG, price: '10' });
  const d = print(logged(many));
  const lowest = Math.min(...d.words.filter((w) => !/Page \d|No Big Deal Solutions/.test(w.s)).map((w) => w.y));
  ok('a long estimate runs to more pages, keeps every line, and repeats the column names', d.pages > 2 && many.every((m, i) => d.all.indexOf('Item ' + (i + 1) + '. ') !== -1)
    && d.words.filter((w) => w.s === 'DESCRIPTION').length >= d.pages - 1, d.pages);
  ok('…nothing runs into the footer, and the pages are numbered', lowest > 45 && d.all.indexOf('Page 1 of ' + d.pages) !== -1, lowest);
}
{
  // Builder shapes: the customer price only.
  const v2 = { id: 'v2est00001', builder: 'v2', name: 'Shingle repair', tier: 'better', materialMarkupPct: 0.25, overhead: 200, profit: 300, grandTotal: 2250, subtotal: 2250,
    rows: [{ code: 'RFG 240', desc: 'Shingles', qty: '10.00SQ', rate: '$150.00', total: 1500, materialTotal: 1000, laborTotal: 500 }] };
  const d = print(v2);
  ok('a builder line prints at the customer price, with a readable quantity', /^\$2,250\.00$/m.test(d.all) && /^10 SQ$/m.test(d.all) && !/1,?500\.00|\$150\.00|Overhead/.test(d.all), d.all);
  ok('…its package prints by its customer name', /Package: Preferred/.test(d.all) && !/BETTER/i.test(d.all), d.all);
  const bare = print(v2, { rows: null });
  ok('without the shared reader it prints no builder line at all (cost stays private)', !/Shingles|1,?500\.00/.test(bare.all) && /Total: \$2,250\.00/.test(bare.all), bare.all);
  const perSq = print({ id: 'p', builder: 'v2', tier: 'best', priceMode: 'per-sq', prices: { best: 14000 }, grandTotal: 14000, rows: v2.rows });
  ok('a per-square estimate prints its total and no cost row', /Total: \$14,000\.00/.test(perSq.all) && !/Shingles|DESCRIPTION/.test(perSq.all));
  const flat = print({ id: 'f', builder: 'v2', name: 'Fence gate', tier: 'better', priceMode: 'line-item', grandTotal: 640, subtotal: 640, rows: [{ code: 'SVC CUSTOM-1', desc: 'Rehang the gate', qty: '1.00ea', rate: '$640.00', total: 640, retailTotal: 640 }] });
  ok('a flat-price builder estimate prints no package', !/Package:/.test(flat.all) && /Rehang the gate/.test(flat.all));
}
{
  const oak = print(logged([{ text: 'Rehang the gate', price: '640' }]), { brand: { legalName: 'Oak Exteriors', contact: { phone: '(555) 010-0100' }, colors: { primary: '#0A5F38' } } });
  ok('another company\'s paper carries its own name and contact, and nothing of NBD\'s', /Oak Exteriors/.test(oak.all) && /\(555\) 010-0100/.test(oak.all) && !/No Big Deal|nobigdeal|420-7382/.test(oak.all), oak.all);
  // The brand each signed-in company really gets, from the real company-profile.js (Lincoln, 2026-12-26).
  const brandOf = (uid) => {
    const ls = { getItem: () => null, setItem() {}, removeItem() {} };
    const win = { addEventListener() {}, removeEventListener() {}, localStorage: ls, _user: { uid }, _userClaims: { companyId: uid } };
    win.window = win;
    vm.runInNewContext(K.read('docs/pro/js/company-profile.js'), { window: win, localStorage: ls, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON });
    win._companyProfile = win.NBD_COMPANY_PROFILE_DEFAULTS;
    return win._brand();
  };
  const paper = (uid) => print(logged([{ text: 'Rehang the gate', price: '640' }]), { brand: brandOf(uid) }).all;
  const unnamed = paper('acme1'), own = paper('1phDvAVXHSg82wDLegAbQFq14Ci1');
  ok('a signed-in company with no name of its own prints none of NBD\'s name, entity, phone, email or site', /640\.00/.test(unnamed) && !/No Big Deal|nobigdeal|420-7382/i.test(unnamed), unnamed);
  ok('control: NBD\'s own paper still names it', /No Big Deal Home Solutions/.test(own) && /No Big Deal Solutions LLC.+420-7382/.test(own), own);
  // Lincoln's sentence, on both papers a homeowner can sign.
  const START = 'Work will begin only after the homeowner and the contractor sign the final contract.';
  ok('both estimate PDFs say when work starts, in the same words', own.replace(/\s+/g, ' ').indexOf(START) !== -1 && K.read('functions/print/templates/estimate.hbs').indexOf('issued upon acceptance. ' + START) !== -1);
}

// ── D. Log Estimate ────────────────────────────────────────────────────────
{
  const E = require(path.join(ROOT, 'docs/pro/js/customer-estimate-log.js'));
  ok('a typed title is saved, trimmed', E.normalizeLog({ title: '  Garage   fascia repair ' }).value.title === 'Garage fascia repair');
  ok('no title: no title key, so the save keeps its own label', !('title' in E.normalizeLog({ title: '  ' }).value));
  const long = L.parse([{ text: LONG + '. ' + LONG, price: '5' }]);
  ok('a 400-character line is kept whole', long.lines[0].description === LONG + '. ' + LONG && (LONG + LONG).length > 390);
  const page = K.parseTags(K.read('docs/pro/customer.html'));
  const title = page.byId('estimateTitle');
  ok('the form has a labelled title box', !!title && page.$$('label').some((l) => l.attrs.for === 'estimateTitle'));
  const first = page.byId('estimateType').$$('option')[0];
  ok('the form starts on "No package", so a repair is not saved as a roof package', first.attrs.value === '' && first.text.trim() === 'No package', first.attrs);
}

// ── E. the customer's job type picks Cash or Insurance ─────────────────────
{
  const KY = '100 Example St, Florence, KY 41042';
  const run = (over) => {
    const b = builder(true), W = b.W;
    Object.assign(W._leads[0], over);
    if (over.address) b.V2.getState().customer.address = over.address;
    b.V2.setJobMode('insurance');   // what every new estimate starts on
    for (const [id, m] of [['v2jobCash', 'cash'], ['v2jobInsurance', 'insurance']]) W.document.getElementById(id).click = () => b.V2.setJobMode(m);
    K.loadInVm(['docs/pro/js/ky-insurance-law.js', 'docs/pro/js/estimate-v3-wizard.js'], W);
    const T = W.EstimateV3._test;
    T.ui.step = 'job';
    const skipped = T.maybeSkipJob();
    b.V2.addCustomLine({ desc: 'Seal the wall joint', amount: '950' });
    return { skipped, mode: b.V2.getState().jobMode, says: b.est().depositPlan.summary };
  };
  for (const jobType of ['repair', 'service', 'finance', 'warranty', 'cash']) {
    const r = run({ jobType });
    ok(jobType + ': opens on Cash and the terms are the cash ones', r.skipped && r.mode === 'cash' && r.says === 'No deposit. The full $950 is due on completion.', r);
  }
  const claim = { insCarrier: 'Sample Mutual', claimNumber: 'S-1' };
  for (const [label, over] of [['insurance job', { jobType: 'insurance' }], ['repair paid by a claim', { jobType: 'service', fundingType: 'insurance_claim' }], ['no type, but a claim on file', claim]]) {
    const r = run(over);
    ok(label + ': still opens on Insurance', r.skipped && r.mode === 'insurance' && /deductible/.test(r.says), r);
  }
  const none = run({});
  ok('no job type and no claim: the step with Cash / Insurance is shown, not skipped', none.skipped === false, none);
  const held = run(Object.assign({ jobType: 'repair', address: KY }, claim));
  ok('a Kentucky customer with a claim on file still owes nothing at signing', /^Nothing is due at signing/.test(held.says), held);
}
t.done();
