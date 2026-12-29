/**
 * functions/integrations/price-adapter-serpapi-homedepot.js: Home Depot shelf
 * prices through SerpApi's Home Depot Product API (Joe's pilot pick,
 * 2026-12-20; the free plan's monthly searches are the budget, so the caller
 * caps requests per run and per month).
 *
 * SerpApi runs the request on its own side; nothing here reads homedepot.com.
 *   by SKU:   engine=home_depot_product, product_id=<sku>, store_id | delivery_zip
 *   by words: engine=home_depot, q=<query>, store_id | delivery_zip (first product)
 * Key: SERPAPI_API_KEY (Secret Manager). Plain module; no Cloud Function here.
 */
'use strict';

const A = require('./price-adapter');

const ID = 'serpapi_homedepot';
const ENDPOINT = 'https://serpapi.com/search.json';

function stockOf(p) {
  const si = p.stock_information || {};
  const store = A.stockWord(si.store_stock_status);
  if (store !== null) return store;
  if (typeof si.store_stock === 'number') return si.store_stock > 0;
  const f = p.fulfillment || {};
  if (typeof f.quantity === 'number') return f.quantity > 0;
  return A.stockWord(p.availability_type);
}

/** One SerpApi product (product_results, or a products[] entry) → the shared result. */
function toResult(p, q, nowMs) {
  p = p || {};
  const promo = p.promotion && typeof p.promotion === 'object' ? p.promotion : null;
  return A.result({
    supplier: 'homedepot',
    sku: p.product_id || q.sku,
    title: p.title,
    price: p.price,
    listPrice: promo ? promo.original : null,
    unit: p.unit,
    inStock: stockOf(p),
    storeId: (p.fulfillment && p.fulfillment.store_id) || q.storeId,
    zip: q.zip,
    checkedAt: nowMs,
    source: ID,
  });
}

/**
 * lookup(ctx, q). ctx = { secret, fetchImpl, nowMs }.
 * → { ok: true, result } | a fail (not_configured, auth, rate_limited, timeout, vendor_error, bad_request).
 */
async function lookup(ctx, query) {
  const q = A.cleanQuery(query);
  if (!q || q.supplier !== 'homedepot') return A.fail(ID, 'bad_request');
  if (!A.okSecret(ctx && ctx.secret)) return A.fail(ID, 'not_configured');
  const params = new URLSearchParams();
  if (q.sku) { params.set('engine', 'home_depot_product'); params.set('product_id', q.sku); }
  else { params.set('engine', 'home_depot'); params.set('q', q.query); }
  if (q.storeId) params.set('store_id', q.storeId);
  if (q.zip) params.set('delivery_zip', q.zip);
  params.set('api_key', ctx.secret.trim());
  const r = await A.fetchJson(ID, ctx.fetchImpl, ENDPOINT + '?' + params.toString(), { method: 'GET' });
  if (!r.ok) return r;
  const j = r.json || {};
  if (j.error) {
    // SerpApi answers 200 with { error } for a spent plan, and for "no results".
    const e = A.clip(j.error, 200).toLowerCase();
    if (/run out of searches|plan|limit|exceeded/.test(e)) return A.fail(ID, 'rate_limited');
    if (/invalid api key|api key/.test(e)) return A.fail(ID, 'auth');
    if (/hasn't returned any results|no results/.test(e)) return { ok: true, result: toResult({}, q, ctx.nowMs) };
    return A.fail(ID, 'vendor_error');
  }
  const p = q.sku ? j.product_results : (Array.isArray(j.products) ? j.products[0] : null);
  return { ok: true, result: toResult(p, q, ctx.nowMs) };
}

module.exports = { id: ID, supplier: 'homedepot', secretName: 'SERPAPI_API_KEY', lookup, _toResult: toResult };
