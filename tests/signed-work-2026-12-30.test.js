/**
 * tests/signed-work-2026-12-30.test.js — one signature for one piece of work,
 * and what the customer does next (J-127 items 2 and 3).
 *
 * Every signing route, for real, over tests/helpers/portal-world.js, whose
 * transactions run again when something they read has changed: two accepts that
 * overlap in time meet each other the way they do in Firestore.
 *
 * Run: node tests/signed-work-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, call, auth, counter } = PW;
const PORTAL = require(PW.fnPath('portal.js'));
const DEAL = require(PW.fnPath('deal-acceptance.js'));
const SIGN = require(PW.fnPath('remote-signing.js'));
const SWK = require(PW.fnPath('signed-work.js'));
const NS = require(PW.fnPath('estimate-next-step.js'));
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', PTOK = 'REALTOKEN0000000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const own = { leadId: LEAD, userId: REP, companyId: CO };
const roof = (o) => Object.assign({ createdAt: ts(-9 * DAY), sharedWithHomeowner: true, sharedAt: ts(-9 * DAY), trades: ['roofing'], builder: 'v2', mode: 'line-item', tier: 'better', rows: [{ code: 'A', desc: 'Shingles', qty: '1SQ', total: 1000, retailTotal: 1000 }], grandTotal: 1000, total: 1000 }, own, o);
const deal = (n, est) => ({
  [`deal_rooms/deal000${n}`]: { userId: REP, companyId: CO, leadId: LEAD, estimateId: est, status: 'sent', tiers: { better: { price: 1000 } }, customerName: 'Zed Test' },
  [`deal_accept_tokens/DEALTOKEN000000000000${n}AB`]: { dealId: `deal000${n}`, ownerUid: REP, companyId: CO, leadId: LEAD, estimateId: est, status: 'pending', mintedAt: ts(-5 * DAY), expiresAt: ts(20 * DAY), tierPrices: { better: 1000 }, htmlPath: `deal_rooms/${REP}/deal000${n}.html`, customerName: 'Zed Test' },
});
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const accept = (n) => post(DEAL.submitDealAcceptance, { token: `DEALTOKEN000000000000${n}AB`, tier: 'better', signature: SIG, consent: true });
function world(more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'estimate_sent_cash', address: '1 Test St, Cincinnati, OH 45202', state: 'OH' },
    [`users/${REP}`]: { displayName: 'Joe Rep' },
    [`portal_tokens/${PTOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
  }, more || {}));
  // Everything that is out was made from its estimate as it is here, unless the case says otherwise (doc-send-checks.js).
  Object.keys(W.docs).filter((k) => /^(deal_accept_tokens|doc_sign_tokens|esign_envelopes)\//.test(k) && W.docs[k].madeFrom === undefined).forEach((k) => {
    const id = W.docs[k].estimateId || (W.docs[k].priceSnapshot || {}).estimateId;
    if (id) W.docs[k].madeFrom = made(W.docs['estimates/' + id], id);
  });
}
const made = (est, id) => require(PW.fnPath('doc-send-checks.js')).paperStamp(est, W.docs[`leads/${LEAD}`], id);
const accepted = () => Object.keys(W.docs).filter((k) => /^deal_rooms\//.test(k) && W.docs[k].status === 'accepted').length;

(async () => {
  console.log('\n1. the rule');
  const E = (id, trades, o) => Object.assign({ id, trades, createdAt: ts(-9 * DAY) }, o);
  const signedRoof = E('a', ['roofing'], { signatureStatus: 'signed', signedAt: ts(-2 * DAY) });
  const has = (list, more, job) => [...SWK.replacedIds(Object.assign({ estimates: list }, more), job || 0)].sort().join();
  ok('two roofs, one signed: the other is replaced', has([signedRoof, E('b', ['roofing'])]) === 'b');
  ok('gutters beside a signed roof are an add-on, still open', has([signedRoof, E('g', ['gutters'])]) === '');
  ok('the rep said it is separate work: open', has([signedRoof, E('b', ['roofing'], { separateWork: true })]) === '');
  ok('an earlier job\'s roof does not close this one\'s', has([signedRoof, E('b', ['roofing'])], {}, Date.now() - DAY) === '');
  ok('an uploaded contract that does not say what it covers closes what was already out', has([E('b', ['roofing'])], { envelopes: [{ id: 'x', kind: 'pdf', title: 'Agreement', status: 'completed', signedAt: ts(-DAY) }] }) === 'b');
  ok('so does one whose file name is all underscores', has([E('b', ['roofing'])], { envelopes: [{ id: 'x', kind: 'pdf', title: 'zed_roof_agreement_v3.pdf', status: 'completed', signedAt: ts(-DAY) }] }) === 'b');
  ok('... and nothing sent after it', has([E('b', ['roofing'], { createdAt: ts(0) })], { envelopes: [{ id: 'x', kind: 'pdf', title: 'Agreement', status: 'completed', signedAt: ts(-DAY) }] }) === '');
  ok('a signed change order closes nothing', has([E('b', ['roofing'])], { envelopes: [{ id: 'x', kind: 'pdf', title: 'Change order 1', status: 'completed', signedAt: ts(-DAY) }] }) === '');
  ok('a voided envelope one person had signed closes nothing', has([E('b', ['roofing']), E('a', ['roofing'])], { envelopes: [{ id: 'x', kind: 'estimate', estimateId: 'a', title: 'Contract', status: 'voided', signers: [{ id: 's', status: 'signed' }] }] }) === '');

  console.log('\n2. two package pages for the same roof');
  world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof() }, deal(1, 'e1'), deal(2, 'e2')));
  let r1 = await accept(1), r2 = await accept(2);
  ok('one after the other: the second is refused, in plain words', r1.statusCode === 200 && r2.statusCode === 410 && r2.body.code === 'already_signed' && /of the same kind, is already signed/i.test(r2.body.error) && accepted() === 1, [r1.statusCode, r1.body, r2.statusCode, r2.body]);
  let page = await PW.get(DEAL.getDealRoom, '/deal/DEALTOKEN0000000000002AB');
  ok('its page now says so instead of offering a signature', page.statusCode === 410 && /of the same kind, is already signed/i.test(String(page.body)), [page.statusCode, String(page.body).slice(0, 200)]);
  for (let i = 0; i < 5; i++) {
    world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof() }, deal(1, 'e1'), deal(2, 'e2')));
    [r1, r2] = await Promise.all([accept(1), accept(2)]);
    if ([r1.statusCode, r2.statusCode].sort().join() !== '200,410' || accepted() !== 1) break;
  }
  ok('at the same instant, five times over: exactly one goes through', [r1.statusCode, r2.statusCode].sort().join() === '200,410' && accepted() === 1, [r1.statusCode, r2.statusCode, accepted()]);
  world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof({ trades: ['gutters'] }) }, deal(1, 'e1'), deal(2, 'e2')));
  r1 = await accept(1); r2 = await accept(2);
  ok('CONTROL: a roof and then gutters both go through', r1.statusCode === 200 && r2.statusCode === 200 && accepted() === 2, [r1.body, r2.body]);
  world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof({ separateWork: true }) }, deal(1, 'e1'), deal(2, 'e2')));
  r1 = await accept(1); r2 = await accept(2);
  ok('CONTROL: so does a second roof the rep marked as separate work', r1.statusCode === 200 && r2.statusCode === 200);

  console.log('\n3. a contract link meets a package page');
  const DTOK = 'DOCSIGNTOKEN0000000000AB';
  const HTML = '<html><head></head><body><p>Contract for the roof work at 1 Test St</p><div data-nbd-sig="homeowner"></div></body></html>';
  const link = (est, o) => ({
    [`doc_sign_tokens/${DTOK}`]: Object.assign({ leadId: LEAD, docId: 'doc1', ownerUid: REP, status: 'pending', docType: 'contract', docTypeName: 'Contract', htmlPath: `documents/${REP}/${LEAD}/doc1.html`, mintedAt: ts(-3 * DAY), expiresAt: ts(20 * DAY), consentAsked: false, priceSnapshot: { estimateId: est, mintedAtMs: Date.now() - 3 * DAY } }, o),
    [`leads/${LEAD}/documents/doc1`]: { type: (o && o.docType) || 'contract', userId: REP, htmlPath: `documents/${REP}/${LEAD}/doc1.html` },
  });
  world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof() }, deal(1, 'e1'), link('e2')));
  W.objects[`documents/${REP}/${LEAD}/doc1.html`] = { body: Buffer.from(HTML) };
  let open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('CONTROL: the contract link opens while nothing is signed', open.statusCode === 200, open.body);
  r1 = await accept(1);
  open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('once the package page is accepted, the other roof\'s contract link is closed', r1.statusCode === 200 && open.statusCode === 410, [r1.body, open.statusCode, open.body]);
  ok('and it says another contract was signed, not that this one was', /another contract|of the same kind, is already signed/i.test(open.body.error), open.body);
  world(Object.assign({ 'estimates/e1': roof({ signatureStatus: 'signed', signedAt: ts(-DAY) }) }, link(null, { docType: 'change_order', docTypeName: 'Change Order', priceSnapshot: null })));
  W.objects[`documents/${REP}/${LEAD}/doc1.html`] = { body: Buffer.from(HTML) };
  open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('a change order on a signed job still opens', open.statusCode === 200, open.body);

  // The e-sign route's own transaction, without its PDF: read the rule, then record the signer on the envelope.
  const env = { 'esign_envelopes/env_0009': { kind: 'estimate', estimateId: 'e2', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', signers: [{ id: 's1' }], createdAt: ts(-DAY) } };
  const signEnvelope = () => PW.DB.runTransaction(async (tx) => {
    const ref = PW.DB.doc('esign_envelopes/env_0009');
    const e = (await tx.get(ref)).data();
    const no = await SWK.refusal(PW.DB, (x) => tx.get(x), SWK.offerOf.envelope(e, 'env_0009'));
    if (no) return no.code;
    tx.set(ref, { signers: [{ id: 's1', status: 'signed', signedAt: Date.now() }] }, { merge: true });
    return 'signed';
  });
  let outcome = '';
  for (let i = 0; i < 6 && outcome !== 'bad'; i++) {
    world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof() }, deal(1, 'e1'), env));
    const [x, y] = await Promise.all(i % 2 ? [accept(1), signEnvelope()] : [signEnvelope(), accept(1)].reverse());
    if ((x.statusCode === 200) === (y === 'signed')) outcome = 'bad';
  }
  ok('an e-sign contract and a package page at the same instant: never both, never neither', outcome !== 'bad');

  console.log('\n4. "Stop sharing" (item 2)');
  const hidden = roof({ customerHidden: true, sentAt: ts(-DAY), signatureStatus: 'viewed' });
  world(Object.assign({ 'estimates/e1': hidden }, deal(1, 'e1'), link('e1')));
  W.objects[`documents/${REP}/${LEAD}/doc1.html`] = { body: Buffer.from(HTML) };
  let v = await post(PORTAL.getHomeownerPortalView, { token: PTOK });
  ok('it is off the project page, although it was sent and viewed', v.statusCode === 200 && v.body.estimate === null && !v.body.otherEstimates.length);
  let ev = await post(PORTAL.getEstimateForView, { token: PTOK, estimateId: 'e1' });
  ok('its own page refuses the direct link, and records no view', ev.statusCode === 403 && !W.docs['estimates/e1'].viewedAt);
  r1 = await accept(1);
  ok('the package page takes no signature', r1.statusCode === 410 && r1.body.code === 'not_shared' && accepted() === 0, r1.body);
  open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('nor does the contract link', open.statusCode === 410 && /no longer shared/i.test(open.body.error), open.body);
  world({ 'estimates/e1': roof({ customerHidden: true, signatureStatus: 'signed', signedAt: ts(-DAY) }) });
  v = await post(PORTAL.getHomeownerPortalView, { token: PTOK });
  ok('a signed estimate is the customer\'s own record: it stays', !!v.body.estimate && v.body.estimate.nextStep.kind === 'signed', v.body.estimate);

  console.log('\n5. the next step, on the project page and the estimate page');
  const both = async () => { const a = await post(PORTAL.getHomeownerPortalView, { token: PTOK }); const b = await post(PORTAL.getEstimateForView, { token: PTOK, estimateId: 'e1' }); return [a.body.estimate && a.body.estimate.nextStep, b.body.estimate && b.body.estimate.nextStep]; };
  world({ 'estimates/e1': roof() });
  let n = await both();
  ok('shared only: for review, nothing to sign, tell Joe', n.every((x) => x && x.kind === 'review' && /nothing to sign yet/i.test(x.text) && /Joe/.test(x.text) && !x.url), n);
  world(Object.assign({ 'estimates/e1': roof() }, deal(1, 'e1')));
  n = await both();
  ok('its package page is live: sign there', n.every((x) => x && x.kind === 'sign' && x.url === 'https://nobigdealwithjoedeal.com/deal/DEALTOKEN0000000000001AB'), n);
  world(Object.assign({ 'estimates/e1': roof({ signatureStatus: 'sent', signatureProvider: 'nbd-esign', signatureEnvelopeId: 'env_0001' }),
    'esign_envelopes/env_0001': { kind: 'estimate', estimateId: 'e1', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', title: 'Roofing Contract', signers: [{ id: 's1', name: 'Zed' }], createdAt: ts(-DAY) },
    'esign_tokens/ESIGNTOKEN00000000000AB': { envelopeId: 'env_0001', status: 'pending', signerId: 's1', expiresAt: ts(5 * DAY) } }));
  n = await both();
  ok('out for signature: the signing link', n.every((x) => x && x.kind === 'sign' && /esign\.html\?t=ESIGNTOKEN00000000000AB$/.test(x.url)), n);
  W.docs['esign_envelopes/env_0001'].currentSignerId = 's2';
  n = await both();
  ok('the other owner\'s turn: no link to it', n.every((x) => x && x.kind === 'cosigner' && !x.url), n);
  world({ 'estimates/e1': roof({ validThrough: '2020-01-31' }) });
  n = await both();
  ok('past its last day: ask for an updated one', n.every((x) => x && x.kind === 'expired' && /updated/.test(x.text)), n);
  world({ 'estimates/e1': roof({ createdAt: ts(-9 * DAY) }), 'estimates/e2': roof({ signatureStatus: 'signed', signedAt: ts(-DAY) }) });
  ev = await post(PORTAL.getEstimateForView, { token: PTOK, estimateId: 'e1' });
  ok('the same work is signed on another estimate: nothing to sign', ev.body.estimate.nextStep.kind === 'replaced', ev.body.estimate && ev.body.estimate.nextStep);
  world(Object.assign({ 'estimates/e1': roof() }, deal(1, 'e1'), { [`portal_tokens/${PTOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, purpose: 'preview', expiresAt: ts(DAY), uses: 0, maxUses: 100 } }));
  n = await both();
  ok('a preview says what the customer would see, and carries no live link', n.every((x) => x && x.kind === 'preview' && !x.url), n);
  const words = Object.values(NS.COPY).map((c) => c.title + ' ' + c.text).join(' ');
  ok('no claim, carrier or deductible wording', !/claim|carrier|adjuster|deductible|insur/i.test(words));

  console.log('\n6. sending a second one: the rep decides');
  world({ 'estimates/e1': roof({ signatureStatus: 'signed', signedAt: ts(-DAY), title: 'Whole roof' }), 'estimates/e2': roof() });
  const lead = () => W.docs[`leads/${LEAD}`];
  let msg = await SWK.refusalAtSend(PW.DB, { leadId: LEAD, lead: lead(), ownerUid: REP, estimateId: 'e2' });
  ok('sending is stopped and says why', /already signed for this kind of work/.test(msg) && /separate work/.test(msg), msg);
  msg = await SWK.refusalAtSend(PW.DB, { leadId: LEAD, lead: lead(), ownerUid: REP, estimateId: 'e2', separateWork: true, by: REP });
  ok('"it is separate work" is recorded on the estimate and lets it go', msg === '' && W.docs['estimates/e2'].separateWork === true && W.docs['estimates/e2'].separateWorkBy === REP);
  const srcOf = (f) => fs.readFileSync(PW.fnPath(f), 'utf8');
  ok('all three ways to send ask first', ['esign-envelope.js', 'remote-signing.js', 'deal-acceptance.js'].every((f) => /SWK\.refusalAtSend\(/.test(srcOf(f)) && /\{ overlap: true \}/.test(srcOf(f))));
  ok('every route checks inside the transaction that takes the signature', /refusal\(db, \(x\) => tx\.get\(x\), offer\)/.test(srcOf('esign-envelope.js')) && /refusal\(db, \(x\) => tx\.get\(x\), offer\)/.test(srcOf('remote-signing.js')) && /dealRefusal\(db, \(ref\) => tx\.get\(ref\)/.test(srcOf('deal-acceptance.js')));

  console.log('\n7. open requests for the replaced work are closed');
  world(Object.assign({ 'estimates/e1': roof(), 'estimates/e2': roof({ signatureStatus: 'sent', signatureEnvelopeId: 'env_0002' }), 'estimates/e3': roof({ trades: ['gutters'], signatureStatus: 'sent', signatureEnvelopeId: 'env_0003' }),
    'esign_envelopes/env_0002': { kind: 'estimate', estimateId: 'e2', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', signers: [{ id: 's1' }], createdAt: ts(-DAY) },
    'esign_envelopes/env_0003': { kind: 'estimate', estimateId: 'e3', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', signers: [{ id: 's1' }], createdAt: ts(-DAY) } }, deal(1, 'e1')));
  await accept(1);
  ok('the other roof contract is voided, so no reminder goes out for it', W.docs['esign_envelopes/env_0002'].status === 'voided', W.docs['esign_envelopes/env_0002'].status);
  ok('the gutter contract is left alone', W.docs['esign_envelopes/env_0003'].status === 'sent');
  console.log('\n8. the estimate changed after it went out to be signed (JFK\'s portal test, Dec 31, bug 2)');
  const CER = require(PW.fnPath('customer-estimate-rows.js'));
  const told = () => Object.keys(W.docs).filter((k) => k.startsWith('notifications/') && W.docs[k].type === 'sign_link_changed').length;
  const more = (o) => Object.assign({ rows: [{ code: 'A', desc: 'Shingles', qty: '1SQ', total: 1100, retailTotal: 1100 }], grandTotal: 1100, total: 1100 }, o);
  const priced = (e) => ({ estimateId: 'e1', mintedAtMs: Date.now() - DAY, fields: CER.signedPriceSnapshot(e) });
  const contract = (now, sent) => {
    world(Object.assign({ 'estimates/e1': roof(now) }, link('e1', { priceSnapshot: priced(roof(sent)) })));
    W.docs[`doc_sign_tokens/${DTOK}`].madeFrom = made(roof(sent), 'e1');
    W.objects[`documents/${REP}/${LEAD}/doc1.html`] = { body: Buffer.from(HTML) };
  };
  contract({}); open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('CONTROL: unchanged, the contract opens and nobody is told anything', open.statusCode === 200 && told() === 0, open.body);
  contract(more()); open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('the total moved: the old contract is not shown, and says it is out of date', open.statusCode === 410 && open.body.reason === 'changed' && !open.body.html && /can’t be signed\. Nothing was signed/.test(open.body.error), open.body);
  await post(SIGN.getSignDocument, { token: DTOK });
  ok('the rep hears once that a new copy is needed, however often it is opened', told() === 1 && !JSON.stringify(W.docs[Object.keys(W.docs).find((k) => k.startsWith('notifications/'))]).includes(DTOK), told());
  contract(more()); await post(SIGN.getSignDocument, { token: DTOK, viewer: 'staff.co1.rep1' });
  ok('our own look tells nobody', told() === 0);
  contract({ notes: 'call first', depositPlan: { x: 1 }, signatureStatus: 'viewed' }); open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('a note or a status is not a change to the contract', open.statusCode === 200, open.body);
  const claim = (deductible, acv) => ({ claim: { carrier: 'Example Mutual', deductible, acv } });
  contract(claim(1000, 5000), claim(null, null)); open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('the insurer\'s figures arriving later do not close it: the contract says they are still to come', open.statusCode === 200, open.body);
  contract(claim(2500, 5000), claim(1000, 5000)); open = await post(SIGN.getSignDocument, { token: DTOK });
  ok('... but a deductible the contract printed, changed since, does', open.statusCode === 410, open.body);

  const out = (now) => { world(Object.assign({ 'estimates/e1': roof(Object.assign({ signatureStatus: 'sent', signatureProvider: 'nbd-esign', signatureEnvelopeId: 'env_0001' }, now)),
    'esign_envelopes/env_0001': { kind: 'estimate', estimateId: 'e1', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', title: 'Roofing Contract', pricedSnapshot: CER.signedPriceSnapshot(roof()), signers: [{ id: 's1', name: 'Zed' }], createdAt: ts(-DAY) },
    'esign_tokens/ESIGNTOKEN00000000000AB': { envelopeId: 'env_0001', status: 'pending', signerId: 's1', expiresAt: ts(5 * DAY) } }));
    W.docs['esign_envelopes/env_0001'].madeFrom = made(roof(), 'e1'); };
  const envRefusal = () => SWK.refusal(PW.DB, (x) => x.get(), SWK.offerOf.envelope(W.docs['esign_envelopes/env_0001'], 'env_0001'));
  out({}); n = await both();
  ok('CONTROL: an e-sign contract that is up to date can be signed', (await envRefusal()) === null && n.every((x) => x && x.kind === 'sign'), n);
  out(more()); n = await both();
  ok('out of date: refused, and both customer pages say to ask for a new one, with no link', (await envRefusal()).code === 'paper_changed' && n.every((x) => x && x.kind === 'changed' && !x.url && /Joe/.test(x.text)), n);
  v = await post(PORTAL.getHomeownerPortalView, { token: PTOK });
  ok('nothing on the project page still leads to it', v.body.estimate.signUrl === null && !JSON.stringify(v.body).includes('ESIGNTOKEN'), v.body.estimate);
  Object.assign(W.docs, deal(1, 'e1')); W.docs['deal_accept_tokens/DEALTOKEN0000000000001AB'].madeFrom = made(roof(), 'e1'); n = await both();
  ok('a live package page still offers itself: it asks about the new price before it signs', n.every((x) => x && x.kind === 'sign' && /\/deal\//.test(x.url)), n);
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
