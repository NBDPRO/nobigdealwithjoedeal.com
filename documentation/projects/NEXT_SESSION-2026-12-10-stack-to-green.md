# NEXT_SESSION, 2026-12-10: the Dec 9-10 draft stack to green (lane note)

Seven PRs made green and reviewed, a merge train of the stack plus #3440 rehearsed on the final heads, nothing merged when
this note was written (the updates below say what has landed since), no production write. This is a lane note, not the live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that. What
was done, each PR's conflict recipe, the start-up budget and the open questions are in
[SESSION-2026-12-10-stack-to-green](SESSION-2026-12-10-stack-to-green.md).

**Final reading 2026-12-15 (about 17:50 UTC; `main` was `0894f1d60` then, and the merge queue held #3405 and
#3467, other sessions' PRs, at 17:49): the lane is complete, and every dated update below is history (items 3 to 6
under "Do next, in order" are not).** All seven PRs are on `main`: #3429 (11 Dec 01:44:45 UTC, `5b60c532b`), #3424 (12 Dec
16:04:25, `ab85af3a9`), #3433 (14 Dec 13:48:38, `36b072fba`), #3435 (14 Dec 16:55:56, `236562c64`), #3427 (14 Dec
18:40:40, `e6d4984a9`), #3432 (14 Dec 19:53:15, `4b0d2f464`) and, last, **#3436 (15 Dec 17:29:47 UTC, `b5fd16a0b`)**.
The `jdealtia-sys` login (the one Jo and every session use) took #3436 out of draft at 16:59:19 UTC and queued it at
17:00:28; the session that wrote this did neither, and pushed nothing to the branch after 03:12:49 UTC (head
`b87b21338`, the head that landed). It went in behind #3478 and #3475 (#3479 and the docs PR #3483 had landed by then),
needed no refresh, and landed 29 minutes 19 seconds after it was queued; #3465, queued behind it, landed at 17:32:04
(`0894f1d60`). Item 1 below is done. The Pro demo zero-network walk is green again: #3479 (landed 16:45:11 UTC; four
lines in the helper of `tests/record-tab-catchup-2026-12-10.test.js`, which now skips controls inside a closed "More
details") fixed the two assertions that #3425 landed red, and the job passed on all five queue runs that ran it (#3479,
#3478, #3475, #3436 and #3465). Still open: items 3 to 6 below; the phone checks, which test #3436 only once a deploy of a tree that holds it has
succeeded, and one has: the deploy of `5562c5b68` (run 49610730403) put hosting live at 18:14:02 UTC and finished
green at 18:19:25 (a pending deploy run is replaced by the next push's run, which is how that workflow's concurrency
group works: the runs for `b5fd16a0b`, `0894f1d60` and `f05f755b2` were cancelled without a job at 17:32:08, 17:58:24
and 18:06:25 UTC); and #3436's cost import, which is still a dry run (a real run needs the complete cost book, Jo's
figures for the ten new items and Jo's OK in chat; the session note's 14 Dec 17:50 section says why). **New in item
3: #3467 landed at 18:06:22 UTC on the loader number 317 that #3436 had put on `main`; #3484 (a draft) also writes
317.** The session note's 17:45 section has the six queue entries, the queue-run evidence, the deploy state and the
open PRs read against `main` at 17:40 and again at about 18:40 UTC; where it and the paragraphs below disagree, it
wins. Since the 17:50 reading other sessions' PRs have landed: #3405 at 17:58:20 UTC (`f05f755b2`), #3467 at 18:06:22
(`5562c5b68`) and #3412 at 18:36:42 (`2ce7d7dd6`, `main` at 18:41), and the merge queue held #3422 and #3481 at 18:41.
Re-read `main` and the queue before relying on any of this.

**Update 2026-12-15 (about 00:38 UTC; read then, so re-read `main`, the queue and the PR heads):** #3461 (queued 00:04,
**landed 00:28:41 UTC**, `f0298807d`) and #3468 (queued 00:06, **landed 00:35:58**, `92e9bc060`), both queued by someone
else, are on `main`; nothing is queued. #3461 conflicted with #3436 (loader 300 against 311 on both CRM pages, and line 118
of the D2D cache-bust test), so the session that wrote this refreshed #3436 onto it: **new head `7778433e1`, pushed at about
00:33 UTC** (about 4½ minutes after the landing, slower than the three earlier ones), tree identical to the one gated
beforehand (1369 of 1369 suites). It merges cleanly with #3468 (tree `1e3322bae`, gated at 1370 of 1370 suites), so nothing
more was pushed. CI on the new head (run 49430105217) started at 00:33:14 UTC, and the old head's green checks do not carry
over. Item 1 says what Jo does with it. The session note's 15 Dec section has the details, the corrected pin facts (#3461
carried a pin fix of its own, and `main`'s line was then its three-digit one; since #3473 landed at 02:45:56 it is the
open-ended one), the new draft #3481 (it overlaps #3436 in
`estimate-crm-ops.js`) and the fact-check of the 23:53 section; where it and the paragraphs below disagree, it wins.

**Later reading (about 01:39 UTC; the two below supersede it):** #3469 (data corrections for 22 CRM records, another
session's PR) landed at 01:27:40 UTC (`9a404eb33`; six files, not the loader tag), so `main` was `9a404eb33` at 01:39
(#3470 landed at 01:53:05, #3471 at 02:21:13, #3473 at 02:45:56 and #3472 at 03:12:26; re-read it) and the queue was
empty then (it was not from 01:41:44 to 01:53:05, from 02:08:40 to 02:21:13, from 02:36:42 to 02:45:56 and from
03:01:50 to 03:12:26); #3470 (CRM group 3, also another session's), queued behind it since 01:17:48, was dropped at
that moment, and it does not change the loader tag either. The CI run on `7778433e1` finished at 01:02:32 UTC with all
16 required checks green (the last at 00:50:07) and 26 of 27 checks green, the only red being the non-required Pro
demo walk, so #3436 was ready for Jo to take out of draft and queue then (item 1 says what it is now). A trial merge
of it with `9a404eb33` is clean (tree `4a06ac2e2`, gated at 1371 of 1371 suites), so nothing was pushed for #3469.

**Reading at about 02:00 UTC (the one below supersedes it):** #3470 (CRM group 3, another session's ready PR; ten
files, not the loader tag) was added to the queue again at 01:41:44 UTC and landed at 01:53:05 UTC (`8c834a466`), so
`main` was `8c834a466` and the queue was empty again then. #3436's head was unchanged then (`7778433e1`, a draft, no queue
event); a trial merge of it with `8c834a466` is clean (tree `0560e7d87`, gated at 1372 of 1372 suites, smoke 4450 of
4450, start-up budget unchanged), so nothing was pushed for #3470 either. Two other sessions' drafts, #3473 and #3480,
then both wrote the loader number 307 (#3480 wrote 306 until its push at 01:36:06; #3473 landed with 307 at 02:45:56,
and #3480 still writes it, so #3480 needs another number); that was theirs to fix, and #3436's 311 was still unique.

**Latest reading (about 03:28 UTC):** three more PRs from other sessions went through the queue after that, each of
which changed lines that #3436 also changes. #3471 (CRM group 4; ten files, not the loader tag) was added at 02:08:40
UTC and landed at 02:21:13 (`7e91e3aa2`); #3473 (CRM P0 data fixes; 40 files) was added at 02:11:25, dropped at
02:21:13, added again at 02:36:42 and landed at 02:45:56 (`e92cc6cf3`); #3472 (CRM UI; 21 files) was added at 03:01:50
and landed at 03:12:26 (`53c10fedc`). So `main` is `53c10fedc` and the queue is empty again. #3471 set the
`portal-link-helpers.js` tag to 10 on the three pages that load it (the lines #3436 set to 6), #3473 set the loader
tag to 307 and #3472 to 316 on the two CRM pages (the lines #3436 then set to 311), so the session that wrote this
refreshed #3436 three times: **`51897dcf4` at 02:21:34 UTC** (21 seconds after #3471), **`7755382f8` at 02:47:38**
(102 seconds after #3473; a merge of `51897dcf4` and #3473's queue commit) and **`b87b21338` at 03:12:49** (23 seconds
after #3472). Each push has the tree that was gated beforehand (1373, 1376 and 1377 suites, smoke 4450 of 4450,
start-up budget within its limits, no ceiling raised). #3436 now writes `portal-link-helpers.js` 11 (`main`: 10) and
the loader tag **317** (`main`: 316; it was 311 until #3472 put `main` above it), and changes 12 files. CI on the
three heads: `51897dcf4` finished 26 of 27 green with all 16 required checks green (the last at 02:31:27 UTC);
`7755382f8` finished at 03:05:48 UTC with 26 of 27 green and all 16 required green (the last at 02:59:18); the new
head `b87b21338` (run 49453158271) started at 03:12:54 UTC and finished at 03:26:50 UTC (first attempt, nothing
re-run) with 26 of 27 checks green, all 16 required checks green (the last at 03:23:50 UTC) and HTML validate passed;
the non-required Pro demo zero-network walk is red, at #3425's step "Run the record button on Catch up check"; the
older heads' green checks do not carry over. Item 1 says what Jo does with it.

**Earlier update 2026-12-14 (about 23:53 UTC; `main` and the numbers below were read at 23:50), before #3461 and #3468
were queued for the landings (#3461 had also been queued at 23:03 and dropped at 23:10):** #3442 (22:37 UTC,
`93b77ccec`, loader tag 297), #3443 (23:09, `6c71192ee`, 298) and #3444 (23:41, `f3228425d`, 299), all opened by other
sessions, are on `main`, which was `f3228425d` at 23:50; nothing was queued then. One PR of this lane is left:
**#3436**, a draft, refreshed onto each of the three landings (pushed at 22:38:35, 23:10:35 and 23:41:41 UTC, 61, 36
and 34 seconds after each) and then at `3f62021eb` (loader 311; its merged tree passed the quick gates, smoke and the
whole node bucket, 1369 of 1369 suites; CI run 49421896653, 23:41 to 23:55 UTC, finished 26 of 27 green with all 16
required checks green by 23:51:51; on the previous head `3cbe4053b` all 16 required checks were green by 23:24 UTC);
the head then moved to `7778433e1`, `51897dcf4`, `7755382f8` and `b87b21338` (loader 317; see the updates above). Item 1
then said what Jo does with it, and not before 00:10 UTC (it has since been rewritten: the hold is over by the clock).
The session note's 23:53 section has the landings, the refreshes, the CI results, the queue runs, the night hold and
the loader numbers; where it and the 21:55 paragraph below disagree about these PRs, it wins.

**Earlier update 2026-12-14 (about 21:55 UTC), before #3442 to #3444 landed:** #3427 (18:40 UTC,
`e6d4984a9`, loader tag 294) and #3432 (19:53 UTC, `4b0d2f464`, loader tag 295) are on `main`, and so are four PRs that
other sessions opened, #3438 (20:48), #3434 (20:54), #3431 (21:01) and #3425 (21:15 UTC); `main` is `31a45a5ff` and
nothing is queued. One PR of this lane is left: **#3436**, a draft, refreshed onto #3438's `5d2c4acf6` as `67ec1369b` at
20:50 UTC (loader 311; CI on that head: all 27 checks green, run 49389547067, finished 21:45 UTC; its merge with
`31a45a5ff` is clean and its merged tree passed the quick gates, smoke and the whole node bucket (1360 of 1360 suites)). Item 1 says what Jo does with it. The session note's 21:55 section has the landings,
the pre-staged merge, the three-entry queue stack, #3438's combined-tree failure with #3436 and its fix, #3432's
red-then-green queue result, the red check #3425 landed with and the open-PR loader numbers; where it and the 17:50
paragraph below disagree about these PRs, it wins.

**Earlier update 2026-12-14 (about 17:50 UTC), before #3427 and #3432 landed:** #3435 (16:55 UTC) and #3423 (the first
session's, 17:45 UTC) were on `main`, which was `44f0d489a` then (loader tag 293). Three PRs of this lane were left, each
with `main` merged in: #3427 (`648c61260`, loader 294), #3432 (`72d9bbd4b`, 295) and #3436 (`48ce600c7`, 311, a draft),
and they went through the queue one at a time. Before that, #3433 and #3466 went to `main` on 14 Dec, and #3424, #3440,
#3441, #3448, #3452, #3429, #3445 to #3447, #3451 and #3462 on 11 to 13 Dec; two new CRM PRs, #3471 and #3472 (14:23 and
14:26 UTC), overlapped this lane on cache numbers (item 3).

## Do next, in order

1. **Done on 15 Dec (the final reading above): #3436 landed at 17:29:47 UTC, and the rest of this item is history.**
   It read: **Jo takes #3436 out of draft and queues it** (the 16 required checks on its head are green; the night hold, near
   the end of this item, is over by the clock). Its head is `b87b21338` (pushed 03:12:49 UTC, 23 seconds after #3472
   landed: a merge of the old head `7755382f8` and #3472's queue commit, with the loader tag moved to 317); CI run
   49453158271 (started 03:12:54 UTC) finished at 03:26:50 UTC (first attempt, nothing re-run) with 26 of 27 checks
   green, all 16 required checks green (the last at 03:23:50 UTC) and HTML validate passed; the non-required Pro demo
   zero-network walk is red, at #3425's step "Run the record button on Catch up check"; the older heads' checks (runs
   49446075652 and 49449717428) do not carry over. It is the last PR of this lane (#3435, #3427 and #3432 landed, and
   so did #3423, #3438, #3434, #3431, #3425, #3442, #3443, #3444, #3461, #3468, #3469, #3470, #3471, #3473 and #3472,
   which other sessions opened). At 03:28 UTC nothing was queued ahead of it, and it merged cleanly with `main`
   (`53c10fedc`, after #3469 (01:27:40 UTC), #3470 (01:53:05), #3471 (02:21:13), #3473 (02:45:56) and #3472 (03:12:26)
   landed: merged tree `015f9bfe3`, gated at 1377 suites; #3471, #3473 and #3472 changed lines that #3436 also
   changes, so its head carries `portal-link-helpers.js` 11 and loader 317). If another PR that changes the loader tag
   or the `portal-link-helpers.js` tag lands before it is queued it will conflict again, and a PR that lands with a
   loader number of 317 or more moves it again (the PRs now writing 322, 324, 325, 372 and 373 would do so), and the
   session that wrote this refreshes it by full SHA right after that landing (not if it is queued by then). Re-read
   `main`, the queue and the PR head, and run `git merge-tree --write-tree <head> <main>` (a bare tree id means
   clean), before queueing. The "Pro demo zero-network walk (Chromium)" job is expected to be red on its queue run:
   #3425 landed with its new step "Run the record button on Catch up check" failing (2 of 13 assertions; the session
   note's 21:55 section), and that job is not one of the 16 required checks, so it blocks nothing (it also runs on a
   notes-only PR once `main` has moved past that PR's recorded base commit, as it did on the docs PR #3483; the session
   note's 15 Dec section says why). **Fixed on 15 Dec: #3479 landed at 16:45:11 UTC, and the job has passed on the five
   queue runs that ran it since (the final reading above).** Push nothing to its branch while it is queued (a push is expected to drop it from
   the queue; this has not been tried). If the queue
   drops it, read the reason first. `MERGE_CONFLICT`: another PR landed first and rewrote the same two loader tag
   lines (`script-loader.js?v=` in `docs/pro/dashboard.html` and `customer.html`). Refresh by "merge `main`, keep the
   PR's own loader number (317) while it is above `main`'s, otherwise take the lowest unused number above `main`'s"
   after re-reading the open PRs' numbers (item 3; line 118 of `tests/d2d-door-import-2026-10-16.test.js` reads the
   same open-ended pattern on `main` and on #3436 since #3473 landed, so it conflicts only if the PR that landed
   changed it again: keep #3436's open-ended pattern, which accepts everything theirs does), run the whole node bucket
   on that exact tree, push right after the landing and queue it again. `CI_FAILURE`: find which of the 16 required
   checks failed. When it is "Unit suites (manifest)" on a file the PR does not touch, compare the group commit's tree
   with the PR head's (the session note's 21:55 section: #3432 failed once that way and passed unchanged) and queue it
   again; a second red result on the same file should be treated as real (the first one was never explained). #3422
   (the first session's) read 296 at 23:41 and 373 at 00:17 UTC, and still reads 373, above `main`'s 316. Do not queue
   a merge between 23:30 and 00:10 UTC (the hold from the session note's evening-runs paragraph: #3444's queue run
   began inside it and had all its required checks green, which is thin evidence). No ceiling is raised: #3435 lowered
   the dashboard one to 2595 KB.
2. **When a PR's checks show `Install Playwright chromium` failing** with `E: Unable to locate package fonts-unifont`,
   it is a runner fault: wait for the whole run to finish, then re-run only the failed jobs. #3437 adds a guard for it.
3. **Tell the owners of the PRs that collide with this stack.** **Read again at about 18:40 UTC on 15 Dec (`main`
   `2ce7d7dd6`; the older readings that follow are history, and `main` moves every few minutes, so run `git merge-tree
   --write-tree <main> <head>` again before you tell an owner):** `main` writes 317 for the loader and 11 for
   `portal-link-helpers.js`. A trial merge with `main` is clean for #3413, #3419, #3420, #3422, #3458, #3481 and #3484,
   and conflicts for #3464, #3474, #3476, #3477, #3480 and #3482 (the tag lines in the CRM pages `dashboard.html` and
   `customer.html`, and for some also `script-loader.js`, `documentation/INDEX.md`, tests or other files). #3422 and
   #3481 were in the merge queue at 18:41 (added 18:35:10 and 18:37:52), so the lists change as they land. At 17:40,
   against `0894f1d60`, #3412 and #3413 had conflicted in the Workout Coach files, `tests/ci-manifest.json` and, for
   #3412, one test; #3412 then merged `main` (17:59:47) and landed at 18:36:42, and #3413 is clean now. **#3467 landed
   at 18:06:22 UTC on the loader number 317 that #3436 had put on `main`:** it changed 4 lines of `script-loader.js`
   and kept `?v=317` on `dashboard.html` and `customer.html`, so `main` serves new bytes under the tag #3436 put
   there at 17:29:47 (no deploy had carried 317 with the old bytes: the runs for `b5fd16a0b`, `0894f1d60` and
   `f05f755b2` were cancelled). The repo's rule is that a changed file takes a new tag (hosting serves JS with
   `max-age=0, must-revalidate`, so browsers revalidate it anyway, but CI cannot check the rule). **#3484, a draft that
   changes 1 line of `script-loader.js` and writes `?v=317` too, needs a number above 317 that no other open PR uses
   (322, 324, 325, 372 and 373 are taken).**
   #3464 (289), #3482 (300) and #3480 (307) are below `main`'s 317 and need a free number above it too; #3474, #3476,
   #3477, #3481 and #3422 write 322, 324, 325, 372 and 373. #3482 writes 6 for `portal-link-helpers.js`, below `main`'s
   11, so it needs a number above 11. Older readings: (the loader numbers were read 14 Dec at 23:41 UTC and
   on 15 Dec at 00:17, 00:32, 01:24, 01:28, 02:00 and 03:28 UTC; from 00:32 on they were unchanged except for #3480,
   which has written 307 since its push at 01:36:06 (and the draft #3482, opened at 01:38 UTC, writes 300); `main` is
   316 for the loader since #3472 landed at 03:12:26 (307 from #3473's landing at 02:45:56, 300 from #3461's at
   00:28:41 until then), and a PR's number can move whenever it is pushed; the other tags below were read at about
   21:53 UTC, before #3442 to #3444 landed, so re-read them). `script-loader.js?v=`: #3427 and #3432 landed at 294 and
   295 (the four landings after them left it there), then #3442, #3443 and #3444 at 297, 298 and 299, #3461 at 300
   (00:28 UTC), #3473 at 307 (02:45:56) and #3472 at 316, so #3464 (writes 289), #3467 (writes 291), #3482 (300) and
   #3480 (307) are below `main`'s and each takes a free number above 316 when it lands (#3422 read 296 at 23:41 and
   373 at 00:17). The other open PRs wrote 300 (#3461, which landed at 00:28 UTC, and #3480), 307 (#3473), 311
   (#3436), 316 (#3472), 322 (#3474), 324 (#3476) and 325 (#3477) at 23:41; at 00:32 #3480 read 306 and the new #3481
   372; at 03:28: #3464 289, #3467 291, #3482 300, #3480 307, #3436 317, #3474 322, #3476 324, #3477 325, #3481 372,
   #3422 373. **`main`'s D2D cache-bust pin (`tests/d2d-door-import-2026-10-16.test.js`, line 118) accepted 208 to 999
   from #3461's landing (00:28:41 UTC) and accepts any number from 208 up since #3473 landed (02:45:56).** At 03:28
   UTC line 118 is the open-ended pattern (any number from 208 up) on `main` and on #3436, #3474, #3476 and #3477; it
   is the three-digit pattern (208 to 999) on #3422, #3480, #3481 and #3482 and the old narrow one (208 to 299) on
   #3464 and #3467. A trial merge with `main` conflicts on that file for #3482 (keep the open-ended pattern there: it
   accepts everything the others do); the other PRs merge it cleanly. (An earlier version of this item said #3461
   lacked a fix, which was true only of its head before 22:02 UTC.) A second session said (23:17 UTC, second-hand)
   that it will open a draft PR after 00:00 UTC setting the loader to 372 and `estimate-crm-ops.js` to 9: it is #3481
   (draft, 00:03 UTC), it carries a three-digit pin fix, and it changes `duplicateEstimateAction` in
   `estimate-crm-ops.js`, which #3436 also changes, so whichever lands second needs a hand merge in that file; if
   #3481 lands first #3436 takes a free number above 373 (373 is #3422's). `dashboard-bootstrap.module.js?v=`,
   `crm-leads.js` and `numbers-logic.js`: #3461 changed all three and landed at 00:28 UTC, so the numbers `main`
   serves for them have moved since the 21:53 reading; read them on `main` before taking one (the first session's
   message said it reserved 58 for `dashboard-bootstrap.module.js`, which nothing on GitHub shows, and 59 is #3422's).
   `workout-coach.js`: `main` serves 65 (#3429), and #3405 writes 65 on different bytes (#3428 landed at 15:58 UTC);
   #3412 and #3413 both write 66. `dashboard-api.js?v=`: `main` is 15 (#3438 landed on it, after writing 12 until
   about 20:02 UTC) and no open PR changes the file, so the next PR that does takes 16 or above.
   `portal-link-helpers.js?v=` (read at 03:28 UTC): `main` is 10 (#3471 landed on it at 02:21:13, after #3438 had left
   it at 5); #3436 writes 11 since its push at 02:21:34 (6 before, so it took 11 as foreseen), and #3482 (a draft)
   writes 6, below `main`'s, so it needs a number above 10 that is not #3436's 11; the later of two PRs that change
   the file takes the conflict on the three tag lines (`dashboard.html`, `customer.html`, `photo-review.html`) and a
   number above `main`'s. `dashboard-actions.js?v=`: `main` is 35 (#3472 landed on it at 03:12:26, after #3434 had
   left it at 31) and #3476 writes 35 too. `nbd-doc-viewer.js`: `main` is 14 (#3441 landed there) and #3422 writes 15.
   CI cannot catch a number two PRs share: the asset-version test's bump-on-change check needs git history, which CI's
   shallow checkout lacks. Run it locally on the second PR after taking `main`, and compare each changed tag line with
   `main`'s.
4. **The lead-rule follow-up.** The first session said it was restructuring the lead update rule for more headroom under
   Firestore's 1000-expression limit (branch `claude/lead-rule-headroom-1781000014`), starting from #3424's rule. Check
   whether it opened before anyone else edits `firestore.rules` (on 14 Dec there was no such branch on GitHub and no pull
   request); #3424's rule, now on `main`, already fixes booked leads for the solo owner and a company admin.
5. **Walk the phone checks** in the descriptions of #3432, #3427 and #3436 and #3424's (two minutes each, owner login; #3424,
   #3427 and #3432 are on `main` already, so their checks are now checks of the live site, and so is #3436's: it landed at 17:29:47 UTC on 15 Dec and is live
   since the deploy of `5562c5b68`, which put hosting live at 18:14:02 UTC and finished green at 18:19:25).
   None has been reported back as walked (this session has no phone).
6. **Answer the questions waiting on Jo** (listed per PR in the session note). Each has a conservative default, so
   nothing blocks a merge.

## Rules this session kept (and the next one should)

- The heads in the session note's table were first read at 22:46 UTC on 10 Dec (#3423's at 23:41) and re-read on 11 Dec by 03:10 UTC
  (#3435, #3432 and #3423 moved between 02:56 and 03:05 UTC); the table shows the 11 Dec heads. The first session was still pushing (#3433, #3435, #3423
  and #3434 moved while the note was written; #3440 and #3441 opened). Compare each head with its pull request before trusting a
  recipe, and read a "keep the PR's side" resolution per tag line, not per hunk.
- No ceiling raised: the start-up gates pass against #3435's lowered ceilings (2,657,280 B, 199 script tags). New
  weekly and analytics code is lazy, not a new tag.
- A PR that changes `script-loader.js` takes a `?v=` no other open PR uses and above `main`'s, never `main`'s own (the table
  is in #3435's description; `main` took 282 under #3435 on 2026-12-11).
- A merge order is called safe only after the **whole** node bucket has passed on the rehearsed combined tree, not just
  the gates and the start-up budget: a test in #3427 read a rule line #3424 rewrites, and only that run showed it (the
  suite now reads both forms); a later rehearsal (14 Dec, finished 20:30 UTC) showed #3438's new portal-preview suite failing against #3436's
  share bar (#3436's `67ec1369b` fixes it).
- Queue PRs that rewrite the same lines one at a time. The queue can build up to three groups at once, each on top of the
  one ahead, but a PR that rewrites the same lines as the one ahead cannot share its group: it gets none and is dropped
  with a merge conflict the second the one ahead lands (four entries of this lane on 14 Dec, at the 16:55, 17:45 and 18:40
  UTC landings). Merge the queue commit into the next PR in advance, run the gates, and push the refresh right after the
  landing.
- A red queue result on a file the PR does not touch is no reason to change the PR. Compare the group commit's tree with the PR
  head's (an empty diff means the head's own CI run, if it was green, already passed that exact code), see which required
  check failed, and queue it again; a second red result on the same file should be treated as real (the first one was never
  explained). A red "Unit suites (manifest)" job log keeps only the first 442 of the 1,356 suite blocks (most likely because
  the runner's `die()` calls `process.exit(1)` and drops what is still queued on the pipe), so the `FAILED:` line at the end
  of the log, not the suite's own block, names the file.
- After renumbering a loader tag, run the **whole** node bucket on that exact tree. #3436's move from 293 to 311 passed every
  quick gate and still failed the D2D cache-bust pin (it accepted 208 to 299 only), which only CI's full run showed.
- A fix that moves a bug instead of closing it goes to Jo as a question, not a fourth fix.
- A prod script is a dry run unless Jo approves that run in chat. The reseal cost import (#3436) was a dry run only and
  cannot add one key; the one-key path is the Job Templates editor.
