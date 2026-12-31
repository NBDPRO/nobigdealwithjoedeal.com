/**
 * quick-quote-pay-2026-12-29.test.js
 *
 * Joe 2026-12-29: "Draft no debit fee". A Quick Quote's card link opens our
 * own page, where the customer picks debit (no fee) or credit (3% fee), and
 * the Stripe page made for that pick refuses the other card type.
 * Drives functions/quick-quote-pay.js handlePay with fakes.
 *
 * Run: node tests/quick-quote-pay-2026-12-29.test.js
 */
'use strict';
const path = require('path');
const FN = path.join(__dirname, '..', 'functions');
const QQ = require(path.join(FN, 'quick-quote-logic.js'));
const Quote = require(path.join(FN, 'quick-quote.js'));
const Pay = require(path.join(FN, 'quick-quote-pay.js'));

let passed = 0, failed = 0;
function ok(name, cond, info) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (info === undefined ? '' : ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)))); } }

const NBD = QQ.NBD_OWNER_UID, NOW = 1798500000000;
const LEAD = { firstName: 'Test', address: '1 Test St, Test, OH', state: 'OH', userId: NBD, companyId: NBD };
const merge = (a, b) => { const o = Object.assign({}, a); for (const k of Object.keys(b)) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };

async function world(o) {
  o = o || {};
  const model = QQ.buildModel({ lines: [{ text: 'Repair', price: '1350' }], lead: LEAD, number: 'Q1' });
  const docs = {
    'estimates/q1': Object.assign({ userId: NBD, companyId: NBD, leadId: 'L1' }, QQ.toEstimateRecord(model)),
    'leads/L1': Object.assign({}, LEAD),
  };
  const sessions = {}, calls = [];
  let n = 0;
  const db = {
    collection: () => ({ get: async () => ({ docs: (o.jobs || []).map((j, i) => ({ id: j.id || 'j' + i, data: () => j })) }) }),
    doc: (p) => ({ path: p, get: async () => ({ exists: !!docs[p], data: () => docs[p] }), set: async (v) => { docs[p] = merge(docs[p] || {}, v); } }),
    runTransaction: async (fn) => { if (o.race) { o.race(docs); o.race = null; } return fn({ get: (r) => r.get(), set: (r, v) => { docs[r.path] = merge(docs[r.path] || {}, v); } }); },
  };
  const deps = {
    db, docs, sessions, calls, env: o.env || {}, now: () => NOW, logger: { info() {}, warn() {}, error() {} },
    KyLaw: require('../functions/ky-insurance-law'),
    isPlatformTenant: () => true, SendGuard: { callerCanAccessLead: () => true },
    stripeKey: () => o.key || 'sk_' + 'test_abc',
    stripe: () => ({ checkout: { sessions: {
      create: async (params, opts) => {
        calls.push({ params, opts });
        if (o.stripeDown) throw new Error('stripe down');
        const id = 'cs_' + (++n);
        sessions[id] = { id, status: 'open', livemode: false, url: 'https://checkout.stripe.com/c/pay/' + id };
        return sessions[id];
      },
      retrieve: async (id) => sessions[id],
      expire: async (id) => { sessions[id].status = 'expired'; return sessions[id]; },
    } } }),
  };
  const made = await Quote.handle(Object.assign({}, deps, { stripeKey: () => 'sk_' + 'test_abc' }), { uid: NBD, companyId: NBD, role: 'admin' }, { action: 'link', quoteId: 'q1', choice: 'base' });
  deps.link = made.paymentLink;
  const url = new URL(deps.link.url);
  deps.get = (query, p) => Pay.handlePay(deps, { method: 'GET', path: p || url.pathname, query: query || {} });
  deps.post = (card) => Pay.handlePay(deps, { method: 'POST', path: url.pathname, query: {}, body: { card } });
  return deps;
}
const open = (d) => Object.values(d.sessions).filter((s) => s.status === 'open').length;

(async () => {
  ok('the web function is exported, so the deploy sees it', typeof Pay.quickQuotePay === 'function');

  console.log('\n1. The page the link opens');
  {
    const d = await world();
    const before = JSON.stringify(d.docs);
    const r = await d.get();
    ok('it shows both prices: debit with no fee, credit with the fee', r.status === 200 && /Pay \$1,350\.00 by debit card/.test(r.html) && /Pay \$1,390\.50 by credit card/.test(r.html) && /3% credit card fee of \$40\.50/.test(r.html));
    ok('opening it changes nothing and calls nothing at Stripe (mail scanners open links)', JSON.stringify(d.docs) === before && d.calls.length === 0);
    ok('no script on the page', !/<script|\son\w+=/i.test(r.html));
    ok('its wording passes the quote wording check', QQ.scanForbidden(r.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ')).length === 0);
    const none = await d.post('');
    ok('no card type picked: asked again, no payment page made', none.status === 400 && /role="alert"/.test(none.html) && d.calls.length === 0);
  }

  console.log('\n2. The Stripe page made for each pick');
  {
    const d = await world();
    const r = await d.post('debit');
    const c = d.calls[0].params;
    ok('debit: the quote price only, and credit cards are refused', c.line_items.length === 1 && c.line_items[0].price_data.unit_amount === 135000 && c.payment_method_options.card.restrictions.funding_types_blocked.join() === 'credit', c);
    ok('debit: the payment carries no fee', c.payment_intent_data.metadata.feeCents === '0' && c.payment_intent_data.metadata.payWith === 'debit');
    ok('the page moves on to Stripe', /url=https:\/\/checkout\.stripe\.com\/c\/pay\/cs_1"/.test(r.html));
    await d.post('credit');
    const k = d.calls[1].params;
    ok('credit: price plus 3%, and debit and prepaid cards are refused', k.line_items.map((l) => l.price_data.unit_amount).join() === '135000,4050' && k.payment_method_options.card.restrictions.funding_types_blocked.join() === 'debit,prepaid', k);
    ok('cards only, and the Link wallet (which skips the card type check) is hidden', [c, k].every((x) => x.allowed_payment_method_types.join() === 'card' && x.wallet_options.link.display === 'never'));
    ok('the call uses the Stripe version that can refuse a card type', d.calls.every((x) => x.opts.apiVersion === Pay.CHECKOUT_API_VERSION));
    ok('changing the pick closes the first page, so nobody pays twice', d.sessions.cs_1.status === 'expired' && open(d) === 1);
    await d.post('credit');
    ok('the same pick again reopens the same page', d.calls.length === 2);
    d.sessions.cs_2.status = 'complete';
    ok('already paid at Stripe: no new page, even before the webhook lands', /Payment received/.test((await d.post('debit')).html) && /Payment received/.test((await d.get({ done: '1' })).html) && d.calls.length === 2);
  }

  console.log('\n3. Links that must not take money');
  {
    let d = await world();
    ok('a wrong token', (await d.get({}, '/pay/quote/q1/' + 'b'.repeat(32))).status === 404);
    d.docs['estimates/q1'].quickQuote.paid = { linkId: d.link.id };
    ok('a paid link', /Payment received/.test((await d.post('debit')).html) && !d.calls.length);
    d = await world(); d.docs['estimates/q1'].deleted = true;
    ok('a deleted quote', (await d.post('debit')).status === 404 && !d.calls.length);
    d = await world(); d.docs['estimates/q1'] = Object.assign(d.docs['estimates/q1'], { quickQuote: merge(QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'Repair', price: '1500' }], lead: LEAD })).quickQuote, { paymentLink: d.link }) });
    ok('a quote whose price changed', (await d.post('debit')).status === 409 && !d.calls.length);
    d = await world(); Object.assign(d.docs['leads/L1'], { state: 'KY', claimNumber: 'X1' });
    ok('a Kentucky insurance job', (await d.post('debit')).status === 409 && !d.calls.length);
    const jobs = []; d = await world({ jobs }); d.docs['leads/L1'].state = 'KY'; jobs.push({ title: 'Roof', jobType: 'insurance', stage: 'new' });
    ok('a cash customer in Kentucky whose job turns out to be insurance', (await d.post('debit')).status === 409 && !d.calls.length);
    d = await world({ key: 'sk_' + 'live_abc' });
    ok('a live key while live links are off', (await d.post('debit')).status === 503 && !d.calls.length);
    d = await world({ key: 'sk_' + 'live_abc', env: { QUICK_QUOTE_LIVE_LINKS: 'on' } });
    ok('a test link once live links are on', (await d.post('debit')).status === 503 && !d.calls.length);
    d = await world({ stripeDown: true });
    ok('Stripe refuses: a plain page, nothing saved', (await d.post('debit')).status === 503 && d.docs['estimates/q1'].quickQuote.paymentLink.session === null);
    d = await world({ race: (docs) => { docs['estimates/q1'].quickQuote.paymentLink = Object.assign({}, docs['estimates/q1'].quickQuote.paymentLink, { id: 'qql_new' }); } });
    ok('a link replaced while its page was being made: that page is closed', (await d.post('debit')).status === 409 && open(d) === 0);
  }

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
