# Crew login: own jobs only (plan item 4.3a)

2026-12-29. Built off. Flag `crewLogin`, set `true` on the company owner's `feature_flags/{uid}` doc. The server reads it on
every call, so with it off no invite can be made and an existing crew login gets nothing.

## What it does

- **Office** (owner or company admin): a "Crew logins" panel on the customer page. Add a person by name and email (phone is
  kept, not used), copy the invite, tick who can open this job, remove a person. Nothing is emailed or texted.
- **Crew**: signs up or signs in with the invited email, confirms it, and lands on `/pro/crew`: their jobs, then one job with the
  customer's first name and last initial, address, dates, the saved crew sheet, materials by name and count, and photos.
  They can add photos. They cannot delete or change any.
- The gallery says who took each crew photo. A crew photo is not shared with the homeowner until the office shares it.

## How access works

- The token is `{ role: 'crew', crewCompanyId }`. It carries **no `companyId`**, so no "same company" check can match it.
- `crew_logins/{sha(company:email)}` holds the person; `crew_job_access/{lead__job}` holds who is on a job. Both are closed to
  every client. A crew login is never in `companies/{cid}/members`, so seats, alerts and digests do not see it.
- Every crew call re-reads the flag, the login record, the job's access row and the lead. Removing a person or a tick, closing,
  losing or trashing the job ends access on the next call. Removing a person also strips the claim and revokes the token.
- The crew never reads a lead document. `functions/crew-login-logic.js` builds the answer from a list of allowed fields, and
  takes dollar amounts, phone numbers and emails out of the free text.
- Default deny: `functions/crew-guard.js` in the shared callable gates, `notCrew()` / `notViewer()` in `firestore.rules`, `isAuth()` in
  `storage.rules`.

## What a crew role would have read before

Worked out by running every exported callable and HTTP function with a crew token, and by evaluating every allow line of both
rules files for it, first on `main`, then here. With the obvious design (a `companyId` claim and a new role), `main` let it:

- **read in Firestore**: the company doc, the team list, subs (names, phones, rates), company documents, job templates,
  company settings, doc formats, call settings, the company profile, catalog costs, the price book, the product library, connect
  accounts, subscriptions, reps, territories, leaderboards, pins, zones, reports, measurements, counters and document
  prefixes, the hail mesh, the default flags, and sent emails addressed to the same email;
- **read in Storage**: product photos and company skin files;
- **call**: 84 functions did not refuse it (some answered, the rest went on to check the input), among them the document and
  signing readers, the adjuster board, call recordings, the paid AI and lookup calls, text and email sending, customer merge and
  payment reversal. 36 of them refused `viewer` by name and no other role.

With no `companyId` at all (the shape used here), 43 more took it for the owner of an empty company of its own.

Leads, estimates, invoices and photos were already closed: those rules name the roles they allow.
`tests/crew-login-refusals-2026-12-29.test.js` repeats the walk on every run, so a new function or rule that forgets fails.

## Not in this slice

A checklist per job, Spanish crew sheets, daily logs and time, the build scope page, a crew login page in Settings, and self
service account erasure or export for a crew login (the office removes it).

## Not checked here

The emulator suites (`tests/firestore-rules.crew-login.test.js`, `tests/storage-rules.test.js`) run in CI only. The pages have not been
looked at in a browser, and no real photo has gone through.
