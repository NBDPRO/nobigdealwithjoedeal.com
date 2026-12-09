/**
 * estimate-scope-settings.js — Settings > Company Profile > Estimate scope.
 * Dashboard-only (the customer page never loads it). Pure form <-> profile
 * mapping; the DOM glue is in dashboard-bootstrap.module.js. Loaded after
 * company-profile.js, before the settings tab can save.
 */
(function () {
  'use strict';

  // ── Estimate scope settings (TAMKO summit, 2026-12-09) ───────────
  // Pure form <-> profile mapping for Settings > Company Profile > Estimate scope.
  // Stored at companyProfile.estimateScope; read by estimate-scope-standard.js.
  // Money is CENTS. Decking per sheet is NOT here: it is the existing
  // paymentTerms.deckingPerSheetCents (Settings > Payment Terms). Blank = unset:
  // the estimate then states no sweep number beyond its default, no rate and the
  // standard not-included list. Written only when a box is filled in, or to clear
  // one that is set now, so a company that never touches it stores nothing.
  function _scopeCents(txt) {
    const t = String(txt == null ? '' : txt).replace(/[$,\s]/g, '');
    if (t === '') return { cents: null };
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return { bad: true };
    const parts = t.split('.');
    const c = Number(parts[0]) * 100 + (parts[1] ? Number((parts[1] + '0').slice(0, 2)) : 0);
    return c > 0 ? { cents: c } : { bad: true };
  }
  window._estimateScopeFromForm = function (form, current) {
    const f = form || {};
    const now = (current && typeof current === 'object') ? current : {};
    const nowRates = (now.changeOrderRates && typeof now.changeOrderRates === 'object') ? now.changeOrderRates : {};
    const layer = _scopeCents(f.extraLayer), fascia = _scopeCents(f.fascia);
    const errors = [];
    if (layer.bad) errors.push('Extra layer rate must be a dollar amount above zero, like 42.50');
    if (fascia.bad) errors.push('Fascia rate must be a dollar amount above zero, like 9.75');
    const sweepTxt = String(f.sweepPasses == null ? '' : f.sweepPasses).trim();
    let sweep = null;
    if (sweepTxt !== '') {
      const n = Number(sweepTxt);
      if (Number.isInteger(n) && n >= 1 && n <= 10) sweep = n; else errors.push('Magnetic sweeps must be a whole number from 1 to 10');
    }
    if (errors.length) return { error: errors[0], write: null };
    const lines = String(f.notIncluded == null ? '' : f.notIncluded).split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    const notIncluded = lines.length ? lines.slice(0, 20) : null;
    const hadAny = now.magneticSweepPasses != null || Array.isArray(now.notIncluded) ||
      nowRates.extraLayerPerSquareCents != null || nowRates.fasciaPerLinearFootCents != null;
    if (sweep === null && notIncluded === null && layer.cents === null && fascia.cents === null && !hadAny) return { error: null, write: null };
    return { error: null, write: {
      magneticSweepPasses: sweep,
      changeOrderRates: { extraLayerPerSquareCents: layer.cents, fasciaPerLinearFootCents: fascia.cents },
      notIncluded: notIncluded
    } };
  };
  window._estimateScopeToForm = function (profile) {
    const s = (profile && profile.estimateScope && typeof profile.estimateScope === 'object') ? profile.estimateScope : {};
    const r = (s.changeOrderRates && typeof s.changeOrderRates === 'object') ? s.changeOrderRates : {};
    const money = function (c) { return Number.isInteger(c) && c > 0 ? (c / 100).toFixed(2).replace(/\.00$/, '') : ''; };
    return {
      sweepPasses: Number.isInteger(s.magneticSweepPasses) && s.magneticSweepPasses > 0 ? String(s.magneticSweepPasses) : '',
      extraLayer: money(r.extraLayerPerSquareCents),
      fascia: money(r.fasciaPerLinearFootCents),
      notIncluded: Array.isArray(s.notIncluded) ? s.notIncluded.join('\n') : ''
    };
  };

})();
