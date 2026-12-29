/**
 * tests/monday-check-fixes-2026-12-22.test.js - pins the fixes from the first
 * cloud Monday check (J-058, 2026-12-22).
 *
 * - Sales training told reps to say "licensed and bonded" and to hand over an
 *   "Ohio license number". Ohio has no state roofing license.
 *   It also claimed a roof count nobody could prove, and named NBD and
 *   Cincinnati in lines every company on NBD Pro reads (2026-12-25).
 * - The Academy's sample completion packet promised a "lifetime" installation
 *   warranty and work by "licensed contractors".
 * - The Understand tool's prompt asked the AI to "maximize claim payouts".
 * - /free-tools said "No Catch."
 * - Coming-soon blog cards were faded with opacity, which took their grey text
 *   to about 2.4:1. WCAG AA needs 4.5:1.
 *
 * Run: node tests/monday-check-fixes-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { cssRule, parseTags } = require('./lib/src-kit');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label); }
}

const LICENSE_CLAIM = /(we\\?'re|fully) licensed|licensed(,| and) bonded|\blicense number\b|contractor\\?'s license|licensed contractors/i;
const LIFETIME_WARRANTY = /(installation|workmanship|labor) warranty: lifetime/i;
ok('control: the old lines trip the patterns',
  LICENSE_CLAIM.test("we\\'re fully licensed, bonded, and insured") && LICENSE_CLAIM.test('our Ohio license number') &&
  LICENSE_CLAIM.test('performed by licensed contractors') && LIFETIME_WARRANTY.test('Installation warranty: lifetime.'));
ok('control: a licensed adjuster is still fine to mention', !LICENSE_CLAIM.test("I\\'m not a licensed adjuster"));
// A wording scan: one rule per file, nothing pinned to a line.
for (const [file, what, re] of [
  ['docs/pro/js/sales-training-engine.js', 'a license claim', LICENSE_CLAIM],
  ['docs/pro/js/sales-training-engine.js', 'an unproven roof count', /over \d+ roofs/i],
  ['docs/pro/js/sales-training-engine.js', "one company's name or city", /No Big Deal|Cincinnati/i],
  ['docs/pro/js/academy-insurance-tree-data.js', 'a license claim', LICENSE_CLAIM],
  ['docs/pro/js/academy-insurance-tree-data.js', 'a lifetime installation warranty', LIFETIME_WARRANTY],
  ['docs/pro/js/pages/understand.js', 'a promise to maximize payouts', /maximi[sz]e (claim )?payouts?/i],
  ['docs/free-tools/index.html', '"No Catch"', /no catch/i],
]) ok(file + ' has no trace of ' + what, !re.test(read(file)));

// Coming-soon cards: full-strength text, in the stylesheet and inline.
const rule = cssRule(read('docs/blog/index.html'), '.post-card.coming-soon');
ok('the coming-soon card rule exists and does not fade the card', !!rule && Object.keys(rule).length > 0 && !('opacity' in rule));
const cards = read('docs/assets/js/inline/c00f1acac9.js').split('<article').slice(1)
  .map((t) => parseTags('<article' + t.slice(0, t.indexOf('>') + 1)).$('article'))
  .filter((el) => el && el.classes.includes('coming-soon'));
ok('both coming-soon cards the script draws are unfaded', cards.length === 2 && cards.every((el) => !el.attrs.style));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
