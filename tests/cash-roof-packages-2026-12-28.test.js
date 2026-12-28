/**
 * tests/cash-roof-packages-2026-12-28.test.js — a new cash shingle roof goes out as a
 * package, never by line (Joe, 2026-12-28). Insurance, repairs, roofs with no package
 * and estimates already saved by line keep pricing by line.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/cash-roof-packages-2026-12-28.test.js
 */
'use strict';
const w = require('./lib/estimate-world')(true);
const JT = w.JobTemplates, UI = w.EstimateV2UI, T = UI._test, st = UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const nodes = {}; w.document.getElementById = (id) => nodes[id] || (nodes[id] = w.document.createElement('div'));
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, eaveLf: 100, rakeLf: 80, ridgeLf: 50, pipes: 3, chimneys: 0, stories: 1, tearOffLayers: 1 };
const fresh = (job) => { UI.clearScope(); Object.assign(st, { mode: 'line-item', modeForced: false, cashByLine: false, workKind: null, passThru: [], jobType: null }); Object.assign(st.measurements, M); UI.setJobMode(job); };
const est = () => T.effectiveEstimate();
const save = (id) => { const d = JSON.parse(JSON.stringify(Object.assign({ id }, T.buildSavePayload(est(), st)))); w._estimates = [d]; return d; };

console.log('\n1. A new cash roof is a package');
for (const p of ['standard-reroof', 'full-redeck', 'hail-damage-insurance', 'tamko-storm-hailguard']) {
  fresh('cash'); UI.loadPreset(p); const e = est();
  ok(p + ' in cash prices per square', e.priceMode === 'per-sq' && e.total === e.perSqTiers[e.tier].total && st.mode === 'per-sq', [e.priceMode, st.mode]);
}
ok('the Line-Item button is off, and the hint says why', nodes.v2modeLine.disabled === true && /quoted as packages/.test(nodes.v2modeHint.textContent), nodes.v2modeHint.textContent);
UI.setMode('line-item'); ok('asked for by line, it stays a package', est().priceMode === 'per-sq');
fresh('insurance'); UI.loadPreset('standard-reroof'); const ins = est();
ok('insurance prices by line, and the button is on', ins.priceMode === 'line-item' && nodes.v2modeLine.disabled === false);
UI.setJobMode('cash'); ok('turned to cash, the same scope is a package', est().priceMode === 'per-sq');
UI.setJobMode('insurance'); ok('…and back to insurance, by line at the same total', est().priceMode === 'line-item' && est().total === ins.total, [est().total, ins.total]);
fresh('cash'); JT.insertIntoV2([{ templateId: 'jt_fr_asphalt_better' }], { tier: 'better', jobMode: 'cash', measurements: M });
ok('a roof template put in the builder: a package', est().priceMode === 'per-sq');
fresh('cash'); UI.addToScope('RFG 240-GAF-HDZ'); ok('one shingle line picked for the whole roof: a package', est().priceMode === 'per-sq');
fresh('cash'); UI.loadPreset('standard-reroof'); T.setTierChoice('best');
ok('a tier change still brings that tier’s own shingle for the material order', st.scope.some((s) => /UHDZ/.test(s.code)) && !st.scope.some((s) => /HDZ$/.test(s.code) && !/UHDZ/.test(s.code)), st.scope.map((s) => s.code));

fresh('cash'); st.measurements.valleyLf = 40; UI.loadPreset('standard-reroof'); const metal = est().total; T.setRoofDetail('valley', 'california');
ok('a valley style with no metal takes the metal off the scope; the package price never held it', !st.scope.some((s) => /^RFG VLY-(W|OPN)$/.test(s.code)) && est().total === metal, [metal, est().total]);
T.setRoofDetail('valley', ''); st.measurements.valleyLf = 0;

console.log('\n2. What still prices by line in cash');
for (const p of ['small-repair', 'shingle-patch']) { fresh('cash'); UI.loadPreset(p); ok(p, est().priceMode === 'line-item' && nodes.v2modeLine.disabled === false); }
for (const id of ['jt_rr_patch_1sq', 'jt_se_wind_section_repair', 'jt_sp_standing_seam_full', 'jt_sp_designer_shingle_full', 'jt_sp_tpo_flat_full', 'jt_ex_siding_whole_house']) {
  fresh('cash'); JT.insertIntoV2([{ templateId: id }], { tier: 'better', jobMode: 'cash' }); ok(id, est().priceMode === 'line-item', est().priceMode);
}
fresh('cash'); st.scope.push({ code: 'RFG 240-GAF-HDZ', overrides: { qty: 2 } }); UI.updateMeasurement('pipes', 2);
ok('a typed two squares, kind of work not said', est().priceMode === 'line-item');
fresh('cash'); UI.loadPreset('standard-reroof'); UI.loadPreset('small-repair');
ok('a roof preset, then a repair preset: back to by line', est().priceMode === 'line-item' && st.mode === 'line-item');
w.NBDTenantRules = Object.assign({}, w.NBDTenantRules, { isPlatformTenant: () => false });
fresh('cash'); UI.loadPreset('standard-reroof'); ok('another company picks its own way', est().priceMode === 'line-item');
delete w.NBDTenantRules.isPlatformTenant;

console.log('\n3. Saved quotes');
fresh('cash'); UI.loadPreset('standard-reroof'); Object.assign(st, { mode: 'line-item', modeForced: false, cashByLine: true });
const old = save('byline'); ok('(one saved by line before this)', old.priceMode === 'line-item' && old.mode === 'cash', [old.priceMode, old.mode]);
fresh('insurance'); T.rehydrateFromSaved('byline'); UI.setMode('line-item');
ok('it opens by line at its total', est().priceMode === 'line-item' && est().total === old.grandTotal, [est().total, old.grandTotal]);
UI.updateMeasurement('pipes', 3); ok('…and stays by line through an edit', est().priceMode === 'line-item' && est().total === old.grandTotal, est().total);
fresh('cash'); UI.loadPreset('standard-reroof'); const pack = save('pack'); fresh('insurance'); T.rehydrateFromSaved('pack'); UI.updateMeasurement('pipes', 3);
ok('one saved as a package stays one', pack.priceMode === 'per-sq' && est().total === pack.grandTotal);

console.log('\n4. Work the package does not cover');
fresh('cash'); UI.loadPreset('standard-reroof'); const roof = est().total; UI.addToScope('FSC AL-06');
const note = T.outsidePackageHtml(est());
ok('fascia wrap is called out, with one tap to charge it', est().total === roof && /Not in this package price: Fascia Wrap/.test(note) && /data-action="charge-outside" data-code="FSC AL-06"/.test(note), note);
ok('charged: a flat-price line, off the scope and off the note', T.chargeOutside('FSC AL-06') && !st.scope.some((s) => s.code === 'FSC AL-06') && est().total > roof && !/Fascia/.test(T.outsidePackageHtml(est())) && /Fascia Wrap Aluminum 6" \(\d/.test(st.passThru[0].desc), st.passThru);
ok('its own cost goes with it', st.passThru[0].cost > 0 && st.passThru[0].cost < st.passThru[0].amount, st.passThru[0]);
UI.addToScope('GTR 5K-AL'); UI.addToScope('RFG CHIM-STD'); UI.updateMeasurement('chimneys', 1); st.measurements.hasChimneyFlash = false;
ok('gutters and chimney flashing have their own box, so no tap for them', /Not in this package price/.test(T.outsidePackageHtml(est())) && !/charge-outside/.test(T.outsidePackageHtml(est())), T.outsidePackageHtml(est()));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
