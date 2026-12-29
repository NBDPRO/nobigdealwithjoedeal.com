/**
 * tests/system-plus-standard-and-up-2026-10-05.test.js
 *
 * GAF System Plus is "Standard and up" (Jo, 2026-10-05). For the CRM: "Built
 * into tier prices — Standard, Preferred and Elite include System Plus with no
 * separate line. Prices stay as they are and the warranty text says System
 * Plus." Economy does not get it; Beyond (TAMKO HailGuard) does not either.
 *
 * Before this change the CRM sold System Plus as a $370-cost line
 * (WAR SYSP-GAF, $285 material + $85 labor) tagged Elite-only, carried by two
 * default job templates (jt_fr_asphalt_best, jt_sp_designer_shingle_full) as
 * an "optional" line that was in fact priced in by default (resolveSelection
 * only skips a line the rep unticks). Jo approved folding that cost into the
 * templates' other lines so every customer total stays exactly the same. It
 * now rides in LAB JSP-SYS, a per-JOB composite of LAB JSP + WAR SYSP-GAF whose
 * cost find() sums through the tenant's own cost book.
 *
 * Pins:
 *   UPDATED 2026-12-25 (Joe OK'd the counting fix, J-060): the engine counts hips, rakes, valleys, steep and
 *      two-story labor now, so this file prices with the counts the values were captured under
 *      (measurements.qtyRules 1, what a saved estimate reopens with). No value below changed, which also proves
 *      an older estimate keeps its price. Today's counts are pinned in whole-roof-counts-2026-12-25.test.js.
 *   UPDATED 2026-12-22 (Joe, "Use all six picks": LumaNails on Elite and Beyond): 198 values with the Best asphalt
 *      template moved by its nail line alone (RFG NAIL-R -> RFG NAIL-LUMA). No cash total moved: the package
 *      rate prices it. A Best insurance scope is $50 to $100 lower. The default shingle is now GAF Timberline
 *      UHDZ, priced as the line it replaced, so it moves nothing.
 *   UPDATED 2026-12-20 (Joe, "always round UP to the next $25"): 162 of the values
 *      below moved by the total alone (the first number), up to the next $25; every
 *      cost, material, labor and pre-O&P figure is unchanged. Re-pinned 2026-12-22 on
 *      top of main's per-tier template pricing (#3543): e.g. cash Better at default
 *      measurements $17,600 -> $17,625.
 *   UPDATED 2026-11-06 (CRM audit OR-F06, MONEY/LOGIC PR #2941, Jo OK 2026-11-09): 198 of the 390
 *      values below, every selection that includes the Best asphalt template,
 *      moved because RFG IWS-HT stopped billing ice & water over the WHOLE deck
 *      (eave band now, like RFG IWS). Best at default measurements: $24,125 ->
 *      $20,275. Every other value is unchanged; the fold this test protects is
 *      untouched.
 *   UPDATED 2026-12-19 (Joe's locked pricing, PR #3543): 180 of the 390 values moved for two reasons only.
 *      (a) The jt_fr_* roof templates are priced on the per-square tier rates on a cash job, so every cash
 *      selection with Best or Better asphalt now totals by tier. (b) The low-pitch waste floor is 1.15, so the
 *      default measurements (waste 1.12 -> 1.15) moved every default-measurement value a little. The fold
 *      itself is untouched: the line-priced copies (Designer, and every insurance scope) still total the same
 *      at every tier.
 *   1. TOTALS ARE BYTE-IDENTICAL. BASELINE below was captured from the code on
 *      origin/main BEFORE this change (c10facd8): five template selections
 *      (incl. two merged ones) × three measurement sets × cash/insurance × all
 *      five tiers, with and without a tenant cost book that re-prices both
 *      folded lines; the insert-into-V2 path; and the per-SQ + line-item V2
 *      tier engines. Each value is total plus hard cost / material / labor /
 *      retail-before-O&P in CENTS, so a total that "rounds back" to the same
 *      $25 still fails if the money underneath moved.
 *   2. NO $370 SYSTEM PLUS LINE: no default template carries WAR SYSP-GAF, no
 *      default template resolves to a System Plus line, the composite carries
 *      no published figure of its own and always equals its components.
 *   3. WARRANTY TEXT: Standard/Preferred/Elite say "GAF System Plus warranty
 *      included" (config sentence, blurb, every fallback copy, the V2 tier
 *      cards, the warranty certificates, the agent rules reference); Economy
 *      and Beyond never do; another company never inherits the claim.
 *   4. NOT WORKMANSHIP: System Plus is described as GAF's manufacturer
 *      warranty, never as a workmanship warranty.
 *
 * Run: node tests/system-plus-standard-and-up-2026-10-05.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'docs', 'pro', 'js');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  \u2713 ' + label); passed++; }
  else { console.log('  \u2717 ' + label + (detail ? ' \u2014 ' + detail : '')); failed++; fails.push(label); }
}
function section(t) { console.log('\n' + t); }

// Strip // and /* */ comments so a guard never matches its own explanation.
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

// ═══════════════════════════════════════════════════════════════════
// The browser estimate stack, booted in a vm (same order as the app).
// ═══════════════════════════════════════════════════════════════════
const STACK = ['estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js',
  'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js',
  'job-templates-data.js', 'job-templates.js'];
function boot(book, root) {
  const win = {}; win.window = win; const st = {};
  win.localStorage = { getItem: (k) => (k in st ? st[k] : null), setItem: (k, v) => { st[k] = String(v); }, removeItem: (k) => { delete st[k]; } };
  if (book) win.NBDCatalogCosts = book;
  const sb = {
    window: win, localStorage: win.localStorage,
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: {
      createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} }),
      addEventListener() {}, removeEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    navigator: {}, setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON
  };
  vm.createContext(sb);
  STACK.forEach((f) => vm.runInContext(fs.readFileSync(path.join(root || JS, f), 'utf8'), sb, { filename: f }));
  return win;
}

const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
const DEFAULT_MEAS = { rawSqft: 2000, pitch: 6, waste: 1.12, ridgeLf: 40, eaveLf: 120, rakeLf: 60, hipLf: 0, valleyLf: 20, wallLf: 0, pipes: 3, chimneys: 1, skylights: 0, stories: 1, tearOffLayers: 1, deckReplacePct: 0.15, cutUpRoof: false };
const MEAS = {
  default: null,
  big: { rawSqft: 3400, pitch: 9, waste: 1.15, ridgeLf: 70, eaveLf: 190, rakeLf: 95, hipLf: 45, valleyLf: 38, pipes: 5, chimneys: 2, stories: 2 },
  small: { rawSqft: 1150, pitch: 4, waste: 1.1, ridgeLf: 28, eaveLf: 70, rakeLf: 40, hipLf: 0, valleyLf: 0, pipes: 2, chimneys: 0 }
};
const SELECTIONS = {
  best: ['jt_fr_asphalt_best'],
  designer: ['jt_sp_designer_shingle_full'],
  better: ['jt_fr_asphalt_better'],
  bestPlusDesigner: ['jt_fr_asphalt_best', 'jt_sp_designer_shingle_full'],
  betterPlusBest: ['jt_fr_asphalt_better', 'jt_fr_asphalt_best']
};
// A tenant book that re-prices BOTH lines the fold combined — the composite
// must follow the tenant's figures exactly as the two old lines did.
const BOOK = {
  xactCost: (code) => ({ 'WAR SYSP-GAF': { materialCost: 310, laborCost: 95 }, 'LAB JSP': { materialCost: 30, laborCost: 140 } })[code] || null,
  jobItem: () => null
};
const cents = (n) => Math.round(n * 100);

function snapshot(root, rules) {
  const qtyRules = rules || 1;
  const out = {};
  for (const [bk, book] of [['nobook', null], ['book', BOOK]]) {
    const win = boot(book, root); const JT = win.JobTemplates;
    // The 10 yard dumpster these templates gained on 2026-12-28 (a roof of 15 SQ or less billed none) is left
    // out here, which proves it is the only thing that moved the small-roof values.
    // tests/scope-lines-fit-the-job-2026-12-28.test.js covers it.
    (win.NBD_JOB_TEMPLATES || []).filter((t) => /^jt_(fr_asphalt|sp_designer)/.test(t.id)).forEach((t) => { t.items = t.items.filter((i) => i.code !== 'DSP 10YD'); });
    for (const [sk, ids] of Object.entries(SELECTIONS)) for (const [mk, m] of Object.entries(MEAS)) for (const mode of ['cash', 'insurance']) for (const tier of TIERS) {
      const t = JT.resolveSelection(ids.map((id) => ({ templateId: id })), { tier, jobMode: mode, measurements: Object.assign({ qtyRules }, m) }).totals;
      out[['tpl', bk, sk, mk, mode, tier].join('|')] = [t.total, cents(t.hardCost), cents(t.materialCost), cents(t.laborCost), cents(t.retailBeforeOHP)].join(',');
    }
    // Insert-into-V2: the entries the builder receives, priced through find().
    for (const [sk, ids] of Object.entries(SELECTIONS)) for (const [mk, m] of Object.entries(MEAS)) {
      const r = JT.insertIntoV2(ids.map((id) => ({ templateId: id })), {});
      const items = r.entries.map((e) => {
        const f = win.NBD_XACT_CATALOG.find(e.code); if (!f) return null;
        return Object.assign({}, f, e.auto ? { autoCharge: true } : {}, (e.overrides && e.overrides.qty != null) ? { _qtyOverride: Number(e.overrides.qty) } : {});
      }).filter(Boolean);
      const meas = Object.assign({}, DEFAULT_MEAS, r.measurements || {}, m || {}, { qtyRules });
      const t = win.EstimateLogic.resolveEstimate(items, meas, { tier: 'better', mode: 'cash', county: '' });
      out[['insert', bk, sk, mk].join('|')] = [t.total, cents(t.hardCost)].join(',');
    }
    if (book) continue;
    const B = win.EstimateBuilderV2;
    const inputs = { a: { rawSqft: 2000, pitch: '6/12', wasteFactorOverride: 1.0 }, b: { rawSqft: 3400, pitch: '9/12', stories: 2 }, c: { rawSqft: 1150, pitch: '4/12' } };
    for (const [ik, inp] of Object.entries(inputs)) for (const mode of ['cash', 'insurance']) {
      const all = B.calculateAllTiers(Object.assign({ method: 'per-sq', mode }, inp));
      for (const tier of TIERS) out[['persq', ik, mode, tier].join('|')] = String(all[tier].total);
      for (const tier of TIERS) {
        out[['lineitem', ik, mode, tier].join('|')] = String(B.calculateEstimate(Object.assign({ method: 'line-item', tier, mode }, inp)).total);
      }
    }
  }
  return out;
}

// Captured from origin/main c10facd8 (before this change) with this file's
// snapshot() — do NOT regenerate from the current tree; that would make the
// pin compare the code with itself.
// 2026-11-09 Designer gained nail + step-flashing lines (Jo OK): the 132
// designer / bestPlusDesigner values were re-pinned from the tree that adds
// RFG STPF-AL + RFG NAIL-C to jt_sp_designer_shingle_full (catalog prices, no
// other change; tests/designer-nail-step-flashing-2026-11-09.test.js). Every
// other value is still the c10facd8 capture. Every pinned measurement set has
// wallLf 0, so only the coil nails move these totals.
// BASELINE:START
const BASELINE = {
  "tpl|nobook|best|default|cash|economy": "12200,1405370,864150,541220,949583",
  "tpl|nobook|best|default|cash|good": "14900,1405370,864150,541220,1160417",
  "tpl|nobook|best|default|cash|better": "17625,1405370,864150,541220,1371250",
  "tpl|nobook|best|default|cash|best": "20325,1405370,864150,541220,1582083",
  "tpl|nobook|best|default|cash|beyond": "23025,1405370,864150,541220,1792917",
  "tpl|nobook|best|default|insurance|economy": "19200,1405370,864150,541220,1599533",
  "tpl|nobook|best|default|insurance|good": "19200,1405370,864150,541220,1599533",
  "tpl|nobook|best|default|insurance|better": "19200,1405370,864150,541220,1599533",
  "tpl|nobook|best|default|insurance|best": "19200,1405370,864150,541220,1599533",
  "tpl|nobook|best|default|insurance|beyond": "19200,1405370,864150,541220,1599533",
  "tpl|nobook|best|big|cash|economy": "21900,2237905,1383180,854725,1704533",
  "tpl|nobook|best|big|cash|good": "26575,2237905,1383180,854725,2069183",
  "tpl|nobook|best|big|cash|better": "31275,2237905,1383180,854725,2433833",
  "tpl|nobook|best|big|cash|best": "35950,2237905,1383180,854725,2798483",
  "tpl|nobook|best|big|cash|beyond": "40625,2237905,1383180,854725,3163133",
  "tpl|nobook|best|big|insurance|economy": "30750,2237905,1383180,854725,2561825",
  "tpl|nobook|best|big|insurance|good": "30750,2237905,1383180,854725,2561825",
  "tpl|nobook|best|big|insurance|better": "30750,2237905,1383180,854725,2561825",
  "tpl|nobook|best|big|insurance|best": "30750,2237905,1383180,854725,2561825",
  "tpl|nobook|best|big|insurance|beyond": "30750,2237905,1383180,854725,2561825",
  "tpl|nobook|best|small|cash|economy": "7150,822098,490713,331385,555750",
  "tpl|nobook|best|small|cash|good": "8700,822098,490713,331385,676979",
  "tpl|nobook|best|small|cash|better": "10250,822098,490713,331385,798208",
  "tpl|nobook|best|small|cash|best": "11825,822098,490713,331385,919437",
  "tpl|nobook|best|small|cash|beyond": "13375,822098,490713,331385,1040667",
  "tpl|nobook|best|small|insurance|economy": "11075,822098,490713,331385,922901",
  "tpl|nobook|best|small|insurance|good": "11075,822098,490713,331385,922901",
  "tpl|nobook|best|small|insurance|better": "11075,822098,490713,331385,922901",
  "tpl|nobook|best|small|insurance|best": "11075,822098,490713,331385,922901",
  "tpl|nobook|best|small|insurance|beyond": "11075,822098,490713,331385,922901",
  "tpl|nobook|designer|default|cash|economy": "18875,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|cash|good": "18875,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|cash|better": "18875,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|cash|best": "18875,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|cash|beyond": "18875,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|insurance|economy": "17650,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|insurance|good": "17650,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|insurance|better": "17650,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|insurance|best": "17650,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|default|insurance|beyond": "17650,1296170,781750,514420,1469733", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|cash|economy": "30825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|cash|good": "30825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|cash|better": "30825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|cash|best": "30825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|cash|beyond": "30825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|insurance|economy": "28825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|insurance|good": "28825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|insurance|better": "28825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|insurance|best": "28825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|big|insurance|beyond": "28825,2102685,1278055,824630,2400324", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|cash|economy": "10975,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|cash|good": "10975,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|cash|better": "10975,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|cash|best": "10975,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|cash|beyond": "10975,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|insurance|economy": "10275,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|insurance|good": "10275,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|insurance|better": "10275,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|insurance|best": "10275,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|designer|small|insurance|beyond": "10275,764998,446218,318780,854677", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|better|default|cash|economy": "12200,1027270,562650,464620,949583",
  "tpl|nobook|better|default|cash|good": "14900,1027270,562650,464620,1160417",
  "tpl|nobook|better|default|cash|better": "17625,1027270,562650,464620,1371250",
  "tpl|nobook|better|default|cash|best": "20325,1027270,562650,464620,1582083",
  "tpl|nobook|better|default|cash|beyond": "23025,1027270,562650,464620,1792917",
  "tpl|nobook|better|default|insurance|economy": "13775,1027270,562650,464620,1146058",
  "tpl|nobook|better|default|insurance|good": "13775,1027270,562650,464620,1146058",
  "tpl|nobook|better|default|insurance|better": "13775,1027270,562650,464620,1146058",
  "tpl|nobook|better|default|insurance|best": "13775,1027270,562650,464620,1146058",
  "tpl|nobook|better|default|insurance|beyond": "13775,1027270,562650,464620,1146058",
  "tpl|nobook|better|big|cash|economy": "21900,1655675,904570,751105,1704533",
  "tpl|nobook|better|big|cash|good": "26575,1655675,904570,751105,2069183",
  "tpl|nobook|better|big|cash|better": "31275,1655675,904570,751105,2433833",
  "tpl|nobook|better|big|cash|best": "35950,1655675,904570,751105,2798483",
  "tpl|nobook|better|big|cash|beyond": "40625,1655675,904570,751105,3163133",
  "tpl|nobook|better|big|insurance|economy": "22325,1655675,904570,751105,1859942",
  "tpl|nobook|better|big|insurance|good": "22325,1655675,904570,751105,1859942",
  "tpl|nobook|better|big|insurance|better": "22325,1655675,904570,751105,1859942",
  "tpl|nobook|better|big|insurance|best": "22325,1655675,904570,751105,1859942",
  "tpl|nobook|better|big|insurance|beyond": "22325,1655675,904570,751105,1859942",
  "tpl|nobook|better|small|cash|economy": "7150,577928,304648,273280,555750",
  "tpl|nobook|better|small|cash|good": "8700,577928,304648,273280,676979",
  "tpl|nobook|better|small|cash|better": "10250,577928,304648,273280,798208",
  "tpl|nobook|better|small|cash|best": "11825,577928,304648,273280,919437",
  "tpl|nobook|better|small|cash|beyond": "13375,577928,304648,273280,1040667",
  "tpl|nobook|better|small|insurance|economy": "7600,577928,304648,273280,632214",
  "tpl|nobook|better|small|insurance|good": "7600,577928,304648,273280,632214",
  "tpl|nobook|better|small|insurance|better": "7600,577928,304648,273280,632214",
  "tpl|nobook|better|small|insurance|best": "7600,577928,304648,273280,632214",
  "tpl|nobook|better|small|insurance|beyond": "7600,577928,304648,273280,632214",
  "tpl|nobook|bestPlusDesigner|default|cash|economy": "29875,2597040,1601900,995140,2325691", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|cash|good": "32575,2597040,1601900,995140,2536524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|cash|better": "35300,2597040,1601900,995140,2747358", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|cash|best": "38000,2597040,1601900,995140,2958191", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|cash|beyond": "40700,2597040,1601900,995140,3169024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|insurance|economy": "35725,2597040,1601900,995140,2975640", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|insurance|good": "35725,2597040,1601900,995140,2975640", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|insurance|better": "35725,2597040,1601900,995140,2975640", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|insurance|best": "35725,2597040,1601900,995140,2975640", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|default|insurance|beyond": "35725,2597040,1601900,995140,2975640", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|cash|economy": "51525,4236090,2617235,1618855,4011232", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|cash|good": "56200,4236090,2617235,1618855,4375882", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|cash|better": "60875,4236090,2617235,1618855,4740532", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|cash|best": "65575,4236090,2617235,1618855,5105182", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|cash|beyond": "70250,4236090,2617235,1618855,5469832", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|insurance|economy": "58425,4236090,2617235,1618855,4868524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|insurance|good": "58425,4236090,2617235,1618855,4868524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|insurance|better": "58425,4236090,2617235,1618855,4868524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|insurance|best": "58425,4236090,2617235,1618855,4868524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|big|insurance|beyond": "58425,4236090,2617235,1618855,4868524", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|cash|economy": "16925,1482595,892930,589665,1316802", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|cash|good": "18475,1482595,892930,589665,1438031", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|cash|better": "20025,1482595,892930,589665,1559260", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|cash|best": "21600,1482595,892930,589665,1680489", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|cash|beyond": "23150,1482595,892930,589665,1801719", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|insurance|economy": "20225,1482595,892930,589665,1683953", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|insurance|good": "20225,1482595,892930,589665,1683953", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|insurance|better": "20225,1482595,892930,589665,1683953", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|insurance|best": "20225,1482595,892930,589665,1683953", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|bestPlusDesigner|small|insurance|beyond": "20225,1482595,892930,589665,1683953", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|nobook|betterPlusBest|default|cash|economy": "12200,2328140,1382800,945340,949583",
  "tpl|nobook|betterPlusBest|default|cash|good": "14900,2328140,1382800,945340,1160417",
  "tpl|nobook|betterPlusBest|default|cash|better": "17625,2328140,1382800,945340,1371250",
  "tpl|nobook|betterPlusBest|default|cash|best": "20325,2328140,1382800,945340,1582083",
  "tpl|nobook|betterPlusBest|default|cash|beyond": "23025,2328140,1382800,945340,1792917",
  "tpl|nobook|betterPlusBest|default|insurance|economy": "31825,2328140,1382800,945340,2651965",
  "tpl|nobook|betterPlusBest|default|insurance|good": "31825,2328140,1382800,945340,2651965",
  "tpl|nobook|betterPlusBest|default|insurance|better": "31825,2328140,1382800,945340,2651965",
  "tpl|nobook|betterPlusBest|default|insurance|best": "31825,2328140,1382800,945340,2651965",
  "tpl|nobook|betterPlusBest|default|insurance|beyond": "31825,2328140,1382800,945340,2651965",
  "tpl|nobook|betterPlusBest|big|cash|economy": "21900,3789080,2243750,1545330,1704533",
  "tpl|nobook|betterPlusBest|big|cash|good": "26575,3789080,2243750,1545330,2069183",
  "tpl|nobook|betterPlusBest|big|cash|better": "31275,3789080,2243750,1545330,2433833",
  "tpl|nobook|betterPlusBest|big|cash|best": "35950,3789080,2243750,1545330,2798483",
  "tpl|nobook|betterPlusBest|big|cash|beyond": "40625,3789080,2243750,1545330,3163133",
  "tpl|nobook|betterPlusBest|big|insurance|economy": "51950,3789080,2243750,1545330,4328142",
  "tpl|nobook|betterPlusBest|big|insurance|good": "51950,3789080,2243750,1545330,4328142",
  "tpl|nobook|betterPlusBest|big|insurance|better": "51950,3789080,2243750,1545330,4328142",
  "tpl|nobook|betterPlusBest|big|insurance|best": "51950,3789080,2243750,1545330,4328142",
  "tpl|nobook|betterPlusBest|big|insurance|beyond": "51950,3789080,2243750,1545330,4328142",
  "tpl|nobook|betterPlusBest|small|cash|economy": "7150,1295525,751360,544165,555750",
  "tpl|nobook|betterPlusBest|small|cash|good": "8700,1295525,751360,544165,676979",
  "tpl|nobook|betterPlusBest|small|cash|better": "10250,1295525,751360,544165,798208",
  "tpl|nobook|betterPlusBest|small|cash|best": "11825,1295525,751360,544165,919437",
  "tpl|nobook|betterPlusBest|small|cash|beyond": "13375,1295525,751360,544165,1040667",
  "tpl|nobook|betterPlusBest|small|insurance|economy": "17550,1295525,751360,544165,1461490",
  "tpl|nobook|betterPlusBest|small|insurance|good": "17550,1295525,751360,544165,1461490",
  "tpl|nobook|betterPlusBest|small|insurance|better": "17550,1295525,751360,544165,1461490",
  "tpl|nobook|betterPlusBest|small|insurance|best": "17550,1295525,751360,544165,1461490",
  "tpl|nobook|betterPlusBest|small|insurance|beyond": "17550,1295525,751360,544165,1461490",
  "insert|nobook|best|default": "20250,1384400",
  "insert|nobook|best|big": "32900,2237905",
  "insert|nobook|best|small": "11875,822098",
  "insert|nobook|designer|default": "18550,1272800", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|designer|big": "30825,2102685", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|designer|small": "10975,764998", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|better|default": "14475,1010260",
  "insert|nobook|better|big": "23900,1655675",
  "insert|nobook|better|small": "8125,577928",
  "insert|nobook|bestPlusDesigner|default": "31175,2110000", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|bestPlusDesigner|big": "52450,3534490", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|bestPlusDesigner|small": "17975,1226960", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|nobook|betterPlusBest|default": "29525,2004560",
  "insert|nobook|betterPlusBest|big": "48950,3311830",
  "insert|nobook|betterPlusBest|small": "17075,1169900",
  "persq|a|cash|economy": "10350",
  "persq|a|cash|good": "12700",
  "persq|a|cash|better": "15050",
  "persq|a|cash|best": "17400",
  "persq|a|cash|beyond": "19750",
  "lineitem|a|cash|economy": "10875",
  "lineitem|a|cash|good": "10875",
  "lineitem|a|cash|better": "11725",
  "lineitem|a|cash|best": "13675",
  "lineitem|a|cash|beyond": "13675",
  "persq|a|insurance|economy": "9650",
  "persq|a|insurance|good": "11850",
  "persq|a|insurance|better": "14050",
  "persq|a|insurance|best": "16250",
  "persq|a|insurance|beyond": "18450",
  "lineitem|a|insurance|economy": "10175",
  "lineitem|a|insurance|good": "10175",
  "lineitem|a|insurance|better": "10950",
  "lineitem|a|insurance|best": "12775",
  "lineitem|a|insurance|beyond": "12775",
  "persq|b|cash|economy": "21350",
  "persq|b|cash|good": "26025",
  "persq|b|cash|better": "30725",
  "persq|b|cash|best": "35400",
  "persq|b|cash|beyond": "40075",
  "lineitem|b|cash|economy": "19700",
  "lineitem|b|cash|good": "19700",
  "lineitem|b|cash|better": "21375",
  "lineitem|b|cash|best": "25275",
  "lineitem|b|cash|beyond": "25275",
  "persq|b|insurance|economy": "19950",
  "persq|b|insurance|good": "24325",
  "persq|b|insurance|better": "28700",
  "persq|b|insurance|best": "33075",
  "persq|b|insurance|beyond": "37450",
  "lineitem|b|insurance|economy": "18425",
  "lineitem|b|insurance|good": "18425",
  "lineitem|b|insurance|better": "19975",
  "lineitem|b|insurance|best": "23625",
  "lineitem|b|insurance|beyond": "23625",
  "persq|c|cash|economy": "7150",
  "persq|c|cash|good": "8700",
  "persq|c|cash|better": "10250",
  "persq|c|cash|best": "11825",
  "persq|c|cash|beyond": "13375",
  "lineitem|c|cash|economy": "7850",
  "lineitem|c|cash|good": "7850",
  "lineitem|c|cash|better": "8425",
  "lineitem|c|cash|best": "9700",
  "lineitem|c|cash|beyond": "9700",
  "persq|c|insurance|economy": "6675",
  "persq|c|insurance|good": "8125",
  "persq|c|insurance|better": "9600",
  "persq|c|insurance|best": "11050",
  "persq|c|insurance|beyond": "12500",
  "lineitem|c|insurance|economy": "7350",
  "lineitem|c|insurance|good": "7350",
  "lineitem|c|insurance|better": "7875",
  "lineitem|c|insurance|best": "9075",
  "lineitem|c|insurance|beyond": "9075",
  "tpl|book|best|default|cash|economy": "12200,1410870,867150,543720,949583",
  "tpl|book|best|default|cash|good": "14900,1410870,867150,543720,1160417",
  "tpl|book|best|default|cash|better": "17625,1410870,867150,543720,1371250",
  "tpl|book|best|default|cash|best": "20325,1410870,867150,543720,1582083",
  "tpl|book|best|default|cash|beyond": "23025,1410870,867150,543720,1792917",
  "tpl|book|best|default|insurance|economy": "19275,1410870,867150,543720,1605783",
  "tpl|book|best|default|insurance|good": "19275,1410870,867150,543720,1605783",
  "tpl|book|best|default|insurance|better": "19275,1410870,867150,543720,1605783",
  "tpl|book|best|default|insurance|best": "19275,1410870,867150,543720,1605783",
  "tpl|book|best|default|insurance|beyond": "19275,1410870,867150,543720,1605783",
  "tpl|book|best|big|cash|economy": "21900,2243405,1386180,857225,1704533",
  "tpl|book|best|big|cash|good": "26575,2243405,1386180,857225,2069183",
  "tpl|book|best|big|cash|better": "31275,2243405,1386180,857225,2433833",
  "tpl|book|best|big|cash|best": "35950,2243405,1386180,857225,2798483",
  "tpl|book|best|big|cash|beyond": "40625,2243405,1386180,857225,3163133",
  "tpl|book|best|big|insurance|economy": "30825,2243405,1386180,857225,2568075",
  "tpl|book|best|big|insurance|good": "30825,2243405,1386180,857225,2568075",
  "tpl|book|best|big|insurance|better": "30825,2243405,1386180,857225,2568075",
  "tpl|book|best|big|insurance|best": "30825,2243405,1386180,857225,2568075",
  "tpl|book|best|big|insurance|beyond": "30825,2243405,1386180,857225,2568075",
  "tpl|book|best|small|cash|economy": "7150,827598,493713,333885,555750",
  "tpl|book|best|small|cash|good": "8700,827598,493713,333885,676979",
  "tpl|book|best|small|cash|better": "10250,827598,493713,333885,798208",
  "tpl|book|best|small|cash|best": "11825,827598,493713,333885,919437",
  "tpl|book|best|small|cash|beyond": "13375,827598,493713,333885,1040667",
  "tpl|book|best|small|insurance|economy": "11150,827598,493713,333885,929151",
  "tpl|book|best|small|insurance|good": "11150,827598,493713,333885,929151",
  "tpl|book|best|small|insurance|better": "11150,827598,493713,333885,929151",
  "tpl|book|best|small|insurance|best": "11150,827598,493713,333885,929151",
  "tpl|book|best|small|insurance|beyond": "11150,827598,493713,333885,929151",
  "tpl|book|designer|default|cash|economy": "18975,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|cash|good": "18975,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|cash|better": "18975,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|cash|best": "18975,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|cash|beyond": "18975,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|insurance|economy": "17725,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|insurance|good": "17725,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|insurance|better": "17725,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|insurance|best": "17725,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|default|insurance|beyond": "17725,1301670,784750,516920,1475983", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|cash|economy": "30925,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|cash|good": "30925,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|cash|better": "30925,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|cash|best": "30925,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|cash|beyond": "30925,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|insurance|economy": "28900,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|insurance|good": "28900,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|insurance|better": "28900,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|insurance|best": "28900,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|big|insurance|beyond": "28900,2108185,1281055,827130,2406574", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|cash|economy": "11075,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|cash|good": "11075,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|cash|better": "11075,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|cash|best": "11075,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|cash|beyond": "11075,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|insurance|economy": "10350,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|insurance|good": "10350,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|insurance|better": "10350,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|insurance|best": "10350,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|designer|small|insurance|beyond": "10350,770498,449218,321280,860927", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|better|default|cash|economy": "12200,1027270,562650,464620,949583",
  "tpl|book|better|default|cash|good": "14900,1027270,562650,464620,1160417",
  "tpl|book|better|default|cash|better": "17625,1027270,562650,464620,1371250",
  "tpl|book|better|default|cash|best": "20325,1027270,562650,464620,1582083",
  "tpl|book|better|default|cash|beyond": "23025,1027270,562650,464620,1792917",
  "tpl|book|better|default|insurance|economy": "13775,1027270,562650,464620,1146058",
  "tpl|book|better|default|insurance|good": "13775,1027270,562650,464620,1146058",
  "tpl|book|better|default|insurance|better": "13775,1027270,562650,464620,1146058",
  "tpl|book|better|default|insurance|best": "13775,1027270,562650,464620,1146058",
  "tpl|book|better|default|insurance|beyond": "13775,1027270,562650,464620,1146058",
  "tpl|book|better|big|cash|economy": "21900,1655675,904570,751105,1704533",
  "tpl|book|better|big|cash|good": "26575,1655675,904570,751105,2069183",
  "tpl|book|better|big|cash|better": "31275,1655675,904570,751105,2433833",
  "tpl|book|better|big|cash|best": "35950,1655675,904570,751105,2798483",
  "tpl|book|better|big|cash|beyond": "40625,1655675,904570,751105,3163133",
  "tpl|book|better|big|insurance|economy": "22325,1655675,904570,751105,1859942",
  "tpl|book|better|big|insurance|good": "22325,1655675,904570,751105,1859942",
  "tpl|book|better|big|insurance|better": "22325,1655675,904570,751105,1859942",
  "tpl|book|better|big|insurance|best": "22325,1655675,904570,751105,1859942",
  "tpl|book|better|big|insurance|beyond": "22325,1655675,904570,751105,1859942",
  "tpl|book|better|small|cash|economy": "7150,577928,304648,273280,555750",
  "tpl|book|better|small|cash|good": "8700,577928,304648,273280,676979",
  "tpl|book|better|small|cash|better": "10250,577928,304648,273280,798208",
  "tpl|book|better|small|cash|best": "11825,577928,304648,273280,919437",
  "tpl|book|better|small|cash|beyond": "13375,577928,304648,273280,1040667",
  "tpl|book|better|small|insurance|economy": "7600,577928,304648,273280,632214",
  "tpl|book|better|small|insurance|good": "7600,577928,304648,273280,632214",
  "tpl|book|better|small|insurance|better": "7600,577928,304648,273280,632214",
  "tpl|book|better|small|insurance|best": "7600,577928,304648,273280,632214",
  "tpl|book|better|small|insurance|beyond": "7600,577928,304648,273280,632214",
  "tpl|book|bestPlusDesigner|default|cash|economy": "29950,2608040,1607900,1000140,2331941", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|cash|good": "32650,2608040,1607900,1000140,2542774", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|cash|better": "35375,2608040,1607900,1000140,2753608", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|cash|best": "38075,2608040,1607900,1000140,2964441", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|cash|beyond": "40775,2608040,1607900,1000140,3175274", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|insurance|economy": "35875,2608040,1607900,1000140,2988140", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|insurance|good": "35875,2608040,1607900,1000140,2988140", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|insurance|better": "35875,2608040,1607900,1000140,2988140", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|insurance|best": "35875,2608040,1607900,1000140,2988140", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|default|insurance|beyond": "35875,2608040,1607900,1000140,2988140", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|cash|economy": "51600,4247090,2623235,1623855,4017482", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|cash|good": "56275,4247090,2623235,1623855,4382132", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|cash|better": "60950,4247090,2623235,1623855,4746782", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|cash|best": "65650,4247090,2623235,1623855,5111432", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|cash|beyond": "70325,4247090,2623235,1623855,5476082", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|insurance|economy": "58575,4247090,2623235,1623855,4881024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|insurance|good": "58575,4247090,2623235,1623855,4881024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|insurance|better": "58575,4247090,2623235,1623855,4881024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|insurance|best": "58575,4247090,2623235,1623855,4881024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|big|insurance|beyond": "58575,4247090,2623235,1623855,4881024", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|cash|economy": "17000,1493595,898930,594665,1323052", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|cash|good": "18550,1493595,898930,594665,1444281", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|cash|better": "20125,1493595,898930,594665,1565510", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|cash|best": "21675,1493595,898930,594665,1686739", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|cash|beyond": "23225,1493595,898930,594665,1807969", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|insurance|economy": "20375,1493595,898930,594665,1696453", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|insurance|good": "20375,1493595,898930,594665,1696453", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|insurance|better": "20375,1493595,898930,594665,1696453", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|insurance|best": "20375,1493595,898930,594665,1696453", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|bestPlusDesigner|small|insurance|beyond": "20375,1493595,898930,594665,1696453", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "tpl|book|betterPlusBest|default|cash|economy": "12200,2333640,1385800,947840,949583",
  "tpl|book|betterPlusBest|default|cash|good": "14900,2333640,1385800,947840,1160417",
  "tpl|book|betterPlusBest|default|cash|better": "17625,2333640,1385800,947840,1371250",
  "tpl|book|betterPlusBest|default|cash|best": "20325,2333640,1385800,947840,1582083",
  "tpl|book|betterPlusBest|default|cash|beyond": "23025,2333640,1385800,947840,1792917",
  "tpl|book|betterPlusBest|default|insurance|economy": "31900,2333640,1385800,947840,2658215",
  "tpl|book|betterPlusBest|default|insurance|good": "31900,2333640,1385800,947840,2658215",
  "tpl|book|betterPlusBest|default|insurance|better": "31900,2333640,1385800,947840,2658215",
  "tpl|book|betterPlusBest|default|insurance|best": "31900,2333640,1385800,947840,2658215",
  "tpl|book|betterPlusBest|default|insurance|beyond": "31900,2333640,1385800,947840,2658215",
  "tpl|book|betterPlusBest|big|cash|economy": "21900,3794580,2246750,1547830,1704533",
  "tpl|book|betterPlusBest|big|cash|good": "26575,3794580,2246750,1547830,2069183",
  "tpl|book|betterPlusBest|big|cash|better": "31275,3794580,2246750,1547830,2433833",
  "tpl|book|betterPlusBest|big|cash|best": "35950,3794580,2246750,1547830,2798483",
  "tpl|book|betterPlusBest|big|cash|beyond": "40625,3794580,2246750,1547830,3163133",
  "tpl|book|betterPlusBest|big|insurance|economy": "52025,3794580,2246750,1547830,4334392",
  "tpl|book|betterPlusBest|big|insurance|good": "52025,3794580,2246750,1547830,4334392",
  "tpl|book|betterPlusBest|big|insurance|better": "52025,3794580,2246750,1547830,4334392",
  "tpl|book|betterPlusBest|big|insurance|best": "52025,3794580,2246750,1547830,4334392",
  "tpl|book|betterPlusBest|big|insurance|beyond": "52025,3794580,2246750,1547830,4334392",
  "tpl|book|betterPlusBest|small|cash|economy": "7150,1301025,754360,546665,555750",
  "tpl|book|betterPlusBest|small|cash|good": "8700,1301025,754360,546665,676979",
  "tpl|book|betterPlusBest|small|cash|better": "10250,1301025,754360,546665,798208",
  "tpl|book|betterPlusBest|small|cash|best": "11825,1301025,754360,546665,919437",
  "tpl|book|betterPlusBest|small|cash|beyond": "13375,1301025,754360,546665,1040667",
  "tpl|book|betterPlusBest|small|insurance|economy": "17625,1301025,754360,546665,1467740",
  "tpl|book|betterPlusBest|small|insurance|good": "17625,1301025,754360,546665,1467740",
  "tpl|book|betterPlusBest|small|insurance|better": "17625,1301025,754360,546665,1467740",
  "tpl|book|betterPlusBest|small|insurance|best": "17625,1301025,754360,546665,1467740",
  "tpl|book|betterPlusBest|small|insurance|beyond": "17625,1301025,754360,546665,1467740",
  "insert|book|best|default": "20325,1389900",
  "insert|book|best|big": "32975,2243405",
  "insert|book|best|small": "11950,827598",
  "insert|book|designer|default": "18625,1278300", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|designer|big": "30925,2108185", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|designer|small": "11075,770498", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|better|default": "14475,1010260",
  "insert|book|better|big": "23900,1655675",
  "insert|book|better|small": "8125,577928",
  "insert|book|bestPlusDesigner|default": "31250,2115500", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|bestPlusDesigner|big": "52525,3539990", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|bestPlusDesigner|small": "18050,1232460", // 2026-11-09 Designer nail + step-flashing lines (Jo OK)
  "insert|book|betterPlusBest|default": "29600,2010060",
  "insert|book|betterPlusBest|big": "49025,3317330",
  "insert|book|betterPlusBest|small": "17150,1175400"
};
// BASELINE:END

// ═══════════════════════════════════════════════════════════════════
section('1. Every total is byte-identical to the pre-change code');
// ═══════════════════════════════════════════════════════════════════
function compareTotals(now, label) {
  const keys = Object.keys(BASELINE);
  const diffs = keys.filter((k) => now[k] !== BASELINE[k]);
  ok(label + ': ' + keys.length + ' pinned values identical', keys.length >= 390 && diffs.length === 0,
    diffs.slice(0, 4).map((k) => k + ' ' + BASELINE[k] + ' -> ' + now[k]).join('; '));
  return diffs;
}
const NOW = snapshot();
compareTotals(NOW, 'templates × measurements × modes × 5 tiers (± tenant book), insert-into-V2, V2 per-SQ + line-item');
// 2026-11-09 Designer gained nail + step-flashing lines (Jo OK): $18,375 -> $18,525.
// 2026-11-09 #2941 (Jo OK): Best's ice & water is an eave band now: $24,125 -> $20,275.
// 2026-12-19 (Joe): the 1.15 waste floor moved the default-measurement totals; a cash jt_fr_* roof is priced by
// tier now, so the line-priced copies (Designer cash, Best insurance) carry the fold check.
// 2026-12-25: a cash roof package is priced by the square, so the new counts move none of them.
const TODAY = snapshot(null, 2);
const pkgKeys = Object.keys(BASELINE).filter((k) => /^tpl\|\w+\|(best|better|betterPlusBest)\|\w+\|cash\||^persq\|/.test(k));
ok('today\'s counts: all ' + pkgKeys.length + ' cash package totals are the same to the dollar',
  pkgKeys.length > 60 && pkgKeys.every((k) => TODAY[k].split(',')[0] === BASELINE[k].split(',')[0]),
  pkgKeys.filter((k) => TODAY[k].split(',')[0] !== BASELINE[k].split(',')[0]).slice(0, 3).map((k) => k + ' ' + BASELINE[k] + ' -> ' + TODAY[k]).join('; '));
const sameEveryTier = (k) => TIERS.every((t) => NOW[k + t] === NOW[k + TIERS[0]]);
ok('the line-priced copies of the two templates total the same at every tier, at default measurements',
  sameEveryTier('tpl|nobook|designer|default|cash|') && sameEveryTier('tpl|nobook|best|default|insurance|'));
ok('…and at the big and small roofs too (fixed $/job fold — no drift with size)',
  ['big', 'small'].every((mk) => sameEveryTier('tpl|nobook|designer|' + mk + '|cash|') && sameEveryTier('tpl|nobook|best|' + mk + '|insurance|')
    && TIERS.every((t) => NOW['tpl|nobook|best|' + mk + '|insurance|' + t] === BASELINE['tpl|nobook|best|' + mk + '|insurance|' + t]
    && NOW['tpl|nobook|designer|' + mk + '|cash|' + t] === BASELINE['tpl|nobook|designer|' + mk + '|cash|' + t])));
ok('a cash Best asphalt roof is priced by tier now (Joe 2026-12-19): economy < good < better < best',
  ['economy', 'good', 'better', 'best'].every((t, i, a) => i === 0 || Number(NOW['tpl|nobook|best|default|cash|' + t].split(',')[0]) > Number(NOW['tpl|nobook|best|default|cash|' + a[i - 1]].split(',')[0])));

// ═══════════════════════════════════════════════════════════════════
section('2. No separate System Plus line');
// ═══════════════════════════════════════════════════════════════════
const W = boot(null);
const JT = W.JobTemplates;
const XC = W.NBD_XACT_CATALOG;
const tplsWithSysp = (W.NBD_JOB_TEMPLATES || []).filter((t) => (t.items || []).some((it) => it && (it.code === 'WAR SYSP-GAF'
  || (it.brandOptions || []).some((b) => b.code === 'WAR SYSP-GAF'))));
ok('no default job template carries WAR SYSP-GAF', tplsWithSysp.length === 0, tplsWithSysp.map((t) => t.id).join());
const spLines = [];
(W.NBD_JOB_TEMPLATES || []).forEach((t) => {
  const r = JT.resolveSelection([{ templateId: t.id }], { tier: 'better' });
  (r.lines || []).forEach((l) => { if (l.code === 'WAR SYSP-GAF' || /system\s*plus/i.test(l.name || '')) spLines.push(t.id + ':' + l.code); });
});
ok('no default template resolves to a System Plus line (all ' + (W.NBD_JOB_TEMPLATES || []).length + ' templates)', spLines.length === 0, spLines.join());
ok('the two templates price the fold through LAB JSP-SYS (and no longer carry a plain LAB JSP)',
  ['jt_fr_asphalt_best', 'jt_sp_designer_shingle_full'].every((id) => {
    const codes = JT.get(id).items.map((i) => i.code);
    return codes.filter((c) => c === 'LAB JSP-SYS').length === 1 && codes.indexOf('LAB JSP') === -1;
  }));
const catSrc = read('docs/pro/js/estimate-catalog-xactimate.js');
const compBlock = (catSrc.match(/A\(\{ code:'LAB JSP-SYS'[\s\S]*?\}\);/) || [''])[0];
ok('LAB JSP-SYS publishes no figure of its own (no mat:/lab: literal — cost is composedOf)',
  compBlock && !/\bmat\s*:|\blab\s*:/.test(compBlock) && /composedOf:\['LAB JSP','WAR SYSP-GAF'\]/.test(compBlock), compBlock.slice(0, 200));
const sum = (w, codes) => codes.reduce((a, c) => { const f = w.NBD_XACT_CATALOG.find(c); return [a[0] + f.materialCost, a[1] + f.laborCost]; }, [0, 0]);
const comp = XC.find('LAB JSP-SYS');
const parts = sum(W, ['LAB JSP', 'WAR SYSP-GAF']);
ok('composite = LAB JSP + WAR SYSP-GAF (published baseline)', comp && comp.materialCost === parts[0] && comp.laborCost === parts[1] && comp.unit === 'JOB',
  comp && [comp.materialCost, comp.laborCost] + ' vs ' + parts);
const WB = boot(BOOK);
const compB = WB.NBD_XACT_CATALOG.find('LAB JSP-SYS');
ok('composite follows a tenant cost book for both components (310+30 / 95+140)', compB.materialCost === 340 && compB.laborCost === 235, [compB.materialCost, compB.laborCost].join());
const WO = boot({ xactCost: (code) => (code === 'LAB JSP-SYS' ? { materialCost: 7, laborCost: 9 } : null), jobItem: () => null });
const compO = WO.NBD_XACT_CATALOG.find('LAB JSP-SYS');
ok('a tenant entry for the composite code itself wins', compO.materialCost === 7 && compO.laborCost === 9);
ok('WAR SYSP-GAF stays resolvable (estimates saved with it still reopen at their price)', !!XC.find('WAR SYSP-GAF') && XC.find('WAR SYSP-GAF').unitCost === 370);
ok('WAR SYSP-GAF is no longer tagged Elite-only / a retail default', (() => {
  const i = XC.find('WAR SYSP-GAF'); return i.tier !== 'best' && !i.retailDefault && (i.tags || []).indexOf('best-tier') === -1;
})());
const tplSrc = read('docs/pro/js/job-templates-data.js');
ok('no template note sells System Plus as an upsell / toggleable line',
  !/Upsell[^"]*SYSP|WAR SYSP-GAF System Plus|System Plus line is toggleable|System Plus warranty line is optional/.test(tplSrc));

// ═══════════════════════════════════════════════════════════════════
section('3. Warranty text: Standard / Preferred / Elite say System Plus; Economy and Beyond never do');
// ═══════════════════════════════════════════════════════════════════
const C = require(path.join(JS, 'estimate-config.js'));
const SP = 'GAF System Plus warranty included';
const INCL = ['good', 'better', 'best'];
const EXCL = ['economy', 'beyond'];
ok('TIER_DISPLAY: systemPlus true on good/better/best only', INCL.every((t) => C.TIER_DISPLAY[t].warranty.systemPlus === true)
  && EXCL.every((t) => !C.TIER_DISPLAY[t].warranty.systemPlus));
ok('tierWarrantyText says "' + SP + '" on Standard/Preferred/Elite', INCL.every((t) => C.tierWarrantyText(t).indexOf(SP) !== -1), INCL.map((t) => C.tierWarrantyText(t)).join(' | '));
ok('tierWarrantyText never mentions System Plus on Economy/Beyond', EXCL.every((t) => !/System Plus/i.test(C.tierWarrantyText(t))));
ok('tierWarrantyBlurb ends "+ GAF System Plus" on Standard/Preferred/Elite, not on Economy/Beyond',
  INCL.every((t) => /\+ GAF System Plus$/.test(C.tierWarrantyBlurb(t))) && EXCL.every((t) => !/System Plus/i.test(C.tierWarrantyBlurb(t))));
// Jo, 2026-10-06 (final): the workmanship part is the package's WRITTEN labor years, never "lifetime".
ok('the workmanship part of each sentence is the written labor years (5/10/20), never lifetime', INCL.every((t) => /^(5|10|20)-year written workmanship \(labor\) warranty; /.test(C.tierWarrantyText(t)) && !/lifetime/i.test(C.tierWarrantyText(t))));

// Fallback copies for pages that do not load estimate-config.js.
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
['docs/pro/js/close-board.js', 'docs/pro/js/doc-preflight.js', 'docs/pro/js/document-generator-library.js'].forEach((f) => {
  const src = stripComments(read(f));
  ok(path.basename(f) + ': fallback sentences match the config for Standard/Preferred/Elite',
    INCL.every((t) => src.indexOf("'" + esc(C.tierWarrantyText(t)) + "'") !== -1));
  const ecoLine = (src.match(/economy:\s*'[^\n]*/) || [''])[0];
  const beyLine = (src.match(/beyond:\s*'[^\n]*/) || [''])[0];
  ok(path.basename(f) + ': Economy/Beyond fallback never claims System Plus', ecoLine && beyLine && !/System Plus/.test(ecoLine + beyLine));
});

// tenant-rules: NBD's saved pre-change sentence follows the built-in forward;
// another company never inherits the GAF claim.
function rulesWin(companyId, profile) {
  const win = { _userClaims: { companyId }, _companyProfile: profile || null };
  win.window = win;
  const sb = { window: win, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/estimate-config.js'), sb);
  vm.runInContext(read('docs/pro/js/tenant-rules.js'), sb);
  return win.NBD_ESTIMATE_CONFIG;
}
const NBD_UID = '1phDvAVXHSg82wDLegAbQFq14Ci1';
const LEGACY_GOOD = 'Lifetime workmanship warranty; does not transfer on sale of property.';
const nbdLegacy = rulesWin(NBD_UID, { businessRules: { tiers: { warranty: { good: LEGACY_GOOD } } } });
ok('NBD with the OLD built-in Standard sentence saved gets the new System Plus sentence', nbdLegacy.tierWarrantyText('good').indexOf(SP) !== -1, nbdLegacy.tierWarrantyText('good'));
const nbdOwn = rulesWin(NBD_UID, { businessRules: { tiers: { warranty: { good: 'Our own words.' } } } });
ok('NBD with its own written sentence keeps it (a real override still wins)', nbdOwn.tierWarrantyText('good') === 'Our own words.');
const other = rulesWin('someOtherCompany', { brand: { legalName: 'Oak Roofing LLC' } });
ok('another company never inherits "GAF System Plus" in its tier text or blurbs',
  TIERS.every((t) => !/System Plus/i.test(other.tierWarrantyText(t) + ' ' + other.tierWarrantyBlurb(t))));
const otherLegacy = rulesWin('someOtherCompany', { brand: { legalName: 'Oak Roofing LLC' }, businessRules: { tiers: { warranty: { good: LEGACY_GOOD } } } });
ok('another company that adopted NBD\'s OLD sentence keeps it and its short blurb (no System Plus)',
  otherLegacy.tierWarrantyText('good') === LEGACY_GOOD && otherLegacy.tierWarrantyBlurb('good') === 'Non-transferable');

// V2 customer tier cards (proposal / server PDF tier grid).
const v2 = stripComments(read('docs/pro/js/estimate-v2-ui.js'));
const tierBlock = (v2.match(/tierList = \[\s*buildTier\('economy'[\s\S]*?\]\.filter\(Boolean\)/) || [''])[0];
const cardOf = (k) => tierBlock.split("buildTier('").filter((c) => c.indexOf(k + "'") === 0).join('');
// The three cards come from roof-systems.js since 2026-12-22 (GAF or TAMKO by the shingle on the job).
const RSYS = (function () { const w = { NBDTenantRules: { isPlatformTenant: () => true } }; vm.runInNewContext(read('docs/pro/js/roof-systems.js'), { window: w }); return w.NBDRoofSystems; })();
const gafCard = (k) => { const c = RSYS.tierCard({ tier: k, lines: [] }); return c.before.concat(c.after).join(' | '); };
ok('V2 tier cards: Standard/Preferred/Elite add the System Plus bullet', INCL.every((k) => /GAF System Plus warranty included/.test(gafCard(k)) && new RegExp("_card\\('" + k + "'").test(v2)), INCL.map(gafCard).join(' || '));
ok('V2 tier cards: Economy/Beyond never get it', EXCL.every((k) => cardOf(k) && !/System Plus/.test(cardOf(k).split('_card(')[0])));
// Jo, 2026-10-05: Standard's shingle is GAF (System Plus needs GAF shingles).
// Joe, 2026-12-22: HD is no longer a GAF line; Standard is Timberline NS.
ok('V2 Standard card names the GAF shingle, never Owens Corning', /GAF Timberline NS/.test(gafCard('good')) && !/Owens Corning|Oakridge/.test(gafCard('good')), gafCard('good'));
// Jo, 2026-10-05: no "or equivalent" after a GAF shingle name on a card that
// claims GAF System Plus (a non-GAF "equivalent" would not carry it).
ok('V2 Standard/Preferred/Elite cards: no "or equivalent" beside the GAF shingle', INCL.every((k) => !/or equivalent/i.test(gafCard(k)))
  && /GAF Timberline HDZ/.test(gafCard('better')), INCL.map(gafCard).join(' || '));
ok('V2 System Plus bullet is NBD\'s alone', (function () { const w = { NBDTenantRules: { isPlatformTenant: () => false } }; vm.runInNewContext(read('docs/pro/js/roof-systems.js'), { window: w });
  return INCL.every((k) => { const c = w.NBDRoofSystems.tierCard({ tier: k, lines: [] }); return !/System Plus/.test(c.before.concat(c.after).join()); }); })());
ok('V2 Elite card no longer says "Full system warranty by GAF" (it was Elite-only)', !/Full system warranty by GAF/.test(v2));

// Warranty certificate (document-generator-templates).
function docgen(platform) {
  const C2 = rulesWin(platform ? NBD_UID : 'someOtherCompany', platform ? null : { brand: { legalName: 'Oak Roofing LLC' } });
  const win = { _brand: () => ({ legalName: 'No Big Deal Home Solutions', colors: {}, contact: {} }), NBD_ESTIMATE_CONFIG: C2 };
  win.NBDTenantRules = { isPlatformTenant: () => platform };
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
  const sb = { window: win, document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON };
  vm.runInNewContext(read('docs/pro/js/document-generator.js'), sb, { filename: 'document-generator.js' });
  vm.runInNewContext(read('docs/pro/js/document-generator-templates.js'), sb, { filename: 'document-generator-templates.js' });
  return win.NBDDocGen;
}
const text = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const DG = docgen(true);
const cert = (dg, tier, items) => text(dg.renderWarrantyCertificate({ homeownerName: 'Jane Smith', address: '1 Elm St', warrantyTier: tier, leadId: 'L1', estimateLineItems: items || [] }));
const HDZ = [{ code: 'RFG 240-GAF-HDZ', name: 'GAF Timberline HDZ' }];
ok('certificate: Standard/Preferred/Elite on a GAF roof name the GAF System Plus Limited Warranty',
  INCL.every((t) => /GAF System Plus Limited Warranty/.test(cert(DG, t, HDZ))), cert(DG, 'good', HDZ).slice(0, 300));
ok('certificate: Economy and Beyond never do', !/System Plus/.test(cert(DG, 'economy', HDZ)) && !/System Plus/.test(cert(DG, 'beyond', [{ code: 'RFG 240-TAMKO-HAIL', name: 'TAMKO HailGuard' }])));
ok('certificate: a TAMKO roof on Standard does not claim GAF System Plus', !/System Plus/.test(cert(DG, 'good', [{ code: 'RFG 240-TAMKO', name: 'TAMKO Heritage' }])));
ok('certificate: another company\'s certificate never claims GAF System Plus', INCL.every((t) => !/System Plus/.test(cert(docgen(false), t, HDZ))));

// Legacy / server warranty certificate (warranty-cert.js). Since 2026-10-06
// (#2270) the certificate's manufacturer line comes from tenant-rules.js
// warrantyLines (what the job bought), which names GAF System Plus on NBD's
// Standard/Preferred/Elite GAF roofs — so the check runs on that shared rule.
function rulesTR(companyId, profile) {
  const win = { _userClaims: { companyId }, _companyProfile: profile || null };
  win.window = win;
  const sb = { window: win, console: { log() {}, warn() {}, error() {} } };
  vm.createContext(sb);
  vm.runInContext(read('docs/pro/js/estimate-config.js'), sb);
  vm.runInContext(read('docs/pro/js/tenant-rules.js'), sb);
  return win.NBDTenantRules;
}
const TRn = rulesTR(NBD_UID, null);
const mfgOf = (tr, tier, items) => tr.warrantyLines({ tier, lineItems: items }).manufacturer;
ok('warranty-cert (shared rule): System Plus on NBD Standard/Preferred/Elite GAF roofs only',
  INCL.every((t) => /GAF System Plus Limited Warranty/.test(mfgOf(TRn, t, HDZ)))
  && !/System Plus/.test(mfgOf(TRn, 'economy', HDZ)) && !/System Plus/.test(mfgOf(TRn, 'beyond', [{ code: 'RFG 240-TAMKO-HAIL', name: 'TAMKO HailGuard' }]))
  && !/System Plus/.test(mfgOf(TRn, 'good', [{ code: 'RFG 240-TAMKO', name: 'TAMKO Heritage' }]))
  && !/System Plus/.test(mfgOf(rulesTR('someOtherCompany', { brand: { legalName: 'Oak Roofing LLC' } }), 'good', HDZ)));
ok('warranty-cert: the line names GAF System Plus as GAF\'s warranty, included with the package', /^Manufacturer warranty: GAF System Plus Limited Warranty, included with the Standard package \(subject to registration with GAF; GAF’s terms apply\)/.test(mfgOf(TRn, 'good', HDZ)), mfgOf(TRn, 'good', HDZ));
ok('warranty-cert: both the server payload and the legacy cert print that shared line',
  /manufacturerLine: lines\.manufacturer/.test(stripComments(read('docs/pro/js/warranty-cert.js'))) && /TR\.warrantyLines\(/.test(stripComments(read('docs/pro/js/warranty-cert.js'))));

// Close Board / deal room cards read tierWarrantyText (pinned above via the
// config); the agent rules reference is a server copy of the ladder.
const AG = require(path.join(ROOT, 'functions', 'agent-mcp-logic.js'));
const ref = (typeof AG.rulesReference === 'function') ? AG.rulesReference() : (AG._test && AG._test.rulesReference ? AG._test.rulesReference() : null);
const refTiers = ref ? ref.tiers : null;
ok('agent rules reference: Standard/Preferred/Elite say System Plus is included; Economy/Beyond do not',
  refTiers && INCL.every((k) => refTiers.find((t) => t.key === k).warranty.indexOf(SP) !== -1)
  && EXCL.every((k) => !/System Plus warranty included/.test(refTiers.find((t) => t.key === k).warranty)), refTiers ? '' : 'rulesReference not exported');
ok('agent rules reference: "Lifetime" is the WORKMANSHIP warranty, never a "Lifetime system warranty"',
  refTiers && !refTiers.some((t) => /Lifetime system warranty/i.test(t.warranty)));

// ═══════════════════════════════════════════════════════════════════
section('4. System Plus is a manufacturer warranty — never described as workmanship');
// ═══════════════════════════════════════════════════════════════════
const sysp = XC.find('WAR SYSP-GAF');
ok('catalog description: GAF manufacturer warranty, explicitly not workmanship', /manufacturer warranty/.test(sysp.description || sysp.desc || '')
  && !/material \+ workmanship/i.test(sysp.description || sysp.desc || '') && /not workmanship/i.test(sysp.description || sysp.desc || ''), sysp.description);
// Sweep the CRM + functions code (comments stripped) for a System Plus
// sentence that calls it workmanship coverage. "not workmanship" is the
// correct disclaimer and is allowed.
const SWEEP = [];
function walk(dir) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'vendor') walk(p); return; }
    if (/\.(js|html|hbs)$/.test(e.name)) SWEEP.push(p);
  });
}
walk(path.join(ROOT, 'docs', 'pro'));
walk(path.join(ROOT, 'functions'));
const bad = [];
SWEEP.forEach((p) => {
  const src = /\.js$/.test(p) ? stripComments(fs.readFileSync(p, 'utf8')) : fs.readFileSync(p, 'utf8');
  const re = /System Plus[^.\n]{0,90}?workmanship/gi; let m;
  while ((m = re.exec(src))) { if (!/not (a )?workmanship/i.test(m[0])) bad.push(path.relative(ROOT, p) + ': ' + m[0].slice(0, 90)); }
});
ok('no CRM/functions text calls System Plus a workmanship warranty (' + SWEEP.length + ' files)', bad.length === 0, bad.slice(0, 3).join(' | '));

// ═══════════════════════════════════════════════════════════════════
console.log('\n' + '\u2500'.repeat(50) + ' ' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
module.exports = { snapshot };
