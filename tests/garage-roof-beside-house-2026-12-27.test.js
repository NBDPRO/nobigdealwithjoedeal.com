/**
 * tests/garage-roof-beside-house-2026-12-27.test.js — a house and a garage on
 * one Job Templates quote (Joe, 2026-12-27).
 *
 * One set of measurements sized both roofs, so the garage's own roof was in no
 * price. Now the garage has its own size box, its own package line at its own
 * squares, and its own material quantities; the permit, dumpster, delivery and
 * the small-roof minimum stay on the house, once.
 *
 * Every dollar figure here is an INVENTED test value, never a real rate.
 * Zero deps. Run: node tests/garage-roof-beside-house-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PRO_JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(PRO_JS, f), 'utf8');
const STACK = ['estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
  'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js'];
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }
const near = (a, b) => Math.abs(a - b) < 0.011;

const RATE = 100, MIN_SQ = 16, FLOOR = 3000;
const PRICING = { minHouseSq: MIN_SQ, tierRates: { economy: 90, good: RATE, better: 110, best: 120, beyond: 130 }, smallRoofMinimum: { underSq: 20, amount: FLOOR } };
function boot(pricing) {
  const win = {}; win.window = win;
  win.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  win.NBDCatalogCosts = { jobItem: () => ({ materialCost: 1, laborCost: 2 }), jobItemKeys: () => [], crewDayRates: () => null };
  if (pricing) win._companyProfile = { pricing };
  const el = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, addEventListener() {}, setAttribute() {} });
  const sb = { window: win, localStorage: win.localStorage, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    document: { createElement: el, addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] },
    navigator: {}, setTimeout, clearTimeout, Date, Math, JSON };
  vm.createContext(sb);
  STACK.forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  return win;
}
const HOUSE = 'jt_fr_asphalt_good', GARAGE = 'jt_fr_garage';
const pick = (ids) => ids.map((templateId) => ({ templateId }));
const quote = (w, ids, m, o) => w.JobTemplates.resolveSelection(pick(ids), Object.assign({ taxOn: false, tier: 'good', permit: false,
  measurements: Object.assign({ rawSqft: 1000, pitch: 6, waste: 1.15, stories: 1, tearOffLayers: 1, chimneys: 0, skylights: 0, pipes: 2 }, m || {}) }, o || {}));
const pkgs = (r) => r.lines.filter((l) => /^JT PKG-/.test(l.code));
const isG = (l) => (l.tags || []).indexOf('garage-roof') !== -1;
const w = boot(PRICING), JT = w.JobTemplates;

// ── the price ──
{
  const house = quote(w, [HOUSE]), both = quote(w, [HOUSE, GARAGE], { garageSqft: 400 });
  const [h, g] = pkgs(both);
  ok('two roof lines, the house first', pkgs(both).length === 2 && h.code === 'JT PKG-GOOD' && g.code === 'JT PKG-GOOD-GARAGE', pkgs(both).map((l) => l.code));
  ok('the house is billed at its minimum, exactly as without the garage', both.perSq.sq === MIN_SQ && both.perSq.subtotal === house.perSq.subtotal, [both.perSq, house.perSq]);
  ok('the garage adds its own squares at the package rate and nothing else', near(both.totals.subtotal - house.totals.subtotal, 4.6 * RATE), both.totals.subtotal - house.totals.subtotal);
  // Joe's example: a 10-square house and a garage that bills at 4 squares = 16 + 4 squares.
  const four = quote(w, [HOUSE, GARAGE], { garageSqft: 400 / 1.15 });
  ok('16 + 4 squares', near(four.totals.subtotal - house.totals.subtotal, 4 * RATE), four.totals.subtotal - house.totals.subtotal);
  ok('either order, one price', quote(w, [GARAGE, HOUSE], { garageSqft: 400 }).totals.total === both.totals.total);
  ok('the garage alone keeps the small-roof minimum', quote(w, [GARAGE], { rawSqft: 400 }).perSq.subtotal === FLOOR);
  const steep = quote(w, [HOUSE, GARAGE], { garageSqft: 400, pitch: 10, waste: 1.2, stories: 2 });
  const steepHouse = quote(w, [HOUSE], { pitch: 10, waste: 1.2, stories: 2 });
  ok('a steep two-story house charges neither on a low garage', near(steep.totals.subtotal - steepHouse.totals.subtotal, 4.6 * RATE), steep.totals.subtotal - steepHouse.totals.subtotal);
  const add = w.EstimateBuilderV2.effectiveAddonPrices();
  const steepG = quote(w, [HOUSE, GARAGE], { garageSqft: 400, garagePitch: 9 });
  ok('a steep garage pays for its own pitch', near(steepG.totals.subtotal - house.totals.subtotal, 4.68 * (RATE + add.steepPerSq)), steepG.totals.subtotal - house.totals.subtotal);
  ok('no tenant minimum, no change to the house', quote(boot(null), [HOUSE, GARAGE], { garageSqft: 400 }).perSq.minSqApplied === false);
}

// ── the words: each roof's own size ──
{
  const unit = ' One roofing square = 100 square feet.';
  const [h, g] = pkgs(quote(w, [HOUSE, GARAGE], { garageSqft: 400 }));
  ok('the house says both sizes, in the approved words', h.name === 'Standard roof system — Roof size used for this estimate: 1,000 square feet before waste. Minimum pricing applies: priced at 16 roofing squares.' + unit, h.name);
  ok('the garage says its own, in Lincoln\'s words', g.name === "Standard roof system — Garage roof. Roof size used for this estimate: 400 square feet before waste. Priced at this garage's own size: 4.6 roofing squares." + unit, g.name);
  const over = quote(w, [HOUSE, GARAGE], { rawSqft: 2000, garageSqft: 400 }), big = pkgs(over);
  ok('a house over the minimum keeps its short line, and the garage is still added', big[0].name === 'Standard roof system (23 SQ)' && big.length === 2 && near(over.totals.subtotal - quote(w, [HOUSE], { rawSqft: 2000 }).totals.subtotal, 4.6 * RATE), big.map((l) => l.name));
  ok('one square is singular', / size: 1 roofing square\. One/.test(pkgs(quote(w, [HOUSE, GARAGE], { garageSqft: 100 / 1.15 }))[1].name));
  ok('one roof keeps the short line', pkgs(quote(w, [HOUSE], { rawSqft: 2000 }))[0].name === 'Standard roof system (23 SQ)');
}

// ── the scope: the garage's material at the garage's size ──
{
  const both = quote(w, [HOUSE, GARAGE], { garageSqft: 400 }), house = quote(w, [HOUSE]);
  const g = both.lines.filter(isG), qty = (ls, code) => (ls.find((l) => l.code === code) || {}).quantity;
  ok('garage shingles are sized by the garage, house shingles by the house', near(qty(g, 'RFG SYN'), 4.6) && near(qty(both.lines.filter((l) => !isG(l)), 'RFG SYN'), qty(house.lines, 'RFG SYN')), [qty(g, 'RFG SYN'), qty(house.lines, 'RFG SYN')]);
  ok('its eaves are scaled to it, never the house\'s', both.measurements.eaveLf === house.measurements.eaveLf && g.every((l) => l.quantity > 0));
  ok('every garage line is named and included', g.length > 4 && g.every((l) => / \(garage\)$/.test(l.name) && l.retailTotal === 0), g.map((l) => l.name));
  ok('one dumpster, one delivery, no steep line', ['DSP HAUL', 'MAT DEL', 'LAB MOB'].every((c) => both.lines.filter((l) => l.code === c).length === 1) && !g.some((l) => /ADR-/.test(l.code)));
  const ins = quote(w, [HOUSE, GARAGE], { garageSqft: 400 }, { jobMode: 'insurance' });
  ok('an insurance scope itemizes the garage at its own size, with no package line', !pkgs(ins).length && near(qty(ins.lines.filter(isG), 'RFG SYN'), 4.6));
}

// ── the size is asked for, never guessed ──
{
  const open = quote(w, [HOUSE, GARAGE]);
  ok('no size typed: the quote says so', open.garageOpen === true && pkgs(open).length === 1);
  ok('a lone roof is never asked', quote(w, [HOUSE]).garageOpen === false && quote(w, [GARAGE]).garageOpen === false);
  const used = JT.measurementsUsed(pick([HOUSE, GARAGE]));
  ok('the boxes show for a house and a garage only', used.garageSqft && used.garagePitch && !JT.measurementsUsed(pick([GARAGE])).garageSqft && !JT.measurementsUsed(pick([HOUSE])).garageSqft);
  ok('a size typed for a garage since removed prices nothing', quote(w, [HOUSE], { garageSqft: 400 }).totals.total === quote(w, [HOUSE]).totals.total);
  const into = JT.insertIntoV2(pick([HOUSE, GARAGE]), { measurements: { rawSqft: 1000, garageSqft: 400 } });
  ok('the one-roof builder is told, and gets no garage size', into.warnings.some((x) => /garage roof is not in its price/.test(x)) && !('garageSqft' in into.measurements));
}

// ── saved, reopened, and on the crew's paper ──
(async () => {
  const saved = [];
  w._saveEstimate = async (p) => { saved.push(p); return 'e1'; };
  const opts = { taxOn: false, tier: 'good', permit: false, allowUnpriced: true, allowBelowFloor: true, measurements: { rawSqft: 1000, pitch: 6, waste: 1.15 } };
  let err = null;
  try { await JT.createEstimate(pick([HOUSE, GARAGE]), opts); } catch (e) { err = e; }
  ok('it is not saved without the garage\'s size', err && err.garageUnsized === true && saved.length === 0);
  opts.measurements.garageSqft = 400;
  await JT.createEstimate(pick([HOUSE, GARAGE]), opts);
  const p = saved[0], rows = p.rows;
  ok('the saved rows foot to the saved total', near(rows.filter((r) => /^JT PKG-/.test(r.code)).length, 2) && p.garageRoof.sqft === 400 && p.garageRoof.sq === 4.6 && p.raw === 1000, p.garageRoof);
  ok('a garage line keeps its own quantity on reopening', rows.filter((r) => / \(garage\)$/.test(r.desc)).every((r) => r.qtyOverride === r.quantity));
  ok('one roof saves no garage', !('garageRoof' in JT.buildEstimatePayload(quote(w, [HOUSE]), {})));

  const CER = require(path.join(PRO_JS, 'customer-estimate-rows.js'));
  const shown = CER.buildDisplayRows(p);
  ok('the homeowner reads two priced roof lines and no $0 rows', shown.filter((r) => /^JT PKG-/.test(r.code)).length === 2 && shown.every((r) => r.total !== 0) && near(shown.reduce((s, r) => s + r.total, 0), p.grandTotal), shown.map((r) => [r.code, r.total]));

  const JH = require(path.join(PRO_JS, 'job-hours-logic.js'));
  const hours = (e) => JH.forEstimate({ estimate: e, book: {}, crewSize: 2 }).quantity;
  ok('the crew hours count both roofs', hours({ workKind: 'replacement', sq: 11.5, garageRoof: { sq: 4.6 } }) === 16.1 && hours({ workKind: 'replacement', sq: 11.5 }) === 11.5);

  // The builder reopens it at the saved price, and an edit keeps both roofs.
  const world = require('./lib/estimate-world');
  const b = world(true), UI = b.EstimateV2UI, T = UI._test;
  ok('the deal page says both sizes and the square once', (() => {
    const note = T.roofMinNoteOf({ lines: pkgs(quote(w, [HOUSE, GARAGE], { garageSqft: 400 })) });
    return /1,000 square feet/.test(note) && /Garage roof\. Roof size used for this estimate: 400 square feet/.test(note) && note.match(/One roofing square/g).length === 1 && note.length < 500;
  })());

  b._estimates = [Object.assign({ id: 'g1' }, p)];
  T.rehydrateFromSaved('g1');
  UI.getState()._reopenedClean = false;   // any edit after reopening re-resolves the lines
  const again = T.effectiveEstimate(), was = quote(w, [HOUSE, GARAGE], { garageSqft: 400 });
  ok('an edit after reopening keeps both roof lines and the total', (again.lines || []).filter((l) => /^JT PKG-/.test(l.code)).length === 2 && near(again.total, p.grandTotal), [again.total, p.grandTotal]);
  const gq = (ls) => ls.filter((l) => / \(garage\)$/.test(l.name) && l.code === 'RFG SYN').map((l) => l.quantity);
  ok('...and the garage\'s own quantities', JSON.stringify(gq(again.lines)) === JSON.stringify(gq(was.lines)), [gq(again.lines), gq(was.lines)]);
  ok('...and saving again keeps the garage for the crew', ((T.buildSavePayload(again, UI.getState()) || {}).garageRoof || {}).sq === 4.6);

  // The real build screen.
  const s = world(true), S = s.JobTemplatesUI;
  s._companyProfile = Object.assign({}, s._companyProfile, { pricing: PRICING });
  const take = (id) => { s.input({ dataset: { jtAction: 'toggle-select', id }, checked: true }); S.openPreconfirm(); };
  const html = () => (s.document.getElementById('jtModalBody') || {}).innerHTML || '';
  take(HOUSE);
  ok('a house alone shows no garage box', !/data-jt-meas="garage/.test(html()));
  s.input({ dataset: { jtMeas: 'rawSqft' }, value: '1000', type: 'number' });
  take(GARAGE);
  ok('adding the garage shows its boxes, the size left blank', /data-jt-meas="garageSqft" value=""/.test(html()) && /data-jt-meas="garagePitch" value="6"/.test(html()), html().length);
  ok('...and never resizes the house', S._resolved().measurements.rawSqft === 1000 && S._resolved().garageOpen === true);
  s.input({ dataset: { jtMeas: 'garageSqft' }, value: '400', type: 'number' });
  ok('typing it prices both roofs', S._resolved().garageOpen === false && pkgs(S._resolved()).length === 2, S._resolved().garageRoof);
  const h2 = world(true), S2 = h2.JobTemplatesUI;
  h2.input({ dataset: { jtAction: 'toggle-select', id: GARAGE }, checked: true });
  h2.input({ dataset: { jtAction: 'toggle-select', id: HOUSE }, checked: true });
  S2.openPreconfirm();
  ok('the garage\'s starting size never fills the house box', S2._resolved().measurements.rawSqft === 2000, S2._resolved().measurements.rawSqft);
  h2.click('set-permit', 'no'); h2.click('go-preview');
  ok('the preview waits for the garage size', !/jt-createbar/.test((h2.document.getElementById('jtModalBody') || {}).innerHTML || ''));

  // Quick Proposal, the same prices.
  const L = require(path.join(PRO_JS, 'quick-proposal-logic.js')), QQ = { normalizeLines: (x) => x, paperKey: () => 'k' };
  const q = world(true); q._companyProfile = Object.assign({}, q._companyProfile, { pricing: PRICING });
  const tplOf = (id) => q.JobTemplates.get(id), ROOF = L.ROOF, G = L.GARAGE;
  const ans = { [ROOF]: { pkg: 'good', sq: 10, typed: true }, [G]: { sq: 4 } };
  const run = (on, over) => {
    const sel = L.selection({ on, answers: Object.assign({}, ans, over), template: tplOf });
    const pp = q.JobTemplatesUI.quickPaper({ picks: sel.picks, measurements: sel.measurements, tier: sel.tier, brand: sel.brand, jobMode: 'cash', permit: false });
    return { sel, pp, quote: pp && L.quoteFrom(pp, sel.words, QQ, sel.estimated, { jt_fr_asphalt_good: 1, jt_fr_garage: 1 }) };
  };
  const one = run([ROOF]);
  for (const on of [[ROOF, G], [G, ROOF]]) {
    const two = run(on), i = two.sel.picks.findIndex((x) => x.id === G);
    ok('Quick Proposal adds the garage at its own squares, ' + (i ? 'house' : 'garage') + ' ticked first', two.quote.lines[i].cents === 46000 && two.quote.lines[1 - i].cents + 46000 === two.pp.totalCents && Math.abs(two.pp.totalCents - one.pp.totalCents - 46000) <= 2500, [two.quote.lines, one.pp.totalCents]);
    const text = two.quote.paper.jobs[i].text, h = two.quote.paper.jobs[1 - i].text;
    ok('...and says its own size, with no house minimum on it', /Garage roof\. Roof size used for this estimate: about 400 square feet before waste\. Priced at this garage's own size: 4\.6 roofing squares\. One roofing square = 100 square feet\./.test(text) && !/Minimum pricing/.test(text) && /Minimum pricing applies: priced at 16/.test(h), [text, h]);
  }
  const lone = run([G]);
  ok('a garage by itself is priced at the size picked, on the small-roof minimum', lone.pp.totalCents >= FLOOR * 100 && lone.pp.garage === null && !lone.pp.minSq && lone.sel.measurements.rawSqft === 400, lone.pp.totalCents);
  ok('the size is asked for, never guessed', L.openQuestions(G, {}, tplOf(G)).length === 1 && L.hold([ROOF, G], tplOf, null, false) === '');
  ok('"24 squares and the garage" sizes the house only', L.heard('new roof 24 squares and the garage', [ROOF, G])[ROOF].sq === 24 && !L.heard('new roof 24 squares and the garage', [ROOF, G])[G]);
  ok('two houses, or a roof that is not priced by the square, still wait', L.hold([ROOF, 'jt_fr_compact_home'], tplOf, null, false) === 'roofs' && L.hold([ROOF, 'jt_fr_compact_home', G], tplOf, null, false) === 'roofs');
  const compact = run(['jt_fr_compact_home', G]);
  ok('a house template with its own size takes a garage too', compact.pp && compact.pp.garage && compact.pp.garage.cents === 50600, compact.pp && compact.pp.garage);

  console.log(passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})();
