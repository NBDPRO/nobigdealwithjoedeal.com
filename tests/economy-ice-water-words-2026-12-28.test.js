/**
 * tests/economy-ice-water-words-2026-12-28.test.js
 *
 * An Economy quote says ice and water goes at the eaves and in the valleys, and
 * nowhere else, because that is all Economy prices (Joe, 2026-12-28). Standard,
 * Preferred and Elite price it around pipes, chimneys and skylights too, so their
 * sentence stays. A quote saved before keeps the sentence it had.
 *
 * Made-up roof, no prices. Run: node tests/economy-ice-water-words-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const w = require('./lib/estimate-world')(true);
const EL = w.EstimateLogic, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
let passed = 0, failed = 0;
const ok = (n, c, g) => { if (c) { passed++; console.log('  ✓ ' + n); } else { failed++; console.log('  ✗ ' + n + (g === undefined ? '' : '\n      got: ' + JSON.stringify(g))); } };

const S = require('../docs/pro/js/estimate-scope-standard.js');
w.NBDEstimateScope = w.NBDEstimateScope || S;
const M = { rawSqft: 2400, pitch: 6, eaveLf: 100, rakeLf: 60, ridgeLf: 40, valleyLf: 40, hipLf: 0 };
const OPEN = { pipes: 3, chimneys: 1, skylights: 1 };
const ROOF = ['RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS'];
const cat = w.NBD_XACT_CATALOG;
const said = (tier, m, codes) => w.EstimateFinalization.scopeData(
  { tier, lines: (codes || ROOF).map((c) => ({ code: c, quantity: 5, subcategory: cat.find(c).sub })), total: 1 },
  { measurements: Object.assign({}, M, m) }).included.find((l) => /^Underlayment/.test(l.label)).text;

const ECONOMY = 'Ice and water barrier is installed at the eaves and in the valleys, and underlayment covers the rest of the deck.';
const REST = 'Ice and water barrier is installed at the eaves, valleys and other vulnerable areas, and underlayment covers the rest of the deck.';
const OLD = 'Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.';

console.log('\n1. The words');
ok('Economy: the eaves and the valleys, and no "other vulnerable areas"', said('economy') === ECONOMY, said('economy'));
for (const t of ['good', 'better', 'best']) ok(t + ': as it was', said(t) === REST, said(t));
ok('Beyond: as it was', said('beyond', {}, ['RFG 240-TAMKO-HAIL', 'RFG SYN-TAMKO-PLUS', 'RFG IWS-TAMKO-FC']) === OLD);
for (const [mode, priced] of [['cash', 'per-sq'], ['insurance', 'line-item']]) {
  w.EstimateV2UI.clearScope();
  ROOF.forEach((code) => st.scope.push({ code, overrides: {} }));
  Object.assign(st, { mode: priced, jobMode: mode, tier: 'economy' }); Object.assign(st.measurements, M);
  const e = T.effectiveEstimate(), D = w.EstimateFinalization.scopeData(e, { measurements: st.measurements });
  ok('straight from the builder, ' + mode, !!D && D.included.some((l) => l.text === ECONOMY), D && D.included.filter((l) => /^Under/.test(l.label)));
}

console.log('\n2. The words and the price agree');
const ice = (tier, m) => EL.resolveEstimate([{ code: 'RFG IWS' }].map((l) => Object.assign({}, cat.find(l.code), l)), Object.assign({}, M, m), { tier, mode: 'insurance' }).lines[0].quantity;
ok('Economy counts the same ice and water with or without pipes, a chimney and a skylight', ice('economy', OPEN) === ice('economy'), [ice('economy', OPEN), ice('economy')]);
for (const t of ['good', 'better', 'best']) ok(t + ' counts more around them', ice(t, OPEN) > ice(t), [ice(t, OPEN), ice(t)]);

console.log('\n3. Saved quotes keep theirs');
ok('an Economy quote saved under rules 1 to 4', [1, 2, 3, 4].every((r) => said('economy', { qtyRules: r }) === OLD));
ok('… and under rules 5, before this change', said('economy', { qtyRules: 5 }) === REST, said('economy', { qtyRules: 5 }));
ok('rules 6 count exactly what 5 did', ['economy', 'good', 'better', 'best'].every((t) => ROOF.every((c) => {
  const q = (r) => EL.resolveEstimate(ROOF.map((x) => Object.assign({}, cat.find(x))), Object.assign({}, M, OPEN, r ? { qtyRules: r } : {}), { tier: t, mode: 'insurance' }).lines.map((l) => l.quantity).join();
  return q(5) === q();
})));

console.log('\n3b. Economy offered beside other packages on one quote: true of each (Lincoln, 2026-12-29)');
{
  const OPENINGS = 'Ice and water barrier is installed at the eaves, valleys, pipes, chimneys and skylights, and underlayment covers the rest of the deck.';
  const DECK = 'Ice and water barrier and underlayment cover the whole deck.';
  const show = (tier, keys, m, codes, world) => (world || w).EstimateFinalization.scopeData(
    { tier, lines: (codes || ROOF).map((c) => ({ code: c, quantity: 5, subcategory: cat.find(c).sub })), total: 1 },
    { measurements: Object.assign({}, M, m), tiers: Object.assign({ recommended: tier }, ...keys.map((k, i) => ({ [k]: { total: i + 1 } }))) }).included.find((l) => /^Underlayment/.test(l.label)).text;
  const ALL = ['economy', 'good', 'better', 'best', 'beyond'], WHOLE = ['RFG 240-TAMKO-HAIL', 'RFG SYN-TAMKO-PLUS', 'RFG IWS-TAMKO-FC'];
  const five = 'Economy: ' + ECONOMY + ' Standard, Preferred and Elite: ' + OPENINGS + ' Beyond: ' + DECK;
  for (const t of ['economy', 'good', 'better', 'best']) ok('all five offered, ' + t + ' picked', show(t, ALL) === five, show(t, ALL));
  ok('all five offered, beyond picked', show('beyond', ALL, {}, WHOLE) === five, show('beyond', ALL, {}, WHOLE));
  ok('only the packages on the quote are named', show('economy', ['economy', 'good', 'better']) === 'Economy: ' + ECONOMY + ' Standard and Preferred: ' + OPENINGS, show('economy', ['economy', 'good', 'better']));
  ok('Economy and Beyond alone', show('economy', ['economy', 'beyond']) === 'Economy: ' + ECONOMY + ' Beyond: ' + DECK);
  ok('Economy alone, and packages without Economy: as they were', show('economy', ['economy']) === ECONOMY && show('better', ['good', 'better', 'best']) === REST);
  ok('a quote saved before keeps its sentence', show('better', ALL, { qtyRules: 5 }) === REST && show('economy', ALL, { qtyRules: 4 }) === OLD);
  const was = w._legal; w._legal = () => ({ estimateScope: { lines: { underlayment: 'Ours.' } } });
  ok('the company\'s own sentence still wins', show('economy', ALL) === 'Ours.', show('economy', ALL));
  w._legal = was;
  const them = require('./lib/estimate-world')(false); them.NBDEstimateScope = them.NBDEstimateScope || S;
  ok('another company on the CRM: unchanged', show('economy', ALL, {}, null, them) === OLD, show('economy', ALL, {}, null, them));
}

console.log('\n4. The two copies, a company\'s own words, other companies');
ok('browser and server read the same file', fs.readFileSync(path.join(__dirname, '../docs/pro/js/estimate-scope-standard.js'), 'utf8') === fs.readFileSync(path.join(__dirname, '../functions/estimate-scope-standard.js'), 'utf8'));
const line = (p, c) => S.resolveScopeLines(p, c).find((l) => l.key === 'underlayment').text;
ok('a company that wrote its own sentence keeps it', line({ estimateScope: { lines: { underlayment: 'Ours.' } } }, { iceAlone: true, eavesAndValleysOnly: true }) === 'Ours.');
ok('a roof that is not shingles names no places', !/eaves|valleys/.test(line({}, { iceAlone: true, eavesAndValleysOnly: true, covering: 'other' })));
const other = require('./lib/estimate-world')(false);
other.NBDEstimateScope = other.NBDEstimateScope || S;
ok('another company on the CRM: unchanged', other.EstimateFinalization.scopeData({ tier: 'economy', lines: ROOF.map((c) => ({ code: c, quantity: 5, subcategory: cat.find(c).sub })), total: 1 }, { measurements: M }).included.find((l) => /^Underlayment/.test(l.label)).text === OLD);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
