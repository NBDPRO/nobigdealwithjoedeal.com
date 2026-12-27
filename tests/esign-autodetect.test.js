/**
 * tests/esign-autodetect.test.js — field proposals from a PDF's text layer.
 *
 * docs/pro/js/esign-autodetect.js reads the text runs pdf.js reports and
 * proposes where the signature, initials, date and name fields belong, so a
 * rep does not hand-place a box on every ruled line of a six-page insurance
 * form.
 *
 * It is tuned to UNDER-propose on purpose: a missed field costs one drag,
 * while a spurious field on a live contract asks a homeowner to fill in
 * something that does not exist. The negative cases below are therefore the
 * important half of this file — if you loosen a heuristic, they are what
 * stops it going feral on ordinary prose.
 *
 * Run: node tests/esign-autodetect.test.js   (no browser, no dependencies)
 */
'use strict';

const path = require('path');
const A = require(path.join(__dirname, '..', 'docs', 'pro', 'js', 'esign-autodetect.js'));

let passed = 0, failed = 0; const fails = [];
function ok(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; fails.push(name); console.log('  ✗ ' + name + (extra ? '\n      ' + extra : '')); }
}

/** Build a pdf.js-shaped text item. y is the BASELINE, PDF origin bottom-left. */
const mk = (str, x, y, w, h) => ({ str, width: w, height: h || 10, transform: [1, 0, 0, h || 10, x, y] });
const PAGE = { w: 612, h: 792 };
const run = (items, opts) => A.detectFields(items, PAGE, Object.assign({ pageIndex: 0 }, opts || {}));
const typesOf = (f) => f.map((x) => x.type).sort();
// A date or a name is proposed beside a signature only (2026-12-26): "Effective date" on page 1 is the rep's to fill.
const SIGNED = [mk('____________________', 72, 240, 160, 10), mk('Signature', 72, 226, 48, 8)];

console.log('\nesign-autodetect\n');

// ── ruled lines ─────────────────────────────────────────────────────────
console.log('  ruled lines');
{
  const f = run([
    mk('__________________________', 72, 200, 220, 10),
    mk('Homeowner Signature', 72, 186, 96, 8),
  ]);
  ok('an underscore rule captioned "Homeowner Signature" yields ONE signature field',
    f.length === 1 && f[0].type === 'signature', JSON.stringify(typesOf(f)));
  ok('the field sits on the rule, not on the caption',
    f[0].y >= 200 && f[0].y <= 206, `y=${f[0] && f[0].y}`);
  ok('the field inherits the rule width the form author intended',
    f[0].w > 150 && f[0].w <= 220, `w=${f[0] && f[0].w}`);
}
{
  const f = run([
    mk('____________', 320, 200, 90, 10),
    mk('Initials', 320, 186, 34, 8),
  ]);
  ok('an initials rule is typed as initials', f.length === 1 && f[0].type === 'initials');
}
{
  const f = run([
    mk('____________________', 72, 300, 160, 10),
    mk('Date:', 240, 300, 26, 8),
    ...SIGNED,
  ]);
  ok('a caption to the RIGHT of a rule types that rule',
    JSON.stringify(typesOf(f)) === '["date","signature"]', JSON.stringify(typesOf(f)));
}
{
  const f = run([mk('________________________', 72, 400, 200, 10)]);
  ok('an uncaptioned rule defaults to signature (the common case)',
    f.length === 1 && f[0].type === 'signature');
}
{
  const f = run([mk('____', 72, 400, 18, 10)]);
  ok('a short rule is ignored — it is a blank in prose, not a signing line',
    f.length === 0, JSON.stringify(f));
}

// ── captions with no rule ───────────────────────────────────────────────
console.log('\n  captions without a rule');
{
  const f = run([mk('Date', 460, 186, 24, 8), ...SIGNED]).filter((x) => x.type !== 'signature');
  ok('a bare "Date" caption proposes a date box ABOVE it',
    f.length === 1 && f[0].type === 'date' && f[0].y > 186, JSON.stringify(f[0]));
}
{
  const f = run([mk('Print Name', 72, 150, 52, 8), ...SIGNED]).filter((x) => x.type !== 'signature');
  ok('"Print Name" proposes a text field', f.length === 1 && f[0].type === 'text');
  ok('a name field is not marked required', f[0].required === false);
}
{
  const f = run([mk('X', 72, 150, 8, 10)]);
  ok('a lone X proposes a signature', f.length === 1 && f[0].type === 'signature');
}

// ── negative cases: the half that matters ───────────────────────────────
console.log('\n  does NOT propose on ordinary prose');
{
  const f = run([mk('This agreement is dated as of the date of last signature below.', 72, 400, 330, 9)]);
  ok('a long sentence containing "date" and "signature" proposes nothing',
    f.length === 0, JSON.stringify(typesOf(f)));
}
{
  const f = run([mk('Payment is due on completion.', 72, 400, 150, 9)]);
  ok('unrelated prose proposes nothing', f.length === 0);
}
{
  const f = run([mk('', 72, 400, 100, 9), mk('   ', 80, 380, 50, 9)]);
  ok('empty and whitespace runs are skipped', f.length === 0);
}
{
  ok('no items at all is handled', run([]).length === 0);
  ok('null items is handled', A.detectFields(null, PAGE, {}).length === 0);
}

// ── one field per line, not two ─────────────────────────────────────────
console.log('\n  no duplicate boxes');
{
  const f = run([
    mk('_______________________', 72, 200, 220, 10),
    mk('Signature', 72, 186, 48, 8),
    mk('_______________________', 72, 260, 220, 10),
    mk('Date', 72, 246, 24, 8),
  ]);
  ok('two captioned rules yield exactly two fields', f.length === 2, JSON.stringify(typesOf(f)));
  ok('and they are typed independently',
    JSON.stringify(typesOf(f)) === JSON.stringify(['date', 'signature']), JSON.stringify(typesOf(f)));
  ok('every proposed id is unique', new Set(f.map((x) => x.id)).size === f.length);
}

// ── output shape must satisfy the stamper ───────────────────────────────
console.log('\n  proposals are valid stamper input');
{
  const f = run([
    mk('_______________________', 72, 200, 220, 10),
    mk('Homeowner Signature', 72, 186, 96, 8),
    mk('Initials', 320, 186, 34, 8),
    mk('Date', 460, 186, 24, 8),
  ]);
  ok('proposals were made', f.length >= 3, `${f.length}`);

  const stamp = require(path.join(__dirname, '..', 'functions', 'esign-stamp.js'));
  let err = null;
  try { stamp.validateFields(f.map((x) => { const c = Object.assign({}, x); delete c.source; return c; }), 1); }
  catch (e) { err = e.message; }
  ok('every proposal passes the stamper\'s own validateFields', err === null, err || '');

  ok('all boxes are inside the page',
    f.every((x) => x.x >= 0 && x.y >= 0 && x.x + x.w <= PAGE.w + 1 && x.y + x.h <= PAGE.h + 1),
    JSON.stringify(f.map((x) => [x.x, x.y, x.w, x.h])));
  ok('signature boxes are big enough to sign into on a phone',
    f.filter((x) => x.type === 'signature').every((x) => x.w >= 100 && x.h >= 30));
}

// ── vector rules (lines drawn, not typed as underscores) ────────────────
console.log('\n  vector rules');
{
  const f = run([mk('Signature', 72, 186, 48, 8)], { lines: [{ x: 72, y: 200, w: 220 }] });
  ok('a drawn horizontal rule is treated like an underscore run',
    f.length === 1 && f[0].type === 'signature' && f[0].y >= 200, JSON.stringify(f[0]));
}
{
  const f = run([], { lines: [{ x: 72, y: 200, w: 12 }] });
  ok('a short drawn line is ignored', f.length === 0);
}

// ── whose line it is, and what is not a line (2026-12-26) ───────────────
// Every layout below is made up; the shapes are the ones real roofing paperwork uses.
console.log('\n  the company\'s own lines');
const sums = (f) => f.map((x) => x.type + '@' + Math.round(x.x) + ',' + Math.round(x.y));
{
  const left = [];
  const f = run([
    mk('Homeowner Signature', 72, 286, 90, 8), mk('Date', 400, 286, 20, 8),
    mk('Company Representative', 72, 226, 100, 8), mk('Date', 400, 226, 20, 8),
  ], { lines: [{ x: 72, y: 300, w: 220 }, { x: 400, y: 300, w: 120 }, { x: 72, y: 240, w: 220 }, { x: 400, y: 240, w: 120 }], left });
  ok('the homeowner gets the homeowner line and its date, nothing else',
    JSON.stringify(sums(f).sort()) === '["date@400,301","signature@72,301"]', JSON.stringify(sums(f)));
  ok('the company line and its date are reported as left out', JSON.stringify(left.map((l) => l.type).sort()) === '["date","signature"]', JSON.stringify(left));
}
{
  const block = (name) => [mk('Homeowner:', 72, 300, 55, 10), mk(name, 330, 300, 90, 10), mk('Date:', 72, 270, 26, 10), mk('Date:', 330, 270, 26, 10)];
  const lines = [{ x: 132, y: 299, w: 170 }, { x: 430, y: 299, w: 140 }, { x: 102, y: 269, w: 120 }, { x: 362, y: 269, w: 120 }];
  const left = [];
  const f = run(block('Acme Exteriors:'), { lines, company: ['Acme Exteriors'], left });
  ok('side by side blocks: the homeowner signs and dates theirs, the rep\'s own company name marks the other',
    JSON.stringify(typesOf(f)) === '["date","signature"]' && f.every((x) => x.x < 300) && left.length === 2, JSON.stringify(sums(f)));
}
{
  const f = run([
    mk('Homeowner: ______________________________ Date: _________', 72, 245, 330, 10),
    mk('Homeowner: ______________________________ Date: _________', 72, 230, 330, 10),
    mk('Smith Exteriors LLC', 72, 200, 90, 10),
    mk('By: ______________________________ Date: _________', 72, 185, 290, 10),
  ]);
  ok('two homeowners over a company "By:" line: both sign, the company line is left out',
    JSON.stringify(typesOf(f)) === '["date","date","signature","signature"]' && f.every((x) => x.y > 225), JSON.stringify(sums(f)));
}
{
  const f = run([mk('Claimant: ______________________________', 72, 290, 220, 10), mk('By: ______________________________ Title: ____________ Date: _________', 72, 275, 400, 10)]);
  ok('a lone "By:" on a one-party form is the signer\'s, not the company\'s', f.some((x) => x.type === 'signature' && Math.abs(x.y - 276) < 4), JSON.stringify(sums(f)));
}

console.log('\n  not a place to sign');
{
  const f = run([mk('14. Signatures', 60, 703, 80, 12), mk('Homeowner signature', 60, 586, 90, 8)], { lines: [{ x: 58, y: 698, w: 490 }, { x: 60, y: 600, w: 200 }] });
  ok('a heading underlined across the page is not a signature line', f.length === 1 && f[0].y < 620, JSON.stringify(sums(f)));
}
{
  const f = run([
    mk('I HEREBY CANCEL THIS TRANSACTION.', 72, 300, 190, 10),
    mk('(Date)', 72, 252, 28, 9), mk('(Buyer\'s signature)', 72, 210, 80, 9),
  ], { lines: [{ x: 72, y: 264, w: 200 }, { x: 72, y: 222, w: 200 }] });
  ok('the lines under "I hereby cancel" are never asked for', f.length === 0, JSON.stringify(sums(f)));
}
{
  const f = run([
    mk('Insured: ____________________________ Date: __________', 72, 700, 330, 10),
    mk('Customer Signature', 72, 186, 90, 8), mk('Date', 400, 186, 20, 8),
  ], { lines: [{ x: 72, y: 200, w: 220 }, { x: 400, y: 200, w: 120 }] });
  ok('"Insured / Date" at the head of the form gives way to the signature line', f.length === 2 && f.every((x) => x.y < 300), JSON.stringify(sums(f)));
}
{
  const f = run([
    mk('Printed name: Pat Smith', 72, 303, 110, 10), mk('Customer Signature', 72, 246, 90, 8),
  ], { lines: [{ x: 72, y: 300, w: 220 }, { x: 72, y: 260, w: 220 }] });
  ok('a line that is already filled in is skipped', JSON.stringify(typesOf(f)) === '["signature"]', JSON.stringify(sums(f)));
}
{
  const f = run([mk('Accepted on (MM/DD/YYYY)', 32, 204, 113, 8), mk('By: Homeowner Signature', 310, 204, 100, 8)],
    { lines: [{ x: 30, y: 196, w: 270 }, { x: 308, y: 196, w: 270 }] });
  ok('a caption printed on its own line leaves the rest of it to write on',
    JSON.stringify(typesOf(f)) === '["date","signature"]' && f.every((x) => x.x > 145), JSON.stringify(sums(f)));
}

console.log('\n  one long line, tables, and the whole document');
{
  const f = run([mk('Company Authorized Signature', 28, 150, 105, 8), mk('Date', 168, 150, 16, 8), mk('Customer Signature', 308, 150, 70, 8), mk('Date', 448, 150, 16, 8)],
    { lines: [{ x: 20, y: 157, w: 560 }] });
  ok('one long line over four captions is four lines, and the customer gets two of them',
    JSON.stringify(sums(f).sort()) === '["date@446,158","signature@306,158"]', JSON.stringify(sums(f)));
}
{
  const pages = [
    { items: [mk('Authorized signature', 72, 286, 90, 8)], size: PAGE, lines: [{ x: 72, y: 300, w: 220 }] },
    { items: [mk('Homeowner signature', 72, 286, 90, 8)], size: PAGE, lines: [{ x: 72, y: 300, w: 220 }] },
  ];
  ok('"Authorized signature" is the company\'s when another page has a homeowner line', JSON.stringify(A.detectDocument(pages, {}).map((x) => x.page)) === '[1]');
  ok('and the signer\'s when the document has no other', A.detectDocument(pages.slice(0, 1), {}).length === 1);
  ok('no working notes reach the saved fields', A.detectDocument(pages, {}).every((x) => !('note' in x)));
}
{
  const OPS = { save: 10, restore: 11, transform: 12, paintFormXObjectBegin: 74, paintFormXObjectEnd: 75, constructPath: 91 };
  const path1 = [null, [[0, 0, 0, 1, 200, 0]], [0, 0, 200, 0]];
  const ops = { fnArray: [10, 12, 91, 11, 91], argsArray: [null, [1, 0, 0, 1, 72, 300], path1, null, [null, [[0, 5, 5, 1, 5, 105, 1, 105, 105, 1, 105, 5, 4]], [5, 5, 105, 105]]] };
  const r = A.linesFromOps(ops, OPS);
  ok('drawn lines are read where the page puts them', r.lines.some((l) => l.x === 72 && l.y === 300 && l.w === 200), JSON.stringify(r.lines));
  ok('a drawn box gives its edges', r.posts.length === 2 && r.lines.length === 3, JSON.stringify(r));
  ok('an unreadable page gives nothing, not an error', A.linesFromOps(null, OPS).lines.length === 0);
}

console.log(`\n  ${passed} passed, ${failed} failed`);
if (failed) { console.log('\n  failures:'); for (const f of fails) console.log('    - ' + f); process.exit(1); }
process.exit(0);
