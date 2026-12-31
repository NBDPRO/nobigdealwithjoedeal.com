/**
 * tests/portal-page-truth-2026-12-31.test.js — what the customer's page says
 * matches what was signed, paid and offered (the Dec 31 portal test, items 4,
 * 6, 8 and 10).
 *
 * Runs the real functions over tests/helpers/portal-world.js, and draws the
 * estimate page with its own script.
 *
 * Run: node tests/portal-page-truth-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PW = require('./helpers/portal-world');
const { Timestamp, post, W, counter } = PW;
const PORTAL = require(PW.fnPath('portal.js'));
const SPINE = require(PW.fnPath('job-spine.js'));
const SP = require(PW.fnPath('signed-price.js'));
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', TOK = 'REALTOKEN0000000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const own = { leadId: LEAD, userId: REP, companyId: CO };
const base = (lead, more) => Object.assign({
  [`leads/${LEAD}`]: Object.assign({ userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'new', jobType: 'cash' }, lead),
  [`users/${REP}`]: { displayName: 'Joe Rep' },
  [`portal_tokens/${TOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
}, more);
const est = (id, o) => ({ [`estimates/${id}`]: Object.assign({ createdAt: ts(-3 * DAY), mode: 'cash' }, own, o) });
async function view() {
  const r = await post(PORTAL.getHomeownerPortalView, { token: TOK });
  if (r.statusCode !== 200) throw new Error('view ' + r.statusCode + ' ' + JSON.stringify(r.body));
  return r.body;
}
async function estView(id) { return post(PORTAL.getEstimateForView, { token: TOK, estimateId: id }); }

async function draw(payload) {
  const root = { _h: '', set innerHTML(v) { this._h = String(v); }, get innerHTML() { return this._h; }, addEventListener() {}, querySelector() { return null; } };
  const sb = {
    document: { getElementById: (id) => (id === 'evRoot' ? root : null), title: '', documentElement: { style: { setProperty() {} } }, body: null, referrer: '' },
    location: { hostname: 'example.test', search: '?token=abcdefghij1234&estimateId=est1', origin: 'https://example.test' },
    history: { length: 1, back() {} }, URLSearchParams, URL, JSON, Math, Number, String, Promise, Date, isNaN,
    setTimeout: () => 1, clearTimeout() {}, AbortController: class { constructor() { this.signal = {}; } abort() {} },
    console: { log() {}, warn() {}, error() {} },
    fetch: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(payload) }),
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(PW.ROOT, 'docs/pro/js/estimate-view.js'), 'utf8'), sb);
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  return root.innerHTML;
}

(async () => {
  console.log('\n1. the estimate they signed is the one on the page');
  const two = () => base({ primaryEstimateId: 'big' }, Object.assign(
    est('small', { sharedWithHomeowner: true, grandTotal: 2400, total: 2400, createdAt: ts(-DAY) }),
    est('big', { grandTotal: 6600, total: 6600 }),
    { [`leads/${LEAD}/documents/d1`]: { type: 'proposal', status: 'signed', userId: REP, name: 'Proposal' } }));
  PW.reset(two());
  let v = await view();
  ok('before anyone signs, the page shows the estimate the rep shared', v.estimate.grandTotal === 2400, v.estimate);
  ok('and the other one does not open', (await estView('big')).statusCode === 403);
  const snap = { estimateId: 'big', mintedAtMs: Date.now() - 1000, fields: require(PW.fnPath('customer-estimate-rows.js')).signedPriceSnapshot(W.docs['estimates/big']) };
  let r = await SPINE.spineAfterRemoteSign(PW.DB, { leadId: LEAD, docId: 'd1', signerName: 'Zed', priceSnapshot: snap });
  ok('a signed proposal locks the price it was sent at', W.docs['estimates/big'].signedPrice && W.docs['estimates/big'].signedPrice.totalCents === 660000, r);
  ok('and leaves the card at the stage the rep set', W.docs[`leads/${LEAD}`].stage === 'new');
  v = await view();
  ok('the page now shows the signed $6,600, as signed', v.estimate.id === 'big' && v.estimate.grandTotal === 6600 && v.estimate.jobStatus && v.estimate.jobStatus.key === 'signed', v.estimate);
  W.docs['estimates/big'].grandTotal = W.docs['estimates/big'].total = 9999;
  v = await view();
  ok('a later edit does not move it', v.estimate.grandTotal === 6600, v.estimate);
  r = await estView('big');
  ok('and their signed estimate opens', r.statusCode === 200 && r.body.estimate.grandTotal === 6600, r.body);
  PW.reset(two());
  W.docs['estimates/big'].signedPrice = { totalCents: 660000, from: 'estimate', fields: { grandTotal: 6600, total: 6600 } };
  ok('one signed in person and never shared still does not open by itself', (await estView('big')).statusCode === 403);
  PW.reset(two());
  r = await SPINE.spineAfterRemoteSign(PW.DB, { leadId: LEAD, docId: 'd1', signerName: 'Zed' });
  ok('a proposal sent with no price kept locks nothing', !W.docs['estimates/big'].signedPrice && !W.docs['estimates/small'].signedPrice, r);

  console.log('\n2. "Deposit paid" only when all of it is');
  const inv = (o) => ({ 'invoices/i1': Object.assign({ status: 'sent', total: 12000, depositAmount: 6000, amountPaid: 3000, balanceDue: 9000, payments: [{ amount: 3000, method: 'check', date: '2026-12-30' }], createdAt: ts(-DAY) }, own, o) });
  const signed = est('e1', { sharedWithHomeowner: true, signatureStatus: 'signed', grandTotal: 12000, total: 12000 });
  PW.reset(base({ stage: 'contract_signed' }, Object.assign({}, signed, inv())));
  v = await view();
  ok('half the deposit: the card says signed, not deposit paid', v.estimate.jobStatus.key === 'signed', v.estimate.jobStatus);
  ok('and the payment card asks for the other half', JSON.stringify(v).includes('300000'));
  PW.reset(base({ stage: 'contract_signed' }, Object.assign({}, signed, inv({ amountPaid: 6000, balanceDue: 6000, payments: [{ amount: 6000, method: 'check', date: '2026-12-30' }] }))));
  v = await view();
  ok('all of it: deposit paid', v.estimate.jobStatus.key === 'deposit_paid', v.estimate.jobStatus);
  PW.reset(base({ stage: 'contract_signed' }, Object.assign({}, signed, inv({ depositPaid: true }))));
  v = await view();
  ok('or when the rep marked it paid', v.estimate.jobStatus.key === 'deposit_paid', v.estimate.jobStatus);

  console.log('\n3. add-ons and options are on the estimate page');
  const offer = { sharedWithHomeowner: true, grandTotal: 12000, total: 12000, rows: [{ code: 'SVC CUSTOM-1', desc: 'New roof', total: 12000 }],
    optionalLines: [{ code: 'SVC CUSTOM-2', desc: 'Gutter <b>guards</b>', amount: 750, cost: 300 }, { code: 'SVC CUSTOM-3', desc: 'Skylight', amount: 1500 }, { code: 'SVC CUSTOM-4', desc: 'An option', amount: 9, option: 2 }],
    lineCosts: [{ code: 'SVC CUSTOM-2', cost: 300 }] };
  PW.reset(base({}, est('e1', offer)));
  r = await estView('e1');
  ok('both add-ons, by name and price only', JSON.stringify(r.body.estimate.addOns) === JSON.stringify([{ name: 'Gutter <b>guards</b>', lineTotal: 750 }, { name: 'Skylight', lineTotal: 1500 }]), r.body.estimate.addOns);
  ok('no cost and no code leaves the server', !/lineCosts|"cost"|CUSTOM-2/.test(JSON.stringify(r.body)));
  let h = await draw(r.body);
  ok('the page lists them apart from the total, escaped', /Optional add-ons<\/h2><p[^>]*>Not included in the total above\./.test(h) && /Gutter &lt;b&gt;guards/.test(h) && /\$750/.test(h) && /\$1,500/.test(h) && !/An option/.test(h), h.slice(0, 1500));
  PW.reset(base({}, est('e1', Object.assign({}, offer, { tax: 936, taxRate: 0.078 }))));
  r = await estView('e1');
  ok('a taxed estimate says the add-ons’ tax too', JSON.stringify(r.body.estimate.addOns[2]) === JSON.stringify({ name: 'Sales tax (7.8%)', lineTotal: 175.5, tax: true }), r.body.estimate.addOns);
  const choose = { quoteOptions: [{ n: 1, name: 'White', picked: true, totalCents: 380000, diffCents: 0 }, { n: 2, name: 'Black', picked: false, totalCents: 425000, diffCents: 45000 }] };
  PW.reset(base({}, est('e1', Object.assign({}, offer, { optionalLines: [] }, choose))));
  r = await estView('e1');
  h = await draw(r.body);
  ok('"Option 1 or Option 2" with each total', /Option 1: White \(in this estimate\)/.test(h) && /Option 2: Black/.test(h) && /\$4,250/.test(h) && /tell us before you sign/.test(h) && !/Optional add-on/.test(h), h.slice(0, 1500));
  PW.reset(base({}, est('e1', Object.assign({}, offer, { mode: 'insurance' }))));
  ok('an insurance scope never lists them', !('addOns' in (await estView('e1')).body.estimate));
  PW.reset(base({}, est('e1', Object.assign({}, offer, { signatureStatus: 'signed', signedPrice: SP.planSignedStamp({ leadId: LEAD, lead: Object.assign({ stage: 'x' }, own), est: Object.assign({}, own, offer), estimateId: 'e1', event: 'contract_signed', sourceId: 'doc_x' }).signedPrice }))));
  ok('once signed, the page is the signed copy', !('addOns' in (await estView('e1')).body.estimate));

  console.log('\n4. a document on their list has nothing to press');
  const pad = '<canvas class="nbd-sig-canvas"></canvas><div class="nbd-sig-controls"><button type="button" data-nbd-sig-action="clear">Clear</button><button type="button" data-nbd-sig-action="undo">Undo last stroke</button><span class="nbd-sig-state"></span></div><div class="nbd-sig-print-name">Print Name</div>';
  const page = (homeowner) => '<html><body><p>Contract text</p>' + homeowner
    + '<div class="nbd-sig-block" data-nbd-sig="rep" data-label="Contractor" data-required="true"><div class="nbd-sig-label">Contractor</div>' + pad + '</div></body></html>';
  const signedBox = '<div class="nbd-sig-block" data-nbd-sig="homeowner" data-label="Homeowner" data-nbd-sig-finalized="1"><img src="data:image/png;base64,AAAA"></div>';
  const openBox = '<div class="nbd-sig-block" data-nbd-sig="homeowner" data-label="Homeowner">' + pad + '</div>';
  async function copy(html) {
    const p = `documents/${REP}/${LEAD}/c1.html`;
    PW.reset(base({}, { [`leads/${LEAD}/documents/c1`]: { type: 'contract', typeName: 'Contract', userId: REP, sharedWithHomeowner: true, htmlPath: p } }));
    W.objects[p] = { body: Buffer.from(html), meta: { contentType: 'text/html', size: html.length } };
    return post(PORTAL.getPortalDocumentHtml, { token: TOK, docId: 'c1' });
  }
  r = await copy(page(signedBox));
  ok('the signed contract opens', r.statusCode === 200 && /Contract text/.test(r.body.html), r.body);
  ok('the contractor’s box says whose it is, with no pad and no buttons', /For your contractor to sign\./.test(r.body.html) && !/<canvas|Clear|Undo last/.test(r.body.html), r.body.html);
  ok('their own signature is untouched', r.body.html.includes(signedBox));
  r = await copy(page(openBox));
  ok('an unsigned box of theirs offers no buttons either', /data-nbd-sig="homeowner"/.test(r.body.html) && !/Clear|Undo last/.test(r.body.html), r.body.html);
  ok('and the rest of the page is whole', /Print Name/.test(r.body.html) && r.body.html.endsWith('</div></body></html>'));

  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
