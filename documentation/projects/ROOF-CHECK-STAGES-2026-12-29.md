# NBD's job stage "Inspected" reads "Roof Check Done" (J-111)

**Date:** 2026-12-29. Joe asked for the name, then held the contract and warranty wording for the
Ohio attorney and let the job stage name go in without it. This change is the stage name only.

| Where | Was | Now |
|---|---|---|
| NBD's job stage: board, stage picker, reports page, call brief, automatic timeline notes | Inspected | Roof Check Done |

## How it stays safe

- The stored stage is still `inspected`. Old jobs, reports and automatic steps read it as before, and
  the task ids did not change. `Inspected` and `Roof Check Done` both map to it on import.
- Other companies keep "Inspected". A company's own label for the stage still wins, NBD's included.

## Not in this change

- Contracts, estimates and warranties: their own draft, held for the attorney.
- The rep report, the "Schedule Inspection" step, the customer's page ("Inspection", "Pick your inspection time"), the
  website and messages: with the website and message rename.

## Guard

`tests/roof-check-stages-2026-12-29.test.js`.
