/**
 * price-logic.js (screen copy): pure logic for the supplier price ledger
 * (js/price-ledger.js and js/price-offers-ui.js, 2026-11). Exposes window.NBDPriceLogic.
 *
 * The block between the SHARED markers is a byte-for-byte copy of the same block in
 * functions/price-logic.js. tests/price-logic-2026-11.test.js fails if the two drift
 * apart, so units, money, the evidence ladder, the ranking and the sanitizers behave
 * the same on the server and on the phone. Edit the server file first, then run
 * node scripts/sync-price-logic.js.
 *
 * Nothing here reads or writes anything, and no price is ever invented: a missing
 * conversion is null, never a guess.
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;

// ---- BEGIN SHARED (copied byte-for-byte into docs/pro/js/price-logic.js; tests/price-logic-2026-11 parity) ----
var FLAG_NAME = 'supplierPricing';
var FLAG_DEFAULT = false;

var PL_DAY_MS = 86400000;
var PL_MAX_PRICE_MICROS = 100000000000;   // 10^11 micro-dollars
var PL_MAX_PACK_NUM = 100000;
var PL_MAX_PACK_DEN = 10000;
var PL_PAID_FRESH_DAYS = 60;
var PL_PORTAL_FRESH_DAYS = 7;
var PL_QUOTE_VALID_DAYS = 30;
var PL_SUMMARY_ROWS = 200;
var PL_RECENT_MAX = 8;

// The integrations the product knows. Which ones a tenant uses is its supplierAccounts.
var SUPPLIERS = {
  homedepot: { label: 'Home Depot', type: 'retail', skuKinds: ['store_sku', 'internet_sku'], hosts: ['homedepot.com'] },
  lowes: { label: "Lowe's", type: 'retail', skuKinds: ['item_number', 'model'], hosts: ['lowes.com'] },
  menards: { label: 'Menards', type: 'retail', skuKinds: ['store_sku'], hosts: ['menards.com'] },
  abc: { label: 'ABC Supply', type: 'distributor', skuKinds: ['item_number'], hosts: ['abcsupply.com'] },
  srs: { label: 'SRS Distribution', type: 'distributor', skuKinds: ['item_number'], hosts: ['roofhub.pro', 'srsdistribution.com'] },
  qxo: { label: 'QXO (Beacon)', type: 'distributor', skuKinds: ['item_number'], hosts: ['qxo.com'] },
  gulfeagle: { label: 'Gulfeagle Supply', type: 'distributor', skuKinds: ['item_number'], hosts: ['gulfeaglesupply.com'] },
  mbs: { label: 'Modern Builders Supply', type: 'distributor', skuKinds: ['item_number'], hosts: ['modernbuilderssupply.com'] },
  other: { label: 'Other', type: 'either', skuKinds: [], hosts: [] }
};
var PL_OTHER_ID = /^other_[a-z0-9]{2,24}$/;

/** The registry row for a supplier id (`other_<slug>` shares the `other` row), or null. */
function supplierOf(id) {
  var s = String(id == null ? '' : id);
  if (Object.prototype.hasOwnProperty.call(SUPPLIERS, s)) return SUPPLIERS[s];
  return PL_OTHER_ID.test(s) ? SUPPLIERS.other : null;
}

// Stated and purchase units. Catalog units are the keys of NBD_UNITS and are NOT
// the same strings (the catalog says BDNL for a bundle, and CT is "Container"),
// so unit equality is never a string compare: it goes through CATALOG_UNIT_OF.
var UNITS = ['BDL', 'RL', 'BX', 'PC', 'EA', 'SHT', 'SQ', 'LF', 'SF', 'GAL', 'PAIL', 'TUBE', 'BAG', 'CTN', 'PLT', 'LB', 'KIT', 'PNL'];
var CATALOG_UNIT_OF = { BDL: 'BDNL', RL: 'RL', BX: 'BX', PC: 'PC', EA: 'EA', SQ: 'SQ', LF: 'LF', SF: 'SF', GAL: 'GAL', TUBE: 'TUBE', BAG: 'BAG' };
var NO_PURCHASE_TWIN = ['CT', 'HR', 'RM', 'JOB', 'DAY'];
var PL_UOM_ALIASES = {
  BDL: ['BDL', 'BDNL', 'BD', 'BNDL', 'BUNDLE', 'BUNDLES', 'BDLE'],
  RL: ['RL', 'ROLL', 'ROLLS', 'RO'],
  BX: ['BX', 'BOX', 'BOXES'],
  PC: ['PC', 'PCS', 'PIECE', 'PIECES'],
  EA: ['EA', 'EACH'],
  SHT: ['SHT', 'SHEET', 'SHEETS', 'SH'],
  SQ: ['SQ', 'SQUARE', 'SQUARES'],
  LF: ['LF', 'LINFT', 'LIN FT', 'LINEAR FT', 'LINEAR FOOT', 'LINEAR FEET', 'FT'],
  SF: ['SF', 'SQFT', 'SQ FT', 'SQUARE FOOT', 'SQUARE FEET'],
  GAL: ['GAL', 'GALLON', 'GALLONS', 'GA'],
  PAIL: ['PAIL', 'PAILS', 'PL', 'BKT', 'BUCKET', 'BUCKETS'],
  TUBE: ['TUBE', 'TUBES', 'TB', 'TUB', 'TUBS'],
  BAG: ['BAG', 'BAGS', 'BG'],
  CTN: ['CTN', 'CARTON', 'CARTONS'],
  PLT: ['PLT', 'PALLET', 'PALLETS', 'PAL'],
  LB: ['LB', 'LBS', 'POUND', 'POUNDS'],
  KIT: ['KIT', 'KITS'],
  PNL: ['PNL', 'PNLS', 'PANEL', 'PANELS']
};

/**
 * The gallons in a unit that names a container by its size ("5G", "3 GAL"), or
 * null. A container of more than one gallon is bought by the pail; its size goes
 * into the pack (1 pail = 5 gallons) and is never dropped.
 */
function uomGallons(text) {
  var m = /^(\d{1,2})\s*(?:G|GAL|GALLON|GALLONS)$/.exec(String(text == null ? '' : text).toUpperCase().replace(/[.\s]+/g, ' ').replace(/^\s+|\s+$/g, ''));
  return (m && Number(m[1]) > 0) ? Number(m[1]) : null;
}

/**
 * A supplier's unit text to { unit, per }. `per` is 1, 100 ("per C") or 1000
 * ("per M"). `unit` is null when the text names only a per-hundred or
 * per-thousand basis. Text nobody knows returns null: there is no default unit.
 */
function normaliseUom(text) {
  var t = String(text == null ? '' : text).toUpperCase().replace(/[.\s]+/g, ' ').replace(/^\s+|\s+$/g, '');
  if (!t) return null;
  var per = 1;
  var m = /(?:^|\s)(?:PER|\/)\s*(C|100|M|1000)$/.exec(t) || /\/(C|100|M|1000)$/.exec(t);
  if (m) {
    per = (m[1] === 'C' || m[1] === '100') ? 100 : 1000;
    t = t.slice(0, m.index).replace(/^\s+|\s+$/g, '');
    if (!t) return { unit: null, per: per };
  }
  t = t.replace(/^(?:PER|\/)\s*/, '');
  var gallons = uomGallons(t);
  if (gallons !== null) return { unit: gallons === 1 ? 'GAL' : 'PAIL', per: per };
  for (var i = 0; i < UNITS.length; i++) {
    if (PL_UOM_ALIASES[UNITS[i]].indexOf(t) !== -1) return { unit: UNITS[i], per: per };
  }
  return null;
}

/** Is this purchase unit the same thing as this catalog unit? Never a string compare. */
function sameUnit(purchaseUnit, catalogUnit) {
  return Object.prototype.hasOwnProperty.call(CATALOG_UNIT_OF, purchaseUnit) && CATALOG_UNIT_OF[purchaseUnit] === catalogUnit;
}

function plIsPosInt(n) { return typeof n === 'number' && isFinite(n) && Math.floor(n) === n && n > 0; }

/** A pack with a usable conversion: one purchase unit = num / den catalog units. */
function validPack(pack) {
  return !!pack && pack.status === 'known' && UNITS.indexOf(pack.purchaseUnit) !== -1
    && typeof pack.catalogUnit === 'string' && pack.catalogUnit.length > 0
    && plIsPosInt(pack.num) && pack.num <= PL_MAX_PACK_NUM && plIsPosInt(pack.den) && pack.den <= PL_MAX_PACK_DEN;
}

function plGcd(a, b) { while (b) { var t = a % b; a = b; b = t; } return a; }

/**
 * A suggested conversion, or null. Always `verified: false`: it is saved only when a
 * person accepts it. Same unit is 1 to 1 and coverage is ignored (a roll bought for a
 * product priced per roll is not "squares per roll").
 */
function suggestPack(purchaseUnit, catalogUnit, coverage) {
  if (UNITS.indexOf(purchaseUnit) === -1 || !catalogUnit) return null;
  if (sameUnit(purchaseUnit, catalogUnit)) return { num: 1, den: 1, basis: 'same_unit', verified: false };
  var c = coverage || {};
  if (purchaseUnit === 'BDL' && catalogUnit === 'SQ' && plIsPosInt(c.bundlesPerSq) && c.bundlesPerSq <= PL_MAX_PACK_DEN) {
    return { num: 1, den: c.bundlesPerSq, basis: 'seed_coverage', verified: false };
  }
  if (purchaseUnit === 'RL' && catalogUnit === 'SQ' && typeof c.sqPerRoll === 'number' && c.sqPerRoll > 0) {
    var hundredths = Math.round(c.sqPerRoll * 100);
    var g = plGcd(hundredths, 100);
    var num = hundredths / g, den = 100 / g;
    if (plIsPosInt(num) && num <= PL_MAX_PACK_NUM) return { num: num, den: den, basis: 'seed_coverage', verified: false };
  }
  if (purchaseUnit === 'PAIL' && catalogUnit === 'GAL' && plIsPosInt(c.galPerUnit) && c.galPerUnit <= PL_MAX_PACK_NUM) {
    return { num: c.galPerUnit, den: 1, basis: 'seed_coverage', verified: false };
  }
  return null;
}

/**
 * A decimal string ("11.1111", "$1,111.00") to integer micro-dollars by digit
 * arithmetic: up to six decimals, no float. Anything else is null.
 */
function moneyTextToMicros(text) {
  var t = String(text == null ? '' : text).replace(/^\s+|\s+$/g, '');
  if (t.charAt(0) === '$') t = t.slice(1).replace(/^\s+/, '');
  if (/^\d{1,3}(,\d{3})+(\.\d{1,6})?$/.test(t)) t = t.replace(/,/g, '');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(t)) return null;
  var parts = t.split('.');
  var frac = (parts[1] || '');
  while (frac.length < 6) frac += '0';
  var micros = Number(parts[0]) * 1000000 + Number(frac);
  return (Number.isSafeInteger(micros) && micros <= PL_MAX_PRICE_MICROS) ? micros : null;
}
function centsToMicros(c) { return c * 10000; }
function microsToCents(m) { return Math.round(m / 10000); }

/**
 * Micro-dollars as text for a screen: "$1,111.00". A price that is not a whole
 * number of cents keeps four decimals ("$0.1111"). Not a number: an empty string,
 * so a missing price is never shown as $0.00.
 */
function microsToText(m) {
  if (typeof m !== 'number' || !Number.isSafeInteger(m) || m < 0) return '';
  var places = (m % 10000 === 0) ? 2 : 4;
  var unit = places === 2 ? 10000 : 100;
  var scaled = Math.round(m / unit), per = places === 2 ? 100 : 10000;
  var whole = Math.floor(scaled / per), frac = String(scaled % per);
  while (frac.length < places) frac = '0' + frac;
  return '$' + String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + frac;
}

/**
 * A stated price to the price of ONE catalog unit: { micros, flag }.
 *   pack unknown                      -> null
 *   stated per the purchase unit      -> price * den / (num * per)
 *   stated per the catalog unit       -> price / per, flag stated_per_catalog_unit
 *   any other unit                    -> null, flag unit_mismatch
 */
function toCatalogMicros(priceMicros, per, statedUnit, pack) {
  if (!validPack(pack)) return { micros: null, flag: null };
  if (!plIsPosInt(priceMicros) || priceMicros > PL_MAX_PRICE_MICROS) return { micros: null, flag: null };
  if (per !== 1 && per !== 100 && per !== 1000) return { micros: null, flag: null };
  if (statedUnit === pack.purchaseUnit) {
    var top = priceMicros * pack.den, bottom = pack.num * per;
    if (!Number.isSafeInteger(top) || !Number.isSafeInteger(bottom)) return { micros: null, flag: null };
    return { micros: Math.round(top / bottom), flag: null };
  }
  if (sameUnit(statedUnit, pack.catalogUnit)) return { micros: Math.round(priceMicros / per), flag: 'stated_per_catalog_unit' };
  return { micros: null, flag: 'unit_mismatch' };
}

/**
 * Does this price look like a per-<unit A> price entered as per-<unit B>?
 * With a reference: the new price over the reference is within 15% of num/den or
 * den/num. Skipped when the pack ratio is close to 1 (up to 6 to 5 either way),
 * where it would fire on ordinary price moves. With no reference: above the
 * product's sell, or below 5% of it.
 */
function suspectUnitSwap(newCatalogMicros, referenceMicros, pack, sellMicros) {
  if (!plIsPosInt(newCatalogMicros)) return false;
  if (plIsPosInt(referenceMicros)) {
    if (!validPack(pack)) return false;
    var k = pack.num / pack.den;
    if (Math.max(pack.num, pack.den) * 5 <= Math.min(pack.num, pack.den) * 6) return false;
    var r = newCatalogMicros / referenceMicros;
    return Math.abs(r - k) <= 0.15 * k || Math.abs(r - 1 / k) <= 0.15 / k;
  }
  if (plIsPosInt(sellMicros)) return newCatalogMicros > sellMicros || newCatalogMicros * 20 < sellMicros;
  return false;
}

// portal_check (2026-12-26): the supplier's site was looked at and showed no price. It has
// no price of its own, never ranks, and never stands for zero.
var KINDS = ['paid', 'quote', 'contract', 'price_sheet', 'portal_read', 'manual', 'api_account', 'live_shelf', 'portal_check'];
var CALLER_KINDS = ['paid', 'quote', 'contract', 'price_sheet', 'portal_read', 'manual'];
var PL_PAPER_KINDS = ['paid', 'quote', 'contract', 'price_sheet', 'portal_read', 'api_account'];
var PL_DATED_KINDS = ['quote', 'contract', 'price_sheet'];

// Product Library Phase 1 (J-073, Joe 2026-12-26): a sweep of several suppliers' sites in
// one file. What the site said about the price, kept apart from what it said about stock.
var PRICE_STATUSES = ['verified_live', 'call_branch', 'price_at_invoicing', 'price_not_shown'];
var AVAILABILITY = ['in_stock', 'call_branch', 'out_of_stock', 'unknown'];
var SWEEP_CHANNEL = 'supplier_sweep';
var SWEEP_KINDS = ['portal_read', 'portal_check'];
var PL_NO_BRANCH = '_none';

function plQuoteDays(d) { return (plIsPosInt(d) && d <= 365) ? d : PL_QUOTE_VALID_DAYS; }

/** Evidence level 1 (best) to 5. Every kind and age has exactly one level. */
function evidenceLevel(obs, nowMs, quoteValidDays) {
  var kind = obs && obs.kind, age = nowMs - (obs ? obs.observedAtMs : 0);
  if (kind === 'paid') return age <= PL_PAID_FRESH_DAYS * PL_DAY_MS ? 1 : 3;
  if (PL_DATED_KINDS.indexOf(kind) !== -1) {
    if (typeof obs.validThroughMs === 'number') return obs.validThroughMs >= nowMs ? 1 : 4;
    return age <= plQuoteDays(quoteValidDays) * PL_DAY_MS ? 1 : 4;
  }
  if (kind === 'portal_read' || kind === 'api_account') return age <= PL_PORTAL_FRESH_DAYS * PL_DAY_MS ? 2 : 5;
  return 5;
}

/** The moment this row's level next changes, or null when it never does. */
function plNextBoundary(obs, nowMs, quoteValidDays) {
  var kind = obs.kind, b = null;
  if (kind === 'paid') b = obs.observedAtMs + PL_PAID_FRESH_DAYS * PL_DAY_MS;
  else if (PL_DATED_KINDS.indexOf(kind) !== -1) b = (typeof obs.validThroughMs === 'number') ? obs.validThroughMs : obs.observedAtMs + plQuoteDays(quoteValidDays) * PL_DAY_MS;
  else if (kind === 'portal_read' || kind === 'api_account') b = obs.observedAtMs + PL_PORTAL_FRESH_DAYS * PL_DAY_MS;
  return (b !== null && b >= nowMs) ? b : null;
}

function plNewer(a, b) {
  if (a.observedAtMs !== b.observedAtMs) return a.observedAtMs > b.observedAtMs;
  return (a.createdAtMs || 0) > (b.createdAtMs || 0);
}

/**
 * Step A.1: the rows that can rank. Voided rows and rows with no per-catalog-unit
 * price never rank; of the rest only the newest per (kind, branch) is current.
 */
function currentRows(rows) {
  var byKey = {}, order = [];
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (!r || r.voided === true || !plIsPosInt(r.catalogMicros)) continue;
    var key = r.kind + '|' + (r.locationId == null ? '' : r.locationId);
    if (!Object.prototype.hasOwnProperty.call(byKey, key)) { byKey[key] = r; order.push(key); }
    else if (plNewer(r, byKey[key])) byKey[key] = r;
  }
  var out = [];
  for (var j = 0; j < order.length; j++) out.push(byKey[order[j]]);
  return out;
}

/**
 * The offer's current row. Pass 1 admits the tenant's own paperwork and account
 * prices; a typed note or a shelf price ranks only when pass 1 is empty. Inside a
 * pass: lower level, then newer. Price is never a tie-break inside one offer.
 */
function bestForOffer(rows, nowMs, quoteValidDays, comparableOnly) {
  var cur = currentRows(rows), pool = [];
  for (var i = 0; i < cur.length; i++) if (!comparableOnly || cur[i].compare === true) pool.push(cur[i]);
  var pass = [];
  for (var j = 0; j < pool.length; j++) if (PL_PAPER_KINDS.indexOf(pool[j].kind) !== -1) pass.push(pool[j]);
  if (!pass.length) pass = pool;
  var best = null, bestLevel = 0;
  for (var k = 0; k < pass.length; k++) {
    var lvl = evidenceLevel(pass[k], nowMs, quoteValidDays);
    if (best === null || lvl < bestLevel || (lvl === bestLevel && plNewer(pass[k], best))) { best = pass[k]; bestLevel = lvl; }
  }
  return best;
}

// SHA-1 over UTF-8 bytes, as 40 hex characters. Ids only; nothing here is a secret.
function plSha1(str) {
  var s = unescape(encodeURIComponent(String(str))), n = s.length, words = [], i;
  for (i = 0; i < n; i++) words[i >> 2] |= s.charCodeAt(i) << (24 - (i % 4) * 8);
  words[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
  words[(((n + 8) >> 6) << 4) + 15] = n * 8;
  var h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0, w = [];
  function rol(x, c) { return (x << c) | (x >>> (32 - c)); }
  for (var b = 0; b < words.length; b += 16) {
    var a = h0, bb = h1, c = h2, d = h3, e = h4;
    for (var t = 0; t < 80; t++) {
      w[t] = t < 16 ? (words[b + t] | 0) : rol(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
      var f = t < 20 ? ((bb & c) | (~bb & d)) : t < 40 ? (bb ^ c ^ d) : t < 60 ? ((bb & c) | (bb & d) | (c & d)) : (bb ^ c ^ d);
      var kk = t < 20 ? 0x5A827999 : t < 40 ? 0x6ED9EBA1 : t < 60 ? 0x8F1BBCDC : 0xCA62C1D6;
      var tmp = (rol(a, 5) + f + e + kk + w[t]) | 0;
      e = d; d = c; c = rol(bb, 30); bb = a; a = tmp;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + bb) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  var out = '', hs = [h0, h1, h2, h3, h4];
  for (i = 0; i < 5; i++) out += ('00000000' + (hs[i] >>> 0).toString(16)).slice(-8);
  return out;
}

/**
 * The offer id for one SKU at one supplier. A SKU made only of letters, digits and
 * dashes gives `<supplierId>_<sku>` (equal to the legacy keyFor for the five legacy
 * stores); a SKU the cleaner changed keeps a short hash so 12/34 and 1234 stay two
 * offers; no SKU at all hashes the title and purchase unit.
 */
function offerIdFor(supplierId, sku, title, purchaseUnit) {
  var sup = String(supplierId == null ? '' : supplierId);
  var raw = String(sku == null ? '' : sku).replace(/^\s+|\s+$/g, '');
  var clean = raw.replace(/[^A-Za-z0-9-]/g, '');
  if (!raw) return sup + '_x' + plSha1(String(title == null ? '' : title).toLowerCase() + '|' + String(purchaseUnit == null ? '' : purchaseUnit)).slice(0, 10);
  if (clean === raw) return sup + '_' + clean;
  return sup + '_' + clean + '-h' + plSha1(raw).slice(0, 6);
}

/** The id of a row read from a document: the same fact read twice is one row. A check with no price is told apart by what the site said. */
function obsIdFor(row) {
  var doc = (row && row.doc) || {};
  return plSha1([row.offerId, row.kind, doc.type || '', doc.ref || '', row.observedOn, row.statedUnit == null ? '' : row.statedUnit, row.per, row.priceMicros == null ? (row.priceStatus || '') : row.priceMicros].join('|')).slice(0, 28);
}

function plText(v, max) {
  if (v == null) return '';
  return String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').slice(0, max);
}
function plTextOrNull(v, max) { var t = plText(v, max); return t ? t : null; }
function plBad(reason) { return { ok: false, reason: reason }; }
function plOkSupplierId(id) { return typeof id === 'string' && supplierOf(id) !== null; }

/** YYYY-MM-DD for a real calendar day, as UTC midnight ms; else null. */
function plDateMs(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s));
  if (!m) return null;
  var ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  var d = new Date(ms);
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return ms;
}

/** The host of an https URL, or null (http, a userinfo part and a bare host are all refused). */
function plHttpsHost(url) {
  var m = /^https:\/\/([A-Za-z0-9.-]+)(?::\d{1,5})?(?:[\/?#]|$)/.exec(String(url == null ? '' : url));
  return m ? m[1].toLowerCase() : null;
}

/** May this supplier's offers link to this URL? Registry hosts only; `other` takes any https host. */
function urlAllowedFor(supplierId, url) {
  var sup = supplierOf(supplierId), host = plHttpsHost(url);
  if (!sup || !host || String(url).length > 500) return false;
  if (!sup.hosts.length) return true;
  for (var i = 0; i < sup.hosts.length; i++) {
    var h = sup.hosts[i];
    if (host === h || host.slice(-(h.length + 1)) === '.' + h) return true;
  }
  return false;
}

/** A supplier account as a caller may save it: { ok, value } or { ok: false, reason }. `link` is server-only. */
function sanitizeSupplierAccount(d) {
  d = d || {};
  if (!plOkSupplierId(d.supplierId)) return plBad('bad_supplier');
  var reg = supplierOf(d.supplierId), custom = reg === SUPPLIERS.other;
  var label = plText(d.label, 60);
  if (custom && d.supplierId !== 'other' && !label) return plBad('label_required');
  var type = reg.type;
  if (type === 'either') {
    if (d.type !== 'retail' && d.type !== 'distributor') return plBad('bad_type');
    type = d.type;
  }
  var locs = [], seen = {}, preferred = 0;
  if (d.locations != null) {
    if (!Array.isArray(d.locations) || d.locations.length > 20) return plBad('bad_locations');
    for (var i = 0; i < d.locations.length; i++) {
      var L = d.locations[i] || {};
      if (typeof L.id !== 'string' || !/^[a-z0-9-]{1,24}$/.test(L.id) || seen[L.id]) return plBad('bad_locations');
      seen[L.id] = true;
      if (L.preferred === true) preferred++;
      locs.push({ id: L.id, label: plText(L.label, 60), storeNumber: plTextOrNull(L.storeNumber, 20), branchNumber: plTextOrNull(L.branchNumber, 20), zip: plTextOrNull(L.zip, 10), preferred: L.preferred === true });
    }
    if (locs.length && preferred !== 1) return plBad('bad_locations');
  }
  var rep = null;
  if (d.rep != null) {
    if (typeof d.rep !== 'object') return plBad('bad_rep');
    rep = { name: plText(d.rep.name, 120), phone: plText(d.rep.phone, 120), email: plText(d.rep.email, 120) };
  }
  var terms = null;
  if (d.terms != null) {
    var T = d.terms;
    var fee = T.deliveryFeeCents == null ? 0 : T.deliveryFeeCents, min = T.minOrderCents == null ? 0 : T.minOrderCents;
    var days = T.quoteValidDays == null ? PL_QUOTE_VALID_DAYS : T.quoteValidDays;
    if (!Number.isSafeInteger(fee) || fee < 0 || !Number.isSafeInteger(min) || min < 0 || !plIsPosInt(days) || days > 365) return plBad('bad_terms');
    terms = { deliveryFeeCents: fee, minOrderCents: min, quoteValidDays: days };
  }
  var pf = [];
  if (d.preferredFor != null) {
    if (!Array.isArray(d.preferredFor) || d.preferredFor.length > 16) return plBad('bad_preferred_for');
    for (var j = 0; j < d.preferredFor.length; j++) {
      if (typeof d.preferredFor[j] !== 'string' || !/^[a-z0-9_]{1,40}$/.test(d.preferredFor[j])) return plBad('bad_preferred_for');
      if (pf.indexOf(d.preferredFor[j]) === -1) pf.push(d.preferredFor[j]);
    }
  }
  var acct = plText(d.accountRef, 40);
  return { ok: true, value: {
    supplierId: d.supplierId, label: label || reg.label, type: type, active: d.active !== false,
    locations: locs, accountRef: acct ? acct.slice(-4) : null, rep: rep, terms: terms, preferredFor: pf
  } };
}

var PL_SKU_KINDS = ['store_sku', 'item_number', 'internet_sku', 'mfr_part', 'none'];
var PL_TIERS = ['good', 'better', 'best'];
var PL_MATCHES = ['exact', 'equivalent', 'comparable'];
var PL_PACK_BASES = ['manufacturer_spec', 'supplier_doc', 'owner_entered', 'seed_coverage', 'same_unit'];

/** A pack as a caller may send it. `verified` is never taken from a caller: the verifyPack op sets it. */
function sanitizePack(p) {
  p = p || {};
  if (UNITS.indexOf(p.purchaseUnit) === -1) return plBad('bad_pack');
  var cu = p.catalogUnit == null ? null : String(p.catalogUnit);
  if (cu !== null && !/^[A-Z]{1,8}$/.test(cu)) return plBad('bad_pack');
  var note = plText(p.note, 80);
  if (p.status === 'unknown' || p.status == null) {
    return { ok: true, value: { purchaseUnit: p.purchaseUnit, catalogUnit: cu, num: null, den: null, status: 'unknown', basis: null, verified: false, verifiedBy: null, verifiedAtMs: null, note: note } };
  }
  var basis = PL_PACK_BASES.indexOf(p.basis) !== -1 ? p.basis : 'owner_entered';
  var v = { purchaseUnit: p.purchaseUnit, catalogUnit: cu, num: p.num, den: p.den, status: 'known', basis: basis, verified: false, verifiedBy: null, verifiedAtMs: null, note: note };
  if (p.status !== 'known' || !validPack(v) || NO_PURCHASE_TWIN.indexOf(cu) > 0) return plBad('bad_pack');
  return { ok: true, value: v };
}

/** An offer as a caller may save it. Unknown keys are dropped; `latest`, `nextCheckMs`, `photo` are server-only. */
function sanitizeOffer(d) {
  d = d || {};
  if (!plOkSupplierId(d.supplierId)) return plBad('bad_supplier');
  var sku = d.sku == null ? '' : String(d.sku).replace(/^\s+|\s+$/g, '');
  if (sku.length > 40 || /[\u0000-\u001F\u007F]/.test(sku)) return plBad('bad_sku');
  var title = plText(d.title, 160);
  if (!title) return plBad('title_required');
  var url = null;
  if (d.url != null && d.url !== '') {
    if (!urlAllowedFor(d.supplierId, d.url)) return plBad('bad_url');
    url = String(d.url);
  }
  var productId = null;
  if (d.productId != null && d.productId !== '') {
    if (typeof d.productId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(d.productId)) return plBad('bad_product');
    productId = d.productId;
  }
  var alt = d.altIds || {}, upc = plTextOrNull(alt.upc, 40);
  if (upc !== null && !/^\d{8,14}$/.test(upc)) return plBad('bad_upc');
  var tiers = [];
  if (d.tiers != null) {
    if (!Array.isArray(d.tiers)) return plBad('bad_tiers');
    for (var i = 0; i < d.tiers.length; i++) {
      if (PL_TIERS.indexOf(d.tiers[i]) === -1) return plBad('bad_tiers');
      if (tiers.indexOf(d.tiers[i]) === -1) tiers.push(d.tiers[i]);
    }
  }
  if (!tiers.length) tiers = ['good'];
  var match = d.match == null ? 'exact' : d.match;
  if (PL_MATCHES.indexOf(match) === -1) return plBad('bad_match');
  var pack = sanitizePack(d.pack);
  if (!pack.ok) return pack;
  var vr = d.variant || {};
  return { ok: true, value: {
    v: 1, supplierId: d.supplierId, sku: sku, skuKind: PL_SKU_KINDS.indexOf(d.skuKind) !== -1 ? d.skuKind : 'none',
    altIds: { upc: upc, model: plTextOrNull(alt.model, 40), internetSku: plTextOrNull(alt.internetSku, 40), mfrPart: plTextOrNull(alt.mfrPart, 40) },
    title: title, brand: plTextOrNull(d.brand, 60), url: url, productId: productId,
    variant: { color: plTextOrNull(vr.color, 60), size: plTextOrNull(vr.size, 60), style: plTextOrNull(vr.style, 60) },
    tiers: tiers, match: match, pack: pack.value, watch: d.watch === true, active: d.active !== false
  } };
}

var PL_PRICE_TYPES = ['net', 'list', 'account', 'promo'];
var PL_DOC_TYPES = ['receipt', 'invoice', 'quote', 'price_sheet', 'contract', 'portal', 'api', 'none'];
var PL_MIN_DATE_MS = Date.UTC(2000, 0, 1);

/**
 * One price row as a caller may send it: { ok, value } or { ok: false, reason }.
 * Only the fields named here survive. `ctx.nowMs` bounds the date (not after tomorrow).
 * `api_account` and `live_shelf` are written by server adapters only.
 */
function sanitizeObservation(row, ctx) {
  row = row || {}; ctx = ctx || {};
  if (typeof row.offerId !== 'string' || !/^[A-Za-z0-9_-]{1,120}$/.test(row.offerId)) return plBad('bad_offer');
  var sweep = ctx.channel === SWEEP_CHANNEL, check = sweep && row.kind === 'portal_check';
  if ((sweep ? SWEEP_KINDS : CALLER_KINDS).indexOf(row.kind) === -1) return plBad('bad_kind');
  // A supplier file (slice 3) is paperwork: paid, quote, contract or price sheet only.
  if (ctx.channel === 'csv_import' && PL_IMPORT_KINDS.indexOf(row.kind) === -1) return plBad('bad_kind');
  if (check ? row.priceMicros != null : (!plIsPosInt(row.priceMicros) || row.priceMicros > PL_MAX_PRICE_MICROS)) return plBad('bad_price');
  if (sweep && (PRICE_STATUSES.indexOf(row.priceStatus) === -1 || (row.priceStatus === 'verified_live') === check)) return plBad('bad_status');
  // A store export has no unit column. On those channels only, a row with no unit
  // is kept as "price as stated": it has no per-catalog-unit price until the
  // offer's pack is confirmed (catalogMicrosFor).
  var nullUnitOk = plNullUnitChannel(ctx.channel) || sweep;
  var unitText = row.statedUnit != null && row.statedUnit !== '' ? row.statedUnit : row.uomRaw;
  // A supplier file keeps unit text nobody knows in uomRaw and sends no unit: kept as stated.
  var noUnit = unitText == null || unitText === '' || ((ctx.channel === 'csv_import' || sweep) && (row.statedUnit == null || row.statedUnit === ''));
  var uom = (nullUnitOk && noUnit) ? { unit: null, per: 1 } : normaliseUom(unitText);
  if (!uom || (!uom.unit && !(nullUnitOk && noUnit))) return plBad('needs_unit');
  var per = row.per == null ? uom.per : row.per;
  if (per !== 1 && per !== 100 && per !== 1000) return plBad('bad_per');
  if (!check && PL_PRICE_TYPES.indexOf(row.priceType) === -1) return plBad('bad_price_type');
  if (!check && typeof row.taxIncluded !== 'boolean') return plBad('tax_required');
  var onMs = plDateMs(row.observedOn);
  if (onMs === null || onMs < PL_MIN_DATE_MS) return plBad('bad_date');
  if (typeof ctx.nowMs === 'number' && onMs > ctx.nowMs + PL_DAY_MS) return plBad('bad_date');
  var through = null;
  if (row.validThroughOn != null && row.validThroughOn !== '') {
    if (plDateMs(row.validThroughOn) === null) return plBad('bad_valid_through');
    through = row.validThroughOn;
  }
  if (ctx.channel === 'csv_import' && row.kind === 'quote' && through === null) return plBad('quote_needs_date');
  var qty = null;
  if (row.qty != null) {
    if (typeof row.qty !== 'number' || !isFinite(row.qty) || row.qty <= 0) return plBad('bad_qty');
    qty = row.qty;
  }
  var ext = null;
  if (row.extCents != null) {
    if (!Number.isSafeInteger(row.extCents)) return plBad('bad_ext');
    ext = row.extCents;
  }
  var loc = null;
  if (row.locationId != null && row.locationId !== '') {
    if (typeof row.locationId !== 'string' || !/^[a-z0-9-]{1,24}$/.test(row.locationId)) return plBad('bad_location');
    loc = row.locationId;
  }
  var doc = row.doc || {};
  // A file row's id is hashed from its document reference, so it must have one.
  if ((ctx.channel === 'csv_import' || sweep) && !plText(doc.ref, 80)) return plBad('needs_doc_ref');
  // The store number and the offer stub travel only on the store-export channels.
  var storeNumber = null, stub = null;
  if (plNullUnitChannel(ctx.channel)) {
    storeNumber = plTextOrNull(row.storeNumber, 20);
    if (row.offer != null) {
      stub = sanitizeStub(row.offer);
      if (stub === null) return plBad('bad_offer');
    }
  }
  var value = {
    offerId: row.offerId, kind: row.kind, priceMicros: check ? null : row.priceMicros, per: per, statedUnit: uom.unit,
    uomRaw: plText(row.uomRaw != null ? row.uomRaw : row.statedUnit, 20), qty: qty, extCents: ext,
    priceType: check ? null : row.priceType, taxIncluded: check ? null : row.taxIncluded, delivered: typeof row.delivered === 'boolean' ? row.delivered : null,
    locationId: loc, observedOn: row.observedOn, validThroughOn: through,
    doc: { type: PL_DOC_TYPES.indexOf(doc.type) !== -1 ? doc.type : 'none', ref: plText(doc.ref, 80),
      importId: ((ctx.channel === 'csv_import' || sweep) && typeof doc.importId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(doc.importId)) ? doc.importId : null },
    note: plText(row.note, sweep ? PL_SWEEP_NOTE_MAX : 200), storeNumber: storeNumber, offer: stub
  };
  // Only a sweep row says what the site showed; every other row keeps the shape it always had.
  if (sweep) {
    value.priceStatus = row.priceStatus;
    value.availability = AVAILABILITY.indexOf(row.availability) !== -1 ? row.availability : 'unknown';
    value.discontinued = row.discontinued === true;
  }
  return { ok: true, value: value };
}
var PL_SWEEP_NOTE_MAX = 500;

// ---- The company's own list of products its suppliers carry (J-073) ----

/**
 * One id space for products. A product in the company's Product Library keeps its
 * library id everywhere; one that only a supplier file knows gets `cp_` and a hash of
 * the item that first named it, so the same file read twice makes the same product.
 */
var CATALOG_PRODUCT_ID = /^cp_[0-9a-f]{16}$/;
function catalogProductIdFor(offerId) { return 'cp_' + plSha1('product|' + String(offerId == null ? '' : offerId)).slice(0, 16); }
function isCatalogProductId(id) { return typeof id === 'string' && CATALOG_PRODUCT_ID.test(id); }

var CATALOG_REVIEW = ['generic_name', 'brand_unclear', 'category_unclear', 'unit_unclear', 'no_sku', 'mixed_colors'];
var PL_COVERAGE_KEYS = ['bundlesPerSq', 'sqPerRoll', 'lfPerUnit', 'piecesPerPack', 'galPerUnit'];

/** A list of short texts: trimmed, no repeats (any case), at most `max`. Null when it is not a list. */
function plTextList(v, len, max) {
  if (v == null) return [];
  if (!Array.isArray(v)) return null;
  var out = [], seen = {};
  for (var i = 0; i < v.length && out.length < max; i++) {
    var t = plText(v[i], len), k = '$' + t.toLowerCase();
    if (t && !seen[k]) { seen[k] = true; out.push(t); }
  }
  return out;
}

/**
 * A catalog product as the server may store it at priceBook/{companyId}/
 * canonicalProducts/{cp_…}. Facts only: no price, no supplier, no note. A fact nobody
 * stated is null, never a guess. Unknown keys are dropped.
 */
function sanitizeCatalogProduct(d) {
  d = d || {};
  var name = plText(d.name, 160);
  if (!name) return plBad('title_required');
  var category = d.category == null || d.category === '' ? null : d.category;
  if (category !== null && (typeof category !== 'string' || !/^[a-z0-9_]{1,40}$/.test(category))) return plBad('bad_category');
  var unit = d.catalogUnit == null || d.catalogUnit === '' ? null : d.catalogUnit;
  if (unit !== null && (typeof unit !== 'string' || !/^[A-Z]{1,8}$/.test(unit))) return plBad('bad_pack');
  var cov = d.coverage || {}, coverage = {}, i;
  for (i = 0; i < PL_COVERAGE_KEYS.length; i++) {
    var n = cov[PL_COVERAGE_KEYS[i]];
    if (n != null && !(typeof n === 'number' && isFinite(n) && n > 0 && n <= PL_MAX_PACK_NUM)) return plBad('bad_pack');
    coverage[PL_COVERAGE_KEYS[i]] = n == null ? null : n;
  }
  var aliases = plTextList(d.aliases, 160, 20), colors = plTextList(d.colors, 60, 60), codes = plTextList(d.barcodes, 14, 20);
  if (aliases === null || colors === null || codes === null) return plBad('bad_product');
  for (i = 0; i < codes.length; i++) if (!/^\d{8,14}$/.test(codes[i])) return plBad('bad_upc');
  var review = [];
  for (i = 0; i < (Array.isArray(d.needsReview) ? d.needsReview.length : 0); i++) {
    if (CATALOG_REVIEW.indexOf(d.needsReview[i]) !== -1 && review.indexOf(d.needsReview[i]) === -1) review.push(d.needsReview[i]);
  }
  return { ok: true, value: {
    v: 1, name: name, aliases: aliases, brand: plTextOrNull(d.brand, 60), category: category, sourceCategory: plTextOrNull(d.sourceCategory, 80),
    catalogUnit: unit, coverage: coverage, colors: colors, dimensions: plTextOrNull(d.dimensions, 80), barcodes: codes,
    status: d.status === 'archived' ? 'archived' : 'active', needsReview: review
  } };
}

// Channels whose rows may arrive with no unit (a store's purchase export, and the
// one-time copy of the legacy price book, which was built from the same exports).
// A supplier file (csv_import, slice 3) may lack a unit column too.
var NULL_UNIT_CHANNELS = ['hd_csv', 'legacy_pricebook', 'csv_import'];
function plNullUnitChannel(ch) { return NULL_UNIT_CHANNELS.indexOf(ch) !== -1; }

/** The few fields of an offer a receipt line can state: { supplierId, sku, title, internetSku }, or null. */
function sanitizeStub(s) {
  if (!s || typeof s !== 'object' || !plOkSupplierId(s.supplierId)) return null;
  var sku = s.sku == null ? '' : String(s.sku).replace(/^\s+|\s+$/g, '');
  if (!sku || sku.length > 40 || /[\u0000-\u001F\u007F]/.test(sku)) return null;
  return { supplierId: s.supplierId, sku: sku, title: plText(s.title, 160) || sku, internetSku: plTextOrNull(s.internetSku, 40) };
}

/**
 * A minimal, unlinked offer built from a receipt line. sanitizePack refuses a pack
 * with no purchase unit, so the unknown pack is written out here.
 */
function stubOffer(stub) {
  var s = sanitizeStub(stub);
  if (s === null) return null;
  var reg = supplierOf(s.supplierId);
  return {
    v: 1, supplierId: s.supplierId, sku: s.sku, skuKind: reg.skuKinds.length ? reg.skuKinds[0] : 'item_number',
    altIds: { upc: null, model: null, internetSku: s.internetSku, mfrPart: null },
    title: s.title, brand: null, url: null, productId: null,
    variant: { color: null, size: null, style: null },
    tiers: ['good'], match: 'exact',
    pack: { purchaseUnit: null, catalogUnit: null, num: null, den: null, status: 'unknown', basis: null, verified: false, verifiedBy: null, verifiedAtMs: null, note: '' },
    watch: false, active: true
  };
}

/**
 * The price of one catalog unit for a stored row: { micros, flag }. A row with a
 * unit goes through toCatalogMicros. A row with no unit (a store export) is read as
 * priced per the offer's purchase unit, and only when the supplier is a retail
 * store and a person has confirmed the pack; otherwise it has no per-unit price.
 */
function catalogMicrosFor(row, offer) {
  row = row || {}; offer = offer || {};
  var pack = offer.pack;
  if (row.statedUnit != null) return toCatalogMicros(row.priceMicros, row.per, row.statedUnit, pack);
  var ch = (row.source && row.source.channel) || row.channel;
  var sup = supplierOf(offer.supplierId);
  if (plNullUnitChannel(ch) && sup && sup.type === 'retail' && validPack(pack) && pack.verified === true) {
    return toCatalogMicros(row.priceMicros, row.per, pack.purchaseUnit, pack);
  }
  return { micros: null, flag: null };
}

/**
 * One legacy price-book purchase ({ store, sku, desc, cents, qty, date, ref }) as a
 * ledger row, or null when it can not be one (no SKU, no price, a bad date, a store
 * the registry does not know). The offer id equals the legacy keyFor(store, sku).
 */
function legacyPurchaseToRow(p) {
  p = p || {};
  var stub = plLegacyStub(p.store, p.sku, p.desc);
  var cents = Math.round(Number(p.cents));
  if (stub === null || !plIsPosInt(cents) || plDateMs(p.date) === null) return null;
  var micros = centsToMicros(cents);
  if (!Number.isSafeInteger(micros) || micros > PL_MAX_PRICE_MICROS) return null;
  var qty = Number(p.qty);
  return {
    offerId: offerIdFor(stub.supplierId, stub.sku), kind: 'paid', priceMicros: micros,
    priceType: 'net', taxIncluded: false, observedOn: String(p.date),
    qty: (isFinite(qty) && qty > 0) ? qty : null,
    doc: { type: 'receipt', ref: plText(p.ref, 80) },
    offer: stub
  };
}

/** The legacy key's two halves as a stub (store and SKU cleaned exactly as the legacy keyFor cleans them), or null. */
function plLegacyStub(store, sku, desc) {
  var s = String(store == null ? '' : store).toLowerCase().replace(/[^a-z0-9]/g, '');
  var k = String(sku == null ? '' : sku).replace(/^\s+|\s+$/g, '').replace(/[^A-Za-z0-9-]/g, '');
  if (!s || !k || k.length > 40 || !plOkSupplierId(s)) return null;
  return { supplierId: s, sku: k, title: plText(desc, 160) || k, internetSku: null };
}

/** One legacy price-book item as { offerId, offer, rows }: an unlinked stub and one paid row per history entry. */
function legacyItemToLedger(key, item) {
  item = item || {};
  var stub = plLegacyStub(item.store, item.sku, item.desc);
  if (stub === null) return { offerId: null, offer: null, rows: [] };
  var rows = [], hist = Array.isArray(item.history) ? item.history : [];
  for (var i = 0; i < hist.length; i++) {
    var h = hist[i] || {};
    var r = legacyPurchaseToRow({ store: item.store, sku: item.sku, desc: item.desc, cents: h.cents, qty: h.qty, date: h.date, ref: h.ref });
    if (r) rows.push(r);
  }
  return { offerId: offerIdFor(stub.supplierId, stub.sku), offer: stubOffer(stub), rows: rows };
}

function plPoint(r, cm) {
  return { obsId: r.obsId, kind: r.kind, priceMicros: r.priceMicros, per: r.per, statedUnit: r.statedUnit, catalogMicros: cm,
    taxIncluded: r.taxIncluded === true, locationId: r.locationId == null ? null : r.locationId, observedAtMs: r.observedAtMs,
    validThroughMs: typeof r.validThroughMs === 'number' ? r.validThroughMs : null, compare: r.compare === true, attested: r.attested === true };
}

/** Newest first, as summarize sorts them. */
function plByNewest(a, b) { return plNewer(a, b) ? -1 : (plNewer(b, a) ? 1 : 0); }

/**
 * What the supplier's site last showed at each branch: { <branch id>: state }. rows:
 * live rows, newest first; only sweep kinds count (a receipt or a quote is its own
 * evidence and is ranked in `best`). `previous` is the price at the look before. A newer look that found no price keeps the old
 * one as `lastPrice`, dated, and leaves priceMicros null: never zero, never current.
 * Worked out from the history every time, so voiding an import puts the old state back.
 */
function branchStates(rows) {
  var out = {}, i;
  for (i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    if (!r || r.voided === true || SWEEP_KINDS.indexOf(r.kind) === -1) continue;
    var key = r.locationId == null ? PL_NO_BRANCH : r.locationId, priced = plIsPosInt(r.priceMicros), s = out[key];
    if (!s) {
      out[key] = {
        priceStatus: priced ? 'verified_live' : (PRICE_STATUSES.indexOf(r.priceStatus) > 0 ? r.priceStatus : 'price_not_shown'),
        priceMicros: priced ? r.priceMicros : null, per: r.per, statedUnit: r.statedUnit == null ? null : r.statedUnit, uomRaw: r.uomRaw || '',
        catalogMicros: priced && plIsPosInt(r.catalogMicros) ? r.catalogMicros : null, taxIncluded: priced ? r.taxIncluded === true : null,
        verifiedOn: priced ? (r.observedOn || null) : null, checkedOn: r.observedOn || null, lastPrice: null,
        availability: AVAILABILITY.indexOf(r.availability) !== -1 ? r.availability : 'unknown', discontinued: r.discontinued === true,
        note: r.note || '', obsId: r.obsId, previous: null
      };
    } else if (priced && s.priceMicros !== null && s.previous === null && r.observedOn !== s.verifiedOn) {
      // The look before this one, on an earlier day: what "up" and "down" are measured from.
      s.previous = { priceMicros: r.priceMicros, per: r.per, statedUnit: r.statedUnit == null ? null : r.statedUnit, taxIncluded: r.taxIncluded === true, observedOn: r.observedOn || null };
    } else if (priced && s.priceMicros === null && s.lastPrice === null) {
      s.lastPrice = { priceMicros: r.priceMicros, per: r.per, statedUnit: r.statedUnit == null ? null : r.statedUnit, taxIncluded: r.taxIncluded === true, observedOn: r.observedOn || null, obsId: r.obsId };
      s.verifiedOn = r.observedOn || null;
    }
  }
  return out;
}

/**
 * Build an offer's `latest` from a full read of its newest rows (newest first or
 * not: order does not matter). Nothing here is an increment, so two appends that
 * interleave both end with the same summary. The per-catalog-unit price is
 * re-derived from each row's stated price and the offer's CURRENT pack.
 */
function summarize(offer, rows, nowMs, quoteValidDays) {
  offer = offer || {};
  var pack = offer.pack, prev = offer.latest || null, all = (rows || []).slice();
  all.sort(plByNewest);
  var capped = all.length > PL_SUMMARY_ROWS;
  if (capped) all = all.slice(0, PL_SUMMARY_ROWS);
  var looked = [], live = [], rank = [], i;
  for (i = 0; i < all.length; i++) {
    if (!all[i] || all[i].voided === true) continue;
    var copy = {}, src = all[i];
    for (var key in src) if (Object.prototype.hasOwnProperty.call(src, key)) copy[key] = src[key];
    copy.catalogMicros = catalogMicrosFor(src, offer).micros;
    looked.push(copy);
    if (src.kind !== 'portal_check') live.push(copy);
  }
  // A site price stops ranking at a branch once a newer look there found none.
  var branches = branchStates(looked);
  for (i = 0; i < live.length; i++) {
    var at = live[i].kind === 'portal_read' ? branches[live[i].locationId == null ? PL_NO_BRANCH : live[i].locationId] : null;
    if (!at || at.priceMicros !== null) rank.push(live[i]);
  }
  var best = bestForOffer(rank, nowMs, quoteValidDays, false);
  var bestCmp = bestForOffer(rank, nowMs, quoteValidDays, true);
  var lastPaid = null, recent = [];
  for (i = 0; i < live.length; i++) {
    if (lastPaid === null && live[i].kind === 'paid') lastPaid = live[i];
    if (recent.length < PL_RECENT_MAX) recent.push({ ms: live[i].observedAtMs, m: live[i].catalogMicros, k: live[i].kind, cmp: live[i].compare === true });
  }
  var prevBest = (prev && prev.prevBest) || null;
  if (prev && prev.best && (!best || best.obsId !== prev.best.obsId)) {
    prevBest = { priceMicros: prev.best.priceMicros, catalogMicros: prev.best.catalogMicros, observedAtMs: prev.best.observedAtMs };
  }
  var next = null, cur = currentRows(rank);
  for (i = 0; i < cur.length; i++) {
    var b = plNextBoundary(cur[i], nowMs, quoteValidDays);
    if (b !== null && (next === null || b < next)) next = b;
  }
  return {
    best: best ? plPoint(best, best.catalogMicros) : null,
    bestComparable: bestCmp ? plPoint(bestCmp, bestCmp.catalogMicros) : null,
    lastPaid: lastPaid ? { obsId: lastPaid.obsId, priceMicros: lastPaid.priceMicros, per: lastPaid.per, statedUnit: lastPaid.statedUnit, catalogMicros: lastPaid.catalogMicros, taxIncluded: lastPaid.taxIncluded === true, observedAtMs: lastPaid.observedAtMs, locationId: lastPaid.locationId == null ? null : lastPaid.locationId } : null,
    shelf: null, prevBest: prevBest, lastCheck: null, recent: recent, branches: branches,
    count: live.length, countCapped: capped,
    unitState: validPack(pack) ? 'ok' : 'needs_unit',
    nextReviewMs: next, updatedAtMs: nowMs
  };
}

// ---- Slice 3 (Jo, 2026-11-17): supplier files, side-by-side prices, on-screen alerts ----

/**
 * A CSV file's text as rows of cells. Quoted cells may hold commas, line breaks and
 * doubled quotes; a byte-order mark and blank lines are dropped. No row is guessed.
 */
function parseCsv(text) {
  var s = String(text == null ? '' : text);
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  var rows = [], row = [], cell = '', quoted = false, i;
  for (i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (quoted) {
      if (ch === '"') { if (s.charAt(i + 1) === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"' && cell.replace(/\s+/g, '') === '') { quoted = true; cell = ''; }
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s.charAt(i + 1) === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  var out = [];
  for (i = 0; i < rows.length; i++) if (rows[i].join('').replace(/\s+/g, '') !== '') out.push(rows[i]);
  return out;
}

function plHeaderWords(h) { return String(h == null ? '' : h).toLowerCase().replace(/#/g, ' no ').replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, ''); }
var PL_COLUMN_WORDS = {
  sku: /^(item|item no|item number|item num|item code|item id|sku|sku no|part|part no|part number|product code|product no|product number|product id|catalog no|catalog number|mfr part|mfr part no|material|material no|material number)$/,
  title: /^(description|desc|item description|product description|product name|product|item name|name|material description)$/,
  price: /^(unit price|price|net price|net|your price|unit cost|cost|each|price each|net each|sell price|contract price|quote price|account price|live price)$/,
  unit: /^(uom|u m|um|unit|units|unit of measure|sell uom|price uom|pricing uom)$/,
  per: /^(per|price per|priced per|pricing unit|price unit|c m)$/,
  qty: /^(qty|quantity|qty ordered|qty shipped|ship qty|order qty|shipped|ordered)$/
};
var PL_COLUMNS = ['sku', 'title', 'price', 'unit', 'per', 'qty'];

/** The column index of each field by its header words, or -1. A person can change every pick. */
function guessColumns(headers) {
  var out = {}, used = {}, h = (headers || []).map(plHeaderWords);
  for (var c = 0; c < PL_COLUMNS.length; c++) {
    var key = PL_COLUMNS[c];
    out[key] = -1;
    for (var i = 0; i < h.length; i++) if (!used[i] && PL_COLUMN_WORDS[key].test(h[i])) { out[key] = i; used[i] = true; break; }
  }
  return out;
}

/** The first of the top 20 rows that names an item-number column and a price column; else 0. */
function guessHeaderRow(table) {
  for (var i = 0; i < Math.min(20, (table || []).length); i++) {
    var g = guessColumns(table[i]);
    if (g.sku !== -1 && g.price !== -1) return i;
  }
  return 0;
}

// A supplier file's three kinds (Jo): what each is stored as.
var IMPORT_DOC_KINDS = { quote: { kind: 'quote', docType: 'quote', priceType: 'account' }, price_sheet: { kind: 'price_sheet', docType: 'price_sheet', priceType: 'account' }, invoice: { kind: 'paid', docType: 'invoice', priceType: 'net' } };
var PL_IMPORT_KINDS = ['paid', 'quote', 'contract', 'price_sheet'];
var PL_IMPORT_MAX_ROWS = 5000;

/** A "per" cell: '' or 1 or EA is per one, C or 100 is per hundred, M or 1000 per thousand; else null. */
function plPerText(text) {
  var t = String(text == null ? '' : text).toUpperCase().replace(/[\s.\/]+/g, '').replace(/^PER/, '');
  if (t === '' || t === '1' || t === 'EA' || t === 'EACH') return 1;
  if (t === 'C' || t === '100') return 100;
  if (t === 'M' || t === '1000') return 1000;
  return null;
}
function plCell(row, i) { return (i == null || i < 0 || !row || i >= row.length) ? '' : String(row[i] == null ? '' : row[i]).replace(/^\s+|\s+$/g, ''); }

/**
 * One supplier file into ledger rows and a preview. opts: { supplierId, docKind
 * (quote | price_sheet | invoice), docDateOn, validThroughOn (a quote needs it),
 * taxIncluded (true or false, no default), docRef, fileName, locationId, headerRow,
 * map: { sku, title, price, unit, per, qty } (column indexes, -1 for none),
 * knownOfferIds (an object of ids already in the ledger), nowMs }.
 * Answers { ok: false, reason } for a bad setup, or { ok: true, rows, lines, counts }.
 * A row with no unit, or a unit nobody knows, is sent as stated with no unit and
 * counted as needing one; nothing is guessed. Only the file's name is kept.
 */
function buildImport(table, opts) {
  // A document read by the reader (slice 9): its id rides on every row, so the rows can be found and voided with it.
  var importId = (opts && typeof opts.importId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(opts.importId)) ? opts.importId : null;
  opts = opts || {};
  var dk = Object.prototype.hasOwnProperty.call(IMPORT_DOC_KINDS, opts.docKind) ? IMPORT_DOC_KINDS[opts.docKind] : null;
  if (!plOkSupplierId(opts.supplierId)) return plBad('bad_supplier');
  if (!dk) return plBad('bad_kind');
  if (typeof opts.taxIncluded !== 'boolean') return plBad('tax_required');
  var onMs = plDateMs(opts.docDateOn);
  if (onMs === null || onMs < PL_MIN_DATE_MS || (typeof opts.nowMs === 'number' && onMs > opts.nowMs + PL_DAY_MS)) return plBad('bad_date');
  var through = null;
  if (dk.kind === 'quote') {
    if (opts.validThroughOn == null || opts.validThroughOn === '') return plBad('quote_needs_date');
    var thMs = plDateMs(opts.validThroughOn);
    if (thMs === null || thMs < onMs) return plBad('bad_valid_through');
    through = opts.validThroughOn;
  }
  var map = opts.map || {};
  if (!(map.sku >= 0) || !(map.price >= 0)) return plBad('map_required');
  var head = (opts.headerRow >= 0) ? opts.headerRow : 0;
  var data = (table || []).slice(head + 1);
  if (data.length > PL_IMPORT_MAX_ROWS) return plBad('too_many_rows');
  var loc = (typeof opts.locationId === 'string' && /^[a-z0-9-]{1,24}$/.test(opts.locationId)) ? opts.locationId : null;
  var fileName = plText(opts.fileName, 80);
  var ref = plText(opts.docRef, 80) || fileName || (opts.docKind + '-' + opts.docDateOn + '-' + (loc || 'all'));
  var note = fileName ? plText('Imported from ' + fileName, 200) : '';
  var known = opts.knownOfferIds || {}, seenNew = {};
  var rows = [], lines = [], counts = { rows: data.length, send: 0, ok: 0, needsUnit: 0, rejected: 0, newItems: 0 };
  for (var i = 0; i < data.length; i++) {
    var r = data[i], line = { line: head + 2 + i, sku: plCell(r, map.sku), title: plText(plCell(r, map.title), 160), status: 'ok', reason: null };
    lines.push(line);
    var reject = plImportCheck(line, r, map);
    if (reject) { line.status = 'rejected'; line.reason = reject; counts.rejected++; continue; }
    var unitText = plCell(r, map.unit), perCol = plPerText(plCell(r, map.per));
    var uom = unitText ? normaliseUom(unitText) : null;
    var unit = uom ? uom.unit : null, per = (uom && uom.per !== 1) ? uom.per : perCol;
    var qtyText = plCell(r, map.qty), qty = null;
    if (qtyText && /^\d{1,7}(\.\d{1,4})?$/.test(qtyText) && Number(qtyText) > 0) qty = Number(qtyText);
    var offerId = offerIdFor(opts.supplierId, line.sku);
    line.offerId = offerId; line.priceMicros = moneyTextToMicros(plCell(r, map.price)); line.per = per; line.statedUnit = unit; line.uomRaw = plText(unitText, 20);
    line.isNew = !known[offerId];
    if (line.isNew && !seenNew[offerId]) { seenNew[offerId] = true; counts.newItems++; }
    if (unit === null) { line.status = 'needs_unit'; counts.needsUnit++; } else counts.ok++;
    counts.send++;
    rows.push({
      offerId: offerId, kind: dk.kind, priceMicros: line.priceMicros, per: per, statedUnit: unit, uomRaw: line.uomRaw, qty: qty,
      priceType: dk.priceType, taxIncluded: opts.taxIncluded, observedOn: opts.docDateOn, validThroughOn: through, locationId: loc,
      doc: { type: dk.docType, ref: ref, importId: importId }, note: note,
      offer: { supplierId: opts.supplierId, sku: line.sku, title: line.title || line.sku }
    });
  }
  return { ok: true, rows: rows, lines: lines, counts: counts };
}

/** Why one file row can not be sent, or null. */
function plImportCheck(line, r, map) {
  if (!line.sku) return 'no_item_number';
  if (line.sku.length > 40 || /[\u0000-\u001F\u007F]/.test(line.sku)) return 'bad_item_number';
  if (!plIsPosInt(moneyTextToMicros(plCell(r, map.price)))) return 'bad_price';
  if (plPerText(plCell(r, map.per)) === null) return 'bad_per';
  return null;
}

function applyTaxMicros(m, bps) { return Math.round(m * (10000 + bps) / 10000); }
function removeTaxMicros(m, bps) { return Math.round(m * 10000 / (10000 + bps)); }
function plPctToBps(v, min, max) {
  if (typeof v !== 'number' || !isFinite(v) || v < min || v > max) return null;
  return Math.round(v * 100);
}

/**
 * The company's comparison settings (companyProfile.pricing.supplierCompare), as
 * basis points. Off unless set: a company that never set them gets nulls, never
 * another company's numbers. A tax rate of 0 is a real choice.
 */
function supplierCompareSettings(profile) {
  var s = (profile && profile.pricing && profile.pricing.supplierCompare) || {};
  return { taxBps: plPctToBps(s.purchaseTaxPct, 0, 25), alertBps: plPctToBps(s.alertPct, 0.1, 100) };
}

/**
 * A quote's good-through state against today's date (UTC midnight of the local day):
 * 'none', 'ok', 'warn' (7 days or fewer left, the last day included) or 'expired'.
 */
var PL_QUOTE_WARN_DAYS = 7;
function quoteExpiryState(validThroughMs, todayMs) {
  if (typeof validThroughMs !== 'number' || !isFinite(validThroughMs)) return { state: 'none', daysLeft: null };
  var endDay = validThroughMs - 36 * 3600000;
  var left = Math.round((endDay - todayMs) / PL_DAY_MS);
  if (left < 0) return { state: 'expired', daysLeft: left };
  return { state: left <= PL_QUOTE_WARN_DAYS ? 'warn' : 'ok', daysLeft: left };
}

function plAccountOf(accounts, supplierId) {
  for (var i = 0; i < (accounts || []).length; i++) {
    var a = accounts[i];
    if (a && (a.supplierId === supplierId || a.id === supplierId)) return a;
  }
  return null;
}
function plFresh(point, nowMs, account) {
  return evidenceLevel(point, nowMs, account && account.terms && account.terms.quoteValidDays) <= 2;
}

/**
 * One product's suppliers side by side, per catalog unit. ctx: { nowMs, accounts,
 * taxBps, alertBps }. Only each offer's `bestComparable` row is read. A row is fresh
 * at evidence level 1 or 2; an older one is shown and never alerts. An offer with no
 * confirmed pack for this product's unit is counted in needsPack and not compared.
 * Prices are compared tax-included: a before-tax price gets the company's rate;
 * with no rate, prices with and without tax are not compared at all (needsTaxRate).
 */
function compareProduct(product, offers, ctx) {
  ctx = ctx || {};
  var pid = product && product.id, unit = product && product.unit, rows = [], needsPack = 0, i;
  var taxBps = (typeof ctx.taxBps === 'number') ? ctx.taxBps : null;
  for (i = 0; i < (offers || []).length; i++) {
    var o = offers[i];
    if (!o || o.productId !== pid || o.active === false) continue;
    var acct = plAccountOf(ctx.accounts, o.supplierId);
    var row = { offerId: o.id, supplierId: o.supplierId, terms: (acct && acct.terms) || null, compareMicros: null, fresh: false };
    if (!validPack(o.pack) || o.pack.catalogUnit !== unit) { needsPack++; row.state = 'needs_pack'; rows.push(row); continue; }
    var p = o.latest && o.latest.bestComparable;
    if (!p || !plIsPosInt(p.catalogMicros)) { row.state = 'no_price'; rows.push(row); continue; }
    row.obsId = p.obsId; row.kind = p.kind; row.catalogMicros = p.catalogMicros; row.taxIncluded = p.taxIncluded === true;
    row.observedAtMs = p.observedAtMs; row.validThroughMs = typeof p.validThroughMs === 'number' ? p.validThroughMs : null;
    row.fresh = plFresh(p, ctx.nowMs, acct); row.state = row.fresh ? 'fresh' : 'stale';
    rows.push(row);
  }
  var anyIn = false, anyOut = false;
  for (i = 0; i < rows.length; i++) if (rows[i].fresh) { if (rows[i].taxIncluded) anyIn = true; else anyOut = true; }
  var needsTaxRate = taxBps === null && anyIn && anyOut;
  for (i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!plIsPosInt(r.catalogMicros) || needsTaxRate) continue;
    r.compareMicros = (r.taxIncluded || taxBps === null) ? r.catalogMicros : applyTaxMicros(r.catalogMicros, taxBps);
  }
  var usual = plUsualSupplier(product, offers, rows, ctx.accounts);
  var usualRow = null, other = null;
  for (i = 0; i < rows.length; i++) {
    var x = rows[i];
    if (!x.fresh || x.compareMicros === null) continue;
    if (x.supplierId === usual) { if (!usualRow || x.compareMicros < usualRow.compareMicros) usualRow = x; }
    else if (!other || x.compareMicros < other.compareMicros) other = x;
  }
  var alert = null, alertBps = ctx.alertBps;
  if (usualRow && other && plIsPosInt(alertBps) && other.compareMicros < usualRow.compareMicros
    && (usualRow.compareMicros - other.compareMicros) * 10000 >= alertBps * usualRow.compareMicros) {
    var newer = other.observedAtMs >= usualRow.observedAtMs ? other : usualRow;
    alert = { id: 'cheaper_' + pid, type: 'cheaper', productId: pid, offerId: other.offerId, supplierId: other.supplierId, usualSupplierId: usual,
      usualOfferId: usualRow.offerId, obsId: newer.obsId, newMicros: other.compareMicros, oldMicros: usualRow.compareMicros,
      downBps: Math.round((usualRow.compareMicros - other.compareMicros) * 10000 / usualRow.compareMicros) };
  }
  return { productId: pid, unit: unit, rows: rows, usualSupplierId: usual, usualMicros: usualRow ? usualRow.compareMicros : null, needsPack: needsPack, needsTaxRate: needsTaxRate, alert: alert };
}

/**
 * The usual supplier for a product: an active account whose preferredFor names the
 * product's category and that has an item for it, else the one paid most recently.
 */
function plUsualSupplier(product, offers, rows, accounts) {
  var have = {}, i, pid = product && product.id;
  for (i = 0; i < rows.length; i++) have[rows[i].supplierId] = true;
  var accts = (accounts || []).slice().sort(function (a, b) { return String(a && (a.supplierId || a.id)) < String(b && (b.supplierId || b.id)) ? -1 : 1; });
  for (i = 0; i < accts.length; i++) {
    var a = accts[i], sid = a && (a.supplierId || a.id);
    if (a && a.active !== false && have[sid] && (a.preferredFor || []).indexOf(product && product.category) !== -1) return sid;
  }
  var usual = null, newest = -1;
  for (i = 0; i < (offers || []).length; i++) {
    var o = offers[i], lp = o && o.productId === pid && o.active !== false && o.latest && o.latest.lastPaid;
    if (lp && typeof lp.observedAtMs === 'number' && lp.observedAtMs > newest) { newest = lp.observedAtMs; usual = o.supplierId; }
  }
  return usual;
}

/**
 * Price move on one item: its current price is at least the threshold above what was
 * last paid that supplier for it. Both sides on one basis: the per-catalog-unit price
 * when both have one, else the stated price when both state the same unit; tax as in
 * compareProduct. ctx: { nowMs, accounts, taxBps, alertBps }. Answers an alert or null.
 */
function priceMoveAlert(offer, ctx) {
  ctx = ctx || {};
  var lt = (offer && offer.latest) || {}, b = lt.best, lp = lt.lastPaid, alertBps = ctx.alertBps;
  if (!b || !lp || !plIsPosInt(alertBps) || b.obsId === lp.obsId || offer.active === false) return null;
  if (!(b.observedAtMs >= lp.observedAtMs) || !plFresh(b, ctx.nowMs, plAccountOf(ctx.accounts, offer.supplierId))) return null;
  var nw, old;
  if (plIsPosInt(b.catalogMicros) && plIsPosInt(lp.catalogMicros)) { nw = b.catalogMicros; old = lp.catalogMicros; }
  else if (b.statedUnit != null && b.statedUnit === lp.statedUnit && b.per === lp.per && plIsPosInt(b.priceMicros) && plIsPosInt(lp.priceMicros)) { nw = b.priceMicros; old = lp.priceMicros; }
  else return null;
  if (typeof lp.taxIncluded !== 'boolean') return null;
  var bIn = b.taxIncluded === true, lpIn = lp.taxIncluded;
  if (bIn !== lpIn) {
    if (typeof ctx.taxBps !== 'number') return null;
    if (!bIn) nw = applyTaxMicros(nw, ctx.taxBps); else old = applyTaxMicros(old, ctx.taxBps);
  }
  if (nw <= old || (nw - old) * 10000 < alertBps * old) return null;
  return { id: 'move_' + offer.id, type: 'move', productId: offer.productId || null, offerId: offer.id, supplierId: offer.supplierId,
    obsId: b.obsId, newMicros: nw, oldMicros: old, upBps: Math.round((nw - old) * 10000 / old) };
}

/** A "seen" mark as the save op takes it: { alertId, obsId }. */
function sanitizeSeenMark(d) {
  d = d || {};
  if (typeof d.alertId !== 'string' || !/^(move|cheaper)_[A-Za-z0-9_-]{1,140}$/.test(d.alertId)) return plBad('bad_alert');
  if (typeof d.obsId !== 'string' || !/^[A-Za-z0-9_-]{1,140}$/.test(d.obsId)) return plBad('bad_alert');
  return { ok: true, value: { alertId: d.alertId, obsId: d.obsId } };
}

/**
 * Every alert for the company, worked out from the stored offers. input: { products,
 * offers, accounts, settings: { taxBps, alertBps }, seen: { alertId: obsId }, nowMs }.
 * An alert is seen while its mark names its newest price; a newer price brings it back.
 */
function supplierAlerts(input) {
  input = input || {};
  var st = input.settings || {}, seen = input.seen || {}, offers = input.offers || [], i;
  var ctx = { nowMs: input.nowMs, accounts: input.accounts, taxBps: st.taxBps, alertBps: st.alertBps };
  var alerts = [], comparisons = [], needsPack = 0, needsTaxRate = false, linked = {};
  for (i = 0; i < offers.length; i++) if (offers[i] && offers[i].productId && offers[i].active !== false) linked[offers[i].productId] = true;
  var products = input.products || [];
  for (i = 0; i < products.length; i++) {
    var p = products[i];
    if (!p || !linked[p.id]) continue;
    var c = compareProduct(p, offers, ctx);
    comparisons.push(c);
    needsPack += c.needsPack;
    if (c.needsTaxRate) needsTaxRate = true;
    if (c.alert) alerts.push(c.alert);
  }
  for (i = 0; i < offers.length; i++) { var m = priceMoveAlert(offers[i], ctx); if (m) alerts.push(m); }
  var open = 0;
  for (i = 0; i < alerts.length; i++) { alerts[i].seen = seen[alerts[i].id] === alerts[i].obsId; if (!alerts[i].seen) open++; }
  return { alerts: alerts, open: open, needsPack: needsPack, needsTaxRate: needsTaxRate, comparisons: comparisons };
}

var PL_STOP_WORDS = ['the', 'and', 'for', 'with', 'per', 'in', 'ft', 'lf', 'sq', 'ea', 'each', 'pc', 'pcs', 'box', 'bx', 'bdl', 'roll', 'rl'];
function plTokens(s) {
  var raw = String(s == null ? '' : s).toLowerCase().split(/[^a-z0-9]+/), out = [];
  for (var i = 0; i < raw.length; i++) if (raw[i].length >= 2 && PL_STOP_WORDS.indexOf(raw[i]) === -1 && out.indexOf(raw[i]) === -1) out.push(raw[i]);
  return out;
}
function plSkuKey(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }

/**
 * A suggested product for an unlinked item: its SKU (or an alternate id) equal to a
 * product's SKU first ('sku'), else the closest name by shared words ('name', at
 * least two shared and a Dice score of 0.3). Archived products are never suggested.
 * Only a suggestion: nothing links until a person taps it.
 */
function suggestLink(offer, products) {
  offer = offer || {};
  var alt = offer.altIds || {}, keys = [], i, ids = [offer.sku, alt.mfrPart, alt.model, alt.internetSku, alt.upc];
  for (i = 0; i < ids.length; i++) { var k = plSkuKey(ids[i]); if (k.length >= 3) keys.push(k); }
  var live = [];
  for (i = 0; i < (products || []).length; i++) if (products[i] && products[i].id && products[i].isActive !== false) live.push(products[i]);
  for (i = 0; i < live.length; i++) { var ps = plSkuKey(live[i].sku); if (ps.length >= 3 && keys.indexOf(ps) !== -1) return { productId: live[i].id, kind: 'sku', score: 1 }; }
  var a = plTokens(offer.title), best = null;
  if (!a.length) return null;
  for (i = 0; i < live.length; i++) {
    var b = plTokens(live[i].name), shared = 0;
    for (var j = 0; j < a.length; j++) if (b.indexOf(a[j]) !== -1) shared++;
    var score = (2 * shared) / (a.length + b.length);
    if (shared >= 2 && score >= 0.3 && (!best || score > best.score)) best = { productId: live[i].id, kind: 'name', score: Math.round(score * 1000) / 1000 };
  }
  return best;
}

// ---- Slice 4 (Jo, 2026-11-17): approve a supplier price into the cost book ----

/**
 * Money at the cost book boundary (design 5.1). The cost book holds dollars as
 * floats; this system writes whole cents only. bookMicros is a price as the cost
 * book would hold it, so "has it changed" is always asked in whole cents.
 */
function microsToCostBookDollars(m) { return Math.round(m / 10000) / 100; }
function dollarsToMicros(d) { return Math.round(d * 1000000); }
function bookMicros(m) { return dollarsToMicros(microsToCostBookDollars(m)); }
function plDollarsToCents(d) { return (typeof d === 'number' && isFinite(d)) ? Math.round(d * 100) : null; }
function plCentsToDollars(c) { return c / 100; }

/**
 * The company's margin floor for a cost change, in tenths of a percent, or null
 * when none is set: the estimate floor (companyProfile.pricing.marginFloor.floorPct,
 * Jo 2026-11-17). Above 0 and under 95, one decimal, as margin-floor.js reads it.
 */
function marginFloorTenths(profile) {
  var f = profile && profile.pricing && profile.pricing.marginFloor;
  var v = f ? f.floorPct : null;
  if (v === null || v === undefined || v === '') return null;
  var n = Number(v);
  if (!isFinite(n) || n <= 0 || n >= 95) return null;
  return Math.round(n * 10);
}

/** Margin after labor, (sell - cost - labor) / sell, in whole tenths of a percent (rounded down). Null with no sell. */
function marginAfterLabor(sellCents, costCents, laborCents) {
  if (!plIsPosInt(sellCents) || typeof costCents !== 'number') return null;
  return Math.floor((sellCents - costCents - (laborCents || 0)) * 1000 / sellCents);
}

var PL_APPROVE_KINDS = ['paid', 'quote', 'contract', 'price_sheet', 'portal_read', 'api_account'];
var PL_APPROVE_PRICE_TYPES = ['net', 'account'];

/**
 * Can this price row be approved into the cost book? (Jo, 2026-11-17: fresh own
 * paperwork only.) row: the observation, with observedAtMs and validThroughMs as
 * numbers. Answers { ok: true } or { ok: false, reason }.
 */
function approvalSource(row, nowMs, quoteValidDays) {
  if (!row) return plBad('no_price');
  if (row.voided === true) return plBad('changed');
  if (PL_APPROVE_KINDS.indexOf(row.kind) === -1) return plBad('not_paperwork');
  if (row.attested !== true) return plBad('not_paperwork');
  if (PL_APPROVE_PRICE_TYPES.indexOf(row.priceType) === -1) return plBad('price_type');
  if (row.delivered === true) return plBad('delivered');
  if (row.compare !== true) return plBad('not_comparable');
  var flags = row.flags || [];
  if (flags.indexOf('unit_suspect') !== -1 || flags.indexOf('unit_mismatch') !== -1) return plBad('unit_suspect');
  if (evidenceLevel(row, nowMs, quoteValidDays) > 2) return plBad('stale');
  return { ok: true };
}

/**
 * The lines a person can approve for one product from one offer's price, one per
 * tier the item is for. input: {
 *   product: { id, unit, pricing: { <tier>: { sell } } }  (dollars, as the library holds them)
 *   offer, row (the observation, its catalogMicros from the offer's current pack),
 *   book: the catalogCosts document or null, taxBps, floorTenths, nowMs, quoteValidDays }
 * Answers { blocked, lines: [{ tier, fromCents, toCents, created, blocked,
 *   guard: { sellCents, laborCents, laborKnown, marginBefore, marginAfter, belowFloor, aboveSell } }] }.
 * blocked (for every line): no_price, not_paperwork, price_type, delivered,
 * not_comparable, unit_suspect, stale, needs_pack, unit_changed, needs_tax_rate,
 * no_cost_book. A line's own: below_one_cent, no_change. A blocked line can not be approved.
 */
function proposalLines(input) {
  input = input || {};
  var product = input.product || {}, offer = input.offer || {}, row = input.row, book = input.book;
  var blocked = null;
  var src = approvalSource(row, input.nowMs, input.quoteValidDays);
  if (!src.ok) blocked = src.reason;
  else if (!validPack(offer.pack) || offer.pack.verified !== true) blocked = 'needs_pack';
  else if (offer.pack.catalogUnit !== product.unit) blocked = 'unit_changed';
  else if (!plIsPosInt(row.catalogMicros)) blocked = 'needs_pack';
  else if (typeof input.taxBps !== 'number') blocked = 'needs_tax_rate';
  var costs = book && book.costs && typeof book.costs === 'object' ? book.costs : null;
  if (!blocked && (!costs || !Object.keys(costs).length)) blocked = 'no_cost_book';
  var entry = (costs && costs[product.id] && typeof costs[product.id] === 'object') ? costs[product.id] : null;
  var laborC = entry && entry.labor ? plDollarsToCents(entry.labor.perUnit) : null;
  var laborKnown = laborC !== null && laborC > 0;
  if (laborC === null || laborC < 0) laborC = 0;
  var toCents = null;
  if (!blocked) toCents = microsToCents(bookMicros(row.taxIncluded === true ? row.catalogMicros : applyTaxMicros(row.catalogMicros, input.taxBps)));
  var tiers = (offer.tiers && offer.tiers.length) ? offer.tiers : ['good'], lines = [];
  for (var i = 0; i < tiers.length; i++) {
    var t = tiers[i];
    if (PL_TIERS.indexOf(t) === -1) continue;
    var fromC = entry && entry.cost ? plDollarsToCents(entry.cost[t]) : null;
    var tierP = product.pricing && product.pricing[t];
    var sellC = tierP ? plDollarsToCents(tierP.sell) : null;
    if (sellC !== null && sellC <= 0) sellC = null;
    var line = { tier: t, fromCents: fromC, toCents: toCents, created: fromC === null, blocked: blocked,
      guard: { sellCents: sellC, laborCents: laborC, laborKnown: laborKnown, marginBefore: fromC === null ? null : marginAfterLabor(sellC, fromC, laborC),
        marginAfter: toCents === null ? null : marginAfterLabor(sellC, toCents, laborC), belowFloor: false, aboveSell: false } };
    if (!line.blocked && toCents < 1) line.blocked = 'below_one_cent';
    if (!line.blocked && fromC === toCents) line.blocked = 'no_change';
    if (!line.blocked && sellC !== null) {
      line.guard.aboveSell = toCents > sellC;
      line.guard.belowFloor = typeof input.floorTenths === 'number' && (sellC - toCents - laborC) * 1000 < input.floorTenths * sellC;
    }
    lines.push(line);
  }
  return { blocked: blocked, lines: lines };
}

/** Does this line need a confirm the call did not carry? Answers null or 'confirm_floor' / 'confirm_above_sell'. */
function costGuardRefusal(line, confirm) {
  confirm = confirm || {};
  if (line.guard.aboveSell && confirm.confirmAboveSell !== true) return 'confirm_above_sell';
  if (line.guard.belowFloor && confirm.confirmBelowFloor !== true) return 'confirm_floor';
  return null;
}

/** The change from one cost to another in tenths of a percent (rounded), or null with no old cost. */
function changeTenths(fromCents, toCents) {
  if (!plIsPosInt(fromCents) || typeof toCents !== 'number') return null;
  return Math.round((toCents - fromCents) * 1000 / fromCents);
}
/** Tenths of a percent as text: 574 -> '57.4%', -25 -> '-2.5%'. */
function tenthsText(t) {
  if (typeof t !== 'number' || !isFinite(t)) return '';
  var a = Math.abs(Math.round(t));
  return (t < 0 ? '-' : '') + Math.floor(a / 10) + '.' + (a % 10) + '%';
}

// ---- Slice 7 (Jo, 2026-11-18): the materials list reads real supplier prices ----

/**
 * Which library products an estimate line can be, by its catalog sub-category
 * (and, for underlayment, its code): [category, section] pairs of the product
 * library. Conservative on purpose: a sub that is not listed is never priced.
 */
var PL_MATERIAL_SECTIONS = {
  'shingles-3tab': [['roofing_shingles', 'Standard']],
  'shingles-arch': [['roofing_shingles', 'Architectural']],
  'shingles-impact': [['roofing_shingles', 'Impact-Resistant']],
  'shingles-designer': [['roofing_shingles', 'Designer']],
  starter: [['roofing_flashing', 'Starter']],
  ridge: [['roofing_flashing', 'Ridge']],
  hip: [['roofing_flashing', 'Ridge']],
  'drip-edge': [['roofing_flashing', 'Drip Edge']],
  rake: [['roofing_flashing', 'Drip Edge']],
  'gutter-apron': [['roofing_flashing', 'Drip Edge']],
  valley: [['roofing_flashing', 'Valley']],
  transition: [['roofing_flashing', 'Transition']],
  decking: [['roofing_decking', 'OSB'], ['roofing_decking', 'Plywood']],
  fasteners: [['roofing_flashing', 'Fasteners']],
  gutters: [['gutters', 'Gutters']],
  downspout: [['gutters', 'Downspouts']],
  guards: [['gutters', 'Guards']]
};
var PL_UNDERLAYMENT_BY_CODE = [[/^RFG (SYN|VB-SYN)/, 'Synthetic'], [/^RFG (IWS|RNB-MEM)/, 'Ice & Water'], [/^RFG (15F|30F)/, 'Felt']];

/** The active library products an estimate line (its code and catalog sub-category) can be. */
function materialProductsFor(code, sub, products) {
  var pairs = PL_MATERIAL_SECTIONS[sub] || null, i;
  if (sub === 'underlayment') {
    for (i = 0; i < PL_UNDERLAYMENT_BY_CODE.length; i++) if (PL_UNDERLAYMENT_BY_CODE[i][0].test(String(code || ''))) { pairs = [['roofing_underlayment', PL_UNDERLAYMENT_BY_CODE[i][1]]]; break; }
  }
  if (!pairs) return [];
  var out = [];
  for (i = 0; i < (products || []).length; i++) {
    var p = products[i];
    if (!p || !p.id || p.isActive === false) continue;
    for (var j = 0; j < pairs.length; j++) if (p.category === pairs[j][0] && p.section === pairs[j][1]) { out.push(p); break; }
  }
  return out;
}

/**
 * One material line at the company's suppliers. line: { qty, unit } (the estimate's
 * quantity and unit); product: the one library product it is. ctx: { nowMs, accounts,
 * taxBps }. The store is the supplier whose account names the product's category as
 * usual (preferredFor), else the cheapest fresh price; only fresh prices count, per
 * catalog unit, tax added as on Compare suppliers. The quantity is bought in whole
 * purchase units from the item's confirmed pack size, rounded up.
 * Answers { state: 'priced', ... } or { state: 'unit' | 'no_price' }.
 */
function priceMaterialLine(line, product, offers, ctx) {
  ctx = ctx || {};
  if (!line || !product || typeof line.qty !== 'number' || !(line.qty > 0)) return { state: 'no_price' };
  if (String(line.unit || '').toUpperCase() !== product.unit) return { state: 'unit' };
  var c = compareProduct(product, offers, { nowMs: ctx.nowMs, accounts: ctx.accounts, taxBps: ctx.taxBps });
  var fresh = [], i;
  for (i = 0; i < c.rows.length; i++) if (c.rows[i].fresh && plIsPosInt(c.rows[i].compareMicros)) fresh.push(c.rows[i]);
  if (!fresh.length) return { state: 'no_price' };
  var preferred = [];
  for (i = 0; i < fresh.length; i++) {
    var acct = plAccountOf(ctx.accounts, fresh[i].supplierId);
    if (acct && acct.active !== false && (acct.preferredFor || []).indexOf(product.category) !== -1) preferred.push(fresh[i]);
  }
  var pool = preferred.length ? preferred : fresh, best = null;
  for (i = 0; i < pool.length; i++) if (!best || pool[i].compareMicros < best.compareMicros) best = pool[i];
  var offer = null;
  for (i = 0; i < (offers || []).length; i++) if (offers[i] && offers[i].id === best.offerId) offer = offers[i];
  if (!offer || !validPack(offer.pack)) return { state: 'no_price' };
  var pack = offer.pack;
  var buyQty = Math.ceil(line.qty * pack.den / pack.num - 1e-9);
  var total = best.compareMicros * buyQty * pack.num;
  if (!Number.isSafeInteger(total)) return { state: 'no_price' };
  return { state: 'priced', productId: product.id, offerId: offer.id, supplierId: offer.supplierId, preferred: preferred.length > 0,
    buyQty: buyQty, purchaseUnit: pack.purchaseUnit, perPurchaseMicros: Math.round(best.compareMicros * pack.num / pack.den),
    totalMicros: Math.round(total / pack.den), kind: best.kind, observedAtMs: best.observedAtMs,
    taxIncluded: best.taxIncluded || typeof ctx.taxBps === 'number' };
}

/**
 * Every line of a materials list at the company's suppliers. lines: [{ code, qty,
 * unit }]; products: the library; offers: the company's items; codeMap: lineCodeMap
 * of the company's product links. A line is priced only from the ONE product its
 * estimate code is linked to (Jo, 2026-11-18): it never borrows another product's
 * price. States: 'code_unlinked' (no product has the code), 'code_conflict' (two
 * products claim it), 'not_linked' (the product has no supplier item yet), 'unit',
 * 'no_price', 'priced'. Answers one result per line, in order.
 */
function materialsPricing(lines, products, offers, ctx, codeMap, ratios) {
  var linked = {}, byId = {}, i, out = [];
  for (i = 0; i < (offers || []).length; i++) if (offers[i] && offers[i].productId && offers[i].active !== false) linked[offers[i].productId] = true;
  for (i = 0; i < (products || []).length; i++) if (products[i] && products[i].id && products[i].isActive !== false) byId[products[i].id] = products[i];
  var map = codeMap || {};
  for (i = 0; i < (lines || []).length; i++) {
    var l = lines[i] || {}, code = String(l.code || '').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(map, code)) { out.push({ state: 'code_unlinked' }); continue; }
    if (map[code] === null) { out.push({ state: 'code_conflict' }); continue; }
    var p = byId[map[code]];
    if (!p) { out.push({ state: 'code_unlinked' }); continue; }
    if (!linked[p.id]) { out.push({ state: 'not_linked', productId: p.id }); continue; }
    // A code saved with a ratio (1 product unit = num/den estimate units) is priced in the
    // product's unit; without one, a line in another unit stays 'unit'.
    var rt = ratios && ratios[code], qty = l.qty, unit = l.unit;
    if (rt && String(unit || '').toUpperCase() !== p.unit && plIsPosInt(rt.num) && plIsPosInt(rt.den) && typeof qty === 'number') { qty = qty * rt.den / rt.num; unit = p.unit; }
    var res = priceMaterialLine({ qty: qty, unit: unit }, p, offers, ctx);
    if (unit !== l.unit && rt) res.ratio = { num: rt.num, den: rt.den };
    out.push(res);
  }
  return out;
}

// ---- Exact estimate-line links (Jo, 2026-11-18): an estimate code points at one product ----

/**
 * The starter list: estimate codes that clearly name exactly one published
 * catalog product (codes and product ids only, both public; no price). A company
 * changes a product's codes on its Stores & prices sheet (productLinks/{id}
 * .estimateCodes); its list then replaces the starter codes for that product.
 * Left out on purpose because more than one product fits: RFG SYN, RFG NAIL-C,
 * RFG RIDG, RFG SKY-STD, RFG PWR, RFG SOLAR, RFG TURB, ridge vents, GTR GG-MESH.
 */
var PL_LINE_STARTER = {
  'RFG 240-GAF-HDZ': 'shingle_001', 'RFG 240-GAF-HD': 'shingle_002', 'RFG 240-OC-DUR': 'shingle_003', 'RFG 240-OC-TRU': 'shingle_004',
  'RFG 240-CT-LM': 'shingle_005', 'RFG 240-CT-LMP': 'shingle_006', 'RFG CAM2-GAF': 'shingle_007', 'RFG BK-OC': 'shingle_008',
  'RFG 240-IKO': 'shingle_009', 'RFG 3T20': 'shingle_010', 'RFG 3T25': 'shingle_010', 'RFG 240-TAMKO-HERITAGE': 'shingle_011',
  'RFG 240-TAMKO-TITAN': 'shingle_012', 'RFG 240-TAMKO-SFFLEX': 'shingle_013', 'RFG 240-TAMKO-HAIL': 'shingle_014',
  'RFG SYN-GAF-FB': 'under_001', 'RFG SYN-GAF-TP': 'under_002', 'RFG STRT-GAF': 'flash_008', 'RFG IWS-TAMKO-FC': 'under_008',
  'RFG SYN-TAMKO': 'under_007', 'RFG IWS-TAMKO': 'under_008', 'RFG 15F': 'under_005', 'RFG IWS': 'under_006',
  'RFG STRT-TAMKO': 'flash_010', 'RFG STRT': 'flash_008', 'RFG RIDG-TAMKO': 'flash_009', 'RFG RIDG-ARC': 'flash_007', 'RFG HIPC': 'flash_007',
  'RFG DRPE-AL': 'flash_003', 'RFG VLY-W': 'flash_004', 'RFG STPF-AL': 'flash_001', 'RFG CHIM-STD': 'acc_001', 'RFG CHIM-SAD': 'chim_004',
  'RFG PIPE-STD': 'flash_002', 'RFG PIPE-LD': 'flash_016', 'RFG BOX-STD': 'vent_002', 'RFG SFT-C': 'vent_005', 'RFG SFT-I': 'acc_007',
  'RFG OSB716': 'rdeck_001', 'RFG PLY12': 'rdeck_002', 'RFG PLY58': 'rdeck_003', 'RFG CLIPS': 'rdeck_004', 'RFG NAIL-CAP': 'acc_027',
  'GTR 5K-AL': 'gutter_001', 'GTR 6K-AL': 'gutter_002', 'GTR HR-CU': 'gutter_003', 'GTR DSP23-AL': 'gutter_005', 'GTR DSP34-AL': 'gutter_006',
  'GTR GG-MIC': 'gut_001'
};
var PL_CODE_RE = /^[A-Z0-9][A-Z0-9 .\/-]{1,39}$/;
var PL_CODES_MAX = 40;

/** A product's estimate codes as a person typed them: trimmed, upper case, unique, at most 40. */
function sanitizeEstimateCodes(list) {
  if (!Array.isArray(list) || list.length > PL_CODES_MAX) return plBad('bad_codes');
  var out = [];
  for (var i = 0; i < list.length; i++) {
    var c = String(list[i] == null ? '' : list[i]).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').toUpperCase();
    if (!PL_CODE_RE.test(c)) return plBad('bad_codes');
    if (out.indexOf(c) === -1) out.push(c);
  }
  return { ok: true, value: out };
}

/**
 * One product's estimate codes: the company's own list when it set one on the
 * product (links: the productLinks docs, each { id, estimateCodes, estimateCodesSet }),
 * else the starter codes for that product.
 */
function productEstimateCodes(productId, links) {
  var i;
  for (i = 0; i < (links || []).length; i++) {
    var l = links[i];
    if (l && l.id === productId && l.estimateCodesSet === true && Array.isArray(l.estimateCodes)) return l.estimateCodes.slice();
  }
  var out = [];
  for (var code in PL_LINE_STARTER) if (Object.prototype.hasOwnProperty.call(PL_LINE_STARTER, code) && PL_LINE_STARTER[code] === productId) out.push(code);
  return out;
}

/**
 * Every estimate code to its one product: { code: productId }, or { code: null }
 * when two products claim the code (that code is unlinked until a person fixes it,
 * never a guess). The starter list, with each product's own list replacing its
 * starter codes.
 */
function lineCodeMap(links) {
  var owned = {}, claims = {}, i, k, code, pid;
  for (i = 0; i < (links || []).length; i++) {
    var l = links[i];
    if (l && l.id && l.estimateCodesSet === true && Array.isArray(l.estimateCodes)) owned[l.id] = l.estimateCodes;
  }
  var add = function (c, p) { if (!claims[c]) claims[c] = []; if (claims[c].indexOf(p) === -1) claims[c].push(p); };
  for (code in PL_LINE_STARTER) {
    if (!Object.prototype.hasOwnProperty.call(PL_LINE_STARTER, code)) continue;
    pid = PL_LINE_STARTER[code];
    if (!Object.prototype.hasOwnProperty.call(owned, pid)) add(code, pid);
  }
  for (pid in owned) if (Object.prototype.hasOwnProperty.call(owned, pid)) for (k = 0; k < owned[pid].length; k++) add(owned[pid][k], pid);
  var out = {};
  for (code in claims) if (Object.prototype.hasOwnProperty.call(claims, code)) out[code] = claims[code].length === 1 ? claims[code][0] : null;
  return out;
}

// ---- Code ratios (Jo, 2026-11-18): an estimate code in another unit than its product ----

var PL_RATIO_NUM_MAX = 1000000, PL_RATIO_DEN_MAX = 10000;

/**
 * "How many estimate units one product unit is", typed as a decimal with up to
 * four places ("10", "33.3", "0.5"), as an exact fraction { num, den } in lowest
 * terms, by digits (never a float parse). Null for anything else or zero.
 */
function parseRatioText(text) {
  var t = String(text == null ? '' : text).replace(/^\s+|\s+$/g, '');
  var m = /^(\d{1,6})(?:\.(\d{1,4}))?$/.exec(t);
  if (!m) return null;
  var frac = m[2] || '', den = 1, k;
  for (k = 0; k < frac.length; k++) den = den * 10;
  var num = Number(m[1] + frac);
  if (!plIsPosInt(num) || num > PL_RATIO_NUM_MAX || den > PL_RATIO_DEN_MAX) return null;
  var g = plGcd(num, den);
  return { num: num / g, den: den / g };
}
/** A fraction as short decimal text: { num: 333, den: 10 } -> '33.3'. */
function ratioText(r) {
  if (!r || !plIsPosInt(r.num) || !plIsPosInt(r.den)) return '';
  var whole = Math.floor(r.num / r.den), rest = r.num % r.den;
  if (!rest) return String(whole);
  var s = String(whole) + '.', i = 0;
  while (rest && i < 4) { rest = rest * 10; s += String(Math.floor(rest / r.den)); rest = rest % r.den; i++; }
  return s;
}

/** One product's code ratios as saved: { code: { num, den } }, at most 40, each a valid fraction. */
function sanitizeCodeRatios(map) {
  if (map == null) return { ok: true, value: {} };
  if (typeof map !== 'object' || Array.isArray(map)) return plBad('bad_ratio');
  var out = {}, n = 0;
  for (var code in map) {
    if (!Object.prototype.hasOwnProperty.call(map, code)) continue;
    var r = map[code];
    if (!PL_CODE_RE.test(code) || !r || !plIsPosInt(r.num) || !plIsPosInt(r.den) || r.num > PL_RATIO_NUM_MAX || r.den > PL_RATIO_DEN_MAX) return plBad('bad_ratio');
    if (++n > PL_CODES_MAX) return plBad('bad_ratio');
    var g = plGcd(r.num, r.den);
    out[code] = { num: r.num / g, den: r.den / g };
  }
  return { ok: true, value: out };
}

var PL_RATIO_UNIT_WORDS = { LF: ['LF', 'FT', 'FEET', 'FOOT'], SF: ['SF', 'SQ FT'], SQ: ['SQ', 'SQUARES', 'SQUARE'], EA: ['EA', 'EACH', 'PIECES', 'PIECE', 'PCS', 'CLIPS', 'CAPS', 'NAILS'] };
/**
 * A suggested ratio for a product priced per one unit and an estimate line in
 * another, read from the product's coverage: sqPerRoll for a roll against squares,
 * else a number printed right before the estimate unit in coverage.perUnit ("105 LF
 * per bundle", "32 SF per sheet", "100 pieces per box", "~2 SQ"). Only a suggestion:
 * nothing is used until a person saves it. Null when nothing fits.
 */
function suggestCodeRatio(product, estimateUnit) {
  var u = String(estimateUnit || '').toUpperCase(), cov = product && product.coverage;
  if (!product || !u || u === product.unit || !cov) return null;
  if (product.unit === 'RL' && u === 'SQ' && typeof cov.sqPerRoll === 'number' && cov.sqPerRoll > 0) return parseRatioText(String(cov.sqPerRoll));
  var text = String(typeof cov === 'string' ? cov : (cov.perUnit || '')).toUpperCase();
  var words = PL_RATIO_UNIT_WORDS[u] || [u];
  for (var i = 0; i < words.length; i++) {
    var m = new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + words[i].replace(/ /g, '\\s*') + '\\b').exec(text);
    if (m) return parseRatioText(m[1]);
  }
  return null;
}

/** Every estimate code's ratio, from the product that holds it: { code: { num, den } }. */
function lineCodeRatios(links) {
  var out = {};
  for (var i = 0; i < (links || []).length; i++) {
    var l = links[i], r = l && l.codeRatios;
    if (!r || typeof r !== 'object') continue;
    for (var code in r) if (Object.prototype.hasOwnProperty.call(r, code) && r[code] && plIsPosInt(r[code].num) && plIsPosInt(r[code].den)) out[code] = { num: r[code].num, den: r[code].den, productId: l.id };
  }
  return out;
}

// ---- An approved price reaches new quotes (Joe, 2026-12-25) ----

/** The company's own cost for one estimate code, the way the builder reads it (both numbers, neither negative), or null. */
function quoteEntry(book, code) {
  var e = book && book.xactCosts && book.xactCosts[code];
  if (!e || typeof e !== 'object') return null;
  var mat = Number(e.materialCost), lab = Number(e.laborCost);
  if (!isFinite(mat) || !isFinite(lab) || mat < 0 || lab < 0) return null;
  return { material: e.materialCost, labor: e.laborCost };
}

/**
 * The estimate codes one supplier price can move, one line each. input: what
 * proposalLines takes, plus links (the productLinks docs) and codes:
 * [{ code, unit }] (unit: what the estimate prices the code by). The new cost is
 * the same taxed price the cost book gets, turned into the estimate's unit with the
 * ratio a person saved; no ratio, no price. Answers [{ code, fromCents, toCents,
 * created, blocked }]: fromCents is the company's own line cost, null with created
 * true when it has none yet. blocked: a reason of proposalLines, code_elsewhere,
 * needs_ratio, below_one_cent or no_change.
 */
function quoteLines(input) {
  input = input || {};
  var product = input.product || {}, row = input.row || {}, base = proposalLines(input).blocked;
  var map = lineCodeMap(input.links), ratios = lineCodeRatios(input.links), out = [];
  for (var i = 0; i < (input.codes || []).length; i++) {
    var c = input.codes[i] || {}, own = quoteEntry(input.book, c.code), r = ratios[c.code];
    var line = { code: c.code, fromCents: own ? plDollarsToCents(Number(own.material)) : null, toCents: null, created: !own, blocked: base };
    if (!line.blocked && map[c.code] !== product.id) line.blocked = 'code_elsewhere';
    if (!line.blocked && c.unit !== product.unit && !(r && r.productId === product.id)) line.blocked = 'needs_ratio';
    if (!line.blocked) {
      var m = row.taxIncluded === true ? row.catalogMicros : applyTaxMicros(row.catalogMicros, input.taxBps);
      line.toCents = microsToCents(c.unit === product.unit ? m : Math.round(m * r.den / r.num));
      if (line.toCents < 1) line.blocked = 'below_one_cent';
      else if (line.fromCents === line.toCents) line.blocked = 'no_change';
    }
    out.push(line);
  }
  return out;
}

/** A new line's customer price per unit in cents, before overhead and profit, as the builder prices it. */
function quoteRetailCents(materialCents, laborDollars, markupPct) {
  return Math.round(materialCents * (1 + markupPct) + plDollarsToCents(Number(laborDollars) || 0));
}

/** Is the ledger switched on for this person? Only the boolean true turns it on. */
function flagOn(flagsDefault, flagsMine) {
  var merged = {}, k;
  for (k in (flagsDefault || {})) if (Object.prototype.hasOwnProperty.call(flagsDefault, k)) merged[k] = flagsDefault[k];
  for (k in (flagsMine || {})) if (Object.prototype.hasOwnProperty.call(flagsMine, k)) merged[k] = flagsMine[k];
  return merged[FLAG_NAME] === true;
}
// ---- END SHARED ----

  var api = {
    FLAG_NAME: FLAG_NAME, FLAG_DEFAULT: FLAG_DEFAULT, SUPPLIERS: SUPPLIERS, supplierOf: supplierOf, UNITS: UNITS,
    CATALOG_UNIT_OF: CATALOG_UNIT_OF, NO_PURCHASE_TWIN: NO_PURCHASE_TWIN,
    normaliseUom: normaliseUom, uomGallons: uomGallons, sameUnit: sameUnit, validPack: validPack, suggestPack: suggestPack,
    moneyTextToMicros: moneyTextToMicros, centsToMicros: centsToMicros, microsToCents: microsToCents, microsToText: microsToText,
    toCatalogMicros: toCatalogMicros, suspectUnitSwap: suspectUnitSwap,
    KINDS: KINDS, CALLER_KINDS: CALLER_KINDS, PRICE_STATUSES: PRICE_STATUSES, AVAILABILITY: AVAILABILITY,
    SWEEP_CHANNEL: SWEEP_CHANNEL, SWEEP_KINDS: SWEEP_KINDS, branchStates: branchStates, evidenceLevel: evidenceLevel, currentRows: currentRows, bestForOffer: bestForOffer,
    offerIdFor: offerIdFor, obsIdFor: obsIdFor, urlAllowedFor: urlAllowedFor,
    sanitizeSupplierAccount: sanitizeSupplierAccount, sanitizePack: sanitizePack, sanitizeOffer: sanitizeOffer,
    catalogProductIdFor: catalogProductIdFor, isCatalogProductId: isCatalogProductId, CATALOG_REVIEW: CATALOG_REVIEW, sanitizeCatalogProduct: sanitizeCatalogProduct,
    sanitizeObservation: sanitizeObservation, summarize: summarize, flagOn: flagOn,
    NULL_UNIT_CHANNELS: NULL_UNIT_CHANNELS, stubOffer: stubOffer, catalogMicrosFor: catalogMicrosFor,
    legacyPurchaseToRow: legacyPurchaseToRow, legacyItemToLedger: legacyItemToLedger,
    parseCsv: parseCsv, guessColumns: guessColumns, guessHeaderRow: guessHeaderRow, IMPORT_DOC_KINDS: IMPORT_DOC_KINDS, buildImport: buildImport,
    applyTaxMicros: applyTaxMicros, removeTaxMicros: removeTaxMicros, supplierCompareSettings: supplierCompareSettings, quoteExpiryState: quoteExpiryState,
    compareProduct: compareProduct, priceMoveAlert: priceMoveAlert, sanitizeSeenMark: sanitizeSeenMark, supplierAlerts: supplierAlerts, suggestLink: suggestLink,
    microsToCostBookDollars: microsToCostBookDollars, dollarsToMicros: dollarsToMicros, bookMicros: bookMicros, marginFloorTenths: marginFloorTenths,
    marginAfterLabor: marginAfterLabor, approvalSource: approvalSource, proposalLines: proposalLines, costGuardRefusal: costGuardRefusal,
    changeTenths: changeTenths, tenthsText: tenthsText,
    materialProductsFor: materialProductsFor, priceMaterialLine: priceMaterialLine, materialsPricing: materialsPricing,
    PL_LINE_STARTER: PL_LINE_STARTER, sanitizeEstimateCodes: sanitizeEstimateCodes, productEstimateCodes: productEstimateCodes, lineCodeMap: lineCodeMap,
    parseRatioText: parseRatioText, ratioText: ratioText, sanitizeCodeRatios: sanitizeCodeRatios, suggestCodeRatio: suggestCodeRatio, lineCodeRatios: lineCodeRatios,
    quoteEntry: quoteEntry, quoteLines: quoteLines, quoteRetailCents: quoteRetailCents
  };
  root.NBDPriceLogic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
