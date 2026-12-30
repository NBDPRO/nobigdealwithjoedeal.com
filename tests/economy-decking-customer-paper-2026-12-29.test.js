/**
 * tests/economy-decking-customer-paper-2026-12-29.test.js — J-124.
 *
 * Joe, 2026-12-29: Economy names no shingle maker or line on anything a
 * customer reads, and carries a 1-year workmanship warranty.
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
const ROOFS = { 'the Economy shingle': shingle('RFG 240-TAMKO-HERITAGE'), 'a GAF shingle': shingle('RFG 240-GAF-NS'), 'one package line': [{ code: '', name: 'Roofing system' }] };
const DATA = { homeownerName: 'Pat Sample', firstName: 'Pat', address: '1 Main St, Cincinnati, OH 45202', warrantyTier: 'economy', selectedTier: 'economy', jobValue: 9000 };
const PAPERS = ['renderProposal', 'renderContract', 'renderWarrantyCertificate', 'renderScopeOfWork', 'renderBeforeAfterReport', 'renderMaterialSelection'];

console.log('\nAn Economy document names no shingle maker and promises 1 year');
PAPERS.forEach((m) => Object.keys(ROOFS).forEach((k) => {
  const items = ROOFS[k];
  const t = text(D.NBDDocGen[m](Object.assign({}, DATA, { estimateLineItems: items, lineItems: items.map((l) => ({ code: l.code, name: l.name, description: l.name, qty: 1, rate: 1, total: 1 })) })));
  ok(m.replace('render', '') + ', ' + k, t.length > 200 && !MAKER.test(t) && !LONGER.test(t), (t.match(new RegExp('.{0,60}(' + MAKER.source + '|' + LONGER.source + ').{0,60}', 'i')) || [t.length])[0]);
}));
const options = D.NBDDocGen.renderProposalOptions(Object.assign({}, DATA, { estimateLineItems: ROOFS['the Economy shingle'], tierPrices: { economy: 9000, good: 11000 } }));
const ecoCard = text((options.match(/data-tier="economy">([\s\S]*?)<\/dl><\/div>/) || [])[1] || '');
ok('the options page\'s Economy card', /1-year written workmanship/.test(ecoCard) && !MAKER.test(ecoCard), ecoCard);
const cert = text(D.NBDDocGen.renderWarrantyCertificate(Object.assign({}, DATA, { estimateLineItems: ROOFS['the Economy shingle'] })));
ok('the certificate says 1 year and the shingle manufacturer\'s own warranty', /1-YEAR WRITTEN WORKMANSHIP/.test(cert) && /The shingle manufacturer's standard limited warranty on the shingles; no system warranty/.test(cert), cert.slice(300, 900));

console.log('\nThe other packages and other companies read as before');
const mw = (R, tier, code, nbd) => R.warrantyLines({ tier, isNbd: nbd, lineItems: [{ code, name: 'x' }] });
ok('Standard still names its maker', mw(D.NBDTenantRules, 'good', 'RFG 240-TAMKO-HERITAGE', true).maker === 'TAMKO' && /TAMKO’s standard/.test(mw(D.NBDTenantRules, 'good', 'RFG 240-TAMKO-HERITAGE', true).manufacturer));
ok('NBD Economy gives no maker to the certificate', mw(D.NBDTenantRules, 'economy', 'RFG 240-TAMKO-HERITAGE', true).maker === null);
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
ok('the staff copy keeps the real code', JSON.stringify(W.EstimateV2UI._test.buildEstimatePayload('internal-view', W.EstimateV2UI._test.effectiveEstimate(), meta)).includes('RFG 240-TAMKO-HERITAGE'));
const printed = W.EstimateFinalization.printedCode;
ok('Standard and other companies keep their codes', printed('RFG 240-TAMKO-HERITAGE', 'good') === 'RFG 240-TAMKO-HERITAGE' && printed('RFG SYN', 'economy') === 'RFG SYN' && world(false).EstimateFinalization.printedCode('RFG 240-TAMKO-HERITAGE', 'economy') === 'RFG 240-TAMKO-HERITAGE');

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
