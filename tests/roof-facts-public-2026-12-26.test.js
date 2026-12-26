/**
 * tests/roof-facts-public-2026-12-26.test.js — three roofing facts the public
 * site got wrong, checked at the source and by Lincoln on 2026-12-26.
 *
 *  - Ohio requires an ice barrier at the eaves of houses, statewide
 *    (OAC 4101:8-3-01 Table 301.2(1) note h; 4101:8-9-01 section 905.1.2).
 *  - Kentucky's residential code does not (DHBC Formal Interpretation 2021-1).
 *  - GAF Timberline NS carries no impact rating (gaf.com). HDZ is Class 3 and
 *    UHDZ is Class 4.
 *
 * Run: node tests/roof-facts-public-2026-12-26.test.js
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
const ALL = pages('');
const having = (re) => ALL.filter((p) => re.test(read(p)));
ok('the scan sees the public pages', ALL.length > 200, ALL.length);

console.log('\nIce barrier: Ohio yes, Kentucky no');
const ICE = '(?:ice[- ]and[- ]water|ice (?:&amp;|&) water|ice barrier)';
let hits = having(new RegExp(ICE + '[^<]{0,60}(?:per|under|required by) Kentucky(?: building| residential)? code', 'i'));
ok('no page says Kentucky code requires ice and water shield', !hits.length, hits);
hits = having(new RegExp(ICE + '[^.]{0,80}Ohio building code in many jurisdictions', 'i'));
ok('no page says Ohio\'s rule depends on the jurisdiction', !hits.length, hits);
const iw = read('services/ice-and-water-shield/index.html');
const answers = iw.match(/In Ohio, yes\. Ohio's residential code requires an ice barrier at the eaves[^<"]*In Kentucky, no\.[^<"]*/g) || [];
ok('the FAQ and its schema give the same Ohio and Kentucky answer', answers.length === 2 && answers[0] === answers[1], answers);

console.log('\nTimberline NS has no impact rating');
const gaf = read('services/gaf-timberline/index.html');
const at = ['ns', 'hdz', 'uhdz'].map((id) => gaf.indexOf('id="' + id + '"'));
ok('the three product sections are there in order', at[0] > 0 && at[0] < at[1] && at[1] < at[2], at);
ok('the NS section claims no impact class', !/Class(?:&nbsp;| )[1-4]/.test(gaf.slice(at[0], at[1])));
ok('HDZ keeps its Class 3 row', /Impact rating<\/span><span class="v">UL 2218 Class&nbsp;3</.test(gaf.slice(at[1], at[2])));
for (const p of ['services/the-nbd-guarantee/index.html', 'blog/how-much-does-roof-cost-cincinnati-2026.html']) {
  const row = (read(p).match(/>Impact rating<\/t[dh]>[\s\S]*?<\/tr>/) || [''])[0];
  const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  ok(p + ': none for Standard (NS), Class 3 for HDZ, Class 4 for UHDZ', cells.join('|') === (p === 'services/the-nbd-guarantee/index.html' ? 'GAF Timberline NS: No formal rating; TAMKO Heritage (current generation): UL 2218 Class 3' : 'No formal rating') + '|Class 3|Class 4', cells);
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
