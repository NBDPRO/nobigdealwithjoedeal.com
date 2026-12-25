// Joe, 2026-12-14: every company-facing document shows
// info@nobigdealwithjoedeal.com, not jd@. Joe, 2026-12-17: the insurance scope
// (the adjuster's copy) keeps its Labor column and O&P line as built; only its
// contact email changes. The retail quote from the same file follows the rule too.
// Behaviour test: renders both formatters for NBD and reads the contact line.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 400) : '')); }
}

const FILES = ['estimate-config.js', 'company-profile.js', 'tenant-rules.js', 'customer-estimate-rows.js', 'estimate-scope-standard.js', 'form-numbers.js', 'estimate-finalization.js'];
const store = {};
const win = { localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  addEventListener() {}, removeEventListener() {} };
win.window = win;
win.document = { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  addEventListener() {}, head: { appendChild() {} }, body: { appendChild() {} } };
const sandbox = { window: win, document: win.document, localStorage: win.localStorage, navigator: { userAgent: 'node' },
  console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout, clearTimeout, Date, Math, JSON, Promise, location: { origin: 'https://example.test', hostname: 'x' } };
vm.createContext(sandbox);
FILES.forEach((f) => vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), sandbox, { filename: f }));
const EF = win.EstimateFinalization;

const estimate = { lines: [{ code: 'RFG 240', description: 'Shingles', qty: 30, unit: 'SQ', unitPrice: 300, lineTotal: 9000, category: 'Roofing' }],
  totals: { subtotal: 9000, total: 9000, tax: 0 }, subtotal: 9000, total: 9000, grandTotal: 9000 };
const meta = { customer: { name: 'Pat Homeowner' }, claim: { carrier: 'State Farm' }, estimate: { number: 'T-1' } };

console.log('\nEstimate paper contact email (NBD)');
[['insurance scope', 'formatInsuranceScope'], ['retail quote', 'formatRetailQuote']].forEach(([label, fn]) => {
  let html = '', err = null;
  try { const r = EF[fn](estimate, meta); html = String((r && r.html) || r || ''); } catch (e) { err = e; }
  ok(label + ' renders', !err && html.length > 0, err && err.message);
  ok(label + ' shows info@', /info@nobigdealwithjoedeal\.com/i.test(html));
  ok(label + ' shows no jd@', !/\bjd@nobigdealwithjoedeal\.com/i.test(html));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
