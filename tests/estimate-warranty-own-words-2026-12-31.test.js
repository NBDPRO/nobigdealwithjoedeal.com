/**
 * tests/estimate-warranty-own-words-2026-12-31.test.js — J-146. Every name,
 * price and job is made up.
 *
 * Joe, 2026-12-31: the workmanship warranty boxes are his to decide. On work
 * with no roof or siding package the rep types any whole number of years (0 =
 * none) and may write the sentence too, for the estimate and for each option.
 * Nothing typed = what printed before. One reader answers for every paper, so
 * the quote, the PDF, the contract, the certificate, the deal page and the
 * presentation say the same thing, and words that name another length than the
 * box never print.
 *
 * Zero deps. Run: node tests/estimate-warranty-own-words-2026-12-31.test.js
 */
'use strict';
const vm = require('vm');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const R = require('../functions/customer-estimate-rows.js');
const t = K.suite('The workmanship warranty is the rep\'s to set: years and words, per estimate and per option (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

// ── the one reader ─────────────────────────────────────────────────────────
const JOB = { builder: 'template', sourceTemplates: ['x'], tierApplies: false, warrantyKind: 'install_default', warrantyParts: [{ kind: 'install_default', name: 'Window' }] };
const say = (o, job) => { const w = R.estimateWarranty(Object.assign({}, job || JOB, o)); return w && [w.years, w.text]; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
ok('nothing typed: the job type\'s own, as before', same(say({}), [2, '2-year workmanship warranty.']) && same(say({ workmanshipYears: null, workmanshipText: null }), say({})));
ok('any whole number of years up to 50', same(say({ workmanshipYears: 7 }), [7, '7-year workmanship warranty.']) && same(say({ workmanshipYears: 50 }), [50, '50-year workmanship warranty.']));
ok('0 is none', same(say({ workmanshipYears: 0 }), [null, '']));
ok('what is not a length changes nothing', [51, 2.5, -1, 'abc', ''].every((y) => same(say({ workmanshipYears: y }), say({}))));
ok('the rep\'s own words replace the sentence', same(say({ workmanshipYears: 5, workmanshipText: 'We fix leaks at the new trim for 5 years' }), [5, 'We fix leaks at the new trim for 5 years.']));
ok('words alone: the one length they name is the heading\'s too', same(say({ workmanshipText: 'Five (5) years on our labor.' }), [5, 'Five (5) years on our labor.']) && say({ workmanshipText: 'Labor for 5 years, caulk for 1 year.' })[0] === null);
ok('…nor words that name a second length beside the box\'s', same(say({ workmanshipYears: 5, workmanshipText: '5 years for windows, and 20 years for trim.' }), [5, '5-year workmanship warranty.']) && R.warrantyConflict(5, '5 years for windows, and 20 years for trim.') === 20);
ok('words that name another length than the box never print', same(say({ workmanshipYears: 2, workmanshipText: '5-year warranty on labor.' }), [2, '2-year workmanship warranty.']) && same(say({ workmanshipYears: 2, workmanshipText: 'Labor for 18 months.' }), [2, '2-year workmanship warranty.']));
const MIX = Object.assign({}, JOB, { warrantyKind: 'mixed', warrantyPackage: 'elite', warrantyParts: [{ kind: 'siding', name: 'Siding' }, { kind: 'install_default', name: 'Window' }] });
ok('a roof or siding package keeps its promise, whole job or part of it', [MIX, { priceMode: 'per-sq', tier: 'economy' }, { builder: 'v2', tier: 'economy', rows: [{ code: 'RFG 240', total: 1 }] }, Object.assign({}, JOB, { warrantyKind: 'roof', tierApplies: true, tier: 'economy' })]
  .every((e) => R.canSetWarranty(e) === false && same(R.estimateWarranty(Object.assign({ workmanshipYears: 20, workmanshipText: 'Mine.' }, e)), R.estimateWarranty(e))));

// ── the builder ────────────────────────────────────────────────────────────
const W = world(true), byId = {};
W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };
W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
  id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
W._user = { uid: 'u-test' };
W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: '100 Example St, Dayton, OH 45402' }];
const V2 = W.EstimateV2UI, EF = W.EstimateFinalization, st = () => V2.getState(), est = () => V2._test.effectiveEstimate(), save = () => copy(V2._test.buildSavePayload(est(), st()));
const META = { customer: { name: 'Pat Sample', address: '100 Example St, Dayton, OH 45402' }, estimate: { number: 'T-1', date: '2026-12-31' } };
const quote = () => K.parseTags(EF.formatEstimate(est(), 'retail-quote', META).html).$('body').text.replace(/\s+/g, ' ');
const hint = () => byId.v2warrantyHint.textContent;
const WORDS = 'We come back and fix our labor on the new trim for 5 years, one <visit> a year';
V2.open({ leadId: 'L1' });
V2.setJobMode('cash');
V2.addCustomLine({ desc: 'New trim', amount: '3400' });
const total = est().total;
V2.setWorkmanship({ years: '5', text: WORDS });
ok('the quote and the PDF print the rep\'s sentence', quote().indexOf('Workmanship: ' + WORDS + '.') !== -1 && V2._test.buildEstimatePayload('retail-quote', est(), META).terms.warranty === WORDS + '.', quote());
ok('…and no price moves', est().total === total);
ok('typed marks are text on the quote, never markup', EF.formatEstimate(est(), 'retail-quote', META).html.indexOf('one &lt;visit&gt; a year') !== -1);
V2.setWorkmanship({ years: '2' });
ok('the box says 2, the words say 5: the builder says so, and what prints meanwhile', /your warranty words say 5 years, but the years box says 2\. Until they match, every paper prints "2-year workmanship warranty"\./.test(hint()) && /Workmanship: 2-year workmanship warranty\./.test(quote()), hint());
V2.setWorkmanship({ years: '60' });
ok('a length off the scale is refused in words, and the last one stays', /"60" is not a length\. Type a whole number from 0 to 50\./.test(hint()) && st().workmanshipYears === 2, hint());
V2.setWorkmanship({ years: '0', text: '' });
ok('0: the quote says there is none', /Workmanship: No workmanship warranty\./.test(quote()) && save().workmanshipYears === 0);
W._estimates = [Object.assign({ id: 'z' }, save())];
ok('…and it is still 0 after a save and a reopen, not blank', V2._test.rehydrateFromSaved('z') !== false && st().workmanshipYears === 0 && /Workmanship: No workmanship warranty\./.test(quote()));
V2.setWorkmanship({ years: '', text: 'Lifetime warranty on labor' });
ok('"lifetime" is pointed out', /The company rule is a written number of years\./.test(hint()), hint());
V2.setWorkmanship({ years: '', text: '' });
ok('both blank: back to what the job says', st().workmanshipYears === null && save().workmanshipYears === null && save().workmanshipText === null);

// ── each option its own ────────────────────────────────────────────────────
Object.assign(st(), { passThru: [], optionalLines: [] });
V2.addCustomLine({ desc: 'Vinyl windows', amount: '3400', pick: true });
V2.addCustomLine({ desc: 'Wood windows', amount: '4700', pick: true });
V2.setWorkmanship({ years: '2' });
const [one, two] = [st().passThru[0].code, st().optionalLines[0].code];
ok('one length for the whole estimate: said once, in the Warranty section', est().quoteOptions.every((o) => o.warranty === null) && !/Warranty: 2-year/.test(quote()) && /Workmanship: 2-year/.test(quote()));
V2.setWorkmanship({ years: '10', text: 'Ten years on the wood windows, labor only' }, two);
ok('an option with its own: every option says its warranty', same(est().quoteOptions.map((o) => o.warranty), ['2-year workmanship warranty.', 'Ten years on the wood windows, labor only.'])
  && /Warranty: 2-year workmanship warranty\. .*Warranty: Ten years on the wood windows, labor only\./.test(quote()) && /The payment terms and warranty below are for Option 1\. Each option above has its own\./.test(quote()), quote());
ok('…and the Warranty section still speaks for the one in the total', /Workmanship: 2-year workmanship warranty\./.test(quote()) && save().workmanshipYears === 2);
V2.pickOption(two);
ok('the other one picked: the Warranty section, the contract and the rest follow it', /Workmanship: Ten years on the wood windows, labor only\./.test(quote()) && R.estimateWarranty(save()).years === 10, quote());
const doc = Object.assign({ id: 'e1' }, save());
W._estimates = [copy(doc)];
V2._test.rehydrateFromSaved('e1');
ok('saved and reopened: the same boxes and the same papers', st().workmanshipYears === 2 && same(copy(est().quoteOptions), doc.quoteOptions) && /Workmanship: Ten years/.test(quote()) && save().workmanshipYears === 10, [st().workmanshipYears, est().quoteOptions]);
V2.pickOption(one);
ok('picked back: the estimate\'s own 2 years, not the other option\'s 10', R.estimateWarranty(save()).text === '2-year workmanship warranty.' && st().optionalLines[0].workmanshipYears === 10);
V2.setWorkmanship({ years: '0' }, one);
ok('none on one option only is said beside it', est().quoteOptions[0].warranty === 'No workmanship warranty.' && /Workmanship: No workmanship warranty\./.test(quote()), est().quoteOptions);

// ── the other papers, from the saved estimate ──────────────────────────────
const D = { console: { log() {}, warn() {}, error() {} }, document: { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {}, setAttribute() {} }), querySelector: () => null, querySelectorAll: () => [], head: { appendChild() {} }, body: { appendChild() {} } },
  addEventListener() {}, location: { origin: 'https://example.test' }, setTimeout: () => 0, _brand: () => ({ legalName: 'No Big Deal Home Solutions', colors: {}, contact: {} }) };
D.window = D; D.self = D;
vm.createContext(D);
['tenant-rules', 'estimate-config', 'customer-estimate-rows', 'deposit-rule', 'document-generator', 'document-generator-templates', 'warranty-cert', 'close-board'].forEach((f) => vm.runInContext(K.read('docs/pro/js/' + f + '.js'), D, { filename: f }));
const paper = (saved) => { const w = R.estimateWarranty(saved); return { workmanshipWarranty: w.text, workmanshipWarrantyYears: w.years, workmanshipOwnWords: w.ownWords === true, warrantyTier: '' }; };
const contract = D.NBDDocGen.renderWarrantyFor(paper(doc)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the contract: the same years in its heading and the same words', /10-Year Workmanship Warranty/.test(contract) && contract.indexOf('Ten years on the wood windows, labor only.') !== -1, contract);
const cert = D.NBDDocGen.renderWarrantyCertificate(paper(doc)).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
ok('the certificate: the same, and no promise of ours added to the rep\'s words', /10-YEAR WORKMANSHIP WARRANTY/.test(cert) && cert.indexOf('Ten years on the wood windows, labor only.') !== -1 && !/repaired at no cost/.test(cert), cert.slice(0, 900));
ok('…while the standard sentence keeps the one it had', /5-year workmanship warranty\. If a defect in the workmanship it covers appears within that period, it will be repaired at no cost to you\./.test(D.NBDDocGen.renderWarrantyCertificate({ workmanshipWarranty: '5-year workmanship warranty.', workmanshipWarrantyYears: 5, warrantyTier: '' }).replace(/\s+/g, ' ')));
D._estimates = [Object.assign({ leadId: 'L1' }, doc, { id: 'e1', leadId: 'L1' })];
const fx = vm.runInContext('_wcFromEstimate({ id: "L1" })', D);
ok('the certificate screen reads it from the estimate', fx.years === 10 && fx.jobText === 'Ten years on the wood windows, labor only.', fx);
ok('another company\'s rep set it: its certificate says so too, not only its settings\' sentence', /Ten years on the wood/.test(vm.runInContext('_wcJobLines(false, _wcFromEstimate({ id: "L1" }))', D).workmanship || ''));
ok('…and one nobody set still prints that company\'s own sentence or none', vm.runInContext('_wcJobLines(false, { jobText: "2-year workmanship warranty.", years: 2 })', D).workmanship === null);
const jt = { workKind: null, priceMode: 'line-item', tierApplies: false, workmanshipYears: doc.workmanshipYears, workmanshipText: doc.workmanshipText };
ok('the deal page\'s card prints the same words', D.CloseBoard.homeownerCards({ prices: { good: 4700 }, jobType: jt })[0].warranty === 'Ten years on the wood windows, labor only.');
const P = vm.createContext({ console: D.console });
P.window = P;
vm.runInContext(K.read('docs/pro/js/layouts/present-logic.js'), P);
let handed = null;
P.NBDPresentLogic.homeownerView({ est: Object.assign({}, doc, { id: 'e1' }), lead: {}, brand: {}, now: Date.now() }, { CB: { homeownerCards: (o) => { handed = o.jobType; return []; } }, CER: R, DR: D.NBDDepositRule });
ok('…and the presentation is handed them', !!handed && handed.workmanshipYears === 10 && handed.workmanshipText === doc.workmanshipText, handed);
const { jsPDF } = require('../docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js');
const PDF = require('../docs/pro/js/customer-estimate-pdf.js');
const words = (d, tr) => { const j = new jsPDF('p', 'mm', 'letter'); PDF.draw(j, d, { lead: { firstName: 'Pat', lastName: 'Sample' }, brand: { legalName: 'No Big Deal Home Solutions' }, rows: R, tenantRules: tr });
  return [...Buffer.from(j.output('arraybuffer')).toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1')).join(' ').replace(/\s+/g, ' '); };
ok('the customer page\'s PDF: each option\'s, and the picked one\'s', /Warranty: 2-year workmanship warranty\./.test(words(doc)) && /Workmanship warranty: Ten years on the wood windows, labor only\./.test(words(doc)), words(doc));
const unset = Object.assign({}, doc, { quoteOptions: null, workmanshipYears: null, workmanshipText: null });
ok('…a flat-price estimate nobody set one on prints none there, as on its quote', !/arranty:/.test(words(unset)));
ok('…one set to 0 says there is none, as on its quote', /Workmanship warranty: No workmanship warranty\./.test(words(Object.assign({}, unset, { workmanshipYears: 0 }))));
ok('…a job with its own warranty prints it without anyone setting it, as on its quote', /Workmanship warranty: 2-year workmanship warranty\./.test(words(Object.assign({}, unset, JOB))));
const ROOF = { builder: 'v2', priceMode: 'per-sq', tier: 'economy', lead: null, grandTotal: 9000, rows: [{ code: 'RFG 240', desc: 'Shingles', qty: '20 SQ', total: 9000 }] };
const NBD = { isPlatformTenant: () => true };
ok('…a roof package prints its own years, in NBD\'s name only', /Workmanship warranty: 1-year workmanship warranty \(Economy package\)\./.test(words(ROOF, NBD)) && /: 10-year workmanship warranty \(Preferred package\)\./.test(words(Object.assign({}, ROOF, { tier: 'better' }), NBD))
  && !/arranty:/.test(words(ROOF, { isPlatformTenant: () => false })), words(ROOF, NBD));

ok('…and the years on it are the company\'s one list', ['economy', 'good', 'better', 'best', 'beyond'].every((k) => new RegExp(': ' + W.NBD_ESTIMATE_CONFIG.TIER_LABOR_YEARS[k] + '-year ').test(words(Object.assign({}, ROOF, { tier: k }), NBD))));

// ── signing ────────────────────────────────────────────────────────────────
const signed = Object.assign({}, doc, { signedPrice: { fields: R.signedPriceSnapshot(doc), fingerprint: R.pricedFingerprint(doc) } });
ok('the words lock at signing with the years', !R.hasUnsignedChanges(signed) && R.hasUnsignedChanges(Object.assign({}, signed, { workmanshipText: 'Changed.' })) && R.estimateWarranty(R.signedView(Object.assign({}, signed, { workmanshipText: 'Changed.' }))).text === 'Ten years on the wood windows, labor only.');
const plain = copy(doc); delete plain.workmanshipText; delete plain.workmanshipYears;
ok('an estimate with neither keeps the fingerprint it had', R.pricedFingerprint(plain) === R.pricedFingerprint(Object.assign({}, plain, { workmanshipYears: null, workmanshipText: null })));
ok('browser and server read it with the same code', K.read('docs/pro/js/customer-estimate-rows.js') === K.read('functions/customer-estimate-rows.js'));
t.done();
