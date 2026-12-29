/**
 * tests/roof-details-on-quote-2026-12-28.test.js
 *
 * Roof details on the quote: how the valleys are done, the pipe boot color and the drip edge color, picked per
 * estimate in the builder. Runs the real builder and quote code in one window (tests/lib/estimate-world.js).
 *
 *   1. nothing picked: the customer's copy, the PDF payload, the total and the deal page list are what they were
 *   2. picked: one line each under What Is Included, in the same place on screen and in the PDF payload
 *   3. never on a repair, a metal roof, the itemized copy or the claim version
 *   4. saved, reopened, cleared, kept in a draft
 *   5. the rep's reminder, and the valley menu
 *   6. the "Subject to confirmation" box names both colors on a shingle roof
 *
 * Run: node tests/roof-details-on-quote-2026-12-28.test.js
 */
'use strict';
const world = require('./lib/estimate-world');
const S = require('../docs/pro/js/estimate-scope-standard.js');
let passed = 0, failed = 0;
const ok = (name, cond, detail) => { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 700) : '')); } };
const section = (s) => console.log('\n' + s);
const J = (v) => JSON.stringify(v);

const PICKED = { valley: 'closed', boot: 'Black', drip: 'White' };
const ROOF = ['RFG 240-GAF-HDZ', 'RFG DRPE-AL', 'RFG PIPE'];
const META = (rd) => ({ customer: { name: 'Pat Sample', address: '123 Main St' }, claim: {}, measurements: { rawSqft: 2400 }, estimate: { number: 'T-1', date: '2026-12-28', preparedBy: 'Rep' }, roofDetails: rd });

/** A builder with a made-up shingle roof on it. */
function builder(platform, codes) {
  const win = world(platform), T = win.EstimateV2UI._test, st = T.getState();
  st.jobMode = 'cash';
  Object.assign(st.measurements, { rawSqft: 2400, eaveLf: 120, rakeLf: 80, ridgeLf: 40, valleyLf: 42, pipes: 3 });
  st.scope = (codes || ROOF).filter((c) => win.NBD_XACT_CATALOG.byCode[c]).map((code) => ({ code, overrides: {} }));
  return { win, T, st, EF: win.EstimateFinalization, est: () => T.effectiveEstimate() };
}
const strip = (html) => String(html).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

section('1. nothing picked changes nothing');
{
  const b = builder(), est = b.est();
  ok('gate: the made-up roof prices, with a shingle line on it', est && est.total > 0 && b.EF.roofDetailsApply(est) === true, est && est.total);
  const before = b.EF.formatEstimate(est, 'retail-quote', META(undefined));
  const blank = b.EF.formatEstimate(est, 'retail-quote', META({ valley: '', boot: '', drip: '' }));
  ok('blank details print the same quote as no details at all', J(before) === J(blank));
  ok('and no valley, pipe boot or drip edge line of their own', b.EF.scopeData(est, META(null)).included.every((l) => !/^(Valleys|Pipe boots|Drip edge)$/.test(l.label)));
  const names = J(b.T.scopeNames(est));
  b.st.roofDetails = Object.assign({}, PICKED);
  ok('picking them moves no price', b.est().total === est.total && J(b.est().lines) === J(est.lines), b.est().total + ' vs ' + est.total);
  b.st.roofDetails = { valley: 'none', boot: '', drip: '' };
  ok('"no valleys on this roof" prints nothing, on the quote or the deal page', b.EF.scopeData(est, META(b.st.roofDetails)).included.length === b.EF.scopeData(est, META(null)).included.length && J(b.T.scopeNames(est)) === names);
}

section('2. picked: one line each, on the quote, the PDF payload and the deal page');
{
  const b = builder(), est = b.est();
  const inc = b.EF.scopeData(est, META(PICKED)).included, labels = Array.from(inc, (l) => l.label);
  const at = labels.findIndex((l) => /^Flashings/.test(l));
  ok('the three lines follow the flashings line, in order', J(labels.slice(at + 1, at + 4)) === J(['Valleys', 'Pipe boots', 'Drip edge']), J(labels));
  const html = b.EF.formatEstimate(est, 'retail-quote', META(PICKED));
  const text = strip(typeof html === 'string' ? html : html.html);
  ok('the quote says how the valleys are done', /Valleys: Closed-cut\. Shingles from one side of the roof run across the valley/.test(text));
  ok('and both colors', /Pipe boots: New pipe boots\. Color: Black\./.test(text) && /Drip edge: New drip edge\. Color: White\./.test(text));
  const pay = b.T.buildEstimatePayload('retail-quote', est, META(PICKED));
  ok('the PDF payload carries the same lines', J(pay.scope.included) === J(inc));
  b.st.roofDetails = Object.assign({}, PICKED);
  ok('the deal page list ends with them', J(b.T.scopeNames(est).slice(-3)) === J(['Valleys: closed-cut', 'New pipe boots: Black', 'New drip edge: White']), J(b.T.scopeNames(est)));
  const one = b.EF.scopeData(est, META({ valley: '', boot: '', drip: 'Brown' })).included;
  ok('one picked, one line', one.filter((l) => /^(Valleys|Pipe boots|Drip edge)$/.test(l.label)).length === 1);
  const evil = b.EF.formatEstimate(est, 'retail-quote', META({ valley: 'closed', boot: '<img src=x onerror=1>', drip: '' }));
  ok('a typed color is escaped', !/<img src=x/.test(typeof evil === 'string' ? evil : evil.html));
}

section('3. where they never print');
{
  const b = builder(), est = b.est(), WORDS = /Closed-cut|Color: Black|Color: White/;
  const out = (f, e) => { const r = b.EF.formatEstimate(e || est, f, META(PICKED)); return strip(typeof r === 'string' ? r : r.html); };
  ok('not on the itemized copy', !WORDS.test(out('insurance-scope')));
  ok('not on the claim version', !WORDS.test(out('claim-version')));
  ok('not on a repair', b.EF.roofDetailsApply(Object.assign({}, est, { workKind: 'repair' })) === false && !WORDS.test(J(b.EF.scopeData(Object.assign({}, est, { workKind: 'repair' }), META(PICKED)))));
  const metal = { lines: [{ code: 'X', subcategory: 'metal' }], total: 1 };
  ok('not on a metal roof', b.EF.roofDetailsApply(metal) === false && !WORDS.test(J(b.EF.scopeData(metal, META(PICKED)))));
  ok('not on a gutter job', b.EF.roofDetailsApply({ lines: [{ code: 'X', subcategory: 'gutter' }], priceMode: 'line-item' }) === false);
  ok('a per-square roof price and a shingle roof template do get them', b.EF.roofDetailsApply({ lines: [], priceMode: 'per-sq' }) === true && b.EF.roofDetailsApply({ lines: [], sourceTemplates: ['jt_fr_test'] }) === true);
}

section('4. saved, reopened, cleared');
{
  const b = builder();
  b.st.roofDetails = { valley: 'open', boot: '  Dark   bronze. ', drip: '' };
  const doc = b.T.buildSavePayload(b.est(), b.st);
  ok('the save keeps the picks, tidied', J(doc.roofDetails) === J({ valley: 'open', boot: 'Dark bronze', drip: '' }), J(doc.roofDetails));
  ok('the unsaved draft keeps them', J(b.T.collectDraft().roofDetails) === J(b.st.roofDetails));
  b.win._estimates = [Object.assign({ id: 'e1' }, doc), Object.assign({ id: 'old' }, doc, { roofDetails: undefined })];
  b.T.rehydrateFromSaved('e1');
  ok('reopening brings them back', b.st.roofDetails.valley === 'open' && b.st.roofDetails.boot === 'Dark bronze');
  b.T.rehydrateFromSaved('old');
  ok('an estimate saved before this reopens with none, not the last one\'s', J(b.st.roofDetails) === J({ valley: '', boot: '', drip: '' }));
  ok('clearing the picks saves null, so the old ones go', b.T.buildSavePayload(b.est(), b.st).roofDetails === null);
  const g = Object.assign({}, b.est(), { workKind: 'repair' });
  b.st.roofDetails = Object.assign({}, PICKED);
  ok('picks left on a job whose quote does not print them are not saved, so its contract has none', b.T.buildSavePayload(g, b.st).roofDetails === null && J(b.T.buildSavePayload(b.est(), b.st).roofDetails) === J(PICKED));
  ok('junk is dropped', S.cleanRoofDetails({ valley: 'constructor', boot: 7, drip: null }) === null && S.cleanRoofDetails('x') === null && S.cleanRoofDetails({ boot: 'x'.repeat(99) }).boot.length === 40);
}

section('5. the rep\'s reminder and the menu');
{
  const g = (rd, f) => S.roofDetailGaps(rd, f).join(' ');
  ok('nothing picked: names all three and says they stay off the quote', /^Not picked yet: how the valleys are done, pipe boot color and drip edge color\. They stay off the quote until you pick\.$/.test(g(null)), g(null));
  ok('one left: names it', g({ valley: 'closed', boot: 'Black', drip: '' }) === 'Not picked yet: drip edge color. It stays off the quote until you pick.');
  ok('all picked and priced: quiet', g(PICKED, { valleyLf: 42, metalPriced: false, dripPriced: true, wovenPriced: false }) === '');
  ok('open metal with no valley metal priced is pointed out', /no valley metal is priced/.test(g(Object.assign({}, PICKED, { valley: 'open' }), { metalPriced: false })));
  ok('closed-cut with valley metal, or a woven line, on the estimate is pointed out', /Valley metal is priced/.test(g(PICKED, { metalPriced: true })) && /woven valley line/.test(g(PICKED, { wovenPriced: true })));
  ok('"no valleys" on a roof measured with valleys is pointed out', /show 42 ft of valley/.test(g(Object.assign({}, PICKED, { valley: 'none' }), { valleyLf: 42 })));
  ok('a drip edge color with no drip edge on the estimate is pointed out; a package price says nothing', /no drip edge is on/.test(g(PICKED, { dripPriced: false })) && g(PICKED, {}) === '');
}

{
  const src = require('fs').readFileSync(require('path').join(__dirname, '../docs/pro/js/estimate-v2-ui.js'), 'utf8');
  const menu = /<select id="v2rdValley"[\s\S]*?<\/select>/.exec(src)[0], vals = (menu.match(/<option value="[a-z]*"/g) || []).map((o) => o.slice(15, -1));
  // Joe, 2026-12-28: "We can't do only one."
  ok('the menu offers every valley he does, with nothing picked first', J(vals) === J(['', 'open', 'closed', 'california', 'woven', 'none']), J(vals));
  ok('and every company sees the same menu', !/_wovenOffered|woven\.remove/.test(src));
  const line = (v) => S.roofDetailLines({ valley: v })[0].text, all = ['open', 'closed', 'california', 'woven'].map(line);
  ok('each one prints its own words', new Set(all).size === 4 && /^California style\. .*On the other side, a row of shingles is laid along the valley/.test(line('california')) && /^Closed-cut\. .*are cut in a straight line\.$/.test(line('closed')));
  ok('and its own short name', J(['open', 'closed', 'california', 'woven'].map((v) => S.roofDetailNames({ valley: v })[0])) === J(['Valleys: open metal', 'Valleys: closed-cut', 'Valleys: California style', 'Valleys: woven']));
  ok('California style with valley metal, or a woven line, on the estimate is pointed out', /Valley metal is priced.*picked as California style/.test(S.roofDetailGaps(Object.assign({}, PICKED, { valley: 'california' }), { metalPriced: true })[0]) && /woven valley line.*California style/.test(S.roofDetailGaps(Object.assign({}, PICKED, { valley: 'california' }), { wovenPriced: true })[0]));
}

section('6. the "Subject to confirmation" box');
{
  const b = builder(), est = b.est(), box = (e) => b.EF.scopeData(e, META(null)).subjectToConfirmation;
  // Lincoln's words, 2026-12-28 (J-091); Joe said yes to them the same day.
  ok('a shingle roof: both colors are named, whether or not they are picked yet', box(est) === 'Subject to confirmation: final measurements, shingle color, pipe boot color, drip edge color, roof openings, flashings, and any condition found during tear-off. Anything that changes the scope or the price is documented as a written change order.', box(est));
  ok('the PDF payload says the same', b.T.buildEstimatePayload('retail-quote', est, META(PICKED)).scope.subjectToConfirmation === box(est));
  ok('a metal roof and a repair keep their own box', !/pipe boot|drip edge/.test(box({ lines: [{ code: 'X', subcategory: 'metal' }], total: 1 }) + S.SHORT_SUBJECT_TO_CONFIRMATION_TEXT));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
