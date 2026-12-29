/**
 * tests/no-underlayment-under-ice-2026-12-28.test.js — new quotes stop charging for
 * underlayment under the ice & water at the eaves and in the valleys (Joe, 2026-12-28:
 * his crews lay none there). The 6 in lap along each edge stays.
 *
 * New quotes only: a saved one keeps its rules, its counts and its total. Package
 * prices do not move, and Beyond's whole-deck membrane keeps its underlayment.
 * No figure here is a real rate.
 * Run: node tests/no-underlayment-under-ice-2026-12-28.test.js
 */
'use strict';
const w = require('./lib/estimate-world')(true);
const JT = w.JobTemplates, EL = w.EstimateLogic, cat = w.NBD_XACT_CATALOG, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const near = (a, b) => Math.abs(a - b) < 1e-6;
// 27.6 squares with waste; 120 ft of eave; 40 ft of valley.
const M = { rawSqft: 2400, waste: 1.15, pitch: 6, stories: 1, eaveLf: 120, rakeLf: 80, ridgeLf: 50, valleyLf: 40, pipes: 0, chimneys: 0, skylights: 0 };
const line = (c) => (typeof c === 'string' ? Object.assign({}, cat.find(c)) : Object.assign({}, cat.find(c[0]), { _qtyOverride: c[1] }));
const count = (codes, m) => EL.resolveEstimate(codes.map(line), Object.assign({}, M, m), { tier: 'better', mode: 'insurance' }).lines[0].quantity;

console.log('\n1. The count (squares)');
const LAID = 27.6 - (120 * 2.5 + 40 * 2) / 100;   // 3 ft of ice at the eaves less 6 in; 3 ft in a valley less 6 in a side
['RFG SYN', 'RFG SYN-P', 'RFG SYN-GAF-FB', 'RFG SYN-GAF-TP', 'RFG SYN-GAF-DA', 'RFG SYN-TAMKO', 'RFG SYN-TAMKO-PLUS', 'RFG 15F', 'RFG 30F', 'RFG SYN-HT', 'RFG NAIL-CAP'].forEach((c) =>
  ok(c + ': the deck less the eaves and valleys', near(count([c, 'RFG IWS']), LAID), count([c, 'RFG IWS'])));
ok('the caps that hold it follow', near(count(['RFG CAP-P', 'RFG IWS']), LAID * 100));
['RFG IWS-HT', 'RFG IWS-TAMKO', 'RFG IWS-GAF-WW', 'RFG IWS-GAF-SG', 'RFG RNB-MEM'].forEach((c) => ok('beside ' + c + ' too', near(count(['RFG SYN', c]), LAID)));
ok('two eave courses lap each other 3 in', near(count(['RFG SYN', 'RFG IWS'], { eaveOverhangIn: 24 }), 27.6 - (120 * 5.25 + 80) / 100), count(['RFG SYN', 'RFG IWS'], { eaveOverhangIn: 24 }));
ok('openings take nothing off: the makers lay it over the underlayment there', near(count(['RFG SYN', 'RFG IWS'], { pipes: 3, chimneys: 1, skylights: 2 }), LAID));
ok('eave ice sold by the foot counts too', near(count(['RFG SYN', 'CUP IWS-E'], { valleyLf: 0 }), 27.6 - 3), count(['RFG SYN', 'CUP IWS-E'], { valleyLf: 0 }));
ok('the ice & water itself does not move', near(count(['RFG IWS', 'RFG SYN']), 4.8));

console.log('\n2. What keeps the whole deck');
ok('no ice & water on the quote', near(count(['RFG SYN']), 27.6) && near(count(['RFG CAP-P']), 2760));
ok('ice & water typed to 0', near(count(['RFG SYN', ['RFG IWS', 0]]), 27.6));
ok('ice & water typed down: never more than is on the quote', near(count(['RFG SYN', ['RFG IWS', 1]]), 26.6));
ok('a whole-deck membrane (Beyond)', ['RFG IWS-TAMKO-FC', 'RFG IWS-FC'].every((c) => near(count(['RFG SYN-TAMKO-PLUS', c]), 27.6)));
ok('a typed underlayment quantity stands', count([['RFG SYN', 9], 'RFG IWS']) === 9);
ok('never below zero', count(['RFG SYN', 'RFG IWS'], { rawSqft: 100, eaveLf: 900, valleyLf: 900 }) === 0);
ok('no measurements: no NaN', count(['RFG SYN', 'RFG IWS'], { eaveLf: undefined, valleyLf: 'x' }) === 27.6);

console.log('\n3. Quotes');
const quote = (id, mode, tier, m) => JT.resolveSelection(id, { tier, jobMode: mode, taxOn: false, permit: false, measurements: Object.assign({}, M, m) }).totals;
const TIERS = ['economy', 'good', 'better', 'best', 'beyond'], roofs = JT.list().map((t) => JT.get(t.id)).filter((t) => t.pricing === 'tierRates').map((t) => t.id);
const moved = roofs.flatMap((id) => TIERS.filter((t) => quote(id, 'cash', t).total !== quote(id, 'cash', t, { qtyRules: 4 }).total).map((t) => id + ' ' + t));
ok('no package price moves: ' + roofs.length + ' roof templates, five packages', roofs.length > 8 && !moved.length, moved);
const was = (t) => quote('jt_fr_storm_claim', 'insurance', t, { qtyRules: 4 }), now = (t) => quote('jt_fr_storm_claim', 'insurance', t);
ok('an insurance quote comes down', TIERS.every((t) => now(t).subtotal < was(t).subtotal), TIERS.map((t) => [was(t).total, now(t).total]));
const others = (e) => JSON.stringify(e.lines.filter((l) => !/^RFG (SYN|NAIL-CAP|CAP-P)/.test(l.code)).map((l) => [l.code, l.quantity, l.lineTotal]));
ok('…and no other line moves', TIERS.every((t) => others(now(t)) === others(was(t))));

console.log('\n4. The material order and the build scope read the same count');
{
  const e = now('better'), und = e.lines.find((l) => /^RFG SYN/.test(l.code));
  ok('the quote line holds the laid area', near(und.quantity, LAID), und.quantity);
  const g = { rawSqft: 2400, garageSqft: 480, garagePitch: 6 };
  const two = JT.resolveSelection([{ templateId: 'jt_fr_storm_claim' }, { templateId: 'jt_fr_garage' }], { tier: 'better', jobMode: 'insurance', taxOn: false, permit: false, measurements: Object.assign({}, M, g) }).totals.lines.filter((l) => /^RFG SYN/.test(l.code));
  ok('gate: a house and a garage carry one underlayment line each', two.length === 2, two.map((l) => [l.name, l.quantity]));
  ok('a garage follows its own eaves', two.length === 2 && two[1].quantity < 480 * 1.15 / 100, two.map((l) => l.quantity));
}

console.log('\n5. The sentence on the quote');
{
  const S = require('../docs/pro/js/estimate-scope-standard.js');
  w.NBDEstimateScope = w.NBDEstimateScope || S;
  const said = (codes, m) => w.EstimateFinalization.scopeData({ lines: codes.map((c) => ({ code: c, quantity: 5, subcategory: cat.find(c).sub })), total: 1 }, { measurements: Object.assign({}, M, m) }).included.find((l) => /^Underlayment/.test(l.label)).text;
  const OLD = 'Underlayment is installed over the full deck, with ice and water barrier at the eaves, valleys and other vulnerable areas.';
  const NOW = 'Ice and water barrier is installed at the eaves, valleys and other vulnerable areas, and underlayment covers the rest of the deck.';
  const ROOF = ['RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS'];
  ok('a new quote says where each one goes', said(ROOF) === NOW, said(ROOF));
  ok('a quote saved before says what it said', [1, 2, 3, 4].every((r) => said(ROOF, { qtyRules: r }) === OLD));
  ok('…and so does Beyond, whose underlayment does cover the deck', said(['RFG 240-TAMKO-HAIL', 'RFG SYN-TAMKO-PLUS', 'RFG IWS-TAMKO-FC']) === OLD);
  ok('the package copy reads the same', said(ROOF, { eaveLf: 100 }) === NOW);
  const other = require('./lib/estimate-world')(false);
  ok('another company on the CRM keeps the whole deck, in the count and in the words', near(other.EstimateLogic.resolveEstimate([line('RFG SYN'), line('RFG IWS')], M, { tier: 'better', mode: 'insurance' }).lines[0].quantity, 27.6)
    && other.EstimateLogic.iceUnderSq([{ code: 'RFG IWS' }], other.EstimateLogic.buildContext(M), () => 5) === 0);
}

console.log('\n6. Saved quotes keep their counts');
ok('rules 1 to 4 count the whole deck', [1, 2, 3, 4].every((r) => near(count(['RFG SYN', 'RFG IWS'], { qtyRules: r }), 27.6)));
const total = () => T.effectiveEstimate().total;
for (const rules of [undefined, 4, 3, 2, 1]) {
  w.EstimateV2UI.clearScope();
  ['RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS'].forEach((code) => st.scope.push({ code, overrides: {} }));
  Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'better' });
  Object.assign(st.measurements, M, rules ? { qtyRules: rules } : {}); st._reopenedClean = false;
  const before = total(), doc = JSON.parse(JSON.stringify(Object.assign({ id: 'u' + rules }, T.buildSavePayload(T.effectiveEstimate(), st))));
  w._estimates = [doc]; T.rehydrateFromSaved(doc.id); st._reopenedClean = false;
  const again = T.buildSavePayload(T.effectiveEstimate(), st);
  ok('saved under ' + (rules || 'today’s') + ' rules, reopened, touched, saved again: same total, same rules', total() === before && again.grandTotal === doc.grandTotal && again.qtyRules === (rules || EL.QTY_RULES), [before, total(), again.qtyRules]);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
