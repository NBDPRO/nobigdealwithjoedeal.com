# Do storm claims raise home insurance rates? What we may say (2026-12-27, J-080)

The sales trainer taught reps that insurers can't raise rates for a weather
claim in Ohio, "by law". It scored that as the right answer and gave zero for
"check with your agent". A web read of official sources did not back it up.
This is a wording check, not legal advice.

## What was found

| Question | Source | What it says |
|---|---|---|
| Ohio law that bars a home rate increase after a storm claim | ORC chapters [3935](https://codes.ohio.gov/ohio-revised-code/chapter-3935) and [3937](https://codes.ohio.gov/ohio-revised-code/chapter-3937) | None found. Loss experience and catastrophe hazards are listed rate factors. |
| Where the "no-fault" idea may come from | [ORC 3937.22](https://codes.ohio.gov/ohio-revised-code/section-3937.22) | Bars an increase after an accident the driver didn't cause, for private passenger **auto** policies only. That this is the origin is our guess. |
| Ohio Department of Insurance | [Homeowners guide](https://insurance.ohio.gov/consumers/homeowner/homeowners-insurance-guide) (official page dated September 13, 2019) | Lists claim history as a cost factor and says two to three claims within five years may lead to cancellation or nonrenewal. Lincoln read the official page on 2026-12-27; it did not open for us, and we read a 2012 copy on another site that says the same. |
| Kentucky law | [KRS 304.20-340(7)](https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=29505) | An insurer can't decline or end a policy only because of natural-cause losses that couldn't have been prevented. It says nothing about rates. |

## Not confirmed

- That no such rule exists anywhere in Ohio or Kentucky (regulations, bulletins
  and each insurer's filed rating plan were not all read).
- How any one insurer treats a single storm claim. That is in its rate filing.

## The rule for our wording

- Never say what an insurer will do with rates, coverage or a payout.
- Send the homeowner to their own agent or insurer, before they file.
- Offer what we can prove: photos of the damage and the cost to fix it.

Guard: `tests/insurance-promises-training-2026-12-27.test.js` (sales trainer and
the roofing game).

## Same subject, not changed in this PR

Three website pages soften the rates answer instead of leaving it to the
insurer: `docs/services/storm-damage-fairfield-oh.html` ("typically does not
raise rates"), `storm-damage-mt-orab-oh.html` ("less likely to trigger rate
increases") and `storm-damage-lexington-ky.html` ("generally treated
differently"). Replace the rates answer on `hail-damage-insurance-claim.html` as well, because
it keeps the "generally treated differently" line too.
