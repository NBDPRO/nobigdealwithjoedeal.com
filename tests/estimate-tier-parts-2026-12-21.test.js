/**
 * tests/estimate-tier-parts-2026-12-21.test.js — J-006 sweep SWP-003.
 *
 * Line-item mode priced Economy, Good, Better and Best the same: every
 * catalog line carries its own cost, so the tier never reached it. Joe
 * (2026-12-21): "Swap the parts". Each tier now swaps in its own component
 * lines (underlayment, ice & water, starter, ridge, valley, pipe boots, ridge
 * vent, nails), code for code from the roof-system job templates. Also:
 *   - a swapped line drops the saved cost of the part it replaced (the Beyond
 *     shingle lock had the same bug: HailGuard priced at the old shingle's cost);
 *   - a line the rep picked off-family stays; shingles keep their own rule;
 *   - insurance and Per-SQ are untouched.
 *
 * Runs the real code out of docs/pro/js/estimate-v2-ui.js.
 * Run: node tests/estimate-tier-parts-2026-12-21.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const SRC = K.read('docs/pro/js/estimate-v2-ui.js');
const a = SRC.indexOf('  const _V2_TIER_SWAP');
const CODE = SRC.slice(a, SRC.indexOf('  // Would _v2EnforceTierShingles(tier) change a scope line?', a));

const SUBS = { 'RFG 240-GAF-HDZ': 'shingles-arch', 'RFG 240-TAMKO-HAIL': 'shingles-impact', 'RFG 240-TAMKO-HERITAGE': 'shingles-arch' };
const CODES = ['RFG SYN', 'RFG SYN-P', 'RFG SYN-TAMKO', 'RFG IWS', 'RFG IWS-HT', 'RFG IWS-TAMKO', 'RFG RIDG', 'RFG RIDG-ARC',
  'RFG RIDG-PRE', 'RFG RIDG-TAMKO', 'RFG RIDG-VNT', 'RFG RIDG-VNT-PR', 'RFG NAIL-C', 'RFG NAIL-R', 'RFG NAIL-LUMA', 'RFG DRPE-AL', 'RFG SYN-OTHER'];
function world(st) {
  const win = {
    NBD_ESTIMATE_CONFIG: { isShingleItem: (it) => /^shingles/.test(it.sub) },
    NBD_XACT_CATALOG: { find: (c) => (SUBS[c] ? { code: c, sub: SUBS[c] } : (CODES.includes(c) ? { code: c, sub: 'other' } : null)) },
    showToast() {},
  };
  const ctx = vm.createContext({ window: win, state: st, Set, Object });
  vm.runInContext(CODE + '\nthis.api = { lock: _v2EnforceTierShingles, scope: _v2TierScope, apply: _v2TierPartsApply, forTier: _v2ScopeForTier };', ctx);
  return ctx.api;
}
const codes = (sc) => sc.map((x) => x.code).join(',');

console.log('\nSWP-003 — each tier swaps its own parts');
const base = [
  { code: 'RFG 240-GAF-HDZ' },
  { code: 'RFG SYN', savedCost: { materialCost: 7.89, laborCost: 0.12 } },
  { code: 'RFG IWS', overrides: { qty: 4 } },
  { code: 'RFG RIDG' },
  { code: 'RFG RIDG-VNT' },
  { code: 'RFG NAIL-C' },
  { code: 'RFG DRPE-AL', savedCost: { materialCost: 3.21, laborCost: 6.54 } },
];
const st = { mode: 'line-item', jobMode: 'cash', tier: 'good', scope: base };
const w = world(st);
ok('Good keeps Good\'s parts (same array back)', w.scope(base, 'good') === base);
const best = w.scope(base, 'best');
ok('Best swaps underlayment, ice & water, ridge, vent and nails',
  codes(best) === 'RFG 240-GAF-HDZ,RFG SYN-P,RFG IWS-HT,RFG RIDG-PRE,RFG RIDG-VNT-PR,RFG NAIL-R,RFG DRPE-AL');
ok('the shingle is left to its own rule (HDZ stays on Best)', best[0].code === 'RFG 240-GAF-HDZ');
ok('a swapped line drops the old part\'s saved cost', best[1].savedCost === undefined);
ok('a swapped line keeps the rep\'s quantity override', best[2].overrides && best[2].overrides.qty === 4);
ok('a line outside the slots (drip edge) keeps its saved cost', best[6].savedCost && best[6].savedCost.materialCost === 3.21);
ok('Better swaps only the ridge cap (its other parts are Good\'s)', codes(w.scope(base, 'better')).split(',')[3] === 'RFG RIDG-ARC');
const beyond = w.scope(base, 'beyond');
ok('Beyond takes the TAMKO system parts', beyond[1].code === 'RFG SYN-TAMKO' && beyond[5].code === 'RFG NAIL-LUMA');
const off = [{ code: 'RFG SYN-OTHER' }];
ok('a part the rep picked off-family stays', w.scope(off, 'best') === off);
ok('back to Good from Best restores Good\'s parts', codes(w.scope(best, 'good')) === codes(base));

console.log('\nSWP-003 — where it applies');
ok('cash + line-item: applies', w.apply() === true);
st.jobMode = 'insurance';
ok('insurance: never (priced by line on purpose)', w.apply() === false && w.forTier(base, 'best') === base);
st.jobMode = 'cash'; st.mode = 'per-sq';
ok('Per-SQ: never (priced from the tier rates)', w.apply() === false);
st.mode = 'line-item';
ok('the current tier\'s price uses the scope as it stands', w.forTier(base, 'good') === base);

console.log('\nSWP-003 — the Beyond shingle lock drops the old shingle\'s saved cost');
const st2 = { scope: [{ code: 'RFG 240-GAF-HDZ', savedCost: { materialCost: 1.23, laborCost: 4.56 } }] };
const w2 = world(st2);
ok('Beyond swaps the shingle', w2.lock('beyond') === 1);
ok('the HailGuard line carries no saved cost', st2.scope[0].code === 'RFG 240-TAMKO-HAIL' && st2.scope[0].savedCost === undefined);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
