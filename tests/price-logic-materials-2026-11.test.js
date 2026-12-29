/**
 * tests/price-logic-materials-2026-11.test.js
 *
 * Slice 7 of live supplier pricing (Jo, 2026-11-18): the materials list reads the
 * company's own supplier prices.
 *
 *   - which library products an estimate line can be (catalog sub-category and,
 *     for underlayment, the code); an unlisted sub is never priced
 *   - a line is priced only when exactly ONE of those products has a supplier item
 *     linked: none is 'not_linked', more than one is 'ambiguous', never a guess
 *   - the store: the supplier whose account names the product's category as usual,
 *     else the cheapest fresh price; a stale price never counts
 *   - the quantity: whole purchase units from the item's confirmed pack size, rounded
 *     up (an item packed differently from the list's own rule gives its own count)
 *   - the estimate unit must be the product's unit
 *   - the list regrouped by the company's own suppliers, no hard-coded store name,
 *     and the copied text still carries no price
 *
 * Every price is synthetic (a multiple of 1111), suppliers are fictional and every
 * SKU starts TEST-. tests/price-fixture-privacy.test.js scans this file.
 *
 * Run: node tests/price-logic-materials-2026-11.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'functions', 'price-logic.js'));
const DAY = 86400000;
const NOW = Date.UTC(2026, 10, 18, 15, 0, 0);

const PRODUCTS = [
  { id: 'shingle_001', category: 'roofing_shingles', section: 'Architectural', unit: 'SQ' },
  { id: 'shingle_002', category: 'roofing_shingles', section: 'Architectural', unit: 'SQ' },
  { id: 'shingle_009', category: 'roofing_shingles', section: 'Architectural', unit: 'SQ', isActive: false },
  { id: 'under_001', category: 'roofing_underlayment', section: 'Synthetic', unit: 'SQ' },
  { id: 'under_006', category: 'roofing_underlayment', section: 'Ice & Water', unit: 'SQ' },
  { id: 'flash_003', category: 'roofing_flashing', section: 'Drip Edge', unit: 'LF' },
];
const pack = (purchaseUnit, catalogUnit, num, den) => ({ purchaseUnit, catalogUnit, num, den, status: 'known', basis: 'owner_entered', verified: true });
function offer(id, supplierId, productId, p, cm, daysAgo, extra) {
  return Object.assign({ id, supplierId, sku: 'TEST-' + id, productId, active: true, pack: p,
    latest: { bestComparable: { obsId: 'o_' + id, kind: 'paid', catalogMicros: cm, taxIncluded: false, observedAtMs: NOW - daysAgo * DAY, validThroughMs: null, compare: true, attested: true } } }, extra || {});
}
const ACCOUNTS = [{ supplierId: 'other_testco', label: 'Testco Supply', type: 'distributor', active: true, preferredFor: [] }, { supplierId: 'other_exampledepot', label: 'Example Depot', type: 'retail', active: true }];

console.log('\nWhich products a line can be');
{
  const ids = (code, sub) => L.materialProductsFor(code, sub, PRODUCTS).map((p) => p.id).join(',');
  ok('an architectural shingle line: the active architectural products', ids('RFG 240-GAF-HDZ', 'shingles-arch') === 'shingle_001,shingle_002');
  ok('underlayment by code: synthetic and ice & water go apart', ids('RFG SYN', 'underlayment') === 'under_001' && ids('RFG IWS', 'underlayment') === 'under_006' && ids('RFG XYZ', 'underlayment') === '');
  ok('drip edge, and a rake line reads as drip edge', ids('RFG DRPE-AL', 'drip-edge') === 'flash_003' && ids('RFG RAKE', 'rake') === 'flash_003');
  ok('a sub that is not listed (labor, ventilation) is never priced', ids('LAB TO1', 'labor-teardown') === '' && ids('RFG RIDG-VNT', 'ventilation') === '');
}

// The starter links, plus one company link for the synthetic line (RFG SYN is not in the starter list).
const MAP = Object.assign({}, L.lineCodeMap([]), { 'RFG SYN': 'under_001' });

console.log('\nOne line at the company\'s suppliers');
{
  const ctx = { nowMs: NOW, accounts: ACCOUNTS, taxBps: null };
  const offers = [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5)];
  const r = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 25.4, unit: 'SQ' }], PRODUCTS, offers, ctx, MAP)[0];
  ok('priced: 25.4 SQ at 3 bundles a square is 77 bundles, rounded up', r.state === 'priced' && r.buyQty === 77 && r.purchaseUnit === 'BDL' && r.supplierId === 'other_testco', r);
  ok('the line total is the per-square price times the squares bought (77 / 3), in integer micros', r.totalMicros === Math.round(66660000 * 77 / 3) && Number.isSafeInteger(r.totalMicros) && r.perPurchaseMicros === Math.round(66660000 / 3));
  const roll = L.materialsPricing([{ code: 'RFG SYN', sub: 'underlayment', qty: 23.4, unit: 'SQ' }], PRODUCTS, [offer('b', 'other_testco', 'under_001', pack('RL', 'SQ', 4, 1), 22220000, 5)], ctx, MAP)[0];
  ok('an item packed differently from the list\'s rule gives its own count: 4-square rolls, 23.4 SQ is 6 rolls', roll.state === 'priced' && roll.buyQty === 6 && roll.purchaseUnit === 'RL', roll);
  const exact = L.materialsPricing([{ code: 'RFG SYN', sub: 'underlayment', qty: 24, unit: 'SQ' }], PRODUCTS, [offer('b', 'other_testco', 'under_001', pack('RL', 'SQ', 4, 1), 22220000, 5)], ctx, MAP)[0];
  ok('an exact multiple is not bumped (24 SQ is 6 rolls)', exact.buyQty === 6);
  const piece = L.materialsPricing([{ code: 'RFG DRPE-AL', sub: 'drip-edge', qty: 170, unit: 'LF' }], PRODUCTS, [offer('c', 'other_exampledepot', 'flash_003', pack('PC', 'LF', 12, 1), 1111111, 3)], ctx, MAP)[0];
  ok('12-ft pieces: 170 LF is 15 pieces', piece.state === 'priced' && piece.buyQty === 15 && piece.purchaseUnit === 'PC', piece);

  const unit = L.materialsPricing([{ code: 'RFG DRPE-AL', sub: 'drip-edge', qty: 170, unit: 'EA' }], PRODUCTS, [offer('c', 'other_exampledepot', 'flash_003', pack('PC', 'LF', 12, 1), 1111111, 3)], ctx, MAP)[0];
  ok('the estimate unit is not the product\'s unit: not priced (unit)', unit.state === 'unit');
  const stale = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 25.4, unit: 'SQ' }], PRODUCTS, [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 61)], ctx, MAP)[0];
  ok('a paid price 61 days old does not count: no_price', stale.state === 'no_price');
  const none = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 25.4, unit: 'SQ' }], PRODUCTS, [], ctx, MAP)[0];
  ok('the linked product has no supplier item: not_linked', none.state === 'not_linked' && none.productId === 'shingle_001');
  const two = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 25.4, unit: 'SQ' }], PRODUCTS,
    [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5), offer('d', 'other_testco', 'shingle_002', pack('BDL', 'SQ', 1, 3), 55550000, 5)], ctx, MAP)[0];
  ok('two shingles with items: the GAF HDZ line prices from GAF HDZ, never the cheaper other shingle', two.state === 'priced' && two.offerId === 'a' && two.productId === 'shingle_001', two);
  const borrow = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', qty: 25.4, unit: 'SQ' }], PRODUCTS, [offer('d', 'other_testco', 'shingle_002', pack('BDL', 'SQ', 1, 3), 55550000, 5)], ctx, MAP)[0];
  ok('only another shingle has an item: the line is not priced, it never borrows that price', borrow.state === 'not_linked' && borrow.productId === 'shingle_001', borrow);
  const unlinked = L.materialsPricing([{ code: 'RFG 240-ATL', qty: 25.4, unit: 'SQ' }], PRODUCTS, [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5)], ctx, MAP)[0];
  ok('a code no product has: code_unlinked', unlinked.state === 'code_unlinked');
  const clash = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', qty: 25.4, unit: 'SQ' }], PRODUCTS, [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5)], ctx, { 'RFG 240-GAF-HDZ': null })[0];
  ok('a code two products claim: code_conflict, not priced', clash.state === 'code_conflict');
  const archived = L.materialsPricing([{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 25.4, unit: 'SQ' }], PRODUCTS,
    [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5), offer('e', 'other_testco', 'shingle_002', pack('BDL', 'SQ', 1, 3), 55550000, 5, { active: false })], ctx, MAP)[0];
  ok('an item that was removed does not count as linked', archived.state === 'priced' && archived.offerId === 'a');
}

console.log('\nEstimate codes to products');
{
  const vm2 = require('vm');
  const w2 = {}; const c2 = vm2.createContext({ window: w2, console: { log() {} } });
  vm2.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/product-data.js'), 'utf8'), c2);
  vm2.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-catalog-xactimate.js'), 'utf8'), c2);
  const ids = new Set(w2.NBD_PRODUCTS.map((p) => p.id));
  const bad = Object.keys(L.PL_LINE_STARTER).filter((c) => !w2.NBD_XACT_CATALOG.find(c) || !ids.has(L.PL_LINE_STARTER[c]));
  ok('every starter code is a real estimate code and every product a real catalog product', Object.keys(L.PL_LINE_STARTER).length === 49 && bad.length === 0, bad);
  ok('the codes left out on purpose (more than one product fits) are not in it', ['RFG SYN', 'RFG NAIL-C', 'RFG RIDG', 'RFG SKY-STD', 'RFG PWR', 'RFG SOLAR', 'RFG TURB', 'GTR GG-MESH'].every((c) => !(c in L.PL_LINE_STARTER)));
  const m0 = L.lineCodeMap([]);
  ok('no company links: the starter list as is', m0['RFG 240-GAF-HDZ'] === 'shingle_001' && m0['RFG 3T20'] === 'shingle_010' && m0['RFG 3T25'] === 'shingle_010' && !('RFG SYN' in m0));
  const own = [{ id: 'shingle_001', estimateCodes: ['RFG 240-GAF-HDZ', 'RFG 240-GAF-UHD'], estimateCodesSet: true }];
  const m1 = L.lineCodeMap(own);
  ok('a product\'s own list replaces its starter codes and adds new ones', m1['RFG 240-GAF-UHD'] === 'shingle_001' && m1['RFG 240-GAF-HDZ'] === 'shingle_001');
  const dropped = L.lineCodeMap([{ id: 'shingle_001', estimateCodes: [], estimateCodesSet: true }]);
  ok('a product that removes its starter code: that code is unlinked', !('RFG 240-GAF-HDZ' in dropped));
  const clash = L.lineCodeMap([{ id: 'shingle_002', estimateCodes: ['RFG 240-GAF-HD', 'RFG 240-GAF-HDZ'], estimateCodesSet: true }]);
  ok('two products claim one code: it maps to null (unlinked), never to either', clash['RFG 240-GAF-HDZ'] === null && clash['RFG 240-GAF-HD'] === 'shingle_002');
  ok('reset (estimateCodesSet false) uses the starter list again', L.lineCodeMap([{ id: 'shingle_001', estimateCodes: [], estimateCodesSet: false }])['RFG 240-GAF-HDZ'] === 'shingle_001');
  ok('productEstimateCodes: starter codes, or the product\'s own list', L.productEstimateCodes('shingle_010', []).sort().join() === 'RFG 3T20,RFG 3T25' && L.productEstimateCodes('shingle_001', own).join() === 'RFG 240-GAF-HDZ,RFG 240-GAF-UHD');
  const s1 = L.sanitizeEstimateCodes([' rfg  240-gaf-hdz ', 'RFG 240-GAF-HDZ', 'GTR 5K-AL']);
  ok('codes are trimmed, upper-cased and de-duplicated', s1.ok && s1.value.join('|') === 'RFG 240-GAF-HDZ|GTR 5K-AL', s1);
  ok('a code with markup or over 40 codes is refused', L.sanitizeEstimateCodes(['<b>x</b>']).ok === false && L.sanitizeEstimateCodes(new Array(41).fill(0).map((_, i) => 'RFG X' + i)).ok === false && L.sanitizeEstimateCodes('RFG X').ok === false);
}

console.log('\nCode ratios (an estimate code in another unit than its product)');
{
  ok('a typed ratio is an exact fraction by digits', JSON.stringify(L.parseRatioText('33.3')) === '{"num":333,"den":10}' && JSON.stringify(L.parseRatioText(' 10 ')) === '{"num":10,"den":1}' && JSON.stringify(L.parseRatioText('0.5')) === '{"num":1,"den":2}');
  ok('zero, a negative, an exponent or text is refused', L.parseRatioText('0') === null && L.parseRatioText('-2') === null && L.parseRatioText('1e3') === null && L.parseRatioText('ten') === null && L.parseRatioText('1.23456') === null);
  ok('a fraction reads back as short decimal text', L.ratioText({ num: 333, den: 10 }) === '33.3' && L.ratioText({ num: 10, den: 1 }) === '10' && L.ratioText({ num: 1, den: 3 }) === '0.3333');
  ok('saved ratios are checked and reduced', L.sanitizeCodeRatios({ 'RFG 15F': { num: 8, den: 2 } }).value['RFG 15F'].num === 4 && L.sanitizeCodeRatios({ 'RFG 15F': { num: 0, den: 1 } }).ok === false && L.sanitizeCodeRatios({ '<x>': { num: 1, den: 1 } }).ok === false);
  const vm3 = require('vm');
  const w3 = {}; const c3 = vm3.createContext({ window: w3, console: { log() {} } });
  vm3.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/product-data.js'), 'utf8'), c3);
  vm3.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-catalog-xactimate.js'), 'utf8'), c3);
  const mism = Object.keys(L.PL_LINE_STARTER).map((code) => [code, w3.NBD_PRODUCTS.find((p) => p.id === L.PL_LINE_STARTER[code]), w3.NBD_XACT_CATALOG.find(code).unit]).filter(([, p, u]) => u !== p.unit);
  const none = mism.filter(([, p, u]) => !L.suggestCodeRatio(p, u));
  ok('every one of the 19 starter codes in another unit gets a suggestion from its product', mism.length === 19 && none.length === 0, none.map((x) => x[0]));
  const sug = (code) => { const m = mism.find((x) => x[0] === code); return L.ratioText(L.suggestCodeRatio(m[1], m[2])); };
  ok('the suggestions read the product\'s coverage: 9.06 squares a TAMKO roll, 25 ft a bundle, 32 sq ft a sheet, 100 pieces a box', sug('RFG SYN-TAMKO') === '9.06' && sug('RFG RIDG-ARC') === '25' && sug('RFG OSB716') === '32' && sug('RFG STPF-AL') === '100' && sug('RFG RIDG-TAMKO') === '33.3');
  ok('no suggestion when the units match or the product says nothing', L.suggestCodeRatio({ unit: 'SQ', coverage: { bundlesPerSq: 3 } }, 'SQ') === null && L.suggestCodeRatio({ unit: 'EA', coverage: null }, 'SF') === null);
  const links = [{ id: 'under_001', codeRatios: { 'RFG SYN': { num: 10, den: 1 } } }];
  ok('ratios are read from the product that holds them', L.lineCodeRatios(links)['RFG SYN'].num === 10 && L.lineCodeRatios(links)['RFG SYN'].productId === 'under_001');
  const rollProduct = [{ id: 'under_001', category: 'roofing_underlayment', section: 'Synthetic', unit: 'RL' }];
  const rollOffer = [offer('r', 'other_testco', 'under_001', pack('RL', 'RL', 1, 1), 44440000, 5)];
  const line = [{ code: 'RFG SYN', qty: 23.4, unit: 'SQ' }];
  const ctx = { nowMs: NOW, accounts: ACCOUNTS, taxBps: null };
  const noRatio = L.materialsPricing(line, rollProduct, rollOffer, ctx, { 'RFG SYN': 'under_001' })[0];
  ok('without a saved ratio a line in squares against a product per roll is not priced (unit)', noRatio.state === 'unit');
  const withRatio = L.materialsPricing(line, rollProduct, rollOffer, ctx, { 'RFG SYN': 'under_001' }, L.lineCodeRatios(links))[0];
  ok('with 1 roll = 10 squares: 23.4 SQ is 3 rolls, priced per roll, and the ratio is reported', withRatio.state === 'priced' && withRatio.buyQty === 3 && withRatio.totalMicros === 44440000 * 3 && withRatio.ratio && withRatio.ratio.num === 10, withRatio);
}

console.log('\nWhich supplier');
{
  const both = [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 5), offer('f', 'other_exampledepot', 'shingle_001', pack('BDL', 'SQ', 1, 3), 55550000, 5)];
  const line = [{ code: 'RFG 240-GAF-HDZ', sub: 'shingles-arch', qty: 3, unit: 'SQ' }];
  const cheap = L.materialsPricing(line, PRODUCTS, both, { nowMs: NOW, accounts: ACCOUNTS, taxBps: null }, MAP)[0];
  ok('no usual supplier set: the cheapest fresh price', cheap.supplierId === 'other_exampledepot' && cheap.preferred === false, cheap);
  const usualAccounts = [Object.assign({}, ACCOUNTS[0], { preferredFor: ['roofing_shingles'] }), ACCOUNTS[1]];
  const usual = L.materialsPricing(line, PRODUCTS, both, { nowMs: NOW, accounts: usualAccounts, taxBps: null }, MAP)[0];
  ok('the supplier set as usual for shingles wins even when dearer', usual.supplierId === 'other_testco' && usual.preferred === true, usual);
  const usualStale = [offer('a', 'other_testco', 'shingle_001', pack('BDL', 'SQ', 1, 3), 66660000, 90), both[1]];
  const fallBack = L.materialsPricing(line, PRODUCTS, usualStale, { nowMs: NOW, accounts: usualAccounts, taxBps: null }, MAP)[0];
  ok('the usual supplier\'s price is stale: the cheapest fresh one instead', fallBack.supplierId === 'other_exampledepot');
  const taxed = L.materialsPricing(line, PRODUCTS, [both[0]], { nowMs: NOW, accounts: ACCOUNTS, taxBps: 780 }, MAP)[0];
  ok('with a tax rate set a before-tax price gets it added, and says so', taxed.taxIncluded === true && taxed.totalMicros === Math.round(L.applyTaxMicros(66660000, 780) * 9 / 3));
}

console.log('\nThe list by the company\'s own suppliers (materials-list.js)');
{
  const win = { addEventListener() {} }; win.window = win;
  const ctx = vm.createContext({ window: win, document: { addEventListener() {} }, console, Math, JSON, Number, String, Array, Object, Date });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-catalog-xactimate.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/materials-list.js'), 'utf8'), ctx);
  const openBefore = win.NBDMaterials.open;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/price-materials.js'), 'utf8'), ctx);
  const M = win.NBDMaterials, PM = win.NBDPriceMaterials;
  ok('price-materials.js wraps NBDMaterials.open once (materials-list.js itself is not edited)', M.open !== openBefore && M.__supplierPricing === true && PM.install() === true && M.__supplierPricing === true);
  const rows = [
    { code: 'RFG 240-GAF-HDZ', quantity: 25.4, unit: 'SQ', materialTotal: 2222, desc: 'Architectural shingle' },
    { code: 'RFG SYN', quantity: 23.4, unit: 'SQ', materialTotal: 444, desc: 'Synthetic' },
    { code: 'RFG DRPE-AL', quantity: 170, unit: 'LF', materialTotal: 333, desc: 'Drip edge' },
  ];
  const list = M.buildList(rows);
  ok('the catalog gives the line its sub-category (what the pricing reads)', win.NBD_XACT_CATALOG.find('RFG 240-GAF-HDZ').sub === 'shingles-arch');
  const flat = []; list.groups.forEach((g) => g.items.forEach((i) => flat.push(i)));
  const results = flat.map((i) => i.code === 'RFG 240-GAF-HDZ'
    ? { state: 'priced', supplierId: 'other_testco', buyQty: 77, purchaseUnit: 'BDL', totalMicros: 1711111111, perPurchaseMicros: 22220000, observedAtMs: NOW, kind: 'paid', taxIncluded: false, preferred: false }
    : { state: i.code === 'RFG SYN' ? 'not_linked' : 'code_unlinked' });
  const supplierOf = (id) => ({ other_testco: { label: 'Testco (registry)', type: 'distributor' }, other_exampledepot: { label: 'Example Depot', type: 'retail' } })[id] || null;
  const v = PM.supplierView(list, results, ACCOUNTS, supplierOf, M.DISTRIBUTOR, M.HOME_DEPOT);
  const stores = v.groups.map((g) => g.store);
  ok('a priced line moves to its supplier, by the company\'s own label', stores.indexOf('Testco Supply') !== -1 && v.groups.find((g) => g.store === 'Testco Supply').items.some((i) => i.priced && i.buyQty === 77 && i.buyUnit === 'bundles'));
  ok('an unpriced line goes to the company\'s one distributor / one store', v.groups.find((g) => g.store === 'Testco Supply').items.some((i) => i.code === 'RFG SYN' && !i.priced) && stores.indexOf('Example Depot') !== -1);
  ok('no hard-coded store name is left', stores.indexOf(M.DISTRIBUTOR) === -1 && stores.indexOf(M.HOME_DEPOT) === -1, stores);
  ok('the counts and the supplier total', v.priced === 1 && v.unpriced === 2 && v.supplierMicros === 1711111111 && v.unpricedCost === 777);
  const generic = PM.supplierView(list, results, [], supplierOf, M.DISTRIBUTOR, M.HOME_DEPOT);
  ok('a company with no supplier accounts gets plain labels, not a store name', generic.groups.map((g) => g.store).sort().join('|') === ['Testco (registry)', 'Your hardware store', 'Your roofing distributor'].sort().join('|'), generic.groups.map((g) => g.store));
  const text = M.toText(v, 'Materials — Test');
  ok('the copied text uses the company\'s suppliers and still carries no price', /Testco Supply:/.test(text) && /77 bundles — Architectural shingle/.test(text) && !/\$/.test(text), text);
  win.NBDPriceLogic = L;
  const staff = PM.bodyHtml(v, true, false), repView = PM.bodyHtml(v, false, false);
  ok('the owner, admins and managers see the supplier price, the line total and why a line has none', /\$1,711\.11/.test(staff) && /\$22\.22 per bundle/.test(staff) && /the product has no supplier item yet/.test(staff) && /this estimate code is not linked to a product/.test(staff) && /At your suppliers/.test(staff), staff);
  ok('a rep sees quantities and where to buy, and no dollar figure at all', !/\$/.test(repView) && /77 <span>bundles<\/span>/.test(repView) && /Testco Supply/.test(repView), repView);
  const evil = PM.supplierView(list, results, [{ supplierId: 'other_testco', label: '<img src=x>', type: 'distributor', active: true }], supplierOf, M.DISTRIBUTOR, M.HOME_DEPOT);
  ok('a supplier label is escaped where it is painted', PM.bodyHtml(evil, true, false).indexOf('<img src=x>') === -1 && PM.bodyHtml(evil, true, false).indexOf('&lt;img src=x&gt;') !== -1);
}

console.log('\nA rep\'s list is never repainted (2026-11-18: reps read no supplier price)');
(async () => {
  const run = async (canRecord) => {
    const calls = [];
    const overlay = { querySelector: () => null };
    const win = { addEventListener() {}, NBDFlags: { enabled: () => true }, NBDXX: 1 };
    win.window = win;
    win.NBDPriceLogic = L;
    win.NBDPriceLedger = { enabled: () => true, canRecord: () => canRecord, role: () => (canRecord ? 'admin' : 'none'), compareSettings: () => ({ taxBps: null }),
      productLinks: async () => { calls.push('productLinks'); return []; }, offersFor: async (ids) => { calls.push('offersFor'); return []; }, suppliers: async () => { calls.push('suppliers'); return []; } };
    const ctx = vm.createContext({ window: win, document: { addEventListener() {}, getElementById: (id) => (id === 'mlOverlay' ? overlay : null) }, console, Math, JSON, Number, String, Array, Object, Date, Promise });
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-catalog-xactimate.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/materials-list.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/price-materials.js'), 'utf8'), ctx);
    await win.NBDPriceMaterials.enrich({ rows: [{ code: 'RFG 240-GAF-HDZ', quantity: 25.4, unit: 'SQ', materialTotal: 2222, desc: 'Shingle' }] });
    return calls;
  };
  const rep = await run(false), staff = await run(true);
  ok('a sales rep: no supplier item or account is read, the list stays as drawn', rep.length === 0, rep);
  ok('control: the owner or a manager does read them', staff.indexOf('offersFor') !== -1 && staff.indexOf('suppliers') !== -1, staff);
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
