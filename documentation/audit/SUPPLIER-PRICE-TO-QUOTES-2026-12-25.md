# An approved supplier price reaches new quotes (2026-12-25)

Joe OK'd this build on 2026-12-25 (plan item 7: "when he approves a new price, his
quotes use it"). It is slice 10 of
[the supplier pricing design](../projects/LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md).
Everything here sits behind the per-person flag `supplierPricing`, which is off unless
someone turns it on.

## What was missing

Approving a price wrote `catalogCosts.costs.<product>.cost.<tier>`. No quote reads that:
line-by-line quotes and insurance scopes price from `catalogCosts.xactCosts.<code>`
through `NBD_XACT_CATALOG.find(code)`. So an approval moved the margin shown in the
Product Library and nothing else.

## What happens now

- **Update my cost** (Stores & prices) has a second part, "New quotes": each estimate
  code linked to the product, with the material cost quotes use now, the new one, and
  the customer price per unit before overhead and profit. Lines are ticked for the
  person, except a change of more than half, which they tick after checking the units.
- **Approve** writes both in one transaction, all lines or none. On a code only
  `materialCost` changes. A code with no cost of the company's own yet gets an entry,
  with the labor its quotes use today.
- **A cost approved before this** can go into quotes by itself: the product line then says
  it is already set, and the quote lines can still be ticked.
- **Undo** is one tap per code, while the book still holds the approved numbers.
- **Audit**: the same `cost_change_applied` / `cost_change_undone` rows, with the path
  `xactCosts.<code>.materialCost`.

## Rules worth knowing

- The new cost is the taxed price the cost book gets (Joe's 2026-08-19 basis: supplier
  price plus sales tax, no delivery), in the estimate's own unit. When the units differ
  (a bundle against LF) it needs the ratio saved under Estimate codes; with none, the
  line says so and nothing is guessed.
- A code that borrows another line's cost (`costLike`) moves with that line until it has
  its own. The panel names those lines.
- Retired GAF lines are not offered.
- Per-square package prices do not move, only the margin on them.
- Saved, sent and signed estimates carry their own costs per row. The test reopens every
  template's saved estimate, plain, signed and touched, after a price change: none moves.

## Left out on purpose

- The design's extra company switch (`priceConfig.quoteCosts`). The ticks on each
  approval already are that choice, so a second switch would only hide it.
- `jtCosts` (custom template lines) and `v2Costs` (package costs): no product is linked
  to them.
- Timberline NS and UHDZ have no product in the published library. Add one in the
  Product Library and put its code under Estimate codes, and its price reaches quotes.

## Tried in the browser (phone and desktop, made-up data)

Supplier, item, pack size and price, then Update my cost: the cost and the quote code both land in the company's cost
book, and Undo takes the quote code out again. A company whose cost book is still empty is told to save its costs first,
so nothing can be approved until one cost is in.

Test: `tests/price-change-quotes-2026-12.test.js`.
