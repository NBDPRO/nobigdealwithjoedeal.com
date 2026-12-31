/**
 * tests/dope-qr-redirects-2026-12-11.test.js — the DOPE V1 and V2 print QR
 * short links (order DOPE-PS-HP1LGS) land on /roof-health-report, each with its own source.
 *
 *   V1: /card, /hanger, /banner, /banner2. V2 (2026-12-30, J-139): /h (door hanger
 *   back), /e (event banner), /c (both business card faces).
 *   Each 302s to /roof-health-report with its OWN utm_source, so NBD Pro can
 *   tell every printed code apart (Joe,
 *   2026-12-11: every QR goes to its own address to track it). They must
 *   never collapse into one shared redirect, and no static file may shadow
 *   them (a static file wins over a redirect in Firebase Hosting).
 *
 * firebase.json is parsed, not grepped. Zero deps.
 * Run: node tests/dope-qr-redirects-2026-12-11.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + JSON.stringify(detail) : '')); }
}

const fb = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase.json'), 'utf8'));
const hosting = [].concat(fb.hosting)[0];
const red = hosting.redirects || [];

const EXPECT = { '/card': 'card', '/hanger': 'hanger', '/banner': 'banner', '/banner2': 'banner2',
  '/h': 'hanger-v2', '/e': 'banner-v2', '/c': 'card-v2' };

// Any other rule whose pattern also matches the short link. Only the exact-source
// redirect may answer it. Handles the glob forms firebase.json uses (*, **, :name).
function matches(pattern, url) {
  const re = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*|\*|:[A-Za-z]+/g, (m) => (m === '**' ? '.*' : '[^/]*'));
  return new RegExp('^' + re + '$').test(url);
}
function others(url) {
  return red.concat(hosting.rewrites || []).filter((x) => x.source !== url &&
    (x.regex ? new RegExp(x.regex).test(url) : matches(x.source || x.glob || '', url)))
    .map((x) => x.source || x.regex || x.glob);
}

console.log('\nDOPE QR short links — each lands on /roof-health-report with its own source');
const seenSources = new Set();
for (const [src, utm] of Object.entries(EXPECT)) {
  const hits = red.filter((x) => x.source === src);
  ok(src + ' has exactly one redirect', hits.length === 1, hits.length);
  const r = hits[0] || {};
  const u = new URL(r.destination || '', 'https://example.test');
  ok(src + ' -> 302 /roof-health-report', r.type === 302 && u.pathname === '/roof-health-report', r);
  ok(src + ' keeps its own utm_source (' + utm + ')', u.searchParams.get('utm_source') === utm, u.searchParams.get('utm_source'));
  ok(src + ' is tagged print / storm-2027',
    u.searchParams.get('utm_medium') === 'print' && u.searchParams.get('utm_campaign') === 'storm-2027', u.search);
  ok(src + ' destination is exact', r.destination ===
    '/roof-health-report?utm_source=' + utm + '&utm_medium=print&utm_campaign=storm-2027', r.destination);
  seenSources.add(u.searchParams.get('utm_source'));
  const base = src.slice(1);
  ok(src + ' is not shadowed by a static file',
    !fs.existsSync(path.join(ROOT, 'docs', base + '.html')) && !fs.existsSync(path.join(ROOT, 'docs', base)));
  ok(src + ' is not claimed by another redirect or rewrite', others(src).length === 0, others(src));
}
ok('no two codes share a source', seenSources.size === Object.keys(EXPECT).length, [...seenSources]);
ok('/roof-health-report itself is a real page', fs.existsSync(path.join(ROOT, 'docs', 'roof-health-report.html')));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
