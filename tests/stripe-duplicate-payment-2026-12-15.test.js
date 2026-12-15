/**
 * stripe-duplicate-payment-2026-12-15.test.js: one Stripe payment is counted
 * once, and a duplicate CRM copy can be taken off without touching Stripe.
 *
 * NBD-0181 (Joe, 2026-12-15): one payment intent ($2,472) was logged on two
 * CRM invoices; Total Paid read $5,394 instead of $2,922 ($2,472 + a $450
 * check). Every guard looked only at the invoice being credited.
 *
 *   1. stripe-ledger-logic findCreditedInvoice: a payment already counted on
 *      ANY live invoice of the company is found (paidIntentIds, the ledger's
 *      charge key, or a payments[] entry naming the payment intent); planCredit
 *      now also writes the payment intent to paidIntentIds
 *   2. stripe-ledger.js book() checks every invoice first; the payment link's
 *      own invoice is read even when it is not in the run's context;
 *      stripe.js invoiceWebhook skips a payment already on another invoice
 *   3. stripe-duplicate-entry.js: the plan appends ONE negative entry for the
 *      duplicate (never a delete), recomputes the money in cents, keeps the
 *      idempotency keys, refuses when there is no twin, refuses manual
 *      payments, leaves every other entry (the $450 check) alone; owner only;
 *      dry run by default
 *   4. the NBD-0181 script: dry run by default, picks the ledger copy, stops
 *      when unclear, writes nothing without --apply
 *   5. wiring: callable exported and catalogued, UI button owner-side only
 *
 * Run: node tests/stripe-duplicate-payment-2026-12-15.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const K = require('./lib/src-kit');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}
function throwsMsg(fn) { try { fn(); return ''; } catch (e) { return (e && e.message) || 'threw'; } }
const cents = (v) => Math.round((Number(v) || 0) * 100);

const PI = 'pi_test_dup_0001';
const CH = 'ch_test_dup_0001';
const at = new Date(Date.UTC(2026, 11, 14, 22, 39));
// Invoice A: the payment link's own record (no source).
const invA = () => ({
  id: 'invA', companyId: 'co1', leadId: 'lead1', total: 2922, amountPaid: 2922, balanceDue: 0, status: 'paid',
  paidIntentIds: [PI], stripePaymentIntentId: PI,
  payments: [
    { amount: 450, at: new Date(Date.UTC(2026, 11, 1)), method: 'check', recordedBy: 'u1', paymentId: 'p_check' },
    { amount: 2472, at, method: 'stripe', paymentIntentId: PI },
  ],
});
// Invoice B: the Stripe ledger's copy of the same payment.
const invB = () => ({
  id: 'invB', companyId: 'co1', leadId: 'lead1', total: 2472, amountPaid: 2472, balanceDue: 0, status: 'paid',
  stripeCreditKeys: [CH],
  payments: [{ amount: 2472, at, method: 'stripe', source: 'stripe_ledger', stripeRef: CH, paymentIntentId: PI }],
});

console.log('\n1. findCreditedInvoice / planCredit (functions/stripe-ledger-logic.js)');
const L = require(path.join(ROOT, 'functions/stripe-ledger-logic.js'));
ok('exported', typeof L.findCreditedInvoice === 'function');
ok('found by paidIntentIds', (L.findCreditedInvoice([invA()], { paymentIntentId: PI, key: 'ch_other' }) || {}).invoiceId === 'invA');
ok('found by the ledger charge key', (L.findCreditedInvoice([invB()], { key: CH }) || {}).via === 'stripeCreditKeys');
const legacy = invB(); delete legacy.stripeCreditKeys;
ok('found by a payments[] entry naming the payment intent', (L.findCreditedInvoice([legacy], { paymentIntentId: PI }) || {}).via === 'payments');
ok('a voided invoice does not count', L.findCreditedInvoice([Object.assign(invA(), { status: 'void' })], { paymentIntentId: PI }) === null);
ok('a deleted invoice does not count', L.findCreditedInvoice([Object.assign(invA(), { deleted: true })], { paymentIntentId: PI }) === null);
ok('the invoice being credited is skipped', L.findCreditedInvoice([invA()], { paymentIntentId: PI }, 'invA') === null);
ok('a different payment is not found', L.findCreditedInvoice([invA(), invB()], { paymentIntentId: 'pi_other', key: 'ch_other' }) === null);
const fresh = { id: 'invC', total: 2472, amountPaid: 0, balanceDue: 2472 };
const plan = L.planCredit(fresh, { key: CH, amountCents: 247200, atMs: at.getTime(), method: 'card', paymentIntentId: PI });
ok('planCredit writes the payment intent to paidIntentIds', plan && Array.isArray(plan.intentIds) && plan.intentIds.includes(PI));
ok('planCredit still refuses a payment intent already on the invoice', L.planCredit(invA(), { key: 'ch_x', amountCents: 247200, atMs: at.getTime(), paymentIntentId: PI }) === null);

console.log('\n2. wiring of the guards');
const ledger = read('functions/stripe-ledger.js');
ok('book() checks every invoice of the company before crediting', /L\.findCreditedInvoice\(\[\.\.\.ctx\.invoicesById\.values\(\)\], mv\)/.test(ledger));
ok('the payment link\'s invoice is read even when not loaded', /await hintedInvoice\(ctx, row\.crmInvoiceIdHint\)/.test(ledger));
ok('the webhook checks other invoices inside its transaction and skips', /creditedOnOtherInvoice\(tx, paymentIntent, invoiceId, inv\)[\s\S]{0,200}already_applied_elsewhere/.test(read('functions/stripe.js')));
// Run the webhook's real creditedOnOtherInvoice over a fake Firestore.
const queried = [];
const docsBy = {
  paidIntentIds: [{ id: 'self', data: () => ({ companyId: 'co' }) }, { id: 'voided', data: () => ({ companyId: 'co', status: 'void' }) }, { id: 'otherCo', data: () => ({ companyId: 'zz' }) }],
  stripeCreditKeys: [{ id: 'twin', data: () => ({ companyId: 'co' }) }],
};
const fakeDb = { collection: (c) => ({ where: (field, op, val) => ({ limit: () => ({ c, field, op, val }) }) }) };
const WH = K.loadInVm(['credited'], { getFirestore: () => fakeDb }, { src: { credited: K.sliceFn(K.read('functions/stripe.js'), 'creditedOnOtherInvoice', { unique: true }) } });
const fakeTx = { get: async (q) => { queried.push([q.c, q.field, q.op, q.val]); return { docs: docsBy[q.field] || [] }; } };


console.log('\n3. removing one duplicate (functions/stripe-duplicate-entry.js)');
const D = require(path.join(ROOT, 'functions/stripe-duplicate-entry.js'));
const b = invB();
const p = D.planDuplicateRemoval(b, 0, { others: [invA()], invoiceId: 'invB', by: 'owner1', now: new Date(Date.UTC(2026, 11, 15)) });
ok('finds the twin on the other invoice', p.twin.invoiceId === 'invA' && p.twin.index === 1);
ok('appends one negative entry, never deletes', p.patch.payments.length === 2 && p.patch.payments[0] === b.payments[0]
  && cents(p.patch.payments[1].amount) === -247200 && p.patch.payments[1].reversal === true && p.patch.payments[1].duplicateOf === 'invA');
ok('the negative entry is on the duplicate\'s own date and method', p.patch.payments[1].at === at && p.patch.payments[1].method === 'stripe');
ok('amountPaid, balanceDue, status recomputed', p.patch.amountPaid === 0 && p.patch.balanceDue === 2472 && p.patch.status === 'sent');
ok('idempotency keys are not in the patch (they stay)', !('paidIntentIds' in p.patch) && !('stripeCreditKeys' in p.patch));
ok('refuses when the payment is not anywhere else', /not recorded anywhere else/.test(throwsMsg(() => D.planDuplicateRemoval(invB(), 0, { others: [], invoiceId: 'invB' }))));
ok('refuses a manual payment (the $450 check)', /Only an online/.test(throwsMsg(() => D.planDuplicateRemoval(invA(), 0, { others: [invB()], invoiceId: 'invA' }))));
ok('another company\'s invoice is not a twin', /not recorded anywhere else/.test(throwsMsg(() => D.planDuplicateRemoval(invB(), 0, { others: [], invoiceId: 'invB' }))));
const otherAmount = invA(); otherAmount.payments[1].amount = 100;
ok('a different amount is not a twin', /not recorded anywhere else/.test(throwsMsg(() => D.planDuplicateRemoval(invB(), 0, { others: [otherAmount], invoiceId: 'invB' }))));
// Removing on A instead keeps the $450 check and lands on $450 paid.
const pa = D.planDuplicateRemoval(invA(), 1, { others: [invB()], invoiceId: 'invA', now: new Date() });
ok('on the other invoice: the $450 check is left as is and $450 stays paid', pa.patch.payments[0].amount === 450 && pa.patch.amountPaid === 450 && pa.patch.status === 'partial');
// Both copies on one invoice: the later one is the duplicate.
const same = { id: 'invS', companyId: 'co1', total: 2472, amountPaid: 4944, balanceDue: 0, status: 'paid',
  payments: [{ amount: 2472, at, method: 'stripe', paymentIntentId: PI }, { amount: 2472, at, method: 'stripe', source: 'stripe_ledger', stripeRef: CH, paymentIntentId: PI }] };
const ps = D.planDuplicateRemoval(same, 1, { others: [], invoiceId: 'invS' });
ok('two copies on one invoice: the later one comes off, $2,472 stays paid', ps.twin.index === 0 && ps.patch.amountPaid === 2472 && ps.patch.status === 'paid');
// After removal the duplicate cannot be removed again.
const b2 = Object.assign(invB(), { payments: p.patch.payments, amountPaid: 0 });
ok('a removed copy cannot be removed twice', /already reversed/.test(throwsMsg(() => D.planDuplicateRemoval(b2, 0, { others: [invA()], invoiceId: 'invB' }))));
ok('collected revenue nets it out (sum of payments[])', b2.payments.reduce((a, q) => a + cents(q.amount), 0) === 0);

(async () => {
  {
    const pi = { id: 'pi_1', latest_charge: 'ch_1' };
    const found = await WH.creditedOnOtherInvoice(fakeTx, pi, 'self', { companyId: 'co' });
    ok('the webhook asks for the payment intent and the charge, on invoices', queried.length === 2 && queried[0].join() === 'invoices,paidIntentIds,array-contains,pi_1' && queried[1].join() === 'invoices,stripeCreditKeys,array-contains,ch_1', JSON.stringify(queried));
    ok('it skips itself, a void invoice and another company, and finds the twin', found === 'twin');
    queried.length = 0;
    const none = await WH.creditedOnOtherInvoice(fakeTx, { id: 'pi_2' }, 'self', { companyId: 'co' });
    ok('no charge id: one query, and nothing of the same company found', none === null && queried.length === 1);
  }
  // The callable: owner only, dry run by default.
  const store = { invoices: { invA: invA(), invB: invB() }, companies: { co1: { ownerId: 'owner1' } } };
  const writes = [];
  const docRef = (col, id) => ({
    _col: col, id,
    get: async () => ({ exists: !!(store[col] || {})[id], id, data: () => (store[col] || {})[id] }),
    collection: () => { throw new Error('no subcollections'); },
  });
  const query = (col, filters) => ({
    where: (f, op, v) => query(col, filters.concat([[f, op, v]])),
    limit: () => query(col, filters),
    get: async () => ({ docs: Object.entries(store[col] || {}).filter(([, d]) => filters.every(([f, op, v]) =>
      op === 'array-contains' ? Array.isArray(d[f]) && d[f].includes(v) : d[f] === v))
      .map(([id, d]) => ({ id, data: () => d })) }),
  });
  const db = {
    collection: (col) => Object.assign(query(col, []), { doc: (id) => docRef(col, id) }),
    runTransaction: async (fn) => fn({
      get: (ref) => ref.get(),
      update: (ref, patch) => writes.push(['update', ref._col, ref.id, patch]),
      create: (ref, data) => writes.push(['create', ref._col, ref.id, data]),
    }),
  };
  const args = { invoiceId: 'invB', index: 0, cents: 247200, atMs: at.getTime() };
  const call = (auth, data) => D.handleRemoveDuplicateStripeEntry({ auth, data }, { db, now: new Date() }).then((r) => r, (e) => e);
  const notOwner = await call({ uid: 'rep1', token: { companyId: 'co1', role: 'sales_rep' } }, args);
  ok('a rep is refused', notOwner && notOwner.code === 'permission-denied' && writes.length === 0);
  const dry = await call({ uid: 'owner1', token: { companyId: 'co1', role: 'company_admin' } }, args);
  ok('the owner gets a dry run by default, nothing written', dry && dry.ok === true && dry.dryRun === true && dry.plan.otherInvoiceId === 'invA' && writes.length === 0,
    JSON.stringify(dry && (dry.message || dry)));
  ok('the dry run says what changes', dry.plan && dry.plan.amountPaidBefore === 2472 && dry.plan.amountPaidAfter === 0);
  const live = await call({ uid: 'owner1', token: { companyId: 'co1', role: 'company_admin' } }, Object.assign({ dryRun: false }, args));
  ok('dryRun:false writes the invoice and one audit record', live && live.ok === true && live.dryRun === false
    && writes.length === 2 && writes[0][0] === 'update' && writes[0][2] === 'invB' && writes[1][1] === 'payment_reversals' && writes[1][3].kind === 'duplicate_stripe_entry');
  ok('the other invoice is not written', !writes.some((w) => w[2] === 'invA'));

  console.log('\n4. the NBD-0181 script (scripts/fix-duplicate-stripe-entry-nbd-0181.js)');
  const S = require(path.join(ROOT, 'scripts/fix-duplicate-stripe-entry-nbd-0181.js'));
  const mk = (id, base) => Object.assign(base, { id, payments: base.payments.map((q) => Object.assign({}, q, q.paymentIntentId ? { paymentIntentId: S.PAYMENT_INTENT } : {})) });
  const a = mk(S.INVOICES[0], invA()); a.paidIntentIds = [S.PAYMENT_INTENT]; a.stripePaymentIntentId = S.PAYMENT_INTENT;
  const bb = mk(S.INVOICES[1], invB());
  const c = S.choose([a, bb]);
  ok('the Stripe ledger\'s copy is the one that goes', c.ok && c.removeFrom === S.INVOICES[1] && c.keep === S.INVOICES[0]);
  const neither = mk(S.INVOICES[1], invB()); delete neither.payments[0].source;
  const a2 = Object.assign({}, a); delete a2.stripePaymentIntentId;
  ok('stops when it is not clear which copy is the duplicate', S.choose([a2, neither]).ok === false);
  ok('--keep settles it', S.choose([a2, neither], S.INVOICES[1]).removeFrom === S.INVOICES[0]);
  const sstore = { [S.INVOICES[0]]: a, [S.INVOICES[1]]: bb };
  const swrites = [];
  const sdb = {
    collection: () => ({ doc: (id) => ({ id, get: async () => ({ exists: !!sstore[id], id, data: () => sstore[id] }) }) }),
    runTransaction: async (fn) => fn({ get: (r) => r.get(), update: () => swrites.push('u'), create: () => swrites.push('c') }),
  };
  const r = await S.run([], { db: sdb });
  ok('dry run by default: nothing written', r.ok && r.dryRun === true && swrites.length === 0, r.lines && r.lines.join('\n'));
  ok('dry run shows Total paid $5,394.00 → $2,922.00', r.lines.some((l) => /\$5,394\.00 → \$2,922\.00/.test(l)), r.lines.join('\n'));
  ok('dry run says the $450 check is not touched', r.lines.some((l) => /\$450 check: found, not touched/.test(l)));
  // The script and the callable it uses never load a Stripe client: load both
  // fresh and record every require (the dry run above already ran them).
  const Module = require('module');
  const origRequire = Module.prototype.require;
  const loaded = [];
  Module.prototype.require = function (id) { loaded.push(id); return origRequire.apply(this, arguments); };
  try {
    for (const m of ['scripts/fix-duplicate-stripe-entry-nbd-0181.js', 'functions/stripe-duplicate-entry.js']) {
      const p = require.resolve(path.join(ROOT, m));
      Reflect.deleteProperty(require.cache, p);
      require(p);
    }
  } finally { Module.prototype.require = origRequire; }
  const stripeLoads = loaded.filter((id) => /(^|\/)stripe(\.js)?$/.test(id));
  ok('the script never loads a Stripe client', stripeLoads.length === 0 && loaded.some((id) => /stripe-duplicate-entry/.test(id)), JSON.stringify(stripeLoads));

  console.log('\n5. wiring');
  ok('the callable is exported from index.js', JSON.parse(K.read('functions/function-map.json')).removeDuplicateStripeEntry === './stripe-duplicate-entry');
  // FUNCTIONS_INDEX.md row: checked in customer-dedup-2026-12-15 §4 with the other new callables.
  const ipSrc = read('docs/pro/js/invoice-pipeline.js');
  ok('the button is drawn only for the owner', /\(r\.canRemoveDuplicate && _isCompanyOwner\(\)\)/.test(ipSrc));
  ok('the UI asks the server for a dry run before writing', /dryRun: true[\s\S]{0,1200}dryRun: false/.test(ipSrc));
  const RG = K.loadInVm('docs/pro/js/role-gate.js', {}, { dom: true }).NBDRole;
  ok('a viewer cannot tap it (role-gate)', RG._hideSelectors.includes('[data-ip-action="removeDuplicateStripe"]'));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
