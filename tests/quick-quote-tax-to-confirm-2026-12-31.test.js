/**
 * quick-quote-tax-to-confirm-2026-12-31.test.js
 *
 * Joe 2026-12-31: "Yes to all three" (on a quote over $25,000 with a mixed
 * address, tax says "to be confirmed"). The tax rate depends on the state, so
 * while the address, state and ZIP disagree a Quick Quote printed a tax figure,
 * and totals with it, that could be the wrong state's. Nothing a customer reads
 * shows either until the address is right. What is saved is unchanged.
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
    ok('…and every total says it is before tax', /Total before sales tax \$30,000\.00/.test(h) && /\$31,000\.00/.test(h) && /I accept the work above for \$30,000\.00 before sales tax\./.test(h) && /for \$1,000\.00 more \(total \$31,000\.00 before sales tax\)/.test(h), h);
    ok('…and a clear address prints as before', !/before sales tax|to be confirmed/.test(text(QQ.renderHtml(g))));
  }
  const mail = QQ.buildEmail(bad, null);
  ok('the email', /The total before sales tax is \$30,000\.00, or \$31,000\.00 with the option\. Sales tax is to be confirmed once the address is fixed\. It is good through /.test(mail.text) && !GUESS.test(mail.text + mail.html), mail.text);
  ok('…as before when the address is clear', /The total is \$32,100\.00, or \$33,170\.00 with the option\. It is good through /.test(QQ.buildEmail(good, null).text));
  ok('the new words pass the wording check', QQ.scanForbidden(NOTE + ' Total before sales tax').length === 0);
  const { jsPDF } = require(path.join(ROOT, 'docs/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js'));
  const draw = (l) => { const pdf = new jsPDF('p', 'mm', 'letter');
    require(path.join(JS, 'customer-estimate-pdf.js')).draw(pdf, Object.assign({ id: 'q1' }, QQ.toEstimateRecord(m(l))), { lead: l, brand: { legalName: 'No Big Deal Home Solutions', contact: {} }, rows: require(path.join(JS, 'customer-estimate-rows.js')), quickQuote: QQ, jurisdiction: LAW, jobs: [] });
    return Buffer.from(pdf.output('arraybuffer')).toString('latin1'); };
  const list = draw(MIXED[0]);
  ok('the estimate list\'s PDF', list.includes(NOTE) && /Total before sales tax: \$30,000\.00/.test(list) && /Total with option before sales tax: \$31,000\.00/.test(list) && !GUESS.test(list) && GUESS.test(draw(lead(OH))));
}

t.section('What is saved');
{
  const bad = QQ.toEstimateRecord(m(MIXED[0])), good = QQ.toEstimateRecord(m(lead(OH)));
  ok('the typed rate and its figures, so nothing is lost and a later contract is not short the tax', bad.taxRate === 0.07 && ['subtotal', 'taxAmount', 'grandTotal', 'amount'].every((k) => bad[k] === good[k]) && bad.grandTotal === 32100 && bad.quickQuote.taxOn === true && bad.quickQuote.baseTotalCents === 3210000);
  ok('corrected, the same quote prints its tax again', GUESS.test(QQ.renderHtml(QQ.buildModel(Object.assign(QQ.inputFromRecord(bad), { lead: lead(OH) })))));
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
