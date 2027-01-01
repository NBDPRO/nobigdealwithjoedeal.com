/**
 * tests/paper-stamp-2027-01-01.test.js: a paper made to be signed keeps what it
 * was made from, and while any of it has changed since it is not sent, opened,
 * signed or filed, on any route (Lincoln's 12 points, 2027-01-01).
 *
 *   1. the stamp itself: what counts as a change, and what does not;
 *   2. links: a contract, a proposal, a payment agreement, an e-sign contract
 *      and a package page;
 *   3. an uploaded contract is tied to one estimate, once;
 *   4. signed on the rep's phone, or on paper: held, never thrown away;
 *   5. an out-of-date paper opens to read, marked, with nothing to sign.
 * The other routes and the pages' words: signed-work-2026-12-30, held-signing-
 * links-2026-12-31, one-live-contract-per-estimate-2026-12-22, signature-kept.
 *
 * The real handlers over tests/helpers/portal-world.js. Every name, address and
 * price is made up. Zero deps, zero network.
 * Run: node tests/paper-stamp-2027-01-01.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, auth, counter } = PW;
const PA = require(PW.fnPath('doc-send-checks.js'));
const CER = require(PW.fnPath('customer-estimate-rows.js'));
const SWK = require(PW.fnPath('signed-work.js'));
const SIGN = require(PW.fnPath('remote-signing.js'));
const ESIGN = require(PW.fnPath('esign-envelope.js'));
const DEAL = require(PW.fnPath('deal-acceptance.js'));
const PORTAL = require(PW.fnPath('portal.js'));
const INPERSON = require(PW.fnPath('in-person-signing-logic.js'));
const PAPER = require(PW.fnPath('paper-cert-logic.js'));
const t = counter(); const ok = t.ok;
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const HOME = '12 Oak St, Cincinnati, OH 45211', MOVED = '9 Other Rd, Covington, KY 41011';
const CHANGED = 'This document has been updated, so this copy can’t be signed. Nothing was signed. Your rep will send you the updated document to sign.';
const GONE = 'This document is no longer available. Ask your rep for the current version.';
const EST = (o) => Object.assign({ leadId: LEAD, userId: REP, companyId: CO, mode: 'cash', addr: HOME, grandTotal: 9000, rows: [{ code: 'A', desc: 'Shingles', total: 9000 }], trades: ['roofing'],
  warrantyKind: 'install', warrantyParts: ['a'], workKind: 'replace', depositPlan: { rule: 'cash-half', mode: 'cash', depositCents: 450000, balanceCents: 450000, summary: 'words' } }, o);
const LD = (o) => Object.assign({ userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', email: 'zed@example.com', address: HOME, scopeOfWork: 'Full roof', primaryEstimateId: 'e1' }, o);

(async () => {
  console.log('\n1. the stamp');
  {
    const s = PA.paperStamp(EST(), LD(), 'e1'), why = (e, l, o) => PA.paperMoved(s, e === null ? null : EST(e), LD(l), o);
    ok('it holds versions, and not the words, the price or the rows', s.estimateId === 'e1' && !/Full roof|9000|450000|Shingles/.test(JSON.stringify(s)));
    ok('nothing changed: fine', why() === '');
    const same = [[{}, { address: '12 OAK ST. Cincinnati, Ohio 45211-0042, USA' }], [{}, { city: 'Cincinnati', state: 'OH', zip: '45211' }], [{}, { zipCode: '45211-1234' }], [{}, { scopeOfWork: ' Full  roof\n' }],
      [{ addr: '12 oak st, cincinnati oh 45211' }, {}], [{ signatureStatus: 'viewed', notes: 'x', updatedAt: 5 }, {}], [{ depositPlan: Object.assign({}, EST().depositPlan, { summary: 'other words' }) }, {}]];
    ok('the same address written another way, a note, a status: not a change', same.every(([e, l]) => why(e, l) === ''), same.map(([e, l]) => why(e, l)));
    const moves = {
      price: [[{ grandTotal: 9100 }, {}], [{ rows: [] }, {}]],
      address: [[{}, { address: MOVED }], [{ addr: MOVED }, {}], [{}, { address: '12 Oak St, Cincinnati, OH' }], [{}, { address: '' }], [{ addr: '' }, {}], [{}, { zip: '45212' }], [{}, { address: 'TBD' }], [{}, { state: 'KY', address: '12 Oak St, Cincinnati, OH 45211', zip: '41011' }]],
      terms: [[{ workKind: 'repair' }, {}], [{ warrantyKind: 'none' }, {}], [{ warrantyParts: [] }, {}], [{ exclusions: 'Gutters' }, {}], [{ depositPlan: Object.assign({}, EST().depositPlan, { depositCents: 100 }) }, {}]],
      scope: [[{}, { scopeOfWork: 'Half the roof' }], [{}, { scopeOfWork: '' }]],
      insurance: [[{}, { claimNumber: 'X1' }], [{}, { insuranceCarrier: 'Example Mutual' }]],
    };
    Object.keys(moves).forEach((k) => ok('a change: ' + k, moves[k].every(([e, l]) => why(e, l) === k), moves[k].map(([e, l]) => why(e, l))));
    const noZip = PA.paperStamp(EST({ addr: '12 Oak St' }), LD({ address: '12 Oak St' }), 'e1');
    ok('a ZIP code added to an address that had none is a change', PA.paperMoved(noZip, EST({ addr: '12 Oak St, 45211' }), LD({ address: '12 Oak St' })) === 'address');
    const bare = PA.paperStamp(EST({ addr: '' }), LD(), 'e1');
    const un = (a) => PA.paperMoved(PA.paperStamp(EST({ addr: a }), LD({ address: a }), 'e1'), EST({ addr: a }), LD({ address: a }));
    ok('made for no address, a stand-in for one, or a state and a ZIP code that don\'t agree: not clear enough to sign on', ['', 'TBD', 'Unknown address', '12 Oak St, Florence, OH 41042'].every((a) => un(a) === 'unclear') && un('12 Oak St') === '', ['', 'TBD', '12 Oak St, Florence, OH 41042'].map(un));
    ok('a blank filled in with the address the paper already had is not; with another one it is', PA.paperMoved(bare, EST(), LD()) === '' && PA.paperMoved(bare, EST({ addr: MOVED }), LD()) === 'address');
    ok('its estimate deleted, or gone', why(null) === 'gone' && why({ deleted: true }) === 'gone');
    ok('billed on another estimate than it was made from', why({}, {}, { bills: 'e2' }) === 'other' && why({}, {}, { bills: 'e1' }) === '');
    ok('no stamp, or one that says nothing: refused', [null, undefined, {}, { v: 1 }, 'x'].every((x) => PA.paperMoved(x, EST(), LD()) === 'unstamped'));
    ok('the package page asks about everything but the price, which has its own rule', why({ grandTotal: 9100 }, {}, { price: false }) === '' && why({ workKind: 'repair' }, {}, { price: false }) === 'terms');
    const ins = EST({ mode: 'insurance', claim: {} }), il = LD({ claimNumber: 'X1' }), is = PA.paperStamp(ins, il, 'e1');
    const later = Object.assign({}, ins, { claim: { deductible: 1000, acv: 5000 }, depositPlan: { rule: 'insurance-schedule', depositCents: 1 } });
    ok('the insurer\'s figures arriving after the paper are not a change; a figure it printed, changed since, is', PA.paperMoved(is, later, il) === ''
      && PA.paperMoved(PA.paperStamp(later, il, 'e1'), Object.assign({}, later, { claim: { deductible: 2000, acv: 5000 } }), il) === 'price');
    const signed = EST({ signatureStatus: 'signed' }); signed.signedPrice = { fields: CER.signedPriceSnapshot(signed), totalCents: 900000 };
    const after = PA.paperStamp(Object.assign({}, signed, { grandTotal: 9500 }), LD(), 'e1'), now = Object.assign({}, signed, { grandTotal: 9900 });
    ok('once the estimate is signed, a payment agreement stands on the signed price; a contract on the price as saved', PA.paperMoved(after, now, LD(), { terms: true }) === '' && PA.paperMoved(after, now, LD()) === 'price');
    ok('every reason has words that say what to do', ['unstamped', 'gone', 'address', 'price', 'terms', 'scope', 'insurance', 'other', 'unclear'].every((k) => /again|new one/.test(PA.paperWhy(k))) && PA.paperWhy('') === '');
    ok('the browser and the server read the same file', read('docs/pro/js/doc-send-checks.js') === read('functions/doc-send-checks.js'));
  }

  const DTOK = 'DOCSIGNTOKEN0000000000AB', ETOK = 'ESIGNTOKEN00000000000AB', LTOK = 'DEALTOKEN0000000000001AB', PTOK = 'REALTOKEN0000000000000AB';
  const file = `documents/${REP}/${LEAD}/doc1.html`;
  const HTML = '<html><head></head><body class="doc"><p>Paper for the roof at 12 Oak St, long enough to be a document.</p><div data-nbd-sig="homeowner" data-required="true"><canvas></canvas></div><script src="/pro/js/signature-widget.js?v=1"></script></body></html>';
  const world = (type, o) => {
    o = o || {};
    PW.reset(Object.assign({
      [`leads/${LEAD}`]: LD(), [`users/${REP}`]: { displayName: 'Joe Rep' }, 'companyProfile/co1': { brand: { legalName: 'Test Roofing LLC' } }, 'estimates/e1': EST({ createdAt: ts(-9 * DAY), updatedAt: ts(-9 * DAY), sharedWithHomeowner: true }),
      [`portal_tokens/${PTOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
      [`leads/${LEAD}/documents/doc1`]: { type, userId: REP, htmlPath: file, status: 'draft', sharedWithHomeowner: true, createdAt: ts(-2 * DAY) },
      [`doc_sign_tokens/${DTOK}`]: { leadId: LEAD, docId: 'doc1', ownerUid: REP, status: 'pending', docType: type, docTypeName: 'Paper', htmlPath: file, consentAsked: false, mintedAt: ts(-DAY), expiresAt: ts(5 * DAY),
        priceSnapshot: type === 'contract' ? { estimateId: 'e1', mintedAtMs: Date.now() - DAY, totalCents: 900000 } : null },
      'esign_envelopes/env_0001': { kind: 'estimate', estimateId: 'e1', title: 'Roofing Contract', leadId: LEAD, ownerUid: REP, companyId: CO, status: 'sent', fields: [{ id: 'f1', type: 'signature', page: 0, required: true }],
        sourcePath: `esign/${REP}/${LEAD}/env_0001/source.pdf`, signers: [{ id: 's1', name: 'Zed Test', email: 'zed@example.com', status: 'pending' }], createdAt: ts(-DAY) },
      [`esign_tokens/${ETOK}`]: { envelopeId: 'env_0001', signerId: 's1', status: 'pending', expiresAt: ts(5 * DAY) },
      'deal_rooms/deal0001': { userId: REP, companyId: CO, leadId: LEAD, estimateId: 'e1', status: 'sent', tiers: { better: { price: 9000 } }, customerName: 'Zed Test' },
      [`deal_accept_tokens/${LTOK}`]: { dealId: 'deal0001', ownerUid: REP, companyId: CO, leadId: LEAD, estimateId: 'e1', estimateFingerprint: CER.pricedFingerprint(EST()), status: 'pending', mintedAt: ts(-DAY), expiresAt: ts(20 * DAY), tierPrices: { better: 9000 }, htmlPath: `deal_rooms/${REP}/deal0001.html`, customerName: 'Zed Test' },
    }, o.more));
    const made = PA.paperStamp(W.docs['estimates/e1'], W.docs[`leads/${LEAD}`], 'e1');
    if (o.stamp !== false) [`leads/${LEAD}/documents/doc1`, `doc_sign_tokens/${DTOK}`, 'esign_envelopes/env_0001', `deal_accept_tokens/${LTOK}`].forEach((k) => { W.docs[k].madeFrom = made; });
    W.objects[file] = { body: Buffer.from(HTML) };
    W.objects[`esign/${REP}/${LEAD}/env_0001/source.pdf`] = { body: Buffer.from('%PDF-1.4 test') };
    W.objects[`deal_rooms/${REP}/deal0001.html`] = { body: Buffer.from('<html><head></head><body>Packages</body></html>') };
  };
  const openLink = () => post(SIGN.getSignDocument, { token: DTOK }), openEnv = () => post(ESIGN.getEsignEnvelope, { token: ETOK });
  const openDeal = () => PW.get(DEAL.getDealRoom, '/deal/' + LTOK), accept = () => post(DEAL.submitDealAcceptance, { token: LTOK, tier: 'better', signature: 'data:image/png;base64,' + 'A'.repeat(400), consent: true });
  const ROUTES = { contract: openLink, proposal: openLink, payment_agreement: openLink, work_authorization: openLink, 'e-sign': openEnv, 'package page': openDeal };
  const typeOf = (r) => (/e-sign|package/.test(r) ? 'contract' : r);
  const told = () => Object.keys(W.docs).filter((k) => k.startsWith('notifications/') && W.docs[k].type === 'sign_link_changed').length;
  const says = (r, words) => (typeof r.body === 'string' ? r.body : String((r.body || {}).error)).includes(words);

  console.log('\n2. every route, page opened');
  const CHANGES = {
    'the customer\'s address': () => { W.docs[`leads/${LEAD}`].address = MOVED; }, 'the address taken off': () => { W.docs[`leads/${LEAD}`].address = ''; W.docs['estimates/e1'].addr = ''; },
    'the scope': () => { W.docs[`leads/${LEAD}`].scopeOfWork = 'Half'; }, 'the warranty': () => { W.docs['estimates/e1'].warrantyKind = 'none'; }, 'an insurance claim': () => { W.docs[`leads/${LEAD}`].claimNumber = 'X1'; },
  };
  for (const r of Object.keys(ROUTES)) {
    world(typeOf(r)); const fine = await ROUTES[r]();
    ok(r + ', CONTROL: unchanged, it opens', fine.statusCode === 200 && told() === 0, [fine.statusCode, String(JSON.stringify(fine.body)).slice(0, 200)]);
    const bad = [];
    for (const c of Object.keys(CHANGES)) { world(typeOf(r)); CHANGES[c](); const x = await ROUTES[r](); if (x.statusCode !== 410 || !says(x, CHANGED) || told() !== 1) bad.push([c, x.statusCode, told()]); }
    ok('... changed since: refused in Lincoln\'s words, and the rep is told once', bad.length === 0, bad);
    world(typeOf(r)); W.docs['estimates/e1'].deleted = true; const gone = await ROUTES[r]();
    world(typeOf(r)); delete W.docs['estimates/e1']; const gone2 = await ROUTES[r]();
    ok('... its estimate deleted: no longer available', [gone, gone2].every((x) => x.statusCode === 410 && says(x, GONE)), [gone.statusCode, gone2.statusCode, String(gone.body && gone.body.error)]);
    world(typeOf(r), { stamp: false }); const old = await ROUTES[r]();
    ok('... sent before this was kept: refused', old.statusCode === 410 && says(old, CHANGED), [old.statusCode]);
  }
  world('contract'); W.docs['estimates/e1'].grandTotal = 9100;
  ok('the price changed: a link and an e-sign contract stop; the package page shows the new price and asks (its own rule)', (await openLink()).statusCode === 410 && (await openEnv()).statusCode === 410 && (await openDeal()).statusCode === 200);
  world('contract'); CHANGES['the scope'](); const acc = await accept();
  ok('a package page already open when it changed takes no signature', acc.statusCode === 410 && acc.body.code === 'paper_changed' && acc.body.error === CHANGED && W.docs['deal_rooms/deal0001'].status !== 'accepted', acc.body);
  world('contract', { stamp: false }); Object.assign(W.docs['esign_envelopes/env_0001'], { signers: [{ id: 's0', name: 'Ann', status: 'signed', signedAt: Date.now() - DAY }, { id: 's1', name: 'Zed Test', email: 'zed@example.com', status: 'pending' }] });
  ok('one owner had already signed a contract from before this: the other may finish it', (await openEnv()).statusCode === 200);

  const send = async (docId) => { try { await SIGN.createSignRequest(Object.assign({ data: { leadId: LEAD, docId: docId || 'doc1', signerEmail: 'zed@example.com' } }, auth(REP, { companyId: CO }))); return 'sent'; } catch (e) { return e.message; } };
  world('payment_agreement'); ok('CONTROL: a paper that is up to date goes out, and its link keeps the stamp', (await send()) === 'sent' && Object.keys(W.docs).some((k) => k.startsWith('doc_sign_tokens/') && !k.endsWith(DTOK) && W.docs[k].madeFrom && W.docs[k].madeFrom.estimateId === 'e1'), await send());
  for (const [c, words] of [['the scope', /scope of work changed/], ['the warranty', /work, warranty or payment terms/], ['an insurance claim', /state or the insurance claim/], ['the customer\'s address', /address changed after this was made/]]) {
    world('payment_agreement'); CHANGES[c](); const m = await send();
    ok('not sent after a change to ' + c + ': the rep reads why', words.test(m) && /Nothing was sent\.$/.test(m), m);
  }
  world('payment_agreement', { stamp: false }); ok('a saved paper from before this: make it again', /Make it again\. Nothing was sent\./.test(await send()), await send());

  console.log('\n3. an uploaded contract');
  {
    const lead = LD();
    world('contract');
    const tie = await SWK.tieEstimate(PW.DB, LEAD, lead);
    W.docs['estimates/e2'] = EST();
    const none = await SWK.tieEstimate(PW.DB, LEAD, LD({ primaryEstimateId: null }));
    delete W.docs['estimates/e2']; const only = await SWK.tieEstimate(PW.DB, LEAD, LD({ primaryEstimateId: null }));
    W.docs['estimates/e1'].userId = 'stranger'; W.docs['estimates/e1'].companyId = 'else'; const other = await SWK.tieEstimate(PW.DB, LEAD, LD({ primaryEstimateId: null }));
    ok('tied to the main estimate, or the only one; two with no main one, or another company\'s: none', tie.id === 'e1' && none === null && only.id === 'e1' && other === null, [tie && tie.id, none, only && only.id, other]);
    const src = read('functions/esign-envelope.js');
    ok('kept when it is uploaded, and written nowhere else for it', /const tie = await SWK\.tieEstimate\(db, leadId, lead\);/.test(src) && (src.match(/madeFrom:/g) || []).length === 2);   // the upload, and the contract made from an estimate
    const up = (o) => { world('contract'); Object.assign(W.docs['esign_envelopes/env_0001'], { kind: 'pdf', estimateId: null, title: 'Roofing Agreement', cancelFormsIncluded: true, status: 'draft' }, o); };
    const sendEnv = async () => { try { await ESIGN.sendEsignEnvelope(Object.assign({ data: { envelopeId: 'env_0001', sendEmail: false } }, auth(REP, { companyId: CO }))); return 'sent'; } catch (e) { return e.message; } };
    up({ madeFrom: null }); ok('not tied: not sent, and the rep is told what to do', /isn’t tied to an estimate yet.*Nothing was sent/.test(await sendEnv()), await sendEnv());
    up({}); W.docs['estimates/e1'].grandTotal = 9100; const before = JSON.stringify(W.docs['esign_envelopes/env_0001'].madeFrom), m = await sendEnv();
    ok('the estimate changed since: not sent, and never refreshed', /price on the estimate changed.*upload the current copy\. Nothing was sent/.test(m) && JSON.stringify(W.docs['esign_envelopes/env_0001'].madeFrom) === before, m);
    up({ status: 'sent' }); W.docs['estimates/e2'] = EST(); W.docs[`leads/${LEAD}`].primaryEstimateId = 'e2'; const sw = await openEnv();
    ok('the customer\'s main estimate is another one now: not signed', sw.statusCode === 410 && says(sw, CHANGED), sw.body);
    up({ madeFrom: null, title: 'Permission to inspect' }); ok('CONTROL: a form that is not a contract is not asked about', !/tied to an estimate/.test(await sendEnv()), await sendEnv());
  }

  console.log('\n3b. a new link for a package page');
  {
    const MADE = '2027-01-01T10:00:00.000Z', room = () => W.docs['deal_rooms/deal0001'];
    const page = (deal, tok) => { world('contract'); Object.assign(room(), { address: HOME, pageMadeAt: MADE }, deal); Object.assign(W.docs[`deal_accept_tokens/${LTOK}`], { pageMadeAt: MADE }, tok); };
    const mint = async () => { try { const r = await DEAL._mintDealLink(PW.DB, { uid: REP, dealId: 'deal0001', deal: Object.assign({ id: 'deal0001' }, room()), ownerCompanyId: CO, mintedBy: REP, sender: { uid: REP, token: {} } }); return W.docs['deal_accept_tokens/' + r.token]; } catch (e) { return e.message; } };
    page(); const a = await mint();
    ok('CONTROL: up to date, a new link goes out with the page\'s own stamp', a && a.pageMadeAt === MADE && JSON.stringify(a.madeFrom) === JSON.stringify(W.docs[`deal_accept_tokens/${LTOK}`].madeFrom), a);
    for (const [c, words] of [['the scope', /scope of work changed/], ['the warranty', /work, warranty or payment terms/], ['an insurance claim', /insurance claim/], ['the customer\'s address', /address changed/]]) {
      page(); CHANGES[c](); const n = Object.keys(W.docs).length, m = await mint();
      ok('changed since it was first sent (' + c + '): no new link for the old page', /^This package page is out of date\./.test(m) && words.test(m) && /Nothing was sent\.$/.test(m) && Object.keys(W.docs).length === n, m);
    }
    page({ pageMadeAt: '2027-01-02T10:00:00.000Z' }); CHANGES['the scope'](); const fresh = await mint();
    ok('made again from the estimate: it goes out', fresh && fresh.pageMadeAt === '2027-01-02T10:00:00.000Z' && !!fresh.madeFrom, fresh);
    page({ pageMadeAt: '2027-01-02T10:00:00.000Z' }); W.docs[`leads/${LEAD}`].address = MOVED; W.docs['estimates/e1'].addr = MOVED; const first = await mint();
    ok('never sent before, but it prints an address the job no longer has: not sent', /address changed/.test(first), first);
    page({ address: '12 Oak St', pageMadeAt: '2027-01-02T10:00:00.000Z' }); const short = await mint();
    ok('CONTROL: the same address written shorter is not another one', !!(short && short.madeFrom), short);
    page({ pageMadeAt: undefined }, { pageMadeAt: undefined, madeFrom: undefined }); const old = await mint();
    ok('first sent before this was kept: make it again', /can’t be checked\. Make it again\. Nothing was sent\./.test(old), old);
    const cb = read('docs/pro/js/close-board.js');
    ok('the time is set when a page is made, and when it is made again from its estimate', (cb.match(/pageMadeAt: new Date\(\)\.toISOString\(\)/g) || []).length === 2 && /return updateDeal\(existing\.id, \{\s*pageMadeAt:/.test(cb));
  }

  console.log('\n4. signed on the rep\'s phone, or on paper');
  {
    const moves = []; const row = () => W.docs[`leads/${LEAD}/documents/doc1`];
    const signedRow = (type, o) => { world(type, o); Object.assign(row(), { status: 'signed', signedAt: ts(0), signedSigners: [{ role: 'homeowner' }] }); moves.length = 0; };
    const file1 = async () => { try { return await INPERSON.handleInPersonSignature(PW.DB, { uid: REP, token: { companyId: CO } }, { leadId: LEAD, docId: 'doc1' }, { recordJobEvent: async (_d, a) => { moves.push(a.event); return { moved: true }; } }); } catch (e) { return { err: e.message, details: e.details, code: e.code }; } };
    signedRow('contract'); const good = await file1();
    ok('CONTROL: up to date, the card moves', good.ok === true && moves.join() === 'contract_signed' && !row().evidenceRefused, good);
    signedRow('contract'); CHANGES['the scope'](); const held = await file1();
    ok('changed: held. The card does not move, the signed copy and its row stay, and the row says why', /scope of work changed.*signed copy is kept/.test(held.err || '') && held.details.outOfDate === true && !moves.length
      && row().status === 'signed' && row().evidenceRefused.reasons[0].code === 'outOfDate' && !!W.objects[file], held);
    const d = await SWK.load(PW.DB, (x) => x.get(), LEAD, W.docs[`leads/${LEAD}`], REP);
    ok('... and it does not count as the signature, so a new one can be signed', !SWK.signedOn(d).some((s) => s.key === 'document:doc1'), SWK.signedOn(d));
    signedRow('contract'); W.docs['estimates/e1'] = EST({ grandTotal: 30000 }); W.docs['estimates/e1'].addr = W.docs[`leads/${LEAD}`].address = '12 Oak St, Florence, OH 41042'; row().madeFrom = PA.paperStamp(W.docs['estimates/e1'], W.docs[`leads/${LEAD}`], 'e1');
    const big = await file1(); ok('over $25,000 with an unclear address: held too', /kept, but it doesn’t count/.test(big.err || '') && !moves.length, big);
    signedRow('payment_agreement'); CHANGES['the warranty'](); ok('a payment agreement the same', /terms on the estimate changed/.test((await file1()).err || ''));
    signedRow('completion_certificate', { stamp: false }); ok('CONTROL: a completion certificate is not asked about', (await file1()).ok === true);
    signedRow('contract', { stamp: false }); const plain = await file1();
    signedRow('contract', { stamp: false }); W.docs['estimates/e1'].updatedAt = ts(-DAY); const resaved = await file1();
    ok('a paper from before this: filed when its estimate has not been saved since, held when it has', plain.ok === true && /saved again after this was made/.test(resaved.err || ''), [plain, resaved]);
    signedRow('contract'); W.docs['job_events/' + require(PW.fnPath('job-spine-logic.js')).markerId(LEAD, 'contract_signed', 'doc_doc1')] = { leadId: LEAD }; CHANGES['the scope']();
    ok('asked again about a signature it already recorded: what changed since is not held against it', (await file1()).ok === true && !row().evidenceRefused);

    const paper = async () => {
      W.docs[`leads/${LEAD}/documents/scan1`] = { type: 'signed_upload', source: 'signed_upload', userId: REP, status: PAPER.WET_STATUS, wetSignedDocType: 'contract', wetSignedOn: new Date(Date.now() - DAY).toISOString().slice(0, 10), originalDocId: 'doc1', storagePath: `docs/${REP}/${LEAD}/scan.pdf` };
      try { return await PAPER.attestWetSigned(PW.DB, { uid: REP, token: { companyId: CO, role: 'company_admin' } }, { leadId: LEAD, docId: 'scan1', confirm: true }, { flagOn: async () => true, statFile: async () => ({ size: 10 }), readBytes: async () => Buffer.from(HTML) }); } catch (e) { return { err: e.message }; }
    };
    world('contract'); CHANGES['the scope'](); const p = await paper(), scan = W.docs[`leads/${LEAD}/documents/scan1`];
    ok('a signed paper copy brought back: not filed, and the upload is kept as it was', /scope of work changed.*signed copy you uploaded is kept/.test(p.err || '') && scan.status === PAPER.WET_STATUS && !scan.wetSignedAttestation, p);
  }

  console.log('\n5. read, not signed');
  {
    const out = PA.markOutOfDate(HTML);
    ok('marked at the top and on every printed page, nothing to sign, and the words still there', (out.match(/OUT OF DATE — DO NOT SIGN/g) || []).length === 2 && /position:fixed/.test(out) && /\[data-nbd-sig\][^{]*\{display:none!important\}/.test(out) && !/signature-widget/.test(out) && /Paper for the roof/.test(out) && out.indexOf('<body class="doc"><style') > 0);
    const view = () => post(PORTAL.getPortalDocumentHtml, { token: PTOK, docId: 'doc1' });
    world('contract'); const a = await view();
    world('contract'); CHANGES['the scope'](); const b = await view();
    world('contract'); CHANGES['the scope'](); Object.assign(W.docs[`leads/${LEAD}/documents/doc1`], { status: 'signed', signedAt: ts(0) }); const c = await view();
    ok('the customer\'s page: as it is, marked once out of date, and never marked once signed', a.statusCode === 200 && !/OUT OF DATE/.test(a.body.html) && /OUT OF DATE — DO NOT SIGN/.test(b.body.html) && !/OUT OF DATE/.test(c.body.html), [a.body, b.statusCode, c.statusCode]);
    const src = read('docs/pro/js/customer-doc-open.js');
    ok('on the rep\'s side the marked copy is the one that prints, downloads and emails', src.indexOf('markOutOfDate(viewHtml)') > 0 && src.indexOf('markOutOfDate(viewHtml)') < src.indexOf('html: viewHtml,'));
    ok('a paper made now is stamped from the estimate and the customer it prints', /mergedData\.madeFrom = window\.NBDDocSendChecks\.paperStamp\(state\.estimate \|\| null, Object\.assign\(\{\}, window\._leadDoc, leadUpdates\)\);/.test(read('docs/pro/js/doc-preflight.js'))
      && /\{ madeFrom: data\.madeFrom \}/.test(read('docs/pro/js/document-generator.js')));
    ok('the signing page says so when it opens, not only when it is signed', /r\.status === 410 \|\| \(r\.status === 409 && r\.data\.reason\)\) closedMsg\(r\.data\)/.test(read('docs/pro/js/sign-page.js')));
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
