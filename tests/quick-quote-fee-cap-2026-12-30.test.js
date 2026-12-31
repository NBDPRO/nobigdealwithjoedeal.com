/**
 * quick-quote-fee-cap-2026-12-30.test.js
 *
 * Joe 2026-12-30: "Draft the cap". The Quick Quote credit card fee is never more
 * than the card costs, and never above 3% (his 2026-11-18 decision,
 * documentation/projects/CARD-FEE-V1-2026-11-18.md). Behind quickQuoteFeeCap, off.
 * Drives the real link, email, pay page and customer page wording with fakes.
 * The rates here are made up: the real one is private (cardFeeConfig).
 *
 * Run: node tests/quick-quote-fee-cap-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const QQ = require(path.join(FN, 'quick-quote-logic.js'));
const Quote = require(path.join(FN, 'quick-quote.js'));
const Pay = require(path.join(FN, 'quick-quote-pay.js'));
const Paid = require(path.join(FN, 'quick-quote-paid.js'));
const { costCapCents } = require(path.join(FN, 'card-cost.js'));

let passed = 0, failed = 0;
function ok(name, cond, info) { if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (info === undefined ? '' : ' — ' + (typeof info === 'string' ? info : JSON.stringify(info)))); } }

const NBD = QQ.NBD_OWNER_UID, RATE = { costPctBps: 270, costFixedCents: 30 };
const LEAD = { firstName: 'Test', address: '1 Test St, Test, OH', state: 'OH', email: 'qq-test@example.com', userId: NBD, companyId: NBD };
const CALLER = { uid: NBD, companyId: NBD, role: 'admin', email_verified: true };
const RULE = '3% of the payment, or our estimated cost to process the card if that is less';
const merge = (a, b) => { const o = Object.assign({}, a); for (const k of Object.keys(b)) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };

function world(o) {
  o = Object.assign({ on: true, rate: RATE, price: '5000' }, o);
  const docs = {
    'estimates/q1': Object.assign({ userId: NBD, companyId: NBD, leadId: 'L1' }, QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'Roof section', price: o.price }], lead: LEAD, number: 'Q1' }))),
    'leads/L1': Object.assign({}, LEAD, o.lead),
    ['feature_flags/' + NBD]: { quickQuoteFeeCap: o.on },
  };
  if (o.rate) docs['cardFeeConfig/' + NBD] = o.rate;
  const calls = [], sent = [];
  const get = async (p) => { if (o.flagsDown && p.startsWith('feature_flags/')) throw new Error('down'); return { exists: !!docs[p], data: () => docs[p] }; };
  const set = async (p, v) => { docs[p] = merge(docs[p] || {}, v); };
  const deps = {
    docs, calls, sent, env: o.env || {}, now: () => 1798500000000, logger: { info() {}, warn() {}, error() {} }, bucket: null,
    db: { collection: () => ({ get: async () => ({ docs: [] }) }), doc: (p) => ({ path: p, get: () => get(p), set: (v) => set(p, v) }), runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, v) => set(r.path, v) }) },
    KyLaw: require(path.join(FN, 'ky-insurance-law.js')),
    isPlatformTenant: () => true, SendGuard: { callerCanAccessLead: () => true, leadIsDoNotContact: () => false },
    stripeKey: () => o.key || 'sk_' + 'test_abc', isValidEmail: () => true, rateLimit: async () => {}, serverTimestamp: () => 'TS',
    MessagingControls: { guardEmail: async (_d, msg) => ({ send: true, msg }) }, resendRejected: () => false, logEmail: async () => {},
    renderPdf: async (html) => { deps.pdfHtml = html; return new Uint8Array(4); },
    resend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: 'em_1' } }; } } }),
    stripe: () => ({ checkout: { sessions: {
      create: async (params) => { calls.push(params); return { id: 'cs_' + calls.length, status: 'open', livemode: !!o.key, url: 'https://checkout.stripe.com/c/pay/cs_1' }; },
      retrieve: async () => ({ status: 'open' }), expire: async () => ({}),
    } } }),
  };
  deps.act = (body) => Quote.handle(deps, CALLER, Object.assign({ quoteId: 'q1' }, body));
  deps.page = (method, card) => Pay.handlePay(deps, { method, path: new URL(docs['estimates/q1'].quickQuote.paymentLink.url).pathname, query: {}, body: { card } });
  return deps;
}
const code = async (p) => { try { await p; return ''; } catch (e) { return e.code || e.message; } };
const words = (html) => html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ');

(async () => {
  console.log('\n1. The figure');
  {
    // $5,000 at 2.7% + 30 cents: the card company takes $139.05 of a $5,139.05 charge.
    ok('the cap is what the card company takes from the whole charge, fee included', costCapCents(500000, RATE) === 13905);
    let over = 0;
    for (const r of [RATE, { costPctBps: 290, costFixedCents: 30 }, { costPctBps: 150, costFixedCents: 0 }, { costPctBps: 0, costFixedCents: 30 }]) {
      for (let c = 100; c < 3000000; c += 9973) { const f = costCapCents(c, r); if (f > Math.floor((c + f) * r.costPctBps / 10000) + r.costFixedCents) over++; }
    }
    ok('never a cent over the cost, at any size', over === 0, over);
    ok('no rate, half a rate or a broken one: no figure', [null, {}, { costPctBps: 270 }, { costPctBps: 'x', costFixedCents: 30 }, { costPctBps: 0, costFixedCents: 0 }].every((r) => costCapCents(500000, r) === null));
    const model = QQ.buildModel({ lines: [{ text: 'Repair', price: '100' }], lead: LEAD });
    ok('a small payment costs more than 3%: the fee stays at 3%', costCapCents(10000, RATE) > 300 && Quote.linkPlan(model, 'base', false, RATE).feeCents === 300);
    const odd = QQ.buildModel({ lines: [{ text: 'Repair', price: '100.50' }], lead: LEAD });
    ok('$100.50: the fee is $3.01, never a rounded-up $3.02; off keeps today\'s $3.02', Quote.linkPlan(odd, 'base', false, RATE).feeCents === 301 && Quote.linkPlan(odd, 'base', false, null).feeCents === 302);
    ok('a Kentucky insurance job still gets no link', Quote.linkPlan(model, 'base', true, RATE).reason === 'KY_INSURANCE');
  }

  console.log('\n2. Everything the customer sees says the same');
  {
    const d = world();
    const link = (await d.act({ action: 'link', choice: 'base' })).paymentLink;
    ok('the link carries the capped fee, not $150.00', link.amountCents === 500000 && link.feeCents === 13905 && link.totalCents === 513905, link);
    const pv = await d.act({ action: 'preview' });
    ok('the send screen shows the same figure', pv.linkChoices.find((c) => c.choice === 'base').feeCents === 13905 && pv.linkStale === false && pv.paymentLink.feeCents === 13905);
    ok('the PDF states the rule', d.pdfHtml.includes('Credit card payments include a card processing fee: ' + RULE + '. Debit and prepaid cards, check, cash, bank transfer (ACH) and Zelle carry no fee.'));
    ok('the email states the fee and the rule', pv.text.includes('A credit card adds a card processing fee of $139.05 (' + RULE + ').'), pv.text);
    await d.act({ action: 'send', includeLink: true, message: 'Hi Test, here it is.' });
    ok('a rewritten email still names the fee beside the link', d.sent[0].text.includes('a card processing fee of $139.05 on a credit card): ' + link.url), d.sent[0].text);
    const page = await d.page('GET');
    ok('the pay page shows the fee, the rule and the total; debit pays none', page.status === 200 && page.html.includes('$5,000.00 plus a credit card fee of $139.05. The fee is ' + RULE + '. You pay $5,139.05.') && /Pay \$5,000\.00 by debit card/.test(page.html), words(page.html));
    await d.page('POST', 'credit');
    ok('Stripe is asked for that total, with the fee as its own line', d.calls[0].line_items.map((l) => l.price_data.unit_amount).join() === '500000,13905' && d.calls[0].line_items[1].price_data.product_data.name === 'Credit card fee');
    await d.page('POST', 'debit');
    ok('a debit card pays no fee', d.calls[1].line_items.length === 1 && d.calls[1].metadata.feeCents === '0');
    const est = d.docs['estimates/q1'];
    const paid = Paid.decide(est, { id: 'pi_1', livemode: false, currency: 'usd', amount_received: 513905, metadata: { nbdProduct: 'quick_quote', leadId: 'L1', linkId: link.id, payWith: 'credit' } });
    ok('the payment marks the quote paid with the capped fee', paid.mark === true && paid.paid.feeCents === 13905 && paid.paid.totalCents === 513905, paid);
    const all = [d.pdfHtml, pv.text, d.sent[0].text, page.html, JSON.stringify(d.calls)].map(words).join('\n');
    ok('nothing still promises a flat 3%', !/a 3% (credit )?card|3% card processing|\(3%\)/.test(all));
    ok('the wording passes the quote wording check', QQ.scanForbidden(all).length === 0, QQ.scanForbidden(all));
  }

  console.log('\n3. It fails safe');
  {
    ok('no card rate saved: no link, and the reason says so', await code(world({ rate: null }).act({ action: 'link', choice: 'base' })) === 'fee_cost_unset');
    const pv = await world({ rate: null }).act({ action: 'preview' });
    ok('the send screen says so too', pv.linkMode.allowed === false && /What Stripe charges for a credit card is not saved/.test(pv.linkMode.message));
    const LIVE = { key: 'sk_' + 'live_abc', env: { QUICK_QUOTE_LIVE_LINKS: 'on' } };
    ok('live links wait for the cap', await code(world(Object.assign({ on: false }, LIVE)).act({ action: 'link', choice: 'base' })) === 'fee_cap_off');
    ok('and work with it', (await world(LIVE).act({ action: 'link', choice: 'base' })).paymentLink.feeCents === 13905);
    ok('live links stay off without their own switch', await code(world({ key: LIVE.key }).act({ action: 'link', choice: 'base' })) === 'live_links_off');
    ok('a switch that can\'t be read never means a flat 3%', await code(world({ flagsDown: true }).act({ action: 'link', choice: 'base' })) === 'down');
    let d = world({ on: false });
    await d.act({ action: 'link', choice: 'base' });
    d.docs['feature_flags/' + NBD].quickQuoteFeeCap = true;
    ok('a link made at a flat 3% stops once the cap is on', (await d.page('POST', 'credit')).status === 409 && !d.calls.length);
    d = world(); await d.act({ action: 'link', choice: 'base' });
    d.docs['cardFeeConfig/' + NBD] = { costPctBps: 200, costFixedCents: 30 };
    ok('a cheaper card rate stops a link made at the old one', (await d.page('GET')).status === 409);
  }

  console.log('\n4. Off, as shipped');
  {
    const d = world({ on: false });
    const link = (await d.act({ action: 'link', choice: 'base' })).paymentLink, pv = await d.act({ action: 'preview' });
    ok('the fee and the words are today\'s', link.feeCents === 15000 && d.pdfHtml.includes('Credit card payments include a 3% card processing fee. Debit cards, check, cash or Zelle carry no fee.')
      && pv.text.includes('A credit card adds a 3% card processing fee of $150.00.') && (await d.page('GET')).html.includes('$5,000.00 plus a 3% credit card fee of $150.00. You pay $5,150.00.'));
    const reg = require(path.join(FN, 'flags-registry.js')).FIRESTORE_FLAGS.find((f) => f.name === QQ.FEE_CAP_FLAG);
    ok('the switch is listed, off by default', !!reg && reg.default === false);
  }

  console.log('\n5. The CRM and the customer page');
  {
    const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'), 'utf8');
    const browser = (on) => { const w = { NBDFlags: { enabled: (f) => f === 'quickQuoteFeeCap' && on } }; new Function('window', 'module', src)(w, undefined); return w; };
    const note = (on) => { return browser(on).NBDQuickQuote.buildModel({ lines: [{ text: 'Repair', price: '500' }], lead: LEAD }).cardFeeNote; };
    ok('the CRM preview and quote PDF follow the same switch', note(true).includes(RULE) && /a 3% card processing fee/.test(note(false)), note(true));
    const portal = fs.readFileSync(path.join(FN, 'portal.js'), 'utf8');
    ok('the customer page reads the same switch', /feeCap: await require\('\.\/doc-evidence'\)\.flagForUid\(db, PORTAL_NBD_OWNER_UID, \{ flag: QQ\.FEE_CAP_FLAG \}\)/.test(portal));
    ok('no real rate in the code', !/costPctBps\s*[:=]\s*\d/.test(fs.readFileSync(path.join(FN, 'quick-quote.js'), 'utf8') + fs.readFileSync(path.join(FN, 'card-cost.js'), 'utf8')));
  }

  console.log('\n' + '─'.repeat(50) + '\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
