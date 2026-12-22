/**
 * tier-taglines-2026-12-21.test.js
 *
 * Joe, 2026-12-21 ("Use all five"): each roof package on the proposal carries one
 * short tagline under its name. The names stay Economy / Standard / Preferred /
 * Elite / Beyond. The lines are NBD's own marketing copy, so another company's
 * proposal prints none (same platform-tenant gate as the GAF System Plus bullet).
 *
 *   1. NBD's proposal payload: every package card carries its tagline
 *   2. another company's payload: no tagline on any card
 *   3. estimate.hbs prints it under the name, only when present; the CSS styles it
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

const TAGLINES = {
  economy: 'A solid, honest roof that does the job.',
  good: 'The roof most homes need, done right.',
  better: 'Extra protection where Ohio Valley weather hits hardest.',
  best: 'Our top roof package, built for lasting peace of mind.',
  beyond: 'Every upgrade we offer, nothing held back.',
};

function loadV2UI(platform) {
  const SRC = fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-v2-ui.js'), 'utf8');
  const win = {}; win.window = win;
  win.EstimateLogic = { resolveEstimate: () => ({}), buildContext: (x) => x, MEASUREMENT_VARS: [] };
  win.EstimateBuilderV2 = { loadSettings: () => ({ countyTax: {} }), calculateAllTiers: () => ({}), calculatePerSq: () => ({}) };
  win.NBDCustomerEstimateRows = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
  if (platform !== undefined) win.NBDTenantRules = { isPlatformTenant: () => platform };
  const sandbox = {
    window: win,
    console: { log() {}, warn() {}, error() {} },
    document: { createElement: () => ({ style: {}, appendChild() {}, addEventListener() {} }), addEventListener() {}, getElementById: () => null, querySelector: () => null },
    Date, Math, JSON, Set, setTimeout, navigator: {}, localStorage: { getItem: () => null, setItem() {} },
  };
  vm.runInNewContext(SRC, sandbox, { filename: 'estimate-v2-ui.js' });
  return win.EstimateV2UI._test;
}

const EST = {
  method: 'line-item', tier: 'better', mode: 'retail', lines: [],
  materialCost: 0, laborCost: 0, materialRetail: 0, materialMarkupPct: 0.25, retailBeforeOHP: 0,
  overhead: 0, profit: 0, subtotal: 16500, tax: 0, taxRate: 0, total: 16500, minJobApplied: false,
};
const META = {
  customer: { name: 'Jane', address: '1 Main St' }, estimate: { date: '2026-12-21', number: 'EST-1' },
  tiers: { economy: { total: 12000 }, good: { total: 15000 }, better: { total: 16500 }, best: { total: 18500 }, beyond: { total: 21000 } },
};

console.log('\n1. NBD proposal: a tagline under every package name');
{
  const p = loadV2UI(true).buildEstimatePayload('retail-quote', EST, META);
  ok('five package cards', Array.isArray(p.tierList) && p.tierList.length === 5, String(p.tierList && p.tierList.length));
  ok('each card carries its own tagline, in tier order',
    JSON.stringify((p.tierList || []).map((t) => t.tagline)) === JSON.stringify(['economy', 'good', 'better', 'best', 'beyond'].map((k) => TAGLINES[k])),
    JSON.stringify((p.tierList || []).map((t) => t.tagline)));
  ok('the package names are unchanged', JSON.stringify((p.tierList || []).map((t) => t.name)) === JSON.stringify(['Economy', 'Standard', 'Preferred', 'Elite', 'Beyond']),
    JSON.stringify((p.tierList || []).map((t) => t.name)));
  const q = loadV2UI(undefined).buildEstimatePayload('retail-quote', EST, META);
  ok('a page without tenant rules (NBD default) still prints them', (q.tierList || []).every((t) => t.tagline && t.tagline === TAGLINES[{ Economy: 'economy', Standard: 'good', Preferred: 'better', Elite: 'best', Beyond: 'beyond' }[t.name]]));
}

console.log('\n2. Another company: no NBD tagline');
{
  const p = loadV2UI(false).buildEstimatePayload('retail-quote', EST, META);
  ok('every card has tagline null', Array.isArray(p.tierList) && p.tierList.length === 5 && p.tierList.every((t) => t.tagline === null),
    JSON.stringify((p.tierList || []).map((t) => t.tagline)));
}

console.log('\n3. The printed proposal');
{
  const hbs = fs.readFileSync(path.join(ROOT, 'functions/print/templates/estimate.hbs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'functions/print/design-system.css'), 'utf8');
  const name = hbs.indexOf('<div class="tier-name">{{this.name}}</div>');
  const tag = hbs.indexOf('{{#if this.tagline}}<div class="tier-tagline">{{this.tagline}}</div>{{/if}}');
  ok('estimate.hbs prints the tagline right under the name, only when it is set', name !== -1 && tag > name && tag < hbs.indexOf('{{this.subtitle}}'));
  ok('design-system.css styles .tier-tagline', /\.tier-tagline\s*\{[^}]*font-style:\s*italic/.test(css));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
