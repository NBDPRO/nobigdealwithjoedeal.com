/**
 * tests/sitemap-future-posts-2026-11-28.test.js
 *
 * WHY: queued blog posts (a future `published` date in the POSTS array) are hidden on the blog index, the feed and
 * llms.txt until their date, but docs/sitemap.xml listed them anyway. That let Google crawl and index a post before
 * it was meant to be out (audit: documentation/audit/SEO-OVERLAP-INTERNAL-LINKS-2026-11-28.md).
 *
 * THE RULE: scripts/build-sitemap.js leaves out every blog post whose POSTS `published` day is after the day it
 * renders for (the same scripts/lib/date-gate.mjs rule the feed uses). A post joins the sitemap on the first deploy
 * after its date (the deploy's --write, push or the weekly schedule). The dry-run drift gate allows that lag: the
 * committed sitemap may equal the render for an earlier day. --strict and --live-on turn the allowance off.
 *
 * Zero deps. Run: node tests/sitemap-future-posts-2026-11-28.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + String(extra).slice(0, 600) : '')); }
}
const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-sitemap.js'), ...args],
  { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
const out = (r) => (r.stdout || '') + (r.stderr || '');
const day = (iso) => { const d = new Date(iso); d.setHours(0, 0, 0, 0); return d; };
const now = new Date(); now.setHours(0, 0, 0, 0);

const sm = require(path.join(ROOT, 'scripts', 'build-sitemap.js'));
// Every blog slug -> POSTS `published` day, through the generator's own reader.
const posts = [...sm.postPublished()].map(([slug, published]) => ({ slug, published }))
  .filter((p) => fs.existsSync(path.join(ROOT, 'docs', 'blog', p.slug + '.html')));
const future = posts.filter((p) => day(p.published) > now);
const pastDated = posts.filter((p) => day(p.published) <= now);
const url = (p) => 'https://nobigdealwithjoedeal.com/blog/' + p.slug;
// A sitemap as its set of <loc> URLs (parseLastmods keys), so checks are on structure, not text.
const locsOf = (xml) => new Set(sm.parseLastmods(xml).keys());

const prev = sm.parseLastmods(fs.readFileSync(path.join(ROOT, 'docs', 'sitemap.xml'), 'utf8'));
const committedLocs = new Set(prev.keys());
const noop = () => {};

console.log('\nsitemap leaves out future-dated posts');
ok('there is at least one queued post to test with', future.length > 0, 'no future-dated post in POSTS');
const todayLocs = locsOf(sm.generate(prev, noop, now));
const farLocs = locsOf(sm.generate(prev, noop, day('2099-01-01')));
const leaked = future.filter((p) => todayLocs.has(url(p)));
ok('generate() for today lists no post dated after today', leaked.length === 0, leaked.map((p) => p.slug).join(' '));
ok('generate() for 2099 lists every queued post', future.every((p) => farLocs.has(url(p))));
const leakedCommitted = future.filter((p) => committedLocs.has(url(p)));
ok('docs/sitemap.xml lists no post dated after today', leakedCommitted.length === 0, leakedCommitted.map((p) => p.slug).join(' '));
// Past-dated posts the generator lists at all (noindexed ones never) must all be in today's render.
const listable = pastDated.filter((p) => farLocs.has(url(p)));
const dropped = listable.filter((p) => !todayLocs.has(url(p)));
ok('live posts stay in the sitemap', listable.length > 0 && dropped.length === 0, dropped.map((p) => p.slug).join(' '));

console.log('\nlag allowance');
ok('findLagCut is exported', typeof sm.findLagCut === 'function');
if (typeof sm.findLagCut === 'function' && future.length) {
  // Pretend it is the first queued post's publish day and the repo copy was stamped the day before.
  const first = future.slice().sort((a, b) => (a.published < b.published ? -1 : 1))[0];
  const goLive = day(first.published);
  const before = new Date(goLive); before.setDate(before.getDate() - 1);
  const stampedBefore = sm.generate(prev, noop, before);
  const renderedOnDay = sm.generate(prev, noop, goLive);
  ok('the post joins the render on its own day', locsOf(renderedOnDay).has(url(first)) && !locsOf(stampedBefore).has(url(first)));
  const cut = sm.findLagCut(stampedBefore, prev, goLive);
  ok('a copy stamped the day before reads as lag, not drift', !!cut && cut.wentLive.includes(String(first.published).slice(0, 10)),
    JSON.stringify(cut));
  const tampered = stampedBefore.replace('</urlset>', '  <url><loc>https://nobigdealwithjoedeal.com/not-a-page</loc><lastmod>2026-01-01</lastmod></url>\n</urlset>');
  ok('a hand-added URL is still drift', sm.findLagCut(tampered, prev, goLive) === null);
}

console.log('\nCLI');
let r = run();
ok('plain dry run passes on the committed tree', r.status === 0, out(r));
r = run('--live-on=2099-01-01');
ok('--live-on=2099-01-01 dry run fails (queued posts would be added)', r.status === 1 && future.every((p) => out(r).includes('/blog/' + p.slug)), out(r));
r = run('--live-on=2026-13-40');
ok('a bad --live-on exits 2', r.status === 2, out(r));

console.log('\n──────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed) { console.log('FAILED: ' + fails.join(', ')); process.exit(1); }
process.exit(0);
