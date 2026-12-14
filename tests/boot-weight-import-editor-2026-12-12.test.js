/**
 * tests/boot-weight-import-editor-2026-12-12.test.js
 *
 * Boot weight (CRM live test PR, 2026-12-12): two files that do nothing
 * before a tap left the startup path, so both pages fit their shipped-byte
 * ceilings (tests/dashboard-boot-budget-2026-10-03.test.js) without a raise.
 *
 *   - dashboard.html: js/data-import.js (the CSV importer) is the lazy
 *     'leadimport' bundle. dashboard-actions.js's openers IIFE holds the
 *     window.openLeadImport stub: load, then call the importer's own function.
 *   - customer.html: js/photo-editor.js loads on the first photo tap.
 *     customer-photo-report-lazy.js holds a window.NBDPhotoEditor stand-in
 *     whose open() loads the file and forwards every argument.
 *
 * Both run here from the real files, in a vm with a fake ScriptLoader.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '  -- ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : '')); }
}
const tick = () => new Promise((r) => setImmediate(r));

const DASH = read('docs/pro/dashboard.html');
const CUST = read('docs/pro/customer.html');
const ACTIONS = read('docs/pro/js/dashboard-actions.js');
const LAZY = read('docs/pro/js/customer-photo-report-lazy.js');

// The openers IIFE (the same slice tests/lazy-onboarding-tour-2026-11-08.test.js runs).
const at = ACTIONS.indexOf('\nfunction restartOnboardingTour()');
const iifeStart = ACTIONS.lastIndexOf('\n(function () {\n', at);
const iifeEnd = ACTIONS.indexOf('\n})();\n', at);
const OPENERS = at > 0 && iifeStart > 0 && iifeEnd > at ? ACTIONS.slice(iifeStart + 1, iifeEnd + 6) : '';

function runOpeners(opts) {
  opts = opts || {};
  const loads = [], toasts = [];
  const w = {};
  if (opts.pre) w.openLeadImport = opts.pre;
  if (opts.loader !== false) {
    w.ScriptLoader = {
      bundles: {},
      loadBundle(name) { loads.push(name); if (opts.onLoad) opts.onLoad(w); return Promise.resolve(); },
    };
  }
  // A returning rep (tour done, no force flag), so the tour bundle stays unfetched.
  const ls = { getItem: (k) => (k === 'nbd-onboarding-complete' ? '1' : null), setItem() {}, removeItem() {} };
  const ctx = { window: w, localStorage: ls, console, showToast: (m, t) => toasts.push([m, t]) };
  vm.createContext(ctx);
  vm.runInContext(OPENERS, ctx, { filename: 'dashboard-actions.js (openers IIFE)' });
  return { w, loads, toasts };
}

function runLazy(opts) {
  opts = opts || {};
  const loads = [], toasts = [];
  const w = { location: { hash: '' } };
  if (opts.pre) w.NBDPhotoEditor = opts.pre;
  if (opts.loader !== false) {
    w.ScriptLoader = {
      bundles: {},
      loadBundle() { return Promise.resolve(); },
      load(src) { loads.push(src); if (opts.onLoad) opts.onLoad(w); return Promise.resolve(); },
    };
  }
  const ctx = { window: w, console, showToast: (m, t) => toasts.push([m, t]) };
  vm.createContext(ctx);
  vm.runInContext(LAZY, ctx, { filename: 'customer-photo-report-lazy.js' });
  return { w, loads, toasts };
}

(async function main() {
  console.log('\nDASHBOARD: the CSV importer loads on the first Import tap');
  ok('dashboard.html no longer carries data-import.js as a boot tag', DASH.indexOf('src="js/data-import.js') === -1);
  ok('control: the openers IIFE is found in dashboard-actions.js', /openLeadImport/.test(OPENERS), OPENERS.length);
  {
    const r = runOpeners();
    ok('window.openLeadImport is a function at boot (the Import buttons dispatch it by name)', typeof r.w.openLeadImport === 'function');
    ok('nothing is fetched at boot', r.loads.length === 0, r.loads);
  }
  {
    const got = [];
    const r = runOpeners({ onLoad: (w) => { w.openLeadImport = function () { got.push([].slice.call(arguments)); }; } });
    await r.w.openLeadImport('a');
    ok('a tap registers the leadimport bundle as data-import.js alone',
      JSON.stringify(r.w.ScriptLoader.bundles.leadimport || []).match(/^\["js\/data-import\.js\?v=\d+"\]$/), r.w.ScriptLoader.bundles.leadimport);
    ok('…loads it, then calls the importer it installed, with the arguments', r.loads.join() === 'leadimport' && got.length === 1 && got[0][0] === 'a', { loads: r.loads, got });
    ok('…and says nothing (no toast)', r.toasts.length === 0, r.toasts);
  }
  {
    const r = runOpeners();
    await r.w.openLeadImport();
    ok('a failed fetch (the stub still in place) says so and does not loop', r.loads.length === 1 && r.toasts.length === 1 && r.toasts[0][1] === 'error', { loads: r.loads, toasts: r.toasts });
  }
  {
    const sample = function () {};
    const r = runOpeners({ pre: sample });
    ok('an openLeadImport already on the page (the sample account) is never replaced', r.w.openLeadImport === sample);
  }

  console.log('\nCUSTOMER: the photo editor loads on the first photo tap');
  ok('customer.html no longer carries photo-editor.js as a boot tag', CUST.indexOf('src="js/photo-editor.js') === -1);
  ok('customer.html carries the stand-in file as a deferred tag', /<script defer src="js\/customer-photo-report-lazy\.js\?v=\d+"><\/script>/.test(CUST));
  {
    const r = runLazy();
    const ed = r.w.NBDPhotoEditor;
    ok('window.NBDPhotoEditor exists at boot, with open and close', !!ed && typeof ed.open === 'function' && typeof ed.close === 'function');
    ok('nothing is fetched at boot', r.loads.length === 0, r.loads);
  }
  {
    const got = [];
    const r = runLazy({ onLoad: (w) => { w.NBDPhotoEditor = { open: function () { got.push([].slice.call(arguments)); }, close() {} }; } });
    await r.w.NBDPhotoEditor.open('https://x/p.jpg', 'p1', 'lead1', { id: 'p1' }, [{ id: 'p1' }]);
    ok('open() loads photo-editor.js', r.loads.length === 1 && /^js\/photo-editor\.js\?v=\d+$/.test(r.loads[0]), r.loads);
    ok('…then forwards all five arguments to the real editor', got.length === 1 && got[0].length === 5 && got[0][1] === 'p1' && got[0][2] === 'lead1', got);
  }
  {
    const r = runLazy();
    await r.w.NBDPhotoEditor.open('https://x/p.jpg', 'p1', 'lead1');
    await tick();
    ok('a failed fetch says so in a toast and does not loop', r.loads.length === 1 && r.toasts.length === 1 && r.toasts[0][1] === 'error', { loads: r.loads, toasts: r.toasts });
    let threw = null;
    try { r.w.NBDPhotoEditor.close(); } catch (e) { threw = e; }
    ok('close() before the editor exists is a no-op', !threw);
  }
  {
    const real = { open() {}, close() {} };
    const r = runLazy({ pre: real });
    ok('an editor already on the page is never replaced', r.w.NBDPhotoEditor === real);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
