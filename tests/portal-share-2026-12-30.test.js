/**
 * tests/portal-share-2026-12-30.test.js — what a rep sees about the customer's
 * link, and the switch beside it (J-127 items 1 and 4, J-128 C5).
 *
 * getPortalStatus, setPortalVisibility and the page the customer opens, for
 * real, over tests/helpers/portal-world.js; then the panel's own markup.
 *
 * Run: node tests/portal-share-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PW = require('./helpers/portal-world');
const { W, Timestamp, post, auth, counter } = PW;
const call = (fn, data, who) => fn(Object.assign({ data }, who || { auth: null, rawRequest: { headers: {} } }));
const PORTAL = require(PW.fnPath('portal.js'));
const PS = require(PW.fnPath('portal-share.js'));
const t = counter(); const ok = t.ok;

const DAY = 86400000, LEAD = 'lead-1', REP = 'rep1', CO = 'co1', TOK = 'REALTOKEN0000000000000AB';
const ts = (d) => Timestamp.fromMillis(Date.now() + d);
const own = { leadId: LEAD, userId: REP, companyId: CO };
const ME = auth(REP, { companyId: CO, role: 'company_admin' });
const paper = (o) => Object.assign({ leadId: LEAD, ownerUid: REP, companyId: CO, kind: 'pdf', status: 'completed', title: 'Zed_Residential_Roofing_Agreement_v2', signedPath: `esign/${REP}/${LEAD}/v1/signed.pdf`, signedAt: ts(-DAY) }, o);
function world(more) {
  PW.reset(Object.assign({
    [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', lastName: 'Test', stage: 'estimate_sent_cash', address: '1 Test St' },
    [`users/${REP}`]: { displayName: 'Joe Rep' },
    [`portal_tokens/${TOK}`]: { leadId: LEAD, ownerUid: REP, companyId: CO, mintedAt: ts(-DAY), expiresAt: ts(20 * DAY), uses: 0, maxUses: 100 },
  }, more || {}));
}
const status = () => call(PS.getPortalStatus, { leadId: LEAD }, ME);
const set = (kind, id, visible, who) => call(PS.setPortalVisibility, { leadId: LEAD, kind, id, visible }, who || ME);
const refusal = async (p) => { try { await p; return ''; } catch (e) { return e.code + ' ' + e.message; } };
const page = async () => (await post(PORTAL.getHomeownerPortalView, { token: TOK })).body;

(async () => {
  console.log('\n1. the link');
  world(); const before = JSON.stringify(W.docs);
  let s = await status();
  ok('live, with the day it runs out', s.link.live && s.link.count === 1 && Math.abs(s.link.expiresAtMs - Date.now() - 20 * DAY) < 5000, s.link);
  ok('looking changes nothing on file', JSON.stringify(W.docs) === before);
  world({ 'portal_tokens/PREVIEWTOKEN000000000': { leadId: LEAD, ownerUid: REP, companyId: CO, purpose: 'preview', expiresAt: ts(DAY) } });
  W.docs[`portal_tokens/${TOK}`].revokedAt = ts(-1000);
  s = await status();
  ok('turned off: says so and when, and the rep’s own preview is not a customer link', !s.link.live && s.link.turnedOffAtMs > 0 && s.link.everMade, s.link);
  world(); delete W.docs[`portal_tokens/${TOK}`];
  s = await status(); ok('none made yet', !s.link.live && !s.link.everMade);

  console.log('\n2. turning it off, and sharing twice');
  world();
  const a = await call(PORTAL.createPortalToken, { leadId: LEAD }, ME);
  const b = await call(PORTAL.createPortalToken, { leadId: LEAD }, ME);
  const live = () => Object.keys(W.docs).filter((k) => /^portal_tokens\//.test(k) && !W.docs[k].revokedAt && W.docs[k].purpose !== 'preview');
  ok('sharing again hands out the link the customer already has', a.token === TOK && b.token === TOK && live().length === 1, [a.token, live()]);
  await call(PORTAL.revokePortalToken, { leadId: LEAD }, ME);
  const off = await post(PORTAL.getHomeownerPortalView, { token: TOK });
  ok('Turn off link: the page stops', off.statusCode === 410 && !live().length, [off.statusCode, off.body]);
  const c = await call(PORTAL.createPortalToken, { leadId: LEAD }, ME);
  ok('the next share is a new link, and the dead one stays dead', c.token !== TOK && live().length === 1 && (await post(PORTAL.getHomeownerPortalView, { token: TOK })).statusCode === 410);

  console.log('\n3. signed papers (C5)');
  world({ 'esign_envelopes/v1': paper(), 'esign_envelopes/v2': paper({ status: 'sent', signedPath: null }) });
  s = await status(); const v = await page();
  ok('named the way the customer reads it, with the file’s own name beside it for the rep', s.papers.length === 1 && s.papers[0].fileTitle === 'Zed_Residential_Roofing_Agreement_v2' && !/_/.test(s.papers[0].title) && v.documents.length === 1 && v.documents[0].name === s.papers[0].title, [s.papers, v.documents]);
  await set('paper', 'v1', false);
  ok('hidden: gone from the page, still on file', !(await page()).documents.length && !(await status()).papers[0].shown && W.docs['esign_envelopes/v1'].status === 'completed');
  await set('paper', 'v1', true);
  ok('and back', (await page()).documents.length === 1);

  console.log('\n4. the stage and the records disagree (item 1)');
  world({ [`leads/${LEAD}`]: { userId: REP, companyId: CO, firstName: 'Zed', stage: 'scheduled', scheduledDate: new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10) } });
  s = await status(); ok('the day has passed: the rep is told', s.warnings.some((w) => w.kind === 'day_passed' || w.kind === 'finished'), s.warnings);
  world(); s = await status(); ok('nothing wrong, nothing said', !s.warnings.length, s.warnings);

  console.log('\n5. who may');
  world({ 'esign_envelopes/v1': paper(), 'esign_envelopes/other': paper({ leadId: 'lead-2' }), 'esign_envelopes/z': paper({ ownerUid: 'rival', companyId: 'co2' }), 'esign_envelopes/open': paper({ status: 'sent' }) });
  const snap = JSON.stringify(W.docs);
  ok('not signed in', /unauthenticated/.test(await refusal(call(PS.getPortalStatus, { leadId: LEAD }, null))));
  ok('another company', /permission-denied/.test(await refusal(set('paper', 'v1', false, auth('rival', { companyId: 'co2', role: 'company_admin' })))));
  ok('a view-only login', /permission-denied/.test(await refusal(set('paper', 'v1', false, auth('v', { companyId: CO, role: 'viewer' })))));
  ok('another customer’s paper, one planted by another company, one not signed yet', /not-found/.test(await refusal(set('paper', 'other', false))) && /not-found/.test(await refusal(set('paper', 'z', false))) && /not-found/.test(await refusal(set('paper', 'open', false))));
  ok('nothing but a signed paper can be switched', /invalid-argument/.test(await refusal(set('estimate', 'v1', false))));
  ok('none of them changed a thing', JSON.stringify(W.docs) === snap);
  ok('nor are they listed for this customer', (await status()).papers.map((x) => x.id).join() === 'v1');

  const U = PS._logic.unsharedPicks;
  ok('picks left off the online estimate are counted, each once, shared estimates only', U([{ sharedWithHomeowner: true, photos: [{ id: 'a' }, { id: 'b' }, { url: 'x' }] }, { sharedWithHomeowner: true, photos: [{ id: 'b' }] }, { photos: [{ id: 'c' }] }], new Set(['a'])) === 2);

  console.log('\n6. the panel');
  const store = () => { const m = new Map(); return { get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, x) => m.set(k, x), removeItem: (k) => m.delete(k) }; };
  const url = { value: 'https://x/pro/portal?token=dead' };
  const win = { addEventListener() {}, sessionStorage: store(), localStorage: store() };
  const ctx = vm.createContext({ window: win, document: { getElementById: (id) => (id === 'fullPortalUrl' ? url : null), querySelector: () => null }, console, setTimeout, clearTimeout });
  vm.runInContext(fs.readFileSync(path.join(PW.ROOT, 'docs/pro/js/customer-share-panel.js'), 'utf8'), ctx);
  const P = win.NBDSharePanel, L = { live: true, count: 1, expiresAtMs: Date.now() + DAY };
  const h = P.html({ link: L, step: 'Work complete', warnings: [{ text: '<img src=x>' }], papers: [{ id: 'v1', title: 'Signed roofing agreement', fileTitle: '"><b>x', shown: true }], photos: { shared: 2, waiting: 1 } });
  ok('live: the switch is there', /link is live<\/b> until/.test(h) && /data-csp="off">Turn off link</.test(h));
  ok('what people typed is text, never markup', !/<img|"><b>x/.test(h));
  ok('turning it off says what it can’t reach', /saved from inside a report they opened may keep working/.test(P.TURN_OFF));
  ok('dead: nothing to turn off, and why', !/data-csp="off"/.test(P.html({ link: { live: false, turnedOffAtMs: Date.now() } })) && /You turned it off/.test(P.html({ link: { live: false, turnedOffAtMs: Date.now() } })));
  win.sessionStorage.setItem('nbd_view_token_' + LEAD, 'dead'); win.sessionStorage.setItem('nbd_view_token_lead-2', 'keep');
  P.forgetLinks(LEAD);
  ok('this device forgets the dead link, and only that one', win.sessionStorage.getItem('nbd_view_token_' + LEAD) === null && win.sessionStorage.getItem('nbd_view_token_lead-2') === 'keep' && url.value === '');
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
