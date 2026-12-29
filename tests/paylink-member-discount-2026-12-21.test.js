/**
 * tests/paylink-member-discount-2026-12-21.test.js — CRM sweep J-052.
 *
 * A Roof Care Plan member's repair estimate carries the member discount as an
 * ordinary row at a negative total (docs/pro/js/care-plan-discount.js), and
 * buildRowItems keeps it on the invoice. createStripePaymentLink treated it as
 * a product line, fell under the $1 floor and refused the link ("Line item
 * amount out of allowed range"), so the homeowner had no Pay button.
 *
 * This runs the REAL line-item and total-check block of functions/stripe.js
 * (sliced from the source, not a mirror), with a stub response object.
 *
 * Zero deps. Run: node tests/paylink-member-discount-2026-12-21.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'stripe.js'), 'utf8');
const start = src.indexOf('      const MIN_CENTS = 100;');
const endMark = "res.status(400).json({ error: 'Invoice total does not reconcile; refusing to create payment link' });";
const end = src.indexOf('}', src.indexOf('return;', src.indexOf(endMark))) + 1;

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

ok('control: the block is found in stripe.js', start > 0 && end > start);
const body = src.slice(start, end);
// eslint-disable-next-line no-new-func
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFn('invoice', 'invoiceId', 'db', 'res', 'decoded', 'logger',
  body + '\n return { lineItems, creditCents, discountCents: typeof discountCents === "number" ? discountCents : null };');

async function link(invoice) {
  let refused = null;
  const res = { status() { return { json(o) { refused = o.error; } }; } };
  // Each refusal in the block is "res.status(...).json(...); return;" — the
  // sliced body returns undefined there.
  const out = await run(invoice, 'INV-1', { doc: () => ({ get: async () => ({ exists: false }) }) }, res,
    { uid: 'u1' }, { error() {}, info() {} });
  return refused ? { error: refused } : (out || { error: 'returned early' });
}

(async () => {
  // $800 repair, 10% member discount -> $720 (no tax).
  const member = await link({ items: [{ description: 'Repair shingles', total: 800 }, { description: 'Roof Care Plan member — 10% off repairs', total: -80 }], tax: 0, total: 720 });
  ok('a member repair invoice gets a pay link (not refused)', !member.error, member.error);
  ok('...the discount nets off, never a negative Stripe line', !member.error && member.lineItems.every((l) => l.price_data.unit_amount > 0) && member.creditCents === 8000, member);
  ok('...and is counted as a discount, not a deposit credit', !member.error && member.discountCents === 8000, member && member.discountCents);

  // With tax: $1,000 repair, -$100 member line, 7% tax on $900 = $63 -> $963.
  const taxed = await link({ items: [{ total: 1000 }, { total: -100 }], tax: 63, total: 963 });
  ok('taxed member invoice reconciles to its total', !taxed.error, taxed.error);

  // Guards still hold.
  const tiny = await link({ items: [{ total: 0.5 }], tax: 0, total: 0.5 });
  ok('a positive line under $1 is still refused', tiny.error === 'Line item amount out of allowed range', tiny);
  const wrong = await link({ items: [{ total: 800 }, { total: -80 }], tax: 0, total: 800 });
  ok('a discount that does not match the total is still refused', /does not reconcile/.test(wrong.error || ''), wrong);
  const onlyNeg = await link({ items: [{ total: -80 }], tax: 0, total: -80 });
  ok('an invoice of only a discount line is refused', !!onlyNeg.error, onlyNeg);
  const dep = await link({ items: [{ total: 5000 }, { total: -2500, credit: true }], tax: 0, total: 2500 });
  ok('the deposit credit line works as before', !dep.error && dep.creditCents === 250000 && dep.discountCents === 0, dep);

  ok('the Balance due line names the discount apart from a deposit',
    /\$\{\(discountCents \/ 100\)\.toFixed\(2\)\} discount/.test(src) && /creditCents - roundDownCents - discountCents/.test(src));

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exit(1);
})();
