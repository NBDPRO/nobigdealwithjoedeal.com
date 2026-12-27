/**
 * storm-history.js — reading the storm-report feed for Ohio, Kentucky and Indiana,
 * and the one five-year copy of it that every address on /roof-check is worked out from.
 *
 * WHY (2026-12-27): the feed cannot search by place, so each new address downloaded the
 * same five years again (about 40 MB) while a homeowner waited about 36 seconds. The
 * answer does not depend on the address until the last step. hailMatchCron reads it once
 * a day (refreshStormHistory) and storm-report.js picks one address out of it.
 *
 *   - Only a complete read is kept: a lost, cut-off or near-empty year never replaces
 *     the copy that is there.
 *   - A copy over two days old is not used; the lookup then reads the feed itself.
 *   - Measured 2026-12-27: 24,556 hail, wind and tornado reports in five years, about
 *     390 KB kept. Firestore holds 1 MB in one document.
 */
'use strict';
const zlib = require('zlib');
const { logger } = require('firebase-functions/v2');
const { FEED_CAP } = require('./integrations/iem-hail');

const YEARS = 5;
const DAY_MS = 86400000;
const STATES = 'OH,KY,IN';
const HISTORY_DOC = 'public_cache/storm_history';
const HISTORY_TTL_MS = 2 * 24 * 60 * 60 * 1000; // no older than the days recentReports lays over it
const HISTORY_RELOAD_MS = 60 * 60 * 1000;     // an instance looks for the newer copy this often
const HISTORY_MIN_ROWS = 100;                 // a year holds thousands across three states; fewer is a bad answer

function normType(t) {
  t = String(t || '').toUpperCase();
  if (t.includes('HAIL')) return 'hail';
  if (t.includes('TORNADO')) return 'tornado';
  if (t.includes('WND') || t.includes('WIND')) return 'wind';
  return null;
}
function iso(d) { return d.toISOString().slice(0, 16) + 'Z'; }
const minuteOf = (d) => String(d || '').slice(0, 16);     // 'YYYY-MM-DDTHH:MM', UTC
// One IEM feature, cut down to what a report needs; null for any other kind.
const slim = (f) => {
  const c = f && f.geometry && f.geometry.coordinates, p = (f && f.properties) || {};
  return c && normType(p.typetext || p.type)
    ? { geometry: { coordinates: [c[0], c[1]] }, properties: { typetext: p.typetext || p.type, magf: p.magf, valid: p.valid || p.utc_valid || '', city: p.city || '' } } : null;
};

async function fetchYear(startISO, endISO, timeoutMs) {
  const url = 'https://mesonet.agron.iastate.edu/geojson/lsr.geojson?sts=' +
    startISO + '&ets=' + endISO + '&states=' + STATES;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs || 20000) });
  if (!res.ok) throw new Error('IEM HTTP ' + res.status);
  const j = await res.json();
  return ((j && j.features) || []).map(slim);              // a full year is 8 MB: keep only what is read
}
/**
 * Every report between two times: { feats, cut }. A full answer is read again as two
 * halves (and so on, down to a day). cut: some reports are known to be missing.
 * Throws when the feed does not answer at all.
 */
async function fetchSpan(start, end, timeoutMs) {
  const all = await fetchYear(iso(start), iso(end), timeoutMs);
  const feats = all.filter(Boolean);
  if (all.length < FEED_CAP) return { feats, cut: false };
  if (end - start <= DAY_MS) return { feats, cut: true };
  const mid = new Date(Math.floor((+start + +end) / 2 / 60000) * 60000), at = minuteOf(iso(mid));
  const early = (f) => minuteOf(f.properties.valid) < at, late = (f) => !early(f);
  const [a, b] = await Promise.all([fetchSpan(start, mid, timeoutMs), fetchSpan(mid, end, timeoutMs)]
    .map((p) => p.catch((e) => { logger.warn('stormReport: part of a full year failed', { err: e && e.message }); return null; })));
  // a half that did not come back keeps what the cut-off answer had of it
  return {
    feats: (b ? b.feats : feats).filter(late).concat((a ? a.feats : feats).filter(early)),
    cut: !a || !b || a.cut || b.cut,
  };
}

/** Five years of reports for all three states, newest year first: { at, feats, failedYears, answered, newestLost, whole }. */
async function readFiveYears() {
  const all = [];
  let whole = true;                                       // every year came back, in full, with a believable number of reports
  let failedYears = 0;                                    // years that did not come back, or not all of it
  let answered = 0;                                       // years the feed answered at all
  let newestLost = false;                                 // the year that holds today is one of them
  let streak = 0;                                         // consecutive failures: two in a row = IEM is down
  const now = new Date();
  for (let y = 0; y < YEARS; y++) {
    // the newest year runs to this minute, not to 00:00 UTC (the evening before, Eastern time)
    const end = y === 0 ? now : new Date(Date.UTC(now.getUTCFullYear() - y, now.getUTCMonth(), now.getUTCDate()));
    const start = new Date(Date.UTC(now.getUTCFullYear() - y - 1, now.getUTCMonth(), now.getUTCDate()));
    let feats;
    try {
      const got = await fetchSpan(start, end);
      feats = got.feats; answered++;
      if (feats.length < HISTORY_MIN_ROWS) whole = false;
      if (got.cut) { failedYears++; if (y === 0) newestLost = true; }
    }
    catch (e) {
      failedYears++; streak++;
      if (y === 0) newestLost = true;
      logger.warn('stormReport: year fetch failed', { y, err: e.message });
      // Two years in a row lost (up to 20 s each) means IEM is down or timing out:
      // stop, and count the years never asked for as lost, so a failed lookup holds
      // a maxInstances:5 slot for ~40 s instead of ~100 s. What was fetched before
      // the streak still comes back as partial.
      if (streak >= 2) { failedYears += YEARS - y - 1; break; }
      continue;
    }
    streak = 0;
    for (const f of feats) {
      // the feed answers both ends: the minute two years meet at belongs to the newer one
      if (y > 0 && minuteOf(f.properties.valid) === minuteOf(iso(end))) continue;
      all.push(f);
    }
  }
  return { at: now.getTime(), feats: all, failedYears, answered, newestLost, whole: whole && !failedYears };
}

// ── five years, shared by every address ──────────────────────────────────────
let _history = null, _historyLookedAt = 0;                      // per instance
const pack = (feats) => zlib.gzipSync(JSON.stringify(feats.map((f) => {
  const p = f.properties, c = f.geometry.coordinates;
  return [normType(p.typetext), p.magf == null ? null : p.magf, p.valid, p.city, c[0], c[1]];
}))).toString('base64');
const unpack = (z) => JSON.parse(zlib.gunzipSync(Buffer.from(z, 'base64')).toString('utf8'))
  .map(([typetext, magf, valid, city, lon, lat]) => ({ geometry: { coordinates: [lon, lat] }, properties: { typetext, magf, valid, city } }));

/** Keep a complete read for every address. An incomplete one never replaces what is there. Never throws. */
async function keepHistory(db, read) {
  if (!read.whole) return false;
  _history = read;
  try {
    const z = pack(read.feats);
    if (z.length > 1000000) throw new Error('too big for one document: ' + z.length);
    await db.doc(HISTORY_DOC).set({ at: read.at, z });
    return true;
  } catch (e) { logger.warn('stormReport: history not kept', { err: e && e.message }); return false; }
}
/** The kept five years, at most HISTORY_TTL_MS old, or null. Never throws. */
async function sharedHistory(db, now) {
  if (!_history || now - _historyLookedAt >= HISTORY_RELOAD_MS) {
    try {
      const s = await db.doc(HISTORY_DOC).get(), d = s.exists ? s.data() : null;
      if (d && d.z && (!_history || d.at > _history.at)) _history = { at: d.at, feats: unpack(d.z), failedYears: 0, answered: YEARS, newestLost: false };
      if (_history) _historyLookedAt = now;
    } catch (e) { logger.warn('stormReport: history read failed', { err: e && e.message }); }
  }
  return _history && now - _history.at < HISTORY_TTL_MS ? _history : null;
}
/** Read all five years again and keep them. Run once a day by hailMatchCron. */
async function refreshStormHistory(db) {
  const read = await readFiveYears();
  return { kept: await keepHistory(db, read), reports: read.feats.length, failedYears: read.failedYears };
}

module.exports = { YEARS, iso, minuteOf, normType, fetchSpan, readFiveYears, keepHistory, sharedHistory, refreshStormHistory };
