/**
 * tests/quick-quote-one-number-2026-12-30.test.js — J-135 A11.
 *
 * One Quick Quote carried three numbers: the top of the PDF button's paper and
 * the downloaded file's name each used a different piece of the record's own
 * id, and everything else used the quote's real number. Every place a customer
 * or the office reads it now says the real one. Other estimates keep theirs.
 *
 * Every name and address here is made up. Zero deps.
 * Run: node tests/quick-quote-one-number-2026-12-30.test.js
 */
'use strict';
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const t = K.suite('One Quick Quote, one number');
const ok = t.ok;

const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
const PDF = require(path.join(ROOT, 'docs/pro/js/customer-estimate-pdf.js'));
const CR = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const QQ = require(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'));
const LAW = require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js'));
const server = require(path.join(ROOT, 'functions/quick-quote.js'));

const ID = 'x7k2mPQRstuv', LEAD = { firstName: 'Pat', lastName: 'Sample', address: '100 Example Street, Dayton, OH 45402', email: 'pat@example.com', customerId: 'NBD-0000' };
const NO = QQ.quoteNumber('NBD-0000', '2026-12-30', ID);
const model = QQ.buildModel({ lines: [{ text: 'Gutters', price: '1350' }], lead: LEAD, number: NO, quoteDate: '2026-12-30', validThrough: '2027-01-29' });
const quote = Object.assign({ id: ID, leadId: 'L1' }, QQ.toEstimateRecord(model));
const other = { id: ID, title: 'Fascia repair', amount: 640, lineItems: [{ description: 'Fascia', qty: 1, unitPrice: 640, total: 640 }] };
const pieces = new RegExp(ID.slice(0, 8), 'i');

// The real export from the customer page, run with the real drawing and the real jsPDF.
const src = K.read('docs/pro/js/customer-bootstrap.module.js');
const from = src.indexOf('window.exportCustomerEstimate = async function(estimateId) {'), to = src.indexOf('// ── END EXPORT', from);
async function exported(est) {
  const out = { said: [], name: '', toasts: [] };
  class Doc extends jsPDF { constructor(...a) { super(...a); const w = this.text; this.text = function (s) { out.said.push([].concat(s).join(' ')); return w.apply(this, arguments); }; this.save = (n) => { out.name = n; }; } }
  const W = { jspdf: { jsPDF: Doc }, _customerEstimates: [est], _currentLead: LEAD, _customerId: 'L1', NBDCustomerEstimatePdf: PDF, NBDCustomerEstimateRows: CR, NBDJurisdiction: LAW, NBDQuickQuote: QQ,
    db: {}, collection: () => 'jobs', getDocs: async () => ({ forEach() {} }), _brand: () => ({ legalName: 'No Big Deal Home Solutions' }), showToast: (m) => out.toasts.push(m) };
  // The drawing reads its helpers from the page; here they are passed in.
  W.NBDCustomerEstimatePdf = Object.assign({}, PDF, { checked: async (pdf, e, o) => { PDF.draw(pdf, e, Object.assign({}, o, { quickQuote: QQ, jurisdiction: LAW, jobs: [] })); return true; } });
  vm.runInNewContext(src.slice(from, to), { window: W, showToast: W.showToast, console });
  await W.exportCustomerEstimate(est.id);
  return out;
}

(async () => {
  ok('the number under test is the quote\'s own', NO === 'NBD-0000-Q261230-X7K2', NO);

  t.section('The PDF button');
  const d = await exported(quote);
  ok('the top line says the quote number', d.said.includes('Estimate #' + NO), d.said.slice(0, 6));
  ok('…the heading says the same one, and no piece of the record\'s id is printed', d.said.some((s) => s.indexOf('Proposal ' + NO) !== -1) && !d.said.some((s) => pieces.test(s)), d.said);
  ok('the file is named with it', d.name === 'NBD_Estimate_Pat_Sample_' + NO + '.pdf', d.name || d.toasts);
  const x = await exported(other);
  ok('control: any other estimate keeps its number and its file name', x.said.includes('Estimate #' + ID.slice(0, 8).toUpperCase()) && x.name === 'NBD_Estimate_Pat_Sample_' + ID.slice(0, 6) + '.pdf', x.name || x.toasts);
  ok('control: a number typed on a logged estimate still prints', PDF.numberOf({ id: ID, estimateNumber: 'E-12' }) === 'E-12');
  const odd = await exported(Object.assign({}, quote, { quickQuote: Object.assign({}, quote.quickQuote, { number: 'A/B "7"' }) }));
  ok('a number with odd characters still makes a safe file name', /^NBD_Estimate_Pat_Sample_A-B-7-\.pdf$/.test(odd.name), odd.name);
  ok('a quote saved with no number falls back as before', PDF.numberOf({ id: ID, type: 'quick_quote', quickQuote: {} }) === ID.slice(0, 8).toUpperCase());

  t.section('The email and its PDF');
  const m = server.modelFor({ quote, lead: LEAD, tenantKey: QQ.NBD_OWNER_UID, profile: null, kyInsurance: false }, []);
  ok('the emailed PDF and the subject line say it', QQ.renderHtml(m).indexOf(NO) !== -1 && QQ.buildEmail(m, null).subject.indexOf('(' + NO + ')') !== -1);

  t.section('The copy sent for signature');
  const line = /estimateNumber: (est\.number.*),\n/.exec(K.read('functions/esign-envelope.js'));
  const number = (est) => vm.runInNewContext(line[1], { est, estimateId: ID });
  ok('it carries the quote number', !!line && number(quote) === NO && number({ number: 'E-9' }) === 'E-9' && number({}) === ID.slice(0, 8));
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
