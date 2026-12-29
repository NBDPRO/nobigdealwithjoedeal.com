/**
 * job-classification.js — Funding, Work Type, Trades, Loss Cause and
 * Property for a job (J-041, Jo's locked spec 2026-12-20).
 *
 * One Job Type field used to answer two questions: how the job is paid
 * (Insurance, Cash, Finance) and what work is done (Warranty, Service,
 * Repair). It is now four fields plus an optional Property:
 *
 *   fundingType   how it is paid        (required before Contract Signed)
 *   workType      what work is done     (required before an estimate goes)
 *   trades[]      which trades          (at least one before an estimate)
 *   lossCause     the cause, optional   (insurance or storm leads)
 *   propertyClass optional, default residential
 *
 * jobType stays stored: it is the PIPELINE TRACK, derived from Funding +
 * Work Type (deriveTrack), so every stage gate, board and document that
 * reads jobType keeps working. Nothing here deletes or rewrites jobType,
 * subType or damageType; the migration (proposeClassification) is
 * additive and keeps the original jobType as legacyJobType.
 *
 * Pure data + functions, plus the lead modal's fields on dashboard.html.
 * Browser: window.NBDJobClass. Node (tests, scripts): module.exports.
 * Customer-facing wording: "Roof Check", never "Roof Inspection".
 */
(function (root) {
  'use strict';

  var FUNDING = [
    { value: 'insurance_claim',        label: 'Insurance Claim' },
    { value: 'retail',                 label: 'Retail' },
    { value: 'financed',               label: 'Financed' },
    { value: 'insurance_plus_upgrade', label: 'Insurance + Upgrade' },
    { value: 'warranty_no_charge',     label: 'Warranty / No-Charge' }
  ];
  var WORK_TYPES = [
    { value: 'full_replacement',    label: 'Full Replacement' },
    { value: 'partial_replacement', label: 'Partial Replacement' },
    { value: 'repair',              label: 'Repair' },
    { value: 'maintenance',         label: 'Maintenance' },
    { value: 'emergency_tarp',      label: 'Emergency / Tarp' },
    { value: 'roof_check',          label: 'Roof Check' },
    { value: 'warranty_callback',   label: 'Warranty Callback' },
    { value: 'new_construction',    label: 'New Construction' }
  ];
  var TRADES = [
    { value: 'roofing',                label: 'Roofing' },
    { value: 'siding',                 label: 'Siding' },
    { value: 'gutters',                label: 'Gutters' },
    { value: 'fascia_soffit',          label: 'Fascia / Soffit' },
    { value: 'windows_doors',          label: 'Windows / Doors' },
    { value: 'fire_water_restoration', label: 'Fire & Water Restoration' },
    { value: 'other',                  label: 'Other' }
  ];
  // Old trade values: three map to a new one; paint and skylights stay
  // readable as stored but are not offered on new jobs.
  var TRADE_ALIASES = { roof: 'roofing', fascia: 'fascia_soffit', windows: 'windows_doors' };
  var LEGACY_TRADES = { paint: 'Paint', skylights: 'Skylights' };
  var LOSS_CAUSES = [
    { value: 'hail',          label: 'Hail' },
    { value: 'wind',          label: 'Wind' },
    { value: 'hail_and_wind', label: 'Hail & Wind' },
    { value: 'age_wear',      label: 'Age / Wear' },
    { value: 'leak_water',    label: 'Leak / Water' },
    { value: 'tree_impact',   label: 'Tree / Impact' },
    { value: 'fire',          label: 'Fire' },
    { value: 'other',         label: 'Other' }
  ];
  var PROPERTY_CLASSES = [
    { value: 'residential',      label: 'Residential' },
    { value: 'commercial',       label: 'Commercial' },
    { value: 'multi_family_hoa', label: 'Multi-Family / HOA' }
  ];
  var LENDER_KINDS = ['third_party', 'in_house'];

  var INSURANCE_FUNDING = ['insurance_claim', 'insurance_plus_upgrade'];
  var SERVICE_WORK = ['repair', 'maintenance', 'emergency_tarp', 'roof_check'];
  // "Warranty applies" default per Work Type (spec §5). Only a default: a
  // person's own tick or untick always wins (warrantyAppliesManual).
  var WARRANTY_ON = ['full_replacement', 'partial_replacement', 'new_construction'];
  var WARRANTY_OFF = ['repair', 'maintenance', 'emergency_tarp', 'roof_check', 'warranty_callback'];

  function _str(v) { return v == null ? '' : String(v); }
  function _in(list, v) { return list.some(function (o) { return o.value === v; }); }
  function _label(list, v) {
    for (var i = 0; i < list.length; i++) if (list[i].value === v) return list[i].label;
    return _str(v);
  }
  function fundingLabel(v) { return _label(FUNDING, v); }
  function workTypeLabel(v) { return _label(WORK_TYPES, v); }
  function lossCauseLabel(v) { return _label(LOSS_CAUSES, v); }
  function propertyLabel(v) { return _label(PROPERTY_CLASSES, v || 'residential'); }
  function tradeLabel(v) {
    var c = TRADE_ALIASES[v] || v;
    return _in(TRADES, c) ? _label(TRADES, c) : (LEGACY_TRADES[v] || _str(v));
  }

  function isInsuranceFunding(f) { return INSURANCE_FUNDING.indexOf(_str(f)) !== -1; }

  /**
   * The pipeline track (stored as jobType) from Funding + Work Type (§4).
   * Both blank → the current jobType, untouched (blank stays blank).
   */
  function deriveTrack(fundingType, workType, currentJobType) {
    var f = _str(fundingType), w = _str(workType);
    if (!f && !w) return currentJobType == null ? '' : currentJobType;
    if (isInsuranceFunding(f)) return 'insurance';
    if (w === 'warranty_callback' || f === 'warranty_no_charge') return 'warranty';
    if (f === 'financed') return 'finance';
    if (SERVICE_WORK.indexOf(w) !== -1) return 'service';
    return 'cash';
  }

  /** true (default ON), false (default OFF) or null (no Work Type: today's logic). */
  function warrantyDefault(workType) {
    var w = _str(workType);
    if (WARRANTY_ON.indexOf(w) !== -1) return true;
    if (WARRANTY_OFF.indexOf(w) !== -1) return false;
    return null;
  }

  /** Show Loss Cause: insurance funding, or a lead that came from a storm. */
  function showLossCause(lead) {
    lead = lead || {};
    if (isInsuranceFunding(lead.fundingType)) return true;
    if (_str(lead.lossCause)) return true;
    return /storm/i.test(_str(lead.source)) || /storm/i.test(_str(lead.damageType));
  }

  /** Old trade values → new, keeping every legacy value as stored. Never drops one. */
  function normalizeTrades(trades) {
    var out = [];
    (Array.isArray(trades) ? trades : []).forEach(function (t) {
      var v = TRADE_ALIASES[t] || t;
      if (typeof v === 'string' && v && out.indexOf(v) === -1) out.push(v);
    });
    return out;
  }

  var api = {
    FUNDING: FUNDING, WORK_TYPES: WORK_TYPES, TRADES: TRADES, LOSS_CAUSES: LOSS_CAUSES,
    PROPERTY_CLASSES: PROPERTY_CLASSES, LENDER_KINDS: LENDER_KINDS, TRADE_ALIASES: TRADE_ALIASES,
    LEGACY_TRADES: LEGACY_TRADES, INSURANCE_FUNDING: INSURANCE_FUNDING, WARRANTY_ON: WARRANTY_ON,
    WARRANTY_OFF: WARRANTY_OFF,
    fundingLabel: fundingLabel, workTypeLabel: workTypeLabel, lossCauseLabel: lossCauseLabel,
    propertyLabel: propertyLabel, tradeLabel: tradeLabel, isInsuranceFunding: isInsuranceFunding,
    deriveTrack: deriveTrack, warrantyDefault: warrantyDefault, showLossCause: showLossCause,
    normalizeTrades: normalizeTrades
  };

  // ── The lead modal's fields (dashboard.html #lClassRow) ────────────────────
  // Built here, from the lists above, so the page and this file never drift.
  // Funding / Work Type set #lJobType (the track) and fire its change event,
  // so the existing insurance / finance blocks and stage list follow.
  // Picking the old Job Type by hand never rewrites Funding or Work Type.
  function _doc() { return (typeof document !== 'undefined') ? document : null; }
  function _el(id) { var d = _doc(); return d ? d.getElementById(id) : null; }
  function _opts(list, blank) {
    return (blank ? '<option value="">' + blank + '</option>' : '') + list.map(function (o) {
      return '<option value="' + o.value + '">' + o.label + '</option>';
    }).join('');
  }
  function mountLeadFields() {
    var row = _el('lClassRow');
    if (!row || row.getAttribute('data-mounted') === '1') return;
    row.setAttribute('data-mounted', '1');
    var f = function (label, id, html) { return '<div class="mfield"><label for="' + id + '">' + label + '</label><select id="' + id + '">' + html + '</select></div>'; };
    row.innerHTML = f('Funding', 'lFundingType', _opts(FUNDING, 'Pick funding…')) + f('Work Type', 'lWorkType', _opts(WORK_TYPES, 'Pick work type…'));
    var row2 = _el('lClassRow2');
    if (row2) row2.innerHTML = '<div class="mfield" id="lLossCauseField">' + '<label for="lLossCause">Loss Cause</label><select id="lLossCause">' + _opts(LOSS_CAUSES, '— optional —') + '</select></div>'
      + f('Property', 'lPropertyClass', _opts(PROPERTY_CLASSES));
    ['lFundingType', 'lWorkType'].forEach(function (id) { var e = _el(id); if (e) e.addEventListener('change', _syncTrack); });
    var wa = _el('lWarrantyApplies');
    if (wa) wa.addEventListener('change', function () { wa.setAttribute('data-manual', '1'); });
    var src = _el('lSource');
    if (src) src.addEventListener('change', _syncLoss);
  }
  function _syncLoss() {
    var lf = _el('lLossCauseField');
    if (!lf) return;
    var lead = { fundingType: (_el('lFundingType') || {}).value, lossCause: (_el('lLossCause') || {}).value,
      source: (_el('lSource') || {}).value, damageType: (_el('lDamageType') || {}).value };
    lf.style.display = showLossCause(lead) ? '' : 'none';
  }
  function _syncWarrantyDefault() {
    var wa = _el('lWarrantyApplies');
    if (!wa || wa.getAttribute('data-manual') === '1') return;
    // Shown the way the gate reads it (crm-stages effectiveWarrantyApplies):
    // a replacement's default ticks it; otherwise the stored box stands.
    var d = warrantyDefault((_el('lWorkType') || {}).value);
    wa.checked = d === true ? true : wa.getAttribute('data-stored') === '1';
  }
  function _syncTrack() {
    var jt = _el('lJobType');
    var f = (_el('lFundingType') || {}).value || '', w = (_el('lWorkType') || {}).value || '';
    if (jt && (f || w)) {
      var t = deriveTrack(f, w, jt.value);
      if (jt.value !== t) {
        jt.value = t;
        try { jt.dispatchEvent(new Event('change')); } catch (_) { /* old browser */ }
      }
    }
    _syncLoss();
    _syncWarrantyDefault();
  }
  function fillLeadFields(lead) {
    mountLeadFields();
    lead = lead || {};
    var set = function (id, v) { var e = _el(id); if (e) e.value = v || ''; };
    set('lFundingType', lead.fundingType);
    set('lWorkType', lead.workType);
    set('lLossCause', lead.lossCause);
    set('lPropertyClass', lead.propertyClass || 'residential');
    var wa = _el('lWarrantyApplies');
    if (wa) {
      wa.setAttribute('data-stored', lead.warrantyApplies === true ? '1' : '0');
      if (lead.warrantyAppliesManual === true) wa.setAttribute('data-manual', '1');
      else wa.removeAttribute('data-manual');
    }
    _syncLoss();
    _syncWarrantyDefault();
  }
  function resetLeadFields() { fillLeadFields({}); }
  /** The save payload's share. {} when the fields aren't on the page. */
  function readLeadFields() {
    if (!_el('lFundingType')) return {};
    var out = {
      fundingType: _el('lFundingType').value || '',
      workType: (_el('lWorkType') || {}).value || '',
      lossCause: (_el('lLossCause') || {}).value || '',
      propertyClass: (_el('lPropertyClass') || {}).value || 'residential'
    };
    var wa = _el('lWarrantyApplies');
    if (wa && wa.getAttribute('data-manual') === '1') out.warrantyAppliesManual = true;
    return out;
  }

  api.mountLeadFields = mountLeadFields;
  api.fillLeadFields = fillLeadFields;
  api.resetLeadFields = resetLeadFields;
  api.readLeadFields = readLeadFields;

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) {
    root.NBDJobClass = api;
    var d = _doc();
    if (d && d.addEventListener) {
      if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', mountLeadFields);
      else mountLeadFields();
    }
  }
})(typeof window !== 'undefined' ? window : null);
