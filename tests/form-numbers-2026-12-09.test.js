/**
 * tests/form-numbers-2026-12-09.test.js
 * The NBD form-number registry (docs/pro/js/form-numbers.js): numbers are unique,
 * sequential from NBD-201 with no gaps, and cover every document type the generator
 * and the template library define. Printing is behind ONE switch in form-numbers.js
 * (ORDER_CONFIRMED), off until Jo confirms the number order: while it is off no
 * document prints a form number, not even No Big Deal's. With it on, the estimate and
 * the estimate scope page print theirs for No Big Deal only; another tenant prints
 * none (negatives are gated by rendered() so a blank page cannot pass for "nothing
 * leaked").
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
t('the print switch ships OFF: stampFor answers nothing for every type, the registry still answers', () => {
  assert.strictEqual(FN.orderConfirmed, false);
  FN.list().forEach((f) => assert.strictEqual(FN.stampFor(f.type), '', f.type));
  assert.strictEqual(FN.stampFor('nope'), '');
  assert.strictEqual(FN.labelFor('proposal'), 'Form NBD-201');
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

// The registry file as shipped, and a copy with the one switch turned on (what the PR that records Jo's
// confirmation will ship). SWITCHED_ON differing from SHIPPED proves the swap found the switch.
const SHIPPED = fs.readFileSync(path.join(ROOT, 'docs/pro/js/form-numbers.js'), 'utf8');
const SWITCHED_ON = SHIPPED.replace('var ORDER_CONFIRMED = false;', 'var ORDER_CONFIRMED = true;');
function load(brand, switchOn) {
  const win = { NBD_COMPANY_PROFILE_DEFAULTS: {}, _legal: () => ({}), _brand: () => brand, _isNbdBrandProfile: () => !brand.legalName };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, { console: { log() {}, warn() {}, error() {} }, document: undefined }));
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-scope-standard.js'), 'utf8'), ctx);
  vm.runInContext(switchOn ? SWITCHED_ON : SHIPPED, ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/estimate-finalization.js'), 'utf8'), ctx);
  return ctx.window.EstimateFinalization;
}
const ACME = { legalName: 'Acme Roofing', displayName: 'Acme Roofing', seal: 'ACME', docPrefix: 'ACME', colors: {} };
const anyFormNumber = (h) => /NBD-2\d\d|Form NBD/.test(h);
const estimate = { lines: [{ name: 'Tear-off', category: 'tearoff', qty: 1, unit: 'SQ', matCost: 0, labCost: 100 }], total: 18250 };
const meta = { customer: { name: 'Pat Homeowner', address: '1 Main St' }, measurements: { rawSqft: 2850 }, estimate: { number: 'T-1', date: '2026-12-09' } };
const rendered = (h) => typeof h === 'string' && h.length > 500 && /<html/i.test(h) && /Pat Homeowner/.test(h);

t('as shipped (switch off): NBD estimate and single quote print NO form number (rendered gate first)', () => {
  const F = load({});
  [F.formatRetailQuote(estimate, meta).html, F.formatSingleQuote(estimate, meta).html].forEach((html) => {
    assert.ok(rendered(html));
    assert.ok(!anyFormNumber(html), 'a form number printed while the order is not confirmed');
  });
});
t('switch on: the NBD estimate and scope page print their numbers', () => {
  assert.notStrictEqual(SWITCHED_ON, SHIPPED, 'the switch was not found in form-numbers.js');
  const html = load({}, true).formatRetailQuote(estimate, meta).html;
  assert.ok(rendered(html));
  assert.ok(/Form NBD-202/.test(html) && /Form NBD-201/.test(html));
});
t('another tenant prints no NBD form number, switch off or on (rendered gate first)', () => {
  [false, true].forEach((switchOn) => {
    const html = load(ACME, switchOn).formatRetailQuote(estimate, meta).html;
    assert.ok(rendered(html));
    assert.ok(!anyFormNumber(html));
  });
});
console.log('form-numbers: ' + n + ' passed');
