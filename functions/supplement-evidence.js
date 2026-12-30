/**
 * functions/supplement-evidence.js: what the supplement packet says about each photo and about a saved storm record
 * (plan item 4.6, 2026-12-29). Pure: job-paper-pdf.js reads the records, supplement-packet.js prints what comes back.
 *
 * Only what a record holds is said, and "not recorded" where it holds nothing. Never a GPS position, a file address, a
 * fingerprint, or a claim about what any of it proves.
 */
'use strict';

const { haversineMi, localDate } = require('./asos-gust-logic');

const TZ = 'America/New_York';
const NO_PLACE = 'Place not recorded', NO_DATE = 'Date not recorded', NOT_RECORDED = 'Not recorded';

const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const flat = (v, max) => str(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
const slug = (v) => str(v).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
function ms(v) {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis() || 0;
  if (typeof v.toDate === 'function') return v.toDate().getTime() || 0;
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  const n = typeof v === 'number' ? v : new Date(v).getTime();
  return Number.isFinite(n) ? n : 0;
}
const day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: TZ, month: 'long', day: 'numeric', year: 'numeric' });
const time = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');

// ── a photo's place ──

// The walk around the house, and the tags that name a place (roof-check-photos.js GROUPS): the order photos print in.
const PLACES = ['Front of House', 'Front Slope', 'Back Slope', 'Left Slope', 'Right Slope', 'Ridge', 'Hip', 'Valley', 'Eave', 'Rake', 'Pipe Boot', 'Vent', 'Chimney', 'Skylight',
  'Wall Flashing', 'Flat Section', 'Gutter', 'Downspout', 'Soffit', 'Fascia', 'Garage', 'Porch', 'Attic', 'Interior'];
const BY_SLUG = Object.assign({ house_front: 'Front of House', interior_ceiling: 'Interior' }, ...PLACES.map((p) => ({ [slug(p)]: p })));
// A place is words. Something that reads as a position or an address of a file is not printed.
const NOT_A_PLACE = /\d{1,3}\.\d{3,}|°|https?:|www\.|gs:|\blat(itude)?\b|\blng\b|\blon(gitude)?\b/i;
const word = (s) => BY_SLUG[slug(s)] || (/_/.test(s) || s === s.toLowerCase() ? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : s);

/** The photo's own saved place: what the person picked, else a place tag they put on it. A guess is never used. '' = none. */
function placeOf(p) {
  const saved = flat(p && p.location, 80);
  if (saved && !NOT_A_PLACE.test(saved)) return saved.split(',').map((x) => word(x.trim())).filter(Boolean).join(', ');
  const tag = (Array.isArray(p && p.tags) ? p.tags : []).find((t) => typeof t === 'string' && BY_SLUG[slug(t)]);
  return tag ? BY_SLUG[slug(tag)] : '';
}
/** "Back Slope, Ridge" prints with the back slope. */
const groupOf = (place) => str(place).split(',')[0].trim();
/** ids in the order the packet prints them: by place, the walk around the house first, no place last. placeFor(id) → text. */
function orderByPlace(ids, placeFor) {
  const other = [], rank = (id) => {
    const g = slug(groupOf(placeFor(id)));
    if (!g) return 1e6;
    const at = PLACES.findIndex((p) => slug(p) === g);
    if (at >= 0) return at;
    if (!other.includes(g)) other.push(g);
    return 1000 + other.indexOf(g);
  };
  return ids.map((id, i) => ({ id, i, r: rank(id) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.id);
}

// ── the photo log ──

/** When it was taken, as the record holds it. A date that is only when the file was uploaded is not one. */
function takenText(p, nowMs) {
  const x = p || {}, raw = (x.exif && x.exif.takenAt) || x.takenAt || (x.capturedAtSource === 'exif' ? x.capturedAt : null);
  const sane = (t) => t >= Date.UTC(2005, 0, 1) && t <= (nowMs || Date.now()) + 36 * 3600000;
  // A camera's own clock with no time zone reads as written.
  const bare = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(:\d{2}(\.\d+)?)?$/.exec(typeof raw === 'string' ? raw.trim() : '');
  const t = bare ? Date.UTC(+bare[1], +bare[2] - 1, +bare[3], +bare[4], +bare[5]) : ms(raw);
  if (sane(t)) return bare ? new Date(t).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }) + ', ' + new Date(t).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ') : day(t) + ', ' + time(t);
  // The phone's clock: when the shutter was pressed for a photo shot in the app, but the upload for a file that was
  // picked (it keeps its file name), so a picked file has no date here (photo-report.js _dateLabel).
  const c = ms(x.capturedAt);
  return !raw && sane(c) && !x.filename && !x.name ? day(c) + ', ' + time(c) + ' (phone clock)' : '';
}
/** Who put it on the job. The record holds no more than that. userName: the name on that login. */
function addedBy(p, userName) {
  const src = str(p && p.source);
  if (src === 'homeowner') return 'The homeowner';
  if (src === 'web_form') return 'The web form';
  const n = flat(userName, 60);
  return n && !/@/.test(n) ? n : '';
}
const logNote = (rows) => 'Each number is the number under the photo. The place is the one saved with the photo.'
  + (rows.some((r) => r.taken !== NO_DATE) ? ' Times are Eastern.' : '')
  + (rows.some((r) => /phone clock/.test(r.taken)) ? ' “Phone clock” is the time on the phone when the photo was added in the app.' : '')
  + (rows.some((r) => /^Kept/.test(r.original)) ? ' “Kept” means the file as it was first uploaded is still stored, with a fingerprint recorded when it arrived.' : '');
/** One row of the log. fact: { place, taken, by, kept, marked } */
function logRow(n, fact) {
  const f = fact || {};
  return { n, place: f.place || NO_PLACE, taken: f.taken || NO_DATE, by: f.by || NOT_RECORDED, original: f.kept ? 'Kept' + (f.marked ? '. This print is a marked-up copy.' : '') : NOT_RECORDED };
}

// ── the storm record ──

// Until this day the lookup could count wind, rain and snow reports as hail (audit/HAIL-MARKS-2026-12-27.md), and the
// record does not say which it was. One made before it is not printed.
const HAIL_LOOKUP_FIXED = Date.UTC(2026, 11, 28, 5);
const MAX_HAIL_IN = 10;
const STORM_NOTE = 'This section repeats the storm record saved on this job. It does not say what caused any damage at this property.';
const SOURCES = {
  swdi: 'NOAA Severe Weather Data Inventory (hail size estimated by radar)',
  noaa: 'National Weather Service Local Storm Reports, read through the Iowa Environmental Mesonet',
};
const n1 = (v, d) => String(+Number(v).toFixed(d));
const inches = (v) => n1(v, 2) + (Number(v) === 1 ? ' inch' : ' inches');
const miles = (v) => n1(v, 1) + (n1(v, 1) === '1' ? ' mile' : ' miles');
const has = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

/**
 * The storm record to print, out of the ones the server saved on this customer (leads/{id}/storm_proofs, written by
 * handlers/storm-proof.js and by nothing else; what a rep attached by hand is not one). dateOfLoss: 'YYYY-MM-DD' or ''.
 * → { storm: { facts, note } | null, say: what the rep should know, '' = nothing }
 */
function stormRecord(records, dateOfLoss) {
  const all = (Array.isArray(records) ? records : []).filter((r) => r && typeof r === 'object');
  if (!all.length) return { storm: null, say: '' };
  const radar = (r) => str(r.provider) === 'swdi';
  const old = (r) => !radar(r) && ms(r.verifiedAt) < HAIL_LOOKUP_FIXED;
  const measured = (r) => { const h = r.strongestHit || {}; return Number(h.sizeInches) > 0 && Number(h.sizeInches) <= MAX_HAIL_IN && ms(h.at) > 0; };
  const good = all.filter((r) => measured(r) && !old(r)).sort((a, b) => ms(b.verifiedAt) - ms(a.verifiedAt));
  if (!good.length) {
    return { storm: null, say: all.some((r) => measured(r) && old(r))
      ? 'The saved storm record is from before December 28, 2026, when the lookup could count other storm reports as hail, so it was left out. Press Storm Proof on the customer card to make a new one.'
      : 'The saved storm record holds no hail report, so it was left out.' };
  }
  const onDay = (r) => localDate(new Date(ms(r.strongestHit.at)));
  const r = good.find((x) => onDay(x) === dateOfLoss) || good[0], h = r.strongestHit, at = ms(h.at), count = Math.round(Number(r.hitCount) || 1);
  const far = [r.lat, r.lng, h.lat, h.lng].every(has) ? haversineMi(Number(r.lat), Number(r.lng), Number(h.lat), Number(h.lng)) : null;
  const by = flat(h.source, 60), w = r.wind || {}, wDay = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str(w.date));
  const facts = [
    ['Source', radar(r) ? SOURCES.swdi : SOURCES.noaa],
    ['Reported by', radar(r) || /^noaa$/i.test(by) ? '' : by],
    ['Date', day(at) + ', ' + time(at)],
    ['What was measured', radar(r) ? 'Hail, estimated by radar at ' + inches(h.sizeInches) : 'Hail, reported at ' + inches(h.sizeInches)],
    ['Where it was measured', far !== null ? 'About ' + miles(Math.max(0.1, far)) + ' from the property' : has(r.radiusMi) ? 'Within ' + miles(r.radiusMi) + ' of the property' : NOT_RECORDED],
    ['In the same record', count > 1 && has(r.radiusMi) && has(r.daysBack) ? count + ' hail reports within ' + miles(r.radiusMi) + ' of the property in the ' + Math.round(Number(r.daysBack)) + ' days before the lookup. This is the largest.' : ''],
    ['Wind', Number(w.gustMph) > 0 && w.stationName && wDay ? Math.round(Number(w.gustMph)) + ' mph gust measured at ' + flat(w.stationName, 80) + (has(w.distanceMi) ? ', ' + miles(w.distanceMi) + ' from the property' : '') + ', on ' + day(Date.UTC(+wDay[1], +wDay[2] - 1, +wDay[3], 17)) : ''],
    ['Address looked up', flat(r.address, 200)],
    ['Looked up on', ms(r.verifiedAt) ? day(ms(r.verifiedAt)) : ''],
  ].filter((x) => x[1]).map((x) => ({ label: x[0], value: x[1] }));
  return { storm: { facts, note: STORM_NOTE }, say: dateOfLoss && onDay(r) !== dateOfLoss ? 'The storm record in the packet is dated ' + day(at) + ', which is not the date of loss on this claim.' : '' };
}

module.exports = { placeOf, groupOf, orderByPlace, takenText, addedBy, logRow, logNote, stormRecord, PLACES, NO_PLACE, STORM_NOTE };
