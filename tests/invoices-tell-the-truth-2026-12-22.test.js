/**
 * tests/invoices-tell-the-truth-2026-12-22.test.js: what the CRM and the
 * thank-you page say about an invoice is what is true.
 *
 *  1. The portal choice in Send Invoice copies the customer's portal link and
 *     says nothing was sent; a draft leaves 'draft' only after the copy worked.
 *  2. A reminder says "was due" / "overdue" only when the invoice is past due;
 *     an invoice that asks for nothing yet is never overdue.
 *  3. A bank payment that fails marks its single-use pay link closed: no
 *     screen offers it again, and the invoice offers Create Payment Link.
 *  4. NBD invoices billed by pay link (or by no link) get a number when made
 *     and a filed NBD-500 when they go out. Nothing old is touched.
 *  5. The amount a balance email / text / reminder names is the amount the pay
 *     link charges (one rule, deposit-rule.js chargeDueNow).
 *  6. invoice-success: honest about bank payments, and a way back.
 *
 * Runs the real modules with made-up data; every sender and Stripe is a fake.
 * Run: node tests/invoices-tell-the-truth-2026-12-22.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const PRO = path.join(ROOT, 'docs', 'pro');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : '')); }
}

const realLoad = Module._load;
const quiet = { info() {}, warn() {}, error() {} };
Module._load = function (name, ...rest) {
  if (name === 'firebase-functions/v2/firestore') return { onDocumentWritten: (o, h) => Object.assign(h, { __opts: o }) };
  if (name === 'firebase-functions/params') return { defineSecret: (n) => ({ name: n, value: () => 'x' }) };
  if (name === 'firebase-functions/v2') return { logger: quiet };
  if (name === 'firebase-admin/firestore') return { getFirestore: () => null, FieldValue: { serverTimestamp: () => 'TS' } };
  if (name === 'firebase-admin/storage') return { getStorage: () => null };
  return realLoad.call(this, name, ...rest);
};
const MP = require(path.join(FN, 'money-paper.js'));
const MPL = require(path.join(FN, 'money-paper-logic.js'));
Module._load = realLoad;
const ACH = require(path.join(FN, 'ach-payments.js'));
const IC = require(path.join(FN, 'invoice-charge.js'));
const OVL = require(path.join(FN, 'invoice-overdue-logic.js'));
const J = require(path.join(PRO, 'js', 'ky-insurance-law.js'));
const DR = require(path.join(PRO, 'js', 'deposit-rule.js'));
const REM = require(path.join(PRO, 'js', 'invoice-reminder.js'));
const IP = require(path.join(PRO, 'js', 'invoice-pipeline.js'));
const OWNER = MP._internal.OWNER;
const DAY = 86400000;
console.error = () => {};   // sendInvoice logs the refusals this file asks for
console.warn = () => {};

const lead = { id: 'L1', userId: OWNER, companyId: OWNER, firstName: 'Test', address: '12 Main St, Milford, OH 45150', jobType: 'insurance' };
// An Ohio insurance job: 10% at signing, a second payment when work begins.
const ohio = (o) => Object.assign({ leadId: 'L1', companyId: OWNER, status: 'partial', items: [{ description: 'Roof', quantity: 1, unitPrice: 20000, total: 20000 }],
  total: 20000, depositAmount: 2000, depositPaid: true, amountPaid: 2000, balanceDue: 18000, ohioHold: true, milestoneAmount: 8000, milestoneReleased: true,
  customerPhone: '5135550142', customerEmail: 'a@example.test', terms: 'Net 7.', stripeInvoiceId: 'plink_old', stripePaymentLink: 'https://buy.stripe.test/old' }, o || {});

function browser(inv, extra) {
  const store = { 'invoices/i1': Object.assign({}, inv), 'leads/L1': Object.assign({}, lead) };
  const out = { store, sms: [], emails: [], toasts: [], copied: [], shares: [], minted: [] };
  const apply = (r, p) => { store[r.path] = Object.assign({}, store[r.path], p); };
  const W = {
    _db: { fake: true }, db: { fake: true }, _leads: [lead], _userClaims: { companyId: OWNER }, _user: { uid: OWNER }, __nbdInvoiceLockTimeoutMs: 5,
    _auth: { currentUser: { uid: OWNER, getIdToken: async () => 'tok' } },
    collection: () => ({}),
    doc: (_db, c, id) => ({ path: c + '/' + id, id }),
    getDoc: async (r) => ({ exists: () => !!store[r.path], data: () => Object.assign({}, store[r.path]) }),
    updateDoc: async (r, p) => apply(r, p),
    writeBatch: () => { const w = []; return { update: (r, p) => w.push([r, p]), commit: async () => w.forEach(([r, p]) => apply(r, p)) }; },
    arrayUnion: (x) => [x],
    NBDComms: { sendSMS: async (m) => { out.sms.push(m); return { success: true }; }, sendEmail: async (m) => { out.emails.push(m); return { success: true }; } },
    NBDJurisdiction: J, NBDDepositRule: DR,
    PortalLinkHelpers: { resolveUrl: async (id) => 'https://example.test/pro/portal.html?token=tok_' + id, recordShare: (id, via) => out.shares.push([id, via]) },
  };
  Object.assign(W, extra || {});
  global.window = W;
  global.showToast = W.showToast = (m, t) => out.toasts.push([String(m), t]);
  Object.defineProperty(global, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t) => { if (out.noClipboard) throw new Error('denied'); out.copied.push(t); } } } });
  // The server's own rule decides what the fake link charges.
  global.fetch = async (_url, opts) => {
    const id = JSON.parse(opts.body).invoiceId;
    const due = IC.chargeDueNow(store['invoices/' + id]);
    out.minted.push(due.chargeCents);
    return { ok: true, json: async () => ({ url: 'https://buy.stripe.test/new', paymentLinkId: 'plink_new', chargedCents: due.chargeCents }) };
  };
  return out;
}
const attempt = async (fn) => { try { return { r: await fn() }; } catch (e) { return { err: String(e && e.message) }; } };

// ── in-memory Firestore for the invoice trigger ────────────────────────────
function makeDb(seed) {
  const store = new Map(Object.entries(seed));
  const setPath = (o, k, v) => { const p = k.split('.'); let c = o; for (const x of p.slice(0, -1)) { if (!c[x] || typeof c[x] !== 'object') c[x] = {}; c = c[x]; } c[p[p.length - 1]] = v; };
  const ref = (p) => ({
    path: p,
    get: async () => ({ exists: store.has(p), id: p.split('/').pop(), data: () => structuredClone(store.get(p)) }),
    set: async (d, o) => { store.set(p, o && o.merge ? Object.assign({}, store.get(p), d) : d); },
    update: async (d) => { const c = structuredClone(store.get(p)); for (const k of Object.keys(d)) setPath(c, k, d[k]); store.set(p, c); },
    create: async (d) => { store.set(p, d); },
    collection: (c) => col(p + '/' + c),
  });
  const q = { where: () => q, limit: () => q, get: async () => ({ docs: [], empty: true }) };
  const col = (c) => Object.assign({ doc: (id) => ref(c + '/' + id) }, q);
  return { store, collection: col, doc: ref, runTransaction: (fn) => fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o), update: (r, d) => r.update(d), create: (r, d) => r.create(d) }) };
}
const T0 = new Date('2026-12-22T15:00:00Z').getTime();
function trigger(db) {
  const seen = [], files = [];
  const deps = {
    db, stripe: () => ({ paymentLinks: { update: async () => {} } }), now: () => T0, qr: async () => null,
    bucket: { file: (p) => ({ save: async () => { files.push(p); } }) },
    render: async (kind, payload) => { seen.push(payload); return Buffer.from('%PDF'); },
    writePaymentTimeline: async () => null, recordJobEvent: async () => ({}), loadLeadInvoices: async () => [], payLinkAlert: async () => {},
  };
  // One write, then the trigger's own re-fires until nothing changes.
  const write = async (patch) => {
    const before = db.store.has('invoices/I1') ? structuredClone(db.store.get('invoices/I1')) : null;
    db.store.set('invoices/I1', Object.assign({}, before, patch));
    let b = before; const outs = [];
    for (let i = 0; i < 6; i++) {
      const a = structuredClone(db.store.get('invoices/I1'));
      if (b && JSON.stringify(a) === JSON.stringify(b)) break;
      outs.push(await MP._internal.handle('I1', a, deps, b));
      b = a;
    }
    return outs;
  };
  return { write, seen, files, inv: () => db.store.get('invoices/I1'), docs: () => [...db.store.keys()].filter((k) => k.startsWith('leads/L1/documents/')) };
}

(async () => {
  console.log('\n1. the portal choice copies a link and says so');
  {
    const draft = { leadId: 'L1', status: 'draft', total: 500, balanceDue: 500, items: [] };
    const B = browser(draft);
    const a = await attempt(() => IP.sendInvoice('i1', 'portal'));
    ok('the customer\'s portal link is on the clipboard, nothing is emailed or texted',
      B.copied.length === 1 && /portal\.html\?token=tok_L1$/.test(B.copied[0]) && !B.sms.length && !B.emails.length, B.copied);
    ok('it answers "copied", not "sent"', !!(a.r && a.r.copied === true && a.r.nowOnPortal === true), a);
    ok('the draft now shows on the portal, and the share is recorded as a copy',
      B.store['invoices/i1'].status === 'sent' && JSON.stringify(B.shares) === '[["L1","copy"]]', B.store['invoices/i1'].status);

    const C = browser(draft, { PortalLinkHelpers: { resolveUrl: async () => { throw new Error('offline'); } } });
    const c = await attempt(() => IP.sendInvoice('i1', 'portal'));
    ok('no link could be made: an error, and the invoice is still a draft', !!c.err && C.store['invoices/i1'].status === 'draft', C.store['invoices/i1'].status);

    const D = browser(Object.assign({}, draft, { status: 'sent' })); D.noClipboard = true;
    let shown = null;
    global.window.nbdPrompt = async (_m, v) => { shown = v; return null; };
    const d = await attempt(() => IP.sendInvoice('i1', 'portal'));
    ok('the clipboard is refused: the link is shown to copy by hand; closing that is not a share', !!shown && !!d.err && D.shares.length === 0, d);
    const E = browser(Object.assign({}, draft, { status: 'paid' }));
    const e = await attempt(() => IP.sendInvoice('i1', 'portal'));
    ok('a sent or paid invoice can be shared again and keeps its status', !!(e.r && e.r.copied) && E.store['invoices/i1'].status === 'paid', e);

    // The words the rep sees, through the real dialog.
    const F = browser(draft);
    const btns = ['email', 'sms', 'portal'].map((m) => ({ dataset: { method: m } }));
    let html = '';
    const el = () => ({ style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, removeEventListener() {}, remove() {}, setAttribute() {},
      set innerHTML(v) { html += v; }, querySelector: () => ({}), querySelectorAll: (s) => (s === '.nbd-send-method' ? btns : []) });
    global.document = { createElement: el, getElementById: () => null, body: { appendChild() {} }, addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] };
    global.window.document = global.document;
    IP.sendInvoiceUI('i1');
    await btns[2].onclick();
    ok('the button says Copy, and the toast says nothing was sent', /Copy Customer Portal Link/.test(html) && !/Share Customer Portal Link/.test(html)
      && F.toasts.length === 1 && /copied\. Nothing was sent/.test(F.toasts[0][0]), F.toasts);
    delete global.document;
  }

  console.log('\n2. "due" and "overdue" only when they are');
  {
    const now = new Date(T0);
    const opts = { company: 'Test Co', now, holdFn: (l, i, n) => J.payLinkHold(l, i, n) };
    const inv = (o) => Object.assign({ status: 'sent', total: 900, balanceDue: 900, customerName: 'Test P', invoiceNumber: 'NBD-2026-1222-0001' }, o);
    const ahead = REM.buildReminder(inv({ dueDate: new Date(T0 + 5 * DAY) }), lead, opts);
    ok('due in five days: "is due", never "was due"', / is due Dec 27\./.test(ahead.text) && !/was due/.test(ahead.text) && ahead.allowed, ahead.text);
    const late = REM.buildReminder(inv({ dueDate: new Date(T0 - 5 * DAY) }), lead, opts);
    ok('past due: "was due"; the invoice\'s own number is named', /invoice NBD-2026-1222-0001 for \$900\.00 was due Dec 17\./.test(late.text) && late.daysPastDue === 5, late.text);
    ok('no due date: "is still open"', /is still open\./.test(REM.buildReminder(inv(), lead, opts).text));

    const held = ohio({ milestoneReleased: false, dueDate: new Date(T0 - 20 * DAY) });
    ok('Ohio, second payment not released: not overdue, and no reminder', J.invoiceOverdue(held, lead, now).overdue === false
      && REM.buildReminder(held, lead, opts).allowed === false, REM.buildReminder(held, lead, opts).text);
    ok('...so the daily overdue task is not made either', OVL.decideOverdue(Object.assign({ id: 'x' }, held), lead, T0).due === false);
    ok('waiting on the carrier\'s numbers: not overdue', J.invoiceOverdue(inv({ awaitingCarrierNumbers: true, dueDate: new Date(T0 - 20 * DAY) }), lead, now).overdue === false);
    const rel = J.invoiceOverdue(ohio({ dueDate: new Date(T0 - 20 * DAY), milestoneReleasedAt: new Date(T0 - 2 * DAY) }), lead, now);
    ok('released two days ago: overdue counts from the release', rel.days === 2, rel);
    ok('control: an unpaid deposit past its date is still overdue', J.invoiceOverdue(ohio({ depositPaid: false, amountPaid: 0, milestoneReleased: false, dueDate: new Date(T0 - 3 * DAY) }), lead, now).days === 3);

    // The sheet's own heading, through open().
    async function sheet(dueDate) {
      let html = '';
      const doc = { createElement: () => ({ setAttribute() {}, style: {}, addEventListener() {}, set innerHTML(v) { html = v; } }), body: { appendChild() {} }, getElementById: () => null };
      const win = { document: doc, showToast() {}, db: {}, doc: () => ({}), getDoc: async () => ({ exists: () => true, data: () => inv({ leadId: 'L1', dueDate }) }),
        _leads: [lead], NBDJurisdiction: J, NBDDepositRule: DR };
      win.window = win;
      vm.runInNewContext(read('docs/pro/js/invoice-reminder.js'), { window: win, document: doc, console, Date, Math, Object, String, Number, Array, Promise, Intl });
      await win.NBDInvoiceReminder.open('i1');
      return html;
    }
    ok('the reminder sheet never says "0d overdue"', /Not overdue yet/.test(await sheet(new Date(Date.now() + 5 * DAY))) && /No due date/.test(await sheet(null))
      && /3d overdue/.test(await sheet(new Date(Date.now() - 3 * DAY))));
  }

  console.log('\n3. a failed bank payment closes its pay link');
  {
    const pi = { id: 'pi_1', amount: 600000 };
    const sent = { total: 6000, amountPaid: 0, balanceDue: 6000, status: 'sent', payments: [], stripeInvoiceId: 'plink_A', stripePaymentLink: 'https://buy.stripe.test/A',
      stripeChargeCents: 600000, stripeChargeKind: 'balance', stripeChargePaidCents: 0 };
    const pending = Object.assign({}, sent, ACH.achPendingPatch(pi, T0, sent));
    const failed = Object.assign({}, pending, ACH.planAchRevert(pending, { paymentIntentId: 'pi_1' }, T0).patch);
    const card = IC.portalBalanceCard(failed, failed.stripePaymentLink, null);
    ok('the balance is open again and the portal does not offer the used link', failed.achPending === null && card.amountCents === 600000 && card.stripePaymentLink === null, card);
    const r = REM.buildReminder(failed, lead, { now: new Date(T0) });
    ok('a reminder does not carry it', !/buy\.stripe\.test\/A/.test(r.text), r.text);
    ok('neither does Copy Payment Link or an email', (await IP.homeownerPayUrl(failed, { J })) === '');
    const moved = Object.assign({}, pending, { stripeInvoiceId: 'plink_B', stripePaymentLink: 'https://buy.stripe.test/B' });
    ok('a newer link made meanwhile stays open', !('payLinkClosedId' in ACH.planAchRevert(moved, { paymentIntentId: 'pi_1' }, T0).patch));
    const hosted = Object.assign({}, pending, { stripeInvoiceId: 'in_1' });
    ok('a Stripe invoice stays payable, so it is not closed', !('payLinkClosedId' in ACH.planAchRevert(hosted, { paymentIntentId: 'pi_1' }, T0).patch));
    const credited = Object.assign({}, sent, { status: 'paid', amountPaid: 6000, balanceDue: 0, stripePaymentLink: null, payLinkClosedId: 'plink_A', payLinkClosedReason: 'paid',
      payments: [{ amount: 6000, method: 'stripe', paymentIntentId: 'pi_1' }] });
    const back = ACH.planAchRevert(credited, { paymentIntentId: 'pi_1' }, T0).patch;
    ok('already recorded as paid, then returned: owed again, and the reason is the bank payment', back.balanceDue === 6000 && back.payLinkClosedReason === 'bank_payment_failed', back);

    // The contractor is told, once, and told what to do.
    const mails = [];
    const db = makeDb({ 'invoices/I1': Object.assign({ createdBy: 'rep1' }, pending) });
    await ACH.handleAchEvent(db, { type: 'payment_intent.payment_failed', data: { object: Object.assign({ metadata: { invoiceId: 'I1' }, payment_method_types: ['us_bank_account'] }, pi) } },
      { now: () => T0, alert: async (m) => mails.push(m) });
    ok('the owner\'s alert says to make a new link', mails.length === 1 && /Create Payment Link/.test(mails[0].emailBody), mails[0] && mails[0].emailBody);

    // The invoice screen offers it.
    async function screen(inv) {
      browser(inv);
      const box = { innerHTML: '' };
      global.document = { getElementById: (id) => (id === 'host' ? box : { }), createElement: () => ({}), head: { appendChild() {} } };
      await IP.renderInvoiceDetail('host', 'i1');
      delete global.document;
      return box.innerHTML;
    }
    const h = await screen(Object.assign({ items: [], createdAt: new Date(T0) }, failed));
    ok('the invoice screen says what happened and offers Create Payment Link, not the used link',
      /data-ip-bank-failed/.test(h) && /data-ip-action="createPayLink"/.test(h) && !/data-ip-action="copyStripeLink"/.test(h), h.slice(-1500));
    ok('no due date reads as words, not 1969', /No due date/.test(h) && !/19(69|70)/.test(h));
    const live = await screen(Object.assign({ items: [], createdAt: new Date(T0) }, sent));
    ok('control: a live link still offers Copy Payment Link', /data-ip-action="copyStripeLink"/.test(live) && !/data-ip-bank-failed/.test(live));
  }

  console.log('\n4. NBD invoices are numbered and filed');
  {
    const base = { leadId: 'L1', companyId: OWNER, createdBy: OWNER, status: 'draft', total: 6000, amountPaid: 0, balanceDue: 6000, items: [{ description: 'Roof', quantity: 1, unitPrice: 6000, total: 6000 }], payments: [] };
    const db = makeDb({ 'leads/L1': lead });
    const t = trigger(db);
    await t.write(base);
    ok('a new draft gets its number, and no document yet', t.inv().invoiceNumber === 'NBD-2026-1222-0001' && t.docs().length === 0, t.inv().invoiceNumber);
    await t.write({ stripeInvoiceId: 'plink_1', stripePaymentLink: 'https://buy.stripe.test/1' });
    ok('a pay link on the draft: still nothing filed (it has not gone out)', t.docs().length === 0);
    await t.write({ status: 'sending', sendingPriorStatus: 'draft' });
    await t.write({ status: 'sent', sendingPriorStatus: null });
    ok('sent: one NBD-500, under the invoice\'s own number, with its pay link', JSON.stringify(t.docs()) === '["leads/L1/documents/NBD-2026-1222-0001"]'
      && t.files.length === 1 && t.seen[0].payUrl === 'https://buy.stripe.test/1' && t.seen[0].invoice.number === 'NBD-2026-1222-0001', t.docs());
    await t.write({ notes: 'x' });
    ok('a later edit files nothing more', t.docs().length === 1);
    await t.write({ status: 'partial', amountPaid: 1000, balanceDue: 5000, stripeInvoiceId: 'plink_2', stripePaymentLink: 'https://buy.stripe.test/2' });
    const p2 = t.seen[1] || { invoice: {} };
    ok('a new link for the new balance: a fresh document, the same invoice number', t.docs().length === 2 && p2.invoice.number === 'NBD-2026-1222-0001' && p2.balanceDue === 5000
      && p2.payUrl === 'https://buy.stripe.test/2' && t.inv().invoiceNumber === 'NBD-2026-1222-0001', t.docs());

    const n = trigger(makeDb({ 'leads/L1': lead }));
    await n.write(base);
    await n.write({ status: 'sent' });
    ok('sent with no pay link (check / Zelle): filed too, and its cover names no pay button', n.docs().length === 1 && n.seen[0].payUrl === null && !/button/.test(n.seen[0].coverSub));

    const old = Object.assign({}, base, { status: 'sent', stripeInvoiceId: 'plink_9', stripePaymentLink: 'https://buy.stripe.test/9' });
    const o = trigger(makeDb({ 'leads/L1': lead, 'invoices/I1': old }));
    await o.write({ notes: 'edited' });
    ok('an invoice sent before this change is left alone', !o.inv().invoiceNumber && o.docs().length === 0);
    const x = trigger(makeDb({ 'leads/L1': Object.assign({}, lead, { companyId: 'co2', userId: 'co2' }) }));
    await x.write(Object.assign({}, base, { companyId: 'co2' }));
    await x.write({ status: 'sent' });
    ok('another company\'s invoice: no number, no document', !x.inv().invoiceNumber && x.docs().length === 0);
    const s = trigger(makeDb({ 'leads/L1': lead }));
    await s.write(Object.assign({}, base, { status: 'sent', source: 'external', externalNumber: 'A-1' }));
    ok('a linked outside invoice keeps its own number', !s.inv().invoiceNumber);

    const taken = trigger(makeDb({ 'leads/L1': lead, 'leads/L1/documents/NBD-2026-1222-0077': { name: 'Receipt' } }));
    await taken.write(Object.assign({}, base, { invoiceNumber: 'NBD-2026-1222-0077' }));
    await taken.write({ status: 'sent' });
    ok('a filed record with that id is never written over', taken.docs().length === 2 && taken.docs().indexOf('leads/L1/documents/NBD-2026-1222-0001') !== -1, taken.docs());

    const dep = MPL.invoicePayload(Object.assign({}, base, { status: 'sent', depositAmount: 3000, stripeInvoiceId: 'plink_1', stripePaymentLink: 'https://buy.stripe.test/1' }), lead, 'X', T0, null);
    ok('the PDF names what its pay button charges when that is less than the balance', dep.dueNow === 3000 && dep.balanceDue === 6000, dep.dueNow);
  }

  console.log('\n5. the message names what the link charges (Ohio insurance job, second payment)');
  {
    const S = browser(ohio());
    const s = await attempt(() => IP.sendInvoice('i1', 'sms'));
    ok('text: $8,000.00, the amount the new link charges, not the $18,000.00 balance', !s.err && S.minted[0] === 800000 && /payment of \$8,000\.00 due now/.test(S.sms[0].message)
      && !/18,000/.test(S.sms[0].message) && /buy\.stripe\.test\/new/.test(S.sms[0].message), S.sms[0] || s);
    const M = browser(ohio());
    await attempt(() => IP.sendInvoice('i1', 'email'));
    const mail = M.emails[0] || { subject: '', html: '' };
    const dueRow = (/data-due-now>[\s\S]*?<td>([^<]+)<\/td>/.exec(mail.html) || [])[1];
    ok('email: subject and "Due now" say $8,000.00', /^Payment due \$8,000\.00/.test(mail.subject) && dueRow === '$8,000.00', [mail.subject, dueRow]);
    ok('reminder: the same figure', /invoice [^ ]* ?for \$8,000\.00/.test(REM.buildReminder(ohio({ dueDate: new Date(T0) }), lead, { now: new Date(T0) }).text));
    const H = browser(ohio({ milestoneReleased: false }));
    const h = await attempt(() => IP.sendInvoice('i1', 'sms'));
    ok('second payment not released: nothing is sent, and the rep is told why', H.sms.length === 0 && /nothing is due until you release/.test(h.err || '') && H.store['invoices/i1'].status === 'partial', h);
    const P = browser(ohio({ depositPaid: false, amountPaid: 500, balanceDue: 19500 }));
    await attempt(() => IP.sendInvoice('i1', 'sms'));
    ok('part of the deposit paid: the rest of the deposit', /payment of \$1,500\.00 due now/.test((P.sms[0] || {}).message || ''), P.sms[0]);
    const B = browser(ohio({ amountPaid: 10000, balanceDue: 10000 }));
    await attempt(() => IP.sendInvoice('i1', 'sms'));
    ok('control: once both are paid, the remaining balance as before', /remaining balance of \$10,000\.00/.test((B.sms[0] || {}).message || ''), B.sms[0]);
    ok('one rule: the server exports the browser\'s function, and the two files are the same',
      IC.chargeDueNow === require(path.join(FN, 'deposit-rule.js')).chargeDueNow && read('functions/deposit-rule.js') === read('docs/pro/js/deposit-rule.js'));
  }

  console.log('\n6. invoice-success');
  {
    const page = read('docs/pro/invoice-success.html');
    ok('says a bank payment is still processing', /bank payment is still processing/i.test(page));
    ok('names no company', !/No Big Deal|NBD|Joe|420-7382|jd@|info@/i.test(page.slice(page.indexOf('<body>'))));
    const run = (stored) => {
      const el = { refValue: {}, refLine: { style: {} }, backLink: { hidden: true } };
      const ls = { v: stored, getItem() { return this.v; }, removeItem() { this.v = null; } };
      vm.runInNewContext(read('docs/pro/js/pages/invoice-success.js'), { window: { location: { search: '' } }, document: { getElementById: (i) => el[i] }, URLSearchParams, localStorage: ls, JSON, Date, String, Number });
      return { href: el.backLink.hidden ? null : el.backLink.href, left: ls.v };
    };
    const u = '/pro/portal.html?token=abcDEF123_-x';
    const good = run(JSON.stringify({ u, t: Date.now() - 60000 }));
    ok('links back to the portal the homeowner paid from, and forgets it', good.href === u && good.left === null, good);
    ok('not after two hours, not to any other address, not with nothing stored',
      run(JSON.stringify({ u, t: Date.now() - 3 * 3600000 })).href === null && run(JSON.stringify({ u: 'https://evil.test/', t: Date.now() })).href === null
      && run(JSON.stringify({ u: '//evil.test/pro/portal.html?token=abcDEF123', t: Date.now() })).href === null && run(null).href === null && run('junk').href === null);
    ok('and words that work without it', /open the link your contractor sent you/.test(page));
    // The portal leaves that address when Pay is tapped.
    const src = read('docs/pro/js/portal.js');
    const a = src.indexOf('  function _expectPayment() {');
    const box = {};
    vm.runInNewContext('var _payWatchUntil, PAY_WATCH_MS = 1, _pollTimer = null; function getToken() { return "abcDEF123_-x"; }\n' + src.slice(a, src.indexOf('\n  }\n', a) + 4) + '\n_expectPayment();',
      { localStorage: { setItem: (k, v) => { box[k] = v; } }, Date, JSON, encodeURIComponent });
    ok('the portal leaves its address when Pay is tapped', run(box.nbdPortalReturn || null).href === u, box);
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.log(e); process.exit(1); });
