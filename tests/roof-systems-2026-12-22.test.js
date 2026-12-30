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

const world = require('./lib/estimate-world');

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
  // WAR MFG is off the pickers (J-090), but the Warranty Compliance check keeps it: taking it out would change that total, which is Joe's call.
  return res.lines.some((l) => !RS.offered(l.code) && !(l.code === 'WAR MFG' && t.id === 'jt_mt_warranty_compliance')) || RETIRED_NAME.test(t.name + ' ' + t.description + ' ' + (/^jt_sp_designer/.test(t.id) ? '' : t.scopeNotes));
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
ok('Economy names no shingle line', eco.lines.some((l) => l.name === 'Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer') && !eco.lines.some((l) => /Heritage/.test(l.name)));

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
S.tier = 'better'; V.loadPreset('hail-damage-insurance'); V.setRoofBrand('tamko');
ok('TAMKO on the hail preset is StormFighter FLEX, Class 4 too, whatever the tier says', scope().includes('RFG 240-TAMKO-SFFLEX') && scope().includes('RFG SYN-TAMKO-PLUS'), scope());
S.roofBrand = null; S.tier = 'best'; V.loadPreset('hail-damage-insurance');
ok('the hail preset is UHDZ on GAF', scope().includes('RFG 240-GAF-UHDZ'), scope());
S.tier = 'better'; S.scope = [{ code: 'RFG 240-OC-DUR', overrides: {} }, { code: 'RFG SYN', overrides: {} }];
V._test.setTierChoice('best');
ok('another maker\'s shingle is the rep\'s pick and stays', scope().includes('RFG 240-OC-DUR') && scope().includes('RFG SYN-P'), scope());

console.log('\nJoe\'s vent plan: flow vents on Standard and Preferred, a turbine on Elite and Beyond, Economy as is');
const vents = (list) => list.filter((c) => /VNT/.test(c)).join();
const qtyOf = (r, c) => (r.lines.find((l) => l.code === c) || {}).quantity;
S.scope = []; S.roofBrand = null; S.tier = 'better'; V.loadPreset('standard-reroof');
ok('a Preferred preset loads two flow vents, no ridge vent', vents(scope()) === 'RFG VNT-FLOW' && qtyOf(V._test.effectiveEstimate(), 'RFG VNT-FLOW') === 2, scope());
S.scope.find((x) => x.code === 'RFG VNT-FLOW').overrides.qty = 6;
V._test.setTierChoice('best');
ok('Elite is one Roto turbine, not the flow vents\' count', vents(scope()) === 'RFG VNT-ROTO' && qtyOf(V._test.effectiveEstimate(), 'RFG VNT-ROTO') === 1, scope());
V._test.setTierChoice('economy');
ok('Economy leaves the vents alone', vents(scope()) === '', scope());
V._test.setTierChoice('good');
ok('back to Standard brings the flow vents', vents(scope()) === 'RFG VNT-FLOW', scope());
S.scope = S.scope.filter((x) => x.code !== 'RFG VNT-FLOW').concat({ code: 'RFG RIDG-VNT', overrides: {} });
V._test.setTierChoice('best'); V._test.setTierChoice('economy'); V._test.setTierChoice('better');
ok('a ridge vent the rep picks stays through every package', vents(scope()) === 'RFG RIDG-VNT', scope());
S.jobMode = 'insurance'; V.loadPreset('storm-claim');
ok('an insurance scope keeps its ridge vent', vents(scope()) === 'RFG RIDG-VNT', scope());
S.jobMode = 'cash'; S.tier = 'better';
const perSq = (t) => { S.mode = 'per-sq'; V._test.setTierChoice(t); const total = V._test.effectiveEstimate().total; const keep = S.scope; S.scope = keep.map((x) => (/VNT-/.test(x.code) ? { code: 'RFG RIDG-VNT', overrides: {} } : x)); const ridge = V._test.effectiveEstimate().total; S.scope = keep; S.mode = 'line-item'; return [total, ridge]; };
V.loadPreset('standard-reroof');
const same = ['good', 'better', 'best', 'beyond'].map(perSq);
ok('no package price moves with the vents', same.every((p) => p[0] > 0 && p[0] === p[1]), same);
ok('the vent line tells the rep how much attic the count covers', /about 440 sq ft of attic/.test(RS.ventCovers('RFG VNT-FLOW', 2)) && /about 1,350 sq ft/.test(RS.ventCovers('RFG VNT-ROTO', 3)) && /^Each covers about 220/.test(RS.ventCovers('RFG VNT-FLOW')) && RS.ventCovers('RFG RIDG-VNT', 40) === '');
const ventPaper = JSON.stringify(V._test.buildEstimatePayload('retail-quote', V._test.effectiveEstimate(), { customer: {}, estimate: { date: '2026-12-22', number: 'E1' } }));
ok('and that note is never on the quote', /Flow|flow|Roto/.test(ventPaper) && !/sq ft of attic/.test(ventPaper));
pick(['jt_fr_asphalt_good']);
const tv = () => vents(tplCodes(W));
ok('the Standard template opens on flow vents', tv() === 'RFG VNT-FLOW', tplCodes(W));
const pkg = {}; ['good', 'better', 'economy', 'best'].forEach((t) => { W.click('set-tier', t); pkg[t] = tv(); });
ok('the template follows the plan at every package', JSON.stringify(pkg) === JSON.stringify({ good: 'RFG VNT-FLOW', better: 'RFG VNT-FLOW', economy: '', best: 'RFG VNT-ROTO' }), pkg);
W.click('set-jobmode', 'insurance');
const insV = tv(); W.click('set-jobmode', 'cash');
ok('a template on an insurance job keeps its ridge vent, and cash brings the plan back', insV === 'RFG RIDG-VNT' && tv() === 'RFG VNT-ROTO', [insV, tv()]);
W.click('set-tier', 'better');
const vi = W.NBD_JOB_TEMPLATES.find((t) => t.id === 'jt_fr_asphalt_good').items.findIndex((i) => /RIDG-VNT/.test(i.code || ''));
const before = UI._resolved().totals.total;
W.input({ dataset: { jtAction: 'item-brand', tid: 'jt_fr_asphalt_good', idx: String(vi) }, value: 'RFG RIDG-VNT', getAttribute: () => 'jt_fr_asphalt_good', closest: () => null });
W.click('set-tier', 'best');
ok('ridge vent is a pick on the template, and it stays', tv() === 'RFG RIDG-VNT', tplCodes(W));
W.click('set-tier', 'better');
ok('the template\'s package price is the same with either vent', UI._resolved().totals.total === before && before > 0, [before, UI._resolved().totals.total]);
pick(['jt_fr_tamko_hailguard']);
ok('HailGuard opens on the turbine', tv() === 'RFG VNT-ROTO', tplCodes(W));
S.scope = []; S.tier = 'better';

console.log('\nSaved estimates read the same');
const saved = { id: 'e1', tier: 'good', mode: 'cash', priceMode: 'line-item', grandTotal: 9999, subtotal: 9999, materialMarkupPct: 0.25, materialCost: 110, laborCost: 55, tax: 0, customerName: 'Pat', address: '1 Main St', measurements: {},
  rows: [{ code: 'RFG 240-GAF-HD', desc: 'GAF Timberline HD Architectural', quantity: 22, unit: 'SQ', materialTotal: 100, laborTotal: 50, total: 150, retailTotal: 9000 }, { code: 'RFG SYN', desc: 'Synthetic Underlayment Standard', quantity: 22, unit: 'SQ', materialTotal: 10, laborTotal: 5, total: 15, retailTotal: 999 }] };
W._estimates.push(saved);
V._test.rehydrateFromSaved('e1');
const re = V._test.effectiveEstimate();
ok('an old Timberline HD estimate reopens with its line, its parts and its total', re && re.total === 9999 && re.lines[0].name === 'GAF Timberline HD Architectural' && scope().join() === 'RFG 240-GAF-HD,RFG SYN', re && [re.total, scope()]);

console.log('\nThe quote\'s package cards follow the shingle on the job');
const card = (list, name) => list.find((t) => t.name === name) || { features: [], subtitle: '' };
function cards(w, codes, tier, only) { return quote(w, codes, tier, only).tierList; }
function quote(w, codes, tier, only) {
  const lines = codes.map((c) => ({ code: c, name: w.NBD_XACT_CATALOG.byCode[c].name, category: 'roofing', quantity: 22, unit: 'SQ', materialTotal: 1, laborTotal: 1 }));
  const tiers = { economy: { total: 1 }, good: { total: 2 }, better: { total: 3 }, best: { total: 4 }, beyond: { total: 5 }, recommended: tier };
  if (only) Object.keys(tiers).forEach((k) => { if (k !== 'recommended' && !only.includes(k)) delete tiers[k]; });
  return w.EstimateV2UI._test.buildEstimatePayload('retail-quote', { lines, tier, mode: 'cash', total: 3, subtotal: 3, priceMode: 'per-sq' }, { tiers, customer: { name: 'Pat', address: '1 Main St' }, estimate: { date: '2026-12-22', number: 'E1' } });
}
const sys = (b, t) => ['shingle', 'underlayment', 'iceWater', 'starter', 'ridge'].map((s) => RS.codeFor(s, t, b));
const gq = cards(W, sys('gaf', 'better'), 'better'), tq = cards(W, sys('tamko', 'better'), 'better');
const flat = (l) => l.map((t) => t.subtitle + ' ' + t.features.join(' ')).join(' ');
ok('a TAMKO quote never says GAF, System Plus or Timberline', !/GAF|System Plus|Timberline/.test(flat(tq)), flat(tq));
ok('TAMKO Shield is on Preferred and Elite, not on Standard', /TAMKO Shield/.test(card(tq, 'Preferred').features.join()) && /TAMKO Shield/.test(card(tq, 'Elite').features.join()) && !/TAMKO Shield/.test(card(tq, 'Standard').features.join()));
ok('a GAF quote names NS, HDZ and UHDZ with System Plus on all three', /Timberline NS/.test(card(gq, 'Standard').features[0]) && /Timberline HDZ/.test(card(gq, 'Preferred').features[0]) && /UHDZ, Class 4/.test(card(gq, 'Elite').features[0]) &&
  ['Standard', 'Preferred', 'Elite'].every((n) => /GAF System Plus/.test(card(gq, n).features.join())));
ok('no card on either quote names a retired line', !RETIRED_NAME.test(flat(gq) + flat(tq)));
ok('a HailGuard job without TAMKO\'s parts claims none', !/Synthetic Guard|Moisture Guard/.test(card(cards(W, ['RFG 240-TAMKO-HAIL', 'RFG SYN-GAF-TP', 'RFG IWS-GAF-WW'], 'beyond'), 'Beyond').features.join()));
ok('no year count in the maker\'s part of a card', !/\d+-yr/.test(flat(gq) + flat(tq)));
ok('Economy names no line', !/Heritage|Timberline/.test(card(tq, 'Economy').features.join() + card(gq, 'Economy').features.join()));
ok('the Economy card says Joe\'s words', card(gq, 'Economy').features[0] === 'Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer' && !/economy-grade/i.test(flat(gq)), card(gq, 'Economy'));
const words = (only) => { const q = quote(W, sys('gaf', 'better'), 'better', only); return q.coverSub + ' ' + q.summary.headline; };
ok('the cover and the headline count the packages on the quote', /five packages/.test(words()) && /^.*Five ways/.test(words()) && !/three/i.test(words()) && /three packages/.test(words(['good', 'better', 'best'])) && /Three ways/.test(words(['good', 'better', 'best'])), words());
ok('the cards state the vent plan', /Two flow attic vents/.test(flat(gq.slice(1, 3))) && /One Roto attic turbine/.test(card(gq, 'Elite').features.join()) && /One Roto attic turbine/.test(card(gq, 'Beyond').features.join()) && /ventilation stays as it is/.test(card(gq, 'Economy').features.join()) && !/ridge vent/i.test(flat(gq)), flat(gq));
ok('a job that keeps its ridge vent says ridge vent on every card', /ridge vent/i.test(flat(cards(W, sys('gaf', 'better').concat('RFG RIDG-VNT'), 'better'))) && !/Roto|flow attic/.test(flat(cards(W, sys('gaf', 'better').concat('RFG RIDG-VNT'), 'better'))));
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

const td = (w) => vm.runInNewContext('(function(window){' + cb.slice(cb.indexOf('  const TIER_DESCRIPTIONS'), cb.indexOf('  // An empty { tierKey')) + '; return TIER_DESCRIPTIONS.economy; })')(w);
ok('the deal page\'s Economy card says Joe\'s words, and another company\'s its own', /^Architectural shingles selected by the contractor; up to 3 colors/.test(td(W)) && /^Economy-grade/.test(td(world(false))), td(W));

console.log('\nAnother company keeps its own lines and none of NBD\'s claims');
const O = world(false);
ok('it can still pick Camelot II and Armorshield, but not the lines GAF ended', O.NBDRoofSystems.offered('RFG CAM2-GAF') && O.NBDRoofSystems.offered('RFG ARM-GAF') && !O.NBDRoofSystems.offered('RFG 240-GAF-HD'));
const oq = flat(cards(O, sys('gaf', 'better'), 'better'));
ok('its quote claims no System Plus, Shield, LumaNails or six nails', !/System Plus|Shield|LumaNails|Six nails/.test(oq.replace(/TAMKO HailGuard.*/, '')), oq);
O.EstimateV2UI._test.getState().tier = 'better';
O.EstimateV2UI.loadPreset('standard-reroof');
ok('its presets load as before, ridge vent included', ['RFG SYN', 'RFG RIDG-VNT'].every((c) => O.EstimateV2UI._test.getState().scope.some((x) => x.code === c)));
ok('its Economy card keeps the wording it had', /Economy-grade architectural shingle/.test(oq) && !/up to 3 colors|selected by the contractor/.test(oq), oq);
ok('its cards still say ridge vent', /ridge vent/i.test(oq) && !/flow attic|Roto/.test(oq), oq);

console.log('\nThe supplier list still names the real shingle on an Economy job');
const ml = W.NBDMaterials && W.NBDMaterials.buildList;
if (ml) {
  const l = ml([{ code: 'RFG 240-TAMKO-HERITAGE', desc: 'Architectural shingles selected by the contractor; up to 3 colors to pick from, depending on the manufacturer', quantity: 20, unit: 'SQ', materialTotal: 100 }]);
  ok('TAMKO Heritage, not "Economy shingles"', l.groups[0].items[0].name === 'TAMKO Heritage', l.groups[0].items);
  const v = ml([{ code: 'RFG VNT-FLOW', desc: 'Roofivent Flow Attic Vent', quantity: 2, unit: 'EA', materialTotal: 10 }]).groups[0];
  ok('the attic vents are ordered from Roofivent', /^Roofivent/.test(v.store) && v.items[0].buyQty === 2, v);
} else ok('materials list is exported', false);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
