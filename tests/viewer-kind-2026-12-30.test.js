/**
 * tests/viewer-kind-2026-12-30.test.js — our own look is never the customer's.
 *
 * Joe, 2026-12-30: previewing a customer's portal popped "the customer is
 * viewing your portal" on his own dashboard. The Preview buttons already used a
 * preview link (2026-12-10); what still counted was the REAL link, the deal
 * page, a report, a secure document or a signing link opened in the browser he
 * runs the CRM on, and every one of them said "portal" on the card.
 *
 * Real handlers over tests/helpers/portal-world.js. For each page: our look
 * leaves nothing behind, and the CONTROL (the same link, no marker) still does.
 *
 * Run: node tests/viewer-kind-2026-12-30.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from
const fs = require('fs');
const path = require('path');
const vm = require('vm');
process.env.SECURE_DOC_LINK_ENABLED = 'true';
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, get, under, counter } = PW;
const VK = require(PW.fnPath('viewer-kind.js'));
const PORTAL = require(PW.fnPath('portal.js'));
const AUDIT = require(PW.fnPath('customer-audit.js'));
const DEAL = require(PW.fnPath('deal-acceptance.js'));
const REPORT = require(PW.fnPath('report-sharing.js'));
const PING = require(PW.fnPath('doc-link-ping.js'));
const SIGN = require(PW.fnPath('remote-signing.js'));
const ESIGN = require(PW.fnPath('esign-envelope.js'));
const STRIKE = require(path.join(PW.ROOT, 'docs/pro/js/buying-intent-strike.js'));
const t = counter(); const ok = t.ok;
const read = (rel) => fs.readFileSync(path.join(PW.ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const DAY = 86400000, REP = 'rep1', CO = 'co1', LEAD = 'lead-1';
const MARK = 'staff.' + CO + '.' + REP;
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const TOK = 'REALTOKEN0000000000000AB';
const owner = { leadId: LEAD, ownerUid: REP, companyId: CO };
function world(more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'estimate_sent_cash', lastSharedAt: ts(-DAY), sharedDocId: 'd1' },
    [`users/${REP}`]: { displayName: 'Rep' },
    'estimates/est-1': { leadId: LEAD, userId: REP, companyId: CO, sentAt: ts(-DAY), createdAt: ts(-DAY), grandTotal: 1000, total: 1000 },
    [`portal_tokens/${TOK}`]: Object.assign({ expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 }, owner),
  }, more || {}));
}
const lead = () => W.docs[`leads/${LEAD}`];
const quiet = () => !lead().lastPortalOpenAt && !lead().lastViewedAt && !lead().lastViewAlertAt && under('notifications/').length === 0 && W.pushes.length === 0;
const cookie = (v) => ({ headers: { cookie: '__session=' + v } });

(async () => {
  console.log('\n1. the rule itself');
  const req = (c, viewer) => PW.mkReq({ body: viewer ? { viewer } : {}, headers: c ? { cookie: c } : {} });
  ok('a preview link is ours whoever holds it', VK.isStaffView(req(), { purpose: 'preview' }));
  ok('no marker: the customer', !VK.isStaffView(req(), owner));
  ok('the cookie, same company: ours', VK.isStaffView(req('__session=' + MARK), owner));
  ok('the body, same company: ours', VK.isStaffView(req('', MARK), owner));
  ok('signed in to ANOTHER company: their look at our link is a view like any other', !VK.isStaffView(req('__session=staff.other.rep9'), owner));
  ok('a teammate of the same company is ours too', VK.isStaffView(req('__session=staff.' + CO + '.rep7'), owner));
  ok('a link that carries only its owner\'s id (older links) still matches the owner', VK.isStaffView(req('__session=staff.' + CO + '.' + REP), { ownerUid: REP }));
  ok('beside a report password proof, in one cookie or two, the marker is still found', VK.isStaffView(req('__session=ABCDEFGHIJ:1:sig~' + MARK), owner) && VK.isStaffView(req('__session=ABCDEFGHIJ:1:sig; __session=' + MARK), owner));
  ok('junk never throws and never matches', ['staff.', 'staff', 'staff..', MARK + '.x.y', '%00', 'STAFF.co1.rep1', 'x'.repeat(9000), { a: 1 }, 5].every((v) => VK.parseMark(v).length === 0 && !VK.isStaffView(req('__session=' + v, v), owner)));
  ok('no owner on the record: the customer', !VK.isStaffView(req('__session=' + MARK), {}, null, undefined));
  const DL = require(PW.fnPath('doc-link-logic.js'));
  const proof = DL.unlockCookie('', TOK, 'key', Date.now()).split(';')[0].split('=').slice(1).join('=');
  ok('the marker does not break a report password already entered', DL.isUnlocked('__session=' + proof + '; __session=' + MARK, TOK, 'key', Date.now()) && DL.isUnlocked('__session=' + MARK + '; __session=' + proof, TOK, 'key', Date.now()));

  console.log('\n2. the portal and the estimate page (the REAL link)');
  world();
  let r = await post(PORTAL.getHomeownerPortalView, { token: TOK, poll: false, viewer: MARK });
  ok('portal: served, nothing recorded, no alert', r.statusCode === 200 && quiet(), [r.statusCode, r.body, lead()]);
  r = await post(PORTAL.getEstimateForView, { token: TOK, estimateId: 'est-1', viewer: MARK });
  ok('estimate: served, no viewedAt, no count, no activity row, no alert', r.statusCode === 200 && !W.docs['estimates/est-1'].viewedAt && !W.docs['estimates/est-1'].viewCount && !under(`leads/${LEAD}/activity`).length && quiet(), r.body);
  r = await post(AUDIT.recordCustomerEvent, { token: TOK, type: 'estimate_view', resourceId: 'est-1', viewer: MARK });
  ok('events: taken quietly, nothing written', r.statusCode === 204 && !under('customerAuditEvents/').length && !under('portal_metrics/').length);
  ok('so neither the pop-up card nor the bell has anything to show', STRIKE.detectFreshViews([Object.assign({ id: 'est-1' }, W.docs['estimates/est-1'])], [Object.assign({ id: LEAD }, lead())], Date.now() + 1000).length === 0);
  world();
  await post(PORTAL.getHomeownerPortalView, { token: TOK, poll: false });
  ok('CONTROL: the customer opening the same link is recorded and alerts', !!lead().lastPortalOpenAt && under('notifications/').length === 1 && W.pushes.length === 1);

  console.log('\n3. the deal page');
  const D = 'DEALTOKEN1234567890ABCD';
  const dealWorld = () => {
    world({ [`deal_accept_tokens/${D}`]: Object.assign({ dealId: 'deal-1', status: 'pending', htmlPath: 'deal_rooms/rep1/deal-1.html', expiresAt: ts(DAY) }, owner),
      'deal_rooms/deal-1': { userId: REP, companyId: CO, leadId: LEAD, status: 'sent', customerName: 'Zed Test' } });
    W.objects['deal_rooms/rep1/deal-1.html'] = { meta: { contentType: 'text/html' }, body: '<html><head></head><body>deal</body></html>' };
  };
  dealWorld();
  r = await get(DEAL.getDealRoom, '/deal/' + D, cookie(MARK));
  ok('our look: the page is served, the deal stays "sent", no count, no alert', r.statusCode === 200 && W.docs['deal_rooms/deal-1'].status === 'sent' && !W.docs['deal_rooms/deal-1'].viewCount && !W.docs[`deal_accept_tokens/${D}`].viewedAt && quiet(), W.docs['deal_rooms/deal-1']);
  ok('...the page digest the acceptance evidence needs is still kept', !!W.docs[`deal_accept_tokens/${D}`].servedPageSha256);
  r = await post(DEAL.dealRoomReadPing, { token: D, seconds: 40 }, cookie(MARK));
  ok('...and our reading time is not theirs', r.statusCode === 204 && !W.docs['deal_rooms/deal-1'].readSeconds);
  dealWorld();
  await get(DEAL.getDealRoom, '/deal/' + D);
  await post(DEAL.dealRoomReadPing, { token: D, seconds: 40 });
  ok('CONTROL: the customer\'s open is a view, an alert and reading time', W.docs['deal_rooms/deal-1'].status === 'viewed' && W.docs['deal_rooms/deal-1'].viewCount === 1 && W.docs['deal_rooms/deal-1'].readSeconds > 0 && W.pushes.length === 1);

  console.log('\n4. a report link and a secure document link');
  const R = 'REPORTTOKEN1234567890AB';
  const repWorld = () => { world({ [`report_share_tokens/${R}`]: Object.assign({ status: 'active', reportId: 'rep-1', expiresAt: ts(DAY) }, owner), 'reports/rep-1': { html: '<p>report</p>' } }); };
  repWorld();
  r = await get(REPORT.getSharedReport, '/report/' + R, cookie(MARK));
  ok('report, our look: served, no view, no count, no alert', r.statusCode === 200 && !W.docs[`report_share_tokens/${R}`].viewedAt && !W.docs[`report_share_tokens/${R}`].viewCount && quiet(), [r.statusCode, String(r.body).slice(0, 200)]);
  repWorld();
  await get(REPORT.getSharedReport, '/report/' + R);
  ok('CONTROL: the customer\'s open counts', W.docs[`report_share_tokens/${R}`].viewCount === 1 && W.pushes.length === 1);
  const secWorld = (row) => {
    world({ [`report_share_tokens/${R}`]: Object.assign({ status: 'active', purpose: 'secure_doc', kind: 'lead_document', documentId: 'd1', docLabel: 'Quote', expiresAt: ts(DAY) }, owner),
      [`leads/${LEAD}/docViews/abcdefabcdefabcd`]: Object.assign({ tokenRef: R.slice(0, 10), companyId: CO, ownerUid: REP, fetchedAt: ts(-20000), openedAt: null, readSeconds: 0 }, row || {}) });
  };
  secWorld({ staffView: true });
  await post(PING.docLinkPing, { t: R, v: 'abcdefabcdefabcd', k: 'open', s: 5 });
  ok('secure document, our look: the row is marked and never becomes an open', !W.docs[`leads/${LEAD}/docViews/abcdefabcdefabcd`].openedAt && !W.docs[`report_share_tokens/${R}`].openCount && !lead().docTrack && quiet());
  secWorld();
  await post(PING.docLinkPing, { t: R, v: 'abcdefabcdefabcd', k: 'open', s: 5 });
  ok('CONTROL: the customer\'s open does', W.docs[`report_share_tokens/${R}`].openCount === 1 && !!lead().docTrack && W.pushes.length === 1, W.docs[`report_share_tokens/${R}`]);

  console.log('\n5. the two signing pages');
  const S = 'SIGNTOKEN1234567890ABCD';
  const signWorld = () => {
    world({ [`doc_sign_tokens/${S}`]: Object.assign({ status: 'pending', docId: 'd1', docTypeName: 'Contract', htmlPath: `documents/${REP}/${LEAD}/d1.html`, consentAsked: false, expiresAt: ts(DAY) }, owner),
      [`leads/${LEAD}/documents/d1`]: { userId: REP, companyId: CO, signLink: { token: S } } });
    W.objects[`documents/${REP}/${LEAD}/d1.html`] = { meta: { contentType: 'text/html' }, body: '<html><body>contract</body></html>' };
  };
  signWorld();
  r = await post(SIGN.getSignDocument, { token: S, viewer: MARK });
  const sd = W.docs[`doc_sign_tokens/${S}`];
  ok('document link, our look: served, kept apart as ours, no "opened" for the customer, no alert', r.statusCode === 200 && !sd.viewedAt && !!sd.openedByCompanyAt && !W.docs[`leads/${LEAD}/documents/d1`].signLink.openedAtMs && quiet(), [r.statusCode, r.body, sd]);
  signWorld();
  await post(SIGN.getSignDocument, { token: S });
  ok('CONTROL: the customer\'s open is stamped and alerts', !!W.docs[`doc_sign_tokens/${S}`].viewedAt && !!W.docs[`leads/${LEAD}/documents/d1`].signLink.openedAtMs && W.pushes.length === 1);
  const E = 'ESIGNTOKEN1234567890ABC';
  const envWorld = () => {
    world({ [`esign_tokens/${E}`]: { status: 'pending', envelopeId: 'ENV1', signerId: 's1', expiresAt: ts(DAY) },
      'esign_envelopes/ENV1': Object.assign({ status: 'sent', title: 'Contract', sourcePath: `esign/${REP}/${LEAD}/ENV1/source.pdf`, signers: [{ id: 's1', name: 'Zed Test', email: 'z@example.com', status: 'sent' }], fields: [] }, owner) });
    W.objects[`esign/${REP}/${LEAD}/ENV1/source.pdf`] = { meta: {}, body: '%PDF-1.4' };
  };
  envWorld();
  r = await post(ESIGN.getEsignEnvelope, { token: E, viewer: MARK });
  let env = W.docs['esign_envelopes/ENV1'];
  ok('contract, our look: the same page, still "sent", never the signer\'s first view, no alert', r.statusCode === 200 && !!r.body.pdf && !!r.body.consentText && env.status === 'sent' && !env.viewedAt && !env.viewedBy && quiet(), [r.statusCode, r.body, env]);
  ok('...and the audit trail says it was us', (env.audit || []).length === 1 && env.audit[0].event === 'opened_by_company' && env.audit[0].signerId === 's1');
  envWorld();
  await post(ESIGN.getEsignEnvelope, { token: E });
  env = W.docs['esign_envelopes/ENV1'];
  ok('CONTROL: the signer\'s own open is their first view, and alerts', env.status === 'viewed' && !!env.viewedAt && !!env.viewedBy.s1 && env.audit[0].event === 'viewed' && W.pushes.length === 1);

  console.log('\n6. the browser side');
  const jar = [];
  const mkWin = (host) => {
    const doc = { documentElement: { classList: { toggle() {} } }, getElementById: () => null, createElement: () => ({ setAttribute() {} }), head: { appendChild() {} }, addEventListener() {} };
    Object.defineProperty(doc, 'cookie', { get: () => jar.map((c) => c.split(';')[0]).join('; '), set: (v) => { jar.push(v); } });
    const win = { document: doc, location: { hostname: host, protocol: 'https:' }, addEventListener() {} }; win.window = win;
    vm.runInNewContext(read('docs/pro/js/role-gate.js'), win);
    return win;
  };
  const win = mkWin('www.nobigdealwithjoedeal.com');
  win._userClaims = {};
  ok('before the account is known nothing is marked', jar.length === 0, jar);
  win._userClaims = { companyId: CO, user_id: REP, role: 'owner' };
  ok('signing in marks the browser for this company, on every name of the site, sent only over https', jar.length === 1 && jar[0].startsWith('__session=' + MARK + ';') && /Path=\//.test(jar[0]) && /Secure/.test(jar[0]) && /SameSite=Lax/.test(jar[0]) && /Domain=nobigdealwithjoedeal\.com/.test(jar[0]), jar);
  win._userClaims = { user_id: 'solo9' };
  ok('a solo owner with no company claim is marked by their own id', jar[1] && jar[1].startsWith('__session=staff.solo9.solo9;'), jar);
  ok('what the browser writes is what the server reads', VK.parseMark(jar[0].split(';')[0].slice('__session='.length)).join() === CO + ',' + REP);
  const login = read('docs/pro/js/pages/login.js');
  ok('the login page (where every sign-out lands) takes it off', /document\.cookie = '__session=; Path=\/; Max-Age=0/.test(login) && login.indexOf("'__session=;") < login.indexOf('const app = initializeApp'));
  const RE_LINE = '/(?:^|;\\s*)__session=(staff\\.[\\w.-]+)/.exec(document.cookie)';
  ['portal', 'estimate-view', 'sign-page', 'esign-sign'].forEach((f) => {
    ok(f + '.js sends the marker with its requests', read('docs/pro/js/' + f + '.js').includes(RE_LINE));
  });
  const m = /(?:^|;\s*)__session=(staff\.[\w.-]+)/.exec('a=1; __session=' + MARK);
  ok('...and the pattern finds it among other cookies', m && m[1] === MARK && !/(?:^|;\s*)__session=(staff\.[\w.-]+)/.exec('__session=ABCDEFGHIJ:1:sig'));

  console.log('\n7. the card says what was opened, not always "portal"');
  const n = (o) => STRIKE.pickFreshViewNotifs([Object.assign({ type: 'estimate_viewed', leadId: LEAD, createdAt: Date.now() - 1000 }, o)], Date.now()).map((x) => x.what)[0];
  // createdAt as a number is not a shape toMs reads: use a Timestamp-like
  const nn = (o) => n(Object.assign({ createdAt: { seconds: Math.floor(Date.now() / 1000) - 5 } }, o));
  ok('proposal, signing, report, secure document, estimate and portal each say so',
    [nn({ source: 'deal_room' }), nn({ source: 'remote_sign' }), nn({ source: 'review_link', title: 'Report opened 👀' }), nn({ source: 'secure_link' }), nn({ source: 'review_link', title: 'Estimate opened 👀' }), nn({ source: 'portal', title: 'Portal opened 👀' })].join('|')
    === 'proposal|document to sign|report|document|estimate|portal');
  t.done();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
