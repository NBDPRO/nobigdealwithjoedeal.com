/**
 * measure-format.js: one plain shape for a roof's measurements, whatever they came from.
 *
 * Fetched only while the switch `measureOneFormat` is on (feature_flags; off by
 * default, 2026-12-29), by the estimate builder and Job Templates.
 *
 *   from(kind, raw, meta) → plain   kind: 'provider' | 'import' | 'hand'
 *   toBuilder(plain)      → the names the builder already reads
 *   fromSaved(estimate)   → plain, for an estimate saved with or without a source
 *
 * plain = { v, source, at, roofSqft, pitch, ridgeLf, hipLf, valleyLf, rakeLf,
 *   eaveLf, wallLf, guttersLf, pipes, chimneys, skylights, stories, wastePct,
 *   slopes: [{ sqft, pitch, facing }] }
 * A number the source did not give is left out, never 0. `pitch` is the rise in
 * 12. `facing` is North, East, South or West, or '' when the source gives none.
 * Pure: no page, no network. It never decides a price: toBuilder(from(x)) gives
 * the builder the numbers it reads from x today (the guard checks that).
 *
 * Also here: the short history of who changed a waste percent (addWaste).
 * Guard: tests/measure-format-2026-12-29.test.js.
 */
(function (root) {
  'use strict';
  const NAMES = { instantroofer: 'Instant Roofer', solar: 'Google Solar', pdf: 'a report PDF', drawing: 'a drawing', hand: 'numbers typed by hand', unknown: '' };
  const LENGTHS = ['ridgeLf', 'hipLf', 'valleyLf', 'rakeLf', 'eaveLf'];
  // An import sends these as they are; 0 is a number, a missing one is not.
  const IMPORTED = LENGTHS.concat(['wallLf', 'guttersLf', 'pipes', 'chimneys', 'skylights']);
  const MAX_SLOPES = 40, MAX_LOG = 20;

  const has = (v) => v !== null && v !== undefined && v !== '' && isFinite(Number(v));
  const positive = (v) => (has(v) && Number(v) > 0 ? Number(v) : null);
  /** '8/12', '4:6' or 8 → the rise in 12, or null. The builder's own grammar. */
  function rise(p) {
    const m = p === null || p === undefined ? null : /^(\d+(?:\.\d+)?)\s*(?:[/:]\s*(\d+(?:\.\d+)?))?/.exec(String(p).trim());
    if (!m) return null;
    const run = m[2] ? Number(m[2]) : 12;
    return run > 0 ? (run === 12 ? Number(m[1]) : (Number(m[1]) / run) * 12) : null;
  }
  function millis(t) {
    if (t && typeof t.toMillis === 'function') return t.toMillis();
    if (t && typeof t.seconds === 'number') return t.seconds * 1000;
    return has(t) && Number(t) > 0 ? Number(t) : null;
  }
  /** The side a slope faces, from degrees (0 is north) or a compass letter. '' when not given or the roof is flat. */
  function facing(s) {
    if (!s) return '';
    const flat = has(s.pitchDegrees) ? Number(s.pitchDegrees) < 2.5 : (rise(s.pitch) !== null && rise(s.pitch) < 0.5);
    if (flat) return '';
    if (has(s.azimuthDegrees)) return ['North', 'East', 'South', 'West'][Math.round((((Number(s.azimuthDegrees) % 360) + 360) % 360) / 90) % 4];
    const d = /^(north|east|south|west|[nesw])$/i.exec(String(s.direction || s.facing || '').trim());
    return d ? { n: 'North', e: 'East', s: 'South', w: 'West' }[d[1][0].toLowerCase()] : '';
  }
  function slopesOf(list) {
    return (Array.isArray(list) ? list : []).filter((s) => s && positive(s.sqft)).slice(0, MAX_SLOPES)
      .map((s) => ({ sqft: Math.round(Number(s.sqft)), pitch: rise(s.pitch), facing: facing(s) }));
  }
  const put = (out, key, v) => { if (v !== null && v !== undefined) out[key] = v; };

  function from(kind, raw, meta) {
    const m = raw || {}, x = meta || {};
    const out = { v: 1, source: 'hand', at: millis(x.at) || Date.now() };
    if (kind === 'hand') return out;
    if (kind === 'provider') {
      out.source = x.provider === 'solar' || m.source === 'google-solar' ? 'solar' : (x.provider || 'unknown');
      out.at = millis(x.reusedAtMs) || millis(m.solarCachedAtMs) || millis(x.measuredAt) || millis(x.createdAt) || out.at;
      put(out, 'roofSqft', positive(m.rawSqft));
      // Providers name a length 'ridge' or 'ridgeLf'; none of them send a real 0.
      LENGTHS.forEach((k) => put(out, k, positive(m[k.slice(0, -2)] || m[k])));
      put(out, 'pitch', rise(m.pitch));
      put(out, 'stories', positive(m.stories));
      put(out, 'wastePct', positive(m.wastePct));
      out.slopes = slopesOf(m.segments || m.slopes);
      return out;
    }
    // A report PDF names its own area (reportSqft); a drawing does not.
    out.source = has(m.reportSqft) ? 'pdf' : 'drawing';
    if (has(m.rawSqft)) out.roofSqft = Number(m.rawSqft);
    if (has(m.pitch)) out.pitch = Number(m.pitch);
    IMPORTED.forEach((k) => { if (has(m[k])) out[k] = Number(m[k]); });
    if (positive(m.reportWaste)) out.wastePct = Math.round((Number(m.reportWaste) - 1) * 100);
    out.slopes = slopesOf(m.slopes);
    return out;
  }

  /** The builder's names back. An import keeps its zeros; the provider path fills blanks from what is there. */
  function toBuilder(p) {
    const out = {};
    put(out, 'rawSqft', p.roofSqft);
    if (p.source === 'pdf') put(out, 'reportSqft', p.roofSqft);
    IMPORTED.forEach((k) => put(out, k, p[k]));
    put(out, 'pitch', p.pitch);
    put(out, 'stories', p.stories);
    if (p.source === 'pdf' && p.wastePct) out.reportWaste = Math.round(100 + p.wastePct) / 100;
    return out;
  }

  /** An estimate as saved. One saved before sources were kept says 'unknown', and its numbers are the saved ones. */
  function fromSaved(est) {
    const e = est || {}, s = e.measureSource && e.measureSource.v === 1 ? e.measureSource : null;
    const out = { v: 1, source: s ? s.source : 'unknown', at: s ? s.at : null, slopes: s && Array.isArray(s.slopes) ? s.slopes : [] };
    const n = (key, v) => { if (has(v)) out[key] = Number(v); };
    n('roofSqft', e.raw); put(out, 'pitch', rise(e.pl));
    n('ridgeLf', e.ridge); n('hipLf', e.hip); n('eaveLf', e.eave);
    ['valleyLf', 'rakeLf', 'wallLf', 'guttersLf', 'pipes', 'chimneys', 'skylights', 'stories'].forEach((k) => n(k, e[k]));
    if (positive(e.wf)) out.wastePct = Math.round((Number(e.wf) - 1) * 10000) / 100;
    return out;
  }

  // ── Words for the screen ──
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const feet = (n) => Number(n).toLocaleString('en-US');
  /** "From Google Solar, Dec 3, 2026." `sqftNow`: the area on the screen, to say when it was typed over. */
  function describe(p, sqftNow) {
    if (!p || !NAMES[p.source]) return '';
    const typedOver = p.source !== 'hand' && has(p.roofSqft) && has(sqftNow) && Number(sqftNow) !== Number(p.roofSqft);
    return 'From ' + NAMES[p.source] + (p.at ? ', ' + day(p.at) : '') + '.' + (typedOver ? ' The roof area was changed by hand since.' : '');
  }
  function slopeLines(p) {
    return ((p && p.slopes) || []).slice().sort((a, b) => b.sqft - a.sqft)
      .map((s) => (s.facing ? s.facing + ' slope' : 'Slope') + ': ' + feet(s.sqft) + ' sq ft' + (has(s.pitch) ? ', ' + Math.round(s.pitch * 10) / 10 + '/12' : ''));
  }
  function reusedLine(ms, meters) {
    return 'Using the report from ' + day(ms) + (meters >= 1 ? ', taken ' + Math.round(meters) + ' meter' + (Math.round(meters) === 1 ? '' : 's') + ' from this spot' : '') + '.';
  }

  // ── Who changed a waste percent ──
  /** entry: { which: 'house' | 'garage', from, to, by, at }. Percents; `from` null = the pitch's own. Returns a new list. */
  function addWaste(log, entry) {
    const list = Array.isArray(log) ? log.slice() : [], e = entry || {};
    const pct = (v) => (has(v) ? Math.round(Number(v) * 100) / 100 : null);
    const next = { which: e.which === 'garage' ? 'garage' : 'house', from: pct(e.from), to: pct(e.to), by: String(e.by || '').slice(0, 80), at: millis(e.at) || Date.now() };
    const last = list[list.length - 1];
    // One person settling on a number inside two minutes is one change.
    if (last && last.which === next.which && last.by === next.by && next.at - last.at < 120000) { next.from = last.from; list.pop(); }
    if (next.from !== next.to) list.push(next);
    return list.slice(-MAX_LOG);
  }
  function wasteLine(e) {
    const p = (v) => (v === null || v === undefined ? "the pitch's own" : v + '%');
    return (e.which === 'garage' ? 'Garage' : 'House') + ' waste: ' + p(e.from) + ' to ' + p(e.to) + (e.by ? ', ' + e.by : '') + ', '
      + new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  const api = { from, toBuilder, fromSaved, facing, describe, slopeLines, reusedLine, addWaste, wasteLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NBDMeasureFormat = api;
})(typeof window !== 'undefined' ? window : globalThis);
