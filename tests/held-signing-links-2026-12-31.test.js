/**
 * tests/held-signing-links-2026-12-31.test.js: over $25,000 with an unclear
 * address, nothing is signed until the address, tax and total are fixed (Joe,
 * 2026-12-31). The papers already print no signature line; this is every other
 * way in: a contract made or sent before the hold, a co-owner's turn, an
 * uploaded contract, and a saved paper opened again on the phone.
 *
 * The real handlers over tests/helpers/portal-world.js. Every name, address and
 * price is made up. Zero deps, zero network.
 * Run: node tests/held-signing-links-2026-12-31.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from
const path = require('path');
const vm = require('vm');
const fs = require('fs');
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, auth, counter } = PW;
const SIGN = require(PW.fnPath('remote-signing.js'));
const ESIGN = require(PW.fnPath('esign-envelope.js'));
const SWK = require(PW.fnPath('signed-work.js'));
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', DTOK = 'DOCSIGNTOKEN0000000000AB', ETOK = 'ESIGNTOKEN00000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const OH = '1 Test St, Dayton, OH 45402', MIXED = '1 Test St, Florence, OH 41042', NONE = '1 Test St';
const PNG = 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]).toString('base64');
const KyLaw = require(PW.fnPath('ky-insurance-law.js'));
const PACKET = KyLaw.cancelPacketHtml({ transactionDate: new Date(), sellerName: 'Test Roofing LLC', sellerAddress: '2 Test Ave, Dayton, OH 45402', homeownerName: 'Zed Test', propertyAddress: '1 Test St' });
const HTML = '<html><head></head><body><p>Contract for the roof at 1 Test St, long enough to be a document.</p><div data-nbd-sig="homeowner" data-required="true"><canvas></canvas></div>' + PACKET + '</body></html>';
const SIGNED = HTML.replace('<div data-nbd-sig="homeowner" data-required="true"><canvas></canvas>', '<div data-nbd-sig="homeowner" data-required="true" data-nbd-sig-finalized="1"><img src="' + PNG + '">');
const file = `documents/${REP}/${LEAD}/doc1.html`;
const KYMIX = '1 Test St, Florence, KY 45202';
const HELD = 'There is nothing to sign yet. Once we confirm the property address, we will send you an updated copy to sign.';

function world(o) {
  o = o || {};
  const addr = o.addr || OH;
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', email: 'zed@example.com', address: addr, primaryEstimateId: 'e1' },
    [`users/${REP}`]: { displayName: 'Joe Rep' },
    'companyProfile/co1': { brand: { legalName: 'Test Roofing LLC' } },
    'estimates/e1': Object.assign({ leadId: LEAD, userId: REP, companyId: CO, mode: 'cash', addr, grandTotal: 30000, trades: ['roofing'], createdAt: ts(-9 * DAY) }, o.est),
    [`doc_sign_tokens/${DTOK}`]: { leadId: LEAD, docId: 'doc1', ownerUid: REP, status: 'pending', docType: o.docType || 'contract', docTypeName: 'Contract', htmlPath: file, consentAsked: false,
      mintedAt: ts(-DAY), expiresAt: ts(5 * DAY), priceSnapshot: o.docType && o.docType !== 'contract' ? null : { estimateId: 'e1', mintedAtMs: Date.now() - DAY, totalCents: 3000000 } },
    [`leads/${LEAD}/documents/doc1`]: { type: o.docType || 'contract', userId: REP, htmlPath: file, status: 'draft' },
    'esign_envelopes/env_0001': Object.assign({ kind: 'estimate', estimateId: 'e1', title: 'Roofing Contract', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', fields: [{ id: 'f1', type: 'signature', page: 1, x: 1, y: 1, w: 9, h: 9 }],
      sourcePath: `esign/${REP}/${LEAD}/env_0001/source.pdf`, signers: [{ id: 's1', name: 'Zed Test', email: 'zed@example.com', status: 'pending' }], createdAt: ts(-DAY) }, o.env),
    [`esign_tokens/${ETOK}`]: { envelopeId: 'env_0001', signerId: 's1', status: 'pending', expiresAt: ts(5 * DAY) },
  }, o.more));
  W.objects[file] = { body: Buffer.from(HTML) };
  W.objects[`esign/${REP}/${LEAD}/env_0001/source.pdf`] = { body: Buffer.from('%PDF-1.4 test') };
}
const openLink = () => post(SIGN.getSignDocument, { token: DTOK });
const signLink = () => post(SIGN.submitSignature, { token: DTOK, signedHtml: SIGNED });
const openEnv = () => post(ESIGN.getEsignEnvelope, { token: ETOK });
const held = (r) => r.statusCode === 409 && r.body.reason === 'terms_held' && r.body.error === HELD;
const makeLink = async () => { try { const r = await SIGN.createSignRequest(Object.assign({ data: { leadId: LEAD, docId: 'doc1', signerEmail: 'zed@example.com' } }, auth(REP, { companyId: CO }))); return 'made ' + JSON.stringify(r).slice(0, 60); } catch (e) { return e.message; } };
const sendEnv = async () => { try { const r = await ESIGN.sendEsignEnvelope(Object.assign({ data: { envelopeId: 'env_0001', sendEmail: false } }, auth(REP, { companyId: CO }))); return 'sent ' + JSON.stringify(r).slice(0, 60); } catch (e) { return e.message; } };
// The e-sign route's own check inside its signing transaction.
const signEnv = () => PW.DB.runTransaction(async (tx) => {
  const e = (await tx.get(PW.DB.doc('esign_envelopes/env_0001'))).data();
  const no = await SWK.refusal(PW.DB, (x) => tx.get(x), SWK.offerOf.envelope(e, 'env_0001'));
  return no ? no.code : 'signed';
});

(async () => {
  console.log('\n1. a contract link that is already out');
  const CASES = { 'an Ohio address with a Kentucky ZIP': { addr: MIXED }, 'no state anywhere': { addr: NONE }, 'saved with its tax still to be confirmed': { est: { taxToConfirm: true } },
    'address right, estimate not saved again': { est: { depositPlan: { rule: 'address-hold' } } } };
  for (const [why, o] of Object.entries(CASES)) {
    world(o);
    const a = await openLink(), b = await signLink();
    ok(why + ': not opened to sign, and not signed', held(a) && held(b) && W.docs[`doc_sign_tokens/${DTOK}`].status === 'pending', [a.statusCode, a.body, b.statusCode, b.body]);
    ok('…nor on the e-sign link', held(await openEnv()) && await signEnv() === 'terms_held', (await openEnv()).body);
  }
  world({ addr: MIXED });
  W.docs[`leads/${LEAD}`].address = OH; W.docs['estimates/e1'].addr = OH;
  ok('the address is fixed: the same link opens again', (await openLink()).statusCode === 200);
  world();
  const fine = await signLink();
  ok('CONTROL: with a clear address it opens and signs', fine.statusCode === 200 && W.docs[`doc_sign_tokens/${DTOK}`].status === 'signed' && await signEnv() === 'already_signed', [fine.statusCode, fine.body]);
  world({ addr: NONE, est: { grandTotal: 25000 } });
  ok('CONTROL: $25,000 even is not held', (await openLink()).statusCode === 200 && await signEnv() === 'signed');

  console.log('\n2. the other papers signed on the same terms');
  for (const type of ['payment_agreement', 'work_authorization', 'proposal']) {
    world({ addr: MIXED, docType: type });
    ok(type + ': held, opened or signed', held(await openLink()) && held(await signLink()));
    ok('…and no new link goes out', /no payment terms print/.test(await makeLink()), await makeLink());
  }
  for (const [why, over] of [['an insurance estimate, mixed address', { addr: KYMIX, est: { mode: 'insurance' } }], ['an insurance estimate, no state', { addr: NONE, est: { mode: 'insurance' } }],
    ['$20,000 with a $30,000 package', { addr: KYMIX, est: { mode: 'insurance', grandTotal: 20000, prices: { good: 20000, best: 30000 } } }]]) {
    for (const type of ['contract', 'payment_agreement', 'work_authorization']) {
      world(Object.assign({ docType: type }, over));
      ok(why + ': no ' + type + ' is opened, signed or sent', held(await openLink()) && held(await signLink()) && /nothing can be signed yet/.test(await makeLink()), await makeLink());
    }
    ok('…nor on the e-sign link', held(await openEnv()) && await signEnv() === 'terms_held');
  }
  world({ addr: '1 Test St, Florence, KY 41042', est: { mode: 'insurance' } });
  ok('CONTROL: a Kentucky insurance job with a clear address still signs', (await openLink()).statusCode === 200 && await signEnv() === 'signed');
  world({ addr: MIXED, docType: 'certificate_of_completion' });
  ok('CONTROL: a completion certificate is not held', (await openLink()).statusCode === 200);
  world({ addr: MIXED, docType: 'payment_agreement', est: { signatureStatus: 'signed', signedAt: ts(-DAY) } });
  ok('CONTROL: nor a payment agreement for a job that is already signed', (await openLink()).statusCode === 200);

  console.log('\n3. a new link or envelope');
  world({ addr: MIXED });
  ok('a contract made before the hold can\'t be sent', /no payment terms print/.test(await makeLink()), await makeLink());
  world({ est: { taxToConfirm: true } });
  ok('nor one whose tax is to be confirmed', /sales tax still to be confirmed/.test(await makeLink()), await makeLink());
  const PDF = { kind: 'pdf', estimateId: null, title: 'Roofing Agreement', status: 'draft' };
  world({ addr: MIXED, env: PDF });
  ok('an uploaded contract: not sent, opened or signed', /no payment terms print/.test(await sendEnv()) && held(await openEnv()) && await signEnv() === 'terms_held', await sendEnv());
  world({ addr: MIXED, env: Object.assign({}, PDF, { title: 'Permission to inspect' }) });
  ok('CONTROL: an uploaded form that is not a contract still goes out', /^sent/.test(await sendEnv()), await sendEnv());
  world({ env: PDF });
  ok('CONTROL: so does the contract, with a clear address', /^sent/.test(await sendEnv()) || !/payment terms|sales tax/.test(await sendEnv()), await sendEnv());

  console.log('\n4. a saved paper opened again on the rep\'s phone');
  const JS = path.join(__dirname, '..', 'docs', 'pro', 'js');
  const DR = require(path.join(JS, 'deposit-rule.js'));
  const load = (est, lead, row) => {
    const w = { NBDDepositRule: DR, NBDDocSendChecks: require(PW.fnPath('doc-send-checks.js')), _customerEstimates: [Object.assign({ id: 'e1' }, est)], _leadDoc: Object.assign({ id: LEAD, primaryEstimateId: 'e1' }, lead), auth: { currentUser: { uid: REP } },
      db: {}, doc: () => ({}), updateDoc: () => {}, NBDFlags: { enabled: () => false } };
    w.window = w;
    const ctx = vm.createContext(Object.assign(w, { console, document: { addEventListener() {}, querySelector: () => null }, navigator: {}, setTimeout, Blob: function () {} }));
    vm.runInContext(fs.readFileSync(path.join(JS, 'document-generator.js'), 'utf8'), ctx);
    w.NBDDocGen._fetchSavedSignatures = async () => ({});
    return (type) => w.NBDDocGen.storedDocHooks(LEAD, Object.assign({ id: 'doc1', docType: type, htmlPath: file }, row), HTML);
  };
  const bad = load({ grandTotal: 30000, mode: 'cash', addr: MIXED }, { address: MIXED }), good = load({ grandTotal: 30000, mode: 'cash', addr: OH }, { address: OH });
  const h = await bad('contract');
  ok('held: it opens to read, with no pad to save and no link to send', /no payment terms print/.test(h.held) && !h.opts.onPersistFinalized && !h.opts.onSendForSignature && !h.opts.onSave, h);
  const k = await load({ grandTotal: 30000, mode: 'insurance', addr: KYMIX }, { address: KYMIX })('contract');
  ok('so does an insurance job that may be in Kentucky', /nothing can be signed yet/.test(k.held) && !k.opts.onPersistFinalized, k);
  const c = await bad('certificate_of_completion'), g = await good('contract');
  ok('CONTROL: a completion certificate, and a contract with a clear address, sign as before', !c.held && !!c.opts.onPersistFinalized && !g.held && !!g.opts.onPersistFinalized);

  // Lincoln, 2027-01-01: a $30,000 link still signed once the estimate was corrected to $31,950.
  console.log('\n5. the quote is corrected: what was made before is out of date');
  const H = 3600000, fixed = (d, more) => Object.assign({ grandTotal: 31950, tax: 1950, taxToConfirm: false, heldTax: true, heldTaxAt: Date.now() + d, updatedAt: ts(d) }, more);
  const CHANGED = /^This document has been updated, so this copy can\u2019t be signed\. Nothing was signed\. Your rep will send you/;
  const stale = (r) => r.statusCode === 410 && r.body.reason === 'changed' && CHANGED.test(r.body.error);
  for (const type of ['contract', 'proposal', 'payment_agreement', 'work_authorization']) {
    world({ docType: type, est: fixed(-H) });
    const a = await openLink(), b = await signLink();
    ok(type + ' sent before the correction: not opened, not signed', stale(a) && stale(b) && W.docs[`doc_sign_tokens/${DTOK}`].status === 'pending', [a.statusCode, a.body, b.statusCode, b.body]);
    world({ docType: type, est: fixed(-2 * DAY) });
    ok('CONTROL: one sent after it opens', (await openLink()).statusCode === 200);
  }
  for (const [why, env] of [['an e-sign contract', {}], ['an uploaded contract', PDF]]) {
    world({ est: fixed(-H), env: Object.assign({}, env, { status: 'sent' }) });
    ok(why + ' as well, opened, signed or sent again', stale(await openEnv()) && await signEnv() === 'paper_changed' && /Make it again/.test(await sendEnv()), [(await openEnv()).body, await signEnv(), await sendEnv()]);
  }
  world({ est: fixed(-H), env: { sentAtMs: Date.now(), pricedAtMs: Date.now() } });
  ok('an envelope sent again after the correction is still the old paper', await signEnv() === 'paper_changed');
  world({ est: fixed(-2 * DAY) });
  ok('CONTROL: an envelope made after it signs', (await openEnv()).statusCode !== 410 && await signEnv() === 'signed');
  const paper = (d) => ({ [`leads/${LEAD}/documents/doc1`]: { type: 'contract', userId: REP, htmlPath: file, status: 'draft', createdAt: ts(d) } });
  world({ est: fixed(-H), more: paper(-DAY) });
  ok('a paper made before the correction can\'t go out on a new link', /Make it again, then send the new one/.test(await makeLink()), await makeLink());
  world({ est: fixed(-H), more: paper(-60000) });
  ok('CONTROL: one made after it can', !/Make it again/.test(await makeLink()), await makeLink());
  world({ est: fixed(5 * H, { updatedAt: ts(-2 * DAY) }) });
  ok('a computer whose clock runs ahead does not stop the new paper', (await openLink()).statusCode === 200);
  world({ est: fixed(-H, { heldTax: undefined }) });
  ok('a quote that was never held is not touched', (await openLink()).statusCode === 200 && await signEnv() === 'signed');
  world({ docType: 'certificate_of_completion', est: fixed(-H) });
  ok('nor is a paper that is not signed on the price', (await openLink()).statusCode === 200);
  world({ est: fixed(-H, { addr: MIXED }), addr: MIXED });
  ok('held again: the words say so', held(await openLink()));
  const deal = { leadId: LEAD, ownerUid: REP, dealId: 'd1', estimateId: 'e1' }, dealNo = async (at) => { const r = await SWK.refusal(PW.DB, (x) => x.get(), SWK.offerOf.deal(Object.assign({ mintedAt: ts(at) }, deal))); return r && r.code; };
  world({ est: fixed(-H) });
  ok('a deal page made before it is out of date, one made after it is not', await dealNo(-DAY) === 'paper_changed' && await dealNo(0) === null, [await dealNo(-DAY), await dealNo(0)]);
  const was = Date.now() - DAY, cor = { grandTotal: 31950, mode: 'cash', addr: OH, heldTax: true, heldTaxAt: Date.now() - H };
  const o = await load(cor, { address: OH }, { date: new Date(was) })('contract'), n = await load(cor, { address: OH }, { date: new Date() })('contract');
  ok('on the phone: an old one opens to read only, a new one signs', /Make it again/.test(o.held) && !o.opts.onPersistFinalized && !n.held && !!n.opts.onPersistFinalized, o);

  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
