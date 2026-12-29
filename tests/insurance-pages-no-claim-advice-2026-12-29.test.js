/**
 * tests/insurance-pages-no-claim-advice-2026-12-29.test.js - J-114 group D
 * (Lincoln's Dec 29 read; Joe: "insurance pages with no claim advice").
 *
 * NBD documents damage and writes estimates. The pages rewritten here say so,
 * and give no advice on coverage, deductibles, filing, rates or adjusters.
 *
 *  1. The rewritten posts, hub, guides and all town storm pages carry none of
 *     that advice in page copy, metadata or JSON-LD. Generated job cards are
 *     skipped: a finished job may say it was an insurance job.
 *  2. The posts keep their old addresses and say what NBD does not do.
 *  3. The visible FAQ and the FAQPage JSON-LD on each town storm page agree.
 *  4. No page sells Class 4 shingles on an insurance discount.
 *
 * Run: node tests/insurance-pages-no-claim-advice-2026-12-29.test.js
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

const POSTS = ['does-homeowner-insurance-cover-hail-damage-ohio', 'how-to-file-storm-damage-insurance-claim-ohio', 'how-long-roof-insurance-claim-ohio',
  'can-i-keep-insurance-check-not-fix-roof', 'my-roof-is-too-old-will-insurance-still-pay', 'state-farm-allstate-roof-claims-ohio',
  'what-to-expect-roof-insurance-adjuster-visit'].map((s) => 'docs/blog/' + s + '.html');
const OTHER = ['docs/blog/hail-season-prep-checklist.html', 'docs/blog/cincinnati-hail-season-2026.html', 'docs/blog/why-class-4-impact-shingles.html',
  'docs/services/hail-damage-insurance-claim.html', 'docs/services/storm-damage.html', 'docs/services/emergency-roof-tarping.html',
  'docs/guides/kentucky-ohio-storm-claim-guide.html', 'site-src/guides/kentucky-ohio-storm-claim-guide.md'];
const TOWNS = fs.readdirSync(path.join(ROOT, 'docs/services')).filter((f) => /^storm-damage-.+\.html$/.test(f)).map((f) => 'docs/services/' + f);

// The guide's red-flag list quotes what a bad contractor asks for; that is not NBD advice.
const words = (h) => h
  .replace(/Wants you to sign over your claim or your insurance check|Calls themselves an adjuster/g, '')
  .replace(/<!-- ?OURWORK-(STRIP|AREA|LOCAL)-START[\s\S]*?OURWORK-\1-END ?-->/g, '')
  .replace(/<!-- ?nbd:partial[\s\S]*?\/nbd:partial[^>]*-->/g, '')
  .replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|svg)\b[\s\S]*?<\/\1>/g, '')
  .replace(/(href|src|srcset|id|class|data-[a-z-]+)="[^"]*"/g, '')
  .replace(/https?:\/\/[^\s"')]+/g, '');

const ADVICE = [
  ['deductibles', /\bdeductib/i], ['ACV or RCV', /\bACV\b|\bRCV\b|actual cash value|replacement cost value/i],
  ['filing', /\bfil(e|ing) (a|the|your) (storm |hail |insurance )?claim|before you file|whether to file/i],
  ['"your claim"', /\byour (storm |hail |insurance )?claims?\b/i], ['your policy or carrier', /\byour (homeowner.?s? )?(insurance )?(policy|carrier)\b/i],
  ['rates or premiums', /raise (my|your) (insurance )?rates|insurance (premium )?discount|premium discount/i],
  ['the adjuster', /\b(your|the|an|insurance) adjusters?\b/i], ['supplements', /\bsupplement (?:process|\()|write a supplement/i],
  ['matching', /matched to original|matching (shingles|repairs)/i],
];
for (const [name, re] of ADVICE) {
  const hits = POSTS.concat(OTHER, TOWNS).filter((p) => re.test(words(read(p))));
  ok('no advice about ' + name + ' on the rewritten pages', hits.length === 0, hits.slice(0, 6).map((p) => p + ': ' + (words(read(p)).match(new RegExp('.{0,60}(?:' + re.source + ').{0,40}', 'i')) || [''])[0]).join('\n      '));
}
ok('all 30 town storm pages are checked', TOWNS.length === 30, String(TOWNS.length));

for (const p of POSTS) {
  const h = read(p), url = 'https://nobigdealwithjoedeal.com/' + p.slice(5, -5);
  ok(path.basename(p, '.html') + ': same address, says what NBD does not do',
    h.includes('<link rel="canonical" href="' + url + '">') && h.includes('We do not advise on insurance coverage or negotiate with insurers.'));
}

const dec = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/[▸►]|&#9658;/g, '').replace(/\s+/g, ' ').trim();
const bad = TOWNS.filter((p) => {
  const h = read(p);
  const seen = [...h.matchAll(/<div class="faq-q">([\s\S]*?)<\/div>/g)].map((m) => dec(m[1]));
  const ld = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((x) => x['@type'] === 'FAQPage');
  return !ld || !seen.length || JSON.stringify(ld.mainEntity.map((q) => dec(q.name))) !== JSON.stringify(seen);
});
ok('town storm pages: the FAQ and its JSON-LD ask the same questions', bad.length === 0, bad.join(', '));

const pages = ['docs/llms.txt', 'docs/assets/js/inline/c00f1acac9.js'];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (!/^docs\/(pro|admin|sites|dev|tools|assets|pagefind)$/.test(rel)) walk(rel); }
    else if (/\.html$/.test(e.name)) pages.push(rel);
  }
})('docs');
const disc = pages.filter((p) => /insurance (premium )?discount|premium discount|discounts? (on )?the wind\/hail portion|discount on your premium/i.test(read(p)));
ok('no page sells Class 4 shingles on an insurance discount', disc.length === 0, disc.join(', '));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
