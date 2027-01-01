/**
 * tests/economy-titan-xt-2027-01-01.test.js — J-124.
 *
 * Joe, 2027-01-01: a rep may pick TAMKO Titan XT as the shingle on a new NBD
 * Economy roof. Customer papers still name no shingle line or maker on Economy,
 * every other TAMKO shingle and the 3-tabs stay off, no price moves, and it
 * opens only while Economy carries 2 years of workmanship (roof-systems.js
 * economyPick). Signing stays held like the rest of Economy.
 *
 * Run: node tests/economy-titan-xt-2027-01-01.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/estimate-world');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail).slice(0, 600) : '')); }
}
const TITAN = 'RFG 240-TAMKO-TITAN', HER = 'RFG 240-TAMKO-HERITAGE', ARCH = 'RFG 240-ARCH', NS = 'RFG 240-GAF-NS';
const OTHERS = [HER, 'RFG 240-TAMKO-SFFLEX', 'RFG 240-TAMKO-HAIL', 'RFG 3T20', 'RFG 3T25'];
const MAKER = /TAMKO|Titan|Class \d|UL 2218|impact-rated|\bGAF\b|Timberline|Heritage|\bIKO\b|Owens|CertainTeed/i;
// One window with Economy's workmanship at this many years.
function at(years, platform) {
  const w = world(platform !== false), c = w.NBD_ESTIMATE_CONFIG;
  w.NBD_ESTIMATE_CONFIG = Object.assign({}, c, { TIER_LABOR_YEARS: Object.assign({}, c.TIER_LABOR_YEARS, { economy: years }) });
  return w;
}

console.log('\nThe rule');
const one = at(1).NBDRoofSystems, two = at(2).NBDRoofSystems;
ok('at 2 years Economy takes Titan XT', two.economyProblem(TITAN) === '' && two.economyPick(TITAN));
ok('at 1 year it does not', /not TAMKO/.test(one.economyProblem(TITAN)) && !one.economyPick(TITAN));
const blind = world(true); delete blind.NBD_ESTIMATE_CONFIG;
ok('nor where the years can\'t be read', blind.NBDRoofSystems.economyProblem(TITAN) !== '');
const now = world(true);
ok('today\'s own years decide', (now.NBDRoofSystems.economyProblem(TITAN) === '') === (now.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS.economy >= 2), now.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS.economy);
ok('the other TAMKO shingles and the 3-tabs stay off, and it says what is allowed', OTHERS.every((c) => /apart from Titan XT/.test(two.economyProblem(c)) && !two.economyPick(c)));
ok('Economy still opens on the contractor\'s choice, whichever maker is picked', ['gaf', 'tamko'].every((b) => two.codeFor('shingle', 'economy', b) === ARCH));
ok('another company has no such pick and no such rule', !at(2, false).NBDRoofSystems.economyPick(TITAN) && at(2, false).NBDRoofSystems.economyProblem(HER) === '');

console.log('\nThe estimate builder');
const W = at(2), RS = W.NBDRoofSystems, V = W.EstimateV2UI, S = V._test.getState(), CAT = W.NBD_XACT_CATALOG, said = [];
W.showToast = (m) => said.push(m);
Object.assign(S.measurements, { rawSqft: 2000, eaveLf: 120, ridgeLf: 40, pipes: 2 });
const codes = () => S.scope.map((x) => x.code);
const fresh = (o) => { Object.assign(S, { jobMode: 'cash', mode: 'line-item', tier: 'economy', roofBrand: null, scope: [], workKind: 'replacement', economyKept: [] }, o); said.length = 0; };
const PLAIN = ['RFG SYN', 'RFG IWS', 'RFG STRT', 'RFG RIDG'];
fresh(); V.loadPreset('standard-reroof'); const lines = codes().length;
V.addToScope(TITAN);
ok('picking Titan XT swaps the shingle and nothing else', codes().includes(TITAN) && !codes().includes(ARCH) && codes().length === lines, codes());
ok('over the same unbranded parts', PLAIN.every((c) => codes().includes(c)) && codes().filter((c) => /TAMKO|GAF/.test(c)).join() === TITAN, codes());
ok('and it may be saved, with no wrong-package warning', V._test.economyProblem() === '' && !said.some((m) => /tier/.test(m)), said);
V._test.render(); V._test.render();
ok('drawing it again changes nothing', codes().includes(TITAN), codes());
['gaf', 'tamko'].forEach((b) => { V.setRoofBrand(b); ok('the ' + b + ' button keeps the pick and the plain parts', codes().includes(TITAN) && PLAIN.every((c) => codes().includes(c)), codes()); });
OTHERS.forEach((c) => { V.addToScope(c); ok('adding ' + c + ' is refused', codes().includes(TITAN) && !codes().includes(c), codes()); });
V._test.setTierChoice('better');
ok('Preferred takes its own shingle and TAMKO\'s parts', codes().includes(TITAN) && codes().includes('RFG SYN-TAMKO'), codes());
V._test.setTierChoice('economy');
ok('and back on Economy the quote opens on the contractor\'s choice again', codes().includes(ARCH) && PLAIN.every((c) => codes().includes(c)), codes());
// A new cash roof sells by the square (_syncCashRoof): which shingle is under it is the company's cost, not the customer's price.
const total = (code) => { fresh({ mode: 'per-sq' }); V.loadPreset('standard-reroof'); if (code) V.addToScope(code); return V.tierTotals(); };
const a = total(), b = total(TITAN);
ok('so no package\'s price moves', ['economy', 'good', 'better', 'best', 'beyond'].every((t) => a[t] > 0 && a[t] === b[t]), [a, b]);
const Y1 = at(1), V1 = Y1.EstimateV2UI, S1 = V1._test.getState(), toast1 = [];
Y1.showToast = (m) => toast1.push(m);
Object.assign(S1, { jobMode: 'cash', mode: 'line-item', tier: 'economy', scope: [], workKind: 'replacement', economyKept: [] }); V1.loadPreset('standard-reroof'); V1.addToScope(TITAN);
ok('at 1 year the builder still refuses it', !S1.scope.some((x) => x.code === TITAN) && /not TAMKO/.test(toast1.join()), toast1);

console.log('\nWhat the customer reads');
const text = (h) => String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const meta = { customer: { name: 'Pat Sample', address: '1 Main St, Cincinnati, OH 45202' }, claim: {}, estimate: { date: '2027-01-01', number: 'E1' } };
const CER = require('../docs/pro/js/customer-estimate-rows.js'), SRV = require('../functions/customer-estimate-rows.js');
['cash', 'insurance'].forEach((jobMode) => {
  fresh({ jobMode, customer: meta.customer }); V.loadPreset(jobMode === 'cash' ? 'standard-reroof' : 'storm-claim');
  V._test.setTierChoice('economy'); V.addToScope(TITAN);
  const est = V._test.effectiveEstimate();
  ['retail-quote', 'single-quote', 'insurance-scope'].forEach((f) => {
    const html = W.EstimateFinalization.formatEstimate(est, f, meta), pay = V._test.buildEstimatePayload(f, est, meta);
    const t = text(html.html || html) + ' ' + JSON.stringify(pay);
    ok(jobMode + ', ' + f + ': no shingle line, maker or impact rating', codes().includes(TITAN) && est.lines.length > 3 && !MAKER.test(t), (t.match(new RegExp('.{0,60}(' + MAKER.source + ').{0,60}', 'i')) || [])[0]);
  });
});
ok('the staff copy keeps the real code', JSON.stringify(V._test.buildEstimatePayload('internal-view', V._test.effectiveEstimate(), meta)).includes(TITAN));
const mat = {}; mat.window = mat; mat.document = { addEventListener() {} };
vm.runInNewContext(read('docs/pro/js/materials-list.js'), mat);
const order = mat.NBDMaterials.toText(mat.NBDMaterials.buildList([{ code: TITAN, desc: RS.ECONOMY_NAME, quantity: 20, unit: 'SQ', materialTotal: 100 }], (c) => CAT.find(c)), 'x');
ok('the material order names it', /TAMKO Titan XT/.test(order) && !/not picked yet/.test(order), order);

console.log('\nNothing is signed on it yet');
const quote = (desc, o) => Object.assign({ id: 'E1', builder: 'v2', tier: 'economy', selectedTier: 'economy', rows: [{ code: TITAN, desc }, { code: 'RFG SYN', desc: 'Synthetic Underlayment' }] }, o);
[CER, SRV].forEach((c, i) => {
  const where = i ? 'server' : 'page';
  ok(where + ': an Economy quote on Titan XT is held, however its line reads', [RS.ECONOMY_NAME, 'TAMKO Titan XT (Impact Class 3)', ''].every((d) => /on hold/.test(c.economyPaperHold(quote(d)))));
  ok(where + ': Preferred on Titan XT and a repair are not', c.economyPaperHold(quote('TAMKO Titan XT', { tier: 'better', selectedTier: 'better' })) === '' && c.economyPaperHold(quote('TAMKO Titan XT', { workKind: 'repair', repairWarranty: true })) === '');
});

console.log('\nThe job templates');
const opened = (w) => { w.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_asphalt_good' }, checked: true }); w.JobTemplatesUI.openPreconfirm(); return w; };
const picks = (w, tier) => { w.click('set-tier', tier); return ((w.document.getElementById('jtModalBody').innerHTML.match(/<select[\s\S]*?<\/select>/g) || []).find((x) => /RFG 240/.test(x)) || ''); };
const eco = picks(opened(at(2)), 'economy');
ok('Economy offers Titan XT and no other TAMKO shingle', eco.includes(ARCH) && eco.includes(TITAN) && !/HERITAGE|SFFLEX|TAMKO-HAIL|RFG 3T/.test(eco), eco);
ok('not at 1 year', !/TAMKO/.test(picks(opened(at(1)), 'economy')));
const T = opened(at(2)); T.click('set-tier', 'economy');
T.input({ dataset: { jtAction: 'item-brand', tid: 'jt_fr_asphalt_good', idx: '1' }, value: TITAN, getAttribute: () => 'jt_fr_asphalt_good', closest: () => null });
const body = T.document.getElementById('jtModalBody').innerHTML, chosen = (body.match(/<option[^>]*selected[^>]*>/g) || []).join(' ');
ok('picked there, it keeps the plain parts and may be saved', chosen.includes(TITAN) && !/(SYN|IWS|STRT|RIDG)-TAMKO/.test(chosen) && T.JobTemplatesUI._economyShingleProblem() === '', chosen);
const quoted = (code, jobMode) => T.JobTemplates.resolveSelection([{ templateId: 'jt_fr_asphalt_good', itemChoices: { 1: { brandCode: code } } }], { tier: 'economy', jobMode });
ok('a cash roof template totals the same on either shingle', quoted(ARCH, 'cash').totals.total > 0 && quoted(ARCH, 'cash').totals.total === quoted(TITAN, 'cash').totals.total, [quoted(ARCH, 'cash').totals.total, quoted(TITAN, 'cash').totals.total]);
ok('and its line reads as Economy\'s', quoted(TITAN, 'cash').lineItems ? !MAKER.test(quoted(TITAN, 'cash').lineItems.map((l) => l.name).join()) : !MAKER.test(quoted(TITAN, 'cash').lines.map((l) => l.name).join()));

ok('the server\'s copies match', read('docs/pro/js/customer-estimate-rows.js') === read('functions/customer-estimate-rows.js') && read('docs/pro/js/roof-systems.js') === read('functions/roof-systems.js'));
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
