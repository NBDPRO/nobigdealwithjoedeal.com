'use strict';
/**
 * No energy tax credit is offered anywhere (2026-12-29).
 *
 * The federal credits for home solar and efficiency work ended for work done
 * after Dec 31, 2025. The public site was already clean; two staff notes in
 * NBD Pro still told a rep the credit applied (a Velux solar skylight and the
 * solar attic fan template), where it could end up on a quote.
 *
 *   node tests/no-expired-energy-credit-2026-12-29.test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CREDIT = /\btax[- ]credits?\b|\bfederal (solar|energy)\b|\b(solar|energy efficiency) credits?\b/i;

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
ok('the pattern catches the two old notes (positive control)',
  CREDIT.test('labor qualify for the 30% federal solar credit') && CREDIT.test('may qualify for a federal energy tax credit') && CREDIT.test('"tax-credit"'));

const hits = []; let seen = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(node_modules|vendor|fonts|images)$/.test(e.name)) walk(p); continue; }
    if (!/\.(js|html|txt|json|md)$/.test(e.name)) continue;
    seen++;
    const m = CREDIT.exec(fs.readFileSync(p, 'utf8'));
    if (m) hits.push(path.relative(ROOT, p) + ': ' + m[0]);
  }
})(path.join(ROOT, 'docs'));
ok('read the shipped files (positive control)', seen > 500, String(seen));
ok('no shipped file offers an energy tax credit', hits.length === 0, hits.join('\n      '));

const data = fs.readFileSync(path.join(ROOT, 'docs/pro/js/product-data.js'), 'utf8');
ok('the solar skylight itself is still in the library', /Rain sensor auto-closes\./.test(data));
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
