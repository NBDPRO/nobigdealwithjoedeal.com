/**
 * tests/roof-systems-2026-12-22.test.js — GAF or TAMKO, and Joe's lineup.
 *
 * Joe, 2026-12-22: "I don't want templates to be locked to gaf when I also
 * offer Tamko", "hd is no longer a GAF line. Only HDZ, UHDZ, and NS", and "GAF
 * UHDZ is now class 4. It's my class 4 offer from GAF." He has corrected the
 * lineup many times, so this file fails if a retired GAF line or a wrong
 * Class 4 claim comes back into the lineup, a picker, a template or a quote.
 *
 * Runs the real files: roof-systems.js, the catalog, the job templates and
 * their screen, the V2 builder, close-board.js and tenant-rules.js.
 * Run: node tests/roof-systems-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

function world(platform) {
  const listeners = {}, byId = {};
  const el = (id) => ({
    id: id || '', tagName: 'DIV', innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, disabled: false, checked: false,
    classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
    appendChild(c) { return c; }, setAttribute() {}, getAttribute() { return null; }, addEventListener() {}, removeEventListener() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {}, remove() {}, setSelectionRange() {},
  });
  const document = {
    head: el(), body: el(), createElement: () => el(),
    getElementById: (id) => (/^jt/.test(id) ? (byId[id] = byId[id] || el(id)) : null),
    querySelector: () => null, querySelectorAll: () => [],
    addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, removeEventListener() {},
  };
  const store = {};
  const storage = { getItem: (k) => (k in store ? store[k] : null), setItem(k, v) { store[k] = String(v); }, removeItem(k) { delete store[k]; } };
  const win = {
    document, localStorage: storage, sessionStorage: storage, location: { origin: 'https://example.test', hostname: 'example.test', href: '' },
    showToast() {}, addEventListener() {}, _estimates: [], _leads: [],
  };
  win.window = win;
  if (platform === false) {
    win._userClaims = { companyId: 'someOtherCompany' };
    win._companyProfile = { brand: { legalName: 'Oak Roofing LLC' } };
  }
  const box = vm.createContext({
    window: win, document, localStorage: storage, sessionStorage: storage, location: win.location, navigator: { userAgent: 'node' },
    console: { log() {}, warn() {}, error() {}, info() {}, debug() {} }, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    Date, Math, JSON, Promise, Intl, CSS: { escape: String },
  });
  ['tenant-rules.js', 'estimate-config.js', 'product-data.js', 'roofivent-catalog.js', 'estimate-labor-catalog.js', 'estimate-builder-v2.js',
    'roof-systems.js', 'estimate-catalog-xactimate.js', 'estimate-logic-engine.js', 'customer-estimate-rows.js', 'deposit-rule.js',
    'estimate-scope-standard.js', 'estimate-finalization.js', 'estimate-v2-ui.js', 'job-templates-data.js', 'job-templates.js', 'job-templates-ui.js',
    'materials-list.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), box, { filename: f }));
  if (platform === false) win.NBDTenantRules.isPlatformTenant = () => false;
  win.click = (action, id) => (listeners.click || []).forEach((f) => f({ target: { closest: () => ({ tagName: 'BUTTON', dataset: { jtAction: action, id } }) }, preventDefault() {}, stopPropagation() {} }));
  win.input = (target) => (listeners.input || []).forEach((f) => f({ target }));
  return win;
}

const W = world(true);
const RS = W.NBDRoofSystems, CAT = W.NBD_XACT_CATALOG;
const nameOf = (c) => (CAT.byCode[c] || {}).name;
const T4 = ['good', 'better', 'best', 'beyond'];

console.log('\nThe lineup is Joe\'s');
const shingles = (b) => T4.map((t) => nameOf(RS.codeFor('shingle', t, b)));
ok('GAF: NS, HDZ, UHDZ, then HailGuard', JSON.stringify(shingles('gaf')) === JSON.stringify(['GAF Timberline NS', 'GAF Timberline HDZ', 'GAF Timberline UHDZ (Impact Class 4)', 'TAMKO HailGuard (Class 4, tested beyond)']), shingles('gaf'));
ok('TAMKO: Heritage, Titan XT, StormFighter FLEX, HailGuard', /^TAMKO Heritage\|TAMKO Titan XT .*\|TAMKO StormFighter Flex .*\|TAMKO HailGuard/i.test(shingles('tamko').join('|')), shingles('tamko'));
ok('every code in the lineup is in the catalog with a real cost', Object.keys(RS.SYSTEMS).every((b) => ['shingle', 'underlayment', 'iceWater', 'starter', 'ridge'].every((s) =>
  RS.TIERS.every((t) => { const it = CAT.find(RS.codeFor(s, t, b)); return it && it.materialCost > 0 && it.laborCost > 0; }))));
ok('starter and ridge carry the shingle\'s own brand from Standard up', ['gaf', 'tamko'].every((b) => ['good', 'better', 'best'].every((t) =>
  ['underlayment', 'iceWater', 'starter', 'ridge'].every((s) => RS.makerOf(RS.codeFor(s, t, b)) === b))));
ok('underlayment order: FeltBuster, Tiger Paw, Deck-Armor', ['good', 'better', 'best'].map((t) => nameOf(RS.codeFor('underlayment', t, 'gaf'))).join('|') ===
  'GAF FeltBuster Synthetic Underlayment|GAF Tiger Paw Synthetic Underlayment|GAF Deck-Armor Breathable Underlayment');
ok('LumaNails on Elite and Beyond only', RS.TIERS.filter((t) => RS.codeFor('nails', t) === 'RFG NAIL-LUMA').join() === 'best,beyond');
ok('six nails on Preferred, Elite and Beyond', RS.SIX_NAIL_TIERS.join() === 'better,best,beyond');
const fcQty = W.EstimateLogic.resolveEstimate([CAT.find('RFG IWS-TAMKO-FC'), CAT.find('RFG IWS-TAMKO')], { rawSqft: 2000, waste: 1.1, pitch: 6, eaveLf: 100 }, { tier: 'beyond', mode: 'cash' }).lines.map((l) => l.quantity);
ok('Beyond\'s ice & water covers the whole deck; the eaves line does not', fcQty[0] >= 22 && fcQty[1] < 5, fcQty);

console.log('\nRetired GAF lines and Class 4 claims stay out');
const RETIRED_NAME = /Timberline HD(?!Z)|Timberline (ULTRA|UHD(?!Z)|CS)|Armor ?shield|Camelot|Grand Sequoia|Slateline/i;
const pickable = CAT.search('').filter((i) => /gaf/i.test(i.name) && /^shingles/.test(i.sub)).map((i) => i.name);
ok('the only GAF shingles NBD can pick are NS, HDZ and UHDZ', pickable.sort().join('|') === 'GAF Timberline HDZ|GAF Timberline NS|GAF Timberline UHDZ (Impact Class 4)', pickable);
ok('a retired code still reads its name for a saved estimate', ['RFG 240-GAF-HD', 'RFG 240-GAF-UHD', 'RFG ARM-GAF', 'RFG 240-GAF-CS', 'RFG CAM2-GAF'].every((c) => CAT.find(c) && CAT.find(c).name));
const class4 = CAT.items.filter((i) => RS.offered(i.code) && RS.makerOf(i.code) && /^shingles/.test(i.sub) && (/class 4/i.test(i.name) || /Class 4/.test((i.codeRefs || {}).ul || ''))).map((i) => i.code).sort();
ok('Class 4 is UHDZ, StormFighter FLEX and HailGuard, and nothing else', class4.join() === RS.CLASS_4.slice().sort().join(), class4);
ok('UHDZ says Class 4 in its name and its test listing, and is Elite', /Class 4/.test(nameOf('RFG 240-GAF-UHDZ')) && CAT.byCode['RFG 240-GAF-UHDZ'].codeRefs.ul === 'UL 2218 Class 4' && CAT.byCode['RFG 240-GAF-UHDZ'].tier === 'best');
ok('Titan XT is Class 3', /Class 3/.test(nameOf('RFG 240-TAMKO-TITAN')));
const badTpl = W.NBD_JOB_TEMPLATES.filter((t) => {
  const res = W.JobTemplates.resolveSelection([{ templateId: t.id }], { tier: t.defaultTier || 'better', jobMode: 'insurance' });
  return res.lines.some((l) => !RS.offered(l.code)) || RETIRED_NAME.test(t.name + ' ' + t.description + ' ' + (/^jt_sp_designer/.test(t.id) ? '' : t.scopeNotes));
}).map((t) => t.id);
ok('no job template opens on a line NBD does not sell, or names one', badTpl.length === 0, badTpl);
ok('every full-reroof template offers TAMKO', W.NBD_JOB_TEMPLATES.filter((t) => t.pricing === 'tierRates').every((t) => t.items.some((i) => [i.code].concat((i.brandOptions || []).map((o) => o.code)).some((c) => /240-TAMKO/.test(c || '')))));
const OLD_OK = { 'estimate-catalog-xactimate.js': 1, 'product-data.js': 1, 'roof-systems.js': 1, 'tenant-rules.js': 1, 'job-templates-data.js': 1 };
const stray = fs.readdirSync(path.join(ROOT, 'docs/pro/js')).filter((f) => /\.js$/.test(f) && !OLD_OK[f]).filter((f) => RETIRED_NAME.test(read('docs/pro/js/' + f)));
ok('no other CRM file names a retired GAF line', stray.length === 0, stray);
const md = read('CLAUDE.md');
ok('CLAUDE.md carries the lineup', ['Timberline NS', 'Timberline HDZ', 'Timberline UHDZ', 'Class 4', 'TAMKO Heritage', 'Titan XT', 'StormFighter FLEX', 'HailGuard', 'roof-systems.js'].every((s) => md.indexOf(s) !== -1));

console.log('\nJob templates: pick GAF or TAMKO');
const UI = W.JobTemplatesUI;
function tplCodes(w) { return w.JobTemplatesUI._resolved().lines.map((l) => l.code); }
let picked = [];
const pick = (ids) => {
  picked.forEach((id) => W.input({ dataset: { jtAction: 'toggle-select', id }, checked: false }));
  picked = ids;
  ids.forEach((id) => W.input({ dataset: { jtAction: 'toggle-select', id }, checked: true }));
  UI.openPreconfirm();
};
pick(['jt_fr_asphalt_better']);
ok('a Preferred reroof opens on the GAF system', ['RFG 240-GAF-HDZ', 'RFG SYN-GAF-TP', 'RFG IWS-GAF-WW', 'RFG STRT-GAF', 'RFG RIDG-GAF'].every((c) => tplCodes(W).includes(c)), tplCodes(W));
const gafTotal = UI._resolved().totals.total;
W.click('set-roof-brand', 'tamko');
ok('TAMKO loads the whole TAMKO system', ['RFG 240-TAMKO-TITAN', 'RFG SYN-TAMKO', 'RFG IWS-TAMKO', 'RFG STRT-TAMKO', 'RFG RIDG-TAMKO'].every((c) => tplCodes(W).includes(c)) && !tplCodes(W).some((c) => /GAF/.test(c)), tplCodes(W));
ok('the package price is the same for either maker', gafTotal > 0 && UI._resolved().totals.total === gafTotal, [gafTotal, UI._resolved().totals.total]);
W.click('set-tier', 'best');
ok('Elite keeps the maker: StormFighter FLEX, Synthetic Guard Plus, LumaNails', ['RFG 240-TAMKO-SFFLEX', 'RFG SYN-TAMKO-PLUS', 'RFG NAIL-LUMA'].every((c) => tplCodes(W).includes(c)), tplCodes(W));
W.click('set-roof-brand', 'gaf');
ok('GAF at Elite is UHDZ', tplCodes(W).includes('RFG 240-GAF-UHDZ'));
W.click('set-tier', 'economy'); W.click('set-tier', 'good');
ok('through Economy and back to Standard: still GAF, on NS', tplCodes(W).includes('RFG 240-GAF-NS') && tplCodes(W).includes('RFG SYN-GAF-FB'), tplCodes(W));
pick(['jt_fr_hail_impact']);
ok('the hail template opens on UHDZ', tplCodes(W).includes('RFG 240-GAF-UHDZ'));
pick(['jt_fr_tamko_hailguard']); W.click('set-roof-brand', 'gaf');
ok('HailGuard keeps its own TAMKO parts whatever is pressed', ['RFG 240-TAMKO-HAIL', 'RFG SYN-TAMKO-PLUS', 'RFG IWS-TAMKO-FC'].every((c) => tplCodes(W).includes(c)) && !tplCodes(W).some((c) => /GAF/.test(c)));
const eco = W.JobTemplates.resolveSelection([{ templateId: 'jt_fr_asphalt_good', itemChoices: { 1: { brandCode: 'RFG 240-TAMKO-HERITAGE' } } }], { tier: 'economy', jobMode: 'cash' });
ok('Economy names no shingle line', eco.lines.some((l) => l.name === 'Economy shingles, three colors to pick from') && !eco.lines.some((l) => /Heritage/.test(l.name)));

console.log('\nEstimate builder');
const V = W.EstimateV2UI, S = V._test.getState();
const scope = () => S.scope.map((x) => x.code);
Object.assign(S, { jobMode: 'cash', mode: 'line-item', tier: 'better', customer: { name: 'Pat Sample', address: '1 Main St' } });
Object.assign(S.measurements, { rawSqft: 2000, eaveLf: 120, ridgeLf: 40, pipes: 2 });
V.loadPreset('standard-reroof');
ok('a preset loads the GAF system for the tier', ['RFG 240-GAF-HDZ', 'RFG SYN-GAF-TP', 'RFG RIDG-GAF'].every((c) => scope().includes(c)), scope());
V.setRoofBrand('tamko');
ok('TAMKO swaps the shingle and its parts', ['RFG 240-TAMKO-TITAN', 'RFG SYN-TAMKO', 'RFG RIDG-TAMKO'].every((c) => scope().includes(c)) && !scope().some((c) => /GAF/.test(c)), scope());
V._test.setTierChoice('best');
ok('Elite moves to StormFighter FLEX with TAMKO\'s parts', scope().includes('RFG 240-TAMKO-SFFLEX') && scope().includes('RFG SYN-TAMKO-PLUS') && scope().includes('RFG NAIL-LUMA'), scope());
V._test.setTierChoice('beyond');
ok('Beyond is HailGuard with the full deck covered', scope().includes('RFG 240-TAMKO-HAIL') && scope().includes('RFG IWS-TAMKO-FC'), scope());
V._test.setTierChoice('good');
ok('back to Standard: Heritage, not GAF', scope().includes('RFG 240-TAMKO-HERITAGE') && !scope().some((c) => /GAF/.test(c)), scope());
S.tier = 'better'; V.loadPreset('hail-damage-insurance'); V.setRoofBrand('gaf');
S.tier = 'best'; V.loadPreset('hail-damage-insurance');
ok('the hail preset is UHDZ on GAF', scope().includes('RFG 240-GAF-UHDZ'), scope());
S.tier = 'better'; S.scope = [{ code: 'RFG 240-OC-DUR', overrides: {} }, { code: 'RFG SYN', overrides: {} }];
V._test.setTierChoice('best');
ok('another maker\'s shingle is the rep\'s pick and stays', scope().includes('RFG 240-OC-DUR') && scope().includes('RFG SYN-P'), scope());

console.log('\nSaved estimates read the same');
const saved = { id: 'e1', tier: 'good', mode: 'cash', priceMode: 'line-item', grandTotal: 9999, subtotal: 9999, materialMarkupPct: 0.25, materialCost: 110, laborCost: 55, tax: 0, customerName: 'Pat', address: '1 Main St', measurements: {},
  rows: [{ code: 'RFG 240-GAF-HD', desc: 'GAF Timberline HD Architectural', quantity: 22, unit: 'SQ', materialTotal: 100, laborTotal: 50, total: 150, retailTotal: 9000 }, { code: 'RFG SYN', desc: 'Synthetic Underlayment Standard', quantity: 22, unit: 'SQ', materialTotal: 10, laborTotal: 5, total: 15, retailTotal: 999 }] };
W._estimates.push(saved);
V._test.rehydrateFromSaved('e1');
const re = V._test.effectiveEstimate();
ok('an old Timberline HD estimate reopens with its line, its parts and its total', re && re.total === 9999 && re.lines[0].name === 'GAF Timberline HD Architectural' && scope().join() === 'RFG 240-GAF-HD,RFG SYN', re && [re.total, scope()]);

console.log('\nThe quote\'s package cards follow the shingle on the job');
const card = (list, name) => list.find((t) => t.name === name) || { features: [], subtitle: '' };
function cards(w, codes, tier) {
  const lines = codes.map((c) => ({ code: c, name: w.NBD_XACT_CATALOG.byCode[c].name, category: 'roofing', quantity: 22, unit: 'SQ', materialTotal: 1, laborTotal: 1 }));
  const tiers = { economy: { total: 1 }, good: { total: 2 }, better: { total: 3 }, best: { total: 4 }, beyond: { total: 5 }, recommended: tier };
  return w.EstimateV2UI._test.buildEstimatePayload('retail-quote', { lines, tier, mode: 'cash', total: 3, subtotal: 3, priceMode: 'per-sq' }, { tiers, customer: { name: 'Pat', address: '1 Main St' }, estimate: { date: '2026-12-22', number: 'E1' } }).tierList;
}
const sys = (b, t) => ['shingle', 'underlayment', 'iceWater', 'starter', 'ridge'].map((s) => RS.codeFor(s, t, b));
const gq = cards(W, sys('gaf', 'better'), 'better'), tq = cards(W, sys('tamko', 'better'), 'better');
const flat = (l) => l.map((t) => t.subtitle + ' ' + t.features.join(' ')).join(' ');
ok('a TAMKO quote never says GAF, System Plus or Timberline', !/GAF|System Plus|Timberline/.test(flat(tq)), flat(tq));
ok('TAMKO Shield is on Preferred and Elite, not on Standard', /TAMKO Shield/.test(card(tq, 'Preferred').features.join()) && /TAMKO Shield/.test(card(tq, 'Elite').features.join()) && !/TAMKO Shield/.test(card(tq, 'Standard').features.join()));
ok('a GAF quote names NS, HDZ and UHDZ with System Plus on all three', /Timberline NS/.test(card(gq, 'Standard').features[0]) && /Timberline HDZ/.test(card(gq, 'Preferred').features[0]) && /UHDZ, Class 4/.test(card(gq, 'Elite').features[0]) &&
  ['Standard', 'Preferred', 'Elite'].every((n) => /GAF System Plus/.test(card(gq, n).features.join())));
ok('no card on either quote names a retired line', !RETIRED_NAME.test(flat(gq) + flat(tq)));
ok('no year count in the maker\'s part of a card', !/\d+-yr/.test(flat(gq) + flat(tq)));
ok('Economy names no line', !/Heritage|Timberline/.test(card(tq, 'Economy').features.join() + card(gq, 'Economy').features.join()));
S.roofBrand = null;
const eq = cards(W, sys('gaf', 'economy'), 'economy');
ok('an Economy quote does not turn the other cards into TAMKO', /Timberline HDZ/.test(card(eq, 'Preferred').features[0]) && /GAF System Plus/.test(card(eq, 'Preferred').features.join()), card(eq, 'Preferred').features);
const old = cards(W, ['RFG 240-GAF-HD', 'RFG SYN', 'RFG IWS'], 'good');
ok('an old quote\'s own card names its own shingle and claims no parts it does not have', /Timberline HD\b/.test(card(old, 'Standard').features[0]) && !/FeltBuster|Tiger Paw/.test(card(old, 'Standard').features.join()), card(old, 'Standard').features);

console.log('\nWarranty follows the shingle');
const mw = (t, codes) => W.NBDTenantRules.manufacturerWarranty({ tier: t, lineItems: codes.map((c) => ({ code: c, name: nameOf(c) })) });
ok('contract: GAF System Plus on GAF', /GAF System Plus/.test(mw('better', sys('gaf', 'better'))));
ok('contract: TAMKO Shield on Titan XT and StormFighter FLEX with TAMKO parts', /TAMKO Shield/.test(mw('better', sys('tamko', 'better'))) && /TAMKO Shield/.test(mw('best', sys('tamko', 'best'))), mw('better', sys('tamko', 'better')));
ok('contract: Heritage, and Titan XT without the parts, get TAMKO\'s standard warranty', /standard limited/.test(mw('good', sys('tamko', 'good'))) && /standard limited/.test(mw('better', ['RFG 240-TAMKO-TITAN', 'RFG SYN'])));
const cb = read('docs/pro/js/close-board.js');
const fnSrc = cb.slice(cb.indexOf('  function tierDisplayWarrantyText(key)'), cb.indexOf('  // estimateData.jobType'));
const dw = vm.runInNewContext('(function(window){' + fnSrc + '; return dealWarrantyText; })')(W);
ok('deal cards: System Plus only on a GAF roof', /System Plus/.test(dw({ roofMaker: 'gaf' }, 'better')) && /System Plus/.test(dw({}, 'better')) && !/GAF/.test(dw({ roofMaker: 'tamko' }, 'better')) && /TAMKO Shield/.test(dw({ roofMaker: 'tamko' }, 'better')) && !/Shield|GAF/.test(dw({ roofMaker: 'tamko' }, 'good')) && !/Shield|GAF/.test(dw({ roofMaker: 'other' }, 'best')));

console.log('\nAnother company keeps its own lines and none of NBD\'s claims');
const O = world(false);
ok('it can still pick Camelot II and Armorshield, but not the lines GAF ended', O.NBDRoofSystems.offered('RFG CAM2-GAF') && O.NBDRoofSystems.offered('RFG ARM-GAF') && !O.NBDRoofSystems.offered('RFG 240-GAF-HD'));
const oq = flat(cards(O, sys('gaf', 'better'), 'better'));
ok('its quote claims no System Plus, Shield, LumaNails or six nails', !/System Plus|Shield|LumaNails|Six nails/.test(oq.replace(/TAMKO HailGuard.*/, '')), oq);
O.EstimateV2UI._test.getState().tier = 'better';
O.EstimateV2UI.loadPreset('standard-reroof');
ok('its presets load as before', O.EstimateV2UI._test.getState().scope.some((x) => x.code === 'RFG SYN'));

console.log('\nThe supplier list still names the real shingle on an Economy job');
const ml = W.NBDMaterials && W.NBDMaterials.buildList;
if (ml) {
  const l = ml([{ code: 'RFG 240-TAMKO-HERITAGE', desc: 'Economy shingles, three colors to pick from', quantity: 20, unit: 'SQ', materialTotal: 100 }]);
  ok('TAMKO Heritage, not "Economy shingles"', l.groups[0].items[0].name === 'TAMKO Heritage', l.groups[0].items);
} else ok('materials list is exported', false);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
