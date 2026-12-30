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

- **Add-ons on cash estimates only** (line by line; per square too since 2026-12-29, below). Not on
  an insurance job, not on a package held at the job minimum (the minimum would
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

## Update 2026-12-29: per-square packages

New cash shingle roofs go out as per-square packages, which were refused, so add-ons were off for the jobs they were made
for. They work there now.

- **The price.** A package's price does not move. The add-ons and the tax on them go on top, on whichever package is taken,
  and every price in `est.prices` goes up by the same amount, as a pass-through fee does.
- **The marker.** The rows of a per-square estimate are internal cost lines. An accepted add-on's row carries
  `pickedOnline: true`, and only such a row is ever a customer line (`packageAddOns` in `customer-estimate-rows.js`, both
  copies). An upgrade row without it is not in a per-square price.
- **The paper.** The package on one line at its own price, "(sales tax included)", each add-on, then "Sales tax on upgrades
  (rate)". The invoice prints tax apart, so there the package line is before tax, as it was, and the tax line covers both.
  An estimate with no accepted add-on prints what it did.
- **The builder** puts the add-ons back after it sets the package price (`_applyPackageAddOns` in `estimate-v2-ui.js`), so
  an edit moves the package and leaves them.
- **Minimums.** The minimum squares and the small-roof minimum set the package's price alone, so neither swallows an
  add-on. A package at the job minimum is still refused. Only the chosen package's flag is saved, so a cheaper package that
  is at the company's default minimum is offered add-ons: the total still agrees everywhere, on top of that minimum.
- **Still refused**: a classic per-square estimate (`prices` with no `priceMode`), because the classic builder would drop
  the add-on on its next save, and upgrades the rep adds in the builder.
- **A bundle** (gutters and guards for one price) is a typed add-on: one name, one description, one price.

`tests/package-add-ons-2026-12-29.test.js` runs the real builder, handlers and papers.
