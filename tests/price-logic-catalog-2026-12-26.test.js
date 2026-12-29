/**
 * tests/price-logic-catalog-2026-12-26.test.js
 *
 * Product Library Phase 1A (J-073): the shared rules a multi-supplier price file needs.
 *   - units suppliers print that the ledger did not know (buckets, 5G and 3G containers,
 *     kits, panels), and one it must not guess
 *   - a look at a supplier's site that found no price: kept, dated, never zero
 *   - what each branch last showed, worked out from the history
 *   - the company's list of products its suppliers carry: one id space, facts only
 *   - the script that keeps the server and screen copies the same
 *
 * Synthetic data only (public repo): a fictional supplier, SKUs that start TEST-, prices
 * that are multiples of 1111. tests/price-fixture-privacy.test.js scans this file.
 *
 * Run: node tests/price-logic-catalog-2026-12-26.test.js
 */
'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const ROOT = path.join(__dirname, '..');
const L = require(path.join(ROOT, 'functions', 'price-logic.js'));

const DAY = 86400000;
const NOW = Date.UTC(2026, 11, 26, 18);
const ymd = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);
const PACK3 = { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 3, status: 'known', verified: true };
const OFFER = 'other_testco_TEST-0001';

console.log('\nUnits');
{
  const u = (t) => L.normaliseUom(t);
  ok('a bucket is a pail', same(u('BKT'), { unit: 'PAIL', per: 1 }) && same(u('bucket'), { unit: 'PAIL', per: 1 }) && same(u('PL'), { unit: 'PAIL', per: 1 }));
  ok('5G and 3G are pails, with their gallons readable', same(u('5G'), { unit: 'PAIL', per: 1 }) && same(u('3 GAL'), { unit: 'PAIL', per: 1 }) && L.uomGallons('5G') === 5 && L.uomGallons('3 gal.') === 3);
  ok('one gallon is a gallon, not a pail', same(u('1 GAL'), { unit: 'GAL', per: 1 }) && L.uomGallons('GAL') === null && L.uomGallons('0G') === null);
  ok('a kit and a panel are their own units, never taken for a piece', same(u('KIT'), { unit: 'KIT', per: 1 }) && same(u('PNL'), { unit: 'PNL', per: 1 }) && !L.sameUnit('PNL', 'PC') && !L.sameUnit('KIT', 'EA'));
  ok('PA is not guessed', u('PA') === null);
  ok('a pail of 5 gallons is 5 gallons of a product priced by the gallon, unconfirmed', same(L.suggestPack('PAIL', 'GAL', { galPerUnit: 5 }), { num: 5, den: 1, basis: 'seed_coverage', verified: false }));
  ok('a pail with no stated size suggests nothing', L.suggestPack('PAIL', 'GAL', {}) === null && L.suggestPack('PAIL', 'LB', { galPerUnit: 5 }) === null);
  ok('bundles per square come from the product, whatever the number', L.suggestPack('BDL', 'SQ', { bundlesPerSq: 6 }).den === 6);
}

const CTX = { origin: 'callable', channel: L.SWEEP_CHANNEL, nowMs: NOW };
const priced = (o) => Object.assign({ offerId: OFFER, kind: 'portal_read', priceStatus: 'verified_live', priceMicros: 11110000, statedUnit: 'BD', priceType: 'account', taxIncluded: false,
  locationId: 'north', observedOn: ymd(0), doc: { type: 'portal', ref: 'north' } }, o);
const noPrice = (o) => Object.assign({ offerId: OFFER, kind: 'portal_check', priceStatus: 'call_branch', locationId: 'north', observedOn: ymd(0), doc: { type: 'portal', ref: 'north' } }, o);

console.log('\nA row from a supplier sweep');
{
  const S = (r, ctx) => L.sanitizeObservation(r, ctx || CTX);
  const a = S(priced({ availability: 'in_stock', note: 'n'.repeat(900) }));
  ok('a price the site showed is kept, with stock kept apart from the price', a.ok && a.value.statedUnit === 'BDL' && a.value.priceStatus === 'verified_live' && a.value.availability === 'in_stock' && a.value.discontinued === false, a);
  ok('the note is clipped at 500', a.value.note.length === 500);
  const c = S(noPrice());
  ok('a look that found no price is kept with a null price, no price type and no tax basis', c.ok && c.value.priceMicros === null && c.value.priceType === null && c.value.taxIncluded === null && c.value.availability === 'unknown', c);
  ok('no price is never zero: a check that carries a number is refused, 0 included', S(noPrice({ priceMicros: 0 })).reason === 'bad_price' && S(noPrice({ priceMicros: 11110000 })).reason === 'bad_price');
  ok('a price row with no price is refused', S(priced({ priceMicros: null })).reason === 'bad_price' && S(priced({ priceMicros: 0 })).reason === 'bad_price');
  ok('the status must fit the row, and be one we know', S(priced({ priceStatus: 'call_branch' })).reason === 'bad_status' && S(noPrice({ priceStatus: 'verified_live' })).reason === 'bad_status' && S(noPrice({ priceStatus: 'gone' })).reason === 'bad_status');
  const pa = S(priced({ statedUnit: null, uomRaw: 'PA' }));
  ok('a unit nobody knows is kept as printed, with no unit', pa.ok && pa.value.statedUnit === null && pa.value.uomRaw === 'PA', pa);
  ok('only the two sweep kinds travel on a sweep', ['paid', 'quote', 'manual', 'live_shelf'].every((k) => S(priced({ kind: k })).reason === 'bad_kind'));
  ok('a sweep needs its document reference, its tax answer and a real date', S(priced({ doc: {} })).reason === 'needs_doc_ref' && S(priced({ taxIncluded: undefined })).reason === 'tax_required'
    && S(priced({ observedOn: '2026-12-29' })).reason === 'bad_date' && S(priced({ observedOn: '2026-02-30' })).reason === 'bad_date');
  ok('a sweep row can not bring an item of its own', S(priced({ offer: { supplierId: 'other_testco', sku: 'TEST-0001', title: 'x' } })).value.offer === null);
  const typed = L.sanitizeObservation(priced({ kind: 'portal_read' }), { origin: 'callable', channel: 'manual', nowMs: NOW });
  ok('a typed price keeps the shape it had: no status, stock or discontinued field', typed.ok && !('priceStatus' in typed.value) && !('availability' in typed.value) && !('discontinued' in typed.value));
  ok('a typed row can not be a check', L.sanitizeObservation(noPrice(), { channel: 'manual', nowMs: NOW }).reason === 'bad_kind');
}

console.log('\nIds');
{
  const v = (r) => L.sanitizeObservation(r, CTX).value;
  ok('the same look read twice is one row', L.obsIdFor(v(noPrice())) === L.obsIdFor(v(noPrice({ note: 'other words', availability: 'in_stock' }))));
  ok('a different answer, day or branch is another row', new Set([noPrice(), noPrice({ priceStatus: 'price_not_shown' }), noPrice({ observedOn: ymd(1) }), noPrice({ doc: { type: 'portal', ref: 'south' } }), priced()].map((r) => L.obsIdFor(v(r)))).size === 5);
  ok('a product id is made from the item, the same every time, and is told from a library id', L.catalogProductIdFor(OFFER) === L.catalogProductIdFor(OFFER) && /^cp_[0-9a-f]{16}$/.test(L.catalogProductIdFor(OFFER))
    && L.catalogProductIdFor(OFFER) !== L.catalogProductIdFor(OFFER + 'x') && L.isCatalogProductId(L.catalogProductIdFor(OFFER)) && !L.isCatalogProductId('shingle_001') && !L.isCatalogProductId('cp_x'));
}

// Stored rows, as recomputeLatest reads them.
let seq = 0;
function stored(r, daysAgo, o) {
  const v = L.sanitizeObservation(Object.assign({}, r, { observedOn: ymd(daysAgo) }), CTX).value;
  const at = Date.parse(v.observedOn + 'T12:00:00Z');
  return Object.assign({ obsId: 'o' + (++seq), compare: true, attested: true, voided: false, observedAtMs: at, createdAtMs: NOW + seq, source: { channel: L.SWEEP_CHANNEL } }, v, o || {});
}
const offer = { supplierId: 'other_testco', pack: PACK3, latest: null };
const sum = (rows, o) => L.summarize(Object.assign({}, offer, o), rows, NOW, 30);

console.log('\nWhat each branch last showed');
{
  const old = stored(priced(), 30), south = stored(priced({ locationId: 'south', priceMicros: 22220000, doc: { type: 'portal', ref: 'south' } }), 2);
  const newer = stored(priced({ priceMicros: 33330000, availability: 'call_branch' }), 1);
  const s = sum([old, south, newer]);
  ok('each branch has its own state', same(Object.keys(s.branches).sort(), ['north', 'south']));
  const n = s.branches.north;
  ok('the newest look wins, with its price, unit, per-square price and dates', n.priceMicros === 33330000 && n.statedUnit === 'BDL' && n.uomRaw === 'BD' && n.catalogMicros === 33330000 * 3 && n.verifiedOn === ymd(1) && n.checkedOn === ymd(1) && n.priceStatus === 'verified_live', n);
  ok('a stock note does not touch the price', n.availability === 'call_branch' && n.priceStatus === 'verified_live');

  const gone = stored(noPrice({ priceStatus: 'price_at_invoicing' }), 0);
  const g = sum([old, south, newer, gone]);
  const gn = g.branches.north;
  ok('a newer look with no price: the price is null, the old one is kept as history with its own date', gn.priceStatus === 'price_at_invoicing' && gn.priceMicros === null && gn.catalogMicros === null && gn.checkedOn === ymd(0) && gn.verifiedOn === ymd(1)
    && gn.lastPrice.priceMicros === 33330000 && gn.lastPrice.observedOn === ymd(1), gn);
  ok('...and that price no longer ranks, while another branch still does', g.best.locationId === 'south' && g.bestComparable.locationId === 'south', g.best);
  ok('...and with no other branch nothing ranks', sum([newer, gone]).best === null && sum([newer, gone]).bestComparable === null);
  ok('...a check is not counted as a price and never shows in the recent prices', sum([newer, gone]).count === 1 && sum([newer, gone]).recent.length === 1);
  const quote = Object.assign({}, newer, { obsId: 'q1', kind: 'quote', validThroughMs: NOW + 5 * DAY });
  ok('a quote from that branch still stands: the site going quiet does not cancel paper', sum([newer, gone, quote]).best.obsId === 'q1');
  ok('a price read again after the check ranks again', sum([newer, gone, stored(priced({ priceMicros: 44440000 }), 0)]).best.priceMicros === 44440000);

  ok('voiding the newest look puts the state before it back', same(sum([old, south, newer, Object.assign({}, gone, { voided: true })]).branches, s.branches));
  ok('an older look read later does not replace a newer one', same(L.branchStates([stored(priced({ priceMicros: 55550000 }), 20)].concat([newer]).sort((a, b) => b.observedAtMs - a.observedAtMs)).north.priceMicros, 33330000));
  const never = sum([stored(noPrice({ locationId: null, doc: { type: 'portal', ref: 'none' } }), 0)]);
  ok('a branch nobody named is kept under its own key, and a product never priced says so', never.branches._none.priceMicros === null && never.branches._none.verifiedOn === null && never.branches._none.lastPrice === null && never.best === null);
  ok('a receipt or a typed note is no site look: no branch state', same(sum([Object.assign({}, newer, { kind: 'paid' }), Object.assign({}, newer, { kind: 'manual' })]).branches, {}));
  const noPack = L.summarize({ supplierId: 'other_testco', pack: { purchaseUnit: 'BDL', catalogUnit: 'SQ', num: null, den: null, status: 'unknown' } }, [newer], NOW, 30).branches.north;
  ok('with no confirmed pack size the price is kept as stated, with no per-square price', noPack.priceMicros === 33330000 && noPack.catalogMicros === null);
}

console.log('\nA product its suppliers carry');
{
  const good = { name: '  Testco   Example Shingle ', brand: 'Testco', category: 'roofing_shingles', sourceCategory: 'Shingles', catalogUnit: 'SQ', coverage: { bundlesPerSq: 3 },
    aliases: ['Example Shingle', 'example shingle', ''], colors: ['Slate'], barcodes: ['00000000'], needsReview: ['generic_name', 'made_up'] };
  const C = (o) => L.sanitizeCatalogProduct(Object.assign({}, good, o));
  const v = C().value;
  ok('a product keeps its facts, trimmed and without repeats', v.name === 'Testco Example Shingle' && same(v.aliases, ['Example Shingle']) && v.catalogUnit === 'SQ' && v.coverage.bundlesPerSq === 3 && v.status === 'active' && same(v.needsReview, ['generic_name']), v);
  ok('a fact nobody stated is null', v.coverage.sqPerRoll === null && v.dimensions === null && L.sanitizeCatalogProduct({ name: 'x' }).value.catalogUnit === null && L.sanitizeCatalogProduct({ name: 'x' }).value.brand === null);
  const leaky = C({ priceMicros: 11110000, note: 'private', supplierId: 'other_testco', cost: { good: 1 }, latest: {} }).value;
  ok('a price, a note, a supplier or a cost can not get in', same(Object.keys(leaky), Object.keys(v)) && !/private|testco_|11110000/.test(JSON.stringify(leaky)));
  ok('a missing name, a bad category, unit, coverage or barcode is refused', C({ name: ' ' }).reason === 'title_required' && C({ category: 'Fasteners & More' }).reason === 'bad_category' && C({ catalogUnit: 'sq' }).reason === 'bad_pack'
    && C({ coverage: { sqPerRoll: 0 } }).reason === 'bad_pack' && C({ coverage: { bundlesPerSq: '3' } }).reason === 'bad_pack' && C({ barcodes: ['12ab'] }).reason === 'bad_upc');
}

console.log('\nThe copy script');
{
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'sync-price-logic.js'), '--check'], { encoding: 'utf8' });
  ok('scripts/sync-price-logic.js --check says the two copies match', r.status === 0 && /match/.test(r.stdout), r.stdout + r.stderr);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
