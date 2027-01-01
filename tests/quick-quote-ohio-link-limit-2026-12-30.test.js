/**
 * quick-quote-ohio-link-limit-2026-12-30.test.js
 *
 * Joe 2026-12-30: "Yes to both" (draft a 10% limit on Quick Quote card links for
 * Ohio jobs over $25,000). No more than 10% may be taken before work begins on
 * such a job (ORC 4722.04), and the printed terms follow that (#3930), but the
 * full price was still offered as a card link. Lincoln's rule: refuse a link
 * above 10%, wherever a link is listed, made, sent or paid, and refuse when the
 * state is not known.
 *
 * Every name, address and price here is made up. Zero deps.
 * Run: node tests/quick-quote-ohio-link-limit-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const K = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..'), FN = path.join(ROOT, 'functions');
const QQ = require(path.join(FN, 'quick-quote-logic.js'));
const Quote = require(path.join(FN, 'quick-quote.js'));
const Pay = require(path.join(FN, 'quick-quote-pay.js'));
const t = K.suite('Quick Quote card links: 10% at most on an Ohio job over $25,000');
const ok = t.ok;

const LIMIT = 'This Ohio job is over $25,000. A payment link before work begins can be no more than 10%.';
const WITH_OPTION = 'With the option, this Ohio job is over $25,000. A payment link before work begins can be no more than 10%.';
const NO_STATE = 'This job is over $25,000 and the property’s state isn’t clear, so it gets no payment link. Check the property address, state and ZIP.';
const NBD = QQ.NBD_OWNER_UID, ALL = ['deposit', 'base', 'withOption'];
const OH = '1 Test St, Dayton, OH 45402', KY = '1 Test St, Florence, KY 41042', IN = '1 Test St, Lawrenceburg, IN 47025', NONE = '1 Test St';
const lead = (address, over) => Object.assign({ firstName: 'Pat', lastName: 'Sample', address, jobType: 'cash', email: 'qq-test@example.com', userId: NBD, companyId: NBD }, over);
const CALLER = { uid: NBD, companyId: NBD, role: 'admin', email_verified: true };
const input = (price, option, over) => Object.assign({ lines: [{ text: 'New roof', price: String(price) }], options: option ? [{ text: 'Gutters', price: String(option) }] : [] }, over);
const plans = (price, address, option, over) => { const m = QQ.buildModel(input(price, option, Object.assign({ lead: lead(address) }, over))); return ALL.map((c) => Quote.linkPlan(m, c, false, null)); };
const amounts = (p) => p.map((x) => (x.ok ? x.amountCents : x.reason));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const merge = (a, b) => { const o = Object.assign({}, a); for (const k of Object.keys(b)) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o; };

function world(price, l, option) {
  const docs = {
    'estimates/q1': Object.assign({ userId: NBD, companyId: NBD, leadId: 'L1' }, QQ.toEstimateRecord(QQ.buildModel(input(price, option, { lead: l, number: 'Q1' })))),
    'leads/L1': l, ['feature_flags/' + NBD]: { quickQuoteFeeCap: false },
  };
  const calls = [], sent = [];
  const get = async (p) => ({ exists: !!docs[p], data: () => docs[p] });
  const set = async (p, v) => { docs[p] = merge(docs[p] || {}, v); };
  const deps = {
    docs, calls, sent, env: {}, now: () => 1798500000000, logger: { info() {}, warn() {}, error() {} }, bucket: null,
    db: { collection: () => ({ get: async () => ({ docs: [] }) }), doc: (p) => ({ path: p, get: () => get(p), set: (v) => set(p, v) }), runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, v) => set(r.path, v) }) },
    KyLaw: require(path.join(FN, 'ky-insurance-law.js')),
    isPlatformTenant: () => true, SendGuard: { callerCanAccessLead: () => true, leadIsDoNotContact: () => false },
    stripeKey: () => 'sk_' + 'test_abc', isValidEmail: () => true, rateLimit: async () => {}, serverTimestamp: () => 'TS',
    MessagingControls: { guardEmail: async (_d, msg) => ({ send: true, msg }) }, resendRejected: () => false, logEmail: async () => {},
    renderPdf: async () => new Uint8Array(4),
    resend: () => ({ emails: { send: async (m) => { sent.push(m); return { data: { id: 'em_1' } }; } } }),
    stripe: () => ({ checkout: { sessions: { create: async (p) => { calls.push(p); return { id: 'cs_1', status: 'open', livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_1' }; }, retrieve: async () => ({ status: 'open' }), expire: async () => ({}) } } }),
  };
  deps.act = (body) => Quote.handle(deps, CALLER, Object.assign({ quoteId: 'q1' }, body));
  deps.fail = async (body) => { try { await deps.act(body); return { code: '', message: '' }; } catch (e) { return { code: e.code, message: e.message }; } };
  deps.page = (method, card) => Pay.handlePay(deps, { method, path: new URL(docs['estimates/q1'].quickQuote.paymentLink.url).pathname, query: {}, body: { card } });
  deps.reprice = (p, o) => { docs['estimates/q1'].quickQuote.lines = [{ text: 'New roof', cents: p }]; if (o) docs['estimates/q1'].quickQuote.options = [{ text: 'Gutters', cents: o }]; };
  return deps;
}
const words = (html) => html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/&#39;/g, '\'');

(async () => {
  t.section('Which amounts a link may carry');
  ok('Ohio $30,000: the $3,000.00 deposit, never the full price', same(amounts(plans(30000, OH)), [300000, 'OHIO_LIMIT', 'NO_OPTION']), amounts(plans(30000, OH)));
  ok('…with a $1,000 option, not the $31,000.00 either', same(amounts(plans(30000, OH, 1000)), [300000, 'OHIO_LIMIT', 'OHIO_LIMIT']), amounts(plans(30000, OH, 1000)));
  ok('…the same on an insurance job', same(amounts(plans(30000, OH, 1000, { insurance: true })), [300000, 'OHIO_LIMIT', 'OHIO_LIMIT']), amounts(plans(30000, OH, 1000, { insurance: true })));
  ok('$24,000 with a $1,000.01 option: no $12,000.00 link while the option is open', same(amounts(plans(24000, OH, 1000.01)), ['OHIO_LIMIT', 'OHIO_LIMIT', 'OHIO_LIMIT']), amounts(plans(24000, OH, 1000.01)));
  ok('…with a $1,000.00 option it is $25,000.00 at most, so nothing changes', same(amounts(plans(24000, OH, 1000)), [1200000, 2400000, 2500000]));
  ok('$25,000.00 is not over $25,000; one cent more is', same(amounts(plans(25000, OH)), [1250000, 2500000, 'NO_OPTION']) && same(amounts(plans('25000.01', OH)), [250000, 'OHIO_LIMIT', 'NO_OPTION']), amounts(plans('25000.01', OH)));
  ok('sales tax counts toward the price', amounts(plans(24500, OH, 0, { taxOn: true, taxPct: '7' }))[1] === 'OHIO_LIMIT');
  ok('no state on a job over $25,000: no link at all, deposit included', same(amounts(plans(30000, NONE)), ['STATE_UNKNOWN', 'STATE_UNKNOWN', 'STATE_UNKNOWN']) && amounts(plans(24000, NONE, 1000.01))[0] === 'STATE_UNKNOWN', amounts(plans(30000, NONE)));
  ok('one part says Ohio and another says Kentucky or Indiana: not clear, so no link', [lead(OH, { state: 'KY' }), lead('1 Test St, Dayton, OH 41042'), lead('1 Test St, Florence, KY 45402'), lead(KY, { state: 'Ohio' }), lead(OH, { state: 'IN' }), lead('1 Test St', { state: 'IN', zip: '45402' })]
    .every((l) => { const m = QQ.buildModel(input(30000, 0, { lead: l })); return ['deposit', 'base'].every((c) => QQ.paymentLinkPlan(m.totals, m.terms, c, false).reason === 'STATE_UNKNOWN'); }));
  ok('control: Kentucky, Indiana and smaller jobs keep every choice', same(amounts(plans(30000, KY, 1000)), [1500000, 3000000, 3100000]) && same(amounts(plans(30000, IN)), [1500000, 3000000, 'NO_OPTION']) && same(amounts(plans(9000, NONE)), [450000, 900000, 'NO_OPTION']));
  {
    const m = QQ.buildModel(input(30000, 0, { lead: lead(KY) }));
    ok('a caller that leaves out the state check gets no link over $25,000', QQ.paymentLinkPlan(m.totals, { kind: m.terms.kind, depositCents: m.terms.depositCents }, 'base', false).reason === 'STATE_UNKNOWN' && QQ.paymentLinkPlan(m.totals, m.terms, 'base', false).ok);
  }

  t.section('Listing, making, sending and paying');
  {
    const d = world(30000, lead(OH), 1000), p = await d.act({ action: 'preview' });
    ok('the send screen lists the deposit only, and says why', same(p.linkChoices.map((c) => c.choice), ['deposit']) && p.linkLimit === LIMIT, [p.linkChoices, p.linkLimit]);
    const bad = await d.fail({ action: 'link', choice: 'base' });
    ok('asking for the full price anyway is refused in those words, and nothing is saved', bad.code === 'link_limit' && bad.message === LIMIT && !d.docs['estimates/q1'].quickQuote.paymentLink, bad);
    const made = await d.act({ action: 'link', choice: 'deposit' });
    ok('the $3,000.00 deposit link is made, sent and opens', made.paymentLink.amountCents === 300000 && (await d.act({ action: 'send', includeLink: true })).ok === true && d.sent.length === 1 && (await d.page('GET')).status === 200);
  }
  {
    // A link made on a small job, then the price or the address changes.
    const d = world(24000, lead(OH)); await d.act({ action: 'link', choice: 'deposit' });
    ok('control: the $12,000.00 deposit link on a $24,000 job works', (await d.page('GET')).status === 200);
    d.reprice(2400000, 100001);
    const s = await d.fail({ action: 'send', includeLink: true }), p = await d.act({ action: 'preview' });
    ok('an option added later stops the old link from being sent', s.code === 'link_limit' && s.message === WITH_OPTION + ' Nothing was sent.' && d.sent.length === 0, s);
    ok('…the send screen drops it and says why', p.paymentLink === null && p.linkChoices.length === 0 && p.linkLimit === WITH_OPTION, p.linkLimit);
    const g = await d.page('GET'), post = await d.page('POST', 'credit');
    ok('…and it takes no payment: the page says why and offers no other way to pay it early', g.status === 409 && post.status === 409 && d.calls.length === 0 && words(g.html).includes(WITH_OPTION) && /Nothing was charged/.test(words(g.html)) && !/Zelle|<form/.test(g.html), words(g.html));
    ok('the quote still goes out without the link', (await d.act({ action: 'send' })).ok === true);
  }
  {
    const d = world(30000, lead(KY)); await d.act({ action: 'link', choice: 'base' });
    d.docs['leads/L1'] = lead(NONE);
    const s = await d.fail({ action: 'send', includeLink: true }), g = await d.page('GET');
    ok('the state comes off the record: the old link is not sent or paid', s.code === 'link_limit' && s.message === NO_STATE + ' Nothing was sent.' && g.status === 409, s);
    ok('…and the customer is not told to fix our records', !/property/.test(words(g.html)) && /Nothing was charged/.test(words(g.html)), words(g.html));
  }

  t.section('The screen');
  {
    ok('both copies of the quote logic are the same file', fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote-logic.js'), 'utf8') === fs.readFileSync(path.join(FN, 'quick-quote-logic.js'), 'utf8'));
    // The real send screen, fed by the real server answer.
    const show = async (price, option, mode) => {
      const answer = await world(price, lead(OH), option).act({ action: 'preview' });
      if (mode) answer.linkMode = mode;
      const dom = K.makeDom(), W = { _customerId: 'L1', _currentLead: lead(OH), _customerPhotos: [], nbdModal: { open() {}, close() {} }, NBDJurisdiction: require(path.join(ROOT, 'docs/pro/js/ky-insurance-law.js')), NBDDepositRule: require(path.join(ROOT, 'docs/pro/js/deposit-rule.js')),
        NBDQuickQuote: QQ, _userClaims: { companyId: NBD }, db: {}, auth: { currentUser: { uid: NBD, getIdToken: async () => 'x' } }, serverTimestamp: () => 'TS',
        collection: () => 'c', doc: () => ({ id: 'q1' }), getDocs: async () => ({ forEach() {} }), setDoc: async () => {}, updateDoc: async () => {} };
      vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'docs/pro/js/quick-quote.js'), 'utf8'), { window: W, document: dom.document, location: { hostname: 'x' }, console, setTimeout, clearTimeout,
        fetch: async () => ({ ok: true, status: 200, json: async () => answer }) });
      await W.openQuickQuote({ type: 'quick_quote', id: 'q1', quickQuote: { lines: [{ text: 'New roof', cents: price * 100 }], options: option ? [{ text: 'Gutters', cents: Math.round(option * 100) }] : [] } });
      K.fire(dom, dom.document.getElementById('qqSaveSend'), 'click');
      for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
      const all = dom.document.getElementById('qqBody');
      return { text: all.textContent, choices: answer.linkChoices.length };
    };
    const big = await show(30000), opt = await show(24000, 1000.01), small = await show(9000);
    ok('the send screen shows the deposit link and why the full price is not there', big.text.includes('Make test card link') && big.text.includes(LIMIT), big.text);
    ok('…with nothing to pick, it still says why', !opt.text.includes('Make test card link') && opt.text.includes(WITH_OPTION), opt.text);
    ok('…and a small job shows neither line', small.text.includes('Make test card link') && !/no more than 10%/.test(small.text), small.text);
    const off = await show(30000, 0, { allowed: false, livemode: true, reason: 'live_links_off' });
    ok('while live links are off, only that is said', /live Quick Quote links are off/.test(off.text) && !off.text.includes(LIMIT), off.text);
  }
  t.done();
})().catch((e) => { console.error(e); process.exit(1); });
