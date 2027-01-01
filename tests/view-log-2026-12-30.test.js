/**
 * tests/view-log-2026-12-30.test.js — the customer view log (J-129).
 *
 * EXECUTED against the Secure Document Link's stubbed world (no network, no
 * push, no customer). What a customer opened, when, for how long; what never
 * counts; and how it reads on the customer's record.
 *
 * Run: node tests/view-log-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const world = require('./lib/doc-link-world');
const { ROOT, fnPath, W, DB, mkReq, mkRes, flush, baseWorld, UPLOAD_PATH, Timestamp, IPHONE } = world;

process.env.NBD_OWNER_UID = 'u1';
const V = require(fnPath('view-log-logic.js'));
const VL = require(fnPath('view-log.js'));
const PING = require(fnPath('doc-link-ping.js'));
const SHARE = require(fnPath('report-sharing.js'));
const PRG = require(fnPath('photo-report-gallery.js'));
const BEACON = require(path.join(ROOT, 'docs/pro/js/view-beacon.js'));
const UI = require(path.join(ROOT, 'docs/pro/js/view-log-ui.js'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const ON = () => { process.env.VIEW_LOG_ENABLED = 'true'; };
const OFF = () => { delete process.env.VIEW_LOG_ENABLED; };
const DAY = 86400000;
const PORTAL = 'PORTALTOKEN1234567890', PREVIEW = 'PREVIEWTOKEN123456789', SIGN = 'SIGNTOKEN12345678901', ESIGN = 'ESIGNTOKEN1234567890';
const REPORT = 'REPORTTOKEN123456789', PDF = 'PDFTOKEN123456789012', PROPOSAL = 'PROPOSALTOKEN1234567';
const ID = (n) => ('viewid' + n).padEnd(16, 'x');
const rowsOf = (lead) => Object.keys(W.docs).filter((k) => k.startsWith('leads/' + (lead || 'lead-1') + '/docViews/')).map((k) => W.docs[k]);
const notes = () => Object.keys(W.docs).filter((k) => k.startsWith('notifications/'));

function setUp() {
  const exp = Timestamp.fromMillis(Date.now() + 30 * DAY);
  const t = (o) => Object.assign({ leadId: 'lead-1', ownerUid: 'u1', companyId: 'u1', expiresAt: exp }, o || {});
  baseWorld({
    ['portal_tokens/' + PORTAL]: t({ uses: 1, maxUses: 100 }),
    ['portal_tokens/' + PREVIEW]: t({ purpose: 'preview' }),
    ['doc_sign_tokens/' + SIGN]: t({ docTypeName: 'Roofing Agreement', status: 'pending' }),
    ['esign_tokens/' + ESIGN]: { leadId: 'lead-1', ownerUid: 'u1', envelopeId: 'env-1', status: 'pending', expiresAt: exp },
    'esign_envelopes/env-1': { title: 'Change Order 2', leadId: 'lead-1', companyId: 'u1' },
    ['report_share_tokens/' + REPORT]: t({ gallery: { title: 'Back slope photos', items: [{ s: 0 }] } }),
    ['report_share_tokens/' + PDF]: t({ kind: 'lead_document', documentId: 'doc-1', storagePath: UPLOAD_PATH, docLabel: 'Smith_Estimate.pdf' }),
    ['deal_accept_tokens/' + PROPOSAL]: { leadId: 'lead-1', ownerUid: 'u1', companyId: 'u1', dealId: 'deal-1', expiresAt: exp },
    'deal_rooms/deal-1': { userId: 'u1', leadId: 'lead-1' },
    'leads/lead-1/documents/shared-1': { type: 'contract', typeName: 'Roofing Agreement', sharedWithHomeowner: true, userId: 'u1' },
    'leads/lead-1/documents/private-1': { type: 'contract', typeName: 'Internal notes', userId: 'u1' },
    'estimates/est-1': { leadId: 'lead-1', userId: 'u1' },
    'estimates/est-other': { leadId: 'lead-9', userId: 'u9' },
  });
}
async function beacon(p, t, v, k, s, extra, ua, cookie) {
  const res = mkRes();
  const body = JSON.stringify(Object.assign({ p, t, v, k, s }, extra || {}));
  await PING.handle(mkReq({ method: 'POST', body, headers: { 'user-agent': ua === undefined ? IPHONE : ua, cookie: cookie || '' } }), res, { db: DB, now: () => W.now, push: world.pushStub });
  await flush();
  return res.statusCode;
}
// deal-acceptance.js does not load in this world (job-spine); its one call is checked by text in E.
async function readPing(b, cookie) {
  const req = mkReq({ method: 'POST', body: b, headers: { 'user-agent': IPHONE, cookie: cookie || '' } });
  await VL.proposalTime(DB, { token: b.token, tok: W.docs['deal_accept_tokens/' + b.token], viewId: b.visit, seconds: b.seconds, req, nowMs: W.now });
  await flush();
}
async function openReport(token, ua, cookie) {
  const res = mkRes();
  await SHARE.getSharedReport(mkReq({ path: '/report/' + token, headers: { 'user-agent': ua || IPHONE, cookie: cookie || '' } }), res);
  await flush();
  return res;
}

(async () => {
  console.log('A. switched off: nothing is read, written or answered as logged');
  setUp(); OFF();
  ok('a beacon answers 204 and writes no row', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204 && rowsOf().length === 0);
  await openReport(PDF); await readPing({ token: PROPOSAL, seconds: 30, visit: ID(9) });
  ok('a PDF link and a proposal write no row either', rowsOf().length === 0);
  ok('the shipped settings turn it on with the exact word the server reads', /^VIEW_LOG_ENABLED=true$/m.test(read('functions/.env.nobigdeal-pro')));

  console.log('B. what counts, and for how long');
  setUp(); ON();
  ok('the portal, 3 seconds on screen: logged (200)', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 200);
  let r = rowsOf()[0];
  ok('the row says what, when, whose, on what', r.surface === 'portal' && r.docLabel === 'Customer portal' && !!r.openedAt && r.device === 'mobile' && r.os === 'iOS' && r.companyId === 'u1' && r.ownerUid === 'u1');
  ok('…and expires in 180 days', Math.abs(r.expireAt.toMillis() - W.now - 180 * DAY) < 5000);
  ok('no IP, no raw user agent, no whole link, no name on the row', !/203\.0\.113|Mozilla|Smith/.test(JSON.stringify(r)) && !JSON.stringify(r).includes(PORTAL));
  W.now += 45000;
  ok('45 more seconds are added', (await beacon('portal', PORTAL, ID(1), 'ping', 45)) === 200 && rowsOf()[0].readSeconds === 48, String(rowsOf()[0].readSeconds));
  W.now += 10000;
  await beacon('portal', PORTAL, ID(1), 'ping', 60);
  ok('a claim past the clock is cut to the clock (10 s + 5 s slack)', rowsOf()[0].readSeconds === 63, String(rowsOf()[0].readSeconds));
  ok('under 3 seconds is not a view', (await beacon('portal', PORTAL, ID(2), 'open', 2)) === 204 && rowsOf().length === 1);
  ok('the same view sent twice is one row', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204 && rowsOf().length === 1);
  ok('time for a view that was never opened adds nothing', (await beacon('portal', PORTAL, ID(3), 'ping', 30)) === 204 && rowsOf().length === 1);
  ok('it logs and nothing else: no bell, no push, no lead field', notes().length === 0 && W.pushes.length === 0 && !W.docs['leads/lead-1'].lastViewedAt && !W.docs['leads/lead-1'].docTrack);

  console.log('C. each thing by its own name');
  setUp();
  await beacon('document', PORTAL, ID(1), 'open', 3, { r: 'shared-1' });
  await beacon('estimate', PORTAL, ID(2), 'open', 3, { r: 'est-1' });
  await beacon('sign', SIGN, ID(3), 'open', 3);
  await beacon('esign', ESIGN, ID(4), 'open', 3);
  await beacon('report', REPORT, ID(5), 'open', 3);
  ok('document, estimate, both signing pages, photo report', JSON.stringify(rowsOf().map((x) => x.docLabel)) === JSON.stringify(['Roofing Agreement', 'Estimate', 'Roofing Agreement', 'Change Order 2', 'Back slope photos']), JSON.stringify(rowsOf().map((x) => x.docLabel)));
  W.docs['leads/lead-1'].userId = 'rep-2'; W.docs['leads/lead-1'].companyId = 'u1';
  ok('a signing link the office sent for a rep\'s customer counts: the company is on the envelope', (await beacon('esign', ESIGN, ID(6), 'open', 3)) === 200);
  W.docs['doc_sign_tokens/' + SIGN].status = 'signed'; W.docs['doc_sign_tokens/' + SIGN].expiresAt = Timestamp.fromMillis(W.now - 1); W.now += 20000;
  ok('time still counts on a page left open while its link was signed', (await beacon('sign', SIGN, ID(3), 'ping', 20)) === 200);

  console.log('D. what never counts');
  setUp();
  ok('our own preview link', (await beacon('portal', PREVIEW, ID(1), 'open', 3)) === 204);
  ok('…nor a document or an estimate opened from it', (await beacon('document', PREVIEW, ID(1), 'open', 3, { r: 'shared-1' })) === 204 && (await beacon('estimate', PREVIEW, ID(1), 'open', 3, { r: 'est-1' })) === 204);
  ok('a link preview app or scanner that says so, and one that says nothing', (await beacon('portal', PORTAL, ID(1), 'open', 3, {}, 'facebookexternalhit/1.1')) === 204 && (await beacon('portal', PORTAL, ID(1), 'open', 3, {}, '')) === 204);
  ok('a document not shared with the customer', (await beacon('document', PORTAL, ID(1), 'open', 3, { r: 'private-1' })) === 204);
  ok('another customer\'s estimate', (await beacon('estimate', PORTAL, ID(1), 'open', 3, { r: 'est-other' })) === 204);
  ok('a path in place of a record id', (await beacon('document', PORTAL, ID(1), 'open', 3, { r: '../../users/u1' })) === 204);
  ok('an unknown page, or one only the server may log', (await beacon('nope', PORTAL, ID(1), 'open', 3)) === 204 && (await beacon('pdf', PDF, ID(1), 'open', 3)) === 204 && (await beacon('constructor', PORTAL, ID(1), 'open', 3)) === 204);
  W.docs['portal_tokens/' + PORTAL].uses = 100;
  ok('CONTROL: the open that spent the last use is real and counts', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 200);
  setUp();
  const MINE = '__session=staff.u1.u1', OTHERS = '__session=staff.co-9.u9';
  ok('the real link, in a browser signed in to NBD Pro for this company: every page', (await Promise.all([
    beacon('portal', PORTAL, ID(1), 'open', 3, {}, undefined, MINE), beacon('document', PORTAL, ID(2), 'open', 3, { r: 'shared-1' }, undefined, MINE),
    beacon('sign', SIGN, ID(3), 'open', 3, {}, undefined, MINE), beacon('esign', ESIGN, ID(4), 'open', 3, {}, undefined, MINE), beacon('report', REPORT, ID(5), 'open', 3, {}, undefined, MINE),
  ])).every((c) => c === 204) && rowsOf().length === 0);
  await readPing({ token: PROPOSAL, seconds: 30, visit: ID(6) }, MINE); await openReport(PDF, IPHONE, MINE);
  ok('…the proposal and a PDF link too', rowsOf().length === 0);
  ok('CONTROL: signed in to some other company is still the customer', (await beacon('portal', PORTAL, ID(1), 'open', 3, {}, undefined, OTHERS)) === 200);
  setUp(); process.env.NBD_OWNER_UID = 'someone-else';
  await openReport(PDF); await readPing({ token: PROPOSAL, seconds: 30, visit: ID(6) });
  ok('another company\'s customer: not logged, whatever the page', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204 && rowsOf().length === 0);
  process.env.NBD_OWNER_UID = 'u1';
  setUp(); W.docs['portal_tokens/' + PORTAL].revokedAt = Timestamp.fromMillis(W.now);
  ok('a revoked link', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204);
  setUp(); W.docs['portal_tokens/' + PORTAL].expiresAt = Timestamp.fromMillis(W.now - 1000);
  ok('an expired link', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204);
  setUp(); W.docs['leads/lead-1'].companyId = 'other-co';
  ok('a customer id now held by another company', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204);
  setUp(); W.docs['leads/lead-1'].deleted = true;
  ok('a customer in the trash', (await beacon('portal', PORTAL, ID(1), 'open', 3)) === 204 && rowsOf().length === 0);
  setUp(); await beacon('portal', PORTAL, ID(1), 'open', 3); W.now += 30000;
  ok('another link cannot add time to this view', (await beacon('sign', SIGN, ID(1), 'ping', 30)) === 204 && rowsOf()[0].readSeconds === 3);

  console.log('D2. Links a customer merge moved (customer-merge.js: two reps of one company)');
  const merged = (o) => {
    setUp();
    Object.assign(W.docs['leads/lead-1'], { userId: 'rep2', companyId: 'u1' });                     // the kept customer, another rep's
    W.docs['customer_merges/m1'] = Object.assign({ dupId: 'dup-1', keepId: 'lead-1', companyId: 'u1' }, o || {});
    const sign = W.docs['doc_sign_tokens/' + SIGN]; delete sign.companyId; sign.mergedFromLeadId = 'dup-1';   // a signing link names no company
    W.docs['esign_tokens/' + ESIGN].leadId = 'dup-1'; W.docs['leads/dup-1'] = { userId: 'u1', companyId: 'u1', deleted: true, mergedInto: 'lead-1' };
    W.docs['esign_envelopes/env-1'].mergedFromLeadId = 'dup-1';                                      // the envelope moved, its link row did not
  };
  merged(); await beacon('sign', SIGN, ID(1), 'open', 3); W.now += 30000; await beacon('sign', SIGN, ID(1), 'ping', 30);
  ok('a signing link: on the kept customer, with its time, for the kept rep', rowsOf().length === 1 && rowsOf()[0].readSeconds === 33 && rowsOf()[0].ownerUid === 'rep2', JSON.stringify(rowsOf()));
  merged(); await beacon('esign', ESIGN, ID(2), 'open', 3); W.now += 30000; await beacon('esign', ESIGN, ID(2), 'ping', 30);
  ok('an e-sign link still naming the other record: the same', rowsOf().length === 1 && rowsOf()[0].readSeconds === 33 && rowsOf('dup-1').length === 0, JSON.stringify(rowsOf()));
  merged(); W.docs['customer_merges/m1'].keepId = 'lead-9'; await beacon('sign', SIGN, ID(1), 'open', 3);
  ok('merged into somebody else: not logged', rowsOf().length === 0);
  merged({ companyId: 'other-co' }); await beacon('sign', SIGN, ID(1), 'open', 3);
  ok('merged in another company: not logged', rowsOf().length === 0);
  merged(); delete W.docs['doc_sign_tokens/' + SIGN].mergedFromLeadId; await beacon('sign', SIGN, ID(1), 'open', 3);
  ok('a link no merge moved, naming another rep: still not logged', rowsOf().length === 0);

  console.log('E. PDFs and proposals');
  setUp(); W.now = Math.floor(Date.now() / V.SERVER_OPEN_BUCKET_MS) * V.SERVER_OPEN_BUCKET_MS + 1000;
  let res = await openReport(PDF); await openReport(PDF);
  ok('a PDF link opened twice in a row is one row, by file name, time not known', res.statusCode === 200 && rowsOf().length === 1 && rowsOf()[0].docLabel === 'Smith_Estimate.pdf' && rowsOf()[0].timed === false && rowsOf()[0].surface === 'pdf');
  await openReport(PDF, 'WhatsApp/2.23');
  ok('a message app fetching the PDF is not a view', rowsOf().length === 1);
  setUp();
  const began = W.now - 40000;
  await readPing({ token: PROPOSAL, seconds: 40, visit: ID(7) });
  ok('a proposal\'s start is when its first seconds began', rowsOf()[0].openedAt.toMillis() === began); W.now += 60000;
  await readPing({ token: PROPOSAL, seconds: 25, visit: ID(7) });
  await readPing({ token: PROPOSAL, seconds: 10, visit: ID(8) });
  ok('a proposal: one row a visit, times added', rowsOf().length === 2 && rowsOf()[0].readSeconds === 65 && rowsOf()[1].readSeconds === 10 && rowsOf()[0].docLabel === 'Proposal', JSON.stringify(rowsOf().map((x) => x.readSeconds)));
  W.now += 600000; await readPing({ token: PROPOSAL, seconds: 580, visit: ID(8) });
  ok('ten minutes in one word count as ten, not one', rowsOf()[1].readSeconds === 590, String(rowsOf()[1].readSeconds));
  W.now += 20000; await readPing({ token: PROPOSAL, seconds: 900, visit: ID(8) });
  ok('…and never more than the clock', rowsOf()[1].readSeconds === 615, String(rowsOf()[1].readSeconds));
  await readPing({ token: PROPOSAL, seconds: 10 });
  ok('an older page with no visit id counts in the total only', rowsOf().length === 2);
  ok('the proposal page\'s ping hands its seconds over after its own total', /readSeconds: FieldValue\.increment\(seconds\) \}\)\.catch\(\(\) => \{\}\);\s*\/\/[^\n]*\n\s*await require\('\.\/view-log'\)\.proposalTime\(db, \{ token, tok, viewId: b\.visit, seconds,/.test(read('functions/deal-acceptance.js')) && /visit: visit/.test(read('docs/pro/deal-room.js')));

  console.log('F. the page side');
  {
    let vis = true; const sent = []; let answer = true;
    const c = BEACON.createCounter({ visible: () => vis, send: (m, o) => { sent.push(m); return o ? Promise.resolve(answer) : null; } });
    c.tick(); c.tick(); vis = false; for (let i = 0; i < 50; i++) c.tick(); vis = true;
    ok('hidden seconds never count', sent.length === 0 && c.state().seen === 2);
    c.tick(); await flush();
    ok('the third second on screen sends one open', sent.length === 1 && sent[0].k === 'open' && c.state().state === 'on');
    for (let i = 0; i < 100; i++) c.tick();
    ok('then one word every 45 seconds', sent.length === 3 && sent[1].s === 45 && sent[2].s === 45);
    c.flush(); c.flush();
    ok('leaving sends what is left, once', sent.length === 4 && sent[3].s === 10);
    answer = false; sent.length = 0;
    const d = BEACON.createCounter({ visible: () => true, send: (m, o) => { sent.push(m); return o ? Promise.resolve(false) : null; } });
    for (let i = 0; i < 3; i++) d.tick(); await flush(); for (let i = 0; i < 200; i++) d.tick(); d.flush();
    ok('when the server did not log it, nothing more is ever sent', sent.length === 1);
    ok('view ids have the shape the server takes', /^[a-z0-9]{16}$/.test(BEACON.newId(require('crypto').webcrypto)));
  }
  {
    // The real file in a page: portal, a document over it, back again.
    const calls = [], on = {}; let tick = null;
    const win = { fetch: (u, o) => { calls.push(JSON.parse(o.body)); return Promise.resolve({ status: 200 }); }, crypto: require('crypto').webcrypto, navigator: { sendBeacon: (u, b) => { calls.push(JSON.parse(b)); return true; } },
      setInterval: (f) => { tick = f; }, addEventListener: (n, f) => { on[n] = f; }, document: { visibilityState: 'visible', addEventListener: (n, f) => { on[n] = f; } } };
    win.self = win; win.top = win; win.window = win;
    vm.runInNewContext(read('docs/pro/js/view-beacon.js'), { window: win, Uint8Array, Promise, JSON, Date });
    const secs = async (n) => { for (let i = 0; i < n; i++) { tick(); await flush(2); } };
    win.NBDViewBeacon.page('portal', PORTAL); await secs(10);
    win.NBDViewBeacon.over('document', 'shared-1'); await secs(8);
    win.NBDViewBeacon.back(); await secs(5); on.pagehide();
    const sum = (p) => calls.filter((x) => x.p === p).reduce((a, x) => a + x.s, 0);
    ok('the portal\'s clock stops while a document is over it: 15 s and 8 s', sum('portal') === 15 && sum('document') === 8 && calls.find((x) => x.p === 'document').r === 'shared-1', sum('portal') + '/' + sum('document'));
    const first = calls.find((x) => x.p === 'portal').v; let clock = Date.now(); const realNow = Date.now; Date.now = () => clock;
    const away = (ms) => { win.document.visibilityState = 'hidden'; on.visibilitychange(); clock += ms; win.document.visibilityState = 'visible'; on.visibilitychange(); };
    away(10 * 60000); await secs(45); on.pagehide();
    ok('ten minutes away is the same view', calls[calls.length - 1].v === first);
    away(31 * 60000); await secs(5); on.pagehide(); Date.now = realNow;
    ok('back after half an hour on a page left open is a new view, opened then', calls.filter((x) => x.v !== first && x.p === 'portal').map((x) => x.k + x.s).join() === 'open3,ping2', JSON.stringify(calls.slice(-3)));
    const framed = Object.assign({}, win, { top: {} }); framed.self = framed; delete framed.NBDViewBeacon; tick = null;
    vm.runInNewContext(read('docs/pro/js/view-beacon.js'), { window: framed, Uint8Array, Promise, JSON });
    framed.NBDViewBeacon.page('portal', PORTAL);
    ok('inside a frame (the CRM\'s own preview) it never starts', tick === null);
  }
  for (const [page, js] of [['portal', 'portal.js'], ['sign', 'sign-page.js'], ['esign', 'esign-sign.js'], ['estimate-view', 'estimate-view.js']]) {
    const h = read('docs/pro/' + page + '.html');
    ok(page + '.html loads it before ' + js + ', which starts it', h.indexOf('js/view-beacon.js') > 0 && h.indexOf('js/view-beacon.js') < h.indexOf('js/' + js) && /NBDViewBeacon\.page\(/.test(read('docs/pro/js/' + js)));
  }
  ok('portal.js never starts it on our own preview', /if \(!IS_PREVIEW && window\.NBDViewBeacon\) window\.NBDViewBeacon\.page\('portal'/.test(read('docs/pro/js/portal.js')));
  const g = PRG.pageHtml(REPORT, { items: [{ s: 0, med: 'a', full: 'a' }], sections: [{ title: 'Roof' }], pairs: [], details: {} });
  ok('the photo report page loads it, and its policy lets it speak to our own site only', g.indexOf('view-beacon.js') > 0 && g.indexOf('view-beacon.js') < g.indexOf('report-gallery.js?') && /connect-src 'self'(;|$)/.test(PRG.PAGE_CSP));
  ok('no cookie, no storage, no other site', !/cookie\s*=|localStorage|sessionStorage|https?:\/\//.test(read('docs/pro/js/view-beacon.js')));

  console.log('G. how it reads on the customer');
  {
    const T = new Date(2026, 11, 30, 14, 14).getTime(), at = (m) => ({ toMillis: () => T + m * 60000 });
    const ph = { device: 'mobile', os: 'iOS', browser: 'Safari' }, pc = { device: 'desktop', os: 'Windows', browser: 'Chrome' };
    const rows = [
      Object.assign({ surface: 'portal', tokenRef: 'P', docLabel: 'Customer portal', openedAt: at(0), readSeconds: 240 }, ph),
      Object.assign({ surface: 'document', refId: 'd1', docLabel: 'Roofing Agreement', openedAt: at(4), readSeconds: 80 }, ph),
      Object.assign({ surface: 'portal', tokenRef: 'P', docLabel: 'Customer portal', openedAt: at(20), readSeconds: 60 }, ph),
      Object.assign({ surface: 'portal', tokenRef: 'P', docLabel: 'Customer portal', openedAt: at(21), readSeconds: 30 }, pc),
      Object.assign({ surface: 'pdf', tokenRef: 'Q', docLabel: 'Quote.pdf', openedAt: at(300), readSeconds: 0, timed: false }, ph),
      Object.assign({ surface: 'secure', docLabel: 'Never opened', openedAt: null }, ph),
    ];
    const events = [{ type: 'photo_view', createdAt: at(2) }, { type: 'photo_view', createdAt: at(3) }, { type: 'portal_open', createdAt: at(0) }, { type: 'portal_open', createdAt: at(-3000) }];
    const v = UI.visits(rows, events);
    ok('four visits, newest first: the PDF, the computer, the phone, and one from before the log', v.length === 4 && v[0].opened[0].what === 'Quote.pdf' && v[1].device === 'Windows computer' && v[2].device === 'iPhone' && v[3].opened[0].what === 'Customer portal');
    ok('the phone visit: 6 min 20 s, coming back within half an hour is the same visit', v[2].sec === 380 && v[2].opened.length === 2 && v[2].opened[0].times === 2);
    ok('…in plain lines', JSON.stringify(UI.lines(v[2])) === JSON.stringify(['Customer portal, 5 min, 2 times', 'Roofing Agreement, 1 min', '2 photos opened']), JSON.stringify(UI.lines(v[2])));
    ok('a bare PDF says opened and claims no time', JSON.stringify(UI.lines(v[0])) === JSON.stringify(['Quote.pdf, opened']) && v[0].sec === 0);
    const gap = UI.visits([rows[0]], [{ type: 'document_view', createdAt: at(2) }, { type: 'portal_open', createdAt: at(600) }]);
    ok('an open the log missed stays on the list, with no time', gap.length === 2 && gap[0].opened[0].what === 'Customer portal' && !gap[0].opened[0].timed && gap[1].opened.some((o) => o.what === 'Document' && !o.timed), JSON.stringify(gap));
    ok('the portal\'s old and new records of one open are not two', v[2].opened.filter((o) => o.what === 'Customer portal').length === 1);
    const evil = UI.html([Object.assign({}, rows[0], { docLabel: '<img src=x onerror=1>' })], [], { phone: true });
    ok('a document\'s name is escaped, on the phone and the desktop', !/<img/.test(evil) && !/<img/.test(UI.html([Object.assign({}, rows[0], { docLabel: '<img src=x>' })], [])));
    ok('time in words', UI.timeText(45) === '45 sec' && UI.timeText(200) === '3 min' && UI.timeText(3900) === '1 hr 5 min');
    ok('only rows from before the log (the secure link\'s own): the older list shows', UI.html([{ tokenRef: 'S', docLabel: 'Quote', openedAt: at(0), readSeconds: 90 }], events) === '');
    ok('no rows, nothing drawn: the older list shows', UI.html([], events.slice(0, 0)) === '');
  }
  OFF();
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
