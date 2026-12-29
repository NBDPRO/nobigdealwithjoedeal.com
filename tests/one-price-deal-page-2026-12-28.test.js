/**
 * tests/one-price-deal-page-2026-12-28.test.js — the page a customer signs says
 * what they are buying. A repair went out as "Choose Your Roof Package" with two
 * or three prices for the same work; "What's Included" listed lines at zero and
 * stopped at 15; and with several packages offered it named one shingle under all
 * of them. Also from the same run through the CRM: Duplicate hid its own copy, and
 * the Call and Text buttons kept the old number after a phone edit.
 *
 * No dollar figure here is a real rate. Zero deps.
 * Run: node tests/one-price-deal-page-2026-12-28.test.js
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const world = require('./lib/estimate-world');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const w = world(true), JT = w.JobTemplates, U = w.EstimateV2UI, T = U._test, st = U.getState(), RS = w.NBDRoofSystems;
const open = (id, sel, opts) => {
  const d = JSON.parse(JSON.stringify(JT.buildEstimatePayload(JT.resolveSelection(sel.map((templateId) => ({ templateId })), Object.assign({ jobMode: 'cash' }, opts)), { owner: 'Test', addr: '1 Sample St, Mason, OH 45040' })));
  d.id = id; w._estimates = [d]; T.rehydrateFromSaved(id); st._reopenedClean = false;
  return d;
};
const CB = (() => {
  const c = { document: { getElementById: () => null, addEventListener() {}, querySelector: () => null }, console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout, clearTimeout, navigator: {}, addEventListener() {} };
  c.window = c; vm.createContext(c);
  ['docs/pro/js/estimate-config.js', 'docs/assets/js/financing-band.js'].forEach((f) => vm.runInContext(read(f), c));
  c._brand = () => ({ legalName: 'No Big Deal Home Solutions' }); c._isNbdPlatformTenant = () => true; c._user = { uid: 'U1' };
  c.NBDCustomerEstimateRows = w.NBDCustomerEstimateRows;
  vm.runInContext(read('docs/pro/js/close-board.js'), c);
  return c.CloseBoard;
})();
const lead = { id: 'L1', firstName: 'Dana', lastName: 'Test', address: '9 Elm St, Milford, OH 45150' };
const page = (est) => CB.generatePageHTML(CB.createFromEstimate(est, lead));
const cards = (h) => (h.match(/data-deal-tier="/g) || []).length;

// A repair and other work with no packages.
for (const [name, ids] of [['pipe boot repair', ['jt_rr_pipe_boot_1']], ['flashing and shingle repair', ['jt_lf_chimney_reflash', 'jt_rr_pipe_boot_1']], ['valley repair', ['jt_lf_valley_reflash_w']]]) {
  open('r', ids);
  const e = T.effectiveEstimate(), p = T.dealPricesFor(e), k = Object.keys(p);
  ok(name + ': one price, the estimate\'s own', k.length === 1 && p[k[0]] === e.total, p);
  ok(name + ': no second price saved with it', !T.buildSavePayload(e, st).tierRows);
  const h = page({ prices: p, scopeSummary: T.scopeNames(e, false), jobType: { workKind: 'repair', tierApplies: e.tierApplies, warrantyKind: 'repair', priceMode: 'line-item' } });
  ok(name + ': the page has one card and no package words', cards(h) === 1 && !/Choose Your Roof Package|selected roof package|>(Economy|Standard|Preferred|Elite|Beyond)<|★|shingle line|tier recommended/.test(h));
  ok(name + ': it says Your Price', />Your Price<\/div>/.test(h) && />Your Project<\/div>/.test(h) && /proceed with the work in this estimate/.test(h));
}

// A roof still offers its packages.
open('roof', ['jt_fr_asphalt_better'], { tier: 'better', measurements: { rawSqft: 2200, pitch: 6, ridgeLf: 40, eaveLf: 90, rakeLf: 60 } });
const e = T.effectiveEstimate(), p = T.dealPricesFor(e), several = Object.keys(p).length > 1;
ok('a roof still offers more than one package', several, p);
const names = T.scopeNames(e, true), shingle = T.packageShingles(e, p);
ok('with several packages, no one shingle is named for all of them', !names.some((n) => /Timberline|GAF|TAMKO|HDZ/i.test(n)) && names.includes('Shingles for the package you choose'), names);
ok('...and the package line names no package either (Lincoln, J-093)', !names.some((n) => /\b(Economy|Standard|Preferred|Elite|Beyond) roof system/.test(n)) && names.includes('Roof system for the package you choose'), names);
const PKGS = { lines: ['ECONOMY', 'BEST'].map((t) => ({ code: 'JT PKG-' + t, name: 'Elite roof system (25.3 SQ)', quantity: 1 })).concat([{ code: 'JT PKG-BEST-GARAGE', name: 'Elite roof system — Garage roof. Roof size used for this estimate: 700 square feet before waste.', quantity: 1 }]) };
ok('...a garage beside the house says so, and one package offered keeps its name', JSON.stringify(T.scopeNames(PKGS, true)) === JSON.stringify(['Roof system for the package you choose', 'Roof system for the package you choose, garage roof']) && T.scopeNames(PKGS, false)[0] === 'Elite roof system (25.3 SQ)', T.scopeNames(PKGS, true));
ok('each package card names its own shingle', shingle.good === 'GAF Timberline NS' && shingle.better === 'GAF Timberline HDZ' && shingle.best === 'GAF Timberline UHDZ', shingle);
const roof = page({ prices: p, scopeSummary: names, shingleNames: shingle, jobType: { workKind: 'replacement', tierApplies: true } });
ok('...and the page prints them', /GAF Timberline NS\. Scope exactly/.test(roof) && /GAF Timberline UHDZ\. Scope exactly/.test(roof) && /Choose Your Roof Package/.test(roof));
ok('one package offered: the shingle is named as it is', T.scopeNames(e, false).some((n) => /HDZ/.test(n)));
const T2 = Object.assign({}, e, { lines: e.lines.map((l) => (RS.isShingleCode(l.code) ? Object.assign({}, l, { code: 'RFG 240-OTHER-X', name: 'Another maker' }) : l)) });
ok('a shingle outside the lineup claims no maker on the cards', Object.keys(T.packageShingles(T2, p)).length === 0);

// What's Included.
const many = { lines: Array.from({ length: 22 }, (_, i) => ({ code: 'X' + i, name: 'Item ' + i, quantity: 1 })).concat([{ code: 'Z', name: 'Valley metal', quantity: 0 }, { code: 'Y', name: 'No quantity kept' }]) };
const inc = T.scopeNames(many, false);
ok('a line at zero is not listed as included', !inc.includes('Valley metal') && inc.includes('No quantity kept'));
ok('the list does not stop at 15', inc.length === 23, inc.length);
ok('...on the page either', (page({ prices: p, scopeSummary: inc }).match(/<li>✓ Item/g) || []).length === 22);

// The page's own script picks the only price.
ok('one price is already picked when the page opens', /cards\.length === 1[^\n]*selectTier/.test(read('docs/pro/deal-room.js')));

// Duplicate.
for (const [who, R] of [['page', w.NBDCustomerEstimateRows], ['server', require('../functions/customer-estimate-rows.js')]]) {
  const now = Date.UTC(2026, 5, 10), day = 86400000, J = (x) => R.isJunkEstimate(Object.assign({ id: 'a', name: 'Oak roof (copy)', grandTotal: 900 }, x), { now });
  ok(who + ': a copy made today shows in the list', J({ createdAt: { toMillis: () => now - 1000 } }) === false && J({ createdAt: { seconds: (now - day) / 1000 } }) === false);
  ok(who + ': an old copy nobody saved again is still hidden', J({ createdAt: new Date(now - 30 * day) }) === true && J({}) === true);
  ok(who + ': an old copy that was worked on shows', J({ createdAt: new Date(now - 30 * day), updatedAt: new Date(now - 20 * day) }) === false);
}

// Phone buttons.
const src = read('docs/pro/js/customer-edit-modal.js').replace(/\r\n/g, '\n'), fn = src.match(/function repointPhoneLinks[\s\S]*?\n}\n/);
ok('the edit form repoints the phone buttons', !!fn && /repointPhoneLinks\([^\n]*updates\.phone\)/.test(src));
if (fn) {
  const a = (href, row) => ({ href, hidden: false, getAttribute() { return this.href; }, setAttribute(_, v) { this.href = v; }, closest: () => row || null });
  const run = (list, was, now) => vm.runInNewContext(fn[0] + ';repointPhoneLinks(was,now)', { document: { querySelectorAll: () => list }, was, now });
  const l = [a('tel:15135550100'), a('sms:5135550100?&body=Hi%205135550100'), a('tel:8595550199'), a('tel:5135550100', {})];
  run(l, '(513) 555-0100', '513-555-0122');
  ok('call and text buttons dial the new number, the message stays, the company\'s number stays', l.map((x) => x.href).join() === 'tel:5135550122,sms:5135550122?&body=Hi%205135550100,tel:8595550199,tel:5135550122', l.map((x) => x.href));
  run(l, '5135550122', '');
  ok('no number left: the row\'s button hides', l[3].hidden === true && l[2].href === 'tel:8595550199');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
