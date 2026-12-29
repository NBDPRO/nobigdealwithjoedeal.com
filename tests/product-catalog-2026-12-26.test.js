/**
 * tests/product-catalog-2026-12-26.test.js
 *
 * Product Library Phase 2 (J-073): docs/pro/js/product-catalog-logic.js, what the browse and
 * compare screen shows and in what order. Pure logic, run on functions/price-logic.js.
 *
 *   - a price is Fresh, Aging or Stale by the day it was checked; no price is never zero
 *   - the lowest price is only called that when it can fairly be compared
 *   - supplier, branch and age filters must all be true of ONE price
 *   - an exact item number comes first, with or without its leading zeros
 *   - a person who may not see supplier prices gets rows with none of it on them
 *   - the screen is off unless both switches are on, and keeps the page's own rules
 *
 * Every price is synthetic, the suppliers are fictional and every SKU carries TEST.
 *
 * Run: node tests/product-catalog-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const L = require('../functions/price-logic.js');
const C = require('../docs/pro/js/product-catalog-logic.js');
C.useLogic(L);

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const TODAY = '2026-12-26';
const ago = (n) => new Date(Date.parse(TODAY) - n * 86400000).toISOString().slice(0, 10);
const ONE = 11110000, TWO = 22220000, THREE = 33330000; // $11.11, $22.22, $33.33 a bundle
const PACK = { status: 'known', purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 3, basis: 'supplier_doc', verified: true };
const branch = (micros, days, x) => Object.assign({ priceStatus: micros ? 'verified_live' : 'call_branch', priceMicros: micros, per: 1, statedUnit: micros ? 'BDL' : null, catalogMicros: micros ? micros * 3 : null,
  taxIncluded: micros ? false : null, verifiedOn: micros ? ago(days) : null, checkedOn: ago(days), lastPrice: null, availability: 'in_stock', discontinued: false, note: '', obsId: 'o' + micros + days, previous: null }, x || {});
const offer = (id, supplierId, productId, branches, x) => Object.assign({ id, supplierId, productId, sku: id, title: 'Item ' + id, match: 'exact', active: true, pack: PACK, latest: { branches, best: null } }, x || {});
const ACCOUNTS = [
  { supplierId: 'other_testco', label: 'Testco Supply', active: true, locations: [{ id: 'a', label: 'Yard A' }, { id: 'b', label: 'Yard B' }], preferredFor: [] },
  { supplierId: 'other_fakeco', label: 'Fakeco Roofing', active: true, locations: [{ id: 'main', label: 'Sampletown' }], preferredFor: [] },
];
const PRODUCTS = [
  { id: 'p1', name: 'Exampleton Ridge', manufacturer: 'Exampleton', category: 'shingles', unit: 'SQ', colors: ['Slate', 'Gray'], sortOrder: 2, description: 'A laminated shingle', sku: 'TEST-LIB1' },
  { id: 'p2', name: 'Sampleton Ridge Cap', manufacturer: 'Sampleton', category: 'vents', unit: 'SQ', colors: 'Gray', sortOrder: 1 },
  { id: 'p3', name: 'Nobody Sells This', manufacturer: 'N/A', category: 'vents', unit: 'EA' },
];
const CATS = { shingles: { label: 'Shingles' }, vents: { label: 'Vents' } };
const build = (offers, x) => C.build(Object.assign({ products: PRODUCTS, catalog: [], offers, accounts: ACCOUNTS, links: [], categories: CATS, favorites: {}, today: TODAY, policy: C.policy(null), taxBps: null, staff: true }, x || {}));
const row = (rows, id) => rows.find((r) => r.id === id);
const winOf = (...offers) => row(build(offers), 'p1').win;

console.log('\nHow old a price is');
{
  const state = (days, micros) => C.freshness({ priceMicros: micros === undefined ? ONE : micros, day: ago(days) }, TODAY).state;
  ok('0 to 30 days is fresh', state(0) === 'fresh' && state(30) === 'fresh');
  ok('31 to 60 days is aging', state(31) === 'aging' && state(60) === 'aging');
  ok('61 days and on is stale', state(61) === 'stale' && state(400) === 'stale');
  ok('a price dated tomorrow counts as today', C.ageDays('2026-12-27', TODAY) === 0);
  ok('a price with no date is stale, never fresh', C.freshness({ priceMicros: ONE, day: null }, TODAY).state === 'stale');
  ok('no price needs a call, whatever its date, and says which kind', C.freshness({ priceMicros: null, status: 'price_at_invoicing', day: TODAY }, TODAY).label === 'Priced at invoicing' && C.freshness({ priceMicros: 0, status: 'call_branch' }, TODAY).state === 'call');
  ok('a quote past its last day is stale', C.freshness({ priceMicros: ONE, day: ago(2), throughDay: ago(1) }, TODAY).label === 'Quote ended');
  const p = C.policy({ pricing: { supplierCompare: { freshDays: 7, agingDays: 14 } } });
  ok('a company sets its own day counts', p.freshDays === 7 && p.agingDays === 14 && C.freshness({ priceMicros: ONE, day: ago(8) }, TODAY, p).state === 'aging');
  const bad = C.policy({ pricing: { supplierCompare: { freshDays: 0, agingDays: 'x' } } });
  ok('a bad day count falls back to 30 and 60', bad.freshDays === 30 && bad.agingDays === 60);
  ok('aging never ends before fresh does', C.policy({ pricing: { supplierCompare: { freshDays: 90 } } }).agingDays === 90);
}

console.log('\nOne line per supplier branch, and the lowest price');
{
  const t = offer('TEST-1', 'other_testco', 'p1', { a: branch(TWO, 3), b: branch(THREE, 3) }), f = offer('TEST-2', 'other_fakeco', 'p1', { main: branch(ONE, 3) });
  const r = row(build([t, f]), 'p1');
  ok('two branches and another supplier make three lines, the lowest first', r.lines.length === 3 && r.lines[0].supplier === 'Fakeco Roofing' && r.lines[1].branch === 'Yard A', r.lines.map((l) => l.key));
  ok('the lowest is per the product\'s own unit', r.win.kind === 'lowest' && r.win.micros === ONE * 3 && r.win.keys[0] === 'TEST-2|main');
  ok('how far under the next SUPPLIER', r.win.saves === 500);
  ok('one supplier with two branches is not a contest', winOf(t).kind === 'only' && winOf(t).keys[0] === 'TEST-1|a');
  const tie = [offer('TEST-1', 'other_testco', 'p1', { a: branch(ONE, 3) }), f];
  ok('the same price at two suppliers is a tie', winOf(...tie).kind === 'tie' && winOf(...tie).keys.length === 2);
  const pref = ACCOUNTS.map((a) => Object.assign({}, a, a.supplierId === 'other_testco' ? { preferredFor: ['shingles'] } : {}));
  ok('the company\'s preferred supplier is named first in a tie', row(build(tie, { accounts: pref }), 'p1').win.keys[0] === 'TEST-1|a' && row(build(tie, { accounts: pref.slice().reverse() }), 'p1').win.keys[0] === 'TEST-1|a');
  const old = winOf(offer('TEST-1', 'other_testco', 'p1', { a: branch(TWO, 3) }), offer('TEST-2', 'other_fakeco', 'p1', { main: branch(ONE, 40) }));
  ok('a lower aging price does not beat a fresh one, and the badge knows it', old.keys[0] === 'TEST-1|a' && old.lowerOld === true);
  ok('with none fresh, an aging price may win and says so', winOf(offer('TEST-1', 'other_testco', 'p1', { a: branch(ONE, 45) })).state === 'aging');
  ok('a stale price never wins', winOf(offer('TEST-1', 'other_testco', 'p1', { a: branch(ONE, 61) })).kind === null);
  const cases = [['out of stock', branch(ONE, 1, { availability: 'out_of_stock' }), {}, 'out_of_stock'], ['discontinued', branch(ONE, 1, { discontinued: true }), {}, 'discontinued'], ['only similar', branch(ONE, 1), { match: 'comparable' }, 'not_same'],
    ['without a pack size', branch(ONE, 1), { pack: { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: null, den: null } }, 'pack'], ['with a pack for another unit', branch(ONE, 1), { pack: Object.assign({}, PACK, { catalogUnit: 'EA' }) }, 'pack']];
  for (const [label, b, x, why] of cases) {
    const q = row(build([offer('TEST-9', 'other_testco', 'p1', { a: b }, x), offer('TEST-2', 'other_fakeco', 'p1', { main: branch(TWO, 3) })]), 'p1'), l = q.lines.find((z) => z.offerId === 'TEST-9');
    ok('an item ' + label + ' is shown and not compared', l.why === why && !!C.WHY_NOT[why] && q.win.keys[0] === 'TEST-2|main', l.why);
  }
  const call = row(build([offer('TEST-1', 'other_testco', 'p1', { a: branch(null, 2) })]), 'p1');
  ok('no price is null, never zero, never a winner', call.lines[0].priceMicros === null && call.win.kind === null && call.win.micros === null);
}

console.log('\nTax, receipts and the price before');
{
  const pre = offer('TEST-1', 'other_testco', 'p1', { a: branch(TWO, 3) }), inc = offer('TEST-2', 'other_fakeco', 'p1', { main: branch(TWO, 3, { taxIncluded: true }) });
  const mixed = row(build([pre, inc]), 'p1');
  ok('with and without tax are not compared until the company sets its rate', mixed.win.kind === null && mixed.win.needsTax === true && mixed.lines.every((l) => l.why === 'tax'));
  const taxed = row(build([pre, inc], { taxBps: 1000 }), 'p1');
  ok('with a rate, tax goes on the one without it', taxed.win.kind === 'lowest' && taxed.win.keys[0] === 'TEST-2|main' && taxed.lines.find((l) => l.offerId === 'TEST-1').compareMicros === 73326000, taxed.win);
  const best = (kind) => ({ branches: { a: branch(TWO, 3) }, best: { kind, priceMicros: ONE, per: 1, statedUnit: 'BDL', catalogMicros: ONE * 3, taxIncluded: false, observedAtMs: Date.parse(ago(5)), locationId: null, obsId: 'r1' } });
  const paper = (kind) => row(build([offer('TEST-1', 'other_testco', 'p1', {}, { latest: best(kind) })]), 'p1');
  ok('a receipt is its own line beside the supplier\'s site', paper('paid').lines.length === 2 && paper('paid').lines[0].source === 'paid' && paper('paid').win.micros === ONE * 3);
  ok('a site price is not listed twice', paper('portal_read').lines.length === 1);
  const prev = (p, x) => row(build([offer('TEST-1', 'other_testco', 'p1', { a: branch(TWO, 3, Object.assign({ previous: Object.assign({ priceMicros: ONE, per: 1, statedUnit: 'BDL', taxIncluded: false, observedOn: ago(40) }, p) }, x)) })]), 'p1');
  ok('up and down are measured from the look before', prev({}).lines[0].change === 1000 && prev({ priceMicros: THREE }).lines[0].change < 0 && prev({}).change === 1000, prev({}).change);
  ok('not across units or tax bases, and the same price is no change', prev({ statedUnit: 'SQ' }).change === null && prev({ taxIncluded: true }).change === null && prev({ priceMicros: TWO }).change === null);
  const s = L.branchStates([
    { obsId: 'n', kind: 'portal_read', locationId: 'a', observedOn: ago(1), priceStatus: 'verified_live', priceMicros: TWO, per: 1, statedUnit: 'BDL', catalogMicros: TWO * 3, taxIncluded: false, observedAtMs: Date.parse(ago(1)) },
    { obsId: 'm', kind: 'portal_read', locationId: 'a', observedOn: ago(30), priceStatus: 'verified_live', priceMicros: ONE, per: 1, statedUnit: 'BDL', catalogMicros: ONE * 3, taxIncluded: false, observedAtMs: Date.parse(ago(30)) },
    { obsId: 'l', kind: 'portal_read', locationId: 'b', observedOn: ago(30), priceStatus: 'verified_live', priceMicros: THREE, per: 1, statedUnit: 'BDL', catalogMicros: THREE * 3, taxIncluded: false, observedAtMs: Date.parse(ago(30)) },
  ]);
  ok('the ledger keeps the look before, per branch', s.a.priceMicros === TWO && s.a.previous.priceMicros === ONE && s.a.previous.observedOn === ago(30) && s.b.previous === null, s);
}

console.log('\nSearch');
{
  const rows = build([offer('TEST-0077', 'other_testco', 'p1', { a: branch(ONE, 3) }, { sku: '000770077', title: 'EXR 3 tab', altIds: { mfrPart: 'TESTPART-9', upc: '012345678905' } }), offer('TEST-2', 'other_fakeco', 'p2', { main: branch(TWO, 40) })]);
  const ids = (q) => C.sort(C.search(rows, q), 'relevance').map((r) => r.id).join();
  ok('by name, brand, category and color', ids('exampleton') === 'p1' && ids('sampleton ridge') === 'p2' && ids('vents nobody') === 'p3' && ids('slate') === 'p1');
  ok('a name that starts with it comes before one that holds it', ids('exampleton ridge') === 'p1' && ids('ridge') === 'p1,p2', ids('ridge'));
  ok('by item number, a part of one, a maker\'s part, a barcode and the supplier\'s own name', ['000770077', '7700', 'testpart9', '012345678905', 'exr 3'].every((q) => ids(q) === 'p1'), ['000770077', '7700', 'testpart9', '012345678905', 'exr 3'].map(ids));
  const exact = (q) => C.exactMatches(rows, q).map((r) => r.id).join();
  ok('a scan is exact: the whole number, dashes or not, leading zeros or not', exact('000770077') === 'p1' && exact('770077') === 'p1' && exact('TESTPART 9') === 'p1' && exact('TEST2') === 'p2');
  ok('part of a number or a plain word is not a scan', exact('77007') === '' && exact('ridge') === '' && exact('9') === '');
  ok('nothing typed is everything, and nonsense is nothing', C.search(rows, '  ').length === 3 && C.search(rows, 'zzz').length === 0);
  ok('text in a search is only text', C.search(rows, '.*').length === 0 || C.search(rows, '.*').every((x) => x.score >= 0) && C.search(rows, '(').length >= 0);
}

console.log('\nFilters, counts and order');
{
  const rows = build([offer('TEST-1', 'other_testco', 'p1', { a: branch(TWO, 3), b: branch(TWO, 90) }), offer('TEST-2', 'other_fakeco', 'p1', { main: branch(ONE, 90) }), offer('TEST-3', 'other_fakeco', 'p2', { main: branch(null, 3) })], { favorites: { p2: true }, links: [{ id: 'p1', productId: 'p1', xactCodes: ['RFG TEST'] }] });
  const ids = (sel, o) => C.filter(rows, sel, o).map((r) => r.id).join(), count = (sel, f, v) => ((C.facets(rows, sel).find((x) => x.id === f) || { values: [] }).values.find((x) => x.value === v) || {}).count;
  ok('one filter, or two values of it, widen; two filters narrow', ids({ category: ['shingles'] }) === 'p1' && ids({ category: ['shingles', 'vents'] }) === 'p1,p2,p3' && ids({ category: ['shingles'], brand: ['sampleton'] }) === '');
  ok('supplier and age must be true of the SAME price', ids({ supplier: ['other_fakeco'], freshness: ['fresh'] }) === '' && ids({ supplier: ['other_testco'], freshness: ['fresh'] }) === 'p1');
  ok('so must branch and age', ids({ branch: ['other_testco|b'], freshness: ['fresh'] }) === '' && ids({ branch: ['other_testco|a'], freshness: ['fresh'] }) === 'p1');
  ok('only what every picked supplier carries', ids({ supplier: ['other_testco', 'other_fakeco'] }) === 'p1,p2' && ids({ supplier: ['other_testco', 'other_fakeco'] }, { allSuppliers: true }) === 'p1');
  ok('a count is what picking it would leave', count({ supplier: ['other_fakeco'] }, 'freshness', 'stale') === 1 && count({ supplier: ['other_fakeco'] }, 'freshness', 'fresh') === undefined && count({ supplier: ['other_fakeco'] }, 'supplier', 'other_testco') === 1);
  ok('every count matches the list it promises', C.facets(rows, {}).every((f) => f.values.every((v) => C.filter(rows, { [f.id]: [v.value] }).length === v.count)));
  ok('a picked value stays on show at zero', count({ category: ['vents'], freshness: ['fresh'] }, 'freshness', 'fresh') === 0);
  ok('favorites and colors, one text or a list', ids({ mine: ['favorite'] }) === 'p2' && ids({ color: ['gray'] }) === 'p1,p2');
  const order = (by) => C.sort(C.search(rows, ''), by).map((r) => r.id).join();
  ok('priced products first, then the categories in their own order', order('relevance') === 'p1,p2,p3');
  ok('by name, by price and by last checked; nothing to sort by goes last', order('name') === 'p1,p3,p2' && order('price') === 'p1,p3,p2' && order('checked').endsWith('p3'), [order('name'), order('price'), order('checked')]);
}

console.log('\nFlagged for a new look');
{
  const flagged = (latest) => ({ latest, recheck: { flagged: true, on: ago(5), seen: ['seen1'], atMs: 1 } });
  ok('stays until a newer price is verified', C.recheckOpen(flagged({ branches: { a: branch(ONE, 3, { obsId: 'seen1' }) } })) === true && C.recheckOpen(flagged({ branches: { a: branch(null, 1, { obsId: 'new' }) } })) === true);
  ok('comes off by itself when one is', C.recheckOpen(flagged({ branches: { a: branch(ONE, 3, { obsId: 'new' }) } })) === false);
  ok('an old price typed in late does not answer it', C.recheckOpen(flagged({ branches: { a: branch(ONE, 30, { obsId: 'new' }) } })) === true);
  ok('no flag is no flag', C.recheckOpen({ recheck: null }) === false && C.recheckOpen({}) === false);
}

console.log('\nSupplier-only products, and a person who may not see prices');
{
  const cat = [{ id: 'cp_1', name: 'Exampleton Vent', brand: 'Exampleton', category: 'vents', catalogUnit: 'SQ', needsReview: ['generic_name'], status: 'active' }, { id: 'cp_2', name: 'Unsold', status: 'active' }];
  const offers = [offer('TEST-1', 'other_testco', 'cp_1', { a: branch(ONE, 3) }), offer('TEST-2', 'other_testco', 'p1', { a: branch(TWO, 3) })];
  const all = build(offers, { catalog: cat });
  ok('a product only a supplier file named is listed while something sells it', !!row(all, 'cp_1') && !row(all, 'cp_2') && row(all, 'cp_1').cleanup === true && row(all, 'cp_1').library === false);
  const rep = build(offers, { catalog: cat, staff: false }), text = JSON.stringify(rep);
  ok('a sales rep\'s rows hold no supplier, price or item number', rep.length === 3 && rep.every((r) => r.lines.length === 0 && r.win.micros === null) && !/Testco|Fakeco|TEST-1|TEST-2|11110000|22220000/.test(text));
  ok('and nothing to filter them by', !C.facets(rep, {}).some((f) => /supplier|branch|freshness/.test(f.id)));
  ok('a search for an item number finds nothing for them', C.exactMatches(rep, 'TEST-1').length === 0 && C.search(rep, 'TEST-1').length === 0);
  ok('odd rows do not break it: no list, no name, nulls', C.build({ products: [{ id: 'x', colors: null, sizes: 'Big', tags: 5 }, null], staff: true, offers: [null, { id: 'y' }], accounts: [null], links: [null], today: TODAY }).length === 1);
}

console.log('\nThe screen file');
{
  const src = read('docs/pro/js/product-catalog.js'), css = read('docs/pro/css/product-catalog.css'), lib = read('docs/pro/js/product-library.js');
  ok('both switches must be on', /supplierPricing/.test(src) && /var FLAG = 'productLibraryQxo'/.test(src));
  ok('no inline handler, style, script or confirm()', !/\son[a-z]+="|\sstyle="|<script|[^.\w]confirm\(|eval\(/.test(src));
  ok('no supplier\'s brand: no name, no picture, no link out', !/QXO (?:Pro|logo)|https?:\/\//i.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/http:\/\/www\.w3\.org\/\S+/g, '')) && !/url\(/.test(css) && !/qxo/i.test(css.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no company of ours is written into it', !/No Big Deal|NBD Pro|Gulfeagle|ABC Supply/i.test(src + css));
  ok('the classic library is still there, and asks before it hands over', /NBDProductCatalog/.test(lib) && /New view/.test(lib));
  ok('product-library.js draws the classic view when the new one is not active', /active\(\)/.test(lib));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
