// Joe, 2026-12-14: every company-facing document and template shows
// info@nobigdealwithjoedeal.com as the contact, in place of jd@. The one
// exception is Zelle: Zelle is registered to jd@, so Zelle payment lines keep it.
//
// This suite covers the NBD contact on the supplement paper and the customer
// reminder-email footers (anniversary touch, dormant leads, review-request
// nudge). It does not cover mail plumbing (From, Reply-To, alert recipients),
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
];
// A line that names Zelle, or that sets a From / Reply-To address, keeps jd@ on purpose.
const KEEPS_JD = /zelle|from:|fromAddress|reply_?to|REPLY_TO/i;

console.log('\nNBD papers show info@ as the contact (Zelle and mail plumbing keep jd@)');
for (const rel of PAPERS) {
  const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
  const left = lines.map((l, i) => [i + 1, l]).filter(([, l]) => /jd@nobigdealwithjoedeal\.com/i.test(l) && !KEEPS_JD.test(l));
  ok(rel + ': no jd@ contact line left', left.length === 0, left.map(([n, l]) => n + ': ' + l.trim()).join('\n      '));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
