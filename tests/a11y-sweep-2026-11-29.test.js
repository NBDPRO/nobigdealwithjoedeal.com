/**
 * tests/a11y-sweep-2026-11-29.test.js
 *
 * WCAG 2.2 AA sweep of the shared marketing layouts (documentation/qa/A11Y-SWEEP-2026-11-29.md).
 * axe-core was clean on all seven pages; the failures were text over moving video, photos and
 * gradients, which axe leaves "incomplete". They were measured by sampling the real pixels behind
 * each text box across the hero loop's frames. This suite keeps the fixes:
 *
 *  - the homepage and service photo captions' light-orange word (#dd875f) on a navy pill: the pill's
 *    alpha must hold 4.5:1 even over a pure white patch of footage (.78 / .82 measured 3.8:1);
 *  - the homepage phone/tablet hero gradient behind the orange headline (2.8:1 -> 3.5:1, large text);
 *  - the blog template's hero eyebrow (#bd5728 on navy, 3.2:1) and callout paragraph (white .92 on
 *    orange, 4.3:1), fixed in blog-nav-fit.css because 27 posts copy that inline CSS;
 *  - the town-page "Call Joe" link (.svc-alt) caught by a later source-link rule and turned light
 *    orange (4.2:1 over the video); source links over a video hero go white.
 *
 * The colour maths runs for real (with controls that the old values fail). Five source pins.
 * Run: node tests/a11y-sweep-2026-11-29.test.js   (A11Y_ROOT=<dir> to point it at another checkout)
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = process.env.A11Y_ROOT || path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond) {
  if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label); failed++; }
}

const rgb = (hex) => [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16));
const lumRgb = (c) => {
  const l = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
};
const ratioRgb = (a, b) => { const x = lumRgb(a), y = lumRgb(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// A translucent layer of `top` at `alpha`, composited over `under` (how the browser paints it).
const over = (top, alpha, under) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));

const NAVY_DARK = rgb('#12223d'), NAVY = rgb('#1a3057'), WHITE = [255, 255, 255];
const ORANGE = rgb('#bd5728'), ORANGE_LIGHT = rgb('#dd875f');
// Worst case for a caption pill: the footage behind it is pure white.
const pillHolds = (alpha) => ratioRgb(ORANGE_LIGHT, over(NAVY_DARK, alpha, WHITE)) >= 4.5;

console.log('\ncolour maths (AA: 4.5:1 text, 3:1 large text)');
ok('control: a .78 navy pill (old homepage caption) FAILS over white footage', !pillHolds(0.78));
ok('control: a .82 navy pill (old service caption) FAILS over white footage', !pillHolds(0.82));
ok('a .92 navy pill holds 4.5:1 over white footage', pillHolds(0.92));
ok('control: brand orange #bd5728 as small text on the blog navy FAILS', ratioRgb(ORANGE, NAVY) < 4.5);
ok('light orange #dd875f on the blog navy passes (both ends of the hero gradient)', ratioRgb(ORANGE_LIGHT, NAVY) >= 4.5 && ratioRgb(ORANGE_LIGHT, NAVY_DARK) >= 4.5);
ok('control: white at 92% on brand orange FAILS', ratioRgb(over(WHITE, 0.92, ORANGE), ORANGE) < 4.5);
ok('full white on brand orange passes', ratioRgb(WHITE, ORANGE) >= 4.5);

// Parsed CSS, not text matching: the rule for a selector (base, no @media) and its declarations.
const { parseTags, cssRules, cssRule } = require('./lib/src-kit');
// "rgba(18,34,61,.92)" -> .92; the navy stops of a gradient -> [{ alpha, at }].
const navyAlpha = (v) => { const m = /rgba\(\s*18\s*,\s*34\s*,\s*61\s*,\s*([\d.]+)\s*\)/.exec(String(v || '')); return m ? Number(m[1]) : NaN; };
const navyStops = (v) => [...String(v || '').matchAll(/rgba\(\s*18\s*,\s*34\s*,\s*61\s*,\s*([\d.]+)\s*\)\s*([\d.]+)%/g)].map((m) => ({ alpha: Number(m[1]), at: Number(m[2]) }));

console.log('\nthe fixed rules');
const homeCss = cssRules(parseTags(read('docs/index.html')).$$('style').map((s) => s.html).join('\n'));
ok('homepage .hx-cap pill alpha holds 4.5:1 for "real job"',
  pillHolds(navyAlpha((cssRule(homeCss, '.hx-cap') || {}).background)));
const stop34 = navyStops((cssRule(homeCss, '.hx-hero::after') || {}).background).find((s) => s.at === 34);
ok('homepage phone/tablet hero gradient is at least .5 navy at 34% (orange headline 3.5:1 on the worst frame)',
  !!stop34 && stop34.alpha >= 0.5);
const svc = cssRules(read('docs/assets/css/service-revamp.css'));
ok('service photo caption .svc-hero-cap pill alpha holds 4.5:1 for "see this job"',
  pillHolds(navyAlpha((cssRule(svc, '.svc-hero-cap') || {}).background)));
const srcLink = cssRule(svc, '.combo-hero-content p:not(.svc-alt) a:not([class])');
const videoLink = cssRule(svc, '.combo-hero:has(> .hv) .combo-hero-content p:not(.svc-alt) a:not([class])');
ok('town-page source-link rule skips .svc-alt, and source links over a video hero are white',
  !!srcLink && !cssRule(svc, '.combo-hero-content p a:not([class])') && !!videoLink && videoLink.color === '#fff');
const blog = cssRules(read('docs/assets/css/blog-nav-fit.css'));
ok('blog-nav-fit.css: hero eyebrow is light orange and the callout paragraph full white',
  /orange-light|#dd875f/i.test((cssRule(blog, '.article-hero .article-eyebrow') || {}).color) && (cssRule(blog, '.callout-cta > p') || {}).color === '#fff');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
