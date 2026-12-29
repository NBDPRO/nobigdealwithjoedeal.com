/**
 * tests/discount-impact-2026-12-17.test.js
 *
 * What a discount costs in gross profit (game plan row 4, 2026-12-17): the
 * internal line under the V2 builder's total.
 *   - js/margin-floor.js discountBands / discountBandOf / discountCost /
 *     discountText / discountView: the gross-profit cost of a discount is the
 *     discount before tax; the margin before and after with the v7 bands
 *     (50%+ on target, 40 to 50 under target, 30 to 40 red, under 30 danger),
 *     a company's own floor / target / danger line winning; "unknown" when a
 *     line has no cost, never a guess; whole-cent math
 *   - js/estimate-v2-ui.js: the what-if box (never reprices, never saved), the
 *     member discount line, the costed-upgrade hint, nothing on insurance
 *   - the customer render path carries none of it: the save payload, the
 *     customer document payloads, the draft, and every customer-facing module
 *
 * Every figure here is made up. Pure-Node. Run:
 *   node tests/discount-impact-2026-12-17.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(JS, f), 'utf8');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

function load(profile) {
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  if (profile) win._companyProfile = profile;
  const els = {};
  const sandbox = {
    window: win, console: { log() {}, warn() {}, error() {} },
    document: {
      createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {},
      getElementById: (id) => els[id] || null, querySelector: () => null, activeElement: null,
    },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('margin-floor.js'), sandbox, { filename: 'margin-floor.js' });
  vm.runInContext(read('estimate-v2-ui.js'), sandbox, { filename: 'estimate-v2-ui.js' });
  return { MF: win.NBDMarginFloor, T: win.EstimateV2UI._test, win, els, sandbox };
}

// $10,000 before tax, $700 tax, $5,300 hard cost: 47.0% margin before tax.
const EST = { mode: 'cash', total: 10700, tax: 700, subtotal: 10000, hardCost: 5300, materialCost: 3300, laborCost: 2000, internal: { hardCost: 5300, marginPct: 47 } };

console.log('\nThe bands');
{
  const { MF } = load(null);
  const d = MF.discountBands(null);
  ok('with nothing set the bands are 50 / 40 / 30', d.targetPct === 50 && d.floorPct === 40 && d.dangerPct === 30, d);
  ok('50.0% is on target', MF.discountBandOf(50, d) === 'target');
  ok('49.9% is under target', MF.discountBandOf(49.9, d) === 'under_target');
  ok('40.0% is under target', MF.discountBandOf(40, d) === 'under_target');
  ok('39.9% is red', MF.discountBandOf(39.9, d) === 'red');
  ok('30.0% is red', MF.discountBandOf(30, d) === 'red');
  ok('29.9% is danger', MF.discountBandOf(29.9, d) === 'danger');
  ok('no number has no band', MF.discountBandOf(null, d) === null && MF.discountBandOf(NaN, d) === null);
  const own = MF.discountBands({ floorPct: 35, targetPct: 45, dangerPct: 25 });
  ok('a company\'s own floor, target and danger line win', own.floorPct === 35 && own.targetPct === 45 && own.dangerPct === 25, own);
  ok('a company floor alone keeps the default target and danger line', (() => { const b = MF.discountBands({ floorPct: 42 }); return b.targetPct === 50 && b.dangerPct === 30; })());
  ok('a danger line at or over the floor means no danger band', MF.discountBands({ floorPct: 25 }).dangerPct === null);
  ok('a target under the floor is lifted to the floor', MF.discountBands({ floorPct: 45, targetPct: 40 }).targetPct === 45);
}

console.log('\nWhat a discount costs');
{
  const { MF } = load(null);
  const r = MF.discountCost({ discountCents: 50000, preTaxCents: 1000000, costCents: 530000, costKnown: true });
  ok('the gross-profit cost is the discount, in whole cents', r.grossProfitCents === 50000 && r.discountCents === 50000);
  ok('margin before is 47.0%', r.beforePct.toFixed(1) === '47.0', r.beforePct);
  ok('margin after is 44.2% ($9,500 price, $5,300 cost)', r.afterPct.toFixed(1) === '44.2', r.afterPct);
  ok('both are under target', r.beforeBand === 'under_target' && r.afterBand === 'under_target');
  ok('the sentence reads as briefed', MF.discountText(r, 'discount') === 'This $500 discount costs $500 of gross profit — margin drops from 47.0% (under target) to 44.2% (under target).', MF.discountText(r, 'discount'));
  const deep = MF.discountCost({ discountCents: 300000, preTaxCents: 1000000, costCents: 530000, costKnown: true });
  ok('a $3,000 discount takes the job to danger (24.3%)', deep.afterBand === 'danger' && deep.afterPct.toFixed(1) === '24.3', deep);
  const applied = MF.discountCost({ discountCents: 50000, preTaxCents: 950000, costCents: 530000, costKnown: true, applied: true });
  ok('an applied discount is measured from the price before it came off', applied.beforePct.toFixed(1) === '47.0' && applied.afterPct.toFixed(1) === '44.2', applied);
  const unk = MF.discountCost({ discountCents: 50000, preTaxCents: 1000000, costCents: 530000, costKnown: false });
  ok('a job with an uncosted line: gross-profit cost is the discount, margin unknown', unk.grossProfitCents === 50000 && unk.known === false && unk.beforePct === null && unk.afterPct === null);
  ok('the unknown sentence guesses no margin', MF.discountText(unk, 'discount') === 'This $500 discount costs $500 of gross profit. Margin unknown: a line has no cost.' && !/%/.test(MF.discountText(unk, 'discount')));
  ok('no cost at all is unknown too', MF.discountCost({ discountCents: 50000, preTaxCents: 1000000, costCents: 0, costKnown: true }).known === false);
  const all = MF.discountCost({ discountCents: 1000000, preTaxCents: 1000000, costCents: 530000, costKnown: true });
  ok('a discount of the whole price has no margin after, and says so', all.afterPct === null && all.wipesPrice === true && /takes the whole price/.test(MF.discountText(all, 'discount')));
  ok('no discount, zero, negative or fractional cents: nothing', MF.discountCost({ discountCents: 0, preTaxCents: 1000000 }) === null
    && MF.discountCost({ discountCents: -100, preTaxCents: 1000000 }) === null && MF.discountCost({ discountCents: 1.5, preTaxCents: 1000000 }) === null);
  ok('cents print: $1,250.50', /This \$1,250\.50 discount costs \$1,250\.50/.test(MF.discountText(MF.discountCost({ discountCents: 125050, preTaxCents: 1000000, costCents: 530000, costKnown: true }))));
  ok('the hint is Joe\'s rule: change the package, not the price', /^Change the package, not the price\b/.test(MF.DISCOUNT_HINT) && /costed upgrade/.test(MF.DISCOUNT_HINT));
}

console.log('\nOn an estimate (the margin line\'s own price and cost)');
{
  const { MF } = load({ pricing: { marginFloor: { floorPct: 45, targetPct: 55 } } });
  const r = MF.discountView(EST, 50000);
  ok('price is total minus tax, cost the estimate\'s hard cost', r.known && r.beforePct.toFixed(1) === '47.0' && r.priceAfterCents === 950000, r);
  ok('the company\'s floor and target decide the band (44.2% is red under a 45% floor)', r.afterBand === 'red' && r.beforeBand === 'under_target', r);
  ok('an estimate with an uncosted line is unknown', MF.discountView(Object.assign({}, EST, { costUnsetCount: 2 }), 50000).known === false);
  ok('settings passed in are used over the profile', MF.discountView(EST, 50000, { settings: null }).afterBand === 'under_target');
}

console.log('\nThe V2 builder line');
{
  const { T } = load(null);
  const st = T.getState();
  st.jobMode = 'retail';
  ok('nothing to show with no discount', T.discountImpactHtml(EST) === '');
  st.discountWhatIfCents = 50000;
  const h = T.discountImpactHtml(EST);
  ok('a what-if shows the cost and the margin drop', h.indexOf('This $500 discount costs $500 of gross profit — margin drops from 47.0% (under target) to 44.2% (under target).') !== -1, h);
  ok('it carries the costed-upgrade hint', h.indexOf('Change the package, not the price') !== -1);
  ok('it carries no inline style or handler', !/style=|\son[a-z]+=/i.test(h));
  ok('the what-if does not touch the estimate total', EST.total === 10700 && EST.subtotal === 10000);
  const md = Object.assign({}, EST, { total: 9630, tax: 630, subtotal: 9000, memberDiscount: { pct: 10, cents: 107000, preTaxCents: 100000, taxCents: 7000 } });
  st.discountWhatIfCents = null;
  const m = T.discountImpactHtml(md);
  ok('an applied member discount shows what it cost, from the price before it', m.indexOf('This $1,000 member discount costs $1,000 of gross profit — margin drops from 47.0% (under target) to 41.1% (under target).') !== -1, m);
  st.discountWhatIfCents = 50000;
  ok('both show together', (T.discountImpactHtml(md).match(/v2-disc-line/g) || []).length === 2);
  ok('an uncosted job says margin unknown', /Margin unknown: a line has no cost\./.test(T.discountImpactHtml(Object.assign({}, EST, { costUnsetCount: 1 }))));
  st.jobMode = 'insurance';
  ok('nothing on an insurance scope', T.discountImpactHtml(md) === '');
  st.jobMode = 'retail';
  ok('the box reads dollars into whole cents', T.discountInputCents('500') === 50000 && T.discountInputCents('12.345') === 1235);
  ok('blank, zero, negative or junk is no what-if', [ '', '0', '-5', 'abc', null ].every((v) => T.discountInputCents(v) === null));
  st.discountWhatIfCents = null;
}

console.log('\nThe customer render path carries none of it');
{
  const { T } = load(null);
  const st = T.getState();
  st.jobMode = 'retail';
  st.discountWhatIfCents = 50000;
  const est = Object.assign({}, EST, { method: 'line-item', tier: 'better', lines: [], priceMode: 'line-item', taxRate: 0.07, context: {} });
  const BANNED = /gross profit|costed upgrade|discountWhatIf|margin drops|Margin unknown/i;
  const meta = { customer: { name: 'Test Homeowner', address: '1 Test St' }, estimate: { date: '2026-12-17', number: 'EST-T1' } };
  ['retail-quote', 'single-quote'].forEach((f) => {
    let p = null, err = null;
    try { p = T.buildEstimatePayload(f, est, meta); } catch (e) { err = e; }
    ok(f + ' payload builds and carries none of the discount line', !err && p && !BANNED.test(JSON.stringify(p)), err ? String(err) : undefined);
  });
  let saved = null, err = null;
  try { saved = T.buildSavePayload(est, Object.assign({}, st)); } catch (e) { err = e; }
  ok('the saved estimate (what docs, portal and share views read) carries none of it', !err && saved && !BANNED.test(JSON.stringify(saved)) && !('discountWhatIfCents' in saved), err ? String(err) : undefined);
  let draft = null;
  try { draft = T.collectDraft(); } catch (e) { draft = null; }
  ok('the autosaved draft does not keep the what-if', draft === null || !('discountWhatIfCents' in draft));

  // No customer-facing module reads the helper or prints its words: one scan
  // over every file under docs/ (portal, share, public site, documents) and
  // functions/ (server PDFs), outside the helper and the builder screen.
  const WORDS = /discountView|discountText|discountCost|DISCOUNT_HINT|discountWhatIf|of gross profit|costed upgrade/;
  const ALLOWED = new Set(['docs/pro/js/margin-floor.js', 'docs/pro/js/estimate-v2-ui.js']);
  const leaks = (rel) => WORDS.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  const files = [];
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
      if (d.name === 'node_modules' || d.name.startsWith('.')) return;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) return walk(p);
      if (/\.(js|mjs|html|hbs)$/.test(d.name)) files.push(path.relative(ROOT, p).split(path.sep).join('/'));
    });
  })(path.join(ROOT, 'docs'));
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
      if (d.name === 'node_modules' || d.name.startsWith('.')) return;
      const p = path.join(dir, d.name);
      if (d.isDirectory()) return walk(p);
      if (/\.(js|hbs|html)$/.test(d.name)) files.push(path.relative(ROOT, p).split(path.sep).join('/'));
    });
  })(path.join(ROOT, 'functions'));
  const CUSTOMER = [
    'docs/pro/js/document-generator.js', 'docs/pro/js/document-generator-templates.js', 'docs/pro/js/document-generator-library.js',
    'docs/pro/js/estimate-finalization.js', 'docs/pro/js/customer-presentation-theme.js', 'functions/render-pdf.js',
  ];
  ok('the scan covers the document modules and the server PDF', CUSTOMER.every((f) => files.indexOf(f) !== -1), CUSTOMER.filter((f) => files.indexOf(f) === -1));
  const hits = files.filter((f) => !ALLOWED.has(f) && leaks(f));
  ok('only margin-floor.js and the builder screen carry it', hits.length === 0, hits);
  ok('the builder screen does (the scan can see it)', leaks('docs/pro/js/estimate-v2-ui.js') && leaks('docs/pro/js/margin-floor.js'));
}

console.log('\nThe builder markup');
{
  const { parseTags } = require('./lib/src-kit.js');
  const src = read('estimate-v2-ui.js');
  const i = src.indexOf('id="v2discountField"');
  const r = src.indexOf('id="v2rollup"');
  ok('the box sits right under the total card', i > r && i - r < 200);
  const tags = parseTags('<div ' + src.slice(i, src.indexOf('</div>\n          </div>', i)) + '</div></div>');
  const field = tags.$('#v2discountField');
  const input = tags.$('#v2discountWhatIf');
  ok('the box is labelled internal and never on the quote', field && field.$('label') && field.$('label').text.indexOf('internal, never on the quote') !== -1, field && field.$('label') && field.$('label').text);
  ok('the input feeds the what-if and nothing else', input && input.attr('data-state') === 'discountWhatIf' && input.attr('type') === 'number');
  ok('the box has no inline handler or script', tags.$$('*').every((el) => Object.keys(el.attrs).every((k) => !/^on/i.test(k))) && tags.$$('script').length === 0);
  ok('the impact line is live for screen readers', tags.$('#v2discountImpact') && tags.$('#v2discountImpact').attr('aria-live') === 'polite');
  ok('the what-if input never saves the draft or reprices', (() => {
    const j = src.indexOf("if (key === 'discountWhatIf')");
    const body = src.slice(j, src.indexOf('return;', j));
    return j !== -1 && !/saveDraft|render\(\)|_reopenedClean/.test(body);
  })());
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
