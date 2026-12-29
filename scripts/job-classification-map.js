/**
 * scripts/job-classification-map.js — the J-041 migration map (Jo's locked
 * spec 2026-12-20, section 6). Pure: no reads, no writes. Node only, used by
 * scripts/job-classification-dry-run.js and its test, never shipped.
 *
 * Additive: jobType, subType and damageType are never proposed or changed;
 * the original jobType is kept as legacyJobType; trades are only added (old
 * values read through docs/pro/js/job-classification.js normalizeTrades).
 * Anything that can't be mapped with confidence is left blank and listed for
 * Jo's review, never guessed.
 */
'use strict';

const path = require('path');
const JC = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'job-classification.js'));
const { LENDER_KINDS, deriveTrack, normalizeTrades, workTypeLabel } = JC;
function _str(v) { return v == null ? '' : String(v); }


var LOSS_FROM_SUBTYPE = { storm_hail: 'hail', storm_wind: 'wind', storm_combo: 'hail_and_wind', fire: 'fire', water: 'leak_water', other: 'other' };

// damageType → { trades, loss, work, review }. Read only; damageType itself
// is never changed. Checked in order; the first match wins.
var DAMAGE_RULES = [
  [/^roof\s*-\s*hail\s*&\s*wind$/i, { trades: ['roofing'], loss: 'hail_and_wind' }],
  [/^roof\s*-\s*hail$/i, { trades: ['roofing'], loss: 'hail' }],
  [/^roof\s*-\s*wind$/i, { trades: ['roofing'], loss: 'wind' }],
  [/^siding\s*-\s*hail$/i, { trades: ['siding'], loss: 'hail' }],
  [/^siding\s*-\s*wind$/i, { trades: ['siding'], loss: 'wind' }],
  [/^full exterior$/i, { trades: ['roofing', 'siding', 'gutters'] }],
  [/^fire$/i, { trades: ['fire_water_restoration'], loss: 'fire' }],
  [/^water$/i, { loss: 'leak_water' }],
  [/storm damage/i, { review: 'Storm damage: pick hail, wind or another cause' }],
  [/gutter.*(water|garage|leak)/i, { trades: ['gutters'], loss: 'leak_water', work: 'repair' }],
  [/roof\s*-\s*leak|roof leak/i, { trades: ['roofing'], loss: 'leak_water', work: 'repair' }],
  [/gutter\s*(cleaning|clean)/i, { trades: ['gutters'], work: 'maintenance' }],
  [/gutter\s*install/i, { trades: ['gutters'], review: 'Gutter install: repair or replacement depends on the scope' }],
  [/re-?roof|roof\s*(replacement|replace|install)/i, { trades: ['roofing'], work: 'full_replacement' }],
  [/gutter\s*\/\s*fascia/i, { trades: ['gutters', 'fascia_soffit'], work: 'repair' }],
  [/siding\s*repair/i, { trades: ['siding'], work: 'repair' }],
  [/gutter\s*repair/i, { trades: ['gutters'], work: 'repair' }],
  [/roof\s*repair/i, { trades: ['roofing'], work: 'repair' }],
  [/roof\s*inspection|roof\s*check/i, { trades: ['roofing'], work: 'roof_check' }],
  [/^gutters?$/i, { trades: ['gutters'] }]
];

function damageHints(damageType) {
  var d = _str(damageType).trim();
  if (!d) return null;
  for (var i = 0; i < DAMAGE_RULES.length; i++) {
    if (DAMAGE_RULES[i][0].test(d)) return DAMAGE_RULES[i][1];
  }
  return { unknown: true };
}

// A Thumbtack request's own "Category:" line, read the same way.
function categoryHints(notes) {
  var m = /Category:\s*([^·\n]+)/i.exec(_str(notes));
  return m ? damageHints(m[1].trim()) : null;
}

function _present(v) {
  var s = _str(v).trim().toLowerCase();
  return !!s && ['none', 'n/a', 'na', '-', 'no', 'null', 'undefined', 'false', '0', 'no claim'].indexOf(s) === -1;
}
function claimSigns(lead) {
  return _present(lead.insCarrier) || _present(lead.insuranceCarrier) || _present(lead.insuranceCompany)
    || _present(lead.claimNumber) || _present(lead.claimStatus);
}
function loanSigns(lead) {
  return Number(lead.loanAmount) > 0 || _present(lead.financeCompany) || _present(lead.preQualLink) || _present(lead.softPullStatus);
}
function paidSigns(lead) {
  return lead.paidInFull === true || Number(lead.amountPaid) > 0 || Number(lead.collectedCents) > 0 || Number(lead.paidCents) > 0;
}

// Work Type from the job's estimate: replacement or a roof tier → full;
// repair → repair; anything else '' (review).
function workFromEstimate(est) {
  if (!est) return '';
  var k = _str(est.workKind).toLowerCase();
  if (k === 'replacement') return 'full_replacement';
  if (k === 'repair') return 'repair';
  if (_str(est.tier || est.selectedTier || est.tierName).trim()) return 'full_replacement';
  return '';
}

/**
 * proposeClassification(record, ctx) → {
 *   proposed  { fundingType, workType, trades, lossCause, lenderKind, legacyJobType }
 *             only the fields this run would ADD (a field already set on the
 *             record is never proposed again, and nothing is removed)
 *   review    [reasons] a field left blank for Jo to pick
 *   conflicts [reasons] the record already disagrees with itself
 * }
 * ctx: { estimate } the job's estimate (primary, else newest signed, else
 * newest), or nothing.
 */
function proposeClassification(rec, ctx) {
  rec = rec || {};
  var est = ctx && ctx.estimate;
  var review = [], conflicts = [], p = {};
  var rawJt = rec.jobType;
  var jt = _str(rawJt).trim().toLowerCase();
  var known = ['insurance', 'cash', 'finance', 'warranty', 'service', 'repair'];
  if (jt && known.indexOf(jt) === -1) { review.push('Unknown job type "' + _str(rawJt).slice(0, 40) + '"'); jt = ''; }
  var sub = _str(rec.subType);
  var dmg = damageHints(rec.damageType) || categoryHints(rec.notes);
  var dmgWork = dmg && dmg.work ? dmg.work : '';
  var funding = '', work = '';

  if (jt === 'insurance') {
    funding = 'insurance_claim';
    work = workFromEstimate(est);
    if (!work) review.push('Work Type: no estimate says replacement or repair' + (dmgWork ? ' (damage type hints ' + workTypeLabel(dmgWork) + ')' : ''));
  } else if (jt === 'cash') {
    funding = 'retail';
    work = { full_replace: 'full_replacement', partial: 'partial_replacement', repair: 'repair' }[sub] || dmgWork;
    if (!work) review.push('Work Type: nothing on the job says what work it is');
  } else if (jt === 'finance') {
    funding = 'financed';
    work = workFromEstimate(est);
    if (!work) review.push('Work Type: no estimate says replacement or repair' + (dmgWork ? ' (damage type hints ' + workTypeLabel(dmgWork) + ')' : ''));
    if (LENDER_KINDS.indexOf(sub) !== -1) p.lenderKind = sub;
  } else if (jt === 'warranty') {
    if (paidSigns(rec)) { funding = 'retail'; review.push('Funding: a warranty job shows a payment, so Retail is proposed; check it'); }
    else funding = 'warranty_no_charge';
    work = 'warranty_callback';
  } else if (jt === 'service' || jt === 'repair') {
    if (claimSigns(rec)) review.push('Funding: a ' + jt + ' job with claim details on file');
    else funding = 'retail';
    work = jt === 'repair' ? 'repair'
      : ({ repair: 'repair', maintenance: 'maintenance', inspection: 'roof_check' }[sub] || dmgWork);
    if (!work) review.push('Work Type: nothing on the job says what work it is');
  } else {
    if (claimSigns(rec)) funding = 'insurance_claim';
    else if (loanSigns(rec)) funding = 'financed';
    else funding = 'retail'; // Joe, 2026-12-20: no job type and no claim or loan details migrate as Retail
    work = dmgWork;
    if (!work) review.push('Work Type: nothing on the job says what work it is');
  }

  // Loss Cause: the insurance sub-type first, then the damage type.
  var loss = (jt === 'insurance' && LOSS_FROM_SUBTYPE[sub]) || (dmg && dmg.loss) || '';
  if (dmg && dmg.review) review.push(dmg.review);
  if (dmg && dmg.unknown) review.push('Damage type "' + _str(rec.damageType).slice(0, 40) + '" maps to nothing');

  // Trades are only ever added.
  var have = normalizeTrades(rec.trades);
  var add = (dmg && dmg.trades) || [];
  var trades = have.slice();
  add.forEach(function (t) { if (trades.indexOf(t) === -1) trades.push(t); });

  // Only what the record does not already carry. A field set by a person
  // in the new modal stands; if it disagrees, that is a conflict to show.
  function put(key, val) {
    if (!val) return;
    var cur = _str(rec[key]);
    if (!cur) p[key] = val;
    else if (cur !== val) conflicts.push(key + ' is ' + cur + ', the old fields say ' + val);
  }
  put('fundingType', funding);
  put('workType', work);
  put('lossCause', loss);
  if (p.lenderKind && _str(rec.lenderKind)) delete p.lenderKind;
  var rawTrades = Array.isArray(rec.trades) ? rec.trades : [];
  if (trades.length !== rawTrades.length || trades.some(function (t, i) { return t !== rawTrades[i]; })) p.trades = trades;
  if (rec.legacyJobType === undefined) p.legacyJobType = rawJt == null ? null : rawJt;

  // The old Job Type changed by hand after Funding / Work Type were set.
  var f2 = _str(rec.fundingType) || p.fundingType || '', w2 = _str(rec.workType) || p.workType || '';
  if ((rec.fundingType || rec.workType) && jt) {
    var track = deriveTrack(f2, w2, jt);
    var jtTrack = jt === 'repair' ? 'service' : jt;
    if (track !== jtTrack) conflicts.push('jobType is ' + jt + ' but Funding + Work Type give ' + track);
  }
  // These keys are reported, never written to the record.
  return { proposed: p, review: review, conflicts: conflicts };
}

module.exports = { proposeClassification, damageHints, workFromEstimate, DAMAGE_RULES };
