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
const vm = require('vm');
const kit = require('./lib/src-kit');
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

// The Instant Estimate's own pricing code, run rather than read: its tables, the
// functions that turn squares into a price, and the three pieces of the page
// script that show or adjust one.
const TOOL = 'docs/assets/js/inline/4053149b2f.js';
const tool = read(TOOL);
const cut = (from, to) => { const i = tool.indexOf(from), j = tool.indexOf(to, i + 1); if (i < 0 || j < 0) throw new Error('moved in ' + TOOL + ': ' + from); return tool.slice(i, j); };
const shipped = [cut('const PRICING = {', '// Approximate exterior wall sqft'), 'const SIZE_WALL_SQFT = {};']
  .concat(['roundTo25', 'ballparkMaterialKey', 'priceRangeForFunnel', 'tiersFromSquares', 'sizeShortLabel', 'buildFallbackEstimate'].map((n) => kit.sliceFn(tool, n, { unique: true })))
  .concat('function afterAI(est, _measured, _meas) {' + cut('    if (_measured) {\n      est.roofSqft', 'funnelData.estimate = est;') + '\nreturn est; }',
    'function ballparkText(size) {' + cut("  var contextEl = document.getElementById('ballparkContext');", '// Factor cards') + '\nreturn contextEl.textContent; }',
    'function resultText() {' + cut("  var noteEl = document.getElementById('resultNote');", '// Details') + '\nreturn noteEl.textContent; }',
    'this.T = { PRICING, ROOF_MINIMUM, priceRangeForFunnel, tiersFromSquares, buildFallbackEstimate, afterAI, ballparkText, resultText };').join('\n');
// One visitor's answers in, the tool's functions out.
function visitor(answers) {
  const box = vm.createContext({ funnelData: Object.assign({ firstName: 'Sam' }, answers), document: { getElementById: () => ({ textContent: '' }) } });
  vm.runInContext(shipped, box);
  return box.T;
}
const ROOF = (o) => visitor(Object.assign({ service: 'roof-replacement', roofType: 'asphalt', homeSize: 'typical' }, o));
const { good, better, best } = ROOF().PRICING.roof.asphalt;
ok('the tool carries three asphalt ranges', [good, better, best].every((r) => r[0] > 0 && r[1] > r[0]));
const [sLo, sHi, pLo, pHi, eLo, eHi] = [...good, ...better, ...best];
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
const dflt = visitor({ service: '' }).priceRangeForFunnel('typical');
ok('the tool\'s default headline is the same 20–25 square range', span(dflt.min, dflt.max) === HOUSE, span(dflt.min, dflt.max));

console.log('\nThe guide\'s size table is the ranges times the squares\n');
const rows = kit.parseTags(read(GUIDE)).$$('table tr').map((tr) => tr.children.map((c) => c.text.replace(/&ndash;/g, '–').trim()));
for (const q of [15, 20, 25, 30, 35, 40]) {
  const want = [[sLo, sHi], [pLo, pHi], [eLo, eHi]].map(([a, b]) => span(r100(a * q), r100(b * q)));
  const row = rows.find((r) => r[0].startsWith(q + ' squares')) || [];
  ok(q + ' squares', want.every((w, i) => row[i + 1] === w), JSON.stringify(row) + ' vs ' + want.join(' '));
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
const min = ROOF().ROOF_MINIMUM;
{
  const page = kit.parseTags(read('docs/services/roof-price-factors.html'));
  const boxes = page.$$('.stat-box').map((b) => b.$('.stat-num').text + ' | ' + b.$('.stat-label').text);
  ok('the roof price page states the tool\'s figure, for full replacements and before tax',
    boxes.filter((b) => b === usd(min) + ' | Small-roof minimum: full roof replacements under 20 squares are at least ' + usd(min) + ' before tax.').length === 1, boxes.join(' / '));
  ok('no box still shows the old job minimum', boxes.length > 0 && !boxes.some((b) => /job minimum/i.test(b)));
  ok('it says repairs are not under it', page.$$('p').some((p) => p.text.indexOf('It does not apply to repairs; only repairs have smaller minimums.') > 0));
}
const KEYS = ['good', 'better', 'best'];
const floors = (t) => KEYS.every((k) => t[k].min >= min && t[k].max >= min);
{
  const flat = { roofType: 'flat', homeSize: 'small' };   // 14 squares at the lowest rate: under the floor
  ok('that small flat roof really is under it at the plain rate', ROOF().PRICING.roof.flat.good[0] * 14 < min);
  ok('the headline range never shows less', ROOF(flat).priceRangeForFunnel('small').min >= min);
  ok('a measured 5 square garage never shows less', floors(ROOF().tiersFromSquares(5)) && ROOF().tiersFromSquares(5).good.max === min, JSON.stringify(ROOF().tiersFromSquares(5)));
  ok('the price shown when the AI fails never shows less, measured or not', floors(ROOF(flat).buildFallbackEstimate().tiers)
    && floors(ROOF({ measurement: { squares: 5, sqft: 500 } }).buildFallbackEstimate().tiers));
  ok('at 20 squares and up it changes nothing, on any roof type', ['asphalt', 'metal', 'flat'].every((r) => ROOF({ roofType: r }).tiersFromSquares(20).good.min > min));
  ok('repairs keep their own smaller ranges', visitor({ service: 'roof-repair', roofType: 'asphalt' }).priceRangeForFunnel('small').min < min);
}
{
  const ai = (lo, hi) => ({ tiers: { good: { min: lo, max: hi }, better: { min: lo + 500, max: hi + 500 }, best: { min: lo + 1000, max: hi + 1000 } }, joesTake: 'x' });
  const small = ROOF().afterAI(ai(5200, 7000), false, null).tiers;
  ok('an AI price on a roof that was not measured never shows less', small.good.min === min && small.better.min === min && small.best.min === 6200, JSON.stringify(small));
  ok('... and a price already past it is left alone', small.good.max === 7000 && JSON.stringify(ROOF().afterAI(ai(15000, 18000), false, null).tiers) === JSON.stringify(ai(15000, 18000).tiers));
  ok('a measured roof still uses its own prices', JSON.stringify(ROOF().afterAI(ai(1, 2), true, { sqft: 2400, squares: 24 }).tiers) === JSON.stringify(ROOF().tiersFromSquares(24)));
}
{
  const repair = visitor({ service: 'roof-repair' });
  ok('both roof replacement screens say before tax', /Prices are before tax\./.test(ROOF().ballparkText('small')) && / · Before tax$/.test(ROOF().resultText()), ROOF().ballparkText('small') + ' / ' + ROOF().resultText());
  ok('the other services read as they did', !/before tax/i.test(repair.ballparkText('small') + repair.resultText()));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
