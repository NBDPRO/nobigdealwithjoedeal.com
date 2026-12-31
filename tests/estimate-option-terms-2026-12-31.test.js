/**
 * tests/estimate-option-terms-2026-12-31.test.js — J-146 (items 2, 9 and part of
 * 10), from a two-option window quote. Every name, price and job is made up.
 *
 *   1. Only the picked option had a deposit and a balance. Each option now says
 *      its own, from deposit-rule.js, on every paper that lists the options.
 *   2. An option can carry the rep's own name instead of "Option 1".
 *   3. The picked option's description prints once, not in the scope and again
 *      under Your Options, and an option's total stays on one line.
 *
 * Needs functions/ deps (handlebars) for the server PDF.
 * Run: node tests/estimate-option-terms-2026-12-31.test.js
 */
'use strict';
const path = require('path');
const K = require('./lib/src-kit');
const world = require('./lib/estimate-world');
const ROOT = path.join(__dirname, '..');
const t = K.suite('Each option says its own deposit, balance and name (J-146)');
const ok = t.ok;
const copy = (v) => JSON.parse(JSON.stringify(v));

function builder(address) {
  const W = world(true);
  W._userClaims = { companyId: W.NBDTenantRules.OWNER_UID };   // NBD's own deposit rule
  const byId = {};
  W.document.getElementById = (id) => (byId[id] = byId[id] || Object.assign(W.document.createElement('div'), {
    id, children: [], options: [], removeAttribute() {}, replaceChildren() {}, insertBefore: (n) => n, after() {}, contains: () => true }));
  W._user = { uid: 'u-test' };
  W._leads = [{ id: 'L1', firstName: 'Pat', lastName: 'Sample', address: address || '100 Example St, Dayton, OH 45402' }];
  const V2 = W.EstimateV2UI;
  V2.open({ leadId: 'L1' });
  V2.setJobMode('cash');
  V2.getState().noSalesTax = true;   // the rep's tick: these amounts are the prices as typed
  const est = () => V2._test.effectiveEstimate();
  return { W, V2, st: () => V2.getState(), est, save: () => copy(V2._test.buildSavePayload(est(), V2.getState())) };
}
const LONG = 'Take out two old wood windows on the front of the house, set two new vinyl double-hung windows, insulate, seal and trim both, and haul the old ones away';
const B = 'The same two windows with new exterior wood trim';
const META = { customer: { name: 'Pat Sample', address: '100 Example St' }, estimate: { number: 'T-1' } };
const twoOptions = (b, a, c) => {
  b.V2.addCustomLine({ desc: LONG, amount: a, pick: true });
  b.V2.addCustomLine({ desc: B, amount: c, pick: true });
  return b;
};
const count = (text, s) => text.split(s).length - 1;

// ── 1. the terms ───────────────────────────────────────────────────────────
const b = twoOptions(builder(), '3400', '4700');
{
  const [one, two] = b.est().quoteOptions;
  ok('the picked option prints the estimate\'s own terms', one.terms === b.est().depositPlan.summary && /50% deposit of \$1,700 .*balance of \$1,700/.test(one.terms), one);
  ok('the other option has its own half and its own balance', /50% deposit of \$2,350 .*balance of \$2,350/.test(two.terms), two);
  ok('picking it asks exactly for what it said', b.V2.pickOption(b.st().optionalLines[0].code) && b.est().depositPlan.summary === two.terms, b.est().depositPlan.summary);
  b.V2.pickOption(b.st().optionalLines[0].code);

  const small = twoOptions(builder(), '900', '2400').est().quoteOptions;
  ok('one under the deposit line and one over it: each by its own total', /^No deposit\. The full \$900/.test(small[0].terms) && /deposit of \$1,200/.test(small[1].terms), small.map((o) => o.terms));
  const big = twoOptions(builder(), '9000', '30000').est().quoteOptions;
  ok('Ohio\'s 10% limit is applied to the option it applies to, and only that one', /50% deposit of \$4,500/.test(big[0].terms) && /10% deposit of \$3,000/.test(big[1].terms), big.map((o) => o.terms));
  const other = twoOptions(builder(), '3400', '4700');
  other.W._userClaims = { companyId: 'someOtherCompany' };
  ok('another company\'s options follow its own rule, never NBD\'s half', other.est().quoteOptions.every((o) => /^No deposit\./.test(o.terms)), other.est().quoteOptions);
  const taxed = twoOptions(builder(), '3400', '4700');
  Object.assign(taxed.st(), { noSalesTax: false, county: 'hamilton-oh' });
  const tq = taxed.est().quoteOptions;
  ok('with sales tax on, the deposit is half of the taxed total', taxed.est().tax > 0 && tq.every((o) => {
    const m = /deposit of \$([\d,.]+) .*balance of \$([\d,.]+) /.exec(o.terms).slice(1).map((s) => Math.round(Number(s.replace(/,/g, '').replace(/\.$/, '')) * 100));
    return m[0] + m[1] === o.totalCents && Math.abs(m[0] - m[1]) <= 100;
  }), tq);
  const alone = builder(); alone.V2.addCustomLine({ desc: B, amount: '3400' });
  ok('an estimate with no options gains no option block', !alone.est().quoteOptions && alone.est().depositPlan.depositCents === 170000);
}

// ── 2. the names ───────────────────────────────────────────────────────────
const doc = (() => {
  const code2 = b.st().optionalLines[0].code;
  ok('an option takes the rep\'s own name, tidied', b.V2.setOptionName(code2, '  Windows   and new trim ') === true && b.est().quoteOptions[1].label === 'Windows and new trim');
  ok('the same name again changes nothing, and a line that is no option has none', b.V2.setOptionName(code2, 'Windows and new trim') === false && b.V2.setOptionName('nope', 'x') === false);
  ok('the one left alone is still Option 1', b.est().quoteOptions[0].label === null && b.est().lines[0].name === 'Option 1: ' + LONG);
  b.V2.pickOption(code2);
  ok('a named option leads its line with that name', b.est().lines[0].name === 'Windows and new trim: ' + B, b.est().lines[0].name);
  const d = Object.assign({ id: 'e1' }, b.save());
  b.W._estimates = [copy(d)];
  ok('control: it reopens', b.V2._test.rehydrateFromSaved('e1') !== false);
  ok('saved and reopened: the name and the rep\'s words both come back', b.st().passThru[0].optionName === 'Windows and new trim' && b.st().passThru[0].desc === B, b.st().passThru[0]);
  const again = b.save();
  ok('saved again: the same options, names and terms', JSON.stringify([again.quoteOptions, again.optionPicked, again.optionalLines, again.rows[0].desc]) === JSON.stringify([d.quoteOptions, d.optionPicked, d.optionalLines, d.rows[0].desc]), again.quoteOptions);
  ok('a blank name goes back to the number', b.V2.setOptionName(code2, ' ') === true && b.est().quoteOptions[1].label === null && b.est().lines[0].name === 'Option 2: ' + B);
  b.V2.pickOption(b.st().optionalLines[0].code);
  b.V2.setOptionName(code2, 'Windows and new trim');
  return Object.assign({ id: 'e2' }, b.save());
})();

// ── 3. the papers ──────────────────────────────────────────────────────────
{
  const EF = b.W.EstimateFinalization, est = b.est();
  const html = EF.formatRetailQuote(est, META).html, text = K.parseTags(html).$('body').text.replace(/\s+/g, ' ');
  ok('on-screen quote: both options, each with its own terms', est.quoteOptions.every((o) => text.indexOf(o.terms) !== -1) && /Windows and new trim: The same two windows/.test(text), text);
  ok('it says which option the payment terms below are for', /The payment terms below are for Option 1\. Each option above has its own\./.test(text));
  ok('the long description prints once, and the scope points to it', count(text, LONG) === 1 && /Option 1 \(described under Your Options\)/.test(text), count(text, LONG));
  ok('an option\'s total never breaks across two lines', K.parseTags(html).$$('td.opt-total').length === 2 && /\.opt-total\{[^}]*white-space:nowrap/.test(html));
  const cards = EF.optionRows(est, true);
  ok('beside package cards the terms stay on the cards', cards.rows.every((r) => !r.terms) && !/payment terms below/.test(cards.note), cards);
  const old = Object.assign({}, est, { quoteOptions: est.quoteOptions.map(({ n, name, picked, totalCents, diffCents }) => ({ n, name, picked, totalCents, diffCents })) });
  ok('options saved before this print with no terms and no promise of any', !/opt-terms">|payment terms below/.test(EF.formatRetailQuote(old, META).html));
  const lone = builder(); lone.V2.addCustomLine({ desc: LONG, amount: '640' });
  const plain = EF.formatRetailQuote(lone.est(), META).html;
  ok('with nothing to choose, the scope keeps the whole description, across the page', plain.indexOf(LONG) !== -1 && !/described under/.test(plain) && /grid-template-columns:1fr;/.test(plain));

  let H = null;
  try {
    H = require(path.join(ROOT, 'functions/node_modules/handlebars'));
    const R = require(path.join(ROOT, 'functions/render-pdf.js'));
    R._registerPartialsOnce(); R._registerHelpersOnce();
  } catch (e) { H = null; }
  const pay = b.V2._test.buildEstimatePayload('retail-quote', est, META);
  ok('the PDF is handed the same rows and the same scope names', JSON.stringify(pay.options) === JSON.stringify(EF.optionRows(est, false)) && pay.lines[0].description === 'Option 1 (described under Your Options)', pay.lines);
  ok('functions/ deps are here (handlebars, render-pdf.js)', !!H);
  if (H) {
    const make = H.compile(K.read('functions/print/templates/estimate.hbs'));
    const draw = (p) => K.parseTags('<div id="pdf">' + make(Object.assign({}, p, { company: { isNbd: false, footerName: 'Test Roofing Co', name: 'Test Roofing Co', seal: 'TRC', affiliates: [] } })) + '</div>').$('#pdf').text.replace(/\s+/g, ' '), words = draw(pay);
    const own = Object.assign({}, pay, { options: { note: pay.options.note, rows: pay.options.rows.map((r, i) => Object.assign({}, r, { warranty: 'Warranty: ' + (i + 2) + '-year workmanship warranty.' })) } });
    ok('…and its own warranty when it has one', /Warranty: 2-year workmanship warranty\..*Warranty: 3-year workmanship warranty\./.test(draw(own)) && !/Warranty: \d/.test(words));
    ok('downloaded PDF: each option\'s terms, and the description once', est.quoteOptions.every((o) => words.indexOf(o.terms) !== -1) && count(words, LONG) === 1, words.slice(0, 900));
  }

  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
  const j = new jsPDF('p', 'mm', 'letter');
  PDF.draw(j, doc, { lead: { firstName: 'Pat', lastName: 'Sample' }, brand: { legalName: 'No Big Deal Home Solutions' }, rows: require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js')) });
  const words = [...Buffer.from(j.output('arraybuffer')).toString('latin1').matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1')).join(' ').replace(/\s+/g, ' ');
  ok('the customer page\'s PDF: the same', doc.quoteOptions.every((o) => words.indexOf(o.terms) !== -1) && count(words, LONG) === 1 && /Windows and new trim: The same two windows/.test(words) && /Option 1 \(described under Your Options\)/.test(words), words);
}
t.done();
