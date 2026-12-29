/**
 * tests/queued-posts-noindex-2026-12-21.test.js
 *
 * WHY (Grok SEO + QA sweeps 2026-12-20, J-037): queued blog posts were left out of the index, feed and sitemap until
 * their date, but each one was already a crawlable, indexable page at /blog/<slug>: 14 posts, one already indexed.
 *
 * THE RULE: scripts/stamp-queued-posts.mjs puts one marked robots noindex tag in every post whose POSTS `published`
 * day is after the day, and removes it from every live post. The deploy runs --write before the sitemap step, so
 * the deploy that publishes a post also makes it indexable. The sitemap ignores the marked tag (the POSTS date
 * already decides those posts): tests/sitemap-future-posts-2026-11-28.test.js covers that.
 *
 * Runs the real script on a copy of the blog tree in a temp dir; writes nothing in the repo.
 * Zero deps. Run: node tests/queued-posts-noindex-2026-12-21.test.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + String(extra).slice(0, 600) : '')); }
}
const MARK = '<meta name="robots" content="noindex, follow" data-nbd-queued>';
const SCRIPT = path.join(ROOT, 'scripts', 'stamp-queued-posts.mjs');

// A throwaway docs/ tree: the real POSTS file plus a copy of every blog page.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nbd-queued-'));
const docs = path.join(tmp, 'docs');
fs.mkdirSync(path.join(docs, 'assets', 'js', 'inline'), { recursive: true });
fs.mkdirSync(path.join(docs, 'blog'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'docs', 'assets', 'js', 'inline', 'c00f1acac9.js'), path.join(docs, 'assets', 'js', 'inline', 'c00f1acac9.js'));
for (const f of fs.readdirSync(path.join(ROOT, 'docs', 'blog'))) {
  if (f.endsWith('.html')) fs.copyFileSync(path.join(ROOT, 'docs', 'blog', f), path.join(docs, 'blog', f));
}
const run = (...args) => spawnSync(process.execPath, [SCRIPT, '--docs=' + docs, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
const out = (r) => (r.stdout || '') + (r.stderr || '');
const page = (slug) => fs.readFileSync(path.join(docs, 'blog', slug + '.html'), 'utf8');
const marked = (slug) => page(slug).includes(MARK);

// Every POSTS entry with a page, through the same read the script uses.
const src = fs.readFileSync(path.join(docs, 'assets', 'js', 'inline', 'c00f1acac9.js'), 'utf8');
const posts = new Function('return ' + src.match(/const POSTS\s*=\s*(\[[\s\S]*?\]);/)[1] + ';')()
  .map((p) => ({ slug: (/^\/blog\/([^/?#]+)$/.exec(p.url || '') || [])[1], published: String(p.published || '').slice(0, 10) }))
  .filter((p) => p.slug && p.published && fs.existsSync(path.join(docs, 'blog', p.slug + '.html')))
  .sort((a, b) => a.published.localeCompare(b.published));
const newest = posts[posts.length - 1];
const before = (iso) => new Date(Date.parse(iso + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

try {
  console.log('\nqueued posts carry noindex until their day');
  ok('the repo copy is stamped for today (or lags)', spawnSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8' }).status === 0);

  // As of the day before the newest post: that post is queued, an older one is live.
  const cut = before(newest.published);
  const w1 = run('--write', '--live-on=' + cut);
  ok('--write runs', w1.status === 0, out(w1));
  ok('the newest post carries the marked tag the day before its date', marked(newest.slug));
  const older = posts.find((p) => p.published < cut);
  ok('an older post carries none', older && !marked(older.slug));
  ok('the tag sits right after <meta charset>', /<meta charset="[^"]*">\r?\n<meta name="robots" content="noindex, follow" data-nbd-queued>/.test(page(newest.slug)));
  ok('a dry run for that day passes', run('--live-on=' + cut).status === 0);
  ok('a second --write changes nothing', /0 file\(s\) changed/.test(out(run('--write', '--live-on=' + cut))));

  // On its own day the post goes live: the dry run fails until --write drops the tag.
  const dry = run('--live-on=' + newest.published);
  ok('on its day the dry run reports it, and fails', dry.status === 1 && out(dry).includes(newest.slug + '.html: live but still marked noindex'), out(dry));
  run('--write', '--live-on=' + newest.published);
  ok('on its day --write drops the tag', !marked(newest.slug));
  ok('no post carries the tag once every date has passed', posts.every((p) => !marked(p.slug)));

  // Far back, every post is queued; a page with its own robots tag keeps it.
  const own = posts[0].slug;
  const ownFile = path.join(docs, 'blog', own + '.html');
  fs.writeFileSync(ownFile, page(own).replace('<head>', '<head>\n<meta name="robots" content="noindex">'));
  run('--write', '--live-on=2000-01-01');
  ok('far back every post is queued', posts.every((p) => marked(p.slug)));
  run('--write', '--live-on=2099-01-01');
  ok("a post's own robots tag is never removed", page(own).includes('<meta name="robots" content="noindex">') && !marked(own));

} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) { console.error('FAILED: ' + fails.join(' | ')); process.exit(1); }
