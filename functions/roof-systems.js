/**
 * docs/pro/js/roof-systems.js — the ONE roof lineup (Joe, 2026-12-22).
 *
 * Which shingle and which parts each package uses, per manufacturer. The job
 * templates, the estimate builder and the estimate PDFs all read this file;
 * none of them may keep a lineup of their own (tests/roof-systems-2026-12-22
 * .test.js fails if a retired GAF line or a wrong Class 4 claim comes back).
 *
 * Joe's lineup (names only; the same table is in CLAUDE.md):
 *   Economy    no line named: "Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer";
 *              inside NBD Pro an architectural
 *              shingle of the contractor's choice, never a 3-tab, and no TAMKO but Titan XT (Joe, 2026-12-30, 2027-01-01)
 *   Standard   GAF Timberline NS          | TAMKO Heritage
 *   Preferred  GAF Timberline HDZ         | TAMKO Titan XT (Class 3)
 *   Elite      GAF Timberline UHDZ (Class 4) | TAMKO StormFighter FLEX (Class 4)
 *   Beyond     TAMKO HailGuard only
 * GAF sells NS, HDZ and UHDZ here and nothing else.
 *
 * To add a maker (IKO is next): add its block to SYSTEMS and its codes to the
 * catalog. The pickers list whatever SYSTEMS holds.
 *
 * No prices live here. A new catalog code borrows an existing line's cost with
 * `costLike` (estimate-catalog-xactimate.js) until the company prices it.
 */
(function () {
  'use strict';

  var TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
  var ECONOMY_NAME = 'Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer';
  var HAIL = 'RFG 240-TAMKO-HAIL';

  function row(economy, good, better, best, beyond) {
    return { economy: economy, good: good, better: better, best: best, beyond: beyond };
  }

  // Beyond is TAMKO HailGuard with TAMKO's own parts, whichever maker is
  // picked: its hail warranty needs Synthetic Guard and Moisture Guard.
  var B = { shingle: HAIL, underlayment: 'RFG SYN-TAMKO-PLUS', iceWater: 'RFG IWS-TAMKO-FC', starter: 'RFG STRT-TAMKO', ridge: 'RFG RIDG-TAMKO-PL' };
  // Economy: an architectural shingle, never a 3-tab, with unbranded parts. NBD's is the contractor's choice
  // and not TAMKO (a rep may pick Titan XT instead: economyPick), so its code names no maker. It borrows Heritage's cost, which moves no price. Another
  // company's Economy keeps the shingle it had, and so does a saved estimate that names Heritage.
  var HERITAGE = 'RFG 240-TAMKO-HERITAGE', CHOICE = 'RFG 240-ARCH', TITAN = 'RFG 240-TAMKO-TITAN';
  var E = { get shingle() { return isPlatform() ? CHOICE : HERITAGE; }, underlayment: 'RFG SYN', iceWater: 'RFG IWS', starter: 'RFG STRT', ridge: 'RFG RIDG' };

  // Economy is read when asked for: whose company it is isn't known when this file loads.
  function shingles(good, better, best) {
    return { get economy() { return E.shingle; }, good: good, better: better, best: best, beyond: B.shingle };
  }

  var SYSTEMS = {
    gaf: {
      label: 'GAF',
      shingle:      shingles('RFG 240-GAF-NS', 'RFG 240-GAF-HDZ', 'RFG 240-GAF-UHDZ'),
      underlayment: row(E.underlayment, 'RFG SYN-GAF-FB', 'RFG SYN-GAF-TP', 'RFG SYN-GAF-DA', B.underlayment),
      iceWater:     row(E.iceWater, 'RFG IWS-GAF-WW', 'RFG IWS-GAF-WW', 'RFG IWS-GAF-SG', B.iceWater),
      starter:      row(E.starter, 'RFG STRT-GAF', 'RFG STRT-GAF', 'RFG STRT-GAF', B.starter),
      ridge:        row(E.ridge, 'RFG RIDG-GAF', 'RFG RIDG-GAF', 'RFG RIDG-GAF-TT', B.ridge)
    },
    tamko: {
      label: 'TAMKO',
      shingle:      shingles(HERITAGE, 'RFG 240-TAMKO-TITAN', 'RFG 240-TAMKO-SFFLEX'),
      underlayment: row(E.underlayment, 'RFG SYN-TAMKO', 'RFG SYN-TAMKO', 'RFG SYN-TAMKO-PLUS', B.underlayment),
      iceWater:     row(E.iceWater, 'RFG IWS-TAMKO', 'RFG IWS-TAMKO', 'RFG IWS-TAMKO', B.iceWater),
      starter:      row(E.starter, 'RFG STRT-TAMKO', 'RFG STRT-TAMKO', 'RFG STRT-TAMKO', B.starter),
      ridge:        row(E.ridge, 'RFG RIDG-TAMKO', 'RFG RIDG-TAMKO', 'RFG RIDG-TAMKO-PL', B.ridge)
    }
  };
  // The parts under any other maker's shingle: unbranded, as before.
  var GENERIC = {
    underlayment: row('RFG SYN', 'RFG SYN', 'RFG SYN', 'RFG SYN-P', B.underlayment),
    iceWater:     row('RFG IWS', 'RFG IWS', 'RFG IWS', 'RFG IWS-HT', B.iceWater),
    starter:      row('RFG STRT', 'RFG STRT', 'RFG STRT', 'RFG STRT-PS', B.starter),
    ridge:        row('RFG RIDG', 'RFG RIDG', 'RFG RIDG-ARC', 'RFG RIDG-PRE', B.ridge)
  };
  // LumaNails on Elite and Beyond only. Same nail for every maker.
  var NAILS = row('RFG NAIL-C', 'RFG NAIL-C', 'RFG NAIL-C', 'RFG NAIL-LUMA', 'RFG NAIL-LUMA');
  var NAIL_CODES = ['RFG NAIL-C', 'RFG NAIL-R', 'RFG NAIL-LUMA'];
  // Joe's vent plan, at no extra charge: Economy leaves the attic vents as they
  // are, Standard and Preferred get two flow vents, Elite and Beyond one Roto
  // turbine. A ridge vent the rep picks (a home that has one) stays a ridge vent.
  var VENTS = row(null, 'RFG VNT-FLOW', 'RFG VNT-FLOW', 'RFG VNT-ROTO', 'RFG VNT-ROTO');
  var PLAN_VENT = /^RFG VNT-(FLOW|ROTO)$/, RIDGE_VENT = /^RFG RIDG-VNT/;
  var EXHAUST_VENT = /^RFG (VNT-(FLOW|ROTO)|RIDG-VNT|HIP-VNT|BOX-|TURB|PWR$|SOLAR$)/;
  var SIX_NAIL_TIERS = ['better', 'best', 'beyond'];
  var PART_SLOTS = ['underlayment', 'iceWater', 'starter', 'ridge'];
  // Parts a rep can still pick that belong to a slot but to no tier's default.
  var SLOT_EXTRA = { ridge: ['RFG RIDG-IMP'] };

  // Off every picker. The codes stay in the catalog so a saved estimate, a
  // price history or a signed document that names one still reads the same.
  var RETIRED = ['RFG 240-GAF-HD', 'RFG 240-GAF-UHD'];
  // Lines GAF still makes that NBD does not sell. Other companies keep them.
  var NOT_SOLD_BY_NBD = ['RFG ARM-GAF', 'RFG 240-GAF-CS', 'RFG CAM2-GAF', 'RFG GS-GAF', 'RFG SL-GAF'];
  // Reads like a charge for registering a warranty, which NBD never adds to a quote (J-090, 2026-12-28).
  // A template that already carries one keeps it, so no saved quote or template total moves.
  var REGISTRATION_LINES = ['WAR MFG'];
  // The only shingles that may be called Class 4 (UL 2218).
  var CLASS_4 = ['RFG 240-GAF-UHDZ', 'RFG 240-TAMKO-SFFLEX', HAIL];

  function isPlatform() {
    var tr = (typeof window !== 'undefined') ? window.NBDTenantRules : null;
    return !tr || typeof tr.isPlatformTenant !== 'function' || tr.isPlatformTenant();
  }
  function tierOf(t) { return TIERS.indexOf(t) !== -1 ? t : 'better'; }

  function makerOf(code) {
    var c = String(code || '');
    if (/TAMKO/.test(c)) return 'tamko';
    if (/^RFG .*GAF/.test(c)) return 'gaf';
    return null;
  }
  function isShingleCode(code) { return /^RFG (240-|ARM-|CAM2-|GS-|SL-|PRES-|GM-|BK-|3T)/.test(String(code || '')); }

  // Accepts scope entries, saved rows or resolved lines: anything with a code.
  function shingleOf(lines) {
    var l = (lines || []).find(function (x) { return x && isShingleCode(x.code); });
    return l ? String(l.code) : null;
  }
  // 'gaf' | 'tamko' | null (another maker's shingle, or none on the job).
  function brandOf(lines) { return makerOf(shingleOf(lines)); }

  function codeFor(slot, tier, brand) {
    var t = tierOf(tier);
    if (slot === 'nails') return NAILS[t];
    var sys = SYSTEMS[brand] || GENERIC;
    return sys[slot] ? sys[slot][t] : null;
  }

  function has(table, code) { return !!table && TIERS.some(function (t) { return table[t] === code; }); }
  function slotOf(code) {
    var c = String(code || '');
    if (isShingleCode(c)) return 'shingle';
    if (NAIL_CODES.indexOf(c) !== -1) return 'nails';
    return PART_SLOTS.find(function (s) {
      return has(GENERIC[s], c) || (SLOT_EXTRA[s] || []).indexOf(c) !== -1 ||
        Object.keys(SYSTEMS).some(function (b) { return has(SYSTEMS[b][s], c); });
    }) || null;
  }

  /** The package a lineup shingle belongs to: the job's tier when it fits, else the shingle's own. */
  function tierOfShingle(code, tier) {
    if (code === CHOICE) return 'economy';
    if (tier === 'economy' && (code === HERITAGE || economyPick(code))) return tier;   // saved before 2026-12-30, or picked by the rep
    var sys = SYSTEMS[makerOf(code)];
    if (!sys || sys.shingle[tier] === code) return tier;
    return TIERS.find(function (t) { return sys.shingle[t] === code; }) || tier;
  }

  function inLineup(code) {
    return Object.keys(SYSTEMS).some(function (b) { return has(SYSTEMS[b].shingle, code); });
  }

  /** NBD's Economy shingle is priced as Heritage: moving between the two keeps the cost a saved line was quoted at. */
  function sameCost(a, b) { return [CHOICE, HERITAGE].indexOf(a) !== -1 && [CHOICE, HERITAGE].indexOf(b) !== -1; }

  /** Where a tier change leaves the shingle alone (insurance): Heritage in and out of Economy's own code, at the same cost. */
  function choiceFor(scope, tier) {
    var from = tier === 'economy' ? HERITAGE : CHOICE, to = tier === 'economy' ? CHOICE : HERITAGE;
    if (shingleOf(scope) !== from) return scope;
    return scope.map(function (x) { return x && x.code === from ? Object.assign({}, x, { code: to }) : x; });
  }

  /**
   * Titan XT, which a rep may pick for NBD's Economy (Joe, 2027-01-01) over the same unbranded parts. Only while
   * Economy carries 2 years of workmanship: on 1 year, or where the years can't be read, it stays off.
   */
  function economyPick(code) {
    var cfg = (typeof window !== 'undefined' && window.NBD_ESTIMATE_CONFIG) || {};
    return code === TITAN && isPlatform() && !!cfg.TIER_LABOR_YEARS && cfg.TIER_LABOR_YEARS.economy >= 2;
  }

  /**
   * Why this shingle can't go on new Economy work, in words, or ''. NBD only: an architectural, never a
   * 3-tab, and no TAMKO but economyPick's. Callers leave out repairs, which use what is on the roof.
   */
  function economyProblem(code) {
    var c = String(code || '');
    if (economyPick(c)) return '';
    return isPlatform() && isShingleCode(c) && (makerOf(c) === 'tamko' || /^RFG 3T/.test(c))
      ? 'Economy uses an architectural shingle that is not ' + (economyPick(TITAN) ? 'a 3-tab and not TAMKO, apart from Titan XT.' : 'TAMKO and not a 3-tab.') : '';
  }

  /** Can this code go on NEW work? false hides it from every picker. */
  function offered(code) {
    var c = String(code || '');
    if (RETIRED.indexOf(c) !== -1) return false;
    if (c === CHOICE) return isPlatform();
    return !(isPlatform() && (NOT_SOLD_BY_NBD.indexOf(c) !== -1 || REGISTRATION_LINES.indexOf(c) !== -1));
  }

  /**
   * After a swap (before → after, same length): drop a line only when the swap
   * landed it on a code another line already has. Two lines SAVED with the same
   * code (two jobs on one quote, or a garage beside the house) are two lines and
   * both stay: dropping one took its price off a reopened quote.
   */
  function dropCollided(before, after) {
    var first = {};
    return after.filter(function (x, i) {
      var c = x && x.code, was = before[i] && before[i].code;
      if (!c) return true;
      if (!(c in first)) { first[c] = was; return true; }
      return first[c] === was;
    });
  }

  /**
   * Scope lines moved onto one maker's system for a tier. Lines are swapped,
   * never added or removed. opts.shingle === false leaves the shingle alone.
   * Returns the same array when nothing changes. A swapped line drops its
   * saved cost (it was the old part's, unless sameCost); ice & water that changes between the
   * eaves and the whole deck also drops a typed quantity.
   */
  function applyToScope(scope, tier, brand, opts) {
    var list = scope || [], changed = false;
    var skipShingle = !!opts && opts.shingle === false;
    var out = list.map(function (x) {
      var slot = x && slotOf(x.code);
      if (!slot || (slot === 'shingle' && (skipShingle || !SYSTEMS[brand]))) return x;
      var to = codeFor(slot, tier, brand);
      if (!to || to === x.code) return x;
      changed = true;
      var n = Object.assign({}, x, { code: to });
      if (!sameCost(x.code, to)) delete n.savedCost;
      if (slot === 'iceWater' && /-FC$/.test(to) !== /-FC$/.test(x.code) && n.overrides && n.overrides.qty != null) {
        n.overrides = Object.assign({}, n.overrides);
        delete n.overrides.qty;
      }
      return n;
    });
    return changed ? dropCollided(list, out) : list;
  }

  /**
   * Scope lines moved onto the vent plan for a tier. NBD only. Swaps or drops
   * the plan's own vents; opts.seed also takes over a preset's ridge vent, and
   * opts.fill adds the vents when a roof with none leaves Economy.
   * Returns the same array when nothing changes.
   */
  function ventPlan(scope, tier, opts) {
    var list = scope || [], o = opts || {}, want = VENTS[tierOf(tier)], changed = false;
    if (!isPlatform()) return list;
    var out = [];
    list.forEach(function (x) {
      var c = String((x && x.code) || '');
      if (c === want || !(PLAN_VENT.test(c) || (o.seed && RIDGE_VENT.test(c)))) { out.push(x); return; }
      changed = true;
      if (!want) return;
      var n = Object.assign({}, x, { code: want });
      delete n.savedCost;
      if (n.overrides && n.overrides.qty != null) { n.overrides = Object.assign({}, n.overrides); delete n.overrides.qty; }
      out.push(n);
    });
    if (want && o.fill && shingleOf(out) && !out.some(function (x) { return x && EXHAUST_VENT.test(x.code); })) {
      changed = true;
      out.push({ code: want, overrides: {} });
    }
    return changed ? out : list;
  }
  function ventFor(tier) { return VENTS[tierOf(tier)]; }

  // Attic floor one vent serves on Roofivent's own 1:300 charts: 9 Flow for
  // 2,000 sq ft, one 6 in. Roto for 450. For the rep, never on a document.
  var VENT_SQFT = { 'RFG VNT-FLOW': 220, 'RFG VNT-ROTO': 450 };
  function ventCovers(code, qty) {
    var each = VENT_SQFT[code];
    if (!each) return '';
    var n = Number(qty);
    return (n > 0 ? 'Covers about ' + Math.round(n * each).toLocaleString('en-US') : 'Each covers about ' + each) +
      ' sq ft of attic with enough intake (Roofivent\'s 1:300 chart). Change the count for a bigger attic.';
  }

  /**
   * The vent bullet on a package card. A job whose rep kept a ridge vent keeps
   * it at every tier, so every card says so.
   */
  function ventText(tier, lines, selected) {
    var list = lines || [];
    var has = function (re) { return list.find(function (x) { return x && re.test(x.code); }); };
    if (!isPlatform() || has(RIDGE_VENT)) return (tier === 'best' || tier === 'beyond') ? 'Premium ridge vent' : 'Standard ridge vent + flashing';
    if (tier === 'economy') return 'Attic ventilation stays as it is, roof metal replaced';
    if (selected) {
      var own = has(PLAN_VENT);
      if (!own) return 'New flashing';
      var q = Number(own.quantity != null ? own.quantity : own.qty) || (/FLOW/.test(own.code) ? 2 : 1);
      var kind = /FLOW/.test(own.code) ? 'flow attic vent' : 'Roto attic turbine';
      return (q === 1 ? 'One ' : q === 2 ? 'Two ' : q + ' ') + kind + (q === 1 ? '' : 's') + ', new flashing';
    }
    return (/FLOW/.test(VENTS[tier]) ? 'Two flow attic vents' : 'One Roto attic turbine') + ', new flashing';
  }

  function brandList() { return Object.keys(SYSTEMS).map(function (k) { return { key: k, label: SYSTEMS[k].label }; }); }

  /** The name a customer reads. Economy names no shingle line (Joe). */
  function customerName(code, tier, name) {
    return (tier === 'economy' && isShingleCode(code) && isPlatform()) ? ECONOMY_NAME : name;
  }

  /**
   * On a TAMKO roof (or NBD's Economy) priced as one package, the jobsite protection line has no price of its own, and its
   * catalog name ("... & Warranty Registration") belongs to GAF System Plus. Say what the line is. NBD only.
   * Never used on a line that carries a price: the name must keep saying what is charged.
   */
  function packageLineName(code, name, lines) {
    return (code === 'LAB JSP-SYS' && isPlatform() && (brandOf(lines) === 'tamko' || shingleOf(lines) === CHOICE)) ? 'Jobsite Protection (Tarps/Ground Cover)' : name;
  }

  /**
   * On an itemized insurance scope that same line is priced, and its price holds the cost of registering a GAF
   * System Plus warranty. A TAMKO roof never gets that warranty, so a new TAMKO scope carries plain jobsite
   * protection instead (Joe, 2026-12-27: "Take it out"). Nor does another maker's roof (2026-12-28). GAF, Economy
   * (no maker named), a cash package and every saved estimate keep the line. NBD only.
   */
  function insuranceLineCode(code, lines, tier) {
    return (code === 'LAB JSP-SYS' && tier !== 'economy' && isPlatform() && !!shingleOf(lines) && brandOf(lines) !== 'gaf') ? 'LAB JSP' : code;
  }

  // TAMKO Shield needs three TAMKO accessories from different categories and a
  // Pro-certified installer. Joe includes it on Titan XT and StormFighter FLEX.
  var SHIELD_SHINGLES = ['RFG 240-TAMKO-TITAN', 'RFG 240-TAMKO-SFFLEX'];
  function tamkoShieldOn(lines) {
    if (!isPlatform() || SHIELD_SHINGLES.indexOf(shingleOf(lines)) === -1) return false;
    return PART_SLOTS.filter(function (s) {
      return (lines || []).some(function (x) { return x && makerOf(x.code) === 'tamko' && slotOf(x.code) === s; });
    }).length >= 3;
  }

  /**
   * The tier warranty sentence for the shingle on the job. NBD's sentence says
   * GAF System Plus on Standard and up; on another maker's shingle that part
   * comes off, and TAMKO Shield goes on where it applies.
   */
  var SHIELD_CLAUSE = 'TAMKO Shield enhanced system warranty included — TAMKO\'s manufacturer warranty on the TAMKO shingles and qualifying TAMKO accessories (TAMKO terms apply)';
  function warrantySentence(text, lines) {
    var t = String(text == null ? '' : text);
    if (!isPlatform() || !shingleOf(lines) || brandOf(lines) === 'gaf') return t;
    t = t.replace(/;\s*GAF System Plus[^;.]*/g, '');
    return tamkoShieldOn(lines) ? t.replace(/\.?\s*$/, '; ' + SHIELD_CLAUSE + '.') : t;
  }

  // ── What each package card says on the estimate PDF ──
  var SP_LINE = 'GAF System Plus warranty included (GAF shingles + qualifying GAF accessories)';
  var SHIELD_LINE = 'TAMKO Shield enhanced system warranty included (TAMKO shingles + qualifying TAMKO accessories)';
  var CARDS = {
    gaf: {
      good:   { name: 'GAF Timberline NS', kind: 'architectural shingle', under: 'GAF FeltBuster synthetic underlayment', trim: 'GAF starter strip and ridge cap', sys: SP_LINE },
      better: { name: 'GAF Timberline HDZ', kind: 'architectural shingle', under: 'GAF Tiger Paw synthetic underlayment', trim: 'GAF starter strip and ridge cap', sys: SP_LINE },
      best:   { name: 'GAF Timberline UHDZ', kind: 'Class 4 impact-rated shingle', under: 'GAF Deck-Armor breathable underlayment', trim: 'GAF starter strip and ridge cap', sys: SP_LINE }
    },
    tamko: {
      good:   { name: 'TAMKO Heritage', kind: 'architectural shingle', under: 'TAMKO Synthetic Guard underlayment', trim: 'TAMKO starter strip and ridge cap', sys: '' },
      better: { name: 'TAMKO Titan XT', kind: 'Class 3 impact-rated shingle', under: 'TAMKO Synthetic Guard underlayment', trim: 'TAMKO starter strip and ridge cap', sys: SHIELD_LINE },
      best:   { name: 'TAMKO StormFighter FLEX', kind: 'Class 4 impact-rated shingle', under: 'TAMKO Synthetic Guard Plus underlayment', trim: 'TAMKO starter strip and ridge cap', sys: SHIELD_LINE }
    }
  };
  var PLAIN = {
    good: 'Architectural shingles', better: 'Upgraded architectural shingles', best: 'Impact-rated or designer shingles'
  };
  function cleanName(n) { return String(n || '').replace(/\s*\([^)]*\)\s*$/, '').trim(); }

  /**
   * The maker a package card is about. The tier on the job follows its own
   * shingle; every other card shows the same maker's line. A job with no
   * shingle, or with another maker's, falls back to GAF (NBD's default).
   */
  function cardBrand(lines) { return brandOf(lines) || 'gaf'; }

  /**
   * { subtitle, before: [bullets above the labor warranty], after: [below] }
   * for good / better / best. opts: { tier, lines, selected, shingleName, brand }.
   * brand: the maker picked, for a job on Economy or Beyond, whose shingle
   * can't say which maker's line the other cards should show.
   * A card says only what is on the job when it is the job's own tier: an
   * older estimate with unbranded parts does not claim the branded ones.
   */
  function tierCard(opts) {
    var tier = opts.tier, lines = opts.lines || [], nbd = isPlatform();
    var own = opts.selected ? shingleOf(lines) : null;
    var brand = (!opts.selected && SYSTEMS[opts.brand]) ? opts.brand : cardBrand(lines);
    var card = CARDS[brand][tier];
    if (!card) return null;
    // The job's own shingle is not this package's line: name what is there.
    var offLine = !!own && own !== SYSTEMS[brand].shingle[tier];
    var branded = nbd && !offLine && (!opts.selected || PART_SLOTS.some(function (s) {
      return lines.some(function (x) { return x && x.code === codeFor(s, tier, brand); });
    }));
    var ownName = cleanName(opts.shingleName);
    var name = offLine ? (ownName || PLAIN[tier]) : (nbd || own) ? card.name : PLAIN[tier];
    var kind = (offLine || (!nbd && !own)) ? '' : card.kind;
    var before = [name + (kind ? ', ' + kind : '')];
    if (branded) {
      before.push(card.under, 'Ice & water shield at eaves, valleys and penetrations', card.trim);
      if (SIX_NAIL_TIERS.indexOf(tier) !== -1) before.push(tier === 'best' ? 'Six nails per shingle, LumaNails ring-shank' : 'Six nails per shingle');
    } else if (tier !== 'good') {
      before.push('Synthetic underlayment', 'Ice & water shield on eaves + valleys');
    }
    before.push(ventText(tier, lines, opts.selected));
    var sys = '';
    if (nbd) {
      if (!own) sys = card.sys;
      else if (makerOf(own) === 'gaf') sys = SP_LINE;
      else if (tamkoShieldOn(lines)) sys = SHIELD_LINE;
    }
    return {
      subtitle: name + ' · ' + ({ good: 'standard install', better: 'upgraded underlayment', best: 'premium system' })[tier],
      before: before,
      after: sys ? [sys] : []
    };
  }

  /** Beyond's parts, as the card prints them. */
  function beyondParts(lines) {
    // A HailGuard job without TAMKO's parts (an insurance scope) claims none.
    if (shingleOf(lines) === HAIL && !lines.some(function (x) { return x && /^RFG SYN-TAMKO/.test(x.code); })) return [];
    var eavesOnly = (lines || []).some(function (x) { return x && x.code === 'RFG IWS-TAMKO'; }) && shingleOf(lines) === HAIL;
    return eavesOnly
      ? ['TAMKO Synthetic Guard + Moisture Guard (required for the hail warranty)', 'TAMKO starter + hip & ridge']
      : ['TAMKO Synthetic Guard Plus underlayment', 'TAMKO Moisture Guard ice & water over the whole roof deck', 'TAMKO starter + hip & ridge', 'Six nails per shingle, LumaNails ring-shank'];
  }

  var API = {
    TIERS: TIERS.slice(), SYSTEMS: SYSTEMS, GENERIC: GENERIC, NAILS: NAILS, SIX_NAIL_TIERS: SIX_NAIL_TIERS.slice(),
    VENTS: VENTS, RETIRED: RETIRED.slice(), NOT_SOLD_BY_NBD: NOT_SOLD_BY_NBD.slice(), CLASS_4: CLASS_4.slice(), ECONOMY_NAME: ECONOMY_NAME, CHOICE: CHOICE, sameCost: sameCost, choiceFor: choiceFor, economyPick: economyPick, economyProblem: economyProblem,
    isPlatform: isPlatform, makerOf: makerOf, isShingleCode: isShingleCode, shingleOf: shingleOf, brandOf: brandOf,
    brandList: brandList, codeFor: codeFor, slotOf: slotOf, inLineup: inLineup, tierOfShingle: tierOfShingle, offered: offered,
    applyToScope: applyToScope, dropCollided: dropCollided, ventPlan: ventPlan, ventFor: ventFor, ventCovers: ventCovers, ventText: ventText, isRidgeVent: function (c) { return RIDGE_VENT.test(String(c || '')); }, customerName: customerName, packageLineName: packageLineName, insuranceLineCode: insuranceLineCode, tamkoShieldOn: tamkoShieldOn, warrantySentence: warrantySentence,
    cardBrand: cardBrand, tierCard: tierCard, beyondParts: beyondParts
  };
  if (typeof window !== 'undefined') window.NBDRoofSystems = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();
