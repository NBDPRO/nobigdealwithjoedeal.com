#!/usr/bin/env node
/**
 * scripts/fix-duplicate-stripe-entry-nbd-0181.js — take ONE of the two CRM
 * ledger entries for the same Stripe payment off NBD-0181 (Joe, 2026-12-15).
 *
 * One Stripe payment intent ($2,472.00, Dec 14 2026) is recorded on two CRM
 * invoices, so Total Paid reads $5,394 where it should be $2,922 ($2,472 plus
 * a $450 check). Joe approved removing ONE of the two $2,472 entries, after a
 * dry run, and leaving the $450 check alone.
 *
 *   node scripts/fix-duplicate-stripe-entry-nbd-0181.js            # DRY RUN (default): reads, prints the plan
 *   node scripts/fix-duplicate-stripe-entry-nbd-0181.js --json     # same, as JSON
 *   node scripts/fix-duplicate-stripe-entry-nbd-0181.js --apply    # writes the ONE change the dry run printed
 *   node scripts/fix-duplicate-stripe-entry-nbd-0181.js --keep <invoiceId>
 *                                                                  # say which invoice keeps its entry
 *
 * WHICH ENTRY GOES. The entry on the invoice the payment link was made for
 * (the payment's own record, written by the payment-link path, no
 * source 'stripe_ledger') stays. The Stripe ledger's copy on the other invoice
 * goes. If that is not clear-cut (both or neither are ledger copies), the dry
 * run says so and --apply refuses until --keep names the invoice that keeps it.
 *
 * WHAT IT WRITES (only with --apply): the same write as the CRM's
 * "Remove duplicate" button (functions/stripe-duplicate-entry.js
 * planDuplicateRemoval) on ONE invoice: a negative entry for that $2,472 on the
 * duplicate's own date, marked duplicateOf the other invoice, amountPaid,
 * balanceDue and status recomputed in cents, and a payment_reversals record.
 * Every entry other than that one $2,472 copy (the $450 check included) is
 * left as it is; the script stops if the plan would touch anything else.
 * Nothing calls Stripe: the real payment is not refunded or changed.
 *
 * Privacy: this repo is public. The script prints CRM ids, amounts and dates
 * only, never a name, phone, email or address.
 *
 * Env: Application Default Credentials (gcloud auth application-default login)
 * with Firestore access; NBD_PROJECT overrides the project id.
 */
'use strict';

const PROJECT = process.env.NBD_PROJECT || 'nobigdeal-pro';
const PAYMENT_INTENT = 'pi_3Umhtu3O36Xz6RgK0a4rXfhm';
const INVOICES = ['KfbLK0K8elheMTYz9e9C', 'wiDpi6zWth3QuB2WjQM9'];
const AMOUNT_CENTS = 247200;
const CHECK_CENTS = 45000;

const D = require('../functions/stripe-duplicate-entry');

const cents = (v) => Math.round((Number(v) || 0) * 100);
const money = (c) => '$' + (c / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
function arg(argv, name) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; }
function ms(v) {
  if (v == null) return NaN;
  if (typeof v.toDate === 'function') return v.toDate().getTime();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v._seconds === 'number') return v._seconds * 1000;
  return new Date(v).getTime();
}

/** Every entry of the invoice that is a copy of this payment. Pure. */
function copiesOf(inv) {
  return (inv.payments || []).map((p, index) => ({ p, index }))
    .filter(({ p }) => { const id = D.stripeIdOf(p); return id && id.pi === PAYMENT_INTENT && cents(p.amount) === AMOUNT_CENTS; });
}

/**
 * Decide which invoice loses its copy. invs = [{ id, ...data }] (both).
 * → { ok, removeFrom, keep, index, why } Pure.
 */
function choose(invs, keepId) {
  const withCopy = invs.map((inv) => ({ inv, copies: copiesOf(inv) })).filter((x) => x.copies.length);
  if (withCopy.length === 1 && withCopy[0].copies.length === 2) {
    const x = withCopy[0];
    return { ok: true, removeFrom: x.inv.id, keep: x.inv.id, index: x.copies[1].index, why: 'both copies are on one invoice: the later one goes' };
  }
  if (withCopy.length !== 2 || withCopy.some((x) => x.copies.length !== 1)) {
    return { ok: false, why: 'expected one $2,472 copy on each of the two invoices; found ' + withCopy.map((x) => x.inv.id + '×' + x.copies.length).join(', ') };
  }
  if (keepId) {
    const rm = withCopy.find((x) => x.inv.id !== keepId);
    if (!withCopy.some((x) => x.inv.id === keepId) || !rm) return { ok: false, why: '--keep must name one of ' + INVOICES.join(', ') };
    return { ok: true, removeFrom: rm.inv.id, keep: keepId, index: rm.copies[0].index, why: 'you chose to keep ' + keepId };
  }
  const ledger = withCopy.filter((x) => x.copies[0].p.source === 'stripe_ledger');
  if (ledger.length === 1) {
    const rm = ledger[0];
    const keep = withCopy.find((x) => x !== rm);
    return { ok: true, removeFrom: rm.inv.id, keep: keep.inv.id, index: rm.copies[0].index,
      why: 'the Stripe ledger\'s copy goes; the payment link\'s own record stays' };
  }
  const named = withCopy.filter((x) => x.inv.stripePaymentIntentId === PAYMENT_INTENT);
  if (named.length === 1) {
    const keep = named[0];
    const rm = withCopy.find((x) => x !== keep);
    return { ok: true, removeFrom: rm.inv.id, keep: keep.inv.id, index: rm.copies[0].index,
      why: 'the invoice the payment link was made for keeps it' };
  }
  return { ok: false, why: 'not clear which copy is the duplicate: run again with --keep <invoiceId>' };
}

function describe(inv) {
  const lines = [];
  lines.push('  invoice ' + inv.id + ' · ' + (inv.invoiceNumber || inv.number || '(no number)') + ' · lead ' + (inv.leadId || '?')
    + ' · status ' + (inv.status || '?') + ' · source ' + (inv.source || 'crm'));
  lines.push('    total ' + money(cents(inv.total)) + ' · amountPaid ' + money(cents(inv.amountPaid)) + ' · balanceDue ' + money(cents(inv.balanceDue)));
  (inv.payments || []).forEach((p, i) => {
    lines.push('    [' + i + '] ' + money(cents(p.amount)) + ' · ' + (p.method || '?') + (p.source ? ' (' + p.source + ')' : '')
      + ' · ' + (Number.isFinite(ms(p.at)) ? new Date(ms(p.at)).toISOString().slice(0, 16) + 'Z' : 'no date')
      + (p.paymentIntentId ? ' · ' + p.paymentIntentId : '') + (p.stripeRef ? ' · ' + p.stripeRef : ''));
  });
  return lines;
}

async function run(argv, deps) {
  argv = argv || [];
  const apply = argv.includes('--apply') || argv.includes('--write');
  const keepId = arg(argv, '--keep');
  let db = deps && deps.db;
  if (!db) {
    const { initAdmin, getFirestore } = require('./_admin');
    initAdmin({ projectId: PROJECT });
    db = getFirestore();
  }
  const out = [];
  const emit = (s) => out.push(s);
  emit('NBD-0181 duplicate Stripe entry · ' + (apply ? 'APPLY' : 'DRY RUN · nothing is written') + ' · project ' + PROJECT);
  emit('Payment intent ' + PAYMENT_INTENT + ' · ' + money(AMOUNT_CENTS) + ' · Stripe is not called or changed');
  const invs = [];
  for (const id of INVOICES) {
    const s = await db.collection('invoices').doc(id).get();
    if (!s.exists) { emit('STOP: invoice ' + id + ' not found'); return { ok: false, lines: out }; }
    invs.push(Object.assign({ id: s.id }, s.data()));
  }
  emit('Before:');
  invs.forEach((inv) => describe(inv).forEach(emit));
  const totalBefore = invs.reduce((a, inv) => a + cents(inv.amountPaid), 0);
  emit('  Total paid across the two: ' + money(totalBefore));

  const c = choose(invs, keepId);
  if (!c.ok) { emit('STOP: ' + c.why); return { ok: false, lines: out }; }
  const target = invs.find((i) => i.id === c.removeFrom);
  const others = invs.filter((i) => i.id !== c.removeFrom);
  let plan;
  try { plan = D.planDuplicateRemoval(target, c.index, { others, invoiceId: target.id, by: 'script:fix-duplicate-stripe-entry-nbd-0181', now: new Date() }); }
  catch (e) { emit('STOP: ' + e.message); return { ok: false, lines: out }; }
  // Safety: the write touches only that one entry (append its negative), and the $450 check stays.
  const before = target.payments || [];
  const after = plan.patch.payments;
  const untouched = after.length === before.length + 1 && before.every((p, i) => after[i] === p);
  const checkKept = invs.some((inv) => (inv.payments || []).some((p) => cents(p.amount) === CHECK_CENTS && p.method !== 'stripe'));
  if (!untouched) { emit('STOP: the plan would change other entries'); return { ok: false, lines: out }; }
  emit('Plan: remove the copy at payments[' + c.index + '] on invoice ' + target.id + ' (' + c.why + ').');
  emit('  keeps the copy on invoice ' + plan.twin.invoiceId + ' (payments[' + plan.twin.index + '])');
  emit('  invoice ' + target.id + ': amountPaid ' + money(cents(plan.before.amountPaid)) + ' → ' + money(cents(plan.after.amountPaid))
    + ' · balanceDue → ' + money(cents(plan.after.balanceDue)) + ' · status ' + (plan.before.status || '?') + ' → ' + plan.after.status);
  emit('  Total paid across the two: ' + money(totalBefore) + ' → ' + money(totalBefore - plan.cents));
  if (target.source === 'stripe' && cents(plan.after.amountPaid) === 0 && cents(plan.after.balanceDue) > 0) {
    emit('  NOTE: invoice ' + target.id + ' is a copy the Stripe ledger made for this payment. After this it shows '
      + money(cents(plan.after.balanceDue)) + ' owed. Voiding it is a separate step that needs Joe\'s OK; this script does not do it.');
  }
  emit('  $450 check: ' + (checkKept ? 'found, not touched' : 'not found on these two invoices (nothing touched)'));
  if (!apply) { emit('DRY RUN: nothing written. Re-run with --apply to write exactly this change.'); return { ok: true, dryRun: true, lines: out, plan, choice: c }; }

  const ref = db.collection('invoices').doc(target.id);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    const cur = Object.assign({ id: s.id }, s.data());
    const p2 = D.planDuplicateRemoval(cur, c.index, { others, invoiceId: cur.id, by: 'script:fix-duplicate-stripe-entry-nbd-0181', now: new Date() });
    if (p2.cents !== plan.cents || (cur.payments || []).length !== before.length) throw new Error('the invoice changed since the dry run: run it again');
    tx.update(ref, p2.patch);
    tx.create(db.collection('payment_reversals').doc(cur.id + '_' + p2.entry.paymentId), {
      kind: 'duplicate_stripe_entry', invoiceId: cur.id, companyId: cur.companyId || null, leadId: cur.leadId || null,
      duplicateOf: p2.twin.invoiceId, paymentIntentId: p2.paymentIntentId, chargeId: p2.chargeId,
      paymentIndex: c.index, cents: -p2.cents, paymentAt: p2.entry.at, method: p2.entry.method,
      reason: p2.entry.reason, byUid: 'script:fix-duplicate-stripe-entry-nbd-0181', at: new Date(),
    });
  });
  emit('APPLIED: one duplicate entry removed from invoice ' + target.id + '. Stripe was not changed.');
  return { ok: true, dryRun: false, lines: out, plan, choice: c };
}

module.exports = { run, choose, copiesOf, PAYMENT_INTENT, INVOICES };

if (require.main === module) {
  run(process.argv.slice(2)).then((r) => {
    if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: r.ok, dryRun: r.dryRun, lines: r.lines }, null, 2));
    else console.log(r.lines.join('\n'));
    process.exit(r.ok ? 0 : 1);
  }).catch((e) => { console.error('ERROR: ' + (e && e.message)); process.exit(1); });
}
