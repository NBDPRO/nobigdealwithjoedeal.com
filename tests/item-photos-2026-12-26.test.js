/**
 * tests/item-photos-2026-12-26.test.js
 *
 * Item photos (J-079): docs/pro/js/item-photos.js (which picture sits beside an item) and
 * docs/pro/js/item-photos-bulk.js (which product a picture file belongs to).
 *
 *   - every item the CRM ships gets a drawing of its own kind, never a wrong or empty one
 *   - a photo shows only for the product a code is linked to, and never when two products claim it
 *   - a batch ticks a file only when it is sure, and never replaces a photo by surprise
 *   - both files stay behind supplierPricing, inside the CRM, with the page's own rules (CSP)
 *
 * Made-up products; every item number carries TEST.
 * Run: node tests/item-photos-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const P = require('../docs/pro/js/item-photos.js');
const B = require('../docs/pro/js/item-photos-bulk.js');
const L = require('../functions/price-logic.js');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

console.log('\nWhich drawing');
{
  const kind = (name, code, category) => P.kindOf({ name, code, category });
  const want = { 'GAF Timberline HDZ': 'shingle', 'TAMKO Synthetic Guard Underlayment': 'roll', 'TAMKO Moisture Guard Ice & Water': 'icewater', 'Plywood Decking Replacement': 'sheet', 'James Hardie HardiePlank Fiber Cement': 'siding',
    'Roof Cement / Mastic': 'bucket', 'Drip Edge Aluminum': 'dripedge', 'Pipe Boot Flashing': 'pipeboot', 'Step Flashing Aluminum': 'flashing', 'Coil Nails (Pneumatic)': 'nails', 'Aluminum Trim Coil — 24 in x 50 ft': 'coil', 'Ridge Vent Aluminum': 'ridgevent',
    'Ridge Cap Shingles': 'ridgecap', 'Box Vent / Static Louver': 'boxvent', 'Turbine Vent': 'turbine', 'Gutter Guard Standard Mesh': 'guard', 'Splash Block (Concrete)': 'splash', 'Magnetic Nail Sweep': 'magnet', 'Dumpster 20-Yard': 'dumpster',
    'Residential Permit — OH County': 'paper', 'Install Shingles (Labor Only)': 'labor', 'Metal Roof Screws with Neoprene Washer': 'nails' };
  const wrong = Object.keys(want).filter((n) => kind(n) !== want[n]).map((n) => n + ' -> ' + kind(n));
  ok('common items get the drawing a roofer would expect', wrong.length === 0, wrong);
  ok('a name that says nothing falls back to its code, then its category, then a box', kind('Thing', 'LAB XYZ') === 'labor' && kind('Thing', '', 'gutters') === 'gutter' && kind('Thing') === 'box' && kind() === 'box');
  ok('every rule and fallback names a drawing that exists', Object.keys(P.ART).every((k) => P.ART[k].length === 2) && !/undefined/.test(P.art({ name: 'x' })) && P.svg('nope') === P.svg('box'));
  ok('a drawing is hidden from screen readers (the name is right beside it)', /aria-hidden="true"/.test(P.art({ name: 'Drip Edge' })));
  // The real shipped catalog: nothing in the library or a template may land on the plain box unless listed here.
  const w = { addEventListener() {}, console: { log() {}, warn() {}, error() {} }, document: { addEventListener() {}, querySelector: () => null, readyState: 'complete' }, localStorage: { getItem: () => null }, setTimeout() {}, location: { hostname: 'x', pathname: '/' } };
  w.window = w;
  vm.createContext(w);
  ['product-data', 'roofivent-catalog', 'estimate-config', 'estimate-labor-catalog', 'estimate-builder-v2', 'roof-systems', 'estimate-catalog-xactimate', 'job-templates-shared', 'job-templates-data', 'job-templates'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f + '.js'), w));
  const boxed = Array.from(w.NBD_PRODUCTS).filter((p) => P.kindOf(p) === 'box').map((p) => p.name);
  ok('all ' + w.NBD_PRODUCTS.length + ' built-in products have a drawing of their own kind', w.NBD_PRODUCTS.length > 200 && boxed.length === 0, boxed);
  const codes = {};
  Array.from(w.JobTemplates.list()).forEach((t) => Array.from(t.items || []).forEach((i) => { if (i.code) codes[i.code] = w.NBD_XACT_CATALOG.find(i.code); }));
  const tpl = Object.keys(codes).filter((c) => P.kindOf({ code: c, name: (codes[c] || {}).name }) === 'box');
  ok('every catalog line in the built-in job templates has one too', Object.keys(codes).length > 100 && tpl.length === 0, tpl);
  const ids = Array.from(w.NBD_PRODUCTS).map((p) => p.id), lost = Object.keys(P.PICTURE_OF).filter((c) => ids.indexOf(P.PICTURE_OF[c]) === -1 || !w.NBD_XACT_CATALOG.find(c));
  ok('the picture list names real codes and real products', lost.length === 0, lost);
  const starter = L.lineCodeMap([]);
  ok('and never repeats a code the price links already cover', Object.keys(P.PICTURE_OF).every((c) => !starter[c]));
}

console.log('\nWhich photo');
{
  const links = [{ id: 'shingle_001', photo: { path: 'product-photos/co/shingle_001/a.webp' } }, { id: 'gutter_008', photo: { path: 'product-photos/co/gutter_008/b.webp' } }, { id: 'flash_003', photo: null },
    { id: 'pX', photo: { path: 'product-photos/co/pX/c.webp' }, estimateCodesSet: true, estimateCodes: ['RFG 240-IKO'] }];
  const by = P.photosByProduct(links), map = L.lineCodeMap(links), at = (code) => P.pathFor({ code }, by, map);
  ok('a line shows the photo of the product its code is linked to', at('RFG 240-GAF-HDZ') === 'product-photos/co/shingle_001/a.webp');
  ok('a linked product with no photo shows none', at('RFG DRPE-AL') === null);
  ok('two products claiming one code show neither photo', map['RFG 240-IKO'] === null && at('RFG 240-IKO') === null);
  ok('a part the price links leave out can still borrow a picture', at('GTR SPLASH') === 'product-photos/co/gutter_008/b.webp');
  ok('an unknown code, a labor line and a line with no code show none', at('ZZZ 1') === null && at('LAB MOB') === null && P.pathFor({}, by, map) === null && at('constructor') === null);
  ok('a product is looked up by its own id first', P.pathFor({ productId: 'pX', code: 'RFG 240-GAF-HDZ' }, by, map) === 'product-photos/co/pX/c.webp');
}

console.log('\nWhich product a picture file belongs to');
{
  const products = [
    { id: 'p_hdz', name: 'Exampleton HDZ Shingles', brand: 'Exampleton', numbers: ['TEST-656431', '00012345'] },
    { id: 'p_drip', name: 'Drip Edge Aluminum', brand: '', numbers: ['TESTDE10'] },
    { id: 'p_drip2', name: 'Drip Edge Copper', brand: '', numbers: ['TESTDE11', 'TEST-SHARED1'] },
    { id: 'p_boot', name: 'Pipe Boot', brand: 'Sampleton', numbers: ['TEST-SHARED1', 'A1'] },
  ];
  const ix = B.index(products), m = (n) => B.matchFile(n, ix);
  ok('the item number, however it is written', ['TEST-656431.jpg', 'test 656431.JPG', 'charcoal_TEST-656431_main.webp', '00012345.png'].every((n) => { const r = m(n); return r.productId === 'p_hdz' && r.how === 'number'; }), m('test 656431.JPG'));
  ok('the product id', m('p_boot.webp').productId === 'p_boot' && m('p_boot.webp').how === 'number');
  ok('a number two products share is left to the person', m('TEST-SHARED1.jpg').productId === null && m('TEST-SHARED1.jpg').how === 'many');
  ok('a two-letter number is never enough', m('A1.jpg').how === 'none');
  ok('the whole name', m('Drip Edge Copper.jpg').productId === 'p_drip2' && m('drip-edge-copper (1).jpg').how === 'name');
  ok('part of a name is only a guess', m('exampleton shingles.jpg').how === 'maybe', m('exampleton shingles.jpg'));
  ok('words that fit two products equally are left to the person', m('drip edge.jpg').productId === null && m('drip edge.jpg').how === 'many', m('drip edge.jpg'));
  ok('a camera name matches nothing', m('IMG_20261226.jpg').how === 'none' && m('photo.jpg').how === 'none');
  const plan = B.plan([{ name: 'TESTDE10.jpg' }, { name: 'Drip Edge Aluminum.jpg' }, { name: 'p_boot.jpg' }, { name: 'exampleton shingles.jpg' }, { name: 'IMG_1.jpg' }], products, { p_boot: 'x' });
  ok('a sure match is ticked', plan[0].on === true);
  ok('a second file for the same product is not', plan[1].on === false && plan[1].twice === true);
  ok('a product that has a photo is not, and says so', plan[2].on === false && plan[2].has === true);
  ok('a guess is not, and neither is no match', plan[3].on === false && plan[3].productId === 'p_hdz' && plan[4].on === false && plan[4].productId === null);
}

async function tooEarly() {
  console.log('\nA read that comes too early in a page load');
  const src = read('docs/pro/js/item-photos.js');
  const page = async (answers) => {
    let reads = 0, waits = [];
    const mk = () => { const kids = []; return { isConnected: true, className: '', _ipx: { code: 'GTR SPLASH', productId: '' }, setAttribute(k, v) { this[k] = v; }, appendChild(x) { kids.push(x); }, querySelector: () => kids[0] || null, kids }; };
    const el = mk(), body = { querySelectorAll: () => [] };
    const w = { document: { body, createElement: mk, querySelectorAll: () => [el], querySelector: () => null }, addEventListener() {},
      NBDPriceLogic: { lineCodeMap: () => ({}) }, NBDPriceLedger: { enabled: () => true, companyKey: () => 'co', paintPhotos: () => Promise.resolve(), photoLinks: () => { const a = answers[Math.min(reads++, answers.length - 1)]; return a instanceof Error ? Promise.reject(a) : Promise.resolve(a); } } };
    new Function('window', 'globalThis', 'document', 'MutationObserver', 'setTimeout', 'console', 'module', 'self', src).call(w, w, w, w.document, function () { this.observe = () => {}; }, (f) => { waits.push(f); }, { warn() {} }, undefined, w);
    w.NBDItemPhotos.refresh();
    const tick = async () => { for (let i = 0; i < 8; i++) await null; };
    await tick();
    while (waits.length) { waits.shift()(); await tick(); }
    return { reads, shown: el.kids.length && el.kids[0]['data-prl-photo'] };
  };
  const good = [{ id: 'gutter_008', photo: { path: 'product-photos/co/gutter_008/b.webp' } }];
  let r = await page([[], good]);
  ok('an empty first read is looked at again, and the photo then shows', r.shown === good[0].photo.path && r.reads === 2, r);
  r = await page([new Error('permission-denied'), good]);
  ok('so is one that failed', r.shown === good[0].photo.path && r.reads === 2, r);
  r = await page([good]);
  ok('a good first read is not repeated', r.shown === good[0].photo.path && r.reads === 1, r);
  r = await page([[]]);
  ok('a company with no photos is asked four times, then left alone', !r.shown && r.reads === 4, r);
  ok('the shared read does not keep an empty answer either', /if \(!l\.length && linksCache === mine\) linksCache = null/.test(read('docs/pro/js/price-ledger.js')));
}

console.log('\nThe page\'s own rules');
{
  const a = read('docs/pro/js/item-photos.js'), b = read('docs/pro/js/item-photos-bulk.js'), css = read('docs/pro/css/item-photos.css'), pl = read('docs/pro/js/price-ledger.js'), fn = read('functions/price-ledger.js');
  // That the files load only with the supplierPricing flag is pinned in dark-features-lazy-2026-11-08.
  ok('no inline handler and no inline style', !/\son\w+="/.test(a + b) && !/style="/.test(a + b));
  ok('no outside picture address: nothing is hotlinked', !/https?:\/\//.test(a + b + css));
  ok('photos are saved through the one server path, never straight to Storage', /PL\(\)\.savePhoto\('product'/.test(b) && !/uploadBytes|firebase-storage/.test(a + b));
  ok('only the owner or an admin gets the batch screen', /!PL\(\)\.canSave\(\)/.test(b));
  ok('the old orange is not back', !/E8720C|F08030/i.test(a + b + css));
  ok('photos load a few at a time and only near the screen', /IntersectionObserver/.test(pl) && /photoBusy < 4/.test(pl));
  ok('a phone photo is made smaller before it is sent', /file = await shrinkPhoto\(file\)/.test(pl));
  // The Product Library can be on screen before the batch file arrives: it says so, and the bar draws its button.
  const told = [], w2 = { document: { addEventListener() {} }, dispatchEvent: (e) => told.push([e.type, !!w2.NBDItemPhotosBulk]) };
  new Function('window', 'document', 'CustomEvent', 'module', b)(w2, w2.document, function (t) { this.type = t; }, undefined);
  ok('the batch screen says when it is ready, once it can be opened', JSON.stringify(told) === '[["nbd:item-photos-ready",true]]', told);
  ok('and the Product Library then draws its Add photos button', /addEventListener\('nbd:item-photos-ready', redraw\)/.test(read('docs/pro/js/product-catalog.js')));
  const lim = /'priceLedgerSavePhoto', (\d+), 3_600_000/.exec(fn);
  ok('the hourly limit lets a whole library through', lim && Number(lim[1]) >= 700, lim && lim[1]);
}

tooEarly().then(() => {
  console.log('\nitem photos: ' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
}).catch((e) => { console.error(e); process.exit(1); });
