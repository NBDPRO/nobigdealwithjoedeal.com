# NEXT_SESSION, 2026-12-10: the Dec 9-10 draft stack to green (lane note)

Seven PRs made green and reviewed, a merge train of the stack plus #3440 rehearsed on the final heads, nothing merged when
this note was written (the updates below say what has landed since), no production write. This is a lane note, not the live brief: the **Current handoff** pointer in [INDEX](../INDEX.md) names that. What
was done, each PR's conflict recipe, the start-up budget and the open questions are in
[SESSION-2026-12-10-stack-to-green](SESSION-2026-12-10-stack-to-green.md).

**Update 2026-12-15 (about 00:38 UTC; read then, so re-read `main`, the queue and the PR heads):** #3461 (queued 00:04,
**landed 00:28:41 UTC**, `f0298807d`) and #3468 (queued 00:06, **landed 00:35:58**, `92e9bc060`), both queued by someone
else, are on `main`; nothing is queued. #3461 conflicted with #3436 (loader 300 against 311 on both CRM pages, and line 118
of the D2D cache-bust test), so the session that wrote this refreshed #3436 onto it: **new head `7778433e1`, pushed at about
00:33 UTC** (about 4½ minutes after the landing, slower than the three earlier ones), tree identical to the one gated
beforehand (1369 of 1369 suites). It merges cleanly with #3468 (tree `1e3322bae`, gated at 1370 of 1370 suites), so nothing
more was pushed. CI on the new head (run 49430105217) started at 00:33:14 UTC, and the old head's green checks do not carry
over. Item 1 says what Jo does with it. The session note's 15 Dec section has the details, the corrected pin facts (#3461
carried a pin fix of its own, and `main`'s line is now its three-digit one), the new draft #3481 (it overlaps #3436 in
`estimate-crm-ops.js`) and the fact-check of the 23:53 section; where it and the paragraphs below disagree, it wins.

**Later reading (about 01:39 UTC):** #3469 (data corrections for 22 CRM records, another session's PR) landed at 01:27:40 UTC
(`9a404eb33`; six files, not the loader tag), so `main` is `9a404eb33` and the queue is empty; #3470 (CRM group 3, also
another session's), queued behind it since 01:17:48, was dropped at that moment, and it does not change the loader tag
either. The CI run on `7778433e1` finished at 01:02:32 UTC with all 16 required checks green (the last at 00:50:07) and 26
of 27 checks green, the only red being the non-required Pro demo walk, so #3436 is ready for Jo to take out of draft and
queue (item 1). A trial merge of it with `9a404eb33` is clean (tree `4a06ac2e2`, gated at 1371 of 1371 suites), so nothing
was pushed for #3469.

**Latest reading (about 02:00 UTC):** #3470 (CRM group 3, another session's ready PR; ten files, not the loader tag)
was added to the queue again at 01:41:44 UTC and landed at 01:53:05 UTC (`8c834a466`), so `main` is `8c834a466` and
the queue is empty again. #3436's head is unchanged (`7778433e1`, a draft, no queue event); a trial merge of it with
`8c834a466` is clean (tree `0560e7d87`, gated at 1372 of 1372 suites, smoke 4450 of 4450, start-up budget unchanged),
so nothing was pushed for #3470 either. Two other sessions' drafts, #3473 and #3480, now both write the loader number
307 (#3480 wrote 306 until its push at 01:36:06); that is theirs to fix, and #3436's 311 is still unique.

**Earlier update 2026-12-14 (about 23:53 UTC; `main` and the numbers below were read at 23:50), before #3461 and #3468 were
queued for the landings (#3461 had also been queued at 23:03 and dropped at 23:10):** #3442 (22:37 UTC,
`93b77ccec`, loader tag 297), #3443 (23:09, `6c71192ee`, 298) and #3444 (23:41, `f3228425d`, 299), all opened by other
sessions, are on `main`, which was `f3228425d` at 23:50; nothing was queued then. One PR of this lane is left: **#3436**, a draft,
refreshed onto each of the three landings (pushed at 22:38:35, 23:10:35 and 23:41:41 UTC, 61, 36 and 34 seconds after each)
and then at `3f62021eb` (now `7778433e1`, see the update above; loader 311; its merged tree passed the quick gates, smoke and the whole node bucket, 1369 of 1369
suites; CI run 49421896653, 23:41 to 23:55 UTC, finished 26 of 27 green with all 16 required checks green by 23:51:51; on
the previous head `3cbe4053b` all 16 required checks were green by 23:24 UTC). Item 1 then said what Jo does with it, and not before 00:10 UTC (it has since been rewritten: the hold is over by the clock). The session note's
23:53 section has the landings, the refreshes, the CI results, the queue runs, the night hold and the loader numbers;
where it and the 21:55 paragraph below disagree about these PRs, it wins.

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

1. **Jo takes #3436 out of draft and queues it** (the 16 required checks on its head are green; the night hold, near the
   end of this item, is over by the clock). Its head is `7778433e1` (pushed about 00:33 UTC, after #3461 landed); CI run
   49430105217 (00:33:14 to 01:02:32 UTC) finished 26 of 27 green, all 16 required checks green by 00:50:07, the only red
   being the non-required Pro demo walk (as on the previous head `3f62021eb`; its description records both). It
   is the last PR of this lane (#3435, #3427 and #3432 landed, and so did #3423, #3438, #3434, #3431, #3425, #3442, #3443,
   #3444, #3461, #3468, #3469 and #3470, which other sessions opened). Nothing is queued ahead of it, and it merges cleanly
   with `main` (`8c834a466`, after #3469 (01:27:40 UTC) and #3470 (01:53:05) landed without touching the loader tag: trial
   merge tree `0560e7d87`, gated at 1372 of 1372 suites). If another PR that changes the loader tag lands
   before it is queued it will conflict again, and the session that wrote this refreshes it by full SHA right after that
   landing (not if it is queued by then). Re-read `main`, the queue and the PR head, and run `git merge-tree --write-tree
   <head> <main>` (a bare tree id means clean), before queueing. The "Pro demo zero-network walk (Chromium)" job is expected to be red on its queue run: #3425 landed
   with its new step "Run the record button on Catch up check" failing (2 of 13 assertions; the session note's 21:55
   section), and that job is not one of the 16 required checks, so it blocks nothing. Push nothing to its branch while it
   is queued (a push is expected to drop it from the queue; this has not been tried). If the queue drops it, read the reason first. `MERGE_CONFLICT`: another PR landed first and
   rewrote the same two loader tag lines (`script-loader.js?v=` in `docs/pro/dashboard.html` and `customer.html`). Refresh by
   "merge `main`, keep the PR's own loader number (311)" after re-reading the open PRs' numbers (item 3; if the PR that
   landed is #3461, #3422 or #3481, which carry a three-digit D2D pin, line 118 of
   `tests/d2d-door-import-2026-10-16.test.js` conflicts as well: keep #3436's open-ended pattern, which accepts everything
   theirs does), run the whole node
   bucket on that exact tree, push right after the landing and queue it again. `CI_FAILURE`: find which of the 16 required
   checks failed. When it is "Unit suites (manifest)" on a file the PR does not touch, compare the group commit's tree with the
   PR head's (the session note's 21:55 section: #3432 failed once that way and passed unchanged) and queue it again; a second red
   result on the same file should be treated as real (the first one was never explained). #3422 (the first session's) read 296 at 23:41 and 373 at 00:17 UTC, above `main`'s 300. Do not queue a merge between 23:30 and 00:10 UTC (the hold from the session note's
   evening-runs paragraph: #3444's queue run began inside it and had all its required checks green, which is thin
   evidence). No ceiling is raised: #3435 lowered the dashboard one to 2595 KB.
2. **When a PR's checks show `Install Playwright chromium` failing** with `E: Unable to locate package fonts-unifont`,
   it is a runner fault: wait for the whole run to finish, then re-run only the failed jobs. #3437 adds a guard for it.
3. **Tell the owners of the PRs that collide with this stack** (the loader numbers were read 14 Dec at 23:41 UTC and again at 00:17, 00:32 and 01:24 UTC (unchanged between the last two) and at 02:00 UTC (changed only for #3480, which now writes 307, as #3473 does); `main`
   is 300 for the loader since #3461 landed, and a PR's number can move whenever it is pushed; the other tags below were read at about 21:53 UTC, before #3442 to #3444 landed, so re-read them).
   `script-loader.js?v=`: #3427 and #3432 landed at 294 and 295 (the four landings after them left it there), then #3442,
   #3443 and #3444 at 297, 298 and 299, so #3464 (writes 289) and #3467 (writes 291) are below `main`'s
   and each takes a free number above 300 when it lands (#3422 read 296 at 23:41 and 373 at 00:17). The other open PRs wrote
   300 (#3461, which landed at 00:28 UTC, and #3480), 307 (#3473), 311 (#3436), 316 (#3472), 322 (#3474), 324 (#3476) and 325
   (#3477) at 23:41; at 00:32 #3480 read 306 and the new #3481 372. **Since #3461 landed (00:28 UTC), `main`'s D2D cache-bust pin
   (`tests/d2d-door-import-2026-10-16.test.js`, line 118) accepts 208 to 999.** #3436, #3472, #3473, #3474, #3476 and #3477
   carry the open-ended pattern (any number from 208 up), which conflicted with `main`'s line on that one line at 00:36 (keep the
   open-ended one; #3436 already did; #3473 merged `main` at about 00:40 and no longer conflicts there); #3422 and #3481 carry the same three-digit pattern as `main`, and #3480 has the old
   narrow one (208 to 299) but does not change it, so a merge takes `main`'s (an earlier version of this item said #3461 lacked
   a fix, which was true only of its head before 22:02 UTC). A second session said (23:17 UTC, second-hand)
   that it will open a draft PR after 00:00 UTC setting the loader to 372 and `estimate-crm-ops.js` to 9: it is #3481 (draft,
   00:03 UTC), it carries a three-digit pin fix, and it changes `duplicateEstimateAction` in `estimate-crm-ops.js`, which
   #3436 also changes, so whichever lands second needs a hand merge in that file; if #3481 lands first #3436 takes a free
   number above 373 (373 is #3422's). `dashboard-bootstrap.module.js?v=`, `crm-leads.js` and `numbers-logic.js`: #3461 changed all three and landed at 00:28 UTC,
   so the numbers `main` serves for them have moved since the 21:53 reading; read them on `main` before taking one (the first
   session's message said it reserved 58 for `dashboard-bootstrap.module.js`, which nothing on GitHub shows, and 59 is
   #3422's). `workout-coach.js`: `main` serves 65 (#3429), and #3405
   writes 65 on different bytes (#3428 landed at 15:58 UTC); #3412 and #3413 both write 66. `dashboard-api.js?v=`:
   `main` is 15 (#3438 landed on it, after writing 12 until about 20:02 UTC) and no open PR changes the file, so the next PR
   that does takes 16 or above.
   `portal-link-helpers.js?v=`: `main` is 5 (#3438 landed on it); #3436 writes 6 and #3471 writes 10, on
   different bytes and the same three tag lines; the later one takes the conflict and a number above `main`'s (#3436 takes 11
   if #3471 lands first). `dashboard-actions.js?v=`: `main` is 31 (#3434 landed on it); #3472 and #3476 both write 35 on the
   same bytes. `nbd-doc-viewer.js`: `main` is 14 (#3441 landed there) and #3422 writes 15. CI cannot catch a number two PRs
   share: the asset-version test's bump-on-change check needs git history, which CI's shallow checkout lacks. Run it locally on the
   second PR after taking `main`, and compare each changed tag line with `main`'s.
4. **The lead-rule follow-up.** The first session said it was restructuring the lead update rule for more headroom under
   Firestore's 1000-expression limit (branch `claude/lead-rule-headroom-1781000014`), starting from #3424's rule. Check
   whether it opened before anyone else edits `firestore.rules` (on 14 Dec there was no such branch on GitHub and no pull
   request); #3424's rule, now on `main`, already fixes booked leads for the solo owner and a company admin.
5. **Walk the phone checks** in the descriptions of #3432, #3427 and #3436 and #3424's (two minutes each, owner login; #3424,
   #3427 and #3432 are on `main` already, so their checks are now checks of the live site, and #3436's waits for its landing).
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
