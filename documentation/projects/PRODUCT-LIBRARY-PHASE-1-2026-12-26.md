# Product Library and multi-supplier prices, Phase 1 (J-073, 2026-12-26)

Joe asked for this on 2026-12-26, from a build plan JFK wrote (it lives in the private
Drive, `AI/Handoffs`, not here). It extends
[the supplier pricing design](LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md). Everything is
behind the per-person flag `supplierPricing`, off unless someone turns it on.

The goal of the whole build: one catalog that shows what each of a company's suppliers
charges for the same product, with the date each price was checked. Phase 1 is the data
under it. The new look, material templates, estimates and price history are Phases 2 to 4.

- **1A, this note's first part:** the shared rules, units, access and export.
- **1B, a second PR:** reading one file that covers several suppliers, with a preview
  before anything is saved, and an Undo.

No real supplier price, SKU or file is in this repo. Tests use a made-up supplier. Each
company imports its own file; nothing is a default for anyone.

## What 1A adds

| Piece | Where |
|---|---|
| Units suppliers print: `BKT` is a pail; `5G` / `3G` are pails that hold that many gallons (`uomGallons`); `KIT` and `PNL` are units of their own. `PA` is still not known: a person says what it is | `functions/price-logic.js` |
| A look at a supplier's site: `portal_read` with a price, or `portal_check` with none and the reason (`call_branch`, `price_at_invoicing`, `price_not_shown`). Stock (`availability`) is a separate field | `sanitizeObservation`, channel `supplier_sweep` |
| What each branch last showed: `priceOffers/{id}.latest.branches.<branch>` with the price, unit, the date it was verified, the date it was last checked, and the last known price when the newest look found none | `branchStates`, called by `summarize` |
| `priceBook/{companyId}/canonicalProducts/{cp_…}`: a product a supplier file named that the Product Library does not hold. Facts only | `sanitizeCatalogProduct`; rules: owner, company admin, manager read |
| `priceBook/{companyId}/priceImports/{importId}`: the record of one file | rules: owner and company admin read; written by 1B |
| Both new collections are in a company's data export. Erasure already deletes the whole `priceBook/{companyId}` tree | `functions/tenant-ops.js` |
| `scripts/sync-price-logic.js`: copies the shared block to the screen copy. Two headers named it and it did not exist | `scripts/` |

Nothing sends a sweep yet: the callable does not accept that channel until 1B.

## Rules worth knowing

- **No price is never zero.** A check has `priceMicros: null`. The ledger refuses a check
  that carries a number, and a price row that carries none.
- **A site that stops showing a price stops winning.** The older site price at that branch
  leaves `best` and `bestComparable`. A receipt or a quote from the same branch still stands.
- **Branch state is worked out, not written.** `recomputeLatest` rebuilds it from the
  history, so voiding an import's rows puts the state before it back.
- **A sweep comes from an owner or a company admin.** The store refuses a manager, whose
  prices are kept as notes.

## Where this leaves the plan, and why

- **Branch state is `latest.branches`, not `branches` on the offer.** `latest` already has
  one writer and is never taken from a caller. A second field written by the importer could
  disagree with the history, and Undo would have to remember old values.
- **One id per product.** A product already in the Product Library keeps its library id on
  its supplier items; only a new one gets a `cp_` id. The plan gave every product a new id
  with a pointer to the old one, which would have cut the supplier items off from
  Stores & prices, estimate codes and the cost book.
- **A `cp_` product can not take a cost-book approval yet.** It has no sell price, so the
  margin guards would have nothing to check. Link it to a library product first.
- **No rules yet for material templates, material lists or estimate cost snapshots.** They
  stay denied to everyone until Phase 3 writes them.
- **No new index.** Every read is by id, by one field, or by the existing
  `offerId + observedAt` index.
- **Import records are for owners and company admins**, as the plan says. The November
  design (its D4) had managers reading them too.

## Owed later

- The plan's 30 / 60 day freshness colors are Phase 2. Until then **Compare suppliers calls
  a site price old after 7 days**, as it always has, so a monthly sweep looks stale there
  for most of the month.
- Joe's own import is the last step. It waits for his yes.
