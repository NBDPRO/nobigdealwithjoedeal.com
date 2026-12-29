/**
 * tests/woven-only-when-picked-2026-12-28.test.js
 *
 * A quote says "woven" only when woven is the picked valley style (Joe,
 * 2026-12-28: "Draft the woven fix"). The closed valley line of the Economy and
 * Standard packages (RFG VLY-CLS) was named "Closed Valley (Woven)", so a
 * Standard quote promised a weave nobody picked.
 *
 *   1. no template, preset or package names a woven valley by itself
 *   2. picked as woven, the quote says so once, in the roof details
 *   3. the line's code, unit, cost and price are what they were
 *   4. a saved quote keeps the words it was saved with until it is edited, and the rep is still told
 *   5. the roof map's scope sheet names no style
 *
 * Every roof is made up. Run: node tests/woven-only-when-picked-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 500) : ''));
}
const J = (v) => JSON.stringify(v), read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const M = { rawSqft: 2400, eaveLf: 120, rakeLf: 80, ridgeLf: 40, valleyLf: 42, pipes: 3, stories: 1, pitch: 8, waste: 1.17 };
const TIERS = ['economy', 'good', 'better', 'best', 'beyond'], CLS = 'RFG VLY-CLS', OLD = 'Closed Valley (Woven)', WOVEN = /\bwoven\b|\bweav/i;

function builder(o) {
  const w = world(!(o && o.other)), get = w.document.getElementById;
  const shown = { v2roofDetails: w.document.createElement(), v2rdNote: w.document.createElement() };
  w.document.getElementById = (id) => get(id) || shown[id] || (/^v2(job|tier|valleyMetalLf)/.test(id) ? w.document.createElement() : null);
  const T = w.EstimateV2UI._test, st = T.getState();
  // cashByLine: a cash roof priced by line, so its lines print (a new one of NBD's is a package: _syncCashRoof).
  Object.assign(st, { jobMode: 'cash', mode: 'line-item', cashByLine: true, tier: 'good' }, o && o.state);
  const measure = () => Object.assign(st.measurements, M);
  const est = () => T.effectiveEstimate();
  const meta = () => ({ customer: { name: 'Pat Sample', address: '123 Main St' }, claim: {}, measurements: st.measurements, estimate: { number: 'S-1', date: '2026-12-28' }, roofDetails: st.roofDetails });
  const papers = () => ['retail-quote', 'insurance-scope', 'claim-version'].map((f) => J(w.EstimateFinalization.formatEstimate(est(), f, meta())) + J(T.buildEstimatePayload(f, est(), meta()))).join('\n');
  measure();
  return { w, T, st, est, papers, measure, line: () => est().lines.find((l) => l.code === CLS), note: () => { T.paintRoofDetails(); return String(shown.v2rdNote.textContent); } };
}

console.log('\n1. By itself, never');
{
  const w = world(true), roofs = (w.NBD_JOB_TEMPLATES || w.JobTemplates.list()).filter((t) => t.jobType === 'replacement' && t.category !== 'gutter_install');
  ok('gate: the roof templates are here', roofs.length > 12, roofs.length);
  const said = [], carries = [];
  roofs.forEach((t) => TIERS.forEach((tier) => {
    const p = w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection([{ templateId: t.id }], { tier, jobMode: 'cash', measurements: M }), {});
    if (J(p).indexOf(CLS) !== -1) carries.push(t.id + ' ' + tier);
    (p.rows || []).forEach((r) => { if (WOVEN.test([r.desc, r.name, r.description].join(' ')) && /valley/i.test([r.desc, r.name].join(' '))) said.push(t.id + ' ' + tier + ': ' + (r.desc || r.name)); });
  }));
  ok('gate: some of them carry the closed valley line', carries.length > 0);
  ok('no roof template prints a woven valley, at any package', said.length === 0, said);
}
TIERS.forEach((tier) => {
  const b = builder({ state: { tier } }); b.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); b.measure();
  ok(tier + ': the quote, the itemized copy and the claim version never say it', !WOVEN.test(b.papers()));
});
{
  const b = builder({ other: true }); b.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); b.measure();
  ok('another company\'s quote the same', !!b.line() && !WOVEN.test(b.papers()));
}

console.log('\n2. Picked');
{
  const b = builder(); b.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); b.measure();
  const total = b.est().total;
  b.st.roofDetails = { valley: 'woven', boot: 'Black', drip: 'White' };
  ok('woven: the quote says it in the roof details', /Woven\. Shingles from both sides/.test(b.papers()));
  ['closed', 'california', 'open', 'none', ''].forEach((v) => {
    b.st.roofDetails = { valley: v, boot: 'Black', drip: 'White' };
    ok((v || 'nothing') + ' picked: never', !WOVEN.test(b.papers()));
    if (v === 'closed' || v === 'california') ok(v + ' picked: the line agrees with it, so no reminder', b.note() === '', b.note());
  });
  ok('and the total never moved', b.est().total === total);
}

console.log('\n3. The same line underneath');
{
  const b = builder(), it = b.w.NBD_XACT_CATALOG.find(CLS);
  b.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); b.measure();
  const l = b.line();
  ok('code, unit and cost did not move', it.unit === 'LF' && l.materialCostPerUnit === 0 && l.laborCostPerUnit === 3.25, [l.materialCostPerUnit, l.laborCostPerUnit]);
  ok('and it charges the 42 ft of valley as before', l.quantity === 42 && l.lineTotal === 136.5 && !l.materialTotal, [l.quantity, l.lineTotal]);
  ok('and it is still a closed valley', /^Closed Valley \(/.test(it.name) && !WOVEN.test([it.name, it.desc, it.description, it.reason].join(' ')), it.name);
}

console.log('\n4. Already saved');
{
  const b = builder(); b.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); b.measure();
  const doc = JSON.parse(J(b.T.buildSavePayload(b.est(), b.st)));
  const row = doc.rows.find((r) => r.code === CLS), name = row.desc; row.desc = OLD;
  b.w._estimates = [Object.assign({ id: 'old' }, doc), Object.assign({ id: 'new' }, JSON.parse(J(doc)))];
  b.w._estimates[1].rows.find((r) => r.code === CLS).desc = name;
  b.T.rehydrateFromSaved('old');
  const total = b.est().total;
  ok('opened again, it reads as it was saved', b.line().name === OLD, b.line().name);
  b.st.roofDetails = { valley: 'closed', boot: 'Black', drip: 'White' };
  ok('and the rep is told the line and the pick disagree', /A woven valley line is on this estimate, but the valleys are picked as closed-cut\./.test(b.note()), b.note());
  b.T.addScopeEntries([{ code: 'RFG PIPE-STD' }]); b.st._reopenedClean = false;
  ok('edited, it takes the new words at the same line price', b.line().name === name && !/woven/i.test(b.note()), [b.line().name, b.note()]);
  ok('gate: it was priced', total > 0);
  b.T.rehydrateFromSaved('new'); b.st.roofDetails = { valley: 'closed', boot: 'Black', drip: 'White' };
  ok('one saved from now on gives no such reminder', b.note() === '', b.note());
}

console.log('\n5. The roof map\'s scope sheet');
{
  const src = read('docs/pro/js/maps-routing.js'), at = src.indexOf('Install hip cap shingles'), valley = src.slice(at, src.indexOf('Replace pipe boot flashings', at));
  ok('names the valleys, not a style', /Install roof valleys/.test(valley) && !WOVEN.test(valley) && !/metal|flashing/i.test(valley));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
