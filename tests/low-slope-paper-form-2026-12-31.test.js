/**
 * tests/low-slope-paper-form-2026-12-31.test.js — a two-ply low-slope roof priced
 * like the paper estimate form (Joe, 2026-12-31).
 *
 * companyProfile.pricing.lowSlopeAllIn, off until a company ticks it. On, a NEW
 * two-ply low-slope quote has the tear-off inside the membrane's price, bills whole
 * squares, charges the dumpster and delivery as one line at a shingle roof's two
 * fees, and does not round the total. Saved estimates, rolled roofing, insurance
 * scopes, other flat roofs and a price somebody typed are not touched.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/low-slope-paper-form-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const ID = 'jt_sp_modbit_lowslope', OFF = 1, ROOF = 2, TEAR = 'Tear off existing low-slope roofing', SAYS = TEAR + ', included with the new roof', TYPED = 40, DUMP = 210, DELIVERY = 55, HAUL = DUMP + DELIVERY;
const M = { rawSqft: 1000, pitch: 1 };
function boot(on, nbd) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({ dumpFee: DUMP, addonPrices: { matDelivery: DELIVERY } }, on === undefined ? {} : { lowSlopeAllIn: on }) });
  w._companyProfileLoaded = true;
  return w;
}
const pick = (choices, id) => [{ templateId: id || ID, itemChoices: choices || undefined }];
const price = (w, choices, over, id) => w.JobTemplates.resolveSelection(pick(choices, id), Object.assign({ taxOn: false, permit: false, measurements: M, measTyped: M }, over || {}));
const tear = (r) => r.lines.filter((l) => l.code === 'JT JTSPMODBITLOWSLOPE-1')[0];

const cents = (n) => Math.round(n * 100);
const charge = (r, l) => l.retailTotal * (1 + r.totals.overheadPct + r.totals.profitPct);   // overhead and profit in
for (const nbd of [true, false]) {
  const who = nbd ? 'NBD: ' : 'another company: ', on = boot(true, nbd), off = boot(undefined, nbd);
  const was = price(off), now = price(on);
  ok(who + 'off, the tear-off still needs a price of its own', off.JobTemplates.isUnpriced(tear(was)) && was.warnings.some((x) => /1 item need a cost/.test(x)), was.warnings);
  ok(who + 'on, it is inside the membrane\'s price', tear(now).fixedRetail === 0 && tear(now).costUnset === false && tear(now).tags.includes('in-roof-package') && !now.warnings.some((x) => /need a cost/.test(x)), [tear(now), now.warnings]);
  ok(who + 'the line says so, and off it reads as before', tear(now).name === SAYS && tear(was).name === TEAR, [tear(now).name, tear(was).name]);
  ok(who + 'and adds nothing to the total', tear(now).retailTotal === 0 && now.totals.total > 0, now.totals.total);
  ok(who + 'the crew still sees how much to tear off', tear(now).quantity === 11.5, tear(now).quantity);
  // A price typed on the line used to be the only way to save this quote: it is what the rule takes out.
  const typed = price(off, { [OFF]: { include: true, unitPriceOverride: TYPED } });
  ok(who + 'without the rule a typed tear-off price goes on top', typed.totals.subtotal > was.totals.subtotal && !off.JobTemplates.isUnpriced(tear(typed)), [typed.totals.subtotal, was.totals.subtotal]);
  // The paper form's sum: whole squares, each extra on its own line, one haul line, no rounding.
  for (const [sqft, sq] of [[300, 4], [1000, 12], [2000, 23], [3000, 35], [4000, 46]]) {
    const m = { rawSqft: sqft, pitch: 1, eaveLf: 41, rakeLf: 33, pipes: 2 }, a = price(on, null, { measurements: m, measTyped: m }), b = price(off, null, { measurements: m, measTyped: m });
    const each = (r) => (l) => charge(r, l) / l.quantity, find = (r, c) => r.lines.filter((l) => l.code === c)[0];
    const extras = ['LAB MOB', 'LAB DEMOB', 'LAB CLN-M', 'RFG DRPE-AL', 'RFG PIPE-STD'].reduce((s, c) => s + charge(b, find(b, c)), 0);
    const want = sq * each(b)(find(b, 'RFG MOD-BIT')) + extras + HAUL;
    ok(who + sqft + ' sq ft adds up as on paper', find(a, 'RFG MOD-BIT').quantity === sq && Math.abs(a.totals.total - want) < 0.02 && a.totals.total === a.totals.subtotal, [a.totals.total, want]);
    ok(who + sqft + ' sq ft: one haul line, at the shingle roof\'s two fees, with its cost behind it', a.lines.filter((l) => /^DSP|^MAT DEL|HAUL/.test(l.code)).length === 1 && find(a, 'JT HAUL').fixedRetail === HAUL && find(a, 'JT HAUL').materialTotal > 0);
    ok(who + sqft + ' sq ft: off, it is counted and rounded as before', b.totals.total % 25 === 0 && Math.abs(find(b, 'RFG MOD-BIT').quantity - sqft * 0.0115) < 1e-9 && !find(b, 'JT HAUL'), b.totals.total);
  }
}

const on = boot(true), off = boot();
// The low-slope section has its own 5 years (Joe, 2026-12-31), whatever the package.
for (const tier of ['economy', 'good', 'better', 'best', 'beyond']) {
  const doc = (w, ids) => w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId })), { tier, taxOn: false, permit: false, measurements: { rawSqft: 1000, pitch: 6 }, measTyped: { rawSqft: 1000, pitch: 6 } }), {});
  const says = (w, d) => w.NBDCustomerEstimateRows.estimateWarranty(d), line = (d) => d.rows.filter((r) => r.code === 'RFG MOD-BIT')[0].desc;
  const alone = doc(on, [ID]), beside = doc(on, ['jt_fr_compact_home', ID]), was = doc(off, [ID]), wasBeside = doc(off, ['jt_fr_compact_home', ID]);
  ok(tier + ': on its own the estimate says 5 years', says(on, alone).text === '5-year workmanship warranty.' && says(on, alone).kind === 'low_slope', says(on, alone));
  ok(tier + ': beside shingles its line says 5 years, and the shingles keep the package\'s', /, 5-year workmanship warranty on this section, rounded up/.test(line(beside)) && says(on, beside).kind === 'roof', line(beside));
  ok(tier + ': off, both read as before', says(off, was).kind === 'roof' && says(off, wasBeside).kind === 'roof' && !/warranty/.test(line(was) + line(wasBeside)));
}
{
  const w = boot(true, false), d = (ids) => w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId })), { tier: 'good', taxOn: false, permit: false, measurements: M, measTyped: M }), {});
  ok('another company promises no years of ours', !/5-year/.test(JSON.stringify(d(['jt_fr_compact_home', ID]))) && !/5-year/.test(w.NBDCustomerEstimateRows.estimateWarranty(d([ID])).text), w.NBDCustomerEstimateRows.estimateWarranty(d([ID])));
  const gut = on.JobTemplates.list().filter((t) => on.JobTemplates.warrantyKindOf(t) === 'guard_only')[0];
  const both = on.JobTemplates.buildEstimatePayload(on.JobTemplates.resolveSelection([{ templateId: ID }, { templateId: gut.id }], { tier: 'good', taxOn: false, permit: false, measurements: M, measTyped: M }), {});
  ok('with other work, each part is named with its own years', /5-year workmanship warranty on Modified Bitumen Low-Slope Roof\./.test(on.NBDCustomerEstimateRows.estimateWarranty(both).text), on.NBDCustomerEstimateRows.estimateWarranty(both).text);
}
ok('only a real yes turns it on', ['yes', 1, 'true', null, false].every((v) => { const w = boot(v); return w.JobTemplates.isUnpriced(tear(price(w))); }));
ok('a price typed on the tear-off still counts', cents(price(on, { [OFF]: { include: true, unitPriceOverride: TYPED } }).totals.subtotal - price(on).totals.subtotal) > 0);
{
  const roof = (r) => r.lines.filter((l) => l.code === 'RFG MOD-BIT')[0], items = on.JobTemplates.get(ID).items, at = (c) => items.findIndex((it) => it.code === c);
  ok('the membrane says it was rounded up, and an even roof does not', roof(price(on)).name === 'Modified Bitumen 2-Ply, rounded up from 11.5 squares including waste' && roof(price(on, null, { measurements: { rawSqft: 2000 }, measTyped: { rawSqft: 2000 } })).name === 'Modified Bitumen 2-Ply');
  ok('squares typed on the line round up too', roof(price(on, { [ROOF]: { include: true, qty: 2.5 } })).quantity === 3 && roof(price(on, { [ROOF]: { include: true, qty: 3 } })).quantity === 3);
  const taxed = price(on, null, { taxOn: true, county: 'warren-oh' }).totals;
  ok('with tax the total is the subtotal plus tax, to the cent', taxed.tax > 0 && cents(taxed.total) === cents(taxed.subtotal) + cents(taxed.tax), taxed.total);
  const hauls = (r) => r.lines.filter((l) => l.quantity > 0 && /^DSP \d|^MAT DEL|HAUL/.test(l.code)).map((l) => l.code).join();
  ok('a price or a count typed on a dumpster keeps the lines as they were', hauls(price(on, { [at('DSP 10YD')]: { include: true, qty: 2 } })) === 'MAT DEL,DSP 10YD' && hauls(price(on, { [at('MAT DEL')]: { include: true, unitPriceOverride: TYPED } })) === 'MAT DEL,DSP 10YD');
  ok('no delivery on the quote: the dumpster is charged as before', hauls(price(on, { [at('MAT DEL')]: { include: false } })) === 'DSP 10YD');
  // Beside a shingle roof there is one dumpster, the package's (Joe, 2026-12-31: "Draft the fix"). It charged two.
  const m = { rawSqft: 2000, pitch: 6, eaveLf: 120, rakeLf: 60, pipes: 3 };
  for (const ids of [['jt_fr_compact_home', ID], [ID, 'jt_fr_compact_home']]) {
    const mix = (w) => w.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId, itemChoices: templateId === ID ? { [ROOF]: { include: true, qty: 3 } } : undefined })), { taxOn: false, permit: false, tier: 'good', measurements: m, measTyped: m });
    const a = mix(on), b = mix(off);
    const pkg = (r) => r.lines.filter((l) => /^JT PKG-/.test(l.code))[0].fixedRetail, dump = (r) => r.lines.filter((l) => /^DSP|^MAT DEL|HAUL/.test(l.code) && l.retailTotal > 0).map((l) => l.code).join();
    ok(ids[0] + ' first: the low-slope section adds no second dumpster', dump(b) === 'DSP 20YD' && dump(a) === '' && pkg(a) === pkg(b) && tear(a).fixedRetail === 0, [dump(a), dump(b)]);
    ok(ids[0] + ' first: nothing else moves', cents(a.totals.subtotal) === cents(b.totals.subtotal) - cents(charge(b, b.lines.filter((l) => l.code === 'DSP 20YD' && l.retailTotal > 0)[0])), [a.totals.subtotal, b.totals.subtotal]);
    ok(ids[0] + ' first: the crew sheet still has its one dumpster', a.lines.filter((l) => /^DSP \d/.test(l.code) && l.quantity > 0).length === 1);
  }
  const three = (w, layers) => w.JobTemplates.resolveSelection([{ templateId: 'jt_fr_compact_home' }, { templateId: ID }], { taxOn: false, permit: false, tier: 'good', measurements: Object.assign({ tearOffLayers: layers }, m), measTyped: m }).lines.filter((l) => /^JT PKG-/.test(l.code))[0].fixedRetail;
  ok('a roof with three old layers keeps the second load its package charges', three(on, 3) === three(off, 3) && three(on, 3) > three(on, 1) + DUMP);
}
ok('a tear-off left off the quote stays off', tear(price(on, { [OFF]: { include: false } })) === undefined);
ok('rolled roofing is another price: its tear-off is still asked', on.JobTemplates.isUnpriced(tear(price(on, { [ROOF]: { include: true, brandCode: 'RFG ROLLED' } }))));
ok('no membrane on the quote, nothing to be inside of', on.JobTemplates.isUnpriced(tear(price(on, { [ROOF]: { include: false } }))));
ok('an insurance scope lists it as before', on.JobTemplates.isUnpriced(tear(price(on, null, { jobMode: 'insurance' }))));
for (const id of ['jt_sp_tpo_flat_full', 'jt_sp_epdm_flat_full', 'jt_rr_lowslope_patch', 'jt_fr_compact_home', 'jt_rr_pipe_boot_1']) {
  const a = price(on, null, {}, id), b = price(off, null, {}, id);
  ok(id + ' is priced as before', a.totals.total === b.totals.total && a.warnings.join() === b.warnings.join(), [a.totals.total, b.totals.total]);
}
// The build screen sends a choice for every line, prices left blank.
const all = on.JobTemplates.get(ID).items.map((it, index) => ({ index, include: true, qty: null, brandCode: null, unitPriceOverride: null, flatPrice: null }));
ok('the build screen\'s own choices work too', tear(price(on, all)).fixedRetail === 0);

// Saved, printed, reopened: the saved price holds whatever the box says later.
{
  const doc = Object.assign({ id: 'e1' }, on.JobTemplates.buildEstimatePayload(price(on), {}));
  const row = doc.rows.filter((r) => r.desc === SAYS)[0];
  ok('the saved row costs nothing and says it is included', !!row && row.fixedRetail === 0 && row.total === 0, doc.rows.map((r) => r.desc));
  const printed = on.NBDCustomerEstimateRows.buildDisplayRows(doc), line = printed.filter((r) => r.desc === SAYS)[0];
  ok('the customer copy lists it, at no charge, and still adds up', !!line && line.total === 0 && Math.round(printed.reduce((s, r) => s + r.total, 0) * 100) === Math.round(doc.grandTotal * 100), printed);
  const CHECK = require('../functions/doc-send-checks.js');
  const found = CHECK.estimateFindings({ text: 'x', rows: printed.map((r) => ({ desc: r.desc, total: '$' + r.total.toFixed(2) })), lines: [] }).filter((f) => f.code === 'zeroLine');
  ok('the check before sending does not stop on it', found.length === 0, found);
  const ES = require('../functions/crew-spanish.js');
  const PDF = fs.readFileSync(path.join(__dirname, '..', 'functions', 'crew-sheet-pdf.js'), 'utf8'), OFFICE = new RegExp(/const OFFICE_WORDS = \/(.+)\/i;/.exec(PDF)[1], 'i');
  ok('no office word on the new lines, so the crew sheet keeps them', doc.rows.filter((r) => r.wholeSq || r.desc === SAYS || r.code === 'JT HAUL').length === 3 && !doc.rows.some((r) => OFFICE.test(r.desc)), doc.rows.map((r) => r.desc));
  const mw = { document: { addEventListener() {} }, console }; mw.window = mw; vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'materials-list.js'), 'utf8'), mw);
  const ML = Object.values(mw).filter((v) => v && typeof v.buildList === 'function')[0];
  ok('the dumpster is not on the supplier\'s list', !!ML && !JSON.stringify(ML.buildList(doc.rows, () => ({}))).includes('HAUL') && JSON.stringify(ML.buildList(doc.rows, () => ({}))).includes('MOD-BIT'));
  ok('the Spanish crew sheet still knows the line', ES.name(SAYS) !== '' && ES.name(SAYS) === ES.name(TEAR));
  for (const [who, w] of [['the box still ticked', on], ['the box cleared', boot(false)]]) {
    w._estimates = [doc];
    w.EstimateV2UI._test.rehydrateFromSaved('e1');
    w.EstimateV2UI.getState()._reopenedClean = false;
    const again = w.EstimateV2UI._test.effectiveEstimate();
    ok('reopened and edited with ' + who + ', the total holds', again.total === doc.grandTotal && cents(again.total) % 2500 !== 0, [again.total, doc.grandTotal]);
    const saved = w.EstimateV2UI._test.buildSavePayload(again, w.EstimateV2UI.getState());
    ok('...and saved again it is the same estimate', saved.grandTotal === doc.grandTotal && saved.rows.some((r) => r.wholeSq === true) && saved.rows.some((r) => r.desc === 'Dumpster and delivery' && r.fixedRetail === HAUL), saved.grandTotal);
  }
  // One saved before, with a tear-off price typed on it.
  const old = Object.assign({ id: 'e2' }, off.JobTemplates.buildEstimatePayload(price(off, { [OFF]: { include: true, unitPriceOverride: TYPED } }), {}));
  const w = boot(true);
  w._estimates = [old];
  w.EstimateV2UI._test.rehydrateFromSaved('e2');
  w.EstimateV2UI.getState()._reopenedClean = false;
  ok('one saved before the box was ticked keeps its tear-off price', w.EstimateV2UI._test.effectiveEstimate().total === old.grandTotal, [w.EstimateV2UI._test.effectiveEstimate().total, old.grandTotal]);
}

// The Estimate Builder has no low-slope price, minimum or warranty of its own (Lincoln, 2026-12-31),
// so the roof stays in Job Templates, and one added there by hand is not sent.
{
  const T = (w) => w.EstimateV2UI._test, B = (w) => w.EstimateV2UI, m = { rawSqft: 1000, pitch: 1, eaveLf: 41, rakeLf: 33, pipes: 2 };
  const put = (w, sel, opts) => { const st = B(w).getState(); st.jobMode = 'cash'; st.noSalesTax = true; const r = w.JobTemplates.insertIntoV2(sel, Object.assign({ measurements: m, permit: false }, opts)); return { r, codes: st.scope.map((x) => x.code) }; };
  const a = put(boot(true), pick());
  ok('on, the builder does not take the low-slope roof, and says where to price it', a.codes.length === 0 && a.r.warnings.some((x) => /low-slope roof is priced in Job Templates/.test(x)), a);
  const c = put(boot(true), [{ templateId: 'jt_fr_compact_home' }, { templateId: ID }]);
  ok('...the shingle roof beside it still goes in', c.codes.length > 3 && !c.codes.includes('RFG MOD-BIT') && !c.codes.some((x) => /JTSPMODBITLOWSLOPE/.test(x)), c.codes);
  const was = put(boot(), pick());
  ok('off, the builder gets it as before', was.codes.includes('RFG MOD-BIT') && was.codes.some((x) => /^JT JTSPMODBITLOWSLOPE-1$/.test(x)) && !was.r.warnings.some((x) => /priced in Job Templates/.test(x)));
  ok('rolled roofing and an insurance scope still go in', put(boot(true), pick({ [ROOF]: { include: true, brandCode: 'RFG ROLLED' } })).codes.includes('RFG ROLLED') && put(boot(true), pick(), { jobMode: 'insurance' }).codes.includes('RFG MOD-BIT'));
  const hand = (w, kind, mode) => { const st = B(w).getState(); st.jobMode = mode || 'cash'; st.mode = 'line-item'; st.workKind = kind || null; st.scope = [{ code: 'RFG MOD-BIT', overrides: { qty: 3 } }]; return B(w).ratesStop(); };
  ok('added by hand it stops, except on a repair or an insurance scope', /own price and warranty\. Price it in Job Templates/.test(hand(boot(true))) && hand(boot(true), 'repair') === '' && hand(boot(true), null, 'insurance') === '', hand(boot(true)));
  ok('off, it does not stop', hand(boot()) === '');
}

// Settings draws the box with the others.
{
  const made = {}, el = (id) => (made[id] = made[id] || { id, value: '', checked: false, dataset: {}, closest: () => ({ insertAdjacentHTML(_, h) { (h.match(/<input[^>]* id="[^"]+"/g) || []).forEach((x) => el(/id="([^"]+)"/.exec(x)[1])); } }) });
  ['cp_pricing_smallRoof_underSq', 'cp_pricing_smallRoof_amount', 'cp_pricing_minHouseSq'].forEach(el);
  const win = { _companyProfile: { pricing: {} } }; win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(PRO_JS, 'template-pricing-settings.js'), 'utf8'), { window: win, document: { getElementById: (id) => made[id] || null, addEventListener() {} }, console, Promise, setTimeout });
  const b = made.cp_pricing_lowSlopeAllIn;
  ok('Settings draws the box, unticked, and a save without it stores nothing', !!b && b.checked === false && !('lowSlopeAllIn' in win._templatePricingRead()));
  b.checked = true;
  ok('ticked, it is saved on its own', win._templatePricingRead().lowSlopeAllIn === true && !('wholeSquares' in win._templatePricingRead()));
  win._companyProfile = { pricing: { lowSlopeAllIn: true } }; win._templatePricingFill(win._companyProfile);
  b.checked = false;
  ok('unticked, it is cleared', win._templatePricingRead().lowSlopeAllIn === false);
  const p = (k) => made['cp_pricing_lowSlope_' + k];
  ok('its price boxes store nothing until one is typed', !!p('sq') && !('lowSlopePrices' in win._templatePricingRead()));
  p('sq').value = '90'; p('edgeLf').value = '2.5';
  ok('typed, they are saved', JSON.stringify(win._templatePricingRead().lowSlopePrices) === '{"sq":90,"edgeLf":2.5,"boot":null,"setup":null,"cleanup":null}', win._templatePricingRead().lowSlopePrices);
  win._companyProfile = { pricing: { lowSlopePrices: { sq: 90 } } }; win._templatePricingFill(win._companyProfile);
  ok('shown again, and cleared', Number(p('sq').value) === 90 && p('edgeLf').value === '' && (p('sq').value = '', win._templatePricingRead().lowSlopePrices.sq === null));
}

// The company's own prices for the lines, before tax. The cleanup price is the cleanup and the nail sweep.
{
  const P = { sq: 90, edgeLf: 2.5, boot: 31, setup: 120, cleanup: 77 }, m = { rawSqft: 1000, pitch: 1, eaveLf: 41, rakeLf: 33, pipes: 2 };
  const w = (over, sw) => { const x = boot(sw === undefined ? true : sw); x._companyProfile.pricing.lowSlopePrices = Object.assign({}, P, over); return x; };
  const r = price(w(), null, { measurements: m, measTyped: m }), find = (q, c) => q.lines.filter((l) => l.code === c)[0], at = (c) => on.JobTemplates.get(ID).items.findIndex((it) => it.code === c);
  const edge = find(r, 'RFG DRPE-AL').quantity;
  ok('every line at the company\'s price', cents(r.totals.total) === cents(12 * P.sq + edge * P.edgeLf + 2 * P.boot + P.setup + P.cleanup + HAUL), [r.totals.total, edge]);
  ok('the two cleanup lines share one price', cents(charge(r, find(r, 'LAB DEMOB'))) === cents(P.cleanup) && find(r, 'LAB CLN-M').retailTotal === 0 && find(r, 'LAB CLN-M').tags.includes('in-roof-package'));
  ok('the costs stay behind them', find(r, 'RFG MOD-BIT').materialTotal > 0 && find(r, 'LAB MOB').laborTotal > 0);
  ok('blank keeps the catalog price', cents(charge(price(w({ boot: null, sq: '' }), null, { measurements: m, measTyped: m }), find(price(w({ boot: null }), null, { measurements: m, measTyped: m }), 'RFG PIPE-STD'))) === cents(charge(price(on, null, { measurements: m, measTyped: m }), find(price(on, null, { measurements: m, measTyped: m }), 'RFG PIPE-STD'))));
  const typed = price(w(), { [ROOF]: { include: true, unitPriceOverride: 100 }, [at('LAB CLN-M')]: { include: true, unitPriceOverride: 9 } }, { measurements: m, measTyped: m });
  ok('a price typed on a line wins', cents(charge(typed, find(typed, 'RFG MOD-BIT'))) === cents(charge(price(on, { [ROOF]: { include: true, unitPriceOverride: 100 } }), find(price(on, { [ROOF]: { include: true, unitPriceOverride: 100 } }), 'RFG MOD-BIT'))) && find(typed, 'LAB CLN-M').laborTotal === 9);
  ok('with the box off they do nothing', price(w({}, false)).totals.total === price(off).totals.total);
  ok('other jobs using the same lines are not touched', price(w(), null, {}, 'jt_sp_epdm_flat_full').totals.total === price(off, null, {}, 'jt_sp_epdm_flat_full').totals.total && price(w(), null, {}, 'jt_rr_pipe_boot_1').totals.total === price(off, null, {}, 'jt_rr_pipe_boot_1').totals.total);
  for (const ids of [['jt_fr_compact_home', ID], [ID, 'jt_fr_compact_home']]) {
    const x = w(), q = x.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId, itemChoices: templateId === ID ? { [ROOF]: { include: true, qty: 3 } } : undefined })), { taxOn: false, permit: false, tier: 'good', measurements: m, measTyped: m });
    const extra = q.lines.filter((l) => l.retailTotal > 0 && !/^JT PKG-/.test(l.code)).map((l) => l.code).sort().join();
    ok(ids[0] + ' first: setup and cleanup sit in the package, the rest is at the company\'s price', extra === 'RFG DRPE-AL,RFG MOD-BIT,RFG PIPE-STD' && cents(charge(q, q.lines.filter((l) => l.code === 'RFG MOD-BIT')[0])) === cents(3 * P.sq), extra);
  }
  const doc = Object.assign({ id: 'e9' }, w().JobTemplates.buildEstimatePayload(r, {})), x = boot(true);
  x._estimates = [doc]; x.EstimateV2UI._test.rehydrateFromSaved('e9'); x.EstimateV2UI.getState()._reopenedClean = false;
  ok('saved and reopened, the prices hold whatever Settings says later', x.EstimateV2UI._test.effectiveEstimate().total === doc.grandTotal, [x.EstimateV2UI._test.effectiveEstimate().total, doc.grandTotal]);
}

console.log((failed ? 'FAIL' : 'PASS') + ' low-slope-paper-form: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
