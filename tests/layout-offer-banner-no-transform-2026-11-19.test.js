#!/usr/bin/env node
/**
 * tests/layout-offer-banner-no-transform-2026-11-19.test.js — the "Switch to
 * Field App?" banner must not center itself with a transform.
 *
 * dashboard-app.css strips `transform` from every :hover element that has no
 * inline transform (touch taps leave :hover stuck). The banner is an ANCESTOR
 * of the buttons, so tapping Switch / Not now put it in :hover, removed its
 * stylesheet `translateX(-50%)`, and it jumped half its width to the right;
 * the tap landed on empty space and a second tap was needed (owner report,
 * 2026-11-19, after #3121 fixed the timer-rebuild cause only).
 *
 * Run: node tests/layout-offer-banner-no-transform-2026-11-19.test.js
 */
const K = require('./lib/src-kit');

const css = K.read('docs/pro/css/layout-offer.css');
const rule = K.cssRule(css, '.lo-banner', { media: '*' }) || {};
const withTransform = K.cssRules(css).filter((r) => r.selectors.some((s) => /\.lo-banner/.test(s)) && ('transform' in r.decls || 'translate' in r.decls));
const bump = K.read('docs/pro/js/script-loader.js').match(/css\/layout-offer\.css\?v=(\d+)/);

let failed = 0;
function check(name, ok) { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) failed++; }

check('.lo-banner rule found, fixed to the viewport', rule.position === 'fixed');
check('no rule on .lo-banner uses transform or translate (the global :hover reset removes it)', withTransform.length === 0);
check('it centers with left 0, right 0 and an auto margin', rule.left === '0' && rule.right === '0' && rule.margin === '0 auto');
check('the stylesheet cache-bust was bumped past v=1', !!bump && Number(bump[1]) >= 2);

// Sample account (2026-12-30): its strip floats at the same height and covered the
// offer's words. In each state the offer starts at least a strip (40px) higher.
const demo = K.read('docs/pro/css/demo-mode.css');
const up = (sel, media) => parseInt((((K.cssRule(demo, sel, { media }) || {}).bottom || '').split('calc(')[1]), 10);
[['computer', 'html.nbd-demo:not(.lk-overlay-on) .lo-banner', '.nbd-demo-strip', null],
  ['phone', 'html.nbd-demo .lo-banner', '.nbd-demo-strip', '(max-width: 900px)'],
  ['phone with the record button', 'html.nbd-demo.nbd-vr-bar-on .lo-banner', 'html.nbd-demo.nbd-vr-bar-on .nbd-demo-strip', '(max-width: 900px)'],
].forEach(([where, offer, strip, media]) => {
  check('sample account, ' + where + ': the offer sits clear of the strip', up(offer, media) >= up(strip, media) + 40);
});

if (failed) { console.log('\n' + failed + ' failed'); process.exit(1); }
console.log('\nall passed');
