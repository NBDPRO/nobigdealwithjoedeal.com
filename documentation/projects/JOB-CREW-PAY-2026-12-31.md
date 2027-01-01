# Crew and pay on every job

2026-12-31, J-145. Joe: "We should have every job ask what crew members or 1099s we are sending or did send to each job", then,
after a click-through trial, "Build it". Built off. Flag `jobCrewPay`, set `true` on the owner's `feature_flags/{uid}` doc.

## What this draft does

On the customer page, under Production, for the owner's login only:

- **Before the job:** "Who's going?" Several people, each with a full or half day, a set price, per square, per foot or other, plus
  extra work, materials they bought, or a take-off. It shows the planned labor as a share of the price. A sub whose insurance has
  ended, or ends before the job does, can't be picked for new work.
- **After the job:** "Who went, and what did you pay?" It starts from the plan. Each person: went or didn't go, what they earned, how
  they were paid (or "Not yet"), a check number, a note and up to six photos. One tap fills in "went as planned, everyone's paid".
- **Just me, no crew** answers either one. **Ask me later** asks again tomorrow and blocks nothing.
- It asks before when dates are set and nobody is picked, and after from 5 PM on the last work day, or once the job reads finished.
- Until "who went" is answered the panel says labor is missing and shows nothing as left over. Pay still owed counts as labor.
- A payment can be crossed out with a reason. It is kept and no longer counts. Changes keep the old values under "What changed".

## Where it is kept

| What | Where | Who |
|---|---|---|
| Who is going, who went, what each earned, the change log | `companies/{id}/jobCrewPay/{lead}` or `{lead}__{job}` | the owner's login only |
| How a person was last paid, and the owner's own label | `companies/{id}/crewPeople/{subId}` | the owner's login only |
| Each payment | `/expenses`, category `subcontractor`, source `job_crew_pay` | as every other cost |
| Photos of checks, screenshots, invoices | `receipts/{uid}/sub-proofs/` | the login that added them |

There is no second store of money: 1099 totals, the job cost check and every profit screen read these payments the way they read any
sub payment. The answer and its payments are saved in one step, and `rev` goes up by one each time, so a second phone or a repeated try is
refused whole. The rules check the shape of the record, not each person's line: 24 lines go past Firestore's 1,000-expression limit. The page
checks every line before it saves and escapes it when it shows it.

A payment to the same person, for the same amount, within five days on any job is asked about first. It stays quiet when this job still owes them that much,
unless the other one has no job yet. "Same payment" puts that one on this job instead of adding another. What is owed is worked out again from the server's rows right before each save, and a weak signal that
can only answer from the page's own copy stops the save. A payment a teammate logged can only be changed by them (`/expenses` rules).

A customer with two jobs has one record per job. A cost with no job belongs to their first one, as on the Jobs panel.

"My crew" and "1099 sub" are the owner's own labels. Nothing reads them, and nothing here decides what someone is.
Saving moves no money, sends nothing and reads no photo. Real day rates stay in the private cost book (`catalogCosts`).

## What it does not do yet, in order

1. Ask on the Home screen and when a job is closed, and count pay still owed as labor on the other profit screens, Reports and the Monday
   email. Today those count payments only, so a job with pay still owed can read too well there.
2. Notes and several photos on every payment, both ways; one payment split over several jobs.
3. Totals per person, and a catch-up list for finished 2026 jobs.
4. Bank match, the phone's Share button, and an optional photo reader that starts off.
5. Joe's OK first: carry what is in `subJobs` and `crewDays` into this record, then retire those two forms.

Tests: `tests/job-crew-pay-2026-12-31.test.js`, `tests/job-crew-pay-ui-2026-12-31.test.js`, and the crew pay block in
`tests/firestore-rules.sub-jobs.test.js`. Not seen in a real browser or on a phone yet.
