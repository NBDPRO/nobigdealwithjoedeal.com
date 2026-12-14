# Session 2026-12-10: the Dec 9-10 draft stack to green

Jo's brief (from his phone, 2026-12-10): get the Dec 9-10 draft pull-request stack green and mergeable in a safe order,
without raising any test or start-up ceiling, without merging anything, and without a live production write. This
session did that for seven of the PRs, then rehearsed the whole merge train on the final heads. **Nothing was merged or
approved by the agent, no production data was written, and no script was run with `--apply` or `--yes`.**

The next session's start point is the lane note
[NEXT_SESSION-2026-12-10-stack-to-green](NEXT_SESSION-2026-12-10-stack-to-green.md). The first session of the day
opened the PRs (#3422 to #3435, #3437, and #3440 at 22:08 UTC); this session made them pass and reviewed them. Their own
descriptions and session notes (on their branches until they merge) hold the detail; this note holds what is only true of
the stack as a whole. That first session kept pushing while this one worked (#3433, #3435, #3423 and #3434 each moved after the
first version of this note), so the rehearsal below was run again on the heads in the table. The only head in the table
that has moved since is #3423 (two commits: a font pin in its phone-fit test, then a hinting fix that trims the paper's side
padding under 360 px in its lazy `job-templates-ui.js`). Both were applied to the rehearsed tree and the gates and the whole
node bucket run again (1336 of 1336; start-up bytes unchanged).

## Update 2026-12-14 (about 14:20 UTC): `main` is `36b072fba`, and four PRs are left in this lane

Jo merged #3433 at 13:48 UTC. Since the table below was written `main` also took, among others, #3448 (11 Dec), #3441,
#3440 and #3424 (12 Dec), #3451, #3462 and #3452 (13 Dec) and #3466 (14 Dec). Still drafts from this lane: #3435, #3436,
#3427 and #3432. `main`'s loader is `script-loader.js?v=290`, above every number they held (283, 285, 286, 289), so each
took `main` in and a new number. Heads read at 14:10 UTC:

| PR | Head | `script-loader.js?v=` | Other tags that moved in the merge |
|---|---|---|---|
| #3435 | `d950edc0a` | **292** | `dashboard-bootstrap.module.js?v=54`, `dashboard-actions.js?v=28`, `dashboard-main.js?v=7`; loader entry `analytics-kpi.js?v=15` (`main`'s: #3462 changed that file) |
| #3436 | `135dcfb1b` | **293** | none |
| #3427 | `2dcb559b2` | **294** | none |
| #3432 | `a1985a62c` | **295** | `dashboard-actions.js?v=29`, `dashboard-main.js?v=9`, `crm-pipeline.js?v=62`, `crm.js?v=40`, `dashboard-api.js?v=14`, `profit-tracker.js?v=10`; loader entries `analytics-kpi.js?v=23`, `money-dashboard.js?v=18` |

**Merge order: #3435, #3436, #3427, #3432.** Rehearsed as squash merges, in that order, on a scratch tree cut from `main`
(nothing pushed). #3435: no conflict. #3436 and #3427: only the loader tag line in each page (keep the PR's own number).
#3432 (it carries #3435's commits): eight files, and #3432's side wins every hunk except `documentation/INDEX.md` and
`tests/ci-manifest.json`, which keep both, `main`'s lines first. They are the two pages (loader 295, and in
`dashboard.html` `dashboard-actions.js?v=29` and `dashboard-main.js?v=9`), the `analytics` entry in `script-loader.js`, the
"Loading analytics…" block in `dashboard-actions.js`, and the two add/add files
`documentation/projects/SESSION-2026-12-10-analytics-lazy-load.md` and `tests/analytics-lazy-load-2026-12-10.test.js`.
The tree that results is #3432's head plus the 19 files #3436 and #3427 change, and nothing else. On that tree the pre-push gates, smoke (4450 checks) and the whole node bucket (1355 of 1355 suites) pass; the
browser (Playwright) jobs were not rehearsed, CI runs them on each head and the merge queue runs them again.

- **No ceiling raised.** #3435 lowers the dashboard `localBytes` ceiling from 2625 KB (what #3452 raised it to) to 2595 KB
  (2,657,280 B) and the script-tag ceiling from 200 to 199. On that combined tree: dashboard 2,648,997 B of 2,657,280
  (8,283 B of room), dashboard blocking 89,670 of 90,112 (**442 B: the tight one**; `main` is 89,591), template-deferred
  73,218 of 74,752 (1,534 B), customer page 1,367,787 of 1,420,288 (52,501 B), customer blocking 15,779 of 16,384 (605 B).
- **The customer page has room again** (947 B on 11 Dec), so the "1,006 B over" arithmetic in the 04:35 update below no
  longer applies: #3462 (13 Dec) moved `photo-editor.js` (about 60 KB shipped) from a script tag to a load on the first
  photo tap.
- **Two silent collisions fixed in #3432's refresh.** `dashboard-main.js?v=7` (the same as #3435's, on different bytes) and
  `profit-tracker.js?v=9` (the same as `main`'s #3462, on different bytes) would have merged with no conflict; they are 9 and
  10 now. The rule used: where both sides changed an asset, a number neither side served; where only `main` did, `main`'s;
  where only the PR did, its own.
- **Other sessions' PRs, checked at 14:07 UTC.** The first session was told and moved #3434's `dashboard-actions.js` from 28
  to 31 by 14:12. Still open:
  - `script-loader.js?v=291`: #3423 and #3467 both write it, on different loader files (the second to land needs a free
    number). #3423's 291 is also below #3435's 292, so if #3435 lands first it moves too (a visible conflict).
  - `dashboard-bootstrap.module.js?v=54`: #3461 writes it as well as #3435 and #3432, on different bytes (not moved as of
    14:15; 55 to 58 and 60 up are free, #3422 holds 59). #3461 also changes `crm-leads.js` and `numbers-logic.js` and leaves
    their tags at `main`'s 10 and 5.
  - `workout-coach.js?v=65` is `main`'s (#3429) and is also written by #3405, #3425 and #3428 on different bytes; #3412 and
    #3413 both write 66.
  - Loader numbers in use: 292 to 295 here, 296 #3422, 297 to 299 #3442 to #3444, 300 #3461, 306 #3472 (opened 14:26); the
    first session has reserved 310 for a branch it has not pushed. 301 to 305, 307 to 309 and 311 up are free.
  - **Two PRs arrived at 14:23 and 14:26 UTC** (drafts, other sessions; branches `claude/project-thread-1f9ib8-g4` and `-g6`),
    checked at 14:38 UTC with a trial merge of each head on the four-PR tree and a same-tag-different-bytes scan:
    - **#3471** (CRM group 4) changes `portal-link-helpers.js` and writes its tag as 10 on `dashboard.html`, `customer.html`
      and `photo-review.html`. #3436 writes 6 and #3438 writes 5 on the same three lines, on different bytes. The file merges
      without a conflict (the changes are in different places), but the three tag lines conflict for whichever PR lands later,
      and that PR must end above the number `main` carries by then: **#3436 takes 11 if #3471 lands first**, and #3438 takes 7
      or more if #3436 lands first. On the four-PR tree plus #3471 (its 10 kept): the pre-push gates and smoke pass, start-up
      bytes are dashboard 2,649,935 B (7,345 B of room), dashboard blocking 89,670 B (442 B), customer page 1,368,725 B
      (51,563 B), and the node bucket: 1356 of 1356 suites pass (the four-PR tree's 1355 plus #3471's own), smoke 4450 of 4450.
    - **#3472** (CRM group 6) writes loader 306, `dashboard-actions.js` 34, `tools.js` 15, `email_system.js` 11 and
      `estimate-v2-ui.js` 62 among others; none of those numbers is used in this lane. It conflicts on the loader line with each
      of my four, and on the `dashboard-actions.js` line with #3435 and #3432, whichever lands second. If it lands first, my
      four take numbers above its (loader above 306, `dashboard-actions.js` above 34). #3471 does not touch the loader.
    - Numbers the first session (14:12 UTC message, information only) reserves for a branch it has not pushed:
      `script-loader.js` 310, `dashboard-bootstrap.module.js` 58, `dashboard-widgets.js` 20, `estimate-v2-ui.js` 60,
      `job-templates-ui.js` 30, `estimate-crm-ops.js` 9. #3422 holds loader 296, bootstrap 59, `nbd-doc-viewer.js` 15 and
      `estimate-v2-ui.js` 56. #3436 writes `estimate-crm-ops.js` 4, so it does not meet the reserved 9.
- **Night runs.** #3433 is on `main`, so tonight is the first night run with it. Keep the 23:30 to 00:10 UTC hold until one
  has passed.

Where this section and the older ones below disagree about these four PRs, this one wins; the older sections stay as the
record of 10 to 11 Dec. Nothing was merged or approved by the agent, no production data was written, and no script was run
with `--apply` or `--yes`.

## Update 2026-12-11 (about 04:35 UTC): the customer page's start-up room is shared, and #3452 asks to raise two ceilings

#3452 (the Dec 10 live-test fixes, a draft that another session of Jo's opened at about 04:20 UTC) raises the dashboard
`localBytes` ceiling from 2623 to 2625 KB and the customer page's `shippedLocalBytes` ceiling from 1385 to 1387 KB, both
marked "pending Jo's OK". This stack's brief was no raise, so none of its pull requests does that, and this session changed
nothing on #3452: what follows is information for Jo's decision. Every open PR that changes shipped start-up bytes was
merged alone onto `main` (`bc3189991`) and measured with the pinned esbuild, then the same ones were merged in turn onto the
rehearsed combined tree (scratch trees, nothing pushed; #3452 at `ba25d5552`). Ceilings are in brackets:

| Alone on `main` | Dashboard local | Dashboard blocking | Customer local |
|---|---|---|---|
| `main` itself | 2,685,782 (2,685,952) | 88,406 (90,112) | 1,416,636 (1,418,240) |
| the stack, #3440 and this PR | -35,132 | +139 | +657 |
| #3438 | -3,573 | 0 | **-2,610** |
| #3441 | -330 | +446 | +294 |
| #3448 | 0 | 0 | +1,049 |
| #3434 | +339 | 0 | 0 |
| #3452 | +1,529 | +379 | +3,220 |
| all of them on the combined tree | 2,648,615 (2,657,280) | 89,370 (90,112) | **1,419,246 (1,418,240)** |

#3425, #3431, #3442, #3443 and #3451 change no shipped start-up bytes. #3405, #3412 and #3413 conflict with `main` in the
Workout Coach files, and #3444 conflicts with `main` in `script-loader.js` itself and in both pages, not only in the tags.

- **Only the customer page is short**, and only if every one of them lands: 1,006 B over today's ceiling and 1,042 B under
  the 1387 KB (1,420,288 B) that #3452 asks for. #3452's dashboard raise is not needed once #3435 is in (without #3435,
  `main` has 170 B of room, and #3434 fails the budget on its own).
- **#3438 is the lever.** It is an earlier draft (opened 20:27 UTC on 10 Dec, 27 checks green) and gives back 2,610 B on the
  customer page. With it in, #3452 on top of the stack ends at 1,417,903 B, 337 B under today's ceiling, so no raise;
  without it #3452 on the stack ends at 1,420,513 B, 225 B over even 1387 KB. #3448 right after the stack, without #3438,
  is 102 B over today's ceiling too (1,417,293 + 1,049).
- **Order, as far as the budget goes:** #3435 before anything that adds to the dashboard, #3438 before the PRs that add to
  the customer page, #3448 and #3452 last. If #3441, #3448 and #3452 all land, the last of them needs either Jo's raise
  (1387 KB covers it) or about 1,006 B trimmed.
- **Cache numbers.** #3452 leaves `script-loader.js` alone. Only `crm-pipeline.js` has both sides changing bytes under
  different numbers (`main` 24, #3432 26, #3452 60): if #3452 lands second it keeps 60; if it lands first, #3432 takes 61,
  not `main`'s 60, because 60 would already be serving #3452's bytes alone. Its other numbers (nine assets at 60) match no
  open PR.
- **Conflicts** where #3452 meets the combined tree: the two pages' tag lines (mechanical) and the `localBytes` line of the
  boot-budget test (#3435 lowers it to 2595, #3452 raises it to 2625).

Its owner session was sent the first version of these numbers as information only.

## Update 2026-12-11 (03:10 UTC): `main` took 282, so #3435 is 283 and #3432 is 289

What the update below warned about happened. #3445 (02:00 UTC), #3446 (02:05) and #3447 (02:08) reached `main` while #3435
was still a draft, and #3429 landed at 01:44. `main`'s loader is `script-loader.js?v=282` now, on a loader file with #3445's
and #3446's edits, and #3435 also said 282 on a different loader file. The two pages read the same on both sides, so git
raised no conflict: the queue would have merged #3435 clean and shipped a third loader file under 282. Nothing was merged,
approved or deployed by the agent.

- **#3435 writes 283** (head `52f4c6747`: `main` through #3447 merged in without a conflict, then one commit for the number
  and its note).
- **#3432 writes 289** (it also said 283). It now carries #3435's new head (two conflicts, resolved: `dashboard.html` keeps
  #3432's `dashboard-actions.js?v=26` and #3435's `dashboard-main.js?v=7`, and `tests/ci-manifest.json` keeps both lists), so
  after #3435 is squashed it conflicts with `main` in eight files and the `dashboard-main.js?v=7` exception is gone. Head
  `f3a9fa8c6`.
- **The order and numbers now:** #3433 (none), #3435 **283**, #3423 284, #3436 285, #3424 (none), #3427 286, [#3441 287, the
  first session's, not rehearsed], #3432 **289**, #3422 296, #3440 (none), then this PR. The first session keeps 288 for a
  branch it has not pushed; #3442, #3443 and #3444 hold 297 to 299. The rule is unchanged: a PR whose own number is not above
  `main`'s takes a free number above it, never `main`'s.
- **Rehearsed again** on the heads below: squash merges in that order on a scratch tree cut from `main` at `81fdf2cf7`
  (nothing pushed). Every loader-tag conflict is the mechanical kind (keep the PR's own, higher number); #3432 and #3422
  meet the hunks listed in their rows. On that tree the gates, smoke, the start-up budget and the whole node bucket
  pass (1337 of 1337 suites; #3422's loader hunk was resolved by hand as its row says). No rules or index file changed
  on `main` since the emulator rehearsal, so its 51 commands were not run again; the browser (Playwright) jobs were not
  rehearsed, CI runs them on each head and the merge queue runs them again.
- **Two collisions with `main` in other sessions' pull requests** were found at about 02:50 UTC and had been fixed on
  their own branches by 03:01 UTC. **#3442** set `call-center-view.js?v=42` on different bytes than `main` (#3446 put 42
  there) and took 45. **#3448** (opened 02:14 UTC) set `script-loader.js?v=282` on a loader file that differed from
  `main`'s by two lines (its tag lines matched `main`'s, so git would not have flagged it) and no longer changes the
  loader. Repeat the check when either lands.

## Update 2026-12-11 (01:45 UTC): pull requests opened after the rehearsal

Jo took #3429 out of draft at 01:33 UTC. No other head in the table has moved (read at 01:34 UTC; #3441, which is not in
the table, moved to `c46bbaa61` with its cache numbers unchanged). Five pull requests were opened after the rehearsal and
are not in it: #3442, #3443 and #3444 (loader numbers 297, 298, 299) and #3445 and #3446 (both 282). Their cache numbers
were checked against every open head, and two collide with the stack (both were real; the update above says what happened):

- **`script-loader.js?v=282`** is set by #3435, #3445 and #3446, each on a different loader file. Merged in turn on a
  scratch tree, #3446 (or #3445) before #3435 gives no conflict at all and a third loader file under 282. So #3445 and #3446
  must not land before #3435, and each needs a free number above the loader's number on `main` when it lands (300 and 301
  are free today).
- **`call-center-view.js?v=42`** is set by #3442 and #3446 on different bytes (#3443 holds 43 and #3444 holds 44; 45 is free).

After the ten rehearsed PRs, each of the five meets one conflict hunk in each of the two pages (the loader tag) and #3445
also one in `documentation/INDEX.md` (keep both lines, `main`'s first). Their tests, gates and start-up bytes were not
rehearsed.

## The stack at hand-off

*Heads and numbers in this table are the 10 to 11 Dec ones. #3429, #3433, #3424 and #3440 have since merged; the 2026-12-14 update at the top has the current heads and numbers of #3435, #3436, #3427 and #3432.*

| PR | What it is | Head | `script-loader.js?v=` | This session |
|---|---|---|---|---|
| #3429 | Workout Coach weekly window uses the app's day (the one suite red on `main`) | `a3d4b5a18` | n/a | already on `main`'s tip, ceiling raise taken out, CI green |
| #3433 | CI clock pin for the midnight flake, an Inbox reply-box fix, an audit note | `7ff6cebe3` | n/a | carries #3429; green at `8ae0e5c17`, the first session then added five commits and 27 of 27 checks are green on `7ff6cebe3` |
| #3435 | `analytics-kpi.js` out of the start-up path (lowers a ceiling), plus an idle warm-up of that file | `52f4c6747` | 283 | green at `b313f0464` (it carried #3429, now on `main`), the first session then added the warm-up; on 2026-12-11 `main` took 282 under it, so this session merged `main` in and moved it to 283; merge note rewritten |
| #3432 | The one Analytics PR: tap a tile or bar for the records behind it (holds #3426, #3430) | `f3a9fa8c6` | 289 | adopts #3435's bundle, three review rounds; on 2026-12-11 it merged #3435's new head in and moved from 283 to 289 |
| #3423 | Job templates, phone polish | `6f9c7f52e` | 284 | not touched (the first session added a 320 px proposal fix, a CI step, a font pin and a hinting fix for that step's check; rehearsed at `df0c43551`, the later commits applied to that tree and re-checked; at 03:03 UTC 2026-12-11 it merged `main` through #3447 in and kept 284, so `11f72ac31` plus `main`: its 8 files, +582 -38, are the same as rehearsed) |
| #3436 | Portal preview share bar, duplicate-estimate fix, reseal cost dry run | `309cccae2` | 285 | tag renumbered, dry run, phone check |
| #3424 | Weekly dashboard (steps 1 and 2) | `6d015dbfe` | none | weekly code off the start-up path, five review rounds, rules emulator |
| #3427 | "Catch up my numbers": new questions, Not a win, Undo | `e6f8f7c1e` | 286 | 520-check test suite, five review rounds, rules acceptance, one test made to read #3424's rule (below) |
| #3422 | Estimate scope standard | `f954ee3fc` | 296 | not touched |
| #3440 | Estimates: the owner and managers can edit, assign and archive (opened 22:08 UTC) | `54195b27b` | none | not touched; rehearsed last, merges clean (edits `firestore.rules`, adds an INDEX line) |

#3437 (a CI guard), #3438, #3434 and #3441 (opened 22:53 UTC) are other sessions' or the first session's and were not
touched; #3441 was not rehearsed.

## Merge order, and what each PR needs once the ones before it have landed

*Superseded for #3435, #3436, #3427 and #3432 by the 2026-12-14 update at the top (numbers 292 to 295, and a new conflict list for #3432). What follows is the record of the 11 Dec rehearsal.*

The queue squashes. A squash leaves no shared history, so a later PR that carries an earlier PR's commits (#3432
carries #3435) shows conflicts when it takes `main`. Rehearsed on the heads in the table in this order on a scratch branch
(nothing pushed; 2026-12-11, #3429 having landed): #3433, #3435, #3423, #3436, #3424, #3427, #3432, #3422, #3440, then this
note's PR. On the 2026-12-10 combined tree (it had #3429 and put #3432 second) the gates, the start-up budget, the whole node bucket (1336 of 1336 suites, after the
#3427 test fix below) and all 51 emulator commands of CI's `firestore-rules` job pass (#3424, #3422 and #3440 each edit
`firestore.rules`, in different places; #3440's `estimate-team-access` suite and #3422's `estimate-scope` suite are among
the 51). The browser (Playwright) jobs were not rehearsed; the merge queue runs them. As a check on this table itself,
two agents replayed the squash merges by hand from the table alone (scratch worktrees, nothing pushed, ten PRs without
this one): both met only the conflicts listed below, and both ended on the same tree as the rehearsal, file for file apart
from this PR's own three files.

| PR | After the earlier ones land |
|---|---|
| #3433, #3435 | Nothing. Each merges clean (#3429 is on `main`). |
| #3423 | The two pages: `script-loader.js?v=284`. |
| #3436 | The two pages: `script-loader.js?v=285`. |
| #3424 | Nothing. |
| #3427 | The two pages (`script-loader.js?v=286`); `documentation/INDEX.md` (keep both lines, `main`'s first). **Merge it after #3424** (the solo owner's source answer is refused on a busy lead until #3424's rule is in). Its `catchup-expand` suite passes in either order: it reads the `confirmedSource` rule as a list (`main` today) or as #3424's one pattern. |
| #3432 | **Eight files; #3432's side wins every hunk except two: keep both in `documentation/INDEX.md` and `tests/ci-manifest.json`, `main`'s lines first, then the PR's.** It carries #3435's head (merged in on 2026-12-11), so it conflicts only where it changed what #3435 changed. `dashboard.html` (`script-loader.js?v=289` and `dashboard-actions.js?v=26`; `dashboard-main.js?v=7` is the same on both sides). `customer.html` (`script-loader.js?v=289`). `script-loader.js` (`analytics-kpi.js?v=23`). `dashboard-actions.js` (the three-line "Loading analytics…" block). `tests/analytics-lazy-load-2026-12-10.test.js` (#3432 deliberately replaces #3435's "nothing renders before the file is in" check and adds "could not load"). #3435's session note (#3432's "Update 2026-12-10 (later)" paragraph at the top stays). |
| #3422 | The two pages (`script-loader.js?v=296`, and `dashboard-bootstrap.module.js?v=53`). **One real conflict:** the estimate bundle list in `script-loader.js` (it sits beside #3436's edit). Keep `estimate-crm-ops.js?v=4` from #3436 **and** #3422's `estimate-scope-standard.js?v=7`, `form-numbers.js?v=2`, `estimate-finalization.js?v=22`. Taking #3422's side whole would lower `estimate-crm-ops.js` to 3. |

The rule behind the numbers (also in #3435's description): a PR that changes `script-loader.js` sets
`script-loader.js?v=` in both `dashboard.html` and `customer.html` to a number no other open PR uses and above `main`'s
at the moment it merges. Two PRs with one number and different loader bytes merge with no conflict and ship the second
loader under a tag browsers have cached; CI does not catch it. If the order changes, each PR that now comes later takes a
free number above `main`'s at that moment, never `main`'s own (on 2026-12-11 `main` took 282 while #3435 still said 282: git
saw the same two lines on both sides and would have merged it clean).

Collisions outside the train: `workout-coach.js?v=65` (set by #3429; #3405 also sets 65 on different bytes and #3412 and
#3413 set 66, so after #3429 lands they take 66 and 67 or higher); `dashboard-api.js?v=` (#3432 sets 14, #3438 sets 12,
`main` is 11: if #3432 lands first, #3438 takes 15 or higher); `dashboard-main.js?v=` and `dashboard-actions.js?v=`
(#3434 first set the same 7 and 25 as #3435, on different bytes; the first session has since moved it to
`dashboard-main.js?v=8` and `dashboard-actions.js?v=27`, above #3435's 7 and 25 and #3432's 26, so the current heads do
not collide); **`nbd-doc-viewer.js?v=13`** (#3441 and #3422 both set it, on different bytes; #3422 comes first in the
order, so #3441 takes 14. #3441's own `script-loader.js?v=287` is used by no other open PR).

**Evening runs** (the first session's finding; the runs of 10 Dec fit it: `Authed E2E (emulators, @shard2)` failed on
#3423's `11f72ac31` (job 23:37 to 23:49 UTC) and on #3438 (23:30 to 23:43), and passed on #3440 (22:35 to 22:47) and #3441
(23:11 to 23:24)). `Authed E2E (@shard2)` can fail between 23:30 and
24:00 UTC and a `Pro demo zero-network walk` that crosses 00:00 UTC can fail (the clock note in #3433 explains why). Do not queue merges between 23:30 and 00:10 UTC
(6:30 to 7:10 pm Eastern). The first session's later commits on #3433 are said to fix the Inbox wording behind the `@shard2`
failure; that was not re-measured here, so keep the hold until a night run has passed with #3433 merged. A runner install fault ("Install Playwright chromium", `E: Unable to locate package
fonts-unifont`) fails an Authed E2E job before any test runs: re-run the failed jobs once the whole run has finished.

## Start-up budget (pinned esbuild 0.28.2, `tests/dashboard-boot-budget-2026-10-03.test.js`)

`main` (at `81fdf2cf7`) measures 2,685,782 B of dashboard script against a 2,685,952 B ceiling: 170 B of room, because
#3445 added 344 B to each page (it was 2,685,438 B). Until #3435 lands, a PR that adds more than 170 B to the dashboard
start-up path fails the budget in the queue, which is one more reason #3435 goes second. #3435 frees 39,212 B and
**lowers** the ceiling to 2,657,280 B (script tags 200 to 199). No PR in the stack raises any ceiling; #3429 had raised two
readable-source fallback ceilings in its first commit and `a3d4b5a` takes that out (one commit to revert if Jo wants it
back; those gates only run on a machine without the pinned esbuild). The combined tree of the nine PRs, #3440 and this
note's PR, resolved as in the table above (#3435's idle warm-up added 462 B to the dashboard). Measured after each squash,
every step of the train stays under the ceiling in force at that step: the dashboard stays at `main`'s 2,685,782 B through
#3433, drops to 2,647,032 B at #3435, then only grows (2,647,453 at #3436, 2,650,255 at #3432, 2,650,650 at #3422):

| Shipped bytes | Combined tree | Ceiling | Room |
|---|---|---|---|
| Dashboard, all local scripts | 2,650,650 | 2,657,280 | 6,630 |
| Dashboard, blocking scripts | 88,545 | 90,112 | 1,567 |
| Dashboard, template-deferred | 73,218 | 74,752 | 1,534 |
| Customer page, all local scripts | 1,417,293 | 1,418,240 | 947 |
| Customer page, blocking scripts | 15,779 | 16,384 | 605 |

The weekly dashboard's data code (#3424) is in the lazy `leadsourcefixer` bundle and Analytics (#3432) is the lazy
`analytics` bundle, which is how both fit with no raise.

## What each PR does now (details in its description)

- **#3429, #3433.** The Workout Coach suite was red on `main` every day since 2026-12-07 (the cardio window started at the
  phone's clock, the end at the app's day). #3433 pins the clock in `ds-flow-batch-3` so it survives midnight, and
  adds `documentation/audit/CI-CLOCK-FLAKES-2026-12-10.md` (what is still exposed). The first session later added to
  #3433 an Inbox fix (a team bot's drafted text wins in the reply box; the starter reply answers the customer's message
  at any hour; `layouts/inbox.js`) and the clock pin in four more suites.
- **#3435.** `analytics-kpi.js` loads when Analytics or the Dashboard view first opens, not at start-up. The first session
  later added an idle warm-up: once the page is loaded and idle, online and not on Data Saver, `dashboard-main.js` asks
  ScriptLoader for that bundle so a device that was online once can open Analytics offline (+462 B at start-up).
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
- **Heads moved while this note was being written.** The first session pushed to #3433, #3435 and #3423 and opened #3440
  after the first rehearsal. The second rehearsal found two things the first could not: #3432's recipe "keep its side in
  every hunk" would now roll `dashboard-main.js?v=7` back to 6 (a hunk can hold several tags, and a neighbour can be
  newer on `main`), and #3434 and #3435 both set `dashboard-main.js?v=7` and `dashboard-actions.js?v=25` on different
  bytes (the first session renumbered #3434 once told). Compare each head with the table (`gh api repos/NBDPRO/nobigdealwithjoedeal.com/pulls/N --jq .head.sha`) before
  trusting a recipe, and read a "keep the PR's side" resolution per tag line, not per hunk.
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
