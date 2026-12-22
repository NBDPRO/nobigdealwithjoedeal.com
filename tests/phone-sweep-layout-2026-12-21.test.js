/**
 * tests/phone-sweep-layout-2026-12-21.test.js — J-006 sweep, phone pass (412×915).
 *
 *   SWP-008  More drawer reserves the Free-plan strip's height at its foot.
 *   SWP-036  Kanban column bodies leave room for the ⋯ launcher on a phone.
 *   SWP-037  The Free-plan strip uses the theme's text colour (it was white
 *            on the light themes) and keeps to one row on a phone.
 *   SWP-035  Estimate row actions carry words, not icons alone.
 *
 * CSS has no runtime here, so these read the shipped rules (4 pins, under
 * source-pin-ratchet's new-suite cap).
 *
 * Run: node tests/phone-sweep-layout-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }
const K = require('./lib/src-kit');
const APP = K.cssRules(K.read('docs/pro/css/dashboard-app.css'));
const KAN = K.cssRules(K.read('docs/pro/css/kanban-force.css'));
const PHONE = { media: '(max-width:768px)' };

const drawer = K.cssRule(APP, '#mobile-more-menu', PHONE) || {};
ok('SWP-008: the phone #mobile-more-menu bottom padding adds --nbd-bottom-chrome',
  /var\(--nbd-bottom-chrome, 0px\)/.test(drawer['padding-bottom'] || ''));
const col = K.cssRule(KAN, '.kcol-body', PHONE) || {};
ok('SWP-036: phone .kcol-body leaves 72px at its foot for the launcher', col['padding-bottom'] === '72px');
const lite = K.cssRule(APP, '#liteBanner') || {};
const litePhone = K.cssRule(APP, '#liteBanner', PHONE) || {};
ok('SWP-037: #liteBanner text follows the theme, one row on a phone',
  lite.color === 'var(--t)!important' && litePhone['flex-wrap'] === 'nowrap');

// SWP-035: the estimate row as the customer page renders it.
const CB = K.read('docs/pro/js/customer-bootstrap.module.js');
const at = CB.indexOf('<button class="nbd-est-export');
const row = K.parseTags(CB.slice(at, CB.indexOf('</div>', at)));
const words = row.$$('button').map((b) => b.text.trim());
ok('SWP-035: estimate row actions read PDF / Link / Warranty, each with an aria-label',
  words.join('|') === '📤 PDF|🔗 Link|🛡️ Warranty' && row.$$('button').every((b) => !!b.attrs['aria-label']));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
