# CRM master fix, group 1: P0 data integrity and money (2026-12-14)

Branch `claude/project-thread-1f9ib8`, from main 31627ca. One draft PR. Covers
CRM-001 to CRM-013 and CRM-015 of the 2026-12-14 master fix list. CRM-014 is
flag-only: its code locations are below and nothing was changed.

Back to the knowledge base: [INDEX](../../INDEX.md).

## Item status

| ID | Status | Test | What changed |
|---|---|---|---|
| CRM-001 | Fixed | stage-history-actor-2026-12-14 | The board's drag/move (`crm-pipeline.js` `_moveJobCard`) wrote a stage event with no time or user. Now it writes `timestamp`, `at`, `user`/`by`, name/email and `via:'board'`. The timeline reads `timestamp` or `at` and never invents "now". An entry with no time says "Time not recorded". An entry with no actor says "Who: not recorded" (`stage-history-view.js`). The customer load path was confirmed to write only the customer-ID mint (counter transaction + `customerId`). It writes no stage, status, job or reminder. Added the read-only `scripts/audit-stage-history-actors.js`. It was not run against prod. |
| CRM-002 | Fixed | crm-g1-invoice-panel-2026-12-14 | A partial invoice of 3500 with 3000 paid and a stale `balanceDue: 0` showed Total Owed $0.00. It now shows $500. Paid falls back to `amountPaid`. |
| CRM-003 | Verified | crm-g1-invoice-panel-2026-12-14 | Void invoices are hidden behind the toggle and not owed. Drafts are listed apart and not owed. Sent invoices are owed. |
| CRM-004 | Fixed | crm-g1-p0-2026-12-14 | The Estimates panel renders on every record. If the read fails, it shows an error with Try again instead of "No estimates yet". Log Estimate now takes a number, date, status (Draft/Sent/Approved/Rejected), valid-through and source PDF (`customer-estimate-log.js`). An estimate-looking PDF in Files that no estimate names is listed with a "Log it" button. |
| CRM-005 | Fixed | crm-g1-invoice-panel-2026-12-14 | Outside invoices (`externalInvoice` on the lead or a job) show in the list and count in the balance. The helper is lazy-loaded if missing. "Loading invoices…" times out after 20 s into an error with Try again. |
| CRM-006 | Fixed | crm-g1-p0-2026-12-14 | When Mark Paid / Record payment clears the balance, it asks to close the job. It never auto-closes. A yes goes through `progressStage('closed')`, so the same gate and Undo apply. Moving into Closed asks whether to close the open reminders or keep them (`job-close-prompts.js`). |
| CRM-007 | Fixed | crm-g1-p0-2026-12-14 | One open copy per reminder: `NBDLeadEvents.add`, promise `createTask` and quick capture skip an identical open task (same day for events). The install-day "Send final invoice" task is not created again when one is already open under the other id (`openFinalTaskFor`). |
| CRM-008 | Verified | lead-form-notes-timeline-2026-12-12 (13/0) | Fixed in #3462/#3466. |
| CRM-009 | Finished | crm-g1-p0-2026-12-14 | The board's type change already kept the stage. The "+ Add job" sheet still reset it to New, so it now keeps it. When the new track lacks the stage, a note says so. |
| CRM-010 | Verified | address-autocomplete-keeps-typed-city-2026-12-12 (19/0) | Fixed in #3462/#3466. |
| CRM-011 | Verified | jobs-stages-live-test-2026-12-12 (33/0), job-focus-2026-12-12 (18/0) | Fixed in #3462/#3466. |
| CRM-012 | Fixed | crm-g1-p0-2026-12-14, data-export (86/0) | The leads export has one row per pipeline card (`NBDJobs.cardsFor`) and a new Job column, so a customer with two jobs (McGlynn NBD-0181) appears twice, as on the board. Added the read-only `scripts/report-duplicate-customers.js`. It lists pairs by NBD number, name and reason only. No merges. |
| CRM-013 | Verified | gutter-review-bugs-2026-12-13 (32/0) | Fixed in #3462/#3466. |
| CRM-014 | Flag only | none | See below. |
| CRM-015 | Fixed | crm-g1-p0-2026-12-14 | The property-intel fallback that asked Claude for "best estimates" and labelled them "Hamilton County Auditor" is gone. With no parcel record, the card says "(no parcel record found)" and shows no owner, roof age, sale or score, and no Roof Report. It keeps the census and neighbourhood context and the county link. The tests run the whole file with a fetch spy and confirm no AI call. |

## CRM-014: supplement pricing locations (no change)

Supplement line totals are qty × (material + labor), with no markup. The
summary then applies the material markup and OH&P on top. Whether the line
and the letter should show marked-up figures is Joe's pricing call.

- `docs/pro/js/estimate-supplement.js`: 170 (addItem lineTotal), 234 (deltaLineTotal), 319-320 (recalc lineTotal), 336-346 (summary: matMarkupPct, then OH&P), 535 (letter line render), 824-829
- `docs/pro/js/supplement-ui.js`: 118, 296

## Overlap with group 6

CRM-041 (export columns) and CRM-046 (valid-through) touch the same ground:
- The Job column in `data-export.js` `LEAD_HEADERS`.
- The `validThrough` field on logged estimates.

Whichever lands second should rebase onto the other.

## Findings, not changed

Other task creators have no duplicate guard:
- `ask-joe-actions` add_reminder
- `tasks.js` `_saveTask`
- `voicemail.js`
- `tools.js`

`smart-followup.js` only reads.

## Read-only scripts (Joe runs them; nothing was run against prod)

- `node scripts/audit-stage-history-actors.js` lists stage-history entries with no time or no actor.
- `node scripts/report-duplicate-customers.js` lists possible duplicate customers. `--json` gives the same as JSON.
