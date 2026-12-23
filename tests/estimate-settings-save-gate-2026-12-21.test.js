/**
 * tests/estimate-settings-save-gate-2026-12-21.test.js — J-006 sweep SWP-006.
 *
 * Settings → Estimates showed the HTML's factory numbers (880 Beyond, 10%
 * profit) until the lazy engine bundle painted the saved ones, with Save All
 * already live; on a fresh device the per-user restore could land after that.
 * A Save in the window wrote the factory numbers over the saved ones. Save All
 * and Reset now stay off until the device half is painted AND the restore has
 * finished. Runs the real gate code out of dashboard-bootstrap.module.js.
 *
 * Run: node tests/estimate-settings-save-gate-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function ok(name, cond) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name); } }

const SRC = fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js/dashboard-bootstrap.module.js'), 'utf8');
const a = SRC.indexOf('  let _estDevicePainted = false;');
const b = SRC.indexOf('\n  }\n', SRC.indexOf('  function _runEstimateSettingsRestore() {'));
const GATE = SRC.slice(a, b + 4);

function el() { return { disabled: true, hidden: false, textContent: '' }; }
function make(restore) {
  const els = { v2saveAll: el(), v2resetAll: el(), 'v2load-msg': el() };
  const sb = { document: { getElementById: (id) => els[id] || null }, Promise, restore };
  vm.createContext(sb);
  vm.runInContext('var _hydrateEstimateSettingsFromFirestore = function () { return restore(); };\n' + GATE
    + '\nglobalThis.api = { ready: _estSaveReady, sync: _syncEstSaveGate, run: _runEstimateSettingsRestore,'
    + ' paint: function () { _estDevicePainted = true; _syncEstSaveGate(); } };', sb);
  return { api: sb.api, els };
}

(async () => {
  console.log('\nSWP-006 — Save All waits for the saved settings');
  let t = make(() => Promise.resolve(undefined));
  t.api.sync();
  ok('before anything: Save All and Reset are off, loading line shows',
    t.els.v2saveAll.disabled && t.els.v2resetAll.disabled && !t.els['v2load-msg'].hidden);
  t.api.paint();
  ok('painted but the restore has not finished: still off', t.els.v2saveAll.disabled && !t.api.ready());
  await t.api.run();
  ok('painted and restored: on, loading line hidden', !t.els.v2saveAll.disabled && !t.els.v2resetAll.disabled && t.els['v2load-msg'].hidden);

  t = make(() => Promise.resolve(undefined));
  await t.api.run();
  ok('restored but the panel never painted (engine bundle still loading): off', t.els.v2saveAll.disabled);

  t = make(() => Promise.resolve('failed'));
  t.api.paint();
  await t.api.run();
  ok('restore failed: off, and the line says the numbers are defaults',
    t.els.v2saveAll.disabled && /did not load/.test(t.els['v2load-msg'].textContent));

  t = make(() => Promise.reject(new Error('offline')));
  t.api.paint();
  await t.api.run();
  ok('restore threw: treated as failed, off', t.els.v2saveAll.disabled && !t.api.ready());

  t = make(() => Promise.resolve('unpainted'));
  t.api.paint();
  await t.api.run();
  ok('restored while the rep was typing (screen still old): off until repainted', t.els.v2saveAll.disabled);
  t.api.paint();
  ok('…and on after the repaint', !t.els.v2saveAll.disabled);

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
