/**
 * tests/build-scope-2026-12-28.test.js: the build scope, the crew's half of
 * "one job, two scopes" (J-092).
 *
 *   A. One job, one list: the build scope and the plain insurance scope hold the
 *      same rows and quantities; exact products are named; nothing is dropped
 *   B. No price, cost, homeowner name or claim detail on the crew's page
 *   C. Where, how and photos: feet only when they add up; Ohio's 24 inches only in
 *      Ohio; nails follow the estimate or its package; an unpicked detail says so
 *   D. The crew sheet: the same lines, by the same rule, and any difference is said
 *   C2. The five packages: nails, the nail and where ice barrier goes, as Joe locked them (2026-12-22)
 *   E. The builder: flag off = nothing; a signed estimate prints as signed
 *   F. The customer page: the button beside the crew sheet, on the same switch
 *
 * Run: node tests/build-scope-2026-12-28.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const SP = require('../docs/pro/js/signed-paperwork.js');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + detail : '')); }
}
const j = (v) => JSON.stringify(v);

function el(tag) {
  return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild(c) { return c; }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} };
}
const document = { head: el('head'), body: el('body'), createElement: el, getElementById: () => null, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
const localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const W = { document, localStorage };
W.window = W;
const box = { window: W, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test' } };
vm.createContext(box);
const run = (rel) => vm.runInContext(read(rel), box, { filename: path.basename(rel) });
['estimate-config', 'jurisdiction', 'ky-insurance-law', 'deposit-rule', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'estimate-catalog-xactimate', 'roof-systems',
  'estimate-logic-engine', 'job-templates-data', 'job-templates', 'customer-estimate-rows', 'estimate-scope-standard', 'estimate-finalization', 'estimate-v2-ui', 'plain-scope', 'build-scope']
  .filter((f) => fs.existsSync(path.join(ROOT, 'docs/pro/js/' + f + '.js'))).forEach((f) => run('docs/pro/js/' + f + '.js'));
const EL = W.EstimateLogic, CAT = W.NBD_XACT_CATALOG, PS = W.NBDPlainScope, BS = W.NBDBuildScope, R = W.NBDCustomerEstimateRows;
const V2 = W.EstimateV2UI && W.EstimateV2UI._test;
if (!EL || !CAT || !PS || !BS || !V2) { console.log('FATAL: the estimate stack did not load'); process.exit(1); }

// 24 squares, 6/12, eaves 100 ft with a 12 in overhang (two 3 ft rows), rakes 80, ridge 40, hips 30, valleys 62.
const M = { rawSqft: 2400, waste: 1.17, pitch: 6, pitchRatio: 0.5, stories: 2, tearOffLayers: 1, eaveLf: 100, eaveOverhangIn: 12, rakeLf: 80, ridgeLf: 40, hipLf: 30, valleyLf: 62, pipes: 3, chimneys: 1 };
const CODES = ['PRM RES-OH', 'LAB TO1', 'LAB ADR-2S', 'RFG 240-TAMKO-HERITAGE', 'RFG SYN-TAMKO', 'RFG IWS-TAMKO', 'RFG STRT-TAMKO', 'RFG RIDG-TAMKO', 'RFG DRPE-AL', 'RFG PIPE-STD', 'RFG KICK', 'RFG NAIL-C', 'DSP 30YD'];
const priced = (code) => Object.assign({}, CAT.find(code), { materialCost: 1234.56, laborCost: 77.77 });
const estOf = (codes) => EL.resolveEstimate(codes.map(priced), M, { tier: 'good', mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0.07 });
const est = estOf(CODES);
const META = { customer: { name: 'Pat Sample', phone: '513-555-0100', email: 'pat@example.test', address: '100 Test St, Cincinnati, OH 45202' }, claim: { carrier: 'Test Mutual', number: 'CLM-1' }, measurements: M,
  estimate: { number: 'NBD-TEST-1', date: '2026-12-28', preparedBy: 'Joe Deal' }, build: {} };
const metaWith = (build, extra) => Object.assign({}, META, extra || {}, { build: Object.assign({}, META.build, build) });
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const doc = BS.format(est, META), t = text(doc.html);
const row = (d, name) => d.rows.find((r) => r.name === name);

console.log('\nA. One job, one list');
{
  const plain = PS.plainRows(est, M, 'OH');
  ok('the same rows and quantities as the plain insurance scope', plain.length === doc.rows.length && plain.every((r, i) => r.name === doc.rows[i].name && r.quantity === doc.rows[i].quantity && r.unit === doc.rows[i].unit));
  ok('every line of the estimate is on the page by its exact product name', est.lines.every((l) => t.includes(l.name)), j(est.lines.filter((l) => !t.includes(l.name)).map((l) => l.name)));
  ok('eaves and valleys apart, both naming the product', row(doc, 'Ice barrier at eaves').product === 'TAMKO Moisture Guard Ice & Water' && row(doc, 'Valley lining').product === 'TAMKO Moisture Guard Ice & Water');
  const order = ['Tear-off', 'Edges and underlayment', 'Roofing', 'Flashing and openings', 'Vents and ridge', 'Cleanup'].map((s) => doc.html.indexOf('<div class="cat-hdr">' + s));
  ok('stages print in build order', order.every((n, i) => n > 0 && (!i || n > order[i - 1])), j(order));
  const within = ['>Drip edge<', '>Ice barrier at eaves<', '>Valley lining<', '>Roof underlayment<', '>Starter course<', '>Laminated shingles<'].map((x) => doc.html.indexOf(x));
  ok('inside a stage too: drip edge, ice barrier, valleys, underlayment, starter, shingles', within.every((n, i) => n > 0 && (!i || n > within[i - 1])), j(within));
  ok('the two-story charge is for the office, not in the build', !!row(doc, 'Two-story charge') && row(doc, 'Two-story charge').office);
  ok('office lines still print, so nothing is dropped', doc.rows.some((r) => r.office) && /For the office/.test(t));
  const all = CAT.items.filter((i) => /^(RFG|CUP|LAB|DSP)/.test(i.code)).map((i) => ({ code: i.code, name: i.name, unit: i.unit, quantity: 2, subcategory: i.sub, category: i.category }));
  const big = BS.format({ lines: all, tier: 'good', mode: 'insurance' }, META);
  ok('every roofing line in the catalog lands in a stage or the office list (' + all.length + ')', big.rows.length === all.length && big.rows.every((r) => r.office || BS.STAGES[r.stage]));
  ok('the ones with no stage of their own stay few', big.rows.filter((r) => !r.office && BS.STAGES[r.stage] === 'Other work').length < 6, j(big.rows.filter((r) => BS.STAGES[r.stage] === 'Other work' && !r.office).map((r) => r.code)));
}

console.log('\nB. What must not be on it');
{
  ok('no dollar figure, no cost, no margin wording', !/\$|1,?234\.56|77\.77|margin|markup|profit|overhead\b/i.test(t.replace(/overhang/gi, '')), (t.match(/\$[^ ]*|1,?234\.56|77\.77|margin|markup|profit/i) || [])[0]);
  ok('no homeowner name, phone, email or claim details', !/Pat Sample|555-0100|pat@example|Test Mutual|CLM-1/.test(doc.html));
  ok('labelled plainly as the crew and office copy', /Crew and office copy/.test(t) && !/not for the/i.test(t));
  const evil = BS.format({ total: 1, lines: [{ code: 'X', name: '<img src=x onerror=1> $900 extra', unit: '<b>', quantity: 1, repNote: '<script>1</script> pay $50' }] },
    { customer: { address: '<svg onload=1>' }, estimate: {}, build: { color: '<i>x', access: '<u>', notes: '<b>n $75', garage: '<s>' } }).html;
  ok('typed text is escaped and typed dollars are taken out', !/<img src=x|<svg|<script|<i>|<u>|<b>|<s>/.test(evil) && !/\$\d/.test(evil), (evil.replace(/<style[\s\S]*?<\/style>/g, '').match(/<img src=x|<svg|<script|<i>|<u>|<b>|<s>|\$\d+/) || [])[0]);
  ok('no script, no inline handler', !/<script|\son\w+=/i.test(doc.html));
}

console.log('\nC. Where, how, photos');
{
  ok('eaves: 100 ft, 2 rows 3 ft wide', row(doc, 'Ice barrier at eaves').where === '100 ft of eave, 2 rows 3 ft wide', row(doc, 'Ice barrier at eaves').where);
  ok('starter and drip edge: eaves 100 ft, rakes 80 ft', row(doc, 'Starter course').where === 'Eaves 100 ft, rakes 80 ft' && row(doc, 'Drip edge').where === 'Eaves 100 ft, rakes 80 ft');
  ok('hip and ridge: 40 and 30', row(doc, 'Hip and ridge cap').where === 'Ridge 40 ft, hips 30 ft');
  const typed = EL.resolveEstimate([Object.assign(priced('RFG STRT-TAMKO'), { qtyOverride: 60 })], M, { tier: 'good', mode: 'insurance' });
  ok('a typed quantity prints no feet that do not add up', BS.format(typed, META).rows[0].where === '');
  const how = (d, n) => row(d, n).how.join(' ');
  const ky = BS.format(est, metaWith({}, { customer: { address: '1 Test St, Covington, KY 41011' } }));
  ok('Ohio\'s 24 inches is told on an Ohio house only', /24 in\./.test(how(doc, 'Ice barrier at eaves')) && !/24 in\./.test(how(ky, 'Ice barrier at eaves')));
  ok('nails: at least four on a plain Standard estimate', /At least four nails/.test(how(doc, 'Laminated shingles')));
  const six = BS.format(estOf(CODES.concat('CUP FNR')), META);
  ok('nails: six when the estimate carries the six-nail line', /Six nails in each/.test(how(six, 'Laminated shingles')));
  ok('nothing picked: color, valleys, boots and drip edge each say so', (t.match(/Not picked yet/g) || []).length === 4, (t.match(/Not picked yet/g) || []).length);
  // The picks come from the estimate builder's roof details (another change); a stand-in keeps this test order-free.
  const S = W.NBDEstimateScope, had = { c: S.cleanRoofDetails, v: S.VALLEY_TYPES };
  W.NBDEstimateScope = Object.assign({}, S, { cleanRoofDetails: (r) => r || null, VALLEY_TYPES: { closed: { name: 'Closed-cut', text: 'Closed-cut. Test words.' } } });
  const picked = BS.format(est, metaWith({ color: 'Rustic Black', roofDetails: { valley: 'closed', boot: 'Black', drip: 'White' } }));
  W.NBDEstimateScope = S;
  ok('picked: the four print, and the valley row says how', !/Not picked yet/.test(picked.html) && /Rustic Black/.test(picked.html) && /Closed-cut\. Test words/.test(how(picked, 'Valley lining')), j(had.c ? 'live' : 'stand-in'));
  ok('photos are asked for before the old roof is gone', /Old valley lining/.test(row(doc, 'Remove shingles and underlayment, 1 layer').photos.join()));
  const up = BS.format(Object.assign({}, est, { lines: est.lines.concat([{ code: 'UPG X', name: 'Copper valley', quantity: 1, unit: 'EA', upgrade: true }]) }), META);
  ok('an upgrade is on the build scope and marked as not on the insurance scope', /Copper valley/.test(up.html) && /upgrade, not on the insurance scope/.test(up.html));
}

{
  const m3 = Object.assign({}, M, { qtyRules: 3 }), m2 = Object.assign({}, M, { qtyRules: 2 });
  const make = (m) => EL.resolveEstimate(CODES.map(priced), m, { tier: 'good', mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0.07 });
  const says = (m) => /Tear-off, steep and height labor, and labor to install shingles, metal roofing or modified bitumen, is counted without waste\./.test(text(BS.format(make(m), Object.assign({}, META, { measurements: m })).html));
  ok('labor counted on the measured squares is said on the crew page, and only then', says(m3) && !says(m2), j([says(m3), says(m2)]));
}

console.log('\nC1b. Decking: bad spots, or the whole roof');
{
  // A full redeck used to tell the crew to replace only the bad wood (found on a real estimate, 2026-12-28).
  const SPOTS = /Replace only soft or rotted wood/, WHOLE = /on the whole roof area in this estimate, not only the bad spots/;
  const resolve = (codes, m) => EL.resolveEstimate(codes.map((c) => (Array.isArray(c) ? Object.assign(priced(c[0]), { qtyOverride: c[1] }) : priced(c))), m, { tier: 'good', mode: 'insurance' });
  const make = (codes, m) => BS.format(resolve(codes, m), Object.assign({}, META, { measurements: m }));
  const deck = (d, code) => d.rows.find((r) => r.code === (code || 'RFG OSB716'));
  const says = (r) => r.how.join(' ');
  const WITH = CODES.concat(['RFG OSB716', ['RFG CLIPS', 80], ['RFG STRUCT', 2]]);
  const some = make(WITH, Object.assign({}, M, { deckReplacePct: 0.15 })), full = make(WITH, Object.assign({}, M, { deckReplacePct: 1 }));
  ok('15% of the deck: only the soft or rotted wood', SPOTS.test(says(deck(some))) && !WHOLE.test(says(deck(some))) && deck(some).photos.includes('Bad wood, before'), says(deck(some)));
  ok('a full redeck: the whole roof, not only the bad spots, and the photos to go with it', deck(full).quantity >= M.rawSqft && WHOLE.test(says(deck(full))) && !SPOTS.test(full.html) && deck(full).photos.includes('New decking, each slope') && !/Bad wood/.test(full.html), j([deck(full).quantity, says(deck(full))]));
  ok('extra wood still needs a written change order, either way', [some, full].every((d) => /written change order first/.test(says(deck(d)))));
  ok('clips and framing on a full redeck are not told to replace only bad wood either', ['RFG CLIPS', 'RFG STRUCT'].every((c) => deck(full, c) && !SPOTS.test(says(deck(full, c)))));
  ok('decking at the measured size, with no waste added, is a full redeck; just under it is not', WHOLE.test(says(deck(make(CODES.concat([['RFG OSB716', 2400]]), M)))) && SPOTS.test(says(deck(make(CODES.concat([['RFG OSB716', 2000]]), M)))));
  const split = make(CODES.concat([['RFG OSB716', 1400], ['RFG PLY12', 1000]]), M);
  ok('two kinds of panel that cover the roof together are a full redeck', WHOLE.test(says(deck(split))) && WHOLE.test(says(deck(split, 'RFG PLY12'))));
  // Signed, then changed: the page leaves the roof size off, so the estimate's own tear-off and shingle lines stand in.
  const lines = resolve(WITH, Object.assign({}, M, { deckReplacePct: 1 }));
  const noSize = (e) => deck(BS.format(e, Object.assign({}, META, { measurements: null, build: { changed: true, signedAt: 1 } })));
  ok('no roof size on the page: a full redeck is still read from the lines', WHOLE.test(says(noSize(lines))), says(noSize(lines)));
  const partLines = resolve(WITH, Object.assign({}, M, { deckReplacePct: 0.15 }));
  ok('and so is a partial one', SPOTS.test(says(noSize(partLines))));
  const only = make([['RFG OSB716', 320], 'LAB CLN-M'], Object.assign({}, M, { rawSqft: 320 }));
  ok('a decking-only repair, with no roofing on it, keeps the bad-wood step', SPOTS.test(says(deck(only))));
}

console.log('\nC1c. The steps Joe read (2026-12-28), and the seven he had fixed');
{
  const NAMES = { closed: 'Closed-cut', open: 'Open metal', california: 'California style', woven: 'Woven' };
  const make = (codes, tier, build, profile) => {
    const had = W._legal; if (profile) W._legal = () => profile;
    const d = BS.format(EL.resolveEstimate(codes.map((c) => (Array.isArray(c) ? Object.assign(priced(c[0]), { qtyOverride: c[1] }) : priced(c))), M, { tier: tier || 'good', mode: 'insurance' }), metaWith(build || {}));
    W._legal = had; return d;
  };
  const by = (d, code) => d.rows.find((r) => r.code === code);
  const says = (r) => (r ? r.how.join(' ') : 'NO ROW');
  const pick = (v) => ({ roofDetails: { valley: v } });

  // 3 and 4
  const tear = make(CODES.concat(['LAB JSP', 'LAB TO2']));
  ok('every tear-off is covered before anyone leaves, with no tarp line needed', ['LAB TO1', 'LAB TO2'].every((c) => by(tear, c).how.includes('Covered before anyone leaves.')) && by(make(CODES.concat([['LAB WATR-D', 1]])), 'LAB WATR-D').how.includes('Covered before anyone leaves.'), says(by(tear, 'LAB TO1')));
  const at = ['Tarps over the beds before tear-off.', 'Take off every layer'].map((x) => tear.html.indexOf(x));
  ok('the tarps over the beds print ahead of the tear-off', at[0] > 0 && at[0] < at[1], j(at));

  // 16
  const metal = (v, code) => { const d = make(CODES.concat(code || 'RFG VLY-W'), 'good', pick(v)); return { d: d, r: by(d, code || 'RFG VLY-W') }; };
  ['california', 'woven'].forEach((v) => ['RFG VLY-W', 'RFG VLY-OPN'].forEach((c) => {
    const x = metal(v, c);
    ok(NAMES[v] + ' with ' + c + ' on the estimate: the crew is told to leave the metal out, and the page says to settle it first',
      /^Leave this metal out\. .* no valley metal\.$/.test(says(x.r)) && !x.r.photos.length && x.d.warnings.some((w) => w.startsWith('Valley metal is on this estimate, but the valleys are picked as ' + NAMES[v] + '.')), j([says(x.r), x.d.warnings]));
  }));
  ok('the line itself stays on the page, so the two scopes still hold the same rows', /Valley Metal W-Profile/.test(metal('california').d.html));
  ['open', 'closed', ''].forEach((v) => { const x = metal(v); ok((NAMES[v] || 'Nothing picked') + ': valley metal keeps its step and nothing is called out', /^Over the valley lining, before the shingles\./.test(says(x.r)) && !x.d.warnings.some((w) => /Valley metal/.test(w)), j([says(x.r), x.d.warnings])); });
  ok('the closed valley line is not metal: it keeps its step under a woven pick', /^Over the valley lining/.test(says(metal('woven', 'RFG VLY-CLS').r)));

  // 19
  const lining = (v) => says(row(make(CODES, 'good', pick(v)), 'Valley lining'));
  ok('California style says no metal showing; the other three do not', /Valley: California style\..* No metal showing\.$/.test(lining('california')) && ['open', 'closed', 'woven'].every((v) => /Valley: /.test(lining(v)) && !/No metal showing/.test(lining(v))), lining('california'));
  ok('the sentence on the customer\'s quote is not touched', !/No metal showing/.test(W.NBDEstimateScope.VALLEY_TYPES.california.text));
  const whole = make(CODES.filter((c) => c !== 'RFG IWS-TAMKO').concat('RFG IWS-TAMKO-FC'), 'beyond', pick('california'));
  ok('ice barrier on the whole deck, so no valley row: the picked style still prints, once', (whole.html.match(/Valley: California style\./g) || []).length === 1 && /No metal showing/.test(says(by(whole, 'RFG IWS-TAMKO-FC'))), says(by(whole, 'RFG IWS-TAMKO-FC')));
  ok('and printing it leaves the next page alone', !/Valley: /.test(says(by(make(['LAB TO1', 'RFG IWS-TAMKO-FC'], 'beyond'), 'RFG IWS-TAMKO-FC'))));

  // 24 and 25
  ['economy', 'good', 'better', 'best', 'beyond'].forEach((tier) => {
    const d = make(CODES.concat('RFG NAIL-CAP'), tier), cap = by(d, 'RFG NAIL-CAP');
    ok(tier + ': the underlayment nails carry no shingle nail count, and sit with the underlayment', !/nails in each shingle/.test(says(cap)) && BS.STAGES[cap.stage] === 'Edges and underlayment' && cap.order > by(d, 'RFG SYN-TAMKO').order && /nails in each shingle/.test(says(by(d, 'RFG NAIL-C'))), says(cap));
  });

  // 31
  const walls = make(['RFG HDWL', 'RFG PARAP', 'RFG CORNR', 'RFG TMETAL', 'LAB INST-FL', 'LAB BND-M', 'RFG CNTR', 'RFG CHIM-STD', 'RFG SDWL', 'LAB CHM-D'].map((c) => [c, 10]));
  const steps = walls.rows.filter((r) => /Step flashing first, counter flashing over it\./.test(says(r))).map((r) => r.code).sort();
  ok('step and counter flashing is told where there is step flashing, not on other wall metal', j(steps) === j(['LAB CHM-D', 'RFG CHIM-STD', 'RFG CNTR', 'RFG SDWL']), j(steps));
  ok('the other wall metal keeps its place and its photos', walls.rows.filter((r) => BS.STAGES[r.stage] === 'Flashing and openings' && r.photos.join() === 'Old flashing,New flashing').length === 10);

  // 35: the crew reads the sweeps the quote promises, from the quote's own sentence.
  const MAG = 'Magnet over the yard, the driveway and around the foundation', TWICE = MAG + ', once at the end of each tear-off day and once at final cleanup.';
  const sweep = (codes, profile) => says(by(make(codes, 'good', {}, profile), 'LAB CLN-M'));
  const quoted = W.EstimateFinalization.scopeData(est, META).included.find((l) => l.label === 'Magnetic nail sweeps').text;
  ok('control: the quote promises one sweep each tear-off day and one at final cleanup', /once at the end of each tear-off day and once at final cleanup/.test(quoted), quoted);
  const SW = CODES.concat('LAB CLN-M');
  ok('the crew page says the same', sweep(SW) === TWICE && /once at final cleanup/.test(says(by(doc, 'DSP 30YD'))), sweep(SW));
  ok('a company that set 3 sweeps reads 3, with no made-up days', sweep(SW, { estimateScope: { magneticSweepPasses: 3 } }) === MAG + ', 3 times.', sweep(SW, { estimateScope: { magneticSweepPasses: 3 } }));
  ok('a company with its own sweep sentence, or none, keeps the plain step', ['We rake the yard.', ''].every((x) => sweep(SW, { estimateScope: { lines: { sweeps: x } } }) === MAG + '.'));
  ok('nothing torn off: no tear-off day is named', sweep(['RFG 240-TAMKO-HERITAGE', 'LAB CLN-M']) === MAG + '.');
}

console.log('\nC2. The five packages');
{
  // What Joe locked on 2026-12-22, written out by hand: nails per shingle, the nail, where ice barrier goes.
  const RS = W.NBDRoofSystems;
  const WANT = { economy: ['Economy', 'At least four', 'Coil roofing nails', 'Eaves and valleys'], good: ['Standard', 'At least four', 'Coil roofing nails', 'Eaves, valleys and around openings'],
    better: ['Preferred', 'Six', 'Coil roofing nails', 'Eaves, valleys and around openings'], best: ['Elite', 'Six', 'LumaNails', 'Eaves, valleys and around openings'], beyond: ['Beyond', 'Six', 'LumaNails', 'The whole deck'] };
  const make = (tier, brand, swap, m) => {
    const c = (slot) => RS.codeFor(slot, tier, brand);
    const codes = ['LAB TO1', c('shingle'), c('underlayment'), c('iceWater'), c('starter'), c('ridge'), c('nails'), 'RFG DRPE-AL', 'RFG PIPE-STD', 'RFG CHIM-STD', 'DSP 30YD'].map((x) => (swap && swap[x]) || x).filter((x) => x !== 'none');
    return Object.assign(EL.resolveEstimate(codes.map(priced), Object.assign({}, M, m), { tier: tier, mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0.07 }), { tier: tier });
  };
  Object.keys(WANT).forEach((tier) => ['gaf', 'tamko'].forEach((brand) => {
    const d = BS.format(make(tier, brand), META), x = text(d.html), w = WANT[tier], pipe = row(d, 'Pipe jack flashing');
    const shingleHow = d.rows.find((q) => /^Laminated/.test(q.name)).how.join(' '), around = /openings/.test(w[3]);
    ok(w[0] + ' on ' + brand.toUpperCase() + ': named, ' + w[1].toLowerCase() + ' nails, ' + w[2] + ', ice barrier on ' + w[3].toLowerCase(),
      x.includes('Package ' + w[0] + ' ') && x.includes('Nails ' + w[1] + ' nails in each shingle') && x.includes('. ' + w[2]) && x.includes('Ice barrier goes on ' + w[3]) && shingleHow.includes(w[1] + ' nails in each shingle')
      && /Ice barrier over the underlayment around it/.test(pipe.how.join(' ')) === around && /Ice barrier over the underlayment around it/.test(row(d, 'Chimney flashing').how.join(' ')) === around
      && !d.warnings.some((q) => /calls for|is not the/.test(q)), j([x.slice(0, 700), pipe.how, d.warnings]));
  }));
  const sum = (d) => d.rows.filter((q) => /^Ice barrier at eaves/.test(q.name)).map((q) => q.how.join(' ')).join(' ');
  const iceAt = (d) => d.rows.find((q) => q.name === 'Ice barrier around pipes, chimneys and skylights');
  ok('the pieces around openings are counted on a row of their own: which ones, and how big a piece', /3 pipes, 1 chimney/.test(j(iceAt(BS.format(make('good', 'tamko'), META)))) && /24 in\. square at each pipe/.test(j(iceAt(BS.format(make('good', 'tamko'), META))))
    && !/not in this count/.test(sum(BS.format(make('good', 'tamko'), META))) && !iceAt(BS.format(make('economy', 'tamko'), META)), j(BS.format(make('good', 'tamko'), META).rows.map((q) => [q.name, q.where])));
  ok('with no openings measured, the eave row still says the pieces are not in its count', /around each pipe, chimney and skylight\. Those pieces are not in this count/.test(sum(BS.format(make('good', 'tamko', null, { pipes: 0, chimneys: 0 }), Object.assign({}, META, { measurements: Object.assign({}, M, { pipes: 0, chimneys: 0 }) })))) && !/around each pipe/.test(sum(BS.format(make('economy', 'tamko'), META))));
  const warns = (e) => BS.format(e, META).warnings.join(' | ');
  ok('Elite with standard nails on the estimate is called out', /Elite calls for LumaNails\. This estimate lists Coil Roofing Nails/.test(warns(make('best', 'tamko', { 'RFG NAIL-LUMA': 'RFG NAIL-C' }))));
  ok('Beyond with eaves-only ice barrier is called out', /Beyond calls for ice barrier on the whole deck\. This estimate lists TAMKO Moisture Guard/.test(warns(make('beyond', 'tamko', { 'RFG IWS-TAMKO-FC': 'RFG IWS-TAMKO' }))));
  ok('Standard with no ice barrier line is called out', /Standard calls for ice barrier\. This estimate has no line for it/.test(warns(make('good', 'gaf', { 'RFG IWS-GAF-WW': 'none' }))));
  ok('a shingle from another package is called out', /not the Elite shingle: GAF Timberline HDZ/.test(warns(make('best', 'gaf', { 'RFG 240-GAF-UHDZ': 'RFG 240-GAF-HDZ' }))));
  ok('Preferred with unbranded parts still says six nails', /Nails Six nails in each shingle/.test(text(BS.format(make('better', 'gaf', { 'RFG SYN-GAF-TP': 'RFG SYN', 'RFG IWS-GAF-WW': 'RFG IWS', 'RFG STRT-GAF': 'RFG STRT', 'RFG RIDG-GAF': 'RFG RIDG' }), META).html)));
  const tr = W.NBDTenantRules; W.NBDTenantRules = Object.assign({}, tr || {}, { isPlatformTenant: () => false });
  const other = BS.format(make('best', 'gaf'), META), ox = text(other.html); W.NBDTenantRules = tr;
  ok('another company gets none of NBD\'s package rules', !/LumaNails, ring shank|Ice barrier goes on/.test(ox) && !other.warnings.some((q) => /calls for/.test(q)) && !/over the underlayment around it/.test(ox));
  ok('a job with no shingles names no package', !/Ice barrier goes on|Package /.test(text(BS.format(estOf(['RFG DRPE-AL']), META).html)));
}

console.log('\nD. The crew sheet');
const rowsFor = (e) => e.lines.map((l) => ({ code: l.code, desc: l.name, quantity: l.quantity, unit: l.unit, category: l.category, materialTotal: l.materialTotal, laborTotal: l.laborTotal, materialCostPerUnit: l.materialCostPerUnit, laborCostPerUnit: l.laborCostPerUnit, retailTotal: l.retailTotal }));
{
  const find = (c) => CAT.find(c) || {};
  const sheet = SP.crewSheetFrom({ id: 'e1', rows: rowsFor(est) }, {}, find);
  const mine = est.lines.filter((l) => !BS.OFFICE.test(l.code) && l.quantity > 0).map(BS.workLine);
  ok('the crew sheet fills in the same lines in the same words', sheet.work === mine.join('\n'), j([sheet.work.split('\n').filter((x) => !mine.includes(x)), mine.filter((x) => !sheet.work.split('\n').includes(x))]));
  const off = CAT.items.filter((i) => (SP.crewSheetFrom({ rows: [{ code: i.code, desc: i.name, quantity: 1, unit: i.unit }] }, {}, find).work === '') !== BS.OFFICE.test(i.code)).map((i) => i.code);
  ok('both papers leave the same catalog lines to the office', !off.length, j(off));
  const src = { estimateId: 'e1', signedAt: 5, crewSheet: { estimateId: 'e1', signedAt: 5, work: sheet.work } };
  const same = BS.format(est, metaWith(src));
  ok('they agree: the page says so and warns about nothing', /Every line agrees with the crew sheet/.test(same.html) && !same.warnings.length, j(same.warnings));
  const lines = sheet.work.split('\n');
  const edited = BS.format(est, metaWith(Object.assign({}, src, { crewSheet: { estimateId: 'e1', signedAt: 4, work: lines.slice(1).concat('Rebuild the porch valley').join('\n') } })));
  ok('they differ: each difference is named, and so is an older signature', edited.warnings.some((w) => w === 'Not on the crew sheet: ' + lines[0]) && edited.warnings.includes('Only on the crew sheet: Rebuild the porch valley') && edited.warnings.some((w) => /earlier signature/.test(w)) && /Check before the crew starts/.test(edited.html), j(edited.warnings));
  ok('another estimate\'s crew sheet is not compared', BS.crewSheetDiffs(est, { estimateId: 'e2', crewSheet: src.crewSheet }) === null);
  ok('not signed yet: it says to check again', doc.warnings.some((w) => /Not signed yet/.test(w)));
}

console.log('\nE. The builder');
(async () => {
  const UI = W.EstimateV2UI, opened = [], fetched = [];
  let on = false;
  delete W.NBDPlainScope; delete W.NBDBuildScope;
  W.NBDFlags = { enabled: (n) => on && n === 'buildScope' };
  W.ScriptLoader = { load: async (src) => { fetched.push(src); run('docs' + src.split('?')[0]); } };
  W.NBDDocViewer = { open: (o) => opened.push(o) };
  W.showToast = () => {};
  const s = V2.getState();
  s._reopenedClean = false; s._reopenedDoc = null; s.mode = 'line-item'; s.jobMode = 'insurance'; s.tier = 'good'; s.county = '';
  s.customer = Object.assign({ leadId: 'L1' }, META.customer); s.leadId = 'L1'; s.claim = {}; s.measurements = Object.assign({}, M);
  s.scope = CODES.map((code) => ({ code, savedCost: { materialCost: 10, laborCost: 5 }, overrides: {} }));
  s.passThru = []; s.upgrades = []; s.minJobCharge = 0;
  W._leads = [{ id: 'L1', jobColorChoice: 'Rustic Black', accessNotes: 'Gate code on the job card' }];
  await UI.finalize('build-scope');
  ok('switched off: no document and no file fetched', !opened.length && !fetched.length);
  on = true;
  await UI.finalize('plain-scope');
  ok('its switch does not turn the insurance scope on', !opened.length && !fetched.length);
  await UI.finalize('build-scope');
  ok('switched on: both files are fetched and the page opens with the job\'s color and access', fetched.length === 2 && opened.length === 1 && /^Build Scope/.test(opened[0].title) && /Rustic Black/.test(opened[0].html) && /Gate code on the job card/.test(opened[0].html), j([fetched, opened.length]));

  // Signed with 62 ft of valley and Heritage; then the shingle was changed and never signed again.
  const base = { id: 'e1', mode: 'insurance', tier: 'good', materialMarkupPct: 0.25, grandTotal: 1, rows: rowsFor(est) };
  const signed = Object.assign({}, base, { signedPrice: { at: Date.UTC(2026, 11, 27, 15), totalCents: 100, fields: JSON.parse(j(R.signedPriceSnapshot(base))) } });
  signed.rows = rowsFor(est).map((r) => (r.code === 'RFG 240-TAMKO-HERITAGE' ? Object.assign({}, r, { code: 'RFG 240-GAF-HDZ', desc: 'GAF Timberline HDZ' }) : r));
  ok('control: the signed-price reader sees a signature and unsigned changes', R.hasSignedPrice(signed) && R.hasUnsignedChanges(signed));
  s._reopenedDoc = signed; s._reopenedClean = true;
  await UI.finalize('build-scope');
  const h = opened[1] ? opened[1].html : '';
  ok('a signed estimate prints as signed, like the crew sheet, and says it changed since', /TAMKO Heritage/.test(h) && !/Timberline HDZ/.test(h) && /changes the customer has not signed/.test(h) && /Signed December 27, 2026/.test(h), j(h.length));
  ok('and then the roof size and feet are left off', !/squares measured|ft of eave/.test(h));
  const old = Object.assign({}, signed); delete old.materialMarkupPct;
  s._reopenedDoc = old;
  await UI.finalize('build-scope');
  ok('an old signed estimate that cannot replay its prices still prints what was signed', !!opened[2] && /TAMKO Heritage/.test(opened[2].html) && !/Timberline HDZ/.test(opened[2].html));
  s._reopenedDoc = signed;
  ok('printing it leaves the estimate on screen alone', s._reopenedDoc === signed && /Timberline HDZ/.test(j(signed.rows)));
  ok('both buttons start hidden', /id="v2buildScopeBtn"[^>]* hidden[ >]/.test(read('docs/pro/js/estimate-v2-ui.js')));


  console.log('\nF. The button beside the crew sheet');
  const els = {}, on2 = {}, flagHear = {}, msg = { textContent: '' };
  const mk = (id) => ({ id, innerHTML: '', className: '', hidden: false });
  els.productionPanel = Object.assign(mk('productionPanel'), { parentNode: { insertBefore(n) { els[n.id] = n; } } });
  const lead = { id: 'L1', primaryEstimateId: 'e1', address: '100 Test St, Cincinnati, OH 45202', shingleColor: 'Rustic Black', accessNotes: 'Dog in back', firstName: 'Pat', phone: '513-555-0100' };
  const saved = Object.assign({}, base, { raw: 2400, wf: 1.17, pl: '6/12', stories: 2, tearOffLayers: 1, eave: 100, eaveOverhangIn: 12, rakeLf: 80, ridge: 40, hip: 30, valleyLf: 62, pipes: 3, chimneys: 1, qtyRules: M.qtyRules || EL.QTY_RULES, addr: lead.address });
  saved.signedPrice = { at: Date.UTC(2026, 11, 27, 15), totalCents: 100, fields: JSON.parse(j(R.signedPriceSnapshot(saved))) };
  let flagOn = false, bundle = 0;
  const page = {
    document: { getElementById: (id) => els[id] || null, createElement: () => mk(''), querySelector: (q) => (q === '[data-pw-msg]' ? msg : null), addEventListener: (t2, f) => { on2[t2] = f; } },
    addEventListener: (t2, f) => { flagHear[t2] = f; }, showToast() {}, _customerEstimates: [saved], NBDCustomerEstimateRows: R, NBD_XACT_CATALOG: CAT,
    NBDFlags: { enabled: (n) => flagOn && n === 'buildScope' }, NBDMaterials: { ready: async () => { bundle++; return true; } }, NBDProduction: { _state: { leadId: 'L1', lead, orders: [] } }, EstimateV2UI: UI,
  };
  new Function('window', 'module', 'require', read('docs/pro/js/signed-paperwork.js'))(page, undefined, undefined);
  page.NBDSignedPaperwork.render();
  const panel = () => els.signedPaperwork.innerHTML;
  ok('switched off: the crew sheet panel has no such button', /Crew sheet/.test(panel()) && !/Build scope/.test(panel()));
  flagOn = true; flagHear['nbd:flags-loaded']();
  ok('switched on: it sits right after the crew sheet, also when the switch arrives late', /Crew sheet<\/button><button[^>]*data-pw-act="build-scope"[^>]*>Build scope<\/button><button[^>]*>Material order/.test(panel()), panel().slice(-700));
  const before = opened.length, stateWas = j([s._reopenedDoc && s._reopenedDoc.id, s.measurements, s.customer]);
  const press = () => on2.click({ target: { closest: () => ({ dataset: { pwAct: 'build-scope' } }) } });
  on = false; await press();
  ok('the page itself checks the switch too', opened.length === before && /switched off/.test(msg.textContent), msg.textContent);
  on = true; await press();
  const b = opened[before] ? opened[before].html : '', bt = text(b);
  ok('pressing it opens the signed estimate\'s build scope with the job\'s own color and access', bundle > 0 && /^Build Scope/.test(opened[before].title) && /TAMKO Heritage/.test(b) && /Rustic Black/.test(b) && /Dog in back/.test(b) && msg.textContent === '', msg.textContent);
  ok('with the roof as measured: 24 squares, 100 ft of eave, 2 rows', /24 squares measured, 6\/12 pitch, 2 stories/.test(bt) && /100 ft of eave, 2 rows 3 ft wide/.test(bt), bt.slice(0, 900));
  ok('no homeowner name, phone or price on it', !/Pat|555-0100|\$/.test(bt));
  ok('and the builder is left as it was', j([s._reopenedDoc && s._reopenedDoc.id, s.measurements, s.customer]) === stateWas);
  lead.crewSheet = { estimateId: 'e1', signedAt: saved.signedPrice.at, jobId: 'j1', work: 'Only this' };
  await press();
  ok('a crew sheet that disagrees is called out from here too', /Only on the crew sheet: Only this/.test(opened[before + 1].html));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.log('FATAL', e); process.exit(1); });
