/**
 * tests/repeated-lines-2026-12-28.test.js — a quote can hold the same line twice:
 * two repairs that each need detail work, or a garage beside the house. Opening
 * one in the Estimate Builder dropped the second line and its price, and typing a
 * quantity on one changed both. Every line saved is a line reopened, and each is
 * edited on its own.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/repeated-lines-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const w = world(true), JT = w.JobTemplates, U = w.EstimateV2UI, T = U._test, st = U.getState(), RS = w.NBDRoofSystems;
const save = (id, r) => { const d = JSON.parse(JSON.stringify(JT.buildEstimatePayload(r, { owner: 'Test', addr: '1 Sample St, Mason, OH 45040' }))); d.id = id; w._estimates = [d]; return d; };
const touch = () => { st._reopenedClean = false; return T.effectiveEstimate(); };
const codes = () => st.scope.map((x) => x.code);

const pairs = [
  ['pipe boot and loose gutters', ['jt_rr_pipe_boot_1', 'jt_gr_hanger_resecure']],
  ['chimney and step flashing', ['jt_lf_chimney_reflash', 'jt_lf_step_flashing_20lf']],
  ['valley, skylight and pipe boot', ['jt_lf_valley_reflash_w', 'jt_lf_skylight_reflash', 'jt_rr_pipe_boot_1']],
];
for (const [name, ids] of pairs) {
  const r = JT.resolveSelection(ids.map((templateId) => ({ templateId })), { jobMode: 'cash' });
  const doc = save('two', r);
  const n = doc.rows.length;
  ok(name + ': this quote does repeat a line', new Set(doc.rows.map((x) => x.code)).size < n);
  T.rehydrateFromSaved('two');
  for (const tier of [st.tier, 'good', 'better', 'best', 'economy', 'beyond', 'better']) T.enforceTierShingles(tier);
  ok(name + ': every line is still there', st.scope.length === n, [n, st.scope.length]);
  ok(name + ': the total holds after an edit', touch().total === doc.grandTotal, [doc.grandTotal, touch().total]);
  const back = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), st)));
  ok(name + ': each line is saved with its own quantity', back.rows.map((x) => x.code + x.quantity).join() === doc.rows.map((x) => x.code + x.quantity).join());
}

// Two lines of one code, edited one at a time.
const r = JT.resolveSelection([{ templateId: 'jt_rr_pipe_boot_1' }, { templateId: 'jt_gr_hanger_resecure' }], { jobMode: 'cash' });
const doc = save('one', r);
T.rehydrateFromSaved('one');
const keys = T.lineKeys(st.scope), second = keys.find((k) => /~2$/.test(k)), first = second.replace(/~2$/, '');
const qty = (k) => { const e = T.effectiveEstimate(); return e.lines[T.lineKeys(e.lines).indexOf(k)].quantity; };
const q1 = qty(first), q2 = qty(second);
ok('the two lines hold different hours', q1 !== q2, [q1, q2]);
st._reopenedClean = false;
T.applyQtyOverride(second, '3');
ok('a quantity typed on the second line stays on it', qty(second) === 3 && qty(first) === q1, [qty(first), qty(second)]);
const saved = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), st)));
ok('...and is saved on it', saved.rows.filter((x) => x.code === first).map((x) => x.quantity).join() === [q1, 3].join());
T.applyNote(second, 'Rear slope only');
const noted = JSON.parse(JSON.stringify(T.buildSavePayload(T.effectiveEstimate(), st))).rows.filter((x) => x.code === first).map((x) => x.note || '');
ok('a note typed on the second line stays on it when saved', noted.join('|') === '|Rear slope only', noted);
U.removeFromScope(second);
ok('taking off the second leaves the first', codes().filter((c) => c === first).length === 1 && qty(first) === q1);

// A garage beside the house: its lines share the house's codes and are named for it.
for (const tier of ['good', 'better', 'best']) {
  const g = JT.resolveSelection([{ templateId: 'jt_fr_asphalt_better' }, { templateId: 'jt_fr_garage' }],
    { jobMode: 'cash', tier, measurements: { rawSqft: 2200, pitch: 6, garageSqft: 400, ridgeLf: 40, eaveLf: 90, rakeLf: 60 } });
  const gd = save('g' + tier, g), garage = (l) => l.filter((x) => / \(garage\)$/.test(String(x.desc || x.name))).length;
  ok(tier + ' with a garage: the garage has its own lines', garage(gd.rows) > 0);
  T.rehydrateFromSaved('g' + tier);
  T.enforceTierShingles(st.tier);
  const e = touch();
  ok(tier + ' with a garage: they are all there after an edit', garage(e.lines) === garage(gd.rows), [garage(gd.rows), garage(e.lines)]);
  ok(tier + ' with a garage: same total', e.total === gd.grandTotal, [gd.grandTotal, e.total]);
}

// A swap that lands on a code already on the scope still leaves one line.
const two = [{ code: 'RFG 240-GAF-NS' }, { code: 'RFG 240-GAF-HDZ' }, { code: 'RFG STRT' }, { code: 'RFG STRT-GAF' }];
const one = RS.applyToScope(two, 'better', 'gaf');
ok('two shingles that swap to one are one line', one.filter((x) => RS.isShingleCode(x.code)).length === 1 && one.filter((x) => /STRT/.test(x.code)).length === 1, one);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
