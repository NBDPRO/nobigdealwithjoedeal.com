/**
 * tests/owner-prices-roof-2026-12-31.test.js — two roofs NBD Pro stops on, so the
 * owner prices them himself (Joe, 2026-12-31).
 *
 *   house  under the small-roof minimum with the flat dumpster and delivery fees, on a
 *          job over 25 squares in all (house, garage, low-slope section)
 *   low    a two-ply low-slope roof with no shingle roof, under that minimum before tax
 *
 * Stopped = not previewed, saved or sent until an owner or admin types a price. Both run
 * only with the new roof pricing on (whole squares or a dumpster price by size; the
 * low-slope box). The builder has no such price, so it sends the rep to Job Templates.
 *
 * Every dollar figure is INVENTED. Zero deps.
 * Run: node tests/owner-prices-roof-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const MIN = 7000, DUMP = 210, DEL = 55, HOUSE = 'jt_fr_asphalt_good', GARAGE = 'jt_fr_garage', LOW = 'jt_sp_modbit_lowslope';
const ALL = { wholeSquares: true, lowSlopeAllIn: true, bigRoofHaul: { over25: 480, over40: 730 } };
function boot(rules, nbd, role) {
  const w = world(nbd !== false);
  w._companyProfile = Object.assign({}, w._companyProfile, { pricing: Object.assign({ dumpFee: DUMP, addonPrices: { matDelivery: DEL }, smallRoofMinimum: { underSq: 20, amount: MIN } }, rules === undefined ? ALL : rules) });
  w._companyProfileLoaded = true;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'margin-floor.js'), 'utf8'), { window: w, document: w.document, console, Math, Number, JSON, Promise });
  w.NBDTenantRules.isPlatformTenant = () => nbd !== false;
  w._user = { uid: 'u1' };
  w._userClaims = Object.assign({}, w._userClaims, role ? { role, companyId: 'c1' } : { owner: true });
  return w;
}
const lowAt = boot().JobTemplates.get(LOW).items.findIndex((i) => i.code === 'RFG MOD-BIT');
const sel = (ids, low) => ids.map((id) => id === LOW ? { templateId: LOW, itemChoices: low ? { [lowAt]: { include: true, qty: low } } : undefined } : { templateId: id });
const base = (sqft, more) => { const m = Object.assign({ rawSqft: sqft, pitch: 6, eaveLf: 40, rakeLf: 20, pipes: 1, chimneys: 0, skylights: 0, garagePitch: 6 }, more); return { taxOn: false, permit: false, tier: 'good', measurements: m, measTyped: m }; };
const quote = (w, ids, sqft, more, low, own) => w.JobTemplates.resolveSelection(sel(ids, low), Object.assign(base(sqft, more), own ? { ownPrice: own } : {}));
const stop = (w, r) => w.JobTemplates.ratesStop(r);
const w = boot(), BIGGARAGE = { garageSqft: 2200 };

// 1. A small house on a big job.
{
  const r = quote(w, [HOUSE, GARAGE], 150, BIGGARAGE);
  ok('a 2-square house beside a 26-square garage stops', r.perSq.sq === 2 && r.garageBilledSq > 23 && /over 25 squares, gets your own price/.test(stop(w, r)), [r.perSq.sq, r.garageBilledSq, stop(w, r)]);
  ok('a small house alone, or with a small garage, takes the minimum as before', [quote(w, [HOUSE], 600), quote(w, [HOUSE, GARAGE], 600, { garageSqft: 400 })].every((q) => stop(w, q) === '' && q.ownPrice === null && q.perSq.subtotal === MIN));
  const edge = (sqft, garage) => { const q = quote(w, [HOUSE, GARAGE], sqft, { garageSqft: garage }); return [q.perSq.sq + q.garageBilledSq, stop(w, q) !== '']; };
  const waste = w.EstimateBuilderV2.calculatePerSq({ tier: 'good', mode: 'cash', pitch: '6/12', rawSqft: 1000 }).waste, sq = (n) => (n - 0.2) * 100 / waste;
  ok('25 squares in all is not over 25, and 26 is', JSON.stringify([edge(sq(5), sq(20)), edge(sq(5), sq(21))]) === '[[25,false],[26,true]]', [edge(sq(5), sq(20)), edge(sq(5), sq(21))]);
  const near = quote(w, [HOUSE, GARAGE], sq(19), { garageSqft: sq(20) });
  ok('a house over the minimum with the flat fees is priced as usual', near.perSq.subtotal > MIN && stop(w, near) === '', near.perSq.subtotal);
  // The bigger dumpster alone must not carry a house over the minimum: it is judged at the flat fees.
  const rate = quote(w, [HOUSE, GARAGE], sq(19), { garageSqft: sq(20) }).perSq.rate, tight = boot(Object.assign({}, ALL, { smallRoofMinimum: { underSq: 20, amount: 19 * rate + DUMP + DEL + 100 } }));
  const t = quote(tight, [HOUSE, GARAGE], sq(19), { garageSqft: sq(20) });
  ok('...judged at the flat fees, not the bigger dumpster', stop(tight, t) !== '', [t.perSq.subtotal, 19 * rate + DUMP + DEL]);
  for (const ids of [[HOUSE, LOW], [LOW, HOUSE]]) ok(ids[0] + ' first: a low-slope section counts toward the 25 squares', stop(w, quote(w, ids, 600, {}, 20)) !== '' && stop(w, quote(w, ids, 600, {}, 10)) === '');
}

// 2. A low-slope roof on its own.
{
  for (const [sqft, stopped] of [[100, true], [300, true], [6000, false]]) {
    const r = quote(w, [LOW], sqft);
    ok(sqft + ' sq ft of low-slope alone ' + (stopped ? 'stops' : 'is priced'), (stop(w, r) !== '') === stopped && (r.totals.subtotal < MIN) === stopped && (!stopped || /low-slope roof on its own/.test(stop(w, r))), [r.totals.subtotal, stop(w, r)]);
  }
  ok('before tax: tax does not carry it over', (() => { const o = Object.assign(base(300), { taxOn: true, county: 'warren-oh' }); w._companyProfile.pricing.smallRoofMinimum.amount = Math.ceil(w.JobTemplates.resolveSelection(sel([LOW]), o).totals.subtotal) + 1; const r = w.JobTemplates.resolveSelection(sel([LOW]), o); w._companyProfile.pricing.smallRoofMinimum.amount = MIN; return r.totals.total > r.totals.subtotal + 1 && r.ownPrice.kind === 'low'; })());
  ok('other work on the quote does not carry it over', stop(w, quote(w, [LOW, 'jt_sp_epdm_flat_full'], 300)) !== '');
  ok('beside a shingle roof it is part of a bigger job', stop(w, quote(w, [HOUSE, LOW], 2000, {}, 2)) === '');
}

// 3. His price clears it, for that roof at that size.
{
  const r = quote(w, [HOUSE, GARAGE], 150, BIGGARAGE), own = { key: r.ownPrice.key, amount: 4321 }, p = quote(w, [HOUSE, GARAGE], 150, BIGGARAGE, 0, own);
  const pkg = (q) => q.lines.filter((l) => /^JT PKG-/.test(l.code) && !/GARAGE/.test(l.code))[0].fixedRetail;
  ok('house: his price is the house\'s price, and the garage keeps its own', stop(w, p) === '' && pkg(p) === 4321 && p.garageRetail === r.garageRetail && Math.abs(p.totals.subtotal - 4321 - p.garageRetail) < 0.011, [stop(w, p), pkg(p), p.totals.subtotal, p.garageRetail]);
  ok('another size or package asks again', [quote(w, [HOUSE, GARAGE], 400, BIGGARAGE, 0, own), w.JobTemplates.resolveSelection(sel([HOUSE, GARAGE]), Object.assign(base(150, BIGGARAGE), { tier: 'best', ownPrice: own }))].every((q) => stop(w, q) !== ''));
  ok('0, blank or a word is not a price', [0, '', 'x', null, -5].every((amount) => stop(w, quote(w, [HOUSE, GARAGE], 150, BIGGARAGE, 0, { key: own.key, amount })) !== ''));
  for (const role of ['sales_rep', 'manager', 'viewer']) { const v = boot(undefined, true, role); ok('a ' + role + ' cannot type it', stop(v, quote(v, [HOUSE, GARAGE], 150, BIGGARAGE, 0, own)) !== ''); }
  ok('a company admin can', (() => { const v = boot(undefined, true, 'company_admin'); return stop(v, quote(v, [HOUSE, GARAGE], 150, BIGGARAGE, 0, own)) === ''; })());
  const l = quote(w, [LOW], 300), mine = { key: l.ownPrice.key, amount: 5000 }, q = quote(w, [LOW], 300, {}, 0, mine);
  const doc = w.JobTemplates.buildEstimatePayload(q, {}), rows = w.NBDCustomerEstimateRows.buildDisplayRows(doc);
  ok('low-slope: his price is the whole job, to the cent', stop(w, q) === '' && q.totals.subtotal === 5000 && q.totals.total === 5000, q.totals);
  ok('...and the customer copy adds up to it', Math.round(rows.reduce((s, x) => s + x.total, 0) * 100) === 500000 && doc.ownPriced === true, rows.map((x) => [x.desc, x.total]));
  ok('a price for one roof does not clear the other', stop(w, quote(w, [HOUSE, GARAGE], 150, BIGGARAGE, 0, mine)) !== '');
  ok('an ordinary estimate says nothing about it', !('ownPriced' in w.JobTemplates.buildEstimatePayload(quote(w, [HOUSE], 2000), {})));
}

// 4. Off, or not this company's rule: nothing stops.
{
  const none = (x) => [quote(x, [HOUSE, GARAGE], 150, BIGGARAGE), quote(x, [LOW], 100), quote(x, [LOW], 300)].every((r) => stop(x, r) === '' && r.ownPrice === null);
  ok('with every new price off, nothing stops', none(boot({})));
  ok('another company is not held to it', none(boot(undefined, false)));
  ok('with no small-roof minimum there is nothing to be under', none(boot(Object.assign({}, ALL, { smallRoofMinimum: null }))));
  ok('a dumpster price by size alone, or whole squares alone, brings the house rule', [{ bigRoofHaul: ALL.bigRoofHaul }, { wholeSquares: true }].every((o) => { const x = boot(o); return stop(x, quote(x, [HOUSE, GARAGE], 150, BIGGARAGE)) !== '' && stop(x, quote(x, [LOW], 300)) === ''; }));
  ok('an insurance scope is not stopped', (() => { const r = w.JobTemplates.resolveSelection(sel([LOW]), Object.assign(base(300), { jobMode: 'insurance' })); return stop(w, r) === ''; })());
}

// 5. Save, the screen and the builder.
(async () => {
  const refuse = async (x, ids, o) => { let saved = 0; x._saveEstimate = async () => { saved++; return 'id'; }; try { await x.JobTemplates.createEstimate(sel(ids), Object.assign({ allowUnpriced: true, allowBelowFloor: true }, o)); return ['saved', saved]; } catch (e) { return [e.ratesOff || String(e.message), saved]; } };
  const no = await refuse(w, [HOUSE, GARAGE], base(150, BIGGARAGE)), low = await refuse(w, [LOW], base(300));
  ok('saving is refused, and nothing is written', /gets your own price/.test(no[0]) && no[1] === 0 && /gets your own price/.test(low[0]) && low[1] === 0, [no, low]);
  const key = quote(w, [LOW], 300).ownPrice.key, yes = await refuse(w, [LOW], Object.assign(base(300), { ownPrice: { key, amount: 5000 } }));
  ok('with his price it saves', yes[0] === 'saved' && yes[1] === 1, yes);

  const T = w.EstimateV2UI._test, open = (doc, change) => { w._estimates = [Object.assign({ id: 'e1' }, doc)]; T.rehydrateFromSaved('e1'); const st = w.EstimateV2UI.getState(); if (change) { st._reopenedClean = false; change(st); } return w.EstimateV2UI.ratesStop(); };
  const save = (ids, o, n) => w.JobTemplates.buildEstimatePayload(w.JobTemplates.resolveSelection(sel(ids, n), o), {});
  const flat = save([LOW], base(1040)), pkg = save([HOUSE], base(2000)), both = save([HOUSE, LOW], base(1500), 3);
  w._companyProfile.pricing.smallRoofMinimum.amount = 1000;
  const grow = (st) => { st.measurements.rawSqft = 3000; };
  ok('a saved low-slope estimate made bigger stops, so 12 squares\' dumpster never prices 35', open(flat, grow).includes('the roof size changed') && open(flat, (st) => { st.scope.find((x) => x.code === 'RFG MOD-BIT').overrides.qty = 35; }).includes('the roof size changed'), open(flat, grow));
  ok('...and so does a shingle package priced by whole squares, alone or beside it', open(pkg, grow).includes('the roof size changed') && open(both, grow).includes('the roof size changed') && open(both, (st) => { st.scope.find((x) => x.code === 'RFG MOD-BIT').overrides.qty = 9; }).includes('the roof size changed'));
  ok('...another layer of old roofing too', open(flat, (st) => { st.measurements.tearOffLayers = 3; }).includes('the roof size changed'));
  ok('opened, or edited without a new size, it does not', open(flat) === '' && open(flat, () => {}) === '' && open(pkg, (st) => { st.scope.pop(); }) === '' && open(both, () => {}) === '');
  ok('put back to its own size, it goes on', open(flat, (st) => { st.measurements.rawSqft = 3000; st.measurements.rawSqft = 1040; }) === '');
  w._companyProfile.pricing.smallRoofMinimum.amount = MIN + 100000;
  ok('a low-slope estimate edited under the minimum stops, unless he priced it', /low-slope roof on its own/.test(open(flat, () => {})) && open(flat) === '' && open(Object.assign({}, flat, { ownPriced: true }), () => {}) === '');
  w._companyProfile.pricing.smallRoofMinimum.amount = MIN;
  const mine = save([LOW], Object.assign(base(300), { ownPrice: { key, amount: 5000 } }));
  open(mine, () => {});
  const again = T.buildSavePayload(T.effectiveEstimate(), w.EstimateV2UI.getState());
  ok('saved again from the builder, his price holds', again.ownPriced === true && again.grandTotal === 5000, [again.ownPriced, again.grandTotal]);
  const old = Object.assign({}, pkg, { minSqRule: 1 });
  ok('a package saved before whole squares edits as it always did', open(old, grow) === '');
  w.EstimateV2UI.clearScope();
  ok('a cleared builder forgets the old roof', w.EstimateV2UI.getState().measurements.jtKey === undefined);

  // The box on the Job Templates screen.
  const UI = fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'job-templates-ui.js'), 'utf8');
  const host = { dataset: {}, innerHTML: '' };
  const src = /  function paintOwnPrice\(res\) \{[\s\S]*?\n  \}\n/.exec(UI)[0];
  const paint = (win) => new Function('document', 'window', 'esc', src + 'return paintOwnPrice;')({ getElementById: () => host }, win, (v) => String(v).replace(/"/g, '&quot;'));
  const own = quote(w, [HOUSE, GARAGE], 150, BIGGARAGE).ownPrice;
  paint(w)({ ownPrice: own });
  ok('the owner gets a box for his price', /id="jtOwnPriceBox"[^>]* data-jt-action="own-price" data-id="house\|/.test(host.innerHTML) && /cannot be saved or sent/.test(host.innerHTML), host.innerHTML);
  host.innerHTML += '<!-- typing -->';
  paint(w)({ ownPrice: Object.assign({}, own, { amount: 4 }) });
  ok('...which is not drawn again while he types', /typing/.test(host.innerHTML));
  paint(w)({ ownPrice: null });
  ok('...and goes when the roof no longer needs it', host.innerHTML === '');
  paint(boot(undefined, true, 'sales_rep'))({ ownPrice: own });
  ok('a rep sees why it stopped, with no box', /owner or admin has to price it/.test(host.innerHTML) && !/<input/.test(host.innerHTML));
  ok('the screen sends the typed price with every quote, and clears it with the job', /ownPrice: state\.ownPrice/.test(UI) && /permit: null, ownPrice: null/.test(UI) && /paintOwnPrice\(res\)/.test(UI));

  console.log((failed ? 'FAIL' : 'PASS') + ' owner-prices-roof: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
