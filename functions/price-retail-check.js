/**
 * price-retail-check.js: live big-box shelf prices into the supplier price
 * ledger (slice 6 of documentation/projects/LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md,
 * Joe's pilot of 2026-12-20). Ships dark.
 *
 *   priceCheckRetail   onCall { offerIds: [1..10], force? }   owner / company_admin / manager
 *   priceRetailRefresh onSchedule, Mondays 05:00 ET           the watched offers that are due
 *
 * Providers (functions/integrations/price-adapter*.js): SerpApi for Home Depot,
 * Apify actors for Menards and Lowe's. Each runs the lookup on its own side;
 * nothing here reads a store's website.
 *
 * What a check does, per offer and per ZIP the tenant set:
 *   1. A cached answer younger than staleAfterDays is used as it is (no spend).
 *   2. Otherwise, inside the per-run request cap and the per-provider monthly
 *      cap, the provider is asked. A priced answer is written to the ledger as a
 *      dated `live_shelf` row (never paperwork: it ranks last, never proposes a
 *      cost change and never touches the cost book or a sell price; an owner or
 *      admin still approves any cost line by line, slice 4), cached, and kept on
 *      the offer as `retailCheck`.
 *   3. A provider error, a spent quota or a refusal changes nothing: the offer
 *      keeps its last known shelf price and the ledger's own receipts, quotes and
 *      CSV rows go on pricing quotes, so a quote never breaks.
 *
 * Four switches, all off until Joe turns them on:
 *   - the per-person flag supplierPricing (the callable only; checked by priceCaller)
 *   - integrations/pricing/companies/{companyId}.retail.enabled (server-only, a
 *     hand edit; also holds the ZIPs, store ids, caps and the Apify actor ids)
 *   - RETAIL_PRICE_CHECK_ENABLED=true for real provider calls from the callable
 *     (off = a dry run that names what it would check and spends nothing)
 *   - PRICE_REFRESH_ENABLED=true for the weekly refresh (off = counts logged)
 * plus the kill switch feature_flags/global.priceCheckDisabled.
 *
 * Keys come from Secret Manager only: SERPAPI_API_KEY, APIFY_API_TOKEN.
 * Logs: event names and counts. Never a price, a SKU or a provider's text.
 */
'use strict';

const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, Timestamp, FieldValue } = require('firebase-admin/firestore');
const { onSchedule } = require('./integrations/heartbeat');
const { withSentry } = require('./integrations/sentry');
const { SECRETS } = require('./integrations/_shared');
const A = require('./integrations/price-adapter');
const HD = require('./integrations/price-adapter-serpapi-homedepot');
const { ApifyMenardsAdapter, ApifyLowesAdapter } = require('./integrations/price-adapter-apify');
const Store = require('./price-ledger-store');
const L = require('./price-logic');

const DAY_MS = 86400000;
const DEFAULTS = { staleAfterDays: 7, maxRequestsPerRun: 20, monthlyRequestCap: 100, refreshOfferCap: 40 };
const LIMITS = { staleAfterDays: [1, 60], maxRequestsPerRun: [1, 200], monthlyRequestCap: [0, 5000], refreshOfferCap: [1, 200] };

/** The provider for each store. One line to swap a provider (an Oxylabs adapter, say). */
const ADAPTERS = { homedepot: HD, menards: ApifyMenardsAdapter, lowes: ApifyLowesAdapter };

const liveCalls = () => process.env.RETAIL_PRICE_CHECK_ENABLED === 'true';
const refreshOn = () => process.env.PRICE_REFRESH_ENABLED === 'true';

function num(v, key) {
  const [lo, hi] = LIMITS[key];
  const n = Number(v);
  return (Number.isInteger(n) && n >= lo && n <= hi) ? n : DEFAULTS[key];
}

/**
 * The tenant's retail settings, cleaned. Nothing NBD-specific is in code: the
 * ZIPs, store ids and caps are the tenant's own config doc.
 */
function retailSettings(doc) {
  const d = doc || {};
  const r = (d.retail && typeof d.retail === 'object') ? d.retail : {};
  const zips = (Array.isArray(r.zips) ? r.zips : []).map(String).filter((z) => /^\d{5}$/.test(z)).slice(0, 4);
  const caps = (r.monthlyRequestCap && typeof r.monthlyRequestCap === 'object') ? r.monthlyRequestCap : {};
  const monthly = {};
  A.RETAIL_SUPPLIERS.forEach((s) => { monthly[s] = num(caps[s] != null ? caps[s] : r.monthlyRequestCap, 'monthlyRequestCap'); });
  return {
    enabled: d.enabled !== false && r.enabled === true && r.paused !== true,
    zips,
    stores: (r.stores && typeof r.stores === 'object') ? r.stores : {},
    apify: (r.apify && typeof r.apify === 'object') ? r.apify : {},
    staleAfterDays: num(r.staleAfterDays, 'staleAfterDays'),
    maxRequestsPerRun: num(r.maxRequestsPerRun, 'maxRequestsPerRun'),
    refreshOfferCap: num(r.refreshOfferCap, 'refreshOfferCap'),
    monthly,
  };
}

const cacheId = (source, supplier, place, sku) => crypto.createHash('sha1').update([source, supplier, place, sku].join('|')).digest('hex').slice(0, 32);
const monthKey = (ms) => new Date(ms).toISOString().slice(0, 7);
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const meterRef = (db, companyId, supplier, ms) => db.doc('priceBook/' + companyId + '/priceMeter/retail_' + supplier + '_' + monthKey(ms));
const offerRef = (db, companyId, offerId) => db.doc('priceBook/' + companyId + '/priceOffers/' + offerId);

/** Reserve one provider request against the month's cap. → true when reserved. */
async function reserve(db, companyId, supplier, cap, nowMs) {
  if (cap <= 0) return false;
  const ref = meterRef(db, companyId, supplier, nowMs);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const used = snap.exists ? (Number((snap.data() || {}).count) || 0) : 0;
    if (used >= cap) return false;
    tx.set(ref, { count: used + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return true;
  });
}
/** Give a request back when the provider refused it before doing any work (no key, bad request). */
async function release(db, companyId, supplier, nowMs) {
  const ref = meterRef(db, companyId, supplier, nowMs);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const used = snap.exists ? (Number((snap.data() || {}).count) || 0) : 0;
    tx.set(ref, { count: Math.max(0, used - 1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

/** The ledger row a priced answer becomes. */
function shelfRow(offerId, res, zip) {
  return {
    offerId, kind: 'live_shelf', priceMicros: L.centsToMicros(res.priceCents), priceType: res.priceType,
    uomRaw: res.unit || '', observedOn: dayKey(res.checkedAt),
    doc: { type: 'api', ref: [res.source, zip || res.storeId || '', dayKey(res.checkedAt)].join(':') },
    note: res.listCents != null ? 'sale price; regular price ' + res.listCents + ' cents' : '',
  };
}

/**
 * One run. Pure apart from the db and the injected providers.
 * opts = { db, companyId, offerIds, config (retailSettings), live, force, nowMs,
 *          secrets: { SERPAPI_API_KEY, APIFY_API_TOKEN }, fetchImpl, adapters?, actor }
 * → { results: [{ offerId, zip, state, priceCents, cached, source, lastKnown }],
 *     requests, dryRun, capped }
 *   state: priced | not_found | cached | kept_last (a provider problem) |
 *          over_cap | not_retail | no_zip | not_found_offer | would_check (dry run)
 */
async function runRetailCheck(opts) {
  const { db, companyId, config, nowMs } = opts;
  const adapters = opts.adapters || ADAPTERS;
  const results = [];
  let requests = 0, capped = false;
  const staleMs = config.staleAfterDays * DAY_MS;
  for (const offerId of opts.offerIds) {
    const snap = await offerRef(db, companyId, offerId).get();
    if (!snap.exists) { results.push({ offerId, state: 'not_found_offer' }); continue; }
    const offer = snap.data() || {};
    const adapter = adapters[offer.supplierId];
    if (!adapter || !offer.sku) { results.push({ offerId, state: 'not_retail' }); continue; }
    if (!config.zips.length) { results.push({ offerId, state: 'no_zip' }); continue; }
    const lastKnown = (offer.retailCheck && offer.retailCheck.last) || null;
    const perZip = {};
    for (const zip of config.zips) {
      const storeId = A.storeFor(config, offer.supplierId, zip);
      const cRef = db.doc('retail_shelf_cache/' + cacheId(adapter.id, offer.supplierId, storeId || zip, offer.sku));
      const cached = await cRef.get();
      const c = cached.exists ? (cached.data() || {}) : null;
      if (!opts.force && c && Number(c.fetchedAtMs) > nowMs - staleMs) {
        results.push({ offerId, zip, state: 'cached', priceCents: c.priceCents, cached: true, source: c.source, checkedAt: c.fetchedAtMs });
        continue;
      }
      if (!opts.live) { results.push({ offerId, zip, state: 'would_check', source: adapter.id }); continue; }
      if (requests >= config.maxRequestsPerRun) { capped = true; results.push({ offerId, zip, state: 'over_cap', lastKnown }); continue; }
      if (!(await reserve(db, companyId, offer.supplierId, config.monthly[offer.supplierId], nowMs))) {
        capped = true; results.push({ offerId, zip, state: 'over_cap', lastKnown }); continue;
      }
      requests++;
      const r = await adapter.lookup({
        secret: opts.secrets && opts.secrets[adapter.secretName], fetchImpl: opts.fetchImpl, nowMs,
        settings: config.apify[offer.supplierId] || null,
      }, { supplier: offer.supplierId, sku: offer.sku, storeId, zip });
      if (!r.ok) {
        if (r.reason === 'not_configured' || r.reason === 'bad_request') await release(db, companyId, offer.supplierId, nowMs);
        results.push({ offerId, zip, state: 'kept_last', reason: r.reason, lastKnown });
        continue;
      }
      const res = r.result;
      if (res.state !== 'priced') { results.push({ offerId, zip, state: 'not_found', source: res.source }); continue; }
      await cRef.set({
        supplierId: offer.supplierId, sku: offer.sku, storeId: res.storeId, zip, priceCents: res.priceCents, listCents: res.listCents,
        priceType: res.priceType, unit: res.unit, inStock: res.inStock, title: res.title, source: res.source,
        fetchedAtMs: res.checkedAt, expireAt: Timestamp.fromMillis(res.checkedAt + 30 * DAY_MS),
      });
      const w = await Store.appendObservations(db, companyId, [shelfRow(offerId, res, zip)], {
        origin: 'adapter', channel: 'retail_check', adapter: res.source,
        actor: opts.actor || { uid: 'system', role: 'system', fn: 'priceRetailCheck' }, nowMs,
      });
      perZip[zip] = { priceCents: res.priceCents, priceType: res.priceType, inStock: res.inStock, storeId: res.storeId, source: res.source, checkedAtMs: res.checkedAt };
      results.push({ offerId, zip, state: 'priced', priceCents: res.priceCents, priceType: res.priceType, inStock: res.inStock, source: res.source, written: w.written === 1 });
    }
    const zipsPriced = Object.keys(perZip);
    if (zipsPriced.length) {
      const last = perZip[zipsPriced[0]];
      await offerRef(db, companyId, offerId).update({
        retailCheck: { last, byZip: perZip, checkedAtMs: nowMs },
        nextCheckMs: offer.watch === true ? nowMs + staleMs : null,
      });
    } else if (opts.live && offer.watch === true) {
      // Nothing priced (a provider problem, or the cap): try again next week, keep what it had.
      await offerRef(db, companyId, offerId).update({ nextCheckMs: nowMs + staleMs });
    }
  }
  return { results, requests, dryRun: !opts.live, capped };
}

async function killed(db) {
  try {
    const s = await db.doc('feature_flags/global').get();
    return s.exists && (s.data() || {}).priceCheckDisabled === true;
  } catch (_) { return false; }
}

async function tenantConfig(db, companyId) {
  const snap = await db.doc('integrations/pricing/companies/' + companyId).get();
  return retailSettings(snap.exists ? snap.data() : null);
}

function secretValues() {
  const read = (name) => { try { return SECRETS[name] ? SECRETS[name].value() : null; } catch (_) { return null; } };
  return { SERPAPI_API_KEY: read('SERPAPI_API_KEY'), APIFY_API_TOKEN: read('APIFY_API_TOKEN') };
}

const MESSAGES = {
  not_enabled: 'Live store prices are not switched on for this company.',
  disabled: 'Live store price checks are paused.',
};

async function priceCheckRetail(request) {
  // Who is calling, for which company, and the supplierPricing flag: the ledger's one helper,
  // priceCaller 'staff' (a manager with the companyId claim, else requireTeamAdmin(request):
  // owner or company_admin; sales_rep, member and viewer refused).
  const caller = await require('./price-ledger')._internal.priceCaller(request, 'staff', 'priceCheckRetail', 10);
  const ids = request.data && request.data.offerIds;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 10 || !ids.every((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{1,140}$/.test(x))) {
    throw new HttpsError('invalid-argument', 'Send 1 to 10 items');
  }
  const db = getFirestore();
  if (await killed(db)) throw new HttpsError('failed-precondition', MESSAGES.disabled);
  const config = await tenantConfig(db, caller.companyId);
  if (!config.enabled) throw new HttpsError('failed-precondition', MESSAGES.not_enabled);
  const out = await runRetailCheck({
    db, companyId: caller.companyId, offerIds: [...new Set(ids)], config, live: liveCalls(),
    force: request.data.force === true, nowMs: Date.now(), secrets: secretValues(), fetchImpl: globalThis.fetch,
    actor: { uid: caller.uid, role: caller.role, fn: 'priceCheckRetail' },
  });
  logger.info('[priceCheckRetail] done', { offers: ids.length, requests: out.requests, dryRun: out.dryRun, capped: out.capped });
  return out;
}

/** The weekly refresh: every allowlisted company, its watched offers that are due. */
async function runRefresh({ db, nowMs, live, secrets, fetchImpl }) {
  const summary = { companies: 0, offers: 0, requests: 0, dryRun: !live };
  if (await killed(db)) return Object.assign(summary, { killed: true });
  const cfgs = await db.collection('integrations/pricing/companies').get();
  for (const doc of cfgs.docs) {
    const companyId = doc.id;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(companyId)) continue;
    const config = retailSettings(doc.data());
    if (!config.enabled) continue;
    summary.companies++;
    const due = await db.collection('priceBook/' + companyId + '/priceOffers')
      .where('watch', '==', true).where('nextCheckMs', '<=', nowMs).orderBy('nextCheckMs', 'asc').limit(config.refreshOfferCap).get();
    const offerIds = due.docs.filter((d) => A.RETAIL_SUPPLIERS.indexOf((d.data() || {}).supplierId) !== -1).map((d) => d.id);
    if (!offerIds.length) continue;
    const out = await runRetailCheck({ db, companyId, offerIds, config, live, force: false, nowMs, secrets, fetchImpl });
    summary.offers += offerIds.length;
    summary.requests += out.requests;
  }
  return summary;
}

const OPTS = {
  region: 'us-central1',
  cors: ['https://nobigdealwithjoedeal.com', 'https://www.nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'],
  enforceAppCheck: true, timeoutSeconds: 120, memory: '256MiB',
  secrets: [SECRETS.SERPAPI_API_KEY, SECRETS.APIFY_API_TOKEN],
};

exports.priceCheckRetail = onCall(OPTS, withSentry('priceCheckRetail', require('./tenant-guard').wrapCallable(priceCheckRetail)));
exports.priceRetailRefresh = onSchedule(
  { schedule: '0 5 * * 1', timeZone: 'America/New_York', maxInstances: 1, timeoutSeconds: 540, memory: '256MiB', secrets: [SECRETS.SERPAPI_API_KEY, SECRETS.APIFY_API_TOKEN] },
  async () => {
    const live = refreshOn();
    const r = await runRefresh({ db: getFirestore(), nowMs: Date.now(), live, secrets: secretValues(), fetchImpl: globalThis.fetch });
    logger.info(live ? 'price_retail_refresh_run' : 'price_retail_refresh_dry_run', r);
  },
);
exports._internal = { runRetailCheck, runRefresh, retailSettings, shelfRow, cacheId, ADAPTERS, MESSAGES, priceCheckRetail };
