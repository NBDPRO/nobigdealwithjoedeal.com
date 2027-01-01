/**
 * tests/big-roof-haul-2026-12-31.test.js — the dumpster and delivery on a big roof
 * have their own price by size (Joe, 2026-12-31: "Draft both").
 *
 * companyProfile.pricing.bigRoofHaul { over25, over40 }, blank until a company types
 * them. The flat dump fee and delivery fee stay up to and including 25 squares. One
 * charge per job, by the whole job's squares: roof, garage and low-slope section.
 *
 * Every dollar figure is INVENTED. Zero deps.
 * Run: node tests/big-roof-haul-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const DUMP = 210, DEL = 55, FLAT = DUMP + DEL, BIG = 480, HUGE = 730, LOW = 'jt_sp_modbit_lowslope', HOUSE = 'jt_fr_asphalt_good';
const T = { over25: BIG, over40: HUGE };
function boot(table, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({ wholeSquares: true, lowSlopeAllIn: true, dumpFee: DUMP, addonPrices: { matDelivery: DEL } }, table ? { bigRoofHaul: table } : {}) });
  w._companyProfileLoaded = true;
  return w;
}
const near = (a, b) => Math.abs(a - b) < 0.011;

// 1. The engine: which price, and where it starts.
const haul = (w, o) => { const a = w.EstimateBuilderV2.calculatePerSq(Object.assign({ tier: 'good', mode: 'cash', pitch: '6/12', noPermit: true, noSalesTax: true, wasteFactorOverride: 1 }, o)).addOns; return a.dumpFee + a.matDelivery; };
for (const nbd of [true, false]) {
  const w = boot(T, nbd), who = nbd ? 'NBD: ' : 'another company: ';
  const waste = w.EstimateBuilderV2.calculatePerSq({ tier: 'good', mode: 'cash', pitch: '6/12', rawSqft: 1000 }).waste, sized = (sq) => ({ rawSqft: sq * 100 / waste });
  const got = [10, 25, 25.2, 26, 40, 40.5, 60].map((n) => haul(w, Object.assign({ wasteFactorOverride: undefined }, sized(n))));
  ok(who + 'flat to 25 squares, then by size', JSON.stringify(got) === JSON.stringify([FLAT, FLAT, BIG, BIG, BIG, HUGE, HUGE]), got);
  ok(who + 'nothing typed: flat at any size', haul(boot(null, nbd), sized(60)) === FLAT);
}
const w = boot(T), S = { rawSqft: 5000 };
ok('one blank: over 40 squares uses the over-25 price, and over 25 alone stays flat', haul(boot({ over25: BIG }), S) === BIG && haul(boot({ over40: HUGE }), { rawSqft: 2600 }) === FLAT);
ok('0, a word or a minus is not a price', [0, 'x', -5, ''].every((v) => haul(boot({ over25: v, over40: v }), S) === FLAT));
ok('a third old layer still brings a second load', haul(w, Object.assign({ tearOffLayers: 3 }, S)) === HUGE + DUMP && haul(w, Object.assign({ tearOffLayers: 2 }, S)) === HUGE);
ok('a dump fee typed on the estimate stands', haul(w, Object.assign({ dumpFeeOverride: 99 }, S)) === 99 + DEL);
ok('one saved before the rule keeps the flat fees', haul(w, Object.assign({ bigHaul: false }, S)) === FLAT);
ok('the rest of the job counts toward the size', haul(w, { rawSqft: 2000, otherSq: 1 }) === FLAT && haul(w, { rawSqft: 2000, otherSq: 6 }) === BIG);

// 2. Job Templates: one charge for the whole job.
const quote = (x, ids, sqft, low, more) => {
  const items = x.JobTemplates.get(LOW).items, at = items.findIndex((i) => i.code === 'RFG MOD-BIT');
  const m = Object.assign({ rawSqft: sqft, pitch: 6, eaveLf: 100, rakeLf: 50, pipes: 2, chimneys: 0, skylights: 0 }, more);
  return x.JobTemplates.resolveSelection(ids.map((id) => id === LOW ? { templateId: LOW, itemChoices: { [at]: { include: true, qty: low } } } : id), { taxOn: false, permit: false, tier: 'good', measurements: m, measTyped: m });
};
const up = (ids, sqft, low, more) => quote(w, ids, sqft, low, more).totals.total - quote(boot(), ids, sqft, low, more).totals.total;
ok('a house alone: the difference is the size price', near(up([HOUSE], 2000), 0) && near(up([HOUSE], 3000), BIG - FLAT) && near(up([HOUSE], 4000), HUGE - FLAT), [up([HOUSE], 2000), up([HOUSE], 3000), up([HOUSE], 4000)]);
for (const ids of [[HOUSE, LOW], [LOW, HOUSE]]) {
  ok('with a low-slope section: the two together decide, once', near(up(ids, 2000, 2), 0) && near(up(ids, 2000, 2.5), BIG - FLAT) && near(up(ids, 3000, 6), HUGE - FLAT), [up(ids, 2000, 2), up(ids, 2000, 2.5), up(ids, 3000, 6)]);
}
const line = (r) => r.lines.filter((l) => l.code === 'JT HAUL');
ok('low-slope alone: its one dumpster and delivery line follows its own squares', [[25, FLAT], [25.4, BIG], [41, HUGE]].every(([sq, want]) => { const l = line(quote(w, [LOW], 0, sq)); return l.length === 1 && l[0].fixedRetail === want; }));
{
  const g = (more) => up([HOUSE, 'jt_fr_garage'], 2000, 0, more);
  ok('a garage beside the house counts too', near(g({ garageSqft: 100, garagePitch: 6 }), 0) && near(g({ garageSqft: 400, garagePitch: 6 }), BIG - FLAT), [g({ garageSqft: 100, garagePitch: 6 }), g({ garageSqft: 400, garagePitch: 6 })]);
}

// 3. The Estimate Builder: saved, reopened, edited.
{
  const save = (x) => { const t = x.EstimateV2UI._test; return t.buildSavePayload(t.effectiveEstimate(), x.EstimateV2UI.getState()); };
  const fresh = (x) => { const st = x.EstimateV2UI.getState(); st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'good'; st.permitNeeded = false; st.noSalesTax = true; st.scope = [{ code: 'LAB TO1', overrides: {} }, { code: 'RFG SYN', overrides: {} }]; Object.assign(st.measurements, { rawSqft: 3000, pitch: 6 }); return save(x); };
  const edited = (x, doc) => { x._estimates = [Object.assign({ id: 'e1' }, doc)]; x.EstimateV2UI._test.rehydrateFromSaved('e1'); x.EstimateV2UI.getState()._reopenedClean = false; return save(x); };
  const now = fresh(boot(T)), flat = fresh(boot()), old = Object.assign({}, flat); delete old.bigHaul;
  ok('a new estimate is charged by size and says so', near(now.subtotal - flat.subtotal, BIG - FLAT) && now.bigHaul === true, [now.subtotal, flat.subtotal]);
  ok('one saved before, or before the prices were typed, keeps its price after an edit', [old, flat].every((d) => edited(boot(T), d).grandTotal === d.grandTotal && edited(boot(T), d).bigHaul === false) && flat.bigHaul === false);
  ok('one saved by size keeps it after an edit', edited(boot(T), now).grandTotal === now.grandTotal);
}

// 4. Settings: two boxes, blank until used.
{
  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: {} } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  win._templatePricingFill(win._companyProfile);
  const a = made.cp_pricing_bigRoofHaul_over25, b = made.cp_pricing_bigRoofHaul_over40, read = () => win._templatePricingRead().bigRoofHaul;
  ok('blank boxes store nothing', !!a && !!b && a.value === '' && read() === undefined);
  a.value = '480'; b.value = '730.5';
  ok('typed, they are saved', JSON.stringify(read()) === '{"over25":480,"over40":730.5}', read());
  win._companyProfile = { pricing: { bigRoofHaul: { over25: 480, over40: null } } }; win._templatePricingFill(win._companyProfile);
  ok('shown again, and cleared they are cleared', Number(a.value) === 480 && b.value === '' && (a.value = '', JSON.stringify(read()) === '{"over25":null,"over40":null}'));
}

console.log((failed ? 'FAIL' : 'PASS') + ' big-roof-haul: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
