/**
 * roof-area-basis.js: is a roof area a person typed the roof's own surface, or
 * the flat footprint seen from above? (2026-12-29)
 *
 * Every estimate prices the roof's surface, slope included: reports, satellite
 * measures and the Draw tool all send that. An area typed off a plan or a map is
 * smaller, 20% at 8/12, so the roof is underpriced. Beside a typed area this
 * offers one tap that adds the pitch's slope once, says what it did and can be
 * undone. Nothing changes without that tap.
 *
 * Used by the estimate builder (estimate-v2-ui.js) and the Job Templates
 * measurements panel (job-templates-ui.js). The slope factor is the Draw tool's
 * own, NBDDrawGeom.pitchFactor (draw-geom.js).
 *
 * `basis` is a plain object the caller keeps beside the area:
 *   areaTyped     the area as last typed by hand
 *   areaFlat      the flat area the slope was added to
 *   areaFlatRise  the pitch it was added at
 * Each counts only while it still explains the area in use. An area from an
 * import, a drawing, a template or a saved estimate explains itself, so it is
 * never offered the slope, and an area that has it is never offered it again.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  const MIN_RISE = 4;     // under 4/12 the slope adds less than 5%
  const CLOSE = 0.03;     // "the same number", give or take 3%

  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const sf = (n) => Math.round(n).toLocaleString('en-US');
  const near = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= b * CLOSE;
  const factor = (rise) => {
    const G = window.NBDDrawGeom;
    return G && typeof G.pitchFactor === 'function' ? G.pitchFactor(rise) : 0;
  };
  const sloped = (flat, rise) => Math.round(num(flat) * factor(rise));
  const isSloped = (b, area) => !!b && num(b.areaFlat) > 0 && num(area) > 0 && sloped(b.areaFlat, b.areaFlatRise) === num(area);
  const isTyped = (b, area) => !!b && num(b.areaTyped) > 0 && num(b.areaTyped) === num(area);

  function clear(basis) {
    ['areaTyped', 'areaFlat', 'areaFlatRise'].forEach((k) => { delete basis[k]; });
  }

  /** The person typed `value`. `was` is the area before it: the same number again changes nothing. */
  function typed(basis, value, was) {
    if (num(value) === num(was) && isSloped(basis, was)) return;
    clear(basis);
    if (num(value)) basis.areaTyped = num(value);
  }

  /** What is on record for this roof: { roof, flat } in square feet, 0 = not known. */
  function onRecord(lead, reportSqft, rise) {
    const l = lead || {}, roof = num(reportSqft) || num(l.measurementSqft);
    const p = /^(\d{1,2})\/12$/.exec(String(l.measurementPitch || ''));
    const f = factor(!num(reportSqft) && p ? p[1] : rise);
    return { roof, flat: num(l.measurementFootprintSqft) || (roof && f ? roof / f : 0) };
  }

  /**
   * What to say under the area box. o = { area, rise, basis, reportSqft, lead }
   *   none  nothing to say
   *   ask   typed by hand on a sloped roof: offer the slope
   *   check the same, and the number is close to the footprint on record
   *   done  the slope was added; `rise` is the pitch it was added at
   *   stale the pitch changed since
   */
  function view(o) {
    const area = num(o.area), rise = num(o.rise), b = o.basis;
    if (!area || !factor(rise)) return { kind: 'none' };
    if (isSloped(b, area)) {
      const at = num(b.areaFlatRise);
      return { kind: at === rise ? 'done' : 'stale', flat: num(b.areaFlat), at, rise, area };
    }
    if (rise < MIN_RISE || !isTyped(b, area) || area === num(o.reportSqft)) return { kind: 'none' };
    const rec = onRecord(o.lead, o.reportSqft, rise);
    if (near(area, rec.roof)) return { kind: 'none' };   // the measured roof itself
    return near(area, rec.flat) ? { kind: 'check', area, rise, flat: rec.flat } : { kind: 'ask', area, rise };
  }

  /** The area with the slope added, or null when there is nothing to add it to. Records what it did. */
  function apply(o) {
    const v = view(o);
    if (v.kind === 'none' || v.kind === 'done') return null;
    const flat = v.kind === 'stale' ? v.flat : v.area;
    o.basis.areaFlat = flat;
    o.basis.areaFlatRise = v.rise;
    return sloped(flat, v.rise);
  }

  /** The flat area back, or null when no slope was added to this one. */
  function undo(o) {
    const b = o.basis;
    if (!isSloped(b, o.area)) return null;
    const flat = num(b.areaFlat);
    clear(b);
    b.areaTyped = flat;
    return flat;
  }

  /** The note's HTML, '' for none. button(act, label): the caller's own button, act = 'slope' | 'undo'. */
  function html(v, button) {
    if (v.kind === 'ask') return 'Is ' + sf(v.area) + ' the flat footprint? ' + button('slope', 'Yes, add the ' + v.rise + '/12 slope');
    if (v.kind === 'check') {
      return 'This is close to the flat footprint on record (' + sf(v.flat) + ' SF). At ' + v.rise + '/12 the roof itself is bigger. ' +
        button('slope', 'Add the ' + v.rise + '/12 slope');
    }
    if (v.kind === 'done') return sf(v.flat) + ' flat at ' + v.at + '/12 is ' + sf(v.area) + ' of roof. ' + button('undo', 'Undo');
    if (v.kind === 'stale') {
      return sf(v.flat) + ' flat at ' + v.at + '/12 is ' + sf(v.area) + ' of roof. The pitch now says ' + v.rise + '/12. ' +
        button('slope', 'Use ' + v.rise + '/12') + button('undo', 'Undo');
    }
    return '';
  }

  window.NBDRoofArea = { MIN_RISE, CLOSE, typed, clear, view, apply, undo, html };
})();
