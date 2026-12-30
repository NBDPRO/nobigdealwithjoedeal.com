'use strict';
/**
 * The Instant Estimate's gutter range (2026-12-29).
 *
 * The page kept its old gutter figures when Joe raised his gutter prices, so a
 * homeowner was shown a low end he no longer sells at. His own prices stay out
 * of this public repo, so this cannot compare against them; it holds what can
 * be checked here: one range under both gutter names, a low end that is not the
 * old one, and a headline that is that range times the feet.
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
  .concat('this.T = { PRICING, SIZE_GUTTER_LF, priceRangeForFunnel };').join('\n');
function visitor(answers) {
  const box = vm.createContext({ funnelData: Object.assign({ service: 'gutter-replacement' }, answers) });
  vm.runInContext(shipped, box);
  return box.T;
}
const { PRICING, SIZE_GUTTER_LF } = visitor();
const g = PRICING.gutters;
ok('one range under both gutter names', String(g.aluminum) === String(g.seamless), JSON.stringify(g));
ok('a real range', g.seamless[0] > 0 && g.seamless[1] > g.seamless[0]);
ok('the low end is above the old one', g.seamless[0] > 14, String(g.seamless[0]));
for (const size of ['small', 'typical', 'large', 'not_sure']) {
  const r = visitor().priceRangeForFunnel(size), lf = SIZE_GUTTER_LF[size];
  ok(size + ': the headline is the range times ' + lf + ' ft', Math.abs(r.min - g.seamless[0] * lf) <= 12.5 && Math.abs(r.max - g.seamless[1] * lf) <= 12.5, JSON.stringify(r));
}
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
