/**
 * tests/tamko-heritage-class-3-2026-12-26.test.js — TAMKO's current Heritage
 * is classified UL 2218 Class 3 (tamko.com/heritage, read 2026-12-26; the
 * redesign was announced 2026-12-01). The site said it had no impact rating.
 * The rating belongs to the current generation only, and it is never Class 4.
 *
 * Run: node tests/tamko-heritage-class-3-2026-12-26.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const DOCS = path.resolve(__dirname, '..', 'docs');
const read = (p) => fs.readFileSync(path.join(DOCS, p), 'utf8');

let passed = 0, failed = 0;
function ok(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '\n      got: ' + JSON.stringify(detail) : '')); }
}

// Every public page: docs/ without the CRM, the admin tools and tenant sites.
function pages(dir) {
  return fs.readdirSync(path.join(DOCS, dir), { withFileTypes: true }).flatMap((e) => {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) return /^(pro|admin|sites|assets)$/.test(p) ? [] : pages(p);
    return /\.html$/.test(e.name) ? [p] : [];
  });
}
const plain = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const HERITAGE = pages('').filter((p) => /Heritage/.test(read(p)));
ok('the scan sees the pages that name Heritage', HERITAGE.length >= 4, HERITAGE);

const unrated = HERITAGE.filter((p) => /Heritage[^.]{0,120}\bno impact rating|step up to impact/i.test(plain(read(p))));
ok('no page says Heritage has no impact rating, or that impact starts above it', !unrated.length, unrated);

const page = read('services/tamko-impact-resistant-shingles/index.html');
const a = page.indexOf('id="heritage"'), b = page.indexOf('id="titan-xt"');
const section = plain(page.slice(a, b));
ok('the TAMKO page has a Heritage section before Titan XT', a > 0 && a < b, [a, b]);
ok('its spec row reads Class 3, for the current generation', /Impact rating UL 2218 Class 3 \(current generation\)/.test(section));
ok('it promises no Class 4 rating and no discount', !/(?:is|rated|rating|carries)[^.]{0,30}Class 4|discount/i.test(section));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
