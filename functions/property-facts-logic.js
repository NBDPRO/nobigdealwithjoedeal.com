/**
 * functions/property-facts-logic.js: the pure rules behind "Property facts" on
 * a customer card (flag propertyFacts, off; 2026-12-29).
 *
 * Only two sources passed the terms check in
 * documentation/projects/PROPERTY-DATA-SOURCES-2026-12-29.md:
 *   - FEMA National Flood Hazard Layer (a U.S. government work): flood zone
 *   - City of Cincinnati building permits (public domain): permits since 2010
 * Year built, size, lot and last sale have no source cleared for use yet, and
 * the card says so. Owner names are never asked for, read or kept (Joe's rule).
 *
 * The city's list does not say what a permit was for: its kinds are Repair,
 * Alteration, Addition and New Building, never "roof". The city also needs no
 * permit for a house roof of up to two layers. So nothing here may call a
 * permit a roof permit, or read "none on file" as "never replaced".
 */
'use strict';

const HOSTS = ['hazards.fema.gov', 'data.cincinnati-oh.gov'];
const FLOOD_LAYER = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query';
const PERMITS = 'https://data.cincinnati-oh.gov/resource/uhjb-xac9.json';
const FLOOD_SOURCE = 'FEMA National Flood Hazard Layer';
const PERMIT_SOURCE = 'City of Cincinnati open data, building permits';
const PERMIT_LIMIT = 1000;

// ── the address ────────────────────────────────────────────────────────────
const DIR = { NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', N: 'N', S: 'S', E: 'E', W: 'W' };
const SUFFIX = {
  AVENUE: 'AV', AVE: 'AV', AV: 'AV', STREET: 'ST', ST: 'ST', ROAD: 'RD', RD: 'RD', DRIVE: 'DR', DR: 'DR', LANE: 'LN', LN: 'LN',
  COURT: 'CT', CT: 'CT', PLACE: 'PL', PL: 'PL', BOULEVARD: 'BLVD', BLVD: 'BLVD', BV: 'BLVD', TERRACE: 'TER', TER: 'TER', TE: 'TER',
  CIRCLE: 'CIR', CIR: 'CIR', CR: 'CIR', PARKWAY: 'PKWY', PKWY: 'PKWY', PKY: 'PKWY', PW: 'PKWY', WAY: 'WY', WY: 'WY', PIKE: 'PIKE', PK: 'PIKE',
  TRAIL: 'TRL', TRL: 'TRL', TR: 'TRL', SQUARE: 'SQ', SQ: 'SQ', ALLEY: 'ALY', ALY: 'ALY', AL: 'ALY', HIGHWAY: 'HWY', HWY: 'HWY',
};

/** '2311 West 8th St., Apt 4' → { number:'2311', dir:'W', core:'8TH', suffix:'ST' }, or null. */
function streetParts(raw) {
  const s = String(raw == null ? '' : raw).toUpperCase().replace(/[.']/g, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 120) return null;
  const m = /^(\d{1,6}) ([A-Z0-9 -]+?)(?: (?:APT|UNIT|STE|SUITE|FL|FLOOR)\b.*| ?#.*)?$/.exec(s);
  if (!m) return null;
  const words = m[2].replace(/-/g, ' ').split(' ').filter(Boolean);
  let dir = '', suffix = '';
  if (words.length > 1 && DIR[words[0]]) dir = DIR[words.shift()];
  if (words.length > 1 && SUFFIX[words[words.length - 1]]) suffix = SUFFIX[words.pop()];
  // Spaces go: the city writes MCMICKEN, people write Mc Micken.
  return { number: m[1], dir, core: words.join(''), suffix };
}

/** The lead's own address → { street: parts|null, cincinnati: bool }. The city is the lead's field or the part after the first comma. */
function leadPlace(lead) {
  const l = lead || {};
  const parts = String(l.address || '').split(',').map((p) => p.trim());
  const city = String(l.city || parts[1] || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const rest = (String(l.state || '') + ' ' + parts.slice(1).join(' ')).toUpperCase();
  return { street: streetParts(parts[0]), cincinnati: /^CINCINNATI\b/.test(city) && !/\b(KY|KENTUCKY|IN|INDIANA)\b/.test(rest) };
}

/**
 * Do the city's rows belong to this address? Number, direction and name must be
 * the same. A missing street type on our side is fine only when every row that
 * otherwise fits has one type (Main St and Main Av are two houses).
 */
function matchPermits(rows, street) {
  const near = (rows || []).map((r) => ({ r, p: streetParts(r && r.originaladdress1) }))
    .filter((x) => x.p && x.p.number === street.number && x.p.dir === street.dir && x.p.core === street.core);
  if (street.suffix) return near.filter((x) => x.p.suffix === street.suffix).map((x) => x.r);
  return new Set(near.map((x) => x.p.suffix)).size > 1 ? null : near.map((x) => x.r);
}

// ── the requests ───────────────────────────────────────────────────────────
function floodUrl(lat, lng) {
  return FLOOD_LAYER + '?' + new URLSearchParams({
    geometry: Number(lng) + ',' + Number(lat), geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF', returnGeometry: 'false', f: 'json',
  });
}
/** Building and repair permits at this house number. The number is digits only (streetParts), so nothing typed reaches the query. */
function permitsUrl(number) {
  if (!/^\d{1,6}$/.test(number)) throw new Error('bad number');
  return PERMITS + '?' + new URLSearchParams({
    $select: 'permitnum,description,issueddate,originaladdress1',
    $where: "starts_with(originaladdress1, '" + number + " ') AND permittype in('CBPCBCP','CBPCREP') AND issueddate IS NOT NULL",
    $order: 'issueddate DESC', $limit: String(PERMIT_LIMIT),
  });
}
/** https and one of the two hosts, or a throw. */
function allowed(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || HOSTS.indexOf(u.host) === -1) throw new Error('host not allowed');
  return u.href;
}

// ── the answers ────────────────────────────────────────────────────────────
/** An NFHL answer → { zone, high, text }. Throws on an error answer (ArcGIS sends those with HTTP 200). */
function readFlood(j) {
  if (!j || !Array.isArray(j.features)) throw new Error('NFHL: unexpected answer');
  const list = j.features.map((f) => (f && f.attributes) || {}).filter((a) => a.FLD_ZONE);
  const a = list.find((x) => x.SFHA_TF === 'T') || list[0];
  const zone = a ? String(a.FLD_ZONE).trim().slice(0, 20) : '';
  const sub = a ? String(a.ZONE_SUBTY || '').toUpperCase() : '';
  if (!a || /^(OPEN WATER|AREA NOT INCLUDED)$/i.test(zone)) return { zone: '', high: false, text: 'No FEMA flood zone mapped at this spot' };
  if (a.SFHA_TF === 'T') return { zone, high: true, text: 'Zone ' + zone + ', high-risk flood area' };
  if (/LEVEE/.test(sub)) return { zone, high: false, text: 'Zone ' + zone + ', reduced risk because of a levee' };
  if (/0\.2 PCT/.test(sub)) return { zone, high: false, text: 'Zone ' + zone + ' (shaded), moderate flood risk' };
  if (zone === 'D') return { zone, high: false, text: 'Zone D, flood risk not studied' };
  return { zone, high: false, text: 'Zone ' + zone + ', outside the high-risk flood area' };
}
const ymd = (v) => { const m = /^\d{4}-\d{2}-\d{2}/.exec(String(v || '')); return m ? m[0] : ''; };
/** City rows → { work: {date, kind, number}|null, built: {date, number}|null, unclear }. Newest first; nothing else is kept. */
function readPermits(rows, street) {
  if (!Array.isArray(rows)) throw new Error('permits: unexpected answer');
  // A full page may have cut this house off: say not checked rather than "none".
  if (rows.length >= PERMIT_LIMIT) throw new Error('permits: too many rows');
  const mine = matchPermits(rows, street);
  if (!mine) return { work: null, built: null, unclear: true };
  const list = mine.map((r) => ({ date: ymd(r.issueddate), kind: String(r.description || ''), number: String(r.permitnum || '').slice(0, 20) }))
    .filter((r) => r.date).sort((x, y) => (x.date < y.date ? 1 : -1));
  const built = list.find((r) => r.kind === 'New Building');
  return { work: list.find((r) => r.kind === 'Repair' || r.kind === 'Alteration' || r.kind === 'Addition') || null, built: built ? { date: built.date, number: built.number } : null, unclear: false };
}

// ── the card ───────────────────────────────────────────────────────────────
function dateText(day) { return new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }); }

/**
 * The rows the card prints: [{ label, value, note?, high?, source?, checked? }].
 * flood / permits: { state: 'ok'|'no_pin'|'outside'|'no_address'|'not_checked', data, at }.
 */
function factRows(flood, permits) {
  const rows = [];
  const from = (source, part) => ({ source, checked: new Date(part.at).toISOString().slice(0, 10) });
  if (flood.state === 'ok') rows.push(Object.assign({ label: 'Flood zone at the map pin', value: flood.data.text, high: flood.data.high }, from(FLOOD_SOURCE, flood)));
  else rows.push({ label: 'Flood zone', value: flood.state === 'no_pin' ? 'No map pin on this customer yet' : 'Not checked, try again later' });

  if (permits.state === 'ok') {
    const p = permits.data, src = from(PERMIT_SOURCE, permits);
    if (p.unclear) rows.push(Object.assign({ label: 'Building permits', value: 'More than one street fits. Add St, Av or Dr to the address' }, src));
    else {
      rows.push(Object.assign({ label: 'Last repair, alteration or addition permit',
        value: p.work ? dateText(p.work.date) + ', ' + p.work.kind.toLowerCase() + ', ' + p.work.number : 'None found since 2010',
        note: p.work ? 'The city does not list what the work was, so this may not be the roof.'
          : 'The city needs no permit for most house roofs, so a newer roof would not show here. Homes outside the city limits are not listed.' }, src));
      if (p.built) rows.push(Object.assign({ label: 'New building permit', value: dateText(p.built.date) + ', ' + p.built.number }, src));
    }
  } else rows.push({ label: 'Building permits', value: { outside: 'Outside coverage (City of Cincinnati only)', no_address: 'Needs a street address with a house number' }[permits.state] || 'Not checked, try again later' });

  rows.push({ label: 'Year built, size, lot and last sale', value: 'Outside coverage for now' });
  return rows;
}

module.exports = { HOSTS, FLOOD_SOURCE, PERMIT_SOURCE, PERMIT_LIMIT, streetParts, leadPlace, matchPermits, floodUrl, permitsUrl, allowed, readFlood, readPermits, factRows };
