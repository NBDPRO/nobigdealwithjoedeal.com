/**
 * tests/margin-check-quote-2026-12-16.test.js
 *
 * The margin check on the quote screen (2026-12-16, Board J-024), built on
 * docs/pro/js/margin-floor.js:
 *   - the cost is every real cost the estimate carries, split by kind:
 *     materials, crew / sub labor, dumpster, permit, delivery, flashings,
 *     chimney flashing, ice and water courses, steep / story / layer charges
 *     and fees passed through. A kind the price charges with no cost row
 *     behind it says "not costed", never $0
 *   - default bands are Master Pricing v7 (50%+ target, 40 to 50 under target,
 *     30 to 40 red, under 30 danger), still editable; the check stays off
 *     until a company sets a floor (the on-switch is unchanged)
 *   - the owner sees the cost build-up, the margin %, the price that reaches
 *     the target (cost / 0.5 for 50%, in cents, rounded up to the cent) and
 *     what a discount takes out of gross profit
 *   - a warning only: it never changes a price; insurance stays exempt; an
 *     uncosted line still reads "unknown"; internal only, never on a customer
 *     document
 *
 * Runs the real engines in a vm. Every figure here is made up or is the
 * published starter catalog. Money is integer cents.
 * Run: node tests/margin-check-quote-2026-12-16.test.js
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
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '  — ' + JSON.stringify(detail) : '')); }
}

// ── The pure module alone ─────────────────────────────────────────────
const win = {}; win.window = win;
vm.runInNewContext(read('docs/pro/js/margin-floor.js'), { window: win }, { filename: 'margin-floor.js' });
const F = win.NBDMarginFloor;
const V7 = F.sanitizeSettings({ floorPct: 40 });

// ── The live builder stack (same files as margin-floor-part3) ─────────
function makeSandbox() {
  const byId = {};
  const el = (tag) => ({
    tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, hidden: false,
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; }, setAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, removeEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, focus() {}, remove() {},
  });
  const document = { head: el('head'), body: el('body'), createElement: el, getElementById: (id) => byId[id] || null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  const w = { localStorage, document };
  w.window = w;
  const sandbox = { window: w, document, localStorage, navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, CSS: { escape: (s) => String(s) }, location: { origin: 'https://example.test' } };
  vm.createContext(sandbox);
  return { win: w, sandbox, store };
}
const FILES = [
  'docs/pro/js/estimate-config.js', 'docs/pro/js/ky-insurance-law.js', 'docs/pro/js/deposit-rule.js',
  'docs/pro/js/product-data.js', 'docs/pro/js/roofivent-catalog.js', 'docs/pro/js/estimate-labor-catalog.js',
  'docs/pro/js/estimate-builder-v2.js', 'docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/estimate-logic-engine.js',
  'docs/pro/js/job-templates-data.js', 'docs/pro/js/job-templates.js', 'docs/pro/js/customer-estimate-rows.js',
  'docs/pro/js/margin-floor.js', 'docs/pro/js/estimate-finalization.js', 'docs/pro/js/estimate-v2-ui.js',
];
const ALL_KINDS_SCOPE = ['RFG 240-GAF-HDZ', 'LAB TO1', 'DSP 20YD', 'PRM RES-OH', 'MAT DEL', 'RFG STPF-AL', 'RFG CHIM-STD', 'RFG IWS', 'LAB ADR-SS', 'LAB ADR-2S', 'LAB TO2'];
function stack(o) {
  o = o || {};
  const env = makeSandbox();
  env.store.nbd_est_settings_v3 = JSON.stringify({ roundTo: 25 });
  env.win._companyProfile = o.profile === undefined ? { pricing: { marginFloor: { floorPct: 40 } } } : o.profile;
  env.win._userClaims = o.claims || {}; env.win._user = { uid: 'u1' };
  FILES.forEach((f) => vm.runInContext(read(f), env.sandbox, { filename: path.basename(f) }));
  env.V2 = env.win.EstimateV2UI._test; env.MF = env.win.NBDMarginFloor;
  const st = env.V2.getState();
  st._reopenedClean = false; st._reopenedDoc = null;
  st.mode = o.mode || 'line-item'; st.jobMode = o.jobMode || 'cash'; st.tier = o.tier || 'better'; st.county = '';
  st.measurements = Object.assign({}, st.measurements, { rawSqft: 2000, pitch: o.pitch || 6 }, o.measurements || {});
  // EA items with no measured count resolve to 0, so they get a quantity.
  st.scope = (o.scope || ALL_KINDS_SCOPE).map((code) => (/STPF|CHIM/.test(code) ? { code, overrides: { qty: 10 } } : { code }));
  st.passThru = o.passThru || []; st.upgrades = []; st.minJobCharge = null;
  env.st = st;
  env.est = () => env.V2.effectiveEstimate();
  return env;
}
const row = (b, kind) => b.rows.find((r) => r.kind === kind);

console.log('\nDefault bands are Master Pricing v7, editable, and the on-switch is unchanged');
{
  ok('the default bands are 50 target, 40 floor, 30 danger', F.DEFAULT_BANDS.targetPct === 50 && F.DEFAULT_BANDS.floorPct === 40 && F.DEFAULT_BANDS.dangerPct === 30, F.DEFAULT_BANDS);
  ok('with no floor set the check is still off', F.sanitizeSettings(null).on === false && F.sanitizeSettings({ targetPct: 50, dangerPct: 30 }).on === false && F.settingsNow().on === false);
  ok('a floor with the other boxes blank takes the v7 target and danger line', V7.on && V7.floorPct === 40 && V7.targetPct === 50 && V7.dangerPct === 30, V7);
  const own = F.sanitizeSettings({ floorPct: 35, targetPct: 45, dangerPct: 20 });
  ok('a company\'s own target and danger line win over the defaults', own.targetPct === 45 && own.dangerPct === 20 && own.floorPct === 35, own);
  ok('a danger line at or over the floor means no danger band', F.sanitizeSettings({ floorPct: 30 }).dangerPct === null && F.sanitizeSettings({ floorPct: 40, dangerPct: 45 }).dangerPct === null);
  ok('the v7 bands: 50+ on target, 40 to 50 under target, 30 to 40 red, under 30 danger',
    F.band(50, V7) === 'target' && F.band(62, V7) === 'target' && F.band(49.9, V7) === 'between' && F.band(40, V7) === 'between'
    && F.band(39.9, V7) === 'under' && F.band(30, V7) === 'under' && F.band(29.9, V7) === 'danger' && F.band(-5, V7) === 'danger');
  ok('red and danger are both the red badge, with words of their own and no numbers', F.BAND_CLASS.under === 'is-danger' && F.BAND_CLASS.danger === 'is-danger'
    && F.BAND_TEXT.danger !== F.BAND_TEXT.under && !/\d/.test(F.BAND_TEXT.danger));
  const set = read('docs/pro/dashboard.html'), boot = read('docs/pro/js/dashboard-bootstrap.module.js');
  ok('Settings has a danger line box beside the floor and target, suggesting 50 and 30', /id="cp_pricing_marginFloor_dangerPct"[^>]*placeholder="30"/.test(set) && /id="cp_pricing_marginFloor_targetPct"[^>]*placeholder="50"/.test(set) && /id="cp_pricing_marginFloor_floorPct"[^>]*placeholder="Off"/.test(set));
  ok('Settings saves and loads the danger line with the floor and target', /marginFloor: \{ floorPct: mfFloor, targetPct: mfTarget, dangerPct: mfDanger \}/.test(boot) && /mfDangerEl\.value = mf\.dangerPct != null \? mf\.dangerPct : ''/.test(boot));
}

console.log('\nEvery cost kind, from the catalog rows the estimate carries');
{
  const k = (code, name, extra) => F.costKindOf(Object.assign({ code, name: name || '' }, extra || {}));
  ok('dumpster, permit and delivery', k('DSP 20YD', 'Dumpster 20-Yard', { category: 'disposal' }) === 'dumpster' && k('PRM RES-KY', 'Residential Permit', { category: 'permits' }) === 'permit'
    && k('PERMIT', 'Building Permit — Local Jurisdiction', { category: 'permit' }) === 'permit' && k('MAT DEL', 'Material Delivery & Fuel Surcharge', { subcategory: 'delivery' }) === 'delivery');
  ok('all flashings: step, counter, drip edge, valley, pipe boots and their labor', ['RFG STPF-AL', 'RFG CNTR', 'RFG DRPE-AL', 'RFG VLY-W', 'RFG PIPE-STD', 'RFG KICK'].every((c) => k(c, '', { subcategory: c === 'RFG DRPE-AL' ? 'drip-edge' : (c === 'RFG VLY-W' ? 'valley' : 'flashing') }) === 'flashings')
    && k('LAB INST-FL', 'Install Flashing Labor (per LF)') === 'flashings');
  ok('chimney flashing on its own, a chimney cap is not flashing', k('RFG CHIM-STD', 'Chimney Flashing Kit (Standard)', { subcategory: 'flashing' }) === 'chimney' && k('LAB CHM-D', 'Chimney Flash Detail Labor') === 'chimney'
    && k('RFG CHIM-SAD', 'Chimney Saddle / Cricket') === 'chimney' && k('SPC CHM-C', 'Chimney Cap Stainless Steel', { subcategory: 'specialty' }) === null);
  ok('ice and water courses, material and labor', k('RFG IWS', 'Ice & Water Shield (Eave Protection)') === 'iceWater' && k('CUP IWS-E', 'Ice & Water Shield at Eaves (Code Upgrade)') === 'iceWater' && k('LAB INST-IWS', 'Install Ice & Water Shield (Labor Only)') === 'iceWater');
  ok('steep, story and extra-layer charges; a one-layer tear-off is crew labor', k('LAB ADR-SS', 'Steep Slope Labor Adder 8/12+') === 'steepStoryLayer' && k('LAB ADR-VS') === 'steepStoryLayer' && k('LAB ADR-2S', 'Two-Story Labor Adder (per SQ)') === 'steepStoryLayer'
    && k('LAB TO2', 'Tear Off 2 Layer Comp Shingles') === 'steepStoryLayer' && k('RFG TO-EXTRA', 'Tear Off Additional Layer(s) × 1') === 'steepStoryLayer' && k('LAB TO1', 'Tear Off 1 Layer Comp Shingles') === null);
  ok('shingles are materials and crew labor', k('RFG 240-GAF-HDZ', 'GAF Timberline HDZ', { category: 'roofing', subcategory: 'shingles-arch' }) === null);

  const env = stack({ passThru: [{ code: 'SVC MEAS', desc: 'Measurement report', amount: 75 }] });
  const e = env.est();
  const b = env.MF.costBuildup(e);
  ok('a job with every kind lists every kind with a cost', ['materials', 'labor', 'dumpster', 'permit', 'delivery', 'flashings', 'chimney', 'iceWater', 'steepStoryLayer', 'passThrough'].every((kind) => row(b, kind) && row(b, kind).state === 'costed' && row(b, kind).cents > 0), b.rows);
  const sum = b.rows.reduce((s, r) => s + (r.cents || 0), 0);
  const job = env.MF.jobFromEstimate(e);
  ok('the rows add up to the cost the margin uses, to the cent', sum === b.costCents && b.costCents === job.costCents && b.known === true, [sum, b.costCents, job.costCents]);
  ok('fees passed through at face are their own row', row(b, 'passThrough').cents === 7500);
  ok('nothing is "not costed" when every line has a cost', b.notCosted.length === 0, b.notCosted);
  const dsp = e.lines.find((l) => l.code === 'DSP 20YD');
  ok('a kind\'s figure is its lines\' material plus labor', row(b, 'dumpster').cents === Math.round((dsp.materialTotal + dsp.laborTotal) * 100), [row(b, 'dumpster'), dsp.materialTotal]);
  const small = env.MF.costBuildup((st => { st.scope = [{ code: 'RFG 240-GAF-HDZ' }, { code: 'LAB TO1' }]; st.passThru = []; return env.est(); })(env.st));
  ok('a line-item job without a kind says none, not $0, and not "not costed"', row(small, 'dumpster').state === 'none' && row(small, 'dumpster').cents === null && !row(small, 'passThrough'), small.rows);
}

console.log('\nA kind the per-square price charges with no cost behind it is "not costed"');
{
  const env = stack({ mode: 'per-sq', tier: 'better', pitch: 9, measurements: { stories: 2, tearOffLayers: 2 }, scope: ['RFG 240-GAF-HDZ', 'LAB TO1'] });
  const e = env.est();
  ok('the per-square price is in force', e.priceMode === 'per-sq' && e.perSqTiers && e.perSqTiers.better, e.priceMode);
  const b = env.MF.costBuildup(e);
  ok('steep, story and layer charges are "not costed", never $0', row(b, 'steepStoryLayer').state === 'not_costed' && row(b, 'steepStoryLayer').cents === null, row(b, 'steepStoryLayer'));
  ok('so are the dumpster, permit and delivery the price charges', ['dumpster', 'permit', 'delivery'].every((k) => row(b, k).state === 'not_costed'), b.rows);
  const q = env.MF.quoteView(e);
  const h = env.MF.quotePanelHtml(q);
  ok('the panel marks them and says the margin may read high', (h.match(/Not costed<\/span>/g) || []).length >= 4 && /Not costed: Dumpster, Permit, Delivery, Steep \/ story \/ layer charges\. The margin may read high/.test(h), h);
  env.st.scope = ALL_KINDS_SCOPE.map((code) => (/STPF|CHIM/.test(code) ? { code, overrides: { qty: 10 } } : { code }));
  const full = env.MF.costBuildup(env.est());
  ok('with cost rows for them in the scope they are costed', ['dumpster', 'permit', 'delivery', 'steepStoryLayer'].every((k) => row(full, k).state === 'costed'), full.rows);
}

console.log('\nAn uncosted line still reads "unknown"');
{
  const e = { mode: 'cash', total: 10000, tax: 0, hardCost: 4000, costUnsetCount: 1, lines: [
    { code: 'RFG 240-GAF-HDZ', name: 'Shingles', materialTotal: 3000, laborTotal: 1000 },
    { code: 'JT CUSTOM', name: 'Custom item', materialTotal: 0, laborTotal: 0, costUnset: true },
  ] };
  const q = F.quoteView(e, V7);
  ok('the margin is unknown and there is no price to aim at', q.show === true && q.view.state === 'unknown' && q.view.marginPct === null && q.priceForTargetCents === null, q.view.state);
  ok('the uncosted kind is marked, keeping what is costed beside it', row(q.buildup, 'materials').state === 'not_costed' && row(q.buildup, 'materials').cents === 300000 && q.buildup.known === false);
  const h = F.quotePanelHtml(q);
  ok('the panel says unknown for the total and the margin', /Total cost<\/span><span class="ui-money">unknown/.test(h) && /Margin before tax<\/span><span class="ui-money">unknown/.test(h) && h.indexOf('Price for') === -1, h);
}

console.log('\nThe price that reaches the target');
{
  ok('cost / 0.5 for 50%, exactly', F.priceForTargetCents(1234567, 50) === 2469134 && F.priceForTargetCents(1, 50) === 2);
  ok('rounded up to the cent for any other target', F.priceForTargetCents(100, 45) === 182 && F.priceForTargetCents(700001, 30) === 1000002);
  ok('no cost or no target gives none', F.priceForTargetCents(0, 50) === null && F.priceForTargetCents(1000, null) === null);
  const e = { mode: 'cash', total: 10780, tax: 780, hardCost: 6000, lines: [{ code: 'RFG X', name: 'Shingles', materialTotal: 4000, laborTotal: 2000 }] };
  const q = F.quoteView(e, V7);
  ok('the panel gives the price for 50% and how far short this price is', q.priceForTargetCents === 1200000 && q.shortOfTargetCents === 200000, q);
  const h = F.quotePanelHtml(q);
  ok('in dollars and cents, before tax', /Price for 50% margin \(before tax\)<\/span><span class="ui-money">\$12,000\.00/.test(h) && /Short of that price by<\/span><span class="ui-money">\$2,000\.00/.test(h) && /Margin before tax<\/span><span class="ui-money">40\.0%/.test(h), h);
  const over = F.quoteView(Object.assign({}, e, { hardCost: 4000, lines: [{ code: 'RFG X', materialTotal: 4000, laborTotal: 0 }] }), V7);
  ok('a price already over it says so, with no shortfall', over.shortOfTargetCents === 0 && /at or above it/.test(F.quotePanelHtml(over)));
  ok('the price is for the company\'s own target', F.quoteView(e, { floorPct: 30, targetPct: 35 }).priceForTargetCents === F.priceForTargetCents(600000, 35));
}

console.log('\nWhat a discount takes out of gross profit');
{
  ok('dollars and percent of the gross profit before the discount', (() => { const d = F.discountImpact({ discountCents: 100000, preTaxCents: 900000, costCents: 600000, costKnown: true }); return d.cents === 100000 && d.pctOfGross === 25; })());
  ok('an unknown cost gives the dollars with no percent', F.discountImpact({ discountCents: 5000, preTaxCents: 90000, costCents: 0, costKnown: false }).pctOfGross === null);
  ok('no profit to take from gives no percent', F.discountImpact({ discountCents: 5000, preTaxCents: 50000, costCents: 60000, costKnown: true }).pctOfGross === null);
  ok('no discount, no line', F.discountImpact({ discountCents: 0, preTaxCents: 1, costCents: 1, costKnown: true }) === null && F.discountImpact(null) === null);
  const e = { mode: 'cash', total: 9000, tax: 0, hardCost: 6000, lines: [{ code: 'RFG X', materialTotal: 6000 }], memberDiscount: { pct: 10, cents: 100000, preTaxCents: 100000, taxCents: 0 } };
  const q = F.quoteView(e, V7);
  ok('the member discount on the quote is read before tax', q.discount && q.discount.cents === 100000 && q.discount.pctOfGross === 25, q.discount);
  ok('the panel shows the discount line', /Discount takes out of gross profit<\/span><span class="ui-money">\$1,000\.00 \(25\.0%\)/.test(F.quotePanelHtml(q)));
  ok('no discount on the quote, no line', F.quotePanelHtml(F.quoteView(Object.assign({}, e, { memberDiscount: null }), V7)).indexOf('Discount') === -1);
}

console.log('\nA warning only: it never changes a price');
{
  const env = stack();
  const e = env.est();
  const before = JSON.stringify(e);
  const h = env.V2.marginBuildupHtml(e);
  ok('the builder shows the panel for the owner once a floor is set', /data-margin-buildup/.test(h) && /Cost build-up \(internal\)/.test(h), h.slice(0, 120));
  ok('drawing it leaves the estimate exactly as it was', JSON.stringify(e) === before);
  ok('and the next price the builder works out is the same', JSON.stringify(env.est()) === before);
  ok('the panel says so and offers no button', /A warning only\. Nothing here changes the price\./.test(h) && !/<button|data-action/.test(h));
  ok('it carries no inline style or script', !/style=|<script|\son[a-z]+=/i.test(h));
  const c = F.check({ mode: 'cash', preTaxCents: 1000000, costCents: 800000, costKnown: true, settings: V7 });
  ok('a danger-band job is still the same "under" warning with the price that reaches the floor', c.state === 'under' && c.neededPreTaxCents === F.priceForFloorCents(800000, 40) && F.band(c.marginPct, V7) === 'danger', c);
  const v2 = read('docs/pro/js/estimate-v2-ui.js');
  const fn = v2.slice(v2.indexOf('function _marginBuildupHtml'), v2.indexOf('function _marginBuildupHtml') + 600);
  ok('the builder\'s panel function only reads (no state write, no render)', !/state\.\w+\s*=|render\(|floorRaiseApply/.test(fn), fn);
}

console.log('\nInsurance scopes stay exempt; with no floor set nothing new shows');
{
  const ins = stack({ jobMode: 'insurance' });
  ok('an insurance scope shows no panel', ins.V2.marginBuildupHtml(ins.est()) === '' && ins.MF.quoteView(ins.est()).show === false);
  const off = stack({ profile: null });
  ok('a company with no floor set shows no panel', off.V2.marginBuildupHtml(off.est()) === '' && off.MF.quoteView(off.est()).show === false);
  ok('nothing to price shows no panel and never throws', F.quotePanelHtml(F.quoteView(null, V7)) === '' && F.quotePanelHtml(null) === '');
}

console.log('\nInternal only: never on a customer document');
{
  const v2 = read('docs/pro/js/estimate-v2-ui.js');
  const repEnd = v2.indexOf("rollupEl.innerHTML = taxDisplay.replace(/^<br>/, '') + '<br>' + _marginLineHtml(estimate);");
  const ownerAt = v2.indexOf('${_marginBuildupHtml(estimate)}');
  ok('the panel is drawn only in the owner / company admin branch of the rollup, after the rep branch returns', repEnd !== -1 && ownerAt > repEnd && v2.split('_marginBuildupHtml(estimate)').length === 3, [repEnd, ownerAt]);
  const env = stack({ passThru: [{ code: 'SVC MEAS', desc: 'Measurement report', amount: 75 }] });
  const fin = env.win.EstimateFinalization;
  const e = Object.assign({ overhead: 0, profit: 0, taxRate: 0.07, minJobApplied: false }, env.est());
  const meta = { customer: { name: 'ZZ Test' }, date: '2026-12-16' };
  const docs = ['retail-quote', 'single-quote', 'insurance-scope'].map((f) => { try { return String((fin.formatEstimate(e, f, meta) || {}).html || ''); } catch (err) { return 'THREW ' + err.message; } });
  ok('the customer documents render', docs.every((d) => d.length > 100 && d.indexOf('THREW') !== 0), docs.map((d) => d.slice(0, 40)));
  ok('none of them carries the build-up, the target price or the discount line', docs.every((d) => !/Cost build-up|v2-mbu|Not costed|Price for \d+% margin|Discount takes out of gross profit|Crew \/ sub labor/.test(d)));
  const users = ['docs/pro/js', 'functions'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).filter((f) => f.endsWith('.js')).map((f) => dir + '/' + f))
    .filter((f) => /quotePanelHtml|quoteView|costBuildup/.test(read(f)));
  ok('only margin-floor.js and the builder read the panel (no server PDF, no customer page)', JSON.stringify(users.sort()) === JSON.stringify(['docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/margin-floor.js']), users);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
