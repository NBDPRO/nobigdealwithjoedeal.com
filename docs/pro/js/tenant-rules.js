/**
 * tenant-rules.js — per-company BUSINESS RULES (2026-10-04, tenant-ready).
 *
 * WHY: NBD's own rules were fixed in estimate-config.js and deposit-rule.js —
 * five tiers named Economy/Standard/Preferred/Elite/Beyond, Beyond locked to
 * TAMKO HailGuard, Economy never a 3-tab, a workmanship warranty
 * ladder, a 50%-over-$2,000 deposit, 7% fallback tax and permit costs for
 * seven Ohio/Kentucky counties. Every other company that signed up inherited
 * all of it, and none of it could be changed.
 *
 * Now each company keeps its own copy in companyProfile/{companyId}:
 *   businessRules.tiers.enabled      ['good','better','best', …] (the internal
 *                                    keys never change — only which are offered)
 *   businessRules.tiers.labels       { good: 'Standard', … } customer-facing names
 *   businessRules.tiers.notes        { good: 'Architectural shingle', … } rep-facing card notes
 *   businessRules.tiers.warranty     { good: '<sentence>', … } the warranty sentence
 *   businessRules.tiers.shingleLocks { beyond: { onlyCodes:[…], onlyName }, economy: { no3Tab:true } }
 *   businessRules.tiers.proposalOrder 'standard' | 'topDown' — package order the homeowner sees
 *   businessRules.tiers.proposalTiers ['good','better','best'] — packages a proposal shows (absent = all)
 *   businessRules.deposit            { noDepositUnderCents, depositPct, roundToCents }
 *   pricing.tierRates / pricing.fallbackTaxRate / pricing.permits   (existing
 *                                    company pricing, edited in Settings → Estimates)
 *
 * DEFAULTS — the rule Jo set (2026-10-04): every setting defaults to NBD's
 * current values FOR NBD ONLY. Any other company starts NEUTRAL:
 *   three tiers (good/better/best) with plain names, no warranty promise (a
 *   neutral sentence pointing to the written agreement), no shingle locks, no
 *   deposit until they set one, 0% fallback tax and $0 permit rows until they
 *   enter theirs. Tier RATES keep the published starter rates so an estimate
 *   is never $0 — the setup checklist flags them until the company sets its own.
 *
 * NBD IS BYTE-IDENTICAL: for the platform tenant every accessor below returns
 * null ("no override — use estimate-config / deposit-rule as before") unless
 * NBD itself saved a businessRules value. estimate-config.js's tierLabel /
 * tierWarrantyText / tierWarrantyBlurb / checkTierShingles / tierOrder and
 * deposit-rule.js's config() ask here first and fall through on null.
 *
 * KENTUCKY: nothing here touches the Kentucky insurance holds. Those stay keyed
 * to the PROPERTY's state in ky-insurance-law.js / deposit-rule.js, for every
 * tenant — a company setting can never switch them off.
 *
 * WHO IS NBD: the companyId claim (or uid for a solo owner) equals the NBD
 * owner uid. When the identity is not known yet (pre-auth, unit sandboxes) the
 * company-profile brand decides, the same _isNbdBrand test company-profile.js
 * uses — so a page that never signs in still renders NBD exactly as before.
 */
(function () {
  'use strict';

  var OWNER_UID = (typeof window !== 'undefined' && window.__NBD_OWNER_UID) || '1phDvAVXHSg82wDLegAbQFq14Ci1';
  var NBD_LEGAL = 'No Big Deal Home Solutions';
  var TIER_KEYS = ['economy', 'good', 'better', 'best', 'beyond'];

  // ── Neutral (non-NBD) defaults ─────────────────────────────────────────
  var NEUTRAL = Object.freeze({
    enabled: Object.freeze(['good', 'better', 'best']),
    labels: Object.freeze({ economy: 'Economy', good: 'Good', better: 'Better', best: 'Best', beyond: 'Premium' }),
    notes: Object.freeze({ economy: 'Entry-level system', good: 'Standard system', better: 'Upgraded system', best: 'Premium system', beyond: 'Top-of-line system' }),
    // A warranty is a promise only the contractor can make. Until a company
    // writes its own, documents print this neutral sentence (no "lifetime",
    // no transferability, no inspection — all of those were NBD's terms).
    warrantyText: 'The shingle manufacturer’s standard limited warranty applies to the materials. Workmanship warranty terms are as stated in your written agreement.',
    warrantyBlurb: '',
    deposit: Object.freeze({ CASH_NO_DEPOSIT_UNDER_CENTS: 0, CASH_DEPOSIT_PCT: 0, CASH_DEPOSIT_ROUND_TO_CENTS: 2500 }),
    fallbackTaxRate: 0,
    permitCost: 0
  });

  // NBD's own card notes — byte-identical to estimate-v3-wizard.js TIER_NOTES
  // (tests/tenant-ready-2026-10-04.test.js pins the two together). Shown in
  // the editor for NBD; the V3 cards keep reading their own copy.
  var NBD_NOTES = Object.freeze({
    economy: 'Builder-grade shingle · 2-yr labor warranty',
    good: 'Architectural shingle',
    better: 'Upgraded system · most popular',
    best: 'Premium system',
    beyond: 'TAMKO HailGuard — locked · hail warranty'
  });

  // Economy's note before 2026-12-29: NBD saving it unchanged meant "keep the built-in".
  var LEGACY_ECONOMY_NOTE = 'Builder-grade shingle · 1-yr labor warranty';

  function _w() { return (typeof window !== 'undefined') ? window : {}; }

  function _profile() {
    var w = _w();
    return w._companyProfile || null;
  }

  function _rawRules() {
    var p = _profile();
    var r = p && p.businessRules;
    return (r && typeof r === 'object') ? r : {};
  }

  // The signed-in company key, synchronously: companyId claim → uid. null
  // when nobody is signed in yet.
  function companyKey() {
    var w = _w();
    try {
      var c = w._userClaims || {};
      if (c.companyId) return String(c.companyId);
    } catch (_) { /* ignore */ }
    try {
      var u = (w.auth && w.auth.currentUser) || w._user || null;
      if (u && u.uid) return String(u.uid);
    } catch (_) { /* ignore */ }
    return null;
  }

  function isPlatformTenant() {
    var key = companyKey();
    if (key) return key === OWNER_UID;
    // Identity unknown: fall back to the brand (NBD defaults until a tenant
    // brand is loaded) — exactly how company-profile.js renders pre-auth.
    var p = _profile();
    var b = p && p.brand;
    return !b || (!b.legalName && !b.notPlatform) || b.legalName === NBD_LEGAL;
  }

  function _str(v, max) {
    return (typeof v === 'string') ? v.trim().slice(0, max || 200) : '';
  }

  // ── Tiers ──────────────────────────────────────────────────────────────
  function _cfg() { return _w().NBD_ESTIMATE_CONFIG || null; }

  // Enabled tiers, always in canonical cheapest-first order, never empty.
  function tierOrder() {
    var raw = _rawRules().tiers || {};
    var en = Array.isArray(raw.enabled) ? raw.enabled.filter(function (t) { return TIER_KEYS.indexOf(t) !== -1; }) : null;
    if (en && en.length) return TIER_KEYS.filter(function (t) { return en.indexOf(t) !== -1; });
    if (isPlatformTenant()) {
      var cfg = _cfg();
      return (cfg && Array.isArray(cfg.TIER_ORDER)) ? cfg.TIER_ORDER.slice() : TIER_KEYS.slice();
    }
    return NEUTRAL.enabled.slice();
  }

  // ── Proposal presentation (2026-12-16, Joe) ───────────────────────────
  // What the HOMEOWNER sees, never what is priced: the order the package
  // cards print in, and which of the priced packages print at all.
  //   businessRules.tiers.proposalOrder  'standard' (cheapest first, today's
  //                                      order) | 'topDown' (highest first)
  //   businessRules.tiers.proposalTiers  ['good','better','best'] — the
  //                                      packages a proposal shows; absent or
  //                                      empty = every priced package (today)
  // TIER_ORDER (engine order) and every price stay exactly as they are; this
  // only reorders and filters the keys a customer-facing card list loops over.
  // Server twin: functions/tenant-ops-logic.js proposalTierKeysFor (the test
  // pins the two to the same answers).
  var PROPOSAL_ORDERS = ['standard', 'topDown'];
  function _proposalSettingsOf(tiersRaw) {
    var raw = (tiersRaw && typeof tiersRaw === 'object') ? tiersRaw : {};
    var show = Array.isArray(raw.proposalTiers)
      ? TIER_KEYS.filter(function (t) { return raw.proposalTiers.indexOf(t) !== -1; }) : [];
    return { order: raw.proposalOrder === 'topDown' ? 'topDown' : 'standard', show: show.length ? show : null };
  }
  function proposalSettings() { return _proposalSettingsOf(_rawRules().tiers); }
  /**
   * presentTierKeys(keys, settings, keep) → the keys a proposal shows, in the
   * order it shows them. Pure. keys: the priced tier keys, engine order.
   * settings: { order, show } (proposalSettings()). keep: the quoted /
   * selected package — always shown, so a proposal never hides the package
   * its own payment terms are for. A filter that would leave nothing shows
   * every key (a proposal is never empty). 'standard' keeps the input order
   * exactly (byte-identical to before); 'topDown' is highest tier first.
   */
  function presentTierKeys(keys, settings, keep) {
    var seen = {};
    var list = (Array.isArray(keys) ? keys : []).filter(function (k) {
      if (TIER_KEYS.indexOf(k) === -1 || seen[k]) return false;
      seen[k] = true;
      return true;
    });
    var s = _proposalSettingsOf({ proposalOrder: settings && settings.order, proposalTiers: settings && settings.show });
    var out = s.show ? list.filter(function (k) { return s.show.indexOf(k) !== -1 || k === keep; }) : list.slice();
    if (!out.length) out = list.slice();
    if (s.order === 'topDown') out.sort(function (a, b) { return TIER_KEYS.indexOf(b) - TIER_KEYS.indexOf(a); });
    return out;
  }
  // The signed-in company's own settings applied (opts.keep as above).
  function presentTiers(keys, opts) {
    return presentTierKeys(keys, proposalSettings(), opts && opts.keep);
  }

  // Override-or-null helpers: null means "use estimate-config's own answer".
  // NBD's built-in wording (estimate-config.js, company override skipped).
  function _builtin(method, tier) {
    var cfg = _cfg();
    return (cfg && typeof cfg[method] === 'function') ? cfg[method](tier, true) : null;
  }

  function labelOverride(tier) {
    var raw = (_rawRules().tiers || {}).labels || {};
    var v = _str(raw[tier], 40);
    if (v) return v;
    if (isPlatformTenant()) return null;
    return NEUTRAL.labels[tier] || null;
  }
  function noteFor(tier) {
    var raw = (_rawRules().tiers || {}).notes || {};
    var v = _str(raw[tier], 80);
    if (v && !(isPlatformTenant() && (v === NBD_NOTES[tier] || (tier === 'economy' && v === LEGACY_ECONOMY_NOTE)))) return v;
    if (isPlatformTenant()) return null;
    return NEUTRAL.notes[tier] || '';
  }
  // A saved sentence that is just NBD's own built-in one (NBD pressed Save
  // without changing it) is NOT an override — so NBD's short card blurbs
  // keep coming from estimate-config, unchanged.
  // NBD's built-in sentences BEFORE GAF System Plus joined Standard/Preferred/
  // Elite (2026-10-05). NBD saving one of these meant "keep the built-in", so
  // it must follow the built-in forward — not freeze the old wording (without
  // System Plus) as if it were a company-written override.
  // Economy: its 1-year sentence, before 2 years (Joe, 2026-12-29).
  var LEGACY_BUILTIN_WARRANTY = {
    economy: '1-year written workmanship (labor) warranty; does not transfer on sale of property; the shingle manufacturer\'s standard limited warranty applies; no system warranty.',
    good: 'Lifetime workmanship warranty; does not transfer on sale of property.',
    better: 'Lifetime workmanship warranty; transferable to one subsequent owner within 30 days of sale.',
    best: 'Lifetime workmanship warranty; fully transferable — follows the property through all subsequent owners; annual courtesy inspection included.'
  };
  var LEGACY_BUILTIN_BLURB = {
    economy: '1-year labor warranty · no system warranty',
    good: 'Non-transferable', better: 'Transferable to 1 subsequent owner', best: 'Fully transferable + annual inspection'
  };
  function _ownWarranty(tier) {
    var raw = (_rawRules().tiers || {}).warranty || {};
    var v = _str(raw[tier], 400);
    if (!v) return '';
    if (isPlatformTenant() && (v === _builtin('tierWarrantyText', tier) || v === LEGACY_BUILTIN_WARRANTY[tier])) return '';
    // NBD never prints a "lifetime" warranty term (Jo, 2026-10-06): a saved
    // copy of the old lifetime ladder is stale — the package's written years win.
    if (isPlatformTenant() && /lifetime/i.test(v)) return '';
    return v;
  }
  function warrantyTextOverride(tier) {
    var v = _ownWarranty(tier);
    if (v) return v;
    if (isPlatformTenant()) return null;
    return NEUTRAL.warrantyText;
  }
  function warrantyBlurbOverride(tier) {
    var v = _ownWarranty(tier);
    // A company that adopted NBD's own sentence for this tier gets NBD's
    // short blurb with it, not a truncation.
    if (v && v === _builtin('tierWarrantyText', tier)) return _builtin('tierWarrantyBlurb', tier);
    // …and one that adopted NBD's pre-System-Plus sentence keeps that
    // sentence's own short blurb (it says nothing about System Plus).
    if (v && v === LEGACY_BUILTIN_WARRANTY[tier]) return LEGACY_BUILTIN_BLURB[tier];
    // A company-written sentence is its own blurb (cards print it short).
    if (v) return v.length > 90 ? v.slice(0, 87).replace(/\s+\S*$/, '') + '…' : v;
    if (isPlatformTenant()) return null;
    return NEUTRAL.warrantyBlurb;
  }

  // Shingle lock for a tier, in estimate-config's TIER_SHINGLE_RULES shape
  // ({ onlyCodes, onlyName } / { forbidSubs }), or:
  //   undefined → no override, estimate-config's rule stands (NBD default)
  //   null      → explicitly no rule for this tier
  function shingleRuleOverride(tier) {
    var raw = (_rawRules().tiers || {}).shingleLocks;
    if (raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, tier)) {
      var r = raw[tier];
      if (!r || typeof r !== 'object') return null;
      var codes = Array.isArray(r.onlyCodes) ? r.onlyCodes.map(function (c) { return _str(c, 60); }).filter(Boolean) : [];
      var out = {};
      if (codes.length) { out.onlyCodes = codes; out.onlyName = _str(r.onlyName, 60) || codes.join(', '); }
      if (r.no3Tab === true) out.forbidSubs = ['shingles-3tab'];
      return (out.onlyCodes || out.forbidSubs) ? out : null;
    }
    if (isPlatformTenant()) return undefined;
    return null; // a new company has no shingle locks until it sets one
  }

  // ── Deposit ────────────────────────────────────────────────────────────
  // deposit-rule.js config() shape, or null for "use the configured rule".
  function depositConfig() {
    var raw = _rawRules().deposit;
    if (raw && typeof raw === 'object') {
      var under = Number(raw.noDepositUnderCents);
      var pct = Number(raw.depositPct);
      var round = Number(raw.roundToCents);
      return Object.assign({
        CASH_NO_DEPOSIT_UNDER_CENTS: (isFinite(under) && under >= 0) ? Math.round(under) : 0,
        CASH_DEPOSIT_PCT: (isFinite(pct) && pct >= 0 && pct <= 100) ? Math.round(pct) : 0,
        CASH_DEPOSIT_ROUND_TO_CENTS: (isFinite(round) && round >= 1) ? Math.round(round) : 2500
      // NBD's own agreement schedule for insurance jobs (deposit-rule.js,
      // 2026-12-27). Another company never gets the key: its rule is its own.
      }, isPlatformTenant() ? { INSURANCE_SCHEDULE: 1 } : {});
    }
    if (isPlatformTenant()) return null;
    return Object.assign({}, NEUTRAL.deposit);
  }

  // ── Tax + permits base (before the company's own pricing overlay) ──────
  // null for NBD (estimate-config's 7% / county table stand).
  function neutralFallbackTaxRate() {
    return isPlatformTenant() ? null : NEUTRAL.fallbackTaxRate;
  }
  function neutralPermitCost() {
    return isPlatformTenant() ? null : NEUTRAL.permitCost;
  }

  // Has the company set its own package prices? (setup checklist)
  function ratesSet() {
    var p = _profile();
    var r = p && p.pricing && p.pricing.tierRates;
    if (!r || typeof r !== 'object') return false;
    return Object.keys(r).some(function (k) { var n = Number(r[k]); return r[k] !== '' && r[k] != null && isFinite(n) && n > 0; });
  }

  // Lower-case file-name prefix for the company's own CSV / ZIP exports
  // (2026-10-04): 'nbd' for NBD (unchanged file names), otherwise the
  // company's name as a slug — a contractor's export is named after the
  // contractor, never "nbd-leads-…".
  function filePrefix() {
    if (isPlatformTenant()) return 'nbd';
    var p = _profile();
    var b = (p && p.brand) || {};
    var s = String(b.displayName || b.legalName || p && p.businessName || '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    return s || 'company';
  }

  // ── Warranty lines on certificates, contracts and proposals (Jo, 2026-10-06) ──
  // "I offer a lifetime warranty but that's the NBD Pledge. My system
  // warranties are based on package selected and if extended manufacturer
  // warranty was sold." Final model (Jo, 2026-10-06): the NBD Pledge is a
  // PROMISE on every NBD job — "for as long as you own the home, we'll come
  // back and make it right" — and the WRITTEN labor warranty is separate, by
  // package (estimate-config.js TIER_LABOR_YEARS: Economy 2, Standard 5,
  // Preferred 10, Elite 20). So an NBD warranty block prints THREE lines:
  //   0. pledge — NBD only, every tier: PLEDGE_PROMISE (never "lifetime
  //      warranty").
  //   1. workmanship — NBD: "Written workmanship (labor) warranty: N years
  //      from the installation date". Another company: ITS OWN
  //      configured sentence (businessRules.tiers.warranty), never NBD's
  //      Pledge or years; none configured → no line at all.
  //   2. manufacturer — what THIS job bought: the package's manufacturer
  //      warranty, plus an extended manufacturer warranty only when one was
  //      sold on the job (a WAR line on the estimate, or an explicit
  //      extendedWarranty field). Nothing known → "per manufacturer — see
  //      your estimate", never an invented term.
  // The Pledge text lives in estimate-config.js (PLEDGE_PROMISE); this copy
  // only covers a page that never loaded the config (pinned equal by test).
  var PLEDGE_FALLBACK = 'NBD Pledge: for as long as you own the home, we\'ll come back and make it right.';
  function pledgeLine() { var c = _cfg(); return (c && c.PLEDGE_PROMISE) || PLEDGE_FALLBACK; }
  function laborLine(tier) {
    var c = _cfg();
    var l = (c && typeof c.laborWarrantyLine === 'function') ? c.laborWarrantyLine(tier) : '';
    return l || 'Written workmanship (labor) warranty per your package — see your estimate';
  }
  var MFG_UNKNOWN = 'per manufacturer — see your estimate';
  var CERT_TIER_TO_KEY = { standard: 'good', preferred: 'better', elite: 'best' };
  var TIER_FALLBACK_LABEL = { economy: 'Economy', good: 'Standard', better: 'Preferred', best: 'Elite', beyond: 'Beyond' };

  function _tierKey(tier) {
    var t = String(tier || '').toLowerCase().trim();
    t = CERT_TIER_TO_KEY[t] || t;
    return TIER_KEYS.indexOf(t) !== -1 ? t : '';
  }

  // The company's OWN workmanship sentence for a tier, or '' when it never
  // wrote one. For NBD this is NBD's saved override (normally '').
  function ownWarrantyText(tier) {
    return _ownWarranty(_tierKey(tier) || String(tier || ''));
  }

  function _items(lineItems) {
    return (Array.isArray(lineItems) ? lineItems : []).map(function (li) {
      return { code: String((li && li.code) || '').toUpperCase(), name: String((li && (li.name || li.desc || li.description)) || '') };
    }).filter(function (li) { return li.code || li.name; });
  }

  // What the roof on the job is made of, from the lines that name a covering.
  var SHINGLE_CODE = /^RFG\s*(240|ARM|3T|CAM|GS\b|SL\b|BK\b|PRES|GM\b)/;
  var SHINGLE_NAME = /TIMBERLINE|CAMELOT|SLATELINE|SEQUOIA|HAILGUARD|TITAN XT|STORMFIGHTER|HERITAGE|DURATION|OAKRIDGE|BERKSHIRE|LANDMARK|PRESIDENTIAL|GRAND MANOR|PINNACLE|STORMMASTER|VISTA|HIGHLANDER|CAMBRIDGE|SHINGLE/i;
  var MAKERS = [
    [/TAMKO/, 'TAMKO'], [/\bGAF\b|TIMBERLINE|CAMELOT|SLATELINE|SEQUOIA/, 'GAF'],
    [/\bOC\b|OWENS|DURATION|OAKRIDGE|BERKSHIRE/, 'Owens Corning'], [/\bCT\b|CERTAINTEED|LANDMARK|PRESIDENTIAL|GRAND MANOR/, 'CertainTeed'],
    [/\bATL\b|ATLAS|PINNACLE|STORMMASTER/, 'Atlas'], [/\bMAL\b|MALARKEY|HIGHLANDER/, 'Malarkey'], [/\bIKO\b|CAMBRIDGE/, 'IKO']
  ];
  var OTHER_ROOF_CODE = /^RFG\s*(METAL|CEDAR|TILE|SLATE|TPO|EPDM|PVC|MOD|ROLLED)/;
  var OTHER_ROOF_NAME = /STANDING SEAM|METAL (?:PANEL|ROOF)|SCREW-DOWN|CORRUGATED|CEDAR|(?:TILE|SLATE|ROLLED|RUBBER|PVC) (?:ROOF|MEMBRANE)|\bTPO\b|\bEPDM\b|MODIFIED BITUMEN|MOD-?BIT/i;
  // What the roof is made of (Lincoln, 2026-12-26). A catalog code says what a
  // line is. A line known only by its name counts when it isn't labor, a starter
  // or cap, or a tear-off ("Remove and replace, GAF Timberline HDZ" is both, and
  // counts): "Tear off GAF shingles" on a rubber roof printed GAF System Plus.
  // sh is null when no line names a shingle: a guess would print a warranty
  // nobody bought. other: a covering that is not shingles.
  function roofOf(lineItems) {
    var r = { sh: null }, on = [];
    _items(lineItems).forEach(function (li) {
      var code = li.code, name = li.name;
      // A template's own line (JT …) has no maker's code: its name says what roof it is, tear-off in it or not.
      if (/^JT\b/.test(code) && OTHER_ROOF_NAME.test(name)) { r.other = true; return; }
      if (!SHINGLE_CODE.test(code)) {
        if (/^(LAB|DSP|PRM|CUP|WAR|GTR|EQP|SPC|SVC|RFG\s*(SYN|IWS|STRT|RIDG|HIP))/.test(code) || /STARTER|RIDGE|\bHIP\b/i.test(name) || (/TEAR|REMOV|HAUL/i.test(name) && !/INSTALL|REPLAC/i.test(name))) return;
        if (OTHER_ROOF_CODE.test(code) || (!/^RFG/.test(code) && OTHER_ROOF_NAME.test(name))) { r.other = true; return; }
        if (!SHINGLE_NAME.test(name)) return;
      }
      var key = (code + ' ' + name).toUpperCase().replace(/-/g, ' '), m = MAKERS.find(function (x) { return x[0].test(key); });
      if (/TAMKO.*HAIL/.test(key)) r.hail = true;
      on.push({ maker: m ? m[1] : null, name: name });
    });
    on.forEach(function (s) {
      if (!r.sh || !r.sh.maker) r.sh = s;
      if (s.maker === 'GAF') r.gaf = true;
      if (s.maker && s.maker !== r.sh.maker) r.mixed = true;
    });
    if (r.other) r.mixed = true;
    return r;
  }

  // Can the tier sentence's "GAF System Plus" stand on this job (2026-12-22)?
  // It printed on metal, TPO, mod-bit and cedar roofs and on other makers'
  // shingles. false only when a line names a roof that is not GAF shingles;
  // lines that name no roof at all (one "Roofing system" line) stay as before.
  function gafSystemPlusFits(lineItems) {
    var r = roofOf(lineItems);
    return !!r.gaf || !(r.other || (r.sh && r.sh.maker));
  }
  // NBD's tier sentence / short line without its System Plus part. Another
  // company's own words are never touched.
  function withoutSystemPlus(text) {
    if (!isPlatformTenant()) return text;
    return String(text == null ? '' : text).replace(/;\s*GAF System Plus[^;.]*/g, '').replace(/\s*\+\s*GAF System Plus/g, '');
  }

  // Extended manufacturer warranties SOLD on this job: the estimate's WAR
  // lines (not the registration / labor-paperwork lines), plus any explicit
  // extendedWarranty value the job carries.
  function _extended(items, extra) {
    var out = [];
    items.forEach(function (li) {
      if (/^WAR\b/.test(li.code) && !/^WAR\s*(MFG|LAB)\b/.test(li.code) && li.name) out.push(li.name.trim());
    });
    [].concat(extra || []).forEach(function (x) { if (typeof x === 'string' && x.trim()) out.push(x.trim().slice(0, 160)); });
    return out.filter(function (x, i) { return out.indexOf(x) === i; });
  }

  // The manufacturer line's terms (no "Manufacturer warranty:" prefix).
  // opts: { tier, lineItems, extendedWarranty, isNbd, label, listed }
  // listed: a certificate for a finished job, which names HailGuard only when
  // the estimate lists it (elsewhere NBD's Beyond is HailGuard by rule).
  function manufacturerWarranty(opts) {
    opts = opts || {};
    var nbd = (typeof opts.isNbd === 'boolean') ? opts.isNbd : isPlatformTenant();
    var tier = _tierKey(opts.tier);
    var items = _items(opts.lineItems);
    var roof = roofOf(opts.lineItems), sh = roof.sh;
    var maker = sh && sh.maker;
    var codes = items.map(function (i) { return i.code; }).join();
    var cfg = _cfg();
    var label = opts.label || (tier && cfg && typeof cfg.tierLabel === 'function' ? cfg.tierLabel(tier) : TIER_FALLBACK_LABEL[tier]) || '';
    var base = '';
    if (tier === 'economy') {
      base = (!sh && roof.other) ? 'the manufacturer’s standard limited warranty on the installed materials; no system warranty'
        : (maker || 'The shingle manufacturer') + '’s standard limited warranty on the shingles; no system warranty';
    } else if (roof.hail || (tier === 'beyond' && nbd && !opts.listed && !sh && !roof.other)) {
      // NBD's Beyond package is TAMKO HailGuard by rule (estimate-config).
      base = 'TAMKO HailGuard hail warranty on the TAMKO HailGuard shingles (manufacturer terms apply)';
    } else if (tier && tier !== 'beyond' && nbd && (maker === 'GAF' || (maker === 'TAMKO' && /240-TAMKO-[TS]/.test(codes) && new Set(codes.match(/(SYN|IWS|STRT|RIDG)-TAMKO/g)).size > 2))) {
      // GAF System Plus is included on Standard and up (Jo, 2026-10-05).
      // TAMKO Shield (Joe, 2026-12-22): on Titan XT and StormFighter FLEX, with
      // parts from three of TAMKO's four accessory groups.
      base = (maker === 'GAF' ? 'GAF System Plus Limited' : 'TAMKO Shield Enhanced Limited System') + ' Warranty, included with the ' + label + ' package (subject to registration with ' + maker + '; ' + maker + '’s terms apply)';
    } else if (maker) {
      base = maker + '’s standard limited warranty on the ' + (sh.name || 'shingles') + ' (manufacturer terms apply)';
    }
    var ext = _extended(items, opts.extendedWarranty).filter(function (x) {
      // System Plus sold as its own line follows the package's rule: GAF shingles, never Economy or Beyond, and named once.
      if (/SYSTEM PLUS/i.test(x) && (maker !== 'GAF' || / System /.test(base) || /economy|beyond/.test(tier))) return false;
      return !base || base.indexOf(x) === -1;
    });
    if (ext.length) base += (base ? '; plus ' : '') + ext.join(', ') + ' (extended manufacturer warranty sold on this job)';
    if (roof.mixed && /System Plus/i.test(base)) base += '. Applies only to the GAF shingles and qualifying GAF accessories; other roof sections carry their own manufacturer’s warranty.';
    return base || MFG_UNKNOWN;
  }

  // The lines for one document. Returns
  //   { pledge: string|null, workmanship: string|null, isPledge: boolean,
  //     manufacturer: string, maker: string|null }
  // pledge: NBD's promise (NBD only, every tier). workmanship null = print no
  // workmanship line (a company with no configured warranty). manufacturer
  // always carries its prefix.
  function warrantyLines(opts) {
    opts = opts || {};
    var nbd = (typeof opts.isNbd === 'boolean') ? opts.isNbd : isPlatformTenant();
    var tier = _tierKey(opts.tier);
    var roof = roofOf(opts.lineItems), sh = roof.sh;
    return {
      pledge: nbd ? pledgeLine() : null,
      workmanship: ownWarrantyText(tier) || (nbd ? laborLine(tier) : null),
      isPledge: nbd,
      manufacturer: 'Manufacturer warranty: ' + manufacturerWarranty(Object.assign({}, opts, { isNbd: nbd })),
      // Who makes the shingle, for "provided directly by …" disclaimers; null
      // when the job names none.
      maker: (sh && sh.maker) || ((nbd && tier === 'beyond' && !opts.listed && !sh && !roof.other) ? 'TAMKO' : null)
    };
  }

  // Everything resolved, for the Settings editor.
  function resolved() {
    var cfg = _cfg() || {};
    var platform = isPlatformTenant();
    var out = { platform: platform, enabled: tierOrder(), tiers: {}, deposit: null, proposal: proposalSettings() };
    TIER_KEYS.forEach(function (t) {
      var lab = labelOverride(t);
      var war = warrantyTextOverride(t);
      var sh = shingleRuleOverride(t);
      if (sh === undefined) sh = (cfg.TIER_SHINGLE_RULES && cfg.TIER_SHINGLE_RULES[t]) || null;
      out.tiers[t] = {
        label: lab != null ? lab : (typeof cfg.tierLabel === 'function' ? cfg.tierLabel(t) : t),
        note: noteFor(t) || (platform ? NBD_NOTES[t] : '') || '',
        warranty: war != null ? war : (typeof cfg.tierWarrantyText === 'function' ? cfg.tierWarrantyText(t) : ''),
        onlyCodes: (sh && sh.onlyCodes) ? sh.onlyCodes.slice() : [],
        onlyName: (sh && sh.onlyName) || '',
        no3Tab: !!(sh && sh.forbidSubs && sh.forbidSubs.indexOf('shingles-3tab') !== -1)
      };
    });
    var dep = depositConfig();
    out.deposit = dep || Object.assign({}, cfg.DEPOSIT_RULE || { CASH_NO_DEPOSIT_UNDER_CENTS: 200000, CASH_DEPOSIT_PCT: 50, CASH_DEPOSIT_ROUND_TO_CENTS: 2500 });
    return out;
  }

  var API = {
    OWNER_UID: OWNER_UID,
    TIER_KEYS: TIER_KEYS.slice(),
    NEUTRAL: NEUTRAL,
    NBD_NOTES: NBD_NOTES,
    companyKey: companyKey,
    isPlatformTenant: isPlatformTenant,
    tierOrder: tierOrder,
    PROPOSAL_ORDERS: PROPOSAL_ORDERS.slice(),
    proposalSettings: proposalSettings,
    presentTierKeys: presentTierKeys,
    presentTiers: presentTiers,
    labelOverride: labelOverride,
    noteFor: noteFor,
    warrantyTextOverride: warrantyTextOverride,
    warrantyBlurbOverride: warrantyBlurbOverride,
    shingleRuleOverride: shingleRuleOverride,
    depositConfig: depositConfig,
    neutralFallbackTaxRate: neutralFallbackTaxRate,
    neutralPermitCost: neutralPermitCost,
    ratesSet: ratesSet,
    filePrefix: filePrefix,
    resolved: resolved,
    pledgeLine: pledgeLine,
    MFG_UNKNOWN: MFG_UNKNOWN,
    ownWarrantyText: ownWarrantyText,
    manufacturerWarranty: manufacturerWarranty,
    gafSystemPlusFits: gafSystemPlusFits,
    roofOf: roofOf,
    withoutSystemPlus: withoutSystemPlus,
    warrantyLines: warrantyLines
  };

  if (typeof window !== 'undefined') window.NBDTenantRules = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();
