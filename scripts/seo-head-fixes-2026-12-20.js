#!/usr/bin/env node
/**
 * scripts/seo-head-fixes-2026-12-20.js — one-shot <head> fixes from Grok's
 * Dec 20 SEO / Search Console audit (Joe's "Start on it", 2026-12-20;
 * documentation/audit/SEO-GA4-FIXES-2026-12-20.md).
 *
 *   1. Service JSON-LD with only serviceType gets a "name": the service, plus
 *      "in <City>, <ST>" when areaServed is a City (Google reads `name`).
 *   2. BlogPosting JSON-LD with no "image" gets the page's own og:image; with
 *      no "dateModified" gets its datePublished (the pattern the other posts
 *      already use: it claims no edit that the post doesn't show).
 *   3. Hand-written <title>s over 60 characters lose their " | NBD" /
 *      " | NBD Blog" tail when that brings them to 60 or under. Titles the
 *      generators own (/our-work, built by scripts/build-projects.mjs) are not
 *      touched here.
 *
 * Text edits only (no JSON re-serialising), so each block keeps its own
 * spacing. Preserves each file's line endings. Idempotent. `--check` exits 1
 * listing what would change and writes nothing.
 *
 * Usage:  node scripts/seo-head-fixes-2026-12-20.js [--check]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = path.join(ROOT, 'docs');
const SKIP = /[\\/](pro|admin|dev|sites|our-work)[\\/]/;
const STATE = { Ohio: 'OH', Kentucky: 'KY' };
const TITLE_MAX = 60;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.html')) out.push(p);
  }
  return out;
}

function serviceName(n) {
  const a = n.areaServed;
  const st = a && a['@type'] === 'City' && a.containedInPlace && STATE[a.containedInPlace.name];
  // Customer copy says "Roof Check", not "Roof Inspection" (Lincoln, J-049 2026-12-21).
  const svc = n.serviceType.replace(/Roof Inspection/g, 'Roof Check');
  return (a && a['@type'] === 'City' && a.name && st) ? `${svc} in ${a.name}, ${st}` : svc;
}

// Insert `"key": value` straight after the node's "@type" pair, in the block's own style.
function insertAfterType(raw, type, pairs) {
  const re = new RegExp(`"@type"(\\s*):(\\s*)"${type}"(\\s*),(\\s*)`);
  const m = raw.match(re);
  if (!m) return null;
  const [, s1, s2, s3, s4] = m;
  const add = pairs.map(([k, v]) => `"${k}"${s1}:${s2}${JSON.stringify(v)}${s3},${s4}`).join('');
  return raw.slice(0, m.index + m[0].length) + add + raw.slice(m.index + m[0].length);
}

function fixPage(html) {
  const changes = [];
  let out = html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/g, (whole, open, raw, close) => {
    let j;
    try { j = JSON.parse(raw); } catch (e) { return whole; }
    if (!j || Array.isArray(j) || j['@graph']) return whole; // only top-level single nodes are edited
    let next = raw;
    if (j['@type'] === 'Service' && !j.name && typeof j.serviceType === 'string' && (raw.match(/"@type"\s*:\s*"Service"/g) || []).length === 1) {
      const r = insertAfterType(raw, 'Service', [['name', serviceName(j)]]);
      if (r) { next = r; changes.push('Service name: ' + serviceName(j)); }
    }
    if (j['@type'] === 'BlogPosting') {
      const pairs = [];
      if (!j.image) {
        const og = html.match(/<meta property="og:image" content="(https:\/\/nobigdealwithjoedeal\.com\/[^"]+)"/);
        if (og) pairs.push(['image', og[1]]);
      }
      if (!j.dateModified && typeof j.datePublished === 'string') pairs.push(['dateModified', j.datePublished]);
      if (pairs.length) {
        const r = insertAfterType(next, 'BlogPosting', pairs);
        if (r) { next = r; changes.push('BlogPosting ' + pairs.map((p) => p[0]).join(' + ')); }
      }
    }
    if (next === raw) return whole;
    JSON.parse(next); // never write a block that no longer parses
    return open + next + close;
  });
  out = out.replace(/<title>([^<]*)<\/title>/, (whole, t) => {
    const plain = t.replace(/&amp;/g, '&');
    if (plain.length <= TITLE_MAX) return whole;
    const m = t.match(/^(.*?) \| NBD(?: Blog)?$/);
    if (!m || m[1].replace(/&amp;/g, '&').length > TITLE_MAX) return whole;
    changes.push(`title ${plain.length} → ${m[1].replace(/&amp;/g, '&').length}`);
    return `<title>${m[1]}</title>`;
  });
  return { out, changes };
}

function main(argv) {
  const check = argv.includes('--check');
  let pages = 0;
  for (const f of walk(DOCS)) {
    if (SKIP.test(f)) continue;
    const html = fs.readFileSync(f, 'utf8');
    const { out, changes } = fixPage(html);
    if (!changes.length) continue;
    pages++;
    console.log(path.relative(ROOT, f) + ': ' + changes.join('; '));
    if (!check) fs.writeFileSync(f, out);
  }
  console.log(`seo-head-fixes: ${pages} page(s) ${check ? 'would change' : 'changed'}.`);
  return check && pages ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { fixPage, serviceName, insertAfterType, TITLE_MAX };
