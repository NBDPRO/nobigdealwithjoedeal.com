#!/usr/bin/env node
/**
 * Recommended materials list (2026-10-02, store-price-book plan phase 3).
 * Runs the REAL estimate catalog (estimate-catalog-xactimate.js) + the real
 * materials-list.js in a vm, on a saved-estimate-shaped row set.
 *
 *   A. Only material lines; labor / dumpster / permit lines out.
 *   B. Estimate quantity → purchase quantity, always rounded UP, no waste
 *      added twice (shingles 3 bundles/SQ, synthetic 10 SQ/roll, ice & water
 *      2 SQ/roll, starter ~100 ft, ridge ~25 ft, drip edge 10-ft pieces,
 *      decking 32 SF sheets).
 *   C. Grouped by suggested store; costs add up; the copied text carries NO
 *      prices; everything rendered is escaped; the hub shows the button only
 *      for an estimate with rows.
 *
 * Run: node tests/materials-list-2026-10-02.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFn, parseTags } = require('./lib/src-kit');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
}

const win = { addEventListener() {} }; win.window = win;
const ctx = vm.createContext({ window: win, document: { addEventListener() {} }, console, Math, JSON, Number, String, Array, Object });
vm.runInContext(read('docs/pro/js/estimate-catalog-xactimate.js'), ctx);
vm.runInContext(read('docs/pro/js/materials-list.js'), ctx);
const M = win.NBDMaterials;
ok('the real catalog and the module load', !!(win.NBD_XACT_CATALOG && win.NBD_XACT_CATALOG.find && M));

const row = (code, quantity, unit, materialTotal, desc) => ({ code, quantity, unit, materialTotal, desc: desc || code });
const ROWS = [
  row('LAB TO1', 25.4, 'SQ', 0, 'Tear off'),
  row('RFG 240-GAF-HDZ', 25.4, 'SQ', 2921, 'GAF Timberline HDZ'),
  row('RFG SYN', 23.4, 'SQ', 514.8, 'Synthetic Underlayment'),
  row('RFG IWS', 3.6, 'SQ', 306, 'Ice & Water Shield'),
  row('RFG STRT', 120, 'LF', 222, 'Starter Strip'),
  row('RFG RIDG-ARC', 45, 'LF', 191.25, 'Ridge Cap'),
  row('RFG DRPE-AL', 170, 'LF', 331.5, 'Drip Edge <b>Alu</b>'),
  row('RFG OSB716', 96, 'SF', 120, 'OSB'),
  row('RFG PIPE-LD', 3, 'EA', 90, 'Pipe Boot Lead'),
  row('DSP 30YD', 1, 'EA', 0, 'Dumpster'),
  row('PRM RES-OH', 1, 'EA', 0, 'Permit'),
];
const L = M.buildList(ROWS);
const items = {}; L.groups.forEach((g) => g.items.forEach((i) => { items[i.code] = Object.assign({ store: g.store }, i); }));

console.log('A. material lines only');
ok('labor, dumpster and permit lines are out', !items['LAB TO1'] && !items['DSP 30YD'] && !items['PRM RES-OH']);
ok('every material line is in', Object.keys(items).length === 8, Object.keys(items).join());

console.log('B. purchase quantities');
ok('shingles: 25.4 SQ → 77 bundles (3/SQ, rounded up)', items['RFG 240-GAF-HDZ'].buyQty === 77 && items['RFG 240-GAF-HDZ'].buyUnit === 'bundles');
ok('synthetic: 23.4 SQ → 3 rolls (10 SQ/roll)', items['RFG SYN'].buyQty === 3 && items['RFG SYN'].buyUnit === 'rolls');
ok('ice & water: 3.6 SQ → 2 rolls (2 SQ/roll)', items['RFG IWS'].buyQty === 2);
ok('starter: 120 ft → 2 bundles', items['RFG STRT'].buyQty === 2);
ok('ridge cap: 45 ft → 2 bundles', items['RFG RIDG-ARC'].buyQty === 2);
ok('drip edge: 170 ft → 17 ten-foot pieces', items['RFG DRPE-AL'].buyQty === 17 && items['RFG DRPE-AL'].buyUnit === '10-ft pieces');
ok('decking: 96 SF → 3 sheets', items['RFG OSB716'].buyQty === 3 && items['RFG OSB716'].buyUnit === '4×8 sheets');
ok('pipe boots stay each', items['RFG PIPE-LD'].buyQty === 3 && items['RFG PIPE-LD'].buyUnit === 'EA');
ok('an exact multiple is not bumped (30 SQ synthetic → 3 rolls)', M.buildList([row('RFG SYN', 30, 'SQ', 1)]).groups[0].items[0].buyQty === 3);

console.log('B2. each brand is bought in its own bundles and rolls (2026-12-25)');
const buys = (code, qty, unit) => { const g = M.buildList([row(code, qty, unit, 1)]).groups[0]; return g.items[0].buyQty + ' ' + g.items[0].buyUnit; };
[
  // code, estimate quantity, unit, what to buy
  ['RFG 240-GAF-HDZ', 25, 'SQ', '75 bundles'], ['RFG 240-GAF-NS', 25, 'SQ', '75 bundles'], ['RFG 240-GAF-UHDZ', 25, 'SQ', '75 bundles'],
  ['RFG 240-TAMKO-HERITAGE', 25, 'SQ', '75 bundles'], ['RFG 240-TAMKO-TITAN', 25, 'SQ', '75 bundles'], ['RFG 240-TAMKO-SFFLEX', 25, 'SQ', '75 bundles'],
  ['RFG 240-TAMKO-HAIL', 25, 'SQ', '100 bundles'],
  ['RFG SYN-GAF-FB', 28, 'SQ', '3 rolls'], ['RFG SYN-GAF-TP', 28, 'SQ', '3 rolls'], ['RFG SYN-GAF-DA', 28, 'SQ', '3 rolls'],
  ['RFG SYN-TAMKO', 28, 'SQ', '4 rolls'], ['RFG SYN-TAMKO-PLUS', 28, 'SQ', '4 rolls'],
  ['RFG IWS-GAF-WW', 28, 'SQ', '14 rolls'], ['RFG IWS-GAF-SG', 28, 'SQ', '14 rolls'],
  ['RFG IWS-TAMKO', 28, 'SQ', '17 rolls'], ['RFG IWS-TAMKO-FC', 28, 'SQ', '17 rolls'],
  ['RFG STRT-GAF', 240, 'LF', '2 bundles'], ['RFG STRT-TAMKO', 240, 'LF', '3 bundles'],
  ['RFG RIDG-GAF', 100, 'LF', '4 bundles'], ['RFG RIDG-GAF-TT', 100, 'LF', '5 bundles'], ['RFG RIDG-TAMKO', 99, 'LF', '3 bundles'], ['RFG RIDG-TAMKO-PL', 99, 'LF', '3 bundles'],
  ['CUP IWS-E', 130, 'LF', '3 rolls'], ['CUP DRPE', 95, 'LF', '10 10-ft pieces'], ['RFG STPF-AL', 101, 'EA', '2 boxes'], ['RFG CAP-P', 2500, 'EA', '2 boxes'],
].forEach(([code, qty, unit, want]) => ok(code + ': ' + qty + ' ' + unit + ' → ' + want, buys(code, qty, unit) === want, buys(code, qty, unit)));
ok('a line saved in another unit than the catalog keeps its own quantity', buys('RFG 240-GAF-HDZ', 2500, 'SF') === '2500 SF', buys('RFG 240-GAF-HDZ', 2500, 'SF'));
const PRODUCTS = vm.runInNewContext(read('docs/pro/js/product-data.js') + '\n;window.NBD_PRODUCTS', { window: {}, console: { log() {} } });
const covers = (id) => PRODUCTS.find((x) => x.id === id).coverage;
ok('the product library agrees with the list on HailGuard, TAMKO synthetic and ice & water',
  covers('shingle_014').bundlesPerSq === 4 && covers('under_007').sqPerRoll === 9.06 && covers('under_008').sqPerRoll === 1.74);


console.log('C. stores, totals, text');
ok('roof system → the distributor; metal and sundries → Home Depot',
  items['RFG 240-GAF-HDZ'].store === M.DISTRIBUTOR && items['RFG SYN'].store === M.DISTRIBUTOR && items['RFG DRPE-AL'].store === M.HOME_DEPOT && items['RFG PIPE-LD'].store === M.HOME_DEPOT);
ok('distributor group comes first', L.groups[0].store === M.DISTRIBUTOR);
ok('total = sum of the lines’ assumed material cost', L.total === 4696.55, String(L.total));
ok('no supplier is named for the company', M.DISTRIBUTOR === 'Your roofing distributor' && !/gulf/i.test(JSON.stringify(L)));
const text = M.toText(L, 'Materials — Test');
ok('the copied list has quantities and stores but NO prices', /77 bundles — GAF Timberline HDZ/.test(text) && /Home Depot:/.test(text) && !/\$/.test(text));
const src = read('docs/pro/js/materials-list.js');
ok('every value painted into the modal goes through esc()', /esc\(i\.name\)/.test(src) && /esc\(i\.buyQty\)/.test(src) && /esc\(g\.store\)/.test(src) && /esc\(title\)/.test(src));
const hub = read('docs/pro/js/customer-estimate-hub.js');
ok('the hub shows 🧾 Materials only for an estimate with rows', /Array\.isArray\(est\.rows\) && est\.rows\.length && window\.NBDMaterials \? '<button type="button" class="ceh-btn" data-ceh-act="materials"/.test(hub) && /case 'materials':/.test(hub));
const dash = read('docs/pro/dashboard.html');
ok('dashboard loads materials-list.js before the hub, plus its CSS', dash.indexOf('js/materials-list.js?v=') > 0 && dash.indexOf('js/materials-list.js?v=') < dash.indexOf('js/customer-estimate-hub.js?v=') && !!parseTags(dash).$('link[href^="css/materials-list.css"]'));

console.log('D. the catalog loads first, so a list opened early is not all "SQ, Home Depot"');
const PL = require('../docs/pro/js/production-logic.js');
ok('the order screen lists no Gulfeagle, and Joe’s suppliers', !PL.STORES.some((x) => /gulf/i.test(x)) && ['ABC Supply', 'SRS Distribution', 'QXO (Beacon)', 'Modern Builders Supply'].every((x) => PL.STORES.includes(x)));
const orderForm = vm.runInNewContext('(' + sliceFn(read('docs/pro/js/production.js'), 'orderForm') + ')', { P: () => PL, esc: String, todayYmd: () => '2026-12-25', Array });
ok('an order saved with a store no longer listed keeps it in the picker', orderForm({ id: 'o1', store: 'Old Supply' }).includes('<option selected>Old Supply</option>') && !orderForm({ id: 'o1', store: 'ABC Supply' }).includes('Old Supply'));
ok('an order waits for the catalog before it saves the list', /await window\.NBDMaterials\.ready\(\)\)\) return; input\.items = materialsFromEstimate/.test(read('docs/pro/js/production.js')));
(async () => {
  const mk = (loads) => {
    const added = [], toasts = [];
    const w = { addEventListener() {}, showToast: (m) => toasts.push(m) }; w.window = w;
    const el = () => ({ set innerHTML(v) { this.html = v; } });
    const c = vm.createContext({ window: w, document: { addEventListener() {}, getElementById: () => null, createElement: el, body: { appendChild: (n) => added.push(n) } }, console: { log() {} }, Math, JSON, Number, String, Array, Object, Promise });
    w.ScriptLoader = { loadBundle: async (n) => { if (loads && n === 'estimates') vm.runInContext(read('docs/pro/js/estimate-catalog-xactimate.js'), c); } };
    vm.runInContext(read('docs/pro/js/materials-list.js'), c);
    return { w, added, toasts };
  };
  const good = mk(true); await good.w.NBDMaterials.open({ rows: ROWS }, null);
  ok('opened before the estimate tools: it loads them, then shows 77 bundles', good.added.length === 1 && /77 <span>bundles/.test(good.added[0].html), good.added[0] && good.added[0].html.slice(0, 200));
  const bad = mk(false); await bad.w.NBDMaterials.open({ rows: ROWS }, null);
  ok('when they cannot load it says so and shows no wrong list', bad.added.length === 0 && /could not load/.test(bad.toasts[0] || ''));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
})();
