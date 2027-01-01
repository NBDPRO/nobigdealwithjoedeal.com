/**
 * tests/estimate-workmanship-years-2026-12-31.test.js — J-146 (items 5 and 17).
 * Every name, price and job is made up.
 *
 * An estimate of flat prices had no workmanship warranty line and no place to
 * enter one, so the length was typed into the option descriptions and the
 * Warranty section said nothing. The builder now has a years box for work with no roof or siding package. It prints through the one
 * reader every paper uses, saves, reopens, locks at signing, and the builder
 * says when a typed description promises another length.
 *
 * Zero deps. Run: node tests/estimate-workmanship-years-2026-12-31.test.js
 */
'use strict';
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const R = require('../docs/pro/js/customer-estimate-rows.js');
const t = K.suite('A workmanship warranty of its own on an estimate (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

const W = world(true), byId = {};
W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
  id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
W._user = { uid: 'u-test' };
W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
const V2 = W.EstimateV2UI, EF = W.EstimateFinalization, st = () => V2.getState();
const est = () => V2._test.effectiveEstimate(), save = () => copy(V2._test.buildSavePayload(est(), st()));
const META = { customer: { name: 'Pat Sample', address: '100 Example St, Dayton, OH 45402' }, estimate: { number: 'T-1', date: '2026-12-31' } };
const section = (e) => (/<h2>Warranty<\/h2>([\s\S]*?)<\/p>/.exec(EF.formatEstimate(e, 'retail-quote', META).html) || ['', ''])[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const box = () => byId.v2warranty, hint = () => byId.v2warrantyHint.textContent;

V2.open({ leadId: 'L1' });
V2.setJobMode('cash');
V2.addCustomLine({ desc: 'Two new windows with a 5-year workmanship warranty', amount: '3400' });

ok('a flat-price estimate offers the pick, and starts with none stated', box().hidden === false && byId.v2warrantyDefault.textContent === 'Blank = none stated. 0 = no workmanship warranty.' && byId.v2workmanshipYears.value === '');
ok('until one is picked the paper says what it said before', !/Workmanship/.test(section(est())) && save().workmanshipYears === null, section(est()));
ok('the builder says that a typed description promises a length the paper does not', /A description you typed says 5 years of workmanship, but the Warranty section prints no workmanship warranty\. Make them match\./.test(hint()), hint());

const total = est().total;
ok('picking 5 years prints it in the Warranty section', V2.setWorkmanshipYears('5') === true && /Workmanship: 5-year workmanship warranty\.$/.test(section(est())), section(est()));
ok('…and the note about a mismatch goes', !/Make them match/.test(hint()), hint());
ok('…and no price moves', est().total === total);
ok('picking another length than the description says so again', V2.setWorkmanshipYears('2') && /says 5 years of workmanship, but the Warranty section prints "2-year workmanship warranty"\./.test(hint()), hint());
ok('what is not a whole number of years is not taken', V2.setWorkmanshipYears('2.5') === false && st().workmanshipYears === 2 && R.estimateWarranty(Object.assign({}, est(), { workmanshipYears: 2.5 })).text === '');
V2.setWorkmanshipYears('5');
ok('the PDF is handed the same sentence', V2._test.buildEstimatePayload('retail-quote', est(), META).terms.warranty === '5-year workmanship warranty.', V2._test.buildEstimatePayload('retail-quote', est(), META).terms.warranty);

const doc = Object.assign({ id: 'e1' }, save());
W._estimates = [copy(doc)];
V2.setWorkmanshipYears('');
ok('control: it reopens', V2._test.rehydrateFromSaved('e1') !== false);
ok('saved and reopened: still 5 years, on the paper and in the pick', st().workmanshipYears === 5 && /5-year/.test(section(est())) && save().workmanshipYears === 5);
V2.setWorkmanshipYears('');
ok('cleared after reopening: gone from the paper, and saved as none', !/Workmanship/.test(section(est())) && save().workmanshipYears === null, section(est()));
ok('a saved estimate\'s own reader agrees (contract, certificate, customer page)', R.estimateWarranty(doc).text === '5-year workmanship warranty.' && R.estimateWarranty(doc).years === 5);

// ── the other kinds of work ────────────────────────────────────────────────
const gutters = { builder: 'template', sourceTemplates: ['x'], tierApplies: false, warrantyKind: 'install_default', warrantyParts: [{ kind: 'install_default', name: 'Window Replacement (1 EA)' }] };
ok('a job template keeps its own length until one is picked', R.estimateWarranty(gutters).text === '2-year workmanship warranty.' && R.estimateWarranty(Object.assign({}, gutters, { workmanshipYears: 5 })).text === '5-year workmanship warranty.', R.estimateWarranty(gutters));
for (const [what, e] of [
  ['a roof template', { builder: 'template', sourceTemplates: ['jt_rr_x'], tierApplies: true, tier: 'best', warrantyKind: 'roof' }],
  ['a siding package', { builder: 'template', sourceTemplates: ['s'], tierApplies: false, warrantyKind: 'siding', warrantyPackage: 'elite', warrantyParts: [{ kind: 'siding', name: 'Siding' }] }],
  ['a per-square roof', { priceMode: 'per-sq', tier: 'good' }],
  ['a catalog roof', { builder: 'v2', tier: 'good', rows: [{ code: 'RFG 240', total: 1 }] }],
]) ok(what + ' keeps the years its package promises, whatever is on the estimate', JSON.stringify(R.estimateWarranty(Object.assign({ workmanshipYears: 1 }, e))) === JSON.stringify(R.estimateWarranty(e)), R.estimateWarranty(e));
Object.assign(st(), { passThru: [], optionalLines: [] });
V2.loadPreset('small-repair');
Object.assign(st(), { workKind: null }); V2.setJobMode('cash');
ok('the pick is hidden on a catalog roof', R.estimateWarranty(est()) === null && box().hidden === true, [R.estimateWarranty(est()), box().hidden]);

// ── locked at signing ──────────────────────────────────────────────────────
const plain = copy(doc); delete plain.workmanshipYears;
ok('an estimate without the field keeps the fingerprint it had', R.pricedFingerprint(plain) === R.pricedFingerprint(Object.assign({}, plain, { workmanshipYears: null })) && !('workmanshipYears' in R.signedPriceSnapshot(plain)));
const signed = Object.assign({}, doc, { signedPrice: { fields: R.signedPriceSnapshot(doc), fingerprint: R.pricedFingerprint(doc) } });
ok('signed at 5 years, changed to 2: an unsigned change, and the signed copy still says 5', !R.hasUnsignedChanges(signed)
  && R.hasUnsignedChanges(Object.assign({}, signed, { workmanshipYears: 2 })) && R.estimateWarranty(R.signedView(Object.assign({}, signed, { workmanshipYears: 2 }))).years === 5);

// ── the deal page ──────────────────────────────────────────────────────────
ok('a deal made from flat prices carries no roof package\'s warranty', R.estimateWarranty({ workKind: null, priceMode: 'line-item', tierApplies: false }).text === ''
  && R.estimateWarranty({ workKind: null, priceMode: 'line-item', tierApplies: false, workmanshipYears: 5 }).text === '5-year workmanship warranty.');
ok('browser and server read it with the same code', K.read('docs/pro/js/customer-estimate-rows.js') === K.read('functions/customer-estimate-rows.js'));
t.done();
