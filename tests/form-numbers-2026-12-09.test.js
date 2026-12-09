/**
 * tests/form-numbers-2026-12-09.test.js
 * The NBD form-number registry (docs/pro/js/form-numbers.js): numbers are unique,
 * sequential from NBD-201 with no gaps, and cover every document type the generator
 * and the template library define. The estimate and the estimate scope page print
 * their number for No Big Deal only; another tenant prints none (negatives are gated
 * by rendered() so a blank page cannot pass for "nothing leaked").
 * Run: node tests/form-numbers-2026-12-09.test.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const FN = require(path.join(ROOT, 'docs/pro/js/form-numbers.js'));
let n = 0;
function t(name, fn) { fn(); n++; }

t('numbers are unique, sequential from 201, no gaps', () => {
  const nums = FN.list().map((f) => Number(f.number.slice(4)));
  assert.strictEqual(nums[0], 201);
  nums.forEach((v, i) => assert.strictEqual(v, 201 + i));
  assert.strictEqual(new Set(FN.list().map((f) => f.type)).size, nums.length);
});
t('lookups', () => {
  assert.strictEqual(FN.numberFor('proposal'), 'NBD-201');
  assert.strictEqual(FN.labelFor('estimate_scope'), 'Form NBD-202');
  assert.strictEqual(FN.numberFor('nope'), '');
  assert.strictEqual(FN.labelFor(undefined), '');
});
t('every generator and library document type has a number', () => {
  const src = ['docs/pro/js/document-generator.js', 'docs/pro/js/document-generator-library.js']
    .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  const keys = [];
  const re = /^\s{2,6}([A-Za-z_]+):\s*\{\s*name:\s*'[^']+',\s*template:\s*'render/gm;
  let m; while ((m = re.exec(src))) keys.push(m[1]);
  assert.ok(keys.length >= 28, 'found ' + keys.length + ' types');
  const have = new Set(FN.list().map((f) => f.type));
  const missing = keys.filter((k) => !have.has(k));
  assert.deepStrictEqual(missing, []);
});

function load(brand) {
  const win = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => ({}), _brand: () => brand, _isNbdBrandProfile: () => !brand.legalName };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
  ['estimate-scope-standard.js', 'form-numbers.js', 'estimate-finalization.js'].forEach((f) =>
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js', f), 'utf8'), ctx));
  return ctx.window.EstimateFinalization;
}
const estimate = { lines: [{ name: 'Tear-off', category: 'tearoff', qty: 1, unit: 'SQ', matCost: 0, labCost: 100 }], total: 18250 };
const meta = { customer: { name: 'Pat Homeowner', address: '1 Main St' }, measurements: { rawSqft: 2850 }, estimate: { number: 'T-1', date: '2026-12-09' } };
const rendered = (h) => typeof h === 'string' && h.length > 500 && /<html/i.test(h) && /Pat Homeowner/.test(h);

t('NBD estimate and scope page print their numbers', () => {
  const html = load({}).formatRetailQuote(estimate, meta).html;
  assert.ok(rendered(html));
  assert.ok(/Form NBD-202/.test(html) && /Form NBD-201/.test(html));
});
t('another tenant prints no NBD form number (rendered gate first)', () => {
  const html = load({ legalName: 'Acme Roofing', displayName: 'Acme Roofing', seal: 'ACME', docPrefix: 'ACME', colors: {} }).formatRetailQuote(estimate, meta).html;
  assert.ok(rendered(html));
  assert.ok(!/NBD-2\d\d|Form NBD/.test(html));
});
console.log('form-numbers: ' + n + ' passed');
