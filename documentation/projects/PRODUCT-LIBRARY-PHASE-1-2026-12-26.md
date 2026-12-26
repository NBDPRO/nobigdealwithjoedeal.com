# Product Library and multi-supplier prices, Phase 1 (J-073, 2026-12-26)

Joe asked for this on 2026-12-26, from a build plan JFK wrote (it lives in the private
Drive, `AI/Handoffs`, not here). It extends
[the supplier pricing design](LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md). Everything is
behind the per-person flag `supplierPricing`, off unless someone turns it on.

The goal of the whole build: one catalog that shows what each of a company's suppliers
charges for the same product, with the date each price was checked. Phase 1 is the data
under it. The new look, material templates, estimates and price history are Phases 2 to 4.

- **1A:** the shared rules, units, access and export.
- **1B:** reading one file that covers several suppliers, with a preview before anything is
  saved, and an Undo.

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

The typed-price callable (`priceLedgerRecord`) does not accept the sweep channel. Only 1B's
import does.

## What 1B adds

**Import prices** (Product Library) recognizes a CSV with these columns, in any order:
`category, item_name, supplier, branch, sku, brand, unit, live_price, price_status,
last_verified_date, notes`. One-supplier CSVs, PDFs and photos work as before.

1. **Suppliers and tax.** It lists the suppliers in the file, matched to the company's own
   where it can, with any new branch. It asks once about sales tax, and what an unknown unit
   means.
2. **The changes.** New products, new from a supplier, price up, price down, no change, now
   no price, older than what you have, listed twice, needs a look, can't be read. Each line
   has a tick. Nothing has been written yet.
3. **Save**, 100 items a call. A failed save carries on from where it stopped.
4. **Undo this import**, on the result and in the list under the form.

| Piece | Where |
|---|---|
| Reading the file and working out the changes. Pure | `docs/pro/js/price-sweep.js` |
| The screens | `docs/pro/js/price-sweep-ui.js`, opened by `price-import.js` |
| Saving and undoing: `importStart`, `importRows`, `importFinish`, `importUndo` on `priceLedgerSave` (owner and company admin) | `functions/price-ledger-import.js` |
| Tests | `tests/price-import-sweep-2026-12-26.test.js`, and the J-073 parts of `tests/price-ledger-server-2026-11.test.js` |

How it decides:

- **The date is the file's**, never the day of the import. An older look goes into the
  history and does not touch the current price.
- **The same file twice adds nothing**, whatever it is called. An item's id comes from its
  supplier and number, a price's from what was seen, where and when.
- **Rows that say the same thing are saved once**, with every name and note kept. Two
  different prices for one item on one day wait for a pick.
- **One product at several suppliers** needs the same maker's part number, or the same exact
  name and brand with no clash in pack size. "White" never joins anything. A close name is
  offered as a tick.
- **A pack size the notes print** ("3 BD/SQ") is used only when the person ticks it, and is
  then stored as confirmed by them.
- **A different unit from last time**, or a jump that looks like a bundle price typed as a
  square, is left out until it is ticked.
- **An existing item keeps its name, brand and pack size.** An import adds prices to it and
  links it to a product only when it has none.
- **What the file leaves out is not touched.** Costs, sell prices and estimates never change.
- **Undo** crosses out the prices, works out each item again, and archives the items and
  products only that import added, unless something was recorded on them since. The suppliers
  and branches it added stay. It asks first when a newer file was imported.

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

- *(2026-12-26: built in [Phase 2](PRODUCT-LIBRARY-PHASE-2-2026-12-26.md).)* **A product only a supplier file knows has no screen until Phase 2.** Its items are
  linked to it, so they are not under "Unlinked items" either. Until then the import list is
  where such a file can be seen and undone.
- **An item that exists with no pack size does not take one from a file.** Set it in Stores &
  prices.
- The plan's 30 / 60 day freshness colors are on the Phase 2 screen. **Compare suppliers calls
  a site price old after 7 days**, as it always has, so a monthly sweep looks stale there
  for most of the month.
- Joe's own import is the last step. It waits for his yes.
