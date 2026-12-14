/**
 * tests/deploy-bundle-cost-privacy-2026-12-14.test.js — CRM-016.
 *
 * The CRM master fix list (2026-12-14) found per-unit `cost:` and `labor:`
 * values in a public script, crm/b/js__bundle-estimates-2-55248c6749.js, in a
 * Dec 13 copy of the live site. That name is a site-mirror's flattening of
 * /pro/js/_bundle-estimates-2-<hash>.js: a file that is NOT in this repo. The
 * deploy writes it (firebase-deploy.yml → scripts/concat-shipped.js --bundles)
 * by joining a run of the ScriptLoader "estimates" bundle into one file. Its
 * second segment joins estimate-builder-v2.js (the CATALOG cost/labor pairs),
 * estimate-catalog-xactimate.js (mat/lab pairs) and estimate-labor-catalog.js
 * (labor rates), the three catalogs tests/cost-basis-ledger.js declares as the
 * published starter baseline, open until rotation.
 *
 * tests/catalog-cost-privacy.test.js walks the committed docs/ tree. The
 * deploy-time joined files (_concat-*.js, _bundle-*.js) never exist there, so
 * no test has ever read the bytes that are actually served. This one does:
 *
 *   default      rebuilds every joined file IN MEMORY from the committed
 *                source with concat-shipped.js's own planner and joiner (the
 *                same bytes the deploy writes, before minify), and scans each.
 *   --shipped    reads the real docs/pro/js/_concat-*.js and _bundle-*.js on
 *                disk; for the CI step that runs right after
 *                "Minify and join docs/pro exactly as the deploy does".
 *
 * Every hit is attributed to its source part through the joiner's own
 * `/*! concat: js/x.js *\/` markers. A cost / labor / named-cost / contractor /
 * margin-policy key with a non-zero numeric value FAILS unless it is one of
 * the two shapes catalog-cost-privacy.test.js already exempts with reasons
 * (county permit fees, the storm canvassing budget) or it sits in a pinned
 * KNOWN BUG #CRM-016 file at exactly the pinned count. The pin is today's
 * behaviour on purpose (CLAUDE.md rule e): the three ledger catalogs still
 * publish NBD's figures until Jo rotates them and an approved import moves
 * them into catalogCosts/{companyId}. Any NEW value, in any file, fails; a
 * count that grows fails; a count that drops fails too, so the pin is updated
 * (or flipped) in the PR that changes it, with Jo's OK.
 *
 * No figure appears in this file, only counts and key names.
 * Pure Node, no deps. Run: node tests/deploy-bundle-cost-privacy-2026-12-14.test.js [--shipped]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'scripts', 'concat-shipped.js'));
const LED = require(path.join(__dirname, 'cost-basis-ledger.js'));

let passed = 0, failed = 0;
function ok(label, cond) {
  if (cond) { console.log('  ✓ ' + label); passed++; }
  else { console.log('  ✗ ' + label); failed++; }
}

/* ── the scanner (pure) ─────────────────────────────────────────────────── */

// A private key in OBJECT-KEY position (never a property read: `p.cost` is not
// preceded by the lookbehind's allowed chars) with a NON-ZERO numeric value.
// Zeros are defaults/seeds ({ tokens: 0, cost: 0 }), not a cost basis.
// Handles minified spellings too: `cost:.85`, `"labor":65`.
const NONZERO = '-?(?:\\d*\\.)?\\d*[1-9]';
const KEY_RE = new RegExp('(?<![.\\w$])["\']?(cost|labor|mat|lab|materialCost|laborCost|contractor|unitCost|overheadMultiplier|profitMarginPct)["\']?\\s*:\\s*(' + NONZERO + ')', 'g');
// An overhead multiplier of exactly 1 is the neutral passthrough (no markup),
// not a cost basis. catalog-costs.js writes it as a named constant, and the
// deploy minifier inlines that to `{overheadMultiplier:1}`.
const isNeutral = (key, value) => key === 'overheadMultiplier' && Number(value) === 1;
// Labor RATES are only a cost basis inside the labor catalog (elsewhere `rate:`
// is a sales-tax or close rate), so this one is counted in that file only.
const RATE_RE = new RegExp('(?<![.\\w$])["\']?rate["\']?\\s*:\\s*' + NONZERO, 'g');
const RATE_FILES = new Set(['js/estimate-labor-catalog.js']);

// The two shapes catalog-cost-privacy.test.js STRICT_EXEMPT names, matched on a
// short window BEFORE the hit (a minified file is one line, so a line-level
// allow would clear the whole file).
const ALLOW_BEFORE = [
  [/County,?\s*["']?\s*(?:OH|KY)["']?\s*,?\s*$/, 'county permit fee (public record, printed on the estimate)'],
  [/(?:doorHangers|postcards|facebookAds)\s*:\s*\{[^}]*$/, 'storm canvassing budget (own marketing spend)'],
];

function stripComments(src) {
  // Readable source only: keeps line numbers, keeps `https://` (colon before //).
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .split(/\r?\n/)
    .map((l) => l.replace(/(^|[^:])\/\/.*$/, '$1'))
    .join('\n');
}

function stripShippedComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
    .split(/\r?\n/)
    .map((l) => (/^\s*\/\//.test(l) ? '' : l))
    .join('\n');
}

/** Split a joined body into [{ file, text }] by the joiner's markers. */
function splitParts(body) {
  const bits = body.split(/\/\*! concat: (js\/[^\s*]+) \*\/\n?/);
  const parts = [];
  if (bits[0].trim()) parts.push({ file: '(before first marker)', text: bits[0] });
  for (let i = 1; i < bits.length; i += 2) parts.push({ file: bits[i], text: bits[i + 1] || '' });
  return parts;
}

/**
 * Scan one joined body. → { counts: { file: { key: n } }, allowed: n }
 * `readable` strips comments first (prose in a header is not a published
 * figure). Shipped (minified) files get the cautious form: block comments and
 * whole-line `//` comments only, because a trailing `//` on a one-line file
 * could be inside a string or regex and cutting there would hide real code.
 */
function scanJoined(body, readable) {
  const counts = {};
  let allowed = 0;
  for (const part of splitParts(body)) {
    const text = readable ? stripComments(part.text) : stripShippedComments(part.text);
    const bump = (k) => { (counts[part.file] = counts[part.file] || {})[k] = ((counts[part.file] || {})[k] || 0) + 1; };
    for (const m of text.matchAll(KEY_RE)) {
      const before = text.slice(Math.max(0, m.index - 60), m.index);
      if (ALLOW_BEFORE.some(([re]) => re.test(before))) { allowed++; continue; }
      if (isNeutral(m[1], m[2])) continue;
      bump(m[1]);
    }
    if (RATE_FILES.has(part.file)) for (const m of text.matchAll(RATE_RE)) { void m; bump('rate'); }
  }
  return { counts, allowed };
}

/* ── KNOWN BUG #CRM-016: today's published baseline, pinned ─────────────── */
//
// Exact counts of non-zero values per key, measured 2026-12-14 on origin/main.
// These ARE NBD's figures while tests/cost-basis-ledger.js says rotation: null.
// Closing CRM-016 is Jo's call, in this order (see the QA note
// documentation/qa/crm-master-fix-2026-12-14/G2-cost-exposure.md):
//   1. rotate NBD's figures (scripts/cost-rotation.js worksheet),
//   2. Jo runs scripts/import-cost-rotation.js for NBD's company (prod write),
//   3. a follow-up PR strips these keys from the three files and flips this pin.
const KNOWN_BUG_CRM016 = {
  'js/estimate-builder-v2.js':        { cost: 26, labor: 24 },
  'js/estimate-catalog-xactimate.js': { mat: 239, lab: 254 },
  'js/estimate-labor-catalog.js':     { rate: 66 },
};

/* ── 0. the scanner bites (mutation tests) ──────────────────────────────── */

console.log('\nCRM-016 deploy bundle cost privacy — scanner');
console.log('──────────────────────────────────────────────────');
{
  const leak = '/*! concat: js/new-catalog.js */\nconst X = { a: { cost: 12.5, labor: 3 }, b: { "materialCost":4,"laborCost":2 } };\n;\n';
  const r = scanJoined(leak, true);
  ok('flags cost + labor + named-cost values in a non-pinned file', JSON.stringify(r.counts['js/new-catalog.js']) === JSON.stringify({ cost: 1, labor: 1, materialCost: 1, laborCost: 1 }));
  const min = '/*! concat: js/min.js */\nvar a={x:{cost:.85,labor:65},y:{mat:4,lab:1}};\n;\n';
  ok('flags minified spellings (cost:.85, mat:4)', JSON.stringify(scanJoined(min, false).counts['js/min.js']) === JSON.stringify({ cost: 1, labor: 1, mat: 1, lab: 1 }));
  const benign = '/*! concat: js/ok.js */\n' +
    "var css = '.a{margin:16px 0}'; var u = { tokens: 0, cost: 0 }; var y = p.cost; var t = { rate: 0.078 };\n" +
    "var P = { 'h': { name: 'Hamilton County, OH', cost: 185 } };\n" +
    'var B = { doorHangers: { qty: 500, cost: 85 } };\n' +
    '// a comment: cost: 99, labor: 9\n;\n';
  const rb = scanJoined(benign, true);
  ok('does not flag CSS margin, zero seeds, property reads, tax rates, permit fees, canvassing budget or comments',
     !rb.counts['js/ok.js'] && rb.allowed === 2);
  const neutral = '/*! concat: js/catalog-costs.js */\nvar D={overheadMultiplier:1,profitMarginPct:0},E={overheadMultiplier:1.2,profitMarginPct:15};\n;\n';
  ok('skips the neutral overhead multiplier (1) but flags a real one (1.2) and a real margin',
     JSON.stringify(scanJoined(neutral, false).counts['js/catalog-costs.js']) === JSON.stringify({ overheadMultiplier: 1, profitMarginPct: 1 }));
  const rate = '/*! concat: js/estimate-labor-catalog.js */\nvar L = { a: { rate: 65 } };\n;\n';
  ok('counts labor rates inside the labor catalog only', (scanJoined(rate, true).counts['js/estimate-labor-catalog.js'] || {}).rate === 1);
}

/* ── 1. the joined files the deploy serves ──────────────────────────────── */

const SHIPPED = process.argv.includes('--shipped');
const joined = []; // [{ name, body }]
let estimatesSegmentOfV2 = null;

if (SHIPPED) {
  const dir = path.join(ROOT, 'docs', 'pro', 'js');
  for (const f of fs.readdirSync(dir)) {
    if (/^_(?:concat|bundle)-.+\.js$/.test(f) && !/^_bundle-map-/.test(f)) joined.push({ name: f, body: fs.readFileSync(path.join(dir, f), 'utf8') });
  }
} else {
  const p = C.plan(ROOT);
  const bp = C.planBundles(ROOT, p.tags);
  p.groups.forEach((g, gi) => joined.push({ name: '_concat-' + (gi + 1), body: C.joinBody(ROOT, g.map((t) => C.key(t.src))).body }));
  bp.segments.forEach((s) => {
    joined.push({ name: '_bundle-' + s.bundle + '-' + s.index, body: C.joinBody(ROOT, s.keys).body });
    if (s.keys.includes('js/estimate-builder-v2.js')) estimatesSegmentOfV2 = s.bundle + '-' + s.index;
  });
}

console.log('\nCRM-016 deploy bundle cost privacy — ' + (SHIPPED ? 'shipped files on disk' : 'joined in memory from source'));
console.log('──────────────────────────────────────────────────');

ok('found joined files to scan (' + joined.length + ') — not vacuous' + (SHIPPED ? ' (run concat-shipped.js --write --bundles first)' : ''),
   joined.length >= 10 && joined.some((j) => /_bundle-estimates-/.test(j.name)));
if (!SHIPPED) {
  ok('estimate-builder-v2.js ships inside a joined "estimates" bundle (' + estimatesSegmentOfV2 + '; the Dec 13 copy saw estimates-2)',
     typeof estimatesSegmentOfV2 === 'string' && /^estimates-\d+$/.test(estimatesSegmentOfV2));
}

const byFile = {};
let allowedTotal = 0;
for (const j of joined) {
  const r = scanJoined(j.body, !SHIPPED);
  allowedTotal += r.allowed;
  for (const [file, keys] of Object.entries(r.counts)) {
    const t = byFile[file] = byFile[file] || {};
    for (const [k, n] of Object.entries(keys)) t[k] = (t[k] || 0) + n;
  }
}

const unexpected = Object.keys(byFile).filter((f) => !(f in KNOWN_BUG_CRM016));
ok('no joined file carries a cost/labor/margin value outside the pinned baseline (' +
   (unexpected.map((f) => f + ' ' + JSON.stringify(byFile[f])).join(' | ') || 'none') + ')', unexpected.length === 0);
ok('the exempt shapes (county permit fees, canvassing budget) are still present — exemptions not vacuous (' + allowedTotal + ')', allowedTotal > 0);

// Readable mode is EXACT. Shipped mode allows a count to come out LOWER (a
// minifier may fold a dead literal) but never higher, and never a new key.
for (const [file, pin] of Object.entries(KNOWN_BUG_CRM016)) {
  const got = byFile[file] || {};
  const same = JSON.stringify(got) === JSON.stringify(pin);
  const within = Object.keys(got).every((k) => k in pin && got[k] <= pin[k]);
  ok('KNOWN BUG #CRM-016: ' + file + (SHIPPED ? ' publishes no more than' : ' still publishes exactly') + ' the pinned baseline ' +
     JSON.stringify(pin) + ' (now ' + JSON.stringify(got) + '; flip this pin only in the PR that strips it, with Jo\'s OK)',
     SHIPPED ? within : same);
}

// The pin and the ledger must describe the same files, so neither can drift
// into a carve-out the other does not know about.
const ledgerFiles = new Set(Object.values(LED.LEDGER).map((r) => 'js/' + r.publishedIn.replace(/^pro\/js\//, '')));
ok('every pinned file is a ledger row in tests/cost-basis-ledger.js, and every ledger row is pinned',
   Object.keys(KNOWN_BUG_CRM016).every((f) => ledgerFiles.has(f)) && [...ledgerFiles].every((f) => f in KNOWN_BUG_CRM016));
const unrotated = Object.values(LED.LEDGER).filter((r) => r.rotation == null).length;
console.log('  · ledger: ' + unrotated + ' of ' + Object.keys(LED.LEDGER).length +
  ' catalogs are unrotated, so the pinned values are NBD\'s live cost basis, served unauthenticated.');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
