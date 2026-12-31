/**
 * tests/written-report-free-2026-12-31.test.js — the written photo report is
 * free (Joe, 2026-12-31), so nothing a homeowner, buyer, seller or agent reads
 * may say it is ordered, priced or quoted.
 *
 * Reads every public page (docs/, minus the CRM), the town-page generator, the
 * guide sources and the automatic reply to a new lead. A commercial roof is
 * still "quoted before I go up"; that line is allowed.
 *
 * Run: node tests/written-report-free-2026-12-31.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./lib/src-kit');

const T = K.suite('\nWRITTEN REPORT IS FREE — no page or reply puts a price on it');
const { ok } = T;
const ROOT = path.join(__dirname, '..');

function walk(dir, exts, out) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    // llms-full.txt mirrors these pages and is rebuilt at deploy (build-llms-modes).
    if (rel === 'docs/pro' || rel === 'docs/admin' || rel === 'docs/llms-full.txt') continue;
    if (e.isDirectory()) walk(rel, exts, out);
    else if (exts.test(e.name)) out.push(rel);
  }
  return out;
}
const norm = (s) => String(s).replace(/&rsquo;|&lsquo;|&#39;|[‘’]/g, "'")
  .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

// Each one is a way the site used to say it, or could say it again.
const PRICED = [
  /\b(price|cost|fee)\b[^.]{0,20}\b(beforehand|before you order)\b/i,
  /\breport\b[^.]{0,60}\bgive you (its|the report's) price\b/i,
  /\border(ed|ing)? (the|a|your) (multi-page |full |formal )?(written |photo )+report\b/i,
  /\b(written|photo) (photo )?report\b[^.$]{0,40}\$\s*\d/i,
];

T.section('public pages, guide sources, generator, lead reply');
const files = walk('docs', /\.(html|txt|md)$/, []).concat(
  walk('site-src', /\.(md|json|html)$/, []),
  ['scripts/build-town-pages.mjs', 'functions/lead-alert.js']);
ok('found the public pages', files.length > 200, files.length);
const hits = [];
for (const f of files) {
  const text = norm(K.read(f));
  for (const re of PRICED) {
    const m = text.match(re);
    if (m) hits.push(f + ': ' + m[0].slice(0, 140));
  }
}
ok('no priced, ordered or "price beforehand" report anywhere', hits.length === 0, hits.join('\n      '));

T.section('it says free where people ask');
for (const [f, line] of [
  ['docs/services/real-estate-roof-inspection.html', 'the multi-page written report with photos is free too, and you get it the same day.'],
  ['docs/services/how-old-is-my-roof.html', 'and the report is free. You get it the same day.'],
  ['docs/services/roof-inspection-mason-oh.html', 'a written report with photos is free too, on request.'],
  ['docs/guides/compare-roofing-quotes-checklist.html', "I'll write a full report on request, and it's free too."],
  ['functions/lead-alert.js', 'If you want it in writing, the photo report is free too.'],
]) ok(f, norm(K.read(f)).includes(line));

T.section('hidden FAQ data says what the page says');
for (const f of [
  'docs/services/real-estate-roof-inspection.html',
  'docs/services/how-old-is-my-roof.html',
  'docs/services/roof-inspection.html',
]) {
  const doc = K.parseTags(K.read(f));
  const faq = doc.$$('script').filter((s) => s.attrs.type === 'application/ld+json')
    .map((s) => JSON.parse(s.text)).find((j) => j['@type'] === 'FAQPage');
  const visible = doc.$$('.faq-a').map((a) => norm(a.html));
  const differ = (faq ? faq.mainEntity : []).filter((q) => /report/i.test(q.acceptedAnswer.text)
    && !visible.some((v) => v.startsWith(norm(q.acceptedAnswer.text))));
  ok(f + ': every answer about the report matches the visible one', faq && differ.length === 0,
    differ.map((q) => q.name).join(' | '));
}

T.done();
