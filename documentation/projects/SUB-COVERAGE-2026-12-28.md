# Sub coverage warning (flag `subCoverage`), 2026-12-28

Joe, 2026-12-28 (J-087): warn when a subcontractor's insurance falls short of what a program asks. It warns and
never blocks a job. Ships dark. Builds on [Sub paperwork](SUB-PAPERWORK-2026-10-19.md).

## What it does

| Piece | Where |
| --- | --- |
| Rules and screen | `docs/pro/js/sub-coverage.js` (one file) |
| What the company asks for: a liability limit, up to four names on the policy, waiver of subrogation, workers' comp from every sub, who to tell before a sub starts | `companies/{id}/settings/subCoverage` |
| Each sub's answers: `glLimitCents`, `coverageNamed`, `coverageWaiver`, `coverageToldOn` | `companies/{id}/subs/{subId}`, edited on Expenses > Sub paperwork > the sub |
| The warning on a job | Production, beside the certificate warning, wherever a sub is picked |
| Tests | `tests/sub-coverage-2026-12-28.test.js`, `tests/sub-coverage-ui-2026-12-28.test.js`, `tests/firestore-rules.sub-paperwork.test.js` |

- Nothing typed = nothing asked = no warning. No program's name, number or wording is in this repo: each company
  types what its own agreement asks for.
- Judged on the job's first day, so a workers' comp certificate that ends before the job is caught early.
- The liability certificate's own end date is not repeated: Production already warns about it.
- Only the owner and a `company_admin` change either side; everybody in the company who sees a sub sees the warning.
- Nothing is sent. "Told" is a day the owner types after telling the program.

## Turning it on

Both flags, on one login's `feature_flags/{uid}` first: `subPaperwork` (the screen the answers are typed on) and
`subCoverage`. Then Expenses > Sub paperwork > What you ask subs to carry > Set it up.

## Left out

- The subcontractor agreement's wording is untouched. Whether it should require these terms is an attorney question.
- Commercial auto and completed-operations terms: add them if a program asks and the certificate shows them.
- The daily paperwork watch (`functions/sub-paperwork-watch.js`) still watches dates only.

**2026-12-31 (Joe):** falling short of what the company asks still only warns, but insurance that has ENDED now stops
the pick. `insuranceEnded` in `docs/pro/js/production-logic.js` is the one rule: a liability or workers' comp
certificate on file that ended before today (workers' comp is skipped for an exempt sub). That sub can't be newly picked
on the customer page, the customer form, Plan Jobs, the Crew Calendar or the Sub job board, and can't be sent the job
sheet. No certificate on file, or one that ends before the job's day but not yet, still only warns. The sub already on a
job stays on it, with the warning. Suite: `tests/ended-insurance-2026-12-31.test.js`.

Same day, from the compliance check: the stop also covers work days (`insuranceStop` in `production-logic.js`). A sub
whose insurance has ended, or ends before the job's last day, can't be picked for those days, and the job can't be set or
moved to them: customer form, customer page, job schedule box, stage sheet, Plan Jobs, Crew Calendar, Sub job board and
the rain day push (which moves the other jobs). Clearing the day, taking the sub off and finished jobs always go through.

And from its next look: Quick Proposal's "Save the date" and the Crew Calendar's Undo ask the same question before they
save. If the sub list can't be read, a new day isn't saved ("The date was not saved. Try again.") and the next try reads
the list again; a save that leaves the days alone goes through.
