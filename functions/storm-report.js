/**
 * stormReport — public storm-history proxy for the /roof-check page (was /storm-report).
 *
 * The frontend can't pull this directly: IEM's Local Storm Reports feed
 * has no bounding-box filter and caps at 10k features, so a 5-year query
 * is multi-MB and truncated client-side. This function queries IEM
 * SERVER-side in yearly chunks, filters to a radius around the property, and
 * caches the small clean result in Firestore per rounded lat/lon — exactly
 * the getGoogleReviews pattern.
 *
 * A full answer is a cut-off one (2026-12-27). A year of OH+KY+IN was assumed to
 * stay under the 10k cap; the past year is over it, the feed stops there without
 * saying so, and the page showed too few hail reports as the whole count (841 of
 * 1,031 across the three states). A year that comes back full is now read again in
 * halves. If a part still cannot be read, the year counts as incomplete
 * (partial:true), so the page says some records are missing, and it is not kept.
 *
 * Public + free: IEM needs no API key. No secrets. Additive — this file
 * is required into index.js and shares nothing with CRM functions.
 *
 * Today counts (2026-12-26). The newest year used to end at 00:00 UTC today, which
 * is 7 or 8 PM Eastern the evening before, and that answer was then kept for 24 h:
 * hail at 3 PM did not show until the next night. The newest year now runs to the
 * current minute. The five-year history is still kept for a day; the last few days
 * are read again at most every 10 minutes (ONE small request for all three states,
 * shared by every address) and laid over it. `reportsThrough` says how current the
 * answer is, so a page never has to guess.
 *
 * One history for every address (2026-12-27). The feed cannot search by place, so a new
 * address downloaded the same five years of OH, KY and IN again, about 40 MB, and the
 * homeowner waited about 36 seconds. Those five years are now read once a day by the
 * nightly hail job (integrations/hail-cron.js) and kept in one place (storm-history.js);
 * an address is worked out from that, then the last few days are laid over it as above.
 * No kept history, or one over two days old: the lookup reads the feed itself, as before.
 *
 * Data source: NWS Local Storm Reports via Iowa Environmental Mesonet
 * (mesonet.agron.iastate.edu) — NOAA/NWS-sourced, already CSP-allowed.
 */
const { onRequest } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { gustsForTopStormDays } = require('./integrations/asos-gust');
const { YEARS, iso, minuteOf, normType, fetchSpan, readFiveYears, keepHistory, sharedHistory } = require('./storm-history');
const GUST = require('./asos-gust-logic');

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;     // storm history changes slowly
const RECENT_TTL_MS = 10 * 60 * 1000;         // ...but the last few days are re-read this often
const RECENT_DAYS = 2;                        // full UTC days before today: covers a 24 h old history, and late reports
const RECENT_TIMEOUT_MS = 8000;               // someone is waiting; the history alone is still an answer
const RECENT_DOC = 'public_cache/storm_recent';
const MAX_EVENTS = 200;                       // payload cap
const NEAR_MI = 10;                           // "hail within 10 mi", counted here: the page only gets the newest 200 rows
const RADIUS_MI = 30;
const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

function haversineMi(la1, lo1, la2, lo2) {
  const R = 3958.8, dLa = (la2 - la1) * Math.PI / 180, dLo = (lo2 - lo1) * Math.PI / 180;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * Math.PI / 180) * Math.cos(la2 * Math.PI / 180) * Math.sin(dLo / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// "Wind measured nearby" (2026-10-06): the nearest ASOS station's strongest
// gust on each of the top storm days. Computed per request from its OWN
// station+date cache (integrations/asos-gust.js), deliberately NOT stored in
// the 24 h storm_* doc — so a non-final "today" reading never rides a 24 h
// cache, and old storm_* docs need no shape bump. Only station + date go to
// IEM. Any failure → [] (the page hides the block). Never throws.
async function withWindGusts(report, lat, lon, db) {
  let windGusts = [];
  try {
    windGusts = await gustsForTopStormDays(lat, lon, (report && report.events) || [], { db, logger });
  } catch (e) { logger.warn('stormReport: wind gusts skipped', { err: e && e.message }); windGusts = []; }
  return Object.assign({}, report, {
    windGusts,
    windGustSource: windGusts.length ? GUST.GUST_SOURCE_LINE : null,
    windGustContext: windGusts.length ? GUST.GUST_CONTEXT_LINE : null,
  });
}

// One IEM feature as a report event, or null when it is another kind or too far away.
function toEvent(f, lat, lon) {
  const c = f.geometry && f.geometry.coordinates; const p = f.properties || {};
  const kind = normType(p.typetext || p.type);
  if (!c || !kind) return null;
  const mi = haversineMi(lat, lon, c[1], c[0]);
  if (mi > RADIUS_MI) return null;
  const mag = (p.magf != null && p.magf !== '') ? Number(p.magf) : null;
  return {
    date: p.valid || p.utc_valid || '',
    type: kind,
    magnitude: mag,                                   // hail inches OR wind mph
    unit: kind === 'hail' ? 'in' : (kind === 'wind' ? 'mph' : ''),
    distanceMi: Math.round(mi * 10) / 10,
    severity: kind === 'hail'
      ? (mag >= 2 ? 'severe' : mag >= 1 ? 'significant' : 'minor')
      : (mag >= 70 ? 'severe' : mag >= 58 ? 'significant' : 'minor'),
    city: p.city || '', lat: c[1], lon: c[0],
  };
}
const dayOf = (d) => String(d || '').slice(0, 10);
const nearHail = (list) => list.filter((e) => e.type === 'hail' && e.distanceMi <= NEAR_MI).length;
const newestFirst = (a, b) => (b.date > a.date ? 1 : -1);

/** The report for one address, out of a five-year read. */
function reportFor(lat, lon, read) {
  const { failedYears, answered, newestLost } = read;
  const events = read.feats.map((f) => toEvent(f, lat, lon)).filter(Boolean).sort(newestFirst);
  const byType = { hail: 0, wind: 0, tornado: 0, hailNear: nearHail(events) };
  const days = new Set();
  for (const e of events) { byType[e.type]++; if (e.date) days.add(String(e.date).slice(0, 10)); }
  return {
    lat, lon, radiusMi: RADIUS_MI, years: YEARS,
    counts: { total: events.length, stormDays: days.size, ...byType },
    maxHail: events.filter(e => e.type === 'hail' && e.magnitude).reduce((m, e) => Math.max(m, e.magnitude), 0) || null,
    events: events.slice(0, MAX_EVENTS),                   // cap payload
    source: 'NWS Local Storm Reports (NOAA) via Iowa Environmental Mesonet',
    // every year answered but none in full: still say how many are whole, never 0 of 5
    ...(failedYears ? { failedYears: answered ? Math.min(failedYears, YEARS - 1) : YEARS, newestLost } : {}),   // only on an incomplete lookup, which is never cached
  };
}

// ── the last few days, shared by every address ───────────────────────────────
let _recent = null, _recentAsk = null, _recentFailedAt = 0;     // per instance
/**
 * { start, at, feats } for the last RECENT_DAYS full days up to `at`, at most
 * RECENT_TTL_MS old when IEM answers. An IEM failure hands back the last good one
 * (its own older `at` says so) or null. Never throws.
 */
async function recentReports(db, now) {
  const fresh = (r) => r && now - r.at < RECENT_TTL_MS;
  if (fresh(_recent)) return _recent;
  if (_recentAsk) return _recentAsk;
  if (now - _recentFailedAt < 60 * 1000) return _recent;        // IEM just failed: do not make every visitor wait for it
  _recentAsk = (async () => {
    const ref = db.doc(RECENT_DOC);
    try {
      const s = await ref.get();
      const d = s.exists ? s.data() : null;
      if (d && d.json && (!_recent || d.at > _recent.at)) _recent = { start: d.start, at: d.at, feats: JSON.parse(d.json) };
    } catch (e) { logger.warn('stormReport: recent cache read failed', { err: e && e.message }); }
    if (fresh(_recent)) return _recent;
    const t = new Date(now), start = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - RECENT_DAYS);
    try {
      const got = await fetchSpan(new Date(start), t, RECENT_TIMEOUT_MS);
      if (got.cut) throw new Error('the recent days came back cut off');
      const feats = got.feats;
      _recent = { start, at: now, feats };
      const json = JSON.stringify(feats);                       // one string: thousands of rows would each be indexed
      if (json.length < 900000) await ref.set({ start, at: now, json }).catch((e) => logger.warn('stormReport: recent cache write failed', { err: e && e.message }));
    } catch (e) {
      _recentFailedAt = now;
      logger.warn('stormReport: recent fetch failed', { err: e && e.message });
    }
    return _recent;
  })();
  try { return await _recentAsk; } finally { _recentAsk = null; }
}
/**
 * Lay the recent days over a kept history. The feed is the newer word on those
 * days, so the history's own rows for them are dropped, not added to.
 */
function withRecent(report, recent, lat, lon) {
  const from = minuteOf(iso(new Date(recent.start)));
  const had = report.events || [];
  const keep = had.filter((e) => minuteOf(e.date) < from), old = had.filter((e) => minuteOf(e.date) >= from);
  const add = recent.feats.map((f) => toEvent(f, lat, lon)).filter(Boolean).sort(newestFirst);
  if (!old.length && !add.length) return report;
  const events = add.concat(keep).slice(0, MAX_EVENTS);
  // the rows past the payload cap are not here to subtract: keep the kept counts
  if (old.length >= MAX_EVENTS) return Object.assign({}, report, { events });
  const by = (list, type) => list.filter((e) => e.type === type).length;
  const days = (list) => new Set(list.filter((e) => e.date).map((e) => dayOf(e.date))).size;
  const c = report.counts || {};
  const n = (k, o, w) => Math.max(0, (Number(c[k]) || 0) - o + w);
  return Object.assign({}, report, {
    events,
    counts: Object.assign({}, c, {
      total: n('total', old.length, add.length), stormDays: n('stormDays', days(old), days(add)),
      hail: n('hail', by(old, 'hail'), by(add, 'hail')), wind: n('wind', by(old, 'wind'), by(add, 'wind')), tornado: n('tornado', by(old, 'tornado'), by(add, 'tornado')),
      ...(c.hailNear != null ? { hailNear: n('hailNear', nearHail(old), nearHail(add)) } : {}),   // absent on a history kept before 2026-12-27
    }),
    maxHail: add.reduce((m, e) => (e.type === 'hail' && e.magnitude ? Math.max(m, e.magnitude) : m), report.maxHail || 0) || null,
  });
}

exports.stormReport = onRequest(
  { region: 'us-central1', cors: CORS_ORIGINS, maxInstances: 5, timeoutSeconds: 120, memory: '256MiB' },
  async (req, res) => {
    // Phase-5.2: per-IP rate limit. Results are cached per location, but
    // a distinct-location flood would otherwise tie up the (maxInstances:5)
    // pool with slow uncached IEM fetches + pollute public_cache. 30/min/IP
    // is ample for a homeowner checking storm history.
    if (!(await httpRateLimit(req, res, 'stormReport:ip', 30, 60_000))) return;
    const lat = parseFloat(req.query.lat), lon = parseFloat(req.query.lon);
    if (!isFinite(lat) || !isFinite(lon) || lat < 24 || lat > 50 || lon < -130 || lon > -60) {
      return res.status(400).json({ error: 'Valid US lat/lon required' });
    }
    const key = GUST.stormReportCacheKey(lat, lon);
    const db = getFirestore();
    const ref = db.doc('public_cache/' + key);
    const now = Date.now();

    let cached = null;
    try { const s = await ref.get(); if (s.exists) cached = s.data(); }
    catch (e) { logger.warn('stormReport: cache read failed', e); }

    // the last few days, laid over a history that is some hours old
    const upToNow = async (data, through) => {
      if (now - through >= RECENT_TTL_MS) {
        const recent = await recentReports(db, now);
        if (recent && recent.at > through && recent.start <= through) return { data: withRecent(data, recent, lat, lon), through: recent.at };
      }
      return { data, through };
    };
    // no hailNear: kept before 2026-12-27, when a year could come back cut off. Read it again.
    if (cached && cached.fetchedAt && now - cached.fetchedAt < CACHE_TTL_MS && typeof cached.data?.counts?.hailNear === 'number') {
      const { data, through } = await upToNow(cached.data, cached.fetchedAt);
      res.set('Cache-Control', 'public, max-age=300');
      const out = await withWindGusts(data, lat, lon, db);
      return res.status(200).json({ ...out, cached: true, stale: false, fetchedAt: cached.fetchedAt, reportsThrough: through });
    }
    try {
      const history = await sharedHistory(db, now);
      if (history) {
        const { data, through } = await upToNow(reportFor(lat, lon, history), history.at);
        await ref.set({ data, fetchedAt: through }, { merge: true });
        res.set('Cache-Control', 'public, max-age=300');
        const out = await withWindGusts(data, lat, lon, db);
        return res.status(200).json({ ...out, cached: false, stale: false, fetchedAt: through, reportsThrough: through });
      }
      const read = await readFiveYears();
      const fresh = reportFor(lat, lon, read);
      await keepHistory(db, read);                           // the next address does not wait for it
      // A lookup that lost years is not the five-year history. Every year lost
      // is a failure (the catch below serves a stale copy or the empty:true
      // fallback, as for any thrown error); some lost returns what was found,
      // flagged, and neither is cached: a 24 h TTL turned a short IEM blip into
      // a day of "0 events" for the cell (2026-10-26).
      if (fresh.failedYears >= YEARS) throw new Error('IEM unavailable: all ' + YEARS + ' yearly fetches failed');
      if (fresh.failedYears) {
        res.set('Cache-Control', 'no-store');
        const out = await withWindGusts(fresh, lat, lon, db);
        return res.status(200).json({ ...out, partial: true, cached: false, stale: false, fetchedAt: now, reportsThrough: fresh.newestLost ? null : now });
      }
      await ref.set({ data: fresh, fetchedAt: now }, { merge: true });
      res.set('Cache-Control', 'public, max-age=300');
      const out = await withWindGusts(fresh, lat, lon, db);
      return res.status(200).json({ ...out, cached: false, stale: false, fetchedAt: now, reportsThrough: now });
    } catch (err) {
      logger.error('stormReport: build failed', err);
      res.set('Cache-Control', 'no-store');                // a failure is retried, never held by a browser or the CDN
      if (cached && cached.data && typeof cached.data.counts?.hailNear === 'number') {
        const out = await withWindGusts(cached.data, lat, lon, db);
        return res.status(200).json({ ...out, cached: true, stale: true, fetchedAt: cached.fetchedAt || 0, reportsThrough: cached.fetchedAt || null });
      }
      return res.status(200).json({
        lat, lon, radiusMi: RADIUS_MI, years: YEARS,
        counts: { total: 0, stormDays: 0, hail: 0, wind: 0, tornado: 0 },
        maxHail: null, events: [], source: 'NWS LSR via IEM', empty: true, fetchedAt: now, reportsThrough: null,
      });
    }
  }
);
