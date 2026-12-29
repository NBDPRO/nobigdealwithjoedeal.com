/**
 * tests/one-line-per-job-2026-12-28.test.js — the line item list a rep picks from has
 * one line for each job (Joe, 2026-12-28): the install labor that is already in each
 * part's price is off it, a job with two lines has one, and tear-off and the dumpster
 * follow the roof. Lines folded away still open on the saved estimates and templates
 * that carry them, at the same price.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/one-line-per-job-2026-12-28.test.js
 */
'use strict';
const w = require('./lib/estimate-world')(true);
const cat = w.NBD_XACT_CATALOG, EL = w.EstimateLogic, JT = w.JobTemplates, UI = w.EstimateV2UI, T = UI._test, st = UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const codes = (l) => l.map((i) => i.code);
const INSTALL = ['LAB INST-SH', 'LAB INST-MT', 'LAB INST-MB', 'LAB INST-IWS', 'LAB INST-FL', 'LAB INST-RC', 'LAB INST-DE'];
const PAIRS = { 'CUP KICK': 'RFG KICK', 'CUP DRPE': 'RFG DRPE-AL', 'CUP IWS-E': 'RFG IWS', 'SPC CRK': 'RFG CHIM-SAD', 'LAB STR': 'RFG STRUCT', 'RFG ROTR': 'SFT DMG-R', 'SPC DRM': 'LAB DTL-HR' };
const SIZES = ['DSP 10YD', 'DSP 20YD', 'DSP 30YD', 'DSP 40YD'];
const folded = INSTALL.concat(Object.keys(PAIRS));
const offered = cat.items.filter((i) => !w.NBDRoofSystems || w.NBDRoofSystems.offered(i.code));

console.log('\n1. The list');
const builder = codes(cat.picks('', true)), other = codes(cat.search(''));
ok('the builder lists 19 fewer: 7 install labor, 7 doubles, 3 dumpster sizes, 2 tear-offs', builder.length === offered.length - 19, [offered.length, builder.length]);
ok('…and exactly those', offered.map((i) => i.code).filter((c) => builder.indexOf(c) === -1).sort().join() === folded.concat('LAB TO2', 'LAB TO3', 'DSP 20YD', 'DSP 30YD', 'DSP 40YD').sort().join());
ok('a supplement has no roof to go by: every tear-off and dumpster size is still found there', SIZES.concat('LAB TO1', 'LAB TO2', 'LAB TO3').every((c) => other.indexOf(c) !== -1) && other.length === offered.length - 14, other.length);
ok('no template or preset line has lost its place: every folded line still opens by its code', folded.every((c) => cat.find(c) && cat.byCode[c].name));
ok('words for a folded line find the one that is picked instead', Object.keys(PAIRS).every((c) => codes(cat.search(cat.byCode[c].name)).join() === PAIRS[c]), Object.keys(PAIRS).map((c) => codes(cat.search(cat.byCode[c].name))));
ok('…in the builder, a size too', codes(cat.picks('dumpster 30-yard', true)).join() === 'DSP 10YD' && codes(cat.picks('tear off 2 layer', true)).join() === 'LAB TO1');
ok('install labor has nothing instead of it', INSTALL.every((c) => !codes(cat.search(c)).length));
ok('no line that is picked is itself folded', Object.keys(PAIRS).every((c) => builder.indexOf(PAIRS[c]) !== -1));

console.log('\n2. One dumpster, sized by the roof');
const roof = (sq) => ({ rawSqft: sq * 100, waste: 1, pitch: 6, eaveLf: 120, rakeLf: 60, ridgeLf: 40, tearOffLayers: 1 });
ok('10, 20, 30 and 40 yard', [10, 15, 16, 25, 26, 40, 41].map((s) => EL.dumpsterCode(roof(s)).slice(4, 6)).join() === '10,10,20,20,30,30,40');
ok('nothing measured: the smallest', EL.dumpsterCode({}) === 'DSP 10YD' && EL.dumpsterCode() === 'DSP 10YD');
const start = (m) => { UI.clearScope(); Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'better' }); Object.assign(st.measurements, m); st._reopenedClean = false; };
const total = () => T.effectiveEstimate().total, bins = () => (total(), st.scope.filter((s) => SIZES.indexOf(s.code) !== -1).map((s) => s.code).join());
start(roof(20)); UI.addToScope('DSP 10YD');
ok('picked once, it is the 20 yard on a 20 square roof, and it is charged', bins() === 'DSP 20YD' && T.effectiveEstimate().lines[0].quantity === 1, bins());
UI.updateMeasurement('rawSqft', 3300);
ok('a bigger roof changes its size', bins() === 'DSP 30YD', bins());
UI.addToScope('DSP 10YD'); UI.addToScope('DSP 40YD');
ok('picked again, there is still one', bins() === 'DSP 30YD', bins());
for (const key of ['standard-reroof', 'storm-claim', 'full-redeck', 'hail-damage-insurance', 'tamko-storm-hailguard']) {
  start(roof(30)); UI.loadPreset(key); Object.assign(st, { mode: 'line-item', jobMode: 'insurance' });
  const one = bins(), a = total(), four = st.scope.filter((s) => SIZES.indexOf(s.code) === -1).concat(SIZES.map((code) => ({ code, overrides: {} })));
  const set = four.map((s) => cat.find(s.code));
  ok(key + ': one dumpster line, at the price of the four it was', one === 'DSP 30YD' && EL.resolveEstimate(set.filter((i) => SIZES.indexOf(i.code) !== -1), st.measurements, { tier: 'better', mode: 'insurance' }).lines.filter((l) => l.quantity > 0).map((l) => l.code).join() === one && a > 0, [one, a]);
}
start(roof(20)); st.scope.push({ code: 'DSP 30YD', overrides: { qty: 2 } }); UI.updateMeasurement('rawSqft', 4500);
ok('a typed count is the rep’s own: size and count stay', bins() === 'DSP 30YD' && T.effectiveEstimate().lines[0].quantity === 2);
start(roof(30)); JT.insertIntoV2([{ templateId: 'jt_fr_storm_claim' }], { tier: 'better', jobMode: 'insurance', measurements: roof(30) });
ok('a roof template puts in one', bins() === 'DSP 30YD', bins());
JT.insertIntoV2([{ templateId: 'jt_ex_siding_replace_elevation' }], { tier: 'better', jobMode: 'insurance' });
ok('…and a siding template after it does not add a second', bins() === 'DSP 30YD', bins());

console.log('\n3. One line for one job');
start(roof(20)); UI.addToScope('CUP KICK'); UI.addToScope('RFG KICK');
ok('a kickout from a template and a kickout from the list are one', st.scope.map((s) => s.code).join() === 'CUP KICK');
start(roof(20)); UI.addToScope('RFG IWS'); UI.addToScope('RFG DRPE-AL'); const eaves = total();
JT.insertIntoV2([{ templateId: 'jt_se_wind_section_repair' }], { tier: 'better', jobMode: 'insurance' });
ok('the wind repair does not bill the eaves’ ice and water and drip edge again', !st.scope.some((s) => /^CUP (IWS-E|DRPE)$/.test(s.code)) && total() > eaves, st.scope.map((s) => s.code));
start(roof(20)); UI.addToScope('LAB TO1'); UI.updateMeasurement('tearOffLayers', 2); total(); UI.addToScope('LAB TO1'); UI.addToScope('LAB TO3');
ok('one tear-off line, by the layers typed', st.scope.map((s) => s.code).join() === 'LAB TO2');
ok('two lines of one template that do different work both stay', (() => { start(roof(20)); JT.insertIntoV2([{ templateId: 'jt_sf_rot_cutout_fascia_splice' }], { tier: 'better', jobMode: 'cash' }); return ['SFT DMG-R', 'LAB CARP'].every((c) => st.scope.some((s) => s.code === c)); })());

console.log('\n4. Saved quotes keep their lines and totals');
const save = (id) => { const d = JSON.parse(JSON.stringify(Object.assign({ id }, T.buildSavePayload(T.effectiveEstimate(), st)))); w._estimates = [d]; return d; };
const old = ['RFG 240-GAF-HDZ', 'RFG IWS', ...folded, 'LAB TO2', ...SIZES];
start(Object.assign(roof(20), { tearOffLayers: 1 })); st._reopenedClean = false;
st.scope = old.map((code) => ({ code, overrides: /^(LAB STR|RFG ROTR|SPC DRM)$/.test(code) ? { qty: 3 } : {}, savedItem: null, savedCost: { materialCost: cat.byCode[code].materialCost, laborCost: cat.byCode[code].laborCost } }));
const doc = save('old1'); T.rehydrateFromSaved('old1');
ok('every folded line comes back', old.every((c) => st.scope.some((s) => s.code === c)), st.scope.map((s) => s.code));
ok('…at the same total', total() === doc.grandTotal, [total(), doc.grandTotal]);
st._reopenedClean = false; const again = T.buildSavePayload(T.effectiveEstimate(), st);
ok('…and after an edit and another save', again.grandTotal === doc.grandTotal && old.every((c) => again.rows.some((r) => r.code === c)), [again.grandTotal, doc.grandTotal]);
const kept = () => SIZES.map((c) => T.effectiveEstimate().lines.filter((l) => l.code === c).map((l) => [l.quantity, l.lineTotal]).join()).join('|'), before = kept();
UI.updateMeasurement('pipes', 4);
ok('a count that leaves the roof the same size leaves its dumpsters alone', SIZES.every((c) => st.scope.some((s) => s.code === c)) && kept() === before, [before, kept()]);
start(roof(20)); UI.addToScope('RFG SYN'); UI.addToScope('DSP 10YD'); total(); save('new1'); T.rehydrateFromSaved('new1');
UI.updateMeasurement('rawSqft', 3000);
ok('one saved today, reopened and measured bigger, still has its dumpster', bins() === 'DSP 30YD' && T.effectiveEstimate().lines.find((l) => l.code === 'DSP 30YD').quantity === 1, bins());

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
