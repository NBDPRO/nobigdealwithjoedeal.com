/**
 * tests/claim-lines-off-other-pages-2026-12-29.test.js - J-114, fourth draft
 * (Lincoln's Dec 29 read; Joe: "Draft it" for the same claim cleanup on the
 * site's other public pages).
 *
 * The insurance pages have their own guard. This one covers the town area
 * pages, the service pages and the cost and financing posts: NBD documents
 * damage and writes estimates, and the copy gives no advice on coverage,
 * deductibles, filing or adjusters.
 *
 *  1. None of that advice in page copy, metadata or JSON-LD.
 *     Skipped: generated job cards, shared partials, links to and buttons for
 *     the insurance pages, and pages the insurance draft rewrites.
 *  2. The FAQ on the page and its JSON-LD never disagree about insurance.
 *  3. The two public tools' result text says nothing about filing.
 *
 * Run: node tests/claim-lines-off-other-pages-2026-12-29.test.js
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

// Pages the insurance draft (same job) rewrites; its own test guards those.
const THEIRS = /^docs\/services\/(storm-damage.*|hail-damage-insurance-claim|emergency-roof-tarping|roof-replacement|roof-replacement-lexington-ky|gaf-timberline\/.*|tamko.*)\.html$/;
const PAGES = [];
for (const dir of ['docs/areas', 'docs/services']) {
  (function walk(d) {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(d + '/' + e.name);
      else if (/\.html$/.test(e.name) && !THEIRS.test(d + '/' + e.name)) PAGES.push(d + '/' + e.name);
    }
  })(dir);
}
PAGES.push('docs/about.html', 'docs/repair-or-replace.html', 'docs/free-tools/index.html', 'docs/blog/how-much-does-roof-cost-cincinnati-2026.html',
  'docs/blog/roof-financing-cincinnati-explained.html', 'docs/blog/signs-your-roof-needs-replacement-vs-repair.html');

const words = (h) => h
  .replace(/<!-- ?OURWORK-(STRIP|AREA|LOCAL)-START[\s\S]*?OURWORK-\1-END ?-->/g, '')
  .replace(/<!-- ?nbd:partial[\s\S]*?\/nbd:partial[^>]*-->/g, '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|svg)\b[\s\S]*?<\/\1>/g, '')
  .replace(/<a [^>]*href="\/(blog|guides|services\/(hail|storm))[^"]*"[^>]*>[\s\S]*?<\/a>/g, '')
  .replace(/manufacturer.s claims department|warranty claims?/gi, '')
  .replace(/https?:\/\/[^\s"')]+/g, '');

const ADVICE = [
  ['deductibles', /\bdeductib/i], ['ACV or RCV', /\bACV\b|\bRCV\b|actual cash value|replacement cost value/i],
  ['filing', /\bfil(e|ing) (a|the|your) (storm |hail |insurance )?claim|before you file|whether to file|\byou file\b/i],
  ['the claim', /\byour (storm |hail |insurance )?claims?\b|claim stays yours|own the claim/i],
  ['what insurance covers or pays', /\b(insurance|insurer|policy|carrier)s? (will |usually |often |may )?(cover|pay)s?\b|covered peril/i],
  ['the adjuster', /\badjusters?\b/i], ['supplements', /\bwrite a supplement|supplement support/i],
];
const find = (re, list) => list.filter((p) => re.test(words(read(p))));
for (const [name, re] of ADVICE) {
  const hits = find(re, PAGES);
  ok('no advice about ' + name + ' (' + PAGES.length + ' pages)', hits.length === 0,
    hits.slice(0, 8).map((p) => p + ': ' + (words(read(p)).match(new RegExp('.{0,60}(?:' + re.source + ').{0,40}', 'i')) || [''])[0]).join('\n      '));
}

const ins = /insur|deductib|\bclaim\b/i;
const plain = (t) => t.replace(/&rsquo;|&#39;|’/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/[▸▾+ ]+$/, '').trim();
let faqs = 0;
const split = PAGES.filter((p) => {
  const doc = parseTags(read(p));
  const asked = doc.$$('script[type="application/ld+json"]').map((el) => JSON.parse(el.html))
    .filter((d) => d['@type'] === 'FAQPage').flatMap((d) => d.mainEntity.map((x) => x.name));
  faqs += asked.length;
  const shown = new Set(doc.all.filter((el) => /^(summary|h[2-6]|button|dt|strong|span|p|div)$/.test(el.tag)).map((el) => plain(el.text)));
  return asked.some((x) => ins.test(x) && !shown.has(plain(x)));
});
ok('the FAQ structured data was read (' + faqs + ' questions)', faqs > 100);
ok('no JSON-LD question about insurance is missing from its page', split.length === 0, split.join(', '));

for (const f of ['docs/assets/js/roof-check.js', 'docs/assets/js/repair-or-replace.js']) {
  ok(path.basename(f) + ': the result text says nothing about filing', !/whether to file a claim|claim stays yours/.test(read(f)));
}
const stub = PAGES.filter((p) => /@STAT|@CUT|\\1/.test(words(read(p)).replace(/<script\b(?![^>]*ld\+json)[\s\S]*?<\/script>/g, '')));
ok('no placeholder text left on a page', stub.length === 0, stub.join(', '));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
