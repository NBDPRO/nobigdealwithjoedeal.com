/**
 * tests/public-prices-off-2026-12-29.test.js - prices that came off the public
 * pages in J-114 group B (Lincoln's Dec 29 read, items S5 and S6).
 *
 *  1. The written roof report, gutter cleaning and the Roof Care Plan carry no
 *     price or discount in page copy, metadata, structured data or llms.txt.
 *     (The Care Plan's join form keeps its price: care-plan-page-2026-10-05.)
 *  2. The storm-damage hub keeps its job cards with no price range.
 *  3. Shingle color notes say "compatible", never "for matching repairs", and no
 *     page promises matching shingles.
 *
 *  4. The Milford job write-up and the Class 4 test drawing don't name Owens
 *     Corning, which NBD doesn't sell (Joe, 2026-12-29). Comparison posts stay.
 *
 *  5. No finished gutter job shows both its total and its length, and the Milford
 *     commercial rubber roof keeps its total without its size (Joe, 2026-12-29).
 *
 * The roof package ranges Joe approved on Dec 26 stay: roof-price-ranges-2026-12-26.
 *
 * Run: node tests/public-prices-off-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parseTags } = require('./lib/src-kit');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

const pages = ['docs/llms.txt', 'scripts/build-town-pages.mjs', 'docs/assets/images/illustrations/storm-inspection-checklist.svg'];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (!/^docs\/(pro|admin|sites|dev|tools|assets|pagefind|our-work)$/.test(rel)) walk(rel); }
    else if (/\.html$/.test(e.name)) pages.push(rel);
  }
})('docs');
for (const f of fs.readdirSync(path.join(ROOT, 'site-src/guides'))) if (/\.md$/.test(f)) pages.push('site-src/guides/' + f);

const none = (label, re) => { const hits = pages.filter((p) => re.test(read(p))); ok(label, hits.length === 0, hits.slice(0, 8).join(', ')); };
none('no page prices the written roof report', /report[^.<]{0,60}\$150|\$150[^.<]{0,20}report|"price":\s*"150"/i);
none('no page offers a half-off gutter cleaning', /half off/i);
none('no page says "for matching repairs", "matching shingles" or "shingles matched"', /matching (repairs|shingles)|shingles matched/i);
ok('gutter cleaning: no price range', !/\$\d/.test(read('docs/services/gutter-cleaning.html').replace(/<!-- OURWORK-STRIP-START[\s\S]*?OURWORK-STRIP-END -->/, '')));
for (const rel of ['docs/services/storm-damage.html', 'docs/services/gutter-cleaning.html']) {
  const doc = parseTags(read(rel));
  ok(`${rel}: job cards stay, with no price range`, doc.$$('.project.project-link').length > 0
    && doc.$$('.project-price').length === 0 && doc.$$('[data-price-context]').length === 0);
}
ok('llms.txt: no Care Plan price', !/\$199|\$19\/month|\$19 a month/.test(read('docs/llms.txt')));
ok('Milford job write-up names no Owens Corning product', !/owens corning/i.test(read('docs/assets/data/projects.json')));
none('no page cites Owens Corning for the UL 2218 test', /owenscorning\.com\/dms\/10028281|Owens Corning: how UL 2218/i);

// A finished gutter job may show its total or its length, never both: the two together give a price per foot.
const jobs = JSON.parse(read('docs/assets/data/projects.json')).projects;
const gutterJobs = jobs.filter((p) => p.services.some((x) => /^gutter/.test(x)) && p.priceLow);
const LENGTH = /\b\d[\d,]*[ -]?(ft|feet|foot|linear|lf)\b/i;
const both = gutterJobs.filter((p) => LENGTH.test([p.title, p.description, JSON.stringify(p.photos)].join(' ')));
ok('no priced gutter job states its length (' + gutterJobs.length + ' jobs)', gutterJobs.length > 0 && both.length === 0, both.map((p) => p.slug).join(', '));
none('no page gives that gutter job\'s length', /\b122 (ft|feet|linear)\b/i);
const rubber = jobs.find((p) => p.slug === 'milford-oh-commercial-epdm-rebuild-2023');
ok('the Milford rubber roof keeps its total and drops its size', rubber.priceLow > 0 && !/\bsquares?\b/i.test(rubber.title + ' ' + rubber.description));
none('no page gives the Milford rubber roof\'s size', /\b32 squares\b/i);

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
