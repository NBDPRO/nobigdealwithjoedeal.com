/**
 * customer-output-no-op-no-hours-2026-12-14.test.js
 *
 * Joe, 2026-12-14 (NBD-9417 quote test, PR #3480 fixes 1-3):
 *   1. Overhead & Profit never prints as its own row on anything a customer
 *      sees. It is spread into the line prices, so the lines still add up to
 *      the same subtotal to the cent. The O&P figure stays internal.
 *   2. Hours never print on customer output. He prices flat rate: a line the
 *      builder saved in hours ("2.00HR") prints as qty 1, unit JOB, at the
 *      line's total.
 *
 * Covers the readers every customer surface goes through: buildDisplayRows /
 * buildDocLineItems (estimate link, portal, e-sign contract, customer PDF,
 * document templates; both copies) and the invoice line items (both copies).
 *
 * Pure Node: node tests/customer-output-no-op-no-hours-2026-12-14.test.js
 */
'use strict';
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CR_WEB = require(path.join(ROOT, 'docs/pro/js/customer-estimate-rows.js'));
const CR_FN = require(path.join(ROOT, 'functions/customer-estimate-rows.js'));
const IP_WEB = require(path.join(ROOT, 'docs/pro/js/invoice-pipeline.js'));
const IP_FN = require(path.join(ROOT, 'functions/invoice-from-estimate.js'));

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}
const cents = (n) => Math.round(Number(n) * 100);
const sumC = (rows, key) => rows.reduce((s, r) => s + cents(r[key || 'total']), 0);
const OP_RE = /overhead|profit|o\s*&\s*p/i;

// A V2 line-item estimate: two priced lines, one pass-through fee, one hourly
// labor line, O&P of $750 on a $3,000 base. Prices are round on purpose so
// the hand-figured spread below is easy to check.
const v2 = () => ({
  materialMarkupPct: 0.25, overhead: 300, profit: 450, overheadPct: 0.10, profitPct: 0.15,
  subtotal: 3750, grandTotal: 3750, taxAmount: 0,
  rows: [
    { code: 'SHNG', desc: 'Shingles', qty: '10.00SQ', unit: 'SQ', quantity: 10, total: 2000, retailTotal: 2000 },
    { code: 'GUT', desc: 'Gutter', qty: '40.00LF', unit: 'LF', quantity: 40, total: 600, retailTotal: 600 },
    { code: 'LAB', desc: 'Carpentry', qty: '2.00HR', unit: 'HR', quantity: 2, total: 400, retailTotal: 400 },
  ],
});

for (const [label, CR] of [['web', CR_WEB], ['functions', CR_FN]]) {
  console.log('\nbuildDisplayRows / buildDocLineItems (' + label + ')');
  const rows = CR.buildDisplayRows(v2());
  ok(label + ': no O&P row', !rows.some((r) => r.code === 'O&P' || OP_RE.test(r.desc)), rows.map((r) => r.desc));
  ok(label + ': three lines, nothing else (no tax, no rounding)', rows.length === 3, rows.length);
  ok(label + ': the lines still add up to the $3,750 subtotal to the cent', sumC(rows) === 375000, sumC(rows));
  // $750 over $3,000 is 25%: $2,000 → $2,500, $600 → $750, $400 → $500.
  ok(label + ': O&P spread in proportion ($2,500 / $750 / $500)',
    rows.map((r) => cents(r.total)).join() === '250000,75000,50000', rows.map((r) => r.total));
  ok(label + ': the unit rate follows the new line price ($250.00 / SQ)', rows[0].rate === '$250.00', rows[0].rate);
  const lab = rows[2];
  ok(label + ': the hourly line prints qty 1 JOB', lab.qty === '1 JOB', lab.qty);
  ok(label + ': the hourly line prints its total as the rate', lab.rate === '$500.00', lab.rate);
  ok(label + ': no customer row says HR or hours', !rows.some((r) => /HRS?\b|hour/i.test(r.qty + ' ' + r.rate)), rows.map((r) => r.qty));

  const items = CR.buildDocLineItems(v2());
  ok(label + ': document line items have no O&P line', !items.some((i) => OP_RE.test(i.description)), items.map((i) => i.description));
  ok(label + ': document line items add up to the subtotal', sumC(items) === 375000, sumC(items));
  const di = items.find((i) => i.code === 'LAB');
  ok(label + ': document hourly line is 1 JOB at its total', di && di.qty === 1 && di.unit === 'JOB' && cents(di.rate) === 50000, di);

  // Odd cents: $100 O&P over three $33.33-ish lines must still foot exactly.
  const odd = { materialMarkupPct: 0.25, overhead: 40, profit: 60, subtotal: 200, grandTotal: 200,
    rows: [{ code: 'A', desc: 'a', qty: '1.00EA', total: 33.33, retailTotal: 33.33 },
      { code: 'B', desc: 'b', qty: '1.00EA', total: 33.33, retailTotal: 33.33 },
      { code: 'C', desc: 'c', qty: '1.00EA', total: 33.34, retailTotal: 33.34 }] };
  const or = CR.buildDisplayRows(odd);
  ok(label + ': odd cents still foot to the subtotal exactly', sumC(or) === 20000 && or.length === 3, or.map((r) => r.total));

  // Tax and rounding rows still follow the (spread) lines.
  const taxed = Object.assign(v2(), { taxAmount: 262.5, taxRate: 0.07, grandTotal: 4025 });
  const tr = CR.buildDisplayRows(taxed);
  ok(label + ': with tax, the lines + tax + rounding foot to the price', sumC(tr) === 402500 && tr.some((r) => r.code === 'TAX'), tr.map((r) => [r.code, r.total]));
  ok(label + ': with tax, still no O&P row', !tr.some((r) => OP_RE.test(r.desc)));

  // A classic doc and a doc without O&P are unchanged except for hours.
  const plain = { rows: [{ code: 'X', desc: 'Repair', qty: '3.00 HRS', rate: '$90/HR', total: 270 }] };
  const pr = CR.buildDisplayRows(plain);
  ok(label + ': a classic hourly row prints 1 JOB at $270.00', pr.length === 1 && pr[0].qty === '1 JOB' && pr[0].rate === '$270.00' && cents(pr[0].total) === 27000, pr);
}

for (const [label, IP] of [['web invoice', IP_WEB], ['server invoice', IP_FN]]) {
  console.log('\nbuildRowItems (' + label + ')');
  const items = IP.buildRowItems(v2());
  ok(label + ': no O&P line', !items.some((i) => OP_RE.test(i.description)), items.map((i) => i.description));
  ok(label + ': items add up to the subtotal', sumC(items) === 375000, sumC(items));
  const lab = items.find((i) => i.description === 'Carpentry');
  ok(label + ': the hourly line bills quantity 1 at its total', lab && lab.quantity === 1 && cents(lab.unitPrice) === 50000 && cents(lab.total) === 50000, lab);
  ok(label + ': unit price × quantity is the line total on every line', items.every((i) => Math.abs(cents(i.unitPrice) * i.quantity - cents(i.total)) <= Math.max(1, i.quantity)), items);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
