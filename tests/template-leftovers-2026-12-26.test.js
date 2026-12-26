/**
 * tests/template-leftovers-2026-12-26.test.js
 *
 * The Dec 22 template sweep's leftover bugs, found again in places that sweep's
 * own fixes did not reach. Every check runs the shipped code and reads what it
 * prints. Made-up people, places and prices; nothing is sent.
 *
 * Run: node tests/template-leftovers-2026-12-26.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFn } = require('./lib/src-kit');
const world = require('./lib/estimate-world');

const js = (f) => fs.readFileSync(path.join(__dirname, '..', 'docs/pro/js', f), 'utf8').replace(/\r\n/g, '\n');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); return; }
  failed++;
  console.log('  ✗ ' + name + (detail === undefined ? '' : '\n      got: ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 500)));
}
const section = (t) => console.log('\n' + t);
const text = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

const TIERS = ['economy', 'good', 'better', 'best', 'beyond'];
const YEARS = /\d+[- ]year/i;
const OWN = 'Oak Roofing repairs any leak from our work for two full years.';

(async () => {
section('1. Another company\'s quote does not promise NBD\'s labor years');
{
  const N = world(true), O = world(false), S = world(false);
  S._companyProfile = { brand: { legalName: 'Oak Roofing LLC' }, businessRules: { tiers: { warranty: { better: OWN } } } };
  [O, S].forEach((w) => { w._brand = () => w._companyProfile.brand; });
  const tiers = { recommended: 'better' }; TIERS.forEach((t, i) => { tiers[t] = { total: 10000 + i * 1000 }; });
  const est = { lines: [{ code: 'RFG 240-GAF-HDZ', name: 'GAF Timberline HDZ', category: 'roofing', quantity: 20, unit: 'SQ', materialTotal: 1, laborTotal: 1 }], tier: 'better', mode: 'cash', total: 12000, subtotal: 12000, priceMode: 'per-sq' };
  const opts = { tiers, customer: { name: 'Margaret Testworth', address: '1420 Birch Ridge Rd' }, estimate: { date: '2026-12-26', number: 'E1' } };
  const screen = (w) => { const r = w.EstimateFinalization.formatRetailQuote(est, opts); return text(r.html || r); };
  const pdf = (w) => w.EstimateV2UI._test.buildEstimatePayload('retail-quote', est, opts).tierList;
  const bullets = (l) => l.map((t) => t.features.join(' | ')).join(' || ');

  ok('on-screen quote: no year count, still five cards', !YEARS.test(screen(O)) && /TAMKO HailGuard/.test(screen(O)) && /Economy Architectural/.test(screen(O)), screen(O).match(/.{30}\d+[- ]year.{30}/gi));
  ok('PDF quote: no year count, no transfer terms, no yearly inspection', pdf(O).length === 5 && !/Labor warranty|\byears?\b|transferable|inspection/i.test(bullets(pdf(O))), bullets(pdf(O)));
  ok('a company that wrote its own warranty gets its own words on that package only', screen(S).split(OWN).length >= 2 && pdf(S)[2].features.includes(OWN) && bullets(pdf(S)).split(OWN).length === 2, bullets(pdf(S)));
  ok('NBD\'s on-screen cards are unchanged', ['1-Year', '5-Year', '10-Year', '20-Year'].every((y) => screen(N).indexOf(y + ' Labor Warranty') !== -1), screen(N));
  const n = pdf(N);
  ok('NBD\'s PDF cards are unchanged', n[0].features[2] === 'Labor warranty: 1 year (written)' && n[1].features.includes('Labor warranty: 5 years (written), non-transferable')
    && n[2].features.includes('Labor warranty: 10 years (written), transferable to 1 subsequent owner') && n[2].features.slice(-1)[0] === 'Full tear-off included'
    && [3, 4].every((i) => n[i].features.includes('Labor warranty: 20 years (written), fully transferable') && n[i].features.slice(-1)[0] === 'Annual courtesy inspection'), bullets(n));

  // The full-screen "present" view the rep turns to the homeowner.
  const present = (w) => {
    let shown = '';
    const el = () => ({ classList: { add() {} }, set innerHTML(v) { shown = v; } });
    vm.runInNewContext(sliceFn(js('estimate-v2-ui.js'), 'openPresentation') + ';openPresentation()', {
      window: w, document: { getElementById: (id) => (id === 'estV2Modal' ? { appendChild() {} } : null), createElement: el },
      effectiveEstimate: () => est, triTierTotals: () => ({ economy: 1, good: 2, better: 3, best: 4, beyond: 5 }), _v2Tiers: () => TIERS, _v2TierLabel: (t) => t, state: { tier: 'better', customer: {} } });
    return text(shown);
  };
  ok('present view: another company\'s Economy card has no year count, NBD\'s does', /A new roof for less\./.test(present(O)) && !YEARS.test(present(O)) && /1-year labor warranty/.test(present(N)), present(O));

  const pj = js('portal.js'), at = pj.indexOf('const pledgeTitle =');
  const title = (isNbdCompany, tier) => vm.runInNewContext(pj.slice(at, pj.indexOf(';\n', at)) + '; pledgeTitle', { w: { tier }, isNbdCompany, companyName: isNbdCompany ? 'No Big Deal Home Solutions' : 'Oak Roofing LLC' });
  ok('customer page: an older Economy warranty card shows the company\'s own title', title(false, 'economy') === 'Oak Roofing LLC Warranty', title(false, 'economy'));
  ok('customer page: NBD\'s titles are unchanged', title(true, 'economy') === 'Economy — NBD Pledge · 1-Year Labor Warranty' && title(true, 'better') === 'NBD Pledge');
}

section('2. "Shingle line" is the shingle, never the tear-off, starter or underlayment');
{
  const src = js('document-generator-templates.js');
  const resolve = vm.runInNewContext(sliceFn(src, 'resolveDocManufacturer') + ';resolveDocManufacturer', {});
  const r = (...l) => resolve(l.map((x) => (Array.isArray(x) ? { code: x[0], name: x[1] } : { name: x })));
  const is = (label, got, maker, name) => ok(label, got.manufacturer === maker && got.manufacturerName === name, got);
  is('tear-off line first', r('Tear off existing shingles, haul away', 'TAMKO Heritage shingles'), 'TAMKO', 'TAMKO Heritage shingles');
  is('starter line first', r('GAF starter shingles', 'TAMKO Heritage shingles'), 'TAMKO', 'TAMKO Heritage shingles');
  is('underlayment line first', r(['RFG SYN-TAMKO', 'TAMKO Synthetic Guard'], ['RFG 240-GAF-HDZ', 'GAF Timberline HDZ']), 'GAF', 'GAF Timberline HDZ');
  is('ridge cap line first', r('TAMKO hip and ridge shingles', 'Owens Corning Oakridge shingles'), 'GAF', 'Owens Corning Oakridge shingles');
  is('only a tear-off names a shingle: no product is claimed', r('Tear off existing shingles', 'Standing seam metal roof'), 'GAF', 'GAF shingles');
  is('one line that does it all still counts', r('Remove and replace shingles, GAF Timberline HDZ with starter and ridge cap'), 'GAF', 'Remove and replace shingles, GAF Timberline HDZ with starter and ridge cap');
  is('parts with no shingle name the maker, not a part', r(['RFG SYN-TAMKO', 'TAMKO Synthetic Guard']), 'TAMKO', 'TAMKO shingles');
  is('a catalog estimate reads as before', r(['LAB TO1', 'Tear-Off Comp Shingle'], ['RFG 240-TAMKO-HAIL', 'TAMKO HailGuard']), 'TAMKO', 'TAMKO HailGuard');
  ok('…with its hail warranty', /HailGuard Limited System Warranty/.test(r(['RFG 240-TAMKO-HAIL', 'TAMKO HailGuard']).manufacturerWarranty));
  is('no estimate reads as before', r(), 'GAF', 'GAF shingles');
}

section('3. Drawing papers: a stray tap is not a valley');
{
  const src = js('maps-routing.js');
  const draw = async (lines) => {
    const opened = [];
    const node = (v) => ({ value: v, textContent: v });
    const els = { drawSearch: node('1420 Birch Ridge Rd'), 'cr-base': node('2310 sf'), 'cr-pitched': node('2583 sf'), 'cr-sq': node('28.9 sq') };
    const win = { NBDDocViewer: { open: (o) => opened.push(o) }, showToast() {} };
    const sb = { window: win, document: { getElementById: (id) => els[id] || null }, _esc: String, slopeLfOn: false, showToast() {}, drawnLines: lines.map(([type, dist]) => ({ type, dist })), ACCESSORIES: [], placedAccessories: [],
      getAccessoryCounts: () => ({}), calcSmartWaste: () => ({ multiplier: 1.1, label: '10%', complexity: 'Simple' }), _totals: () => ({ combined: { downspouts: 0 } }), _mrDocBrand: async () => ({}), _mrBrandHtml: () => '', _mrFootFull: () => '', _mrFootShort: () => '' };
    vm.createContext(sb);
    const at = src.indexOf('const MATERIAL_SPECS');
    vm.runInContext(src.slice(at, src.indexOf('};', at) + 2) + ['generateScopeFromDrawing', 'generateMaterialTakeoff'].map((n) => sliceFn(src, n)).join('\n'), sb);
    await vm.runInContext('generateScopeFromDrawing()', sb);
    return { scope: text(opened[0].html), items: vm.runInContext('generateMaterialTakeoff().materials', sb) };
  };
  const ROOF = [[0, 42], [4, 61], [5, 88]];
  const plain = await draw(ROOF), stray = await draw(ROOF.concat([[3, 0.2], [7, 0.3], [1, 0.1]])), real = await draw(ROOF.concat([[3, 18]]));
  ok('scope of work reads the same with the stray taps as without', stray.scope === plain.scope && !/valley flashing/i.test(stray.scope), stray.scope.match(/.{40}valley.{60}/gi));
  ok('takeoff orders the same with the stray taps as without', JSON.stringify(stray.items) === JSON.stringify(plain.items) && !plain.items.some((m) => /Valley|Step/.test(m.name)), stray.items);
  ok('a real valley still prints and still orders metal', /valley flashing \/ weave 18\.0 LF/i.test(real.scope) && real.items.some((m) => /Valley Metal/.test(m.name) && m.qty === 2), real.items);
}

section('4. Messages from a company or a rep with no name on file');
{
  const TR = (nbd) => ({ isPlatformTenant: () => nbd });
  const sign = (nbd, brand, name) => {
    const window = { _user: { uid: 'rep9', displayName: name }, _userClaims: { companyId: 'c1' }, _brand: () => brand, NBDTenantRules: TR(nbd) };
    const src = js('email_system.js'), at = src.indexOf('  _repName() {'), end = src.indexOf('\n  },', at);
    return vm.runInNewContext('({' + src.slice(at, end) + '\n  }, _isNbdBrand() { return ' + nbd + '; } })', { window })._repName();
  };
  ok('stage email: a company with no name is not signed by NBD\'s owner', sign(false, { legalName: '' }, '') === 'Your project team', sign(false, { legalName: '' }, ''));
  ok('stage email: a named company, a named rep and NBD sign as before', sign(false, { legalName: 'Oak Roofing LLC' }, '') === 'Oak Roofing LLC Team' && sign(false, {}, 'Pat Sample') === 'Pat Sample' && /^(The NBD Team|Joe Deal, Owner)$/.test(sign(true, null, '')));

  const src = js('d2d-tracker-core-2026b.js');
  const mail = (company, name) => {
    let url = '';
    const sb = { window: { _user: { displayName: name }, open: (u) => { url = u; } }, state: {}, _d2dCompany: () => company,
      SMS_TEMPLATES: { follow_up: { label: 'General Follow-up', body: 'Hi {name}! {rep} from {company} checking in.' } } };
    vm.runInNewContext(sliceFn(src, '_fillTemplate') + sliceFn(src, 'sendFollowUpEmail') + ';sendFollowUpEmail({ email: "m@customer.example", homeowner: "Margaret" })', sb);
    return decodeURIComponent(url.replace(/^[^?]*\?/, ''));
  };
  ok('door-knock email: a rep with no name is not "Oak Roofing LLC from Oak Roofing LLC"', mail('Oak Roofing LLC', '') === 'subject=Oak Roofing LLC — General Follow-up&body=Hi Margaret! your local roofer from Oak Roofing LLC checking in.', mail('Oak Roofing LLC', ''));
  ok('door-knock email: no company name, no "our team —" in the subject', mail('our team', 'Pat').startsWith('subject=General Follow-up&body=Hi Margaret! Pat from our team'), mail('our team', 'Pat'));
  ok('door-knock email: a named rep reads as before', mail('Oak Roofing LLC', 'Pat') === 'subject=Oak Roofing LLC — General Follow-up&body=Hi Margaret! Pat from Oak Roofing LLC checking in.');
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
