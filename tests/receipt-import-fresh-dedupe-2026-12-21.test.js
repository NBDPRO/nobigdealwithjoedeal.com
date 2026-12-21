/**
 * tests/receipt-import-fresh-dedupe-2026-12-21.test.js — CRM sweep J-052.
 *
 * The Home Depot and Lowe's receipt imports skip receipts already imported by
 * reading window.Expenses.list(). That list stays empty until the Expenses
 * view has opened: the Sunday review's "Import Home Depot" button loads the
 * bundle and opens the importer without it, so every receipt showed as new,
 * ticked, and Import saved each one a second time (job costs doubled). A
 * failed expenses read did the same.
 *
 * Both now read the expenses fresh before planning, and stop with a message
 * when the read failed.
 *
 * Zero deps. Run: node tests/receipt-import-fresh-dedupe-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, 'docs', 'pro', 'js', f), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

function boot(expenses) {
  const win = { addEventListener() {}, Expenses: expenses }; win.window = win;
  const ctx = { window: win, document: { addEventListener() {} }, console: { log() {}, warn() {} } };
  vm.createContext(ctx);
  vm.runInContext(read('hd-import.js'), ctx);
  return win.NBDHdImport;
}
// An Expenses module whose list is empty until refresh() has run.
function fakeExpenses(opts) {
  let list = [], failedRead = false;
  return {
    refreshed: 0,
    async refresh() { this.refreshed++; if (opts.fail) { failedRead = true; list = []; } else list = opts.saved.slice(); },
    list() { return list.slice(); },
    loadFailed() { return failedRead; },
  };
}

(async () => {
  const saved = [{ externalRef: 'hd-2026-12-01-1234-TX1' }, { externalRef: 'hd-o-ORD9' }, { note: 'no ref' }];
  {
    const E = fakeExpenses({ saved });
    const H = boot(E);
    ok('control: before a refresh the in-memory list is empty (the Sunday review case)', E.list().length === 0);
    const keys = await H.freshImportedKeys();
    ok('freshImportedKeys reads the expenses first', E.refreshed === 1);
    ok('...and returns the imported receipt keys', Array.isArray(keys) && keys.length === 2 && keys.indexOf('hd-o-ORD9') !== -1, keys);
  }
  {
    const H = boot(fakeExpenses({ fail: true, saved }));
    ok('a failed expenses read returns null (cannot check)', (await H.freshImportedKeys()) === null);
  }
  {
    const H = boot(undefined);
    ok('no Expenses module returns null', (await H.freshImportedKeys()) === null);
    ok('the stop message says nothing was imported', /nothing was imported/.test(H.NOT_CHECKED || ''), H.NOT_CHECKED);
  }

  // Both review steps plan with the fresh keys and stop on null.
  const hd = read('hd-import.js');
  const hr = hd.slice(hd.indexOf('  async function review() {'), hd.indexOf('  async function feedPriceHistory'));
  ok('Home Depot review reads fresh keys, stops on null, and plans with them',
    /const done = await freshImportedKeys\(\);\s*if \(!done\) \{ if \(msg\) msg\.textContent = NOT_CHECKED; return; \}\s*_state\.rows = plan\(summaryText, detailsText, leadsList\(\), _state\.aliases, done\);/.test(hr));
  const lw = read('lowes-import.js');
  const lr = lw.slice(lw.indexOf('  async function review() {'), lw.indexOf('  function renderReview'));
  ok('Lowe\'s review does the same through NBDHdImport', /await H\.freshImportedKeys\(\)/.test(lr) && /if \(!done\)/.test(lr) && /plan\(text, leadsList\(\), _st\.aliases, done\)/.test(lr));
  ok('neither reads the in-memory list on its own any more', !/_state\.rows = plan\(.*importedKeys\(\)\)|_st\.rows = plan\(.*importedKeys\(\)\)/.test(hd + lw));

  const ex = read('expenses.js');
  ok('Expenses marks a failed read and clears it on success',
    /_fetchFailed = true;/.test(ex) && /_fetchFailed = false;/.test(ex) && /loadFailed: function \(\) \{ return _fetchFailed; \}/.test(ex));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
