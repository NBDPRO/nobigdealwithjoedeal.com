/**
 * quick-quote-mixed-address-2026-12-30.test.js
 *
 * Joe 2026-12-30: "Yes to both" (on a big job, when the address says Ohio but the
 * state or ZIP says Kentucky, the quote prints no payment terms until the address
 * is right). Such a record is read as Kentucky, so a quote over $25,000 printed a
 * 50% deposit on what may be an Ohio job, where no more than 10% may be taken
 * before work begins (ORC 4722.04).
 *
 * Every name, address and price here is made up. Zero deps.
 * Run: node tests/quick-quote-mixed-address-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), JS = path.join(ROOT, 'docs/pro/js');
const QQ = require(path.join(JS, 'quick-quote-logic.js'));
const LAW = require(path.join(JS, 'ky-insurance-law.js'));
const t = K.suite('Over $25,000, no payment terms while the address, state and ZIP disagree');
const ok = t.ok;

const lead = (address, over) => Object.assign({ firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash' }, over);
const OH = '1 Test St, Dayton, OH 45402', KY = '1 Test St, Florence, KY 41042';
const m = (price, l, over) => QQ.buildModel(Object.assign({ lines: [{ text: 'New roof', price: String(price) }], lead: l }, over));
const blank = (x) => x.terms.kind === 'unclear' && x.terms.text === '' && x.terms.depositCents === 0 && x.terms.locked === true && /don’t agree on the state/.test(x.terms.warning);
const MIXED = [lead(OH, { state: 'KY' }), lead(OH, { state: 'Kentucky' }), lead('1 Test St, Dayton, OH 41042'), lead('1 Test St, Florence, KY 45402'), lead(KY, { state: 'OH' }), lead(OH, { state: 'IN' }), lead('1 Test St', { state: 'KY', zip: '45402' })];

t.section('When the terms are left off');
{
  ok('$30,000 and Ohio beside Kentucky or Indiana, in any two of the three', MIXED.every((l) => blank(m(30000, l))), MIXED.map((l) => m(30000, l).terms.kind));
  ok('…typed terms are left off too', blank(m(30000, MIXED[0], { termsText: '50% deposit to schedule the work.' })));
  ok('one cent over $25,000, by the price, the tax or an option', blank(m('25000.01', MIXED[0])) && blank(m(24500, MIXED[0], { taxOn: true, taxPct: '7' })) && blank(m(24000, MIXED[0], { options: [{ text: 'Gutters', price: '1000.01' }] })));
  ok('$25,000.00 and under prints as before', m(25000, MIXED[0]).terms.kind === 'deposit50' && m(9000, MIXED[2]).terms.depositCents === 450000);
  ok('an address that agrees prints as before, Ohio at 10% and Kentucky at 50%', m(30000, lead(OH, { state: 'OH' })).terms.depositCents === 300000 && m(30000, lead(OH, { state: 'Ohio' })).terms.depositCents === 300000 && m(30000, lead(KY, { state: 'Kentucky' })).terms.depositCents === 1500000);
  ok('a possible Kentucky insurance job keeps "Nothing is due at signing", which fits both states', m(30000, MIXED[0], { kyInsurance: true, insurance: true }).terms.kind === 'ky' && /^Nothing is due at signing/.test(m(30000, MIXED[0], { kyInsurance: true, insurance: true }).terms.text));
  // Lincoln, 2026-12-31: the shared reader (ky-insurance-law.js) dropped a state written before some of these.
  for (const c of ['USA', 'U.S.A.', 'US', 'U.S.', 'United States', 'United States of America', 'America']) {
    const kyJob = Object.assign({ address: '12 Test St, Florence, Kentucky, ' + c, zip: '45202' }, { jobType: 'insurance' });
    ok('"' + c + '" after the address changes nothing', blank(m(30000, lead('12 Test St, Florence, Ohio 41042, ' + c))) && blank(m(30000, lead('12 Test St, Florence, Ohio, ' + c, { zip: '41042' })))
      && m(30000, lead('12 Test St, Dayton, Ohio 45402, ' + c)).terms.depositCents === 300000 && m(30000, lead('12 Test St, Florence, Kentucky 41042, ' + c)).terms.depositCents === 1500000
      && ((k) => k.kyInsurance && m(30000, lead('', kyJob), { kyInsurance: k.kyInsurance, insurance: true }).terms.kind === 'ky')(LAW.classifyLead(kyJob)));
  }
  // ...and before stray punctuation, with or without a country, or between the state and its ZIP.
  const ENDS = [',', ';', '!', '..', ' -', '"', ', USA', 'USA,', ', USA;', ', U.S.A.,', ' (USA)', ', (United States).', ', United States of America,', ' - United States', '; America!', ', U. S. A.'].map((e) => (/^[A-Z]/.test(e) ? ' ' + e : e));
  for (const end of ENDS) {
    const kyJob = { address: '12 Test St, Florence, Kentucky' + end, zip: '45202', jobType: 'insurance' };
    ok(JSON.stringify(end) + ' after the address changes nothing', blank(m(30000, lead('12 Test St, Florence, Ohio 41042' + end))) && blank(m(30000, lead('12 Test St, Florence, Ohio' + end, { zip: '41042' })))
      && m(30000, lead('12 Test St, Dayton, Ohio 45402' + end)).terms.depositCents === 300000 && m(30000, lead('12 Test St, Florence, KY 41042' + end)).terms.depositCents === 1500000
      && ((k) => k.kyInsurance && m(30000, lead('', kyJob), { kyInsurance: k.kyInsurance, insurance: true }).terms.kind === 'ky')(LAW.classifyLead(kyJob)));
  }
  ok('nor does a comma, a dash or a new line between the state and its ZIP', [', ', ' - ', '-', '; ', '\n'].every((x) => blank(m(30000, lead('12 Test St, Florence, Ohio' + x + '41042'))) && blank(m(30000, lead('12 Test St, Florence, OH' + x + '41042, United States,')))));
  ok('a street or a town is still not a state', ['12 Oak Ct, 45202', '12 Oak Ct 45202;', '7 Ohio Pike, Covington,', '41042 US Highway 42', '12 Main St, Columbus', '8 America Ln,'].every((a) => LAW.stateFromAddress(a) === ''));
  ok('no card link for any amount', ['deposit', 'base'].every((c) => !QQ.paymentLinkPlan(m(30000, MIXED[1]).totals, m(30000, MIXED[1]).terms, c, false).ok));
  const saved = QQ.toEstimateRecord(m(30000, MIXED[0]));
  ok('saved that way, the 10% terms come back once the address is corrected', saved.quickQuote.termsText === '' && /^10% deposit \(\$3,000\.00\)/.test(QQ.buildModel(Object.assign(QQ.inputFromRecord(saved), { lead: lead(OH) })).terms.text));
}

t.section('Every paper');
{
  const x = m(30000, MIXED[0]), good = m(30000, lead(OH));
  const words = /Payment terms|deposit|processing fee/i;
  ok('the PDF has no payment terms, and the rest is there', !words.test(QQ.renderHtml(x)) && QQ.renderHtml(x).includes('New roof') && /nothing to sign yet/.test(QQ.renderHtml(x)) && words.test(QQ.renderHtml(good)));
  const paper = { jobs: [{ name: 'New roof', text: 'Tear off and replace.' }] };
  const withPaper = (l) => { const q = { lines: [{ text: 'New roof', price: '30000' }], intro: '', paper }; return QQ.buildModel(Object.assign(q, { lead: l, paper: Object.assign({ key: QQ.paperKey(q) }, paper) })); };
  ok('nor does the job template layout', withPaper(MIXED[0]).paper && !words.test(QQ.renderHtml(withPaper(MIXED[0]))) && words.test(QQ.renderHtml(withPaper(lead(OH)))));
  const text = QQ.buildEmail(x, null).text;
  ok('nor the email, with no gap where they were', !words.test(text) && !/\n\n\n/.test(text) && /is good through .*\n\nThere is nothing to sign yet\./.test(text), text);
  ok('nor the customer page, which skips an empty terms section', /if \(quote\.terms\) html \+= '<h2 class="ev-section-title">Payment terms/.test(fs.readFileSync(path.join(JS, 'estimate-view.js'), 'utf8')));
  {
    // The estimate list's PDF, drawn with the real jsPDF.
    const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
    const draw = (l) => { const pdf = new jsPDF('p', 'mm', 'letter');
      require(path.join(JS, 'customer-estimate-pdf.js')).draw(pdf, Object.assign({ id: 'q1' }, QQ.toEstimateRecord(m(30000, l))), { lead: l, brand: { legalName: 'No Big Deal Home Solutions', contact: {} }, rows: require(path.join(JS, 'customer-estimate-rows.js')), quickQuote: QQ, jurisdiction: LAW, jobs: [] });
      return Buffer.from(pdf.output('arraybuffer')).toString('latin1'); };
    ok('nor the estimate list\'s PDF', /\(New roof\)/.test(draw(MIXED[0])) && !/Payment terms|deposit|processing fee/.test(draw(MIXED[0])) && /\(Payment terms\)/.test(draw(lead(OH))));
  }
  ok('both copies of the quote logic are the same file', fs.readFileSync(path.join(JS, 'quick-quote-logic.js'), 'utf8') === fs.readFileSync(path.join(ROOT, 'functions/quick-quote-logic.js'), 'utf8'));
}

(async () => {
  t.section('The rep is told');
  const dom = K.makeDom(), model = m(30000, MIXED[0]), $ = (id) => dom.document.getElementById(id);
  const W = { _customerId: 'L1', _currentLead: MIXED[0], _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: LAW, NBDQuickQuote: QQ, _userClaims: { companyId: QQ.NBD_OWNER_UID },
    db: {}, auth: { currentUser: { uid: 'u1', getIdToken: async () => 'x' } }, serverTimestamp: () => 'TS', collection: () => 'c', doc: () => ({ id: 'q1' }), getDocs: async () => ({ forEach() {} }), setDoc: async () => {}, updateDoc: async () => {} };
  vm.runInNewContext(fs.readFileSync(path.join(JS, 'quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, from: 'a@example.com', to: 'b@example.com', totals: model.totals, terms: model.terms, linkMode: { allowed: false, reason: 'live_links_off' }, linkChoices: [] }) }) });
  await W.openQuickQuote({ type: 'quick_quote', id: 'q1', quickQuote: { lines: [{ text: 'New roof', cents: 3000000 }], options: [] } });
  ok('the editor shows an empty, locked terms box and the reason, not the Ohio 10% note', $('qqTerms').value === '' && $('qqTerms').readOnly === true && $('qqTermsLimit').hidden === true && $('qqWarn').textContent.includes(model.terms.warning), $('qqWarn').textContent);
  K.fire(dom, $('qqSaveSend'), 'click');
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  ok('the send screen says so again, and the quote can still go', $('qqBody').textContent.includes(model.terms.warning) && /Send to b@example\.com/.test($('qqBody').textContent), $('qqBody').textContent);
  // The customer is looking at that screen, so it gets one plain sentence, never the rep's line (Lincoln, 2026-12-31).
  const qp = fs.readFileSync(path.join(JS, 'quick-proposal.js'), 'utf8');
  ok('Quick Proposal, which the customer reads, gives one plain sentence instead', /if \(S\.model\.terms\.kind === 'unclear'\) S\.err = 'Payment terms will be added once we confirm the property address\.';/.test(qp) && !/terms\.warning/.test(qp));
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
