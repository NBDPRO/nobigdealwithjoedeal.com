/**
 * tests/grok-qa-mobile-2026-12-20.test.js
 *
 * Grok's Dec 20 2026 iPhone (390×844) QA pass (J-037):
 *   - Door-to-Door: the "GPS is slow to respond" warning could land after the
 *     rep had left D2D and sat on top of Schedule.
 *   - Estimate Builder: the Auto-measure button was pushed off the right edge,
 *     because the address input (flex:1, no min-width) would not shrink.
 *
 * Run: node tests/grok-qa-mobile-2026-12-20.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

console.log('Door-to-Door GPS warning');
const d2d = read('docs/pro/js/d2d-tracker-core-2026b.js');
ok('a helper says whether the D2D view is showing', /function _d2dOnScreen\(\)[\s\S]{0,200}view-d2d[\s\S]{0,120}classList\.contains\('active'\)/.test(d2d));
ok('the warning is skipped when D2D is not on screen', /if \(!_d2dOnScreen\(\)\) return;\s*\n\s*_gpsErrorNotified = true;/.test(d2d));
ok('the warning is taken down once the rep leaves D2D', /_gpsToastId[\s\S]{0,400}!_d2dOnScreen\(\)[\s\S]{0,200}_closeToast\(_gpsToastId\)/.test(d2d));

console.log('Estimate Builder Auto-measure row');
const v2 = read('docs/pro/js/estimate-v2-ui.js');
const row = (v2.match(/<div class="v2-field" style="[^"]*">\s*<input type="text" id="v2measureAddr"[^>]*>/) || [''])[0];
ok('the row wraps when it runs out of room', /flex-wrap:wrap/.test(row));
ok('the address box can shrink (min-width:0)', /id="v2measureAddr"[\s\S]*min-width:0/.test(row));

console.log('Cache-busting');
const sl = read('docs/pro/js/script-loader.js');
ok('d2d tracker core bumped past v=19', /d2d-tracker-core-2026b\.js\?v=(\d+)/.test(sl) && +RegExp.$1 > 19);
ok('estimate-v2-ui bumped past v=119', /estimate-v2-ui\.js\?v=(\d+)/.test(sl) && +RegExp.$1 > 119);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
