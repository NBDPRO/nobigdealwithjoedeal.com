/*! © 2026 No Big Deal Home Solutions — All Rights Reserved. Proprietary; no license granted — see LICENSE at the repo root. https://nobigdealwithjoedeal.com */
// ============================================================
// NBD Pro — Estimate Logic Engine
//
// The heart of the 3-catalog linked model. Takes measurements
// from the drawing tool (or direct entry), a list of line items
// from the Xactimate catalog, and resolves each line to:
//
//   1. Live quantity   (via formula evaluator against measurements)
//   2. Live material cost (via NBD_PRODUCTS lookup)
//   3. Live labor cost    (via NBD_LABOR lookup)
//   4. Line subtotal      (qty × (matCost + labCost))
//   5. Ordering quantity  (in the vendor's packaging unit)
//
// If Joe updates a product cost in NBD_PRODUCTS or a crew rate
// in NBD_LABOR, every line item that references it recalculates
// automatically.
//
// Exposes window.EstimateLogic with these functions:
//
//   calcQuantity(formula, context)
//   resolveMaterial(materialId)
//   resolveLabor(laborId, measurements)
//   resolveLineItem(item, measurements, opts)
//   resolveEstimate(lineItems, measurements, settings)
//   inferLaborId(item)
//   convertToOrderingUnit(item, quantity)
//
// Safe formula evaluator — only whitelisted variables and Math
// functions are allowed. Formulas come from catalog data, not
// user input, so the risk surface is limited.
// ============================================================

(function () {
  'use strict';
  if (typeof window === 'undefined') return;

  // ═════════════════════════════════════════════════════════
  // 1. Measurement context — whitelisted variables for formulas
  // ═════════════════════════════════════════════════════════

  const MEASUREMENT_VARS = [
    // Roof geometry
    'rawSqft',          // Actual roof area (pitch applied)
    'sq',               // Adjusted squares (rawSqft × waste ÷ 100)
    'adjustedSqft',     // rawSqft × waste
    'undlSq',           // Squares underlayment is laid on (QTY_RULES 5 below)
    'laborSq',          // Squares roof labor is counted on (QTY_RULES 3 below)
    'pitchRatio',       // Rise/run (e.g., 8/12 = 0.667)
    'pitch',            // Numeric pitch rise (e.g., 8)
    'waste',            // Waste factor multiplier
    'stories',          // Number of stories
    'cutUpRoof',        // Boolean → 1 or 0
    // Linear dimensions
    'ridgeLf',
    'eaveLf',
    'rakeLf',
    'hipLf',
    'valleyLf',
    'wallLf',           // Roof-to-wall LF (headwall + sidewall combined)
    'iceCourses',       // 3 ft ice & water courses the eaves need (buildContext)
    'iceOpenSf',        // Ice & water around pipes, chimneys and skylights (ICE_AT below)
    'guttersLf',        // Drawn / measured gutter-run LF; 0 = not measured (see GUTTER_LF)
    // Counts
    'pipes',
    'chimneys',
    'skylights',
    'structures',       // Number of roof structures (main house + garage)
    // Construction details
    'tearOffLayers',
    'deckReplacePct',   // Default 0.15 (15%)
    // Set by resolveEstimate from the scope itself, never typed: 1 when the
    // scope bills hip cap / gutter apron on a line of its own.
    'ownHipCap',
    'ownApron'
  ];

  /**
   * Build a safe measurement context from raw inputs. Ensures
   * every variable exists with a numeric value, never undefined.
   */
  // A finite number when v was actually supplied, else null. Unlike
  // `Number(v) || dflt`, a legit 0 survives.
  function _explicitNum(v) {
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function buildContext(input) {
    input = input || {};
    const rawSqft = Number(input.rawSqft) || 0;
    const waste = Number(input.waste) || 1.17;
    const adjustedSqft = rawSqft * waste;
    const sq = adjustedSqft / 100;
    // Pitch: only a MISSING value (undefined / null / '' / non-numeric)
    // defaults to 8/12. An explicit 0 is a flat roof and stays 0 — it used to
    // be `Number(input.pitch) || 8`, which priced flat roofs as 8/12 and fired
    // the steep labor adder ('LAB ADR-SS': pitch >= 8). pitchRatio follows the
    // same rule; when it is missing but a pitch was given it is pitch / 12, so
    // a flat roof is never carried as 0.667.
    const pitchGiven = _explicitNum(input.pitch);
    const pitch = pitchGiven != null ? pitchGiven : 8;
    const ratioGiven = _explicitNum(input.pitchRatio);
    const pitchRatio = ratioGiven != null ? ratioGiven : (pitchGiven != null ? pitchGiven / 12 : 0.667);
    // Ohio's residential code (905.1.2) runs the ice barrier from the eave edge
    // (Kentucky's asks for none: eaveIceNote below)
    // to 24 in inside the exterior wall line. The overhang plus those 24 in,
    // measured up the slope, in whole 3 ft rolls, with half an inch of tape
    // tolerance. Not typed = one course.
    const overhangIn = Number(input.eaveOverhangIn);
    const iceCourses = overhangIn > 0 && Number.isFinite(overhangIn)
      ? Math.ceil(((overhangIn + 24) * Math.sqrt(1 + pitchRatio * pitchRatio) - 0.5) / 36) : 1;
    const qtyRules = qtyRulesOf(input.qtyRules);
    const n = (v) => Math.max(0, Number(v) || 0);
    const iceOpenSf = qtyRules < 4 ? 0
      : n(input.pipes) * ICE_AT.pipe + n(input.chimneys) * ICE_AT.chimney + n(input.skylights) * ICE_AT.skylight;

    return {
      rawSqft:         rawSqft,
      sq:              sq,
      undlSq:          sq,   // resolveEstimate takes off what the ice & water covers
      laborSq:         sq,   // resolveEstimate moves it to the measured squares on an insurance scope
      adjustedSqft:    adjustedSqft,
      pitchRatio:      pitchRatio,
      pitch:           pitch,
      waste:           waste,
      stories:         Number(input.stories) || 1,
      cutUpRoof:       input.cutUpRoof ? 1 : 0,
      ridgeLf:         Number(input.ridgeLf) || 0,
      eaveLf:          Number(input.eaveLf) || 0,
      rakeLf:          Number(input.rakeLf) || 0,
      hipLf:           Number(input.hipLf) || 0,
      valleyLf:        Number(input.valleyLf) || 0,
      wallLf:          Number(input.wallLf) || 0,
      iceCourses:      iceCourses,
      // Finite and > 0, else 0 (not measured): the same test as
      // estimate-builder-v2.js _gutterLf, so every engine agrees on whether a
      // gutter footage is present.
      guttersLf:       (Number.isFinite(Number(input.guttersLf)) && Number(input.guttersLf) > 0) ? Number(input.guttersLf) : 0,
      pipes:           Number(input.pipes) || 0,
      chimneys:        Number(input.chimneys) || 0,
      skylights:       Number(input.skylights) || 0,
      iceOpenSf:       iceOpenSf,
      structures:      Number(input.structures) || 1,
      tearOffLayers:   Number(input.tearOffLayers) || 1,
      deckReplacePct:  Number(input.deckReplacePct != null ? input.deckReplacePct : 0.15),
      ownHipCap:       input.ownHipCap ? 1 : 0,
      ownApron:        input.ownApron ? 1 : 0,
      // Which counting rules this estimate uses (QTY_RULES below).
      qtyRules:        qtyRules
    };
  }

  // ═════════════════════════════════════════════════════════
  // 2. Safe formula evaluator (TWO-LAYER SANDBOX)
  //
  // Layer 1: Strict character/token whitelist. The formula
  //   source is validated against a regex of allowed tokens
  //   BEFORE being evaluated. Anything the whitelist doesn't
  //   recognize is rejected up-front. This blocks 'process.exit',
  //   'window.x', 'require("fs")', 'document.cookie',
  //   'fetch(...)', 'eval()', etc.
  //
  // Layer 2: safeEvalFormula() — a CSP-safe recursive-descent
  //   evaluator over the SAME bounded grammar, exposing only
  //   Math + math helpers + the whitelisted measurement vars,
  //   purely over numbers/booleans. Any runtime error is caught
  //   and returns 0. (Replaces new Function(), which prod CSP
  //   without 'unsafe-eval' makes throw.)
  //
  // Formulas come from the NBD_XACT_CATALOG data file. This
  // is the same trust boundary as any other code Joe ships,
  // but the two-layer check means a corrupted catalog or a
  // malicious user-entered override can't escape the sandbox.
  // ═════════════════════════════════════════════════════════

  // Allowed identifiers = measurement vars + math helpers
  const FORMULA_ALLOWED_IDENTIFIERS = new Set([
    // Math helpers exposed to formulas
    'Math', 'max', 'min', 'ceil', 'floor', 'round', 'abs', 'pow', 'sqrt',
    // Literal keywords allowed in expressions
    'true', 'false'
  ]);
  MEASUREMENT_VARS.forEach(v => FORMULA_ALLOWED_IDENTIFIERS.add(v));

  /**
   * Validates a formula against the strict whitelist.
   * Returns null if safe, or a string describing the violation.
   */
  function validateFormula(formula) {
    if (typeof formula !== 'string') return 'not a string';

    // Reject known attack tokens up-front for clearer error messages
    const dangerous = ['process', 'require', 'import', 'globalThis',
                       'window', 'document', 'self', 'top', 'parent',
                       'fetch', 'XMLHttpRequest', 'eval', 'Function',
                       'localStorage', 'sessionStorage', 'cookie',
                       'constructor', '__proto__', 'prototype'];
    for (const bad of dangerous) {
      // Match the token as a whole word (not a substring inside a var name)
      const re = new RegExp('(^|[^a-zA-Z0-9_])' + bad + '($|[^a-zA-Z0-9_])');
      if (re.test(formula)) {
        return 'blocked token: ' + bad;
      }
    }

    // Tokenize and check every identifier is in the whitelist.
    // Allowed characters outside of identifiers:
    //   digits, + - * / % ( ) , . ? :  < > = ! & |  and whitespace
    // (ternary ?, comparisons <, >, <=, >=, ==, !=, &&, || are all
    // fine because they operate on numbers only, never on objects)
    const tokenRegex = /[a-zA-Z_$][a-zA-Z0-9_$]*/g;
    let m;
    while ((m = tokenRegex.exec(formula)) !== null) {
      const token = m[0];
      if (!FORMULA_ALLOWED_IDENTIFIERS.has(token)) {
        return 'unknown identifier: ' + token;
      }
    }

    // Reject any remaining suspicious characters outside the operator set
    // (block: [ ] { } ; \ ` " ' backtick which could open up object/string literals)
    if (/[\[\]{};\\`"']/.test(formula)) {
      return 'forbidden character';
    }

    return null;  // safe
  }

  const FORMULA_BLOCKED = new Set();

  // ─── CSP-safe arithmetic evaluator (V2-5 fix, estimate-qa-2026-06-08) ───
  // Replaces new Function(): prod CSP (script-src without 'unsafe-eval') makes
  // new Function THROW, which silently zeroed every formula-based line-item
  // quantity (drip-edge, ventilation, decking, dumpster sizing, …) — understating
  // the line-item total that is also the persisted CRM grandTotal. This evaluates
  // the SAME bounded grammar validateFormula already enforces, with identical JS
  // semantics, purely over numbers/booleans — no object/string/property access.
  // Grammar: numeric literals · whitelisted measurement vars · the 8 Math helpers
  // (bare `ceil(...)` or `Math.ceil(...)`) · + - * / % · unary + - ! · comparisons
  // < > <= >= == != === !== · && || · ternary ?: · parentheses.
  const FORMULA_HELPERS = {
    max: Math.max, min: Math.min, ceil: Math.ceil, floor: Math.floor,
    round: Math.round, abs: Math.abs, pow: Math.pow, sqrt: Math.sqrt
  };
  function safeEvalFormula(src, vars) {
    let i = 0;
    const ws = () => { while (i < src.length && (src[i] === ' ' || src[i] === '\t' || src[i] === '\n')) i++; };
    const at = (str) => { ws(); return src.startsWith(str, i); };
    function expr() { return ternary(); }
    function ternary() {
      const c = logicOr(); ws();
      if (src[i] === '?') {
        i++; const a = ternary(); ws();
        if (src[i] !== ':') throw new Error('expected :');
        i++; const b = ternary();
        return c ? a : b;
      }
      return c;
    }
    function logicOr() { let l = logicAnd(); while (at('||')) { i += 2; const r = logicAnd(); l = l || r; } return l; }
    function logicAnd() { let l = equality(); while (at('&&')) { i += 2; const r = equality(); l = l && r; } return l; }
    function equality() {
      let l = relational();
      while (true) { ws();
        if (src.startsWith('===', i)) { i += 3; l = (l === relational()); }
        else if (src.startsWith('!==', i)) { i += 3; l = (l !== relational()); }
        else if (src.startsWith('==', i)) { i += 2; l = (l == relational()); }   // intentional ==
        else if (src.startsWith('!=', i)) { i += 2; l = (l != relational()); }   // intentional !=
        else break;
      }
      return l;
    }
    function relational() {
      let l = additive();
      while (true) { ws();
        if (src.startsWith('<=', i)) { i += 2; l = (l <= additive()); }
        else if (src.startsWith('>=', i)) { i += 2; l = (l >= additive()); }
        else if (src[i] === '<') { i++; l = (l < additive()); }
        else if (src[i] === '>') { i++; l = (l > additive()); }
        else break;
      }
      return l;
    }
    function additive() {
      let l = multiplicative();
      while (true) { ws();
        if (src[i] === '+') { i++; l = l + multiplicative(); }
        else if (src[i] === '-') { i++; l = l - multiplicative(); }
        else break;
      }
      return l;
    }
    function multiplicative() {
      let l = unary();
      while (true) { ws();
        if (src[i] === '*') { i++; l = l * unary(); }
        else if (src[i] === '/') { i++; l = l / unary(); }
        else if (src[i] === '%') { i++; l = l % unary(); }
        else break;
      }
      return l;
    }
    function unary() {
      ws();
      if (src[i] === '-') { i++; return -unary(); }
      if (src[i] === '+') { i++; return +unary(); }
      if (src[i] === '!') { i++; return !unary(); }
      return primary();
    }
    function primary() {
      ws();
      if (src[i] === '(') { i++; const v = expr(); ws(); if (src[i] !== ')') throw new Error('expected )'); i++; return v; }
      // JS strict-mode decimal literals only: 0 · 0.5 · 5 · 5. · 5.5 · .5.
      // A leading 0 followed by a digit (legacy octal `010`) is a SyntaxError
      // in strict mode — the old new Function('"use strict";…') path threw and
      // returned 0, so we must NOT read `010` as decimal 10. The leading 0 here
      // matches as a lone `0`, leaving `10` to fail the trailing-input check.
      const num = /^(?:0(?:\.\d*)?|[1-9]\d*(?:\.\d*)?|\.\d+)/.exec(src.slice(i));
      if (num) { i += num[0].length; return parseFloat(num[0]); }
      const id = /^[a-zA-Z_$][a-zA-Z0-9_$]*/.exec(src.slice(i));
      if (id) {
        let name = id[0]; i += name.length;
        if (name === 'Math') {
          ws(); if (src[i] !== '.') throw new Error('expected . after Math'); i++;
          const m = /^[a-zA-Z]+/.exec(src.slice(i));
          if (!m) throw new Error('expected Math member'); name = m[0]; i += name.length;
        }
        ws();
        if (src[i] === '(') {
          i++; const args = []; ws();
          if (src[i] !== ')') { args.push(expr()); ws(); while (src[i] === ',') { i++; args.push(expr()); ws(); } }
          if (src[i] !== ')') throw new Error('expected )'); i++;
          const fn = FORMULA_HELPERS[name];
          if (typeof fn !== 'function') throw new Error('unknown function ' + name);
          return fn.apply(null, args);
        }
        if (name === 'true') return true;
        if (name === 'false') return false;
        if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
        throw new Error('unknown identifier ' + name);
      }
      throw new Error('unexpected token');
    }
    const out = expr(); ws();
    if (i < src.length) throw new Error('trailing input');
    return out;
  }

  function calcQuantity(formula, context) {
    if (formula == null) return 0;
    if (typeof formula === 'number') return formula;
    if (typeof formula !== 'string') return 0;

    const trimmed = formula.trim();
    if (!trimmed) return 0;

    // Shortcut: plain variable lookup
    if (/^[a-zA-Z_]\w*$/.test(trimmed) && MEASUREMENT_VARS.includes(trimmed)) {
      return Number(context[trimmed]) || 0;
    }
    // Shortcut: numeric literal
    const asNumber = Number(trimmed);
    if (!isNaN(asNumber)) return asNumber;

    // Layer 1: strict whitelist check
    if (FORMULA_BLOCKED.has(trimmed)) return 0;
    const violation = validateFormula(trimmed);
    if (violation) {
      console.warn('[EstimateLogic] Formula rejected (' + violation + '):', trimmed);
      FORMULA_BLOCKED.add(trimmed);
      return 0;
    }

    // Layer 2: CSP-safe evaluation (V2-5 — see safeEvalFormula above).
    // Replaces new Function(), which prod CSP (no 'unsafe-eval') makes throw —
    // silently zeroing every formula-based line quantity. Same bounded grammar,
    // identical JS numeric/boolean semantics, no eval.
    try {
      const vars = {};
      MEASUREMENT_VARS.forEach(v => { vars[v] = Number(context[v]) || 0; });
      const result = safeEvalFormula(trimmed, vars);
      return Number(result) || 0;
    } catch (e) {
      console.warn('[EstimateLogic] Formula eval error:', trimmed, e.message);
      FORMULA_BLOCKED.add(trimmed);
      return 0;
    }
  }

  // ═════════════════════════════════════════════════════════
  // 3. Material & Labor resolvers
  // ═════════════════════════════════════════════════════════

  /**
   * Resolve a material ID against NBD_PRODUCTS.
   * Returns { id, name, cost, unit, pricing, source } or null.
   */
  function resolveMaterial(materialId, tier) {
    if (!materialId) return null;
    tier = tier || 'better';
    const products = window.NBD_PRODUCTS || [];
    const product = products.find(p => p.id === materialId);
    if (!product) {
      console.warn('[EstimateLogic] Material not found:', materialId);
      return null;
    }
    // Products carry good/better/best pricing only. Economy prices off the
    // Good column and Beyond off Best (estimate-config.js productTier) — a
    // raw economy/beyond lookup found no block and priced the material at $0.
    const cfg = window.NBD_ESTIMATE_CONFIG;
    const priceTier = (cfg && typeof cfg.productTier === 'function') ? cfg.productTier(tier)
      : ({ economy: 'good', beyond: 'best' })[tier] || tier;
    const tierPricing = product.pricing && product.pricing[priceTier];
    // `cost` is absent until catalog-costs.js hydrates the private half of the
    // catalog (product-data.js publishes retail `sell` only — it is served
    // unauthenticated from a public repo). Number(undefined) is NaN, and NaN
    // propagates silently through every downstream margin/total, so coerce a
    // missing cost to 0 — the same value this returned for a tier with no
    // pricing block before the split.
    const rawCost = tierPricing ? Number(tierPricing.cost) : 0;
    return {
      id: product.id,
      name: product.name,
      unit: product.unit,
      cost: Number.isFinite(rawCost) ? rawCost : 0,
      sell: tierPricing ? Number(tierPricing.sell) : 0,
      manufacturer: product.manufacturer,
      sku: product.sku,
      category: product.category,
      source: 'NBD_PRODUCTS'
    };
  }

  /**
   * Resolve a labor ID against NBD_LABOR.
   * Returns { id, name, rate, unit, source } or null.
   */
  function resolveLabor(laborId) {
    if (!laborId) return null;
    const labor = window.NBD_LABOR;
    if (!labor) return null;
    const entry = labor.get(laborId);
    if (!entry) {
      console.warn('[EstimateLogic] Labor not found:', laborId);
      return null;
    }
    return {
      id: entry.id,
      name: entry.name,
      unit: entry.unit,
      rate: Number(entry.rate),
      crewSize: entry.crewSize,
      hoursPerUnit: entry.hoursPerUnit,
      category: entry.category,
      requiresSafety: entry.requiresSafety,
      source: 'NBD_LABOR'
    };
  }

  // ═════════════════════════════════════════════════════════
  // 4. Labor inference — map line item subcategory/code to a
  //    default labor action. Explicit laborId on the item always
  //    wins; this is the fallback.
  // ═════════════════════════════════════════════════════════

  const LABOR_BY_SUB = {
    // Shingles & membrane
    'shingles-3tab':     'LAB INST-SH',
    'shingles-arch':     'LAB INST-SH',
    'shingles-designer': 'LAB INST-SH',
    'shingles-impact':   'LAB INST-SH',
    'shingles-cool':     'LAB INST-SH',
    'metal':             'LAB INST-MT',
    'wood':              'LAB INST-WD',
    'tile':              'LAB INST-TL',
    'slate':             'LAB INST-TL',   // Same productivity as tile
    'low-slope':         'LAB INST-MB',

    // Underlayment
    'underlayment':      'LAB INST-UDL',

    // Accessories
    'starter':           'LAB INST-STR',
    'ridge':             'LAB INST-RC',
    'hip':               'LAB INST-RC',
    'drip-edge':         'LAB INST-DE',
    'rake':              'LAB INST-DE',
    'gutter-apron':      'LAB INST-DE',
    'transition':        'LAB INST-FL',

    // Flashing
    'flashing':          'LAB INST-FL',
    'valley':            'LAB INST-VM',

    // Ventilation
    'ventilation':       'LAB INST-BV',   // Overridden per-code for power/turbine

    // Decking
    'decking':           'LAB INST-OSB',  // Overridden per-code for plywood

    // Fasteners — no labor (included in install)
    'fasteners':         null,

    // Gutters
    'gutters':           'LAB INST-GTR5', // Overridden for 6"
    'downspout':         'LAB INST-DSP',
    'guards':            'LAB INST-GG',
    'drainage':          'LAB INST-DSP',

    // Fascia / soffit
    'fascia':            'LAB INST-FSC',
    'soffit':            'LAB INST-SFT',
    'trim':              'LAB INST-FSC',
    'repair':            'LAB CARP-HR',

    // Labor categories are the labor catalog themselves
    'labor-teardown':    null,  // Item IS the labor
    'labor-install':     null,
    'labor-detail':      null,
    'labor-overhead':    null,
    'labor-adder':       null,
    'labor-carpentry':   null,
    'labor-cleanup':     null,
    'labor-documentation':null,
    'labor-supervision': null,
    'labor-emergency':   null,
    'labor-qc':          null,

    // Disposal, permits, warranty — no labor
    'disposal':          null,
    'permits':           null,
    'warranty':          null,

    // Interior
    'interior-drywall':  'LAB DW-PATCH',
    'interior-ceiling':  'LAB CLG-TX',
    'interior-paint':    'LAB PNT-RM',
    'interior-texture':  'LAB CLG-TX',
    'interior-flooring': 'LAB FLR-RPR',

    // Landscape / emergency / equipment — mostly no labor or
    // self-contained
    'landscape-protection':null,
    'emergency':         null,
    'equipment':         null,
    'code-upgrade':      'LAB INST-FL',  // Generic install
    'specialty':         'LAB DTL-HR'
  };

  // Per-code overrides for items where the subcategory default
  // doesn't fit. Highest priority.
  const LABOR_BY_CODE = {
    'RFG PIPE-STD':    'LAB INST-PB',
    'RFG PIPE-LD':     'LAB INST-PB',
    'RFG PIPE-RTR':    'LAB INST-PB',
    'RFG CHIM-STD':    'LAB INST-CHM',
    'RFG CHIM-SAD':    'LAB INST-CHM',
    'RFG SKY-STD':     'LAB INST-SKY',
    'RFG SKY-CUS':     'LAB INST-SKY',
    'RFG KICK':        'LAB INST-KICK',
    'RFG STPF-AL':     'LAB INST-STP',
    'RFG STPF-CU':     'LAB INST-STP',
    'RFG CNTR':        'LAB INST-CTR',
    'RFG HDWL':        'LAB INST-CTR',
    'RFG SDWL':        'LAB INST-CTR',
    'RFG RIDG-VNT':    'LAB INST-RV',
    'RFG RIDG-VNT-PL': 'LAB INST-RV',
    'RFG RIDG-VNT-PR': 'LAB INST-RV',
    'RFG BFL':         'LAB INST-RV',
    'RFG BOX-STD':     'LAB INST-BV',
    'RFG BOX-PRE':     'LAB INST-BV',
    'RFG PWR':         'LAB INST-PWR',
    'RFG SOLAR':       'LAB INST-PWR',
    'RFG TURB':        'LAB INST-TRB',
    'RFG TURB14':      'LAB INST-TRB',
    'RFG GBL':         'LAB INST-GBL',
    'RFG GBL-OCT':     'LAB INST-GBL',
    'RFG GBL-RND':     'LAB INST-GBL',
    'RFG HIP-VNT':     'LAB INST-RV',
    'RFG SFT-C':       'LAB INST-SFTC',
    'RFG SFT-I':       'LAB INST-SFTC',
    'RFG SMT':         'LAB INST-SMT',
    'RFG IWS':         'LAB INST-IWS',
    'RFG IWS-HT':      'LAB INST-IWS',
    'RFG IWS-FC':      'LAB INST-IWS',
    'RFG RNB-MEM':     'LAB INST-IWS',
    'RFG VB-SYN':      'LAB INST-UDL',
    'RFG PLY12':       'LAB INST-PLY',
    'RFG PLY58':       'LAB INST-PLY',
    'RFG PLY34':       'LAB INST-PLY',
    'RFG TG34':        'LAB INST-PLY',
    'RFG BRD':         'LAB CARP-HR',
    'RFG STRUCT':      'LAB STR-HR',
    'RFG ROTR':        'LAB CARP-HR',
    'RFG CLIPS':       'LAB INST-CLIPS',
    'RFG FBLK':        'LAB CARP-HR',
    'GTR 5K-AL':       'LAB INST-GTR5',
    'GTR 5K-ST':       'LAB INST-GTR5',
    'GTR 5K-CU':       'LAB INST-GTR5',
    'GTR 6K-AL':       'LAB INST-GTR6',
    'GTR 6K-ST':       'LAB INST-GTR6',
    'GTR 6K-CU':       'LAB INST-GTR6',
    'GTR HR-AL':       'LAB INST-GTR5',
    'GTR HR-CU':       'LAB INST-GTR5',
    'GTR BOX-AL':      'LAB INST-GTR6',
    'CUP IWS-E':       'LAB INST-IWS',
    'CUP DRPE':        'LAB INST-DE',
    'CUP KICK':        'LAB INST-KICK',
    'CUP HC':          'LAB CARP-HR',
    'SPC CRK':         'LAB INST-CHM',
    'SPC DRM':         'LAB DTL-HR',
    'SPC CUP-I':       'LAB DTL-HR',
    'SPC CHM-C':       'LAB INST-CHM',
    'SPC CHM-CR':      'LAB INST-CHM'
  };

  function inferLaborId(item) {
    if (!item) return null;
    // Explicit field on the item always wins
    if (item.laborId) return item.laborId;
    // Per-code override
    if (LABOR_BY_CODE[item.code]) return LABOR_BY_CODE[item.code];
    if (item.costLike && LABOR_BY_CODE[item.costLike]) return LABOR_BY_CODE[item.costLike];
    // Subcategory default
    if (item.sub && LABOR_BY_SUB[item.sub] !== undefined) return LABOR_BY_SUB[item.sub];
    // Category default
    if (item.category && LABOR_BY_SUB[item.category] !== undefined) return LABOR_BY_SUB[item.category];
    // Fallback: no linked labor
    return null;
  }

  // ═════════════════════════════════════════════════════════
  // 5. Quantity formula inference
  //
  // Most items follow a predictable pattern based on their unit
  // and subcategory. Explicit qtyFormula on the item always wins.
  // ═════════════════════════════════════════════════════════

  // Gutter footage: ONE number per job (Jo, 2026-09-25, Draw-tool decision 2).
  // When gutter runs were drawn or measured (guttersLf > 0), those feet size
  // every gutter-footage line. When they were not, eave length stands in, as
  // it always has. Guards follow the same number.
  //
  // This used to be plain 'eaveLf' for 'gutters' and 'guards', while the per-SQ
  // engine (estimate-builder-v2.js calculatePerSq) and its generated line-item
  // scope price gutters from guttersLf. So one job with 81.8 LF of gutter and
  // 120 LF of eave had two gutter footages: 120 LF on its catalog scope lines
  // and 81.8 LF on its per-SQ quote. The measured feet were silently ignored
  // on the catalog side.
  //
  // QTY_BY_SUB.gutters is also the CATEGORY fallback for gutter lines with no
  // table entry of their own (hangers, end caps, miters, splash blocks, the
  // underground drain). Those have always been sized off eaveLf as a stand-in
  // for gutter footage, so they now read the real footage too. An explicit
  // quantity still wins everywhere: a rep's edit, or a template's stated
  // scope such as a 20 LF section repair, is never replaced by house footage.
  // With guttersLf absent, blank, non-numeric or <= 0 (buildContext stores 0
  // for all of them), this evaluates to exactly eaveLf, so estimates without
  // a gutter measurement are unchanged.
  const GUTTER_LF = 'guttersLf > 0 ? guttersLf : eaveLf';

  // Counting rules, version 2 (Joe, 2026-12-25; J-060). Five real supplier
  // orders were compared with what this engine counted
  // (documentation/projects/SUPPLIER-PRICING-SWEEP-2026-11-09.md): hips, rakes
  // and valleys were missing from ridge cap, starter and ice & water. The
  // quantities here stay the MEASURED feet and squares, because an insurance
  // scope bills what is on the roof. Rounding up to whole bundles and rolls is
  // the buy list's job (materials-list.js).
  //
  // An estimate saved under version 1 keeps version 1 when it is reopened
  // (measurements.qtyRules === 1), so a later edit never moves a price the
  // customer already has.
  //
  // Version 3 (2026-12-28): a line picked by hand from the catalog starts from the
  // measurement it is bought by, or at 0 until a quantity is typed. Drywall,
  // ceiling paint and texture started at the whole ROOF's square feet; end caps,
  // miters and splash blocks at one per foot of gutter; valley labor at the eaves.
  // No job template leans on these counts.
  // On an insurance scope, tear-off, steep, height and other labor sold by the square
  // is counted on the MEASURED squares (Joe, 2026-12-28): waste is shingles bought, not
  // roof torn off. Materials keep it. Cash quotes are unchanged.
  //
  // Version 4 (Joe, 2026-12-28): ice & water also goes around every pipe, chimney and
  // skylight, Standard and up, as the package cards say. Economy covers eaves and
  // valleys only; Beyond's whole-deck lines already cover the openings.
  //
  // Version 5 (Joe, 2026-12-28): his crews lay no underlayment under the ice & water at
  // the eaves and in the valleys, so new quotes stop charging for it there. The 6 in
  // the two share along each edge stays (iceUnderSq). NBD's own rule: another company
  // on the CRM says how its crews work.
  // Version 6 (Joe, 2026-12-28) counts what 5 does. An Economy quote made from here on says ice &
  // water goes at the eaves and in the valleys only, which is what it prices (estimate-finalization.js).
  const QTY_RULES = 6;
  // The rules a saved estimate was counted by; anything else reads today's.
  function qtyRulesOf(v) { const n = Number(v); return n >= 1 && n < QTY_RULES && n % 1 === 0 ? n : QTY_RULES; }
  // Square feet of membrane at one opening, as laid, from the makers' sheets:
  //   pipe      a 24 in square (IKO; GAF's least is 20 in)
  //   chimney   a full 36 in roll all round, 5 in of it up the sides (GAF), at 30 x 30 in
  //   skylight  12 in onto the roof and 6 in up, all round (IKO; GAF gives no width), at 2 x 4 ft
  // TAMKO says to use it there and gives no widths.
  const ICE_AT = { pipe: 4, chimney: 55, skylight: 22 };
  // Squares of deck that ice & water covers at the eaves and up the valleys, less the
  // laps: underlayment runs 6 in onto it (GAF; IKO says 4 in), at the top of the eaves
  // and down both sides of a valley, and eave courses lap 3 in. Around pipes, chimneys
  // and skylights the makers put it ON TOP of the underlayment, so nothing comes off there.
  // Never more than the ice & water on the quote. A whole-deck membrane (Beyond) is left
  // alone: Beyond is sold as underlayment over the full deck plus whole-deck ice and water.
  const ICE_BAND = /^(RFG (IWS|IWS-HT|IWS-TAMKO|IWS-GAF-WW|IWS-GAF-SG|RNB-MEM)|CUP IWS-E)$/;
  const ICE_DECK = /^RFG IWS-(TAMKO-)?FC$/;
  // `items` are catalog lines; `qtyOf` counts one of them.
  function iceUnderSq(items, ctx, qtyOf) {
    const own = window.NBDRoofSystems;
    if (ctx.qtyRules < 5 || !(own && own.isPlatform && own.isPlatform()) || items.some((l) => l && ICE_DECK.test(l.code))) return 0;
    const laid = items.reduce((n, l) => n + (l && ICE_BAND.test(l.code) ? qtyOf(l) * (l.code === 'CUP IWS-E' ? 0.03 : 1) : 0), 0);
    const covered = (Math.max(0, ctx.eaveLf) * (2.75 * ctx.iceCourses - 0.25) + Math.max(0, ctx.valleyLf) * 2) / 100;
    return Math.min(covered, laid);
  }
  // The tenth-of-the-roof floor is the eaves and openings together, never on top
  // of them. Then 3 ft of membrane up every valley.
  const ICE_WATER = 'max(sq * 0.10, (eaveLf * 3 * iceCourses + iceOpenSf) / 100) + valleyLf * 3 / 100';
  // One piece per course: 5-5/8 in of exposure.
  const STEP_PIECES = 'Math.ceil(wallLf * 12 / 5.625)';
  const RIDGE_CAP = 'ownHipCap ? ridgeLf : ridgeLf + hipLf';
  // An eave gets one metal: apron when the scope carries it, else drip edge.
  const DRIP_EDGE = 'ownApron ? rakeLf : eaveLf + rakeLf';

  // Version 1, for the lines version 2 changed. Keyed by code, then by sub.
  const _ICE_WATER_1 = 'max(sq * 0.10, eaveLf * 3 / 100)';
  const QTY_RULES_1 = {
    'starter': 'eaveLf', 'ridge': 'ridgeLf', 'drip-edge': 'eaveLf + rakeLf',
    'RFG STPF-AL': 'wallLf', 'RFG STPF-CU': 'wallLf', 'RFG CAP-P': 'sq * 40',
    'RFG IWS': _ICE_WATER_1, 'RFG IWS-HT': _ICE_WATER_1, 'RFG IWS-TAMKO': _ICE_WATER_1,
    'RFG IWS-GAF-WW': _ICE_WATER_1, 'RFG IWS-GAF-SG': _ICE_WATER_1, 'RFG RNB-MEM': _ICE_WATER_1
  };

  // Version 2, for the lines version 3 changed. An estimate saved under 1 or 2 reads these.
  const QTY_RULES_2 = {
    'interior-drywall': 'adjustedSqft', 'interior-paint': 'adjustedSqft', 'interior-texture': 'adjustedSqft',
    'INT DW-S': '1', 'INT DW-M': '1', 'INT PNT-T': '1', 'INT PNT-R': '0',
    'GTR EC': GUTTER_LF, 'GTR MITR': GUTTER_LF, 'GTR SPLASH': GUTTER_LF, 'GTR UND-DR': GUTTER_LF,
    'LAB CHM-D': '1', 'LAB SKY-D': '1', 'LAB VLY-D': 'eaveLf', 'LAB INST-IWS': 'sq * 0.10',
    'RFG BRD': 'adjustedSqft * deckReplacePct', 'RFG FBLK': 'adjustedSqft * deckReplacePct', 'RFG TMETAL': 'eaveLf', 'SFT TG': 'eaveLf',
    'LND FNC-P': '1', 'LND DRV-P': '1', 'LND GDN-P': '1'
  };

  const QTY_BY_SUB = {
    'shingles-3tab':     'sq',
    'shingles-arch':     'sq',
    'shingles-designer': 'sq',
    'shingles-impact':   'sq',
    'shingles-cool':     'sq',
    'metal':             'sq',
    'wood':              'sq',
    'tile':              'sq',
    'slate':             'sq',
    'low-slope':         'sq',
    'underlayment':      'undlSq',
    'starter':           'eaveLf + rakeLf',
    'ridge':             RIDGE_CAP,
    'hip':               'hipLf',
    'drip-edge':         DRIP_EDGE,
    'rake':              'rakeLf',
    'gutter-apron':      'eaveLf',
    'valley':            'valleyLf',
    'flashing':          'wallLf',            // Generic wall-linear flashing
    'ventilation':       'max(1, Math.ceil(adjustedSqft / 300))',
    'decking':           'adjustedSqft * deckReplacePct',
    'fasteners':         'sq',
    'gutters':           GUTTER_LF,
    'downspout':         'stories * 10',      // ~10 LF per story
    'guards':            GUTTER_LF,
    'interior-drywall':  '0',                 // typed: the room, never the roof
    'interior-paint':    '0',
    'interior-texture':  '0',
    'fascia':            'eaveLf + rakeLf',
    'soffit':            'eaveLf',
    'labor-teardown':    'laborSq',
    'labor-install':     'laborSq',
    'labor-overhead':    '1',
    'labor-adder':       'laborSq',
    'disposal':          '1',
    'permits':           '1',
    'warranty':          '1',
    'code-upgrade':      'sq',
    'landscape-protection':'1',
    'emergency':         '1',
    'equipment':         '1'
  };

  const QTY_BY_CODE = {
    // Version 3 (QTY_RULES_2 above has what these were)
    'INT DW-S':        '1',
    'INT DW-M':        '1',
    'INT PNT-T':       '1',
    'GTR EC':          '0',
    'GTR MITR':        '0',
    'GTR SPLASH':      '0',
    'GTR UND-DR':      '0',
    'LAB CHM-D':       'chimneys',
    'LAB SKY-D':       'skylights',
    'LAB VLY-D':       'valleyLf',
    'RFG BRD':         '0',
    'RFG FBLK':        '0',
    'RFG TMETAL':      '0',
    'SFT TG':          '0',                   // square feet; the eave is a length
    'LND FNC-P':       '0',
    'LND DRV-P':       '0',
    'LND GDN-P':       '0',
    // Ridge vents follow ridge length, not per-300-SF rule
    'RFG RIDG-VNT':    'ridgeLf',
    'RFG RIDG-VNT-PL': 'ridgeLf',
    'RFG RIDG-VNT-PR': 'ridgeLf',
    'RFG HIP-VNT':     'hipLf',
    'RFG BFL':         'ridgeLf',
    'RFG SFT-C':       'eaveLf',
    'RFG SFT-I':       'max(1, Math.ceil(eaveLf / 4))',
    'RFG SMT':         'eaveLf',
    // Flashing & penetrations by count
    // Step flashing runs along wall-to-roof intersections. Using
    // ridgeLf + hipLf was a regression — ridge seams use ridge cap
    // and hip seams use hip cap, neither needs step flashing. If
    // wallLf is 0 the line correctly resolves to 0 (no walls, no
    // step flashing). User can still override via the pencil.
    'RFG STPF-AL':     STEP_PIECES,
    'RFG STPF-CU':     STEP_PIECES,
    'RFG CHIM-STD':    'chimneys',
    'RFG CHIM-SAD':    'chimneys',
    'RFG SKY-STD':     'skylights',
    'RFG SKY-CUS':     'skylights',
    'RFG PIPE-STD':    'pipes',
    'RFG PIPE-LD':     'pipes',
    'RFG PIPE-RTR':    'pipes',
    'RFG KICK':        'max(1, structures)',
    // Ventilation rules
    'RFG VNT-FLOW':    '2',                                  // Joe's vent plan (roof-systems.js)
    'RFG VNT-ROTO':    '1',
    'RFG BOX-STD':     'max(1, Math.ceil(adjustedSqft / 300))',
    'RFG BOX-PRE':     'max(1, Math.ceil(adjustedSqft / 300))',
    'RFG PWR':         '1',
    'RFG SOLAR':       '1',
    'RFG TURB':        'max(1, Math.ceil(adjustedSqft / 600))',
    'RFG TURB14':      'max(1, Math.ceil(adjustedSqft / 800))',
    'RFG GBL':         '2',
    'RFG GBL-OCT':     '2',
    'RFG GBL-RND':     '2',
    'RFG CUP':         '1',
    // Underlayment specifics
    'RFG IWS':         ICE_WATER, // 10% of sq OR the eave courses, plus the valleys
    // Same eave band for the other ice & water / ice barrier variants. With no
    // entry they fell through QTY_BY_SUB.underlayment = 'sq' and billed the
    // WHOLE deck — in the Best template the IWS slot defaults to IWS-HT, so the
    // default doubled the deck coverage and the brand toggle to RFG IWS swung
    // the quantity ~10x (CRM audit 2026-11-06, OR-F06 / ED-F03).
    'RFG IWS-HT':      ICE_WATER, // high-temp: valleys/penetrations, not the deck
    'RFG IWS-TAMKO':   ICE_WATER, // TAMKO Moisture Guard
    'RFG IWS-GAF-WW':  ICE_WATER, // GAF WeatherWatch
    'RFG IWS-GAF-SG':  ICE_WATER, // GAF StormGuard
    'RFG RNB-MEM':     ICE_WATER, // rain & ice barrier: eaves, valleys, penetrations
    'RFG IWS-FC':      'sq',                                // full coverage
    'RFG IWS-TAMKO-FC': 'sq',                               // Moisture Guard over the whole deck (Beyond)
    // Decking replacement
    'RFG OSB716':      'adjustedSqft * deckReplacePct',
    'RFG OSB12':       'adjustedSqft * deckReplacePct',
    'RFG OSB58':       'adjustedSqft * deckReplacePct',
    'RFG PLY12':       'adjustedSqft * deckReplacePct',
    'RFG PLY58':       'adjustedSqft * deckReplacePct',
    'RFG PLY34':       'adjustedSqft * deckReplacePct',
    // H-clips — ~2 per linear foot of eave (typical spacing)
    'RFG CLIPS':       'eaveLf * 2',
    // Structural — manual entry
    'RFG STRUCT':      '0',
    'RFG ROTR':        '0',
    // Hurricane clips — ~1 per rafter, roughly eaveLf / 1.5
    'CUP HC':          'Math.max(10, Math.ceil(eaveLf / 1.5))',
    'CUP IWS-E':       'eaveLf',
    'CUP DRPE':        'eaveLf + rakeLf',
    'CUP KICK':        'max(1, structures)',
    'CUP VNT-R':       '1',
    'CUP FNR':         'sq',
    'CUP DCK-R':       'adjustedSqft',
    'CUP RB':          'adjustedSqft',
    // Tear-off labor lines (scale by layers)
    'LAB TO1':         'laborSq',
    'LAB TO2':         'laborSq',
    'LAB TO3':         'laborSq',
    'LAB TO-TL':       'laborSq',
    'LAB TO-MT':       'laborSq',
    'LAB TO-WD':       'laborSq',
    'LAB TO-SL':       'laborSq',
    // Adders apply per SQ
    'LAB ADR-2S':      'stories > 1 ? laborSq : 0',
    'LAB ADR-SS':      'pitch >= 8 ? laborSq : 0',
    'LAB ADR-VS':      'pitch >= 12 ? laborSq : 0',
    'LAB ADR-CU':      'cutUpRoof ? laborSq : 0',
    'LAB ADR-WK':      '0',        // Manual toggle
    'LAB ADR-OT':      '0',        // Manual hours
    // Overhead / docs — 1 per job
    'LAB MOB':         '1',
    'LAB DEMOB':       '1',
    'LAB JSP':         '1',
    'LAB CLN-M':       '1',
    'LAB PHOTO':       '1',
    'LAB WALK':        '1',
    'LAB SUP':         '1',
    // Emergency — manual
    'LAB WATR-D':      '0',
    'LAB TREE-R':      '0',
    // Detail hourly — manual
    'LAB DTL-HR':      '0',
    'LAB CARP':        '0',
    'LAB STR':         '0',
    'LAB BND-M':       '0',
    'LAB INST-SH':     'laborSq',
    'LAB INST-MT':     'laborSq',
    'LAB INST-MB':     'laborSq',
    'LAB INST-IWS':    ICE_WATER,   // the same squares as the ice & water it lays
    'LAB INST-FL':     'wallLf',
    'LAB INST-RC':     'ridgeLf + hipLf',
    'LAB INST-DE':     'eaveLf + rakeLf',
    // Disposal — based on job size
    'DSP 10YD':        'sq <= 15 ? 1 : 0',
    'DSP 20YD':        'sq > 15 && sq <= 25 ? 1 : 0',
    'DSP 30YD':        'sq > 25 && sq <= 40 ? 1 : 0',
    'DSP 40YD':        'sq > 40 ? 1 : 0',
    'DSP HAUL':        '0',
    'DSP DBR-H':       '0',
    'DSP TARP':        '0',
    'DSP OVER':        '0',
    // Fasteners
    'RFG NAIL-C':      'sq',
    'RFG NAIL-CAP':    'undlSq',   // caps hold the underlayment
    'RFG NAIL-R':      'sq',
    'RFG NAIL-LUMA':   'sq',
    'RFG NAIL-SS':     'sq',
    'RFG SCRW-M':      'sq * 80',   // ~80 screws per SQ for metal
    'RFG CAP-P':       'undlSq * 100'   // 12 in on the laps, 24 in in the field: a box of 2,000 per 20 SQ
  };

  // Labor for a second story, a steep pitch or a cut-up roof. A preset or a
  // template loads these with autoCharge set; one that does not apply to the
  // roof is left out of the lines (never a "0 SQ" row on the customer's or the
  // insurer's paper) and comes back when the pitch or stories change.
  const HEIGHT_PITCH = ['LAB ADR-2S', 'LAB ADR-SS', 'LAB ADR-VS', 'LAB ADR-CU'];

  // Tear-off labor is a line per layer count. The typed layers pick the line, so
  // a second layer is paid for on a scope priced by its lines (insurance, or cash
  // by line) as it already was on a package price (2026-12-28). Never fewer
  // layers than the scope was written for.
  const TEAR_OFF = ['LAB TO1', 'LAB TO2', 'LAB TO3'];
  function tearOffCode(code, layers) {
    const at = TEAR_OFF.indexOf(code);
    if (at === -1) return code;
    const n = Math.min(3, Math.max(1, Math.floor(Number(layers)) || 1));
    return TEAR_OFF[Math.max(at, n - 1)];
  }

  // The dumpster this roof needs: the one size whose own count is not zero.
  const DUMPSTERS = ['DSP 10YD', 'DSP 20YD', 'DSP 30YD', 'DSP 40YD'];
  function dumpsterCode(measurements) {
    const ctx = buildContext(measurements || {});
    return DUMPSTERS.find((c) => calcQuantity(QTY_BY_CODE[c], ctx) > 0) || DUMPSTERS[0];
  }

  // rules: 1 = the counts an older saved estimate was quoted with.
  function inferQtyFormula(item, rules) {
    if (!item) return '0';
    if (item.qtyFormula) return item.qtyFormula;
    if (rules === 1) {
      const old = QTY_RULES_1[item.code] || (!QTY_BY_CODE[item.code] && QTY_RULES_1[item.sub]);
      if (old) return old;
    }
    if (rules === 1 || rules === 2) {
      const old = QTY_RULES_2[item.code] || (!QTY_BY_CODE[item.code] && QTY_RULES_2[item.sub]);
      if (old) return old;
    }
    if (QTY_BY_CODE[item.code]) return QTY_BY_CODE[item.code];
    if (item.sub && QTY_BY_SUB[item.sub]) return QTY_BY_SUB[item.sub];
    if (item.category && QTY_BY_SUB[item.category]) return QTY_BY_SUB[item.category];
    // Default by unit
    if (item.unit === 'SQ') return 'sq';
    if (item.unit === 'LF') return 'eaveLf';
    if (item.unit === 'SF') return 'adjustedSqft';
    if (item.unit === 'EA') return '1';
    if (item.unit === 'JOB') return '1';
    if (item.unit === 'DAY') return '1';
    if (item.unit === 'HR') return '0';
    return '0';
  }

  // ═════════════════════════════════════════════════════════
  // 6. Line item resolver — takes a catalog item + measurements
  //    and returns a fully-resolved line ready for rollup.
  // ═════════════════════════════════════════════════════════

  function resolveLineItem(item, measurements, opts) {
    opts = opts || {};
    const context = measurements && measurements.__resolved ? measurements : buildContext(measurements);
    const tier = opts.tier || 'better';
    if (tier === 'economy') context.iceOpenSf = 0;   // Economy: eaves and valleys only

    // 1. Quantity — per-line override wins over formula. This is how
    //    the V2 Builder supports "Edit qty" on each scope item, and
    //    how presets that carry baked-in quantities (e.g. a tiny
    //    patch) can bypass the measurement-based formulas entirely.
    //    Override must be a finite non-negative number; anything else
    //    falls back to the formula path so we never silently NaN.
    const formula = item.qtyFormula || inferQtyFormula(item, context.qtyRules);
    let quantity;
    const rawOverride = (item._qtyOverride != null ? item._qtyOverride : item.qtyOverride);
    const numOverride = Number(rawOverride);
    if (rawOverride !== undefined && rawOverride !== null && rawOverride !== '' && Number.isFinite(numOverride) && numOverride >= 0) {
      quantity = numOverride;
    } else {
      quantity = calcQuantity(formula, context);
    }
    // Billed by the whole square (job-templates.js lowSlopeAllIn, Joe 2026-12-31): up to
    // the next one, and the line says so. A hundredth of a square is measuring noise.
    const own = Math.round(quantity * 100) / 100;
    if (item.wholeSq === true && own > 0) quantity = Math.ceil(own);

    // 2. Material cost — explicit cost wins, otherwise lookup via materialId
    let matCostPerUnit;
    let matSource = null;
    if (item.materialCost != null) {
      matCostPerUnit = Number(item.materialCost);
      matSource = 'explicit';
    } else if (item.materialId) {
      const mat = resolveMaterial(item.materialId, tier);
      if (mat) {
        matCostPerUnit = mat.cost;
        matSource = 'NBD_PRODUCTS:' + item.materialId;
      } else {
        matCostPerUnit = 0;
      }
    } else {
      matCostPerUnit = 0;
    }

    // 3. Labor cost — explicit cost wins, otherwise lookup via laborId
    let labCostPerUnit;
    let labSource = null;
    const laborId = item.laborId || inferLaborId(item);
    if (item.laborCost != null) {
      labCostPerUnit = Number(item.laborCost);
      labSource = 'explicit';
    } else if (laborId) {
      const lab = resolveLabor(laborId);
      if (lab) {
        labCostPerUnit = lab.rate;
        labSource = 'NBD_LABOR:' + laborId;
      } else {
        labCostPerUnit = 0;
      }
    } else {
      labCostPerUnit = 0;
    }

    // 4. Roll up
    const materialTotal = quantity * matCostPerUnit;
    const laborTotal    = quantity * labCostPerUnit;
    const lineTotal     = materialTotal + laborTotal;
    // What the company really pays (catalog-costs.js buyCosts, 2026-12-27), used for
    // the margin and never for the price. Only beside the cost it was saved for.
    const buy = Number(item.buyCost);
    const buyCostPerUnit = (item.buyCost != null && Number.isFinite(buy) && buy > 0 && Number(item.buyBasis) === matCostPerUnit) ? buy : null;

    return Object.assign({
      code:           item.code,
      name:           item.wholeSq === true && quantity !== own ? item.name + ', rounded up from ' + own + ' squares including waste' : item.name,
      description:    item.description || item.desc || '',
      category:       item.category,
      subcategory:    item.sub,
      unit:           item.unit,
      quantity:       quantity,
      qtyFormula:     formula,
      qtyOverridden:  (rawOverride !== undefined && rawOverride !== null && rawOverride !== '' && Number.isFinite(numOverride) && numOverride >= 0),
      materialCostPerUnit: matCostPerUnit,
      laborCostPerUnit:    labCostPerUnit,
      unitCost:       matCostPerUnit + labCostPerUnit,
      materialTotal:  materialTotal,
      laborTotal:     laborTotal,
      lineTotal:      lineTotal,
      laborId:        laborId,
      materialId:     item.materialId || null,
      matSource:      matSource,
      labSource:      labSource,
      // PRESENTATION ONLY — the engine never reads it back and no math above
      // branches on it. It marks a line whose cost basis this tenant has not
      // set (job-template custom items whose catalogCosts/{companyId}.jtCosts
      // entry is missing), so the UI can render "—" rather than "$0.00".
      // The line still carries an EXPLICIT materialCost/laborCost of 0, which
      // is what keeps labSource 'explicit' and stops inferLaborId (computed at
      // :803, BEFORE the laborCost != null test) resolving a public NBD_LABOR
      // rate for it. See docs/pro/js/job-templates.js:customLineItem.
      costUnset:      !!item.costUnset,
      tier:           item.tier || tier,
      codeRefs:       item.codeRefs || {},
      reason:         item.reason || '',
      insuranceDefault: !!item.insuranceDefault,
      requiresPhoto:    !!item.requiresPhoto,
      // A fixed CUSTOMER price per unit, O&P included (catalog 'MAT DEL',
      // 2026-09-27). null = the usual cost-plus retail. resolveEstimate reads it.
      fixedRetail:    (item.fixedRetail != null && item.fixedRetail !== '' && Number.isFinite(Number(item.fixedRetail)) && Number(item.fixedRetail) >= 0)
        ? Number(item.fixedRetail) : null,
      tags:           item.tags || []
    }, item.wholeSq === true ? { wholeSq: true } : {}, item.inRepair ? { inRepair: item.inRepair } : {}, buyCostPerUnit === null ? {} : { buyCostPerUnit: buyCostPerUnit });
  }

  // ═════════════════════════════════════════════════════════
  // 7. Full estimate rollup — takes a list of line items +
  //    measurements + settings (OH&P, tax, minimum job) and
  //    returns the complete breakdown.
  // ═════════════════════════════════════════════════════════

  function resolveEstimate(lineItems, measurements, settings) {
    settings = settings || {};
    const context = buildContext(measurements);
    context.__resolved = true;
    (lineItems || []).forEach(l => {
      if (l && l.sub === 'hip') context.ownHipCap = 1;
      if (l && l.sub === 'gutter-apron') context.ownApron = 1;
    });

    const tier = settings.tier || 'better';
    const mode = settings.mode || 'cash';
    if (mode === 'insurance' && context.qtyRules >= 3) context.laborSq = context.rawSqft / 100;
    const overheadPct = Number(settings.overheadPct != null ? settings.overheadPct : 0.10);
    const profitPct   = Number(settings.profitPct != null ? settings.profitPct : 0.10);
    const materialMarkupPct = Number(settings.materialMarkupPct != null ? settings.materialMarkupPct : 0.25);
    // A minimum job charge is an OPT-IN business rule, not a default.
    //
    // This used to fall back to 2500 whenever the caller passed nothing — and
    // most callers pass nothing, because job-templates.js only sets
    // settings.minJobCharge when a template explicitly carries one
    // (job-templates.js:1009) and estimate-v2-ui.js only forwards
    // state.minJobCharge when it is non-null (state default: null).
    //
    // The result: a scope that never asked for a floor got one anyway. A
    // $555 pipe-boot repair priced out at $2,500, which is not a rounding
    // problem — it is a quote no homeowner accepts, on a business whose own
    // rate card has invoiced $125 and $225 jobs.
    //
    // The presets that genuinely want a floor set it themselves and still do:
    // 'small-repair' 2500, 'shingle-patch' 500 ("a trip charge, not a
    // job-level min"). The per-SQ replacement engine in estimate-builder-v2.js
    // keeps its own MIN_JOB_CHARGE default untouched — an undersized ROOF
    // REPLACEMENT is the case the floor was designed for, and that path is
    // where it still applies.
    const minJobCharge = Number(settings.minJobCharge != null ? settings.minJobCharge : 0);
    const roundTo      = Number(settings.roundTo || 25);

    context.undlSq = Math.max(0, context.sq - iceUnderSq(lineItems || [], context, (l) => resolveLineItem(l, context, { tier, mode }).quantity));

    // Resolve each line
    const autoCodes = (lineItems || []).filter(l => l && l.autoCharge && !l.includedInPackage).map(l => l.code);
    const resolved = (lineItems || []).map(item => {
      const line = resolveLineItem(item, context, { tier, mode });
      const idle = item && item.autoCharge && !line.qtyOverridden;
      return (idle && (context.qtyRules === 1 || !(line.quantity > 0))) ? null : line;
    }).filter(Boolean);

    // Roll up totals — and stamp each line's RETAIL price alongside its cost
    // basis. Material carries the shop markup; labor is priced as-is (its
    // margin comes through O&P), so Σ retailTotal == retailBeforeOHP exactly.
    // Customer-facing consumers (invoice items, server-rendered quote, saved
    // rows) must read retailTotal/retailPerUnit — lineTotal is the INTERNAL
    // cost and printing it exposes the margin (money-math sweep 2026-07-18).
    //
    // A line with a FIXED customer price (fixedRetail — catalog 'MAT DEL',
    // $150 per job, Jo 2026-09-27) is the one exception to cost-plus: its
    // row carries fixedRetail / (1 + overhead + profit), so once the O&P rows
    // are added it foots to exactly fixedRetail, whatever the markup ladder.
    // Its COST still counts in materialCost / hardCost — the margin report
    // books what the trip costs, not what is charged. The identity
    // Σ retailTotal == retailBeforeOHP still holds (materialRetail is derived
    // from it below).
    let materialCost = 0;
    let buyDiff = 0;           // Σ (what the company pays - the cost the price is built on)
    let laborCost = 0;
    let retailSum = 0;
    let fixedCents = 0;        // Σ fixed customer prices, in cents
    let variableRetail = 0;    // Σ retail of the other lines, before O&P
    let hasFixed = false;
    const ohpFactor = 1 + overheadPct + profitPct;
    resolved.forEach(line => {
      materialCost += line.materialTotal;
      if (line.buyCostPerUnit != null) buyDiff += line.quantity * (line.buyCostPerUnit - line.materialCostPerUnit);
      laborCost    += line.laborTotal;
      if (line.fixedRetail != null && ohpFactor > 0) {
        line.retailPerUnit = line.fixedRetail / ohpFactor;
        line.retailTotal   = line.quantity * line.fixedRetail / ohpFactor;
        fixedCents += Math.round(line.quantity * line.fixedRetail * 100);
        hasFixed = true;
      } else {
        line.retailPerUnit = line.materialCostPerUnit * (1 + materialMarkupPct) + line.laborCostPerUnit;
        line.retailTotal   = line.materialTotal * (1 + materialMarkupPct) + line.laborTotal;
        variableRetail += line.retailTotal;
      }
      retailSum += line.retailTotal;
    });

    // materialCost stays the basis the prices are built on. The margin books what the
    // company pays: hardCost, margin and internal.materialCost carry it.
    const materialPaid   = materialCost + buyDiff;
    const hardCost       = materialPaid + laborCost;
    // The rollup is in whole cents (repo sweep 2026-11-17, L6), as
    // estimate-builder-v2.js calculateLineItem already is: the float version
    // printed an insurance scope whose Line Item Total + Overhead + Profit
    // missed its own Subtotal by a cent. retailBeforeOHP is rounded once, and
    // overhead, profit and tax are each rounded to the cent on that basis.
    const retailCents    = Math.round(retailSum * 100);
    const retailBeforeOHP = retailCents / 100;
    const materialRetail = retailBeforeOHP - laborCost;

    const overheadCents = Math.round(retailCents * overheadPct);
    let profitCents     = Math.round(retailCents * profitPct);
    // A fixed-price line is back-solved through O&P above, and rounding
    // retail, overhead and profit each to the cent can leave the subtotal a
    // cent or two over the fixed price ($12,350 package -> $12,350.01). Once
    // the total rounds UP to the next step, that penny would quote $12,375.
    // So the profit absorbs the penny and the subtotal foots to the fixed
    // price exactly, as promised above. Only estimates with a fixed-price line
    // can move, and only by up to 2 cents of profit.
    if (hasFixed) {
      const footCents = fixedCents + Math.round(variableRetail * 100 * ohpFactor);
      const drift = footCents - (retailCents + overheadCents + profitCents);
      if (drift !== 0 && Math.abs(drift) <= 2) profitCents += drift;
    }
    const subtotalCents = retailCents + overheadCents + profitCents;
    let overhead = overheadCents / 100;
    let profit   = profitCents / 100;
    const subtotal = subtotalCents / 100;

    // O&P in the line prices (2026-12-17, game plan row 20): an explicit,
    // per-estimate choice (settings.ohpInPrices === true) that prints no
    // Overhead & Profit line. The O&P is spread over the lines in proportion
    // to their retail price, in whole cents, the last cent going to the
    // largest remainders, so Σ retailTotal == subtotal exactly. Subtotal, tax
    // and total are computed above and do not move; the cost basis and the
    // margin do not move either. Overhead / profit read $0 from here on, so
    // every customer surface that adds an O&P row when it is > 0 adds none;
    // the amount carried in the prices is kept as ohpInPricesAmount for the
    // Internal View. Off (the default) = today's Line Item Total → +O&P ladder.
    let ohpInPrices = false;
    let ohpInPricesAmount = 0;
    let retailAnchor = retailBeforeOHP;
    if (settings.ohpInPrices === true && (overheadCents + profitCents) > 0 && retailSum > 0
        && resolved.length && resolved.every(line => Number(line.retailTotal) >= 0)) {
      const shares = resolved.map((line, i) => {
        const exact = subtotalCents * (Number(line.retailTotal) || 0) / retailSum;
        return { i, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
      });
      let left = subtotalCents - shares.reduce((s, x) => s + x.floor, 0);
      shares.slice().sort((a, b) => (b.rem - a.rem) || (a.i - b.i)).forEach(x => {
        if (left > 0) { x.floor += 1; left -= 1; }
      });
      shares.forEach(x => {
        const line = resolved[x.i];
        const qty = Number(line.quantity) || 0;
        line.retailTotal   = x.floor / 100;
        line.retailPerUnit = qty > 0 ? x.floor / 100 / qty : x.floor / 100;
        line.ohpInPrice    = true;
      });
      ohpInPrices = true;
      ohpInPricesAmount = (overheadCents + profitCents) / 100;
      overhead = 0;
      profit = 0;
      retailAnchor = subtotal;
    }

    // Tax (insurance hides tax).
    // Tax rates come from (in priority order):
    //   1. settings.countyTax — explicitly passed by caller
    //   2. EstimateBuilderV2 live settings — fallback for UI flows
    //      that don't pass countyTax through
    //   3. settings.fallbackTaxRate or 7% — last resort
    // getCountyTaxMap (county-jurisdiction settings, 2026-07-29) is the
    // jurisdictions-overlaid map (loadSettings().countyTax + the tenant's
    // customJurisdictions); prefer it when the loaded engine exports it and
    // keep the plain loadSettings read as the fallback for older stubs.
    const countyTaxMap = (settings.countyTax && typeof settings.countyTax === 'object')
      ? settings.countyTax
      : (window.EstimateBuilderV2
          ? (typeof window.EstimateBuilderV2.getCountyTaxMap === 'function'
              ? (window.EstimateBuilderV2.getCountyTaxMap() || {})
              : (window.EstimateBuilderV2.loadSettings().countyTax || {}))
          : {});
    // Blank-county fallback. Two bugs lived on this line:
    //   1. `settings.fallbackTaxRate || 0.07` swallowed an explicit 0, so a
    //      tenant that owes NO sales tax still got 7% — phantom tax on
    //      customer-facing paper.
    //   2. No caller passes fallbackTaxRate (estimate-v2-ui and job-templates
    //      send only {tier, mode, county}), so the tenant's company-wide rate
    //      never reached this path at all: the per-SQ quote used 9.25% while
    //      the catalog / Job-Template scope for the same customer used 7%.
    // Resolve it the same way the county map is resolved — from the engine.
    const _fbSetting = (settings.fallbackTaxRate != null && settings.fallbackTaxRate !== '' && Number.isFinite(Number(settings.fallbackTaxRate)))
      ? Number(settings.fallbackTaxRate)
      : null;
    const _fbTenant = (_fbSetting == null
      && typeof window !== 'undefined' && window.EstimateBuilderV2
      && typeof window.EstimateBuilderV2.getFallbackTaxRate === 'function')
      ? Number(window.EstimateBuilderV2.getFallbackTaxRate())
      : null;
    const fallbackRate = (_fbSetting != null) ? _fbSetting
      : (Number.isFinite(_fbTenant) ? _fbTenant : 0.07);
    // No sales tax on this estimate (2026-12-17, game plan row 20): an
    // explicit per-estimate choice, settings.noSalesTax === true. Off (the
    // default) keeps the county / tenant rate, so no saved total moves.
    const noSalesTax = settings.noSalesTax === true;
    const taxRate = (mode === 'insurance' || noSalesTax)
      ? 0
      : settings.stateTaxRate != null ? Number(settings.stateTaxRate)   // the job's state (estimate-builder-v2.js stateTaxFor)
      : (countyTaxMap[settings.county || ''] != null
          ? Number(countyTaxMap[settings.county])
          : fallbackRate);
    const taxCents = Math.round(subtotalCents * taxRate);
    const tax = taxCents / 100;

    // Round UP to the next step, in cents (Joe, 2026-12-20): nearest-step
    // rounding quoted $775 on a $780.12 subtotal. An exact multiple stays.
    // A full gutter job at the company's all-in prices (gutter-sub-plus.js) is the sum of
    // its lines, to the cent, while nothing but gutter work is priced beside it (Lincoln, 2026-12-30).
    const onlyGutterJob = resolved.some(l => /^JT GUTTER-JOB/.test(l.code || ''))
      && resolved.every(l => /^(JT GUTTER-(JOB|MIN)|GTR |DSP |RFG GAPR)/.test(l.code || '') || !(Number(l.retailTotal) > 0));
    const roundToCents = onlyGutterJob ? 1 : Math.round(roundTo * 100) || 2500;
    let total = (Math.ceil((subtotalCents + taxCents) / roundToCents) * roundToCents) / 100;

    let minJobApplied = false;
    if (total < minJobCharge) {
      total = minJobCharge;
      minJobApplied = true;
    }

    const margin = total - hardCost;
    const marginPct = total > 0 ? (margin / total) * 100 : 0;

    return Object.assign({
      method: 'line-item',
      context,
      tier,
      mode,
      lines: resolved,
      lineCount: resolved.length,
      materialCost,
      materialRetail,
      laborCost,
      hardCost,
      retailBeforeOHP: retailAnchor,
      overhead,
      overheadPct,
      profit,
      profitPct,
      materialMarkupPct,
      subtotal,
      taxRate,
      tax,
      total,
      minJobApplied,
      minJobCharge,
      // How many resolved lines carry no tenant cost basis. Additive and
      // presentation-only — nothing above reads it, so Σ retailTotal ==
      // retailBeforeOHP still holds and no downstream consumer
      // (estimate-finalization, estimate-supplement, invoice-pipeline,
      // profit-tracker) sees a shape change. It exists so a caller can say
      // "3 items need a cost" without re-walking lines[].
      costUnsetCount: resolved.reduce(function (n, l) { return n + (l.costUnset ? 1 : 0); }, 0),
      internal: {
        materialCost: materialPaid,
        laborCost,
        hardCost,
        margin,
        marginPct
      }
    },
    // The two per-estimate choices (2026-12-17) are stamped only when on, so
    // an estimate that did not ask for either keeps exactly today's shape.
    ohpInPrices ? { ohpInPrices: true, ohpInPricesAmount: ohpInPricesAmount } : {},
    noSalesTax ? { noSalesTax: true } : {},
    onlyGutterJob ? { roundTo: 0.01 } : {},
    // Every height / pitch line loaded, on the estimate or not (a saved
    // estimate keeps the list; one inside a roof package price is not billed).
    autoCodes.length ? { autoCodes: autoCodes } : {});
  }

  // ═════════════════════════════════════════════════════════
  // 8. Packaging / ordering unit converter
  //
  // When Joe needs to place an order, each line item's selling
  // unit (SQ, LF, EA) converts to the vendor's packaging unit
  // (Box, Bundle, Roll, etc.) so the purchase order is in the
  // quantities suppliers actually ship.
  // ═════════════════════════════════════════════════════════

  function convertToOrderingUnit(item, quantity, materialInfo) {
    // Try to pull packaging from the item itself first
    const pack = (item && item.packaging) || (materialInfo && materialInfo.packaging);
    if (!pack) {
      return { qty: quantity, unit: item.unit, converted: false };
    }

    const coverage = Number(pack.coverage);
    if (!coverage || coverage <= 0) {
      return { qty: quantity, unit: item.unit, converted: false };
    }

    const boxes = Math.ceil(quantity / coverage);
    return {
      qty: boxes,
      unit: pack.unit || 'Box',
      converted: true,
      perUnit: coverage,
      costPerUnit: pack.costPerBox || null,
      totalCost: pack.costPerBox ? boxes * pack.costPerBox : null
    };
  }

  // ═════════════════════════════════════════════════════════
  // Public API
  // ═════════════════════════════════════════════════════════
  // What an insurance scope's eave ice & water line leaves out, for the rep to
  // read; '' when nothing does. It changes no quantity and blocks nothing.
  // Kentucky houses need no ice barrier: Dept. of Housing, Buildings and
  // Construction, Formal Interpretation 2021-1, on 2018 KRC Table R301.2(1).
  // documentation/audit/WHOLE-ROOF-COUNTS-2026-12-25.md
  function eaveIceNote(lines, measurements, opts) {
    opts = opts || {};
    if (!opts.insurance) return '';
    const m = measurements || {}, ctx = buildContext(m);
    if (ctx.qtyRules === 1 || !(ctx.eaveLf > 0)) return '';
    if (!(lines || []).some(l => l && !l.qtyOverridden && /iceCourses/.test(l.qtyFormula || ''))) return '';
    if (opts.kentucky) {
      return ctx.iceCourses > 1
        ? 'Kentucky’s residential code doesn’t require ice and water at the eaves, so the extra eave rows here aren’t a code item. Clear the eave overhang to count one row.'
        : 'Kentucky’s residential code doesn’t require ice and water at the eaves. This counts one 3 ft row; don’t bill it as a code item.';
    }
    return Number(m.eaveOverhangIn) > 0 ? ''
      : 'Eave overhang is blank, so this counts one 3 ft row of ice and water. Measure it and type it in: Ohio’s code may need a second row.';
  }

  window.EstimateLogic = {
    eaveIceNote,
    MEASUREMENT_VARS,
    LABOR_BY_SUB,
    LABOR_BY_CODE,
    QTY_BY_SUB,
    QTY_BY_CODE,
    QTY_RULES,
    ICE_AT,
    iceUnderSq,
    TEAR_OFF: TEAR_OFF.slice(),
    tearOffCode,
    DUMPSTERS: DUMPSTERS.slice(),
    dumpsterCode,
    HEIGHT_PITCH,

    buildContext,
    calcQuantity,
    resolveMaterial,
    resolveLabor,
    inferLaborId,
    inferQtyFormula,
    resolveLineItem,
    resolveEstimate,
    convertToOrderingUnit
  };

  console.log('[EstimateLogic] 3-catalog linked engine ready.');
})();
