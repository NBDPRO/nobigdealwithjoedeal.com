# Session 2026-12-10: the Dec 9-10 draft stack to green

Jo's brief (from his phone, 2026-12-10): get the Dec 9-10 draft pull-request stack green and mergeable in a safe order,
without raising any test or start-up ceiling, without merging anything, and without a live production write. This
session did that for seven of the PRs, then rehearsed the whole merge train on the final heads. **Nothing was merged or
approved by the agent, no production data was written, and no script was run with `--apply` or `--yes`.**

The next session's start point is the lane note
[NEXT_SESSION-2026-12-10-stack-to-green](NEXT_SESSION-2026-12-10-stack-to-green.md). The first session of the day
opened the PRs (#3422 to #3435, #3437); this session made them pass and reviewed them. Their own descriptions and session
notes (on their branches until they merge) hold the detail; this note holds what is only true of the stack as a whole.

## The stack at hand-off

| PR | What it is | Head | `script-loader.js?v=` | This session |
|---|---|---|---|---|
| #3429 | Workout Coach weekly window uses the app's day (the one suite red on `main`) | `a3d4b5a18` | n/a | already on `main`'s tip, ceiling raise taken out, CI green |
| #3433 | CI clock pin for the midnight flake, plus an audit note | `8ae0e5c17` | n/a | carries #3429, CI green |
| #3435 | `analytics-kpi.js` out of the start-up path (lowers a ceiling) | `b313f0464` | 282 | carries #3429, CI green, loader-number merge note |
| #3432 | The one Analytics PR: tap a tile or bar for the records behind it (holds #3426, #3430) | `e57422651` | 283 | adopts #3435's bundle, three review rounds |
| #3423 | Job templates, phone polish | `481b76b68` | 284 | not touched |
| #3436 | Portal preview share bar, duplicate-estimate fix, reseal cost dry run | `309cccae2` | 285 | tag renumbered, dry run, phone check |
| #3424 | Weekly dashboard (steps 1 and 2) | `6d015dbfe` | none | weekly code off the start-up path, five review rounds, rules emulator |
| #3427 | "Catch up my numbers": new questions, Not a win, Undo | `e6f8f7c1e` | 286 | 520-check test suite, five review rounds, rules acceptance, one test made to read #3424's rule (below) |
| #3422 | Estimate scope standard | `f954ee3fc` | 296 | not touched |

#3437 (a CI guard) and #3438 are other sessions' and were not touched.

## Merge order, and what each PR needs once the ones before it have landed

The queue squashes. A squash leaves no shared history, so a later PR that carries an earlier PR's commits (all of them
carry #3429's fix, and #3432 carries #3435) shows conflicts when it takes `main`. Rehearsed on the final heads in this
order on a scratch branch (nothing pushed): #3429, #3433, #3435, #3432, #3423, #3436, #3424, #3427, #3422. On that
combined tree the gates, the start-up budget, the whole node bucket (1332 of 1332 suites, after the #3427 test fix below)
and all 50 emulator commands of CI's `firestore-rules` job pass (#3424 and #3422 both edit `firestore.rules`, in different
collections). The browser (Playwright) jobs were not rehearsed; the merge queue runs them.

| PR | After the earlier ones land |
|---|---|
| #3429, #3433, #3435 | Nothing. Each merges clean. |
| #3432 | **Seven files, keep #3432's side in every hunk** (`tests/ci-manifest.json`: keep both). The two pages (`script-loader.js?v=283`, and `dashboard-actions.js?v=26` in `dashboard.html`); `script-loader.js` (`analytics-kpi.js?v=23`); `dashboard-actions.js` (the three-line "Loading analytics…" block); `tests/analytics-lazy-load-2026-12-10.test.js` (#3432 deliberately replaces #3435's "nothing renders before the file is in" check); #3435's session note (#3432 adds an update paragraph); `tests/ci-manifest.json`. |
| #3423 | The two pages: `script-loader.js?v=284`. |
| #3436 | The two pages: `script-loader.js?v=285`. |
| #3424 | Nothing. |
| #3427 | The two pages (`script-loader.js?v=286`); `documentation/INDEX.md` (keep both lines). **Merge it after #3424** (the solo owner's source answer is refused on a busy lead until #3424's rule is in). Its `catchup-expand` suite passes in either order: it reads the `confirmedSource` rule as a list (`main` today) or as #3424's one pattern. |
| #3422 | The two pages (`script-loader.js?v=296`, and `dashboard-bootstrap.module.js?v=53`). **One real conflict:** the estimate bundle list in `script-loader.js` (it sits beside #3436's edit). Keep `estimate-crm-ops.js?v=4` from #3436 **and** #3422's `estimate-scope-standard.js?v=7`, `form-numbers.js?v=2`, `estimate-finalization.js?v=22`. Taking #3422's side whole would lower `estimate-crm-ops.js` to 3. |

The rule behind the numbers (also in #3435's description): a PR that changes `script-loader.js` sets
`script-loader.js?v=` in both `dashboard.html` and `customer.html` to a number no other open PR uses and above `main`'s
at the moment it merges. Two PRs with one number and different loader bytes merge with no conflict and ship the second
loader under a tag browsers have cached; CI does not catch it. If the order changes, each PR that now comes later takes
`main`'s number plus one.

Collisions outside the train: `workout-coach.js?v=65` (set by #3429; #3405 also sets 65 on different bytes and #3412 and
#3413 set 66, so after #3429 lands they take 66 and 67 or higher); `dashboard-api.js?v=` (#3432 sets 14, #3438 sets 12,
`main` is 11: if #3432 lands first, #3438 takes 15 or higher).

**Evening runs** (the first session's finding, not re-measured here). `Authed E2E (@shard2)` can fail between 23:30 and
24:00 UTC and a `Pro demo zero-network walk` that crosses 00:00 UTC can fail (the clock note in #3433 explains why). Do not queue merges between 23:30 and 00:10 UTC
(6:30 to 7:10 pm Eastern). A runner install fault ("Install Playwright chromium", `E: Unable to locate package
fonts-unifont`) fails an Authed E2E job before any test runs: re-run the failed jobs once the whole run has finished.

## Start-up budget (pinned esbuild 0.28.2, `tests/dashboard-boot-budget-2026-10-03.test.js`)

`main` measures 2,685,438 B of dashboard script against a 2,685,952 B ceiling. #3435 frees 39,212 B and **lowers** the
ceiling to 2,657,280 B (script tags 200 to 199). No PR in the stack raises any ceiling; #3429 had raised two
readable-source fallback ceilings in its first commit and `a3d4b5a` takes that out (one commit to revert if Jo wants it
back; those gates only run on a machine without the pinned esbuild). The combined tree of all nine PRs, resolved as in
the table above:

| Shipped bytes | Combined tree | Ceiling | Room |
|---|---|---|---|
| Dashboard, all local scripts | 2,649,844 | 2,657,280 | 7,436 |
| Dashboard, blocking scripts | 88,545 | 90,112 | 1,567 |
| Dashboard, template-deferred | 73,218 | 74,752 | 1,534 |
| Customer page, all local scripts | 1,416,949 | 1,418,240 | 1,291 |
| Customer page, blocking scripts | 15,779 | 16,384 | 605 |

The weekly dashboard's data code (#3424) is in the lazy `leadsourcefixer` bundle and Analytics (#3432) is the lazy
`analytics` bundle, which is how both fit with no raise.

## What each PR does now (details in its description)

- **#3429, #3433.** The Workout Coach suite was red on `main` every day since 2026-12-07 (the cardio window started at the
  phone's clock, the end at the app's day). #3433 pins the clock in `ds-flow-batch-3` so it survives midnight, and
  adds `documentation/audit/CI-CLOCK-FLAKES-2026-12-10.md` (what is still exposed).
- **#3435.** `analytics-kpi.js` loads when Analytics or the Dashboard view first opens, not at start-up.
- **#3432.** Every number tile and bar on Analytics & Leaderboard opens the list behind it; Unpaid Invoices rows open the
  customer and "Open Money" lists every unpaid invoice; stage and source lists open the filtered CRM; the Avg Margin card
  opens Analytics. Three review rounds fixed, each test first: Money's Remind showing on invoices not yet due, phone
  screens opening part way down, the cents math, supplier and customer naming, cost lists reaching a rep, and the
  Leaderboard sheet opening over the CRM after Back. Seven reviewer mutants were re-run by hand and each fails a test.
- **#3436.** Portal preview offers "Share with homeowner" for a private estimate; the two-story adder says "per SQ"; a
  double tap on Duplicate writes one copy. The reseal line showing $0 is a missing tenant cost-book entry, key
  `jt-jtgrreseal-1` (not `jt-jt_gr_reseal-1`). The import script was run as a dry run only, and it **cannot add one key**
  (it checks a complete book): the one-key fix is typing the Material and Labor cost on the Gutter Reseal template in Job
  Templates, which writes only that key. Not tried on a phone.
- **#3424.** The Weekly tab (Monday to Sunday in the company's time zone), nine more lead sources, the Monday digest's
  counts, and a rewritten `confirmedSourceShape` rule that fits Firestore's 1000-expression limit on booked leads. All 45
  emulator suites pass; the rule mutations and an 86-write comparison with `main` are in its description.
- **#3427.** `tests/catchup-card-actions-2026-12-10.test.js`: 520 checks that tap the real card buttons, the Not a win
  stage write and its Undo, and the source Undo. They found and fixed real bugs (Not a win's Undo ran a second stage
  move; change orders rebuilt the job value; Undo of a job deleted for good failed forever, which is already so on
  `main` for the Lost tab). Tapped through the real SDK against the emulator as eight kinds of person.

## Waiting on Jo (each has a conservative default; wording in the PR it belongs to)

- **#3432:** the Home Avg Margin card and the Analytics Gross Margin tile count different things (card: cost fields on a
  customer's cost panel less an overhead percentage; tile: the Expenses ledger); the card is rarely on screen; Analytics
  reads invoices the signed-in person created while Money reads the company's; Remind shows on overdue rows only; a cost
  row with no `costType`; which customer-name order should win where a record holds both a combined name and first and
  last names.
- **#3424:** import-week jobs count as new leads; new leads can be confirmed only once paid; a saved $0 clears the
  month; whether every paid source always shows a row; `functions/agent-mcp-logic.js` still lists only the first nine
  confirmed sources; the referrer name is saved but no screen shows it.
- **#3427:** "Sold by" is asked over a legacy `soldByName` (three checks are marked `[owner to confirm]`); the Not a win
  Undo stays in the list on a dropped signal so the next tap retries (revert `f0ed4745c` for pop-on-every-error); older
  Undo entries with no snapshot never move a job.
- **#3436:** type the reseal cost (above); re-attach or archive the two extra unlinked $800 estimates on NBD-0388.

#3432, #3424, #3427 and #3436 each carry a two-minute phone check in their description. None of them has been tried on
a phone.

## What went wrong, and what to do differently

- **A usage limit killed the first review workflows mid-run.** They were relaunched with an explicit model. Check a
  long workflow's journal (`journal.jsonl` in its folder) before trusting an empty result.
- **Two fixers in one worktree.** A review workflow with more than one round starts its own fix round after its recheck,
  and a second fixer launched into the same worktree at that moment collided with it (#3432). A workflow's agents take no
  messages, so the only fix was stopping the second one. Do not launch another writer on a worktree while a workflow
  that owns it is alive.
- **A reviewer's "fix" can move the problem.** #3432's invoice name now follows Money, which splits two Analytics lists
  that read first and last name first. It is listed for Jo instead of changed a fourth time.
- **A test read a line another PR rewrites (#3427 and #3424).** `tests/catchup-expand-2026-12-09.test.js` parsed the
  `confirmedSource` rule as a list (`src in [...]`); #3424 turned that list into one `src.matches('^(...)$')` pattern to
  stay under Firestore's 1000-expression limit, so on a tree holding both PRs the suite crashed (`null.map`). Each PR was
  green on its own head, because CI on a PR cannot see the PRs beside it; the merge queue would have failed whichever one
  went second. Only the full node bucket on the rehearsed combined tree found it (1331 of 1332). The suite now reads
  either form (#3427, `e6f8f7c1e`; a key removed from either form, or neither form, fails it). Before calling a merge order
  safe, run the **whole** node bucket on the combined tree, not only the gates and the start-up budget.
- **Guards cannot be seen from one side.** Mutation reruns (break the shipped file, expect a red test, restore it) found
  gaps in #3424's spend Save and #3427's Undo that no review had; keep the runner and re-run it before every push.
- **No `sleep` in a foreground command, and a `( ... ) &` inside a background call reports "completed" at once:** poll the
  log for its `exit=` line.
