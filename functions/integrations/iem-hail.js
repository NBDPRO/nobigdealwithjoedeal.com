/**
 * integrations/iem-hail.js — real hail reports near one address, from the NWS
 * Local Storm Reports feed (Iowa Environmental Mesonet: free, keyless).
 *
 * WHY (2026-12-27): hail-cron.js and hail.js each asked this feed for "type
 * hail, inside this box" and trusted the answer. The feed ignores both of
 * those filters (storm-report.js had already found the box one): it sends
 * back every report of every kind in the country. A 136 mph wind gust on a
 * Vermont mountain was stamped on 197 customers as 136 in hail, and snow and
 * rain totals the same way. So nothing here trusts the feed to filter:
 *   - `states` is the one place filter it honors (storm-report.js and
 *     storm-watch.js rely on it), so only the states the search circle
 *     touches are asked for. That also keeps the answer under the feed's cap.
 *   - the kind of report, the distance and the size are checked on every
 *     report before it counts as hail.
 *
 * Contract: fetchIemHail(lat, lng, radiusMi, daysBack[, opts]) → hits[], newest
 * first, { at, lat, lng, sizeInches, source, remark, distanceMi }. Throws when
 * the feed fails, so "the feed is down" is never read as "no hail".
 */
'use strict';

const { haversineMiles } = require('./swdi-hail');

const FEED = 'https://mesonet.agron.iastate.edu/geojson/lsr.geojson';
const DAY_MS = 86_400_000;
// Measured 2026-12-27: a year of OH+KY+IN is over the cap (8 MB, 5 s); four
// months at a time, side by side, stays under it and answers faster.
const WINDOW_DAYS = 122;
const FEED_CAP = 10_000;        // the feed stops here without saying so
const MAX_HAIL_IN = 10;         // the largest US hailstone on record is 8 in
const WIDEST_MI = 50;           // the widest search any caller makes

// [south, west, north, east], rounded outward. Boxes overlap at the borders on
// purpose: asking for one state too many is harmless, one too few loses hail.
const STATE_BOXES = {
  AL: [30.1, -88.5, 35.1, -84.8], AK: [51.1, -180, 71.5, -129.9], AZ: [31.3, -114.9, 37.1, -109.0],
  AR: [33.0, -94.7, 36.6, -89.6], CA: [32.5, -124.5, 42.1, -114.1], CO: [36.9, -109.1, 41.1, -102.0],
  CT: [40.9, -73.8, 42.1, -71.7], DE: [38.4, -75.8, 39.9, -75.0], DC: [38.7, -77.2, 39.0, -76.9],
  FL: [24.3, -87.7, 31.1, -79.9], GA: [30.3, -85.7, 35.1, -80.7], HI: [18.8, -160.4, 22.4, -154.7],
  ID: [41.9, -117.3, 49.1, -111.0], IL: [36.9, -91.6, 42.6, -87.4], IN: [37.7, -88.2, 41.8, -84.7],
  IA: [40.3, -96.7, 43.6, -90.1], KS: [36.9, -102.1, 40.1, -94.5], KY: [36.4, -89.6, 39.2, -81.9],
  LA: [28.8, -94.1, 33.1, -88.7], ME: [42.9, -71.2, 47.5, -66.9], MD: [37.8, -79.5, 39.8, -74.9],
  MA: [41.2, -73.6, 42.9, -69.8], MI: [41.6, -90.5, 48.4, -82.3], MN: [43.4, -97.3, 49.5, -89.4],
  MS: [30.1, -91.7, 35.1, -88.0], MO: [35.9, -95.8, 40.7, -89.0], MT: [44.3, -116.1, 49.1, -104.0],
  NE: [39.9, -104.1, 43.1, -95.2], NV: [34.9, -120.1, 42.1, -114.0], NH: [42.6, -72.6, 45.4, -70.6],
  NJ: [38.8, -75.6, 41.4, -73.8], NM: [31.3, -109.1, 37.1, -102.9], NY: [40.4, -79.8, 45.1, -71.8],
  NC: [33.7, -84.4, 36.7, -75.4], ND: [45.9, -104.1, 49.1, -96.5], OH: [38.3, -84.9, 42.4, -80.5],
  OK: [33.6, -103.1, 37.1, -94.4], OR: [41.9, -124.7, 46.4, -116.4], PA: [39.7, -80.6, 42.6, -74.6],
  RI: [41.1, -71.9, 42.1, -71.1], SC: [32.0, -83.4, 35.3, -78.4], SD: [42.4, -104.1, 46.0, -96.4],
  TN: [34.9, -90.4, 36.7, -81.6], TX: [25.8, -106.7, 36.6, -93.5], UT: [36.9, -114.1, 42.1, -109.0],
  VT: [42.7, -73.5, 45.1, -71.4], VA: [36.5, -83.7, 39.5, -75.2], WA: [45.5, -124.9, 49.1, -116.9],
  WV: [37.1, -82.7, 40.7, -77.7], WI: [42.4, -92.9, 47.4, -86.2], WY: [40.9, -111.1, 45.1, -104.0],
  PR: [17.8, -68.0, 18.6, -65.2],
};

/** The states a circle of radiusMi around (lat, lng) can touch, sorted. */
function statesNear(lat, lng, radiusMi) {
  const dLat = radiusMi / 69;
  const dLng = radiusMi / (69 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
  return Object.keys(STATE_BOXES).filter((k) => {
    const [s, w, n, e] = STATE_BOXES[k];
    return lat + dLat >= s && lat - dLat <= n && lng + dLng >= w && lng - dLng <= e;
  }).sort();
}

const isoMinute = (ms) => new Date(ms).toISOString().slice(0, 16) + 'Z';

/**
 * Pure. Raw reports → hail near the point. A report counts only when the feed
 * itself calls it hail, it has a believable size, and it is inside radiusMi.
 */
function hailNear(features, { lat, lng, radiusMi }) {
  const out = [];
  for (const f of Array.isArray(features) ? features : []) {
    const p = (f && f.properties) || {};
    const c = f && f.geometry && f.geometry.coordinates;   // [lng, lat]
    if (!Array.isArray(c) || !/\bHAIL\b/i.test(String(p.typetext || ''))) continue;
    const size = parseFloat(p.magf != null && p.magf !== '' ? p.magf : p.magnitude);
    if (!(size > 0 && size <= MAX_HAIL_IN)) continue;
    const miles = haversineMiles(lat, lng, Number(c[1]), Number(c[0]));
    if (!(miles <= radiusMi)) continue;
    out.push({
      at: p.valid || p.utc_valid || null,
      lat: Number(c[1]),
      lng: Number(c[0]),
      sizeInches: size,
      source: p.source || 'noaa',
      remark: p.remark || null,
      distanceMi: +miles.toFixed(2),
    });
  }
  return out.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
}

async function readWindow(states, startMs, endMs, o) {
  const url = FEED + '?sts=' + isoMinute(startMs) + '&ets=' + isoMinute(endMs) + '&states=' + states.join(',');
  const res = await o.fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(o.timeoutMs) });
  if (!res.ok) throw new Error('NOAA/IEM ' + res.status);
  const geo = await res.json();
  if (!geo || !Array.isArray(geo.features)) throw new Error('NOAA/IEM sent no report list');
  // A full answer is a cut-off one: read the two halves instead.
  if (geo.features.length >= FEED_CAP && endMs - startMs > DAY_MS) {
    const mid = startMs + Math.floor((endMs - startMs) / 2);
    const halves = await Promise.all([readWindow(states, startMs, mid, o), readWindow(states, mid, endMs, o)]);
    return halves[0].concat(halves[1]);
  }
  // Keep hail only, so a shared answer stays small.
  return geo.features.filter((f) => /\bHAIL\b/i.test(String((f && f.properties && f.properties.typetext) || '')));
}

/**
 * opts.timeoutMs  per request (default 8 s; callers with someone waiting)
 * opts.cache      a Map shared by many lookups in one run (the nightly check):
 *                 every customer in the same states reuses one answer. Only
 *                 answers are kept; a failure is asked again.
 * opts.fetchImpl / opts.now  tests
 */
async function fetchIemHail(lat, lng, radiusMi, daysBack, opts = {}) {
  const states = statesNear(lat, lng, Math.min(radiusMi, WIDEST_MI));
  if (!states.length) return [];   // not in the US: this feed has nothing to say
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const o = { fetchImpl: opts.fetchImpl || fetch, timeoutMs: opts.timeoutMs || 8000 };
  const key = states.join(',') + '|' + daysBack;
  let features = opts.cache && opts.cache.get(key);
  if (!features) {
    const windows = [];
    for (let end = now, left = Math.max(1, Number(daysBack) || 1); left > 0; left -= WINDOW_DAYS) {
      const start = end - Math.min(left, WINDOW_DAYS) * DAY_MS;
      windows.push([start, end]);
      end = start;
    }
    features = (await Promise.all(windows.map(([s, e]) => readWindow(states, s, e, o)))).flat();
    if (opts.cache) opts.cache.set(key, features);
  }
  return hailNear(features, { lat, lng, radiusMi });
}

module.exports = { fetchIemHail, hailNear, statesNear, STATE_BOXES, MAX_HAIL_IN, FEED_CAP };
