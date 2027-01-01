/**
 * tests/flashing-each-2026-12-31.test.js — chimney and skylight flashing on a
 * roof package, charged for each one (Joe, 2026-12-31), as on his paper form.
 *
 * companyProfile.pricing.flashingEach, off until a company ticks it. Before: one
 * charge however many there are. The prices stay the company's own add-on prices.
 * A saved estimate keeps the rule it was quoted by.
 *
 * The prices here are INVENTED test values. Zero deps.
 * Run: node tests/flashing-each-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const CHIM = 700, BIG = 900, SKY = 300;
function boot(each, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({ addonPrices: { chimneyFlash: CHIM, chimneyFlashLarge: BIG, skylightFlash: SKY } }, each ? { flashingEach: true } : {}) });
  w._companyProfileLoaded = true;
  return w;
}

for (const nbd of [true, false]) {
  const who = nbd ? 'NBD: ' : 'another company: ';
  // 1. The engine.
  const price = (w, o) => w.EstimateBuilderV2.calculatePerSq(Object.assign({ tier: 'good', mode: 'cash', rawSqft: 2000, pitch: '6/12', noSalesTax: true }, o)).addOns;
  const both = { hasChimneyFlash: true, hasSkylightFlash: true, chimneys: 2, skylights: 3 };
  const on = price(boot(true, nbd), both), off = price(boot(false, nbd), both);
  ok(who + 'off, one charge as before', off.chimneyFlash === CHIM && off.skylightFlash === SKY, off);
  ok(who + 'on, a charge for each', on.chimneyFlash === 2 * CHIM && on.skylightFlash === 3 * SKY, on);
  ok(who + 'large chimneys at the large price, each', price(boot(true, nbd), Object.assign({ chimneyLarge: true }, both)).chimneyFlash === 2 * BIG);
  ok(who + 'the box ticked with no count is one', [undefined, 0, '', 'x', -2, 1.9].every((n) => price(boot(true, nbd), { hasChimneyFlash: true, chimneys: n }).chimneyFlash === CHIM));
  ok(who + 'counted but not ticked is not charged', price(boot(true, nbd), { chimneys: 2, skylights: 2 }).chimneyFlash === 0);

  // 2. Job Templates.
  const jt = (w, m) => w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_compact_home' }], { permit: false, tier: 'good', measurements: Object.assign({ rawSqft: 2000, chimneys: 0, skylights: 0 }, m) });
  const sub = (w, m) => jt(w, m).totals.subtotal;
  const gap = (w, m) => Math.round((sub(w, m) - sub(w, {})) * 100) / 100;
  ok(who + 'template roof, on: each', gap(boot(true, nbd), { chimneys: 2, skylights: 2 }) === 2 * CHIM + 2 * SKY, gap(boot(true, nbd), { chimneys: 2, skylights: 2 }));
  ok(who + 'template roof, off: once', gap(boot(false, nbd), { chimneys: 2, skylights: 2 }) === CHIM + SKY);
  const w = boot(true, nbd), pay = w.JobTemplates.buildEstimatePayload(jt(w, { chimneys: 2 }), {});
  ok(who + 'the saved estimate says which rule', pay.flashEach === true && boot(false, nbd).JobTemplates.buildEstimatePayload(jt(boot(false, nbd), {}), {}).flashEach === false);

  // 3. The Estimate Builder: saved, reopened, edited.
  const start = (x) => { const st = x.EstimateV2UI.getState(); st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'good'; st.permitNeeded = false; st.noSalesTax = true; st.scope = [{ code: 'LAB TO1', overrides: {} }, { code: 'RFG SYN', overrides: {} }]; Object.assign(st.measurements, { rawSqft: 2000, pitch: 6 }, both); };
  const save = (x) => { const T = x.EstimateV2UI._test; return T.buildSavePayload(T.effectiveEstimate(), x.EstimateV2UI.getState()); };
  const saved = (each) => { const x = boot(each, nbd); start(x); return save(x); };
  const now = saved(true), was = saved(false);
  ok(who + 'builder: the difference is the extra ones', Math.round(now.subtotal - was.subtotal) === CHIM + 2 * SKY && now.flashEach === true && was.flashEach === false, [now.subtotal, was.subtotal]);
  const edited = (each, doc) => { const x = boot(each, nbd); x._estimates = [Object.assign({ id: 'e1' }, doc)]; x.EstimateV2UI._test.rehydrateFromSaved('e1'); x.EstimateV2UI.getState()._reopenedClean = false; return save(x); };
  const noStamp = Object.assign({}, was); delete noStamp.flashEach;
  ok(who + 'one saved before keeps one charge after an edit', edited(true, was).grandTotal === was.grandTotal && edited(true, noStamp).grandTotal === was.grandTotal);
  ok(who + 'one saved with each keeps each if the box is cleared', edited(false, now).grandTotal === now.grandTotal && edited(false, now).flashEach === true);
}

// 4. The tick box in Settings.
{
  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: {} } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  win._templatePricingFill(win._companyProfile);
  const b = made.cp_pricing_flashingEach;
  ok('settings: one box, clear, and a save stores nothing', !!b && b.checked === false && !('flashingEach' in win._templatePricingRead()));
  b.checked = true;
  ok('ticked, it is saved', win._templatePricingRead().flashingEach === true);
  win._companyProfile = { pricing: { flashingEach: true } }; win._templatePricingFill(win._companyProfile);
  ok('shown ticked again, and cleared it is saved off', b.checked === true && (b.checked = false, win._templatePricingRead().flashingEach === false));
}

console.log((failed ? 'FAIL' : 'PASS') + ' flashing-each: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
