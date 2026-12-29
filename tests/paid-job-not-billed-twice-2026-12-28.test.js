/**
 * tests/paid-job-not-billed-twice-2026-12-28.test.js — a job paid in full is not
 * billed again. "Payment" on a paid job said "No invoice yet" and saved a second
 * full-price invoice whenever the customer record had no job on it, and after a
 * paid deposit it showed the whole price as owed.
 *
 * Made-up figures. Zero deps. Run: node tests/paid-job-not-billed-twice-2026-12-28.test.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const IP = require('../docs/pro/js/invoice-pipeline.js'), IFE = require('../functions/invoice-from-estimate.js');
let passed = 0, failed = 0;
function ok(name, cond, detail) { if (cond) passed++; else { failed++; console.log('  FAIL ' + name + (detail !== undefined ? ' - ' + JSON.stringify(detail) : '')); } }

const est = { id: 'E1', leadId: 'L1', grandTotal: 1000, subtotal: 1000, tax: 0, rows: [{ code: 'X', desc: 'Repair', quantity: 1, total: 1000, retailTotal: 1000 }] };
const paid = (o) => Object.assign({ id: 'I1', status: 'paid', total: 1000, amountPaid: 1000, estimateId: 'E1' }, o);
const target = (lead, invoices) => IP.recordPaymentTarget({ lead, invoices, estimate: est, estimateId: 'E1', totalsOpts: {} });

for (const [name, lead, stamp] of [['no job on the customer', {}, {}], ['a job on the customer, none on the invoice', { activeJobId: 'j1' }, {}], ['both stamped', { activeJobId: 'j1' }, { jobId: 'j1' }]]) {
  const full = target(lead, [paid(stamp)]);
  ok(name + ': paid in full is said, not billed again', full.kind === 'paid' && full.totalCents === 100000 && full.invoiceId === 'I1', full);
  const half = target(lead, [paid(Object.assign({ total: 400.5, amountPaid: 400.5 }, stamp))]);
  ok(name + ': after a paid deposit, only what is left', half.kind === 'estimate' && half.totalCents === 59950 && half.creditedCents === 40050, half);
}
ok('nothing billed yet: the whole estimate', JSON.stringify(target({}, [])) === JSON.stringify({ kind: 'estimate', estimateId: 'E1', totalCents: 100000, supplementCents: 0, jobId: null }));
ok('an open invoice is still the one that gets paid', target({}, [paid({ status: 'sent', amountPaid: 0 })]).kind === 'existing');
ok('an earlier job\'s paid invoice, from another estimate, is still not this job\'s', target({}, [paid({ estimateId: 'OLD' })]).totalCents === 100000 && !target({}, [paid({ estimateId: 'OLD' })]).creditedCents);
ok('a voided one covers nothing', target({}, [paid({ status: 'void' })]).kind === 'estimate');

for (const [who, api] of [['the page', IP], ['the server', IFE]]) {
  const plan = (o) => api.planJobInvoice(100000, [paid({})], 'j1', o);
  ok(who + ': the invoice maker sees it too', plan({ estimateId: 'E1' }).reason === 'billed_in_full' && plan({}).action === 'create');
}
const block = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n').match(/nbd:job-billing:start[\s\S]*?nbd:job-billing:end/)[0];
ok('page and server share one rule', block('docs/pro/js/invoice-pipeline.js') === block('functions/invoice-from-estimate.js'));

const src = fs.readFileSync(path.join(ROOT, 'docs/pro/js/invoice-pipeline.js'), 'utf8');
ok('a paid job opens no payment sheet', /target\.kind === 'paid'[\s\S]{0,220}return false/.test(src));
ok('a payment taken inside the invoice repaints the customer page', /case 'markPaid':[^\n]*window\.loadInvoices\(window\._customerId\)/.test(src));
for (const f of ['functions/deposit-draft-logic.js', 'functions/supplement-invoice.js']) ok(f + ' passes the estimate', /soleJobOf\([^\n]*estimateId/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
