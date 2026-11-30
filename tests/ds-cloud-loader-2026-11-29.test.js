/**
 * tests/ds-cloud-loader-2026-11-29.test.js
 *
 * Faster start-up (audit 2026-11-29, big upgrade 5): Daily Success loads its optional cloud half (js/auth-init.js -> nbd-auth.js,
 * and ds-firebase-sync.js; about 800 KB of Firebase) only when this device has a Firebase Auth session, through
 * js/cloud-loader.js. Pins the decision (cloud-loader-logic.js: a "cannot say" always loads), that the page no longer carries the
 * two module tags, and that the App Check key still loads before the loader. The browser behaviour (signed out: nothing fetched,
 * the menu offers sign-in, no auth database created; signed in via IndexedDB or localStorage: both modules load; a session that
 * appears later loads on the next visibility change) was checked in Chromium; see SESSION-2026-11-29-ds-focus-startup.md.
 *
 * Run: node tests/ds-cloud-loader-2026-11-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DS = path.join(__dirname, '..', 'docs', 'pro', 'daily-success');
const C = require(path.join(DS, 'js', 'cloud-loader-logic.js'));
const read = (p) => fs.readFileSync(path.join(DS, p), 'utf8').replace(/\r\n/g, '\n');
const INDEX = read('index.html'), LOADER = read('js/cloud-loader.js'), HS = read('js/health-shortcut-ui.js');

let passed = 0, failed = 0;
function ok(label, cond, detail) { if (cond) { console.log('  ✓ ' + label); passed++; } else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; } }

const KEY = 'firebase:authUser:AIzaKey:[DEFAULT]';
console.log('\n1. the decision');
{
  ok('a Firebase Auth user key is a session; other keys are not', C.hasSessionKey(['nbd_dsp_v1', KEY]) && !C.hasSessionKey(['nbd_dsp_v1', 'firebase:host:x', 'xfirebase:authUser:']) && !C.hasSessionKey(null));
  ok('no auth database and no key in web storage: skip (nothing downloaded)', C.decide({ webKeys: ['nbd_dsp_v1'], dbKnown: true, dbExists: false }).load === false);
  ok('the database with a user in it: load', C.decide({ webKeys: [], dbKnown: true, dbExists: true, dbKeys: [KEY] }).load === true);
  ok('the database left behind after a sign-out (no user in it): skip', C.decide({ webKeys: [], dbKnown: true, dbExists: true, dbKeys: [] }).load === false);
  ok('a user in localStorage / sessionStorage (Firebase\'s fallback): load, without asking IndexedDB', C.decide({ webKeys: [KEY], dbKnown: false }).load === true);
  ok('the sample account always loads', C.decide({ demo: true, webKeys: [], dbKnown: true, dbExists: false }).load === true);
  ok('cannot say, any way round, loads: storage unreadable, no database listing, unreadable store', C.decide({ webKeys: null, dbKnown: true, dbExists: false }).load && C.decide({ webKeys: [], dbKnown: false }).load && C.decide({ webKeys: [], dbKnown: true, dbExists: true, dbKeys: null }).load);
  ok('the names are Firebase Auth\'s own', C.DB_NAME === 'firebaseLocalStorageDb' && C.STORE === 'firebaseLocalStorage' && C.PREFIX === 'firebase:authUser:');
}

console.log('\n2. the page');
{
  ok('the two cloud modules are no longer tags on the page; the loader imports both, auth first', !/<script type="module" src="\/pro\/daily-success\/(js\/auth-init\.js|ds-firebase-sync\.js)/.test(INDEX) && LOADER.indexOf("import('/pro/daily-success/js/auth-init.js')") > 0 && LOADER.indexOf("import('/pro/daily-success/ds-firebase-sync.js?v=") > LOADER.indexOf("import('/pro/daily-success/js/auth-init.js')"));
  ok('App Check key, rules, loader: deferred, in that order, in the head', /<script src="\/pro\/js\/dashboard-appcheck-config\.js\?v=\d+" defer><\/script>\n<script src="\/pro\/daily-success\/js\/cloud-loader-logic\.js\?v=\d+" defer><\/script>\n<script src="\/pro\/daily-success\/js\/cloud-loader\.js\?v=\d+" defer><\/script>/.test(INDEX) && INDEX.indexOf('cloud-loader.js') < INDEX.indexOf('</head>'));
  ok('the Apple Health card imports its SDK only after the loader has loaded the sign-in modules', /NBDCloudLoader\.whenLoaded\(\(s\) => \{ if \(s === 'loaded'\) whenSignedIn\(load\); \}\)/.test(HS));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
