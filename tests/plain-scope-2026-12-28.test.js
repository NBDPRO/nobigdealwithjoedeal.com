/**
 * tests/plain-scope-2026-12-28.test.js: the plain-name insurance scope (J-092).
 *
 * The insurer's copy of an estimate: plain names, quantities, one total. What
 * matters is that it stays the SAME job as the estimate: every line is there,
 * every quantity and the total agree, and no plain name hides what the line is.
 *
 *   A. Names: no product name or catalog code reaches the page; impact-rated,
 *      3-tab and felt still say so; an unknown line prints its own name
 *   B. Ice and water: split into eave and valley only when the parts add up
 *   C. The page: one total, no line prices, right state's code, escaped, and
 *      another company's own name
 *   D. The builder: flag off = no button, no file fetched, no document; on = the
 *      like-kind estimate, and the other copies do not change
 *
 * Expected quantities are worked out by hand in the comments. Run:
 *   node tests/plain-scope-2026-12-28.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + detail : '')); }
}
const threw = (fn) => { try { fn(); return ''; } catch (e) { return String(e && e.message || e); } };
const j = (v) => JSON.stringify(v);

const byId = {};
function el(tag) {
  return { tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, appendChild(c) { return c; }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {} };
}
const document = { head: el('head'), body: el('body'), createElement: el, getElementById: (id) => byId[id] || null, querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {}, removeEventListener() {} };
const localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const W = { document, localStorage };
W.window = W;
const box = { window: W, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: String }, location: { origin: 'https://example.test' } };
vm.createContext(box);
const run = (rel) => vm.runInContext(read(rel), box, { filename: path.basename(rel) });
['estimate-config', 'jurisdiction', 'ky-insurance-law', 'deposit-rule', 'product-data', 'roofivent-catalog', 'estimate-labor-catalog', 'estimate-builder-v2', 'estimate-catalog-xactimate',
  'estimate-logic-engine', 'job-templates-data', 'job-templates', 'customer-estimate-rows', 'estimate-scope-standard', 'estimate-finalization', 'estimate-v2-ui']
  .filter((f) => fs.existsSync(path.join(ROOT, 'docs/pro/js/' + f + '.js'))).forEach((f) => run('docs/pro/js/' + f + '.js'));
const EL = W.EstimateLogic, FIN = W.EstimateFinalization, CAT = W.NBD_XACT_CATALOG;
const V2 = W.EstimateV2UI && W.EstimateV2UI._test;
if (!EL || !FIN || !CAT || !V2) { console.log('FATAL: the estimate stack did not load'); process.exit(1); }
ok('the estimates bundle does not load plain-scope.js by itself', !W.NBDPlainScope && !/plain-scope/.test(read('docs/pro/js/script-loader.js')));
run('docs/pro/js/plain-scope.js');
const PS = W.NBDPlainScope;

// 24 squares, 6/12, 100 ft of eave with a typed 12 in overhang, 62 ft of valley.
//   ice rows: ceil(((12 + 24) × √(1 + 0.25) − 0.5) / 36) = ceil(39.75 / 36) = 2
//   eaves  = 100 × 3 × 2 = 600 SF; a tenth of the roof = 24 × 1.17 × 0.10 = 2.808 SQ, less, so the eaves win
//   openings = 3 pipes × 4 SF = 12 SF (2026-12-28)
//   valley = 62 LF × 3 ft = 186 SF. The line itself = 7.98 SQ
const M = { rawSqft: 2400, waste: 1.17, pitch: 6, pitchRatio: 0.5, eaveLf: 100, eaveOverhangIn: 12, rakeLf: 80, ridgeLf: 40, hipLf: 30, valleyLf: 62, pipes: 3 };
const CODES = ['LAB TO1', 'RFG 240-TAMKO-HERITAGE', 'RFG SYN-TAMKO', 'RFG IWS-TAMKO', 'RFG STRT-TAMKO', 'RFG RIDG-TAMKO', 'RFG DRPE-AL', 'RFG PIPE-STD', 'RFG KICK', 'RFG NAIL-C', 'DSP 30YD'];
const SET = { tier: 'good', mode: 'insurance', county: '', countyTax: {}, fallbackTaxRate: 0.07 };
const priced = (code, extra) => Object.assign({}, CAT.find(code), { materialCost: 10, laborCost: 5 }, extra || {});
const estOf = (codes, m, extra) => EL.resolveEstimate(codes.map((c) => (typeof c === 'string' ? priced(c) : c)), m || M, Object.assign({}, SET, extra || {}));
const META = { customer: { name: 'Pat Sample', address: '100 Test St, Cincinnati, OH 45202' }, claim: { carrier: 'Test Mutual', number: 'CLM-1', dateOfLoss: '2026-11-02' }, measurements: M,
  estimate: { number: 'NBD-TEST-1', date: '2026-12-28', preparedBy: 'Joe Deal' } };
const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const BRANDS = /\b(GAF|TAMKO|OC|Owens|CertainTeed|Atlas|Malarkey|IKO|LumaNails?|Roofivent|Timberline|Heritage|Titan|StormFighter|HailGuard|Tiger Paw|FeltBuster|Deck-Armor|WeatherWatch|StormGuard|Moisture Guard|Synthetic Guard|Pro-Start|Seal-A-Ridge|TimberTex|Proline|SmartVent|EdgeVent)\b/i;

console.log('\nA. Names');
{
  const branded = CAT.items.filter((i) => /^(RFG|CUP|LAB|DSP) /.test(i.code) && BRANDS.test(i.name));
  const left = branded.filter((i) => !/^RFG (IWS|RNB|RIDG)/.test(i.code) && BRANDS.test(PS.plainName(i))).map((i) => i.code);
  ok('every roofing line in the catalog that carries a product name has a plain one (' + branded.length + ' lines)', branded.length > 30 && !left.length, j(left));
  const ice = CAT.items.filter((i) => /^RFG (IWS|RNB|RIDG)/.test(i.code));
  const iceLeft = PS.plainRows({ lines: ice.map((i) => ({ code: i.code, name: i.name, unit: i.unit, quantity: 5, subcategory: i.sub })) }, M, 'OH').filter((r) => BRANDS.test(r.name));
  ok('the same for every ice and water, ridge cap and ridge vent line', ice.length > 10 && !iceLeft.length, j(iceLeft));
  const name = (code) => PS.plainName(CAT.find(code));
  ok('laminated shingles are called that', name('RFG 240-TAMKO-HERITAGE') === 'Laminated shingles' && name('RFG 240-GAF-HDZ') === 'Laminated shingles');
  const impact = CAT.items.filter((i) => i.sub === 'shingles-impact');
  ok('every impact-rated shingle says so: an upgrade is never written as an ordinary shingle', impact.length > 5 && impact.every((i) => /impact rated/.test(PS.plainName(i))));
  ok('3-tab shingles are never called laminated, and real felt is called felt', /3-tab/i.test(name('RFG 3T25')) && !/laminated/i.test(name('RFG 3T25')) && /felt/.test(name('RFG 15F')) && !/felt/i.test(name('RFG SYN')));
  ok('a shingle reopened from a saved estimate carries only its code, and still gets its plain name', PS.plainName({ code: 'RFG 240-TAMKO-TITAN', name: 'TAMKO Titan XT' }) === 'Laminated shingles, impact rated');
  ok('decking keeps its thickness', /7\/16/.test(name('RFG OSB716')) && /5\/8/.test(name('RFG PLY58')));
  ok('a line with no plain name prints its own name, never a blank', PS.plainName({ code: 'JT CUSTOM', name: 'Rebuild box gutter' }) === 'Rebuild box gutter' && PS.plainName({ code: 'X9' }) === 'X9');
}

console.log('\nB. Ice and water: the eaves and the valleys');
{
  const iceOf = (codes, m, over) => PS.plainRows(estOf(codes || ['RFG IWS'], m || M), over === undefined ? (m || M) : over, 'OH').filter((r) => /^RFG IWS/.test(r.code));
  const est = estOf(['RFG IWS']);
  ok('control: the line counts 7.98 squares', Math.abs(est.lines[0].quantity - 7.98) < 1e-9, est.lines[0].quantity);
  const all = iceOf(), two = [all[0], all[2]];
  ok('the openings are a row of their own: 12 SF, with no code section on it', all.length === 3 && all[1].name === 'Ice barrier around pipes, chimneys and skylights' && Math.round(all[1].quantity) === 12 && all[1].unit === 'SF' && all[1].codeRef === '', j(all));
  ok('eaves 600 SF and valleys 62 LF', two[0].name === 'Ice barrier at eaves' && Math.round(two[0].quantity) === 600 && two[0].unit === 'SF'
    && two[1].name === 'Valley lining' && two[1].quantity === 62 && two[1].unit === 'LF', j(two));
  ok('the parts add up to the line: 600 SF + 12 SF + 62 × 3 ft = 798 SF', Math.abs(two[0].quantity + all[1].quantity + two[1].quantity * 3 - est.lines[0].quantity * 100) < 0.5);
  ok('the eave code section sits on the eaves only, not on the valley lining', /905\.1\.2/.test(two[0].codeRef) && two[1].codeRef === '', j(two.map((r) => r.codeRef)));
  const none = iceOf(null, Object.assign({}, M, { valleyLf: 0, pipes: 0 }));
  ok('no valleys: one eave row and no valley row', none.length === 1 && none[0].name === 'Ice barrier at eaves');
  const floor = iceOf(null, Object.assign({}, M, { eaveLf: 40, eaveOverhangIn: 0 }));   // 40 × 3 = 120 SF, less than a tenth of the roof (280.8 SF)
  ok('when a tenth of the roof is the count, the row says eaves and openings (281 SF)', floor[0].name === 'Ice barrier at eaves and openings' && Math.round(floor[0].quantity) === 281, j(floor));
  const whole = (rows, q) => rows.length === 1 && rows[0].name === 'Ice barrier' && rows[0].unit === 'SQ' && Math.abs(rows[0].quantity - q) < 1e-9;
  ok('a typed quantity is not split: one row, the typed number', whole(iceOf([priced('RFG IWS', { qtyOverride: 5 })]), 5));
  ok('a typed quantity reopened from a saved estimate (no mark left on it) is not split either', whole(PS.plainRows({ lines: [{ code: 'RFG IWS', name: 'x', unit: 'SQ', quantity: 5 }] }, M, 'OH'), 5));
  ok('an estimate on the older count is not split', whole(iceOf(null, Object.assign({}, M, { qtyRules: 1 })), 3));
  ok('no measurements on hand: not split', whole(iceOf(null, M, null), 7.98));
}

console.log('\nC. The page');
const est = estOf(CODES);
{
  const before = j(est);
  const doc = PS.format(est, META), t = text(doc.html);
  ok('making the page changes nothing on the estimate', j(est) === before);
  ok('every line of the estimate is on it, and only the ice and water line became three', new Set(doc.rows.map((r) => r.code)).size === CODES.length && doc.rows.length === CODES.length + 2, doc.rows.length);
  const off = est.lines.filter((l) => !/IWS/.test(l.code) && !doc.rows.some((r) => r.code === l.code && r.quantity === l.quantity && r.unit === l.unit));
  ok('every other quantity is the estimate\'s own', !off.length, j(off.map((l) => l.code)));
  ok('a line counted at nothing (the dumpster size this roof does not use) is left off', PS.format(estOf(CODES.concat('DSP 20YD')), META).rows.length === doc.rows.length);
  ok('hips have no line of their own here, so the cap says hip and ridge', doc.rows.some((r) => r.name === 'Hip and ridge cap' && r.quantity === 70));
  ok('no product name, no catalog code', !BRANDS.test(t.replace(/Pat Sample|Test Mutual/g, '')) && !/\b(RFG|LAB|DSP|CUP) /.test(t), (t.match(BRANDS) || t.match(/\b(RFG|LAB|DSP|CUP) \S+/) || [])[0]);
  const money = t.match(/\$[\d,.]+/g) || [];
  ok('one dollar figure on the page: the estimate\'s total', money.length === 1 && Number(money[0].replace(/[$,]/g, '')) === est.total, j([money, est.total]));
  ok('the line about product names is under the total', t.indexOf(PS.PRODUCTS_LINE) > t.indexOf(money[0]));
  ok('the claim details head it', /Test Mutual/.test(t) && /CLM-1/.test(t) && /November 2, 2026/.test(t));
  ok('no "matching", deposit, financing or signature wording', !/matching|deposit|financ|signature|upgrade/i.test(t));
  ok('an Ohio house cites Ohio only', /OH RCO/.test(t) && !/KY KRC/.test(t));
  const ky = PS.format(est, Object.assign({}, META, { customer: { name: 'Pat Sample', address: '100 Test St, Covington, KY 41011' } }));
  ok('a Kentucky house cites Kentucky only, and no code for the eave ice barrier', !/OH RCO/.test(ky.html) && /KY KRC/.test(ky.html) && ky.rows.find((r) => /^Ice barrier/.test(r.name)).codeRef === '');
  ok('no script, no inline handler', !/<script|\son\w+=/i.test(doc.html));
  const evil = PS.format({ total: 100, mode: 'insurance', lines: [{ code: 'JT X', name: '<img src=x onerror=alert(1)>', unit: '<b>', quantity: 1, repNote: '<script>1</script>' }] },
    { customer: { name: '<svg onload=1>', address: '"><script>' }, claim: { carrier: '<i>' }, estimate: { number: '<u>' } }).html;
  ok('typed text is escaped everywhere', !/<img src=x|<svg|<script|<i>|<u>|<b>/.test(evil));
  ok('a rep note prints with its line', /Two layers found/.test(PS.format({ total: 100, lines: [{ code: 'LAB TO2', name: 'x', unit: 'SQ', quantity: 1, repNote: 'Two layers found' }] }, META).html));
  ok('upgrades, a per-square package price and an estimate with no total are refused',
    /upgrades/.test(threw(() => PS.format(Object.assign({}, est, { lines: est.lines.concat([{ code: 'U', name: 'u', quantity: 1, upgrade: true }]) }), META)))
    && /per-square/.test(threw(() => PS.format(Object.assign({}, est, { priceMode: 'per-sq' }), META))) && /total/.test(threw(() => PS.format(Object.assign({}, est, { total: 0 }), META))));
  W._brand = () => ({ legalName: 'Oak Test Roofing LLC', displayName: 'Oak Test Roofing', docPrefix: 'OAK', seal: 'OAK', colors: { accent: '#123456' }, contact: { phone: '555-0100', email: 'office@example.test' } });
  const other = PS.format(est, META).html;
  delete W._brand;
  ok('another company\'s page carries its own name, color and contact, and none of NBD\'s', /Oak Test Roofing/.test(other) && /#123456/.test(other) && /office@example\.test/.test(other) && !/No Big Deal|nobigdeal|BD5728/i.test(other));
}

{
  // Insurance labor is counted on the measured squares (24), the shingles with waste (24 x 1.17 = 28.08): the page says which is which.
  const m3 = Object.assign({}, M, { qtyRules: 3 }), now = estOf(CODES, m3), old = estOf(CODES, Object.assign({}, M, { qtyRules: 2 }));
  const says = (e, m) => /modified bitumen, is counted on the squares without waste/.test(text(PS.format(e, Object.assign({}, META, { measurements: m })).html));
  const tear = (e) => e.lines.find((l) => l.code === 'LAB TO1').quantity;
  ok('labor on measured squares: the note says so, and an older scope that carries waste does not claim it', tear(now) === 24 && says(now, m3) && Math.abs(tear(old) - 28.08) < 0.011 && !says(old, M), j([tear(now), tear(old), says(now, m3), says(old, M)]));
}

console.log('\nD. The builder');
(async () => {
  const UI = W.EstimateV2UI, opened = [], fetched = [];
  let on = false;
  delete W.NBDPlainScope;
  W.NBDFlags = { enabled: (n) => on && n === 'plainInsuranceScope' };
  W.ScriptLoader = { load: async (src) => { fetched.push(src); run('docs' + src.split('?')[0]); } };
  W.NBDDocViewer = { open: (o) => opened.push(o) };
  W.showToast = () => {};
  const s = V2.getState();
  s._reopenedClean = false; s.mode = 'line-item'; s.jobMode = 'insurance'; s.tier = 'good'; s.county = '';
  s.customer = Object.assign({}, META.customer); s.claim = Object.assign({}, META.claim); s.measurements = Object.assign({}, M);
  s.scope = CODES.map((code) => ({ code, savedCost: { materialCost: 10, laborCost: 5 }, overrides: {} }));
  s.passThru = []; s.upgrades = []; s.minJobCharge = 0;
  await UI.finalize('plain-scope');
  ok('switched off: no document and no file fetched', !opened.length && !fetched.length, j([opened.length, fetched]));
  on = true;
  await UI.finalize('plain-scope');
  const got = opened[0];
  ok('switched on: the file is fetched once and the page opens in the document viewer', fetched.filter((x) => /plain-scope\.js/.test(x)).length === 1 && fetched.every((x) => /plain-scope|estimate-check|doc-send-checks/.test(x)) && !!got && /^Scope of Work/.test(got.title), j([fetched, got && got.title]));
  ok('it carries the like-kind estimate\'s total', !!got && got.html.includes(FIN.fmtMoneyBig(V2.claimVersionEstimate().total)));
  s.mode = 'per-sq';
  await UI.finalize('plain-scope');
  ok('an estimate priced by the square is written line by line, and the builder is left as it was', opened.length === 2 && !/per square/i.test(opened[1].html) && s.mode === 'per-sq');
  s.mode = 'line-item';
  await UI.finalize('claim-version');
  ok('the Claim version still prints the product names, as before', opened.length === 3 && /TAMKO Heritage/.test(opened[2].html));
  ok('the button starts hidden', /id="v2plainScopeBtn"[^>]* hidden[ >]/.test(read('docs/pro/js/estimate-v2-ui.js')));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.log('FATAL', e); process.exit(1); });
