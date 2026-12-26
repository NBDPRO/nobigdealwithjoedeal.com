/**
 * tests/review-count-size-2026-12-22.test.js — the dated review-count line on
 * the homepage renders small, like the line above it.
 *
 * WHY: the line (`p.reviews-count-dated`, from site-src/partials/review-count.html,
 * PR #3518) asks for .78rem, the same size as `.reviews-score-sub` above it.
 * But it sits inside a <section>, and the nbd-readability-v2 block in
 * docs/index.html has `section p{font-size:1rem!important;line-height:1.7!important}`.
 * An !important declaration beats a normal one whatever the specificity, so
 * the line came out at full body size, bigger than the line above it.
 *
 * The fix is one rule, `section p.reviews-count-dated`, with both values
 * marked !important. Among !important declarations the more specific selector
 * wins, and (0,1,2) beats `section p`'s (0,0,2). Styling only: no wording.
 *
 * Checks, on docs/index.html's own <style> blocks (parsed, not text-matched):
 *   1. The readability rule still has `section p` at 1rem !important (if it
 *      ever goes, this override can go too: the test then says so).
 *   2. `section p.reviews-count-dated` sets font-size !important to the same
 *      size as `.reviews-score-sub`, and line-height !important.
 *   3. Its specificity beats `section p`, so it wins the !important tie.
 *
 * Zero deps. Run: node tests/review-count-size-2026-12-22.test.js
 */
'use strict';
const K = require('./lib/src-kit');

const t = K.suite('review-count-size-2026-12-22');
const doc = K.parseTags(K.read('docs/index.html'));
const rules = K.cssRules(doc.$$('style').map((el) => el.html).join('\n'));

const important = (v) => /!\s*important$/i.test(String(v || '').trim());
const bare = (v) => String(v || '').replace(/!\s*important$/i, '').trim();

// Specificity of a simple selector (ids, classes/attrs, types) — enough for
// the plain compounds used here.
function specificity(sel) {
  const parts = sel.split(/[\s>+~]+/).filter(Boolean);
  let a = 0, b = 0, c = 0;
  for (const p of parts) {
    a += (p.match(/#[\w-]+/g) || []).length;
    b += (p.match(/\.[\w-]+|\[[^\]]*\]/g) || []).length;
    if (/^[a-z]/i.test(p)) c += 1;
  }
  return [a, b, c];
}
const beats = (x, y) => x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2];

t.section('1. the readability rule that caused it');
const sectionP = K.cssRule(rules, 'section p');
t.ok('`section p` is still 1rem !important (otherwise this override is not needed)',
  sectionP && bare(sectionP['font-size']) === '1rem' && important(sectionP['font-size']), JSON.stringify(sectionP));

t.section('2. the override');
const sub = K.cssRule(rules, '.reviews-score-sub');
const fix = K.cssRule(rules, 'section p.reviews-count-dated');
t.ok('`.reviews-score-sub` (the line above) has a font-size', sub && bare(sub['font-size']), JSON.stringify(sub));
t.ok('`section p.reviews-count-dated` exists', !!fix);
t.ok('its font-size is !important', fix && important(fix['font-size']), fix && fix['font-size']);
t.ok('its font-size matches the line above', fix && sub && bare(fix['font-size']) === bare(sub['font-size']),
  (fix && fix['font-size']) + ' vs ' + (sub && sub['font-size']));
t.ok('its line-height is !important', fix && important(fix['line-height']), fix && fix['line-height']);

t.section('3. it wins the !important tie');
t.ok('(0,1,2) beats `section p`', beats(specificity('section p.reviews-count-dated'), specificity('section p')));

t.done();
