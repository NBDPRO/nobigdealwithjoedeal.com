'use strict';
/**
 * The published roof price ranges say the same thing on every page (2026-12-26).
 *
 * The Instant Estimate tool's asphalt ranges are the reference. The cost guide,
 * its size table, the homepage, the service pages and llms.txt repeat them by
 * hand, so one page can be changed and another forgotten. This reads the tool
 * and holds every other page to it.
 *
 *   node tests/roof-price-ranges-2026-12-26.test.js
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
// One spelling for every dash and break, so markup never hides a figure.
const text = (p) => read(p).replace(/<[^>]+>/g, '').replace(/&ndash;|&#8211;/g, '–').replace(/ to \$/g, '–$').replace(/ and \$/g, '–$').replace(/\s*–\s*/g, '–');

let passed = 0, failed = 0;
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); } else { failed++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
const usd = (n) => '$' + n.toLocaleString('en-US');
const span = (lo, hi) => usd(lo) + '–' + usd(hi);
const r100 = (n) => Math.floor(n / 100 + 0.5) * 100;

const TOOL = 'docs/assets/js/inline/4053149b2f.js';
const tool = read(TOOL);
const m = /asphalt: \{ good: \[(\d+), (\d+)\],\s+better: \[(\d+), (\d+)\],\s+best: \[(\d+), (\d+)\] \}/.exec(tool);
ok('the tool carries three asphalt ranges', !!m);
const [sLo, sHi, pLo, pHi, eLo, eHi] = (m || []).slice(1).map(Number);
const STD = span(sLo, sHi), PREF = span(pLo, pHi), ELITE = span(eLo, eHi), ALL = span(sLo, eHi);
const HOUSE = span(r100(pLo * 20), r100(pHi * 25));

console.log('\nEvery page repeats the tool\'s ranges\n');
const GUIDE = 'docs/blog/how-much-does-roof-cost-cincinnati-2026.html';
const WANT = {
  [GUIDE]: [STD, PREF, ELITE, ALL, HOUSE],
  'docs/services/roof-price-factors.html': [STD, PREF, ELITE, HOUSE],
  'docs/areas/northern-kentucky.html': [STD, PREF, ELITE],
  'docs/llms.txt': [STD, PREF, ELITE, HOUSE],
  'docs/index.html': [PREF, ALL],
  'docs/services/roof-replacement.html': [PREF, HOUSE],
  'docs/services/gaf-timberline/index.html': [PREF],
  'docs/blog/planning-a-spring-roof-replacement.html': [ALL, PREF],
  'docs/blog/gaf-vs-owens-corning-vs-atlas-shingles.html': [ALL],
  'docs/estimate.html': [HOUSE],
};
for (const [p, list] of Object.entries(WANT)) {
  const t = text(p);
  const gone = list.filter((x) => !t.includes(x));
  ok(p, gone.length === 0, 'missing ' + gone.join(', '));
}
const dflt = /return \{ min: (\d+), max: (\d+) \};\s*\}\s*\/\/ Phone number formatting/.exec(tool);
ok('the tool\'s default headline is the same 20–25 square range', !!dflt && span(+dflt[1], +dflt[2]) === HOUSE, dflt && dflt[0].slice(0, 40));

console.log('\nThe guide\'s size table is the ranges times the squares\n');
const guide = text(GUIDE);
for (const q of [15, 20, 25, 30, 35, 40]) {
  const row = [[sLo, sHi], [pLo, pHi], [eLo, eHi]].map(([a, b]) => span(r100(a * q), r100(b * q))).join('');
  ok(q + ' squares', guide.includes(row), row);
}

console.log('\nNo other per-square roof range is left on these pages\n');
const known = new Set([STD, PREF, ELITE, ALL]);
for (const p of Object.keys(WANT)) {
  const t = text(p);
  // "$x–$y per (roofing) square"; Beyond, priced on its own, is above Elite.
  const odd = (t.match(/\$[\d,]+–\$[\d,]+(?= per (?:roofing )?square)/g) || [])
    .filter((x) => !known.has(x) && Number(x.split('–')[0].replace(/[$,]/g, '')) < eHi);
  ok(p, odd.length === 0, odd.join(', '));
}

// A range right after its package name, in a caption, a table cell or a sentence
// (Lincoln, 1-1: the size table's caption kept two old ones). Every public page.
console.log('\nA package name is always followed by its own range\n');
const OWN = { Standard: STD, Preferred: PREF, Elite: ELITE };
const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) { if (rel !== 'docs/pro' && rel !== 'docs/assets') walk(rel); } else if (/\.(html|txt)$/.test(e.name) && rel !== 'docs/llms-full.txt') pages.push(rel);   // llms-full is rebuilt from the pages at every deploy
  }
})('docs');
const wrong = []; let named = 0;
for (const p of pages) {
  for (const [, name, range] of text(p).matchAll(/\b(Standard|Preferred|Elite)[\s:(]*(\$\d[\d,]*–\$\d[\d,]*\d)/g)) {
    if (Number(range.split('–')[0].replace(/[$,]/g, '')) >= 2000) continue;   // a whole-roof total, not a per-square range
    named++;
    if (range !== OWN[name]) wrong.push(p + ': ' + name + ' ' + range);
  }
}
ok('found them to check (' + named + ' on ' + pages.length + ' pages)', named >= 3);
ok('none is out of date', wrong.length === 0, wrong.join('; '));

console.log('\nThe small-roof minimum\n');
const FACTORS = text('docs/services/roof-price-factors.html');
const said = /Small-roof minimum: full roof replacements under 20 squares are at least (\$[\d,]+) before tax\./.exec(FACTORS);
const min = Number((/const ROOF_MINIMUM = (\d+);/.exec(tool) || [])[1]);
ok('the roof price page states it, and the old job minimum is gone', !!said && !/job minimum/i.test(FACTORS));
ok('the Instant Estimate uses the same figure', !!said && usd(min) === said[1], said && said[1] + ' vs ' + min);
ok('every roof total in the tool has that floor, and no other', !/Math\.max\(\d/.test(tool) && (tool.match(/Math\.max\(ROOF_MINIMUM, /g) || []).length === 16);
{
  const cut = (from, to) => tool.slice(tool.indexOf(from), tool.indexOf(to, tool.indexOf(from)));
  const run = new Function('funnelData', 'squares', cut('const PRICING = {', 'const SIZE_WALL_SQFT') + cut('function roundTo25', '\n}') + '\n}\n'
    + cut('function tiersFromSquares', '\n}') + '\n}\nreturn tiersFromSquares(squares);');
  const t = (sq, type) => run({ roofType: type || 'asphalt' }, sq);
  ok('a 5 square garage never shows less', ['good', 'better', 'best'].every((k) => t(5)[k].min === min && t(5)[k].max === min), JSON.stringify(t(5)));
  ok('at 20 squares and up it changes nothing, on any roof type', ['asphalt', 'metal', 'flat'].every((r) => t(20, r).good.min > min));
}

// The AI's own prices, used when the roof could not be measured: the shipped
// lines that follow its answer, run on a small flat roof and on a large one.
{
  const from = tool.indexOf('    if (_measured) {\n      est.roofSqft'), to = tool.indexOf('funnelData.estimate = est;', from);
  const run = new Function('est', '_measured', '_meas', 'ROOF_MINIMUM', 'tiersFromSquares', tool.slice(from, to) + '\nreturn est;');
  const ai = (lo, hi) => ({ tiers: { good: { min: lo, max: hi }, better: { min: lo + 500, max: hi + 500 }, best: { min: lo + 1000, max: hi + 1000 } }, joesTake: 'x' });
  const small = run(ai(5200, 7000), false, null, min).tiers;
  ok('an AI price on a roof that was not measured never shows less', from > 0 && to > from && small.good.min === min && small.better.min === min && small.best.min === 6200, JSON.stringify(small));
  ok('... and a price already past it is left alone', small.good.max === 7000 && JSON.stringify(run(ai(15000, 18000), false, null, min).tiers) === JSON.stringify(ai(15000, 18000).tiers));
  ok('a measured roof still uses its own prices', run(ai(1, 2), true, { sqft: 2400, squares: 24 }, min, (n) => 'from ' + n).tiers === 'from 24');
}
ok('the Instant Estimate says before tax on both roof replacement screens', /home in your area\. Prices are before tax\./.test(tool)
  && /=== 'roof-replacement'\s*\? '[^']* · Before tax'/.test(tool));
{
  const page = text('docs/services/roof-price-factors.html');
  ok('the roof price page says repairs are not under it', page.includes('It does not apply to repairs; only repairs have smaller minimums.'));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
