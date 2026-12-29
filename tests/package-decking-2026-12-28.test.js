/**
 * tests/package-decking-2026-12-28.test.js — a package (per-square) quote in the
 * estimate builder and the work the package does not cover.
 *
 *   1. New decking is billed on top of the package, the same total Job Templates
 *      gives (Joe, 2026-12-21, J-052). The builder listed it with a price and
 *      left it out of the total.
 *   2. An estimate saved before this keeps its total when it is reopened.
 *   3. Every other priced line outside the package says "Not in this package
 *      price" on the rep's screen: gutters, fascia, interior work, a chimney or
 *      skylight counted without its charge ticked.
 *   4. The customer's papers name the decking inside the one price.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/package-decking-2026-12-28.test.js
 */
'use strict';
const path = require('path');
const world = require('./lib/estimate-world');
const ROOT = path.resolve(__dirname, '..');
const BROWSER = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js')), SERVER = require('../functions/customer-estimate-rows.js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const PRICING = { tierRates: { economy: 301, good: 311, better: 321, best: 331, beyond: 341 }, minHouseSq: 14, smallRoofMinimum: { underSq: 20, amount: 7777 } };
const ROOF = ['LAB TO1', 'RFG 240-GAF-HDZ', 'RFG SYN', 'RFG IWS', 'RFG STRT', 'DSP 20YD', 'DSP 30YD'];
const HOUSE = { rawSqft: 2050, pitch: 6, waste: 1.15, eaveLf: 120, rakeLf: 60, ridgeLf: 40, pipes: 3 };

function builder(platform, codes, meas, over) {
  const w = world(platform), T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: PRICING });
  Object.assign(st, { mode: 'per-sq', jobMode: 'cash', tier: 'better', county: '', scope: codes.map((c) => ({ code: c, overrides: {} })) }, over || {});
  Object.assign(st.measurements, HOUSE, meas || {});
  return { w, T, st, est: () => T.effectiveEstimate(), save: () => T.buildSavePayload(T.effectiveEstimate(), st) };
}

for (const nbd of [true, false]) {
  const who = nbd ? 'NBD: ' : 'another company: ';
  // 1. on top of the package
  const plain = builder(nbd, ROOF), full = builder(nbd, ROOF.concat('RFG OSB716'), { deckReplacePct: 1 });
  const a = plain.est(), b = full.est();
  ok(who + 'a full redeck costs more than a plain reroof', b.total > a.total, [a.total, b.total]);
  const line = b.lines.find((l) => l.code === 'RFG OSB716');
  const by = (e) => Math.round((e.perSqTiers.better.addOns.decking || 0) * 100);
  ok(who + 'by the decking line at its own price, overhead and profit on', by(b) === Math.round(line.retailTotal * 120) && by(a) === 0, [by(b), line.retailTotal]);
  ok(who + 'every tier card carries it, and the picked card is the total', Object.keys(b.prices).every((t) => b.prices[t] > a.prices[t]) && b.prices.better === b.total, b.prices);
  ok(who + 'subtotal, tax and total still foot', b.total - b.subtotal - b.tax >= 0 && b.total - b.subtotal - b.tax < 25);
  const part = builder(nbd, ROOF.concat('RFG OSB716'), { deckReplacePct: 0.15 }).est();
  ok(who + 'part of the deck bills part', part.total > a.total && part.total < b.total, part.total);
  const typed = builder(nbd, ROOF);
  typed.st.scope.push({ code: 'RFG OSB716', overrides: { qty: 64 } });
  ok(who + 'typed square feet are what is billed', by(typed.est()) === Math.round(typed.est().lines.find((l) => l.code === 'RFG OSB716').retailTotal * 120) && typed.est().deckIn.sf === 64);
  ok(who + 'an insurance scope is priced by its lines, as before', !builder(nbd, ROOF.concat('RFG OSB716'), {}, { jobMode: 'insurance' }).est().deckIn);
  // A small house: the decking is over the small-roof minimum, not swallowed by it.
  const small = { rawSqft: 1000, deckReplacePct: 1 };
  const s0 = builder(nbd, ROOF, small).est(), s1 = builder(nbd, ROOF.concat('RFG OSB716'), small).est();
  ok(who + 'the small-roof minimum does not swallow it', s0.perSqTiers.better.smallRoofApplied !== false && s1.subtotal - s0.subtotal === s1.perSqTiers.better.addOns.decking && s1.subtotal > s0.subtotal, [s0.subtotal, s1.subtotal]);

  // The same job from Job Templates.
  const w = full.w, meas = Object.assign({}, HOUSE, { deckReplacePct: 1, chimneys: 0, skylights: 0, stories: 1, tearOffLayers: 1 });
  const jt = w.JobTemplates.resolveSelection('jt_fr_full_redeck', { tier: 'better', jobMode: 'cash', measurements: meas });
  if (jt.perSq) ok(who + 'the builder and the Full Redeck template give one total', jt.totals.total === b.total, [jt.totals.total, b.total]);

  // 2. saved, reopened, touched
  const doc = JSON.parse(JSON.stringify(full.save()));
  ok(who + 'a new estimate is stamped', doc.deckRule === 1 && doc.deckIn.sf === Math.round(2050 * 1.15), [doc.deckRule, doc.deckIn]);
  const again = (d) => { const x = world(nbd); x._companyProfile = Object.assign({}, x._companyProfile, { pricing: PRICING });
    x._estimates = [Object.assign({ id: 'e1' }, d)]; x.EstimateV2UI._test.rehydrateFromSaved('e1'); const st = x.EstimateV2UI.getState(); st._reopenedClean = false; return { x, st, est: x.EstimateV2UI._test.effectiveEstimate() }; };
  ok(who + 'reopened and touched, the total stands', again(doc).est.total === doc.grandTotal, [again(doc).est.total, doc.grandTotal]);
  const old = Object.assign({}, doc, { grandTotal: a.total }); delete old.deckRule; delete old.deckIn;
  const o = again(old);
  ok(who + 'one saved before this keeps the total it had', o.est.total === a.total && o.est.deckIn === null, [o.est.total, a.total]);
  ok(who + '...the screen says the decking is not in it', /data-outside-package/.test(o.x.EstimateV2UI._test.outsidePackageHtml(o.est)));
  ok(who + '...and it stays that way when saved again', o.x.EstimateV2UI._test.buildSavePayload(o.est, o.st).deckRule === 0);

  // 3. the rep's note
  const note = (codes, m, ov) => { const q = builder(nbd, ROOF.concat(codes), m, ov); return q.T.outsidePackageHtml(q.est()); };
  ok(who + 'a plain roof has no note', note([]) === '' && note(['RFG OSB716'], { deckReplacePct: 1 }) === '', note([]));
  for (const c of ['GTR 5K-AL', 'FSC AL-06', 'SFT AL-VC', 'INT DW-S', 'SPC CHM-C', 'CUP HC', 'EMR TRP']) ok(who + c + ' is called out', /Not in this package price/.test(note([c])), note([c]));
  ok(who + 'gutters typed in their own box are in the price', note(['GTR 5K-AL'], { guttersLf: 100 }) === '');
  ok(who + 'a chimney counted but not charged is called out', /Chimney/.test(note([], { chimneys: 1 })) && note([], { chimneys: 1, hasChimneyFlash: true }) === '');
  ok(who + 'a skylight counted but not charged is called out', /Skylight/.test(note([], { skylights: 2 })) && note(['RFG SKY-STD'], { skylights: 2, hasSkylightFlash: true }) === '');
  ok(who + 'line-item and insurance quotes have no such note', note(['GTR 5K-AL'], {}, { mode: 'line-item' }) === '' && note(['GTR 5K-AL'], {}, { jobMode: 'insurance' }) === '');

  // 4. the customer's papers
  const SAY = 'This price includes 2,358 square feet of new roof decking.';
  ok(who + 'browser and server say the same', BROWSER.minRoofNote(doc) === SAY && SERVER.minRoofNote(doc) === SAY, SERVER.minRoofNote(doc));
  ok(who + 'the contract line names it', SERVER.buildDocLineItems(doc).length === 1 && SERVER.buildDocLineItems(doc)[0].description.endsWith(SAY) && SERVER.buildDocLineItems(doc)[0].total === doc.grandTotal);
  const both = Object.assign({}, doc, { roofMin: { sq: 14, sqft: 1000 } });
  ok(who + 'beside the minimum note, both are said', /^Minimum pricing applies: .* This price includes /.test(SERVER.minRoofNote(both)));
}
ok('no decking is the same version as an estimate signed before this', SERVER.pricedFingerprint({ grandTotal: 5000, deckIn: null }) === SERVER.pricedFingerprint({ grandTotal: 5000 }));
ok('decking added after signing is a change', SERVER.pricedFingerprint({ grandTotal: 5000, deckIn: { sf: 64 } }) !== SERVER.pricedFingerprint({ grandTotal: 5000 }));

// Lincoln, 2026-12-28: one square foot is a foot, and rafters, clips and blocking are not "decking repairs".
const one = (sf) => { const R = require('../functions/customer-estimate-rows.js'); return R.minRoofNote({ deckIn: { sf } }); };
ok('one square foot', one(1) === 'This price includes 1 square foot of new roof decking.', one(1));
ok('work not counted in square feet', one(0) === 'This price includes the extra decking, framing or related roof work in your scope.', one(0));

console.log('package-decking: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
