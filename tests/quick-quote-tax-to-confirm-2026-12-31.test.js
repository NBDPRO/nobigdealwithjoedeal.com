/**
 * quick-quote-tax-to-confirm-2026-12-31.test.js
 *
 * Joe 2026-12-31: "Yes to all three" (on a quote over $25,000 with a mixed
 * address, tax says "to be confirmed"). The tax rate depends on the state, so
 * while the address, state and ZIP disagree a Quick Quote printed a tax figure,
 * and totals with it, that could be the wrong state's. Nothing a customer reads
 * shows either until the address is right.
 *
 * Lincoln, 2026-12-31: the saved record kept the typed tax, so a contract could be
 * made at $32,100 from a quote that said $30,000 before tax. It is now saved
 * before tax and marked taxToConfirm, and no contract, deal page signature or
 * invoice is made from it until it is saved again with the address right.
 *
 * Every name, address and price here is made up. Zero deps, no network.
 * Run: node tests/quick-quote-tax-to-confirm-2026-12-31.test.js
 */
'use strict';
const PW = require('./helpers/portal-world');   // first: it patches Module._load
const fs = require('fs'), path = require('path'), vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), JS = path.join(ROOT, 'docs/pro/js');
const QQ = require(path.join(JS, 'quick-quote-logic.js'));
const LAW = require(path.join(JS, 'ky-insurance-law.js'));
const PORTAL = require(PW.fnPath('portal.js'));
const t = K.suite('Over $25,000, no tax figure while the address, state and ZIP disagree');
const ok = t.ok;

const OH = '1 Test St, Dayton, OH 45402', KY = '1 Test St, Florence, KY 41042';
const NOTE = 'Sales tax: to be confirmed once the address is fixed';
const lead = (address, over) => Object.assign({ firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash' }, over);
const MIXED = [lead(OH, { state: 'KY' }), lead('1 Test St, Florence, Ohio, 41042, USA,'), lead(KY, { state: 'OH' }), lead('1 Test St', { state: 'KY', zip: '45402' })];
const q = (l, over) => Object.assign({ lines: [{ text: 'New roof', price: '30000' }], options: [{ text: 'Gutters', price: '1000' }], taxOn: true, taxPct: '7', lead: l }, over);
const m = (l, over) => QQ.buildModel(q(l, over));
// $30,000 and $1,000 at 7%: every figure that has the tax in it.
const GUESS = /7%|2,100\.00|32,100\.00|1,070\.00|33,170\.00|\$70\.00/;
const text = (h) => h.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

t.section('When');
{
  const held = (x) => x.totals.taxNote === NOTE && x.totals.baseTotalCents === 3000000 && x.totals.optionTotalCents === 100000 && x.totals.totalWithOptionCents === 3100000 && x.totals.baseTaxCents === 0 && x.totals.optionTaxCents === 0;
  ok('$30,000 with tax on, and Ohio beside Kentucky', MIXED.every((l) => held(m(l))), MIXED.map((l) => m(l).totals.taxNote));
  ok('a possible Kentucky insurance job too', held(m(MIXED[0], { kyInsurance: true, insurance: true })));
  const plain = (x) => x.totals.taxNote === undefined;
  ok('not once the address agrees', [lead(OH), lead(KY), lead(OH, { state: 'Ohio' })].every((l) => plain(m(l)) && m(l).totals.baseTotalCents === 3210000));
  ok('not at $25,000.00, tax and option counted, and yes a cent over', plain(m(MIXED[0], { taxPct: '10', lines: [{ text: 'New roof', price: '21727.27' }] })) && m(MIXED[0], { options: [], taxPct: '10', lines: [{ text: 'New roof', price: '22727.28' }] }).totals.taxNote === NOTE
    && plain(m(MIXED[0], { options: [], taxPct: '10', lines: [{ text: 'New roof', price: '22727.27' }] })));
  ok('not with tax off: no tax line is added', plain(m(MIXED[0], { taxOn: false })) && !/tax/i.test(text(QQ.renderHtml(m(MIXED[0], { taxOn: false })))));
  ok('no state on file is held the same way', held(m(lead('1 Test St'))) && m(lead('1 Test St')).terms.kind === 'unclear');
}

t.section('What the customer reads');
{
  const good = m(lead(OH)), bad = m(MIXED[0]);
  const paper = (l) => { const x = q(l, { intro: '' }); x.paper = { jobs: [{ name: 'New roof', text: 'Tear off and replace.' }] }; x.paper.key = QQ.paperKey(x); return QQ.buildModel(x); };
  ok('(the job template layout is really used)', !!paper(MIXED[0]).paper && /Project Proposal/.test(QQ.renderHtml(paper(MIXED[0]))));
  for (const [name, b, g] of [['the PDF', bad, good], ['the job template layout', paper(MIXED[0]), paper(lead(OH))]]) {
    const h = text(QQ.renderHtml(b));
    ok(name + ': the tax is to be confirmed, with no guessed figure', h.includes(NOTE) && !GUESS.test(h) && GUESS.test(text(QQ.renderHtml(g))), h);
    ok('…and every total says it is before tax', /Total before sales tax \$30,000\.00/.test(h) && /\$31,000\.00/.test(h), h);
    ok('…and there is nothing to sign, no box to tick and no signature line', /There is nothing to sign yet\. Once we confirm the property address, we will send you an updated copy to sign\./.test(h) && !/I accept|Customer signature|Tick the box|Acceptance|Jonathan Deal, Managing Member, No/.test(h), h);
    ok('…which a clear address has', /I accept the work above for \$32,100\.00\./.test(text(QQ.renderHtml(g))) && /Customer signature/.test(QQ.renderHtml(g)) && !/nothing to sign/.test(QQ.renderHtml(g)));
    ok('…and a clear address prints as before', !/before sales tax|to be confirmed/.test(text(QQ.renderHtml(g))));
  }
  const mail = QQ.buildEmail(bad, null);
  ok('the email does not ask for a signature', /nothing to sign yet/.test(mail.text) && !/To accept, sign/.test(mail.text) && /To accept, sign the acceptance section/.test(QQ.buildEmail(good, null).text), mail.text);
  ok('nor does a quote with no state on file, or with sales tax off', [m(lead('1 Test St')), m(MIXED[0], { taxOn: false })].every((x) => /nothing to sign yet/.test(QQ.renderHtml(x)) && !/Customer signature/.test(QQ.renderHtml(x))));
  // Lincoln, 2026-12-31: a job that may be Kentucky insurance keeps its $0 terms, and is not signed either.
  const PAID = /Nothing is due at signing, and no payment is due before your cancellation period ends\. The balance is due at completion\./;
  for (const [name, l] of [['mixed', MIXED[2]], ['no state', lead('1 Test St')]]) for (const taxOn of [false, true]) {
    const x = Object.assign(q(l, { taxOn, kyInsurance: true, insurance: true })), jobs = Object.assign({}, x, { paper: { jobs: [{ name: 'New roof', text: 'Tear off and replace.' }] } });
    jobs.paper.key = QQ.paperKey(jobs);
    const both = [QQ.buildModel(x), QQ.buildModel(jobs)], post = QQ.buildEmail(both[0], null).text;
    ok('possible Kentucky insurance, ' + name + ', tax ' + (taxOn ? 'on' : 'off') + ': its terms, and nothing to sign on either layout or in the email', !!both[1].paper && both.every((b) => { const h = text(QQ.renderHtml(b)); return PAID.test(h) && /nothing to sign yet/.test(h) && !/I accept|Customer signature|Tick the box/.test(h); })
      && /nothing to sign yet/.test(post) && !/To accept, sign/.test(post) && /\$25,000 and its address/.test(both[0].terms.warning), [text(QQ.renderHtml(both[0])), post, both[0].terms.warning]);
  }
  ok('…with a clear Kentucky address it is signed as before', /Customer signature/.test(QQ.renderHtml(m(lead(KY), { taxOn: false, kyInsurance: true, insurance: true }))) && m(lead(KY), { taxOn: false, kyInsurance: true, insurance: true }).terms.warning === '');
  ok('the email', /The total before sales tax is \$30,000\.00, or \$31,000\.00 with the option\. Sales tax is to be confirmed once the address is fixed\. It is good through /.test(mail.text) && !GUESS.test(mail.text + mail.html), mail.text);
  ok('…as before when the address is clear', /The total is \$32,100\.00, or \$33,170\.00 with the option\. It is good through /.test(QQ.buildEmail(good, null).text));
  ok('the new words pass the wording check', QQ.scanForbidden(NOTE + ' Total before sales tax').length === 0);
  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const draw = (l) => { const pdf = new jsPDF('p', 'mm', 'letter');
    require(path.join(JS, 'customer-estimate-pdf.js')).draw(pdf, Object.assign({ id: 'q1' }, QQ.toEstimateRecord(m(l))), { lead: l, brand: { legalName: 'No Big Deal Home Solutions', contact: {} }, rows: require(path.join(JS, 'customer-estimate-rows.js')), quickQuote: QQ, jurisdiction: LAW, jobs: [] });
    return Buffer.from(pdf.output('arraybuffer')).toString('latin1'); };
  const list = draw(MIXED[0]);
  ok('the estimate list\'s PDF', list.includes(NOTE) && /Total before sales tax: \$30,000\.00/.test(list) && /Total with option before sales tax: \$31,000\.00/.test(list) && !GUESS.test(list) && GUESS.test(draw(lead(OH))));
  ok('…with nothing to sign on it', /nothing to sign yet/.test(list) && !/By signing below|Homeowner signature/.test(list) && /By signing below/.test(draw(lead(OH))) && /Homeowner signature/.test(draw(lead(OH))));
}

t.section('What is saved');
{
  const bad = QQ.toEstimateRecord(m(MIXED[0])), good = QQ.toEstimateRecord(m(lead(OH)));
  ok('the price the paper shows, marked', bad.taxToConfirm === true && bad.grandTotal === 30000 && bad.amount === 30000 && bad.subtotal === 30000 && bad.taxAmount === 0 && bad.taxRate === 0, bad);
  ok('the typed rate is kept with the quote', bad.quickQuote.taxOn === true && bad.quickQuote.taxPct === 7);
  ok('a clear address: saved as before, unmarked', good.taxToConfirm === false && good.grandTotal === 32100 && good.taxAmount === 2100 && good.taxRate === 0.07);
  const again = QQ.buildModel(Object.assign(QQ.inputFromRecord(bad), { lead: lead(OH) })), h = text(QQ.renderHtml(again));
  ok('the address corrected but not saved again: its papers still say the same, with no payment terms', h.includes(NOTE) && !GUESS.test(h) && !/Payment terms/i.test(h) && again.terms.text === '' && /open the quote and save it again\.$/.test(again.terms.warning), [h, again.terms]);
  ok('…and it gets no card link', ['deposit', 'base', 'withOption'].every((c) => QQ.paymentLinkPlan(again.totals, again.terms, c, false).ok !== true));
  const saved = QQ.toEstimateRecord(m(lead(OH)));
  ok('saved again, the tax and the terms are back', saved.taxToConfirm === false && GUESS.test(text(QQ.renderHtml(QQ.buildModel(Object.assign(QQ.inputFromRecord(saved), { lead: lead(OH) }))))));
  ok('a Kentucky insurance job keeps "Nothing is due at signing"', /^Nothing is due at signing/.test(QQ.buildModel(Object.assign(QQ.inputFromRecord(bad), { lead: lead(OH), kyInsurance: true, insurance: true })).terms.text));
}

t.section('No contract, signature or invoice from it');
{
  const DR = require(path.join(JS, 'deposit-rule.js')), { noTermsReason } = require(PW.fnPath('deposit-plan-view.js')), { holdOver } = require(PW.fnPath('deal-terms-hold.js'));
  const why = (rec, l) => noTermsReason(rec, l, Math.round(rec.grandTotal * 100)), over = (rec, l) => holdOver({ est: rec, lead: l, room: {} });
  const KYI = { jobType: 'insurance', claimNumber: 'C1', insCarrier: 'Sample Mutual' };
  const ins = lead(KY, Object.assign({ state: 'OH' }, KYI)), insRec = QQ.toEstimateRecord(m(ins, { kyInsurance: true, insurance: true }));
  ok('a possible Kentucky insurance quote: no contract and no deal page signature', /nothing can be signed yet/.test(why(insRec, ins)) && over(insRec, ins) === 1, [why(insRec, ins), over(insRec, ins)]);
  const old = Object.assign({}, insRec, { taxToConfirm: undefined, taxAmount: 2100, grandTotal: 32100 }); delete old.taxToConfirm;
  ok('…also one saved before the mark', /nothing can be signed yet/.test(why(old, ins)) && over(old, ins) === 1);
  const fixed = lead(KY, KYI);
  ok('…until it is saved again, then it goes', why(insRec, fixed) === DR.TAX_SAVE_AGAIN && why(QQ.toEstimateRecord(m(fixed, { kyInsurance: true, insurance: true })), fixed) === '');
  // Lincoln, 2026-12-31: tax is off by default, so these were never marked and could still be signed.
  for (const [name, more] of [['$30,000', {}], ['$20,000 with an $8,000 option', { lines: [{ text: 'New roof', price: '20000' }], options: [{ text: 'Gutters', price: '8000' }] }]]) {
    for (const l of [lead(KY, Object.assign({ state: 'OH' }, KYI)), lead('1 Test St', KYI)]) {
      const rec = QQ.toEstimateRecord(m(l, Object.assign({ taxOn: false, kyInsurance: true, insurance: true }, more)));
      ok('the same with sales tax off, ' + name + ', ' + (l.state ? 'mixed' : 'no state'), rec.taxToConfirm !== true && /nothing can be signed yet/.test(why(rec, l)) && over(rec, l) > 0 && why(rec, fixed) === '' && over(rec, fixed) === null, [why(rec, l), over(rec, l), why(rec, fixed)]);
    }
  }
  // $20,000 with an $8,000 option: the option puts the quote over, so it prints no terms.
  const small = { lines: [{ text: 'New roof', price: '20000' }], options: [{ text: 'Gutters', price: '8000' }] };
  for (const [name, more] of [['tax on', {}], ['tax off', { taxOn: false }]]) {
    const bad = QQ.toEstimateRecord(m(MIXED[0], Object.assign({}, small, more))), good = QQ.toEstimateRecord(m(lead(OH), Object.assign({}, small, more)));
    ok('an option that puts the quote over $25,000 holds the contract, ' + name, !!why(bad, MIXED[0]) && over(bad, MIXED[0]) === 1 && DR.fromEstimate(bad, { lead: MIXED[0] }).rule === 'address-hold', why(bad, MIXED[0]));
    ok('…and not with a clear address', why(good, lead(OH)) === '' && over(good, lead(OH)) === null && DR.fromEstimate(good, { lead: lead(OH) }).depositCents > 0);
  }
  const under = QQ.toEstimateRecord(m(MIXED[0], { lines: [{ text: 'New roof', price: '10000' }] }));
  ok('a quote under $25,000 is not held', under.taxToConfirm === false && why(under, MIXED[0]) === '');
  let said = '';
  try { require(PW.fnPath('supplement-invoice.js')).planSupplementInvoice({ est: insRec, lead: ins }); } catch (e) { said = e.message; }
  ok('no invoice', said === 'Invoice not made. ' + DR.TAX_SAVE_AGAIN, said);
}

(async () => {
  t.section('The customer\'s own pages');
  const TOKEN = 'PORTALTOKEN1234567890AB', CO = 'coA';
  const open = async (l, name, body) => {
    PW.reset({ 'leads/lead-1': Object.assign({ userId: 'uRep', companyId: CO, stage: 'estimate_sent_cash' }, l), ['companies/' + CO]: { ownerId: 'uOwner' }, 'users/uRep': { displayName: 'Riley Rep', companyId: CO },
      ['portal_tokens/' + TOKEN]: { leadId: 'lead-1', ownerUid: 'uRep', companyId: CO, expiresAt: PW.Timestamp.fromMillis(Date.now() + 864e5), uses: 0, maxUses: 100 },
      'estimates/q1': Object.assign({ leadId: 'lead-1', userId: 'uRep', companyId: CO, sharedWithHomeowner: true, createdAt: PW.Timestamp.now() }, JSON.parse(JSON.stringify(QQ.toEstimateRecord(m(l))))) });
    const r = await PW.post(PORTAL[name], Object.assign({ token: TOKEN }, body));
    return r.body;
  };
  const page = async (l) => {
    const data = await open(l, 'getEstimateForView', { estimateId: 'q1' });
    const root = { h: '', set innerHTML(v) { this.h = String(v); }, get innerHTML() { return this.h; }, addEventListener() {}, querySelector: () => null };
    const sb = { document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '', documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
      location: { hostname: 'example.test', search: '?token=' + TOKEN + '&estimateId=q1', origin: 'https://example.test' }, history: { length: 1, back() {} }, URLSearchParams, URL, setTimeout,
      console: { log() {}, warn() {}, error() {} }, fetch: async () => ({ ok: true, status: 200, json: async () => data }) };
    sb.window = sb; vm.runInNewContext(fs.readFileSync(path.join(JS, 'estimate-view.js'), 'utf8'), sb);
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    return { data, h: text(root.h) };
  };
  const bad = await page(MIXED[0]), good = await page(lead(OH));
  ok('the quote page: to be confirmed, no amount beside it, and no guessed figure', bad.h.includes(NOTE) && !/fixed \$/.test(bad.h) && !GUESS.test(bad.h) && !/"(?:grandTotal|total|totalWithOption)":3[23]1/.test(JSON.stringify(bad.data)), bad.h);
  ok('…its totals are before tax', /Project Total before sales tax \$30,000/.test(bad.h) && /Total with option before sales tax \$31,000/.test(bad.h), bad.h);
  ok('…and a clear address reads as before', /Sales tax \(7%\) \$2,100/.test(good.h) && /Project Total \$32,100/.test(good.h) && !/before sales tax/.test(good.h), good.h);
  const card = (await open(MIXED[0], 'getHomeownerPortalView')).estimate, clear = (await open(lead(OH), 'getHomeownerPortalView')).estimate;
  ok('the card on the customer page carries no total until then', card && card.id === 'q1' && card.grandTotal === null && clear.grandTotal === 32100, [card, clear]);

  t.section('The rep is told');
  const dom = K.makeDom(), $ = (id) => dom.document.getElementById(id), l = MIXED[0];
  const W = { _customerId: 'L1', _currentLead: l, _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: LAW, NBDQuickQuote: QQ, _userClaims: { companyId: QQ.NBD_OWNER_UID },
    db: {}, auth: { currentUser: { uid: 'u1', getIdToken: async () => 'x' } }, serverTimestamp: () => 'TS', collection: () => 'c', doc: () => ({ id: 'q1' }), getDocs: async () => ({ forEach() {} }), setDoc: async () => {}, updateDoc: async () => {} };
  vm.runInNewContext(fs.readFileSync(path.join(JS, 'quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout, fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }) });
  await W.openQuickQuote(Object.assign({ id: 'q1' }, QQ.toEstimateRecord(m(l))));
  ok('the editor\'s totals match the paper', $('qqTotals').textContent.includes(NOTE) && $('qqTotals').textContent.includes('Total before sales tax') && !GUESS.test($('qqTotals').textContent), $('qqTotals').textContent);
  ok('…and it says why', /don’t agree on the state.*Sales tax prints as to be confirmed until then\./.test($('qqWarn').textContent), $('qqWarn').textContent);
  ok('on a Kentucky insurance job as well', /so sales tax prints as to be confirmed\. Correct them/.test(m(l, { kyInsurance: true, insurance: true }).terms.warning) && m(lead(OH)).terms.warning === '');
  ok('both copies of the quote logic are the same file', fs.readFileSync(path.join(JS, 'quick-quote-logic.js')).equals(fs.readFileSync(path.join(ROOT, 'functions/quick-quote-logic.js'))));
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
