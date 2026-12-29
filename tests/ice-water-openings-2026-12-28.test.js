/**
 * tests/ice-water-openings-2026-12-28.test.js — ice & water around pipes, chimneys
 * and skylights is counted (Joe, 2026-12-28). The package cards promise it from
 * Standard up; the count had the eaves and the valleys only.
 *
 * New quotes only: a saved one keeps its rules, its counts and its total. Package
 * prices do not move. Economy covers eaves and valleys only, and Beyond's whole-deck
 * lines already cover the openings. Zero deps; no figure here is a real rate.
 * Run: node tests/ice-water-openings-2026-12-28.test.js
 */
'use strict';
const w = require('./lib/estimate-world')(true);
const JT = w.JobTemplates, EL = w.EstimateLogic, cat = w.NBD_XACT_CATALOG, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const near = (a, b) => Math.abs(a - b) < 1e-6;
const M = { rawSqft: 2400, waste: 1.15, pitch: 6, stories: 1, eaveLf: 120, rakeLf: 80, ridgeLf: 50, valleyLf: 40, pipes: 0, chimneys: 0, skylights: 0 };
const PARTIAL = ['RFG IWS', 'RFG IWS-HT', 'RFG IWS-TAMKO', 'RFG IWS-GAF-WW', 'RFG IWS-GAF-SG', 'RFG RNB-MEM', 'LAB INST-IWS'];
const count = (code, m, tier) => EL.resolveEstimate([cat.find(code)], Object.assign({}, M, m), { tier: tier || 'better', mode: 'insurance' }).lines[0].quantity;

console.log('\n1. What an opening adds (squares)');
for (const c of PARTIAL) {
  ok(c + ': 3.6 of eaves + 1.2 of valleys, then 0.04 a pipe, 0.55 a chimney, 0.22 a skylight',
    near(count(c), 4.8) && near(count(c, { pipes: 3 }), 4.92) && near(count(c, { chimneys: 1 }), 5.35) && near(count(c, { skylights: 2 }), 5.24), [count(c), count(c, { pipes: 3 })]);
}
ok('the makers’ least is met: a pipe piece is 24 in square (GAF 20, IKO 24)', EL.ICE_AT.pipe >= 4);
{
  // GAF: a full 36 in roll round the chimney, 5 in of it up the sides. IKO at a skylight: 12 in onto the roof.
  const ring = (a, b, out, up) => (a + 2 * out) * (b + 2 * out) - a * b + 2 * (a + b) * up;
  ok('a 30 x 30 in chimney: 31 in out, 5 in up, within 2 square feet', Math.abs(ring(2.5, 2.5, 31 / 12, 5 / 12) - EL.ICE_AT.chimney) < 2, ring(2.5, 2.5, 31 / 12, 5 / 12));
  ok('a 2 x 4 ft skylight: 12 in out, 6 in up', near(ring(2, 4, 1, 0.5), EL.ICE_AT.skylight), ring(2, 4, 1, 0.5));
}
ok('a tenth of the roof, when that is more, is the eaves and openings together: never both', near(count('RFG IWS', { eaveLf: 40, valleyLf: 0, pipes: 3, chimneys: 1 }), 2.76) && near(count('RFG IWS', { eaveLf: 80, valleyLf: 0, pipes: 3, chimneys: 1 }), 3.07));
ok('junk counts add nothing', near(count('RFG IWS', { pipes: -4, chimneys: 'x', skylights: null }), 4.8));

console.log('\n2. Who it leaves alone');
ok('Economy: eaves and valleys only', near(count('RFG IWS', { pipes: 3, chimneys: 1 }, 'economy'), 4.8));
ok('a whole-deck line is the deck, openings or not', ['RFG IWS-FC', 'RFG IWS-TAMKO-FC'].every((c) => near(count(c, { pipes: 9, chimneys: 2 }), 27.6)));
ok('a typed quantity stands', EL.resolveEstimate([Object.assign({}, cat.find('RFG IWS'), { _qtyOverride: 5 })], Object.assign({}, M, { pipes: 9 }), { tier: 'better', mode: 'insurance' }).lines[0].quantity === 5);
const quote = (id, mode, tier, m) => JT.resolveSelection(id, { tier, jobMode: mode, taxOn: false, permit: false, measurements: Object.assign({}, M, m) }).totals.total;
const OPEN = { pipes: 3, chimneys: 1, skylights: 1 };
const roofs = JT.list().map((t) => JT.get(t.id)).filter((t) => t.pricing === 'tierRates').map((t) => t.id);
const moved = roofs.flatMap((id) => ['economy', 'good', 'better', 'best', 'beyond'].filter((t) => quote(id, 'cash', t, OPEN) !== quote(id, 'cash', t, Object.assign({ qtyRules: 3 }, OPEN))).map((t) => id + ' ' + t));
ok('no package price moves: ' + roofs.length + ' roof templates, five packages', roofs.length > 8 && !moved.length, moved);
const id = 'jt_fr_storm_claim', up = quote(id, 'insurance', 'better', Object.assign({ qtyRules: 4 }, OPEN)) - quote(id, 'insurance', 'better', Object.assign({ qtyRules: 3 }, OPEN));
ok('an insurance quote goes up, by the extra ice and water only', up > 0, up);
ok('…and not at all with no openings', quote(id, 'insurance', 'better', { qtyRules: 4 }) === quote(id, 'insurance', 'better', { qtyRules: 3 }));

for (const tier of ['economy', 'better', 'beyond']) {
  w.EstimateV2UI.clearScope();
  ['RFG 240-GAF-HDZ', 'RFG IWS', 'RFG PIPE-STD'].forEach((code) => st.scope.push({ code, overrides: {} }));
  Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier }); Object.assign(st.measurements, M, OPEN); st._reopenedClean = false;
  const cards = w.EstimateV2UI.tierTotals(), priced = Object.keys(cards).filter((t) => cards[t] != null);
  ok('an insurance quote on ' + tier + ' stays one price, never a cheaper Economy beside it', priced.join() === tier && cards[tier] === T.effectiveEstimate().total, cards);
}

console.log('\n3. Saved quotes keep their counts');
ok('rules 1, 2 and 3 count as they did', [[1, 3.6], [2, 4.8], [3, 4.8]].every(([r, q]) => near(count('RFG IWS', Object.assign({ qtyRules: r }, OPEN)), q)));
ok('rules 3 keeps insurance labor on the measured squares', near(count('LAB TO1', { qtyRules: 3 }), 24) && near(count('LAB TO1'), 24) && near(count('LAB TO1', { qtyRules: 2 }), 27.6));
const total = () => T.effectiveEstimate().total;
for (const rules of [undefined, 3, 2, 1]) {
  w.EstimateV2UI.clearScope();
  ['RFG 240-GAF-HDZ', 'RFG IWS', 'RFG PIPE-STD'].forEach((code) => st.scope.push({ code, overrides: {} }));
  Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'better' });
  Object.assign(st.measurements, M, OPEN, rules ? { qtyRules: rules } : {}); st._reopenedClean = false;
  const was = total(), doc = JSON.parse(JSON.stringify(Object.assign({ id: 'e' + rules }, T.buildSavePayload(T.effectiveEstimate(), st))));
  w._estimates = [doc]; T.rehydrateFromSaved(doc.id); st._reopenedClean = false;
  const again = T.buildSavePayload(T.effectiveEstimate(), st);
  ok('saved under ' + (rules || 'today’s') + ' rules, reopened, touched, saved again: same total, same rules', total() === was && again.grandTotal === doc.grandTotal && again.qtyRules === (rules || EL.QTY_RULES), [was, total(), again.qtyRules]);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
