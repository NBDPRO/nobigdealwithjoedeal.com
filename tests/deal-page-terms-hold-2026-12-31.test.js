/**
 * deal-page-terms-hold-2026-12-31.test.js
 *
 * Accepting on a deal page is signing the contract, so a job over $25,000 with a
 * mixed address or no state, which prints no payment terms (deposit-rule.js
 * 'address-hold'), can be viewed there but not signed (Lincoln, 2026-12-31).
 *
 * Runs the real handlers over tests/lib/doc-evidence-kit.js and the real page
 * script. Every name, address and price is made up. Zero deps, zero network.
 * Run: node tests/deal-page-terms-hold-2026-12-31.test.js
 */
'use strict';
require('./lib/papers-before-stamps');   // these fixtures are not about what a paper was made from
const path = require('path');
const vm = require('vm');
const kit = require('./lib/doc-evidence-kit');
const K = require('./lib/src-kit');
const FN = path.join(__dirname, '..', 'functions');
const HOLD = require(path.join(FN, 'deal-terms-hold.js'));
const DR = require(path.join(FN, 'deposit-rule.js'));
const t = K.suite('A deal page can\'t be signed while its payment terms wait for the address');
const ok = t.ok;

const PAGE = 'deal_rooms/U1/deal0001.html', TOKEN = 'DEALLINKAAAAAAAAAAAAAAAAA';
const SIG = 'data:image/png;base64,' + 'A'.repeat(400);
const SAYS = 'We are confirming your property address. Once we do, we will send you an updated page to sign.';
const HTML = (mark) => '<html><head></head><body><p>Packages</p>' + (mark ? '<div class="tier-deposit">Payment terms: <strong>Added once we confirm the property address</strong></div>' : '') + '</body></html>';
const REAL = ['./job-spine-logic', './deal-packet-logic', './lead-artifact-paths', './await-briefly', './portal-after-signing', './signed-price',
  './customer-estimate-rows', './doc-send-checks', './deal-view-logic', './estimate-send-logic', './esign-logic', './deal-date-request', './cancel-window',
  './ky-insurance-law', './doc-evidence', './cancel-notice-pdf', './doc-link-logic', './deposit-rule'];
const OH = '1 Test St, Dayton, OH 45402', KY = '1 Test St, Florence, KY 41042';

function world(o) {
  const w = {
    'leads/L1': Object.assign({ userId: 'U1', companyId: 'U1', firstName: 'Pat' }, o.lead),
    'deal_rooms/deal0001': Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', status: 'sent', customerName: 'Pat Sample', tiers: { better: { price: 30000 } } }, o.room),
    ['deal_accept_tokens/' + TOKEN]: Object.assign({ dealId: 'deal0001', ownerUid: 'U1', companyId: 'U1', leadId: 'L1', customerName: 'Pat Sample', status: 'pending', htmlPath: PAGE,
      tierPrices: { good: 25000, better: 30000 }, expiresAt: { toMillis: () => Date.now() + 86400000 } }, o.tok),
  };
  if (o.est) {
    w['estimates/E1'] = Object.assign({ userId: 'U1', companyId: 'U1', leadId: 'L1', mode: 'cash' }, o.est);
    w['deal_rooms/deal0001'].estimateId = 'E1';
  }
  return Object.assign(w, o.more);
}
function load(o, mark) {
  const db = kit.makeDb(world(o));
  const h = kit.loadHandler('deal-acceptance.js', db, kit.makeStorage({ [PAGE]: HTML(mark) }), {
    './thursday-video-gate': { isNbdTenant: () => false, DEAL_ROOM_INJECT: '', DEAL_ROOM_SCRIPT_PATH: '/x.js' },
    './deal-accepted-tier': { applyAcceptedTier: async () => {}, dealTierPrices: (p) => p, tierOffered: () => true },
    './customer-action-push': { pushCustomerAction: async () => {} },
  }, REAL);
  return { db, fns: h.fns };
}
const res = () => ({ code: 0, body: null, status(n) { this.code = n; return this; }, set() { return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, end() { return this; } });
async function accept(o, tier) {
  const { db, fns } = load(o), r = res();
  await fns.submitDealAcceptance({ method: 'POST', body: { token: TOKEN, tier: tier || 'better', signature: SIG, consent: true }, get: () => 'Safari' }, r);
  return { code: r.code, body: r.body, tok: db._get('deal_accept_tokens/' + TOKEN), room: db._get('deal_rooms/deal0001') };
}
async function open(o) {
  const { fns } = load(o), r = res();
  await fns.getDealRoom({ method: 'GET', path: '/deal/' + TOKEN, get: () => 'Safari' }, r);
  return (/<meta name="nbd-deal-hold-over" content="(\d+)">/.exec(r.body) || [])[1] || (/Packages/.test(r.body) ? 'open' : 'not served: ' + r.body);
}
const refused = (r) => r.code === 409 && r.body.code === 'terms_held' && r.body.error === SAYS && r.tok.status === 'pending' && r.room.status === 'sent' && !r.room.acceptedSignature;
const signed = (r) => r.code === 200 && r.tok.status === 'accepted' && r.room.status === 'accepted';

(async () => {
  t.section('Held: the server refuses the signature, and the link still works later');
  const HELD = {
    'an Ohio address with a Kentucky ZIP': { lead: { address: '1 Test St, Florence, OH 41042' }, room: { address: '1 Test St, Florence, OH 41042' } },
    'no state anywhere': { lead: { address: '1 Test St' }, room: { address: '1 Test St' } },
    'no address at all': { lead: {} },
    'the state on the customer record disagrees': { lead: { address: OH, state: 'KY' }, room: { address: OH } },
    'the customer record was corrected to Ohio, the estimate still says Kentucky': { lead: { address: OH }, room: { address: KY }, est: { addr: KY } },
    'the estimate has no state': { lead: { address: OH }, room: { address: OH }, est: { addr: '1 Test St' } },
    'a country after a mixed address': { lead: { address: '1 Test St, Florence, Ohio 41042, United States of America' } },
    'a country and a comma after it': { lead: { address: '1 Test St, Florence, Ohio 41042, United States of America,' } },
    'a comma before the ZIP': { lead: { address: '1 Test St, Florence, Ohio, 41042' } },
    // Joe, 2026-12-31: $0 is due at signing on these, and nothing is signed until the address is clear.
    'a possible Kentucky insurance job with a mixed address': { lead: { address: '1 Test St, Florence, KY 45202', claimNumber: 'TEST-1' }, room: { address: '1 Test St, Florence, KY 45202', insuranceClaim: true } },
    'an insurance job with no state': { lead: { address: '1 Test St' }, room: { address: '1 Test St', insuranceClaim: true, claimNumber: 'TEST-1' } },
    'a page made while its terms were held, address corrected since': { lead: { address: OH }, room: { address: OH }, tok: { termsWaiting: true } },
  };
  for (const [why, o] of Object.entries(HELD)) {
    const r = await accept(o);
    ok(why, refused(r), [r.code, r.body, r.tok.status]);
    ok('…and the page is served, so the packages can be read, with signing off over $25,000', (await open(o)) === '2500000', await open(o));
  }
  ok('the $25,000.00 package on the same page can still be accepted', signed(await accept(HELD['no state anywhere'], 'good')));

  t.section('Not held');
  const FINE = {
    'Ohio': { lead: { address: OH }, room: { address: OH } },
    'Kentucky': { lead: { address: KY }, room: { address: KY }, est: { addr: KY } },
    'a ZIP alone': { lead: { address: '1 Test St', zip: '45402' } },
    'a Kentucky insurance job with a clear address': { lead: { address: KY, claimNumber: 'TEST-1' }, room: { address: KY, insuranceClaim: true }, est: { addr: KY } },
  };
  for (const [why, o] of Object.entries(FINE)) {
    const r = await accept(o);
    ok(why + ': accepted as before', signed(r) && (await open(o)) === 'open', [r.code, r.body, await open(o)]);
  }
  ok('a company with the Ohio limit off is not held', HOLD.holdOver({ room: { address: '1 Test St' }, depositConfig: { OH_CAP_ENABLED: 0 } }) === null && HOLD.holdOver({ room: { address: '1 Test St' } }) === DR.DEFAULTS.OH_CAP_MIN_CENTS);

  t.section('Making the link');
  for (const mark of [true, false]) {
    const { db, fns } = load({ lead: { address: OH }, room: { address: OH, htmlPath: PAGE } }, mark);
    await fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' } });
    const made = db._all('deal_accept_tokens').find((x) => x._id !== TOKEN) || {};
    ok(mark ? 'a page that prints no terms is marked' : 'any other page is not', made.status === 'pending' && (made.termsWaiting === true) === mark, made);
  }

  {
    const at = '1 Test St, Florence, KY 45202', { db, fns } = load({ lead: { address: at, claimNumber: 'TEST-1' }, room: { address: at, insuranceClaim: true, htmlPath: PAGE } }, false);
    await fns.createDealAcceptToken({ auth: { uid: 'U1', token: { companyId: 'U1' } }, data: { dealId: 'deal0001' } });
    ok('a page made on a mixed insurance address is marked too, though it prints its $0 terms', (db._all('deal_accept_tokens').find((x) => x._id !== TOKEN) || {}).termsWaiting === true);
  }

  t.section('The page');
  const NOTE = 'dealTodo';
  const page = (over, answers) => {
    const dom = K.makeDom(), d = dom.document;
    const add = (tag, id, props, attrs) => { const e = d.createElement(tag); if (id) e.id = id; Object.assign(e, props); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); d.body.appendChild(e); return e; };
    add('script', 'nbd-deal-data', { textContent: JSON.stringify({ prices: { good: 25000, better: 30000 } }) });
    for (const [n, c] of [['nbd-deal-token', TOKEN], ['nbd-deal-submit', '/api/x']].concat(over ? [['nbd-deal-hold-over', over]] : [])) { const m = add('meta', '', { content: c }, { name: n }); m.name = n; }
    const cards = ['good', 'better'].map((x) => add('div', 'tier-' + x, { className: 'tier', dataset: { dealTier: x } }, { 'data-deal-tier': x }));
    const cv = add('canvas', 'sigCanvas', { getContext: () => ({ scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} }), getBoundingClientRect: () => ({ left: 0, top: 0 }), toDataURL: () => SIG });
    const btn = add('button', 'submitBtn', { textContent: 'Accept', disabled: true, dataset: { dealAction: 'submit' } }, { 'data-deal-action': 'submit' });
    const sent = [], w = { document: d, navigator: {}, addEventListener() {}, setInterval() {}, setTimeout: (f, ms) => (ms < 100 ? setImmediate(f) : 0), clearTimeout() {},
      fetch: async (u, x) => { sent.push(x.body); const a = answers.shift(); return { ok: a.status < 400, status: a.status, json: async () => a.json }; } };
    w.window = w;
    vm.runInNewContext(K.read('docs/pro/deal-room.js'), w);
    return { btn, sent, pick: (i) => K.click(dom, cards[i]), press: () => K.click(dom, btn), note: () => (d.getElementById(NOTE) || {}).textContent,
      sign: () => { K.fire(dom, cv, 'mousedown', { clientX: 1, clientY: 1 }); K.fire(dom, cv, 'mousemove', { clientX: 9, clientY: 9 }); const c = d.getElementById('dealConsent'); c.checked = true; K.fire(dom, c, 'change'); } };
  };
  {
    const p = page('2500000', []);
    p.pick(1); p.sign();
    ok('a package over the limit: Accept stays off, and it says why', p.btn.disabled === true && p.note() === SAYS, [p.btn.disabled, p.note()]);
    p.press(); await new Promise((r) => setImmediate(r));
    ok('…and nothing is sent', p.sent.length === 0);
    p.pick(0);
    ok('the $25,000.00 package: Accept is on', p.btn.disabled === false && p.note() === '', p.note());
    const clear = page('', []);
    clear.pick(1); clear.sign();
    ok('a clear address: Accept is on', clear.btn.disabled === false);
    const late = page('', [{ status: 409, json: { error: SAYS, code: 'terms_held', holdOverCents: 2500000 } }]);
    late.pick(1); late.sign(); late.press();
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
    ok('the address changed after the page opened: the refusal turns Accept off and says why', late.sent.length === 1 && late.btn.disabled === true && late.note() === SAYS && late.btn.textContent === 'Accept', [late.sent.length, late.btn.disabled, late.note()]);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
