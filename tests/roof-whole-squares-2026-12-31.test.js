/**
 * tests/roof-whole-squares-2026-12-31.test.js — a roof quote that matches the
 * paper estimate form (Joe, 2026-12-31): squares round up to a whole square,
 * there is no house minimum in squares, and the total is not rounded to $25.
 *
 * companyProfile.pricing.wholeSquares, off until a company ticks it. It is the
 * rule for NEW roofs: every estimate saves the rule it was priced under
 * (minSqRule) and keeps it. Repairs and other work are not touched.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/roof-whole-squares-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const RATE = 300, MIN_SQ = 14, LEAST = 4500, COUNTY = 'warren-oh';
const PRICING = { tierRates: { economy: 290, good: RATE, better: 320, best: 340, beyond: 360 }, dumpFee: 200, addonPrices: { matDelivery: 50 },
  minHouseSq: MIN_SQ, smallRoofMinimum: { underSq: 20, amount: LEAST } };
const FEES = 250;   // the dumpster and the delivery
function boot(whole, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({}, PRICING, whole === undefined ? {} : { wholeSquares: whole }) });
  w._companyProfileLoaded = true;
  return w;
}
const cents = (n) => Math.round(n * 100);
const roof = (sqft, over) => Object.assign({ rawSqft: sqft, pitch: '6/12', tier: 'good', mode: 'cash', noPermit: true, noSalesTax: true }, over || {});

// 1. The engine: the paper form's sum, line by line.
{
  const on = boot(true).EstimateBuilderV2, off = boot().EstimateBuilderV2;
  const waste = off.wasteFactorForPitch(0.5);
  for (const sqft of [1300, 1500, 1501, 2000, 2345, 3000, 6000]) {
    const r = on.calculatePerSq(roof(sqft)), own = sqft * waste / 100;
    const want = Math.ceil(Math.round(own * 100) / 100);
    ok(sqft + ' sq ft: billed the next whole square, as on paper', r.sq === want && r.total === want * RATE + FEES && r.total === r.subtotal, [r.sq, want, r.total]);
    const t = on.calculatePerSq(roof(sqft, { noSalesTax: false, county: COUNTY }));
    ok(sqft + ' sq ft: the total is the subtotal plus tax, to the cent', cents(t.total) === cents(t.subtotal) + cents(t.tax) && t.tax > 0, [t.subtotal, t.tax, t.total]);
  }
  const small = on.calculatePerSq(roof(1000)), was = off.calculatePerSq(roof(1000));
  ok('no house minimum in squares', small.sq === 12 && small.minSqApplied === false && was.sq === MIN_SQ && was.minSqApplied === true, [small.sq, was.sq]);
  const tiny = on.calculatePerSq(roof(300));
  ok('the small-roof minimum still holds, with the dumpster and delivery inside it', tiny.subtotal === LEAST && tiny.addOns.dumpFee + tiny.addOns.matDelivery === FEES && tiny.smallRoofApplied === true, tiny.subtotal);
  // 2,000 sq ft at 15% is 23 squares exactly; floating point says 23.000000000000004 or 22.99.
  const w0 = (sqft, waste2) => on.calculatePerSq(roof(sqft, { wasteFactorOverride: waste2 })).sq;
  ok('an exact square is never pushed up by rounding noise', w0(1000, 1.1) === 11 && w0(2000, 1.15) === 23 && w0(1800, 1.1) === 20 && w0(700, 1.1) === 8, [w0(1000, 1.1), w0(2000, 1.15), w0(1800, 1.1), w0(700, 1.1)]);
  ok('a sliver is one square, no roof is none', on.calculatePerSq(roof(20)).sq === 1 && on.calculatePerSq(roof(0)).sq === 0);
  const tall = on.calculatePerSq(roof(1300, { stories: 2, tearOffLayers: 2 }));
  ok('extras charged by the square use the same whole squares', tall.addOns.story === tall.sq * on.effectiveAddonPrices().twoStoryPerSq && tall.addOns.tearOffExtra > 0);
  ok('off by default: nothing moves', [500, 1300, 3000].every((s) => off.calculatePerSq(roof(s)).total === boot(false).EstimateBuilderV2.calculatePerSq(roof(s)).total) && off.sqRuleNow() === 1 && on.sqRuleNow() === 2);
  ok('only a real yes turns it on', ['yes', 1, 'true', null].every((v) => boot(v).EstimateBuilderV2.sqRuleNow() === 1));
  for (const rule of [0, 1]) ok('an estimate saved under rule ' + rule + ' keeps its price', [500, 1300, 3000].every((s) => on.calculatePerSq(roof(s, { minSqRule: rule })).total === off.calculatePerSq(roof(s, { minSqRule: rule })).total));
  ok('one saved under rule 2 keeps it after the box is cleared', off.calculatePerSq(roof(1000, { minSqRule: 2 })).total === small.total);
}

// 2. The Estimate Builder: a new roof, its saved copy, a reopen and a repair.
for (const nbd of [true, false]) {
  const who = nbd ? 'NBD: ' : 'another company: ', w = boot(true, nbd), old = boot(undefined, nbd);
  const start = (x, sqft) => {
    const st = x.EstimateV2UI.getState();
    st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'good'; st.county = COUNTY; st.permitNeeded = false; st.scope = [{ code: 'LAB TO1', overrides: {} }];
    Object.assign(st.measurements, { rawSqft: sqft, pitch: 6 });
    return st;
  };
  const save = (x) => { const T = x.EstimateV2UI._test; return T.buildSavePayload(T.effectiveEstimate(), x.EstimateV2UI.getState()); };
  start(w, 1000); start(old, 1000);
  const doc = save(w), was = save(old);
  ok(who + 'a new roof saves the whole-squares rule and says no minimum', doc.minSqRule === 2 && doc.roofMin === null && doc.subtotal === 12 * RATE + FEES + (LEAST - 12 * RATE - FEES), [doc.minSqRule, doc.subtotal]);
  ok(who + 'its total is not rounded', cents(doc.grandTotal) === cents(doc.subtotal) + cents(doc.tax) && cents(doc.grandTotal) % 2500 !== 0, doc.grandTotal);
  ok(who + 'without the box it saves today\'s rule and price', was.minSqRule === 1 && was.roofMin.sq === MIN_SQ && cents(was.grandTotal) % 2500 === 0, [was.minSqRule, was.grandTotal]);
  // The box goes on; an estimate saved before it is opened and edited.
  const st = w.EstimateV2UI.getState();
  st.measurements.minSqRule = 1;
  ok(who + 'an estimate saved before the box is ticked re-prices as it was', save(w).grandTotal === was.grandTotal && save(w).minSqRule === 1, [save(w).grandTotal, was.grandTotal]);
  st.measurements.minSqRule = 0;
  ok(who + 'one saved before the house minimum too', save(w).minSqRule === 0 && cents(save(w).grandTotal) % 2500 === 0);
  delete st.measurements.minSqRule;
  st.workKind = 'repair'; old.EstimateV2UI.getState().workKind = 'repair';
  st.measurements.rawSqft = 200; old.EstimateV2UI.getState().measurements.rawSqft = 200;
  ok(who + 'repair work is priced as before', save(w).grandTotal === save(old).grandTotal, [save(w).grandTotal, save(old).grandTotal]);
}

// 3. Job Templates, and what Quick Proposal reads from it.
{
  const w = boot(true), old = boot(), sel = (x, ids, m, over) => x.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId })), Object.assign({ taxOn: false, permit: false, tier: 'good', measurements: m }, over || {}));
  const r = sel(w, ['jt_fr_compact_home'], { rawSqft: 1300 }), pay = w.JobTemplates.buildEstimatePayload(r, {});
  ok('a roof template bills whole squares and saves the rule', r.perSq.sq === 15 && r.totals.total === 15 * RATE + FEES && pay.minSqRule === 2, [r.perSq.sq, r.totals.total, pay.minSqRule]);
  ok('its line says it was rounded up', r.lines[0].name === 'Standard roof system (15 SQ, rounded up from 14.95 including waste)', r.lines[0].name);
  const even = sel(w, ['jt_fr_compact_home'], { rawSqft: 2000 });
  ok('an even roof keeps the short line', even.lines[0].name === 'Standard roof system (23 SQ)', even.lines[0].name);
  const taxed = sel(w, ['jt_fr_compact_home'], { rawSqft: 1300 }, { taxOn: true, county: COUNTY });
  ok('with tax the total is to the cent', cents(taxed.totals.total) === cents(taxed.totals.subtotal) + cents(taxed.totals.tax) && taxed.roundTo === 0.01, taxed.totals.total);
  const g = sel(w, ['jt_fr_compact_home', 'jt_fr_garage'], { rawSqft: 1600, garageSqft: 420 });
  const gl = g.lines.filter((l) => /Garage roof/.test(l.name))[0];
  ok('a garage beside the house rounds up on its own', g.garageBilledSq === 5 && g.garageRetail === 5 * RATE && /own size: 5 roofing squares, rounded up from 4\.83 including waste\. One/.test(gl.name), [g.garageBilledSq, gl.name]);
  for (const id of ['jt_rr_pipe_boot_1', 'jt_sp_modbit_lowslope', 'jt_gi_k5_seamless_full']) {
    const a = sel(w, [id], {}), b = sel(old, [id], {});
    ok(id + ' is priced as before', a.totals.total === b.totals.total && a.sqRule === 1, [a.totals.total, b.totals.total]);
  }
  const ins = (x) => sel(x, ['jt_fr_compact_home'], { rawSqft: 1300 }, { jobMode: 'insurance' }).totals.total;
  ok('an insurance scope is priced as before', ins(w) === ins(old), [ins(w), ins(old)]);
  ok('off: the template prices and reads as before', sel(old, ['jt_fr_compact_home'], { rawSqft: 1000 }).perSq.sq === MIN_SQ && w.JobTemplates.buildEstimatePayload(sel(old, ['jt_fr_compact_home'], { rawSqft: 1000 }), {}).minSqRule === 1);

  // Reopened in the builder and edited: the package keeps its price and the total stays to the cent.
  const doc = Object.assign({ id: 'e1' }, w.JobTemplates.buildEstimatePayload(taxed, {}));
  const UI = w.EstimateV2UI, T = UI._test;
  w._estimates = [doc];
  T.rehydrateFromSaved('e1');
  const st = UI.getState();
  st._reopenedClean = false;
  const again = T.effectiveEstimate();
  ok('a reopened roof template keeps its total to the cent', st.measurements.minSqRule === 2 && cents(again.total) === cents(doc.grandTotal), [st.measurements.minSqRule, again.total, doc.grandTotal]);
}

// 4. The server's limits at send time, the office paper check, the crew sheet, and the Settings box.
{
  const F = require('../functions/quote-floor.js'), limits = F.limitsOf({ pricing: PRICING });
  const est = (o) => Object.assign({ priceMode: 'per-sq', sq: 11.5, grandTotal: LEAST + 100, tax: 0 }, o);
  ok('the server does not ask a whole-squares roof for the house minimum', F.houseCheck(est({ minSqRule: 2 }), limits) === null);
  ok('...but still holds the small-roof minimum price', (F.houseCheck(est({ minSqRule: 2, grandTotal: LEAST - 100 }), limits) || {}).kind === 'amount');
  ok('...and today\'s estimates are judged as before', (F.houseCheck(est({ minSqRule: 1 }), limits) || {}).kind === 'squares' && F.houseCheck(est({}), limits) === null);

  const ES = require('../functions/crew-spanish.js');
  ok('the Spanish crew sheet still knows the roof line', ES.name('Standard roof system (15 SQ, rounded up from 14.95 including waste)') === ES.name('Standard roof system (15 SQ)') && ES.name('Standard roof system (15 SQ)') !== '');

  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: PRICING } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  const b = made.cp_pricing_wholeSquares;
  ok('Settings draws the box, unticked, and a save without it stores nothing', !!b && b.checked === false && !('wholeSquares' in win._templatePricingRead()));
  b.checked = true;
  ok('ticked, it is saved, and the house minimum stays for estimates already saved', win._templatePricingRead().wholeSquares === true && win._templatePricingRead().minHouseSq === MIN_SQ);
  win._companyProfile = { pricing: Object.assign({ wholeSquares: true }, PRICING) }; win._templatePricingFill(win._companyProfile);
  ok('it shows what is stored', b.checked === true);
  b.checked = false;
  ok('unticked, it is cleared', win._templatePricingRead().wholeSquares === false);
}

console.log((failed ? 'FAIL' : 'PASS') + ' roof-whole-squares: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
