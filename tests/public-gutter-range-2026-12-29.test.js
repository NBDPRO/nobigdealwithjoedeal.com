'use strict';
/**
 * The Instant Estimate's gutter range (2026-12-29).
 *
 * The page shows whole-job totals, and its public code holds nothing else: no
 * price per foot, and no gutter length to work one out from (Joe, Dec 29). This
 * runs the page's own code and checks what a visitor sees for each home size.
 *
 *   node tests/public-gutter-range-2026-12-29.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const kit = require('./lib/src-kit');
const tool = fs.readFileSync(path.join(__dirname, '..', 'docs/assets/js/inline/4053149b2f.js'), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
const from = tool.indexOf('const PRICING = {'), to = tool.indexOf('// Human label');
if (from < 0 || to < from) throw new Error('the pricing tables moved');
const shipped = [tool.slice(from, to)]
  .concat(['roundTo25', 'ballparkMaterialKey', 'priceRangeForFunnel'].map((n) => kit.sliceFn(tool, n, { unique: true })))
  .concat('this.T = { PRICING, priceRangeForFunnel };').join('\n');
function totals(size, material) {
  const box = vm.createContext({ funnelData: { service: 'gutter-replacement', roofType: material } });
  vm.runInContext(shipped, box);
  const r = box.T.priceRangeForFunnel(size);
  return [r.min, r.max].join('-');
}
const SHOWN = { small: '2200-3000', typical: '3400-4600', large: '5100-6900', not_sure: '3400-4600' };
for (const size of Object.keys(SHOWN)) {
  ok(size + ': the total a visitor sees', totals(size, 'seamless') === SHOWN[size], totals(size, 'seamless'));
  ok(size + ': the same for either gutter name, or none', totals(size, 'aluminum') === SHOWN[size] && totals(size) === SHOWN[size]);
}
const box = vm.createContext({ funnelData: {} });
vm.runInContext(shipped, box);
const nums = JSON.stringify(box.T.PRICING.gutters).match(/\d+/g).map(Number);
ok('the gutter table holds job totals only', nums.length === 6 && nums.every((n) => n >= 1000), nums.join(','));
ok('no gutter length ships with the page', !/GUTTER_LF|linear f(ee|oo)t|lineal/i.test(tool));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
