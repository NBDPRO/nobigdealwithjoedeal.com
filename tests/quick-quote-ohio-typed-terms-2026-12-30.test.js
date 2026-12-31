/**
 * tests/quick-quote-ohio-typed-terms-2026-12-30.test.js — J-135, from Lincoln's note on #3919.
 *
 * On an Ohio job over $25,000 no more than 10% may be taken before work begins
 * (ORC 4722.04; deposit-rule.js). Quick Quote's own terms followed that, but
 * terms typed by hand printed as typed, so "50% deposit" went through. Typed
 * terms are not used on such a quote now.
 *
 * Every name, address and price here is made up. Zero deps.
 * Run: node tests/quick-quote-ohio-typed-terms-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const t = K.suite('A typed deposit can\'t go over 10% on an Ohio job over $25,000');
const ok = t.ok;
const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const LAW = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));

const lead = (address) => ({ firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash' });
const OH = lead('100 Example Street, Dayton, OH 45402'), KY = lead('100 Example Street, Florence, KY 41042');
const HALF = '50% deposit to schedule the work. The balance is due at completion.';
const m = (price, l, over) => QQ.buildModel(Object.assign({ lines: [{ text: 'New roof', price: String(price) }], lead: l, termsText: HALF }, over));
const TEN = '10% deposit ($3,000.00) to schedule the work. $12,000.00 is due when your materials are delivered or work begins. The balance ($15,000.00) is due at completion.';

t.section('What prints');
{
  const x = m(30000, OH);
  ok('Ohio $30,000: the 10% terms, not the typed 50%', x.terms.text === TEN && x.terms.locked === true && x.terms.depositCents === 300000, x.terms);
  ok('…also when the typed words hold no number to check', m(30000, OH, { termsText: 'Half to order the shingles, the rest when we finish.' }).terms.text === TEN);
  ok('…on the PDF, the email and the saved record', QQ.renderHtml(x).indexOf('50% deposit') === -1 && QQ.buildEmail(x, null).text.indexOf('50% deposit') === -1 && QQ.toEstimateRecord(x).quickQuote.termsText === TEN && QQ.toEstimateRecord(x).quickQuote.termsDefault === true);
  const old = QQ.toEstimateRecord(m(20000, OH)); old.quickQuote.lines = [{ text: 'New roof', cents: 3000000 }];
  ok('a quote saved earlier with typed terms prints the 10% terms too', QQ.buildModel(Object.assign(QQ.inputFromRecord(old), { lead: OH })).terms.text === TEN);
  ok('one cent over $25,000 is held; $25,000.00 is not', m('25000.01', OH).terms.locked === true && m(25000, OH).terms.locked === false && m(25000, OH).terms.text === HALF);
  const opt = m(24500, OH, { options: [{ text: 'Gutters', price: '1850' }] });
  ok('an option that takes it over $25,000 holds it too', opt.terms.locked === true && /the deposit is 10% of the new total\.$/.test(opt.terms.text), opt.terms.text);
  ok('sales tax counts toward the price', m(24500, OH, { taxOn: true, taxPct: '7' }).terms.locked === true);
  ok('another company in Ohio is held to it as well, with a deposit rule or without', m(30000, OH, { depositConfig: { CASH_DEPOSIT_PCT: 5 } }).terms.locked && m(30000, OH, { depositConfig: { CASH_DEPOSIT_PCT: 0 } }).terms.text === 'Payment in full ($30,000.00) is due at completion.');
  ok('control: typed terms still print in Kentucky and on smaller Ohio jobs', m(30000, KY).terms.text === HALF && m(9000, OH).terms.text === HALF);
  ok('no state on the record: the rep is still told the limit was not checked', /could not be checked/.test(m(30000, lead('100 Example Street')).terms.warning) && m(30000, lead('100 Example Street')).terms.locked === false);
}

(async () => {
  t.section('The screen');
  {
    const dom = K.makeDom(), W = { _customerId: 'L1', _currentLead: OH, _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: LAW, db: {}, collection: () => 'jobs', getDocs: async () => ({ forEach() {} }),
      NBDQuickQuote: QQ, _userClaims: { companyId: QQ.NBD_OWNER_UID } };
    vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout });
    const own = 'Half when the gutters arrive.', rec = (cents) => ({ type: 'quick_quote', quickQuote: { lines: [{ text: 'New roof', cents }], options: [], termsText: own } });
    const $ = (id) => dom.document.getElementById(id);
    await W.openQuickQuote(rec(900000));
    ok('a small job opens with the typed terms in the box, ready to edit', $('qqTerms').value === own && $('qqTerms').readOnly === false && $('qqTermsLimit').hidden === true && $('qqTermsDefault').hidden === false, $('qqTerms').value);
    const price = dom.document.querySelectorAll('.qq-price')[0];
    const type = (v) => { price.value = v; K.fire(dom, price, 'input'); };
    type('30000');
    ok('typing a price over $25,000 locks the box on the 10% terms and says why', $('qqTerms').value === TEN && $('qqTerms').readOnly === true && $('qqTermsLimit').hidden === false && $('qqTermsDefault').hidden === true, $('qqTerms').value);
    type('9000');
    ok('back under it, the typed terms return', $('qqTerms').value === own && $('qqTerms').readOnly === false, $('qqTerms').value);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
