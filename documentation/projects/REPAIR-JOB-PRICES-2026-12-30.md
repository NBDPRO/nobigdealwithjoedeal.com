# Twelve repairs at one price for the whole job (flag `repairJobPrices`), 2026-12-30

J-136. A company can sell twelve common repairs at one price it sets itself, everything included, in place of the
price the lines add up to. Ships switched off. No price is in the repo.

## What a user sees with the switch on

- **Company prices** has two more boxes on each of the twelve: "Price for the whole job", and "Each extra ... on a
  bigger job" (a square, a foot, a sheet, a boot). Blank = that repair prices by
  its lines, as before, at every size. NBD leaves fascia wrap, ridge vent and the 2-square rebuild blank on purpose
  (Joe, 2026-12-30), so those three don't change when the switch goes on.
- A repair with a price saved shows one more line at the end, named like the repair. The estimate is exactly that price.
  The trip, haul, cleanup, labor and parts print "Included" on screen and are left off the customer's paper. Another
  job's $0.00 lines on the same estimate stay on the paper: that is work the customer is told is included.
- A bigger job is the saved price plus the extras, rounded up to the shop's step. Tear-off, labor and parts nobody changed
  grow with it, so the cost behind the price is right. The customer's line says the size.
- A smaller job stops and asks (Joe, 2026-12-30: "Ask me on small jobs"). So does a bigger one with no price for the extras,
  and one past what the extras cover: two pipe boots (three have their own template), two skylights, two chimneys, a house
  and one more building for gutter cleaning.
- Anything else the price was not set for stops and asks too: another product (copper, 6-inch,
  wider fascia), a second layer of shingles, a part taken off, or a price typed on a part. The rep types the whole job's
  price on the last line. The customer's line then says the size ("Pipe Boot Replacement: 2 pipe boots").
- Another maker's shingle on a patch is the same job. An extra the rep ticks (a miter, a guard add-on) goes on top at its
  own price, and the screen says so. Unticking the last line prices the job by its lines, as today.

The twelve: 1-square patch, 20 ft of gutter, one-story gutter cleaning, 10 sheets of decking, one pipe boot, 20 gutter
hangers, 50 ft of guard reset, one skylight reflash, one chimney reflash, 80 ft of fascia wrap, 40 ft of ridge vent,
2-square section rebuild.

## How it works

- `docs/pro/js/repair-prices.js` holds the list and works out one plan per estimate before any line is made.
  `job-templates.js` asks it in `resolveSelection` (Job Templates, Quick Proposal) and `insertIntoV2` (the builder gets
  one priced line that carries the cost of the lines inside it).
- The price is private: `catalogCosts/{companyId}.jtRetail`, line 9001 of each template,
  and 9002 for each extra. Same rules, same editor, same
  one-entry-at-a-time save as every other company price. Shared catalog lines are not touched.
- The added line comes last, so every price saved on another line stays on that line. It is never stored in a template.
- Several jobs on one estimate: the job prices add up, and a job beside them pays only for a trip, haul or cleanup that
  goes past the one already inside. The order they are picked in changes nothing.
- Sales tax is unchanged: with "Charge sales tax" on, tax goes on the price and the total rounds up to the shop's step.
- Each line inside a job price is saved with the code of the repair it belongs to (`inRepair`), so the customer's paper
  drops those lines only, also after the estimate is reopened, edited and saved again.
- Insurance estimates keep their own lines and prices. Saved and sent estimates keep the price they were saved at, also
  after the switch goes off or the price changes.
- The crew day-rate check still runs on the same costs, so a job price under the company's margin floor still asks the
  owner before it saves.

## Before it is switched on

1. The company's own prices are typed in Company prices (or none: then nothing changes).
2. A rep knows that a smaller job asks for a price. Quick Proposal shows "Needs a price" for it.

## Added 2026-12-31: a new skylight, two roof checks and the two Alu-Rex guards

All three stay off until the company turns its switch on and types its own prices. New quotes only.

- **New skylight** (`jt_lf_skylight_replace_curb`, flag `repairJobPrices`): the job's price plus the company's own rate on
  what the skylight costs it (line 9003, "Added for each $1 the new skylight costs you"), rounded up to the shop's step.
  The rep types that cost in "Your cost $" on the skylight's line. The customer sees one price, never the cost or the
  rate. No cost typed, a price missing, or two skylights: it stops and asks. It never goes back to its lines, so its
  last line cannot be unticked, and an insurance estimate carries the same one line. The cost counts in the margin.
- **Two roof checks** (`jt_se_storm_inspection`, `jt_mt_roof_certification`, same flag): free for homeowners, sellers,
  buyers and agents while the switch is on, on cash and insurance work, with nothing saved and nothing to untick. The
  customer's line ends "(free)". No minimum and no crew day-rate check apply to it, and beside another job it never makes
  that job's trip free or raises its minimum. Only when the rep ticks that a third party, such as an investor, is paying
  does a cash estimate charge: the price typed there, or the one saved in Company prices. An insurance estimate never does.
- **The home-sale check** is sold as "Real Estate Roof Check & Written Photo Report" while the switch is on. It no longer
  promises a signed certification letter or a remaining life. Same template id; saved estimates keep their words.
- **A full roof beside a skylight or chimney job** no longer charges the flashing that job already does. Other skylights
  and chimneys on the roof are still charged. Only while the switch is on.
- **T-Rex and Double Pro in the Upgrades list** (flag `gutterSubPlusV2`): on new gutters they take the place of the
  one-price Alu-Rex guard, at the company's own prices under Full gutter jobs, with the warranty words that job uses. No
  price saved = not offered. Gutters already on the house keep the guard made for them, at its price. A job the hired
  gutter crew hangs keeps the guards on its own lines: not offered, not saved and not on a deal page. Alu-Rex's On/Off and installer name in Upgrade prices cover both.
  The deal page used to cut a warranty at 240 letters, which would have dropped the T-Rex's limits; it now keeps 800.

Quick Proposal has no box for the skylight's cost, so a new skylight there shows "Needs a price".

Tests: `tests/repair-prices-2026-12-30.test.js`, `tests/job-prices-more-2026-12-31.test.js` and
`tests/gutter-sub-plus-2026-12-30.test.js` (invented prices).
