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
- **The PDF is read on the device** (pdf.js) and is not uploaded or kept. Only its lines and totals are. (2026-12-29: one
  exception, behind a flag that is off and only on the owner's press: see the update below.)

## How it reads a paper

`docs/pro/js/carrier-compare-logic.js`. Quantity x unit price + tax + O&P has to equal the line's total; the arrangement
of columns that works is the one used. When none does, the price is left blank and marked, never guessed. The lines are
then added up against the paper's own total, and the screen says when they do not agree. A scanned picture has no words
in it, so the screen says to paste or type instead.

Our side prints the scope's own line price (`retailTotal`). An estimate priced by the square has only our cost on its
lines, so its prices are not shown, only quantities.

Guards: `tests/carrier-compare-2026-12-26.test.js`, section 29c of `tests/firestore-rules.test.js`.

## Update 2026-12-29: the first scope stays, a short list, and scanned papers

**The first scope stays (no switch: it only stops lost data).** Each newly read paper used to replace the last one.

- `carrierScopes/{leadId}` is the **first scope**, with the day it was read (`readAt`). Each later paper is its own document at
  `carrierScopes/{leadId}/revisions/{r0..r7}`: the newest eight. When they are full the oldest later paper gives way, never the
  first. One paper is at most 400 lines, far under Firestore's 1 MB a document.
- A record from before is one paper in the same shape, and it is the first scope as it stands. Its last saved day is kept
  as its day.
- The screen opens on the latest, can show any of them, and lists what was added, removed or changed in quantity or
  price from the first to the latest. Lines pair by their own words and unit; a reworded line shows as one removed and one added.
- The first scope changes only on purpose: "Replace the first scope" (tapped twice), typing in a price that was not read,
  adding a line, or removing one (tapped twice). Each counts `firstRev` up by one. **The rules refuse any other write that alters its
  lines, totals or day**, so an old screen or a second device cannot write over it. How a line is sorted is kept beside
  the lines (`sorts`), so sorting never touches them. The rules guard against accidents, not the owner, who may still
  delete the record.
- Rules cannot walk a list, so they check the number of lines and the names of the totals, not each line.

**Flag `carrierScopeCheck` (off).** `feature_flags/{uid}` for one login. It adds:

1. **Worth a look.** Roofing work on our estimate or our measurements with no line on the paper that names it: "Not found
   on the insurer’s paper", and how much of it there is. It says nothing about what an insurer owes. The one code section
   it can name is Ohio's on ice barriers at the eaves (RCO R905.1.2), read in the state's rule for
   `tests/ohio-code-cites-2026-12-26.test.js`, and only for a customer address in Ohio with eaves measured. Drip edge is not
   an Ohio code item, and Kentucky asks for no ice barrier at the eaves, so nothing is named for either.
2. **Read the picture with AI**, for a scanned PDF. The pages (12 at most) are drawn on the device and go one at a time
   to `carrierPageRead` (`functions/carrier-page-read.js`): the owner only, App Check, the AI kill switch, the paid-plan gate
   and daily breaker, 20 pages a minute, $10 a company a month. NBD Pro stores no picture and no text; the only write is
   the spend counter. The lines go through the same arithmetic as text, stay blank where they do not add up, and wait
   on screen under "Read by AI, check each line" until the owner presses Save.

`claudeProxy` was not used: it takes 200 KB and answers 1,024 tokens, too small for a page. The receipt and price-list
readers keep the file they read, which this must not.

Not built: Xactimate ESX files.

Guard: `tests/carrier-first-scope-2026-12-29.test.js`.
