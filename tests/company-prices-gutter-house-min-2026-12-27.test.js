/**
 * tests/company-prices-gutter-house-min-2026-12-27.test.js — what Joe asked of
 * new quotes on 2026-12-27 and no Settings box could hold yet:
 *
 *   1. New gutters cost the same wherever they are quoted: feet, each
 *      downspout, guards, from Settings. The full gutter templates and Quick
 *      Proposal agree. Off until a company sets both prices.
 *   2. A house is billed at no fewer than the company's minimum squares, waste
 *      included. A garage is not, an insurance scope is not, and an estimate
 *      saved before the rule keeps the squares it was quoted at. Repair work is
 *      not. Every customer paper says the squares billed and the roof's size.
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
  // Ticked by its own name, the gutters and guards package asks its size like the gutter job
  // does. It used to ask nothing, and the downspouts fell to ten feet (2026-12-27).
  const byName = (answers) => {
    const s = L.selection({ on: [K5G], answers: { [K5G]: answers }, template: (id) => w.JobTemplates.get(id),
      gutterPerFoot: FOOT, gutterTwoStoryPerFoot: FOOT2, downspoutEach: DROP, guardPerFoot: MESH });
    const p = s.picks[0], items = w.JobTemplates.get(p.id).items;
    return items.reduce((sum, it, i) => sum + (it.optional ? 0 : (p.flat[i] || 0) * p.qty[i] || (p.flat[i] ? NaN : 0)), 0);
  };
  ok('Quick Proposal: the guards package opens by asking its feet', L.openQuestions(K5G, {}, w.JobTemplates.get(K5G)).map((q) => q.k).join() === 'ft');
  ok('Quick Proposal: the guards package by name = the gutter job with guards', near(byName({ ft: 150 }), flat(150, 1, 1)) && near(byName({ ft: 220, stories: 2 }), flat(220, 2, 1)), [byName({ ft: 150 }), byName({ ft: 220, stories: 2 })]);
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
  const WORDS = 'Preferred roof system — Roof size used for this estimate: 1,200 square feet before waste. Minimum pricing applies: priced at 14 roofing squares. One roofing square = 100 square feet.';
  ok('the compact home template is billed at the minimum and its line says both sizes', home.perSq.sq === MIN_SQ && home.lines[0].name === WORDS, home.lines[0].name);
  ok('a roof at or over the minimum keeps the short line', /^Preferred roof system \([\d.]+ SQ\)$/.test(w.JobTemplates.resolveSelection('jt_fr_asphalt_better', { taxOn: false }).lines[0].name));
  const named = (min) => boot({ minHouseSq: min }).JobTemplates.resolveSelection('jt_fr_compact_home', { taxOn: false, measurements: { rawSqft: 80 } }).lines[0].name;
  ok('one square is singular, a fraction prints as set', /priced at 1 roofing square\. One/.test(named(1)) && /priced at 1\.5 roofing squares\./.test(named(1.5)), [named(1), named(1.5)]);
  ok('the garage template is not', total(w, 'jt_fr_garage') === total(plain, 'jt_fr_garage'));
  const both = (ids) => w.JobTemplates.resolveSelection(ids.map((templateId) => ({ templateId })), { taxOn: false, measurements: { rawSqft: 870 } });
  for (const ids of [['jt_fr_compact_home', 'jt_fr_garage'], ['jt_fr_garage', 'jt_fr_compact_home']]) {
    const r = both(ids);
    ok('a garage on the quote leaves the minimum on the house (Joe, 2026-12-27): ' + ids[0], r.perSq.sq === MIN_SQ && r.perSq.minSqApplied === true && w.JobTemplates.buildEstimatePayload(r, {}).smallBuilding === false, r.perSq);
  }
  ok('...a gutter job beside a lone garage does not put one on it', both(['jt_fr_garage', K5]).perSq.minSqApplied === false && w.JobTemplates.buildEstimatePayload(both(['jt_fr_garage', K5]), {}).smallBuilding === true);
  ok('an insurance scope is not', total(w, 'jt_fr_compact_home', { jobMode: 'insurance' }) === total(plain, 'jt_fr_compact_home', { jobMode: 'insurance' }));
  const pay = w.JobTemplates.buildEstimatePayload(home, {});
  ok('the saved row carries the whole line', pay.rows[0].desc === WORDS, pay.rows[0]);
  ok('a new estimate is stamped with the rule', pay.minSqRule === 1 && pay.smallBuilding === false && pay.chimneyLarge === false);
  const ui = read('estimate-v2-ui.js');
  ok('an estimate with no stamp reopens without it', /minSqRule:\s+doc\.minSqRule === 1 \|\| doc\.minSqRule === 2 \? doc\.minSqRule : 0,/.test(ui) && /smallBuilding:\s+doc\.smallBuilding === true,/.test(ui) && /chimneyLarge:\s+doc\.chimneyLarge === true,/.test(ui));
}

// 2b. every paper a homeowner reads says the squares billed AND the roof's size
{
  const NOTE = 'Minimum pricing applies: priced at 14 roofing squares. Roof size used for this estimate: 1,000 square feet before waste. One roofing square = 100 square feet.';
  const BROWSER = require(path.join(PRO_JS, 'customer-estimate-rows.js')), SERVER = require('../functions/customer-estimate-rows.js');
  const world = require('./lib/estimate-world');
  for (const nbd of [true, false]) {
    const who = nbd ? 'NBD' : 'another company', w = world(nbd), UI = w.EstimateV2UI, T = UI._test, st = UI.getState();
    w._companyProfile = Object.assign({}, w._companyProfile, { pricing: { minHouseSq: MIN_SQ } });
    st.mode = 'per-sq'; st.jobMode = 'cash'; st.tier = 'better'; st.scope = [{ code: 'LAB TO1', overrides: {} }];
    Object.assign(st.measurements, { rawSqft: 1000, pitch: 6 });
    const est = T.effectiveEstimate(), doc = T.buildSavePayload(est, st);
    ok(who + ': a per-square estimate keeps the squares billed and the roof size', doc.roofMin && doc.roofMin.sq === MIN_SQ && doc.roofMin.sqft === 1000 && Object.keys(doc.roofMin).length === 2, doc.roofMin);
    ok(who + ': the browser and the server write the same sentence', BROWSER.minRoofNote(doc) === NOTE && SERVER.minRoofNote(doc) === NOTE, SERVER.minRoofNote(doc));
    ok(who + ': the quote on screen prints it', w.EstimateFinalization.formatEstimate(est, 'retail-quote', { customer: {}, measurements: st.measurements }).html.indexOf(NOTE) !== -1);
    ok(who + ': the PDF payload carries it', w.EstimateFinalization.scopeData(est, { customer: {}, measurements: st.measurements }).minimumNote === NOTE);
    ok(who + ': the document line says it', SERVER.buildDocLineItems(doc)[0].description === 'Roofing system — Preferred tier. ' + NOTE, SERVER.buildDocLineItems(doc)[0].description);
    ok(who + ': a clean reopen prints the same', SERVER.minRoofNote(T.reconstructEstimateFromSaved(doc)) === NOTE);
    st.measurements.rawSqft = 3000; st.customer = Object.assign({}, st.customer, { address: '1 Test St, Dayton, OH 45402' });   // over $25,000 it needs its state
    const big = T.buildSavePayload(T.effectiveEstimate(), st);
    ok(who + ': a bigger house says nothing and clears the saved note', big.roofMin === null && SERVER.minRoofNote(big) === '');
    st.measurements.rawSqft = 200; st.workKind = 'repair';
    const rep = T.effectiveEstimate();
    st.workKind = null; const roof = T.effectiveEstimate();
    ok(who + ': repair work is billed at its own size (Joe, 2026-12-27)', rep.priceMode === 'per-sq' && rep.roofMin === null && !!roof.roofMin && rep.total < roof.total, [rep.total, roof.total]);
    st.jobMode = 'insurance';
    ok(who + ': an insurance scope has no minimum to say', !T.effectiveEstimate().roofMin);
  }
  // Signing locks it: a settings change afterwards cannot alter what was signed.
  const signed = { grandTotal: 5000, priceMode: 'per-sq', roofMin: { sq: 14, sqft: 1000 } };
  signed.signedPrice = { fields: SERVER.signedPriceSnapshot(signed), fingerprint: SERVER.pricedFingerprint(signed), totalCents: 500000 };
  ok('the signed copy keeps its own note', SERVER.minRoofNote(SERVER.signedView(Object.assign({}, signed, { roofMin: { sq: 20, sqft: 1000 } }))) === NOTE);
  ok('no minimum is the same version as an estimate signed before this', SERVER.pricedFingerprint({ grandTotal: 5000, roofMin: null }) === SERVER.pricedFingerprint({ grandTotal: 5000 }));
  // The PDF exported from the customer page. (estimate-view-details and close-flow run the portal, estimate page and deal page.)
  const drawn = [], pdf = new Proxy({ internal: { pageSize: { getWidth: () => 216 } }, splitTextToSize: (x) => [String(x)], getNumberOfPages: () => 1, text: (x) => drawn.push(String(x)) }, { get: (o, k) => (k in o ? o[k] : () => {}) });
  require(path.join(PRO_JS, 'customer-estimate-pdf.js')).draw(pdf, { grandTotal: 9000, priceMode: 'per-sq', tier: 'better', rows: [{ desc: 'x', total: 1 }], roofMin: { sq: 14, sqft: 1000 } }, { rows: BROWSER });
  ok('the exported PDF says it once', drawn.filter((x) => x === NOTE).length === 1, drawn);

  // Quick Proposal: the size line names both, on the house only.
  const QQ = require('../functions/quick-quote-logic.js'), H = 'jt_fr_asphalt_better', G = 'jt_gr_guard_install_50lf';
  const p = { totalCents: 900000, tier: 'Preferred', warranty: '', minSq: 14, rows: [{ name: 'Roof', qty: 1, unit: 'JOB', cents: 900000 }], scopes: [{ id: H, name: 'Roof', text: 'New roof.' }, { id: G, name: 'Guards', text: 'Guards.' }] };
  const text = (over, words) => L.quoteFrom(Object.assign({}, p, over || {}), words || { [H]: { size: { sq: 8, guess: true } } }, QQ, false, { [H]: 800000, [G]: 100000 }).intro;
  ok('Quick Proposal says the roof size and the squares billed', text().indexOf('Roof size used for this estimate: about 8 squares (800 square feet) before waste. Minimum pricing applies: priced at 14 roofing squares. One roofing square = 100 square feet.') !== -1 && text().split('Minimum pricing').length === 2, text());
  ok('...one square stays singular', /estimate: 1 square \(100 square feet\) before waste/.test(text(null, { [H]: { size: { sq: 1, guess: false } } })));
  ok('...with no size line the minimum is still said', /New roof\.\nMinimum pricing applies: priced at 14 roofing squares\./.test(text(null, {})), text(null, {}));
  ok('...no minimum, the old line', /Roof size this price is based on: about 8 squares \(800 square feet\)\./.test(text({ minSq: 0 })) && !/Minimum/.test(text({ minSq: 0 })));
  const w = world(true); w._companyProfile = { pricing: { minHouseSq: MIN_SQ } };
  const quick = (id, sqft) => w.JobTemplatesUI.quickPaper({ picks: [{ id, qty: {}, sized: true }], measurements: { rawSqft: sqft }, tier: 'better', jobMode: 'cash', permit: false }).minSq;
  ok('the real build screen hands the minimum over, never for a garage', quick(H, 800) === 14 && quick(H, 3000) === 0 && quick('jt_fr_garage', 400) === 0, [quick(H, 800), quick(H, 3000), quick('jt_fr_garage', 400)]);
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

// 6. the contract the homeowner signs (async: the PDF is built for real)
(async () => {
  const NOTE = 'Minimum pricing applies: priced at 14 roofing squares. Roof size used for this estimate: 1,000 square feet before waste. One roofing square = 100 square feet.';
  const build = (scopeNote) => require('../functions/estimate-esign-pdf.js').buildEstimateContractPdf({ companyName: 'Acme', customer: { name: 'Pat', address: '1 Main St' }, lines: [], scopeNote, tierName: 'Preferred', totalCents: 900000, signers: [{ id: 's', name: 'Pat' }] });
  const said = async (n) => JSON.stringify((await build(n)).readable).indexOf('Minimum pricing applies: priced at 14 roofing squares.') !== -1;
  ok('the contract says it under the scope, and nothing without a minimum', await said(NOTE) && !(await said('')));
  console.log('company-prices-gutter-house-min-2026-12-27: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
