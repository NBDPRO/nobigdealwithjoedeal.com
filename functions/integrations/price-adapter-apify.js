/**
 * functions/integrations/price-adapter-apify.js: Menards and Lowe's shelf prices
 * through an Apify actor (Joe's pilot pick, 2026-12-20, pay as you go). The
 * actor runs on Apify's side; nothing here reads menards.com or lowes.com.
 *
 * Which actor, and what its input is called, is the tenant's server-only config
 * (integrations/pricing/companies/{companyId}.retail.apify.<supplier>):
 *   { actorId: 'user~actor-name', skuField, queryField, zipField, storeField, input: {} }
 * so swapping to another actor, or to another provider entirely, is a config or
 * adapter change and never touches the price ledger.
 *
 * Call: POST https://api.apify.com/v2/acts/<actorId>/run-sync-get-dataset-items
 * with the token in the Authorization header (never in the URL, so it can not
 * land in a log). Key: APIFY_API_TOKEN (Secret Manager). Plain module.
 *
 * Actors name their output fields differently, so the first item is read
 * through a short list of common names. Anything else is ignored.
 */
'use strict';

const A = require('./price-adapter');

const ENDPOINT = 'https://api.apify.com/v2/acts/';
const ACTOR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,60}~[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$|^[A-Za-z0-9]{17}$/;
const FIELD_RE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

function pick(o, names) {
  for (const n of names) {
    const parts = n.split('.');
    let v = o;
    for (const k of parts) v = (v && typeof v === 'object') ? v[k] : undefined;
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

function toResult(item, q, id, nowMs) {
  const it = item || {};
  return A.result({
    supplier: q.supplier,
    sku: pick(it, ['sku', 'itemNumber', 'storeSku', 'productId', 'id']) || q.sku,
    title: pick(it, ['title', 'name', 'productName']),
    price: pick(it, ['price', 'currentPrice', 'salePrice', 'finalPrice', 'price.value', 'priceInfo.price']),
    listPrice: pick(it, ['regularPrice', 'originalPrice', 'wasPrice', 'listPrice']),
    unit: pick(it, ['unit', 'uom', 'unitOfMeasure']),
    inStock: A.stockWord(pick(it, ['inStock', 'available', 'availability', 'stockStatus', 'stock'])),
    storeId: pick(it, ['storeId', 'storeNumber', 'store']) || q.storeId,
    zip: q.zip,
    checkedAt: nowMs,
    source: id,
  });
}

function makeAdapter(supplier) {
  const id = 'apify_' + supplier;
  /**
   * lookup(ctx, q). ctx = { secret, fetchImpl, nowMs, settings }, settings being
   * this supplier's config block. → { ok: true, result } | a fail.
   */
  async function lookup(ctx, query) {
    const q = A.cleanQuery(query);
    if (!q || q.supplier !== supplier) return A.fail(id, 'bad_request');
    if (!A.okSecret(ctx && ctx.secret)) return A.fail(id, 'not_configured');
    const s = (ctx && ctx.settings) || {};
    if (typeof s.actorId !== 'string' || !ACTOR_RE.test(s.actorId)) return A.fail(id, 'not_configured');
    const field = (name, fallback) => (typeof s[name] === 'string' && FIELD_RE.test(s[name])) ? s[name] : fallback;
    const input = Object.assign({}, (s.input && typeof s.input === 'object' && !Array.isArray(s.input)) ? s.input : {});
    if (q.sku) input[field('skuField', 'skus')] = [q.sku];
    else input[field('queryField', 'query')] = q.query;
    if (q.zip) input[field('zipField', 'zip')] = q.zip;
    if (q.storeId) input[field('storeField', 'storeId')] = q.storeId;
    const url = ENDPOINT + encodeURIComponent(s.actorId) + '/run-sync-get-dataset-items?timeout=60&clean=true&limit=5';
    const r = await A.fetchJson(id, ctx.fetchImpl, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ctx.secret.trim() },
      body: JSON.stringify(input),
    });
    if (!r.ok) return r;
    const items = Array.isArray(r.json) ? r.json : [];
    // Prefer the item whose SKU is the one asked for; else the first.
    const want = q.sku && String(q.sku);
    const hit = (want && items.find((it) => String(pick(it || {}, ['sku', 'itemNumber', 'storeSku', 'productId', 'id'])) === want)) || items[0] || null;
    return { ok: true, result: toResult(hit, q, id, ctx.nowMs) };
  }
  return { id, supplier, secretName: 'APIFY_API_TOKEN', lookup, _toResult: (it, q, nowMs) => toResult(it, q, id, nowMs) };
}

const ApifyMenardsAdapter = makeAdapter('menards');
const ApifyLowesAdapter = makeAdapter('lowes');

module.exports = { ApifyMenardsAdapter, ApifyLowesAdapter, ACTOR_RE };
