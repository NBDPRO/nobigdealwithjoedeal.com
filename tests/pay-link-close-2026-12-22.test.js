/**
 * tests/pay-link-close-2026-12-22.test.js: an online pay link never outlives
 * what the invoice asks for.
 *
 *  - the invoice trigger (money-paper.js handle) switches the link off when
 *    the invoice is paid another way, voided, removed, not due yet, or paid in
 *    part with no new link made; every company; once per link;
 *  - a link that still fits is left alone, and so is a Stripe invoice;
 *  - when Stripe refuses, the owner is told and nothing else stops;
 *  - the webhook tells the owner when an invoice ends up overpaid;
 *  - the pay page names each credit once.
 *
 * Runs the real modules with an in-memory Firestore and a fake Stripe.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');
const FN = path.join(__dirname, '..', 'functions');

const realLoad = Module._load;
const quiet = { info() {}, warn() {}, error() {} };
Module._load = function (name, ...rest) {
  if (name === 'firebase-functions/v2/firestore') return { onDocumentWritten: (o, h) => Object.assign(h, { __opts: o }) };
  if (name === 'firebase-functions/params') return { defineSecret: (n) => ({ name: n, value: () => 'x' }) };
  if (name === 'firebase-functions/v2') return { logger: quiet };
  if (name === 'firebase-admin/firestore') return { getFirestore: () => null, FieldValue: { serverTimestamp: () => 'TS', delete: () => 'DEL', arrayUnion: (x) => [x] }, Timestamp: {} };
  if (name === 'firebase-admin/storage') return { getStorage: () => null };
  return realLoad.call(this, name, ...rest);
};
const MP = require(path.join(FN, 'money-paper.js'));
const PL = require(path.join(FN, 'pay-link-close.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

function makeDb(inv) {
  const store = { I1: Object.assign({}, inv) };
  const ref = { get: async () => ({ exists: true, data: () => store.I1 }), update: async (p) => Object.assign(store.I1, p) };
  return {
    store,
    collection: () => ({ doc: () => ref }),
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, p) => r.update(p) }),
  };
}
const base = { companyId: 'other-co', userId: 'other-co', createdBy: 'rep1', total: 6000, amountPaid: 0, balanceDue: 6000, status: 'sent',
  stripeInvoiceId: 'plink_1', stripePaymentLink: 'https://buy.stripe.test/1', stripeChargeCents: 600000, stripeChargeKind: 'balance', stripeChargePaidCents: 0 };

/** One invoice write through the trigger. No leadId: only the pay-link step has work to do. */
async function write(after, o) {
  const opt = o || {};
  const db = makeDb(after), calls = [], alerts = [];
  const stripe = () => ({ paymentLinks: { update: async (id, p) => { calls.push([id, p]); if (opt.stripeDown) throw new Error('down'); } } });
  const out = await MP._internal.handle('I1', after, {
    db, stripe, now: () => Date.now(), writePaymentTimeline: async () => null, payLinkAlert: async (a) => alerts.push(a),
  }, 'before' in opt ? opt.before : base);
  return { out, calls, alerts, inv: db.store.I1 };
}
const off = (r) => r.calls.length === 1 && r.calls[0][0] === 'plink_1' && r.calls[0][1].active === false;

(async () => {
  console.log('\nSwitched off');
  const paid = await write(Object.assign({}, base, { status: 'paid', amountPaid: 6000, balanceDue: 0, payments: [{ amount: 6000, method: 'check' }] }));
  ok('paid in full by check', off(paid), paid.calls);
  ok('…and recorded on the invoice', paid.inv.payLinkClosedId === 'plink_1' && paid.inv.payLinkClosedReason === 'paid', paid.inv);
  ok('…and no screen offers it any more', paid.inv.stripePaymentLink === null, paid.inv);
  ok('voided', off(await write(Object.assign({}, base, { status: 'void' }))));
  ok('removed', off(await write(Object.assign({}, base, { deleted: true }))));
  const oh = { total: 30000, depositAmount: 3000, depositPaid: true, amountPaid: 3000, balanceDue: 27000, ohioHold: true, milestoneAmount: 12000, status: 'partial', stripeChargeCents: 300000, stripeChargeKind: 'deposit' };
  ok('Ohio: deposit in by check, the next payment not due yet', off(await write(Object.assign({}, base, oh))));
  ok('part paid and no new link was made', off(await write(Object.assign({}, base, { status: 'partial', amountPaid: 1000, balanceDue: 5000 }))));
  {
    const part = await write(Object.assign({}, base, { status: 'partial', amountPaid: 1000, balanceDue: 5000 }));
    const back = Object.assign({}, part.inv, { amountPaid: 0, balanceDue: 6000 });   // the payment was reversed: the amounts fit again
    const card = require(path.join(FN, 'invoice-charge.js')).portalBalanceCard(back, back.stripePaymentLink, null);
    ok('…and the portal never offers a switched-off link again', card.stripePaymentLink === null && card.linkPending === true, card);
  }
  process.env.NBD_MONEY_PAPER = 'off';
  ok('the paperwork kill switch does not stop it', off(await write(Object.assign({}, base, { status: 'void' }))));
  delete process.env.NBD_MONEY_PAPER;

  console.log('\nLeft alone');
  const none = async (name, inv, o) => { const r = await write(inv, o); ok(name, r.calls.length === 0, r.calls); };
  await none('an unpaid invoice whose link fits', base);
  await none('a new link made after a part payment', Object.assign({}, base, { status: 'partial', amountPaid: 1000, balanceDue: 5000, stripeInvoiceId: 'plink_2', stripeChargeCents: 500000, stripeChargePaidCents: 100000 }));
  await none('a part-paid invoice whose link is from before the stamps', Object.assign({}, base, { status: 'partial', amountPaid: 1000, balanceDue: 5000, stripeChargePaidCents: undefined }));
  await none('a Stripe invoice (closed out elsewhere)', Object.assign({}, base, { status: 'paid', amountPaid: 6000, balanceDue: 0, stripeInvoiceId: 'in_1' }));
  await none('no link at all', Object.assign({}, base, { status: 'paid', amountPaid: 6000, balanceDue: 0, stripeInvoiceId: null }));
  await none('already switched off (the trigger re-fires on its own write)', Object.assign({}, base, { status: 'void', payLinkClosedId: 'plink_1' }));

  console.log('\nStripe is down');
  const down = await write(Object.assign({}, base, { status: 'void' }), { stripeDown: true });
  ok('the owner is told which link', down.alerts.length === 1 && down.alerts[0].linkId === 'plink_1', down.alerts);
  ok('nothing is recorded, so a later write tries again', !down.inv.payLinkClosedId);
  ok('the rest of the trigger still ran', down.out && down.out.payLink && down.out.payLink.closed === false, down.out);
  ok('the email names the link and what to do', /plink_1/.test(PL.closeFailedEmail({ invoiceId: 'I1', linkId: 'plink_1', reason: 'void' }).body));

  // The webhook's credit step and the pay page's description, cut from stripe.js and run.
  const src = fs.readFileSync(path.join(FN, 'stripe.js'), 'utf8');
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  console.log('\nThe webhook');
  {
    const a = src.indexOf('const invSnap = await tx.get(invRef);'), b = src.indexOf('          });\n', src.indexOf('return { credited: true', a));
    const run = new AsyncFn('tx', 'invRef', 'metadata', 'claimedUserId', 'paymentIntent', 'invoiceId', 'creditedOnOtherInvoice', 'FieldValue', src.slice(a, b));
    const pay = (inv, dollars) => run({ get: async () => ({ exists: true, data: () => inv }), update() {} }, {}, {}, undefined,
      { id: 'pi_1', amount_received: dollars * 100 }, 'I1', async () => null, { serverTimestamp: () => 0, arrayUnion: (x) => x });
    ok('a second full payment is reported as $6,000 over', (await pay({ total: 6000, amountPaid: 6000, createdBy: 'rep1' }, 6000)).overpaid === 6000);
    ok('a normal payoff is not', (await pay({ total: 6000, amountPaid: 1000 }, 5000)).overpaid === 0);
    ok('an invoice with no total is not', (await pay({ amountPaid: 0 }, 5000)).overpaid === 0);
  }
  console.log('\nThe pay page');
  {
    const a = src.indexOf('const _after = [];'), b = src.indexOf('chargeLineItems = [{', a);
    const says = new Function('creditCents', 'roundDownCents', 'discountCents', 'amountPaidCents', src.slice(a, b) + 'return _after.join(" and ");');
    ok('a deposit credit is named once', says(600000, 0, 0, 0) === '$6000.00 deposit credited', says(600000, 0, 0, 0));
    ok('a member discount is not called a deposit', says(8000, 0, 8000, 0) === '$80.00 discount', says(8000, 0, 8000, 0));
  }

  console.log('\nVoid in the CRM');
  {
    const w = {}; new Function('window', 'module', fs.readFileSync(path.join(__dirname, '..', 'docs', 'pro', 'js', 'invoice-void.js'), 'utf8'))(w, undefined);
    const V = w.NBDInvoiceVoid || Object.values(w).find((x) => x && x.voidBlockedReason);
    ok('an invoice with our own pay link can be voided', V && V.voidBlockedReason(base) === '', V && V.voidBlockedReason(base));
    ok('one billed through a Stripe invoice cannot', V && /Stripe/.test(V.voidBlockedReason(Object.assign({}, base, { stripeInvoiceId: 'in_1', stripeHostedUrl: 'https://x' }))));
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
