# Signed estimate lock, approved sheet, change log (ADD-01, 2026-12-29)

Flag `estimateRecord` (Firestore `feature_flags`), OFF. No customer page, paper or price rule changes.

## What was already right
- `estimates/{id}.signedPrice` is written only by the server, frozen in `firestore.rules`, and every bill reads it through `NBDCustomerEstimateRows.signedView`. Re-saving a signed estimate never moved a bill.
- `changeOrderPlan` decides which change orders bill: only ones on `leads.changeOrders` marked approved in writing.

## What was missing
- The builder let anyone save over a signed estimate, which then read "Changed, not signed" (an online add-on's row alone was enough).
- A Change Order **paper** and the job's change order **list** were not linked. A customer could sign one and nothing billed it.
- No log of who changed an estimate, and no one place with everything approved.

## What the flag turns on
| Piece | Where |
|---|---|
| Lock, copy, change order button, save guard | `docs/pro/js/estimate-record.js`; guard called by `_saveEstimate` and the other savers |
| Change log | `leads/{id}/activity`, type `estimate_change`; rule `estimateChangeOk`; the "signed" line is server only |
| Signed change order goes on the job | `functions/change-order-signed.js` from `submitSignature`, or `countersignDocument` when the company signs second; amount read off the stored page |
| "What was approved" | `docs/pro/js/approved-sheet.js` on the customer page, owner and admins; nothing stored, totals come from the invoice code |
| "Change orders on no invoice" | Catch up my numbers, jobs tab: once the job is done or a non-deposit invoice exists |

An amount that does not fit (the price moved, two lines alike, an approved line for the same amount) is never guessed: Catch up and the sheet ask.

`change-order-paper.js` is byte-identical in `docs/pro/js/` and `functions/`. Tests: `tests/estimate-record-2026-12-29.test.js`.

## Not covered
- A change order signed in person or on certified paper is listed with a one-tap "Add it to the job", not added by itself.
- A change order sent as an uploaded PDF envelope carries no readable amount and is not detected.
- The sheet follows the customer's primary estimate.
- Proposed, not built: a rule that refuses a browser write to the priced fields of an estimate that has `signedPrice`. Server writes bypass rules, but old cached pages would start failing on save.
