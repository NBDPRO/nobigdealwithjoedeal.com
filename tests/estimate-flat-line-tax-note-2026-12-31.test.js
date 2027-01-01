/**
 * tests/estimate-flat-line-tax-note-2026-12-31.test.js — J-146 (item 3). Every
 * name, price and job is made up.
 *
 * A first flat-price line used to turn sales tax off by itself (J-021), and
 * nothing said so: the estimate went out with no tax and the rep found out
 * later. Joe, 2026-12-31: "Start with tax on". Flat prices now start taxed like
 * every new estimate, at the job's own rate. Overhead & profit still starts off.
 * When either is off the builder says it beside the lines, for as long as it is so.
 *
 * Zero deps. Run: node tests/estimate-flat-line-tax-note-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('Flat prices start with sales tax on, and the builder says when it is off (J-146)');
const ok = t.ok;

const W = world(true), byId = {};
W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
  id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
W._user = { uid: 'u-test' };
W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
const V2 = W.EstimateV2UI, st = () => V2.getState(), est = () => V2._test.effectiveEstimate();
const note = () => (byId.v2customOff.hidden ? '' : byId.v2customOff.textContent);
V2.open({ leadId: 'L1' });
V2.setJobMode('cash');

V2.loadPreset('small-repair');
ok('a catalog estimate says nothing', note() === '', note());
V2.addCustomLine({ desc: 'Haul away', amount: '75' });
ok('a flat line beside catalog lines leaves the tax on, and says nothing', est().tax > 0 && note() === '', note());

V2.open({ leadId: 'L1', fresh: true });
Object.assign(st(), { scope: [], passThru: [], optionalLines: [], noSalesTax: false, ohpOn: null, county: 'hamilton-oh' });
V2.setJobMode('cash');
ok('control: nothing on the estimate, nothing said', note() === '', note());
V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
const c = (v) => Math.round(v * 100);
let e = est();
ok('the first flat line keeps sales tax on, at the job\'s county rate, and starts with no overhead & profit', st().noSalesTax === false && st().ohpOn === false
  && e.taxRate > 0 && c(e.tax) === Math.round(340000 * e.taxRate) && c(e.total) === 340000 + c(e.tax), [st().noSalesTax, st().ohpOn, e.taxRate, e.tax, e.total]);
ok('…and the builder does not say the tax is off', !/Sales tax/.test(note()) && byId.v2noSalesTax.checked === false, note());
ok('it is saved taxed, with the tax box as it is', V2._test.buildSavePayload(e, st()).noSalesTax === false && c(V2._test.buildSavePayload(e, st()).grandTotal) === c(e.total));
V2.setJobMode('insurance');
ok('an insurance job still carries no sales tax', c(est().total) === 340000 && !(est().tax > 0), est().total);
V2.setJobMode('cash');
st().noSalesTax = true; V2.setOptIn('ohpOn', false);
ok('the rep ticks "No sales tax": the flat price goes out as typed', est().total === 3400 && !(est().tax > 0), est().total);
ok('…and the builder says so, and where to turn the tax on', /^Sales tax is off on this estimate.*untick "No sales tax" below\. Overhead & profit is off too\./.test(note()), note());
st().noSalesTax = false; V2.setOptIn('ohpOn', false);
ok('tax switched on: that half of the note goes', est().tax > 0 && /^Overhead & profit is off\. /.test(note()) && !/Sales tax/.test(note()), note());
V2.setOptIn('ohpOn', true);
ok('both on: nothing to say', note() === '', note());
V2.addCustomLine({ desc: 'Haul away', amount: '75' });
ok('another flat line leaves the tax box alone', st().noSalesTax === false);
st().noSalesTax = true; V2.addCustomLine({ desc: 'Paint the trim', amount: '100' });
ok('…ticked or not', st().noSalesTax === true && est().total === 3575, est().total);
V2.setJobMode('insurance');
ok('an insurance scope never carries tax, so it says nothing', note() === '', note());
const html = K.read('docs/pro/js/estimate-v2-ui.js');
ok('the note is read out when it changes', /id="v2customOff" role="status" aria-live="polite" hidden/.test(html));

// A company with no tax rate of its own: nothing is made up, and a cash job is not called insurance.
W._userClaims = { companyId: 'other-co' };
V2.open({ leadId: 'L1', fresh: true });
Object.assign(st(), { scope: [], passThru: [], optionalLines: [], noSalesTax: false, ohpOn: null, county: '' });
V2.setJobMode('cash'); V2.addCustomLine({ desc: 'Two new windows', amount: '3400' });
ok('a company with no rate set charges none, and its cash job reads $0.00', est().total === 3400 && /Tax: <strong>\$0\.00<\/strong> \(0\.00%\)/.test(byId.v2rollup.innerHTML), [est().total, byId.v2rollup.innerHTML]);
t.done();
