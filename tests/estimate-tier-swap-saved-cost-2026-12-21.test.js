/**
 * tests/estimate-tier-swap-saved-cost-2026-12-21.test.js — J-006 sweep SWP-003.
 *
 *   1. A reopened estimate pins each scope line to the cost it was saved at
 *      (savedCost). The Beyond lock swaps the shingle line to TAMKO HailGuard
 *      but kept that savedCost, so HailGuard priced at the old shingle's cost.
 *      The swapped line now drops it and prices from the catalog; a line the
 *      lock does not touch keeps its savedCost.
 *   2. Line-item mode on a cash job says the tier does not move the price
 *      (switching Economy → Best changed nothing and read as broken).
 *
 * Runs the real code out of docs/pro/js/estimate-v2-ui.js.
 * Run: node tests/estimate-tier-swap-saved-cost-2026-12-21.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const SRC = K.read('docs/pro/js/estimate-v2-ui.js');
const a = SRC.indexOf('  const _V2_TIER_SWAP');
// Through the end of _v2EnforceTierShingles, so a multi-line swap table and
// _v2SwapTarget between them come along.
const ENF = K.sliceFn(SRC, '_v2EnforceTierShingles', { unique: true });
const SWAP = SRC.slice(a, SRC.indexOf(ENF, a) + ENF.length);
const HINT = K.sliceFn(SRC, '_paintModeHint', { unique: true });

const ITEMS = {
  'RFG 240-GAF-HDZ': { code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch' },
  'RFG 240-TAMKO-HAIL': { code: 'RFG 240-TAMKO-HAIL', sub: 'shingles-impact' },
  'RFG SYN': { code: 'RFG SYN', sub: 'underlayment' },
};
function world(st) {
  const hint = { textContent: '', hidden: true };
  const win = {
    NBD_ESTIMATE_CONFIG: { isShingleItem: (it) => /^shingles/.test(it.sub) },
    NBD_XACT_CATALOG: { find: (c) => ITEMS[c] || null },
    showToast() {},
  };
  const ctx = vm.createContext({ window: win, state: st, document: { getElementById: (id) => (id === 'v2modeHint' ? hint : null) }, Set, Object });
  vm.runInContext(SWAP + '\n' + HINT + '\nthis.__swap = _v2EnforceTierShingles; this.__hint = _paintModeHint;'
    + '\nfunction _perSqOverlayApplies() { return false; }', ctx);
  return { swap: ctx.__swap, hint: () => { ctx.__hint(); return hint; } };
}

console.log('\nSWP-003 — the Beyond swap drops the old shingle\'s saved cost');
const st = { scope: [
  { code: 'RFG 240-GAF-HDZ', savedCost: { materialCost: 1.23, laborCost: 4.56 } },
  { code: 'RFG SYN', savedCost: { materialCost: 7.89, laborCost: 0.12 } },
] };
const w = world(st);
ok('switching to Beyond swaps one shingle line', w.swap('beyond') === 1);
const hail = st.scope.find((x) => x.code === 'RFG 240-TAMKO-HAIL');
ok('the HailGuard line carries no saved cost (prices from the catalog)', !!hail && hail.savedCost === undefined);
ok('a line the lock did not touch keeps its saved cost',
  (st.scope.find((x) => x.code === 'RFG SYN') || {}).savedCost.materialCost === 7.89);

console.log('\nSWP-003 — line-item mode says the tier does not move the price');
const cash = world({ mode: 'line-item', jobMode: 'cash', scope: [{ code: 'RFG SYN' }] }).hint();
ok('cash, line-item, a scope: the hint shows and names Per-SQ', cash.hidden === false && /Per-SQ/.test(cash.textContent));
const ins = world({ mode: 'line-item', jobMode: 'insurance', scope: [{ code: 'RFG SYN' }] }).hint();
ok('insurance (priced by line on purpose): no hint', ins.hidden === true);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
