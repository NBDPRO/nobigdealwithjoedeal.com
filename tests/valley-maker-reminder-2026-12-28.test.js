/**
 * tests/valley-maker-reminder-2026-12-28.test.js
 *
 * The estimate builder tells the rep when the picked valleys go against what
 * the shingle's maker says (Joe, 2026-12-28). A reminder on the rep's screen:
 * it never blocks, never prices and never prints.
 *
 *   1. what is said, for each maker and each valley
 *   2. the builder reads the shingle and the pitch off the estimate
 *   3. nothing else moves: price, papers, pick
 *
 * Every roof is made up. Run: node tests/valley-maker-reminder-2026-12-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const world = require('./lib/estimate-world');
const S = require('../functions/estimate-scope-standard');
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : ''));
}
const J = (v) => JSON.stringify(v);
const GAF = ['RFG 240-GAF-NS', 'RFG 240-GAF-HDZ', 'RFG 240-GAF-UHDZ'];
const TAMKO = ['RFG 240-TAMKO-HERITAGE', 'RFG 240-TAMKO-TITAN', 'RFG 240-TAMKO-SFFLEX', 'RFG 240-TAMKO-HAIL'];
const say = (valley, shingle, pitch) => S.roofDetailGaps({ valley, boot: 'Black', drip: 'White' }, { shingle, pitch: pitch || 8 }).join(' ');

console.log('\n1. What is said');
GAF.forEach((c) => {
  ok(c + ': woven is flagged', /^GAF says not to weave the valleys on Timberline shingles/.test(say('woven', c)), say('woven', c));
  ok(c + ': open metal, closed-cut, no valleys and California style at 4/12 or steeper say nothing', ['open', 'closed', 'none', 'california'].every((v) => say(v, c) === '') && say('california', c, 4) === '');
  ok(c + ': California style under 4/12 is flagged, with the pitch', /4\/12 or steeper, and this roof is entered as 3\/12\.$/.test(say('california', c, 3)), say('california', c, 3));
});
TAMKO.forEach((c) => {
  ok(c + ': California style and no valleys say nothing', say('california', c) === '' && say('none', c) === '');
  ok(c + ': the others say to check with TAMKO first', [['open', 'open metal'], ['closed', 'closed-cut'], ['woven', 'woven']].every(([v, w]) => new RegExp('^TAMKO\'s Heritage instructions show California style valleys\\. Check with TAMKO Technical Services before doing ' + w + ' valleys on this shingle\\.$').test(say(v, c))), say('open', c));
});
ok('no valley picked, no shingle yet, or another maker\'s shingle: nothing', say('', GAF[0]).indexOf('GAF') === -1 && ['woven', 'open', 'closed', 'california'].every((v) => say(v, null) === '' && say(v, 'RFG 240-OC-DUR') === ''));
ok('no pitch entered: California style on GAF says nothing', S.roofDetailGaps({ valley: 'california', boot: 'Black', drip: 'White' }, { shingle: GAF[1] }).length === 0);
{
  const all = GAF.concat(TAMKO).map((c) => ['open', 'closed', 'california', 'woven'].map((v) => say(v, c, 3)).join(' ')).join(' ');
  ok('no word about warranty, insurance, price or matching', !/warrant|insur|claim|\$|price|match|guarantee|certif/i.test(all));
}

console.log('\n2. In the builder');
function builder(platform) {
  const w = world(platform), get = w.document.getElementById, els = {};
  w.document.getElementById = (id) => get(id) || (/^v2(rdNote|roofDetails)$/.test(id) ? (els[id] = els[id] || w.document.createElement()) : null);
  const T = w.EstimateV2UI._test, st = T.getState();
  Object.assign(st, { jobMode: 'cash', mode: 'line-item', tier: 'better', workKind: 'replacement', roofDetails: { valley: '', boot: 'Black', drip: 'White' } });
  Object.assign(st.measurements, { rawSqft: 2400, eaveLf: 120, rakeLf: 80, ridgeLf: 40, valleyLf: 42, pipes: 3, pitch: 8 });
  st.scope = ['RFG 240-GAF-HDZ', 'RFG DRPE-AL'].map((code) => ({ code, overrides: {} }));
  return { w, T, st, est: () => T.effectiveEstimate(), note(v) { st.roofDetails.valley = v; T.paintRoofDetails(); return els.v2rdNote.textContent; } };
}
[true, false].forEach((platform) => {
  const b = builder(platform), who = platform ? 'NBD' : 'another company';
  ok(who + ': woven on Timberline HDZ shows the reminder', /GAF says not to weave/.test(b.note('woven')), b.note('woven'));
  ok(who + ': closed-cut on it does not', b.note('closed') === '', b.note('closed'));
  b.st.scope[0].code = 'RFG 240-TAMKO-TITAN';
  ok(who + ': change the shingle to TAMKO and closed-cut does', /TAMKO's Heritage instructions/.test(b.note('closed')), b.note('closed'));
  ok(who + ': California style does not', b.note('california') === '');
  b.st.scope[0].code = 'RFG 240-GAF-HDZ'; b.st.measurements.pitch = 3;
  ok(who + ': California style on GAF at 3/12 does', /entered as 3\/12/.test(b.note('california')));
});

console.log('\n3. Nothing else moves');
{
  const b = builder(true), total = b.est().total;
  b.note('woven');
  ok('the pick stays and the total does not move', b.st.roofDetails.valley === 'woven' && b.est().total === total);
  const EF = b.w.EstimateFinalization, meta = { customer: { name: 'Pat Sample', address: '123 Main St' }, claim: {}, measurements: b.st.measurements, estimate: { number: 'S-1', date: '2026-12-28' }, roofDetails: b.st.roofDetails };
  const out = J(EF.formatEstimate(b.est(), 'retail-quote', meta)) + J(b.T.buildEstimatePayload('retail-quote', b.est(), meta));
  ok('the quote prints the valley and none of the reminder', /Woven\. Shingles from both sides/.test(out) && !/GAF says|Technical Services/.test(out));
}
{
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  ok('the browser and server copies are the same file', read('docs/pro/js/estimate-scope-standard.js') === read('functions/estimate-scope-standard.js'));
}

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
process.exit(fails.length ? 1 : 0);
