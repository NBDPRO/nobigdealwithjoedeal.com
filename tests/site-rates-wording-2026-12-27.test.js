/**
 * tests/site-rates-wording-2026-12-27.test.js - no public page plays down what
 * a claim does to insurance rates, and no job write-up sells matching (J-080).
 *
 * The Fairfield page said one weather claim "typically does not raise rates".
 * Nobody but the insurer can say that, so the answer sent people to their
 * agent or insurer, and since 2026-12-29 (J-114) the question is off the page. The Franklin job, an insurance job, said matching an aged
 * roof is most of the skill; claims work never argues matching.
 *
 * Run: node tests/site-rates-wording-2026-12-27.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseTags } = require('./lib/src-kit');
const DOCS = path.join(__dirname, '..', 'docs');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

const BANNED = [
  /typically does not raise rates|less likely to trigger rate increases/i,
  /acts of nature, not policyholder negligence|generally treated differently than at-fault/i,
  /matching an aged roof|every mismatch in a repair/i,
];
const hit = (t) => BANNED.map((re) => t.match(re)).filter(Boolean).map((m) => m[0]);
ok('control: the old lines trip the scan',
  hit('A single weather-related claim typically does not raise rates — weather events').length > 0 && hit('Matching an aged roof is most of the skill').length > 0);

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (path.relative(DOCS, p) !== 'pro') walk(p, out); }
    else if (/\.(html|json|txt)$/.test(e.name)) out.push(p);
  }
  return out;
}
const files = walk(DOCS, []);
ok('the scan covers the public site (> 300 files)', files.length > 300, 'files=' + files.length);
const found = files.flatMap((f) => hit(fs.readFileSync(f, 'utf8')).map((m) => path.relative(DOCS, f) + ': "' + m + '"'));
ok('no public page carries the old lines', found.length === 0, found.join('\n      '));

// 2026-12-29 (J-114, Joe): the insurance pages give no claim advice at all, so
// the rates question came off these pages, copy and structured data alike.
const ASKS_RATES = /insurance rates|raise my (rates|premium)/i;
for (const page of ['storm-damage-fairfield-oh', 'storm-damage-mt-orab-oh', 'storm-damage-lexington-ky']) {
  const doc = parseTags(fs.readFileSync(path.join(DOCS, 'services', page + '.html'), 'utf8'));
  const shown = doc.$$('.faq-q').map((el) => el.text);
  const structured = doc.$$('script[type="application/ld+json"]').map((el) => JSON.parse(el.html))
    .filter((d) => d['@type'] === 'FAQPage').flatMap((d) => d.mainEntity).map((q) => q.name);
  ok(page + ': the FAQ no longer asks about insurance rates', shown.length > 0 && !shown.some((q) => ASKS_RATES.test(q)), shown.join(' | '));
  ok(page + ': the search-engine copy says the same', structured.length > 0 && !structured.some((q) => ASKS_RATES.test(q)), structured.join(' | '));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
