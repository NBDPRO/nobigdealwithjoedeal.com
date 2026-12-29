/**
 * tests/one-line-per-part-2026-12-28.test.js — NBD's line item list starts short (Joe,
 * 2026-12-28, cleanup steps 5 and 6): one line for each roof part, the package's own, and
 * none of the lines no template or preset uses. A search still finds every line, picking
 * another line for a part swaps it, and no price moves.
 *
 * No figure here is a real rate. Zero deps.
 * Run: node tests/one-line-per-part-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
const w = world(true);
const cat = w.NBD_XACT_CATALOG, RS = w.NBDRoofSystems, UI = w.EstimateV2UI, T = UI._test, st = UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const codes = (l) => l.map((i) => i.code), TIERS = ['economy', 'good', 'better', 'best', 'beyond'], SLOTS = ['shingle', 'underlayment', 'iceWater', 'starter', 'ridge', 'nails'];
const full = codes(cat.picks('', true));

console.log('\n1. The list');
for (const brand of ['gaf', 'tamko', null]) for (const tier of TIERS) {
  const l = codes(cat.picks('', true, { tier, brand }));
  ok(tier + ', ' + (brand || 'another maker') + ': six roof parts, first, each the package’s own', SLOTS.every((s, i) => RS.slotOf(l[i]) === s && l[i] === RS.codeFor(s, tier, brand || (s === 'shingle' ? 'gaf' : null))) && !l.slice(6).some((c) => RS.slotOf(c)), l.slice(0, 7));
  if (tier === 'better' && brand === 'gaf') ok('about half the list: ' + l.length + ' of ' + full.length, l.length < full.length / 2 && new Set(l).size === l.length);
}
const used = new Set(); (w.NBD_JOB_TEMPLATES || []).forEach((t) => (t.items || []).forEach((i) => i && i.code && used.add(i.code)));
const src = require('fs').readFileSync(require('path').join(__dirname, '../docs/pro/js/estimate-v2-ui.js'), 'utf8'), presets = src.slice(src.indexOf('const PRESETS = {'), src.indexOf('const preset = PRESETS['));
const preset = (presets.match(/'(RFG|GTR|FSC|SFT|LAB|DSP|PRM|INT|LND|EMR|EQP|CUP|SPC|WAR|MAT)[^']*'/g) || []).map((c) => c.slice(1, -1)); preset.forEach((c) => used.add(c));
ok('gate: the presets were read', preset.length > 60, preset.length);
ok('nothing a template or a preset uses is left off', !cat.SEARCH_ONLY.some((c) => used.has(c)), cat.SEARCH_ONLY.filter((c) => used.has(c)));
ok('the vents and the Kentucky permit the builder puts in itself are on it', ['RFG VNT-FLOW', 'RFG VNT-ROTO', 'PRM RES-KY'].every((c) => cat.SEARCH_ONLY.indexOf(c) === -1));
ok('every line left off is a real one, once', cat.SEARCH_ONLY.every((c) => cat.byCode[c]) && new Set(cat.SEARCH_ONLY).size === cat.SEARCH_ONLY.length);
const P = { tier: 'better', brand: 'gaf' }, short = codes(cat.picks('', true, P)), gone = full.filter((c) => short.indexOf(c) === -1);
ok('a search by name finds every line left off', gone.every((c) => codes(cat.picks(cat.byCode[c].name, true, P)).indexOf(c) !== -1), gone.filter((c) => codes(cat.picks(cat.byCode[c].name, true, P)).indexOf(c) === -1));
ok('…and by code', gone.every((c) => codes(cat.picks(c, true, P)).indexOf(c) !== -1));
{
  const o = world(false).NBD_XACT_CATALOG;
  ok('another company on the CRM keeps the whole list', codes(o.picks('', true, P)).length === codes(o.picks('', true)).length);
}

console.log('\n2. One line for one part');
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, stories: 1, eaveLf: 120, rakeLf: 60, ridgeLf: 40, valleyLf: 0, pipes: 0, tearOffLayers: 1 };
const start = (o) => { UI.clearScope(); st.roofBrand = null; Object.assign(st, { mode: 'line-item', jobMode: 'insurance', tier: 'better' }, o); Object.assign(st.measurements, M); };
const add = (...c) => c.forEach((x) => UI.addToScope(x)), on = () => st.scope.map((s) => s.code).join();
const total = () => T.effectiveEstimate().total;
start(); add('RFG IWS-GAF-WW', 'RFG IWS-TAMKO', 'RFG IWS');
ok('two brands of ice and water cannot both be on it: the last one picked is', on() === 'RFG IWS', on());
start(); add('RFG SYN-GAF-TP'); st.scope[0].overrides = { qty: 12 }; add('RFG SYN-P');
ok('a typed quantity stays through a swap', on() === 'RFG SYN-P' && T.effectiveEstimate().lines[0].quantity === 12);
start(); add('RFG IWS'); st.scope[0].overrides = { qty: 4 }; add('RFG IWS-TAMKO-FC');
ok('…but not from the eaves to the whole deck', on() === 'RFG IWS-TAMKO-FC' && T.effectiveEstimate().lines[0].quantity === 23, T.effectiveEstimate().lines[0].quantity);
start(); add('RFG 240-GAF-HDZ', 'RFG SYN-GAF-TP', 'RFG IWS-GAF-WW', 'RFG RIDG-GAF', 'GTR 5K-AL', 'RFG 240-TAMKO-TITAN');
ok('picking a TAMKO shingle brings TAMKO’s parts, and leaves the rest', on() === 'RFG 240-TAMKO-TITAN,RFG SYN-TAMKO,RFG IWS-TAMKO,RFG RIDG-TAMKO,GTR 5K-AL', on());
start(); add('RFG SYN-GAF-TP', 'RFG 240-IKO');
ok('another maker’s shingle gets unbranded parts', on() === 'RFG SYN,RFG 240-IKO', on());
start(); add('RFG SYN'); const one = total(); add('RFG SYN');
ok('the same line twice is still one', on() === 'RFG SYN' && total() === one);
start({ tier: 'beyond' }); add('RFG 240-TAMKO-HAIL'); add('RFG 240-GAF-HDZ');
ok('Beyond stays TAMKO HailGuard', on() === 'RFG 240-TAMKO-HAIL', on());
{
  const o = world(false), U = o.EstimateV2UI, s = U.getState();
  U.clearScope(); Object.assign(s, { mode: 'line-item', jobMode: 'insurance', tier: 'better' }); U.addToScope('RFG IWS'); U.addToScope('RFG IWS-TAMKO');
  ok('another company’s picks are left as they were', s.scope.length === 2);
}

console.log('\n3. Prices and saved quotes');
for (const c of ['RFG 240-GAF-HDZ', 'RFG SYN-GAF-TP', 'RFG IWS-GAF-WW', 'RFG STRT-GAF', 'RFG RIDG-GAF', 'RFG NAIL-C', 'RFG METAL-SSAL', 'EQP GEN']) {
  start(); add(c); const l = T.effectiveEstimate().lines[0], it = cat.byCode[c];
  ok(c + ' costs what it did', !l || l.unitCost === (Number(it.materialCost) || 0) + (Number(it.laborCost) || 0), l && l.unitCost);
}
start(); st.scope = ['RFG 240-GAF-HDZ', 'RFG IWS', 'RFG IWS-GAF-WW', 'RFG SYN', 'RFG SYN-P', 'RFG PLY12', 'LND POOL'].map((code) => ({ code, overrides: {} })); st._reopenedClean = false;
const doc = JSON.parse(JSON.stringify(Object.assign({ id: 'p1' }, T.buildSavePayload(T.effectiveEstimate(), st))));
w._estimates = [doc]; T.rehydrateFromSaved('p1');
ok('a saved quote with doubled parts and hidden lines opens with all of them, at its total', st.scope.length === 7 && total() === doc.grandTotal, [on(), total(), doc.grandTotal]);
UI.updateMeasurement('rakeLf', 80);   // nothing on this quote is counted off the rakes
ok('…and an edit elsewhere leaves them alone', st.scope.length === 7 && total() === doc.grandTotal, [total(), doc.grandTotal]);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
