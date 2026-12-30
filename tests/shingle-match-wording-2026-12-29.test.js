/**
 * tests/shingle-match-wording-2026-12-29.test.js - five service pages talk
 * about compatible, available shingles and never promise a match (J-114).
 *
 * Lincoln's Dec 29 read; Joe's standing rule is compatibility, availability and
 * repairability. Page addresses and image file names that hold the word stay:
 * only the text a reader or a search engine sees is checked.
 *
 * Run: node tests/shingle-match-wording-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseTags } = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

// Visible text plus the FAQ answers search engines read. Tags are dropped, and every href and src with them.
function words(html) {
  const faq = [...html.matchAll(/"(?:name|text)":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]).join(' ');
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ') + ' ' + faq;
}
const matches = (html) => words(html).match(/\bmatch(?:es|ed|ing)?\b[^.]{0,60}/gi) || [];

ok('the check catches the old wording, and leaves page addresses alone',
  matches('<p>Can you match my existing shingles?</p>').length === 1
  && matches('<a href="/our-work/franklin-oh-color-matched-shingle-repair-2023">See this job</a>').length === 0);

for (const slug of ['roof-repair', 'roof-repair-west-chester-oh', 'roof-repair-erlanger-ky', 'roof-repair-fairfield-oh', 'roof-replacement-indian-hill-oh']) {
  const html = fs.readFileSync(path.join(ROOT, 'docs/services', slug + '.html'), 'utf8');
  const hits = matches(html);
  ok(slug + ': has its FAQ and promises no shingle match', parseTags(html).$$('.faq-q').length > 0 && hits.length === 0, hits.join(' | '));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
