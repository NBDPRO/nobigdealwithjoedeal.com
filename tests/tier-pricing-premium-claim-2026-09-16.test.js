/* tests/tier-pricing-premium-claim-2026-09-16.test.js
 *
 * The public marketing site claimed Preferred is "+15% over Standard" and
 * Elite is "+30% over Standard" (docs/services/the-nbd-guarantee/index.html
 * ×6, docs/services/the-nbd-build/index.html ×1) — live since 2026-04-21,
 * flagged the same day by documentation/audit/GBB-TIER-SOURCE-OF-TRUTH-
 * 2026-09-09.md, and left deliberately open by that session ("PR 4 ...
 * deliberately still open"). Jo had already asked, days earlier, that
 * "when we give warranties, receipts, they need to match their estimates
 * / docs / etc... make sure it all ties properly."
 *
 * The real numbers, computed from the actual pricing engine
 * (docs/pro/js/estimate-config.js TIER_RATES, good/better/best =
 * 545/595/660 $/SQ, unchanged since the 2026-04-10 locked spec):
 *   better/good - 1 = 595/545 - 1 = 9.174% -> "roughly 9%"
 *   best/good   - 1 = 660/545 - 1 = 21.101% -> "roughly 21%"
 *
 * This suite does NOT hardcode the percentages as the thing to protect: it
 * computes them from the price ranges the site itself publishes (the Instant
 * Estimate tool's asphalt ranges) and asserts every page's "+N%" agrees.
 * 2026-12-26: it used to read TIER_RATES in estimate-config.js. A company's
 * package prices now live in its own settings and stay out of this public
 * repo, so that table is only the starting default and no longer NBD's price.
 * If the published ranges change, this suite reddens until the copy follows.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

let passed = 0, failed = 0;
function assert(label, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + label); }
  else { failed++; console.log('  ✗ ' + label + (detail ? '\n      ' + detail : '')); }
}
function group(name, fn) { console.log('\n' + name); fn(); }

/* ── the published ranges, from the Instant Estimate tool ── */
const TOOL = read('docs/assets/js/inline/4053149b2f.js');
const m = /asphalt: \{ good: \[(\d+), (\d+)\],\s+better: \[(\d+), (\d+)\],\s+best: \[(\d+), (\d+)\] \}/.exec(TOOL);
group('The published asphalt ranges are present and liftable', () => {
  assert('found the three ranges in the Instant Estimate tool', !!m, 'if this moved, update the extractor, do NOT delete the suite');
});
if (!m) { console.log('\ncannot continue'); console.log(passed + ' passed, ' + failed + ' failed'); process.exit(1); }
const mid = (a, b) => (Number(m[a]) + Number(m[b])) / 2;
const good = mid(1, 2), better = mid(3, 4), best = mid(5, 6);

/* ── the figures the tier cards claim; every other page must repeat them ── */
const GUARANTEE_CARDS = read('docs/services/the-nbd-guarantee/index.html');
const claims = [...GUARANTEE_CARDS.matchAll(/<strong>\+(\d+)% over Standard<\/strong>/g)].map((x) => Number(x[1]));
const [preferredPct, elitePct] = claims;
// Ranges are rounded to $5, so "about N%" may sit up to a point from their ratio.
const near = (claim, ratio) => Math.abs(claim - (ratio - 1) * 100) <= 1;

group('The tier cards\' premiums agree with the published ranges', () => {
  assert('two tier cards state a premium', claims.length === 2, String(claims));
  assert('Preferred over Standard', near(preferredPct, better / good), preferredPct + '% vs ' + ((better / good - 1) * 100).toFixed(1) + '%');
  assert('Elite over Standard', near(elitePct, best / good), elitePct + '% vs ' + ((best / good - 1) * 100).toFixed(1) + '%');
});

/* ── check every marketing-copy location against those figures ── */
const GUARANTEE = read('docs/services/the-nbd-guarantee/index.html');
const BUILD = read('docs/services/the-nbd-build/index.html');

function countOccurrences(haystack, needle) {
  return haystack.split(needle).length - 1;
}

group('docs/services/the-nbd-guarantee/index.html matches the real pricing engine', () => {
  assert('no stale "+15%" claim anywhere', !/\+15%/.test(GUARANTEE), 'a stale claim survived the fix');
  assert('no stale "+30%" claim anywhere', !/\+30%/.test(GUARANTEE), 'a stale claim survived the fix');
  assert('no stale "roughly 15%" claim anywhere', !/roughly 15%/.test(GUARANTEE));
  assert('no stale "roughly 30%" claim anywhere', !/roughly 30%/.test(GUARANTEE));
  assert(`the correct "+${preferredPct}%" (Preferred) appears at least twice (tier card + comparison table)`,
    countOccurrences(GUARANTEE, `+${preferredPct}%`) >= 2,
    'found ' + countOccurrences(GUARANTEE, `+${preferredPct}%`));
  assert(`the correct "+${elitePct}%" (Elite) appears at least twice (tier card + comparison table)`,
    countOccurrences(GUARANTEE, `+${elitePct}%`) >= 2,
    'found ' + countOccurrences(GUARANTEE, `+${elitePct}%`));
  assert(`the correct "roughly ${preferredPct}%" appears in the FAQ copy (both the JSON-LD and the visible FAQ answer)`,
    countOccurrences(GUARANTEE, `roughly ${preferredPct}%`) >= 2,
    'found ' + countOccurrences(GUARANTEE, `roughly ${preferredPct}%`));
  assert(`the correct "roughly ${elitePct}%" appears in the FAQ copy (both the JSON-LD and the visible FAQ answer)`,
    countOccurrences(GUARANTEE, `roughly ${elitePct}%`) >= 2,
    'found ' + countOccurrences(GUARANTEE, `roughly ${elitePct}%`));
});

group('docs/services/the-nbd-build/index.html matches the real pricing engine', () => {
  assert('no stale "+15%" claim', !/\+15%/.test(BUILD));
  assert(`the correct "+${preferredPct}%" appears`, BUILD.includes(`+${preferredPct}%`));
});

/* 2026-09-27 price-validation lane: two more copies of the old 15%/30%
 * premiums had survived — the llms.txt "Promise" prose (what AI answer
 * engines quote) and the LumaNail FAQ, whose visible answer and FAQPage
 * JSON-LD answer must stay identical. Elite-over-Preferred comes from
 * the same ranges. */
const elitePreferredPct = Math.round((best / better - 1) * 100);
const LLMS = read('docs/llms.txt');
const LUMA = read('docs/services/lumanail/index.html');

group('docs/llms.txt matches the real pricing engine', () => {
  assert('no stale "≈+15%" / "≈+30%" tier premium', !/≈\s*\+\s*(15|30)%/.test(LLMS));
  assert(`Preferred is "≈+${preferredPct}%" and Elite "≈+${elitePct}%"`,
    LLMS.includes(`≈+${preferredPct}%`) && LLMS.includes(`≈+${elitePct}%`));
});

group('docs/services/lumanail/index.html FAQ matches the real pricing engine', () => {
  const answer = `Roughly ${elitePct}% more than Standard, ~${elitePreferredPct}% more than Preferred.`;
  assert('no stale "30% more than Standard" / "~13% more than Preferred"',
    !/30% more than Standard/.test(LUMA) && !/13% more than Preferred/.test(LUMA));
  assert(`the answer "${answer}" appears in BOTH the visible FAQ and the FAQPage JSON-LD`,
    countOccurrences(LUMA, answer) === 2, 'found ' + countOccurrences(LUMA, answer));
});

console.log('\n──────────────────────────────────────────────────');
console.log(passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
