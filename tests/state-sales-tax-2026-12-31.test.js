/**
 * tests/state-sales-tax-2026-12-31.test.js — sales tax by the state the job is in
 * (Joe, 2026-12-31), until his CPA confirms.
 *
 * companyProfile.pricing.stateTax { OH, KY }, empty until a company types a rate.
 * It is the rule for NEW estimates, by the job's address, ahead of every county
 * rate. A saved estimate keeps its own tax. Insurance and "no sales tax" stay at 0.
 *
 * The rates here are INVENTED test values. Zero deps.
 * Run: node tests/state-sales-tax-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const LAW = require('../functions/ky-insurance-law.js');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const OH = 0.04, KY = 0.03;
const A = { oh: '1 Main St, Cincinnati, OH 45202', ky: '1 Main St, Covington, KY 41011', in: '1 Main St, Lawrenceburg, IN 47025', none: '1 Main St', blank: '' };
function boot(tax, more, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({}, tax ? { stateTax: tax } : {}, more || {}) });
  w._companyProfileLoaded = true;
  w.NBDJurisdiction = LAW;
  return w;
}
const cents = (n) => Math.round(n * 100);
const RATES = { OH, KY };

// 1. Which rate a job gets.
{
  const B = boot(RATES).EstimateBuilderV2, of = (a, c, s) => { const t = B.stateTaxFor(a, c, s); return t && t.state + ' ' + t.rate; };
  ok('Ohio and Kentucky by the address', of(A.oh, '') === 'OH 0.04' && of(A.ky, '') === 'KY 0.03');
  ok('the address wins over the county picked', of(A.ky, 'hamilton-oh') === 'KY 0.03');
  ok('no state in the address: the county says which', of(A.none, 'kenton-ky') === 'KY 0.03' && of(A.blank, 'butler-oh') === 'OH 0.04');
  ok('no state at all, or another state: nothing is guessed', of(A.none, '') === null && of(A.in, 'hamilton-oh') === null);
  ok('one rate set leaves the other state by county', boot({ OH, KY: null }).EstimateBuilderV2.stateTaxFor(A.ky, '') === null);
  ok('0 is a real rate; a percent, a blank or a word is not', boot({ OH: 0 }).EstimateBuilderV2.stateTaxFor(A.oh, '').rate === 0 && [6.5, '', null, 'x', -1].every((v) => boot({ OH: v }).EstimateBuilderV2.stateTaxFor(A.oh, '') === null));
}

// 2. No company number set elsewhere can quietly win: county rates, a custom place, the fallback, this device.
{
  const loud = { countyTax: { 'hamilton-oh': 0.2, 'kenton-ky': 0.2 }, fallbackTaxRate: 0.2, customJurisdictions: { 'custom-x': { name: 'X', cost: 1, rate: 0.2 } } };
  const w = boot(RATES, loud), B = w.EstimateBuilderV2;
  B.saveSettings && B.saveSettings(Object.assign({}, B.loadSettings(), { countyTax: { 'hamilton-oh': 0.2 }, fallbackTaxRate: 0.2 }));
  const jt = (addr, county) => w.JobTemplates.resolveSelection([{ templateId: 'jt_rr_pipe_boot_1' }], { taxOn: true, permit: false, addr, county }).totals.taxRate;
  ok('Job Templates charges the state rate whatever the county settings say', jt(A.oh, 'hamilton-oh') === OH && jt(A.oh, 'custom-x') === OH && jt(A.oh, '') === OH && jt(A.ky, 'kenton-ky') === KY);
  ok('with no rate typed, the county settings apply as before', boot(null, loud).JobTemplates.resolveSelection([{ templateId: 'jt_rr_pipe_boot_1' }], { taxOn: true, permit: false, addr: A.oh, county: 'hamilton-oh' }).totals.taxRate === 0.2);
}

// 3. The Estimate Builder: a roof by the square and by the line, saved, reopened.
for (const nbd of [true, false]) for (const mode of ['per-sq', 'line-item']) {
  const who = (nbd ? 'NBD, ' : 'another company, ') + mode + ': ';
  const start = (w, address, county) => {
    const st = w.EstimateV2UI.getState();
    st.mode = mode; st.jobMode = 'cash'; st.tier = 'good'; st.county = county || ''; st.permitNeeded = false; st.noSalesTax = false;
    st.scope = [{ code: 'LAB TO1', overrides: {} }, { code: 'RFG SYN', overrides: {} }];
    st.customer = Object.assign({}, st.customer, { address });
    Object.assign(st.measurements, { rawSqft: 2000, pitch: 6 });
    return st;
  };
  const save = (w) => { const T = w.EstimateV2UI._test; return T.buildSavePayload(T.effectiveEstimate(), w.EstimateV2UI.getState()); };
  const w = boot(RATES, null, nbd), off = boot(null, null, nbd);
  const st = start(w, A.oh, 'hamilton-oh'); start(off, A.oh, 'hamilton-oh');
  const doc = save(w), was = save(off);
  ok(who + 'an Ohio job is taxed at the Ohio rate, and the estimate remembers it', doc.taxRate === OH && cents(doc.tax) === Math.round(cents(doc.subtotal) * OH) && doc.stateTax.state === 'OH' && doc.stateTax.rate === OH, [doc.taxRate, doc.stateTax]);
  ok(who + 'the price before tax does not move', doc.subtotal === was.subtotal && was.stateTax === null && was.taxRate !== OH, [doc.subtotal, was.subtotal, was.taxRate]);
  st.customer.address = A.ky;
  ok(who + 'a Kentucky address changes it, county or not', save(w).taxRate === KY && (st.county = '', save(w).taxRate === KY));
  st.jobMode = 'insurance';
  ok(who + 'insurance stays at no tax', save(w).tax === 0);
  st.jobMode = 'cash'; st.noSalesTax = true;
  ok(who + '"no sales tax" stays at no tax', save(w).tax === 0);

  const reopen = (x, d) => { x._estimates = [Object.assign({ id: 'e1' }, d)]; x.EstimateV2UI._test.rehydrateFromSaved('e1'); x.EstimateV2UI.getState()._reopenedClean = false; const s = x.EstimateV2UI.getState(); s.customer = Object.assign({}, s.customer, { address: s.customer && s.customer.address || A.oh }); return save(x); };
  ok(who + 'one saved before the rates were typed keeps its county tax', reopen(boot(RATES, null, nbd), was).taxRate === was.taxRate && reopen(boot(RATES, null, nbd), was).grandTotal === was.grandTotal);
  // Saved with no state in the address: the rate waits for the state, it does not stick to the county.
  const nw = boot(RATES, null, nbd); start(nw, A.none, '');
  const open = save(nw), fixed = (addr, x) => { x._estimates = [Object.assign({ id: 'e1' }, open)]; x.EstimateV2UI._test.rehydrateFromSaved('e1'); const s = x.EstimateV2UI.getState(); s._reopenedClean = false; s.customer = Object.assign({}, s.customer, { address: addr }); return save(x); };
  ok(who + 'saved with no state, then the address is fixed: that state\'s rate', open.stateTax.state === '' && fixed(A.oh, boot(RATES, null, nbd)).taxRate === OH && fixed(A.ky, boot(RATES, null, nbd)).taxRate === KY && fixed(A.none, boot(RATES, null, nbd)).grandTotal === open.grandTotal, [open.stateTax, fixed(A.oh, boot(RATES, null, nbd)).taxRate]);
  const noStamp = Object.assign({}, was); delete noStamp.stateTax;
  ok(who + 'so does one saved before this existed', reopen(boot(RATES, null, nbd), noStamp).grandTotal === was.grandTotal);
  ok(who + 'one saved with a state rate keeps it when the company changes or clears the rate', [{ OH: 0.09, KY: 0.09 }, null].every((t) => { const r = reopen(boot(t, null, nbd), doc); return r.grandTotal === doc.grandTotal && r.stateTax.rate === OH; }));
}

// 4. Job Templates: the tick box still decides, and the saved estimate carries the rate.
{
  const w = boot(RATES), sel = (o) => w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_compact_home' }], Object.assign({ permit: false, tier: 'good', measurements: { rawSqft: 2000 } }, o));
  const on = sel({ taxOn: true, addr: A.ky }), off = sel({ taxOn: false, addr: A.ky }), none = sel({ taxOn: true, addr: A.none });
  ok('ticked: the state rate', on.totals.taxRate === KY && !on.warnings.some((x) => /Sales tax goes by the state/.test(x)));
  ok('not ticked: no tax', off.totals.tax === 0 && off.totals.taxRate === 0);
  ok('no state on the job: the rep is told', none.warnings.some((x) => /Sales tax goes by the state/.test(x)));
  ok('insurance: none', sel({ taxOn: true, addr: A.ky, jobMode: 'insurance' }).totals.tax === 0);
  ok('the saved estimate carries the state and rate', w.JobTemplates.buildEstimatePayload(on, {}).stateTax.rate === KY && boot().JobTemplates.buildEstimatePayload(boot().JobTemplates.resolveSelection([{ templateId: 'jt_rr_pipe_boot_1' }], { addr: A.oh }), {}).stateTax === null);
}

// 4b. A flat-price line on a roof package (a new skylight) is taxed with the roof (Joe, 2026-12-31: "Draft both").
{
  const FLAT = 1234.5;
  const roof = (tax, county) => { const w = boot(tax), st = w.EstimateV2UI.getState(); st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'good'; st.permitNeeded = false; st.noSalesTax = false; st.county = county || ''; st.scope = [{ code: 'LAB TO1', overrides: {} }, { code: 'RFG SYN', overrides: {} }]; st.customer = Object.assign({}, st.customer, { address: A.oh }); Object.assign(st.measurements, { rawSqft: 2000, pitch: 6 }); return w; };
  const save = (w) => { const T = w.EstimateV2UI._test, e = T.effectiveEstimate(); return Object.assign(T.buildSavePayload(e, w.EstimateV2UI.getState()), { _e: e }); };
  const add = (w, o) => { w.EstimateV2UI.addCustomLine(Object.assign({ desc: 'New skylight, installed', amount: FLAT, cost: 400 }, o)); return w; };
  const bare = save(roof(RATES)), with1 = save(add(roof(RATES))), t = Math.round(cents(FLAT) * OH);
  ok('the line is taxed at the state rate, on every package\'s price', cents(with1.tax) - cents(bare.tax) === t && cents(with1.grandTotal) - cents(bare.grandTotal) === cents(FLAT) + t && Object.keys(bare.prices).length === 5 && Object.keys(bare.prices).every((k) => cents(with1.prices[k]) - cents(bare.prices[k]) === cents(FLAT) + t), [with1.tax, bare.tax]);
  ok('the customer\'s row is one price, with no cost on it', JSON.stringify(with1.rows.filter((r) => /skylight/i.test(r.desc)).map((r) => [r.total, r.materialCostPerUnit, r.laborCostPerUnit])) === '[[1234.5,null,null]]');
  const cBare = save(roof(null, 'hamilton-oh')), c1 = save(add(roof(null, 'hamilton-oh')));
  ok('by county it carries no tax, as before', c1.tax === cBare.tax && cents(c1.grandTotal) - cents(cBare.grandTotal) === cents(FLAT));
  const off = add(roof(RATES)); off.EstimateV2UI.getState().noSalesTax = true;
  ok('"no sales tax" leaves it untaxed', save(off).tax === 0);
  const again = (doc) => { const w = boot(RATES); w._estimates = [Object.assign({ id: 'e1' }, doc)]; w.EstimateV2UI._test.rehydrateFromSaved('e1'); const s = w.EstimateV2UI.getState(); s._reopenedClean = false; s.customer = Object.assign({}, s.customer, { address: A.oh }); return save(w); };
  ok('reopened and edited: a saved one keeps its tax, with and without the rule', again(with1).grandTotal === with1.grandTotal && again(c1).grandTotal === c1.grandTotal, [again(with1).grandTotal, with1.grandTotal, again(c1).grandTotal, c1.grandTotal]);
  const fee = roof(RATES); fee.EstimateV2UI.getState().passThru = [{ code: 'SVC MEASURE-RPT', desc: 'Report', amount: 75, source: 'measurement' }];
  ok('a fee passed on at face is not taxed', save(fee).tax === bare.tax);
  const opt = save(add(roof(RATES), { optional: true }));
  ok('an optional line shows its tax and stays out of the total', opt.grandTotal === bare.grandTotal && opt._e.optionalTaxCents === t, [opt._e.optionalTaxCents, t]);
}

// 5. Settings draws two boxes, blank until used.
{
  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: {} } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  win._templatePricingFill(win._companyProfile);
  const oh = made.cp_pricing_stateTax_OH, ky = made.cp_pricing_stateTax_KY;
  ok('two blank boxes, and a save without them stores nothing', !!oh && !!ky && oh.value === '' && !('stateTax' in win._templatePricingRead()));
  oh.value = '4.25'; ky.value = '3';
  ok('typed as a percent, stored as a rate', JSON.stringify(win._templatePricingRead().stateTax) === '{"OH":0.0425,"KY":0.03}', win._templatePricingRead());
  win._companyProfile = { pricing: { stateTax: { OH: 0.0425, KY: 0.03 } } }; win._templatePricingFill(win._companyProfile);
  ok('shown again as a percent', Number(oh.value) === 4.25 && Number(ky.value) === 3);
  oh.value = ''; ky.value = '';
  ok('blanked, they are cleared', JSON.stringify(win._templatePricingRead().stateTax) === '{"OH":null,"KY":null}');
}

console.log((failed ? 'FAIL' : 'PASS') + ' state-sales-tax: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
