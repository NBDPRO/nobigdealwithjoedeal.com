# NBD-0308 scheduling fixes (2026-12-15)

Joe scheduled a siding job on CRM record NBD-0308 during the Dec 14 live
test and logged eight problems. All eight are fixed on the branch
`claude/nbd-0308-scheduling`, one commit per item, covered by
[the NBD-0308 suite](../../tests/nbd-0308-scheduling-2026-12-15.test.js).
Board job J-021. Customer names and contact details stay out of this note.

## What changed, item by item

1. **Add Event form.** The event modal now takes an end time (or a length),
   a time zone, an assignee and a "remind them" toggle. `lead-events.js`
   builds the event from those fields; `push-functions.js` sends the
   reminder to the assignee only when the toggle is on.
2. **A Scheduled stage.** The Simple, Insurance, Cash and Finance boards
   folded a scheduled job into Installing. `crew_scheduled` now has its own
   column between Contract Signed and Installing (`crm-stages.js`), and the
   legacy display stages Sold, Scheduled and Sold/Scheduled resolve to
   `contract_signed` / `crew_scheduled` in the CRM, the job spine
   (`functions/job-spine-logic.js`) and the homeowner tracker
   (`functions/homeowner-progress.js`). The column keeps its label
   "Crew Scheduled"; renaming it to "Scheduled" is Joe's call.
3. **The stage-move sheet.** It can no longer be dismissed by a stray tap,
   a cancelled move says so in a toast instead of reverting silently, and
   the stage button repaints with the new stage after a move
   (`stage-gate-sheet.js`, `customer-bootstrap.module.js`).
4. **One schedule.** The three scheduling fields became one start and end
   (`scheduledDate`, `scheduledStart`, `scheduledDurationMin`,
   `scheduledEndDate`), edited in one place.
5. **Notes and "Loading…".** The customer page waits for its sections
   together, and Notes refreshes after a stage move instead of showing
   "No notes yet" until a reload.
   Update 2026-12-15: the claim and profit panels now wait for the page's
   scripts (`_pageScriptsReady`). Their scripts load after the page module,
   and the old one-by-one loads had been giving them time; without the wait
   the claim panel sometimes stayed empty (the claim-panel E2E caught it).
   Second update 2026-12-16: two more section loads had the same dependency,
   the Documents list (`customer-documents.js`) and the portal sections
   (`customer-tasks-ui.js`'s call registry). They wait too. Proven in the
   authed emulator rig by holding those scripts back three seconds: before,
   "window.loadDocuments is not a function" and the Timeline stuck on
   "Loading…"; after, both fill in. The suite now reads `customer.html` for
   the scripts listed after the page module and requires every section load
   that calls into one of them to wait.
6. **Portal link send.** Fixed on main first by CRM-028 (#3471): a
   platform text or email of the portal link asks the rep, with the words,
   before it goes (`portal-link-helpers.js`, through `nbdConfirm`).
   Update 2026-12-15: this branch first built its own review sheet; when
   main was merged in, that second step was dropped so the rep is asked
   once, and the NBD-0308 suite now checks main's step holds.
7. **City on the Job card.** A job's address was a snapshot taken when the
   job was made, so a corrected customer address never reached the Jobs
   panel. The jobs mirror now carries the lead's address and map position
   onto the active job when the job still had the old address, no address,
   or was made from the lead (`functions/jobs-logic.js`
   `propertyFollowPatch`, `functions/jobs-mirror.js`). A job address that a
   rep typed by hand is left alone.
8. **Stale tasks after a move.** Moving a lead forward closes the open
   stage-entry tasks of the stage it left, so the overdue triage tasks and
   the "days in stage" count no longer carry over (`stage-checklist.js`).

## Tests run

- New suite: 70 checks, 0 failed (5 source-text pins, the ratchet limit).
- Stage, kanban, portal-progress, jobs, portal-share, send-confirm,
  sms-outbox and asset-version suites match the main baseline; the three
  tests that pinned "scheduled folds into Installing" were updated in the
  #2 commit.
- Suites that fail on main too in this sandbox (missing `functions/`
  dependencies, the dashboard start-up budget) were not touched.

## Waiting on Joe

- OK to push `claude/nbd-0308-scheduling` and open its draft PR. Until
  then the commits are local only.
- Rename the "Crew Scheduled" column to "Scheduled"?
