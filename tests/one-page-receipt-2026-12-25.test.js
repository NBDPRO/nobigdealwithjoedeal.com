/**
 * tests/one-page-receipt-2026-12-25.test.js
 *
 * WHY: a paid customer's receipt PDF came out as three pages: a cover, the
 * detail, and a last page with little but the credential badges (template
 * sweep, J-056). It is one page now. Chrome isn't available to this suite, so
 * the page count was checked by hand (photo, long names, three credits, no
 * photo, another company); this holds what made it one page, and that nothing
 * a customer needs was dropped on the way.
 *
 * Run: node tests/one-page-receipt-2026-12-25.test.js
 */
'use strict';
const path = require('path');
const { suite } = require('./lib/src-kit');
const { ok, section, done } = suite('ONE-PAGE RECEIPT');
const FN = path.join(__dirname, '..', 'functions');

const at = new Date('2026-12-20T17:00:00Z'), NOW = +at;
const lead = { firstName: 'Sample', lastName: 'Customer', address: '12 Sample St, Goshen, OH 45122' };
const inv = (o) => Object.assign({ customerName: 'Sample Customer', customerAddress: lead.address, invoiceNumber: 'INV-1042', projectLine: 'Roof replacement',
  items: [{ description: 'Roof replacement', quantity: 1, unitPrice: 10000, total: 10000 }], subtotal: 10000, total: 10000, status: 'paid', amountPaid: 10000,
  payments: [{ amount: 4000, method: 'check', at }, { amount: 6000, method: 'zelle', reference: 'ZL-88172', at }] }, o);
const body = (html) => String(html).replace(/<style[\s\S]*?<\/style>/g, '');
const text = (html) => body(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

(async () => {
  const R = require(path.join(FN, 'render-pdf.js')), P = require(path.join(FN, 'money-paper-logic.js'));
  const make = async (o, plate, opts) => (await R.buildDocHtml('receipt', P.receiptPayload(inv(o), lead, 'NBD-2026-1220-0003', NOW, plate || null, opts), null)).html;

  section('The page');
  const full = await make({}, { url: 'https://example.test/after.jpg', caption: 'After: front of the home' });
  ok('nothing asks for a second page', !/class="[^"]*\bpage-break\b/.test(body(full)));
  ok('one heading, not a cover and then a second title', (body(full).match(/cover-v2-tagline/g) || []).length === 1 && !/hero-title/.test(body(full)));
  ok('the cover\'s strip of repeated numbers is gone', !/cover-v2-meta/.test(body(full)));
  const css = (full.match(/<style[\s\S]*?<\/style>/g) || []).join('');
  ok('the cover no longer claims a full page of height (the last rule wins)', /min-height:\s*0/.test(css.slice(css.lastIndexOf('min-height: 7.2in'))));

  section('What it still says');
  const t = text(full);
  ['Paid in full.', 'Keep it with your project documents for warranty and tax purposes', 'Sample Customer', '12 Sample St, Goshen, OH 45122', 'Roof replacement',
    'Amount Received $6,000', 'Posted December 20, 2026', 'Method Zelle', 'Date Posted December 20, 2026', 'Receipt No. NBD-2026-1220-0003',
    'Reference / Check No. ZL-88172', 'Applied To Invoice INV-1042', 'Contract total $10,000', 'Prior payments received −$4,000', 'This payment −$6,000',
    'Balance remaining $0', 'After: front of the home'].forEach((s) => ok('"' + s + '"', t.includes(s), t));
  ok('the photo prints', body(full).includes('https://example.test/after.jpg'));
  const plain = await make({});
  ok('no photo: no empty photo frame', !/rct-photo/.test(body(plain)));
  const dep = text(await make({ total: 5000, amountPaid: 5000, payments: [{ amount: 5000, method: 'check', at }] }, null, { settles: false }));
  ok('a deposit receipt says "Payment received.", never "Paid in full."', /Payment received\./.test(dep) && !/Paid in full/i.test(dep), dep);
  done();
})().catch((e) => { console.log('  ✗ crashed: ' + (e && e.stack)); process.exit(1); });
