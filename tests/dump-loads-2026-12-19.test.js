'use strict';
/**
 * Dump trailer loads follow the tear-off layers (Joe, 2026-12-19).
 *
 * Joe's standard: one or two layers fill one trailer load; three or more
 * layers need a second load (or a roll-off). The company's dump fee is the
 * price of one load, so a 3+ layer job carries two of them. A fee the rep
 * types on one estimate (dumpFeeOverride) is that job's whole fee and stays
 * as typed.
 *
 * No dollar amounts here on purpose: the repo is public, and the amounts live
 * in each company's own settings. Every check compares a job to the same job
 * with fewer layers.
 *
 * Run: node tests/dump-loads-2026-12-19.test.js
 */
const path = require('path');
const EBv2 = require(path.join('..', 'docs', 'pro', 'js', 'estimate-builder-v2.js'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else { fail++; console.log('  \u2717 ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); }
}

const common = { tier: 'good', mode: 'cash', rawSqft: 2000, pitch: '6/12', wasteFactorOverride: 1.0 };
const perSq = (extra) => EBv2.calculateEstimate(Object.assign({ method: 'per-sq' }, common, extra));
const lineItem = (extra) => EBv2.calculateEstimate(Object.assign({ method: 'line-item' }, common, extra));

console.log('1. the load count');
ok('dumpLoadsFor is exported', typeof EBv2.dumpLoadsFor === 'function');
if (typeof EBv2.dumpLoadsFor === 'function') {
  ok('1 layer = 1 load', EBv2.dumpLoadsFor(1) === 1);
  ok('2 layers = 1 load', EBv2.dumpLoadsFor(2) === 1);
  ok('3 layers = 2 loads', EBv2.dumpLoadsFor(3) === 2);
  ok('4 layers = 2 loads', EBv2.dumpLoadsFor(4) === 2);
  ok('blank or bad input reads as 1 layer', EBv2.dumpLoadsFor(undefined) === 1 && EBv2.dumpLoadsFor('x') === 1 && EBv2.dumpLoadsFor(0) === 1);
}

console.log('2. per-SQ quotes');
const one = perSq({ tearOffLayers: 1 }), two = perSq({ tearOffLayers: 2 }), three = perSq({ tearOffLayers: 3 });
const fee = (r) => r && r.addOns && r.addOns.dumpFee;
ok('the default dump fee is above zero', fee(one) > 0, fee(one));
ok('2 layers: same dump fee as 1 layer', fee(two) === fee(one), [fee(one), fee(two)]);
ok('3 layers: twice the 1-layer dump fee', fee(three) === 2 * fee(one), [fee(one), fee(three)]);
const typed = perSq({ tearOffLayers: 3, dumpFeeOverride: 123 });
ok('a fee typed on the estimate stays as typed, even at 3 layers', fee(typed) === 123, fee(typed));
const zero = perSq({ tearOffLayers: 3, dumpFeeOverride: 0 });
ok('a typed 0 (customer hauls their own) stays 0', fee(zero) === 0, fee(zero));

console.log('3. line-item quotes');
const dumpLine = (r) => (r && Array.isArray(r.items) ? r.items : []).filter((l) => l.catalogKey === 'dump-fee');
const l1 = dumpLine(lineItem({ tearOffLayers: 1 })), l2 = dumpLine(lineItem({ tearOffLayers: 2 })), l3 = dumpLine(lineItem({ tearOffLayers: 3 }));
ok('one dump line on every line-item quote', l1.length === 1 && l2.length === 1 && l3.length === 1, [l1.length, l2.length, l3.length]);
ok('1 and 2 layers: one load', l1[0] && l1[0].qty === 1 && l2[0] && l2[0].qty === 1);
ok('3 layers: two loads', l3[0] && l3[0].qty === 2, l3[0] && l3[0].qty);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
