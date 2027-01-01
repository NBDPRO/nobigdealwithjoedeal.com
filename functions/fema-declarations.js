/**
 * functions/fema-declarations.js: did FEMA declare a disaster for this county
 * around the storm on the record? (flag stormAlertExtras, off; 2026-12-29)
 *
 * attachStormProof asks this for the county of the house and the day of the
 * strongest hail report. Two keyless federal services, both read server-side:
 *   - Census geocoder: the house's point -> its county (only the point is sent)
 *   - OpenFEMA DisasterDeclarationsSummaries v2: that county's major disaster
 *     declarations (declarationType DR), kept a day in public_cache/fema_{fips}
 * Terms: OpenFEMA asks for its "not endorsed by FEMA" line and the date read;
 * Census asks for the same kind of line. NOTICE carries both.
 *
 * It says only that a declaration exists. A declaration is about federal help
 * after a disaster; it says nothing about this roof or what an insurer pays,
 * so the wording never does either. Any failure reads "not checked", never "none".
 */
'use strict';

const DAY_MS = 86400000;
const CACHE_MS = DAY_MS;
const FETCH_MS = 4000;
const NOTICE = 'Source: OpenFEMA DisasterDeclarationsSummaries v2 and the Census Bureau geocoder. This product uses the FEMA OpenFEMA API, but is not endorsed by FEMA. This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.';

const ymd = (v) => { const m = /^\d{4}-\d{2}-\d{2}/.exec(String(v || '')); return m ? m[0] : ''; };
function shiftYmd(day, days) { return new Date(Date.parse(day + 'T12:00:00Z') + days * DAY_MS).toISOString().slice(0, 10); }
function dateText(day) { return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }); }

function countyUrl(lat, lng) {
  const q = new URLSearchParams({ x: String(lng), y: String(lat), benchmark: 'Public_AR_Current', vintage: 'Current_Current', format: 'json' });
  return 'https://geocoding.geo.census.gov/geocoder/geographies/coordinates?' + q;
}
/** { fips: '39061', name } from a geocoder answer, or null. */
function parseCounty(j) {
  const c = j && j.result && j.result.geographies && (j.result.geographies.Counties || [])[0];
  return c && /^\d{2}$/.test(c.STATE) && /^\d{3}$/.test(c.COUNTY) ? { fips: c.STATE + c.COUNTY, name: String(c.NAME || '').slice(0, 60) } : null;
}
function declarationsUrl(fips) {
  if (!/^\d{5}$/.test(fips)) throw new Error('bad county');
  const q = new URLSearchParams({
    $filter: `fipsStateCode eq '${fips.slice(0, 2)}' and (fipsCountyCode eq '${fips.slice(2)}' or fipsCountyCode eq '000') and declarationType eq 'DR'`,
    $select: 'disasterNumber,declarationTitle,declarationDate,incidentType,incidentBeginDate,incidentEndDate',
    $orderby: 'declarationDate desc', $top: '100',
  });
  return 'https://www.fema.gov/api/open/v2/DisasterDeclarationsSummaries?' + q;
}
/** The rows of an OpenFEMA answer, cut down to what is kept. Throws on any other shape. */
function parseDeclarations(j) {
  if (!j || !Array.isArray(j.DisasterDeclarationsSummaries)) throw new Error('OpenFEMA: unexpected answer');
  return j.DisasterDeclarationsSummaries.map((d) => ({
    number: Number(d.disasterNumber) || null, title: String(d.declarationTitle || '').slice(0, 160), type: String(d.incidentType || '').slice(0, 40),
    declared: ymd(d.declarationDate), begin: ymd(d.incidentBeginDate), end: ymd(d.incidentEndDate),
  })).filter((d) => d.title && d.declared && d.begin);
}
/**
 * The newest declaration whose incident covers the storm day (a day either side:
 * a report's day is local, FEMA's is not always). A pandemic is not a storm.
 */
function coveringDeclaration(rows, day) {
  return (rows || []).filter((d) => !/biological/i.test(d.type) && shiftYmd(d.begin, -1) <= day && day <= shiftYmd(d.end || d.begin, 1))
    .sort((a, b) => (a.declared < b.declared ? 1 : -1))[0] || null;
}

async function getJson(url, fetchImpl) {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(FETCH_MS), redirect: 'error' });
  if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
  return res.json();
}

async function declarationsFor(db, fips, now, fetchImpl) {
  const ref = db.doc('public_cache/fema_' + fips);
  const s = await ref.get().catch(() => null);
  const kept = s && s.exists ? s.data() : null;
  if (kept && Array.isArray(kept.rows) && now - kept.at < CACHE_MS) return kept;
  const read = { at: now, rows: parseDeclarations(await getJson(declarationsUrl(fips), fetchImpl)) };
  await ref.set(read).catch(() => {});
  return read;
}

/**
 * { status: 'declared'|'none'|'not_checked', line, title, declared, number, county, readOn, notice }.
 * Never throws. day: 'YYYY-MM-DD', the storm's local day.
 */
async function femaForStorm(lat, lng, day, opts) {
  const o = opts || {};
  const now = o.now || Date.now();
  const notChecked = { status: 'not_checked', line: 'FEMA disaster declarations: not checked', title: null, declared: null, number: null, county: null, readOn: null, notice: NOTICE };
  try {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !ymd(day)) return notChecked;
    const fetchImpl = o.fetchImpl || fetch;
    const county = parseCounty(await getJson(countyUrl(lat, lng), fetchImpl));
    if (!county) return notChecked;
    const read = await declarationsFor(o.db, county.fips, now, fetchImpl);
    const hit = coveringDeclaration(read.rows, day);
    return {
      status: hit ? 'declared' : 'none',
      line: hit ? 'FEMA declared a disaster for this county: ' + hit.title + ', ' + dateText(hit.declared)
        : 'No FEMA disaster declaration found for this county for ' + dateText(day),
      title: hit ? hit.title : null, declared: hit ? hit.declared : null, number: hit ? hit.number : null,
      county: county.name, readOn: new Date(read.at).toISOString().slice(0, 10), notice: NOTICE,
    };
  } catch (e) {
    if (o.logger) o.logger.warn('[fema] not checked', { err: e && e.message });
    return notChecked;
  }
}

module.exports = { femaForStorm, NOTICE, _test: { countyUrl, parseCounty, declarationsUrl, parseDeclarations, coveringDeclaration } };
