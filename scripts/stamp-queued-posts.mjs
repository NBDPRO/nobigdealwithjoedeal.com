#!/usr/bin/env node
/**
 * stamp-queued-posts.mjs — keeps a queued blog post out of search until its date.
 *
 * WHY (Grok SEO + QA sweeps 2026-12-20, J-037): a post dated after today is already a live page at
 * /blog/<slug>. The blog index, feed, sitemap and llms.txt leave it out until its POSTS `published` day
 * (scripts/lib/date-gate.mjs), but the page itself was crawlable and indexable: 14 queued posts
 * (Dec 22 2026 to Mar 23 2027) were open to Google, one already "Submitted and indexed".
 *
 * WHAT: every post whose `published` day is after the day carries one marked tag in its <head>:
 *     <meta name="robots" content="noindex, follow" data-nbd-queued>
 * and every live post carries none. Only the marked tag is ever added or removed; a post's own robots tag
 * (unmarked) is never touched.
 *
 * WHEN IT FLIPS: the deploy runs `--write` inside the job, before the sitemap step (firebase-deploy.yml), so the
 * weekly scheduled deploy that publishes a post on its Tuesday also drops its noindex. Nothing is committed by the
 * deploy; the repo copy may lag, which the dry run accepts (LAG in date-gate.mjs). The sitemap reads robots tags
 * (dropNoindexed), which is why this must run before it.
 *
 * USAGE:
 *   node scripts/stamp-queued-posts.mjs            dry run: exit 1 when a post is not stamped as of today (or lag)
 *   node scripts/stamp-queued-posts.mjs --write    add / remove the marked tag
 *   --strict                 dry run without the lag allowance (exact match for today only)
 *   --live-on=YYYY-MM-DD     as of that day instead of today
 *   --docs=DIR               a docs/ tree other than the repo's (tests)
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLiveOn, isLiveOn, lagCuts, lagNotice, dayStart } from './lib/date-gate.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const docsFlag = argv.find((a) => a.startsWith('--docs='));
const DOCS = docsFlag ? path.resolve(docsFlag.slice('--docs='.length)) : path.join(ROOT, 'docs');
const POSTS_FILE = path.join(DOCS, 'assets', 'js', 'inline', 'c00f1acac9.js');

export const MARK = '<meta name="robots" content="noindex, follow" data-nbd-queued>';
const MARK_RE = /^[ \t]*<meta name="robots" content="noindex, follow" data-nbd-queued>\r?\n/m;

function readPosts() {
  const m = readFileSync(POSTS_FILE, 'utf8').match(/const POSTS\s*=\s*(\[[\s\S]*?\]);/);
  if (!m) throw new Error('no "const POSTS = [...]" in ' + path.relative(ROOT, POSTS_FILE));
  // Trusted first-party object literals; the same read as build-sitemap.js / build-feed.mjs.
  const posts = new Function('return ' + m[1] + ';')();
  const out = [];
  for (const p of posts) {
    const slug = /^\/blog\/([^/?#]+)$/.exec(p.url || '');
    if (slug && p.published) out.push({ slug: slug[1], published: String(p.published).slice(0, 10) });
  }
  return out;
}

/** The file as it should read on `liveOn`: marked when queued, unmarked when live. */
export function render(html, queued) {
  const has = MARK_RE.test(html);
  if (queued === has) return html;
  if (!queued) return html.replace(MARK_RE, '');
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  // Right after <meta charset>, so it sits where every crawler reads first; else first thing in <head>.
  const charset = /<meta charset="[^"]*">\r?\n/i.exec(html);
  if (charset) {
    const at = charset.index + charset[0].length;
    return html.slice(0, at) + MARK + eol + html.slice(at);
  }
  const head = /<head[^>]*>\r?\n/i.exec(html);
  if (!head) throw new Error('no <head>');
  const at = head.index + head[0].length;
  return html.slice(0, at) + MARK + eol + html.slice(at);
}

function plan(posts, liveOn) {
  const rows = [];
  for (const p of posts) {
    const file = path.join(DOCS, 'blog', p.slug + '.html');
    if (!existsSync(file)) continue; // POSTS may list a post whose page is elsewhere; nothing to stamp
    const html = readFileSync(file, 'utf8');
    const want = render(html, !isLiveOn(p.published, liveOn));
    rows.push({ p, file, html, want });
  }
  return rows;
}

function main() {
  let live;
  try { live = readLiveOn(argv); } catch (e) { console.error(e.message); process.exit(2); }
  const write = argv.includes('--write');
  const strict = argv.includes('--strict') || live.given;
  const posts = readPosts();
  const rows = plan(posts, live.date);
  const drift = rows.filter((r) => r.want !== r.html);

  if (write) {
    for (const r of drift) writeFileSync(r.file, r.want);
    const queued = posts.filter((p) => !isLiveOn(p.published, live.date)).length;
    console.log(`stamp-queued-posts: ${drift.length} file(s) changed; ${queued} queued post(s) carry noindex.`);
    return;
  }
  if (!drift.length) { console.log('stamp-queued-posts: OK, every queued post carries noindex and no live post does.'); return; }
  if (!strict) {
    for (const cut of lagCuts(posts.map((p) => p.published), live.date)) {
      const cutRows = plan(posts, dayStart(cut.iso));
      if (cutRows.every((r) => r.want === r.html)) {
        console.log(lagNotice('blog post robots tags', cut, 'node scripts/stamp-queued-posts.mjs --write'));
        return;
      }
    }
  }
  for (const r of drift) {
    const queued = !isLiveOn(r.p.published, live.date);
    console.error(`  ${path.relative(ROOT, r.file)}: ${queued ? 'queued (' + r.p.published + ') but indexable' : 'live but still marked noindex'}`);
  }
  console.error(`stamp-queued-posts: ${drift.length} post(s) out of step. Run: node scripts/stamp-queued-posts.mjs --write`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
