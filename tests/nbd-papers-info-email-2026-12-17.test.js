// Joe, 2026-12-14: every company-facing document and template shows
// info@nobigdealwithjoedeal.com as the contact, in place of jd@. The one
// exception is Zelle: Zelle is registered to jd@, so Zelle payment lines keep it.
//
// This suite covers the NBD contact on the supplement paper and the customer
// reminder-email footers (anniversary touch, dormant leads, review-request
// nudge), plus, since 2026-12-22, the server PDFs (letterhead, footer, "Prepared
// by"), the warranty certificate, the CRM email templates, and the two website
// emails that print their reply address in the footer. It does not cover mail plumbing (From, Reply-To, alert recipients),
// sign-in allowlists or Zelle lines, which stay on jd@.
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      ' + String(detail).slice(0, 400) : '')); }
}

const PAPERS = [
  'docs/pro/js/estimate-supplement.js', 'functions/anniversary-touch.js',
  'functions/dormant-leads.js', 'functions/review-request-nudge.js',
  'functions/render-pdf.js', 'functions/money-paper-logic.js', 'functions/email-functions.js',
  'docs/pro/js/document-generator.js', 'docs/pro/js/estimate-v2-ui.js', 'docs/pro/js/inspection-report-engine.js',
  'docs/pro/js/warranty-cert.js', 'docs/pro/js/email_system.js',
];
// These print REPLY_TO in the email's footer, so there it is the contact a homeowner reads.
const PRINTS_REPLY_TO = ['functions/guide-copy-logic.js', 'functions/storm-report-email.js'];
// A line that names Zelle, or that sets a From / Reply-To address, keeps jd@ on purpose.
const KEEPS_JD = /zelle|from:|fromAddress|reply_?to|REPLY_TO/i;

console.log('\nNBD papers show info@ as the contact (Zelle and mail plumbing keep jd@)');
for (const rel of PAPERS.concat(PRINTS_REPLY_TO)) {
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
  const left = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /jd@nobigdealwithjoedeal\.com/i.test(l) && (PRINTS_REPLY_TO.includes(rel) || !KEEPS_JD.test(l)));
  ok(rel + ': no jd@ contact line left', left.length === 0, left.map(([n, l]) => n + ': ' + l.trim()).join('\n      '));
}

const inv = { invoiceNumber: 'S-1', total: 100, lineItems: [{ description: 'Sample', qty: 1, unitPrice: 100 }] };
const paper = require('../functions/money-paper-logic.js').invoicePayload(inv, { id: 'L1', name: 'Pat Sample', address: '1 Test St' }, 'i1', Date.UTC(2026, 11, 22), null);
ok('the invoice PDF says prepared by Joe at info@', paper.preparedBy.email === 'info@nobigdealwithjoedeal.com', paper.preparedBy.email);
const GC = require('../functions/guide-copy-logic.js');
const mail = GC.emailHtml({ slug: GC.GUIDE_SLUGS[0], postalAddress: '' });
ok('the free guide email prints info@ and no jd@', /info@nobigdealwithjoedeal/.test(mail) && !/jd@/.test(mail));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
