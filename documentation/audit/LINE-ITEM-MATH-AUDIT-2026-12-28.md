# Line item and quote math audit (2026-12-28, J-093)

Joe asked for every line item and every total to be checked. This is what was
checked, what was wrong, what the draft changes and what waits for his pick.
No price, cost or quote total is written here: the repo is public.

## What was checked

- 293 catalog lines, 116 job templates and the 7 builder presets, by script, with
  the odd ones read by hand.
- About 6,800 made-up quotes against a second calculator written from the pricing
  rules, not from the app's code: package, line-item and template quotes, five
  tiers, GAF and TAMKO, cash and insurance, small and large roofs, layers,
  pitches, minimums, tax. Every total matched to the dollar.
- 800 of them followed to the saved quote, customer page rows, contract lines,
  invoice and deposit. Every total agreed.

The arithmetic was right. What was wrong is which lines are in the sum.

## Fixed in the draft

| What was wrong | Now | Test |
|---|---|---|
| A package quote in the builder listed new decking with a price and left it out of the total (Job Templates bills it on top, J-052) | Billed on top, the same total as the template, named on the customer's papers | `package-decking-2026-12-28` |
| Gutters, fascia, interior work, or a chimney counted but not ticked, sat in a package scope at a price that was in no total | The rep's screen says "Not in this package price" and how to charge for it | same |
| Old-roof layers did nothing on insurance and by-line quotes | The tear-off line follows the typed layers | `tear-off-layers-2026-12-28` |
| No dumpster at 15 SQ or less on 15 templates and 5 presets, nor over 40 SQ on the hail and HailGuard scopes | Every size on every one | `scope-lines-fit-the-job-2026-12-28` |
| The GAF registration cost was on Owens Corning and CertainTeed roofs | GAF roofs only (Joe took it off TAMKO on 2026-12-27) | same |
| The one-wall siding dumpster was sized by the roof | One fixed dumpster; the bigger two are options | same |
| Hand-picked lines started at the wrong count: ceiling paint at the roof's square feet, splash blocks at one per foot of gutter, valley labor by the eaves | The right measurement, or 0 until typed (counting rules, version 3) | `hand-picked-line-counts-2026-12-28` |
| The hail preset at Beyond, and Beyond and back on an insurance scope, mixed GAF and TAMKO parts | One maker's parts | `line-item-guard-2026-12-28` |

Saved estimates keep their totals: `deckRule`, `qtyRules` and the saved row costs
hold them to the rules they were quoted under.

`tests/line-item-guard-2026-12-28.test.js` is the standing guard: no cost, no
counting rule, the wrong unit, a hidden cost, two makers, a retired product or the
same work twice fails CI. Exceptions are listed in it with a reason.

## Waiting for Joe

- Tear-off, install, two-story and steep labor on line-item scopes are counted on
  squares with waste added. A package price is per square with waste by design, so
  it is not affected.
- Hurricane clips and a chimney cricket start ON in the two hail scopes.
- Underlayment is counted over the whole roof, the ice and water strip included.
- Squares are billed to two decimals; only the total is rounded up.
- A cash roof priced by line comes out below the same roof priced by package.
- Economy keeps the registration cost on insurance scopes.

## Known and left alone

- An invoice made from a package quote with sales tax splits the same total a few
  dollars differently between price and tax.
- The estimate PDF's figures tile says "incl. tax" when tax is off.
