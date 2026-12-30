/**
 * tests/last-match-lines-2026-12-30.test.js - no service, town, blog or guide page
 * promises that new shingles, siding or trim will match the old (J-114).
 *
 * Joe's standing rule is compatibility, availability and repairability. Lincoln
 * listed the pages left over on Dec 30. "Match" stays where it is about paint, a
 * historic district's own written rule, or something that is not a building
 * material; each of those is listed below by its words, so a new line has to be
 * read by a person before it can join them.
 *
 * Run: node tests/last-match-lines-2026-12-30.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let passed = 0, failed = 0;
function ok(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}

// What a reader or a search engine sees: page text, meta descriptions, picture text and FAQ or page data. No addresses.
function words(html) {
  const data = [...html.matchAll(/"(?:name|text|description|headline)":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  const attrs = [...html.matchAll(/\b(?:content|alt|title|aria-label)="([^"]*)"/g)].map((m) => m[1]).filter((v) => !/^https?:/.test(v));
  const text = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ');
  return [text, ...data, ...attrs].join(' . ').replace(/&rsquo;|’/g, "'").replace(/\s+/g, ' ');
}
const FINE = [
  // Paint, not siding or shingles.
  /paint color match\w*/gi, /good paint match/gi, /match(ing)? the paint/gi, /matching paint/gi, /matching a ceiling color/gi, /finishing it to match/gi,
  /HOA color matching/g, /matching the (can|wall)/g, /perfect match to a wall that has been fading/g,
  // A historic district's own rule, quoted from its page.
  /(small (roofing|siding) repairs that|new roofing) match the (existing material|old)/g, /has to match the original reveal/g,
  // Not a building material.
  /storm tips can match your area/g, /framed to match the bare-deck shot/g, /matching angle/g, /matching tabs/g, /for matching hits/g,
  /mismatched vents/g, /match the damage to the storm date/g, /may not match the house next door/g, /matches the quality of the neighborhood/g,
  /has to match the building/g, /match the material recommendation/g, /matches the City of Mason/g, /lenders it matches you/g,
  /project match what the house needs/g, /matches what you're seeing/g, /mix and match between tiers/g, /which GAF doesn't match/g,
  /quotes that don't match/g, /Honest match/g, /defaults match the typical buyer/g, /(philosophy|That|This|It also|Pivot Boot) matches/gi,
];
const hits = (html) => {
  let t = words(html);
  for (const re of FINE) t = t.replace(re, ' ');
  return t.match(/.{0,50}\b(?:mis)?match(?:es|ed|ing)?\b.{0,50}/gi) || [];
};

ok('the check catches the old siding and shingle lines',
  hits('<p>Can you match the siding on an older house?</p>').length === 1
  && hits('<meta name="description" content="Color-matched panel replacement.">').length === 1
  && hits('<li>GAF shingle system with matching starter</li>').length === 1);
ok('and leaves paint, district rules and page addresses alone',
  hits('<p>A good paint color match takes about ten minutes.</p>').length === 0
  && hits('<p>design guidelines ask that new roofing match the old in composition</p>').length === 0
  && hits('<a href="/our-work/franklin-oh-color-matched-shingle-repair-2023">See this job</a>').length === 0);

// These seven have their own check: tests/shingle-match-wording-2026-12-29.test.js.
const OWN = /services\/(roof-repair|roof-repair-(west-chester-oh|erlanger-ky|fairfield-oh|lexington-ky)|roof-replacement-indian-hill-oh)\.html$|blog\/winter-wind-lifted-shingles\.html$/;
const PAINT = 'docs/blog/color-matching-paint-why-it-takes-so-long.html'; // the whole post is about paint
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (!/^docs\/(pro|admin|sites|dev|tools|assets|pagefind)$/.test(rel)) walk(rel); }
    else if (/\.html$/.test(e.name) && /^docs\/(services|areas|blog|guides)\//.test(rel) && !OWN.test(rel) && rel !== PAINT) pages.push(rel);
  }
})('docs');
const bad = pages.map((p) => [p, hits(fs.readFileSync(path.join(ROOT, p), 'utf8'))]).filter(([, h]) => h.length);
ok('no service, town, blog or guide page promises a match (' + pages.length + ' pages)', pages.length > 250 && bad.length === 0,
  bad.slice(0, 12).map(([p, h]) => p + ': ' + h[0]).join('\n      '));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
