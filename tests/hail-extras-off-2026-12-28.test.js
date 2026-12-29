/**
 * tests/hail-extras-off-2026-12-28.test.js — hurricane clips and the chimney cricket
 * start off on a new hail quote (Joe, 2026-12-28). They were on every one, needed or
 * not. The rep ticks them when the work will be done. Saved quotes keep theirs.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/hail-extras-off-2026-12-28.test.js
 */
'use strict';
const w = require('./lib/estimate-world')(true);
const JT = w.JobTemplates, UI = w.EstimateV2UI, T = UI._test, st = UI.getState();
let passed = 0, failed = 0;
function ok(name, cond, got) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (got === undefined ? '' : ' — ' + JSON.stringify(got).slice(0, 500))); } }
const EXTRAS = ['RFG CHIM-SAD', 'CUP HC'], HAIL = ['jt_fr_hail_impact', 'jt_fr_tamko_hailguard'];
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, eaveLf: 100, rakeLf: 80, ridgeLf: 50, pipes: 3, chimneys: 1, stories: 1, tearOffLayers: 1 };
const has = (lines) => EXTRAS.filter((c) => lines.some((l) => l.code === c && !(l.quantity === 0))).join();

console.log('\n1. Job templates');
for (const id of HAIL) {
  const t = JT.get(id), at = t.items.map((i, n) => (EXTRAS.indexOf(i.code) !== -1 ? n : -1)).filter((n) => n >= 0);
  const run = (on) => JT.resolveSelection([{ templateId: id, itemChoices: on ? Object.assign({}, t.items.map(() => ({ include: true }))) : undefined }], { tier: 'best', jobMode: 'insurance', measurements: M });
  const off = run(false), on = run(true);
  ok(id + ': both are there to tick, and both start off', at.length === 2 && at.every((n) => t.items[n].optional === true && !JT.startsIncluded(t, t.items[n])), at);
  ok(id + ' insurance: not on the quote until ticked, then both charged', !has(off.lines) && has(on.lines) === EXTRAS.join() && on.totals.total > off.totals.total, [off.totals.total, on.totals.total]);
  ok(id + ': every other line stays as it was', t.items.filter((i) => i.optional).length === 2);
  ok(id + ': the customer description promises neither', !/clip|cricket|saddle|code upgrade/i.test(t.description), t.description);
}
ok('the chimney cricket job still has its cricket', has(JT.resolveSelection('jt_lf_chimney_cricket', { jobMode: 'cash' }).lines) === 'RFG CHIM-SAD');

console.log('\n2. Builder presets');
const nodes = {}; w.document.getElementById = (id) => nodes[id] || (nodes[id] = w.document.createElement('div'));
const load = (p, mode) => { Object.assign(st, { mode: 'line-item', jobMode: mode, tier: 'best' }); Object.assign(st.measurements, M); UI.loadPreset(p); st._reopenedClean = false; return T.effectiveEstimate(); };
const box = () => T.presetExtrasHtml();
for (const p of ['hail-damage-insurance', 'tamko-storm-hailguard']) {
  const a = load(p, 'insurance');
  ok(p + ': neither is on the scope, and both are offered', !has(a.lines) && EXTRAS.every((c) => box().includes('data-code="' + c + '"')), box());
  UI.addToScope('RFG CHIM-SAD');
  ok(p + ': one tap adds the cricket, and only the clips are left to offer', has(T.effectiveEstimate().lines) === 'RFG CHIM-SAD' && !box().includes('RFG CHIM-SAD') && box().includes('CUP HC') && T.effectiveEstimate().total > a.total);
  UI.addToScope('CUP HC');
  ok(p + ': with both on, nothing is offered', box() === '');
}
load('storm-claim', 'insurance'); ok('no other preset offers them', box() === '');
load('hail-damage-insurance', 'insurance'); UI.clearScope(); ok('a cleared scope offers nothing', box() === '');

console.log('\n3. Saved quotes');
load('hail-damage-insurance', 'insurance'); EXTRAS.forEach((c) => UI.addToScope(c));
const doc = JSON.parse(JSON.stringify(Object.assign({ id: 'h1' }, T.buildSavePayload(T.effectiveEstimate(), st))));
load('hail-damage-insurance', 'insurance'); w._estimates = [doc]; T.rehydrateFromSaved('h1');
ok('one saved with both opens with both, at its total', has(T.effectiveEstimate().lines) === EXTRAS.join() && T.effectiveEstimate().total === doc.grandTotal && box() === '');
st._reopenedClean = false;
ok('…and keeps them through an edit', has(T.effectiveEstimate().lines) === EXTRAS.join() && T.effectiveEstimate().total === doc.grandTotal);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
