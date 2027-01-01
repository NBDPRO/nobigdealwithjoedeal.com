# Billing stages and the check log (flag `progressBills`), 2026-12-29

Build plan item ADD-12a. Ships dark, one flag for both. With it off, and on every job with no stages, billing works
exactly as before.

## Billing stages (customer page, Invoices & Payments > Billing stages)

| Piece | Where |
| --- | --- |
| Rules, pure | `functions/progress-bills-logic.js` |
| The callable: `get`, `save`, `clear`, `bill` | `functions/progress-bills.js` |
| The stages | `leads/{leadId}/progress_plans/{estimateId}`, server only: no client rule names it |
| Screen | `docs/pro/js/progress-bills.js` |
| Tests | `tests/progress-bills-2026-12-29.test.js` |

- The office names each stage with a share or an amount. The last stage is always the rest, so they add up to the
  contract price to the cent.
- A stage makes one draft invoice (`kind: 'progress'`, or `'deposit'` for the one due before work begins). A second
  tap opens it. Voided or deleted, it can be made again.
- A stage never bills past the contract price (lowered by a signed change order that takes money off) less every
  live invoice on the job. An invoice made by hand stops the stages until they are saved again, which counts it.
- The last unbilled stage is not a stage invoice. It is the ordinary final invoice (`deposit-draft-logic.js`
  `decideFinalDraft`, same document id as the install-day draft): it credits every earlier bill and carries the
  signed change orders. A job with insurance supplements goes through Create Invoice instead, as today.
- Money before work begins is `deposit-rule.js`'s: the threshold, Ohio's cap and a deposit typed on the signed
  contract. A Kentucky insurance job can have none, and none of its stages is billed until `payLinkHold` lets go.
- The signed contract is shown, never changed. If the stages ask for money sooner than it says, saving waits for the
  office to confirm.
- A job already invoiced whole (the signing-day draft) has to have that invoice voided first. With stages saved
  before signing, the signing-day draft is not made.
- A paid stage does not mark the job paid in full (`paid-in-full.js`).

## Check log (Money > Check log)

`docs/pro/js/check-log.js`, `tests/check-log-2026-12-29.test.js`. A list of the payments already recorded as checks.
Typed there, onto the same payment in `invoices.payments[]`: the check number (`reference`), the name on the check
(`checkFrom`) and the day it was deposited (`depositedOn`). No rule changed: `payKept` already holds the amount, the
day, the method and who recorded it.

Never a bank number: text that looks like a routing or account number is refused, and an old one is not shown. The
file never opens, reads or sends a check picture.

## Turning it on

`progressBills: true` on one login's `feature_flags/{uid}`.
