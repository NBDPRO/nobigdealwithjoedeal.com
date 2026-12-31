/**
 * tests/estimate-valid-through-text-2026-12-14.test.js — CRM-046 follow-up
 * (Lincoln's review of #3472, 2026-12-14): the fixed "valid for 30 days"
 * wording states the valid-through date computed by #3472's one helper
 * (estimate-v2-ui.js _v2ValidThrough), and keeps the old wording when no date
 * can be computed.
 *
 * Pins, on the real files:
 *   - estimate-finalization.js: the Insurance Scope and Retail Quote terms say
 *     "valid through <date>" from meta.estimate.validThrough, and keep "valid
 *     for 30 days" / "valid for 30 days from the date above" without one (or
 *     with a malformed one).
 *   - estimate-v2-ui.js: the helper is public as EstimateV2UI.validThrough (the
 *     same function the tests seam exposes), not a second copy.
 *   - job-templates-ui.js: the proposal note reads the same helper from today,
 *     and falls back to "valid for 30 days" without it.
 *   - document-generator.js renderProposal: the stock company-profile sentence
 *     "This proposal is valid for 30 days from date of issue." prints as
 *     "valid through <date>": the estimate's saved validThrough (bridged by
 *     doc-preflight.js), else 30 days after the proposal date (YYYY-MM-DD or
 *     long form), with no estimate UI loaded (the Documents path); a reworded
 *     clause prints as written; no usable date prints the old sentence; the
 *     stored default in company-profile.js is unchanged.
 *   - estimate-view.js: the homeowner footer states the saved validThrough
 *     (sent by functions/portal.js getEstimateForView), else 30 days from the
 *     estimate's created day, else "This estimate is valid for 30 days from
 *     the date issued."
 *   (Lincoln's second look, 2026-12-14, added the Documents path, long-form
 *   dates, the saved date and estimate-view. His third look added one base
 *   for both surfaces: the saved date, else the ESTIMATE's created day + 30,
 *   and the proposal date + 30 only when no estimate date exists.)
 *
 * Run: node tests/estimate-valid-through-text-2026-12-14.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');

const T = K.suite('Estimate valid-through wording (CRM-046 follow-up)');
const ok = T.ok;

// #3472's helper, from the real estimate-v2-ui.js (same sandbox the g6 test uses).
function loadV2() {
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  vm.runInNewContext(K.read('docs/pro/js/estimate-v2-ui.js'), {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  }, { filename: 'estimate-v2-ui.js' });
  return win.EstimateV2UI;
}
const V2 = loadV2();
const VT = V2 && V2.validThrough;

T.section('estimate-v2-ui.js: the one helper is public');
ok('EstimateV2UI.validThrough is a function', typeof VT === 'function');
ok('…and is the very function the test seam exposes (no second copy)', VT === V2._test.validThrough);
ok('only one valid-through rule in the file', (K.read('docs/pro/js/estimate-v2-ui.js').match(/function _v2ValidThrough\(/g) || []).length === 1);

// ── estimate-finalization.js ──────────────────────────────────────────────
function loadFin() {
  const win = { NBDCustomerEstimateRows: require('../docs/pro/js/customer-estimate-rows.js') }; win.window = win;
  vm.runInNewContext(K.read('docs/pro/js/estimate-finalization.js'), { window: win, console: { log() {}, warn() {}, error() {} }, Date, Math, JSON, Set }, { filename: 'estimate-finalization.js' });
  return win.EstimateFinalization;
}
function estimate() {
  return {
    total: 18500, subtotal: 17000, materialRetail: 9000, laborCost: 6000, materialCost: 7000, hardCost: 15000,
    overhead: 1000, profit: 1000, overheadPct: 0.10, profitPct: 0.10, taxRate: 0.0675, tax: 1147,
    tier: 'best', mode: 'retail', minJobApplied: false, deposit: 9250, internal: { margin: 3500, marginPct: 18.9 },
    lines: [{ code: 'RFG-01', name: 'Architectural Shingles', category: 'roofing', quantity: 32, unit: 'SQ',
      materialCostPerUnit: 120, laborCostPerUnit: 80, lineTotal: 6400, codeRefs: {} }],
  };
}
function meta(validThrough) {
  const est = { date: '2026-12-14', number: 'EST-1', inspectionDate: '2026-12-14' };
  if (validThrough !== undefined) est.validThrough = validThrough;
  return { customer: { name: 'Test Homeowner', address: '1 Test St' }, claim: {}, estimate: est };
}
const text = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
function render(fmt, vt) {
  try { return text(loadFin().formatEstimate(estimate(), fmt, meta(vt)).html); }
  catch (e) { return 'RENDER_ERROR: ' + (e && e.message); }
}

T.section('estimate-finalization.js: terms state the computed date');
const setVt = VT('2027-02-01', '2026-12-14');
const blankVt = VT('', '2026-12-14');
const insSet = render('insurance-scope', setVt);
ok('Insurance Scope: "is valid through February 1, 2027"', /and is valid through February 1, 2027\./.test(insSet), insSet.slice(insSet.indexOf('Scope Terms'), insSet.indexOf('Scope Terms') + 200));
ok('…and no longer says "valid for 30 days"', insSet.indexOf('valid for 30 days') === -1);
const retSet = render('retail-quote', setVt);
ok('Retail Quote: "This estimate is valid through February 1, 2027."', /This estimate is valid through February 1, 2027\./.test(retSet), retSet.slice(retSet.indexOf('Terms:'), retSet.indexOf('Terms:') + 120));
const retBlank = render('retail-quote', blankVt);
ok('a blank date (30-day default) prints its date: January 13, 2027', /This estimate is valid through January 13, 2027\./.test(retBlank));

T.section('estimate-finalization.js: fallback keeps the old wording');
const insNone = render('insurance-scope');
ok('Insurance Scope with no validThrough: "and is valid for 30 days."', /and is valid for 30 days\./.test(insNone), insNone.slice(insNone.indexOf('Scope Terms'), insNone.indexOf('Scope Terms') + 200));
const retNone = render('retail-quote');
ok('Retail Quote with no validThrough: "valid for 30 days from the date above."', /This estimate is valid for 30 days from the date above\./.test(retNone));
const retBad = render('retail-quote', { ymd: 'soon', label: 'whenever' });
ok('a malformed validThrough falls back too', /valid for 30 days from the date above\./.test(retBad) && retBad.indexOf('whenever') === -1);
const retStr = render('retail-quote', '2027-02-01');
ok('a bare string (not the helper\'s object) falls back too', /valid for 30 days from the date above\./.test(retStr));
const retEsc = loadFin().formatEstimate(estimate(), 'retail-quote', meta({ ymd: '2027-02-01', label: '<b>x</b>' })).html;
ok('the label is escaped', retEsc.indexOf('valid through &lt;b&gt;x&lt;/b&gt;') !== -1 && retEsc.indexOf('<b>x</b>') === -1);

// ── job-templates-ui.js ───────────────────────────────────────────────────
T.section('job-templates-ui.js: the proposal note');
// Regions are cut with indexOf + matchBrace (not regexes over the source), and
// what they do is checked by running them below.
// An if-block, from its line to the "}" line at the same indent.
function cutBlock(src, needle) {
  const at = src.indexOf(needle);
  if (at === -1) return null;
  const lineStart = src.lastIndexOf('\n', at) + 1;
  const close = '\n' + src.slice(lineStart, at) + '}';
  const end = src.indexOf(close, at);
  return end === -1 ? null : [src.slice(at, end + close.length)];
}
function cutTo(src, from, to) {
  const at = src.indexOf(from);
  const end = at === -1 ? -1 : src.indexOf(to, at);
  return end === -1 ? null : [src.slice(at, end + to.length)];
}
const JT = K.read('docs/pro/js/job-templates-ui.js');
const prev = K.sliceFn(JT, 'renderPreview');
const vAt = prev.indexOf('var validity = ', prev.indexOf('var V2 = window.EstimateV2UI;'));
const m = vAt === -1 ? null : cutTo(prev, 'var V2 = window.EstimateV2UI;', prev.slice(vAt, prev.indexOf('\n', vAt) + 1));
ok('renderPreview reads EstimateV2UI.validThrough', !!m);
function jtValidity(win) {
  const ctx = { window: win };
  vm.runInNewContext((m ? m[0] : '') + '\nthis.__v = validity;', ctx);
  return ctx.__v;
}
const todayVt = VT('', '');
ok('with the helper: "valid through" today + 30 days', jtValidity({ EstimateV2UI: V2 }) === 'valid through ' + todayVt.label && todayVt.days === 30, jtValidity({ EstimateV2UI: V2 }));
ok('without it: "valid for 30 days"', jtValidity({}) === 'valid for 30 days');
ok('the note prints it escaped, and the fixed "is valid for 30 days." note is gone',
  /is ' \+ esc\(validity\) \+ '\. Final invoice follows the signed agreement\./.test(prev) && prev.indexOf('scope and is valid for 30 days.') === -1);

// ── document-generator.js renderProposal ──────────────────────────────────
T.section('document-generator.js: the proposal\'s company-profile validity sentence');
const STOCK = 'This proposal is valid for 30 days from date of issue.';
const CP = K.read('docs/pro/js/company-profile.js');
ok('the stored default in company-profile.js is unchanged', CP.indexOf("NBD's total liability shall not exceed the contract price. " + STOCK) !== -1);
function loadDocGen(extra) {
  const brand = { legalName: 'No Big Deal Home Solutions', colors: {}, contact: {} };
  const win = Object.assign({ _brand: () => brand, _isNbdPlatformTenant: () => true }, extra || {});
  win.window = win;
  const noop = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {} });
  const sandbox = {
    window: win,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, createElement: noop, body: noop() },
    console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON,
  };
  vm.runInNewContext(K.read('docs/pro/js/document-generator.js'), sandbox, { filename: 'document-generator.js' });
  vm.runInNewContext(K.read('docs/pro/js/document-generator-templates.js'), sandbox, { filename: 'document-generator-templates.js' });
  return win.NBDDocGen;
}
function proposal(extra, data, liability) {
  try {
    const dg = loadDocGen(extra);
    const cp = { limitationOfLiability: liability == null ? "NBD's total liability shall not exceed the contract price. " + STOCK : liability };
    return text(dg.renderProposal(Object.assign({ homeownerName: 'Test Homeowner', address: '1 Test St', companyProfile: cp }, data)));
  } catch (e) { return 'RENDER_ERROR: ' + (e && e.message); }
}
const withHelper = { EstimateV2UI: { validThrough: VT } };
const p1 = proposal(withHelper, { date: '2026-12-14' });
ok('ISO date: "This proposal is valid through January 13, 2027."', p1.indexOf('This proposal is valid through January 13, 2027.') !== -1, p1.slice(p1.indexOf('Limitation of Liability'), p1.indexOf('Limitation of Liability') + 200));
ok('…the liability sentence before it is untouched', p1.indexOf("total liability shall not exceed the contract price. This proposal is valid through") !== -1);
ok('…and the old sentence is gone', p1.indexOf(STOCK) === -1);
const own = 'Our liability is capped at the contract price. Offer good for 45 days.';
const p4 = proposal(withHelper, { date: '2026-12-14' }, own);
ok('a clause the company reworded prints exactly as written', p4.indexOf(own) !== -1 && p4.indexOf('valid through') === -1);
const p5 = proposal(withHelper, { date: '2026-12-14' }, 'Liability capped.\n' + STOCK);
ok('a saved clause that still carries the stock sentence gets the date too', p5.indexOf('Liability capped. This proposal is valid through January 13, 2027.') !== -1, p5.slice(p5.indexOf('Liability capped'), p5.indexOf('Liability capped') + 90));
const p6 = proposal(withHelper, { date: '2026-12-14' }, null);
ok('proposal still renders', p6.indexOf('RENDER_ERROR') === -1 && p6.indexOf('Limitation of Liability') !== -1, p6.slice(0, 200));

// Lincoln's second look (2026-12-14): the Documents path, long-form dates, saved date.
T.section('document-generator.js: the Documents path (no estimate UI loaded)');
const p2 = proposal({}, { date: '2026-12-14' });
ok('no EstimateV2UI on the page: the proposal still prints its date', p2.indexOf('This proposal is valid through January 13, 2027.') !== -1 && p2.indexOf(STOCK) === -1, p2.slice(p2.indexOf('Limitation of Liability'), p2.indexOf('Limitation of Liability') + 200));
const p3 = proposal({}, { date: 'December 14, 2026' });
ok('a long-form date ("December 14, 2026", what pre-flight and the default fill) parses', p3.indexOf('This proposal is valid through January 13, 2027.') !== -1, p3.slice(p3.indexOf('Limitation of Liability'), p3.indexOf('Limitation of Liability') + 200));
const p3b = proposal({}, {});
ok('the renderer\'s own default date (long form, today) prints a date too', /This proposal is valid through [A-Z][a-z]+ \d{1,2}, \d{4}\./.test(p3b) && p3b.indexOf(STOCK) === -1);
const p7 = proposal({}, { date: '2026-12-14', validThrough: '2027-02-01' });
ok('the estimate\'s saved validThrough wins over date + 30', p7.indexOf('This proposal is valid through February 1, 2027.') !== -1 && p7.indexOf('January 13, 2027') === -1, p7.slice(p7.indexOf('Limitation of Liability'), p7.indexOf('Limitation of Liability') + 200));
const p8 = proposal({}, { date: 'next week' });
ok('no usable date and no saved one: the old sentence (no guessed date)', p8.indexOf(STOCK) !== -1 && p8.indexOf('valid through') === -1);
const p9 = proposal({}, { date: 'December 14, 2026', validThrough: 'soon' });
ok('a malformed saved validThrough is ignored (falls back to date + 30)', p9.indexOf('This proposal is valid through January 13, 2027.') !== -1);

T.section('document-generator.js: _validThroughLabel');
const DG = loadDocGen({});
const L = (a, b) => DG._validThroughLabel(a, b);
ok('YYYY-MM-DD + 30 days', L('', '2026-12-14') === 'January 13, 2027', L('', '2026-12-14'));
ok('long form + 30 days', L(null, 'December 14, 2026') === 'January 13, 2027');
ok('abbreviated month, no comma ("Dec 14 2026", "Sept. 2, 2026")', L('', 'Dec 14 2026') === 'January 13, 2027' && L('', 'Sept. 2, 2026') === 'October 2, 2026', L('', 'Sept. 2, 2026'));
ok('a saved date prints as itself', L('2027-02-01', '2026-12-14') === 'February 1, 2027');
ok('a leap-year rollover stays on the calendar', L('', '2028-02-15') === 'March 16, 2028', L('', '2028-02-15'));
ok('impossible dates are not guessed', L('2027-02-31', 'February 30, 2026') === null && L('', '2026-13-01') === null && L('', 'Smarch 3, 2026') === null);
ok('one copy, and the old EstimateV2UI read is gone from renderProposal',
  (K.read('docs/pro/js/document-generator.js').match(/_validThroughLabel\(savedYmd/g) || []).length === 1
  && K.sliceFn(K.read('docs/pro/js/document-generator.js'), 'renderProposal').indexOf('EstimateV2UI') === -1);

T.section('doc-preflight.js: the proposal carries the estimate\'s saved date');
const PF = K.read('docs/pro/js/doc-preflight.js');
const hyd = K.sliceFn(PF, 'hydrateDerivedFields');
const br = cutBlock(hyd, "if (state.type === 'proposal' && data.validThrough == null && _est");
ok('hydrateDerivedFields bridges state.estimate.validThrough for a proposal', !!br);
function bridge(type, est, data) {
  const ctx = { state: { type, estimate: est }, data: data || {}, _est: est };
  vm.runInNewContext(br ? br[0] : '', ctx);
  return ctx.data.validThrough;
}
ok('…a YYYY-MM-DD date is passed through', bridge('proposal', { validThrough: '2027-02-01' }) === '2027-02-01');
ok('…a malformed or missing one is not', bridge('proposal', { validThrough: 'soon' }) === undefined && bridge('proposal', {}) === undefined && bridge('proposal', null) === undefined);
ok('…other documents are untouched', bridge('contract', { validThrough: '2027-02-01' }) === undefined);
ok('…a value the data already carries is kept', bridge('proposal', { validThrough: '2027-02-01' }, { validThrough: '2027-03-03' }) === '2027-03-03');

// ── estimate-view.js (the homeowner's shared estimate link) ───────────────
T.section('estimate-view.js: the footer states the saved date');
const EV = K.read('docs/pro/js/estimate-view.js');
const rv = K.sliceFn(EV, 'renderEstimate');
const vb = cutTo(rv, 'var vt = String(est.validThrough', ": 'This estimate is valid for 30 days from the date issued. ';");
ok('renderEstimate builds the footer line from est.validThrough, then est.createdAt', !!vb && vb[0].indexOf('est.createdAt') !== -1);
function evLine(est) {
  const ctx = { est, html: '', Date, isNaN, escHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;') };
  vm.runInNewContext((vb ? vb[0] : '') + '\nthis.__h = html;', ctx);
  return ctx.__h;
}
const NEUTRAL = 'This estimate is valid for 30 days from the date issued. ';
// Mid-day UTC, so the local calendar day is Nov 20 in every US time zone.
const CREATED = '2026-11-20T15:00:00.000Z';
ok('saved date: "This estimate is valid through January 13, 2027."', evLine({ validThrough: '2027-01-13' }).indexOf('This estimate is valid through January 13, 2027. ') !== -1, evLine({ validThrough: '2027-01-13' }));
ok('the saved date wins over createdAt + 30', evLine({ validThrough: '2027-01-13', createdAt: CREATED }).indexOf('valid through January 13, 2027. ') !== -1);
ok('no saved date: 30 days from the estimate\'s created day (Nov 20 -> December 20, 2026)', evLine({ createdAt: CREATED }).indexOf('This estimate is valid through December 20, 2026. ') !== -1, evLine({ createdAt: CREATED }));
ok('a malformed saved date: createdAt + 30 instead', evLine({ validThrough: '2027-1-13', createdAt: CREATED }).indexOf('valid through December 20, 2026. ') !== -1);
ok('no dates at all: the neutral sentence', evLine({}).indexOf(NEUTRAL) !== -1 && evLine({}).indexOf('valid through') === -1, evLine({}));
ok('a malformed saved date and no createdAt: the neutral sentence', evLine({ validThrough: '2027-1-13' }).indexOf(NEUTRAL) !== -1 && evLine({ validThrough: '<b>' }).indexOf('<b>') === -1);
ok('an unreadable createdAt: the neutral sentence', evLine({ createdAt: 'whenever' }).indexOf(NEUTRAL) !== -1);
// Lincoln's gate (2026-12-14): the saved date is checked as a calendar day, like the proposal.
ok('a saved date that is not a real day (2027-02-30): createdAt + 30, never March 2', evLine({ validThrough: '2027-02-30', createdAt: CREATED }).indexOf('valid through December 20, 2026. ') !== -1 && evLine({ validThrough: '2027-02-30', createdAt: CREATED }).indexOf('March') === -1);
ok('…and with no createdAt: the neutral sentence', evLine({ validThrough: '2027-02-30' }).indexOf(NEUTRAL) !== -1);
ok('a real leap day still prints (2028-02-29)', evLine({ validThrough: '2028-02-29' }).indexOf('valid through February 29, 2028. ') !== -1);
ok('a bare-day createdAt is taken as written (2026-11-20 -> December 20, 2026), in any time zone', evLine({ createdAt: '2026-11-20' }).indexOf('valid through December 20, 2026. ') !== -1);
ok('the old "good for 30 days" line is gone', rv.indexOf('good for 30 days') === -1);
ok('the rest of the footer is unchanged', rv.indexOf("'Questions? Reply to your rep&#39;s message or call them directly.'") !== -1);
const PORTAL = K.read('functions/portal.js');
ok('getEstimateForView sends createdAt (ISO), the fallback base', /createdAt:\s+est\.createdAt\?\.toDate\?\.\(\)\?\.toISOString\(\) \|\| null,/.test(PORTAL));
ok('getEstimateForView sends validThrough, YYYY-MM-DD only',
  /validThrough: \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(String\(est\.validThrough \|\| ''\)\) \? est\.validThrough : null,/.test(PORTAL));

// ── Lincoln's third look (2026-12-14): one base date for both surfaces ────
T.section('doc-preflight.js: an older estimate gives the proposal its created day');
const issuedSrc = K.sliceFn(PF, 'estimateIssuedYmd', { unique: true });
ok('estimateIssuedYmd is defined once', !!issuedSrc);
function issued(est) {
  const ctx = { est, Date, isNaN, Object };
  vm.runInNewContext((issuedSrc || '') + '\nthis.__v = estimateIssuedYmd(est);', ctx);
  return ctx.__v;
}
const LOCAL = (iso) => { const d = new Date(iso); const p = (n) => (n < 10 ? '0' : '') + n; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
ok('a Firestore Timestamp (toDate) -> its local day', issued({ createdAt: { toDate: () => new Date(CREATED) } }) === LOCAL(CREATED) && LOCAL(CREATED) === '2026-11-20', issued({ createdAt: { toDate: () => new Date(CREATED) } }));
ok('a {seconds} Timestamp, a Date, an ISO string and epoch ms all read the same day',
  issued({ createdAt: { seconds: Date.parse(CREATED) / 1000 } }) === '2026-11-20'
  && issued({ createdAt: new Date(CREATED) }) === '2026-11-20'
  && issued({ createdAt: CREATED }) === '2026-11-20'
  && issued({ createdAt: Date.parse(CREATED) }) === '2026-11-20');
ok('a bare-day createdAt string comes back as written (no UTC-midnight shift)', issued({ createdAt: '2026-11-20' }) === '2026-11-20');
ok('no estimate, no createdAt, or an unreadable one: null', issued(null) === null && issued({}) === null && issued({ createdAt: 'soon' }) === null && issued({ createdAt: {} }) === null);
const br2 = cutBlock(hyd, "if (state.type === 'proposal' && data.validThrough == null && data.estimateIssuedYmd == null) {");
ok('hydrateDerivedFields bridges the created day only when no saved date was bridged', !!br2);
function bridge2(type, est, data) {
  const ctx = { state: { type, estimate: est }, data: data || {}, _est: est, Date, isNaN, Object };
  vm.runInNewContext((issuedSrc || '') + '\n' + (br ? br[0] : '') + '\n' + (br2 ? br2[0] : ''), ctx);
  return ctx.data;
}
const dOld = bridge2('proposal', { createdAt: CREATED });
ok('…an older estimate (no validThrough): estimateIssuedYmd = its created day', dOld.estimateIssuedYmd === '2026-11-20' && dOld.validThrough === undefined, JSON.stringify(dOld));
const dNew = bridge2('proposal', { createdAt: CREATED, validThrough: '2027-02-01' });
ok('…a saved validThrough: that, and no created-day base', dNew.validThrough === '2027-02-01' && dNew.estimateIssuedYmd === undefined);
ok('…other documents are untouched', bridge2('contract', { createdAt: CREATED }).estimateIssuedYmd === undefined);
ok('…no estimate: nothing bridged (the proposal counts from its own date)', bridge2('proposal', null).estimateIssuedYmd === undefined);

T.section('document-generator.js: the estimate\'s created day over the proposal date');
ok('_validThroughLabel: issued day + 30 beats the proposal date', L('', 'December 14, 2026') === 'January 13, 2027' && DG._validThroughLabel('', 'December 14, 2026', '2026-11-20') === 'December 20, 2026');
ok('…a saved date still wins', DG._validThroughLabel('2027-02-01', 'December 14, 2026', '2026-11-20') === 'February 1, 2027');
ok('…a malformed issued day is ignored (proposal date + 30)', DG._validThroughLabel('', 'December 14, 2026', 'Nov 20') === 'January 13, 2027' && DG._validThroughLabel('', 'December 14, 2026', '2026-11-31') === 'January 13, 2027');
const p10 = proposal({}, { date: 'December 14, 2026', estimateIssuedYmd: '2026-11-20' });
ok('renderProposal: an older estimate\'s proposal is valid through created day + 30', p10.indexOf('This proposal is valid through December 20, 2026.') !== -1 && p10.indexOf('January 13, 2027') === -1, p10.slice(p10.indexOf('Limitation of Liability'), p10.indexOf('Limitation of Liability') + 200));
const p11 = proposal({}, { date: 'next week', estimateIssuedYmd: '2026-11-20' });
ok('…even when the proposal date is unreadable', p11.indexOf('This proposal is valid through December 20, 2026.') !== -1);

T.section('Both surfaces print the same date');
function bothSurfaces(est, proposalDate) {
  const data = bridge2('proposal', est);
  const prop = proposal({}, Object.assign({ date: proposalDate }, data));
  const pm = /This proposal is valid through ([A-Z][a-z]+ \d{1,2}, \d{4})\./.exec(prop);
  // What getEstimateForView sends: createdAt as an ISO string, validThrough YYYY-MM-DD.
  const c = est.createdAt && est.createdAt.toDate ? est.createdAt.toDate() : est.createdAt;
  const viewEst = { validThrough: est.validThrough || null, createdAt: c ? new Date(c).toISOString() : null };
  const em = /This estimate is valid through ([A-Z][a-z]+ \d{1,2}, \d{4})\./.exec(evLine(viewEst));
  return { proposal: pm && pm[1], estimate: em && em[1] };
}
const b1 = bothSurfaces({ createdAt: { toDate: () => new Date(CREATED) } }, 'December 14, 2026');
ok('no saved date: estimate date + 30 on both (December 20, 2026), not the proposal date + 30', b1.proposal === 'December 20, 2026' && b1.estimate === 'December 20, 2026', JSON.stringify(b1));
const b2 = bothSurfaces({ createdAt: { toDate: () => new Date(CREATED) }, validThrough: '2027-02-01' }, 'December 14, 2026');
ok('a saved date: the same saved date on both', b2.proposal === 'February 1, 2027' && b2.estimate === 'February 1, 2027', JSON.stringify(b2));
const lateNight = new Date(2026, 10, 20, 23, 30); // 11:30 PM local: read as UTC it would be the next day in the US
const b3 = bothSurfaces({ createdAt: { toDate: () => lateNight } }, 'December 14, 2026');
ok('a late-evening estimate: both count from the same local day', b3.proposal === 'December 20, 2026' && b3.estimate === 'December 20, 2026', JSON.stringify(b3));
const pNone = proposal({}, Object.assign({ date: 'next week' }, bridge2('proposal', {})));
ok('no dates at all: the proposal keeps its stored sentence, the estimate page the neutral one', pNone.indexOf(STOCK) !== -1 && evLine({}).indexOf(NEUTRAL) !== -1);

T.done();
