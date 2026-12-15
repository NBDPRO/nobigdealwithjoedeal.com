# CRM-016: contractor cost and labor values in a public script (2026-12-14)

Item CRM-016 from the CRM master fix list (2026-12-14, JFK's list built from the
Dec 13 sweep): a Dec 13 copy of the live site held
`crm/b/js__bundle-estimates-2-55248c6749.js`, a public script with per-unit
`cost:` and `labor:` values. Branch `claude/project-thread-1f9ib8-g2`.

## Where the file comes from

The file is not in the repo. `js__bundle-estimates-2-…` is a site mirror's
flattening of `/pro/js/_bundle-estimates-2-<hash>.js`, which the deploy writes:
[firebase-deploy.yml](../../../.github/workflows/firebase-deploy.yml) runs
`scripts/concat-shipped.js --write --bundles` after minify. That joins runs of
each ScriptLoader bundle (`docs/pro/js/script-loader.js`) into one file.
Segment 2 of the `estimates` bundle on today's main joins:

`price-offers-ui.js, price-import.js, price-compare-ui.js, estimate-labor-catalog.js,
estimate-builder-v2.js, estimate-catalog-xactimate.js, estimate-logic-engine.js,
care-plan-discount.js, margin-floor.js`

The hash on the Dec 13 file is of the minified join, so it can't be matched from
the readable source here (minify needs terser, which isn't installed in this
sandbox). The segment number does match.

## Are the values contractor cost or retail sell?

They are **contractor cost**, not retail with misleading names:

- `estimate-builder-v2.js` CATALOG: 28 entries with `cost` (its own header:
  "unit material cost (what Joe pays supplier)") and `labor` (install labor per
  unit). The engine marks these up to the customer price.
- `estimate-catalog-xactimate.js`: 276 `mat` / `lab` unit-cost line items.
- `estimate-labor-catalog.js`: 66 labor `rate` values.

These are the same three catalogs `tests/cost-basis-ledger.js` already declares
as the "published starter baseline", each with `rotation: null`. While rotation
is null they ARE NBD's live cost basis, served without sign-in, and the repo is
public, so they are also readable on GitHub at every commit.

Not cost basis (left alone, same reasons as the existing guard): county permit
fees (public record, printed on the estimate) and the storm canvassing budget.
CSS `margin:` keys are not money.

## Why the guard didn't stop it

It didn't miss it; it allows it by design. `tests/catalog-cost-privacy.test.js`
layer 4 finds these pairs and passes them because each file is a ledger row
(Jo's 2026-08-18 decision in
[PHASE2-PUBLISHED-COST-BASIS-BRIEF-2026-08-18](../../projects/PHASE2-PUBLISHED-COST-BASIS-BRIEF-2026-08-18.md):
a public starter price book is acceptable once NBD's real figures are rotated).
Rotation never happened, so the "baseline" is still the real numbers.

There is a second, smaller gap: every cost check walks the committed `docs/`
tree. The joined `_concat-*` / `_bundle-*` files only exist on the deploy runner
(and in CI's "Minify and join" step, which then runs browser walks only), so no
check ever read the bytes that are actually served.

## What this PR does

- Adds `tests/deploy-bundle-cost-privacy-2026-12-14.test.js` (node bucket). It
  rebuilds every joined file in memory with `concat-shipped.js`'s own planner and
  joiner, splits each back into its source parts by the joiner's markers, and
  fails on any non-zero `cost` / `labor` / `mat` / `lab` / `materialCost` /
  `laborCost` / `contractor` / `unitCost` / `overheadMultiplier` /
  `profitMarginPct` value outside a pinned **KNOWN BUG #CRM-016** baseline
  (exact counts per file, no figures). A new value in any file fails; the
  baseline growing or shrinking fails, so the pin moves only in a reviewed PR.
  Mutation tests prove it flags readable and minified spellings and does not flag
  CSS margins, zero seeds, property reads, tax rates, permit fees or comments.
- Adds a CI step right after "Minify and join docs/pro exactly as the deploy
  does": the same test with `--shipped` scans the real `_concat-*` / `_bundle-*`
  files (counts may only go down after minify, never up).
- Moves no data. See below.

## Why the values were not moved

Stripping them now changes prices. The engine prices from these numbers, and the
only other source, the tenant book `catalogCosts/{companyId}` (`v2Costs`,
`xactCosts`, `laborOps`), has never been filled for NBD (ledger: rotation null).
Strip without a filled book and every V2 / Xactimate line prices at $0 and a full
reroof falls to the $2,500 job minimum (measured in the ledger header). Filling
the book is a production write, which only Jo may run. Moving the numbers
anywhere else in the repo doesn't help: the repo is public.

## Decisions for Joe

1. The Dec 14 fix list says cost must never ship under docs/. Your Aug 18 call
   said a public starter price book is OK once NBD's figures are rotated. Which
   stands?
2. To close it: fill the rotation worksheet with current figures
   (`node scripts/cost-rotation.js --catalog v2 --worksheet`, same for `xact` and
   `labor`), then run `scripts/import-cost-rotation.js --catalog … --company <NBD id>`
   (dry run first, then `--yes`). That is a prod write, yours to run.
3. After that, a follow-up PR can strip the three catalogs and flip this pin. Other
   companies would then start with no cost book: they'd need their own figures
   before they can price (or a seeded starter book you approve).

## Test results (this worktree)

- `deploy-bundle-cost-privacy-2026-12-14.test.js`: 12 passed (in memory); 11
  passed in `--shipped` mode against a temp copy joined with
  `concat-shipped.js --write --bundles --root` (not minified: no terser here).
- Estimate suites (rule e, no pricing code changed): pricing-paths 216/0,
  estimate-pricing pass, min-job-optin 10/0, five-tier 47/0, engine-parity 83/0,
  job-templates pass, money-ladder 21/0. `deposit-rule` can't load
  `functions/node_modules/handlebars` (deps not installed; same on main).
- `catalog-cost-privacy.test.js`: 127 passed, 3 failed, all three the history
  checks that need full git history (this worktree is a shallow clone; CI uses
  fetch-depth 0). Same on main.
