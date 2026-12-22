/**
 * functions/integrations/price-adapter.js: the one shape every retail price
 * provider answers in (slice 6 of
 * documentation/projects/LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md, Joe's
 * pilot choice of 2026-12-20: SerpApi for Home Depot, Apify for Menards and
 * Lowe's, swappable later for another provider such as Oxylabs).
 *
 *   lookup(ctx, { supplier, sku | query, storeId | zip })
 *     → { ok: true, result } | { ok: false, provider, reason, status, retryAfterMs }
 *   result = { supplier, sku, title, priceCents, listCents, priceType, unit,
 *              inStock, storeId, zip, checkedAt, source, state }
 *     priceCents  whole cents (money stays in cents), null unless state 'priced'
 *     priceType   'shelf', or 'promo' when the provider shows a sale
 *     inStock     true / false / null (not stated)
 *     state       'priced' | 'not_found'
 *     checkedAt   ms when this answer was fetched
 *     source      the adapter id
 *
 * A provider adapter is a plain module ({ id, supplier, secretName, lookup }).
 * No Cloud Function is defined here, nothing is written here, and a missing key
 * is an answer ({ reason: 'not_configured' }), never a throw.
 *
 * Text from a provider is data: clipped, control characters stripped, never
 * logged and never put in a prompt.
 */
'use strict';

const RETAIL_SUPPLIERS = ['homedepot', 'lowes', 'menards'];
const TIMEOUT_MS = 12000;
const SECRET_STUB_VALUE = '__unset__';

function clip(v, max) {
  if (v == null) return '';
  return String(v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** A provider's price (a number, or text like "$1,234.56") as whole cents; null when it is not a positive price. */
function toCents(v) {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  let n;
  if (typeof v === 'number') n = v;
  else {
    const m = /-?\d[\d,]*(?:\.\d+)?/.exec(String(v));
    if (!m) return null;
    n = Number(m[0].replace(/,/g, ''));
  }
  if (!Number.isFinite(n) || n <= 0 || n > 1e6) return null;
  return Math.round(n * 100);
}

function okSecret(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s !== '' && s !== SECRET_STUB_VALUE;
}

function fail(provider, reason, extra) {
  return Object.assign({ ok: false, provider, reason, status: null, retryAfterMs: null }, extra || {});
}

/** HTTP status → a reason. 402 is a spent plan (SerpApi, Apify): the same as a quota. */
function reasonForStatus(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402 || status === 429) return 'rate_limited';
  if (status === 400 || status === 404 || status === 422) return 'bad_request';
  return 'vendor_error';
}

/**
 * fetch + JSON with a hard timeout. → { ok: true, json } | fail(...).
 * `fetchImpl` is injected (tests pass a fixture reader; production passes global fetch).
 */
async function fetchJson(provider, fetchImpl, url, init) {
  if (typeof fetchImpl !== 'function') return fail(provider, 'not_configured');
  let res;
  try {
    const signal = (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) ? AbortSignal.timeout(TIMEOUT_MS) : undefined;
    res = await fetchImpl(url, Object.assign({}, init || {}, signal ? { signal } : {}));
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return fail(provider, timedOut ? 'timeout' : 'vendor_error');
  }
  const status = res && typeof res.status === 'number' ? res.status : 0;
  if (status < 200 || status >= 300) {
    let retryAfterMs = null;
    try {
      const ra = res.headers && typeof res.headers.get === 'function' ? Number(res.headers.get('retry-after')) : NaN;
      if (Number.isFinite(ra) && ra > 0) retryAfterMs = Math.min(ra, 600) * 1000;
    } catch (_) { /* no header */ }
    return fail(provider, reasonForStatus(status), { status, retryAfterMs });
  }
  try { return { ok: true, json: await res.json() }; }
  catch (_) { return fail(provider, 'vendor_error', { status }); }
}

/** The one result shape, built from a provider's fields. */
function result(fields) {
  const f = fields || {};
  const priceCents = toCents(f.price);
  const listCents = toCents(f.listPrice);
  const promo = listCents != null && priceCents != null && listCents > priceCents;
  return {
    supplier: f.supplier,
    sku: clip(f.sku, 40) || null,
    title: clip(f.title, 160) || null,
    priceCents,
    listCents: promo ? listCents : null,
    priceType: promo ? 'promo' : 'shelf',
    unit: clip(f.unit, 20) || null,
    inStock: typeof f.inStock === 'boolean' ? f.inStock : null,
    storeId: clip(f.storeId, 20) || null,
    zip: clip(f.zip, 10) || null,
    checkedAt: f.checkedAt,
    source: f.source,
    state: priceCents != null ? 'priced' : 'not_found',
  };
}

/** A stock word ("In Stock", "out_of_stock", "Limited stock", true) → true / false / null. */
function stockWord(v) {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v > 0;
  const s = clip(v, 40).toLowerCase();
  if (!s) return null;
  if (/out[\s_-]*of[\s_-]*stock|unavailable|not[\s_-]*available|sold[\s_-]*out/.test(s)) return false;
  if (/in[\s_-]*stock|available|limited/.test(s)) return true;
  return null;
}

/** A lookup query, checked: { supplier, sku, query, storeId, zip } or null. */
function cleanQuery(q) {
  q = q || {};
  if (RETAIL_SUPPLIERS.indexOf(q.supplier) === -1) return null;
  const sku = clip(q.sku, 40);
  const query = clip(q.query, 120);
  if (!sku && !query) return null;
  if (sku && !/^[A-Za-z0-9._-]{1,40}$/.test(sku)) return null;
  const zip = clip(q.zip, 10);
  if (zip && !/^\d{5}$/.test(zip)) return null;
  const storeId = clip(q.storeId, 20);
  if (storeId && !/^[A-Za-z0-9-]{1,20}$/.test(storeId)) return null;
  if (!zip && !storeId) return null;
  return { supplier: q.supplier, sku: sku || null, query: query || null, storeId: storeId || null, zip: zip || null };
}

/** The store id configured for a supplier at a ZIP (config.retail.stores[supplier][zip]), or null. */
function storeFor(retailConfig, supplier, zip) {
  const stores = retailConfig && retailConfig.stores && retailConfig.stores[supplier];
  const id = stores && stores[zip];
  return (typeof id === 'string' && /^[A-Za-z0-9-]{1,20}$/.test(id)) ? id : null;
}

module.exports = {
  RETAIL_SUPPLIERS, TIMEOUT_MS, SECRET_STUB_VALUE,
  clip, toCents, okSecret, fail, reasonForStatus, fetchJson, result, stockWord, cleanQuery, storeFor,
};
