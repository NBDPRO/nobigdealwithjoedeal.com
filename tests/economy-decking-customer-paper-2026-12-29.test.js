/**
 * tests/economy-decking-customer-paper-2026-12-29.test.js — J-124.
 *
 * Joe, 2026-12-29: Economy names no shingle maker or line on anything a
 * customer reads (contracts and certificates of a quote saved with one: a separate change), and carries a 1-year workmanship warranty.
 * An Economy contract, proposal and certificate
 * said "TAMKO's standard limited warranty", an itemized estimate printed the
 * shingle's catalog code, and a scope of work fell back to GAF or TAMKO parts.
 *
 * Decking: OSB and 1/2 inch plywood each sell at the company's own saved price
 * per sheet. The real prices live in the company's settings, never here: the
 * figures below are invented.
 *
 * Run: node tests/economy-decking-customer-paper-2026-12-29.test.js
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
const text = (h) => String(h).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#39;|’/g, "'").replace(/\s+/g, ' ');
const MAKER = /TAMKO|\bGAF\b|Timberline|Heritage|\bIKO\b|Owens|CertainTeed/i;
const LONGER = /\b(2|two|5|10|20)[- ]year/i;

// The document renderers, loaded the way the CRM loads them.
function docs(legalName, claims) {
  const brand = { legalName: legalName || 'No Big Deal Home Solutions', colors: {}, contact: { mailingAddress: '1 Test Pike' } };
  const win = { _brand: () => brand, _leadDoc: null, _userClaims: claims || {} };
  win.window = win;
  const el = () => ({ style: {}, appendChild() {}, setAttribute() {}, addEventListener() {}, classList: { add() {}, remove() {} } });
  const sb = vm.createContext({ window: win, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout, Date, Math, JSON, Intl,
    document: { addEventListener() {}, getElementById() { return null; }, querySelector() { return null; }, querySelectorAll() { return []; }, createElement: el, head: el(), body: el() } });
  ['ky-insurance-law.js', 'deposit-rule.js', 'estimate-config.js', 'tenant-rules.js', 'document-generator.js', 'document-generator-templates.js',
    'document-generator-library.js', 'doc-preflight.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), sb, { filename: f }));
  return win;
}

const W = world(true), RS = W.NBDRoofSystems, D = docs();
const shingle = (code) => [{ code, name: RS.ECONOMY_NAME }, { code: 'RFG SYN', name: 'Synthetic Underlayment Standard' }];
const ROOFS = { 'the Economy shingle': shingle('RFG 240-ARCH'), 'a saved TAMKO shingle': shingle('RFG 240-TAMKO-HERITAGE'), 'a GAF shingle': shingle('RFG 240-GAF-NS'), 'one package line': [{ code: '', name: 'Roofing system' }] };
const DATA = { homeownerName: 'Pat Sample', firstName: 'Pat', address: '1 Main St, Cincinnati, OH 45202', warrantyTier: 'economy', selectedTier: 'economy', jobValue: 9000 };
const PAPERS = ['renderProposal', 'renderContract', 'renderWarrantyCertificate', 'renderScopeOfWork', 'renderBeforeAfterReport', 'renderMaterialSelection'];

console.log('\nAn Economy document names no shingle maker and promises 1 year');
PAPERS.forEach((m) => Object.keys(ROOFS).forEach((k) => {
  const items = ROOFS[k];
  const t = text(D.NBDDocGen[m](Object.assign({}, DATA, { estimateLineItems: items, lineItems: items.map((l) => ({ code: l.code, name: l.name, description: l.name, qty: 1, rate: 1, total: 1 })) })));
  // Contracts and certificates keep today's warranty wording, which names a maker the estimate names.
  // Changing it is a separate change; flip this branch there.
  if (/Contract|Certificate/.test(m) && /saved TAMKO|GAF/.test(k)) {
    ok(m.replace('render', '') + ', ' + k + ': the warranty line as it was', new RegExp((/TAMKO/.test(k) ? 'TAMKO' : 'GAF') + "'s standard limited warranty on the shingles; no system warranty").test(t) && !LONGER.test(t));
    return;
  }
  ok(m.replace('render', '') + ', ' + k, t.length > 200 && !MAKER.test(t) && !LONGER.test(t), (t.match(new RegExp('.{0,60}(' + MAKER.source + '|' + LONGER.source + ').{0,60}', 'i')) || [t.length])[0]);
}));
const options = D.NBDDocGen.renderProposalOptions(Object.assign({}, DATA, { estimateLineItems: ROOFS['the Economy shingle'], tierPrices: { economy: 9000, good: 11000 } }));
const ecoCard = text((options.match(/data-tier="economy">([\s\S]*?)<\/dl><\/div>/) || [])[1] || '');
ok('the options page\'s Economy card', /1-year written workmanship/.test(ecoCard) && !MAKER.test(ecoCard), ecoCard);
// A document that carries no package: the shingle's own code says it is Economy, so nothing falls back to GAF.
PAPERS.forEach((m) => {
  const t = text(D.NBDDocGen[m](Object.assign({}, DATA, { warrantyTier: undefined, selectedTier: undefined, estimateLineItems: ROOFS['the Economy shingle'] })));
  ok(m.replace('render', '') + ', no package named', !MAKER.test(t), (t.match(new RegExp('.{0,60}(' + MAKER.source + ').{0,60}', 'i')) || [])[0]);
});
const cert = text(D.NBDDocGen.renderWarrantyCertificate(Object.assign({}, DATA, { estimateLineItems: ROOFS['the Economy shingle'] })));
ok('the certificate says 1 year and the shingle manufacturer\'s own warranty', /1-YEAR WRITTEN WORKMANSHIP/.test(cert) && /The shingle manufacturer's standard limited warranty on the shingles; no system warranty/.test(cert), cert.slice(300, 900));

ok('and carries no color line and no shingle row of its own', !/colors to pick from|Shingles Architectural/.test(cert));
console.log('\nThe other packages and other companies read as before');
const mw = (R, tier, code, nbd) => R.warrantyLines({ tier, isNbd: nbd, lineItems: [{ code, name: 'x' }] });
ok('Standard still names its maker', mw(D.NBDTenantRules, 'good', 'RFG 240-TAMKO-HERITAGE', true).maker === 'TAMKO' && /TAMKO’s standard/.test(mw(D.NBDTenantRules, 'good', 'RFG 240-TAMKO-HERITAGE', true).manufacturer));
ok('another company\'s Economy keeps the maker it had', mw(D.NBDTenantRules, 'economy', 'RFG 240-TAMKO-HERITAGE', false).maker === 'TAMKO' && /TAMKO’s standard/.test(mw(D.NBDTenantRules, 'economy', 'RFG 240-TAMKO-HERITAGE', false).manufacturer));

console.log('\nEvery copy of an Economy estimate, the code column too');
const S = W.EstimateV2UI._test.getState();
Object.assign(S.measurements, { rawSqft: 2000, eaveLf: 120, ridgeLf: 40, pipes: 2 });
const meta = { customer: { name: 'Pat Sample', address: '1 Main St, Cincinnati, OH 45202' }, claim: {}, estimate: { date: '2026-12-29', number: 'E1' } };
['cash', 'insurance'].forEach((jobMode) => ['gaf', 'tamko'].forEach((brand) => {
  Object.assign(S, { jobMode, mode: 'line-item', tier: 'economy', roofBrand: null, scope: [], customer: meta.customer });
  W.EstimateV2UI.loadPreset(jobMode === 'cash' ? 'standard-reroof' : 'storm-claim');
  W.EstimateV2UI.setRoofBrand(brand); W.EstimateV2UI._test.setTierChoice('economy');
  const est = W.EstimateV2UI._test.effectiveEstimate();
  ['retail-quote', 'single-quote', 'insurance-scope'].forEach((f) => {
    const html = W.EstimateFinalization.formatEstimate(est, f, meta);
    const said = text(html.html || html) + ' ' + JSON.stringify(W.EstimateV2UI._test.buildEstimatePayload(f, est, meta));
    ok(jobMode + ', ' + brand + ', ' + f, est.lines.length > 3 && !MAKER.test(said), (said.match(new RegExp('.{0,60}(' + MAKER.source + ').{0,60}', 'i')) || [])[0]);
  });
}));
ok('the staff copy keeps the real code', JSON.stringify(W.EstimateV2UI._test.buildEstimatePayload('internal-view', W.EstimateV2UI._test.effectiveEstimate(), meta)).includes('RFG 240-ARCH'));
const printed = W.EstimateFinalization.printedCode;
ok('Standard and other companies keep their codes', printed('RFG 240-TAMKO-HERITAGE', 'good') === 'RFG 240-TAMKO-HERITAGE' && printed('RFG SYN', 'economy') === 'RFG SYN' && world(false).EstimateFinalization.printedCode('RFG 240-TAMKO-HERITAGE', 'economy') === 'RFG 240-TAMKO-HERITAGE');

console.log('\nInside NBD Pro: the contractor\'s choice of architectural shingle, not TAMKO, never a 3-tab (Joe, 2026-12-30)');
const O = world(false), CAT = W.NBD_XACT_CATALOG, V = W.EstimateV2UI, HER = 'RFG 240-TAMKO-HERITAGE', ARCH = 'RFG 240-ARCH';
const codes = () => S.scope.map((x) => x.code), start = (o) => Object.assign(S, { jobMode: 'cash', mode: 'line-item', tier: 'economy', roofBrand: null, scope: [] }, o);
ok('NBD\'s Economy shingle, whichever maker is picked', ['gaf', 'tamko'].every((b) => RS.codeFor('shingle', 'economy', b) === ARCH) && !RS.makerOf(ARCH) && CAT.find(ARCH).sub === 'shingles-arch');
ok('its name can reach a customer, so it names no maker', !MAKER.test(CAT.find(ARCH).name + CAT.find(ARCH).desc), CAT.find(ARCH).name);
ok('another company keeps the shingle it had and never sees the new line', O.NBDRoofSystems.codeFor('shingle', 'economy', 'gaf') === HER && !O.NBDRoofSystems.offered(ARCH) && !O.NBD_XACT_CATALOG.search('').some((i) => i.code === ARCH) && RS.offered(ARCH));
const book = W.NBDCatalogCosts;
W.NBDCatalogCosts = Object.assign({}, book, { xactCost: (c) => (c === HER ? { materialCost: 71, laborCost: 43 } : null) });
ok('it costs what Heritage costs, a company\'s own Heritage price too', CAT.find(ARCH).materialCost === 71 && CAT.find(ARCH).laborCost === 43);
W.NBDCatalogCosts = book;
ok('no figure of its own', CAT.byCode[ARCH].costLike === HER && CAT.byCode[ARCH].materialCost === CAT.byCode[HER].materialCost && CAT.byCode[ARCH].laborCost === CAT.byCode[HER].laborCost);
const priced = (code, tier, jobMode) => W.JobTemplates.resolveSelection([{ templateId: 'jt_fr_asphalt_good', itemChoices: { 1: { brandCode: code } } }], { tier, jobMode }).totals.total;
ok('an Economy template totals the same on either code', ['cash', 'insurance'].every((m) => priced(ARCH, 'economy', m) > 0 && priced(ARCH, 'economy', m) === priced(HER, 'economy', m)));
start({ tier: 'good' }); V.loadPreset('standard-reroof'); V.setRoofBrand('tamko'); S.scope.find((x) => x.code === HER).savedCost = { materialCost: 5 };
V._test.setTierChoice('economy');
ok('Standard on Heritage, then Economy: off TAMKO, at the cost it was saved at', codes().includes(ARCH) && !codes().some((c) => /TAMKO/.test(c)) && S.scope.find((x) => x.code === ARCH).savedCost.materialCost === 5, codes());
V._test.setTierChoice('good');
ok('and back to Standard: Heritage again', codes().includes(HER) && !codes().includes(ARCH), codes());
start(); V.loadPreset('standard-reroof'); V.setRoofBrand('gaf'); V._test.setTierChoice('best');
ok('leaving Economy lands on the picked maker\'s line', codes().includes('RFG 240-GAF-UHDZ') && !codes().includes(ARCH), codes());
start({ jobMode: 'insurance' }); V.loadPreset('storm-claim'); const each = () => V._test.effectiveEstimate().lines.find((l) => /^RFG 240-/.test(l.code)).retailTotal, was = each();
V._test.setTierChoice('better');
ok('an insurance scope leaving Economy is Heritage, at the price it had', codes().includes(HER) && !codes().includes(ARCH) && was > 0 && each() === was, [was, each(), codes()]);
S.scope = [{ code: 'RFG 3T25' }]; V._test.setTierChoice('economy');
ok('a 3-tab still swaps out of Economy', codes()[0] === ARCH, codes());
start(); S.scope = [{ code: HER }]; V.setRoofBrand('gaf');
ok('Heritage under Economy still counts as Economy', RS.tierOfShingle(HER, 'economy') === 'economy' && RS.tierOfShingle(ARCH, 'better') === 'economy');
ok('its package names the jobsite line without a warranty registration', RS.packageLineName('LAB JSP-SYS', 'x & Warranty Registration', [{ code: ARCH }]) === 'Jobsite Protection (Tarps/Ground Cover)');
const mw3 = {}; mw3.window = mw3; mw3.document = { addEventListener() {} };
vm.runInNewContext(read('docs/pro/js/materials-list.js'), mw3);
const order = mw3.NBDMaterials.toText(mw3.NBDMaterials.buildList([{ code: ARCH, desc: RS.ECONOMY_NAME, quantity: 20, unit: 'SQ', materialTotal: 100 }], (c) => CAT.find(c)), 'x');
ok('the material order says the line still has to be picked', /60 bundles — Architectural shingles, line not picked yet \(not TAMKO, no 3-tab\)/.test(order), order);

console.log('\nNew Economy work takes no TAMKO and no 3-tab');
const TITAN = 'RFG 240-TAMKO-TITAN', NS = 'RFG 240-GAF-NS', said = [];
W.showToast = (m) => said.push(m);
// Titan XT may be picked once Economy carries 2 years of workmanship: economy-titan-xt-2027-01-01.test.js. Here it is 1.
const pin = (w) => { const c = w.NBD_ESTIMATE_CONFIG; w.NBD_ESTIMATE_CONFIG = Object.assign({}, c, { TIER_LABOR_YEARS: Object.assign({}, c.TIER_LABOR_YEARS, { economy: 1 }) }); return w; };
pin(W);
const fresh = (o) => { start(Object.assign({ workKind: 'replacement', economyKept: [] }, o)); said.length = 0; };
fresh(); V.loadPreset('standard-reroof');
[TITAN, HER, 'RFG 240-TAMKO-SFFLEX', 'RFG 3T25'].forEach((c) => { V.addToScope(c); ok('adding ' + c + ' by hand is refused', codes().includes(ARCH) && !codes().includes(c) && /not (allowed|TAMKO)|3-tab/.test(said.pop() || ''), codes()); });
V.addToScope(NS);
ok('another maker\'s architectural goes on', codes().includes(NS) && !codes().includes(ARCH), codes());
fresh({ workKind: 'repair' }); V.addToScope(HER);
ok('a repair on a TAMKO roof still takes a TAMKO shingle', codes().includes(HER), said);
fresh({ tier: 'better' }); V.addToScope(TITAN);
ok('the other packages are not touched', codes().includes(TITAN));
fresh({ tier: 'good' }); V.loadPreset('standard-reroof'); V.setRoofBrand('tamko');
ok('a TAMKO quote still shows an Economy price beside the others', V.tierTotals().economy > 0 && V.tierTotals().good > 0, V.tierTotals());
fresh({ jobMode: 'insurance', tier: 'better' }); S.scope = [{ code: TITAN, savedCost: { materialCost: 5, laborCost: 6 } }];
V._test.setTierChoice('economy');
ok('an insurance scope leaves Titan XT behind on Economy, and says so', codes()[0] === ARCH && /switched to Architectural/.test(said.pop() || ''), [codes(), said]);
V._test.setTierChoice('better');
ok('and gets the same line back, at the cost it had', codes()[0] === TITAN && S.scope[0].savedCost.materialCost === 5, S.scope);
fresh(); W._estimates = [{ id: 'old', tier: 'economy', jobMode: 'insurance', workKind: 'replacement', rows: [{ code: HER, desc: 'x', quantity: 20, unit: 'SQ', materialCostPerUnit: 5, laborCostPerUnit: 6 }] }]; V._test.rehydrateFromSaved('old');
ok('an Economy quote saved on Heritage reopens as it was and may be saved again', codes()[0] === HER && V._test.economyProblem() === '', [codes(), V._test.economyProblem()]);
S.scope = [{ code: TITAN }];
ok('but not on a TAMKO shingle put there since', /not TAMKO/.test(V._test.economyProblem()));
fresh(); S.scope = [{ code: HER }];
ok('nor does a new one save on Heritage', /not TAMKO/.test(V._test.economyProblem()));
// Lincoln, 2026-12-30: opening a saved quote draws the builder, and every draw runs the shingle rules.
['cash', 'insurance'].forEach((jobMode) => [HER, TITAN, 'RFG 240-TAMKO-SFFLEX'].forEach((c) => {
  fresh(); W._estimates = [{ id: 'old', tier: 'economy', jobMode, workKind: 'replacement', rows: [{ code: c, desc: 'x', quantity: 20, unit: 'SQ', materialCostPerUnit: 5, laborCostPerUnit: 6 }] }];
  V._test.rehydrateFromSaved('old');
  const line = JSON.stringify(S.scope);
  V._test.render(); V._test.render();
  ok('a ' + jobMode + ' Economy quote saved on ' + c + ' is drawn as it was saved', JSON.stringify(S.scope) === line && said.length === 0, [codes(), said]);
  V._test.setTierChoice('economy');
  ok('pressing Economy again moves it to Economy\'s own shingle', codes()[0] === ARCH && V._test.economyProblem() === '', codes());
}));
const two = (a, b) => { fresh({ jobMode: 'insurance', tier: 'better' }); S.scope = [{ code: a, savedCost: { materialCost: 5, laborCost: 6 }, overrides: { qty: 10 } }, { code: b, savedCost: { materialCost: 7, laborCost: 8 }, overrides: { qty: 20 } }]; };
two(TITAN, TITAN); const asIs = () => JSON.stringify(S.scope.map((x) => [x.code, x.savedCost, x.overrides, Object.keys(x).length])), before2 = asIs();
V._test.setTierChoice('economy'); V._test.setTierChoice('better');
ok('two insurance shingle lines come back as they were, each with its own quantity and cost', asIs() === before2, S.scope);
two(TITAN, 'RFG 240-TAMKO-SFFLEX'); const before3 = asIs();
V._test.setTierChoice('economy');
ok('two different shingles both stay on Economy', S.scope.length === 2 && codes().every((c) => c === ARCH), S.scope);
V._test.setTierChoice('better');
ok('and both come back', asIs() === before3, S.scope);
two(TITAN, TITAN); V._test.setTierChoice('economy'); S.scope[0] = Object.assign({}, S.scope[0], { overrides: { qty: 25 } }); V._test.setTierChoice('better');
ok('a quantity edited on Economy is kept', S.scope[0].overrides.qty === 25 && S.scope[1].overrides.qty === 20 && !S.scope.some((x) => 'economyPrevious' in x), S.scope);
two(HER, TITAN); V._test.setTierChoice('economy'); V._test.setTierChoice('better');
ok('Heritage beside Titan XT: both lines, both costs', codes().join() === [HER, TITAN].join() && S.scope[0].savedCost.materialCost === 5 && S.scope[1].savedCost.materialCost === 7, S.scope);
fresh({ jobMode: 'insurance', tier: 'better' }); S.scope = [{ code: TITAN }]; V._test.setTierChoice('economy'); V.addToScope(NS); V._test.setTierChoice('better');
ok('a shingle picked on Economy is not swapped away on leaving', codes()[0] === NS, codes());
fresh({ jobMode: 'insurance', tier: 'good' }); S.scope = [{ code: HER, savedCost: { materialCost: 5, laborCost: 6 } }];
['beyond', 'economy', 'best'].forEach((t) => V._test.setTierChoice(t));
ok('a scope only passing through Beyond is not left on HailGuard', codes()[0] === HER, codes());
const shingles = (w, tier) => { w.click('set-tier', tier); return ((w.document.getElementById('jtModalBody').innerHTML.match(/<select[\s\S]*?<\/select>/g) || []).find((x) => /RFG 240/.test(x)) || ''); };
const opened = (w) => { w.input({ dataset: { jtAction: 'toggle-select', id: 'jt_fr_asphalt_good' }, checked: true }); w.JobTemplatesUI.openPreconfirm(); return w; };
const NW = opened(pin(world(true)));
ok('a template offers Economy no TAMKO, and Preferred still does', /RFG 240-ARCH/.test(shingles(NW, 'economy')) && !/TAMKO/.test(shingles(NW, 'economy')) && /TAMKO/.test(shingles(NW, 'better')));
ok('another company\'s template keeps its choices', /TAMKO/.test(shingles(opened(world(false)), 'economy')));
const saves = (w, id, tier) => { w.input({ dataset: { jtAction: 'toggle-select', id }, checked: true }); w.JobTemplatesUI.openPreconfirm(); w.click('set-tier', tier); return w.JobTemplatesUI._economyShingleProblem(); };
ok('the HailGuard template can\'t be saved as Economy, and still can as Beyond', /not TAMKO/.test(saves(pin(world(true)), 'jt_fr_tamko_hailguard', 'economy')) && saves(pin(world(true)), 'jt_fr_tamko_hailguard', 'beyond') === '');
ok('the ordinary roof template can, and another company\'s HailGuard too', saves(world(true), 'jt_fr_asphalt_good', 'economy') === '' && saves(world(false), 'jt_fr_tamko_hailguard', 'economy') === '');
const badRepairs = W.NBD_JOB_TEMPLATES.filter((t) => t.jobType === 'repair').filter((t) => saves(world(true), t.id, 'economy') !== '').map((t) => t.id);
ok('no repair template is stopped', badRepairs.length === 0, badRepairs);
ok('the template save and send both stop on it', (read('docs/pro/js/job-templates-ui.js').match(/economyShingleProblem\(\);/g) || []).length === 2);
const O2 = world(false);
ok('another company picks what it likes', O2.NBDRoofSystems.economyProblem(TITAN) === '' && RS.economyProblem(TITAN) !== '' && RS.economyProblem(NS) === '' && RS.economyProblem('RFG RIDG-TAMKO') === '');

console.log('\nThe material order names a real shingle before it saves');
const SP = require('../docs/pro/js/signed-paperwork.js');
const est = (code) => ({ id: 'a', rows: [{ code, desc: 'x', quantity: 20, unit: 'SQ' }], signedPrice: { at: 1, rows: [{ code, desc: 'x', quantity: 20, unit: 'SQ' }] } });
const stops = (name, code) => SP.economyOrderProblem(est(code || ARCH), [{ name, code: ARCH, qty: 1 }, { name: 'TAMKO Shingle Starter', code: '' }, { name: 'Ridge Cap Shingles (3-Tab Cut)', code: '' }]) !== '';
ok('not while the line is unpicked', stops(CAT.byCode[ARCH].orderName));
ok('not a TAMKO shingle or a 3-tab', stops('TAMKO Heritage') && stops('Titan XT, Charcoal') && stops('3-Tab 25 Year') && stops('HailGuard'));
ok('any other architectural is fine', !stops('GAF Timberline NS, Charcoal') && !stops('IKO Cambridge Architectural'));
ok('not blank, missing, or a word that names nothing', ['', 'TBD', 'TAMKO', 'Titan', 'RFG 240-TAMKO-TITAN', 'Shingles', 'RFG 240-ARCH', 'TAMKO architectural', 'Economy shingles, three colors to pick from'].every((n) => stops(n)) && SP.economyOrderProblem(est(ARCH), [{ name: 'Pipe boot', code: 'RFG PIPE' }]) !== '', ['', 'TBD', 'TAMKO', 'Titan', 'RFG 240-TAMKO-TITAN', 'Shingles', 'RFG 240-ARCH', 'TAMKO architectural'].filter((n) => !stops(n)));
ok('a line the catalog lacks is fine, on the shingle\'s row or on a new one', !stops('Atlas ProLam, Weathered Wood') && SP.economyOrderProblem(est(ARCH), [{ name: 'Owens Corning Supreme shingles', code: '' }]) === '');
ok('TAMKO parts under it are fine', SP.economyOrderProblem(est(ARCH), [{ name: 'IKO Cambridge Architectural', code: 'RFG 240-IKO' }, { name: 'TAMKO Moisture Guard', code: 'RFG IWS-TAMKO' }, { name: 'TAMKO Shingle Starter', code: 'RFG STRT-TAMKO' }]) === '');
ok('an older Economy estimate that names its shingle orders as before', !stops('TAMKO Heritage', HER));

console.log('\nEconomy is 1 year in every copy of the terms');
const years = { 'estimate-config.js': /TIER_LABOR_YEARS: Object\.freeze\(\{ economy: 1,/, 'close-board.js': /economy: '1-year written workmanship/, 'document-generator-library.js': /economy: '1-year written workmanship/, 'doc-preflight.js': /economy: '1-year written workmanship/ };
Object.keys(years).forEach((f) => ok(f, years[f].test(read('docs/pro/js/' + f))));
ok('functions/doc-drafts-logic.js', /TIER_LABOR_YEARS = Object\.freeze\(\{ economy: 1,/.test(read('functions/doc-drafts-logic.js')));

console.log('\nThe public website sells no Economy package, so it names no Economy shingle and no years for it');
const pages = [];
(function walk(dir) {
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).forEach((e) => {
    const p = dir + '/' + e.name;
    if (e.isDirectory()) { if (p !== 'docs/pro') walk(p); } else if (/\.(html|txt)$/.test(e.name)) pages.push(p);
  });
})('docs');
const says = pages.filter((p) => /\bEconomy\b (package|roof|tier|shingle)/i.test(read(p)));
ok(pages.length + ' public pages', pages.length > 100 && says.length === 0, says);

console.log('\nDecking sells at the company\'s own price per sheet');
const SHEET = 32, MARKUP = 1.25, OHP = 1.6;
function sheetPrice(code, savedPerSheet) {
  const it = W.NBD_XACT_CATALOG.byCode[code];
  // How a price per sheet is saved: the material cost that makes the line land on it.
  const saved = { materialCost: (savedPerSheet / SHEET / OHP - it.laborCost) / MARKUP, laborCost: it.laborCost };
  W.NBDCatalogCosts = Object.assign({}, W.NBDCatalogCosts, { xactCost: (c) => (c === code ? saved : null) });
  const tpl = W.NBD_JOB_TEMPLATES.find((t) => t.id === 'jt_rr_decking_only');
  const idx = tpl.items.findIndex((i) => i.code === 'RFG OSB716');
  const r = W.JobTemplates.resolveSelection([{ templateId: tpl.id, itemChoices: { [idx]: { brandCode: code } } }], { tier: 'better', jobMode: 'cash' });
  const l = r.lines.find((x) => x.code === code);
  return l && Math.round(l.retailTotal * OHP / (l.quantity / SHEET) * 100) / 100;
}
const osb = sheetPrice('RFG OSB716', 91), ply = sheetPrice('RFG PLY12', 137);
ok('OSB lands on its saved price, plywood on its own', osb === 91 && ply === 137, [osb, ply]);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
