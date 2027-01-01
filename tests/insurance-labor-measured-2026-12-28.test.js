/**
 * tests/insurance-labor-measured-2026-12-28.test.js — on an insurance scope,
 * tear-off, steep and second-story labor is counted on the squares measured, not
 * on the squares ordered (Joe, 2026-12-28). Shingles and other materials keep
 * their waste. New quotes only: a saved one keeps its quantities and its total,
 * and a cash quote does not move.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/insurance-labor-measured-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const near = (a, b) => Math.abs(a - b) < 1e-6;

const w = world(true), JT = w.JobTemplates, U = w.EstimateV2UI, T = U._test, st = U.getState(), EL = w.EstimateLogic, cat = w.NBD_XACT_CATALOG;
const M = { rawSqft: 2400, waste: 1.15, pitch: 12, stories: 2, cutUpRoof: true, eaveLf: 120, rakeLf: 80, ridgeLf: 50, pipes: 3, tearOffLayers: 1 };
const LABOR = ['LAB TO1', 'LAB TO2', 'LAB TO3', 'LAB TO-TL', 'LAB TO-MT', 'LAB TO-WD', 'LAB TO-SL', 'LAB ADR-2S', 'LAB ADR-SS', 'LAB ADR-VS', 'LAB ADR-CU', 'LAB INST-SH', 'LAB INST-MT', 'LAB INST-MB'];
const GOODS = ['RFG 240-GAF-HDZ', 'RFG SYN', 'RFG NAIL-C', 'RFG CAP-P'];
const count = (code, mode, over) => EL.resolveEstimate([cat.find(code)], Object.assign({}, M, over), { tier: 'better', mode }).lines[0].quantity;

for (const c of LABOR) {
  ok(c + ' on an insurance scope: the squares measured', near(count(c, 'insurance'), 24), count(c, 'insurance'));
  ok(c + ' on a cash quote: as before', near(count(c, 'cash'), 27.6), count(c, 'cash'));
  for (const qtyRules of [1, 2]) ok(c + ' on an older saved scope: as it was quoted', near(count(c, 'insurance', { qtyRules }), 27.6));
}
for (const c of GOODS) ok(c + ' keeps its waste', near(count(c, 'insurance'), count(c, 'cash')));
ok('ice and water labor still follows the ice and water', near(count('LAB INST-IWS', 'insurance'), count('RFG IWS', 'insurance')));
ok('no labor by the square was missed', cat.items.filter((i) => i.category === 'labor' && /\bsq\b/.test(EL.inferQtyFormula(cat.find(i.code), EL.QTY_RULES))).map((i) => i.code).join() === 'LAB INST-IWS');
ok('a flat one-story roof still pays no steep or height labor', ['LAB ADR-2S', 'LAB ADR-SS', 'LAB ADR-VS', 'LAB ADR-CU'].every((c) => count(c, 'insurance', { pitch: 4, stories: 1, cutUpRoof: false }) === 0));

// A whole scope: only labor moves, by exactly its waste.
const scope = (jobMode, m) => JT.resolveSelection('jt_fr_storm_claim', { tier: 'better', jobMode, taxOn: false, measurements: Object.assign({}, M, m) });
const now = scope('insurance', { qtyRules: 3 }), was = scope('insurance', { qtyRules: 2 }), by = (r) => Object.fromEntries(r.lines.map((l) => [l.code, l]));
const a = by(was), b = by(now), moved = Object.keys(b).filter((c) => a[c] && !near(a[c].quantity, b[c].quantity));
ok('only tear-off, steep and height labor moves on a storm scope', moved.length > 0 && moved.every((c) => /^LAB (TO|ADR)/.test(c)), moved);
ok('...and the price falls by that labor only', near(was.totals.retailBeforeOHP - now.totals.retailBeforeOHP, moved.reduce((s, c) => s + a[c].retailTotal - b[c].retailTotal, 0)));
const pack = (m) => JT.resolveSelection('jt_fr_asphalt_better', { tier: 'better', jobMode: 'cash', taxOn: false, measurements: Object.assign({}, M, m) }).totals.total;
ok('a package price does not move', pack() === pack({ qtyRules: 2 }) && pack() > 0);

// Saved, reopened and edited, under the old rules and today's.
for (const qtyRules of [2, undefined]) {
  const d = JSON.parse(JSON.stringify(JT.buildEstimatePayload(scope('insurance', qtyRules ? { qtyRules } : {}), { owner: 'Test', addr: '1 Sample St, Mason, OH 45040' })));
  d.id = 's' + qtyRules; w._estimates = [d];
  T.rehydrateFromSaved(d.id); st._reopenedClean = false;
  const e = T.effectiveEstimate(), t = e.lines.find((l) => l.code === 'LAB TO1');
  ok((qtyRules ? 'saved before' : 'saved today') + ': same tear-off and same total after a reopen and an edit', near(t.quantity, qtyRules ? 27.6 : 24) && Math.abs(e.total - d.grandTotal) < 0.005, [t.quantity, e.total, d.grandTotal]);
}

// The paper says which squares are which.
const S = w.NBDEstimateScope || require('../docs/pro/js/estimate-scope-standard.js');
const note = (o) => S.itemizedQuantityNote(Object.assign({ squares: 24, waste: 1.15 }, o));
ok('the note on the quote says labor is without waste, only where it is', note({ laborMeasured: true }).endsWith('Tear-off, steep and height labor, and labor to install shingles, metal roofing or modified bitumen, is counted on the squares without waste.') && !/labor/.test(note({})));
// It is said only when every line it names is on the measured squares (Lincoln, J-093).
const on = (...l) => S.laborOnMeasured(l.map(([code, quantity]) => ({ code, quantity })), { rawSqft: 2400 });
ok('one of those lines typed back to the squares with waste: not said', on(['LAB TO1', 24], ['LAB ADR-2S', 24]) && !on(['LAB TO1', 24], ['LAB ADR-2S', 27.6]) && !on(['LAB TO1', 24], ['LAB INST-SH', 27.6]));
ok('...installation labor counts, a line at zero or another kind of labor does not', on(['LAB INST-MT', 24]) && on(['LAB TO1', 24], ['LAB ADR-SS', 0], ['LAB INST-IWS', 5], ['LAB CLN-M', 1]) && !on(['LAB CLN-M', 1]) && !on());
ok('the words cover every labor line counted that way', cat.items.filter((i) => /\blaborSq\b/.test(EL.inferQtyFormula(cat.find(i.code), EL.QTY_RULES))).every((i) => on([i.code, 24])), cat.items.filter((i) => /\blaborSq\b/.test(EL.inferQtyFormula(cat.find(i.code), EL.QTY_RULES))).map((i) => i.code));

// Joe puts modified bitumen down self-adhered, not torched (2026-12-30): the note under the labor line, and the service page.
ok('the note under the modified bitumen labor line says self-adhered', cat.find('LAB INST-MB').reason === 'Self-adhered modified bitumen installation.', cat.find('LAB INST-MB').reason);
const page = require('fs').readFileSync(require('path').join(__dirname, '../docs/services/metal-and-low-slope-roofing.html'), 'utf8');
ok('the low-slope service page says self-adhered', /Two layers of self-adhered membrane/.test(page) && !/torch/i.test(page));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
