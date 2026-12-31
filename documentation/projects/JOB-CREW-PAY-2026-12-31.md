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

## Away from the customer page (second draft)

- **Home** asks who's going when work starts today or tomorrow and nobody is picked, and who went when work ended in the last 14 days or a
  plan was saved for it. "Later" asks again tomorrow. An older finished job is never brought up. It is on the classic Home, under Today;
  the full-screen layouts don't show it yet.
- **When a job is moved to finished** and nobody has said who went, one line at the bottom asks. The move has already gone through.
- **Pay still owed counts as labor** on Job Profit and its one-job view, the profit by lead source, Reports, Money, Analytics, the Expenses
  list by job, the customer page's cost panel, jobs list and close-out list, the Monday email, commissions and the agent's `job_profit` and `margin_review`.
  "Just me, no crew" means labor isn't missing. People planned and nobody said who went means it still is.
- It is worked out as extra rows for the math (`crewRows` in `job-crew-pay-logic.js`), never saved. Money spent, net cash, supplier totals, 1099
  totals, the year-end package and the job cost checker don't see them: that pay hasn't left the bank.
- If the saved answers can't be read, a screen shows no margin instead of one with that labor left out. A login that isn't the owner's reads none of it
  and sees its screens as before.
- A guessed labor cost already on a job stands in for part of what is owed. Money a crew member gave back lowers the labor and isn't owed to them again.
  A payment under a name that matches nobody on the job is still counted beside what is owed: the crew panel warns about it.
- Merging two customers copies who went, and what they earned, onto the jobs of the one kept (`customer-merge.js`).
- `job-crew-pay-book.js` does the browser half, loaded by `production.js` only with the flag on. `functions/crew-pay-owed.js` does the server
  half with byte-for-byte copies of the two rule files; with nothing saved it costs one small read.

## Notes and photos on every payment (third draft)

- One screen, "Note and photos" (`pay-photos.js`), holds a note and up to six photos or PDFs on a payment that is already saved: a homeowner's payment
  (invoice history, customer page), and any cost (Expenses list, crew panel, customer page). An older note is kept when it is changed.
- **Record payment** gets a note and several photos; it had neither. The invoice's own form takes several photos instead of one. A new cash payout takes photos too.
  A photo that won't upload never holds back a homeowner's payment: it is saved without the photo and says so.
- **Payments on this job** (`job-payments.js`) sits under "Crew and pay" on the customer page, for the owner's login only: what the homeowner paid, what suppliers
  and others were paid, and a "+ Payment" button for each. A supplier payment asks first when the same total is already on the books within five days.
- Nothing new is stored. Money in stays on the invoice's `payments[]` (`note`, `proofStoragePath`, `proofPaths`, and `noteLog` for older notes). Money out stays an
  `/expenses` row (`note`, `receiptStoragePath`, `proofPaths`, `editLog`). No rule changed.
- Files go to the folders payment proofs already use. Only the login that added one can open it, and with the switch on, a receipt opens inside the app
  instead of through a permanent link. The portal sends out a payment's date, amount, method and invoice number only (`paymentsFor`).
- An online card payment keeps its Stripe receipt and takes no note or photo here.
- **One payment over several jobs**: "+ Payment to crew or a sub" can cover up to four more jobs that person is on. It is saved as one `/expenses` row per job for
  that job's part, tied by `splitId`, with the whole amount in `splitCents`, all in one step. The repeat check looks at the whole amount too. A note or photo added
  later goes on every part, and crossing it out takes it off every job.
  Expenses, Sub payments and the job cost checker won't delete, void or re-price one part alone, and the bank import and receipt checks know the whole amount.

## What it does not do yet, in order

1. Totals per person, and a catch-up list for finished 2026 jobs.
2. Bank match, the phone's Share button, and an optional photo reader that starts off.
3. Joe's OK first: carry what is in `subJobs` and `crewDays` into this record, then retire those two forms.

Tests: `tests/job-crew-pay-2026-12-31.test.js`, `tests/job-crew-pay-ui-2026-12-31.test.js`, `tests/job-crew-pay-home-2026-12-31.test.js`, `tests/pay-photos-2026-12-31.test.js`, and the crew pay block in
`tests/firestore-rules.sub-jobs.test.js`. Not seen in a real browser or on a phone yet.
