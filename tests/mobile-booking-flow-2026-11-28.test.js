/**
 * tests/mobile-booking-flow-2026-11-28.test.js
 *
 * The /inspect booking flow walked at 375x812 (documentation/qa/
 * MOBILE-BOOKING-FLOW-2026-11-28.md). Four things the walk found:
 *
 *   1. The fixed Book/Call/Text bar stayed up while a text field had focus,
 *      so where the browser shrinks the viewport for the keyboard it sat on
 *      top of the field being typed in. nbd-mobile.css hides it for text
 *      fields only (radios, checkboxes, files and selects open no keyboard).
 *   2. After the request was in, the bar still said "Book free inspection"
 *      and pointed at a form that was hidden (/inspect) or already sent (the
 *      quick form). It goes once #inspectSuccess is .visible or a .qlf-ok is
 *      filled; Call and Text stay.
 *   3. The quick form's "Call or text" fallback link was 34px tall.
 *   4. The phone number in /inspect's failed-send message was an 18px inline
 *      link; padding cancelled by a negative margin gives it a 44px tap area.
 *
 * Source-level (the rendered check is the browser walk in the QA note).
 * Run: node tests/mobile-booking-flow-2026-11-28.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const DOCS = path.join(__dirname, '..', 'docs');
const read = (p) => fs.readFileSync(path.join(DOCS, p), 'utf8');
const compact = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); }
}

const mobile = compact(read('assets/css/nbd-mobile.css'));
const qlfCss = compact(read('assets/css/quick-lead-form.css'));
const inspect = read('roof-health-report.html');

// 1. Typing hides the bar, but a tap on a radio or checkbox does not.
ok('the bar hides while a text field has focus, never for radios or checkboxes',
  /body:has\(:is\(input:not\([^)]*\[type=checkbox\][^)]*\[type=radio\][^)]*\),textarea\):focus\)\.mobile-cta-strip\{display:none\}/.test(mobile));

// 2. The Book button goes once a request is in. The hooks are the ones the
// form scripts set: inspect-form.js adds .visible to #inspectSuccess and
// quick-lead-form.js fills .qlf-ok (both seen in the browser walk).
ok('"Book free inspection" leaves the bar after a request is in (#inspectSuccess.visible / filled .qlf-ok)',
  mobile.includes('body:has(#inspectSuccess.visible,.qlf-ok:not(:empty)).mobile-cta-strip.mobile-cta-book{display:none}'));

// 3. Quick form fallback link: 44px.
ok('the quick form\'s call-or-text link is at least 44px tall',
  /\.qlf-alta\{[^}]*min-height:44px/.test(qlfCss));

// 4. Failed-send phone link: 18px text + 2 x 13px padding = 44px, and the
// negative margin equals the padding so the sentence's line height is unchanged.
ok('the phone number in the failed-send message has a 44px tap area that leaves the line height alone',
  /#inspectFormError a[^{]*\{[^}]*padding:13px 2px;margin:-13px 0;/.test(inspect));

// 5. Referral code: no autofill/autocorrect guesses.
ok('the referral-code field asks for no autofill or autocorrect',
  /id="f-referral"[^>]*autocomplete="off"[^>]*autocorrect="off"/.test(inspect));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
