/**
 * quick-quote-no-state-2026-12-30.test.js
 *
 * Joe 2026-12-30: "Yes to both" (the mixed address rule for a job over $25,000 with
 * no state on file too: no payment terms print until the state is filled in). Such
 * a quote printed a 50% deposit and only warned the rep that Ohio's 10% limit
 * (ORC 4722.04) could not be checked. The papers themselves are covered by
 * quick-quote-mixed-address-2026-12-30.test.js: both cases give the same terms.
 *
 * Every name, address and price here is made up. Zero deps.
 * Run: node tests/quick-quote-no-state-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), JS = path.join(ROOT, 'docs/pro/js');
const QQ = require(path.join(JS, 'quick-quote-logic.js'));
const LAW = require(path.join(JS, 'ky-insurance-law.js'));
const t = K.suite('Over $25,000, no payment terms while there is no state on file');
const ok = t.ok;

const lead = (address, over) => Object.assign({ firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash' }, over);
const m = (price, l, over) => QQ.buildModel(Object.assign({ lines: [{ text: 'New roof', price: String(price) }], lead: l }, over));
const WHY = 'This job is over $25,000 and its address has no state, so the quote prints no payment terms. Add the state, like OH or KY, to the address on the customer’s record.';
const blank = (x) => x.terms.kind === 'unclear' && x.terms.text === '' && x.terms.depositCents === 0 && x.terms.locked === true && x.terms.warning === WHY + (x.totals.taxNote ? ' Sales tax prints as to be confirmed until then.' : '');
const words = /Payment terms|deposit|processing fee/i;

t.section('When the terms are left off');
{
  ok('$30,000 with no state, or no address at all', blank(m(30000, lead('1 Test St, Dayton'))) && blank(m(30000, lead(''))));
  ok('…typed terms are left off too', blank(m(30000, lead('1 Test St'), { termsText: 'Half to start.' })));
  ok('an option or tax that takes it over counts', blank(m(24000, lead('1 Test St'), { options: [{ text: 'Gutters', price: '1000.01' }] })) && blank(m(24500, lead('1 Test St'), { taxOn: true, taxPct: '7' })));
  ok('$25,000.00 and under prints as before', m(25000, lead('1 Test St')).terms.kind === 'deposit50');
  ok('a ZIP alone is enough to tell', m(30000, lead('1 Test St, Dayton 45402')).terms.depositCents === 300000 && m(30000, lead('1 Test St', { zip: '41042' })).terms.depositCents === 1500000);
  ok('…and so is the state, as letters or spelled out', m(30000, lead('1 Test St', { state: 'OH' })).terms.depositCents === 300000 && m(30000, lead('1 Test St', { state: 'Ohio' })).terms.depositCents === 300000 && m(30000, lead('1 Test St', { state: 'kentucky' })).terms.depositCents === 1500000);
  ok('an insurance job with no state keeps "Nothing is due at signing"', ((k) => /^Nothing is due at signing/.test(m(30000, lead('1 Test St', { jobType: 'insurance' }), { kyInsurance: k.ky, insurance: k.insurance }).terms.text))(QQ.customerKind(lead('1 Test St', { jobType: 'insurance' }), [], LAW)));
  ok('no card link for any amount', ['deposit', 'base'].every((c) => !QQ.paymentLinkPlan(m(30000, lead('1 Test St')).totals, m(30000, lead('1 Test St')).terms, c, false).ok));
  const saved = QQ.toEstimateRecord(m(30000, lead('1 Test St')));
  ok('the terms come back once the state is there', /^10% deposit \(\$3,000\.00\)/.test(QQ.buildModel(Object.assign(QQ.inputFromRecord(saved), { lead: lead('1 Test St, Dayton, OH') })).terms.text));
}

t.section('What prints');
{
  const x = m(30000, lead('1 Test St'));
  ok('no terms on the PDF or in the email, and the rest is there', !words.test(QQ.renderHtml(x)) && !words.test(QQ.buildEmail(x, null).text) && QQ.renderHtml(x).includes('$30,000.00'));
  ok('the note to the rep never prints', !/no state/.test(QQ.renderHtml(x) + QQ.buildEmail(x, null).text + QQ.customerText(x)));
  ok('both copies of the quote logic are the same file', fs.readFileSync(path.join(JS, 'quick-quote-logic.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'functions/quick-quote-logic.js'), 'utf8'));
}

(async () => {
  t.section('The rep is told');
  const dom = K.makeDom(), $ = (id) => dom.document.getElementById(id);
  const W = { _customerId: 'L1', _currentLead: lead('1 Test St'), _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: LAW, NBDQuickQuote: QQ, _userClaims: { companyId: QQ.NBD_OWNER_UID },
    db: {}, collection: () => 'c', getDocs: async () => ({ forEach() {} }) };
  vm.runInNewContext(fs.readFileSync(path.join(JS, 'quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout });
  await W.openQuickQuote({ type: 'quick_quote', id: 'q1', quickQuote: { lines: [{ text: 'New roof', cents: 900000 }], options: [] } });
  const price = dom.document.querySelectorAll('.qq-price')[0];
  ok('a small job shows its terms', /^50% deposit/.test($('qqTerms').value) && !$('qqWarn').textContent.includes(WHY));
  price.value = '30000'; K.fire(dom, price, 'input');
  ok('typing a price over $25,000 empties and locks the box, and says why', $('qqTerms').value === '' && $('qqTerms').readOnly === true && $('qqWarn').textContent.includes(WHY), $('qqWarn').textContent);
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
