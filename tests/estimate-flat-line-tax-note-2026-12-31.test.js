/**
 * tests/estimate-flat-line-tax-note-2026-12-31.test.js — J-146 (item 3). Every
 * name, price and job is made up.
 *
 * A first flat-price line turns sales tax and overhead & profit off by itself
 * (Joe's pick, J-021), and nothing said so: the estimate went out with no tax
 * and the rep found out later. The builder now says it beside the lines, for as
 * long as it is so. No price moves.
 *
 * Zero deps. Run: node tests/estimate-flat-line-tax-note-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const t = K.suite('The builder says when flat prices go out with no sales tax (J-146)');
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
ok('the first flat line still starts with no sales tax and no overhead & profit', st().noSalesTax === true && st().ohpOn === false && est().total === 3400, [st().noSalesTax, st().ohpOn, est().total]);
ok('…and the builder now says so, and where to turn the tax on', /^Sales tax is off on this estimate.*untick "No sales tax" below\. Overhead & profit is off too\./.test(note()), note());
st().noSalesTax = false; V2.setOptIn('ohpOn', false);
ok('tax switched on: that half of the note goes', est().tax > 0 && /^Overhead & profit is off\. /.test(note()) && !/Sales tax/.test(note()), note());
V2.setOptIn('ohpOn', true);
ok('both on: nothing to say', note() === '', note());
st().noSalesTax = true; V2.setJobMode('insurance');
ok('an insurance scope never carries tax, so it says nothing', note() === '', note());
const html = K.read('docs/pro/js/estimate-v2-ui.js');
ok('the note is read out when it changes', /id="v2customOff" role="status" aria-live="polite" hidden/.test(html));
t.done();
