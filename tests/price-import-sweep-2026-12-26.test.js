/**
 * tests/price-import-sweep-2026-12-26.test.js
 *
 * Product Library Phase 1B (J-073): docs/pro/js/price-sweep.js, which reads a price file
 * that covers several suppliers and works out what an import would change. Pure logic,
 * run against functions/price-logic.js. Saving and undoing it for real is in
 * tests/price-ledger-server-2026-11.test.js.
 *
 *   - every row is accounted for: a line, merged into one, or an error with its reason
 *   - item numbers are text: leading zeros stay, "A / B" is a number and a maker's part
 *   - a price is dated by the file, a check with no price is never zero
 *   - names that are only a color or size never join two products; a label or a piece of an
 *     item number is not a brand
 *   - look-alikes, printed pack sizes, unknown units and conflicts wait for a person
 *
 * Every price is synthetic, the suppliers are fictional and every SKU carries TEST.
 * tests/price-fixture-privacy.test.js scans this file.
 *
 * Run: node tests/price-import-sweep-2026-12-26.test.js
 */
'use strict';

const path = require('path');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'functions', 'price-logic.js'));
const S = require(path.join(ROOT, 'docs', 'pro', 'js', 'price-sweep.js'));
S.useLogic(L);
// Made-up numbers with the shapes real ones have: a leading zero, two in one cell, a slash, one too long.
const ZERO = '000TEST1', PAIR = '000TEST1 / TESTPARTA9', SLASH = 'TEST/12', PART = 'TESTPARTA9', PAIR2 = '000TEST7 / TESTPARTC3', LONG = 'TEST' + 'X'.repeat(40);
const NOW = Date.UTC(2026, 11, 26, 15, 0, 0), D = '2026-12-26';
const HEAD = 'category,item_name,supplier,branch,sku,brand,unit,live_price,price_status,last_verified_date,notes';
const file = (...rows) => L.parseCsv([HEAD].concat(rows).join('\r\n'));
const read = (rows, ctx) => S.readRows(file(...rows), 0, Object.assign({ accounts: [], nowMs: NOW }, ctx || {})).rows;
const plan = (rows, known, ctx, rctx) => S.plan(read(rows, Object.assign({ accounts: (known || {}).accounts || [] }, rctx || {})), known || {}, Object.assign({ nowMs: NOW }, ctx || {}));
const row = (o) => { const r = Object.assign({ cat: 'Shingles', name: 'Exampleton Ridge Shingle', sup: 'Testco Supply', br: 'Branch 91 Testville', sku: 'TEST-0001', brand: 'Exampleton', unit: 'BD', price: '11.11', st: 'verified_live', on: D, notes: '' }, o); return [r.cat, r.name, r.sup, r.br, r.sku, r.brand, r.unit, r.price, r.st, r.on, r.notes].map((c) => (/[",]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c)).join(','); };
const one = (o, ctx) => read([row(o)], ctx)[0];

console.log('\nWhich file is it');
{
  ok('the multi-supplier columns are recognized', S.findHeader(file()) === 0);
  ok('...in any order, under a title row, with a byte-order mark', S.findHeader([['Monthly check'], ['\uFEFFsupplier', 'SKU', 'Item Name', 'live price', 'Price Status', 'Last Verified Date', 'branch']]) === 1);
  ok('a single-supplier sheet is not taken for one', S.findHeader(L.parseCsv('Item #,Description,Price,UOM\nTEST-0001,A,11.11,BD')) === -1);
  ok('an empty file is not one', S.findHeader([]) === -1 && S.findHeader(null) === -1);
}

console.log('\nOne row');
{
  const r = one({ sku: ZERO, unit: 'BD', notes: '3 BD/SQ TESTVILLE; 3 BD/SQ TESTVILLE; In Stock' });
  ok('a leading zero in an item number stays', r.sku === '000TEST1');
  ok('the price is read by digits and dated by the file', r.priceMicros === 11110000 && r.on === D && r.unit === 'BDL' && r.priceStatus === 'verified_live', r);
  ok('stock and the printed pack come from the notes; a repeated note is kept once', r.availability === 'in_stock' && r.coverage.bundlesPerSq === 3 && r.note === '3 BD/SQ TESTVILLE; In Stock', r);
  const c = one({ sku: PAIR });
  ok('"A / B" is the supplier\'s number and the maker\'s part', c.sku === '000TEST1' && c.mfrPart === 'TESTPARTA9');
  ok('a slash inside one number is not split', one({ sku: SLASH }).sku === 'TEST/12' && one({ sku: SLASH }).mfrPart === null);
  const q = one({ price: '', st: 'call_branch', notes: 'availability: call branch' });
  ok('a check with no price is null, never zero', !q.error && q.priceMicros === null && q.priceStatus === 'call_branch');
  ok('price and stock are kept apart: a live price can still say call the branch', one({ notes: 'availability: call branch' }).priceMicros === 11110000 && one({ notes: 'availability: call branch' }).availability === 'call_branch');
  ok('discontinued only when the notes say just that', one({ notes: 'DISC' }).discontinued === true && one({ notes: 'the slate color is DISC in stock' }).discontinued === false);
  const why = (o) => one(o).error;
  ok('a row that can not be used says why', why({ price: '' }) === 'no_price' && why({ price: '0' }) === 'bad_price' && why({ price: '-11.11' }) === 'bad_price' && why({ price: 'call' }) === 'bad_price'
    && why({ st: 'maybe' }) === 'bad_status' && why({ st: 'call_branch' }) === 'price_and_status' && why({ on: '12/26/2026' }) === 'bad_date' && why({ on: '2026-02-30' }) === 'bad_date'
    && why({ on: '2027-01-15' }) === 'future_date' && why({ sup: '' }) === 'bad_supplier' && why({ name: '', sku: '' }) === 'no_name' && why({ sku: LONG }) === 'bad_item_number');
  ok('a five gallon pail is a pail that holds five', (() => { const x = one({ unit: '5G' }); return x.unit === 'PAIL' && x.coverage.galPerUnit === 5; })());
  const pa = one({ unit: 'PA' });
  ok('a unit nobody knows is kept as printed and flagged, never guessed', pa.unit === null && pa.uomRaw === 'PA' && pa.flags.indexOf('unit_unclear') !== -1);
  ok('...until a person says what it means', one({ unit: 'PA' }, { units: { PA: 'PAIL' } }).unit === 'PAIL');
  ok('categories map onto the library\'s own', [['Shingles', 'roofing_shingles'], ['Starter & Hip/Ridge', 'roofing_shingles'], ['Underlayment & Ice/Water', 'roofing_underlayment'], ['Ventilation & Accessories', 'roofing_ventilation'], ['Flashing & Metal', 'roofing_flashing'],
    ['Fasteners, Sealants & Adhesives', 'roofing_flashing'], ['Gutters & Downspouts', 'gutters'], ['Siding, Soffit & Fascia', 'siding'], ['Decking & Lumber', 'roofing_decking'], ['Low-Slope / Flat Roofing', 'specialty']].every(([a, b]) => one({ cat: a }).category === b));
  ok('...and an unknown one is flagged', one({ cat: 'Widgets' }).category === null && one({ cat: 'Widgets' }).flags.indexOf('category_unclear') !== -1);
}

console.log('\nNames and brands');
{
  const w = one({ name: 'White', brand: 'Color:', sku: 'TEST-W1', notes: 'Size:; Siding/Soffit; availability: call branch' });
  ok('a name that is only a color is flagged and named from the site\'s own path', w.generic && w.title === 'Soffit, White' && w.color === 'White' && w.brand === null && w.flags.indexOf('generic_name') !== -1, w);
  ok('a picker label in the brand cell marks a color nobody listed', one({ name: 'Colonial Teal', brand: 'Color:' }).generic === true && one({ name: 'Colonial Teal', brand: 'Color:' }).color === 'Colonial Teal');
  ok('a size alone is not a name', one({ name: '6" x 30\'', brand: 'Size:' }).generic === true && one({ name: '6" x 30\'', brand: '' }).generic === true);
  const rows = read([row({ sku: 'TEST-1' }), row({ sku: 'TEST-2', name: 'EXC widget', brand: 'EXC' }), row({ sku: 'TEST-3 / TESTPARTB1', brand: 'TESTPARTB1' }), row({ sku: 'TEST-4', name: 'Plain felt', brand: 'EXA' }),
    row({ sku: 'TEST-5', name: 'Plain tape', brand: 'Manufacturer Varies by Location' }), row({ sku: 'TEST-6', brand: 'exampleton' }), row({ sku: 'TEST-7', brand: 'EXEMPL', name: 'Exampleton Ridge Cap' }), row({ sku: 'TEST-8', name: 'TEST-BUILT tape', brand: 'TEST-BUILT' })]);
  ok('a real brand is kept, one spelling for the file', rows[0].brand === 'Exampleton' && rows[5].brand === 'Exampleton' && rows[1].brand === 'EXC' && rows[7].brand === 'TEST-BUILT', rows.map((r) => r.brand));
  ok('a piece of an item number, a placeholder and an unknown abbreviation are not brands', rows[3].brand === null && rows[4].brand === null && rows[3].flags.indexOf('brand_unclear') !== -1);
  ok('...unless the name itself starts with a brand the file vouches for', rows[2].brand === 'Exampleton' && rows[6].brand === 'Exampleton');
}

console.log('\nSuppliers');
{
  const id = (n, a, m) => S.supplierIdFor(n, a, m);
  ok('known distributors go to their own ids', id('QXO') === 'qxo' && id('SRS Roof Hub') === 'srs' && id('ABC Supply') === 'abc');
  ok('anyone else is a new supplier of the company', id('Testco Supply') === 'other_testcosupply' && L.supplierOf(id('Testco Supply')) !== null);
  ok('a supplier the company already named wins', id('Testco Supply', [{ id: 'other_tc', label: 'testco supply' }]) === 'other_tc');
  ok('...and so does a person\'s pick', id('Testco Supply', [], { 'testco supply': 'gulfeagle' }) === 'gulfeagle');
  ok('no name is no supplier', id('') === null && id('?') === null);
}

const LINES = [
  row({ notes: '3 BD/SQ; In Stock' }),                                                                    // 2
  row({ name: 'Exampleton Ridge Shingle Deluxe Listing', notes: '3 BD/SQ; Shown twice' }),                // 3: the same item again
  row({ sup: 'Fakeco Roofing', br: 'North yard', sku: PAIR2, price: '22.22', unit: 'BDL' }), // 4: the same name at another supplier
  row({ cat: 'Siding', name: 'White', sku: 'TEST-W1', brand: 'Color:', unit: 'PC', price: '3.33', notes: 'Siding/Soffit' }),
  row({ cat: 'Siding', name: 'White', sku: 'TEST-W2', brand: 'Color:', unit: 'PC', price: '4.44', notes: 'Siding/Fascia' }),
  row({ name: 'Exampleton pail cement', sku: 'TEST-P1', unit: 'PA', price: '55.55' }),
  row({ name: 'Exampleton coil', sku: '', unit: 'EA', price: '', st: 'price_not_shown' }),
  row({ name: 'Exampleton vent', sku: 'TEST-V1', unit: 'EA', price: '', st: 'price_at_invoicing' }),
  row({ name: 'Broken row', sku: 'TEST-B1', price: 'n/a' }),
];

console.log('\nThe first import');
{
  const p = plan(LINES), c = p.counts;
  const seen = {}; p.lines.forEach((l) => l.fileLines.forEach((x) => { seen[x] = 1; })); p.errors.forEach((e) => { seen[e.line] = 1; });
  ok('every row is a line, merged into one, or an error', c.rows === 9 && Object.keys(seen).length === 9 && c.lines === 7 && c.merged === 1 && c.errors === 1 && c.duplicates === 1, c);
  const dup = p.lines.find((l) => l.duplicate);
  ok('a row listed twice is saved once, with both names and both notes', dup.fileLines.join() === '2,3' && dup.row.aliases.length === 1 && /In Stock/.test(dup.row.note) && /Shown twice/.test(dup.row.note), dup.row);
  ok('the two rows with no price stay, with no zero anywhere', c.noPrice === 2 && !p.lines.some((l) => l.row.priceMicros === 0));
  const a = p.lines.find((l) => l.offerId === 'other_testcosupply_TEST-0001'), b = p.lines.find((l) => l.row.sku === '000TEST7');
  ok('the same exact name at two suppliers is one product, the second marked equivalent', a.productId === b.productId && [a.match, b.match].sort().join() === 'equivalent,exact' && c.newProducts === 6, [a.productId, b.productId, c.newProducts]);
  const w = p.lines.filter((l) => l.row.generic);
  ok('two items both called White are two products', w.length === 2 && w[0].productId !== w[1].productId);
  ok('an item with no number is kept, flagged', p.lines.some((l) => l.row.sku === '' && l.flags.indexOf('no_sku') !== -1));
  ok('the unknown unit is asked about', p.unknownUnits.join() === 'PA');
  const s = p.suppliers.find((x) => x.supplierId === 'other_testcosupply');
  ok('a new supplier and its branch are proposed', s.isNew && s.added.length === 1 && s.added[0].branchNumber === '91' && /^[a-z0-9-]{1,24}$/.test(s.added[0].id), s.added);
  ok('nothing in the first import is a price move', c.up + c.down + c.same + c.older === 0);

  const send = S.payload(p, { taxIncluded: false });
  ok('what is sent: each item once, every price and check, both suppliers', send.items.length === 7 && send.rows === 7 && send.accounts.length === 2 && send.accounts.every((x) => L.sanitizeSupplierAccount(x).ok), send.accounts);
  const packs = send.items.filter((i) => i.pack && i.pack.catalogUnit === 'SQ');
  ok('a printed pack size is not used until it is ticked', packs.length === 2 && packs.every((i) => i.pack.num === null && i.packConfirmed === false));
  const packs2 = S.payload(p, { taxIncluded: false, confirmPacks: true }).items.filter((i) => i.pack && i.pack.catalogUnit === 'SQ');
  ok('ticked: one bundle is a third of a square, at both suppliers', packs2.length === 2 && packs2.every((i) => i.pack.num === 1 && i.pack.den === 3 && i.packConfirmed === true), packs2);
  const w1 = send.items.find((i) => i.offer.offerId === 'other_testcosupply_TEST-W1');
  ok('an item sold by its own unit needs no tick', w1.pack.num === 1 && w1.pack.den === 1 && w1.pack.basis === 'same_unit' && w1.packConfirmed === false);
  ok('a row nobody can price by unit keeps its printed unit', send.items.find((i) => i.offer.offerId === 'other_testcosupply_TEST-P1').rows[0].uomRaw === 'PA' && send.items.find((i) => i.offer.offerId === 'other_testcosupply_TEST-P1').pack === null);
  ok('every row that is sent passes the server\'s own check', send.items.every((i) => i.rows.every((r) => L.sanitizeObservation(r, { channel: 'supplier_sweep', nowMs: NOW }).ok)));
  ok('the document is the look at the branch, not the file name', send.items[0].rows[0].doc.ref.indexOf('.csv') === -1);
  const without = S.payload(p, { taxIncluded: false, excluded: { [a.key]: true } });
  ok('an unticked line is not sent', without.items.length === 6 && !without.items.some((i) => i.offer.offerId === a.offerId));
  const other = S.payload(p, { taxIncluded: false, excluded: Object.fromEntries(p.lines.filter((l) => l.row.supplierId === 'other_fakecoroofing').map((l) => [l.key, true])) });
  ok('...and a supplier with nothing ticked is not added', other.accounts.length === 1);
}

console.log('\nAgainst what the company has');
{
  const acct = { id: 'other_testcosupply', supplierId: 'other_testcosupply', label: 'Testco Supply', type: 'distributor', locations: [{ id: 'main', label: 'Testville', branchNumber: '91', preferred: true }], terms: { quoteValidDays: 14 } };
  const state = (o) => Object.assign({ priceStatus: 'verified_live', priceMicros: 11110000, per: 1, statedUnit: 'BDL', uomRaw: 'BD', verifiedOn: '2026-11-26', checkedOn: '2026-11-26', lastPrice: null }, o);
  const offer = (st, o) => Object.assign({ id: 'other_testcosupply_TEST-0001', supplierId: 'other_testcosupply', sku: 'TEST-0001', altIds: {}, productId: 'cp_0123456789abcdef', title: 'Exampleton', pack: { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 3, status: 'known' }, latest: { branches: { main: st } } }, o || {});
  const known = (st, o) => ({ accounts: [acct], offers: [offer(st, o)], products: [], catalog: [{ id: 'cp_0123456789abcdef', name: 'Exampleton Ridge Shingle', brand: 'Exampleton', catalogUnit: 'SQ' }] });
  const l1 = (o, st, ctx, kn) => plan([row(o)], known(state(st), kn), ctx).lines[0];
  const up = l1({ price: '12.22' });
  ok('a higher price: from what, to what, by how much, and since when', up.bucket === 'up' && up.oldPrice.micros === 11110000 && up.oldPrice.on === '2026-11-26' && up.delta === 1110000 && up.tenths === 100 && up.big === true, up); // derived
  ok('the branch is found by its number', up.row.loc.id === 'main');
  ok('the company\'s own alert level decides what is big', l1({ price: '12.22' }, {}, { alertBps: 2000 }).big === false);
  ok('a lower price', l1({ price: '9.99' }).bucket === 'down');
  ok('the same price on a newer day still goes in, so the date moves', (() => { const x = l1({}); return x.bucket === 'same' && S.payload(plan([row({})], known(state({}))), {}).rows === 1; })());
  ok('a price that is gone', l1({ price: '', st: 'call_branch' }).bucket === 'now_unpriced');
  ok('still no price is no change', l1({ price: '', st: 'call_branch' }, { priceMicros: null, priceStatus: 'call_branch', lastPrice: { priceMicros: 11110000, per: 1, statedUnit: 'BDL', observedOn: '2026-10-26' } }).bucket === 'same');
  const back = l1({ price: '12.22' }, { priceMicros: null, priceStatus: 'call_branch', lastPrice: { priceMicros: 11110000, per: 1, statedUnit: 'BDL', observedOn: '2026-10-26' } });
  ok('a price that came back is compared with the last one known', back.bucket === 'up' && back.oldPrice.on === '2026-10-26');
  const old = l1({ on: '2026-10-01', price: '99.99' });
  ok('an older look is history, never a price move', old.bucket === 'older' && old.delta === null);
  const unit = l1({ unit: 'SQ', price: '33.33' });
  ok('a different unit waits for a person', unit.blocked && unit.flags.indexOf('unit_changed') !== -1 && unit.delta === null && S.payload(plan([row({ unit: 'SQ', price: '33.33' })], known(state({}))), {}).rows === 0);
  const swap = l1({ price: '33.33' });
  ok('three times the price of a bundle looks like a square, and waits too', swap.flags.indexOf('unit_suspect') !== -1 && swap.blocked);
  ok('...and goes in when it is ticked', S.payload(plan([row({ price: '33.33' })], known(state({}))), { excluded: { [swap.key]: false } }).rows === 1);
  const legacy = plan([row({ sku: PAIR })], known(state({}), { id: 'other_testcosupply_TESTPARTA9', sku: PART })).lines[0];
  ok('an item saved under the maker\'s part is found, not made again', legacy.offerId === 'other_testcosupply_TESTPARTA9' && legacy.offer !== null);
  const nw = plan([row({ sku: 'TEST-0009' })], known(state({}))).lines[0];
  ok('a new number with a name the company\'s list has joins that product', nw.bucket === 'new_offer' && nw.productId === 'cp_0123456789abcdef' && nw.newProduct === false);
  const br = plan([row({ br: 'Lakeside yard' })], known(state({})));
  ok('a new branch is added beside the old one, which stays the usual one', br.lines[0].bucket === 'first_price' && (() => { const a = S.payload(br, {}).accounts[0]; return a.locations.length === 2 && a.locations[0].preferred === true && !a.locations[1].preferred && a.terms.quoteValidDays === 14; })());
  ok('nothing is said about items the file leaves out', plan([], known(state({}))).lines.length === 0);
}

console.log('\nWhat waits for a person');
{
  const two = [row({}), row({ price: '12.22' })];
  const p = plan(two), l = p.lines[0];
  ok('two prices for one day: neither goes in until one is picked', l.conflict.length === 2 && l.blocked && S.payload(p, { excluded: { [l.key]: false } }).rows === 0);
  const q = plan(two, {}, { picks: { [l.key]: 3 } });
  ok('...then only the picked one does', q.lines[0].conflict === null && q.lines[0].row.priceMicros === 12220000 && S.payload(q, {}).rows === 1); // derived
  const days = plan([row({}), row({ price: '12.22', on: '2026-11-26' })]);
  ok('two days are two facts: the newer is current, both go in', days.lines.length === 1 && days.lines[0].row.on === D && days.lines[0].older.length === 1 && S.payload(days, {}).rows === 2 && days.counts.merged === 0);
  const near = plan([row({ name: 'Exampleton Summit Ridge Cap' }), row({ sup: 'Fakeco Roofing', sku: 'TEST-77', name: 'Exampleton Summit Ridge Cap Class Four' })]);
  const sug = near.lines.find((x) => x.suggestion);
  ok('a close name at another supplier is offered, not applied', !!sug && near.counts.newProducts === 2 && new Set(S.payload(near, {}).items.map((i) => i.productId)).size === 2);
  const joined = S.payload(near, { same: { [sug.groupKey]: true } });
  ok('...and ticking it makes them one product', new Set(joined.items.map((i) => i.productId)).size === 1 && joined.items.every((i) => i.product && L.catalogProductIdFor(i.product.anchor) === i.productId));
  const model = plan([row({ name: 'Exampleton 750 roof vent' }), row({ sup: 'Fakeco Roofing', sku: 'TEST-78', name: 'Exampleton 135 roof vent' })]);
  ok('two model numbers are never offered as one', !model.lines.some((x) => x.suggestion));
  const size = plan([row({ notes: '3 BD/SQ' }), row({ sup: 'Fakeco Roofing', sku: 'TEST-79', notes: '6 BD/SQ' })]);
  ok('one name with two pack sizes is two products', size.counts.newProducts === 2);
  const brands = plan([row({}), row({ sup: 'Fakeco Roofing', sku: 'TEST-80', brand: 'Otherbrand' })]);
  ok('one name under two brands is two products', brands.counts.newProducts === 2);
}

console.log('\nThe same file, any order');
{
  const ids = (p) => p.lines.map((l) => l.key + '>' + l.productId).sort().join('\n');
  ok('the ids do not depend on the order of the rows', ids(plan(LINES)) === ids(plan(LINES.slice().reverse())));
  ok('5,001 rows are refused, not cut', S.readRows([HEAD.split(',')].concat(Array.from({ length: 5001 }, () => ['x'])), 0, { nowMs: NOW }).reason === 'too_many_rows');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
