/**
 * tests/audit-customer-page-bugs-2026-12-22.test.js: the rules of the
 * read-only check scripts/audit-customer-page-bugs-2026-12-22.js, on made-up
 * records, and that the script writes nothing.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'scripts', 'audit-customer-page-bugs-2026-12-22.js');
const A = require(FILE);
const QQ = require('../functions/quick-quote-logic');

const inv = { status: 'paid', total: 600, amountPaid: 600, stripeInvoiceId: 'plink_1', payments: [{ amount: 600, method: 'check' }] };
assert.strictEqual(A.payLinkFinding(inv), 'link_left_open');
assert.strictEqual(A.payLinkFinding(Object.assign({}, inv, { payments: [{ amount: 600, method: 'stripe' }] })), '');
assert.strictEqual(A.payLinkFinding(Object.assign({}, inv, { payLinkClosedId: 'plink_1' })), '');
assert.strictEqual(A.payLinkFinding(Object.assign({}, inv, { amountPaid: 1200 })), 'overpaid');
assert.strictEqual(A.payLinkFinding({ status: 'sent', total: 600, stripeInvoiceId: 'plink_1' }), '');
assert.strictEqual(A.payLinkFinding({ status: 'void', total: 600, stripeInvoiceId: 'in_1' }), '');

const o = (state, offerMs, signedMs, estimateId) => ({ estimateId: estimateId || 'E1', state, offerMs, signedMs: signedMs || 0 });
const kinds = (l) => A.twoContracts(l).map((f) => f.kind);
assert.deepStrictEqual(kinds([o('signed', 20, 30), o('signed', 10, 40)]), ['older_signed_last']);
assert.deepStrictEqual(kinds([o('signed', 10, 15), o('signed', 20, 40)]), ['signed_twice']);
assert.deepStrictEqual(kinds([o('signed', 20, 30), o('open', 10)]), ['signed_and_still_open']);
assert.deepStrictEqual(kinds([o('open', 20), o('open', 10)]), ['two_open']);
assert.deepStrictEqual(kinds([o('signed', 20, 30), o('open', 10, 0, 'E2')]), []);

const box = (role, done) => '<div class="b" data-nbd-sig="' + role + '" data-required="true"' + (done ? ' data-nbd-sig-finalized="1"' : '') + '>x</div>';
assert.strictEqual(A.contractorBoxFilled(box('homeowner') + box('rep'), box('homeowner', 1) + box('rep', 1)), true);
assert.strictEqual(A.contractorBoxFilled(box('homeowner') + box('rep'), box('homeowner', 1) + box('rep')), false);
assert.strictEqual(A.contractorBoxFilled(box('homeowner') + box('rep', 1), box('homeowner', 1) + box('rep', 1)), false);

const quote = (d) => QQ.toEstimateRecord(QQ.buildModel({ lines: [{ text: 'Repair', cents: d * 100 }] }));
const stale = quote(5000); stale.quickQuote.termsText = quote(3000).quickQuote.termsText;
assert.strictEqual(A.quoteTermsWrong(quote(5000), QQ), false);
assert.strictEqual(A.quoteTermsWrong(stale, QQ), true);
stale.quickQuote.termsText = 'Half now, half later.';
assert.strictEqual(A.quoteTermsWrong(stale, QQ), false);

const src = fs.readFileSync(FILE, 'utf8');
assert.ok(!/\.(update|set|delete|create|add|save|commit)\(\s*[{'"`]/.test(src) && !/runTransaction|batch\(\)/.test(src), 'the script writes nothing');
console.log('audit-customer-page-bugs: passed, 0 failed');
