# Session 2026-12-09 — Catch up my numbers: kind of work, paid by, change orders, not a win

Jo (phone, 2026-12-09): make Catch up more detailed — switch job type, offer more than roof packages, mark a job lost or not accepted, and more.

## Decided (multiple choice with Jo)

- **Kind of work** is a new lead field, `workCategory` (roof_replacement, roof_repair, gutters, siding, windows, other). `lead.jobType` already means how it is paid (insurance / cash / finance) and stays that way, shown on the card as "Paid by".
- The package question is for roof replacements; a job with no kind of work still asks, as before.
- **Not a win** moves a won job to Lost through `stage-write.js commitStageChange` (the board's own path: history, tasks, lost fields) using the existing lost-reason picker; Undo moves it back and clears the reason. No seventh lost reason (six are pinned in tests and on the public page).
- **Change orders**: the sold price stays on record (`originalJobValue`); each change order is a dated line in `changeOrders` (cents); `jobValue` = original + change orders, so booked revenue everywhere follows.
- New questions show only while empty and **never count toward "jobs done"** (so the 79 existing jobs are not reset).

## Second batch (same PR)

Grouped under a collapsed "More details (N)" on each card, shown only while empty, never counted toward "jobs done":

- **Sold by** (`soldByUid`, `soldByName`): you plus any teammate names the dashboard already loaded. Display only; the leaderboard and commissions are NOT changed (Jo chose display-only).
- **Lead source**: the owner-confirmed `confirmedSource` (same nine keys as the Lead Source Fixer and the rule; a test pins the parity). The rule needs By = you and At = now on every write, so Undo re-answers with the earlier value instead of a plain restore.
- **Install start / finish** (`installStartedOn`, `installFinishedOn`, ymd strings). Deliberately NOT `completedAt`: winback and anniversary messages read that and would fire on old jobs.
- **Review asked** sets `reviewRequested: true` only (no timestamp, so review-velocity numbers do not move; nothing is sent). **Review received** sets `reviewReceived` and an optional 1-5 `reviewRating`.

## Verified / not

Pure logic and deck rules are tested (`tests/catchup-expand-2026-12-09.test.js`); the older catch-up suites still pass. The card buttons and the Not-a-win flow (stage write, undo) are not driven by an automated test — check them on a phone before relying on them (this includes the source Undo).
