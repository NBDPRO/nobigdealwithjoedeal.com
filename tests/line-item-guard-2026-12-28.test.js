/**
 * tests/line-item-guard-2026-12-28.test.js — the standing guard over every line
 * item, template and preset. A new or edited line fails here when it:
 *
 *   1. has no cost behind it, or no counting rule;
 *   2. counts in the wrong kind of unit (a length for square feet, the roof's
 *      size for a paint job);
 *   3. carries another line's cost without its name saying so;
 *   4. names one maker under another maker's code;
 * and a scope fails when it:
 *   5. puts one maker's product or warranty cost on another maker's roof;
 *   6. starts with a product we no longer sell;
 *   7. bills the same work twice.
 *
 * An exception goes in the lists below WITH its reason, in the PR that needs it.
 * Zero deps. Run: node tests/line-item-guard-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const none = (name, list) => ok(name, list.length === 0, list.slice(0, 60));

const w = world(true), EL = w.EstimateLogic, cat = w.NBD_XACT_CATALOG, JT = w.JobTemplates, RS = w.NBDRoofSystems;
const T = w.EstimateV2UI._test, st = w.EstimateV2UI.getState();
const M = { rawSqft: 2000, waste: 1.15, pitch: 6, eaveLf: 120, rakeLf: 60, ridgeLf: 40, hipLf: 20, valleyLf: 30, wallLf: 25, chimneys: 1, skylights: 1, pipes: 3, stories: 1, deckReplacePct: 0.2 };
const count = (code, over) => EL.resolveLineItem(cat.find(code), Object.assign({}, M, over), {}).quantity;

// Counted across units on purpose.
const ACROSS = {
  'RFG IWS': '3 ft courses along the eaves and valleys, in squares', 'RFG IWS-HT': 'same', 'RFG IWS-TAMKO': 'same', 'RFG IWS-GAF-WW': 'same', 'RFG IWS-GAF-SG': 'same', 'RFG RNB-MEM': 'same', 'LAB INST-IWS': 'the labor for it',
  'RFG STPF-AL': 'one piece per course of wall', 'RFG STPF-CU': 'same',
  'RFG BOX-STD': 'one vent per 300 sq ft', 'RFG BOX-PRE': 'same', 'RFG TURB': 'one per 600 sq ft', 'RFG TURB14': 'one per 800 sq ft', 'RFG SFT-I': 'one vent per 4 ft of eave',
  'RFG CLIPS': 'two per foot of eave', 'RFG SCRW-M': '80 screws a square', 'RFG CAP-P': '100 caps a square', 'GTR HNG-H': 'one hanger every 2 ft', 'CUP HC': 'one per rafter along the eave',
  'DSP 10YD': 'picked by the size of the roof', 'DSP 20YD': 'same', 'DSP 30YD': 'same', 'DSP 40YD': 'same',
};
// A line whose cost is other lines' costs, and the words its name must carry.
const CARRIES = { 'LAB JSP-SYS': { 'LAB JSP': /jobsite protection/i, 'WAR SYSP-GAF': /warranty registration/i } };
// Two lines that bill the same work: never both on one scope.
const SAME_WORK = [['CUP KICK', 'RFG KICK'], ['CUP DRPE', 'RFG DRPE-AL'], ['CUP DRPE', 'RFG DRPE-ST'], ['CUP IWS-E', 'RFG IWS'], ['CUP IWS-E', 'RFG IWS-HT'], ['CUP IWS-E', 'RFG IWS-TAMKO'],
  ['SPC CRK', 'RFG CHIM-SAD'], ['LAB CHM-D', 'RFG CHIM-STD'], ['LAB SKY-D', 'RFG SKY-STD'], ['LAB JSP', 'LAB JSP-SYS'], ['LND TRP-G', 'LAB JSP'], ['LND TRP-G', 'LAB JSP-SYS'], ['WAR SYSP-GAF', 'LAB JSP-SYS'],
  ['LAB INST-SH', 'RFG 240-GAF-HDZ'], ['LAB TO1', 'LAB TO2'], ['LAB TO2', 'LAB TO3'], ['PRM RES-OH', 'PRM RES-KY']];

// Kept as they are, with the reason.
const FINE = [
  [/^jt_lf_(chimney|skylight)_\S+ .*(CHM-D|SKY-D)/, 'a leak repair is mostly hand flashing: the kit and the detail time are both the job'],
  [/^jt_mt_warranty_compliance .*WAR MFG/, 'the job is the registration itself'],
];

// 1 to 4: every catalog line
const items = cat.items.map((i) => cat.find(i.code));
ok('the whole catalog is here', items.length >= 290, items.length);
none('every line has a cost', items.filter((i) => { const r = EL.resolveLineItem(i, M, {}); return !(r.materialCostPerUnit + r.laborCostPerUnit > 0); }).map((i) => i.code));
none('every line has a counting rule of its own or its group\'s', items.filter((i) => !i.qtyFormula && !EL.QTY_BY_CODE[i.code] && !EL.QTY_BY_SUB[i.sub] && !EL.QTY_BY_SUB[i.category] && !['EA', 'HR', 'JOB', 'DAY', 'RM', 'LF'].includes(i.unit)).map((i) => i.code + ' (' + i.unit + ')'));
const LONGER = { eaveLf: 240, rakeLf: 120, ridgeLf: 80, hipLf: 40, valleyLf: 60, wallLf: 50 };
none('no line counts in the wrong kind of unit', items.filter((i) => {
  if (ACROSS[i.code]) return false;
  const area = [4000, 3000, 1000].some((n) => count(i.code, { rawSqft: n }) !== count(i.code)), length = count(i.code, LONGER) !== count(i.code);
  return i.unit === 'SQ' || i.unit === 'SF' ? length : i.unit === 'LF' ? area : area || length;
}).map((i) => i.code + ' (' + i.unit + '): ' + EL.inferQtyFormula(i, EL.QTY_RULES)));
none('nothing inside the house, in the yard or on the gutters follows the roof\'s size', items.filter((i) => ['interior', 'protection', 'gutters', 'emergency', 'equipment', 'specialty', 'permits'].includes(i.category) && count(i.code, { rawSqft: 9000 }) !== count(i.code)).map((i) => i.code));
none('no count is negative or not a number', items.filter((i) => [M, {}, { rawSqft: 0 }].some((m) => { const q = EL.resolveLineItem(i, m, {}).quantity; return !(q >= 0) || !Number.isFinite(q); })).map((i) => i.code));
none('a line that carries another line\'s cost says so in its name', cat.items.filter((i) => Array.isArray(i.composedOf)).filter((i) => !CARRIES[i.code] || i.composedOf.some((c) => !CARRIES[i.code][c] || !CARRIES[i.code][c].test(i.name))).map((i) => i.code));
const MAKERS = ['gaf', 'tamko', 'owens corning', 'certainteed', 'atlas', 'malarkey', 'iko'];
none('no line names two makers, or a maker its code is not', items.filter((i) => {
  const said = MAKERS.filter((m) => new RegExp('\\b' + m + '\\b', 'i').test(i.name + ' ' + (i.desc || i.description || ''))), own = RS.makerOf(i.code);
  return said.length > 1 || (own && said.length && !said.includes(own));
}).map((i) => i.code));
none('no two lines share a name', items.filter((i, n) => items.findIndex((x) => x.name.toLowerCase() === i.name.toLowerCase()) !== n).map((i) => i.code + ' ' + i.name));

// 5 to 7: every scope we load for the rep
function check(where, lines, problems) {
  const on = lines.filter((l) => l && l.quantity > 0), codes = on.map((l) => l.code), shingle = RS.shingleOf(on), brand = RS.brandOf(on);
  if (shingle && on.length > 8) {
    on.forEach((l) => { const m = RS.makerOf(l.code); if (m && brand && m !== brand) problems.push(where + ': ' + l.code + ' on a ' + brand + ' roof'); });
    if (!brand && on.some((l) => l.code === 'LAB JSP-SYS' && l.retailTotal > 0)) problems.push(where + ': GAF warranty cost on ' + shingle);
    if (brand === 'tamko' && on.some((l) => l.code === 'LAB JSP-SYS' && l.retailTotal > 0)) problems.push(where + ': GAF warranty cost on a TAMKO roof');
  }
  codes.forEach((c) => { if (!RS.offered(c)) problems.push(where + ': ' + c + ' is not sold any more'); });
  SAME_WORK.forEach(([a, b]) => { if (codes.includes(a) && codes.includes(b)) problems.push(where + ': ' + a + ' and ' + b + ' bill the same work'); });
  on.forEach((l) => { if (!Number.isFinite(l.retailTotal) || l.retailTotal < 0) problems.push(where + ': ' + l.code + ' has no price'); });
}
const TIERS = RS.TIERS, bad = [];
let scopes = 0;
JT.list().map((t) => JT.get(t.id)).forEach((t) => {
  // A template's hidden lines at Economy carry the maker of a shingle the paper never names, so the tier is swept with prices only.
  (t.tierPriced ? TIERS : ['better']).forEach((tier) => ['cash', 'insurance'].forEach((jobMode) => {
    const r = JT.resolveSelection(t.id, { tier, jobMode, measurements: Object.assign({}, t.tierPriced ? M : {}) });
    scopes++;
    if (!r.totals || !(r.totals.total > 0)) { bad.push(t.id + ' has no total'); return; }
    check(t.id + ' ' + tier + ' ' + jobMode, r.lines, bad);
  }));
});
['standard-reroof', 'storm-claim', 'full-redeck', 'hail-damage-insurance', 'tamko-storm-hailguard'].forEach((p) => TIERS.forEach((tier) => ['gaf', 'tamko'].forEach((brand) => ['cash', 'insurance'].forEach((jobMode) => {
  Object.assign(st, { tier, roofBrand: brand, jobMode, mode: 'line-item' }); w.EstimateV2UI.loadPreset(p); Object.assign(st.measurements, M); st._reopenedClean = false;
  scopes++;
  check('preset ' + p + ' ' + tier + ' ' + brand + ' ' + jobMode, T.effectiveEstimate().lines, bad);
}))));
// The same after the rep taps from tier to tier and maker to maker.
[['cash', 'line-item'], ['insurance', 'line-item']].forEach(([jobMode, mode]) => ['gaf', 'tamko'].forEach((brand) => TIERS.forEach((t1) => TIERS.forEach((t2) => ['gaf', 'tamko'].forEach((b2) => {
  Object.assign(st, { tier: t1, roofBrand: brand, jobMode, mode }); w.EstimateV2UI.loadPreset('storm-claim'); Object.assign(st.measurements, M);
  T.setTierChoice(t2); w.EstimateV2UI.setRoofBrand(b2); T.setTierChoice('better');
  scopes++;
  check('storm-claim ' + jobMode + ' ' + brand + ' ' + t1 + ', then ' + t2 + ', ' + b2 + ', better', T.effectiveEstimate().lines, bad);
})))));
ok('a few hundred scopes were checked', scopes >= 300, scopes);
none('every template and preset fits the roof it is for', bad.filter((b) => !FINE.some(([re]) => re.test(b))));

console.log('line-item-guard: ' + passed + ' passed, ' + failed + ' failed (' + items.length + ' lines, ' + scopes + ' scopes)');
process.exit(failed ? 1 : 0);
