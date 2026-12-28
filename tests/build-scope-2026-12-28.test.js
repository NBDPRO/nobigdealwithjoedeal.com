/**
 * tests/build-scope-2026-12-28.test.js: the build scope, the crew's half of
 * "one job, two scopes" (J-092).
 *
 *   A. One job, one list: the build scope and the plain insurance scope hold the
 *      same rows and quantities; exact products are named; nothing is dropped
 *   B. No price, cost, homeowner name or claim detail on the crew's page
 *   C. Where, how and photos: feet only when they add up; Ohio's 24 inches only in
 *      Ohio; nails follow the estimate or its package; an unpicked detail says so
 *   D. The crew sheet: the same lines, by the same rule, and any difference is said
 *   E. The builder: flag off = nothing; a signed estimate prints as signed
 *
 * Run: node tests/build-scope-2026-12-28.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SP = require('../docs/pro/js/signed-paperwork.js');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + detail : '')); }
}
const j = (v) => JSON.stringify(v);

function el(tag) {
  return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild(c) { return c; }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} };
}
const document = { head: el('head'), body: el('body'), createElement: el, getElementById: () => null, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
const localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const W = { document, localStorage };
W.window = W;
const box = { window: W, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test' } };
vm.createContext(box);
const run = (rel) => vm.runInContext(read(rel), box, { filename: path.basename(rel) });
['estimate-config', 'jurisdiction', 'ky-insurance-law', 'deposit-rule', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'estimate-catalog-xactimate', 'roof-systems',
  'estimate-logic-engine', 'job-templates-data', 'job-templates', 'customer-estimate-rows', 'estimate-scope-standard', 'estimate-finalization', 'estimate-v2-ui', 'plain-scope', 'build-scope']
  .filter((f) => fs.existsSync(path.join(ROOT, 'docs/pro/js/' + f + '.js'))).forEach((f) => run('docs/pro/js/' + f + '.js'));
const EL = W.EstimateLogic, CAT = W.NBD_XACT_CATALOG, PS = W.NBDPlainScope, BS = W.NBDBuildScope, R = W.NBDCustomerEstimateRows;
const V2 = W.EstimateV2UI && W.EstimateV2UI._test;
if (!EL || !CAT || !PS || !BS || !V2) { console.log('FATAL: the estimate stack did not load'); process.exit(1); }

// 24 squares, 6/12, eaves 100 ft with a 12 in overhang (two 3 ft rows), rakes 80, ridge 40, hips 30, valleys 62.
const M = { rawSqft: 2400, waste: 1.17, pitch: 6, pitchRatio: 0.5, stories: 2, tearOffLayers: 1, eaveLf: 100, eaveOverhangIn: 12, rakeLf: 80, ridgeLf: 40, hipLf: 30, valleyLf: 62, pipes: 3 };
const CODES = ['PRM RES-OH', 'LAB TO1', 'LAB ADR-2S', 'RFG 240-TAMKO-HERITAGE', 'RFG SYN-TAMKO', 'RFG IWS-TAMKO', 'RFG STRT-TAMKO', 'RFG RIDG-TAMKO', 'RFG DRPE-AL', 'RFG PIPE-STD', 'RFG KICK', 'RFG NAIL-C', 'DSP 30YD'];
const priced = (code) => Object.assign({}, CAT.find(code), { materialCost: 1234.56, laborCost: 77.77 });
const estOf = (codes) => EL.resolveEstimate(codes.map(priced), M, { tier: 'good', mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0.07 });
const est = estOf(CODES);
const META = { customer: { name: 'Pat Sample', phone: '513-555-0100', email: 'pat@example.test', address: '100 Test St, Cincinnati, OH 45202' }, claim: { carrier: 'Test Mutual', number: 'CLM-1' }, measurements: M,
  estimate: { number: 'NBD-TEST-1', date: '2026-12-28', preparedBy: 'Joe Deal' }, build: {} };
const metaWith = (build, extra) => Object.assign({}, META, extra || {}, { build: Object.assign({}, META.build, build) });
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const doc = BS.format(est, META), t = text(doc.html);
const row = (d, name) => d.rows.find((r) => r.name === name);

console.log('\nA. One job, one list');
{
  const plain = PS.plainRows(est, M, 'OH');
  ok('the same rows and quantities as the plain insurance scope', plain.length === doc.rows.length && plain.every((r, i) => r.name === doc.rows[i].name && r.quantity === doc.rows[i].quantity && r.unit === doc.rows[i].unit));
  ok('every line of the estimate is on the page by its exact product name', est.lines.every((l) => t.includes(l.name)), j(est.lines.filter((l) => !t.includes(l.name)).map((l) => l.name)));
  ok('eaves and valleys apart, both naming the product', row(doc, 'Ice barrier at eaves').product === 'TAMKO Moisture Guard Ice & Water' && row(doc, 'Valley lining').product === 'TAMKO Moisture Guard Ice & Water');
  const order = ['Tear-off', 'Edges and underlayment', 'Roofing', 'Flashing and openings', 'Vents and ridge', 'Cleanup'].map((s) => doc.html.indexOf('<div class="cat-hdr">' + s));
  ok('stages print in build order', order.every((n, i) => n > 0 && (!i || n > order[i - 1])), j(order));
  const within = ['>Drip edge<', '>Ice barrier at eaves<', '>Valley lining<', '>Roof underlayment<', '>Starter course<', '>Laminated shingles<'].map((x) => doc.html.indexOf(x));
  ok('inside a stage too: drip edge, ice barrier, valleys, underlayment, starter, shingles', within.every((n, i) => n > 0 && (!i || n > within[i - 1])), j(within));
  ok('the two-story charge is for the office, not in the build', !!row(doc, 'Two-story charge') && row(doc, 'Two-story charge').office);
  ok('office lines still print, so nothing is dropped', doc.rows.some((r) => r.office) && /For the office/.test(t));
  const all = CAT.items.filter((i) => /^(RFG|CUP|LAB|DSP)/.test(i.code)).map((i) => ({ code: i.code, name: i.name, unit: i.unit, quantity: 2, subcategory: i.sub, category: i.category }));
  const big = BS.format({ lines: all, tier: 'good', mode: 'insurance' }, META);
  ok('every roofing line in the catalog lands in a stage or the office list (' + all.length + ')', big.rows.length === all.length && big.rows.every((r) => r.office || BS.STAGES[r.stage]));
  ok('the ones with no stage of their own stay few', big.rows.filter((r) => !r.office && BS.STAGES[r.stage] === 'Other work').length < 6, j(big.rows.filter((r) => BS.STAGES[r.stage] === 'Other work' && !r.office).map((r) => r.code)));
}

console.log('\nB. What must not be on it');
{
  ok('no dollar figure, no cost, no margin wording', !/\$|1,?234\.56|77\.77|margin|markup|profit|overhead\b/i.test(t.replace(/overhang/gi, '')), (t.match(/\$[^ ]*|1,?234\.56|77\.77|margin|markup|profit/i) || [])[0]);
  ok('no homeowner name, phone, email or claim details', !/Pat Sample|555-0100|pat@example|Test Mutual|CLM-1/.test(doc.html));
  ok('says who it is for', /Not for the homeowner or the insurer/.test(t));
  const evil = BS.format({ total: 1, lines: [{ code: 'X', name: '<img src=x onerror=1> $900 extra', unit: '<b>', quantity: 1, repNote: '<script>1</script> pay $50' }] },
    { customer: { address: '<svg onload=1>' }, estimate: {}, build: { color: '<i>x', access: '<u>', notes: '<b>n $75', garage: '<s>' } }).html;
  ok('typed text is escaped and typed dollars are taken out', !/<img src=x|<svg|<script|<i>|<u>|<b>|<s>/.test(evil) && !/\$\d/.test(evil), (evil.replace(/<style[\s\S]*?<\/style>/g, '').match(/<img src=x|<svg|<script|<i>|<u>|<b>|<s>|\$\d+/) || [])[0]);
  ok('no script, no inline handler', !/<script|\son\w+=/i.test(doc.html));
}

console.log('\nC. Where, how, photos');
{
  ok('eaves: 100 ft, 2 rows 3 ft wide', row(doc, 'Ice barrier at eaves').where === '100 ft of eave, 2 rows 3 ft wide', row(doc, 'Ice barrier at eaves').where);
  ok('starter and drip edge: eaves 100 ft, rakes 80 ft', row(doc, 'Starter course').where === 'Eaves 100 ft, rakes 80 ft' && row(doc, 'Drip edge').where === 'Eaves 100 ft, rakes 80 ft');
  ok('hip and ridge: 40 and 30', row(doc, 'Hip and ridge cap').where === 'Ridge 40 ft, hips 30 ft');
  const typed = EL.resolveEstimate([Object.assign(priced('RFG STRT-TAMKO'), { qtyOverride: 60 })], M, { tier: 'good', mode: 'insurance' });
  ok('a typed quantity prints no feet that do not add up', BS.format(typed, META).rows[0].where === '');
  const how = (d, n) => row(d, n).how.join(' ');
  const ky = BS.format(est, metaWith({}, { customer: { address: '1 Test St, Covington, KY 41011' } }));
  ok('Ohio\'s 24 inches is told on an Ohio house only', /24 in\./.test(how(doc, 'Ice barrier at eaves')) && !/24 in\./.test(how(ky, 'Ice barrier at eaves')));
  ok('nails: at least four on a plain Standard estimate', /At least four nails/.test(how(doc, 'Laminated shingles')));
  const six = BS.format(estOf(CODES.concat('CUP FNR')), META);
  ok('nails: six when the estimate carries the six-nail line', /Six nails in each/.test(how(six, 'Laminated shingles')));
  ok('nothing picked: color, valleys, boots and drip edge each say so', (t.match(/Not picked yet/g) || []).length === 4, (t.match(/Not picked yet/g) || []).length);
  // The picks come from the estimate builder's roof details (another change); a stand-in keeps this test order-free.
  const S = W.NBDEstimateScope, had = { c: S.cleanRoofDetails, v: S.VALLEY_TYPES };
  W.NBDEstimateScope = Object.assign({}, S, { cleanRoofDetails: (r) => r || null, VALLEY_TYPES: { closed: { name: 'Closed-cut', text: 'Closed-cut. Test words.' } } });
  const picked = BS.format(est, metaWith({ color: 'Rustic Black', roofDetails: { valley: 'closed', boot: 'Black', drip: 'White' } }));
  W.NBDEstimateScope = S;
  ok('picked: the four print, and the valley row says how', !/Not picked yet/.test(picked.html) && /Rustic Black/.test(picked.html) && /Closed-cut\. Test words/.test(how(picked, 'Valley lining')), j(had.c ? 'live' : 'stand-in'));
  ok('photos are asked for before the old roof is gone', /Old valley lining/.test(row(doc, 'Remove shingles and underlayment, 1 layer').photos.join()));
  const up = BS.format(Object.assign({}, est, { lines: est.lines.concat([{ code: 'UPG X', name: 'Copper valley', quantity: 1, unit: 'EA', upgrade: true }]) }), META);
  ok('an upgrade is on the build scope and marked as not on the insurance scope', /Copper valley/.test(up.html) && /upgrade, not on the insurance scope/.test(up.html));
}

console.log('\nD. The crew sheet');
const rowsFor = (e) => e.lines.map((l) => ({ code: l.code, desc: l.name, quantity: l.quantity, unit: l.unit, category: l.category, materialTotal: l.materialTotal, laborTotal: l.laborTotal, materialCostPerUnit: l.materialCostPerUnit, laborCostPerUnit: l.laborCostPerUnit, retailTotal: l.retailTotal }));
{
  const find = (c) => CAT.find(c) || {};
  const sheet = SP.crewSheetFrom({ id: 'e1', rows: rowsFor(est) }, {}, find);
  const mine = est.lines.filter((l) => !BS.OFFICE.test(l.code) && l.quantity > 0).map(BS.workLine);
  ok('the crew sheet fills in the same lines in the same words', sheet.work === mine.join('\n'), j([sheet.work.split('\n').filter((x) => !mine.includes(x)), mine.filter((x) => !sheet.work.split('\n').includes(x))]));
  const off = CAT.items.filter((i) => (SP.crewSheetFrom({ rows: [{ code: i.code, desc: i.name, quantity: 1, unit: i.unit }] }, {}, find).work === '') !== BS.OFFICE.test(i.code)).map((i) => i.code);
  ok('both papers leave the same catalog lines to the office', !off.length, j(off));
  const src = { estimateId: 'e1', signedAt: 5, crewSheet: { estimateId: 'e1', signedAt: 5, work: sheet.work } };
  const same = BS.format(est, metaWith(src));
  ok('they agree: the page says so and warns about nothing', /Every line agrees with the crew sheet/.test(same.html) && !same.warnings.length, j(same.warnings));
  const lines = sheet.work.split('\n');
  const edited = BS.format(est, metaWith(Object.assign({}, src, { crewSheet: { estimateId: 'e1', signedAt: 4, work: lines.slice(1).concat('Rebuild the porch valley').join('\n') } })));
  ok('they differ: each difference is named, and so is an older signature', edited.warnings.some((w) => w === 'Not on the crew sheet: ' + lines[0]) && edited.warnings.includes('Only on the crew sheet: Rebuild the porch valley') && edited.warnings.some((w) => /earlier signature/.test(w)) && /Check before the crew starts/.test(edited.html), j(edited.warnings));
  ok('another estimate\'s crew sheet is not compared', BS.crewSheetDiffs(est, { estimateId: 'e2', crewSheet: src.crewSheet }) === null);
  ok('not signed yet: it says to check again', doc.warnings.some((w) => /Not signed yet/.test(w)));
}

console.log('\nE. The builder');
(async () => {
  const UI = W.EstimateV2UI, opened = [], fetched = [];
  let on = false;
  delete W.NBDPlainScope; delete W.NBDBuildScope;
  W.NBDFlags = { enabled: (n) => on && n === 'buildScope' };
  W.ScriptLoader = { load: async (src) => { fetched.push(src); run('docs' + src.split('?')[0]); } };
  W.NBDDocViewer = { open: (o) => opened.push(o) };
  W.showToast = () => {};
  const s = V2.getState();
  s._reopenedClean = false; s._reopenedDoc = null; s.mode = 'line-item'; s.jobMode = 'insurance'; s.tier = 'good'; s.county = '';
  s.customer = Object.assign({ leadId: 'L1' }, META.customer); s.leadId = 'L1'; s.claim = {}; s.measurements = Object.assign({}, M);
  s.scope = CODES.map((code) => ({ code, savedCost: { materialCost: 10, laborCost: 5 }, overrides: {} }));
  s.passThru = []; s.upgrades = []; s.minJobCharge = 0;
  W._leads = [{ id: 'L1', jobColorChoice: 'Rustic Black', accessNotes: 'Gate code on the job card' }];
  await UI.finalize('build-scope');
  ok('switched off: no document and no file fetched', !opened.length && !fetched.length);
  on = true;
  await UI.finalize('plain-scope');
  ok('its switch does not turn the insurance scope on', !opened.length && !fetched.length);
  await UI.finalize('build-scope');
  ok('switched on: both files are fetched and the page opens with the job\'s color and access', fetched.length === 2 && opened.length === 1 && /^Build Scope/.test(opened[0].title) && /Rustic Black/.test(opened[0].html) && /Gate code on the job card/.test(opened[0].html), j([fetched, opened.length]));

  // Signed with 62 ft of valley and Heritage; then the shingle was changed and never signed again.
  const base = { id: 'e1', mode: 'insurance', tier: 'good', materialMarkupPct: 0.25, grandTotal: 1, rows: rowsFor(est) };
  const signed = Object.assign({}, base, { signedPrice: { at: Date.UTC(2026, 11, 27, 15), totalCents: 100, fields: JSON.parse(j(R.signedPriceSnapshot(base))) } });
  signed.rows = rowsFor(est).map((r) => (r.code === 'RFG 240-TAMKO-HERITAGE' ? Object.assign({}, r, { code: 'RFG 240-GAF-HDZ', desc: 'GAF Timberline HDZ' }) : r));
  ok('control: the signed-price reader sees a signature and unsigned changes', R.hasSignedPrice(signed) && R.hasUnsignedChanges(signed));
  s._reopenedDoc = signed; s._reopenedClean = true;
  await UI.finalize('build-scope');
  const h = opened[1] ? opened[1].html : '';
  ok('a signed estimate prints as signed, like the crew sheet, and says it changed since', /TAMKO Heritage/.test(h) && !/Timberline HDZ/.test(h) && /changes the customer has not signed/.test(h) && /Signed December 27, 2026/.test(h), j(h.length));
  ok('and then the roof size and feet are left off', !/squares measured|ft of eave/.test(h));
  const old = Object.assign({}, signed); delete old.materialMarkupPct;
  s._reopenedDoc = old;
  await UI.finalize('build-scope');
  ok('an old signed estimate that cannot replay its prices still prints what was signed', !!opened[2] && /TAMKO Heritage/.test(opened[2].html) && !/Timberline HDZ/.test(opened[2].html));
  s._reopenedDoc = signed;
  ok('printing it leaves the estimate on screen alone', s._reopenedDoc === signed && /Timberline HDZ/.test(j(signed.rows)));
  ok('both buttons start hidden', /id="v2buildScopeBtn"[^>]* hidden[ >]/.test(read('docs/pro/js/estimate-v2-ui.js')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.log('FATAL', e); process.exit(1); });
