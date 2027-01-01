/**
 * tests/flat-area-and-units-2026-12-29.test.js
 *
 * A. A roof area typed by hand (docs/pro/js/roof-area-basis.js). Estimates price the
 *    roof's own surface; a flat footprint typed there underprices a steep roof.
 *      1 the module: ask, check against the record, add once, undo, a changed pitch
 *      2 the real estimate builder and Job Templates panel: a tap changes the area once;
 *        an import, an auto-measure and a reopened saved estimate are never offered it;
 *        nothing moves without the tap
 *      3 the labels and the bundle
 * B. Units. price-logic.js holds the one list of units and their spellings.
 *      4 every unit in the catalogs and product data resolves to it
 *      5 a supplier file that says BDNL, the app's own word for a bundle, now prices
 *        per bundle (it was kept with no unit, so it never priced or compared)
 *
 * Every number here is made up. Run: node tests/flat-area-and-units-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const PRO = path.join(ROOT, 'docs', 'pro', 'js');
const read = (f) => fs.readFileSync(path.join(PRO, f), 'utf8');
let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  fails.push(name);
  console.log('  ✗ ' + name + (detail === undefined ? '' : '  (' + JSON.stringify(detail) + ')'));
}
const section = (name) => console.log('\n' + name);

// ── a small fake page, enough for the builder and the templates panel ──
function boot(files, ids) {
  const byId = {}; const listeners = {};
  const el = (tag) => {
    const classes = new Set(); const own = {};
    return {
      tagName: String(tag || 'div').toUpperCase(), id: '', innerHTML: '', textContent: '', value: '', style: {}, dataset: {},
      classList: { add(c) { classes.add(c); }, remove(c) { classes.delete(c); }, contains(c) { return classes.has(c); }, toggle() {} },
      appendChild(ch) { if (ch && ch.id) byId[ch.id] = ch; return ch; }, setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
      addEventListener(t, fn) { (own[t] = own[t] || []).push(fn); }, removeEventListener() {}, _own: own,
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, contains() { return true; }, focus() {}, remove() {},
    };
  };
  const document = {
    head: el('head'), body: el('body'), createElement: el, readyState: 'complete',
    getElementById(id) {
      if (byId[id]) return byId[id];
      if (ids.indexOf(id) === -1) return null;
      const e = el('div'); e.id = id; byId[id] = e; return e;
    },
    querySelector() { return null; }, querySelectorAll() { return []; },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); }, removeEventListener() {}, dispatchEvent() {},
  };
  const store = () => { const d = {}; return { getItem: (k) => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = String(v); }, removeItem: (k) => { delete d[k]; } }; };
  const win = { document, localStorage: store(), sessionStorage: store(), location: { origin: 'https://example.test', hostname: 'example.test', href: '', hash: '', search: '' },
    _leads: [], _estimates: [], addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, showToast() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
    // Made-up costs, built by key so no cost-shaped literal sits here.
    NBDCatalogCosts: { jobItem: () => ['materialCost', 'laborCost'].reduce((o, k) => { o[k] = 10; return o; }, {}), jobItemKeys: () => [], jobRetail: () => null,
      jobRetails: () => ({}), crewDayRates: () => null, readCount: () => 1, hydrate: async () => true, recordJobItems: async () => true, recordJobRetails: async () => true } };
  win.window = win;
  const ctx = Object.assign(win, { navigator: { userAgent: 'node' }, console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, Event: function () {}, CustomEvent: function () {}, CSS: { escape: String }, URL });
  vm.createContext(ctx);
  files.forEach((f) => vm.runInContext(read(f), ctx, { filename: f }));
  return { win, byId, listeners };
}

(async () => {
  section('1. the module');
  const M = boot(['draw-geom.js', 'roof-area-basis.js'], []).win;
  const A = M.NBDRoofArea, factor = M.NBDDrawGeom.pitchFactor;
  const btn = (act, label) => '[' + act + '|' + label + ']';
  {
    const b = {};
    A.typed(b, '2000', 0);
    const ctx = (area, rise, more) => Object.assign({ area, rise, basis: b }, more);
    ok('typed at 8/12: asked, with one button', A.html(A.view(ctx(2000, 8)), btn) === 'Is 2,000 the flat footprint? [slope|Yes, add the 8/12 slope]', A.html(A.view(ctx(2000, 8)), btn));
    ok('typed at 3/12: nothing to say', A.view(ctx(2000, 3)).kind === 'none' && A.html(A.view(ctx(2000, 3)), btn) === '');
    ok('looking changes nothing', JSON.stringify(b) === '{"areaTyped":2000}');
    ok('one tap: 2,000 at 8/12 is 2,404, by the Draw tool\'s own factor', A.apply(ctx(2000, 8)) === 2404 && Math.round(2000 * factor(8)) === 2404);
    ok('it says what it did, and offers only Undo', A.html(A.view(ctx(2404, 8)), btn) === '2,000 flat at 8/12 is 2,404 of roof. [undo|Undo]', A.html(A.view(ctx(2404, 8)), btn));
    ok('a second tap does nothing', A.apply(ctx(2404, 8)) === null);
    A.typed(b, '2404', 2404);   // the box's own change event, after the tap
    ok('the box saying the same number again is not a new area', A.view(ctx(2404, 8)).kind === 'done' && A.apply(ctx(2404, 8)) === null);
    ok('the pitch changes after: said, and worked out from the flat number, never on top', A.view(ctx(2404, 12)).kind === 'stale' && A.apply(ctx(2404, 12)) === Math.round(2000 * Math.SQRT2));
    ok('undo gives the typed number back, and the offer', A.undo(ctx(2828, 12)) === 2000 && A.view(ctx(2000, 12)).kind === 'ask');
    ok('undo with nothing to undo does nothing', A.undo(ctx(2000, 12)) === null);
  }
  {
    const b = {}; A.typed(b, 2000, 0); A.apply({ area: 2000, rise: 8, basis: b });
    ok('an area that came from somewhere else since is not touched', A.view({ area: 3100, rise: 8, basis: b }).kind === 'none' && A.apply({ area: 3100, rise: 8, basis: b }) === null && A.undo({ area: 3100, rise: 8, basis: b }) === null);
    ok('no basis (a saved estimate): nothing', A.view({ area: 2000, rise: 8, basis: {} }).kind === 'none');
    const t = {}; A.typed(t, 2000, 0);
    ok('the measure on the estimate, typed again: nothing', A.view({ area: 2000, rise: 8, basis: t, reportSqft: 2000 }).kind === 'none');
    const lead = { measurementSqft: 2404, measurementPitch: '8/12' };
    const v = A.view({ area: 2000, rise: 8, basis: t, lead });
    ok('close to the flat size of a satellite measure on the customer: the quiet check', v.kind === 'check' && /^This is close to the flat footprint on record \(2,000 SF\)\. At 8\/12 the roof itself is bigger\. \[slope\|Add the 8\/12 slope\]$/.test(A.html(v, btn)), A.html(v, btn));
    ok('the record\'s own footprint is used when it has one', A.view({ area: 2000, rise: 8, basis: t, lead: { measurementSqft: 2404, measurementFootprintSqft: 1990 } }).flat === 1990);
    ok('a typed number that is the satellite roof area itself is left alone', (() => { const x = {}; A.typed(x, 2400, 0); return A.view({ area: 2400, rise: 8, basis: x, lead }).kind === 'none'; })());
    A.typed(t, '', 2000);
    ok('an emptied box forgets', JSON.stringify(t) === '{}' && A.view({ area: 0, rise: 8, basis: t }).kind === 'none');
  }
  ok('without the slope factor loaded it stays quiet', boot(['roof-area-basis.js'], []).win.NBDRoofArea.view({ area: 2000, rise: 8, basis: { areaTyped: 2000 } }).kind === 'none');

  section('2a. the estimate builder');
  const V2 = () => boot(['deposit-rule.js', 'company-profile.js', 'estimate-config.js', 'product-data.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
    'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'customer-estimate-rows.js', 'draw-geom.js', 'roof-area-basis.js', 'estimate-v2-ui.js'], ['v2rawSqft', 'v2areaNote', 'v2pitch']);
  const tapper = (env) => (arg) => { const b = { dataset: { action: 'area-slope', arg }, tagName: 'BUTTON', disabled: false }; b.closest = () => b;
    (env.byId.estV2Modal._own.click || []).forEach((fn) => fn({ type: 'click', target: b, preventDefault() {}, stopPropagation() {} })); };
  {
    const env = V2(), UI = env.win.EstimateV2UI;
    UI.open({});
    const modal = env.byId.estV2Modal, note = () => env.byId.v2areaNote.innerHTML;
    const m = () => UI.getState().measurements;
    const fire = (type, target) => (modal._own[type] || []).forEach((fn) => fn({ type, target: Object.assign({ closest: () => null }, target), preventDefault() {}, stopPropagation() {} }));
    const type = (field, value, ev) => fire(ev || 'input', { type: 'number', dataset: { field }, value: String(value) });
    const tap = tapper(env);
    type('pitch', 8); type('rawSqft', 2000);
    ok('typed 2,000 at 8/12: the area is still 2,000 and the note asks', m().rawSqft === 2000 && /Is 2,000 the flat footprint\?/.test(note()) && /data-action="area-slope" data-arg="slope"/.test(note()), note());
    const before = env.byId.v2areaNote.innerHTML; env.byId.v2areaNote.innerHTML = before + '<!--same-->';
    type('rawSqft', 2000, 'change');
    ok('the box\'s change event does not repaint the button under a finger', /<!--same-->$/.test(note()));
    env.byId.v2areaNote.innerHTML = before;
    tap('slope');
    ok('one tap: 2,404, in the box too', m().rawSqft === 2404 && env.byId.v2rawSqft.value === '2404' && /2,000 flat at 8\/12 is 2,404 of roof/.test(note()), [m().rawSqft, note()]);
    type('rawSqft', 2404, 'change'); tap('slope');
    ok('tapped again, it stays 2,404', m().rawSqft === 2404);
    tap('undo');
    ok('undo: 2,000 again', m().rawSqft === 2000 && env.byId.v2rawSqft.value === '2000');
    UI.applyImportedMeasurements({ rawSqft: 2000, pitch: 8 });
    ok('the same number from a drawing or report: no offer, and a tap does nothing', note() === '' && (tap('slope'), m().rawSqft === 2000), note());
    type('rawSqft', 2100);
    ok('typed over the import: asked again', /Is 2,100/.test(note()));

  }
  {
    const env = V2(), UI = env.win.EstimateV2UI, m = () => UI.getState().measurements, note = () => env.byId.v2areaNote.innerHTML;
    env.win._estimates = [{ id: 'E1', builder: 'v2', raw: 2000, pl: '8/12', wf: 1.15, sq: 23, priceMode: 'line-item', jobMode: 'cash', grandTotal: 1000, rows: [] }];
    UI.open({ estimateId: 'E1' });
    const tap = tapper(env);
    const doc = JSON.stringify(env.win._estimates[0]);
    ok('a saved estimate reopens with its own area and no offer', m().rawSqft === 2000 && UI.getState()._reopenedClean === true && note() === '', [m().rawSqft, UI.getState()._reopenedClean, note()]);
    tap('slope'); tap('undo');
    ok('and cannot be changed from there: still its saved numbers', m().rawSqft === 2000 && UI.getState()._reopenedClean === true && JSON.stringify(env.win._estimates[0]) === doc);
  }

  section('2b. the Job Templates panel');
  {
    const IDS = ['jtModal', 'jtModalBody', 'jtModalFoot', 'jtStepLbl', 'jtUIStyles', 'jtEditModal', 'jtEstName', 'jtLeadSel', 'jtRunTotal', 'jtEditCard', 'jtCreateErr', 'jtArea-rawSqft', 'jtArea-garageSqft'];
    const env = boot(['deposit-rule.js', 'company-profile.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
      'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'job-templates-data.js', 'job-templates.js', 'customer-estimate-rows.js', 'draw-geom.js', 'roof-area-basis.js', 'job-templates-ui.js'], IDS);
    const click = (jtAction, id) => env.listeners.click.forEach((fn) => fn({ target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction, id } }) } }));
    const type = (k, v) => env.listeners.input.forEach((fn) => fn({ target: { dataset: { jtMeas: k }, value: String(v), closest: () => null } }));
    const note = (k) => env.byId['jtArea-' + k].innerHTML;
    const body = () => env.byId.jtModalBody.innerHTML;
    const box = (k) => (new RegExp('data-jt-meas="' + k + '" value="([^"]*)"').exec(body()) || [])[1];
    env.win._leads = [{ id: 'L1', name: 'Test Customer' }];
    env.win.JobTemplatesUI.openPicker({ leadId: 'L1' });
    click('quick-use', 'jt_fr_asphalt_better');
    if (!/data-jt-meas="rawSqft"/.test(body())) click('toggle-meas', '');
    ok('the panel is open with the area box and its label', /Roof area \(sqft, slope included\)/.test(body()) && /id="jtArea-rawSqft"/.test(body()), body().slice(0, 200));
    ok('the starting 2,000 was not typed: no offer', !/flat footprint/.test(body()));
    type('pitch', 9); type('rawSqft', 2000); type('garagePitch', 8); type('garageSqft', 400);
    ok('typed: the house is asked, and the garage says which roof it means', /^Is 2,000 the flat footprint\?/.test(note('rawSqft')) && /^Garage: Is 400/.test(note('garageSqft')), [note('rawSqft'), note('garageSqft')]);
    click('area-slope', 'rawSqft:slope');
    ok('one tap: 2,500 at 9/12', /2,000 flat at 9\/12 is 2,500 of roof/.test(note('rawSqft')), note('rawSqft'));
    click('area-slope', 'rawSqft:slope'); click('toggle-meas', ''); click('toggle-meas', '');
    ok('a second tap and a repaint keep 2,500', box('rawSqft') === '2500' && /2,500 of roof/.test(body()), box('rawSqft'));
    ok('the garage kept its own', /Garage: Is 400/.test(note('garageSqft')));
    click('area-slope', 'rawSqft:undo'); click('toggle-meas', ''); click('toggle-meas', '');
    ok('undo: 2,000', box('rawSqft') === '2000', box('rawSqft'));
    env.win.NBDQuickMeasure = { open: (o) => o.onApply({ rawSqft: 2000, reportSqft: 2000, pitch: 9 }), wasteNote: () => '', reportName: () => 'QuickMeasure' };
    click('import-qm', '');
    await new Promise((r) => setTimeout(r, 5));
    ok('a report with the same number: no offer', !/Is 2,000/.test(body()) && box('rawSqft') === '2000');
  }

  section('3. labels and loading');
  {
    const page = fs.readFileSync(path.join(ROOT, 'docs/pro/dashboard.html'), 'utf8');
    ok('the builder\'s box says slope included', /for="v2rawSqft">Roof surface area \(SF\), slope included</.test(read('estimate-v2-ui.js')));
    ok('the classic builder multiplies by the pitch itself, so its box says flat', /Flat SqFt \(pitch adds slope\)<\/label><input type="number" id="estRawSqft"/.test(page) && /const adj = raw \* pfNum \* wf;/.test(read('estimates.js')));
    const L = boot(['script-loader.js'], []).win.ScriptLoader.bundles.estimates.map((s) => s.split('?')[0]);
    ok('the estimates bundle carries the note and the slope factor', L.includes('js/roof-area-basis.js') && L.includes('js/draw-geom.js'));
    ok('no second slope formula in the note', !/Math\.sqrt|1\.202/.test(read('roof-area-basis.js')));
  }

  section('4. one list of units');
  const P = require('../functions/price-logic.js');
  {
    const seen = {}; const add = (u, from) => { if (u) (seen[u] = seen[u] || new Set()).add(from); };
    const w = boot(['product-data.js', 'estimate-labor-catalog.js', 'estimate-config.js', 'estimate-builder-v2.js', 'estimate-catalog-xactimate.js', 'job-templates-data.js', 'upgrade-library.js', 'price-logic.js'], []).win;
    Object.keys(w.NBD_UNITS).forEach((u) => add(u, 'NBD_UNITS'));
    w.NBD_PRODUCTS.forEach((p) => [p.unit].concat(p.unitOptions || []).forEach((u) => add(u, 'products')));
    ['product-data.js', 'estimate-catalog-xactimate.js', 'job-templates-data.js', 'estimate-builder-v2.js', 'estimate-labor-catalog.js', 'upgrade-library.js', 'job-templates.js', 'supplement-ui.js']
      .forEach((f) => { for (const x of read(f).matchAll(/\bunit"?\s*:\s*(["'])([^"']+)\1/g)) add(x[2], f); });
    // How the buy list says it: a size in front ("10-ft pieces", "4×8 sheets") is a pack, the last word is the unit.
    const word = (u) => (/^\d/.test(u) ? u.split(' ').pop() : u);
    const lost = Object.keys(seen).filter((u) => P.normaliseUom(word(u)) === null && P.NO_PURCHASE_TWIN.indexOf(u) === -1);
    ok('all ' + Object.keys(seen).length + ' unit words in the catalogs and product data resolve to it', Object.keys(seen).length >= 16 && lost.length === 0, lost.map((u) => u + ' in ' + [...seen[u]]));
    const wrong = Object.keys(P.CATALOG_UNIT_OF).filter((u) => { const r = P.normaliseUom(P.CATALOG_UNIT_OF[u]); return !r || r.unit !== u; });
    ok('every catalog unit reads back as the purchase unit it stands for', wrong.length === 0, wrong);
    ok('the browser copy says the same', JSON.stringify(w.NBDPriceLogic.normaliseUom('BDNL')) === JSON.stringify(P.normaliseUom('BDNL')) && !!P.normaliseUom('BDNL'));
  }

  section('5. the mismatch it fixes');
  {
    const pack = { status: 'known', purchaseUnit: 'BDL', catalogUnit: 'SQ', num: 1, den: 3, verified: true };
    const priced = (unit) => {
      const r = P.buildImport([['Item', 'Description', 'Price', 'UOM'], ['A1', 'Test shingle', '10.00', unit]],
        { supplierId: 'abc', docKind: 'price_sheet', docDateOn: '2026-12-01', taxIncluded: false, map: { sku: 0, title: 1, price: 2, unit: 3, per: -1, qty: -1 }, headerRow: 0, nowMs: Date.UTC(2026, 11, 29) });
      const row = r.rows && r.rows[0];
      return { reason: r.reason, unit: row && row.statedUnit, micros: row && P.catalogMicrosFor(Object.assign({ channel: 'csv_import' }, row), { supplierId: 'abc', pack }).micros };
    };
    const a = priced('BUNDLE'), b = priced('BDNL');
    ok('"BUNDLE" was always read: 10.00 a bundle, 3 to a square, is 30.00 a square', a.unit === 'BDL' && a.micros === 30000000, a);
    ok('"BDNL" is read the same', JSON.stringify(b) === JSON.stringify(a), b);
    ok('a word nobody knows still waits for a person', P.normaliseUom('CT') === null && P.normaliseUom('ZZ') === null);
  }

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log('  FAILED: ' + f)); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
