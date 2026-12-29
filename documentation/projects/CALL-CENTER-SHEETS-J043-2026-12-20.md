# Call Center promise and label sheets, built deeper (J-043, 2026-12-20)

Joe approved nine recommendations on 2026-12-20 ("Go with all of it"). Draft PR #3574.
Builds on [PROMISE-CAPTURE-2026-10-12](PROMISE-CAPTURE-2026-10-12.md) and
[CONTACT-ROUTING-TREE-2026-10-12](CONTACT-ROUTING-TREE-2026-10-12.md).

## What changed

1. **Name.** NBD's call, caller-facts, text-day and visit prompts said "Jo"; the AI copied it into every
   summary. They now say Joe. The stored `"jo"` promises key is unchanged (data reads it).
   `scripts/fix-joe-name-in-call-notes.js` rewrites old summaries (dry run; `--apply` needs Joe's OK).
2. **Promise chips** (`promise-logic.js` KIND_KEYS): Call back, Come out today, Send estimate, Send invoice,
   Send photos/docs, Order materials, Waiting on them, Other (typed), plus Nothing owed. Text by 5pm and
   Check on permit are legacy kinds (no chip; old tasks still read, move and close). The Call Brief keeps
   its six evaluated kinds (`call-brief-logic.js` PROMISE_KINDS) until its own change.
3. **Due time.** Every non-waiting promise carries `dueBy` 'HH:MM', end of day (17:00, company setting)
   unless picked: In 1 hour, End of day, Tonight (20:00), Tomorrow AM (09:00), In 3 days, Next week, or a
   date + time. A move may change only the time. `isLate` = past its day or past its time today.
   Overdue promises go to a new top section, "Overdue promises", and turn red.
4. **Draft text** (`promiseDraft`): fixed words, first name only, no price or claim talk, opened in the
   phone's own composer through NBDPhoneShare; never sent from the CRM. Wording is on Lincoln's check.
5. **Waiting on them** works on a call with no customer: rides on the call (`call.promise`), the call
   hides until the nudge date (`snoozeUntilYmd`, 3 days) and comes back then.
6. **Recorded:** Nothing owed sets `nothingOwedAtMs`; Kept it on a call's promise closes it
   (`promise.outcome = 'kept'`) and Undo reopens it.
7. **Label sheet:** "Who is it?" first: the customer the number is on (Open), File on a phone match, or
   Find a customer by name / Create lead (files the calls on the new lead once saved). A customer /
   prospect label may carry `leadId`. Renter box sets `lead.isRenter` (a "renter" tag on Today).
   New kinds: Realtor, Property manager, Inspector (surface), Vendor rep (quiet). Adjuster / carrier asks
   "Which claim?" and files that call only (`attach` with `only: true`: no phone added, no refile).
8. **Call card:** the summary is cut on a whole word and clamped to two lines; a tap opens the full
   summary, transcript and recording. The opened card now shows promise dates (`due`, was read as
   `dueYmd`) and marks the caller's own promises "They said:".
9. **Per company:** `companies/{tenant}/call_settings/main` (promise chips, end of day, labels shown
   first, each label's usual choice). Settings > Company Profile > Call Center (`call-settings.js`).
   Every member reads; the owner or a company_admin writes.

## Not done here

- Running the stored-summary script (Joe's OK per run).
- Lincoln's wording check on the draft texts and the new chip and label words.
- `dashboard-boot-budget` was already over on main before this PR (customer page local bytes).
