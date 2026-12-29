/**
 * tests/valley-metal-charge-2026-12-28.test.js
 *
 * A new cash quote whose valleys are picked as closed-cut, California style or
 * woven does not charge for valley metal (Joe, 2026-12-28: "Yes, draft all
 * three"). docs/pro/js/estimate-v2-ui.js _syncValleyMetal.
 *
 *   1. at every package the metal line goes, the total drops, and nothing else moves
 *   2. picking open metal, or nothing, brings back the very same quote
 *   3. the order things are done in does not matter: preset, job template, package, cash or insurance
 *   4. left alone: insurance, saved estimates, repairs, and metal the rep adds by hand
 *   5. a per-square quote drops the valley metal extra the rep typed
 *   6. the "is off this quote" note shows only while it is true (Lincoln, 2026-12-28)
 *
 * Every roof is made up. Run: node tests/valley-metal-charge-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');
const CARE_PLAN = fs.readFileSync(path.join(__dirname, '../docs/pro/js/care-plan-discount.js'), 'utf8');   // tells repair from replacement
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 500) : ''));
}
const J = (v) => JSON.stringify(v);
const M = { rawSqft: 2400, eaveLf: 120, rakeLf: 80, ridgeLf: 40, valleyLf: 42, pipes: 3, stories: 1, pitch: 8, waste: 1.17 };
const OTHER = ['closed', 'california', 'woven'], METAL = /^RFG VLY-(W|OPN)$/;

function builder(opts) {
  const o = Object.assign({ tier: 'better', jobMode: 'cash', mode: 'line-item', preset: 'standard-reroof' }, opts);
  const w = world(o.platform !== false), get = w.document.getElementById;
  const shown = { v2roofDetails: w.document.createElement(), v2rdNote: w.document.createElement() };
  w.document.getElementById = (id) => get(id) || shown[id] || (/^v2(job|tier|valleyMetalLf)/.test(id) ? w.document.createElement() : null);
  new Function('window', CARE_PLAN)(w);
  const T = w.EstimateV2UI._test, st = T.getState();
  // By line here: NBD's own new cash roofs go out as packages (cash-roof-packages-2026-12-28).
  Object.assign(st, { jobMode: o.jobMode, mode: o.mode, tier: o.tier, cashByLine: true });
  Object.assign(st.measurements, M);
  if (o.pickFirst) T.setRoofDetail('valley', o.pickFirst);
  if (o.preset) T.loadPreset(o.preset);
  Object.assign(st.measurements, M, o.measurements);
  const est = () => T.effectiveEstimate();
  return { w, T, st, est, codes: () => st.scope.map((x) => x.code), metal: () => est().lines.filter((l) => METAL.test(l.code)), pick: (v) => T.setRoofDetail('valley', v),
    note: () => { T.setRoofDetail('boot', 'Black'); return String(shown.v2rdNote.textContent); } };
}
const rest = (e) => J(e.lines.filter((l) => !METAL.test(l.code)).map((l) => [l.code, l.quantity, l.lineTotal]));

console.log('\n1. The charge comes off');
['economy', 'good', 'better', 'best', 'beyond'].forEach((tier) => {
  const b = builder({ tier }), before = b.est();
  ok(tier + ': gate, the quote charges for 42 ft of valley metal', b.metal().length === 1 && b.metal()[0].quantity === 42 && b.metal()[0].lineTotal > 0);
  OTHER.forEach((v) => {
    const n = builder({ tier }); n.pick(v);
    const after = n.est();
    ok(tier + ', ' + v + ': no metal, a lower total, every other line the same', n.metal().length === 0 && after.total < before.total && rest(after) === rest(before), [before.total, after.total]);
  });
});
{
  const b = builder({ platform: false }), before = b.est().total; b.pick('closed');
  ok('another company gets the same rule', b.metal().length === 0 && b.est().total < before);
}

console.log('\n2. It comes back');
{
  const b = builder(), was = J(b.est().lines), total = b.est().total, order = J(b.codes());
  ['california', 'woven', 'closed'].forEach(b.pick);
  ok('moving between the other styles keeps it off', b.metal().length === 0);
  b.pick('open');
  ok('open metal: the same lines, in the same order, at the same total', J(b.est().lines) === was && b.est().total === total && J(b.codes()) === order);
  b.pick('woven'); b.pick('');
  ok('nothing picked: the same', J(b.est().lines) === was && b.est().total === total);
  b.pick('none');
  ok('"No valleys on this roof" leaves the line for the rep, who is reminded', b.metal().length === 1);
  const c = builder(); c.st.scope.find((x) => METAL.test(x.code)).overrides = { qty: 30, note: 'main valley' };
  c.pick('closed'); c.pick('open');
  ok('a typed quantity and note come back with it', c.metal()[0].quantity === 30 && c.st.scope.find((x) => METAL.test(x.code)).overrides.note === 'main valley');
  const q = builder(); q.pick('closed');
  const draft = JSON.parse(J(q.T.collectDraft()));
  const back = builder({ preset: null }); Object.assign(back.st, { scope: draft.scope, roofDetails: draft.roofDetails, _valleyMetalOff: draft._valleyMetalOff }); back.pick('open');
  ok('a draft picked up after a reload can still put it back', J(back.est().lines) === was, back.codes());
  const d = builder(); d.pick('closed'); d.T.loadPreset('standard-reroof'); Object.assign(d.st.measurements, M); d.pick('open');
  ok('and never twice', d.codes().filter((x) => /^RFG VLY-/.test(x)).length === 1);
}

console.log('\n3. In any order');
{
  const want = (() => { const b = builder(); b.pick('california'); return b.est().total; })();
  const p = builder({ pickFirst: 'california' });
  ok('picked before the preset loads', p.metal().length === 0 && p.est().total === want, [p.est() && p.est().total, want]);
  const t = builder({ preset: null }); t.pick('california'); t.w.JobTemplates.insertIntoV2('jt_fr_asphalt_better'); Object.assign(t.st.measurements, M);
  ok('picked before a full roof template goes in', t.metal().length === 0 && t.codes().length > 10, t.codes());
  const g = builder(); g.pick('california'); g.T.setTierChoice('best');
  ok('a package change does not bring it back', g.metal().length === 0);
  // Economy and Standard templates carry closed valley labor, which other packages swap for metal.
  const s = builder({ tier: 'good', preset: null }); s.w.JobTemplates.insertIntoV2('jt_fr_asphalt_good'); Object.assign(s.st.measurements, M);
  ok('gate: the Standard template carries closed valley labor', s.codes().indexOf('RFG VLY-CLS') !== -1, s.codes());
  const plain = s.w.EstimateV2UI.tierTotals ? J(s.w.EstimateV2UI.tierTotals()) : null;
  s.pick('closed');
  ok('the higher package prices drop with it', J(s.w.EstimateV2UI.tierTotals()) !== plain, plain);
  s.T.setTierChoice('better');
  ok('and moving up keeps the labor, not metal', s.metal().length === 0 && s.codes().indexOf('RFG VLY-CLS') !== -1, s.codes());
  const m = builder(); m.pick('closed'); m.T.setJobMode('insurance');
  ok('switched to insurance, the claim scope has its metal again', m.metal().length === 1);
  m.T.setJobMode('cash');
  ok('and back to cash, it is off', m.metal().length === 0);
}

console.log('\n4. Left alone');
{
  const i = builder({ jobMode: 'insurance' }), was = i.est().total; i.pick('california');
  ok('insurance: priced by line, for what is on the house', i.metal().length === 1 && i.est().total === was);
  const e = builder(), t0 = e.est().total; e.w._editingEstimateId = 'saved1'; e.pick('california');
  ok('a saved estimate opened again keeps its lines and its price', e.metal().length === 1 && e.est().total === t0);
  const s = builder(); s.w._v2SavedEstimateId = 'saved2'; s.pick('california');
  ok('so does one saved a minute ago', s.metal().length === 1);
  const r = builder({ preset: null }); r.pick('california'); r.w.JobTemplates.insertIntoV2('jt_lf_valley_reflash_w');
  ok('a valley repair keeps the metal it is about', r.codes().some((x) => METAL.test(x)), r.codes());
  const h = builder(); h.pick('california'); h.T.addScopeEntries([{ code: 'RFG PIPE-STD' }]); h.w.EstimateV2UI.addToScope('RFG VLY-W');
  ok('metal the rep adds by hand after the pick stays', h.metal().length === 1);
}

console.log('\n5. Per square');
{
  const a = builder({ mode: 'per-sq', measurements: { valleyMetalLf: 42 } }), none = builder({ mode: 'per-sq' });
  const with42 = a.est().total, without = none.est().total;
  ok('gate: 42 ft of the valley metal extra costs more than none', with42 > without, [with42, without]);
  a.pick('california');
  ok('picked as California style, the extra is gone', a.est().total === without && a.st.measurements.valleyMetalLf === 0, a.est().total);
  a.pick('open');
  ok('and back with open metal', a.est().total === with42 && a.st.measurements.valleyMetalLf === 42);
  none.pick('california');
  ok('no extra typed: a per-square price does not move', none.est().total === without);
}

console.log('\n6. The note tells the truth');
{
  const OFF = /Valley metal is off this quote\. Pick Open metal to put it back\./, ON = /Valley metal is priced on this estimate/;
  const b = builder(); b.pick('closed');
  ok('the metal is off, and the note says so', OFF.test(b.note()) && !ON.test(b.note()), b.note());
  b.w.EstimateV2UI.addToScope('RFG VLY-W');
  ok('put back by hand: the note no longer says it is off, only that it is priced', !OFF.test(b.note()) && ON.test(b.note()), b.note());
  b.pick('open');
  ok('open metal: neither note', !OFF.test(b.note()) && !ON.test(b.note()), b.note());
  const p = builder({ mode: 'per-sq', measurements: { valleyMetalLf: 42 } }); p.pick('woven');
  ok('per square: off, and says so', OFF.test(p.note()), p.note());
  p.st.measurements.valleyMetalLf = 42;
  ok('per square, the feet typed back in: no longer says it is off', !OFF.test(p.note()) && ON.test(p.note()), p.note());
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
