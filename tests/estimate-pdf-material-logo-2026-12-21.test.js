/**
 * tests/estimate-pdf-material-logo-2026-12-21.test.js — J-006 sweep SWP-001/002.
 *
 *   1. SWP-001: the estimate PDF's Material tile names the roof-covering line
 *      on the estimate, not a fixed "GAF Timberline". Beyond (TAMKO HailGuard)
 *      prints TAMKO HailGuard; a reopened line with no subcategory is looked
 *      up by its catalog code; no covering line prints no tile.
 *   2. SWP-002: the page-1 letterhead prints no <img> when the company has no
 *      logo (Chrome drew a broken-image icon for src=""). Needs functions/
 *      deps for handlebars (CI installs them before the manifest runner).
 *
 * Run: node tests/estimate-pdf-material-logo-2026-12-21.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const ROOT = path.join(__dirname, '..');
function loadV2UI(catalog) {
  const win = { NBD_XACT_CATALOG: catalog }; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  win.NBDCustomerEstimateRows = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
  const sandbox = {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-v2-ui.js'), 'utf8'), sandbox, { filename: 'estimate-v2-ui.js' });
  return win.EstimateV2UI._test;
}

const CATALOG = { byCode: {
  'RFG 240-TAMKO-HAIL': { name: 'TAMKO HailGuard (Class 4, tested beyond)', sub: 'shingles-impact' },
  'RFG 240-GAF-HDZ': { name: 'GAF Timberline HDZ', sub: 'shingles-arch' },
  'RFG TEAROFF': { name: 'Tear-off', sub: 'demo' },
} };
const T = loadV2UI(CATALOG);

function est(lines) {
  return {
    method: 'line-item', tier: 'beyond', mode: 'retail', context: { sq: 30 },
    lines: lines.map((l) => Object.assign({ category: 'roofing', quantity: 30, unit: 'SQ',
      materialCostPerUnit: 100, laborCostPerUnit: 50, materialTotal: 3000, laborTotal: 1500, lineTotal: 4500, codeRefs: {} }, l)),
    materialCost: 3000, laborCost: 1500, materialRetail: 3000, materialMarkupPct: 0, retailBeforeOHP: 4500,
    overhead: 0, overheadPct: 0, profit: 0, profitPct: 0, subtotal: 4500, tax: 0, taxRate: 0, total: 4500,
    minJobApplied: false, prices: null, priceMode: 'line-item', deposit: 0, internal: {},
  };
}
const META = { customer: { name: 'Jane', address: '1 Main St' }, estimate: { date: '2026-12-21', number: 'EST-1' } };
const tile = (p) => (p.stats || []).find((s) => s.label === 'Material');

console.log('\nSWP-001 — Material tile follows the roof-covering line');
const beyond = T.buildEstimatePayload('retail-quote', est([
  { code: 'RFG 240-TAMKO-HAIL', name: 'TAMKO HailGuard (Class 4, tested beyond)', subcategory: 'shingles-impact' },
  { code: 'RFG TEAROFF', name: 'Tear-off', subcategory: 'demo' },
]), META);
ok('Beyond HailGuard scope prints "TAMKO HailGuard"', tile(beyond) && tile(beyond).value === 'TAMKO HailGuard');
ok('no "GAF Timberline" anywhere in the Beyond stats', !/Timberline/.test(JSON.stringify(beyond.stats)));

const reopened = T.buildEstimatePayload('retail-quote', est([{ code: 'RFG 240-GAF-HDZ', name: '' }]), META);
ok('reopened line with no subcategory is read by its code', tile(reopened) && tile(reopened).value === 'GAF Timberline HDZ');

const noCover = T.buildEstimatePayload('retail-quote', est([{ code: 'RFG TEAROFF', name: 'Tear-off', subcategory: 'demo' }]), META);
ok('no roof-covering line: no Material tile (blank beats wrong)', !tile(noCover));

console.log('\nSWP-002 — no <img> in the letterhead without a logo');
let hb = null;
try { hb = require(path.join(ROOT, 'functions/node_modules/handlebars')); } catch (_) { hb = null; }
if (!hb) {
  ok('handlebars available (install functions/ deps)', false);
} else {
  const band = hb.compile(fs.readFileSync(path.join(ROOT, 'functions/print/partials/brandBandTop.hbs'), 'utf8'));
  const base = { nameHtml: 'Acme Roofing', footerName: 'Acme Roofing', brandTag: '', brandContact: '' };
  ok('logoUrl "" prints no <img>', !/<img/.test(band({ company: Object.assign({ logoUrl: '' }, base) })));
  ok('an https logo still prints its <img>', /<img class="brand-mark" src="https:\/\/example\.com\/l\.png"/.test(
    band({ company: Object.assign({ logoUrl: 'https://example.com/l.png' }, base) })));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
