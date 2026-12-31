/**
 * tests/estimate-claim-version-2026-12-17.test.js — the estimate builder no
 * longer forces a sales tax line or an Overhead & Profit line onto an
 * estimate, and the Itemized copy gets a "claim version" with only the
 * like-kind scope (game plan rows 20-21, Board J-024).
 *
 *   A. Engine (estimate-logic-engine.js resolveEstimate)
 *        - defaults are unchanged: same O&P ladder, same tax, same total
 *        - ohpInPrices: O&P is carried in the line prices, no O&P amount
 *          left to print, and the subtotal / tax / total do not move
 *        - noSalesTax: no tax on this estimate (an explicit choice)
 *   B. Per-SQ and line-item builder paths (estimate-builder-v2.js) honour
 *      noSalesTax; their default totals are unchanged
 *   C. Customer documents: a $0 or folded O&P prints no Overhead / Profit
 *      rows and no "calculated at" sentence; a $0 tax prints no tax row
 *   D. V2 builder: both choices default off, reach the engine, are saved,
 *      reopened and kept in a draft
 *   E. Claim version: like-kind scope only — no packages, no upgrade rows,
 *      no deposit or financing, no signatures — with quantities and a total
 *
 * Expected dollars are worked out by hand in the comments. Every fixture cost
 * is synthetic. Run: node tests/estimate-claim-version-2026-12-17.test.js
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
function section(name) { console.log('\n' + name); }
function safe(fn) { try { return fn(); } catch (e) { return { __threw: String(e && e.stack || e).slice(0, 300) }; } }
const j = (v) => JSON.stringify(v);

function makeSandbox() {
  const byId = {};
  function el(tag) {
    const classes = new Set();
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '',
      style: {}, dataset: {}, disabled: false, firstChild: null, checked: false,
      classList: {
        add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); },
        toggle(c, on) { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); },
      },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; },
      setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      focus() {}, setSelectionRange() {}, remove() {},
    };
  }
  const document = {
    head: el('head'), body: el('body'), createElement: el,
    getElementById(id) { return byId[id] || null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener() {}, removeEventListener() {},
  };
  const store = {};
  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; },
  };
  const win = { localStorage, document };
  win.window = win;
  const sandbox = {
    window: win, document, localStorage, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise,
    CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test' },
  };
  vm.createContext(sandbox);
  return { win, sandbox, byId };
}
function stack(files) {
  const env = makeSandbox();
  files.forEach((rel) => vm.runInContext(read(rel), env.sandbox, { filename: path.basename(rel) }));
  return env;
}

const FULL = stack([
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
  'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/estimate-finalization.js',
  'docs/pro/js/estimate-v2-ui.js',
]);
const W = FULL.win;
const EL = W.EstimateLogic, EB = W.EstimateBuilderV2, FIN = W.EstimateFinalization;
const V2 = W.EstimateV2UI && W.EstimateV2UI._test;
if (!EL || !EB || !FIN || !V2) { console.log('FATAL: the estimate stack did not load'); process.exit(1); }

// Two synthetic lines. Defaults: markup 25%, overhead 10%, profit 10%.
//   L1: 20 SQ × ($100 mat + $80 lab) → mat 2,000 × 1.25 = 2,500 + lab 1,600 = 4,100.00
//   L2: 33 LF × ($3.33 mat + $1.11 lab) → mat 109.89 × 1.25 = 137.3625 + lab 36.63 = 173.9925
//   retail before O&P = 4,273.9925 → 427,399¢ = $4,273.99
//   overhead = round(427,399 × 0.10) = 42,740¢; profit 42,740¢ → subtotal 512,879¢ = $5,128.79
//   cash, 7% tax: round(512,879 × 0.07) = 35,902¢ → 548,781¢ = $5,487.81 → nearest $25 = $5,500
const LINES = () => [
  { code: 'TST SHG', name: 'Synthetic shingles', unit: 'SQ', category: 'Roofing', qtyOverride: 20, materialCost: 100, laborCost: 80 },
  { code: 'TST FLS', name: 'Synthetic flashing', unit: 'LF', category: 'Flashing', qtyOverride: 33, materialCost: 3.33, laborCost: 1.11 },
];
const BASE = { tier: 'better', mode: 'cash', county: '', countyTax: {}, fallbackTaxRate: 0.07 };
const resolve = (extra) => EL.resolveEstimate(LINES(), { rawSqft: 0 }, Object.assign({}, BASE, extra || {}));
const cents = (n) => Math.round(Number(n) * 100);
const lineCents = (e) => e.lines.reduce((s, l) => s + cents(l.retailTotal), 0);

// ════════════════════════════════════════════════════════════════════
section('A. Engine — resolveEstimate');
// ════════════════════════════════════════════════════════════════════
const today = resolve();
{
  ok('control: today\'s ladder — retail $4,273.99, O&P $427.40 + $427.40, subtotal $5,128.79, tax $359.02, total $5,500',
    today.retailBeforeOHP === 4273.99 && today.overhead === 427.4 && today.profit === 427.4 && today.subtotal === 5128.79
      && today.tax === 359.02 && today.total === 5500, j([today.retailBeforeOHP, today.overhead, today.profit, today.subtotal, today.tax, today.total]));
  ok('defaults: no ohpInPrices / noSalesTax flag is stamped on an estimate that did not ask for one',
    today.ohpInPrices !== true && today.noSalesTax !== true);
  const explicitOff = resolve({ ohpInPrices: false, noSalesTax: false });
  ok('both choices explicitly off → the same numbers as today, to the cent',
    explicitOff.subtotal === today.subtotal && explicitOff.tax === today.tax && explicitOff.total === today.total
      && explicitOff.overhead === today.overhead && explicitOff.profit === today.profit && lineCents(explicitOff) === lineCents(today));

  const folded = resolve({ ohpInPrices: true });
  ok('ohpInPrices: subtotal, tax and total do not move ($5,128.79 / $359.02 / $5,500)',
    folded.subtotal === 5128.79 && folded.tax === 359.02 && folded.total === 5500, j([folded.subtotal, folded.tax, folded.total]));
  ok('ohpInPrices: no Overhead or Profit amount is left to print (both $0)', folded.overhead === 0 && folded.profit === 0, j([folded.overhead, folded.profit]));
  ok('ohpInPrices: the line prices now add up to the subtotal exactly (512,879¢)', lineCents(folded) === 512879, lineCents(folded));
  ok('ohpInPrices: each line price is whole cents and its unit price × qty matches it',
    folded.lines.every((l) => Math.abs(l.retailTotal * 100 - Math.round(l.retailTotal * 100)) < 1e-6
      && Math.abs(l.retailPerUnit * l.quantity - l.retailTotal) < 0.01), j(folded.lines.map((l) => [l.retailPerUnit, l.quantity, l.retailTotal])));
  ok('ohpInPrices: the O&P carried in the prices is recorded for the Internal View ($854.80) and the flag is stamped',
    folded.ohpInPrices === true && folded.ohpInPricesAmount === 854.8, j([folded.ohpInPrices, folded.ohpInPricesAmount]));
  ok('ohpInPrices: the cost basis and the margin do not change',
    folded.hardCost === today.hardCost && folded.materialCost === today.materialCost && folded.laborCost === today.laborCost);
  ok('ohpInPrices: the Line Item Total anchor (retailBeforeOHP) is the subtotal', folded.retailBeforeOHP === 5128.79, folded.retailBeforeOHP);

  const zeroOhp = resolve({ ohpInPrices: true, overheadPct: 0, profitPct: 0 });
  ok('ohpInPrices with a shop O&P of 0% changes nothing (nothing to carry)',
    zeroOhp.total === resolve({ overheadPct: 0, profitPct: 0 }).total && zeroOhp.overhead === 0 && lineCents(zeroOhp) === 427399, j([zeroOhp.total, lineCents(zeroOhp)]));

  const noTax = resolve({ noSalesTax: true });
  // 512,879¢ with no tax → $5,128.79 → rounds UP to $5,150 (UPDATED 2026-12-20: was nearest, $5,125).
  ok('noSalesTax: tax $0, rate 0, total $5,150 (subtotal $5,128.79 rounded) and the flag is stamped',
    noTax.tax === 0 && noTax.taxRate === 0 && noTax.subtotal === 5128.79 && noTax.total === 5150 && noTax.noSalesTax === true, j([noTax.tax, noTax.taxRate, noTax.total]));
  ok('noSalesTax on an insurance estimate: still $0 tax (insurance never had one)', resolve({ mode: 'insurance', noSalesTax: true }).tax === 0);
  const both = resolve({ noSalesTax: true, ohpInPrices: true });
  ok('both: lines foot to $5,128.79, no O&P amount, no tax, total $5,150', lineCents(both) === 512879 && both.overhead === 0 && both.tax === 0 && both.total === 5150);
}

// ════════════════════════════════════════════════════════════════════
section('B. Builder paths — estimate-builder-v2.js');
// ════════════════════════════════════════════════════════════════════
{
  const li = (extra) => EB.calculateLineItem(Object.assign({ mode: 'cash', tier: 'better', rawSqft: 0, county: '',
    lineItems: [{ code: 'TST LAB', name: 'Synthetic labor', unit: 'JOB', qty: 1, materialCost: 0, laborCost: 1000 }],
    settingsOverride: Object.assign(EB.getDefaultSettings(), { fallbackTaxRate: 0.07, countyTax: {}, minJobCharge: 0 }) }, extra || {}));
  // $1,000 labor → +$100 +$100 = $1,200 → +7% $84 = $1,284 → $1,300 (rounds UP since 2026-12-20).
  const a = li();
  ok('calculateLineItem control: $1,200 + $84 tax = $1,284 → $1,300', a.subtotal === 1200 && a.tax === 84 && a.total === 1300, j([a.subtotal, a.tax, a.total]));
  const b = li({ noSalesTax: true });
  ok('calculateLineItem noSalesTax: $1,200, tax $0, total $1,200', b.tax === 0 && b.taxRate === 0 && b.total === 1200, j([b.tax, b.total]));

  const sq = (extra) => EB.calculatePerSq(Object.assign({ tier: 'good', mode: 'cash', rawSqft: 2000, pitch: '6/12', wasteFactorOverride: 1.0, county: '' }, extra || {}));
  const c = sq(), d = sq({ noSalesTax: true });
  ok('calculatePerSq control: a cash 20 SQ Good quote carries tax', c.tax > 0 && c.taxRate > 0, j([c.tax, c.taxRate]));
  ok('calculatePerSq noSalesTax: same subtotal, tax $0, total = the subtotal rounded to $25',
    d.subtotal === c.subtotal && d.tax === 0 && d.taxRate === 0 && d.total === Math.round(d.subtotal / 25) * 25, j([c.subtotal, d.subtotal, d.tax, d.total]));
  const tiers = EB.calculateAllTiers({ mode: 'cash', rawSqft: 2000, pitch: '6/12', wasteFactorOverride: 1.0, county: '', noSalesTax: true });
  ok('calculateAllTiers passes noSalesTax to every package', Object.keys(tiers).every((k) => tiers[k].tax === 0), j(Object.keys(tiers).map((k) => tiers[k].tax)));
}

// ════════════════════════════════════════════════════════════════════
section('C. Customer documents — no forced O&P or tax lines');
// ════════════════════════════════════════════════════════════════════
const META = { customer: { name: 'Test Owner', address: '1 Test St' }, estimate: { number: 'EST-T1', date: '2026-12-17' } };
{
  const itemized = (est) => FIN.formatEstimate(est, 'insurance-scope', META).html;
  const t = itemized(today);
  // 2026-12-31 (J-146): the rows are for an insurance scope. A homeowner's copy carries them in the line prices.
  const ins = itemized(Object.assign({}, today, { mode: 'insurance' }));
  ok('control: an insurance scope prints the Overhead (10%) and Profit (10%) rows and the "calculated at" sentence',
    /Overhead \(10%\)/.test(ins) && /Profit \(10%\)/.test(ins) && /Overhead and profit calculated at/.test(ins) && /Line Item Total \(before O&amp;P\)/.test(ins));
  ok('a homeowner\'s Itemized copy of the same estimate prints none of them', !/Overhead|before O&amp;P|industry standard/.test(t) && /Line Item Total/.test(t));
  const f = itemized(resolve({ ohpInPrices: true }));
  ok('ohpInPrices: the Itemized copy prints no Overhead / Profit rows and no "calculated at" sentence',
    !/Overhead \(/.test(f) && !/Profit \(/.test(f) && !/Overhead and profit calculated/.test(f), (f.match(/Overhead[^<]{0,40}/) || [''])[0]);
  ok('ohpInPrices: the Itemized copy says "Line Item Total", not "(before O&P)", and keeps the $5,500 total',
    /Line Item Total/.test(f) && !/before O&amp;P/.test(f) && /\$5,500/.test(f));
  const z = itemized(resolve({ overheadPct: 0, profitPct: 0 }));
  ok('a shop O&P of 0%: no "Overhead (0%) $0.00" or "Profit (0%)" rows', !/Overhead \(0%\)/.test(z) && !/Profit \(0%\)/.test(z));
  const nt = itemized(resolve({ noSalesTax: true }));
  ok('noSalesTax: the Itemized copy prints no Sales Tax row', !/Sales Tax/.test(nt) && /Sales Tax/.test(t));

  // The saved-doc row builder (portal PDF / e-sign / estimate link).
  const R = W.NBDCustomerEstimateRows;
  const savedOf = (est) => ({
    materialMarkupPct: est.materialMarkupPct, overhead: est.overhead, profit: est.profit,
    overheadPct: est.overheadPct, profitPct: est.profitPct, subtotal: est.subtotal, tax: est.tax, taxRate: est.taxRate,
    grandTotal: est.total, priceMode: 'line-item',
    rows: est.lines.map((l) => ({ code: l.code, desc: l.name, qty: l.quantity, materialTotal: l.materialTotal, laborTotal: l.laborTotal, retailTotal: l.retailTotal, total: l.retailTotal })),
  });
  const rowsToday = R.buildDisplayRows(savedOf(today));
  // #3480 (Joe 2026-12-14, "O&P is internal"): the saved-doc rows spread O&P into the lines and print no O&P row,
  // with or without ohpInPrices. This control read "carry an O&P row" before #3480 merged.
  ok('control: saved rows print no O&P row (O&P spread into the lines)', !rowsToday.some((r) => r.code === 'O&P'), j(rowsToday.map((r) => [r.code, r.total])));
  const rowsFolded = R.buildDisplayRows(savedOf(resolve({ ohpInPrices: true })));
  ok('ohpInPrices: saved rows carry no O&P row, a tax row, no Rounding gap beyond the $25 rounding, and foot to $5,500',
    !rowsFolded.some((r) => r.code === 'O&P') && rowsFolded.some((r) => r.code === 'TAX')
      && rowsFolded.reduce((s, r) => s + cents(r.total), 0) === 550000, j(rowsFolded.map((r) => [r.code, r.total])));
  const rowsNoTax = R.buildDisplayRows(savedOf(resolve({ noSalesTax: true })));
  ok('noSalesTax: saved rows carry no tax row', !rowsNoTax.some((r) => r.code === 'TAX'));
}

// ════════════════════════════════════════════════════════════════════
section('D. V2 builder — the two choices');
// ════════════════════════════════════════════════════════════════════
{
  const st = V2.getState();
  ok('state: ohpInPrices and noSalesTax both default off (today\'s behaviour)', st.ohpInPrices === false && st.noSalesTax === false, j([st.ohpInPrices, st.noSalesTax]));
  const setup = (edit) => {
    const s = V2.getState();
    s._reopenedClean = false; s._reopenedDoc = null;
    s.mode = 'line-item'; s.jobMode = 'cash'; s.tier = 'better'; s.county = '';
    s.measurements = Object.assign({}, s.measurements, { rawSqft: 0 });
    s.scope = [{ code: 'LAB MOB', savedCost: { materialCost: 0, laborCost: 1000 }, overrides: { qty: 1 } }];
    s.passThru = []; s.upgrades = []; s.minJobCharge = 0; s.ohpInPrices = false; s.noSalesTax = false;
    s.floorMarkupPct = null; s.floorProfitPct = null; s.floorPerSq = null;
    if (edit) edit(s);
    return safe(() => V2.effectiveEstimate());
  };
  const base = setup();
  ok('control: a $1,000 labor line prices with an O&P amount', !!base && !base.__threw && (base.overhead + base.profit) > 0, j(base && (base.__threw || [base.overhead, base.profit, base.total])));
  const folded = setup((s) => { s.ohpInPrices = true; });
  ok('state.ohpInPrices reaches the engine: same total, no O&P amount, flag on the estimate',
    !!folded && folded.total === base.total && folded.overhead === 0 && folded.profit === 0 && folded.ohpInPrices === true, j(folded && (folded.__threw || [folded.total, base.total, folded.overhead])));
  const untaxed = setup((s) => { s.noSalesTax = true; });
  ok('state.noSalesTax reaches the engine: tax $0', !!untaxed && untaxed.tax === 0 && untaxed.taxRate === 0, j(untaxed && (untaxed.__threw || [untaxed.tax])));

  const payload = safe(() => V2.buildSavePayload(folded, Object.assign({}, V2.getState(), { ohpInPrices: true, noSalesTax: true })));
  ok('save payload carries ohpInPrices and noSalesTax', payload && payload.ohpInPrices === true && payload.noSalesTax === true, j(payload && (payload.__threw || [payload.ohpInPrices, payload.noSalesTax])));
  const payloadOff = safe(() => V2.buildSavePayload(base, Object.assign({}, V2.getState(), { ohpInPrices: false, noSalesTax: false })));
  ok('save payload writes false (not missing) when both are off', payloadOff && payloadOff.ohpInPrices === false && payloadOff.noSalesTax === false);

  // Reopen: the doc's choices come back; an old doc (no fields) reopens with both off.
  W._estimates = [
    Object.assign({ id: 'E-ohp', builder: 'v2', rows: [], ohpInPrices: true, noSalesTax: true }, {}),
    { id: 'E-old', builder: 'v2', rows: [] },
  ];
  safe(() => V2.rehydrateFromSaved('E-ohp'));
  ok('reopen: a doc saved with both choices reopens with both on', V2.getState().ohpInPrices === true && V2.getState().noSalesTax === true, j([V2.getState().ohpInPrices, V2.getState().noSalesTax]));
  safe(() => V2.rehydrateFromSaved('E-old'));
  ok('reopen: an older doc without the fields reopens with both off', V2.getState().ohpInPrices === false && V2.getState().noSalesTax === false);
  V2.getState().ohpInPrices = true; V2.getState().noSalesTax = true;
  const draft = safe(() => V2.collectDraft());
  ok('a draft keeps both choices', draft && draft.ohpInPrices === true && draft.noSalesTax === true, j(draft && [draft.ohpInPrices, draft.noSalesTax]));
  V2.getState().ohpInPrices = false; V2.getState().noSalesTax = false;

  const src = read('docs/pro/js/estimate-v2-ui.js');
  ok('builder UI: a checkbox for each choice, wired through data-state (no inline handlers)',
    /id="v2ohpInPrices"[^>]*data-state="ohpInPrices"/.test(src) && /id="v2noSalesTax"[^>]*data-state="noSalesTax"/.test(src) && !/v2ohpInPrices"[^>]*\son[a-z]+=/.test(src));
}

// ════════════════════════════════════════════════════════════════════
section('E. Claim version — like-kind scope only');
// ════════════════════════════════════════════════════════════════════
{
  const ins = resolve({ mode: 'insurance' });
  // Insurance: no tax → $5,128.79 → rounds UP to $5,150 (2026-12-20).
  const cmeta = Object.assign({}, META, { claim: { carrier: 'Test Mutual', number: 'CLM-1' } });
  const r = safe(() => FIN.formatEstimate(ins, 'claim-version', cmeta));
  const h = (r && r.html) || '';
  ok('formatEstimate(\'claim-version\') renders a document titled "Claim Version"', !!h && r.format === 'claim-version' && /Claim Version/.test(r.title) && /Claim Version/.test(h), j(r && (r.__threw || r.title)));
  ok('claim version: every like-kind line with its quantity', /Synthetic shingles/.test(h) && /Synthetic flashing/.test(h) && /20\.00 SQ|20 SQ/.test(h) && /33(\.00)? LF/.test(h));
  ok('claim version: an obvious total ($5,150) in the header and the summary', (h.match(/\$5,150/g) || []).length >= 2);
  ok('claim version: no packages / tiers, no upgrade or upsell copy', !/tier-card|Good \/ Better|Better\/Best|three tiers|Our recommendation|upgrade/i.test(h.replace(/<style[\s\S]*?<\/style>/g, '')));
  ok('claim version: no deposit, payment-plan or financing copy', !/deposit|financing|finance|per month|\/mo\b|down payment|balance due/i.test(h));
  ok('claim version: no "matching", "inspection" or "assessment" wording', !/matching|inspection|assessment/i.test(h));
  ok('claim version: no signature block (documentation, not an agreement)', !/<h2>Signatures<\/h2>/.test(h));
  ok('claim version: the claim details still head it', /Test Mutual/.test(h) && /CLM-1/.test(h));
  const firstStyle = (html) => (html.match(/<style>[\s\S]*?<\/style>/) || [''])[0];
  const itemizedHtml = FIN.formatEstimate(ins, 'insurance-scope', cmeta).html;
  ok('claim version: the same house style as the Itemized copy (identical base stylesheet, brand orange #BD5728)',
    !!firstStyle(h) && firstStyle(h) === firstStyle(itemizedHtml) && /#BD5728/i.test(firstStyle(h)));
  ok('the Itemized copy itself is unchanged by the claim version: still titled and signed as before',
    /<h2>Signatures<\/h2>/.test(itemizedHtml) && !/Claim Version/.test(itemizedHtml) && !/Like-kind/.test(itemizedHtml));

  const withUpgrade = Object.assign({}, ins, { lines: ins.lines.concat([{ code: 'UPG X', name: 'Designer shingle upgrade', quantity: 1, unit: 'EA', upgrade: true, retailTotal: 900, retailPerUnit: 900 }]) });
  const bad = safe(() => FIN.formatEstimate(withUpgrade, 'claim-version', cmeta));
  ok('claim version refuses an estimate that still carries upgrade rows (the builder prices it without them)', !!(bad && bad.__threw && /upgrade/i.test(bad.__threw)), j(bad && (bad.__threw || 'rendered')));
  const perSq = safe(() => FIN.formatEstimate(Object.assign({}, ins, { priceMode: 'per-sq' }), 'claim-version', cmeta));
  ok('claim version refuses a per-SQ package price (it is a package, not the like-kind scope)', !!(perSq && perSq.__threw && /package|per-square|per-sq/i.test(perSq.__threw)));

  // The builder prices the claim version without upgrades and without the per-SQ package overlay.
  const s = V2.getState();
  s._reopenedClean = false; s._reopenedDoc = null;
  s.mode = 'per-sq'; s.jobMode = 'cash'; s.tier = 'best'; s.county = '';
  s.measurements = Object.assign({}, s.measurements, { rawSqft: 2000, pitch: 6, cutUpRoof: false });
  s.scope = [{ code: 'LAB MOB', savedCost: { materialCost: 0, laborCost: 1000 }, overrides: { qty: 1 } }];
  s.passThru = []; s.minJobCharge = 0; s.ohpInPrices = false; s.noSalesTax = false;
  s.upgrades = [{ code: 'UPG X', desc: 'Designer shingle upgrade', quantity: 1, unitPrice: 900, total: 900, upgrade: true }];
  const live = safe(() => V2.effectiveEstimate());
  const claim = safe(() => V2.claimVersionEstimate());
  ok('control: the live per-SQ estimate is a package price', !!live && live.priceMode === 'per-sq', j(live && (live.__threw || live.priceMode)));
  ok('claimVersionEstimate: line-item priced, no upgrade rows, no package prices',
    !!claim && !claim.__threw && claim.priceMode === 'line-item' && !(claim.lines || []).some((l) => l.upgrade === true) && !claim.perSqTiers, j(claim && (claim.__threw || [claim.priceMode, (claim.lines || []).length])));
  ok('claimVersionEstimate leaves the builder as it was (mode, tier, upgrades)',
    s.mode === 'per-sq' && s.tier === 'best' && s.upgrades.length === 1 && V2.effectiveEstimate().priceMode === 'per-sq');
  const ch = safe(() => FIN.formatEstimate(claim, 'claim-version', META));
  ok('the builder\'s claim estimate renders as a claim version', !!(ch && ch.html && /Claim Version/.test(ch.html)), j(ch && ch.__threw));

  const ui = read('docs/pro/js/estimate-v2-ui.js');
  ok('builder: a "Claim version" export button (data-action, no inline handler)', /data-action="finalize" data-arg="claim-version"/.test(ui));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
