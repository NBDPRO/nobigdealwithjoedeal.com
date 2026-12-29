/**
 * tests/tear-off-layers-2026-12-28.test.js — a second or third old roof is paid
 * for wherever the scope is priced by its lines: insurance quotes, and cash by
 * line. The tear-off line stayed "1 Layer" whatever layers were typed, so only a
 * package price charged for them. A saved estimate keeps the line it was quoted
 * with until its layers are changed.
 *
 * No dollar figure here is a real rate: only "more", "less" and "the same".
 * Zero deps. Run: node tests/tear-off-layers-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const w = world(true), JT = w.JobTemplates, EL = w.EstimateLogic, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
const tear = (lines) => lines.map((l) => l.code).filter((c) => /^LAB TO[123]$/.test(c)).join();
const house = (n) => ({ rawSqft: 2050, pitch: 6, eaveLf: 120, rakeLf: 60, ridgeLf: 40, tearOffLayers: n });

ok('one, two, three layers', [1, 2, 3].map((n) => EL.tearOffCode('LAB TO1', n)).join() === 'LAB TO1,LAB TO2,LAB TO3');
ok('blank, zero, junk and four', EL.tearOffCode('LAB TO1') === 'LAB TO1' && EL.tearOffCode('LAB TO1', 0) === 'LAB TO1' && EL.tearOffCode('LAB TO1', 'x') === 'LAB TO1' && EL.tearOffCode('LAB TO1', 4) === 'LAB TO3');
ok('a two-layer scope never drops to one', EL.tearOffCode('LAB TO2', 1) === 'LAB TO2');
ok('tile, metal and wood tear-off are not layers of shingle', ['LAB TO-TL', 'LAB TO-MT', 'LAB TO-WD', 'RFG SYN'].every((c) => EL.tearOffCode(c, 3) === c));

for (const id of ['jt_fr_storm_claim', 'jt_fr_asphalt_better', 'jt_fr_hail_impact']) {
  const run = (n, mode) => JT.resolveSelection(id, { tier: 'better', jobMode: mode, measurements: house(n) });
  const [one, two, three] = [1, 2, 3].map((n) => run(n, 'insurance'));
  ok(id + ' insurance: each layer costs more', one.totals.total < two.totals.total && two.totals.total < three.totals.total, [one, two, three].map((r) => r.totals.total));
  ok(id + ' insurance: one tear-off line, named for its layers', [one, two, three].map((r) => tear(r.lines)).join('|') === 'LAB TO1|LAB TO2|LAB TO3');
  const only = (r) => r.lines.filter((l) => !/^LAB TO/.test(l.code)).map((l) => l.code + l.retailTotal).join();
  ok(id + ' insurance: nothing else on the scope moves', only(one) === only(two));
  ok(id + ' cash package: layers still cost more', run(2, 'cash').totals.total > run(1, 'cash').totals.total);
  ok(id + ' put in the builder: the same line', JT.insertIntoV2([{ templateId: id }], { tier: 'better', jobMode: 'insurance', measurements: house(2) }) && tear(st.scope) === 'LAB TO2', tear(st.scope));
  w.EstimateV2UI.clearScope();
}
ok('the two-layer template is written for two', tear(JT.resolveSelection('jt_fr_two_layer_tearoff', { jobMode: 'insurance' }).lines) === 'LAB TO2');

// The builder: a preset, then the layers box, both ways.
for (const over of [{ mode: 'line-item', jobMode: 'insurance' }, { mode: 'line-item', jobMode: 'cash', cashByLine: true }]) {
  w.EstimateV2UI.loadPreset('storm-claim');
  Object.assign(st, over); Object.assign(st.measurements, house(1)); st._reopenedClean = false;
  const total = () => T.effectiveEstimate().total;
  const a = total(); w.EstimateV2UI.updateMeasurement('tearOffLayers', 2); const b = total();
  w.EstimateV2UI.updateMeasurement('tearOffLayers', 3); const c = total();
  w.EstimateV2UI.updateMeasurement('tearOffLayers', 1);
  ok(over.jobMode + ' by line in the builder: up with each layer and back down', a < b && b < c && total() === a, [a, b, c, total()]);
}
// Layers typed first, then the preset.
w.EstimateV2UI.clearScope(); w.EstimateV2UI.updateMeasurement('tearOffLayers', 2); w.EstimateV2UI.loadPreset('storm-claim');
Object.assign(st, { mode: 'line-item', jobMode: 'insurance' }); st._reopenedClean = false; T.effectiveEstimate();
ok('layers typed before the preset count too', tear(st.scope) === 'LAB TO2', tear(st.scope));

// Saved before this rule: two layers typed, the one-layer line on it.
const doc = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), st)));
doc.id = 'old1'; const row = doc.rows.find((r) => r.code === 'LAB TO2'); row.code = 'LAB TO1';
w._estimates = [doc];
T.rehydrateFromSaved('old1'); st._reopenedClean = false; T.effectiveEstimate();
ok('a saved estimate keeps the line it was quoted with', tear(st.scope) === 'LAB TO1' && st.measurements.tearOffLayers === 2, tear(st.scope));
w.EstimateV2UI.updateMeasurement('tearOffLayers', 3); T.effectiveEstimate();
ok('...until its layers are changed', tear(st.scope) === 'LAB TO3', tear(st.scope));

// A package quote saved with two layers, turned into an insurance scope.
w.EstimateV2UI.clearScope(); Object.assign(st, { mode: 'per-sq', jobMode: 'cash' }); w.EstimateV2UI.loadPreset('storm-claim'); Object.assign(st.measurements, house(1)); w.EstimateV2UI.updateMeasurement('tearOffLayers', 2);
const pack = JSON.parse(JSON.stringify(Object.assign({ id: 'p1' }, T.buildSavePayload(T.effectiveEstimate(), st))));
ok('a package charges for layers itself, so its scope is left alone', tear(st.scope) === 'LAB TO1' && T.effectiveEstimate().perSqTiers.better.addOns.tearOffExtra > 0, tear(st.scope));
w._estimates = [pack]; T.rehydrateFromSaved('p1'); w.document.getElementById = () => w.document.createElement('div'); w.EstimateV2UI.setJobMode('insurance'); T.effectiveEstimate();
ok('...and becomes the two-layer line when the job turns to insurance', tear(st.scope) === 'LAB TO2', tear(st.scope));

console.log('tear-off-layers: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
