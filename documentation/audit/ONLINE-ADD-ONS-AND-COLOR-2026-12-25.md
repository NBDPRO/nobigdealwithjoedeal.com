# Add-ons and a shingle color on the deal page (J-060 plan idea 9, 2026-12-25)

Joe, Dec 25: "Yes build all three". This is the third: a customer ticks add-ons and picks a color
on the deal page, and the color goes on the order.

## How it works

1. **The rep** opens a deal on the Close Board and taps **Add-ons & color**
   (`docs/pro/js/deal-choices.js`). Up to four add-ons: the company's own upgrades that have a
   saved price, or one typed with a price. Colors per package, starting from the maker's list for
   that package's shingle (`docs/pro/js/shingle-colors.js`), none ticked. Saved on
   `deal_rooms/{id}.choices`.
2. **Making the link** (`mintDealLink` in `functions/deal-acceptance.js`) cleans the offers, works
   out the total and the deposit for every combination from the estimate, and freezes that on the
   link (`choicesV1`). A later change to the offers needs a new link. The rep is told when the
   add-ons could not go on.
3. **The page** (`docs/pro/deal-room.js`) shows them under the packages, with nothing ticked. It
   looks totals up and never adds.
4. **Accepting** sends ids, the color and the total shown. The server works the total out again
   from the estimate as it stands and refuses any difference (`choices_changed`), so nobody signs
   for a number the CRM does not agree with.
5. **After**: each add-on becomes an upgrade row on the estimate, and the subtotal, tax, total,
   deposit, job value, signed price and invoice all come to the total signed for. The color goes to
   `leads/{id}.jobColorChoice`, which the crew sheet and the material order read. The picks are on
   the deal, in the acceptance evidence, in the filed page and in the rep's alert.

The rules live in `functions/deal-choices.js` (pure). `tests/deal-choices-2026-12-25.test.js` runs
the real handlers and the real page script.

## Decisions

- **Add-ons on cash, line-by-line estimates only.** Not on an insurance job, not on a per-square
  price (its paper prints no lines), not on a package held at the job minimum (the minimum would
  swallow the add-on and the price shown would be wrong). Colors work on every deal.
- **Same math as the builder's upgrades.** The tax is rounded once on all upgrade rows, so opening
  the estimate later gives the same total. The test compares the two.
- **Another package than the estimate's**: the add-ons wait with it and go on with "Use it", which
  checks the price signed for first.
- **A color the rep already typed is never replaced.** The alert says both.
- **The server owns the answer.** `acceptedAddOns` and `acceptedColor` are in
  `dealAcceptanceKeys()` in `firestore.rules`.
- **Links already out, and deals with no offers, are unchanged.**

## Color lists

Read Dec 25 2026 from gaf.com (Timberline brochure and HDZ page) and tamko.com (shingle colors and
HailGuard pages). Both say availability changes by region and neither names ours, so the rep ticks
what the supplier really has. Economy names no shingle line: its three colors are typed.

## Not done

- The builder's own "Send to homeowner" sheet has no Add-ons & color button. Set them on the Close
  Board, then copy or text the link from there.
- The rep's Preview does not show them, because the totals are worked out when the link is made.
- Not looked at in a real browser.
- Wording about price and add-ons on the customer page is with Lincoln.

## Update 2026-12-26: Lincoln's check

- While any add-on is ticked, the sentence above the signature ends "with the selected roof package and the add-ons you
  ticked." With none ticked, or on a page with no add-ons, it is unchanged.
- A job with no deposit says "Due at signing: $0.00" in the total line, not "Due at signing: No deposit".
