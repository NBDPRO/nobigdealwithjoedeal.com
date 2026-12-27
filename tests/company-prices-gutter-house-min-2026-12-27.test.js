/**
 * tests/company-prices-gutter-house-min-2026-12-27.test.js — what Joe asked of
 * new quotes on 2026-12-27 and no Settings box could hold yet:
 *
 *   1. New gutters cost the same wherever they are quoted: feet, each
 *      downspout, guards, from Settings. The full gutter templates and Quick
 *      Proposal agree. Off until a company sets both prices.
 *   2. A house is billed at no fewer than the company's minimum squares, waste
 *      included. A garage is not, an insurance scope is not, and an estimate
 *      saved before the rule keeps the squares it was quoted at.
 *   3. A large chimney can have its own flashing price.
 *   4. On a cash Elite roof the intake strip starts off with the ridge vent it
 *      serves; an insurance scope keeps both.
 *   5. Every whole-house roof template carries a dumpster at its own size, and
 *      a job that takes two short visits counts two short days.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/company-prices-gutter-house-min-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(PRO_JS, f), 'utf8');
const STACK = ['estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
  'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js'];
const L = require(path.join(PRO_JS, 'quick-proposal-logic.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const FOOT = 7, FOOT2 = 9, DROP = 111, MESH = 5, MIN_SQ = 14;
function boot(pricing) {
  const win = {}; win.window = win;
  win.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  win.NBDCatalogCosts = { jobItem: () => ({ materialCost: 1, laborCost: 2 }), jobItemKeys: () => [], crewDayRates: () => ({ one: 40, two: 80, oneShort: 30, twoShort: 60 }) };
  if (pricing) win._companyProfile = { pricing };
  const el = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} });
  const sb = { window: win, localStorage: win.localStorage, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: { createElement: el, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: {}, setTimeout, clearTimeout, Date, Math, JSON };
  vm.createContext(sb);
  STACK.forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  return win;
}
const K5 = 'jt_gi_k5_seamless_full', K5G = 'jt_gi_gutters_guards_package';
const GUTTERS = { addonPrices: { guttersLf: FOOT, guttersTwoStoryLf: FOOT2, downspoutEach: DROP }, upgradePrices: { leafblaster_pro_micromesh: { cents: MESH * 100, enabled: true } } };
const total = (w, sel, opts) => w.JobTemplates.resolveSelection(sel, Object.assign({ taxOn: false }, opts || {})).totals.total;
const up25 = (n) => Math.ceil(Math.round(n * 100) / 2500) * 25;
const near = (a, b) => Math.abs(a - b) < 0.005;

// 1. gutters
{
  const w = boot(GUTTERS), plain = boot(null);
  const want = 150 * FOOT + 5 * DROP;
  // The template's own minimum still holds, so compare against it.
  const floor = (n) => Math.max(up25(n), 1000);
  ok('full gutter job = feet + five downspouts', total(w, K5) === floor(want), total(w, K5));
  ok('with guards = the same plus the guard price', total(w, K5G) === floor(want + 150 * MESH), total(w, K5G));
  ok('two stories uses the two-story price', total(w, K5, { measurements: { stories: 2 } }) === floor(150 * FOOT2 + 5 * DROP), total(w, K5, { measurements: { stories: 2 } }));
  const half = boot({ addonPrices: { guttersLf: FOOT } });
  ok('no downspout price: the template keeps its own lines', total(half, K5) === total(plain, K5) && total(half, K5G) === total(plain, K5G));
  ok('an insurance scope keeps its own lines', total(w, K5, { jobMode: 'insurance' }) === total(plain, K5, { jobMode: 'insurance' }));
  const T = w.JobTemplates.get(K5), copper = T.items.map((it) => ({ include: !it.optional, brandCode: it.code === 'GTR 5K-AL' ? 'GTR 5K-CU' : it.code }));
  ok('copper gutter keeps its own lines', total(w, [{ templateId: K5, itemChoices: copper }]) === total(plain, [{ templateId: K5, itemChoices: copper }]));
  const typed = T.items.map((it) => ({ include: !it.optional, brandCode: it.code, unitPriceOverride: it.code === 'GTR 5K-AL' ? 20 : null }));
  const typedR = w.JobTemplates.resolveSelection([{ templateId: K5, itemChoices: typed }], { taxOn: false });
  ok('a price typed on the gutter line still wins', typedR.warnings.some((x) => /^Priced manually/.test(x)) && typedR.totals.total > total(w, K5), typedR.totals.total);

  // A repair on the same quote still pays for its own trip, whichever is picked first.
  const REP = 'jt_rr_pipe_boot_1';
  const a = total(w, [{ templateId: K5 }, { templateId: REP }]), b = total(w, [{ templateId: REP }, { templateId: K5 }]);
  ok('gutters plus a repair: the repair keeps its trip charge, in either order', a === b && a > total(w, K5), [a, b]);

  // Quick Proposal: the same numbers, line by line.
  const flat = (ft, stories, guards, over) => {
    const o = Object.assign({ gutterPerFoot: FOOT, gutterTwoStoryPerFoot: FOOT2, downspoutEach: DROP, guardPerFoot: MESH }, over || {});
    const s = L.selection(Object.assign({ on: [K5], answers: { [K5]: { ft, stories, guards } }, template: (id) => w.JobTemplates.get(id) }, o));
    const p = s.picks[0], items = w.JobTemplates.get(p.id).items;
    return p.flat ? items.reduce((sum, it, i) => sum + (it.optional ? 0 : (p.flat[i] || 0) * (p.qty[i] != null ? p.qty[i] : it.qty)), 0) : null;
  };
  ok('Quick Proposal charges the downspouts', near(flat(150, 1, 0), want), flat(150, 1, 0));
  ok('Quick Proposal: guards and two stories', near(flat(150, 1, 1), want + 150 * MESH) && near(flat(150, 2, 0), 150 * FOOT2 + 5 * DROP), [flat(150, 1, 1), flat(150, 2, 0)]);
  ok('Quick Proposal: twice the feet, twice the downspouts', near(flat(300, 1, 0), 2 * want), flat(300, 1, 0));
  ok('Quick Proposal: no downspout price, the per-foot price is the job, as before', near(flat(150, 1, 0, { downspoutEach: 0 }), 150 * FOOT) && flat(150, 1, 1, { downspoutEach: 0 }) === null);
}

// 2. the fewest squares billed on a house
{
  const on = boot({ minHouseSq: MIN_SQ }).EstimateBuilderV2, off = boot(null).EstimateBuilderV2;
  const small = { rawSqft: 1000, pitch: '6/12', tier: 'better', stories: 2 };   // 11.5 to 12 SQ with waste
  const big = Object.assign({}, small, { rawSqft: 3000 });
  const s = on.calculatePerSq(small);
  ok('a small house is billed at the minimum', s.sq === MIN_SQ && s.minSqApplied === true && s.measuredSq < MIN_SQ && s.baseTotal === MIN_SQ * s.rate, [s.sq, s.measuredSq]);
  ok('its per-square extras are billed on the same squares', near(s.addOns.story, MIN_SQ * on.effectiveAddonPrices().twoStoryPerSq));
  ok('a bigger house is untouched', on.calculatePerSq(big).total === off.calculatePerSq(big).total);
  ok('off by default', off.calculatePerSq(small).minSqApplied === false && off.calculatePerSq(small).sq === off.calculatePerSq(small).measuredSq);
  ok('a garage, shed or porch is billed at its own size', on.calculatePerSq(Object.assign({ smallBuilding: true }, small)).total === off.calculatePerSq(small).total);
  ok('an estimate saved before the rule keeps its squares', on.calculatePerSq(Object.assign({ minSqRule: 0 }, small)).total === off.calculatePerSq(small).total);
  ok('no roof measured yet: nothing is billed', on.calculatePerSq({ rawSqft: 0, tier: 'better' }).sq === 0);
  ok('a blank, zero or junk setting is off', ['', null, 0, -5, 'abc'].every((v) => on.minHouseSqOf(v) === 0));

  const w = boot({ minHouseSq: MIN_SQ }), plain = boot(null);
  const home = w.JobTemplates.resolveSelection('jt_fr_compact_home', { taxOn: false });
  ok('the compact home template is billed at the minimum and its line says so', home.perSq.sq === MIN_SQ && home.lines.some((l) => l.name.indexOf(MIN_SQ + ' SQ minimum') !== -1), home.lines[0].name);
  ok('the garage template is not', total(w, 'jt_fr_garage') === total(plain, 'jt_fr_garage'));
  ok('an insurance scope is not', total(w, 'jt_fr_compact_home', { jobMode: 'insurance' }) === total(plain, 'jt_fr_compact_home', { jobMode: 'insurance' }));
  const pay = w.JobTemplates.buildEstimatePayload(home, {});
  ok('a new estimate is stamped with the rule', pay.minSqRule === 1 && pay.smallBuilding === false && pay.chimneyLarge === false);
  const ui = read('estimate-v2-ui.js');
  ok('an estimate with no stamp reopens without it', /minSqRule:\s+doc\.minSqRule === 1 \? 1 : 0,/.test(ui) && /smallBuilding:\s+doc\.smallBuilding === true,/.test(ui) && /chimneyLarge:\s+doc\.chimneyLarge === true,/.test(ui));
}

// 3. large chimney
{
  const w = boot({ addonPrices: { chimneyFlash: 210, chimneyFlashLarge: 320 } }), one = boot({ addonPrices: { chimneyFlash: 210 } });
  const roof = { rawSqft: 2500, pitch: '6/12', tier: 'better', hasChimneyFlash: true };
  const ch = (x, o) => x.EstimateBuilderV2.calculatePerSq(Object.assign({}, roof, o || {})).addOns.chimneyFlash;
  ok('small and large each at their own price', ch(w) === 210 && ch(w, { chimneyLarge: true }) === 320);
  ok('no large price set: the one price', ch(one, { chimneyLarge: true }) === 210);
  ok('large alone adds nothing without chimney flashing', ch(w, { chimneyLarge: true, hasChimneyFlash: false }) === 0);
  const t = (x, m) => total(x, 'jt_fr_asphalt_better', { measurements: m });
  ok('a roof template reads the large chimney box', t(w, { chimneyLarge: true }) > t(w, {}));
  ok('the box shows only for a company with a large price', w.JobTemplates.measurementsUsed('jt_fr_asphalt_better').chimneyLarge === true && !one.JobTemplates.measurementsUsed('jt_fr_asphalt_better').chimneyLarge);
}

// 4. the intake strip, on the real build screen code
{
  const w = require('./lib/estimate-world')(true);
  const paper = (jobMode) => w.JobTemplatesUI.quickPaper({ picks: [{ id: 'jt_fr_asphalt_best', qty: {}, sized: true }], measurements: { rawSqft: 2000, eaveLf: 120 }, tier: 'best', jobMode, permit: false });
  const has = (p) => !!p && p.rows.some((r) => /SmartVent/.test(r.name));
  ok('cash Elite roof: no intake strip', !!paper('cash') && !has(paper('cash')), paper('cash') && paper('cash').rows.map((r) => r.name));
  ok('insurance Elite roof keeps it', has(paper('insurance')));
}

// 5. dumpster and short visits
{
  const w = boot(null), JT = w.JobTemplates;
  const HOUSE = ['jt_fr_asphalt_good', 'jt_fr_asphalt_better', 'jt_fr_asphalt_best', 'jt_fr_hail_impact', 'jt_fr_tamko_hailguard', 'jt_fr_full_redeck', 'jt_fr_two_layer_tearoff', 'jt_fr_steep_cutup', 'jt_fr_compact_home'];
  const bins = (id) => JT.resolveSelection(id, {}).lines.filter((l) => /^DSP \d+YD$/.test(l.code) && l.quantity > 0).length;
  ok('each house roof template has one dumpster at its own size', HOUSE.every((id) => bins(id) === 1), HOUSE.map((id) => id + ' ' + bins(id)));
  const d = JT.crewDaysOf(JT.get('jt_in_drywall_leak'));
  ok('drywall counts two short visits', d.days === 2 && d.short === true, d);
  ok('a crewDays template without crewShort still counts whole days', JT.crewDaysOf({ crewDays: 2 }).short === false);
}

console.log('company-prices-gutter-house-min-2026-12-27: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
