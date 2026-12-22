#!/usr/bin/env node
/*
 * estimate-reopen-roof-package-2026-12-21.test.js — CRM sweep J-052.
 *
 * A roof package estimate from Job Templates (#3543) saves one priced line,
 * "JT PKG-<TIER>" at the package price, and its scope rows included at $0.
 * "Open in Estimate Builder" rehydrated every row into the scope, and on the
 * first edit getCurrentEstimate re-resolved the scope through the catalog,
 * which has no JT PKG code, so the package line was dropped and the estimate
 * fell to $0 (the next save would have written that).
 *
 * Drives the REAL estimate-v2-ui.js and estimate-logic-engine.js in a vm
 * (harness from tests/estimate-reopen-cost-basis.test.js). Invented prices.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const item = { code: 'RFG TEST', name: 'Shingles', category: 'roofing', unit: 'SQ', materialCost: 100, laborCost: 50, qtyFormula: '1', tier: 'any' };
const catalog = { byCode: { 'RFG TEST': item }, find: (c) => (c === 'RFG TEST' ? item : null) };

function loadV2UI() {
  const win = {}; win.window = win;
  win.NBD_XACT_CATALOG = catalog;
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: null, calculatePerSq: () => ({}) };
  const sandbox = {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {}, classList: { add() {}, remove() {} } }),
      addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    Date, Math, JSON, Set, Number, String, Object, Array, setTimeout, navigator: {},
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  };
  vm.runInNewContext(read('docs/pro/js/estimate-logic-engine.js'), sandbox, { filename: 'estimate-logic-engine.js' });
  vm.runInNewContext(read('docs/pro/js/estimate-v2-ui.js'), sandbox, { filename: 'estimate-v2-ui.js' });
  return { T: win.EstimateV2UI && win.EstimateV2UI._test, win };
}

// The row shapes JobTemplates.buildEstimatePayload writes for a package quote.
const PKG = 12350; // a multiple of $25, so the engine's Round to leaves it as is
const doc = {
  id: 'est_pkg_1', rawSqft: 2000, pitch: 6, waste: 1.15, stories: 1, county: '', tier: 'better', jobMode: 'cash', taxOn: false,
  rows: [
    { code: 'JT PKG-BETTER', desc: 'Preferred roof system (23 SQ)', qty: '1.00JOB', total: PKG, retailTotal: PKG, quantity: 1, unit: 'JOB', category: 'roofing',
      materialTotal: 0, laborTotal: 0, materialCostPerUnit: 0, laborCostPerUnit: 0, unitPrice: null, qtyOverride: 1, fixedRetail: PKG },
    { code: 'RFG TEST', desc: 'Shingles', qty: '23.00SQ', total: 0, retailTotal: 0, quantity: 23, unit: 'SQ', category: 'roofing',
      materialTotal: 2300, laborTotal: 1150, materialCostPerUnit: 100, laborCostPerUnit: 50, qtyOverride: 23, fixedRetail: 0 },
  ],
};

const { T, win } = loadV2UI();
ok('control: the _test surface is there', !!T && typeof T.rehydrateFromSaved === 'function' && typeof T.effectiveEstimate === 'function');
win._estimates = [doc];
T.rehydrateFromSaved(doc.id);
const st = T.getState();
st._reopenedClean = false;   // any edit after reopening goes through the live re-resolve
const est = T.effectiveEstimate();
const lines = (est && est.lines) || [];
const pkg = lines.find((l) => l.code === 'JT PKG-BETTER');
ok('the package line survives the first edit after reopening', !!pkg, lines.map((l) => l.code));
ok('...at its saved package price (total = package)', !!est && Math.abs(Number(est.total) - PKG) < 0.02, est && est.total);
ok('...with its saved name', !!pkg && /Preferred roof system/.test(pkg.name || ''), pkg && pkg.name);
const sh = lines.find((l) => l.code === 'RFG TEST');
ok('the included scope row stays included at $0 (not priced on top)', !!sh && Math.abs(Number(sh.retailTotal) || 0) < 0.01, sh && sh.retailTotal);
ok('control: the scope row keeps its cost basis', !!sh && Number(sh.materialCostPerUnit) === 100 && Number(sh.laborCostPerUnit) === 50);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
