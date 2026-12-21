/**
 * tests/stripe-ledger-ingest-2026-09-29.test.js
 *
 * The Stripe ledger's orchestration (functions/stripe-ledger.js) against an
 * in-memory Firestore and a fake Stripe account: what gets written where,
 * that nothing is ever counted twice (webhook retry, nightly reconcile,
 * backfill, a payment Jo already marked paid by hand), and that a dry run
 * writes nothing. The matching rules themselves are covered by
 * stripe-ledger-logic-2026-09-29.test.js. Synthetic data only.
 *
 * Run: node tests/stripe-ledger-ingest-2026-09-29.test.js
 */
'use strict';

const path = require('path');
process.env.NBD_OWNER_UID = 'OWNER';
const ledger = require(path.join(__dirname, '..', 'functions', 'stripe-ledger.js'));
const { _internal: X } = ledger;
const U = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'stripe-ledger-ui-logic.js'));

let passed = 0, failed = 0;
const fails = [];
function ok(label, cond, detail) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; fails.push(label); }
}

// ── a small in-memory Firestore ─────────────────────────────────────────
function makeDb(seed) {
  const cols = new Map();
  let auto = 0;
  const col = (name) => { if (!cols.has(name)) cols.set(name, new Map()); return cols.get(name); };
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v, (k, x) => (x instanceof Date ? { __d: x.getTime() } : x)), (k, x) => (x && x.__d !== undefined ? new Date(x.__d) : x)));
  function ref(name, id) {
    return {
      id,
      _col: name,
      async get() { const d = col(name).get(id); return { id, exists: !!d, data: () => clone(d), ref: ref(name, id) }; },
      async set(data, opts) { const prev = col(name).get(id); col(name).set(id, opts && opts.merge && prev ? Object.assign(clone(prev), clone(data)) : clone(data)); },
      async update(patch) { const prev = col(name).get(id); if (!prev) throw new Error('no doc ' + name + '/' + id); col(name).set(id, Object.assign(clone(prev), clone(patch))); },
    };
  }
  function query(name, filters) {
    return {
      where(f, op, v) { return query(name, filters.concat([[f, v]])); },
      async get() {
        const docs = [...col(name).entries()].filter(([, d]) => filters.every(([f, v]) => d[f] === v)).map(([id]) => ({ id, ref: ref(name, id), data: () => clone(col(name).get(id)) }));
        return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
      },
    };
  }
  const db = {
    collection(name) { return Object.assign(query(name, []), { doc: (id) => ref(name, id || ('auto' + (++auto))) }); },
    async runTransaction(fn) {
      const tx = { get: (r) => r.get(), set: (r, d, o) => { tx._ops.push(() => r.set(d, o)); }, update: (r, p) => { tx._ops.push(() => r.update(p)); }, _ops: [] };
      const out = await fn(tx);
      for (const op of tx._ops) await op();
      return out;
    },
    _dump: (name) => [...col(name).entries()].map(([id, d]) => Object.assign({ id }, clone(d))),
    _count: () => [...cols.values()].reduce((n, m) => n + m.size, 0),
  };
  for (const [name, docs] of Object.entries(seed || {})) for (const d of docs) col(name).set(d.id, clone(d));
  return db;
}

// ── a fake Stripe account ────────────────────────────────────────────────
function makeStripe(objs) {
  const byId = new Map();
  const all = (kind) => (objs[kind] || []);
  for (const k of Object.keys(objs)) for (const o of objs[k]) byId.set(o.id, o);
  const iter = (arr) => ({ [Symbol.asyncIterator]: async function* () { for (const x of arr) yield x; } });
  return {
    charges: { retrieve: async (id) => byId.get(id), list: () => iter(all('charges')) },
    invoices: { retrieve: async (id) => byId.get(id), list: () => iter(all('invoices')) },
    refunds: { retrieve: async (id) => byId.get(id), list: (q) => (q && q.charge ? Promise.resolve({ data: all('refunds').filter((r) => r.charge === q.charge) }) : iter(all('refunds'))) },
    disputes: { list: () => iter(all('disputes')) },
    payouts: { list: () => iter(all('payouts')) },
    balance: { retrieve: async () => ({ available: [{ currency: 'usd', amount: 100 }], pending: [] }) },
  };
}

const DAY = 86400;
const T0 = 1789600000; // mid-Sep 2026 (seconds)
function charge(id, amount, customer, extra) {
  return Object.assign({
    id, object: 'charge', status: 'succeeded', amount, amount_captured: amount, amount_refunded: 0, created: T0,
    balance_transaction: { fee: Math.round(amount * 0.029) + 30, net: amount - (Math.round(amount * 0.029) + 30) },
    payment_intent: { id: 'pi_' + id, metadata: {} }, invoice: null, metadata: {},
    payment_method_details: { type: 'card', card: { brand: 'visa', last4: '4242' } },
    customer, billing_details: {}, receipt_url: 'https://pay.stripe.test/' + id,
  }, extra || {});
}
const cust = (id, name, email, phone, line1) => ({ id, object: 'customer', name, email, phone, address: line1 ? { line1 } : null, metadata: {} });
function stripeInvoice(id, total, customer, extra) {
  return Object.assign({
    id, object: 'invoice', status: 'paid', billing_reason: 'manual', subscription: null, total, subtotal: total, amount_paid: total,
    created: T0 - DAY, number: 'ZZQA-' + id, custom_fields: [{ name: 'Invoice No.', value: 'NBD-2026-0917-' + id.toUpperCase().slice(-4) }], metadata: {},
    hosted_invoice_url: 'https://invoice.stripe.test/' + id, invoice_pdf: 'https://pay.stripe.test/pdf/' + id,
    lines: { data: [{ description: 'ZZ_QA siding repair', amount: total, quantity: 1 }] },
    customer, customer_name: customer && customer.name, customer_email: customer && customer.email, customer_phone: null, customer_address: null,
    paid_out_of_band: false, charge: 'ch_x', payment_intent: 'pi_x', status_transitions: { paid_at: T0 },
  }, extra || {});
}

const seedLeads = [
  { id: 'L_EMAIL', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Emailmatch', email: 'em@example.com', address: '1 ZZQA St' },
  { id: 'L_OPEN', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Openinvoice', phone: '513-555-0111', address: '2 ZZQA St' },
  { id: 'L_HAND', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Handpaid', email: 'hand@example.com', address: '3 ZZQA St' },
  { id: 'L_NAME', companyId: 'OWNER', userId: 'OWNER', firstName: 'Zora', lastName: 'Nameonly', address: '4 ZZQA St' },
  { id: 'L_OOB', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Zelle', email: 'zelle@example.com', address: '5 ZZQA St' },
  { id: 'L_OTHER', companyId: 'someone-else', userId: 'someone-else', firstName: 'ZZ_QA', lastName: 'Othertenant', email: 'other@example.com' },
  { id: 'L_PHONE', companyId: 'OWNER', userId: 'OWNER', firstName: 'ZZ_QA', lastName: 'Phonebook', phone: '(513) 555-0199', address: '77 Elsewhere Ave' },
];
const seedInvoices = [
  { id: 'INV_OPEN', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L_OPEN', total: 1450, amountPaid: 0, balanceDue: 1450, status: 'sent', payments: [] },
  { id: 'INV_HAND', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L_HAND', total: 600, amountPaid: 600, balanceDue: 0, status: 'paid',
    payments: [{ amount: 600, at: new Date((T0 - DAY) * 1000), method: 'check' }] },
  { id: 'INV_LINK', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L_EMAIL', total: 99, amountPaid: 99, balanceDue: 0, status: 'paid', paidIntentIds: ['pi_ch_link'], payments: [{ amount: 99, at: new Date(), method: 'stripe' }] },
];

(async () => {
  const cEmail = cust('cus_em', 'ZZ_QA Emailmatch', 'em@example.com', null, null);
  const cOpen = cust('cus_open', 'ZZ_QA Openinvoice', null, '(513) 555-0111', null);
  const cHand = cust('cus_hand', 'ZZ_QA Handpaid', 'hand@example.com', null, null);
  const cName = cust('cus_name', 'Zora & Pat Nameonly', null, null, null);
  const cNobody = cust('cus_nobody', 'Nobody Known', 'nobody@example.com', null, null);
  const cOob = cust('cus_oob', 'ZZ_QA Zelle', 'zelle@example.com', null, null);
  const inMir = stripeInvoice('in_mirror', 182500, cEmail);
  const objs = {
    charges: [
      charge('ch_email', 182500, cEmail, { invoice: inMir }),
      charge('ch_open', 145000, cOpen),
      // The card's customer has only a name; the invoice carries the phone.
      charge('ch_invphone', 35000, cust('cus_bare', 'Somebody Else', null, null, null),
        { invoice: stripeInvoice('in_phone', 35000, null, { customer_name: 'Somebody Else', customer_phone: '513 555 0199', customer_address: { line1: '9 Phoneonly Rd' } }) }),
      charge('ch_hand', 60000, cHand),
      charge('ch_name', 45000, cName),
      charge('ch_nobody', 22500, cNobody),
      charge('ch_failed', 35000, cEmail, { status: 'failed', amount_captured: 0, failure_message: 'Your card was declined.' }),
      charge('ch_sub', 9900, cust('cus_sub', 'A Contractor', 'contractor@example.com'), { invoice: stripeInvoice('in_sub', 9900, null, { billing_reason: 'subscription_cycle', subscription: 'sub_1' }) }),
      charge('ch_link', 9900, cEmail, { payment_intent: { id: 'pi_ch_link', metadata: { invoiceId: 'INV_LINK' } } }),
      // A Roof Care Plan membership charge (care-plan.js, 2026-10-05): a
      // subscription invoice whose subscription_details carry the plan's tag.
      charge('ch_care', 19900, cEmail, { invoice: stripeInvoice('in_care', 19900, null, { billing_reason: 'subscription_create', subscription: 'sub_care',
        subscription_details: { metadata: { nbdProduct: 'roof_care_plan', carePlanId: 'cp_1', leadId: 'L_EMAIL', companyId: 'OWNER' } } }) }),
    ],
    invoices: [
      stripeInvoice('in_oob', 60000, cOob, { amount_paid: 0, paid_out_of_band: true, charge: null, payment_intent: null, status_transitions: { paid_at: T0 + DAY } }),
      stripeInvoice('in_open', 30000, cOob, { status: 'open', amount_paid: 0, charge: null, payment_intent: null }),
      inMir,
    ],
    refunds: [{ id: 're_1', object: 'refund', amount: 5000, created: T0 + 2 * DAY, status: 'succeeded', charge: 'ch_open', reason: 'requested_by_customer' }],
    payouts: [{ id: 'po_1', amount: 300000, arrival_date: T0 + 3 * DAY, status: 'paid', method: 'standard' }],
    disputes: [],
  };

  console.log('\n1. a dry run writes nothing and says what it would do');
  {
    const db = makeDb({ leads: seedLeads, invoices: seedInvoices });
    X.setStripe(makeStripe(objs));
    const before = db._count();
    const res = await X.sync(db, { sinceSec: null, dryRun: true });
    ok('not one document written or changed', db._count() === before && db._dump('stripeLedger').length === 0 && db._dump('invoices').find((i) => i.id === 'INV_OPEN').balanceDue === 1450);
    const by = (id) => res.charges.find((c) => c.id === id) || {};
    ok('email match → would create a CRM invoice from the Stripe invoice', /mirror/.test(by('ch_email').action) || /created/.test(by('ch_email').action), by('ch_email').action);
    ok('phone match with an open invoice → would record on it', by('ch_open').invoiceId === 'INV_OPEN', JSON.stringify(by('ch_open')));
    ok('already marked paid by hand → would NOT count it again', by('ch_hand').action === 'already_recorded_by_hand', by('ch_hand').action);
    ok('name only / unknown → needs review', by('ch_name').action === 'needs review' && by('ch_nobody').action === 'needs review');
    ok('subscription billing is labelled, not a customer job', /subscription/.test(by('ch_sub').action));
    ok('a declined attempt is labelled as such, not "needs review"', /declined/.test(by('ch_failed').action));
    ok('the totals say it was a dry run', res.totals.dryRun === true);
  }

  console.log('\n2. the real run books money exactly once');
  const db = makeDb({ leads: seedLeads, invoices: seedInvoices });
  X.setStripe(makeStripe(objs));
  await X.sync(db, { sinceSec: null, dryRun: false });
  const inv = (id) => db._dump('invoices').find((i) => i.id === id);
  const row = (id) => db._dump('stripeLedger').find((r) => r.id === id);
  const mirrors = () => db._dump('invoices').filter((i) => i.source === 'stripe');
  {
    ok('the open CRM invoice took the $1,450 and is paid', inv('INV_OPEN').balanceDue === 0 && inv('INV_OPEN').status === 'paid' && inv('INV_OPEN').payments.length === 1
      && inv('INV_OPEN').payments[0].amount === 1450 && inv('INV_OPEN').payments[0].stripeRef === 'ch_open');
    const mEmail = mirrors().find((m) => m.stripeInvoiceId === 'in_mirror');
    ok('a Stripe invoice the CRM never had → a CRM invoice under the right customer, paid', mEmail && mEmail.leadId === 'L_EMAIL' && mEmail.total === 1825 && mEmail.balanceDue === 0 && mEmail.payments.length === 1);
    ok('...carrying the NBD number and the Stripe links', mEmail && mEmail.nbdInvoiceNumber === 'NBD-2026-0917-RROR' && mEmail.stripeHostedUrl && mEmail.companyId === 'OWNER');
    ok('money Jo already marked paid by hand is linked, not added', inv('INV_HAND').payments.length === 1 && inv('INV_HAND').amountPaid === 600 && (inv('INV_HAND').stripeCreditKeys || []).includes('ch_hand'));
    ok('the CRM payment-link payment is not credited a second time', inv('INV_LINK').payments.length === 1 && row('ch_link').match.method === 'crm_payment_link');
    ok('the charge rows carry fee and net', row('ch_open').feeCents > 0 && row('ch_open').netCents === 145000 - row('ch_open').feeCents);
    ok('the matched customer is remembered on the lead', db._dump('leads').find((l) => l.id === 'L_OPEN').stripeCustomerId === 'cus_open');
    ok('an unknown customer lands in the review list, no invoice', row('ch_nobody').needsReview === true && !row('ch_nobody').match.invoiceId);
    ok('the phone typed on the INVOICE matches when the card customer has none → booked, not name-guessed',
      row('ch_invphone').match.leadId === 'L_PHONE' && row('ch_invphone').match.method === 'phone' && row('ch_invphone').needsReview === false);
    ok('a name-only match is a suggestion in the review list, not booked', row('ch_name').needsReview === true && row('ch_name').match.leadId === 'L_NAME' && row('ch_name').match.confidence === 'suggest'
      && !db._dump('invoices').some((i) => i.leadId === 'L_NAME'));
    ok('a declined card is recorded for the history, books $0, not in review', row('ch_failed').status === 'failed' && row('ch_failed').amountCents === 0 && row('ch_failed').needsReview === false);
    ok('subscription billing: recorded as platform revenue, never matched', row('ch_sub').kind === 'platform_subscription' && !row('ch_sub').match.leadId && row('ch_sub').needsReview === false);
    ok('NBD Pro subscription billing is tagged nbd_pro', row('ch_sub').product === 'nbd_pro');
    ok('a Roof Care Plan charge is tagged roof_care_plan (never NBD Pro revenue), names its member, books no job invoice, not in review',
      row('ch_care').product === 'roof_care_plan' && row('ch_care').carePlan && row('ch_care').carePlan.leadId === 'L_EMAIL'
      && row('ch_care').needsReview === false && !row('ch_care').match.invoiceId && !db._dump('invoices').some((i) => (i.stripeCreditKeys || []).includes('ch_care')));
    ok('another company\'s lead is never matched (tenant-scoped)', !db._dump('leads').find((l) => l.id === 'L_OTHER').stripeCustomerId);
  }

  console.log('\n3. paid outside Stripe, open, void, refund, payout');
  {
    const oob = mirrors().find((m) => m.stripeInvoiceId === 'in_oob');
    ok('an invoice marked paid in Stripe (Zelle/check) → recorded as collected under the customer', oob && oob.leadId === 'L_OOB' && oob.balanceDue === 0 && oob.payments[0].method === 'marked_paid_in_stripe');
    const open = mirrors().find((m) => m.stripeInvoiceId === 'in_open');
    ok('an open Stripe invoice shows as owed under the customer', open && open.balanceDue === 300 && open.amountPaid === 0);
    ok('the refund is a negative ledger row tied to the customer and invoice', row('re_1').amountCents === -5000 && row('re_1').match.leadId === 'L_OPEN' && row('re_1').match.invoiceId === 'INV_OPEN');
    ok('...recorded on the CRM invoice without touching its payments', inv('INV_OPEN').refunds.length === 1 && inv('INV_OPEN').refundedTotal === 50 && inv('INV_OPEN').payments.length === 1);
    ok('the payout is recorded and never matched', row('po_1').kind === 'payout' && row('po_1').party === null);

    objs.invoices[1] = Object.assign({}, objs.invoices[1], { status: 'void' });
    X.setStripe(makeStripe(objs));
    await X.ingestInvoice(await X.loadContext(db), 'in_open');
    ok('voiding that invoice in Stripe voids the CRM mirror', mirrors().find((m) => m.stripeInvoiceId === 'in_open').status === 'void' && mirrors().find((m) => m.stripeInvoiceId === 'in_open').balanceDue === 0);
  }

  console.log('\n4. re-running everything changes nothing (retry / nightly / backfill)');
  {
    const snap = JSON.stringify(db._dump('invoices').map((i) => [i.id, i.amountPaid, (i.payments || []).length, i.balanceDue]));
    const mirrorCount = mirrors().length;
    await X.sync(db, { sinceSec: null, dryRun: false });
    await X.sync(db, { sinceSec: null, dryRun: false });
    ok('no payment added twice, no invoice created twice', JSON.stringify(db._dump('invoices').map((i) => [i.id, i.amountPaid, (i.payments || []).length, i.balanceDue])) === snap && mirrors().length === mirrorCount);
  }

  console.log('\n5. assigning a review-list payment');
  {
    const r = await X.assign(db, 'ch_nobody', 'L_NAME', 'OWNER');
    ok('assign → booked on a new CRM invoice for that customer', r.ok && r.credited && r.created && inv(r.invoiceId).leadId === 'L_NAME' && inv(r.invoiceId).amountPaid === 225);
    ok('the row is out of the review list, marked manual', row('ch_nobody').needsReview === false && row('ch_nobody').match.method === 'manual' && row('ch_nobody').match.leadId === 'L_NAME');
    ok('the Stripe customer is remembered — the next payment books itself', db._dump('leads').find((l) => l.id === 'L_NAME').stripeCustomerId === 'cus_nobody');
    await X.sync(db, { sinceSec: null, dryRun: false });
    ok('a later sync keeps the manual assignment and does not re-book', row('ch_nobody').match.method === 'manual' && inv(r.invoiceId).payments.length === 1);
    let refused = false;
    try { await X.assign(db, 'ch_failed', 'L_NAME', 'OWNER'); } catch (e) { refused = /completed payment/.test(e.message); }
    ok('a declined attempt cannot be assigned as money', refused);
    let missing = false;
    try { await X.assign(db, 'ch_open', 'L_OTHER', 'OWNER'); } catch (e) { missing = /not found/i.test(e.message); }
    ok('another company\'s customer cannot be picked', missing);
  }

  console.log('\n6. the webhook entry point');
  {
    const r1 = await ledger.onEvent(db, { type: 'charge.succeeded', account: 'acct_tenant', data: { object: { id: 'ch_email' } } });
    ok('a Connect (tenant) event is ignored here', r1.skipped === true);
    const r2 = await ledger.onEvent(db, { type: 'customer.created', data: { object: {} } });
    ok('an event the ledger does not handle is ignored', r2.skipped === true);
    process.env.STRIPE_LEDGER_DISABLED = 'true';
    const r3 = await ledger.onEvent(db, { type: 'charge.succeeded', data: { object: { id: 'ch_email' } } });
    ok('the kill switch stops the webhook path', r3.skipped === 'disabled');
    delete process.env.STRIPE_LEDGER_DISABLED;
    const r4 = await ledger.onEvent(db, { type: 'payment_intent.succeeded', data: { object: { latest_charge: 'ch_open' } } });
    ok('payment_intent.succeeded ingests its charge (idempotently)', r4 && r4.id === 'ch_open' && inv('INV_OPEN').payments.length === 1);
  }

  console.log('\n7. a hand-typed payment of the same cents must not swallow a real Stripe payment');
  // NBD's 50% deposit rule makes the final balance EQUAL the deposit. A $6,000 Zelle deposit typed in by hand
  // and a $6,000 Stripe final payment inside 14 days used to look like ONE payment: the charge was linked to the
  // deposit, nothing was credited, the invoice kept owing $6,000 and nothing was flagged. `recordedAt` is when the
  // owner typed the entry (buildManualPaymentEntry); `at` is only the date he chose, so it is never used for this.
  {
    const ms = (secFromT0) => (T0 + secFromT0) * 1000;
    const PAT = cust('cus_pat', 'Pat Example', 'pat@example.com');
    const PAT_NAME = cust('cus_patname', 'Pat Example', null, null, null);
    const lead = { id: 'L1', companyId: 'OWNER', userId: 'OWNER', firstName: 'Pat', lastName: 'Example', email: 'pat@example.com', address: '9 Test St' };

    // A $12,000 job on the 50% deposit rule, $6,000 taken by hand, $6,000 still owed.
    function handPayment(o) {
      const p = { amount: 6000, at: new Date(o.atMs), method: 'zelle', recordedBy: 'u1', paymentId: 'pay_1' };
      if (o.recordedAtMs != null) p.recordedAt = new Date(o.recordedAtMs);
      return p;
    }
    // o.payments / o.invoiceExtra: a deposit that is not a hand entry (the CRM pay link's), with its paidIntentIds.
    function depositInvoice(o) {
      const total = o.total == null ? 12000 : o.total;
      const paid = o.paid == null ? 6000 : o.paid;
      return Object.assign({ id: 'INV1', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L1', total, amountPaid: paid, balanceDue: total - paid, status: total === paid ? 'paid' : 'partial',
        depositAmount: 6000, depositPaid: true, payments: o.payments || [handPayment(o)] }, o.invoiceExtra || {});
    }

    // One sync of the Stripe account's final payment (or an invoice marked paid outside Stripe).
    // o.nameOnly: the paying Stripe customer carries only a name, so the match is a low-confidence suggestion.
    // o.extra: more leads / invoices to seed.
    // o.piId: the payment intent the final charge ran on (default pi_ch_final, one nothing else has seen).
    async function scenario(o) {
      const cents = o.finalCents || 600000;
      const payer = o.nameOnly ? PAT_NAME : PAT;
      const objs = { charges: [], invoices: [], refunds: [], payouts: [], disputes: [] };
      let id;
      if (o.oob) {
        id = 'in_oob';
        objs.invoices.push(stripeInvoice('in_oob', cents, payer, { amount_paid: 0, paid_out_of_band: true, charge: null, payment_intent: null, status_transitions: { paid_at: T0 } }));
      } else {
        id = 'ch_final';
        const sInv = stripeInvoice('in_final', cents, payer, { charge: 'ch_final', payment_intent: o.piId || 'pi_ch_final' });
        objs.charges.push(charge('ch_final', cents, payer, { invoice: sInv, payment_intent: { id: o.piId || 'pi_ch_final', metadata: {} } }));
        objs.invoices.push(sInv);
      }
      const extra = o.extra || {};
      const db = makeDb({ leads: [lead].concat(extra.leads || []), invoices: [depositInvoice(o)].concat(extra.invoices || []) });
      X.setStripe(makeStripe(objs));
      const res = await X.sync(db, { sinceSec: null, dryRun: !!o.dryRun });
      return {
        db, res, id,
        inv: () => db._dump('invoices').find((i) => i.id === 'INV1'),
        mirrors: () => db._dump('invoices').filter((i) => i.source === 'stripe'),
        row: () => db._dump('stripeLedger').find((r) => r.id === id),
        line: () => (res.charges.concat(res.invoices)).find((c) => c.id === id) || {},
      };
    }
    const snapshot = (s) => JSON.stringify([s.db._dump('invoices'), s.db._dump('stripeLedger').map((r) => [r.id, r.needsReview, r.review && r.review.reason])]);

    console.log('\n7a. $6,000 hand deposit recorded when received + $6,000 Stripe final 10 days later (the reported bug)');
    {
      const s = await scenario({ atMs: ms(-10 * DAY), recordedAtMs: ms(-10 * DAY) });
      ok('the Stripe final payment is credited: paid in full, $0 owed', s.inv().amountPaid === 12000 && s.inv().balanceDue === 0 && s.inv().status === 'paid',
        JSON.stringify({ p: s.inv().amountPaid, b: s.inv().balanceDue, st: s.inv().status, a: s.line().action }));
      ok('...as a second payment line, the deposit untouched', s.inv().payments.length === 2 && s.inv().payments[0].method === 'zelle' && s.inv().payments[1].stripeRef === 'ch_final' && s.inv().payments[1].amount === 6000);
      ok('...not flagged for review, and the charge is on the invoice (no mirror invoice)', s.row().needsReview === false && s.row().match.invoiceId === 'INV1' && s.mirrors().length === 0,
        JSON.stringify({ n: s.row().needsReview, m: s.row().match }));
      const before = snapshot(s);
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      ok('a second sync changes nothing (idempotent)', snapshot(s) === before && s.inv().payments.length === 2);
      ok('the totals count nothing as needing review', s.res.totals.needsReview === 0 && s.res.totals.booked === 1, JSON.stringify(s.res.totals));
    }

    console.log('\n7b. the hand entry may be a record of this Stripe payment (no record time, or typed in after it): flag, book nothing');
    for (const [label, o] of [
      ['an older hand entry with no record time', { atMs: ms(-10 * DAY) }],
      ['a hand entry typed in a day AFTER the charge, dated 3 days before it', { atMs: ms(-3 * DAY), recordedAtMs: ms(DAY) }],
    ]) {
      console.log('  — ' + label);
      const dry = await scenario(Object.assign({ dryRun: true }, o));
      const pv = U.previewModel(dry.res, {});
      const inBucket = (key) => (pv.groups.find((g) => g.key === key) || { rows: [] }).rows.some((r) => r.id === dry.id);
      ok('the dry run says "needs review" and the preview lists it under Needs review (not linked, not recorded)',
        /needs review/.test(dry.line().action) && inBucket('review') && !inBucket('linked') && !inBucket('records'), JSON.stringify({ a: dry.line().action, b: pv.groups.map((g) => g.key + ':' + g.count).join(',') }));
      ok('...the dry run is not counted as booked money', dry.res.totals.booked === 0, JSON.stringify(dry.res.totals));
      ok('...and it IS counted as needing review (a high-confidence match that was held back, not only low-confidence ones)', dry.res.totals.needsReview === 1 && pv.needsReviewCount === 1,
        JSON.stringify({ t: dry.res.totals, pv: pv.needsReviewCount }));

      const s = await scenario(o);
      ok('the real run\'s totals count the held row as needing review, booked money as none', s.res.totals.needsReview === 1 && s.res.totals.booked === 0 && s.res.totals.dryRun === false, JSON.stringify(s.res.totals));
      ok('nothing is booked: the invoice still owes $6,000, one payment, no charge key', s.inv().amountPaid === 6000 && s.inv().balanceDue === 6000 && s.inv().payments.length === 1
        && !(s.inv().stripeCreditKeys || []).includes('ch_final') && s.mirrors().length === 0, JSON.stringify(s.inv()));
      const r = s.row();
      ok('the ledger row is in the review list with a reason', r.needsReview === true && r.review && r.review.reason && r.match.invoiceId === null, JSON.stringify({ n: r.needsReview, rv: r.review, m: r.match }));
      const msg = (r.review && r.review.message) || '';
      ok('the message names the amount, the hand entry and what to do about each reading',
        /\$6,000\.00/.test(msg) && /by hand/.test(msg) && /zelle/i.test(msg) && /second payment/i.test(msg) && /reverse/i.test(msg) && /assign/i.test(msg), msg);
      ok('...and says where Assign puts it: recorded as a payment, on the invoice if one clearly fits, otherwise a new Stripe invoice (never "added to the invoice")',
        /recorded as a payment/i.test(msg) && /clearly fits/i.test(msg) && /new Stripe invoice/i.test(msg) && !/added to the invoice/i.test(msg), msg);
      ok('...and the reverse-it-first reading promises no more than the first one: recorded the same way, never "replaces it" (two open invoices mean a new Stripe invoice)',
        /reverse that hand entry on the invoice first/i.test(msg) && /recorded the same way/i.test(msg) && !/replaces it/i.test(msg), msg);
      ok('the row shows up in the review list the owner sees', U.reviewRows(s.db._dump('stripeLedger')).some((x) => x.id === s.id));
      ok('the panel offers the matched customer to assign it to', U.suggestionsFor(r, { L1: lead }).some((x) => x.leadId === 'L1' && x.name));

      const snap = snapshot(s);
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      ok('re-syncing keeps it flagged, books nothing, writes nothing new (idempotent)', snapshot(s) === snap && s.row().needsReview === true && s.inv().payments.length === 1
        && s.db._dump('stripeLedger').filter((x) => x.id === s.id).length === 1);

      const a = await X.assign(s.db, s.id, 'L1', 'OWNER');
      ok('assigning it is the owner deciding it is a second payment → credited, paid in full', a.ok && a.credited && s.inv().amountPaid === 12000 && s.inv().balanceDue === 0 && s.inv().status === 'paid' && s.inv().payments.length === 2,
        JSON.stringify({ a, inv: s.inv() }));
      ok('...the row leaves the review list', s.row().needsReview === false && !s.row().review && s.row().match.method === 'manual');
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      ok('...and a later sync does not credit it again', s.inv().payments.length === 2 && s.inv().amountPaid === 12000);
    }

    console.log('\n7c. the case the duplicate check was written for stays a duplicate');
    {
      const paidUp = { atMs: ms(-1 * DAY), total: 6000, paid: 6000 };
      const s = await scenario(paidUp);
      ok('a hand payment that paid the invoice in full + the same Stripe amount → linked, not counted twice', s.inv().amountPaid === 6000 && s.inv().payments.length === 1
        && (s.inv().stripeCreditKeys || []).includes('ch_final') && s.mirrors().length === 0, JSON.stringify(s.inv()));
      ok('...reported as already recorded by hand, not in review', s.line().action === 'already_recorded_by_hand' && s.row().needsReview === false, JSON.stringify({ a: s.line().action, n: s.row().needsReview }));
      ok('...and not counted as needing review', s.res.totals.needsReview === 0, JSON.stringify(s.res.totals));
    }

    console.log('\n7d. nothing else changes');
    {
      const five = await scenario({ atMs: ms(-10 * DAY), finalCents: 599900 });
      ok('a $1-short final ($5,999) is a different amount → credited, $1 still owed', five.inv().amountPaid === 11999 && five.inv().balanceDue === 1 && five.inv().payments.length === 2 && five.row().needsReview === false,
        JSON.stringify(five.inv()));
      const far = await scenario({ atMs: ms(-40 * DAY), recordedAtMs: ms(-40 * DAY) });
      ok('a deposit 40 days earlier is outside the 14-day window → credited, paid', far.inv().amountPaid === 12000 && far.inv().status === 'paid' && far.row().needsReview === false);
      const farNoStamp = await scenario({ atMs: ms(-40 * DAY) });
      ok('...same without a record time', farNoStamp.inv().amountPaid === 12000 && farNoStamp.row().needsReview === false);
    }

    console.log('\n7e. an invoice marked paid outside Stripe (the ":oob" key) is held to the review rule, never the record-time rule');
    {
      // Typed into the CRM two days BEFORE the owner marked the Stripe invoice paid: normal order for a real duplicate.
      const s = await scenario({ oob: true, atMs: ms(-3 * DAY), recordedAtMs: ms(-2 * DAY) });
      ok('not credited, not silently linked: flagged for review', s.inv().payments.length === 1 && s.inv().amountPaid === 6000 && !(s.inv().stripeCreditKeys || []).includes('in_oob:oob')
        && s.row().needsReview === true && s.row().review && s.row().review.message, JSON.stringify({ inv: s.inv(), row: s.row() }));
      ok('...the preview puts it under Needs review', /needs review/.test(s.line().action));
      ok('...and the totals count it', s.res.totals.needsReview === 1 && s.res.totals.booked === 0, JSON.stringify(s.res.totals));
      const paidUp = await scenario({ oob: true, atMs: ms(-3 * DAY), recordedAtMs: ms(-2 * DAY), total: 6000, paid: 6000 });
      ok('a hand payment that paid that invoice in full is still just linked', paidUp.inv().amountPaid === 6000 && (paidUp.inv().stripeCreditKeys || []).includes('in_oob:oob') && paidUp.row().needsReview === false);
    }

    console.log('\n7f. a low-confidence (name-only) match was never warned: the first Assign shows the warning, the second credits');
    // Only a high-confidence match is booked at ingest, so only those rows get the "equal payment entered by hand"
    // message. A name-only row lands in review with no message; the owner tapping Assign to pick the customer is not
    // an answer to a question he was never asked. The hand entry has no record time (typed before the ledger
    // stamped one), the case the duplicate check exists for.
    {
      const s = await scenario({ atMs: ms(-10 * DAY), nameOnly: true });
      ok('at sync: a suggestion in review, no warning yet, nothing booked',
        s.row().needsReview === true && s.row().match.confidence === 'suggest' && s.row().match.leadId === 'L1' && !s.row().review
        && s.inv().amountPaid === 6000 && s.inv().payments.length === 1, JSON.stringify({ row: s.row(), inv: s.inv() }));

      let err = null;
      try { await X.assign(s.db, s.id, 'L1', 'OWNER'); } catch (e) { err = e; }
      ok('the first Assign refuses with the equal-payment message instead of crediting',
        err && err.code === 'failed-precondition' && /by hand/.test(err.message) && /second payment/i.test(err.message) && /reverse/i.test(err.message), err ? err.code + ' ' + err.message : 'it did not throw');
      ok('...nothing is booked: still $6,000 paid, one payment, no charge key, no mirror invoice',
        s.inv().amountPaid === 6000 && s.inv().balanceDue === 6000 && s.inv().payments.length === 1 && !(s.inv().stripeCreditKeys || []).includes(s.id) && s.mirrors().length === 0, JSON.stringify(s.inv()));
      ok('...the row stays in review, now carrying the reason and the message',
        s.row().needsReview === true && s.row().review && s.row().review.reason === 'equal_payment_entered_by_hand' && /by hand/.test(s.row().review.message || ''), JSON.stringify(s.row().review));

      const a = await X.assign(s.db, s.id, 'L1', 'OWNER');
      ok('the second Assign (the owner has now read it) credits: paid in full, two payments',
        a.ok && a.credited && s.inv().amountPaid === 12000 && s.inv().balanceDue === 0 && s.inv().status === 'paid' && s.inv().payments.length === 2, JSON.stringify({ a, inv: s.inv() }));
      ok('...the row leaves the review list, marked manual', s.row().needsReview === false && !s.row().review && s.row().match.method === 'manual');
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      ok('...and a later sync does not credit it again', s.inv().payments.length === 2 && s.inv().amountPaid === 12000);

      const diff = await scenario({ atMs: ms(-10 * DAY), nameOnly: true, finalCents: 599900 });
      const d = await X.assign(diff.db, diff.id, 'L1', 'OWNER');
      ok('a name-only $5,999 payment (not the deposit amount) is credited on the first Assign, as before', d.ok && d.credited && diff.inv().amountPaid === 11999 && diff.inv().payments.length === 2, JSON.stringify({ d, inv: diff.inv() }));
    }

    console.log('\n7g. the warning was about one customer: assigning the row to a different customer asks again');
    {
      // Flagged at sync for Pat (high-confidence). The owner assigns it to Sam instead, who also has a same-cents
      // hand entry on an invoice that still owes that much. Pat's warning does not cover Sam's invoice.
      const sam = { id: 'L2', companyId: 'OWNER', userId: 'OWNER', firstName: 'Sam', lastName: 'Sample', email: 'sam@example.com', address: '11 Test St' };
      const samInv = { id: 'INV2', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L2', total: 12000, amountPaid: 6000, balanceDue: 6000, status: 'partial',
        depositAmount: 6000, depositPaid: true, payments: [{ amount: 6000, at: new Date(ms(-10 * DAY)), method: 'check', recordedBy: 'u1', paymentId: 'pay_2' }] };
      const s = await scenario({ atMs: ms(-3 * DAY), recordedAtMs: ms(DAY), extra: { leads: [sam], invoices: [samInv] } });
      ok('flagged for Pat at sync', s.row().needsReview === true && s.row().review && s.row().review.reason === 'equal_payment_entered_by_hand' && s.row().match.leadId === 'L1');
      const sInv = () => s.db._dump('invoices').find((i) => i.id === 'INV2');
      let err = null;
      try { await X.assign(s.db, s.id, 'L2', 'OWNER'); } catch (e) { err = e; }
      ok('assigning it to Sam refuses with Sam\'s own warning and books nothing on either invoice',
        err && err.code === 'failed-precondition' && /by hand/.test(err.message) && sInv().amountPaid === 6000 && sInv().payments.length === 1 && s.inv().amountPaid === 6000 && s.inv().payments.length === 1,
        JSON.stringify({ err: err && err.message, sam: sInv(), pat: s.inv() }));
      const a = await X.assign(s.db, s.id, 'L2', 'OWNER');
      ok('the second Assign to Sam credits Sam\'s invoice, Pat\'s is untouched', a.ok && a.credited && sInv().amountPaid === 12000 && s.inv().amountPaid === 6000 && s.inv().payments.length === 1, JSON.stringify({ a, sam: sInv() }));
    }

    console.log('\n7h. only the equal-payment warning counts as the question: a row held for another reason still gets it first');
    {
      // Flagged at sync for Pat (equal payment), then the row is held for ANOTHER reason about the same customer: the
      // shape assign() writes when it refuses for a catch-up conflict (reason, message, leadId, by, at). Assigning to
      // that customer is not an answer to the equal-payment question, which the owner has not been shown on this row.
      const s = await scenario({ atMs: ms(-10 * DAY) });
      await s.db.collection('stripeLedger').doc(s.id).set({
        review: { reason: 'several_paid_in_full_jobs', message: 'This payment could fit more than one paid-in-full job.', leadId: 'L1', by: 'OWNER', at: new Date(ms(DAY)) },
      }, { merge: true });
      ok('set up: the row is in review for the other reason, matched to Pat', s.row().needsReview === true && s.row().review.reason === 'several_paid_in_full_jobs' && s.row().match.leadId === 'L1');
      let err = null;
      try { await X.assign(s.db, s.id, 'L1', 'OWNER'); } catch (e) { err = e; }
      ok('the first Assign refuses with the equal-payment message, not credits',
        err && err.code === 'failed-precondition' && /by hand/.test(err.message) && /second payment/i.test(err.message), err ? err.code + ' ' + err.message : 'it did not throw');
      ok('...nothing is booked: still $6,000 paid, one payment, no charge key, no mirror invoice',
        s.inv().amountPaid === 6000 && s.inv().balanceDue === 6000 && s.inv().payments.length === 1 && !(s.inv().stripeCreditKeys || []).includes(s.id) && s.mirrors().length === 0, JSON.stringify(s.inv()));
      ok('...the row now carries the equal-payment reason, so the next Assign is the owner\'s answer',
        s.row().needsReview === true && s.row().review && s.row().review.reason === 'equal_payment_entered_by_hand', JSON.stringify(s.row().review));
      const a = await X.assign(s.db, s.id, 'L1', 'OWNER');
      ok('...and that second Assign credits: paid in full, two payments', a.ok && a.credited && s.inv().amountPaid === 12000 && s.inv().payments.length === 2, JSON.stringify({ a, inv: s.inv() }));
    }

    console.log('\n7i. the warning only ever covers an ambiguous hand entry: if the owner paid the invoice up by hand since, Assign just links');
    {
      // Flagged at sync (the invoice owed $6,000). Before assigning, the owner types the same $6,000 in again by hand, so
      // the invoice is paid in full. A DEFINITE duplicate is never credited, warned or not: crediting it would
      // count the money a third time, and book() would mirror the charge as a new invoice on top.
      const s = await scenario({ atMs: ms(-10 * DAY) });
      ok('set up: flagged for Pat at sync', s.row().needsReview === true && s.row().review && s.row().review.reason === 'equal_payment_entered_by_hand' && s.row().match.leadId === 'L1');
      await s.db.collection('invoices').doc('INV1').update({
        payments: s.inv().payments.concat({ amount: 6000, at: new Date(ms(DAY)), method: 'check', recordedBy: 'u1', paymentId: 'pay_2', recordedAt: new Date(ms(DAY)) }),
        amountPaid: 12000, balanceDue: 0, status: 'paid',
      });
      const a = await X.assign(s.db, s.id, 'L1', 'OWNER');
      ok('Assign links it to the paid-up invoice and credits nothing', a.ok && a.credited === false && !a.created && a.invoiceId === 'INV1', JSON.stringify(a));
      ok('...the invoice keeps its two hand payments and is not credited again', s.inv().amountPaid === 12000 && s.inv().payments.length === 2 && (s.inv().stripeCreditKeys || []).includes(s.id), JSON.stringify(s.inv()));
      ok('...no mirror invoice for the charge', s.mirrors().length === 0, JSON.stringify(s.mirrors()));
      ok('...the row leaves the review list, matched to that invoice', s.row().needsReview === false && !s.row().review && s.row().match.invoiceId === 'INV1' && s.row().match.method === 'manual', JSON.stringify(s.row()));
    }

    console.log('\n7j. Assign does not always credit "the invoice": with two open invoices and no clear fit it is mirrored as a new Stripe invoice');
    {
      // Why the review message cannot promise "added to the invoice": Pat owes $14,000 on the job with the $6,000 hand
      // deposit and $9,000 on another job. Neither balance equals the charge and two have room, so pickInvoice
      // returns no_clear_fit (the rule the message now describes).
      const other = { id: 'INV3', companyId: 'OWNER', createdBy: 'OWNER', leadId: 'L1', total: 9000, amountPaid: 0, balanceDue: 9000, status: 'sent', payments: [] };
      const s = await scenario({ atMs: ms(-10 * DAY), total: 20000, paid: 6000, extra: { invoices: [other] } });
      ok('set up: flagged for Pat at sync', s.row().needsReview === true && s.row().review && s.row().review.reason === 'equal_payment_entered_by_hand');
      const a = await X.assign(s.db, s.id, 'L1', 'OWNER');
      ok('Assign records it as a NEW Stripe invoice, credited, and leaves both open invoices as they were',
        a.ok && a.credited && a.created && a.invoiceId !== 'INV1' && a.invoiceId !== 'INV3' && s.mirrors().length === 1 && s.mirrors()[0].payments.length === 1 && s.mirrors()[0].payments[0].amount === 6000
        && s.inv().amountPaid === 6000 && s.inv().payments.length === 1 && s.db._dump('invoices').find((i) => i.id === 'INV3').balanceDue === 9000, JSON.stringify({ a, mirrors: s.mirrors() }));
    }

    console.log('\n7k. a payment the CRM pay link credited is Stripe money, never "a hand entry" that swallows the next Stripe payment');
    {
      // stripe.js invoiceWebhook writes { amount, at, method: 'stripe', paymentIntentId } and paidIntentIds, with no
      // source, stripeRef or recordedAt. A $6,000 deposit paid on the CRM's own link, and the $6,000 final paid on a
      // Stripe-dashboard invoice (no link, no hint) 10 days later: two payments, both real.
      const linkDeposit = (extra) => Object.assign({ amount: 6000, at: new Date(ms(-10 * DAY)), method: 'stripe', paymentIntentId: 'pi_link_deposit' }, extra || {});
      const s = await scenario({ atMs: ms(-10 * DAY), payments: [linkDeposit()], invoiceExtra: { paidIntentIds: ['pi_link_deposit'] } });
      ok('the dashboard final is credited: paid in full, $0 owed, not held in review',
        s.inv().amountPaid === 12000 && s.inv().balanceDue === 0 && s.inv().status === 'paid' && s.row().needsReview === false && s.row().match.invoiceId === 'INV1',
        JSON.stringify({ inv: s.inv(), a: s.line().action, n: s.row().needsReview }));
      ok('...as a second payment line, the link deposit untouched', s.inv().payments.length === 2 && s.inv().payments[0].paymentIntentId === 'pi_link_deposit' && s.inv().payments[1].stripeRef === 'ch_final',
        JSON.stringify(s.inv().payments));
      ok('...no mirror invoice, and the totals say one booked, none to review', s.mirrors().length === 0 && s.res.totals.booked === 1 && s.res.totals.needsReview === 0, JSON.stringify(s.res.totals));
      const before = snapshot(s);
      await X.sync(s.db, { sinceSec: null, dryRun: false });
      ok('a second sync changes nothing (idempotent)', snapshot(s) === before && s.inv().payments.length === 2);

      // A real hand entry of the same cents beside the link deposit is still found: the warning is not lost.
      const both = await scenario({ atMs: ms(-10 * DAY), payments: [linkDeposit(), handPayment({ atMs: ms(-10 * DAY) })], total: 18000, paid: 12000, invoiceExtra: { paidIntentIds: ['pi_link_deposit'] } });
      ok('...but a same-cents hand entry beside the link deposit is still flagged, nothing booked',
        both.row().needsReview === true && both.row().review && both.row().review.reason === 'equal_payment_entered_by_hand' && both.inv().payments.length === 2 && both.inv().amountPaid === 12000,
        JSON.stringify({ inv: both.inv(), r: both.row().review }));

      // Why skipping it is safe: the charge that IS that deposit is caught before any hand-entry check, by payment intent.
      console.log('  — the same charge as the link deposit is still never credited twice');
      for (const [label, o, why] of [
        ['the invoice lists the intent in paidIntentIds', { payments: [linkDeposit({ paymentIntentId: 'pi_same' })], invoiceExtra: { paidIntentIds: ['pi_same'] } }, 'already_credited_paidIntentIds'],
        ['only its payments[] entry names the intent', { payments: [linkDeposit({ paymentIntentId: 'pi_same' })] }, 'already_credited_payments'],
      ]) {
        const same = await scenario(Object.assign({ atMs: ms(-10 * DAY), piId: 'pi_same' }, o));
        ok(label + ' → linked, nothing credited, not in review',
          same.line().action === why && same.inv().amountPaid === 6000 && same.inv().payments.length === 1 && same.row().needsReview === false && same.mirrors().length === 0,
          JSON.stringify({ a: same.line().action, inv: same.inv() }));
      }
    }
  }

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) { console.log('FAILED: ' + fails.join(' | ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
