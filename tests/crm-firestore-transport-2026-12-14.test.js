/**
 * tests/crm-firestore-transport-2026-12-14.test.js — customer page Firestore transport (J-021 P5, Bug 12).
 *
 * On the NBD-9417 live test (Dec 14) the customer page's console showed
 * repeated Firestore "Listen" 400s (the WebChannel /Listen/channel requests)
 * and Cloudflare challenge 401s.
 *
 * 1. Firestore. The dashboard runs Firestore over HTTP long polling
 *    (nbd-auth.js initializeFirestore experimentalForceLongPolling, W159),
 *    because the default WebChannel stream kept dropping on phones, carrier
 *    proxies and locked-down WiFi. customer.html does not load nbd-auth.js and
 *    called getFirestore(app), so it was the one CRM page left on the default
 *    stream. It now creates its Firestore the same way, before anything else
 *    can call getFirestore on the app, with the old call as the fallback.
 *    The init region of the module is run for real against stub SDK functions.
 *
 * 2. Cloudflare. Turnstile (challenges.cloudflare.com) is only loaded by the
 *    public lead forms and the refer page. Nothing the customer page loads
 *    pulls it in, so those 401s did not come from this page's code. This pins
 *    that, so a later change that adds Turnstile to the CRM is a decision.
 *
 * Zero deps. Run: node tests/crm-firestore-transport-2026-12-14.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

const BOOT = 'docs/pro/js/customer-bootstrap.module.js';
const src = read(BOOT);

console.log('CUSTOMER PAGE — Firestore transport');

// The Firestore import, read as data (esmImports), names initializeFirestore from the vendored SDK.
const FS_SDK = '/assets/vendor/firebase/10.12.2/firebase-firestore.js';
const fsImport = K.esmImports(src).find((i) => i.from === FS_SDK);
const fsNames = fsImport ? Object.values(fsImport.names) : [];
ok('imports initializeFirestore from the vendored Firestore SDK', fsNames.indexOf('initializeFirestore') !== -1, fsNames.slice(0, 8));
ok('still imports getFirestore (the fallback)', fsNames.indexOf('getFirestore') !== -1);

// The region between getAuth(app) and getStorage(app) is where db is made.
const start = src.indexOf('const auth = getAuth(app);');
const end = src.indexOf('const storage = getStorage(app);');
const region = start >= 0 && end > start ? src.slice(start + 'const auth = getAuth(app);'.length, end) : '';
ok('the db region sits between getAuth(app) and getStorage(app)', region.length > 0);

// Code only: line comments blanked so a comment naming the call is not a call.
const code = src.split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
const firstInit = code.indexOf('initializeFirestore(app');
const firstGet = code.indexOf('getFirestore(app)');
ok('initializeFirestore(app, …) runs before any getFirestore(app)', firstInit > 0 && (firstGet === -1 || firstInit < firstGet), { firstInit, firstGet });
ok('db is made before the emulator hook and before window.db', firstInit > 0
  && firstInit < code.indexOf('await connectEmulatorsIfLocal({ auth, db, storage })')
  && firstInit < code.indexOf('window.db = db;'));

// Run the region for real with stub SDK functions.
function runRegion(opts) {
  const calls = { init: [], get: 0, warn: [] };
  const app = { name: '[DEFAULT]' };
  const initializeFirestore = (a, settings) => {
    calls.init.push({ app: a, settings });
    if (opts && opts.initThrows) throw new Error('Firestore has already been started');
    return { kind: 'initialized', settings };
  };
  const getFirestore = (a) => { calls.get++; return { kind: 'existing', app: a }; };
  const consoleStub = { warn: (...a) => calls.warn.push(a.join(' ')), log() {}, error() {} };
  // eslint-disable-next-line no-new-func
  const fn = new Function('app', 'initializeFirestore', 'getFirestore', 'console', region + '\nreturn db;');
  const db = fn(app, initializeFirestore, getFirestore, consoleStub);
  return { db, calls, app };
}

{
  let r = null, err = null;
  try { r = runRegion(); } catch (e) { err = e; }
  ok('the db region runs', !err && r, err && err.message);
  if (r) {
    const s = r.calls.init[0] && r.calls.init[0].settings;
    ok('db comes from initializeFirestore on this page\'s app', r.db && r.db.kind === 'initialized' && r.calls.init.length === 1 && r.calls.init[0].app === r.app);
    ok('long polling is forced (same transport as the dashboard)', s && s.experimentalForceLongPolling === true, s);
    ok('auto-detect is not also set (the SDK rejects both together)', s && s.experimentalAutoDetectLongPolling === undefined, s);
    ok('no persistent cache is turned on here (memory cache, as before)', s && s.localCache === undefined, s);
    ok('getFirestore is not called when init works', r.calls.get === 0);
  }
}
{
  let r = null, err = null;
  try { r = runRegion({ initThrows: true }); } catch (e) { err = e; }
  ok('init that throws (Firestore already started) does not break the page', !err && r, err && err.message);
  if (r) {
    ok('…it falls back to the existing instance', r.db && r.db.kind === 'existing' && r.calls.get === 1);
    ok('…and says so in the console', r.calls.warn.length === 1 && /initializeFirestore/.test(r.calls.warn[0]), r.calls.warn);
  }
}

// The dashboard's transport (nbd-auth.js forcing long polling) is run for real by
// offline-safety-2026-10-04 ("long polling kept (iOS transport fix)"), so it is not pinned here.

console.log('CUSTOMER PAGE — no Cloudflare Turnstile');

const html = read('docs/pro/customer.html');
const page = K.parseTags(html);
const TURNSTILE = /challenges\.cloudflare\.com|turnstile|cf-turnstile|public-lead-submit/i;
const pageScripts = page.$$('script[src]').map((t) => t.attrs.src);
ok('customer.html has no <script> that loads Turnstile or the lead-form client (and the query sees the page scripts)',
  pageScripts.length > 10 && !pageScripts.some((u) => TURNSTILE.test(u)), pageScripts.filter((u) => TURNSTILE.test(u)));
ok('customer.html has no Turnstile widget element', page.$$('.cf-turnstile, [data-sitekey]').length === 0);

// Every local script customer.html loads, plus every file a ScriptLoader bundle can pull in
// (the real script-loader.js, run in a vm, read through its live bundle map).
const local = new Set();
const addRef = (ref) => {
  const clean = ref.split('?')[0];
  if (/^https?:/.test(clean)) return;
  let p = clean;
  if (p.startsWith('/')) p = 'docs' + p;
  else p = 'docs/pro/' + p.replace(/^\.\//, '');
  local.add(p);
};
pageScripts.forEach(addRef);
const stubDoc = {
  querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ setAttribute() {}, addEventListener() {} }),
  head: { appendChild() {} }, baseURI: 'https://example.test/pro/customer.html', addEventListener() {},
};
const loaderCtx = K.loadInVm('docs/pro/js/script-loader.js', { document: stubDoc, URL, location: { href: stubDoc.baseURI, hostname: 'example.test' } });
const bundleFiles = Object.values(loaderCtx.ScriptLoader.bundles).reduce((a, b) => a.concat(b), []);
ok('the real ScriptLoader exposes its bundles', bundleFiles.length > 50, bundleFiles.length);
bundleFiles.forEach(addRef);
const missing = [], hits = [];
local.forEach((p) => {
  if (!fs.existsSync(path.join(ROOT, p))) { missing.push(p); return; }
  if (/\/vendor\//.test(p)) return;
  if (TURNSTILE.test(read(p))) hits.push(p);
});
ok('found the scripts the customer page loads', local.size > 50, local.size);
ok('none of them loads Turnstile', hits.length === 0, hits);
// Positive control for that scan: the same pattern does flag the public lead-form client.
ok('…control: the scan would flag public-lead-submit.js', TURNSTILE.test(read('docs/assets/js/public-lead-submit.js')));
// (The old "no remote <script> points at Cloudflare" pin is the parseTags check on pageScripts above.)

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
