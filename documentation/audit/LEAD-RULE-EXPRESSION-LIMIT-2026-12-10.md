# The customer-record update rule ran out of room (2026-12-10)

Firestore refuses a write once the security rules have evaluated 1,000
"expressions" for it, whatever the rules would have decided. The rule that
guards an update of a customer record (`match /leads/{leadId}`, `allow update`
in `firestore.rules`) had grown until **valid saves hit that limit and were
denied**. This note is what broke, who it hit, how it was measured, what was
changed, how we know nothing else changed, the numbers, and how to add the
next check without using the room up again.

Everything here was measured in the Firestore emulator. Production was not
read or written. Rules at `origin/main` `535a6aeb2` are "before"; branch
`claude/lead-rule-headroom-1781000014` is "after".

> **Update 2026-12-15: re-based on today's main.** This note was written and
> measured on `535a6aeb2` (2026-12-10 and 12-11). The rewrite was ported onto
> `origin/main` `bb6d977e443` (62 commits later) and everything was measured
> again: see "2026-12-15 port onto main" at the end, which is current where it
> disagrees with the sections above (those stay as the record of the first
> version). On main as it stands **78 valid writes are denied by the limit**
> (54 before). With this change the heaviest valid write costs **726 of 1,000,
> room 274** against the suite's floor of 250 (the old prediction for #3424
> landing was 744 and 256; it landed cheaper). 139,956 writes replayed against
> both rule sets: zero unexplained differences. #3422, #3424 and #3427 have
> merged, so "The three open PRs" is history.

## Short version

- **Before:** an ordinary edit of a fully worked customer record cost 847 to
  953 of the 1,000. The Lead Source Fixer answer, the project-page consent
  tick and a manager's customer-id mint cost more than 1,000 and were denied
  ("maximum of 1000 expressions to evaluate has been reached"). That is 23
  valid writes in the mapping pass's test matrix and **48** in this branch's
  fuller fixture (30 on the fully worked record and 18 on the same record
  with its time fields cleared), all on fully worked records. (An earlier
  version of this note said 30; it left out the second record. The repaired
  fixture finds 54, see "Repair round".)
- **After:** the same edit costs 550 to 588. The heaviest valid write by any
  account on the costliest record costs **706**, which leaves **294
  expressions of room**. Every one of the denied valid writes is allowed.
- **Which writes are allowed and which are denied did not change.** Proven by
  replaying 64,614 writes against both versions of the rules (see
  "How we know nothing else changed"). The only differences are writes the old
  rules denied *because of the limit*: 184 valid writes that are now
  allowed, and 162 writes that must be denied and still are, now by
  the rule itself instead of by the limit. Unexplained differences: zero.
- A new test suite, `tests/firestore-rules.lead-update-budget.test.js`, holds
  the room: it fails if any writer on the costliest record would not survive
  250 more expressions being added to the rule.
- **The headroom floor was not met.** The brief asked for room for 200 more
  one-line checks and the review set the floor at 300. Neither was reached,
  and at the price of a check neither can be (see "The numbers" and "Repair
  round"): there is room for 98 of the cheapest possible check (294
  expressions at 3 each), or 42 of the kind the reviewer used. Open PR #3424
  will use 38 of the 294 (see "The three open PRs"). The 294 is the
  emulator's count; it is not a production guarantee (see "What is not
  verified").

## What broke

The update rule was one long condition: who may edit, then two dozen
"and this must also hold" checks. Each check was written to stand on its own,
so each one worked out again things the others had already worked out:

- "which fields does this save change" was computed sixteen or seventeen
  times on every save;
- "is the caller signed in" was checked four to six times, and the caller's
  role was read again in each branch;
- five checks look at the whole record as it will be after the save (the
  schedule window, the five paperwork dates, the stage, the portal note, the
  open warranty claim) and ran in full on every save, even one that only
  edited the notes.

None of that is wrong. It is just expensive, and Firestore counts every
step. The bigger the record (a job with an install window, an adjuster
meeting, a portal note and filed paperwork), the more steps the same checks
take, so the records that hit the limit were the ones the company had worked
the most.

When the limit is hit the save is refused with a permission error. Nothing
in the app tells the user it was the limit; it looks like "you are not
allowed to do that".

## Who it affected

Every tenant, not one company: the rule is the same for all of them. On a
fully worked record, before the change:

| Write | Who | Before |
| --- | --- | --- |
| Lead Source Fixer: answer (with or without a note), clear | solo owner; company admin | denied by the limit |
| Catch-up source answer (open PR #3427's shape) | same | denied by the limit |
| Project-page consent tick, set or removed | same | denied by the limit |
| Customer-id mint with the company's reserved prefix | manager | denied by the limit |
| Raising the scope on a record with an attic check | manager | denied by the limit |
| Source answer on a record with no `userId` (the PIN case) | company admin | denied by the limit |
| Plain edits (notes, follow-up, stage, schedule, estimate stamp-back, ...) | everyone who may edit | allowed, some with fewer than 50 expressions to spare |

That is 23 cells of the mapping pass's test matrix (a "cell" is one write
shape, by one kind of account, on one size of record). With this branch's
fuller fixture it is **48** cells: 30 on the fully worked record and 18 more
on the same record with its five time fields cleared to `''` (the costliest
valid record for the new rule). Over nine write shapes, all on those fully
worked records: the same writes, plus the consent tick being removed, a manager
raising the scope of an attic record, and the company admin's source answers
on their own record. Those last two were allowed on the mapping pass's
fully worked record and denied on this fixture's: they sat right at the
edge. Smaller records were not affected for real writer shapes; among the
randomly altered writes of the replay below, one on a record with an install
booked also hit the limit. (An earlier version of this note said 30 and
counted only the first of the two records; that was corrected in the repair
round. The repaired fixture adds accounts and write shapes and finds 6 more
on the first record: three source answers by a company admin whose company
claim is null, on their own record, and three more attic-scope writes by a
manager, 54 in all.)

Two things it did **not** explain:

- **Estimates "not linking to customers".** Saving or assigning an estimate
  writes a few fields back onto the customer record. All seven of those
  shapes were allowed before the change for every account that may edit the
  record, on every record size (they cost up to 953 of 1,000 for a manager on
  a rep's fully worked record: close, but allowed). So that report has
  another cause, which this work did not find. (Finding of the mapping pass
  that came before this one; the cells are in the matrix and stayed allowed.)
- **A hole.** 38 matrix cells that must be denied were being denied *only* by
  the limit (the caller was an outsider whose role check ended in an error
  rather than a clean "no", so the rule kept going until it ran out). They
  were never allowed. They are now denied by the rule itself.

## How it was measured

- **The emulator** (`cloud-firestore-emulator` 1.22.0, the version the
  repo's `tests/` tooling installs). It enforces the same 1,000 limit and
  names it in the error. The budget suite was also run on 1.19.8, the version
  CI's `firebase-tools@13` installs: all 9,594 checks pass there as well, so the
  250-expression margin holds on both versions.
- **A fixture of every client writer**, `tests/lib/lead-update-world.js`:
  119 write shapes (107 taken from the code that sends them, file and line
  are in the fixture; 12 added in the repair round to pin valid shapes that
  the rule's own checks decide, such as a same-rank attic scope change), 28
  kinds of account (solo owner with and without claims, company admin,
  manager, sales rep, viewer, platform admin, another company's admin, a
  stranger, an anonymous sign-in, signed out, and, from the repair round,
  accounts whose company claim is null, another company's or their own uid,
  a manager or admin with a null company claim, and a role-less member of a
  company), and records from six fields up to "a fully worked insurance job a
  year in". Plus 155 writes that must be denied (forged money fields, a re-pointed customer id,
  a rep editing a team-mate's record, a backdated consent, and so on), each
  with a control that shows the same account's ordinary edit of the same
  record is allowed.
- **Exact cost.** To cost a write, a filler that burns an exact, chosen
  number of expressions is added behind the rule, and a binary search finds
  the largest filler the write survives. Cost = 1,000 minus that. An empty
  rule calibrates it. (Tool in the scratch folder; method from the mapping
  pass, which checked that the separately measured parts add up to the
  whole.) The harness itself needs 72 expressions, so on the old rules it
  cannot cost a write above 928; those cells are marked.

What the count is made of (measured, emulator): a literal or a name is 1;
each `.field` is 1; a method call is 1 plus its arguments; a comparison is 1;
`&&` / `||` is 1, plus 1 more when the right-hand side has to be evaluated;
a list is 1 plus 1 per element; calling a rules function is 1 plus 1 per
argument; a `let` is 1 plus its expression, and is evaluated once however
often the name is used. `isAuth()` costs 18 each time it is called.

## What changed

All in `firestore.rules`. The update rule is now

```
allow update: if isAuth() && leadUpdateOk();
```

and `leadUpdateOk()` sits right above it, inside the same `match` block, with
the same comments next to the same protections.

1. **Work things out once.** The record before, the record after, the set of
   changed fields and the caller's role are each bound once (`let`) and
   reused.
2. **One frozen list.** The fields no client may change (owner and company,
   the server's referral money fields, texting-consent evidence, intake
   provenance, the Stripe customer, the care plan, the attic floor, and the
   rest: 28 fields) are tested as one list instead of ten separate ones.
   Freezing one more field now costs 1 expression.
3. **A cheap question in front of four checks.** The consent tick, the
   soft-delete markers, the archive fields and the attic scope each already
   began with "did my field change? if not, fine". That question now sits in
   the update rule, using the changed-field set that is already there, and
   the helper only runs when the answer is yes. The field list for each lives
   in exactly one place.
4. **Usual case first.** In the shape checks (stage, paperwork dates, open
   claim id, schedule times and dates, duration, portal note) the test for
   "a value of the right type" now comes before the test for "empty". Same
   alternatives, same answer for every possible value; a real value just no
   longer pays for the null test on the way.
5. **The source and consent role check** signs the caller in once and reads
   the role once, instead of once per branch.

What was deliberately left alone:

- `confirmedSourceWriteOk()` and `confirmedSourceShapeOk()` are byte for byte
  as they were (open PR #3424 edits them).
- `writeOnce('customerId')`, the referral paid/owed toggle check and the
  customer-id tenant check are untouched.
- The five whole-record checks still run on every save. Running them only
  when their own fields change would save about 300 more, but it would let a
  record whose *stored* value is already invalid be edited, which the rules
  refuse today. That is a behaviour change and needs the owner's decision
  (see "Levers left").
- No protection was removed, loosened or made conditional on anything it was
  not already conditional on. No existing test was edited.

Shared helpers that other rules also call, and why those callers behave the
same: `stageWriteOk`, `paperworkFieldsOk` and `scheduleWindowOk` are also
used by job documents (`leads/{id}/jobs/{jobId}` create and update) and
`scheduleWindowOk` by lead create. In each, only the order of alternatives
inside an "or" changed, and every alternative is a test that cannot fail to
evaluate, so the result is the same for every value. The differential run
below replays 12,808 job and lead-create writes through those callers,
over every value type: same result on all of them.

## How we know nothing else changed

Three independent checks, all in the emulator, old rules against new. (The
counts in this section are the first version's. The repair round re-ran all
three on the repaired fixture with the same result, zero unexplained
differences; its counts are under "Repair round".)

1. **The matrix** (the mapping pass's tool): 9,116 cells, every writer shape
   by every account on every record size plus the must-deny list. All 3,456
   cells that should be allowed are allowed; all 5,660 that should be denied
   are denied by the rule, none by the limit. Against the old rules: 23 valid
   writes the limit was denying are now allowed, 38 must-deny writes only the
   limit was stopping are now stopped by the rule, and **nothing else
   differs (0 cells)**.
2. **The differential runner** (scratch): each write is sent to the old rules
   and to the new rules, against the same stored record, by the same account,
   and the outcomes are compared.
   Two runs with different random seeds: 49,915 writes, then 14,699 more
   (random groups only).

   | Group | What it is | Writes | Both allow | Both deny by the rule | Old rules at the limit |
   | --- | --- | --- | --- | --- | --- |
   | fixture | every writer shape by every account on every record size, and every must-deny row | 8,300 | 3,450 | 4,769 | 81 |
   | single | one field at a time, set to each value of a grid covering every type | 10,104 | 2,784 | 7,312 | 8 |
   | stored | a plain notes edit of a record that already stores each of those values | 7,404 | 3,344 | 4,059 | 1 |
   | random-near | a real writer's shape, with random changes to the write and to the stored record | 8,391 | 6,099 | 2,172 | 120 |
   | random-wild | random accounts (some with altered claims) writing random fields | 5,608 | 718 | 4,881 | 9 |
   | grid | job create, job update and lead create, each shared-check field over every value type | 6,608 | 2,466 | 4,142 | 0 |
   | jobs | random job creates and updates | 2,000 | 520 | 1,480 | 0 |
   | creates | random lead creates | 1,500 | 708 | 792 | 0 |
   | **first run** | | **49,915** | 20,089 | 29,607 | 219 |
   | second run: random-near | | 7,250 | 5,299 | 1,838 | 113 |
   | second run: random-wild | | 4,749 | 603 | 4,132 | 14 |
   | second run: jobs | | 1,500 | 429 | 1,071 | 0 |
   | second run: creates | | 1,200 | 576 | 624 | 0 |
   | **second run** | | **14,699** | 6,907 | 7,665 | 127 |

   3,278 of the writes came from accounts with altered claims (an odd role,
   an odd company id, an anonymous sign-in). Of the 346 writes the old rules
   stopped at the limit, the new rules allow 184 and deny 162; the referee
   described below agrees with every one of those 346. The new rules never
   hit the limit.
   Result: **64,268 same outcome, 346 limit-only differences (all
   explained), 0 unexplained.**
3. **Every existing rules suite** in the repo, with the project ids CI uses:
   all 55 suites that CI runs with the Firestore emulator alone or with
   Firestore and Auth (every `tests/firestore-rules*.test.js`, plus
   `lead-lifecycle`, `auth-access`, `rate-limit`, `invite-claim-path`, the
   two Thursday suites, `agent-inbox-dedupe`, `quinn-gate`, `office-planner`
   and `communication-log-contract`) pass on the new rules. Eight of them
   hard-code emulator port 8080; they were run unedited with a preload that
   points them at the private port used here.

**The cases where the old rules hit the limit** need a referee, because "the
old rules said no" proves nothing when the reason was the limit. The referee
is the old rule itself, cut into pieces: its condition is "platform admin, or
(may edit, and 24 checks)", and each piece (the admin branch, the may-edit
test, the checks a few at a time) is loaded as its own small rule on a
scratch collection, where it fits under the limit. The write is allowed by
the old rule's *logic* exactly when the admin piece says yes, or the may-edit
piece and all the check pieces say yes. For every limit case the new rules
agree with that referee. The referee was also run on a random tenth of the
ordinary cases to check the referee itself: on 5,237 cases where the old
rules were not at the limit, the referee disagreed with the old rules 0 times.

Three things about the tooling, so the next run does not trip on them:

- **One emulator slows to a crawl after about 25,000 of these cases**, even
  with its data cleared between batches. Each run is therefore cut into
  slices, and each slice gets a fresh emulator.
- **A create is sometimes sent twice by the client under load.** The copy
  finds the document the first one made, is judged as an update, and can be
  refused although the create went through. The runner counts a refused
  create as allowed when the document exists afterwards, and repeats any
  first-try disagreement between the two rule sets five times on fresh
  documents; a difference that repeats stays a difference.
  Seen twice in the second run, never in the first; no first-try
  disagreement needed the repeat.
- **A few random cases cannot be sent at all** (the random change removed a
  field the write reads back, and the client refuses to build the write).
  They are dropped before sending and counted: 1 in each run.

Why the rewrite is safe by construction, in one paragraph: the new condition
is the old one with (a) repeated sub-expressions given a name, (b) several
"none of these changed" tests merged into one list, (c) "did my field
change, or else check" moved from inside four helpers to their one call
site, and (d) alternatives inside an "or" reordered. None of those can turn a
"no" into a "yes" or the reverse. The one subtle point is errors: in rules, a
check that cannot be evaluated is neither yes nor no, and a save is allowed
only when the whole condition is a clear yes. In two places the old rule's
role test *errored* for an account with no role claim where the new one
answers a clean "no". Both sit where only a "yes" could matter, so the
decision is the same; it is also why those accounts used to run into the
limit and now do not. The differential run covers accounts with no role
claim, odd role values and odd company ids for exactly this reason.

## The numbers

Cost of a write in expressions (limit 1,000), exact, on the committed
fixture: 4,350 cells after (every writer shape, every account that may send
it, five record sizes), none over, none denied. "Fully worked" is the
fixture's `full` record; "times cleared" is the same record with its five
time and date fields set to `''`, which is the costliest valid record for the
new rule.

| Record | Plain notes edit, owner | Plain notes edit, manager on a rep's record | Heaviest valid write (any writer, any account) | Room left |
| --- | --- | --- | --- | --- |
| six fields, before | 702 | 776 | 895 (source answer on a record with no `userId`, company admin) | 105 |
| six fields, after | 497 | 515 | 633 (Lead Source Fixer answer with note, solo owner) | 367 |
| typical lead, before | 765 | 839 | over 928 (*), 12 of 763 cells | under 72, or none |
| typical lead, after | 515 | 533 | 651 (same write) | 349 |
| install booked, before | 805 | 879 | over 928 (*), 23 of 763 cells | under 72, or none |
| install booked, after | 521 | 539 | 657 (same write) | 343 |
| fully worked, before | 892 | 953 (**) | over 928 (*), 148 of 763 cells | under 72, or none |
| fully worked, after | 550 | 568 | 686 (same write) | 314 |
| fully worked, times cleared, before | 847 | 921 | over 928 (*), 47 of 763 cells | under 72, or none |
| fully worked, times cleared, after | 570 | 588 | **706** (same write) | **294** |

(*) More than the cost tool can measure on the old rules. The mapping pass
measured the source answer at 1,044 to 1,066 by another method. Being over
928 does not mean denied: on the fully worked record 30 of the 148 were over
1,000 and denied (the cells in "Who it affected"), on the typical and
install-booked records none were, and for the "times cleared" record it was
not counted separately.
(**) The mapping pass's figure; the cost tool reads "over 928" here.

By account, after, on the costliest record:

| Account | Cells | Cheapest | Dearest | Room | Dearest write |
| --- | --- | --- | --- | --- | --- |
| solo owner (with or without claims, with or without a user doc) | 97 | 545 | 706 | 294 | Lead Source Fixer answer with note |
| company admin, own record | 101 | 545 | 679 | 321 | same |
| company admin, a rep's record | 101 | 563 | 697 | 303 | same |
| manager, a rep's record | 89 | 563 | 633 | 367 | customer-id mint, reserved prefix |
| manager, own record | 90 | 545 | 615 | 385 | same |
| sales rep, own record | 91 | 545 | 638 | 362 | soft delete |
| platform admin | 107 | 83 | 83 | 917 | any |

(The platform admin's edit went from 43 to 83: the rule now works out its
five shared names before it looks at who is asking. It has 917 to spare.)

Room on the worst case, in other units: 294 expressions is 98 conjuncts of
the cheapest possible kind (`&& true`, measured at 3 each) or 42 of the kind
the first reviewer used (`&& (request.auth.uid != 'zz')`, measured at 7
each). Checked directly on the matrix's fully worked record: every valid
write still passes with 42 of the reviewer's conjuncts added, and 4 cells
fail with 46.

**The brief asked for room for 200 trivial conjuncts, and the review set the
floor at 300. Neither is reachable** here: 200 of the cheapest possible
conjunct cost 600 expressions, so the heaviest valid write would have to cost
under 400, and 300 cost 900, so it would have to cost under 100 (a platform
admin's edit costs 83, but the cheapest edit by anyone else is 497). The
heaviest valid write costs 706, and a plain edit of a six-field record
already costs 497. The floor is therefore stated in expressions. The budget suite holds **250** (83 `&& true`,
or 35 of the reviewer's conjuncts); the worst case today has 294, so 44 are
spare above the floor. Whether the floor should be 250 or 200 is the owner's
call: 250 was chosen because it is what the rule can hold today with a
little to spare.

## The three open PRs

> **2026-12-15: all three have merged** (#3422, #3424 and #3427; #3461 then dropped Yelp), so this section is history. What #3424 actually did to the rule, and the numbers measured on main with it in, are under "2026-12-15 port onto main".

Each PR's rules change was merged onto the new rules in a scratch copy
(three-way merge, base = main, PR branches as they stood locally on
2026-12-10). All three merge with no conflict in `firestore.rules`.
`tests/ci-manifest.json` is changed by all three and by this branch, and
`.github/workflows/ci.yml` by #3422 and this branch; both also merge clean,
as does `documentation/INDEX.md` (each adds one line, in different lists).

### #3424 (weekly dashboard: a referrer name and nine more sources in the Lead Source Fixer)

Branch `claude/weekly-dashboard-phase1` at `dcbab0325`. Its rules change is
three hunks: one more name (`confirmedSourceReferrer`) in the lead-create
denylist; `confirmedSourceShapeOk()` reads the new field, accepts nine more
sources and checks the referrer; `confirmedSourceWriteOk()` lists the new
field. All three sit in text this branch left byte for byte alone.

Measured on the merged rules (new rules plus the PR):

| Write, solo owner, costliest record | New rules | With #3424 as written | With its shape check written usual case first |
| --- | --- | --- | --- |
| plain notes edit | 570 | 571 | 571 |
| Lead Source Fixer answer with note | 706 | 727 | 725 |
| Lead Source Fixer answer, no note | 696 | 717 | 724 |
| Lead Source Fixer clear | 678 | 690 | 706 |
| PR's shape: "referral" with a 300-character note and a 100-character referrer | n/a | **744** | 732 |
| PR's shape: "door_knock" with a referrer, no note | n/a | 734 | 731 |
| PR's shape: a new source with a note, no referrer | n/a | 727 | 725 |
| PR's shape: a new source, referrer key absent | n/a | 717 | 724 |
| PR's shape: clear, all five keys | n/a | 690 | 706 |

- All five of the PR's shapes are allowed for every account that may send
  them (solo owner, company admin on own and on a rep's record), on both
  costliest records: 1,800 cells costed, none over, none denied.
- The new worst case for the whole rule becomes **744, room 256**. The budget
  suite as committed passes on the merged rules (9,594 of 9,594), and still
  passes once the PR's five shapes are in the fixture (checked in the repair
  round), by 6 expressions.

How the PR re-applies:

1. Rebase or merge. Keep the three rules hunks exactly as they are; nothing
   has to be moved into `leadUpdateOk()`.
2. Add its write shapes to `WRITES` in `tests/lib/lead-update-world.js`
   (the five rows of the table) and to `MUST_DENY` what its rule refuses (a
   referrer with a source other than `door_knock` / `referral`, a referrer
   over 100 characters or not a string, a manager or a rep writing the
   referrer), so the budget suite costs them.
3. Optional, worth 12 on the worst case (room 268 instead of 256): write the
   three "or" clauses of `confirmedSourceShapeOk()` usual case first, as the
   other shape checks now are:

   ```
   ((src is string && src in [ ...the list... ]) || src == null)
   && ((note is string && note.size() <= 300) || note == null)
   && ((ref is string && ref.size() <= 100 && src in ['door_knock', 'referral']) || ref == null)
   ```

   Same answer for every value; an answer that sets all three is cheaper, a
   clear is dearer (690 to 706) but nowhere near the worst case.
4. After #3424 there are 6 expressions (or 18 with step 3) between the worst
   case and the suite's floor. The next check added to this rule will need
   one of the levers below, or the owner lowering the floor.

### #3422 (estimate scope settings)

Branch `claude/ecstatic-planck-6a0adl` at `f954ee3fc`. Its rules change (59
lines) is entirely inside `match /companyProfile/{companyId}`: `ptInt` /
`ptNum` take the value instead of the map and key, `cpPtOk` reads the map
once, and new `scRatesOk`, `scListOk`, `scLinesOk`, `scMapOk`, `cpScopeOk`
are called on create and update. It does not touch the customer-record rule.
(Its own comment says a full company-profile save was 3 comparisons short of
the same 1,000 limit; that rule is a separate budget from this one.)

- The PR's lines are identical on main and on the new rules.
- 210 company-profile writes (5 kinds of account, 21 scope values, create and
  update) were replayed on the PR as written and on the PR merged onto the
  new rules: same outcome on all 210 (36 allowed, 174 denied).
- The customer-record budget suite on new rules + #3422 + #3424: 9,594 of
  9,594.

How the PR re-applies: rebase or merge; nothing to change.

### #3427 (catch up my numbers)

Branch `claude/catchup-expand-1781000004` at `e651a73ed`. No rules change:
its `firestore.rules` is main's. Its three client write shapes are already in
the fixture (the rows named "(open PR 3427)"):

| Shape, fully worked record | Before | After (costliest record) |
| --- | --- | --- |
| catch-up source answer | denied by the limit for all five owner-side accounts | 669 to 696, room 304 |
| catch-up change order | 878 to 924; over 928 (still allowed) for a manager on a rep's record | 570 to 588 |
| catch-up "Not a win" | same as the change order | 570 to 588 |

How the PR re-applies: rebase or merge; nothing to change. Its source answer
only works on a fully worked record once this branch is in.

## How to add a check without using the room up

The budget suite will tell you if you got it wrong: line B fails when any
writer on the costliest record cannot survive 250 more expressions. The costs
below were measured by adding each kind of check to the new rules.

1. **A field no client may change:** add its name to the frozen list in
   `leadUpdateOk()`, with its comment. Cost: 1 on every save.
2. **A field with rules about who may change it or what it may hold:** write
   the helper *without* its own "did it change" test, and call it from
   `leadUpdateOk()` as

   ```
   && (!changed.hasAny(['myField']) || myFieldOk())
   ```

   Cost on a save that does not touch the field: 8. The helper's own cost is
   paid only by the write that changes the field. Say in the helper's comment
   that the change test lives in the update rule (see `softDeleteWriteOk` for
   the wording), and make sure the helper, called without the test, can only
   be too strict.
3. **Do not** re-derive the changed fields inside a helper
   (`request.resource.data.diff(resource.data).affectedKeys()` again), and do
   not call `isAuth()`, `isOwner()`, `isCompanyAdmin()` and friends inside a
   helper the update rule calls: each of those pays for the sign-in check
   again, and the role ones end in an error, not a "no", for an account with
   no role claim. A helper written the old way cost 22 on every save, against
   8 for the same check written as in 2.
4. **A check of the whole record on every save** (like the schedule window)
   is the expensive kind: 19 for one small string field, on every save, for
   every record. Prefer 2 unless the check must hold for records that already
   store a bad value.
5. Inside a shape check, test the usual case first and "empty" last.
6. Run `tests/firestore-rules.lead-update-budget.test.js` (command in its
   header). If line B fails, the new check ate the margin: make it cheaper,
   or take one of the levers below. Lowering the floor is the owner's call.
7. Add the new write shape to `tests/lib/lead-update-world.js` (`WRITES`),
   and what must be refused to `MUST_DENY`, so the suite covers it.

For scale: one `&& true` costs 3 and one `&& (request.auth.uid != 'zz')`
costs 7, on every save.

One thing the budget does not cover: a single save that changes a source
answer, the consent tick, the customer id, the soft-delete markers, the
archive fields and the attic scope all at once would pay for all six guarded
checks together. No client code sends such a write; the budget is per real
writer shape. A new writer that combines several of them belongs in the
fixture so the suite can cost it.

## Levers left

> **2026-12-15:** the row "Write the source shape check usual case first" no longer exists in that form: #3424 landed with `confirmedSourceShapeOk()` as one `matches()` of the 17 names. Room today is 274 without it; no lever was needed (see "2026-12-15 port onto main").

Ordered by size. The first is a behaviour change and needs the owner; the
rest are exact rewrites that were not taken, with the reason.

| Lever | Saves | Why not taken |
| --- | --- | --- |
| Run the five whole-record checks only when their own fields change | about 300 on a plain edit | Lets a record whose stored value is already invalid be edited (240 matrix cells change from deny to allow). Owner's decision. |
| Drop the second sign-in check inside `confirmedSourceRoleOk()` | 20 on a source answer or consent tick | It is redundant today (the update rule already requires sign-in), but removing a written protection was out of scope. |
| Hand the schedule checks each value instead of each field name | about 18 | A source-text test pins the current call form (`tests/schedule-planner-2026-09-29.test.js`). |
| Write the source shape check usual case first | 8 on a source answer today; 12 once #3424 is in | Would conflict with open PR #3424; better done in that PR. |
| Inline `writeOnce('customerId')` | 6 | Loses a named, commented helper for little. |

## What is not verified, and what else was run

- **Production's count.** The emulator's count is assumed to match the live
  service. Nothing in production was read to confirm it, so the 294
  expressions of room, and the claim that every valid write now fits, are
  emulator figures and **must not be described as a production guarantee**.
  After this deploys, run one post-deploy smoke check of the worst-case write
  (the costliest valid write measured, 706 in the emulator): in a test tenant,
  as a solo account (no role claim, company id its own uid), answer the Lead
  Source Fixer with a note on a fully worked test customer record whose five
  time fields are set to `''`. If that save is accepted, the heaviest write
  fits in production; if it is refused with "maximum of 1000 expressions", the
  live count is higher than the emulator's and the margin has to be
  re-measured before anything else is added to the rule.
- **The emulator evaluates a write more than once**, and only the last
  evaluation decides. An early evaluation that has no documents to look at
  can end at the limit without consequence. Among the matrix's denied cells
  that happened 3,926 times on the old rules and 2,152 times on the new ones.
  Whether the live service evaluates in the same passes is not known; if it
  decided on such an early pass, the old rules would have shown it more often
  than the new ones do.
- **Suites not run here:** the Storage-rules suites (they do not read
  `firestore.rules`), the suites that need the Functions emulator, and
  `member-storage-move.integration.test.js` (it needs the Storage emulator on
  a fixed port that was not ours to use). The first two do not exercise
  the lead update rule through a client; the third writes customer records
  with the admin handle only.
- **Outside the rules suites:** the node test bucket was run once on this
  branch: 1,310 of 1,311 suites pass. The one failure,
  `coach-4-screens-2026-11-30` (the Workout Coach "counts it this week" card),
  is red on main as well and does not read the rules. `tests/smoke.test.js`
  passes (4,449 checks).

## Repair round (2026-12-11)

An independent review of the first version of this branch found 13 defects.
**None is in the rule.** `firestore.rules` is byte for byte what the first
version committed, so everything above describes the rule that ships, with the
numbers corrected where this section says so. Twelve defects were things the
suite did not pin, or a wrong figure in this note; the rest are limits of what
the emulator can prove, and are stated, not hidden.

How the gaps were found: a copy of the rules with exactly one protection
removed or weakened (a "mutant") is run against the suite. If every cell still
passes, the suite cannot tell that protection from its absence, and CI would
stay green if someone deleted it. The review built several hundred such
copies of the rewritten rule and found 23 protections the suite could not see,
plus one it saw through a single cell (24 mutants in the table below).

Every one was reproduced first, against the first version of the suite
(5,618 cells): 23 mutants passed every cell, and `top.roleDefaultManager`
failed exactly one. Each is now killed by cells added to
`tests/lib/lead-update-world.js` (data only; the suite's logic did not
change, except line A, below). The suite is now 9,594 cells (A 54, B 3,602,
C 1,801, D 2,606, E 1,531), all passing on the rule; the fixture has 119 write
shapes, 28 kinds of account and 155 must-deny writes.

| # | Defect | What was added | Mutant, and cells that now fail on it |
| --- | --- | --- | --- |
| 1 | Attic scope lowering unpinned (`atticScopeNotLowered`: the rank table, the string test, `>=`) | Must-deny: scope lowered repair to siding, siding to other, gutters to other; scope set to null, a number, a map or a list on a lead with none. Valid: scope changed within a rank (siding to gutters), raised one rank (gutters to repair), first set on a lead with none | `scope.noString` 40; `scope.rankSidingZero` 20; `scope.rankRepairLow` 10; `scope.rankOldDefault` 49; `scope.gtNotGte` 49 |
| 2, 12 | Staff clause `r.companyId != null` unpinned (12 is the same finding again) | Accounts: a manager and a company admin whose company claim is JSON null, editing a team-mate's record whose companyId is null (control: none, they may edit no other record); a manager and an admin with a null claim on their own null-company record; a manager on their own record with another tenant's id, and with no companyId key at all | `staff.noCompanyNotNull` 223 |
| 3 | `confirmedSourceRoleOk` solo test and role-present clause unpinned | Accounts: no role with a company claim that is another tenant's, or null; a manager and a sales rep whose company claim is their own uid. Must-deny: the source answer (alone and with an innocent edit) and the consent tick by each | `csr.noSoloCompany` 24; `csr.soloCompanyLoose` 24; `csr.rolePresentOwner` 24 |
| 4 | Guard keys unpinned: the four source keys, the archive keys | Must-deny: `confirmedSource`, `confirmedSourceBy`, `confirmedSourceAt` each changed or removed alone; `archived` alone; `archivedAt` changed or removed alone; `archivedBy` removed alone; un-archive that leaves `archivedBy` | `csw.guardKey.at` 20; `csw.guardKey.confirmedSource` 20; `csw.guardKey.by` 20; `arch.guardKey.archived` 20; `arch.guardKey.archivedAt` 20; `aw.unarchiveBy` 10 |
| 5 | Value-type checks unpinned: a map or a list was accepted | Must-deny: `stage` a map or a list; `confirmedSourceNote` a map or a list; `portalNote.text` a map or a list | `stg.noString` 20; `css.noteString` 8; `pn.noTextString` 20 |
| 6 | Valid-write paths unpinned (a stricter rule would still have passed) | Valid: a plain edit of a record with no `stageRole`, with no `stage`, with both null; a stage move into the role `new`. The own-record cells for a viewer and a manager come from the new accounts above | `stg.roleNullOk` 96; `stg.nullOut` 96; `stg.role.new` 48; `own.viewerAndManager` 909 (`scope.gtNotGte` is in row 1) |
| 7 | `customerIdTenantOk` prefix-shape regex unpinned | Prefix docs held by another tenant under `oak` and `ABCDEFGHIJKLM` (a lead-in that cannot be a prefix, so it must never reach the lookup); valid mints `oak-0099` and `ABCDEFGHIJKLM-0099` | `cid.helperNoPrefixRegex` 96 |
| 8 | Role default at the top of `leadUpdateOk` pinned by one cell | The role-less company member (claim `companyId`, no role) on a record it does not own, and the accounts above | `top.roleDefaultManager` 104 (was 1) |
| 11 | This note said main denied 30 valid writes by the limit; the first version's own fixture finds 48 on main (30 on the fully worked record, 18 on the same record with its times cleared) | The count is corrected in "Short version" and "Who it affected". Line A of the suite named 23 of them; it now names every cell main refuses with the limit (54 on the repaired fixture: 36 on the fully worked record, 18 on the same record with its time fields cleared), and is red on main for all 54 | The suite on main: A 0 of 54; B 238 of 3,602 pass; no cell is *allowed* that should be denied, every failure is a limit denial |

Defects 9, 10 and 13 are not code, see "What was not fixed" below.

The 17 older mutants of the review that the first version of the suite did
not kill were also run against the final suite. 14 are killed (failing cells:
`ar-un-flag` 10, `claim-le59` 48, `ct-isstring` 48, `ct-matches` 96,
`paper-le39` 48, `rank-sg` 59, `scope-ge` 49, `scope-isstr` 40, `srcr-cid` 24,
`srcs-note-isstr` 8, `staff-nocompany-nonnull` 223, `stage-isstr` 20,
`stage-null` 96, `stage-rolenull` 96). Three stay alive, and are **equivalent
mutants** (no input tells them from the rule, so no test can kill them):

- `hm-regex-start` and `ymd-regex-start` remove the `^` from the time and date
  patterns. Firestore's `matches()` tests the whole string, so a leading
  anchor is redundant. Cells now pin it (`scheduledStart: 'x09:30'` and
  `scheduledEndDate: 'x2026-12-01'` are refused, by the rule, under both).
- `pc-ismap` removes `pc is map` from the consent check. A consent value
  that is not a map makes `pc.keys()` an evaluation error, and an error is a
  refusal, the same as the `false` the guard returns; the existing cell
  "projectConsent a string" is refused under both.

Three pins were added for the older mutants that were alive: a customer id
that is not a string (the rule's own comment says it passes), an open warranty
claim id of exactly 60 characters, a paperwork stamp of exactly 40.

### Re-run after the repair

Everything that proved equivalence was run again on the repaired fixture, on
the same rule file:

| Check | Result |
| --- | --- |
| Budget suite on the rule | 9,594 of 9,594 (emulator 1.22.0) and 9,594 of 9,594 (1.19.8, CI's version) |
| Budget suite on the rule merged with #3424, and with #3422 and #3424 | 9,594 of 9,594 each |
| Budget suite on main | 6,095 of 9,594; the 3,499 failures are all limit denials (`WAS ALLOWED` appears 0 times) |
| Builder's differential (old rules against new, same write, same stored record, same account, referee for the limit cases) | Superseded by the re-run on today's main (2026-12-15), see "Equivalence on today's rules": 139,956 writes, 0 unexplained differences, referee agrees on all 864 limit cases |
| The review's equivalence runner, extended with accounts whose company claim is null, another tenant's or their own uid, and records with a null or foreign company id | 64,549 cases (the first version's 40,901 plus the new accounts and relations): 21,904 both allow, 41,859 both deny by the rule, **0 cases where the old rule allowed and the new denies by the rule, or the reverse**; 786 cases the old rules stopped at the limit (359 the new rules deny by the rule, 427 they allow); the referee (the old rule cut into pieces that each fit under the limit) agrees with the new rules on all 786, and with the old rules on 1,500 of 1,500 sampled cases where neither was at the limit |
| The 55 existing rules suites with CI's project ids | 55 pass, 0 fail (9 more steps of the same jobs need the Functions or Storage emulator and were not run) |
| PR #3424's five write shapes added to the repaired suite, on the rule merged with #3424 and with #3422 and #3424 | #3424 has merged, in a cheaper form than the PR measured here (see "2026-12-15 port onto main"). Its five shapes and seven more are in the fixture; the suite passes on the rule on main: 10,390 of 10,390 |

The builder's own runner needed one change to take the new accounts: an account
whose record has no `companyId` key at all made the runner try to write
`companyId: undefined`, which the client refuses. A copy of the runner leaves
the key out. Nothing about the rule or the fixture changed for it.

### What was not fixed, and why

- **Defect 9: the headroom floor was not met, and cannot be met by restructuring.**
  The brief asked for room for 200 more one-line checks and the review set the
  floor at 300. The worst valid write has 294 expressions of room: 98
  conjuncts of the cheapest kind (3 expressions each). The only lever large
  enough is the first one in "Levers left" (run the five whole-record checks
  only when their own fields change, about 300 expressions). It is a behaviour
  change (a record whose stored value is already invalid could be edited
  again) and needs the owner's decision. With it the room would be roughly 200
  one-line checks (an estimate from the 300, not measured), still short of
  300. The floor stays in expressions, at 250.
- **Defect 10: the margin after #3424 is thin.** With #3424 merged the worst
  write is 744, room 256, and the floor passes by 6 expressions (checked again
  on the repaired suite with its five shapes added, row above). The next
  check added to the rule will fail line B. Land the next lever together with
  #3424: write the three "or" clauses of `confirmedSourceShapeOk()` usual case
  first (worth 12, see "The three open PRs", step 3), in the same PR, and add
  #3424's shapes to the fixture there.
- **Defect 13: production's expression count is unverified.** Nothing here
  was run against production. The 294 expressions of room is the emulator's
  figure and must not be described as a production guarantee. Run the
  post-deploy smoke check under "What is not verified".

### For the PR body

> **Headroom floor not met.** The brief asked for room for 200 more one-line
> checks and the review set the floor at 300. The rule holds 98 of the
> cheapest kind on its costliest valid write (706 of 1,000 expressions; room
> 294) and 42 of the kind the first reviewer used. Neither 200 nor 300 is
> reachable by restructuring alone: 300 of the cheapest check cost 900
> expressions, and the cheapest edit by anyone but a platform admin costs 497.
> The one lever that size is a behaviour change (about 300 expressions) and
> needs the owner. The suite holds a floor of 250 expressions, so the next
> check that eats the margin fails CI. After #3424 the margin is 6
> expressions. The figures are the emulator's, not a production guarantee:
> after deploy, run the worst-case write once (Lead Source Fixer answer with a
> note, solo account, test tenant, record with its time fields cleared).

### Tooling notes for the next run

- **One emulator degrades after roughly 25,000 to 60,000 requests**, even with
  its data cleared. It slows, then answers `500 UNKNOWN`, and once showed a
  false "limit" denial (for `stg.role.new`, after 276 seconds; the same mutant
  was not killed in a fresh emulator on the first fixture). Run at most four or
  five mutants per emulator, and treat a slow "killed by the limit" as an
  artifact until it repeats in a fresh one.
- A write or fixture row with `companyId: undefined` means "no key at all"
  in `tests/lib/lead-update-world.js` (`record()` drops it); `null` is a
  stored null. Runners that build their own documents from an account have to
  do the same.

## 2026-12-15 port onto main

This branch (`claude/lead-rule-headroom-1781000022`) carries the rewrite of the
first branch (`claude/lead-rule-headroom-1781000014`, built on `535a6aeb2`)
onto `origin/main` `bb6d977e443`, 62 commits later, and everything was
measured again. Nothing above this heading was re-measured: where it
disagrees with this section, this section is current. Emulator only
(`cloud-firestore-emulator` 1.22.0, private ports, `demo-*` project ids);
production was not read or written.

### What main changed in the same area

Five of the 62 commits touch `firestore.rules`; two of them (#3424 and #3461)
change the rule this note is about, the other three sit elsewhere in the file
and merged clean.

| PR | What it did | What it means here |
| --- | --- | --- |
| #3424 (`ab85af3a9a4`) | Weekly dashboard, step 1: nine more lead sources (17 in all), `confirmedSourceReferrer` (a name of up to 100 characters, only with `referral` or `door_knock`), spend keys. `confirmedSourceShapeOk()` became **one `matches()` of the 17 names** plus the note and referrer checks; `confirmedSourceWriteOk()` lists the new key (as a `.split(',')` list); `confirmedSourceRoleOk()` was reordered with the platform-admin test last; the lead-create denylist gained the new name | The PR this note called "open" and predicted would take the worst case to 744 (room 256). It landed in a cheaper form than the one measured then (see "Today's numbers") |
| #3461 (`f0298807d56`) | Yelp dropped: a stored `yelp` is read as Other, a new answer of `yelp` is refused | The fixture's default source answer was `yelp`; it is `thumbtack_paid` now, and three "legacy yelp" shapes are pinned |
| #3440 (`00c5d27af8b`) | The company owner and managers can edit any estimate in their company (`estimateStaffEdit()`) | The estimates rule, not the lead rule; merged clean |
| #3422 (`bfc29f1999b`), #3464 (`76bcb353c13`) | Estimate scope settings (`companyProfile`); per-company Twilio sender | Elsewhere in the file; merged clean |

Client code that sends lead writes also moved: #3427 (catch-up) is on main
now, #3481 added a typed-contact write from the estimate link, and the Lead
Source Fixer sends the referrer. Their write shapes are fixture rows (below).
All three PRs under "The three open PRs" have therefore merged, and that
section is history.

### Conflicts, and how each was resolved

The first branch's patch was applied with `git apply --3way` onto main. Two
files conflicted.

1. **`firestore.rules`, `confirmedSourceRoleOk()`** (the only conflict in the
   rules). Main (#3424) had moved the platform-admin test to the end and added
   dated comments; the first branch had replaced the three branches' separate
   `isAuth()` and role reads with one of each. Resolution: the first branch's
   body, main's dated comments, and one new comment saying the sign-in is
   checked once and the role read once. The sentence on main's side that said
   "the platform-admin test is the LAST alternative" described the old shape
   and was dropped. The three writers are the same (platform admin, the
   lead's `company_admin`, a solo owner on their own lead, with the
   claim-equals-uid test); only the number of expressions changed, and an
   absent role claim now gives a clean "no" where `isAdmin()` ended in an
   error, which an `||` never turns into a "yes".
2. **`documentation/INDEX.md`**: both sides added a line at the same place in
   the Audits list. Both kept; this note's line first.

Merged without a conflict, and checked against main function by function
(byte for byte, by script): `confirmedSourceShapeOk()` and
`confirmedSourceWriteOk()` (#3424's text, unchanged by this branch, as before),
the lead-create denylist, `estimateStaffEdit()`, `referralStatusTransitionOk()`,
`customerIdTenantOk()`, `leadCreateMarkersOk()`, `writeOnce()`, `isAuth()` and
`isAdmin()`. The helpers this branch rewrites are the ones named under "What
changed": `stageWriteOk`, `paperworkFieldsOk`, `scheduleWindowOk`,
`portalNoteOk`, `openClaimIdOk`, `atticScopeNotLowered`,
`projectConsentWriteOk`, `softDeleteWriteOk`, `archiveWriteOk`,
`confirmedSourceRoleOk`, and `leadUpdateOk()` itself.

The frozen list was checked by script against main's: the union of the
`didNotChange([...])` lists in the old update rule plus the old
`referralServerFieldsFrozen()` list is exactly the 28 names in `frozenChanged`
(none missing, none added, none twice); `secondOwnerName` stays its own
role-dependent test.

### The fixture, brought up to main

`tests/lib/lead-update-world.js` keeps all 119 earlier write shapes and all
28 accounts. It grew by 12 write shapes and 22 rows that must be denied, to
**131 and 177**. Every new shape cites the client code that sends it
(`origin/main` `bb6d977e443`):

| Shape added | Sent by |
| --- | --- |
| Lead Source Fixer answer, "Referral" with a 300-character note and a 100-character referrer (the worst valid write today) | `docs/pro/js/lead-source-fixer.js:265-273` (`answerPatch`), sent at `:750-752` |
| Lead Source Fixer answer, "Door knock" with a referrer, no note | same |
| Lead Source Fixer answer, one of the nine added sources with a note, no referrer key | same |
| Answer over a stored referrer, the referrer cleared (`confirmedSourceReferrer: null`) | `:271` (the lead already holds one) |
| "Referral" with a new referrer over a stored one | same |
| Lead Source Fixer Undo over a stored referrer, all five keys nulled | `:271` and the Undo at `:774-781` |
| Catch-up source Undo | `docs/pro/js/catchup.js:367`, sent at `:373` |
| Three legacy-yelp pins (#3461): a plain edit of a stored `yelp`; a stored `yelp` answered again with a current source; a stored `yelp` cleared | The Fixer's re-answer and clear of a lead the CRM reads as Other (`lead-source-fixer.js:265-273`); no client change, the rule's behaviour is what is pinned |
| Estimate link: typed contact written onto the customer | `docs/pro/js/estimate-customer-link.js:731` (`applyContact`) |
| Secondary contact name, role, phone | `docs/pro/js/customer-live-fixes.js:194` (`patchLead`, `:61-62`) |

The 22 must-deny rows: a referrer with a source other than `door_knock` or
`referral`, on a clearing answer, over 100 characters, a number, a list or a
map; the referrer written by a manager, or by a rep on their own record;
the referrer changed, removed or added without the source; the source
changed while a stored referrer stays; `yelp` as a new answer (alone, over a
stored `yelp`, and with a referrer); and seven near-miss spellings of a source
(a trailing newline, a leading space, capitals, the empty string,
`referral|google`, `google_`, `otherwise`). Every one is denied by the rule,
not the limit, and each has its positive control.

The earlier shapes labelled "(open PR 3427)" are renamed "(PR 3427)", and
their writer column now cites `catchup.js:122` / `:146`, `:802-803` and
`:261` (`moveToLost`). The fixture's default source answer changed from `yelp`
to `thumbtack_paid` (a `yelp` answer is refused since #3461); the stored
source in the "cleared by a manager" prep changed with it.

The suite now has **10,390 cells** (A 78, B 3,830, C 1,915, D 2,814, E 1,753),
up from 9,594.

### Red on main, green on the port

The commits are ordered so that the suite and its fixture land first
(commit 1), against main's unmodified `firestore.rules`, and the rule rewrite
second. Line A names every valid cell that main's rule refuses with
"maximum of 1000 expressions": measured exactly on main with the filler
method, **78 cells** (62 on the fully worked record, 16 on the same record
with its time fields cleared; 19 write shapes), up from 54 on `535a6aeb2`.
Fifteen more valid cells on main pass with fewer than 6 expressions to spare.

| Suite on | A: the limit-denied valid writes | B: +250 headroom | C: six-field record | D: must-deny | E: wrong account | Total |
| --- | --- | --- | --- | --- | --- | --- |
| main's rules (red) | 0 of 78 | 262 of 3,830 | 1,915 of 1,915 | 2,807 of 2,814 | 1,646 of 1,753 | **6,630 of 10,390** |
| this branch's rules (green) | 78 of 78 | 3,830 of 3,830 | 1,915 of 1,915 | 2,814 of 2,814 | 1,753 of 1,753 | **10,390 of 10,390** |

On main the 3,760 failures are all the limit: no cell is *allowed* that
should be denied (`WAS ALLOWED` appears 0 times), and the 7 + 107 failures in
D and E are must-deny writes that main denies only because it ran out of
expressions (the hole described under "Who it affected", now with 114 cells).

### Today's numbers

Exact cost of every valid write on both rule sets (write shape x account that
may send it x record; the same filler method and calibration as above, offset
0; 131 shapes). Main: 9,575 cells over five records. This branch: 3,830 cells
on the two costliest records, plus the plain edit and the five dearest shapes
on the three smaller records. "Fully worked, times cleared" is again the
costliest record for the rewritten rule.

| Record | Plain notes edit, owner: main to here | Plain notes edit, manager on a rep's record: main to here | Dearest valid write: main to here |
| --- | --- | --- | --- |
| six fields | 700 to 495 | 774 to 513 | 881 to 653 |
| typical lead | 763 to 513 | 837 to 531 | 944 to 671 |
| install booked | 803 to 519 | 877 to 537 | 984 to 677 |
| fully worked | 890 to 548 | 964 to 566 | over the limit (62 cells) to 706 |
| fully worked, times cleared | 845 to 568 | 919 to 586 | over the limit (16 cells) to **726** |

The heaviest valid write by any account on the costliest record is **726**
(a solo owner answering the Lead Source Fixer with "Referral", a 300-character
note and a 100-character referrer, on the fully worked record with its times
cleared), which leaves **274 expressions of room against the floor of 250**:
24 to spare. The prediction in "The three open PRs" was 744 and 256. #3424
landed with its source shape as one `matches()` call instead of a list of
names, which is 18 cheaper. **No further lever was needed**, and the floor was
not touched.

By account, on the two costliest records:

| Account | Cells | Cheapest | Dearest | Room | Dearest write |
| --- | --- | --- | --- | --- | --- |
| solo owner (with or without claims, with or without a user doc) | 242 | 523 | 726 | 274 | Referral with note and referrer |
| company admin on a rep's record | 250 | 541 | 717 | 283 | same |
| company admin, own record | 250 | 523 | 699 | 301 | same |
| sales rep, own record; solo owner with another tenant's or a null company claim | 212 | 523 | 638 | 362 | soft delete |
| manager, a rep's record | 208 | 541 | 656 | 344 | scope changed within a rank |
| manager, own record | 210 | 523 | 638 | 362 | same |
| platform admin | 262 | 83 | 83 | 917 | any |

The post-deploy smoke check under "What is not verified" should now use the
dearer write: the Fixer's "Referral" answer with a 300-character note and a
100-character referrer (726 in the emulator), not the answer with a note
(706).

### Equivalence on today's rules

The differential runner was rebuilt (scratch, not committed; method below).
Each write is sent to main's rules and to this branch's rules, in two separate
emulator projects, with the same stored record and the same account. Where
main's rule hits the limit, the referee (main's condition cut into 26 pieces,
each loaded as a small rule on a scratch collection) says what main's logic
decides without it. Every write that was not a plain same outcome (the limit
cases and any disagreement) is repeated five times on fresh documents; a
difference that repeated would stay one.

| Group | What it is | Seeds | Writes | Both allow | Both deny by the rule | Old rules at the limit, new rules allow | Old rules at the limit, new rules deny by the rule | Not sendable |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fixture | every writer shape by every account on every record size, and the must-deny rows | 1 | 16,790 | 7,856 | 8,611 | 90 | 233 | 0 |
| fixture-odd | the same writes by 34 accounts nobody real is (anonymous sign-ins, odd or missing roles, odd company claims, records with no owner) | 1 | 8,908 | 3,420 | 5,298 | 16 | 118 | 56 |
| single | one field at a time, set to each value of a grid covering every type | 1 | 16,980 | 5,021 | 11,954 | 5 | 0 | 0 |
| stored | a plain notes edit of a record that already stores each of those values | 1 | 8,490 | 7,077 | 1,412 | 0 | 1 | 0 |
| near | a real writer shape, with random changes to the write and to the stored record | 1, 2, 3, 4 | 36,000 | 18,551 | 17,024 | 297 | 91 | 37 |
| wild | random accounts (many with altered claims) writing random fields | 1, 2, 3, 4 | 28,000 | 2,008 | 25,979 | 1 | 12 | 0 |
| grid | job create, job update and lead create, each shared-check field over every value type | 1 | 10,788 | 2,693 | 8,095 | 0 | 0 | 0 |
| jobs | random job creates and updates | 1, 2, 3, 4 | 8,000 | 474 | 7,526 | 0 | 0 | 0 |
| creates | random lead creates | 1, 2, 3, 4 | 6,000 | 982 | 5,018 | 0 | 0 | 0 |
| **Total** | | | **139,956** | 48,082 | 90,917 | 409 | 455 | 93 |

Result: **139,956 writes, 138,999 with the same outcome, 864 that main stopped at the limit (the referee agrees with the new rules on every one: 409 valid writes now allowed, 455 writes that must be denied, still denied, now by the rule), 93 that cannot be sent, 0 unexplained differences.** The new rules never hit the limit (0 cases). Every write that was not a plain same outcome (the limit cases and anything that disagreed) was repeated five times on fresh documents and gave the same answer all five times (0 flaky), and every limit case on main had a referee (0 without one). The referee reproduced main's own answer on all 1,180 clean cases it was checked against.

- **The accounts**: the 28 of the fixture plus 34 odd ones (anonymous
  sign-ins with staff or platform claims, roles that are null, a number, a
  list, a map, a different case or spelling, company claims that are null,
  empty, a number, a list or another tenant's, a `firebase` claim that is not
  a map, records with no owner), and random ones with altered claims.
- **Seeds**: the deterministic groups (fixture, fixture-odd, single, stored,
  grid) once; the random ones (near, wild, jobs, creates) with seeds 1 to 4.
- **"Old rules at the limit, new rules allow"** are the bug this branch fixes:
  valid writes main refused only for lack of expressions. **"Old rules at the
  limit, new rules deny by the rule"** are writes that must be denied and that
  main denied only because it ran out first (the same hole as in the first
  run: an outsider's role check ended in an error and the old rule ran on until
  it ran out). In every one of
  those cases the referee agrees with the new rules.
- **The referee was checked against main itself** on a sample of cases where
  main was not at the limit: it agreed every time (see the total line).
- **Not sendable**: a handful of generated cases cannot be built by the client
  (a stored record that would need an `undefined` field, for an account
  whose record has no owner). Both sides refuse them identically and they are
  counted, not hidden.

### The other rules suites

All **57** suites that CI runs under the Firestore emulator alone or with
Firestore and Auth pass on this branch's rules (exit 0, no failed check), each
with the project id CI uses: the 47 `tests/firestore-rules*.test.js` (among
them the budget suite 10,390 of 10,390, `confirmed-source` 146 of 146,
`project-consent` 27, `lead-soft-delete` 85, `lead-archive` 42,
`cross-tenant` 482, and the two main added since the first run,
`estimate-team-access-2026-12-10` 143 and `estimate-scope-2026-12-09` 41),
plus `lead-lifecycle`, `auth-access`, `rate-limit`, `invite-claim-path` (53),
the two Thursday suites (41 and 42), `agent-inbox-dedupe` (28), `quinn-gate`
(12), `office-planner` (19) and `communication-log-contract`. The 55 of the
first run plus those two make 57. Eight suites hard-code emulator port 8080
(`communication-log-contract`, `call-briefs`, `call-briefs-visit`,
`call-brief-settings`, `call-feed`, `contact-labels`, `messaging-controls`,
`thursday-handled`): they ran unedited, under a private emulator config whose
Firestore listens on 8080; all the others ran on a private port. The two
suites that need Auth ran with the Auth emulator on a private port too.

Not run: the Storage-rules suites, `member-storage-move.integration.test.js`
and the integration suites that need the Functions emulator (as before: they
do not exercise the lead update rule through a client).

Outside the emulator suites: `node tests/smoke.test.js` passes (4,450 checks,
0 failed); `node scripts/check-vault-index.js` passes; `node
scripts/run-test-manifest.js --check` reports the suites classified and only
its "floor stale" warnings, which were already there on main (it asks for
`FLOORS = { node: 1390, smoke: 76, disk: 1568 }`; not part of this change).

### Tooling notes added in this run

- **A create's deny message has a speculative pass of the lead's `update`
  statements in the middle**, which can end at the limit without consequence
  (the emulator has no document to look at there). Cutting the message into
  "the last 1/passes of the entries" misreads those as limit denials: 3,839
  of the generated lead creates looked "denied by the limit" on both rule
  sets (and main's looked unjudgeable without a referee). The runner now takes
  the final pass as the run from the last occurrence of the first statement's
  line. The budget suite reads updates only, whose messages are regular, and
  the runner counted 0 updates where the two cuts disagree.
- A refused create counts as allowed when the document exists afterwards
  (the client's duplicate send, as before); the runner also reads the
  document back after every allowed create.
- One emulator still slows after tens of thousands of requests: every
  slice (at most 6,000 cases) and every exact-cost batch (about 1,200 cells
  over eleven rounds) got a fresh emulator. A cost run of all 9,575 cells in one
  emulator did not finish in a quarter of an hour; sliced, it took about 40
  minutes on two emulators.
- `firebase emulators:exec` needs the proxy variables unset and the Firestore
  UI websocket pinned (`websocketPort`), or it picks a port in another
  session's range.

### What is not verified

- **The CI emulator version.** CI installs `firebase-tools@13`, whose Firestore
  emulator is 1.19.8; this run had only 1.22.0, so the suite (and its 250
  floor) was not run on 1.19.8 this time. The first branch ran it on both and
  they agreed.
- **Production's count** is, as above, an emulator figure. The post-deploy
  smoke check is the only way to confirm it.
- **Suites that need the Functions or Storage emulators** were not run (as
  before).

## Files

- `firestore.rules`: `leadUpdateOk()` and the helpers named above.
- `tests/firestore-rules.lead-update-budget.test.js`, `tests/lib/lead-update-world.js`:
  the budget suite and its fixture (registered in `tests/ci-manifest.json`
  and the `firestore-rules` job of `.github/workflows/ci.yml`).
- Scratch tools (not in the repo): the exact-cost tool, the matrix and the
  differential runner. Their method is described above so they can be
  rebuilt.
