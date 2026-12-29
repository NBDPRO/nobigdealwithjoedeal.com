/**
 * tests/pay-link-every-invoice-2026-12-22.test.js: any unpaid invoice with
 * something due now can get its online pay link from the CRM.
 *
 *  1. The invoice screen offers Create Payment Link when something is due and
 *     no link can take it; never on a paid, void, held-back or $0 invoice, one
 *     billed elsewhere, or one with a bank payment on its way.
 *  2. One tap makes one link, two quick taps make one link, and the link
 *     charges what is due now. Nothing is made or sent without a tap.
 *  3. A refusal is shown on the invoice in plain words.
 *  4. Send Invoice says when there is no working link, makes it in one tap, or
 *     sends without one when the rep says so.
 *  5. The customer page opens an unpaid invoice, and an unpaid invoice with
 *     our own link can still be voided.
 *
 * Runs the real modules with made-up data; every sender and Stripe is a fake.
 * Run: node tests/pay-link-every-invoice-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const PRO = path.join(ROOT, 'docs', 'pro', 'js');
const J = require(path.join(PRO, 'ky-insurance-law.js'));
const DR = require(path.join(PRO, 'deposit-rule.js'));
const GATE = require(path.join(ROOT, 'functions', 'pay-agreement-gate-logic.js'));
const KYG = require(path.join(ROOT, 'functions', 'ky-pay-link-gate-logic.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}
console.error = () => {}; console.warn = () => {};
const OWNER = '1phDvAVXHSg82wDLegAbQFq14Ci1';   // the platform tenant (invoice-pipeline.js _canCollectOnline)
const lead = { id: 'L1', userId: OWNER, companyId: OWNER, firstName: 'Test', address: '12 Main St, Milford, OH 45150', jobType: 'cash' };
const items = (n) => [{ description: 'Roof', quantity: 1, unitPrice: n, total: n }];
const inv = (o) => Object.assign({ leadId: 'L1', companyId: OWNER, createdBy: OWNER, status: 'draft', items: items(6000), total: 6000, amountPaid: 0, balanceDue: 6000,
  customerEmail: 'a@example.test', customerPhone: '5135550142', terms: 'Net 7.', createdAt: new Date('2026-12-22T15:00:00Z'), stripeInvoiceId: null, stripePaymentLink: null }, o);
const deposit = (o) => inv(Object.assign({ depositAmount: 3000, autoDraft: { kind: 'deposit_on_sign' } }, o));
const final = (o) => inv(Object.assign({ kind: 'final', autoDraft: { kind: 'final_on_install' } }, o));
const LINK = { stripeInvoiceId: 'plink_1', stripePaymentLink: 'https://buy.stripe.test/1' };
const stamped = (cents, paid, kind) => Object.assign({}, LINK, { stripeChargeCents: cents, stripeChargePaidCents: paid || 0, stripeChargeKind: kind || 'balance' });

// ── a page: made-up Firestore, a server that answers like stripe.js, a small DOM ──
function node() {
  const n = { style: {}, dataset: {}, kids: {}, _html: '', textContent: '', disabled: false, focused: 0,
    classList: { add() {}, remove() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, appendChild() {}, remove() {}, focus() { n.focused++; } };
  Object.defineProperty(n, 'innerHTML', { get: () => n._html, set: (v) => { n._html = String(v); n.kids = {}; } });
  n.querySelector = (s) => n.querySelectorAll(s)[0] || null;
  n.querySelectorAll = (s) => {
    if (n.kids[s]) return n.kids[s];
    const re = s[0] === '#' ? new RegExp('<\\w+[^>]*id="' + s.slice(1) + '"[^>]*>', 'g')
      : s[0] === '.' ? new RegExp('<\\w+[^>]*class="[^"]*' + s.slice(1) + '[^"]*"[^>]*>([^<]*)', 'g') : new RegExp('<' + s + '[^>]*>([^<]*)', 'g');
    return (n.kids[s] = [...n._html.matchAll(re)].map((m) => {
      const k = node(); const d = /data-method="(\w+)"/.exec(m[0]); if (d) k.dataset.method = d[1];
      k.textContent = m[1] || ''; k.disabled = / disabled/.test(m[0]); return k;
    }));
  };
  return n;
}
function page(doc, o) {
  o = o || {};
  const store = { 'invoices/i1': Object.assign({}, doc), 'leads/L1': Object.assign({}, lead, o.lead) };
  const out = { store, sms: [], emails: [], toasts: [], minted: [], made: [], inv: () => store['invoices/i1'] };
  const host = node(); host.dataset.ipInv = 'i1';
  const W = {
    _db: {}, _leads: [store['leads/L1']], _user: { uid: OWNER }, _userClaims: o.claims || { companyId: OWNER }, __nbdInvoiceLockTimeoutMs: 5,
    _auth: { currentUser: { uid: OWNER, getIdToken: async () => 'tok' } },
    collection: () => ({}), doc: (_d, c, id) => ({ path: c + '/' + id, id }),
    getDoc: async (r) => { if (o.slow) await new Promise((res) => setTimeout(res, o.slow)); return { exists: () => !!store[r.path], data: () => Object.assign({}, store[r.path]) }; },
    updateDoc: async (r, p) => { store[r.path] = Object.assign({}, store[r.path], p); },
    NBDComms: { sendSMS: async (m) => { out.sms.push(m); return { success: true }; }, sendEmail: async (m) => { out.emails.push(m); return { success: true }; } },
    NBDJurisdiction: J, NBDDepositRule: DR,
    showToast: (m, k) => out.toasts.push([String(m), k]),
    document: { head: node(), body: { appendChild: (e) => out.made.push(e) }, createElement: node, addEventListener() {}, removeEventListener() {},
      querySelectorAll: () => [], contains: () => true,
      getElementById: (id) => (id === 'nbd-inv-detail-host' ? host : null) },
    // stripe.js: refuse in its own words, or charge what is due now and stamp the invoice.
    fetch: async (url, opts) => {
      const id = JSON.parse(opts.body).invoiceId;
      out.minted.push([url.split('/').pop(), id]);
      if (o.offline) throw new TypeError('Failed to fetch');
      if (o.refuse) return { ok: false, status: 409, json: async () => { if (o.refuse === 'html') throw new SyntaxError('Unexpected token <'); return o.refuse; } };
      const due = DR.chargeDueNow(store['invoices/' + id]);
      Object.assign(store['invoices/' + id], { stripeChargeCents: due.chargeCents, stripeChargeKind: due.kind, stripeChargePaidCents: Math.round((store['invoices/' + id].amountPaid || 0) * 100) });
      return { ok: true, json: async () => ({ url: 'https://buy.stripe.test/new' + out.minted.length, paymentLinkId: 'plink_new' + out.minted.length, chargedCents: due.chargeCents }) };
    },
    console: { log() {}, info() {}, warn() {}, error() {} }, Date, JSON, Math, Promise, Object, Array, String, Number, Error, TypeError, RegExp, Boolean, Set, Map, Intl, isNaN, parseFloat, parseInt, setTimeout, clearTimeout,
  };
  W.window = W;
  vm.createContext(W);
  vm.runInContext(fs.readFileSync(path.join(PRO, 'invoice-pipeline.js'), 'utf8'), W, { filename: 'invoice-pipeline.js' });
  out.IP = W.InvoicePipeline; out.host = host; out.W = W;
  out.screen = async () => { await out.IP.renderInvoiceDetail('nbd-inv-detail-host', 'i1'); return host.innerHTML; };
  out.sheet = async () => {
    out.IP.sendInvoiceUI('i1');
    const el = out.made[out.made.length - 1];
    await wait();
    return { el, note: () => (el.querySelector('#nbd-send-link') || node()), make: () => (el.querySelector('#nbd-send-link') || node()).querySelector('button'), btn: (m) => el.querySelectorAll('.nbd-send-method').find((b) => b.dataset.method === m) };
  };
  return out;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms || 15));
const CREATE = /data-ip-action="createPayLink"/, COPY = /data-ip-action="copyStripeLink"/;

(async () => {
  console.log('\n1. where the button shows');
  {
    const at = async (doc, o) => page(doc, o).screen();
    ok('a server-made deposit draft', CREATE.test(await at(deposit())));
    ok('a server-made final draft', CREATE.test(await at(final())));
    ok('a sent invoice with no link', CREATE.test(await at(inv({ status: 'sent' }))));
    ok('a part-paid invoice with no link', CREATE.test(await at(deposit({ status: 'partial', depositPaid: true, amountPaid: 3000, balanceDue: 3000 }))));
    const live = await at(deposit(stamped(300000, 0, 'deposit')));
    ok('a link that charges what is due: Copy Payment Link and Send, no Create', !CREATE.test(live) && COPY.test(live) && /data-ip-action="sendInvoice"/.test(live));
    ok('an older link with no stamps still counts as a link', !CREATE.test(await at(inv(Object.assign({ status: 'sent' }, LINK)))));
    const stale = await at(inv(stamped(450000)));
    ok('a link that asks for another amount: Create, and the old one is not offered', CREATE.test(stale) && !COPY.test(stale));
    ok('a link that was switched off, on a draft too', CREATE.test(await at(inv(Object.assign({ payLinkClosedId: 'plink_1' }, LINK)))));
    const never = {
      paid: inv({ status: 'paid', amountPaid: 6000, balanceDue: 0 }), void: inv({ status: 'void' }), cancelled: inv({ status: 'cancelled' }), deleted: inv({ status: 'sent', deleted: true }),
      'zero due': inv({ total: 0, balanceDue: 0, items: [] }), 'waiting on the carrier': inv({ awaitingCarrierNumbers: true, kyInsuranceHold: true }),
      'Ohio, next payment not released': inv({ status: 'partial', ohioHold: true, depositAmount: 600, depositPaid: true, amountPaid: 600, balanceDue: 5400, milestoneAmount: 2400 }),
      'billed outside the CRM': inv({ status: 'sent', source: 'external' }), 'a Stripe invoice': inv({ status: 'sent', source: 'stripe', stripeHostedUrl: 'https://invoice.stripe.test/1' }),
      'a bank payment on its way': inv({ status: 'sent', achPending: { paymentIntentId: 'pi_1', amountCents: 600000 } }),
    };
    for (const k of Object.keys(never)) ok('never: ' + k, !CREATE.test(await at(never[k])));
    ok('never for a view-only login', !CREATE.test(await at(inv(), { claims: { companyId: OWNER, role: 'viewer' } })));
    ok('never at a company that cannot take online payments yet; the Connect Stripe note says why', await (async () => {
      const p = page(inv(), { claims: { companyId: 'co2' } }); p.W._user.uid = 'u2'; const h = await p.screen(); return !CREATE.test(h) && /data-ip-connect-note/.test(h);
    })());
    const quiet = page(deposit()); await quiet.screen();
    ok('opening the screen makes no link and sends nothing', quiet.minted.length === 0 && !quiet.sms.length && !quiet.emails.length);
  }

  console.log('\n2. one tap, one link');
  {
    const p = page(deposit());
    await Promise.all([p.IP.createPayLinkUI('i1'), p.IP.createPayLinkUI('i1')]);
    ok('two quick taps make one link', p.minted.length === 1 && p.minted[0][0] === 'createStripePaymentLink', p.minted);
    ok('it charges the deposit, and the invoice carries it', p.inv().stripeChargeCents === 300000 && p.inv().stripePaymentLink === 'https://buy.stripe.test/new1' && p.inv().status === 'draft', p.inv());
    await p.IP.createPayLinkUI('i1');
    ok('a tap on another device\'s stale screen reuses the link that is there', p.minted.length === 1, p.minted);
    const h = await p.screen();
    ok('then the screen offers Copy Payment Link', COPY.test(h) && !CREATE.test(h));
    ok('nothing was sent to the customer', !p.sms.length && !p.emails.length);
  }

  console.log('\n3. a refusal is in plain words, on the invoice');
  {
    const why = async (doc, o) => { const p = page(doc, o); await p.IP.createPayLinkUI('i1'); await wait(); p.said = (p.toasts[0] || [''])[0]; return p; };
    // The first render after the tap carries the reason (showInvoiceDetailModal renders into the same host).
    const p1 = page(deposit(), { refuse: { error: GATE.MSG.noContract, code: 'NO_SIGNED_AGREEMENT' } });
    await p1.IP.createPayLinkUI('i1'); await wait();
    ok('no signed agreement: the server\'s own sentence stays on the screen', /data-ip-link-refused role="alert"/.test(p1.host.innerHTML) && /until the customer signs the agreement/.test(p1.host.innerHTML) && CREATE.test(p1.host.innerHTML) && !p1.inv().stripePaymentLink, p1.host.innerHTML.slice(-900));
    ok('…and is gone the next time the invoice is opened', !/data-ip-link-refused/.test(await p1.screen()));
    const ky = { address: '1 Elm St, Covington, KY 41011', jobType: 'insurance' };
    const held = await why(inv({ kyInsuranceHold: true }), { lead: ky, refuse: { error: 'KY_CANCELLATION_WINDOW', message: J.MSG.payLinkHeld } });
    ok('Kentucky window: the Kentucky sentence, never a code', held.said === J.MSG.payLinkHeld && !/KY_CANCELLATION_WINDOW/.test(held.host.innerHTML), held.toasts);
    const unread = await why(inv(), { refuse: { error: 'KY_CANCELLATION_WINDOW', message: KYG.LEAD_UNREADABLE_MESSAGE } });
    ok('customer record could not be read: that reason, not the Kentucky-window one', unread.said === KYG.LEAD_UNREADABLE_MESSAGE, unread.toasts);
    const noStripe = await why(inv(), { refuse: { error: 'ONLINE_PAYMENTS_UNAVAILABLE', message: 'Online card payment isn\'t available for your account yet.' } });
    ok('payouts not ready: a sentence, never the code', /isn't available for your account yet/.test(noStripe.said) && !/ONLINE_PAYMENTS/.test(noStripe.said), noStripe.toasts);
    const line = await why(inv(), { refuse: { error: 'Line item amount out of allowed range' } });
    ok('a line too small or large: says to check the lines', /too small or too large to pay online/.test(line.said), line.toasts);
    const sum = await why(inv(), { refuse: { error: 'Invoice total does not reconcile; refusing to create payment link' } });
    ok('lines that do not add up: says so', /do not add up to its total/.test(sum.said), sum.toasts);
    for (const [k, o] of [['no connection', { offline: true }], ['a server error', { refuse: { error: 'Failed to create payment link' } }], ['an answer that is not JSON', { refuse: 'html' }]]) {
      const p = await why(inv(), o);
      ok(k + ': "could not be made just now", try again', /could not be made just now\. Nothing was charged\. Try again/.test(p.said), p.toasts);
    }
  }

  console.log('\n4. Send Invoice');
  {
    const p = page(deposit());
    const s = await p.sheet();
    ok('no working link: it says so, and email / text say they go without one', /no working pay link/.test(s.note().innerHTML)
      && s.btn('email').textContent === '📧 Email without a pay link' && s.btn('sms').textContent === '💬 Text without a pay link' && /Portal/.test(s.btn('portal').textContent), s.note().innerHTML);
    ok('opening it makes nothing', p.minted.length === 0);
    const tap = s.make().onclick();
    ok('while it is being made the choices wait', s.make().disabled && s.btn('email').disabled);
    await tap;
    ok('one tap makes it; the buttons go back to their own words', p.minted.length === 1 && s.btn('email').textContent === '📧 Send via Email' && !s.btn('email').disabled && !s.make() && /Pay link ready/.test(s.note().innerHTML), s.note().innerHTML);
    ok('still nothing sent; the next choice has the focus', !p.emails.length && !p.sms.length && s.btn('email').focused === 1);
    await s.btn('sms').onclick();
    ok('the text then carries that link, for the deposit', p.sms.length === 1 && /https:\/\/buy\.stripe\.test\/new1/.test(p.sms[0].message) && p.minted.length === 1, p.sms);

    const q = page(final()); const t = await q.sheet();
    await t.btn('email').onclick();
    ok('"without a pay link" is honoured: sent, no link made', q.emails.length === 1 && q.minted.length === 0 && !/buy\.stripe/.test(q.emails[0].html) && q.inv().status === 'sent', q.toasts);

    const r = page(deposit(), { refuse: { error: GATE.MSG.noContract, code: 'NO_SIGNED_AGREEMENT' } }); const u = await r.sheet();
    await u.make().onclick();
    ok('refused: the reason, and both choices are still there', /until the customer signs the agreement/.test(u.note().innerHTML) && !!u.make() && /without a pay link/.test(u.btn('email').textContent) && !u.btn('email').disabled, u.note().innerHTML);

    const f = page(deposit(), { slow: 10 }); f.IP.sendInvoiceUI('i1');
    const el = f.made[0]; await el.querySelectorAll('.nbd-send-method')[0].onclick();
    ok('tapped before the link was checked: it asks instead of sending', !f.emails.length && /no working pay link/.test(el.querySelector('#nbd-send-link').innerHTML));

    const has = page(deposit(stamped(300000, 0, 'deposit'))); const h = await has.sheet();
    ok('control: a working link leaves the screen as it was', h.note().innerHTML === '' && h.btn('email').textContent === '📧 Send via Email');
    await h.btn('email').onclick();
    ok('…and it goes out with that link', has.emails.length === 1 && has.emails[0].html.indexOf('https://buy.stripe.test/1') !== -1 && has.minted.length === 0);

    // A balance send whose old link was used up.
    const bal = Object.assign({ status: 'partial', depositPaid: true, amountPaid: 3000, balanceDue: 3000, payLinkClosedId: 'plink_1' }, stamped(300000, 0, 'deposit'));
    const b1 = page(deposit(bal)); const v = await b1.sheet();
    await v.btn('sms').onclick();
    ok('balance, "without a pay link": no link is made', b1.sms.length === 1 && b1.minted.length === 0 && !/buy\.stripe/.test(b1.sms[0].message), b1.sms);
    const b2 = page(deposit(bal)); const w = await b2.sheet();
    await w.make().onclick(); await w.btn('sms').onclick();
    ok('balance, link made here: that same link goes out, not a second one', b2.minted.length === 1 && /\/new1/.test(b2.sms[0].message), b2.minted);
    const b3 = page(deposit(Object.assign({}, bal, { payLinkClosedId: null, stripeChargeCents: null })), { refuse: { error: GATE.MSG.unreadable } }); const x = await b3.sheet();
    await x.btn('sms').onclick();
    ok('a link that could not be refreshed on the way out: the toast says it went without one, and why', b3.sms.length === 1 && !/buy\.stripe/.test(b3.sms[0].message)
      && b3.toasts.some(([m]) => /sent without a pay link\. No payment link: the signed agreement could not be checked/.test(m)), b3.toasts);

    const sent = page(inv({ status: 'sent' })); const y = await sent.sheet();
    ok('an invoice already sent (it cannot be sent twice) is not asked about here', y.note().innerHTML === '');
  }

  console.log('\n5. the customer page');
  {
    const src = fs.readFileSync(path.join(PRO, 'customer-tasks-ui.js'), 'utf8').replace(/\r\n/g, '\n');
    const a = src.indexOf('window.loadInvoices = async function'); const fn = src.slice(a, src.indexOf('\n};\n', a) + 3);
    const card = async (docs) => {
      const el = node();
      const ctx = { console, document: { getElementById: (id) => (id === 'invoiceList' ? el : node()) }, window: {} };
      Object.assign(ctx.window, { auth: { currentUser: { uid: OWNER } }, db: {}, _userClaims: {}, collection: () => ({}), query: () => ({}), where: () => ({}),
        getDocs: async () => ({ docs: docs.map((d) => ({ id: d.id, data: () => Object.assign({}, d) })) }), nbdTitleCount: () => {}, NBDJurisdiction: J, _currentLead: lead, _customerId: 'L1' });
      vm.createContext(ctx); vm.runInContext(fn, ctx); await ctx.window.loadInvoices('L1');
      return el.innerHTML;
    };
    const opens = (h, id) => new RegExp('NBDCustomerInvoices\\.review" data-arg="' + id + '"').test(h);
    const h = await card([final({ id: 'fin' }), inv({ id: 'snt', status: 'sent' }), inv({ id: 'pd', status: 'paid', amountPaid: 6000, balanceDue: 0 }), inv({ id: 'ext', status: 'sent', source: 'external' })]);
    ok('a final draft and a sent invoice open; a paid or outside one has no Open invoice', opens(h, 'fin') && opens(h, 'snt') && !opens(h, 'pd') && !opens(h, 'ext'), h.slice(0, 600));
    const l = await card([inv(Object.assign({ id: 'lnk', status: 'sent' }, LINK)), inv(Object.assign({ id: 'used', status: 'sent', payLinkClosedId: 'plink_1' }, LINK)), inv(Object.assign({ id: 'str', status: 'sent' }, LINK, { stripeInvoiceId: 'in_1' }))]);
    const voids = (id) => new RegExp('voidInvoice" data-arg="' + id + '"').test(l);
    ok('our own pay link does not take Void away (the server switches it off); a Stripe invoice still does', voids('lnk') && !voids('str'));
    ok('a used-up link is not offered as Pay', (l.match(/class="doc-btn">Pay</g) || []).length === 2, (l.match(/class="doc-btn">Pay</g) || []).length);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.log(e && e.stack); process.exit(1); });
