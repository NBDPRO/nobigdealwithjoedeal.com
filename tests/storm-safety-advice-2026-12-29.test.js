/**
 * tests/storm-safety-advice-2026-12-29.test.js - what the public site tells a
 * homeowner to do about a leak, the gutters, the roof and the attic
 * (J-114 group C, from Lincoln's Dec 29 read).
 *
 *  1. Water near anything electrical: stay away and call a licensed electrician.
 *     Never "switch the breaker off", never "make a hole in the ceiling".
 *  2. Gutters are checked from the ground.
 *  3. Nobody is told to get on the roof or up a ladder.
 *  4. The attic is looked into from its access opening, never walked.
 *
 * Run: node tests/storm-safety-advice-2026-12-29.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

// Every public page and guide source (not the CRM, not admin).
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (!/^docs\/(pro|admin|sites|dev|tools|assets|pagefind)$/.test(rel)) walk(rel); }
    else if (/\.html$/.test(e.name)) pages.push(rel);
  }
})('docs');
for (const f of fs.readdirSync(path.join(ROOT, 'site-src/guides'))) if (/\.md$/.test(f)) pages.push('site-src/guides/' + f);
// 2026-12-29 (Lincoln): the plain-text copy of the site repeats the posts, so it gets the same check.
pages.push('docs/llms-full.txt');

const UNSAFE = [
  /circuit off at the breaker/i, /switch that breaker off/i, /small hole at the lowest point/i, /relieve a bulging ceiling/i,
  /ground or a short ladder/i, /run a hose into/i, /if you can safely get on your roof/i, /can't safely get on the roof/i,
  /from a ladder up close/i, /stay on the ladder or on the attic joists/i, /walk the attic/i, /take a flashlight up/i,
];
ok('pages were found to scan', pages.length > 200, String(pages.length));
for (const re of UNSAFE) {
  const hits = pages.filter((p) => re.test(read(p)));
  ok(`no public page says ${re}`, hits.length === 0, hits.join(', '));
}

const text = (rel) => read(rel).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const LEAK = ['docs/blog/roof-leak-after-winter-storm-what-to-do.html', 'docs/services/roof-leaking-around-chimney.html',
  'docs/services/roof-leak-repair.html', 'docs/guides/kentucky-ohio-storm-claim-guide.html'];
for (const rel of LEAK) {
  const t = text(rel);
  const electric = t.search(/If water is near a light fixture, ceiling fan, switch, outlet or electrical panel, stay away/);
  const bucket = t.search(/\b(buckets?|put a container under)\b/i);
  ok(`${rel}: the electrical warning comes before the bucket`, electric > -1 && bucket > electric, `${electric} / ${bucket}`);
  ok(`${rel}: says to call a licensed electrician`, /Call a licensed electrician/.test(t));
}
for (const rel of ['docs/blog/frost-in-attic-leak-or-condensation.html', 'docs/blog/late-winter-roof-check.html',
  'docs/blog/hail-season-prep-checklist.html', 'docs/guides/home-care-warranty-card.html', 'docs/guides/hail-photo-baseline-sheet.html']) {
  ok(`${rel}: the attic is looked at from its access opening`, /only from (the|its) access opening/i.test(text(rel)));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
