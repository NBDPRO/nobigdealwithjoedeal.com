// ══════════════════════════════════════════════════════════════
// NBD Pro — warranty-cert.js
// Warranty Certificate PDF Generator
// ══════════════════════════════════════════════════════════════

// ══ WARRANTY CERTIFICATE GENERATOR ═══════════════════════════════════════
// Use var to avoid redeclaration collision with dashboard.html inline script
// Written workmanship (labor) warranty years per cert tier (Jo, 2026-10-06):
// estimate-config.js TIER_LABOR_YEARS. This copy only covers a page that
// never loaded the config (pinned equal by
// tests/warranty-pledge-labor-years-2026-10-06.test.js). The NBD Pledge is a
// promise on top of these written terms, never a "lifetime warranty".
var WC_LABOR_YEARS = WC_LABOR_YEARS || (function () {
  var c = (typeof window !== 'undefined' && window.NBD_ESTIMATE_CONFIG) || null;
  var y = (c && c.TIER_LABOR_YEARS) || { economy: 2, good: 5, better: 10, best: 20, beyond: 20 };
  return { economy: y.economy, standard: y.good, preferred: y.better, elite: y.best, beyond: y.beyond };
})();
function _wcYears(n) { return n === 1 ? 'one (1) year' : n + ' years'; }
// An Economy roof is certified for the years on its own signed contract
// (customer-estimate-rows.js economyLaborYears); every other tier has one term.
// 0 = the signed contract could not be read: _wcAskYears asks before anything prints.
function _wcLaborYears(tier) {
  var fx = _wcCurrentJob.fixed;
  return (tier === 'economy' && fx && fx.economyYears) || WC_LABOR_YEARS[tier];
}
function _wcYearsUnread(tier) {
  var fx = _wcCurrentJob.fixed;
  return tier === 'economy' && !!fx && fx.product === 'roof' && fx.economyYears === 0;
}
// The years as the signed contract writes them, typed by the rep. → 1 | 2 | 0 (nothing usable typed).
async function _wcAskYears() {
  var v = typeof window.nbdPrompt !== 'function' ? '' : await window.nbdPrompt('NBD Pro could not read the workmanship warranty on this Economy roof\u2019s signed contract. Open the contract and enter its years: 1 or 2.', '');
  var n = /^\s*([12])\s*(years?)?\s*$/i.exec(String(v == null ? '' : v));
  if (!n && typeof showToast === 'function') showToast('No certificate made. Enter 1 or 2, as the signed contract says.', 'error');
  return n ? Number(n[1]) : 0;
}
window._wcAskYears = _wcAskYears;
var WC_TIER_DESCS = WC_TIER_DESCS || {
  standard: 'NBD will return and correct any labor-related defect at no charge for ' + _wcYears(WC_LABOR_YEARS.standard) + ' from the installation date (written workmanship warranty). Does not transfer on sale of property.',
  preferred: 'NBD will return and correct any labor-related defect at no charge for ' + _wcYears(WC_LABOR_YEARS.preferred) + ' from the installation date (written workmanship warranty). Transferable to one subsequent owner within 30 days of sale.',
  elite: 'NBD will return and correct any labor-related defect at no charge for ' + _wcYears(WC_LABOR_YEARS.elite) + ' from the installation date (written workmanship warranty). Fully transferable — follows the property through all subsequent owners. Annual courtesy inspection included.',
  // Five tiers (Jo, 2026-10-02). Economy is a 2-YEAR labor warranty plus the
  // shingle manufacturer's standard limited warranty — never a system
  // warranty. Beyond is Elite's workmanship terms on TAMKO HailGuard, the one
  // shingle with a manufacturer hail warranty.
  economy: 'NBD will return and correct any labor-related defect at no charge for ' + _wcYears(WC_LABOR_YEARS.economy) + ' from the installation date (written workmanship warranty). The shingles carry the manufacturer\'s standard limited warranty, provided directly by the manufacturer. No system warranty is included. Does not transfer on sale of property.',
  beyond: 'NBD will return and correct any labor-related defect at no charge for ' + _wcYears(WC_LABOR_YEARS.beyond) + ' from the installation date (written workmanship warranty). Fully transferable — follows the property through all subsequent owners. Annual courtesy inspection included. The TAMKO HailGuard shingles also carry TAMKO\'s HailGuard hail warranty (manufacturer terms apply).'
};

// What the roof on this job is (tenant-rules.js roofOf): its kind, and whether
// Beyond's TAMKO HailGuard is really on it. The certificate of a paid job
// (listed) names HailGuard only when its estimate lists it; a manual
// certificate with no roof named keeps the package's rule.
function _wcRoof() {
  var TR = window.NBDTenantRules;
  var r = (TR && typeof TR.roofOf === 'function') ? TR.roofOf(_wcCurrentJob.lineItems) : {};
  return { other: !r.sh && !!r.other, hail: !!r.hail || (!r.sh && !r.other && !_wcCurrentJob.listed) };
}

// Per-cert-tier wording flags, shared by the server payload and the legacy
// html fallback. Unknown values read as Standard (the select's default), so a
// stray key never prints Elite/Beyond terms.
function _wcTierFlags(tier) {
  return {
    isEconomy:   tier === 'economy',
    isBeyond:    tier === 'beyond',
    // Beyond carries Elite's workmanship terms (transferable + inspection).
    isElite:     tier === 'elite' || tier === 'beyond',
    isPreferred: tier === 'preferred'
  };
}

// The company's own configured workmanship sentence for a cert tier, '' when
// it never wrote one (tenant-rules.js). Never NBD's wording for another company.
function _wcOwnWorkmanship(tier) {
  const TR = window.NBDTenantRules;
  return (TR && typeof TR.ownWarrantyText === 'function') ? (TR.ownWarrantyText(tier) || '') : '';
}

// A siding-replacement job (2026-10-15): its estimate carries warrantyKind
// 'siding' (or a saved siding warrantyPackage). Its Standard / Preferred /
// Elite terms are the roof tiers' labor terms (Elite: annual inspection too),
// so only the "Work Performed" wording changes.
function _wcIsSidingJob(lead) {
  if (!lead || typeof lead !== 'object') return false;
  if (lead.warrantyKind === 'siding') return true;
  return ['standard', 'preferred', 'elite'].indexOf(String(lead.warrantyPackage || '').toLowerCase()) !== -1;
}

// THE ESTIMATE DECIDES (Jo, 2026-10-15: "lock at signing"). When the lead has
// an estimate, the certificate certifies that estimate's warranty: its roof
// tier, its siding package, or its job-type years (gutters 5, guards 2,
// repairs 1 when ticked), read as SIGNED when it changed after signing (the
// same rule as doc-preflight.js and customer.html's certificate). The rep
// cannot pick another tier. Only a job with no estimate keeps the manual pick.
var WC_CERT_TIERS = ['economy', 'standard', 'preferred', 'elite', 'beyond'];
var WC_NO_WARRANTY_MSG = 'This estimate carries no workmanship warranty, so there is no warranty to certify.';
function _wcMs(t) {
  if (!t) return 0;
  if (typeof t.toMillis === 'function') return t.toMillis();
  if (typeof t.seconds === 'number') return t.seconds * 1000;
  var n = Date.parse(t);
  return isFinite(n) ? n : 0;
}
// The lead's estimates, newest first, without duplicates or deleted ones.
function _wcLeadEstimates(leadId) {
  var seen = {};
  return [].concat(window._estimates || [], window._customerEstimates || []).filter(function (e) {
    if (!e || !leadId || e.leadId !== leadId || e.deleted === true || e.deletedAt || seen[e.id]) return false;
    seen[e.id] = true;
    return true;
  }).sort(function (a, b) { return _wcMs(b.updatedAt || b.createdAt) - _wcMs(a.updatedAt || a.createdAt); });
}
// The lead's estimate: its primary, else the newest signed, else the newest.
function _wcEstimateFor(lead) {
  if (!lead || typeof lead !== 'object' || !lead.id) return null;
  var list = _wcLeadEstimates(lead.id);
  var signed = function (e) { return !!(e.signedPrice || e.signedAt || e.status === 'signed'); };
  return list.filter(function (e) { return lead.primaryEstimateId && e.id === lead.primaryEstimateId; })[0]
    || list.filter(signed)[0] || list[0] || null;
}
// → null (no estimate, or one with no tier to read: manual pick)
//   | { none: true } (the estimate carries no workmanship warranty)
//   | { tier, product: 'roof' | 'siding' | 'other', jobText, years, name }
//   tier is a cert tier, or 'workmanship' for a job-type warranty (jobText).
function _wcFromEstimate(lead) {
  var est0 = _wcEstimateFor(lead);
  if (!est0) return null;
  var rows = window.NBDCustomerEstimateRows;
  var est = (rows && typeof rows.hasUnsignedChanges === 'function' && rows.hasUnsignedChanges(est0))
    ? rows.signedView(est0) : est0;
  var w = (rows && typeof rows.estimateWarranty === 'function') ? rows.estimateWarranty(est) : null;
  var cfg = window.NBD_ESTIMATE_CONFIG;
  var toCert = function (t) {
    var k = String(t || '').toLowerCase();
    if (WC_CERT_TIERS.indexOf(k) !== -1) return k;
    // The customer page loads no estimate-config.js: its own names for the same tiers.
    var m = String((cfg && typeof cfg.tierLabel === 'function' ? cfg.tierLabel(k) : ({ good: 'standard', better: 'preferred', best: 'elite' })[k]) || '').toLowerCase();
    return WC_CERT_TIERS.indexOf(m) !== -1 ? m : '';
  };
  var name = String(est.name || est.title || '').trim();
  if (!w || w.kind === 'roof') {
    var t = toCert(w ? w.wordingTier : (est.tier || est.selectedTier || est.tierName));
    if (!t) return null;
    return { tier: t, product: 'roof', jobText: '', years: 0, name: name,
      economyYears: (t === 'economy' && rows && typeof rows.economyLaborYears === 'function') ? rows.economyLaborYears(est) : 0 };
  }
  if (!w.text) return { none: true };
  if (w.kind === 'siding' && rows && typeof rows.warrantyPackageOf === 'function') {
    return { tier: rows.warrantyPackageOf(est), product: 'siding', jobText: '', years: w.years || 0, name: name };
  }
  return { tier: 'workmanship', product: 'other', jobText: w.text, years: w.years || 0, name: name };
}

// The tier the certificate prints: the estimate's when it has one, else the pick.
function _wcTier() {
  var fx = _wcCurrentJob.fixed;
  if (fx && fx.tier) return fx.tier;
  var sel = document.getElementById('wcTier');
  return (sel && sel.value) || 'standard';
}

// Terms for a tier; a job-type warranty ('workmanship') is the estimate's own sentence.
function _wcTierDesc(tier) {
  var fx = _wcCurrentJob.fixed;
  if (tier === 'workmanship') return (fx && fx.jobText) || '';
  var d = WC_TIER_DESCS[tier] || '', roof = _wcRoof();
  if (tier === 'economy') d = d.replace(_wcYears(WC_LABOR_YEARS.economy), _wcYears(_wcLaborYears(tier)));
  if (tier === 'economy' && roof.other) d = d.replace('The shingles carry', 'The installed materials carry');
  if (tier === 'beyond' && !roof.hail) d = d.replace(/ The TAMKO HailGuard shingles also carry .*$/, '');
  return d;
}

// The NBD Pledge line on a certificate (Joe, 2026-12-25), in place of the estimate's
// "spelled out clearly in your estimate". A gutter or repair job has no package.
const WC_PLEDGE = 'NBD Pledge: Written workmanship warranty and the manufacturer material warranty for your package, spelled out clearly on this certificate and in your estimate.';
const WC_PLEDGE_JOB = 'NBD Pledge: Written workmanship warranty for your job, spelled out clearly on this certificate.';

// The two warranty lines (2026-10-06): workmanship (NBD: the NBD Pledge;
// another company: its own sentence or none) and the manufacturer warranty the
// job actually bought. tenant-rules.js builds both; without it, the honest
// floor — never an invented manufacturer term.
function _wcLines(tier, isNbd) {
  const TR = window.NBDTenantRules;
  if (TR && typeof TR.warrantyLines === 'function') {
    const l = TR.warrantyLines({ tier, isNbd, lineItems: _wcCurrentJob.lineItems, extendedWarranty: _wcCurrentJob.extendedWarranty, listed: _wcCurrentJob.listed });
    if (isNbd && tier === 'economy' && l.workmanship) l.workmanship = l.workmanship.replace(/: \d+ years? from the installation date$/, ': ' + (_wcLaborYears(tier) === 1 ? '1 year' : _wcLaborYears(tier) + ' years') + ' from the installation date');
    return Object.assign(l, { pledge: l.pledge ? WC_PLEDGE : null });
  }
  const eco = tier === 'economy';
  const own = isNbd ? '' : _wcOwnWorkmanship(tier);
  const _y = _wcLaborYears(tier) || WC_LABOR_YEARS.standard;
  return {
    pledge: isNbd ? WC_PLEDGE : null,
    workmanship: isNbd ? ('Written workmanship (labor) warranty: ' + _y + (_y === 1 ? ' year' : ' years') + ' from the installation date') : (own || null),
    isPledge: isNbd,
    maker: (tier === 'beyond' && isNbd) ? 'TAMKO' : null,
    manufacturer: 'Manufacturer warranty: ' + (eco ? 'the shingle manufacturer’s standard limited warranty on the shingles; no system warranty' : (tier === 'beyond' && isNbd ? 'TAMKO HailGuard hail warranty on the TAMKO HailGuard shingles (manufacturer terms apply)' : 'per manufacturer — see your estimate'))
  };
}

// The lines for a job-type warranty (gutters, guards, a repair, mixed): the
// estimate's own sentence as the written warranty, the Pledge for NBD, and no
// shingle or package manufacturer claim (none comes with this certificate).
// The job-type years are NBD's; another company prints its own words or none.
function _wcJobLines(isNbd, fx) {
  const base = _wcLines('standard', isNbd);
  const text = String((isNbd ? fx && fx.jobText : _wcOwnWorkmanship('workmanship')) || '').replace(/\.\s*$/, '');
  return {
    pledge: base.pledge ? WC_PLEDGE_JOB : null,
    workmanship: text ? (isNbd ? 'Written workmanship (labor) warranty: ' : '') + text : null,
    isPledge: base.isPledge,
    maker: null,
    manufacturer: 'Manufacturer warranty: per manufacturer — see your estimate'
  };
}

// Step 17: track the lead id that opened the wizard so the generator
// can persist the warranty payload back onto the lead doc. Previously
// the PDF was one-shot — generated, downloaded, gone. Now the same
// data drives a digital warranty card on the homeowner portal.
var _wcCurrentLeadId = null;
// 2026-10-06: what the job actually bought — the estimate's line items (the
// shingle, any extended manufacturer warranty line) and an explicit
// extendedWarranty value — so the manufacturer line names only that.
var _wcCurrentJob = { lineItems: [], extendedWarranty: null };

function openWarrantyCertWizard(lead) {
  const modal = document.getElementById('warrantyCertModal');
  // Step 17: remember the lead so generateWarrantyCertPDF can write
  // back. Tolerates both string ids (passed directly) and full lead
  // objects (the common case).
  _wcCurrentLeadId = lead && typeof lead === 'object' ? (lead.id || null)
                  : (typeof lead === 'string' ? lead : null);
  _wcCurrentJob = {
    lineItems: (lead && typeof lead === 'object' && (lead.estimateLineItems || lead.lineItems)) || [],
    extendedWarranty: (lead && typeof lead === 'object' && lead.extendedWarranty) || null,
    // Siding replacement (2026-10-15): the same Standard / Preferred / Elite
    // labor terms as a roof, so the certificate names siding, not a roof.
    siding: _wcIsSidingJob(lead),
    // The estimate's warranty, when the lead has an estimate (null = manual).
    fixed: (lead && typeof lead === 'object') ? _wcFromEstimate(lead) : null
  };
  if (_wcCurrentJob.fixed && _wcCurrentJob.fixed.none) {
    _wcCurrentJob.fixed = null;
    if (typeof showToast === 'function') showToast(WC_NO_WARRANTY_MSG, 'error');
    return;
  }
  if (_wcCurrentJob.fixed) _wcCurrentJob.siding = _wcCurrentJob.fixed.product === 'siding';
  const _wcSel = document.getElementById('wcTier');
  if (_wcSel) _wcSel.disabled = !!_wcCurrentJob.fixed;
  // Pre-fill from lead if provided
  if (lead) {
    const owner = `${lead.firstName||''} ${lead.lastName||''}`.trim() || '';
    document.getElementById('wcOwner').value = owner;
    document.getElementById('wcAddr').value = lead.address || '';
    // Manufacturer pre-fill: if the lead carries estimate line items, name the
    // shingle on them via the shared resolver. No shingle on the estimate →
    // name none (2026-10-06: it used to default to "GAF Timberline", a guess
    // printed on the homeowner's certificate).
    let _mfgWork = '';
    try {
      const _li = lead.estimateLineItems || lead.lineItems || [];
      const _res = window.NBDDocGen && window.NBDDocGen.resolveDocManufacturer && window.NBDDocGen.resolveDocManufacturer(_li);
      if (_res && _res.manufacturerName && _res.manufacturerName !== _res.manufacturer + ' shingles') _mfgWork = _res.manufacturerName;
    } catch (_) { /* name no shingle */ }
    const _fx = _wcCurrentJob.fixed;
    const _workBase = _wcCurrentJob.siding ? 'Siding replacement'
      : (_fx && _fx.product === 'other') ? (_fx.name || 'Installation')
      : (lead.damageType || 'Roof replacement');
    document.getElementById('wcWork').value = _mfgWork ? `${_workBase} — ${_mfgWork}` : _workBase;
    // GBB audit §7.3, 2026-09-09: this certificate is the roofing job's
    // actual warranty, not a separate rep-picked product — pre-fill the
    // Guarantee Tier from the pricing tier the estimate was actually sold
    // at (good/better/best -> standard/preferred/elite via the shared
    // config), instead of always silently defaulting to Standard. Still
    // rep-overridable below — not every lead carries a resolvable tier.
    if (_fx) {
      // The estimate's tier or package. The select shows it, disabled.
      const _ts = document.getElementById('wcTier');
      if (_ts && WC_CERT_TIERS.indexOf(_fx.tier) !== -1) _ts.value = _fx.tier;
    } else try {
      // A siding job's package (standard/preferred/elite) is already a cert tier key.
      const soldTier = String((_wcCurrentJob.siding && lead.warrantyPackage) || lead.warrantyTier || lead.tier || lead.tierName || '').toLowerCase();
      const cfg = window.NBD_ESTIMATE_CONFIG;
      const mapped = (cfg && typeof cfg.tierLabel === 'function' ? cfg.tierLabel(soldTier) : soldTier).toLowerCase();
      const tierSelect = document.getElementById('wcTier');
      if (tierSelect && mapped && Array.prototype.some.call(tierSelect.options, o => o.value === mapped)) {
        tierSelect.value = mapped;
      }
    } catch (_) { /* leave the select at its default */ }
  }
  // Default date to today — the LOCAL date (the UTC date is tomorrow after 8pm ET)
  document.getElementById('wcDate').value = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  updateCertPreview();
  modal.classList.add('open');
}

function updateCertPreview() {
  const tier = _wcTier();
  const desc = document.getElementById('wcTierDesc');
  if (!desc) return;
  // gauntlet Batch 3 — the tier descriptions name their subject 'NBD'; keep it
  // verbatim for NBD (byte-identical), swap the tenant's seal/legal name in
  // otherwise so the wizard preview matches the de-branded cert it generates.
  const _b = (window._brand && window._brand()) || null;
  const isNbd = !_b || (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
  const raw = _wcTierDesc(tier);
  // Another company never inherits NBD's lifetime terms (2026-10-06): its own
  // configured workmanship sentence, or nothing.
  const _terms = !isNbd ? _wcOwnWorkmanship(tier)
    : _wcYearsUnread(tier) ? 'You\u2019ll be asked for the warranty years on the signed contract, because NBD Pro could not read them.' : raw;
  desc.textContent = _wcCurrentJob.fixed
    ? (_terms ? _terms + ' ' : '') + '(From the estimate. To change it, make a new estimate for the homeowner to sign.)'
    : _terms;
  // The Guarantee Tier <select> is static markup in dashboard.html whose first
  // option read "Standard — NBD …Pledge" for EVERY tenant's rep. The
  // Pledge is NBD's alone (2026-10-06); another company sees the plain name.
  const seal = isNbd ? 'NBD' : (_b.seal || _b.legalName || '');
  // (Found by value: Economy sits above Standard since the five-tier change.)
  const sel = document.getElementById('wcTier');
  const stdOpt = sel && sel.options ? Array.prototype.find.call(sel.options, o => o && o.value === 'standard') : null;
  if (stdOpt) {
    stdOpt.textContent = isNbd ? 'Standard — NBD Pledge · ' + WC_LABOR_YEARS.standard + '-Year Labor' : 'Standard';
  }
  // Same for the modal's eyebrow ("NBD Guarantee" above the title).
  const eyebrow = document.getElementById('wcEyebrow');
  if (eyebrow) eyebrow.textContent = seal ? seal + ' Guarantee' : 'Guarantee';
}

// What one certificate says for its tier: the terms, the lines and the flags.
// One source for the wizard's certificate and the paid-job packet's.
function _wcTerms(tier, fx, isNbd) {
  const isJobType = tier === 'workmanship';
  const _lab = (k) => 'NBD Pledge · ' + _wcLaborYears(k) + '-Year Labor Warranty';
  const lines = isJobType ? _wcJobLines(isNbd, fx) : _wcLines(tier, isNbd);
  const _cfgW = window.NBD_ESTIMATE_CONFIG;
  const _pkg = (k, fb) => (_cfgW && typeof _cfgW.tierLabel === 'function') ? (_cfgW.tierLabel(k) || fb) : fb;

  const tierLabels = isNbd ? {
    economy: 'Economy — ' + _lab('economy'),
    standard: 'Standard — ' + _lab('standard'),
    preferred: 'Preferred — ' + _lab('preferred') + ' (Transferable to One Owner)',
    elite: 'Elite — ' + _lab('elite') + ' (Fully Transferable + Annual Inspection)',
    beyond: 'Beyond — ' + _lab('beyond') + ' (Fully Transferable + Annual Inspection' + (_wcRoof().hail ? ' + TAMKO HailGuard Hail Warranty)' : ')')
  } : {
    economy: _pkg('economy', 'Economy'), standard: _pkg('good', 'Standard'), preferred: _pkg('better', 'Preferred'),
    elite: _pkg('best', 'Elite'), beyond: _pkg('beyond', 'Beyond')
  };
  const _jobYears = isJobType && isNbd ? (Number(fx.years) || 0) : 0;
  const tierLabel = isJobType
    ? ((isNbd ? 'NBD Pledge · ' : '') + (_jobYears ? _jobYears + '-Year Labor Warranty' : 'Workmanship (Labor) Warranty'))
    : (tierLabels[tier] || tierLabels.standard);
  // WC_TIER_DESCS and the job-type sentences are NBD's terms; another company's
  // are its own sentence (Lincoln, 2026-12-26).
  const _rawDesc = _wcTierDesc(tier) || WC_TIER_DESCS.standard;
  const tierDesc = isNbd ? _rawDesc : _wcOwnWorkmanship(tier);

  // NBD's tier perks (transfer, inspection) are NBD's terms — never another company's.
  const _flags = _wcTierFlags(tier);
  // isBeyond only words HailGuard, so it follows the shingle; the 20-year terms are isElite.
  const _roof = _wcRoof();
  const isEconomy = _flags.isEconomy, isBeyond = _flags.isBeyond && _roof.hail;
  const isElite = isNbd && _flags.isElite, isPreferred = isNbd && _flags.isPreferred;
  return { lines, tierLabel, tierDesc, isEconomy, isBeyond, isElite, isPreferred, noShingles: _roof.other,
    laborYears: isNbd ? (isJobType ? _jobYears : (_wcLaborYears(tier) || 0)) : 0 };
}

// The warranty page of the paid-job packet (js/job-packet.js, 2026-12-26): the
// certificate's own words for the estimate the customer paid for. No wizard and
// nothing saved. → { none: true } (no warranty on it, or none to read) | the fields
// functions/job-packet.js warranty() prints, plus work (what to prefill).
function _wcForPacket(lead, est) {
  const fx = lead && est ? _wcFromEstimate(Object.assign({}, lead, { primaryEstimateId: est.id })) : null;
  // The materials the customer signed for, like the package: never a later, unsigned edit.
  const rowsApi = window.NBDCustomerEstimateRows;
  const paidEst = (rowsApi && typeof rowsApi.hasUnsignedChanges === 'function' && rowsApi.hasUnsignedChanges(est)) ? rowsApi.signedView(est) : est;
  if (!fx || fx.none || !fx.tier) return { none: true, noWarranty: !!(fx && fx.none) };
  // A roof estimate that never named its package: the rest of the page reads it as Preferred. A certificate may not guess.
  if (fx.product === 'roof' && !(paidEst.tier || paidEst.selectedTier || paidEst.tierName)) return { none: true };
  const b = (window._brand && window._brand()) || null, TR = window.NBDTenantRules;
  // Who the company is comes from the sign-in when that is known: a company with no name set is not NBD.
  const isNbd = (TR && typeof TR.isPlatformTenant === 'function' && TR.companyKey()) ? TR.isPlatformTenant() === true
    : (!b || (!b.legalName && !b.notPlatform) || b.legalName === 'No Big Deal Home Solutions');
  const was = _wcCurrentJob;
  let t;
  try {
    _wcCurrentJob = { siding: fx.product === 'siding', fixed: fx, listed: true, extendedWarranty: paidEst.extendedWarranty || null,
      lineItems: [].concat(paidEst.rows || [], paidEst.lineItems || []).map((r) => ({ code: String((r && r.code) || ''), name: String((r && (r.name || r.description || r.desc)) || '') })) };
    t = _wcTerms(fx.tier, fx, isNbd);
  } finally { _wcCurrentJob = was; }
  if (!isNbd && fx.tier === 'workmanship' && !t.lines.workmanship) return { none: true, noWarranty: true };
  if (isNbd && fx.tier === 'economy' && fx.economyYears === 0) return { none: true, yearsUnread: true };
  // The customer page loads no estimate-config.js, so tenant-rules.js can't name NBD's years there.
  const years = fx.economyYears || WC_LABOR_YEARS[fx.tier];
  const work = isNbd && years && /see your estimate/.test(t.lines.workmanship || '')
    ? 'Written workmanship (labor) warranty: ' + years + (years === 1 ? ' year' : ' years') + ' from the installation date' : (t.lines.workmanship || '');
  return {
    tier: fx.tier, tierLabel: t.tierLabel, tierTerms: t.tierDesc || '', isEconomy: t.isEconomy, isBeyond: t.isBeyond, isElite: t.isElite, isPreferred: t.isPreferred,
    laborYears: t.laborYears, pledgeLine: t.lines.pledge || '', workmanshipLine: work, manufacturerLine: t.lines.manufacturer || '', manufacturer: t.lines.maker || '',
    notRoof: fx.product !== 'roof' || t.noShingles, productWord: fx.product === 'siding' ? 'siding' : 'materials',
    work: fx.product === 'siding' ? 'Siding replacement' : fx.product === 'roof' ? 'Roof replacement' : fx.name
  };
}

async function generateWarrantyCertPDF() {
  // ── HYDRATION GATE (2026-09-14) ────────────────────────────────────────
  // Same pattern as #1447/#1449: _b/isNbd below is a SYNCHRONOUS read of
  // window._brand(), which company-profile.js:276 seeds with the NBD
  // DEFAULTS at parse time. Rendering before _loadCompanyProfile() resolves
  // stamps the platform's identity — name/phone/email/seal/signature — onto
  // another tenant's warranty certificate. (The cert-number prefix below
  // already awaits hydration via window._tenantIdPrefix() for exactly this
  // reason; _b/isNbd did not.) Gate here, as the first statement, before any
  // company-data read. Never blocks the rep: a hydration failure falls
  // through and renders with whatever brand is available, exactly as before.
  try {
    if (window._companyProfileLoaded !== true && typeof window._loadCompanyProfile === 'function') {
      await window._loadCompanyProfile();
    }
  } catch (_) { /* render with what we have rather than blocking the rep */ }

  const owner = document.getElementById('wcOwner').value.trim() || '___________________';
  const addr  = document.getElementById('wcAddr').value.trim()  || '___________________';
  const date  = document.getElementById('wcDate').value         || '';
  const tier  = _wcTier();
  const _fxJob = _wcCurrentJob.fixed;
  const isJobType = tier === 'workmanship';
  // The product the certificate covers: roof (shingles), siding, or another job.
  const product = _fxJob ? _fxJob.product : (_wcCurrentJob.siding ? 'siding' : 'roof');
  const work  = document.getElementById('wcWork').value.trim()  || (_wcCurrentJob.siding ? 'Siding installation' : (product === 'other' ? 'Installation' : 'Roofing installation'));

  const dateFormatted = date ? new Date(date + 'T12:00:00').toLocaleDateString('en-US', {month:'long', day:'numeric', year:'numeric'}) : '___________________';

  // gauntlet Batch 3 — tenant brand resolution. NBD (or no tenant loaded)
  // keeps every literal below EXACTLY as it shipped → byte-identical output;
  // a stranger tenant substitutes its own identity so the warranty cert never
  // advertises NBD / Joe Deal / Cincinnati / (859) to another company's homeowner.
  const _b = (window._brand && window._brand()) || null;
  const isNbd = !_b || (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
  const _bc = (_b && _b.contact) || {};
  // CRM audit 2026-11-06 (ED-F20): another company's certificate used NBD's
  // orange. Its accent comes from the tenant brand; NBD keeps the exact literals.
  const _accHex = (!isNbd && _b && _b.colors && /^#[0-9a-f]{3,8}$/i.test(String(_b.colors.accent || ''))) ? _b.colors.accent : '#BD5728';
  const _accVar = isNbd ? 'var(--orange,#BD5728)' : _accHex;
  // Certificate-number prefix. ASYNC resolver: _custIdPrefix() answers NBD for
  // EVERY tenant until company-profile hydration completes, and this string is
  // printed on the certificate the homeowner keeps. Never blank — a minted
  // identifier cannot carry an orphan leading dash — so the resolver falls
  // back to the neutral CUS this codebase already uses for an underivable
  // non-NBD brand.
  const _certPrefix = window._tenantIdPrefix ? await window._tenantIdPrefix() : 'CUS';
  const certNum = _certPrefix + '-' + Date.now().toString().slice(-6);

  // Seal subject. The NBD Pledge is NBD's own promise (Jo, 2026-10-06) and is
  // never a "lifetime warranty": NBD's tier labels name the Pledge plus the
  // package's WRITTEN labor years. Another company's certificate never names
  // the Pledge — it prints the company's own configured workmanship warranty,
  // or no workmanship line at all. brandSeal is also the subject the
  // guarantee descriptions name.
  const brandSeal = isNbd ? 'NBD' : (_b.seal || _b.legalName || '');
  if (isNbd && _wcYearsUnread(tier)) {
    const _y = await _wcAskYears();
    if (!_y) return;
    _fxJob.economyYears = _y;
  }
  const { lines, tierLabel, tierDesc, isEconomy, isBeyond, isElite, isPreferred, laborYears, noShingles } = _wcTerms(tier, _fxJob, isNbd);
  // Legacy-fallback wording that differs by tier. Economy: a 2-year labor
  // warranty + the manufacturer's standard limited warranty, no system
  // warranty. Beyond: the HailGuard hail warranty is TAMKO's.
  const certTitle = 'Warranty Certificate';
  // (Escaped where it is printed — escCert is declared further down.)
  // Two separate lines: workmanship (the NBD Pledge / the company's own / none)
  // and the manufacturer warranty this job bought.
  const termFeature = lines.workmanship || '';
  const pledgeFeature = lines.pledge || '';
  const mfgFeature = lines.manufacturer;
  const mfgName = lines.maker ? lines.maker + ' manufacturer' : 'manufacturer';
  const sealWord = isNbd ? 'Pledge' : 'Warranty';

  // D-1: try the new server-side Puppeteer renderer first. It returns
  // a real vector PDF (not a html2canvas screenshot) using the shared
  // print design system. The old html2canvas path below stays as a
  // fallback so reps are never blocked if the callable errors.
  try {
    const ok = await _tryServerRender({
      owner, addr, date, tier, work, dateFormatted, certNum,
      tierLabel, tierLabelLong: tierLabel, tierTerms: tierDesc,
      isElite, isPreferred, isEconomy, isBeyond,
      pledgeLine: lines.pledge || '', laborYears,
      product: product === 'roof' && noShingles ? 'materials' : product,
      workmanshipLine: lines.workmanship || '', manufacturerLine: lines.manufacturer,
      isPledge: !!lines.isPledge, manufacturerName: lines.maker || ''
    });
    if (ok) return; // server render succeeded — bail before the legacy path runs
  } catch (e) {
    console.warn('[warranty-cert] server render failed, falling back to html2canvas:', e && e.message || e);
  }

  // SECURITY: addr/owner/work originate from public lead intake. This html is
  // rendered into a sandboxed NBDDocViewer srcdoc AND, if that fails to load,
  // via a fallback window.open('','_blank') + document.write that is
  // same-origin and unsandboxed — so escape every lead-sourced field to keep
  // the fallback from being a stored-XSS in the rep's session.
  const escCert = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
  <title>${isNbd ? 'NBD' : escCert(_b.legalName)} Warranty Certificate — ${escCert(addr)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800&family=Lato:wght@400;700&display=swap" rel="stylesheet">
  <style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{font-family:'Lato','Segoe UI',Helvetica,Arial,sans-serif;background:#fff;color:#111;padding:40px 48px;max-width:800px;margin:0 auto;}
    .header{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:20px;border-bottom:4px solid ${_accHex};margin-bottom:28px;}
    .brand{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:26px;font-weight:900;text-transform:uppercase;letter-spacing:.03em;}
    .brand span{color:${_accVar};}
    .brand-sub{font-size:9px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:${_accVar};border:1px solid ${_accHex};padding:2px 10px;border-radius:2px;display:inline-block;margin-top:6px;}
    .cert-header{text-align:right;}
    .cert-type{font-size:9px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:#999;margin-bottom:4px;}
    .cert-title{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:30px;font-weight:900;text-transform:uppercase;letter-spacing:.04em;color:#111;}
    .cert-num{font-size:11px;color:#888;margin-top:4px;}
    .tier-badge{display:inline-block;background:${isBeyond?'#5b21b6':isElite?'#111':isPreferred?'#1a3260':isEconomy?'#57534e':'#BD5728'};color:#fff;font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;padding:6px 18px;border-radius:3px;margin-bottom:24px;}
    h2{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.18em;color:#111;margin:22px 0 12px;padding-bottom:5px;border-bottom:2px solid #BD5728;}
    .grid-2{display:grid;grid-template-columns:1fr 1fr;gap:16px 24px;margin-bottom:8px;}
    .field label{font-size:9px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#999;display:block;margin-bottom:3px;}
    .field .val{font-size:15px;font-weight:700;color:#111;border-bottom:1.5px solid #ddd;padding-bottom:4px;min-height:24px;}
    .guarantee-box{background:#f9f9f9;border:1px solid #eee;border-left:4px solid ${_accHex};border-radius:4px;padding:16px 18px;margin:16px 0;}
    .guarantee-box .tier{font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:${_accVar};margin-bottom:6px;}
    .guarantee-box .terms{font-size:12px;color:#444;line-height:1.7;}
    .features{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:12px 0;}
    .feature{display:flex;align-items:center;gap:8px;font-size:12px;color:#333;}
    .feature-dot{width:8px;height:8px;border-radius:50%;background:${_accVar};flex-shrink:0;}
    .sig-section{margin-top:32px;padding-top:20px;border-top:1px solid #eee;}
    .sig-grid{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-bottom:20px;}
    .sig-line{border-bottom:1.5px solid #333;height:32px;margin-bottom:5px;}
    .sig-label{font-size:9px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#888;}
    .footer{margin-top:24px;padding-top:14px;border-top:1px solid #eee;display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#aaa;}
    .seal{width:60px;height:60px;border-radius:50%;border:3px solid ${_accHex};display:flex;align-items:center;justify-content:center;font-family:'Montserrat','Segoe UI',Helvetica,Arial,sans-serif;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.08em;color:${_accVar};text-align:center;line-height:1.3;padding:8px;}
    @page{margin:1.5cm 2cm;size:letter;}
    *{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important;}
  </style></head><body>

  <div class="header">
    <div>
      <div class="brand">${isNbd ? 'No Big <span>Deal</span> Home Solutions' : escCert(_b.legalName)}</div>
      ${isNbd
        ? '<div class="brand-sub">Roofing · Siding · Gutters · Greater Cincinnati</div>'
        : (_b.tagline ? '<div class="brand-sub">' + escCert(_b.tagline) + '</div>' : '')}
      <div style="font-size:11px;color:#666;margin-top:8px;">${isNbd ? '(859) 420-7382 · info@nobigdealwithjoedeal.com' : escCert([_bc.phone, _bc.email].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="cert-header">
      <div class="cert-type">Official Document</div>
      <div class="cert-title">Warranty<br>Certificate</div>
      <div class="cert-num">Certificate No. ${certNum}</div>
    </div>
  </div>

  <div class="tier-badge">🛡️ ${tierLabel}</div>

  <h2>Property &amp; Installation</h2>
  <div class="grid-2">
    <div class="field" style="grid-column:1/-1;"><label>Property Address</label><div class="val">${escCert(addr)}</div></div>
    <div class="field"><label>Homeowner</label><div class="val">${escCert(owner)}</div></div>
    <div class="field"><label>Installation Date</label><div class="val">${dateFormatted}</div></div>
    <div class="field" style="grid-column:1/-1;"><label>Work Performed</label><div class="val">${escCert(work)}</div></div>
  </div>

  ${tierDesc ? `<h2>Guarantee Terms</h2>
  <div class="guarantee-box">
    <div class="tier">${isNbd ? tierLabel : escCert(tierLabel)}</div>
    <div class="terms">${isNbd ? tierDesc : escCert(tierDesc)}</div>
  </div>` : ''}

  <div class="features">
    ${pledgeFeature ? '<div class="feature"><div class="feature-dot"></div>' + escCert(pledgeFeature) + '</div>' : ''}
    ${termFeature ? '<div class="feature"><div class="feature-dot"></div>' + escCert(termFeature) + '</div>' : ''}
    <div class="feature"><div class="feature-dot"></div>${escCert(mfgFeature)}</div>
    ${isPreferred ? '<div class="feature"><div class="feature-dot"></div>Transferable to one subsequent owner within 30 days of sale</div>' : ''}
    ${isElite ? '<div class="feature"><div class="feature-dot"></div>Annual courtesy inspection included</div>' : ''}
    ${isElite ? '<div class="feature"><div class="feature-dot"></div>Fully transferable — follows the property</div>' : ''}
    <div class="feature"><div class="feature-dot"></div>${isNbd ? 'Backed by No Big Deal Home Solutions' : ('Backed by ' + escCert(_b.legalName))}</div>
    <div class="feature"><div class="feature-dot"></div>${isNbd ? 'Recorded on file at NBD Home Solutions' : ('Recorded on file at ' + escCert(_b.legalName))}</div>
  </div>

  <p style="font-size:11px;color:#666;margin-top:16px;line-height:1.7;">${termFeature ? 'This guarantee covers defects in labor and workmanship only. It does not cover damage caused by acts of nature, severe weather events, improper maintenance, or modifications made by parties other than ' + (isNbd ? 'No Big Deal Home Solutions' : escCert(_b.legalName)) + '. ' : ''}${product === 'roof' && !noShingles
    ? 'The ' + escCert(mfgName) + ' shingle warranty' + (isBeyond && lines.maker === 'TAMKO' ? ' (including the HailGuard hail warranty)' : '') + ' is a separate warranty provided directly by ' + ((isEconomy || !lines.maker) ? 'the shingle manufacturer' : escCert(lines.maker))
    : 'Any manufacturer warranty on the ' + (product === 'siding' ? 'siding' : 'materials') + ' is a separate warranty provided directly by the manufacturer'} and is not administered by ${isNbd ? 'No Big Deal Home Solutions' : escCert(_b.legalName)}.</p>

  <h2>Signatures</h2>
  <div class="sig-section">
    <div class="sig-grid">
      <div>
        <div class="sig-line"></div>
        <div class="sig-label">Homeowner Signature &amp; Date</div>
      </div>
      <div>
        <div class="sig-line"></div>
        <div class="sig-label">${isNbd ? 'Joe Deal — No Big Deal Home Solutions' : escCert([((window._user && (window._user.displayName || window._user.email)) || ''), _b.legalName].filter(Boolean).join(' — '))}</div>
      </div>
    </div>
  </div>

  <div class="footer">
    <div>
      <div style="font-weight:700;color:#111;font-size:11px;margin-bottom:2px;">${isNbd ? 'No Big Deal Home Solutions' : escCert(_b.legalName)}</div>
      <div>${isNbd ? 'nobigdealwithjoedeal.com · (859) 420-7382 · Greater Cincinnati, OH' : escCert([_bc.website, _bc.phone, _bc.address].filter(Boolean).join(' · '))}</div>
      <div style="margin-top:2px;">Certificate No. ${certNum} · Keep this document with your permanent home records</div>
    </div>
    <div class="seal">${isNbd ? 'NBD<br>' + sealWord : (brandSeal ? (escCert(brandSeal) + '<br>' + sealWord) : sealWord)}</div>
  </div>

  </body></html>`;

  document.getElementById('warrantyCertModal').classList.remove('open');

  // Route through the Universal Document Viewer — user picks
  // Print or Download PDF from the action bar instead of the
  // old auto-print popup.
  if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
    const customerName = (typeof ownerName !== 'undefined' && ownerName) ? ownerName : '';
    const slug = (customerName || 'warranty').replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);
    const _certFileBase = 'Warranty-' + slug + '-'
      + (typeof certNum !== 'undefined' ? certNum : new Date().getTime()) + '.pdf';
    const _certFileName = window._tenantFileName
      ? await window._tenantFileName(_certFileBase)
      : _certFileBase;
    window.NBDDocViewer.open({
      html: html,
      title: certTitle + (customerName ? ' — ' + customerName : ''),
      // FILENAME only — tenant-resolved, never 'NBD' for a non-platform tenant.
      // `_certPrefix` above still mints the certificate NUMBER; that is a
      // persisted, homeowner-visible identifier and is deliberately NOT changed
      // here (see the note: a blank prefix would mint an orphan "-123456", which
      // docgen-brand.test.js:98 and docgen-render.test.js:181 already forbid).
      filename: _certFileName,
      onSave: async () => {
        if (typeof showToast === 'function') {
          showToast('\u2713 Warranty certificate generated \u2014 Print or Download PDF from the action bar', 'success');
        }
      }
    });
  } else {
    // Fallback: legacy popup
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(html.replace('</body>', '<script>window.print();<\/script></body>'));
      w.document.close();
    }
  }

  // Step 17: persist the warranty payload onto the lead doc so the
  // homeowner portal can render a Digital Warranty Card without
  // re-running the wizard. Fire-and-forget — PDF generation already
  // succeeded; a Firestore write failure shouldn't surface as an error
  // to the rep.
  _persistWarrantyToLead({
    leadId: _wcCurrentLeadId,
    tier,
    tierLabel,
    tierDesc,
    work,
    owner,
    address: addr,
    installDate: date,
    certNumber: certNum,
    pledgeLine: lines.pledge || '',
    workmanshipLine: lines.workmanship || '',
    manufacturerLine: lines.manufacturer,
  }).catch(() => { /* silent — see comment above */ });

  showToast('✓ Warranty certificate generated', 'success');
}

// ─── D-1: server-side render helper ───────────────────────────
// Calls the renderPdf callable, then routes the returned PDF URL
// through the existing NBDDocViewer so reps interact with the
// new doc the same way they always have (Print / Download / Share).
// Returns true on success so the caller can short-circuit the legacy
// html2canvas fallback.
async function _tryServerRender(payload) {
  if (!window._functions || !window._httpsCallable) {
    const mod = await import('/assets/vendor/firebase/10.12.2/firebase-functions.js');
    window._functions = mod.getFunctions();
    window._httpsCallable = mod.httpsCallable;
  }
  // Close the wizard modal first so the doc viewer can take focus.
  const modal = document.getElementById('warrantyCertModal');
  if (modal) modal.classList.remove('open');

  if (typeof showToast === 'function') showToast('Rendering cert…', 'info');

  // gauntlet Batch 3 — the cover page renders preparedBy VERBATIM (the server
  // {{company}} chrome does not override it), so de-brand it here or a stranger
  // tenant's warranty cover would still read "No Big Deal Home Solutions ·
  // (859) 420-7382". NBD keeps the exact literals → byte-identical. Mirrors
  // customer-photo-report-generator.js.
  const _b = (window._brand && window._brand()) || null;
  const isNbd = !_b || (!_b.legalName && !_b.notPlatform) || _b.legalName === 'No Big Deal Home Solutions';
  const _bc = (_b && _b.contact) || {};
  // Certificate-number prefix. ASYNC resolver: _custIdPrefix() answers NBD for
  // EVERY tenant until company-profile hydration completes, and this string is
  // printed on the certificate the homeowner keeps. Never blank — a minted
  // identifier cannot carry an orphan leading dash — so the resolver falls
  // back to the neutral CUS this codebase already uses for an underivable
  // non-NBD brand.
  const _certPrefix = window._tenantIdPrefix ? await window._tenantIdPrefix() : 'CUS';

  const fn = window._httpsCallable(window._functions, 'renderPdf');
  const slug = (payload.owner || 'warranty').replace(/[^A-Za-z0-9]+/g, '-').substring(0, 40);
  // render-pdf.js:387 takes this verbatim, so it is what lands on the
  // homeowner's disk. Tenant-resolved; the certificate NUMBER is untouched.
  const _certBase = 'Warranty-' + slug + '-' + payload.certNum + '.pdf';
  const filename = window._tenantFileName ? await window._tenantFileName(_certBase) : _certBase;

  // D-2.5: shape the customer-specific + brand-consistent cover-page
  // payload. The cover is rendered by a SHARED partial across every
  // doc, so we always send the same {preparedFor, preparedBy,
  // projectMeta} structure — only the eyebrow/tagline change per doc.
  const repName = (window._user && (window._user.displayName || window._user.email))
    || (isNbd ? 'NBD Installer' : (_b.legalName || 'Installer'));
  const lead    = (window._leads || []).find(l =>
    (l.address && l.address.trim() === payload.addr.trim()) ||
    (l.firstName && payload.owner && payload.owner.startsWith((l.firstName + ' ' + (l.lastName||'')).trim()))
  );
  const customerId   = lead && lead.customerId;
  const projectMeta  = [
    { label: 'Installation Date', value: payload.dateFormatted },
    { label: 'Coverage Tier',     value: (payload.tier || '').toUpperCase() },
    { label: 'Certificate No.',   value: payload.certNum },
  ];
  const preparedFor  = {
    name:        payload.owner,
    address:     payload.addr,
    customerId:  customerId || null,
    projectLine: payload.work || null,
  };
  const preparedBy   = {
    name:  repName,
    role:  'Project Owner · ' + (isNbd ? 'No Big Deal Home Solutions' : _b.legalName),
    phone: isNbd ? '(859) 420-7382' : (_bc.phone || ''),
    email: isNbd ? 'info@nobigdealwithjoedeal.com' : (_bc.email || ''),
  };

  const r = await fn({
    template: 'warranty',
    payload: {
      owner:          payload.owner,
      address:        payload.addr,
      dateFormatted:  payload.dateFormatted,
      work:           payload.work,
      tier:           payload.tier,
      tierLabel:      payload.tierLabel,
      tierLabelLong:  payload.tierLabelLong,
      tierTerms:      payload.tierTerms,
      certNumber:     payload.certNum,
      isElite:        payload.isElite,
      isPreferred:    payload.isPreferred,
      // Five tiers (2026-10-02): warranty.hbs swaps the Pledge copy
      // for plain labor wording on Economy, and names TAMKO HailGuard's hail
      // warranty on Beyond (the shingle is HailGuard by rule, so TAMKO).
      isEconomy:      !!payload.isEconomy,
      isBeyond:       !!payload.isBeyond,
      // The two warranty lines (2026-10-06): warranty.hbs prints the
      // workmanship line (the NBD Pledge only when the server says this is
      // NBD) and the manufacturer warranty the job bought. manufacturer names
      // the shingle maker for the disclaimer — '' when the job names none.
      pledgeLine:                  payload.pledgeLine || '',
      laborYears:                  Number(payload.laborYears) || 0,
      workmanshipLine:             payload.workmanshipLine || '',
      manufacturerLine:            payload.manufacturerLine || '',
      isPledge:                    !!payload.isPledge,
      manufacturer:                payload.manufacturerName || '',
      // The product covered (2026-10-15): the disclaimer names shingles only
      // on a roof. Absent (an older caller) reads as a roof.
      notRoof:                     !!payload.product && payload.product !== 'roof',
      productWord:                 payload.product === 'siding' ? 'siding' : 'materials',
      // D-2.5 cover fields
      preparedFor,
      preparedBy,
      projectMeta,
    },
    filename,
  });

  const data = r && r.data;
  if (!data || !data.ok || !data.url) {
    throw new Error('Render returned no URL');
  }

  // Hand the PDF URL to the doc viewer so the rep sees the standard
  // Print / Download / Share toolbar. iframe-embed the signed URL.
  if (window.NBDDocViewer && typeof window.NBDDocViewer.open === 'function') {
    window.NBDDocViewer.open({
      url:      data.url,
      title:    'Warranty Certificate' + (payload.owner ? ' — ' + payload.owner : ''),
      filename: data.filename || filename,
    });
  } else {
    // Last-ditch: open the signed URL directly so the rep can save it.
    window.open(data.url, '_blank', 'noopener');
  }

  if (typeof showToast === 'function') {
    const ms = data.timing && data.timing.totalMs;
    showToast(ms ? `✓ Cert rendered in ${ms}ms` : '✓ Cert rendered', 'success');
  }
  return true;
}

// Step 17: writes lead.warranty so the homeowner-side portal can
// surface a Digital Warranty Card. Uses direct addDoc/updateDoc rather
// than NBDRepos because that helper insists on creating a brand-new
// document, and we want a merge-update onto the existing lead. Falls
// back gracefully when called outside the dashboard's Firebase context.
async function _persistWarrantyToLead({ leadId, tier, tierLabel, tierDesc, work, owner, address, installDate, certNumber, pledgeLine, workmanshipLine, manufacturerLine }) {
  if (!leadId) return;
  if (!window._db || !window.doc || !window.updateDoc || !window.serverTimestamp) return;
  try {
    await window.updateDoc(window.doc(window._db, 'leads', leadId), {
      warranty: {
        tier,
        tierLabel,
        tierDesc,
        work,
        ownerName: owner,
        address,
        installDate: installDate || null,
        certNumber,
        // The warranty lines the certificate printed (2026-10-06): NBD's
        // Pledge (promise), the written labor warranty, the manufacturer's.
        pledgeLine: pledgeLine || '',
        workmanshipLine: workmanshipLine || '',
        manufacturerLine: manufacturerLine || '',
        // We pass the wall-clock millis here (not serverTimestamp)
        // because Firestore rejects nested serverTimestamp sentinels.
        // The outer updatedAt below is the source of truth for "when
        // the warranty record was created/updated".
        createdAtMs: Date.now(),
      },
      // 2026-09-15 (Paperwork Filing) — gates REQUIRED_FIELDS_BY_TYPE's CLOSED
      // checkpoint (crm-stages.js) for insurance/cash/finance job types.
      // Alongside the warranty:{...} write above, not a second updateDoc.
      warrantyCertFiledAt: new Date().toISOString(),
      updatedAt: window.serverTimestamp(),
    });
  } catch (e) {
    console.warn('[warranty-cert] persist failed:', e && e.message || e);
  }
}

window.openWarrantyCertWizard = openWarrantyCertWizard;
window.updateCertPreview = updateCertPreview;
window.generateWarrantyCertPDF = generateWarrantyCertPDF;
window._wcForPacket = _wcForPacket;
// ══ END WARRANTY CERTIFICATE ═══════════════════════════════════════════════

// Window scope exposures
window.generateWarrantyCertPDF = generateWarrantyCertPDF;
window.openWarrantyCert = typeof openWarrantyCert === 'function' ? openWarrantyCert : null;
