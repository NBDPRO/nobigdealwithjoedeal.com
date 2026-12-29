/**
 * The grand total rounds UP to the next $25 (Joe, 2026-12-20).
 *
 * Nearest-$25 rounding quoted "Total $775 (subtotal $780)" on a downspout
 * template: a total below its own subtotal. Every engine now rounds up, in
 * cents, and the job minimum still applies after the rounding:
 *   estimate-builder-v2.js  calculatePerSq + calculateLineItem
 *   estimate-logic-engine.js resolveEstimate (job templates price through it)
 *   estimates.js            the deprecated classic total
 *   upgrade-pricing.js      totalsWithUpgrades' unfloored base
 *   doc-preflight.js        the quote rule it re-checks saved numbers with
 *
 * Every fixture figure is invented. Expected dollars are worked out by hand.
 *
 * Run: node tests/round-up-25-2026-12-20.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + detail : '')); }
}
const j = (v) => JSON.stringify(v);

function makeEnv(files) {
  const store = {};
  const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { return c; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, remove() {} });
  const document = { head: el(), body: el(), createElement: el, getElementById() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; }, addEventListener() {} };
  const localStorage = { getItem(k) { return k in store ? store[k] : null; }, setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const win = { localStorage, document };
  win.window = win;
  const sandbox = { window: win, document, localStorage, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test' } };
  vm.createContext(sandbox);
  files.forEach((f) => vm.runInContext(read(f), sandbox, { filename: path.basename(f) }));
  return win;
}

const W = makeEnv([
  'docs/pro/js/estimate-config.js',
  'docs/pro/js/ky-insurance-law.js',
  'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js',
  'docs/pro/js/roofivent-catalog.js',
  'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js',
  'docs/pro/js/estimate-catalog-xactimate.js',
  'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js',
  'docs/pro/js/job-templates.js',
  'docs/pro/js/upgrade-pricing.js',
]);
const EB = W.EstimateBuilderV2, EL = W.EstimateLogic, JT = W.JobTemplates, U = W.NBDUpgrades;
if (!EB || !EL || !JT || !U) { console.log('FATAL: pricing stack did not load'); process.exit(1); }

console.log('\nA. The logic engine (job templates price through it)');
{
  // One synthetic labor line, O&P off, so the subtotal is the labor itself.
  const res = (labor, extra) => EL.resolveEstimate(
    [{ code: 'TST LAB', name: 'Synthetic labor', unit: 'JOB', materialCost: 0, laborCost: labor }],
    { rawSqft: 0 }, Object.assign({ mode: 'insurance', overheadPct: 0, profitPct: 0, minJobCharge: 1 }, extra || {}));
  let e = res(780.12);
  ok('$780.12 → $800 (was $775, below its own subtotal)', e.subtotal === 780.12 && e.total === 800, j([e.subtotal, e.total]));
  e = res(800);
  ok('$800.00 exactly stays $800', e.total === 800, j(e.total));
  e = res(800.01);
  ok('$800.01 → $825', e.total === 825, j(e.total));
  e = res(587.49, { minJobCharge: 600 });
  ok('the job minimum still applies after rounding: $587.49 → $600 meets a $600 floor', e.total === 600 && e.minJobApplied === false, j([e.total, e.minJobApplied]));
  e = res(300, { minJobCharge: 450 });
  ok('…and lifts a small job: $300 → $300 → floored to $450', e.total === 450 && e.minJobApplied === true, j([e.total, e.minJobApplied]));
  e = res(780.12, { roundTo: 50 });
  ok('a shop step of $50 rounds up too: $780.12 → $800', e.total === 800, j(e.total));
  e = res(801, { roundTo: 50 });
  ok('$801 at a $50 step → $850', e.total === 850, j(e.total));
  // Cash with tax: total never below subtotal + tax.
  e = EL.resolveEstimate([{ code: 'TST LAB', name: 'Synthetic labor', unit: 'JOB', materialCost: 0, laborCost: 780.12 }],
    { rawSqft: 0 }, { mode: 'cash', county: 'hamilton-oh', overheadPct: 0, profitPct: 0, minJobCharge: 1 });
  ok('tax on: total ≥ subtotal + tax, and under one $25 step above it', e.tax > 0 && e.total >= e.subtotal + e.tax && e.total - (e.subtotal + e.tax) < 25 && e.total % 25 === 0, j([e.subtotal, e.tax, e.total]));
}

console.log('\nB. The V2 builder');
{
  const li = (labor) => EB.calculateLineItem({ mode: 'insurance', rawSqft: 0,
    settingsOverride: Object.assign(EB.getDefaultSettings(), { minJobCharge: 1, minRepairCharge: 0, overheadPct: 0, profitPct: 0 }),
    lineItems: [{ code: 'TST LAB', name: 'Synthetic labor', unit: 'JOB', qty: 1, materialCost: 0, laborCost: labor }] });
  let r = li(780.12);
  ok('calculateLineItem: $780.12 → $800', r.subtotal === 780.12 && r.total === 800, j([r.subtotal, r.total]));
  r = li(800);
  ok('calculateLineItem: $800 stays $800', r.total === 800, j(r.total));
  // Per-SQ: 3 SQ Better insurance, add-ons $850 → $1,980 + $850 = $2,830 → $2,850.
  const all = EB.calculateAllTiers({ mode: 'insurance', rawSqft: 300, pitch: '6/12', wasteFactorOverride: 1.0 });
  ok('calculatePerSq: $2,830 → $2,850 (not $2,825)', all.better.subtotal === 2830 && all.better.total === 2850, j([all.better.subtotal, all.better.total]));
  ok('every tier: total ≥ subtotal + tax', Object.keys(all).every((t) => all[t].total >= all[t].subtotal + all[t].tax), j(Object.keys(all).map((t) => [all[t].subtotal, all[t].total])));
}

console.log('\nC. Every shipped job template, tax off and on');
{
  const tpls = (W.NBD_JOB_TEMPLATES || []).filter((t) => t && t.id);
  ok('the shipped templates loaded', tpls.length > 50, j(tpls.length));
  const bad = [];
  let priced = 0;
  tpls.forEach((t) => [false, true].forEach((taxOn) => {
    let r;
    try { r = JT.resolveSelection([{ templateId: t.id }], { jobMode: 'cash', county: 'hamilton-oh', taxOn }); } catch (e) { return; }
    const tt = r && r.totals;
    if (!tt || !(tt.total > 0)) return;
    priced++;
    const floor = Math.round(((tt.subtotal || 0) + (tt.tax || 0)) * 100);
    const tot = Math.round(tt.total * 100);
    const stepOk = tt.minJobApplied === true || tot % 2500 === 0;
    if (tot < floor || !stepOk || (!tt.minJobApplied && tot - floor >= 2500)) bad.push([t.id, taxOn, tt.subtotal, tt.tax, tt.total]);
  }));
  ok('every template total is ≥ subtotal + tax and less than one $25 step above it (' + priced + ' priced)', priced > 50 && bad.length === 0, j(bad.slice(0, 5)));
  const d = JT.resolveSelection([{ templateId: 'jt_gr_downspout_replace_2ea' }], { jobMode: 'cash', taxOn: false });
  ok('the downspout template from the screenshot: total ≥ subtotal', d && d.totals && d.totals.total >= d.totals.subtotal, j(d && d.totals && [d.totals.subtotal, d.totals.total]));
}

console.log('\nD. Upgrades add exactly on top of the rounded total');
{
  const priced = { errors: [], upgradeCents: 16500, taxCents: 0 };
  let t = U.totalsWithUpgrades({ subtotal: 780.12, tax: 0, grandTotal: 800, roundTo: 25 }, priced);
  ok('$800 base + $165 upgrade = $965, no second rounding', t.grandTotal === 965 && t.subtotal === 945.12, j([t.subtotal, t.grandTotal]));
  // A floored base is unwound to the engine's own (rounded-up) total, then the floor is re-applied.
  t = U.totalsWithUpgrades({ subtotal: 300.10, tax: 0, grandTotal: 450, minJobApplied: true, minJobCharge: 450, roundTo: 25 }, priced);
  ok('floored base: $300.10 → $325 (up) + $165 = $490, above the $450 floor', t.grandTotal === 490 && t.minJobApplied === false, j([t.grandTotal, t.minJobApplied]));
  t = U.totalsWithUpgrades({ subtotal: 200, tax: 0, grandTotal: 450, minJobApplied: true, minJobCharge: 450, roundTo: 25 }, { errors: [], upgradeCents: 5000, taxCents: 0 });
  ok('floored base still under the floor with the upgrade: $200 + $50 → $450 floor', t.grandTotal === 450 && t.minJobApplied === true, j([t.grandTotal, t.minJobApplied]));
}

console.log('\nE. The rule in the source');
{
  const src = {
    builder: read('docs/pro/js/estimate-builder-v2.js'),
    engine: read('docs/pro/js/estimate-logic-engine.js'),
    classic: read('docs/pro/js/estimates.js'),
    upg: read('docs/pro/js/upgrade-pricing.js'),
    pre: read('docs/pro/js/doc-preflight.js'),
  };
  ok('builder rounds the grand total with Math.ceil', /function _roundUpToCents[\s\S]{0,120}Math\.ceil\(cents \/ s\) \* s/.test(src.builder) && !/_roundToNearestCents/.test(src.builder));
  ok('engine rounds up in cents', /Math\.ceil\(\(subtotalCents \+ taxCents\) \/ roundToCents\) \* roundToCents/.test(src.engine) && !/Math\.round\(total \/ roundTo\) \* roundTo/.test(src.engine));
  ok('classic total rounds up', /_roundNearest25 = \(cents\) => _roundUpTo\(cents, ROUND_TO_CENTS\)/.test(src.classic));
  ok('upgrades unwind with the same round-up', /Math\.ceil\(\(Math\.round\(sub \* 100\) \+ Math\.round\(tax \* 100\)\) \/ stepCents\) \* stepCents/.test(src.upg));
  ok('preflight re-checks with the same round-up', /var totalCents = Math\.ceil\(\(subtotalCents \+ taxCents\) \/ step\) \* step;/.test(src.pre));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
