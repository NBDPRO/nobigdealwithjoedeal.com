# Product Library, Phase 2: browse and compare (J-073, 2026-12-26)

The screen on top of [Phase 1](PRODUCT-LIBRARY-PHASE-1-2026-12-26.md): every product as a card
or a list row, with what each of the company's supplier branches charges and the day that price
was checked. Joe asked for it on 2026-12-26, from JFK's build plan (private Drive).

It shows only when **both** per-person flags are on: `supplierPricing` and `productLibraryQxo`.
Both are off by default. The classic library stays, and each person can switch between the two.

## What is on it

- **Search** by name, brand, color, item number, maker's part or barcode. A typed or scanned
  number that matches one product opens it on Enter, with or without its leading zeros.
- **Filters** with counts: category, brand, supplier, branch, price age, my lists, unit, color,
  size. Supplier, branch and age must all be true of one price.
- **Cards or a list**, roomy or compact, five sort orders. Phones get a filter sheet, and a list
  of the product and its lowest price.
- **A drawer per product**: Suppliers, Specs, Price history, Used in.
- **Favorites** and the view a person picked follow them (`userSettings/{uid}.productCatalog`).
- **Flag for recheck**. The flag stops showing once a newer verified price comes in.
- **Belongs to another product?** moves one supplier item, or all of a product's items, to
  another product. This is how two rows for the same thing become one.

| Piece | Where |
|---|---|
| What is shown and in what order. Pure | `docs/pro/js/product-catalog-logic.js` |
| The screen | `docs/pro/js/product-catalog.js`, `docs/pro/css/product-catalog.css` |
| Loaded only for a person with the flag | bundle `productcatalog` in `docs/pro/js/dark-features.js` |
| `flagRecheck` on `priceLedgerSave`: writes an item's `recheck` field and nothing else. The one save a manager may make | `functions/price-ledger-store.js` |
| `latest.branches.<branch>.previous`: the price at the look before, for "Up" and "Down" | `branchStates` in `functions/price-logic.js` |
| Tests | `tests/product-catalog-2026-12-26.test.js`, and the `flagRecheck` part of `tests/price-ledger-server-2026-11.test.js` |

## Rules it keeps

- **Fresh is 0 to 30 days, aging 31 to 60, stale after that**, counted from the day the price was
  verified. A company can set its own (`companyProfile.pricing.supplierCompare.freshDays` and
  `agingDays`).
- **Lowest price** means the lowest fresh price, in the product's own unit, on one tax basis, for
  the same or an equal item that is in stock. With none fresh, the lowest aging one, and the badge
  says so. A stale price never wins. The rest are shown with the reason they are not compared.
- **A tie says so.** The supplier the company prefers for that category is named first.
- **One supplier with a price is "Only priced supplier"**, not a winner.
- **No price is never zero.** It says call the branch, priced at invoicing, or no price shown.
- **"Not recorded" means no price here yet**, not that a supplier doesn't carry it.
- **A sales rep sees the library's own products and facts.** The browser never asks for supplier
  prices for them, and the rules would refuse it.

## Where this leaves the plan, and why

- **No supplier's name, logo or pictures.** The colors and layout follow the plan's catalog look.
  "Use my company theme" switches to the person's own CRM theme.
- **No "Add to template" or "Add to estimate", and no basket.** Those are Phase 3, and a button
  that does nothing yet would only mislead. Nothing here can place an order.
- **Scanning works with a keyboard scanner.** The phone camera is not wired up.
- **No color swatches.** Only color names are recorded.
- **Used in** lists estimate lines and job templates, not each saved estimate or job.
- **A sales rep does not see products only a supplier file named.** Those records sit with the
  supplier data. Showing them needs a copy without prices, in Phase 3.
- **Compare suppliers and the materials list still call a site price old after 7 days.** Moving
  them to 30 and 60 changes which supplier they pick, so that is Joe's call.
- **Saved filter sets and price charts** are Phase 4.

Everything was tried in a browser with made-up suppliers and prices, at 1440, 1280, 412 and 360
wide, as an admin, a manager and a sales rep, under the site's real content security policy.
