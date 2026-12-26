# The carrier's estimate beside ours, for the owner only (2026-12-26, J-060)

Joe: "Yes, build it". The last piece of the estimate build plan:
a carrier's scope beside NBD's, line by line. A draft, and private to the owner.

**Where.** Customer page, on an insurance estimate: **Carrier compare**, beside + Supplement. The owner chooses the
carrier's PDF, pastes its text, or types lines by hand.

**What it shows.** One row per kind of work: on yours and not on the carrier's, on both and different (quantity and
price), on the carrier's and not on yours, on both and the same. Then the totals. Line prices are before overhead,
profit and tax on both sides.

## Rules it follows

- **Facts only.** It lists differences in work, quantity and price. It gives no reasons, no opinion on who is right and
  no wording for a carrier or a customer. It never speaks of "matching".
- **Nothing leaves.** No print, copy, export or send; print styles leave it out. No function, portal, PDF or document
  reads it, and it adds nothing to a supplement.
- **Owner only.** `companies/{companyId}/carrierScopes/{leadId}`: `firestore.rules` lets only the owner read, write or
  delete it. Not a company admin, a manager, a rep or the platform admin.
- **The PDF is read on the device** (pdf.js) and is not uploaded or kept. Only its lines and totals are.

## How it reads a paper

`docs/pro/js/carrier-compare-logic.js`. Quantity x unit price + tax + O&P has to equal the line's total; the arrangement
of columns that works is the one used. When none does, the price is left blank and marked, never guessed. The lines are
then added up against the paper's own total, and the screen says when they do not agree. A scanned picture has no words
in it, so the screen says to paste or type instead.

Our side prints the scope's own line price (`retailTotal`). An estimate priced by the square has only our cost on its
lines, so its prices are not shown, only quantities.

Guards: `tests/carrier-compare-2026-12-26.test.js`, section 29c of `tests/firestore-rules.test.js`.
