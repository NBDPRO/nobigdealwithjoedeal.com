/**
 * tests/customer-action-push-2026-12-22.test.js
 *
 * When a customer DID something (a message, a callback request, a photo, a
 * warranty report, a rating, a referral, an acceptance, a signature, a decline,
 * an online payment) the rep got a bell row at most; only page OPENS reached
 * the phone. Each now pushes once through functions/customer-action-push.js.
 *
 * Drives the REAL handlers over the stubbed firebase world of
 * tests/lib/doc-link-world.js: the push goes to the right person in the right
 * company, says what happened and nothing private, opens the customer, honours
 * the off switch, does not repeat in a burst, and can never fail the
 * customer's own action. Also: the estimate page, the e-sign page and an HTML
 * report now record an open like the other pages, and a tap on the push opens
 * the customer (the real service worker in a vm).
 *
 * Made-up data. Run: node tests/customer-action-push-2026-12-22.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const H = require('./lib/doc-link-world');

const { W, DB, fnPath, mkReq, mkRes, flush, Timestamp, pushStub } = H;

let passed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { fails.push(name); console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}

// ── world: this suite's additions to the shared stubs ────────────────────
const worldLoad = Module._load;
const EXTRA = {
  './job-spine': { spineAfterEsign: async () => ({}), spineAfterDealAccept: async () => ({}), spineAfterRemoteSign: async () => ({}), recordJobEvent: async () => ({}) },
  './photo-reencode': { reencodePhoto: async (b) => b },
  './deal-install-date': { fillLeadInstallDate: async () => null },
  './deal-accepted-tier': { tierOffered: () => true, applyAcceptedTier: async () => {} },
};
Module._load = function (request) {
  if (Object.prototype.hasOwnProperty.call(EXTRA, request)) return EXTRA[request];
  return worldLoad.apply(this, arguments);
};
const bucket = Module._load('firebase-admin/storage').getStorage().bucket();
const plainFile = bucket.file;
bucket.file = (p) => Object.assign(plainFile(p), {
  save: async (b) => { W.objects[p] = { meta: {}, body: b }; },
  getSignedUrl: async () => ['https://storage.example.invalid/signed'],
});

let pushFails = false; let pushHangs = false;
pushStub.sendCustomNotification = async (uid, title, body, data) => {
  if (pushHangs) return new Promise(() => {});
  if (pushFails) throw new Error('messaging down');
  W.pushes.push({ uid, title, body, data }); return { sent: 1 };
};
pushStub.isNotificationEnabled = async (uid, cat) => (((W.docs['users/' + uid] || {}).notificationPrefs || {})[cat]) !== false;

const PORTAL = require(fnPath('portal.js'));
const REFERRALS = require(fnPath('referrals.js'));
const DEAL = require(fnPath('deal-acceptance.js'));
const ESIGN = require(fnPath('esign-envelope.js'));
const IO = require(fnPath('esign-io.js'));
const REMOTE = require(fnPath('remote-signing.js'));
const REPORT = require(fnPath('report-sharing.js'));
const PAPER = require(fnPath('money-paper.js'))._internal;
const SEND = (fs.existsSync(fnPath('customer-action-push.js')) && require(fnPath('customer-action-push.js'))) || {
  pushCustomerAction: async () => ({}), pushOnlinePayment: async () => ({}), actionMessage: () => null, safeName: () => '' };

// ── fixtures ─────────────────────────────────────────────────────────────
const DAY = 86400000;
const OWNER = 'own1'; const REP = 'rep2'; const CO = 'co1'; const LEAD = 'lead-1';
const TOK = 'CUSTOMERTOKEN00000000ABC';
const later = () => Timestamp.fromMillis(Date.now() + 30 * DAY);
function world(extra, leadPatch) {
  pushFails = false; pushHangs = false;
  H.resetWorld(Object.assign({
    ['leads/' + LEAD]: Object.assign({ userId: OWNER, companyId: CO, customerId: 'ZZT-0001', firstName: 'Tess', lastName: 'Harlow', phone: '5555550142', email: 'tess@example.test', address: '12 Sample St', stage: 'estimate_sent_cash' }, leadPatch || {}),
    ['portal_tokens/' + TOK]: { leadId: LEAD, ownerUid: OWNER, companyId: CO, mintedBy: OWNER, expiresAt: later(), uses: 0, maxUses: 100 },
    ['users/' + OWNER]: { companyId: CO },
    ['users/' + REP]: { companyId: CO },
    'users/stranger': { companyId: 'co-other' },
  }, extra || {}));
}
const post = async (h, body, extra) => { const res = mkRes(); await h(mkReq(Object.assign({ method: 'POST', body }, extra || {})), res); await flush(); return res; };
const bells = (type) => Object.keys(W.docs).filter((k) => k.startsWith('notifications/')).map((k) => W.docs[k]).filter((n) => !type || n.type === type);
const seen = () => JSON.stringify({ pushes: W.pushes, bells: bells().map((b) => b.type) });
/** One push, to uid, that opens the customer and carries nothing private. */
function onePush(name, uid, re, leadId) {
  const p = W.pushes[0] || {}; const d = p.data || {};
  ok(name + ': one push, to the right person', W.pushes.length === 1 && p.uid === uid, seen());
  ok(name + ': it says who and what', re.test(p.title + ' | ' + p.body), p.title + ' | ' + p.body);
  ok(name + ': the tap opens the customer', d.type === 'customerAction' && d.leadId === (leadId || LEAD) && d.clickUrl === '/pro/customer.html?id=' + (leadId || LEAD), JSON.stringify(d));
  const all = JSON.stringify(p);   // made-up numbers are 555-555-xxxx; a bare 555 also hits the clock in notificationId
  ok(name + ': no contact details, token or web link', !/555-?555|\(555\)|@example|Sample St|https?:|TOKEN|secret words/i.test(all), all);
}

const MSG = { token: TOK, text: 'secret words, call me at 555-555-0142' };
const PNG = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='.repeat(4).replace(/=/g, 'A');

(async () => {
  console.log('\n1. The customer portal');
  world();
  let r = await post(PORTAL.sendPortalMessage, MSG);
  ok('message: the customer gets their 200', r.statusCode === 200 && r.body.ok, JSON.stringify(r.body));
  onePush('message', OWNER, /message.*Tess Harlow/i);
  ok('message: the bell row is still written, once', bells('portal_message').length === 1);

  world();
  r = await post(PORTAL.requestCallback, { token: TOK, slot: 'tomorrow-morning', note: 'secret words' });
  ok('callback: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('callback', OWNER, /Callback.*Tess Harlow.*tomorrow morning/i);

  world();
  r = await post(PORTAL.uploadHomeownerPhoto, { token: TOK, dataUrl: PNG, caption: 'secret words' });
  ok('photo: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('photo', OWNER, /photo.*Tess Harlow/i);

  world();
  r = await post(PORTAL.reportWarrantyClaim, { token: TOK, issueDescription: 'secret words' });
  ok('warranty: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('warranty', OWNER, /Warranty.*Tess Harlow/i);

  const paidJob = { 'invoices/i1': { leadId: LEAD, companyId: CO, userId: OWNER, createdBy: OWNER, status: 'paid', total: 100, amountPaid: 100, balanceDue: 0, paidAt: Timestamp.fromMillis(Date.now()) } };
  world(paidJob, { stage: 'closed' });
  r = await post(PORTAL.submitCustomerRating, { token: TOK, stars: 2, comment: 'secret words' });
  ok('rating: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('low rating', OWNER, /2-star.*Tess Harlow/i);

  world();
  r = await post(REFERRALS.submitReferral, { ref: 'ZZT-0001', firstName: 'Omar', lastName: 'Quill', phone: '5555550177' });
  ok('referral: 200', r.statusCode === 200 && r.body.ok, JSON.stringify(r.body));
  onePush('referral', OWNER, /referral.*Omar Quill/i, r.body && r.body.leadId);

  console.log('\n2. Who gets it');
  world({}, { assignedTo: REP });
  await post(PORTAL.sendPortalMessage, MSG);
  ok('an assigned rep of the same company gets it instead of the owner', W.pushes.length === 1 && W.pushes[0].uid === REP, seen());
  world({}, { assignedTo: 'stranger' });
  await post(PORTAL.sendPortalMessage, MSG);
  ok('an assigned user of ANOTHER company never does: the owner gets it', W.pushes.length === 1 && W.pushes[0].uid === OWNER, seen());
  world();
  let out = await SEND.pushCustomerAction(DB, { kind: 'message', leadId: LEAD, ownerUid: 'stranger' });
  ok('a caller\'s owner from another company: nobody is pushed', W.pushes.length === 0 && out.reason === 'other_tenant', JSON.stringify(out));
  world({}, { deleted: true });
  out = await SEND.pushCustomerAction(DB, { kind: 'message', leadId: LEAD, ownerUid: OWNER });
  ok('a deleted customer: nobody is pushed', W.pushes.length === 0 && out.reason === 'no_lead', JSON.stringify(out));
  world({ ['users/' + OWNER]: { companyId: CO, notificationPrefs: { customerActivity: false } } });
  await post(PORTAL.sendPortalMessage, MSG);
  ok('switched off in notificationPrefs: no push, the bell row stays', W.pushes.length === 0 && bells('portal_message').length === 1, seen());
  ok('a phone number or email saved as the name is not shown', SEND.safeName('(555) 555-0142') === 'A customer' && SEND.safeName('tess@example.test') === 'A customer' && SEND.safeName('Tess Harlow') === 'Tess Harlow');

  console.log('\n3. A burst is one push; a failed push never fails the customer');
  world();
  for (let i = 0; i < 6; i++) r = await post(PORTAL.sendPortalMessage, MSG);
  ok('six messages in a row: six bell rows, one push', r.statusCode === 200 && bells('portal_message').length === 6 && W.pushes.length === 1, seen());
  await SEND.pushCustomerAction(DB, { kind: 'message', leadId: LEAD, ownerUid: OWNER }, { now: () => Date.now() + 11 * 60000 });
  ok('a message 11 minutes later pushes again', W.pushes.length === 2);
  await post(PORTAL.requestCallback, { token: TOK, slot: 'today' });
  ok('a different action right after is not held back', W.pushes.length === 3 && /Callback/.test(W.pushes[2].title), seen());
  world(); pushFails = true;
  r = await post(PORTAL.sendPortalMessage, MSG);
  ok('push service down: the message is still saved and answered 200', r.statusCode === 200 && r.body.ok === true && bells('portal_message').length === 1, JSON.stringify(r.body));
  world(); pushHangs = true;
  const t0 = Date.now();
  r = await post(PORTAL.sendPortalMessage, MSG);
  ok('push service hanging: answered within a few seconds', r.statusCode === 200 && Date.now() - t0 < 6000 && Date.now() - t0 >= 1000, String(Date.now() - t0));

  console.log('\n4. The shared deal page');
  world({
    'deal_rooms/deal1': { userId: OWNER, leadId: LEAD, status: 'sent' },
    'deal_accept_tokens/DEALTOKEN0000000000AB': { dealId: 'deal1', ownerUid: OWNER, companyId: CO, leadId: LEAD, status: 'pending', customerName: 'Tess Harlow', tierPrices: { better: 1000 }, expiresAt: later() },
  });
  r = await post(DEAL.submitDealAcceptance, { token: 'DEALTOKEN0000000000AB', tier: 'better', signature: PNG, financing: -1, consent: true });
  ok('accept: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('accepted', OWNER, /accepted.*Tess Harlow/i);

  console.log('\n5. Signing');
  const env = { ownerUid: OWNER, companyId: CO, leadId: LEAD, title: 'Agreement for 12 Sample St', status: 'sent', signers: [{ id: 's1', name: 'Tess Harlow', status: 'pending' }], sourcePath: 'esign/' + OWNER + '/' + LEAD + '/env1/source.pdf', fields: [] };
  const esignWorld = () => world({ 'esign_envelopes/env1': JSON.parse(JSON.stringify(env)), 'esign_tokens/ESIGNTOKEN0000000000AB': { envelopeId: 'env1', signerId: 's1', status: 'pending', expiresAt: later() } });
  esignWorld();
  r = await post(ESIGN.declineEsignEnvelope, { token: 'ESIGNTOKEN0000000000AB', reason: 'secret words' });
  ok('decline: 200', r.statusCode === 200, JSON.stringify(r.body));
  onePush('declined', OWNER, /declined.*Tess Harlow/i);
  world();
  await IO.notifyRep(DB, env, { type: 'esign_completed', title: 'Document signed', message: 'x' });
  onePush('e-sign signed', OWNER, /signed.*Tess Harlow/i);
  world();
  await IO.notifyRep(DB, env, { type: 'esign_expired', title: 'Signing link expired', message: 'x' });
  ok('an expired link (nothing the customer did) stays a bell only', bells('esign_expired').length === 1 && W.pushes.length === 0, seen());
  esignWorld();
  W.objects[env.sourcePath] = { meta: {}, body: '%PDF-1.7 made up' };
  for (let i = 0; i < 2; i++) r = await post(ESIGN.getEsignEnvelope, { token: 'ESIGNTOKEN0000000000AB' });
  ok('opening the e-sign page twice: one "opened to sign" alert, and the customer is stamped', r.statusCode === 200 && bells('estimate_viewed').length === 1 && W.pushes.length === 1 && W.docs['leads/' + LEAD].lastViewedVia === 'remote_sign', r.statusCode + seen());

  const html = (sig) => '<!DOCTYPE html><html><body><h1>Agreement</h1><div class="nbd-sig-block" data-nbd-sig="homeowner"' + (sig ? ' data-nbd-sig-finalized="1" data-nbd-sig-signed-at="2026-12-22T15:00:00.000Z"' : '') + ' data-label="Homeowner" data-required="true"><div class="nbd-sig-label">Homeowner</div>'
    + (sig ? '<img src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" alt="Homeowner" class="nbd-sig-img" style="max-width:100%;height:auto;display:block;background:#fff;"><div class="nbd-sig-date">Signed December 22, 2026</div>'
      : '<canvas class="nbd-sig-canvas"></canvas><div class="nbd-sig-controls"><button type="button" data-nbd-sig-action="clear">Clear</button><span class="nbd-sig-state"></span></div>') + '</div></body></html>';
  const docPath = 'documents/' + OWNER + '/' + LEAD + '/d1.html';
  const signWorld = () => { world({
    ['leads/' + LEAD + '/documents/d1']: { name: 'Agreement', status: 'sent', htmlPath: docPath, userId: OWNER },
    'doc_sign_tokens/SIGNTOKEN00000000000A': { status: 'pending', leadId: LEAD, docId: 'd1', ownerUid: OWNER, htmlPath: docPath, signerName: 'Tess Harlow' },
  }); W.objects[docPath] = { meta: {}, body: html(false) }; };
  signWorld();
  r = await post(REMOTE.submitSignature, { token: 'SIGNTOKEN00000000000A', signedHtml: html(true) });
  ok('remote signing: 200', r.statusCode === 200 && r.body.ok, r.statusCode + JSON.stringify(r.body));
  onePush('remote signed', OWNER, /Document signed.*Tess Harlow/i);
  signWorld();
  const goodFile = bucket.file;
  bucket.file = (p) => Object.assign(goodFile(p), { save: async () => { throw new Error('storage down'); } });
  r = await post(REMOTE.submitSignature, { token: 'SIGNTOKEN00000000000A', signedHtml: html(true) });
  bucket.file = goodFile;
  ok('the signed copy could not be stored: the push says it needs attention', r.statusCode === 200 && r.body.saved === false && W.pushes.length === 1 && /needs attention/i.test(W.pushes[0].title), JSON.stringify(r.body) + seen());

  console.log('\n6. An online payment');
  const inv = (payments, o) => Object.assign({ leadId: LEAD, companyId: CO, createdBy: OWNER, userId: OWNER, total: 1500, amountPaid: 500, balanceDue: 1000, status: 'partial', payments }, o || {});
  const online = { amount: 500, at: new Date(), method: 'stripe', paymentIntentId: 'pi_made_up_1' };
  const deps = { db: DB, now: () => Date.now(), FieldValue: H.FieldValue };
  const pay = (before, after) => PAPER.handle('inv1', after, deps, before).catch((e) => ({ err: e.message }));
  world();
  await pay(inv([], { amountPaid: 0, status: 'sent' }), inv([online])); await flush();
  onePush('paid', OWNER, /Payment received.*Tess Harlow paid \$500\.00 online\.$/);
  ok('paid: a payment had no bell row before; it has one now', bells('payment_received').length === 1 && bells()[0].userId === OWNER, seen());
  await pay(inv([], { amountPaid: 0, status: 'sent' }), inv([online])); await flush();
  ok('the same payment delivered again says nothing new', W.pushes.length === 1 && bells('payment_received').length === 1, seen());
  world();
  await pay(inv([], { amountPaid: 0, status: 'sent' }), inv([{ amount: 500, at: new Date(), method: 'check', paymentId: 'typed-1' }])); await flush();
  ok('a check the rep typed in: no alert', W.pushes.length === 0 && bells('payment_received').length === 0, seen());
  world();
  await pay(null, inv([Object.assign({}, online, { at: new Date(Date.now() - 60 * DAY) })])); await flush();
  ok('an old payment booked by a backlog sync: no alert', W.pushes.length === 0, seen());
  world({}, { companyId: 'co-other', userId: 'stranger' });
  await pay(inv([], { amountPaid: 0, status: 'sent' }), inv([online])); await flush();
  ok('an invoice pointing at another company\'s customer: no alert', W.pushes.length === 0, seen());

  console.log('\n7. Opens that were not recorded');
  world({ 'estimates/est-1': { leadId: LEAD, userId: OWNER, companyId: CO, sharedWithHomeowner: true, sentAt: Timestamp.fromMillis(Date.now()), grandTotal: 1000, total: 1000 } });
  r = await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'est-1' });
  ok('the estimate page: one alert, the customer is stamped', r.statusCode === 200 && bells('estimate_viewed').length === 1 && W.pushes.length === 1 && !!W.docs['leads/' + LEAD].lastViewedAt, r.statusCode + seen());
  W.docs['portal_tokens/' + TOK].purpose = 'preview'; delete W.docs['leads/' + LEAD].lastViewAlertAt; W.pushes = [];
  await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'est-1' });
  ok('the rep\'s own preview of it is not an open', W.pushes.length === 0 && bells('estimate_viewed').length === 1, seen());
  world({
    'reports/report-1': { html: '<p>made up</p>' },
    'report_share_tokens/REPORTTOKEN000000000A': { kind: 'report', reportId: 'report-1', ownerUid: OWNER, companyId: CO, leadId: LEAD, customerName: 'Tess Harlow', status: 'active', expiresAt: later() },
  });
  r = mkRes(); await REPORT.getSharedReport(mkReq({ path: '/report/REPORTTOKEN000000000A' }), r); await flush();
  ok('an HTML report: one alert that says report', r.statusCode === 200 && W.pushes.length === 1 && /opened the report/.test(W.pushes[0].body), r.statusCode + seen());

  console.log('\n8. The tap (the real service worker)');
  const sb = { importScripts() {}, firebase: { initializeApp() {}, messaging: () => ({ onBackgroundMessage() {} }) }, console: { log() {} }, clients: {}, self: { addEventListener() {}, registration: {} } };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(H.ROOT, 'docs/pro/firebase-messaging-sw.js'), 'utf8'), sb);
  ok('opens the customer', sb.getClickUrl({ type: 'customerAction', leadId: LEAD }) === '/pro/customer.html?id=' + LEAD, sb.getClickUrl({ type: 'customerAction', leadId: LEAD }));

  console.log('\n9. A link a customer merge moved: the kept customer\'s rep, even when the first rep has left the company');
  const GONE = 'gone1';
  const moved = { ownerUid: GONE, mergedFromLeadId: 'dup-1', companyId: CO };
  const movedWorld = (extra) => world(Object.assign({
    ['portal_tokens/' + TOK]: Object.assign({ leadId: LEAD, mintedBy: GONE, expiresAt: later(), uses: 0, maxUses: 100 }, moved),
    'customer_merges/m1': { keepId: LEAD, dupId: 'dup-1', companyId: CO, dupOwnerUid: GONE, status: 'done' },
  }, extra || {}));
  const keptOnly = (name) => ok(name, r.statusCode === 200 && W.pushes.length === 1 && W.pushes[0].uid === OWNER && bells().length > 0 && bells().every((b) => b.userId === OWNER), r.statusCode + seen());
  for (const [name, h, body, extra, stage] of [
    ['message', PORTAL.sendPortalMessage, MSG],
    ['callback', PORTAL.requestCallback, { token: TOK, slot: 'today' }],
    ['photo', PORTAL.uploadHomeownerPhoto, { token: TOK, dataUrl: PNG }],
    ['warranty', PORTAL.reportWarrantyClaim, { token: TOK, issueDescription: 'made up' }],
    ['rating', PORTAL.submitCustomerRating, { token: TOK, stars: 5 }, paidJob, 'closed'],
  ]) {
    movedWorld(extra); if (stage) W.docs['leads/' + LEAD].stage = stage;
    r = await post(h, body);
    keptOnly('moved portal link, ' + name + ': the kept rep is pushed');
  }
  const movedEnv = Object.assign({}, env, moved, { sourcePath: env.sourcePath.replace(OWNER, GONE) });
  movedWorld({ 'esign_envelopes/env1': movedEnv, 'esign_tokens/ESIGNTOKEN0000000000AB': { envelopeId: 'env1', signerId: 's1', status: 'pending', expiresAt: later() } });
  W.objects[movedEnv.sourcePath] = { meta: {}, body: '%PDF-1.7 made up' };
  r = await post(ESIGN.getEsignEnvelope, { token: 'ESIGNTOKEN0000000000AB' });
  keptOnly('moved e-sign link, opened: the kept rep is told');
  W.pushes = [];
  r = await post(ESIGN.declineEsignEnvelope, { token: 'ESIGNTOKEN0000000000AB', reason: 'made up' });
  keptOnly('moved e-sign link, declined: the kept rep is pushed');
  signWorld(); Object.assign(W.docs['doc_sign_tokens/SIGNTOKEN00000000000A'], moved);
  r = await post(REMOTE.submitSignature, { token: 'SIGNTOKEN00000000000A', signedHtml: html(true) });
  keptOnly('moved contract link, signed: the kept rep is pushed');
  movedWorld({ 'estimates/est-1': { leadId: LEAD, userId: GONE, companyId: CO, sharedWithHomeowner: true, sentAt: Timestamp.fromMillis(Date.now()), grandTotal: 1000, total: 1000 } });
  r = await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'est-1' });
  keptOnly('moved portal link, estimate opened: the kept rep is told');
  movedWorld({ 'reports/report-1': { html: '<p>made up</p>' },
    'report_share_tokens/REPORTTOKEN000000000A': Object.assign({ kind: 'report', reportId: 'report-1', leadId: LEAD, customerName: 'Tess Harlow', status: 'active', expiresAt: later() }, moved) });
  r = mkRes(); await REPORT.getSharedReport(mkReq({ path: '/report/REPORTTOKEN000000000A' }), r); await flush();
  keptOnly('moved report link, opened: the kept rep is told');
  // The stamp alone proves nothing: with no company on the link and no merge on record, nobody is pushed.
  movedWorld(); delete W.docs['portal_tokens/' + TOK].companyId; delete W.docs['customer_merges/m1'];
  await post(PORTAL.sendPortalMessage, MSG);
  ok('a merge stamp nothing vouches for: the kept rep is not pushed', !W.pushes.some((p) => p.uid === OWNER), seen());

  console.log('\n' + passed + ' passed, ' + fails.length + ' failed');
  if (fails.length) { fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
  process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
