/**
 * tests/supplement-reasons-2026-12-25.test.js — the supplement letter says only
 * what is true of each line (J-060).
 *
 * The letter told the adjuster that every line was "discovered" during the work
 * and "not visible" at the first inspection, promised photos and code sections
 * for each, and cited Ohio code for drip edge, which Ohio's code does not ask
 * for. Pinned here, on the letter the real code prints:
 *   1. each line carries the reason the rep picked; "found during the work"
 *      prints only for a line picked that way, and is counted right;
 *   2. a code section prints only on a line whose reason is the code, for the
 *      state the house is in;
 *   3. photos are mentioned only when there are some;
 *   4. a line with no reason, or "code" with no section, stops the letter;
 *   5. an older supplement with no reasons prints with no claim about them;
 *   6. no catalog line says Ohio's code requires drip edge;
 *   7. the Kentucky claim-wording filter passes every version of the letter.
 *
 * Run: node tests/supplement-reasons-2026-12-25.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0; const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); return; }
  fails.push(name); console.log('  ✗ ' + name + (detail !== undefined ? ' — ' + detail : ''));
}
const CW = require('../docs/pro/js/claim-wording-filter.js');
const window = {}; window.window = window;
const box = vm.createContext({ window, console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
['claim-wording-filter.js', 'estimate-catalog-xactimate.js', 'estimate-supplement.js'].forEach((f) => vm.runInContext(read('docs/pro/js/' + f), box, { filename: f }));
const S = window.EstimateSupplement, CAT = window.NBD_XACT_CATALOG;

const OH = '12 Sample St, Cincinnati, OH 45202', KY = '12 Sample St, Florence, KY 41042';
function sup(lines, mods) {
  const s = S.createSupplement({ rows: [{ code: 'RFG RIDG-ARC', desc: 'Ridge cap', quantity: 40, unit: 'LF', rate: 5, total: 200 }], grandTotal: 9000 }, { reason: 'Lines the first scope does not have.' });
  lines.forEach(([code, kind, photos]) => { const it = S.addFromCatalog(s, code, { quantity: 10 }); if (kind) it.kind = kind; it.photos = photos || []; });
  (mods || []).forEach(([code, qty, kind]) => { const m = S.modifyItemQuantity(s, code, qty, ''); if (kind) m.kind = kind; });
  return s;
}
const texts = [];
const letter = (s, address) => {
  const t = S.formatSupplementLetter(s, { customer: { name: 'Pat Sample', address: address || OH }, claim: { adjuster: 'Alex Adjuster' } }).html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ');
  texts.push(t); return t;
};

console.log('\n1. Each line gives its own reason');
{
  const t = letter(sup([['RFG STRT', 'missed'], ['RFG OSB716', 'found'], ['RFG RIDG-ARC', 'price']], [['RFG RIDG-ARC', 52, 'quantity']]));
  ok('left off the scope says just that', /Starter Strip Shingles Why: This is part of the repair and is not on the original scope\./.test(t), t.slice(600, 1600));
  ok('decking found at tear-off says it could not be seen', /Why: Found during the work\. It could not be seen at the first inspection\./.test(t));
  ok('a price and a quantity line say so', /The price changed after the original scope was written\./.test(t) && /The measured quantity is more than the original scope has\./.test(t));
  ok('the opening counts one line of four as found', /1 of the 4 was found during the work and could not be seen/.test(t));
  const none = letter(sup([['RFG STRT', 'missed']]));
  ok('with nothing found at tear-off, the letter never says so', !/discovered|not visible|could not be seen|found during/i.test(none), none);
  ok('when every line was found, it says they were', /They were found during the work/.test(letter(sup([['RFG OSB716', 'found'], ['RFG OSB12', 'found']]))));
}

console.log('\n2. Code sections');
{
  ok('a code line in Ohio cites Ohio only', (() => { const t = letter(sup([['CUP IWS-E', 'code']]), OH); return /The building code section cited here calls for it\./.test(t) && /RCO R905\.1\.2/.test(t) && !/KRC|IRC/.test(t); })());
  ok('and in Kentucky, Kentucky only', (() => { const t = letter(sup([['CUP DRPE', 'code']]), KY); return /KRC R905\.2\.8\.5/.test(t) && !/IRC R905/.test(t); })());
  ok('an "Ohio Ave" in Kentucky is Kentucky', S.reasonProblems(sup([['RFG DRPE-AL', 'code']]), '9 Ohio Ave, Newport, KY').length === 0);
  ok('a line picked for another reason cites no code', !/KRC R|IRC R|(OBC|RCO) R/.test(letter(sup([['RFG DRPE-AL', 'missed']]), KY)));
}

console.log('\n3. Photos');
ok('mentioned only when there are some', !/photo/i.test(letter(sup([['RFG STRT', 'missed']]))) && /Photos are shown with the lines they support\./.test(letter(sup([['RFG STRT', 'missed', [{ id: 'p1', url: 'https://example.com/p.jpg' }]]]))));

console.log('\n4. What stops the letter');
{
  const p = S.reasonProblems(sup([['RFG STRT'], ['RFG DRPE-AL', 'code']], [['RFG RIDG-ARC', 52]]), OH);
  ok('a line with no reason, a quantity change with none, and drip edge "by code" in Ohio', p.length === 3 && /Starter Strip Shingles: pick why/.test(p[0]) && /Drip Edge.*no code section on file/.test(p[1]) && /pick why/.test(p[2]), JSON.stringify(p));
  ok('drip edge by code is fine in Kentucky', S.reasonProblems(sup([['RFG DRPE-AL', 'code']]), KY).length === 0);
  ok('ice & water at the eaves by code is not', S.reasonProblems(sup([['CUP IWS-E', 'code']]), KY).length === 1 && S.reasonProblems(sup([['CUP IWS-E', 'code']]), OH).length === 0);
  ok('nothing to stop once each line has one', S.reasonProblems(sup([['RFG STRT', 'missed']], [['RFG RIDG-ARC', 52, 'found']]), OH).length === 0);
  ok('a made-up reason is not one', S.reasonProblems(sup([['RFG STRT', 'constructor']]), OH).length === 1);
  const ui = read('docs/pro/js/supplement-ui.js');
  ok('both the preview and the save check it', ui.split('if (_reasonsMissing()) return;').length === 3);
  ok('the screen offers the same reasons the letter prints', /Object\.keys\(K\)\.map/.test(ui) && Object.keys(S.KINDS).join() === 'missed,found,quantity,code,price');
}

console.log('\n5. An older supplement');
{
  const old = letter(sup([['RFG STRT']]));
  ok('prints, and claims nothing about why', /Starter Strip Shingles/.test(old) && !/Why:|discovered|not visible|could not be seen/i.test(old));
}

console.log('\n6. Drip edge');
{
  const drip = CAT.items.filter((i) => /drip edge|rake metal|gutter apron/i.test(i.name));
  ok('no line cites Ohio code for it', drip.length >= 6 && drip.every((i) => !(i.codeRefs && i.codeRefs.oh) && !/OBC|RCO/.test(i.reason || '')), drip.map((i) => i.code + ' ' + JSON.stringify(i.codeRefs)).join('; '));
  ok('Kentucky’s stays', /905\.2\.8\.5/.test(CAT.find('RFG DRPE-AL').codeRefs.ky));
  const all = ['docs/pro/js/estimate-catalog-xactimate.js', 'docs/pro/js/pages/roof-rep.js'].map(read).join('\n');
  ok('nothing else says code requires it in Ohio', !/drip edge[^'\n]{0,60}(required )?per (OBC|RCO)|(OBC|RCO) R905\.2\.8\.5|'Required by code on eaves/i.test(all));
}

ok('no letter claims "industry-standard" rates; the terms already say how it is priced', texts.every((t) => !/industry-standard/i.test(t) && /The itemized supplement is below\./.test(t) && !/request approval/i.test(t) && /reflects current market rates/.test(t)));

console.log('\n7. Kentucky claim wording');
ok('every letter above passes the filter', texts.length > 8 && texts.every((t) => CW.scanText(t).length === 0), JSON.stringify(texts.map((t) => CW.scanText(t)).filter((x) => x.length)[0]));

console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
if (fails.length) { console.log('FAILED:\n  ' + fails.join('\n  ')); process.exit(1); }
