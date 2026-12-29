/**
 * tests/scope-lines-fit-the-job-2026-12-28.test.js — a scope priced by its lines
 * carries what the job needs and nothing it does not:
 *
 *   1. One dumpster at every roof size. Scopes under 15 SQ, and two of the hail
 *      scopes over 40 SQ, billed none.
 *   2. The GAF warranty registration cost only on a GAF roof (Joe, 2026-12-27
 *      took it off TAMKO insurance quotes; the other makers still carried it).
 *   3. The one-wall siding template bills the same dumpster whatever size the
 *      roof is.
 *
 * No real rate appears here: only "one", "none", "the same", "less".
 * Zero deps. Run: node tests/scope-lines-fit-the-job-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const w = world(true), JT = w.JobTemplates, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
const SIZES = [600, 1000, 1300, 1310, 1700, 2200, 2600, 3500, 3700, 5200, 9000];
const bins = (lines) => lines.filter((l) => /^DSP \d+YD$/.test(l.code) && l.quantity > 0);

// 1. dumpsters
const roofs = JT.list().map((t) => JT.get(t.id)).filter((t) => t.items.some((i) => /^DSP \d+YD$/.test(i.code || '') && i.qty == null));
ok('there are whole-roof templates to check', roofs.length >= 15, roofs.length);
for (const t of roofs) for (const jobMode of ['insurance', 'cash']) {
  const bad = SIZES.filter((s) => bins(JT.resolveSelection(t.id, { tier: t.defaultTier || 'better', jobMode, measurements: { rawSqft: s } }).lines).length !== 1);
  ok(t.id + ' ' + jobMode + ': one dumpster at every size', bad.length === 0, bad);
}
for (const p of ['standard-reroof', 'storm-claim', 'full-redeck', 'hail-damage-insurance', 'tamko-storm-hailguard']) {
  const bad = SIZES.filter((s) => {
    w.EstimateV2UI.loadPreset(p); Object.assign(st, { mode: 'line-item', jobMode: 'insurance' }); st.measurements.rawSqft = s; st._reopenedClean = false;
    return bins(T.effectiveEstimate().lines).length !== 1;
  });
  ok('preset ' + p + ': one dumpster at every size', bad.length === 0, bad);
}

// 2. the GAF registration cost
const best = JT.get('jt_fr_asphalt_best').items, at = best.findIndex((i) => i.code === 'RFG 240-GAF-UHDZ');
const pick = (code, tier) => JT.resolveSelection([{ templateId: 'jt_fr_asphalt_best', itemChoices: { [at]: { brandCode: code } } }], { tier: tier || 'best', jobMode: 'insurance' }).lines.map((l) => l.code);
for (const c of ['RFG ARM-OC', 'RFG ARM-CT', 'RFG PRES-CT', 'RFG 240-TAMKO-SFFLEX']) ok(c + ': plain jobsite protection', pick(c).includes('LAB JSP') && !pick(c).includes('LAB JSP-SYS'));
ok('a GAF roof keeps it', pick('RFG 240-GAF-UHDZ').includes('LAB JSP-SYS'));
for (const jobMode of ['cash', 'insurance']) {
  const r = JT.resolveSelection('jt_sp_designer_shingle_full', { jobMode }), codes = r.lines.map((l) => l.code), shingle = w.NBDRoofSystems.shingleOf(r.lines);
  ok('the designer template, ' + jobMode + ': its line follows its shingle', codes.includes('LAB JSP-SYS') === /GAF/.test(shingle), [shingle, codes.filter((c) => /JSP/.test(c))]);
}
// Switching the maker in the builder, there and back.
w.EstimateV2UI.clearScope(); Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'best', roofBrand: 'gaf' });
JT.insertIntoV2([{ templateId: 'jt_fr_asphalt_best' }], { tier: 'best', jobMode: 'insurance', measurements: { rawSqft: 2050 } });
const has = (c) => st.scope.some((s) => s.code === c);
ok('GAF in the builder has the line', has('LAB JSP-SYS'));
w.EstimateV2UI.setRoofBrand('tamko'); ok('switched to TAMKO it is gone', !has('LAB JSP-SYS') && has('LAB JSP'), st.scope.map((s) => s.code));
w.EstimateV2UI.setRoofBrand('gaf'); ok('back on GAF it is back', has('LAB JSP-SYS') && !has('LAB JSP'));

// 3. one wall of siding
const wall = (s) => JT.resolveSelection('jt_ex_siding_replace_elevation', { jobMode: 'cash', measurements: { rawSqft: s } });
ok('one wall costs the same on any size of house', new Set(SIZES.map((s) => wall(s).totals.total)).size === 1, SIZES.map((s) => wall(s).totals.total));
ok('with one dumpster', bins(wall(2000).lines).length === 1);

console.log('scope-lines-fit-the-job: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
