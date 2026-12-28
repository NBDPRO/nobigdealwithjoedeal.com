/**
 * tests/hand-picked-line-counts-2026-12-28.test.js — a line picked by hand from
 * the catalog starts from the measurement it is bought by, or at 0 until a
 * quantity is typed (counting rules, version 3). Ceiling paint used to start at
 * the whole roof's square feet and splash blocks at one per foot of gutter. An
 * estimate saved under the older rules keeps the counts it was quoted with.
 *
 * Zero deps. Run: node tests/hand-picked-line-counts-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const w = world(true), EL = w.EstimateLogic, cat = w.NBD_XACT_CATALOG, T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, eaveLf: 120, rakeLf: 60, ridgeLf: 40, valleyLf: 30, chimneys: 2, skylights: 3, pipes: 3 };
const count = (code, over) => EL.resolveLineItem(cat.find(code), Object.assign({}, M, over), {}).quantity;

for (const c of ['INT DW-L', 'INT PNT-C1', 'INT PNT-C2', 'INT TEX', 'GTR EC', 'GTR MITR', 'GTR SPLASH', 'GTR UND-DR', 'RFG BRD', 'RFG FBLK', 'RFG TMETAL', 'SFT TG', 'LND FNC-P', 'LND DRV-P', 'LND GDN-P']) ok(c + ' waits for a typed quantity', count(c) === 0, count(c));
ok('hangers still follow the gutter', count('GTR HNG-H') === 120 && count('GTR HNG-H', { guttersLf: 151 }) === 151, count('GTR HNG-H'));
ok('valley labor by the valleys', count('LAB VLY-D') === 30 && count('LAB VLY-D', { valleyLf: 0 }) === 0);
ok('chimney and skylight labor by the count', count('LAB CHM-D') === 2 && count('LAB SKY-D') === 3);
ok('ice and water labor on the squares it lays', count('LAB INST-IWS') === count('RFG IWS'));
ok('one drywall patch is one', ['INT DW-S', 'INT DW-M', 'INT PNT-T'].every((c) => count(c) === 1));

// Older rules, whole catalog: what a saved estimate reopens with.
const OLD = { 'INT DW-L': 2300, 'INT PNT-C1': 2300, 'INT TEX': 2300, 'GTR EC': 120, 'GTR MITR': 120, 'GTR SPLASH': 120, 'GTR HNG-H': 120, 'LAB VLY-D': 120, 'LAB CHM-D': 1, 'LAB SKY-D': 1, 'LAB INST-IWS': 2.3, 'RFG BRD': 345, 'RFG TMETAL': 120, 'SFT TG': 120, 'LND FNC-P': 1 };
for (const rules of [1, 2]) ok('rules ' + rules + ' keep the old counts', Object.keys(OLD).every((c) => Math.abs(count(c, { qtyRules: rules }) - OLD[c]) < 1e-6), Object.keys(OLD).filter((c) => Math.abs(count(c, { qtyRules: rules }) - OLD[c]) >= 1e-6));

// Save, reopen, touch: under each version of the rules.
const total = () => T.effectiveEstimate().total;
for (const rules of [undefined, 3, 2, 1]) {
  w.EstimateV2UI.clearScope();
  ['RFG 240-GAF-HDZ', 'GTR SPLASH', 'INT PNT-C1', 'LAB VLY-D'].forEach((code) => st.scope.push({ code, overrides: {} }));
  Object.assign(st, { mode: 'line-item', jobMode: 'cash', tier: 'better' }); Object.assign(st.measurements, M, rules ? { qtyRules: rules } : {}); st._reopenedClean = false;
  const doc = JSON.parse(JSON.stringify(Object.assign({ id: 'e' + rules }, T.buildSavePayload(T.effectiveEstimate(), st)))), was = total();
  ok('saved with its rules: ' + (rules || 'today'), doc.qtyRules === (rules || w.EstimateLogic.QTY_RULES), doc.qtyRules);
  w._estimates = [doc]; T.rehydrateFromSaved(doc.id); st._reopenedClean = false;
  ok('reopened and touched, the total stands: ' + (rules || 'today'), total() === was && was === doc.grandTotal, [total(), was]);
}
// No whole-job template leans on a count this changed.
const plain = w.JobTemplates.list().map((t) => w.JobTemplates.get(t.id)).flatMap((t) => t.items.filter((i) => i.code && i.qty == null && !i.optional).map((i) => [t.id, i.code]));
const moved = plain.filter(([, c]) => cat.find(c) && Math.abs(count(c, { qtyRules: 3 }) - count(c, { qtyRules: 2 })) > 1e-9);
ok('no template line changes its count', moved.length === 0, moved);

console.log('hand-picked-line-counts: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
