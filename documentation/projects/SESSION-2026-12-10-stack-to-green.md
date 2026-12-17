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

## Update 2026-12-15 (about 17:45 UTC): #3436, the last PR of the lane, landed at 17:29:47 UTC in a stack of six queued between 16:34 and 17:08

**Read at 17:40 UTC (the queue and the deploy runs again at 17:49); `main` was `0894f1d60` then (from 17:32:04 until
17:58:20 UTC), and all seven PRs of this lane are on `main`.** At 17:49 the merge queue held two entries, both other
sessions' PRs: #3405 (added 17:35:21 UTC) and #3467 (added 17:48:04). **Since that reading `main` has moved three
times, each time by another session's PR:** #3405 landed at 17:58:20 (`f05f755b2`), #3467 at 18:06:22 (`5562c5b68`)
and #3412 (queued 18:25:59) at 18:36:42 (`2ce7d7dd6`, `main` at 18:41). #3422 was queued at 17:57:22 and dropped at
18:06:21, one second before #3467 landed, and queued again at 18:35:10; #3481 was queued at 18:37:52, so those two
were in the queue at 18:41. Every reading below that names `main` is as of its own time: re-read `main` and the
queue before relying on one. The sections below are history; where they and this one disagree, this one wins. The
`jdealtia-sys` login (the one Jo and every session use) took #3436 out of draft at 16:59:19 UTC and queued it at
17:00:28. This session took nothing out of draft, queued nothing, merged nothing and pushed nothing to #3436 after
03:12:49 UTC (head `b87b21338`, the head that landed). No production data was written and no script was run with
`--apply` or `--yes`; the cost import (below) has never been run for real.

- **The six queue entries.** Each entry's queue branch is built on the one ahead of it, and they landed in the order
  they were queued (times are UTC on 15 Dec; the squash commit is what `main` got):

  | PR | queued | landed | queued to landed | squash | queue run |
  |---|---|---|---|---|---|
  | #3479 (the walk's test helper) | 16:34:43 | 16:45:11 | 10 min 28 s | `31f2e2681` | 49591123940 |
  | #3483 (the lane notes) | 16:36:22 | 16:58:12 | 21 min 50 s | `9a7b7ec49` | 49591467578 |
  | #3478 (design polish, 17 files) | 16:38:02 | 17:06:02 | 28 min 0 s | `958bb918e` | 49591782650 |
  | #3475 (Dependabot, `functions` non-major group, 2 files) | 16:46:51 | 17:19:33 | 32 min 42 s | `ffd30978d` | 49593780548 |
  | #3436 | 17:00:28 | 17:29:47 | 29 min 19 s | `b5fd16a0b` | 49596761372 |
  | #3465 (/pro landing: drop Yelp, 2 files) | 17:07:34 | 17:32:04 | 24 min 30 s | `0894f1d60` | 49598327816 |

  #3436 left draft at 16:59:19 and #3465 at 17:06:27 (a draft cannot be queued).
- **Entries queued behind another one took two to three times as long as single ones in this stack.** With nothing
  queued ahead of them, on the morning of 15 Dec (UTC), #3471, #3473 (its second stay in the queue) and #3472 took 12
  min 33 s, 9 min 14 s and 10 min 36 s from queue to landing (sections below); here, #3479 was first and took 10 min
  28 s, and the five behind another entry took 21 min 50 s to 32 min 42 s. Each queue run builds the same 24 jobs. The
  ruleset lets up to three entries build at once, and a landed entry's run goes on until its optional jobs end, so up
  to four runs were alive together (those of #3478, #3475, #3436 and #3465 from 17:07:51 to 17:21:36 UTC); they
  probably compete for runners, which was not measured. The entries after the stack do not settle it: #3405 (queued
  three minutes after #3465 landed) took 22 min 59 s, #3467 (queued behind it) 18 min 18 s, and #3412 (queued with
  nothing ahead of it) 10 min 43 s.
- **#3436 needed no refresh.** None of #3479, #3483, #3478 and #3475 changed the loader tag lines or the
  `portal-link-helpers.js` tag lines, so a trial merge of head `b87b21338` with each of their squash commits was clean;
  the merge with #3475's (`ffd30978d`) has tree `d90e2bda7`, which is the tree of #3436's own squash commit `b5fd16a0b`.
  Its queue run (49596761372) ended with 23 of 24 jobs green (all 16 required checks among them) and the optional
  "Mobile realtime suite (Chromium)" cancelled at 17:29:47, the second #3436 landed. `main` serves loader 317 on
  `dashboard.html` and `customer.html` (`photo-review.html` has no loader tag) and `portal-link-helpers.js` 11 on
  `dashboard.html`, `customer.html` and `photo-review.html`.
- **The Pro demo zero-network walk is green again.** #3479 (4 lines in the helper of
  `tests/record-tab-catchup-2026-12-10.test.js`, which now skips controls inside a closed "More details") fixed the two
  assertions that #3425 landed red (the 21:55 section of 14 Dec, below). The job, which is not one of the 16 required
  checks, concluded success on the queue runs of #3479 (job finished 17:04:13), #3478 (17:21:35), #3475 (17:29:46),
  #3436 (17:44:10) and #3465 (17:43:51). On #3483's run, 7 optional jobs, the walk among them, were skipped because that
  PR changes notes only, so a green run there says nothing about the walk. The runs of #3479 and #3478 show "cancelled"
  overall only because their optional mobile WebKit job was cancelled (as was the realtime suite on #3436's run); the
  rest of each run succeeded.
- **Deploys (read at 17:44 UTC, again at 18:40).** A push to `main` that changes `docs/`, `functions/`,
  `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `firebase.json` or the workflow file runs the Firebase
  deploy workflow (hosting first, then rules, storage and functions; the functions steps are skipped when no function
  input changed since the last successful functions deploy); the pushes of #3479 (tests only) and #3483 (notes only)
  ran none. Its concurrency group keeps one run going and replaces a pending one (`cancel-in-progress: false`).
  `958bb918e` (#3478) deployed (success, 17:06:04 to 17:16:20). `ffd30978d` (#3475, a `functions` dependency bump)
  began deploying at 17:30:30 and finished green at 18:09:09 (run 49600859682). The run for `b5fd16a0b` (#3436) was
  cancelled at 17:32:08 when the run for `0894f1d60` (49603551492, waiting at 17:44) replaced it; that run was itself
  cancelled at 17:58:24 when the run for `f05f755b2` (#3405) replaced it, and that one at 18:06:25 when the run for
  `5562c5b68` (#3467) replaced it: that is how the group works, not a failure. A deploy ships the whole tree, so
  #3436's code went out with the deploy of `5562c5b68` (run 49610730403, created 18:06:24): hosting was live at
  18:14:02 UTC, rules, indexes and storage succeeded, the Cloud Functions steps were skipped, "Verify live site
  matches main" passed and the run finished green at 18:19:25. #3436's phone checks mean something only after the
  deploy that carries it has succeeded, so they can be walked from 18:19:25 UTC. The push of #3412 (`2ce7d7dd6`)
  started run 49616995879 at 18:36:44; it was still running at 18:41.
- **Open PRs against `main`, read again at about 18:40 UTC** (`main` `2ce7d7dd6`; other sessions' PRs, only read with
  read-only trial merges, `git merge-tree --write-tree <main> <head>`; run it again before telling an owner, since
  heads move within minutes: #3422 and #3481 read as conflicts at 17:33 on older heads and as clean at 17:40 on newer
  ones, and #3412 conflicted at 17:40 and was clean from its new head `957eafa3c`, a merge of `main` made at 17:59:47).
  Clean: #3413, #3419, #3420, #3422, #3458, #3481 and #3484. Conflicting: #3464, #3474, #3476, #3477, #3480 and #3482
  (the tag lines in the CRM pages `dashboard.html` and `customer.html` for all six, and for some also
  `script-loader.js`, `documentation/INDEX.md`, tests or other files). #3422 and #3481 were in the merge queue at
  18:41, so the lists change as they land. At 17:40, against `0894f1d60`, #3412 and #3413 had conflicted in the
  Workout Coach files, `tests/ci-manifest.json` and, for #3412, one test; #3405 and #3467, which read clean then,
  have landed. Loader numbers on the heads: 289 (#3464), 300 (#3482) and 307 (#3480) are below `main`'s 317, so each
  needs a free number above 317 when it takes `main` in; 322 (#3474), 324 (#3476), 325 (#3477), 372 (#3481) and 373
  (#3422) are above it. `portal-link-helpers.js`: `main` is 11; #3482 writes 6 and changes the file, so it needs a
  number above 11.
- **#3467 landed at 18:06:22 UTC with a loader number that was already on `main`.** It changed 4 lines of
  `script-loader.js` and kept `?v=317` on `dashboard.html` and `customer.html`, so `main` (`5562c5b68`) serves new
  bytes under the tag #3436 put there at 17:29:47 (no deploy had carried 317 with the old bytes: the runs for
  `b5fd16a0b`, `0894f1d60` and `f05f755b2` were cancelled, and hosting first served 317 at 18:14:02, with the new
  bytes). #3484 (1 line of `script-loader.js`, a draft) writes `?v=317` too. A trial merge of either was clean, because
  both sides made the same edit to the two tag lines, so git raised nothing; but the repo's rule is that a changed file
  takes a new tag (`firebase.json` serves JS with `max-age=0, must-revalidate`, so browsers revalidate the file anyway;
  the rule and its test exist all the same). #3467 was added to the merge queue at 17:48:04 UTC, behind #3405, and
  landed at 18:06:22; #3484 is a draft and needs a number above 317 that no other open PR uses. CI cannot catch it
  (the asset-version test's bump-on-change check needs git history, which CI's shallow checkout lacks): run it
  locally on the PR after taking `main`. Item 3 of the NEXT note is the job of telling their owners.
- **Still waiting on Jo** (the per-PR questions are in the "Waiting on Jo" section below): walk the two-minute phone
  checks in the descriptions of #3424, #3427, #3432 and #3436 (the deploy that carries #3436 succeeded at 18:19:25 UTC
  on 15 Dec; none has been reported back as walked; this session has no phone); decide #3436's cost import (the
  84-entry cost book its dry run used no longer validates since #3466 added ten custom items, so a real run needs the
  complete 94-entry book, figures for the ten new items and Jo's OK in chat; the 17:50 section of 14 Dec, below, says
  why); and say yes or no to the small runner change in the `die()` offer (the 21:55 section of 14 Dec; still only
  an offer).

## Update 2026-12-15 (about 00:38 UTC, read again at 01:39, 02:00 and 03:28): #3461, #3468, #3469, #3470, #3471, #3473 and #3472 landed, #3436 was refreshed onto #3461, #3471, #3473 and #3472, and the 23:53 section was fact-checked

**Read at 00:38 UTC.** `main` was `92e9bc060` then (from 00:35:58 until 01:27:40). **#3461** (drop Yelp everywhere; stored Yelp reads as Other) was added to the
merge queue at 00:04:20 UTC and **landed at 00:28:41 UTC** (`f0298807d`); **#3468** (a test that catches contractor cost and
labor values in the public deploy bundles, CRM-016) was added behind it at 00:05:56 and **landed at 00:35:58 UTC**
(`92e9bc060`); their queue runs were 49425596141 and 49425825235. This session queued neither, and the queue was empty then.
**#3436 was still a draft and had not been queued; its head was then `7778433e1`**, pushed at about 00:33 UTC (it stayed
the head until 02:21:34), about 4½ minutes after #3461 landed (the three earlier pushes took 34 to 61 seconds; this one
was slower), and it merged cleanly with `92e9bc060`. The 23:50 reading "nothing is queued" in the section below was true then, was false while #3461
and #3468 were queued (00:04:20 to 00:35:58 UTC), was true again from 00:35:58 until #3469 was added at 01:16:09 UTC, and
was true again at 01:27:40, when #3469 landed and #3470, queued behind it since 01:17:48, was dropped.

**Read again at 01:39 UTC (later than the rest of this section; the readings below supersede it).** `main` was
`9a404eb33` from 01:27:40 until #3470 landed at 01:53:05 (#3471, #3473 and #3472 moved it again, at 02:21:13, 02:45:56
and 03:12:26): **#3469** (data corrections for 22 CRM records: a dry-run script and its output, not applied; another
session's PR, only read) was added to the merge queue at 01:16:09 UTC and **landed at 01:27:40 UTC**, 11 minutes 31
seconds later. It changes six files (`documentation/INDEX.md`, two notes, one script, `tests/ci-manifest.json` and one
test) and not the loader tag, and the queue was empty again then (it was not from 01:41:44 to 01:53:05, from 02:08:40
to 02:21:13, from 02:36:42 to 02:45:56 and from 03:01:50 to 03:12:26). **#3470** (CRM group 3, another session's ready
PR) was added at 01:17:48 and dropped at 01:27:40 when #3469 landed; its owner merged `main` into it at 01:28 ("INDEX
and ci-manifest: keep both lines"). It does not change the loader tag (300) and a trial merge with #3436's head (then
`7778433e1`) was clean, so it needed nothing from #3436 when it landed (01:53:05). The CI run on #3436's head `7778433e1` (49430105217, 00:33:14 to
01:02:32 UTC, first attempt, nothing re-run) finished with **all 16 required checks green (the last at 00:50:07 UTC)
and 26 of 27 checks green**; HTML validate (run 49430105269) passed at 00:34:36, and the one red is the non-required
Pro demo zero-network walk, at #3425's step "Run the record button on Catch up check". #3436 is still a draft with no
queue event, so it is ready for Jo to take out of draft and queue. A trial merge of its head with `9a404eb33` is clean
(tree `4a06ac2e2`, the same tree a trial merge with #3469's queue commit gave beforehand), so no push was made for
#3469; that tree was gated at 01:28 to 01:36 UTC: the 11 quick gates, smoke 4450 of 4450 and the whole node bucket
1371 of 1371 suites pass (start-up budget unchanged: 126 of 128 script tags, 15 of 16 KB blocking, 1333 of 1387 KB
shipped local script). Trial merges with `main` at 01:29: #3422 and #3481 merged cleanly (each merged `main` after
00:36: #3481 at about 00:50, #3422 by about 00:59); #3473 merged `main` at about 00:40 and was clean until #3469 added
a line to `documentation/INDEX.md`, which it conflicted on (and from 01:53:05 on `docs/pro/dashboard.html`) until its
push at 01:55:09 merged `main`; #3464, #3467, #3472, #3474, #3476 and #3477 conflicted on the two loader lines, as did
#3480 until its push at 01:36:06 merged `main` (#3472, #3474, #3476 and #3477 also on `documentation/INDEX.md` and the
D2D test line, #3477 on the field-wrap test too, #3467 on `script-loader.js`). The loader numbers read at 01:28 are
the ones read at 00:32; #3480 has written 307 since its push at 01:36:06, and #3473 wrote 307 too until it landed with
it.

**Read again at 02:00 UTC (the later readings below supersede it).** `main` was `8c834a466` from 01:53:05 until #3471
landed at 02:21:13: **#3470** (CRM group 3, another session's ready PR, ten files) was added to the merge queue again
at 01:41:44 UTC (its first stay, 01:17:48 to 01:27:40, ended when #3469 landed) and **landed at 01:53:05 UTC**, 11
minutes 21 seconds later, and the queue was empty again then. It does not change the loader tag, which stays 300 on
both pages. #3436's head was still `7778433e1` then (a draft, no queue event), and a trial merge of it with `8c834a466` is
clean (tree `0560e7d87`); that tree was gated on #3470's queue commit, which is the commit that landed, at 01:43 to
01:50 UTC: the 11 quick gates, smoke 4450 of 4450 and the whole node bucket 1372 of 1372 suites pass (start-up budget
unchanged: 126 of 128 script tags, 15 of 16 KB blocking, 1333 of 1387 KB shipped local script), so no push was made
for #3470 either. Trial merges with `main` at 02:00 (only read; none of these is this lane's PR): #3422, #3473 (head
`cc8feaac3`, pushed at 01:55:09 UTC with `8c834a466` merged in) and #3480 (head `bdb39c985`, pushed at 01:36:06) merged
cleanly then; **#3481 (head `84f275d99`, unchanged) merged cleanly with `9a404eb33` at 01:29 but conflicted with `main` on
`docs/pro/dashboard.html` (the `dashboard-load-status-banner.js` tag, which #3470 moved from 7 to 10 and #3481 writes
as 17) once #3470 landed at 01:53:05**; #3464, #3467, #3472, #3474, #3476 and #3477 conflicted on the same files as at
01:29. Loader numbers re-read at the same time: the same as at 00:32 except that #3480 then wrote 307 (it wrote 306
until its push at 01:36:06) and **#3473 wrote 307 too, so those two PRs (other sessions' drafts) collided with each
other on the cache-bust number and one of them needed another** (#3473 landed with it at 02:45:56, which left #3480
needing another); #3436's 311 was still unique then.

**Read again at 03:28 UTC (the latest reading in this section; re-read before relying on it).** `main` is `53c10fedc`:
**#3472** (CRM UI, CRM-036 to 047; another session's PR, ready since 02:11:57, 21 files) was added to the merge queue
at 03:01:50 UTC and **landed at 03:12:26 UTC**, 10 minutes 36 seconds later, and the queue is empty again. It is the
third PR in a row that changed the lines #3436 also changes, and the first to put `main`'s loader number above
#3436's: both CRM pages carry `script-loader.js?v=316` (`main` was 307 since #3473 landed at 02:45:56 and 300 before),
so #3436 was given a number of its own (bullet below); `portal-link-helpers.js` stays 10. #3436's head is `b87b21338`
(a draft, no queue event, pushed at 03:12:49 UTC) and contains `53c10fedc`. Trial merges of the nine other open PRs that change the
`script-loader.js` cache number with `main` at 03:28 (only read; none of these is this lane's PR): all nine conflict: #3422 (`8b1f28088`), #3467 (`962dd9ae7`),
#3481 (`84f275d99`) on both CRM pages and `docs/pro/js/script-loader.js`; #3464 (`0042f974b`) on both CRM pages; #3474
(`932399f44`) on both CRM pages, `docs/pro/js/script-loader.js` and `documentation/INDEX.md`; #3476 (`43257b99e`) on
both CRM pages, `docs/pro/js/script-loader.js`, `documentation/INDEX.md`,
`documentation/qa/crm-master-fix-2026-12-14/G6-ui.md` and `tests/ci-manifest.json`; #3477 (`57ff2bda5`) on both CRM
pages, `docs/pro/js/script-loader.js`, `documentation/INDEX.md` and
`tests/field-wrap-review-velocity-2026-10-16.test.js`; #3480 (`bdb39c985`) on both CRM pages,
`docs/pro/js/customer-bootstrap.module.js`, `docs/pro/js/customer-photo-report-generator.js` and
`docs/pro/js/script-loader.js`; #3482 (`f2f493b1c`) on both CRM pages, `docs/pro/js/lead-events.js`,
`docs/pro/js/portal-link-helpers.js`, `docs/pro/photo-review.html` and `tests/d2d-door-import-2026-10-16.test.js`.
Loader numbers re-read at the same time (the PRs that change `script-loader.js`): #3464 289, #3467 291, #3482 300,
#3480 307, #3436 317, #3474 322, #3476 324, #3477 325, #3481 372, #3422 373, against `main`'s 316; #3464, #3467, #3482
and #3480 (which write 289, 291, 300 and 307) are below it and need another number when they land, and #3436's 317 is
unique.

- **What the landings did to #3436.** #3461's commit writes loader tag 300 on both CRM pages and carries a D2D cache-bust
  pin edit of its own, so merging `main` into #3436 conflicted on the two loader lines (300 against 311) and on line 118 of
  `tests/d2d-door-import-2026-10-16.test.js` (its three-digit pattern against #3436's open-ended one);
  `docs/pro/js/script-loader.js` and `documentation/INDEX.md` merged on their own. Queued behind #3461, #3436 would have
  conflicted with it and probably been dropped, as #3443 and #3444 were when the entry ahead landed (their drop reasons
  were not read), so it was held back while #3461 was queued. The resolution is
  mechanical (keep 311; keep the open-ended pattern, which accepts everything the three-digit one does) and was done in
  advance, in a scratch worktree, as for #3442 to #3444: tree `b8f0f29f4`, the same 13 files as #3436's own change, gated
  00:09 to 00:16 UTC on #3461's queue group commit, which is the commit that landed (the 11 quick gates, smoke 4450 of 4450,
  the whole node bucket 1369 of 1369 suites; start-up budget unchanged: 126 of 128 script tags, 15 of 16 KB blocking, 1333
  of 1387 KB shipped local script). It was pushed as a fast-forward by full SHA (`3f62021eb` to `7778433e1`) when #3436 had
  no queue event at all. The CI run on it (49430105217, and HTML validate 49430105269) started at 00:33:14 UTC; the 16 green
  required checks of `3f62021eb` do not carry over to it.
- **#3468 landed about 7 minutes after #3461 and merges cleanly with the new head** (trial merge of `7778433e1` and
  `92e9bc060` at 00:36 UTC: tree `1e3322bae`, the tree gated beforehand at 1370 of 1370 suites, smoke 4450 of 4450 and the
  quick gates). No second push was made for it: the two files it shares with #3436 (`documentation/INDEX.md` and
  `tests/ci-manifest.json`) merge on their own, and a push would have restarted the CI run for nothing.
- **#3471 landed at 02:21:13 UTC and conflicted with #3436 on its three `portal-link-helpers.js` tag lines, so #3436
  was refreshed again.** #3471 (CRM group 4: the portal-link text and email ask before they send; the 14:40 section
  below foresaw it: "#3436 takes 11 if #3471 lands first") was added to the merge queue at 02:08:40 UTC and landed 12
  minutes 33 seconds later (queue run 49444298716, 02:08:58 to 02:23:29 UTC: 23 of 24 jobs green; the red one is the
  non-required Pro demo zero-network walk, which ended at 02:23:28, after the landing, and the last green job ended at
  02:20:42, 31 seconds before it). It sets `portal-link-helpers.js?v=` to 10 on `dashboard.html`, `customer.html` and
  `photo-review.html` (`main` carried 5), the same three lines that #3436 then set to 6, so a merge of #3436's head
  `7778433e1` with `main` conflicted on those three one-line hunks and on nothing else, and #3436, queued behind it,
  would probably have been dropped when it landed, as #3443 and #3444 were. It was not queued (it was first queued at 17:00:28 UTC on 15 Dec), and the
  merge was done in advance in a scratch worktree against #3471's queue commit, which is the commit that landed (tag
  11, the loader kept at 311: tree `10e45e74a`, the same 13 files as #3436's own change), and gated at 02:10 to 02:17
  UTC: the 11 quick gates, smoke 4450 of 4450 and the whole node bucket 1373 of 1373 suites pass (start-up budget: 126
  of 128 script tags, 15 of 16 KB blocking, 1334 of 1387 KB shipped local script, 1 KB more than before; no ceiling
  raised). It was pushed as a fast-forward by full SHA (`7778433e1` to `51897dcf4`) at 02:21:34 UTC, 21 seconds after
  the landing, with #3436 still a draft and no queue event. The CI run on it (49446075652) started at 02:21:39 UTC and
  finished at 02:36:00 UTC (first attempt, nothing re-run) with 26 of 27 checks green, all 16 required checks green
  (the last at 02:31:27 UTC) and HTML validate passed (run 49446075469); the non-required Pro demo zero-network walk
  is red, at #3425's step "Run the record button on Catch up check"; the 16 green required checks of `7778433e1` do
  not carry over.
- **#3473 landed at 02:45:56 UTC and conflicted with #3436 on its two loader-tag lines, so #3436 was refreshed once
  more.** #3473 (CRM P0 data fixes, CRM-001 to 015; another session's ready PR since 02:09:12, 40 files) was added to
  the merge queue at 02:11:25 UTC, behind #3471, was dropped at 02:21:13, the moment #3471 landed (the public timeline
  does not give the reason, and it was not read), and was added again at 02:36:42; it landed 9 minutes 14 seconds
  after that (queue run 49448225451, 02:37:00 to 02:49:37 UTC: 23 of 24 jobs green; the red one is the non-required
  Pro demo zero-network walk, which ended at 02:49:36, after the landing; the last green job, `Authed E2E (emulators,
  @audit)`, ended at 02:45:44, 12 seconds before it, where the three landings before it came 31 to 33 seconds after
  theirs). It sets `script-loader.js?v=` to 307 on `dashboard.html` and `customer.html` (`main` carried 300), the two
  lines #3436 then set to 311, so a merge of #3436's head `51897dcf4` with `main` conflicted on those two one-line hunks
  and on nothing else (`script-loader.js`, `documentation/INDEX.md` and `tests/ci-manifest.json` merged on their own).
  It also made line 118 of the D2D test the open-ended pattern that #3436 already carried, so that file dropped out of
  #3436's change: **against `main` #3436 changed 12 files, one fewer than before.** #3436, queued behind it, would
  probably have been dropped when it landed, so it was not queued (it was first queued at 17:00:28 UTC on 15 Dec); the merge was done in advance in a
  scratch worktree against #3473's queue commit, which is the commit that landed (loader kept at 311, above `main`'s
  new 307; `portal-link-helpers.js` still 11 against `main`'s 10: tree `45b79f315`), and gated at 02:40 to 02:47 UTC:
  the 11 quick gates, smoke 4450 of 4450 and the whole node bucket 1376 of 1376 suites pass (start-up budget: 126 of
  128 script tags, 15 of 16 KB blocking, 1342 of 1387 KB shipped local script, where `main` alone reads 1341 KB since
  #3473 landed and read 1334 KB before it; no ceiling raised). It was pushed as a fast-forward by full SHA
  (`51897dcf4` to `7755382f8`) at 02:47:38 UTC, 102 seconds after the landing, not 21 as for #3471: the node bucket
  was still running when #3473 landed (it ended at 02:47:18) and the push waited for it. The CI run on it
  (49449717428, and HTML validate 49449717436) started at 02:47:44 UTC and finished at 03:05:48 UTC (first attempt,
  nothing re-run) with 26 of 27 checks green, all 16 required checks green (the last at 02:59:18 UTC) and HTML
  validate passed (run 49449717436); the non-required Pro demo zero-network walk is red, at #3425's step "Run the
  record button on Catch up check"; the green required checks of `51897dcf4` do not carry over.
- **#3472 landed at 03:12:26 UTC and conflicted with #3436 on its two loader-tag lines, so #3436 was refreshed
  again.** #3472 (CRM UI, CRM-036 to 047; another session's PR, ready since 02:11:57 UTC, 21 files) was added to the
  merge queue at 03:01:50 UTC, 2 minutes 32 seconds after the last required check of #3436's previous head `7755382f8`
  had finished (02:59:18 UTC): that head was green, but queued behind #3472 it would have conflicted with `main` once
  #3472 landed. #3472 landed 10 minutes 36 seconds after it was added (queue run 49451697973, 03:02:08 to 03:14:31
  UTC: 23 of 24 jobs green; the red one is the non-required Pro demo zero-network walk, which ended at 03:14:31, after
  the landing; the last green job, `Authed E2E (emulators, @audit)`, ended at 03:12:02, 24 seconds before it). It sets
  `script-loader.js?v=` to 316 on `dashboard.html` and `customer.html` (`main` carried 307), the two lines #3436 then set
  to 311, so a merge of #3436's head `7755382f8` with `main` conflicted on those two one-line hunks and on nothing
  else (`docs/pro/js/script-loader.js`, `documentation/INDEX.md` and `tests/ci-manifest.json` merged on their own).
  #3436, queued behind it, would probably have been dropped when it landed, so it was not queued (it was first queued at 17:00:28 UTC on 15 Dec); the
  merge was done in advance in a scratch worktree against #3472's queue commit, which is the commit that landed (tree
  `015f9bfe3`): the loader tag moves to **317**, the lowest number above `main`'s 316 that no other open PR writes
  (the others write 289, 291, 300, 307, 322, 324, 325, 372 and 373), and `portal-link-helpers.js` stays 11 (`main`:
  10). It was gated at 03:04 to 03:11 UTC: the 11 quick gates, smoke 4450 of 4450 and the whole node bucket 1377 of
  1377 suites pass (start-up budget: customer page 126 of 128 script tags, 15 of 16 KB blocking, 1342 of 1387 KB
  shipped local script, where `main` alone reads 1341 KB, unchanged by #3472; no ceiling raised). It was pushed as a
  fast-forward by full SHA (`7755382f8` to `b87b21338`) at 03:12:49 UTC, 23 seconds after the landing: the gate had
  finished at 03:11:24, so the push did not wait for it. The CI run on it (49453158271, and HTML validate 49453158208)
  started at 03:12:54 UTC and finished at 03:26:50 UTC (first attempt, nothing re-run) with 26 of 27 checks green, all
  16 required checks green (the last at 03:23:50 UTC) and HTML validate passed; the non-required Pro demo zero-network
  walk is red, at #3425's step "Run the record button on Catch up check"; the green required checks of `7755382f8` do
  not carry over.
- **A notes-only PR gets the heavy CI jobs, and the red walk, once `main` has moved past its recorded base.** The
  `Change scope` job in `.github/workflows/ci.yml` pipes `git diff --name-only "$BASE" HEAD` into
  `scripts/ci-change-scope.js`, where `BASE` is the base commit that the PR recorded
  (`github.event.pull_request.base.sha`), not the current tip of `main`, and `HEAD` is the merge ref, so every landing
  after the PR was opened adds its files to the diff. The docs PR #3483 was opened at 02:03:35 UTC with base `8c834a466`:
  its first head (`78b7edd02`, 02:04 UTC) saw only its notes and skipped the optional jobs (the walk showed "skipped"),
  but after #3471, #3473 and #3472 had landed the same diff listed 63 paths, so on `4af4e86cc` (03:29 UTC) `Change
  scope` said docs-only=false and the heavy jobs ran, the non-required Pro demo zero-network walk among them, which
  failed at #3425's step, as it does on `main`. The merge ref differs from `main` by the three notes files only, and the
  required checks were green. One comment on #3483 says this (03:44 UTC); the workflow was not changed.
- **#3461's pin edit corrects the sections below.** They said #3461 does not carry the D2D pin fix and will fail "Unit
  suites (manifest)" at 300. That was true of its head `76f1ecf8d` (the check failed at 21:15 UTC) and wrong
  afterwards: its commit `fd91ebfe9` (22:02:46 UTC, "widen loader pins past v=299") widened line 118 to 208 to 999,
  and "Unit suites (manifest)" passed at loader 300 on `aad7dcc53` (22:50:37), on `5e3d73a46` (23:58:46) and in
  #3461's queue run (00:16:12). From #3461's landing (00:28:41) until #3473 landed (02:45:56) `main`'s line was
  #3461's three-digit one (208 to 999); #3473 made it the open-ended pattern, so `main`'s line and #3436's are the
  same since then. A trial merge at 00:36 UTC showed the open-ended group (#3472, #3473, #3474, #3476, #3477)
  conflicting with `main` on that line, as #3436 did (#3473 merged `main` at about 00:40 and no longer does); the
  resolution is one line, keep the open-ended pattern, which accepts everything the three-digit one does. #3480 had
  the old narrow line but did not change it, and its push at 01:36:06 merged `main`'s wider one. All of these PRs, and
  #3422, #3464, #3467 and #3481, also conflicted with `main` on the two loader tag lines at 00:36 (any PR that changes
  them does after a landing; #3473, #3481 and #3422 merged `main` at about 00:40, 00:50 and 00:59 and no longer do),
  #3467 on `script-loader.js` itself and #3477 on `tests/field-wrap-review-velocity-2026-10-16.test.js`. Each is
  another session's PR and was only read.
- **The second session's PR is #3481** (draft, opened 00:03:32 UTC, branch `claude/estimate-customer-link-1781000016`, 37
  files; read at 00:09): loader 372 on both CRM pages, `estimate-crm-ops.js` 9 (#3436: 311 and 4), and the three-digit pin
  edit, so it does not need #3436 for the pin (the 23:53 section guessed it might). It also changes `duplicateEstimateAction` in
  `docs/pro/js/estimate-crm-ops.js`, the function #3436 gives a double-tap guard, so a trial merge of the two conflicts
  there, in `script-loader.js` (the `estimate-crm-ops.js` entry) and on the two loader tag lines (and, until #3481 merged
  `main` at about 00:50, on the test line): whichever lands second needs a hand merge in that file. #3436 is the smaller
  PR (13 files against 37 at 00:09; 12 against 37 since #3473 landed at 02:45:56); both were drafts then. #3436 landed first, at 17:29:47 UTC on 15 Dec, so it never needed a number above 373; #3481
  left draft at 17:34:16 and was in the merge queue at 18:41.
  Nothing was sent to that session and nothing on its PR or branch was touched.
- **Open-PR loader numbers, read 00:32 UTC** (`main` was 300 then, from #3461's landing at 00:28:41 until #3473's at
  02:45:56; it was 316 from #3472's landing at 03:12:26 until #3436 landed at 17:29:47, and is 317 since): 306 #3480, 307 #3473, 311 #3436, 316 #3472, 322 #3474, 324
  #3476, 325 #3477, 372 #3481, 373 #3422 (it read 296 at 23:41); #3464 (289) and #3467 (291) are below `main`'s. Most
  have not moved for hours, but one can move within minutes (#3480 read 299 at 23:10, 300 at 23:41, 305 at 00:05 and
  306 at 00:17 and 00:32; #3422 went from 296 to 373 at 00:05), so re-run the scan (`git fetch origin main
  '+refs/pull/*/head:refs/remotes/pr/*'`, then each PR's two CRM pages) right before any push.
- **Fact-check of the 23:53 section.** A read-only workflow (two agents, 79 checks of the new text against GitHub, git and
  the gate logs) found it right on the landings, squash commits, loader tags, queue timelines and durations, the three heads'
  parents and trees, the 24 against 26 jobs and the CI results of the three queue runs and the PR heads, and wrong or stale
  in the places this update and the inline corrections fix: the pin claim about #3461 (above); "the other four shards" (it
  is the other six Authed E2E jobs, four of them required); "still going at 23:50" (the run on `3f62021eb` finished at
  23:55:39 UTC, 26 of 27 green, all 16 required checks green by 23:51:51, only the Pro demo walk red, at #3425's step);
  "nothing is queued" (a 23:50 reading); "a minute or less" (the pushes came 61, 36 and 34 seconds after the landings); two
  internal pointers (the hold sentence in the NEXT note's item 1 is not its last, and the `die()` offer sits in the 21:55
  update's bullet on the failing file's output, not in its last bullet); and the loader numbers, which moved. What this
  session says about its own acts (it queued, merged and approved nothing, wrote no production data and ran no script with
  `--apply` or `--yes`), who opened #3442 to #3444 (two other sessions) and the 23:17 message are chat-sourced or sit behind
  the one shared GitHub login, so GitHub cannot confirm them; what it can show is consistent (no queue event on #3436, no
  review on any of the four PRs, no force-push).
- **Fact-check of this section, the lane note and #3436's description** (a second read-only workflow, 00:42 to 01:38
  UTC: two checkers and two verifiers who tried to refute every wrong verdict). Of 135 entries in the two notes, 97
  were confirmed, 18 could not be checked on GitHub (acts of this session, chat messages and who clicked what, which
  all sit behind the one shared login and are consistent with what GitHub shows), 9 were present-tense sentences that
  had gone stale and 11 were judged wrong, of which the verifiers upheld 10; the 11th ("34 to 62 seconds") depends on
  the clock used (on the activity feed the pushes came 62, 36 and 34 seconds after `main`'s ref update; the
  `referenced` events that these notes take the push times from, 22:38:35, 23:10:35 and 23:41:41, came 61, 36 and 34
  seconds after the PRs' merged times), and the notes and the description now give the range from the PR's merged time
  as 34 to 61 seconds. Every upheld item is corrected in place in the commit that adds this bullet. Of 68 entries in
  #3436's description, 54 were confirmed, 4 could not be checked, 8 were flagged as gone stale and 2 as wrong, of
  which the verifiers upheld 7 (6 stale and 1 wrong: one said the HTML validate run was still queued at 00:35; it had
  passed at 00:34:36); those 7 were corrected on the PR at 01:03 and 01:25 UTC. Worth knowing for the next check: `gh
  api repos/<owner>/<repo>/activity` lists every push to a branch and every `main` ref update (`merge_queue_merge`) to
  the second, one second before the PR's merged event, while the repository `/events` feed leaves recent pushes out; a
  `referenced` event on a PR that a pushed merge message names also gives the push time; GitHub starts no pull-request
  workflow on a PR that conflicts with `main`, so for such a PR use the commit's check-suite creation time; the
  queue's group commit is dated when it is built, while `merged_at` is the landing; and the queue lands before the
  non-required jobs of its run finish, between 12 and 33 seconds after the last green job (#3469: 01:27:07 then
  01:27:40; #3470: 01:52:32 then 01:53:05; #3471: 02:20:42 then 02:21:13; #3473: 02:45:44 then 02:45:56; #3472:
  03:12:02 then 03:12:26), so `issues/<n>/events` shows the landing itself as `removed_from_merge_queue`, an event
  that is not always a drop (compare it with `merged`).
- **Third fact-check (the 01:39 and 02:00 text, the lane note's matching paragraphs and #3436's description).** A
  third read-only workflow (01:42 to 02:43 UTC: two checkers and two verifiers who tried to refute every wrong
  verdict) checked 103 claims in the lines that the commit before the 02:00 one added or changed, and 61 entries of
  #3436's description, against GitHub, git and the gate logs. Notes: 76 confirmed, 7 could not be checked on GitHub
  (acts of this session, chat messages and body-edit times, all consistent with what GitHub shows), 14 had gone stale
  and 6 were wrong; the verifiers upheld 19 of those 20 and overturned one (the 01:28:55 loader scan that the notes
  cite is real, so it stays). What they upheld: present-tense sentences about `main`, the queue and #3436's CI that
  the later landings made false (at their reading, 02:38 to 02:39 UTC, the queue had not been empty from 01:41:44 to
  01:53:05, from 02:08:40 to 02:21:13 and from 02:36:42 on, and `main` had moved at 01:53:05 and 02:21:13; it moved
  again at 02:45:56 and 03:12:26, after they had finished, and the queue was also not empty from 03:01:50 to
  03:12:26); three conflict lists (#3481 on `dashboard.html` once #3470 landed, #3473 on `documentation/INDEX.md` and
  then `dashboard.html` until its push at 01:55:09, #3480 clean since its push at 01:36:06); the span of the second
  workflow (00:42 to 01:38) and the clock behind "62, 36 and 34 seconds"; the time of the second description fix
  (01:25, not 01:27); the count of the second round's upheld description items (7 of 10 flagged); and the D2D pin
  sentence of the 23:53 section, which was true only at 23:50 (the pin accepted 208 to 299 then). Every upheld item is
  corrected in place in the commit that adds this bullet. Description: 54 confirmed, 5 could not be checked, 2 stale
  (a sentence that gave `main` as `9a404eb33` and one about #3480's head) and none wrong; both were already corrected
  on the PR at 01:57 and 02:13 UTC. What the checks cannot see is unchanged: the acts of this session and the chat
  messages sit behind the one shared GitHub login.
- **Fourth fact-check (the text added between 02:00 and 03:28 UTC, #3436's description since 01:58 and #3483's
  description).** A fourth read-only workflow (03:31 to 04:43 UTC: two checkers and two verifiers who tried to refute
  every wrong verdict) checked 139 claims in the lines that the 03:28 commit (`4af4e86cc`) added or changed and 129
  entries of the two descriptions (with the INDEX line that #3483 changes), against GitHub, git and the gate logs.
  Notes: 113 confirmed, 9 could not be checked on GitHub (acts of this session, chat messages and body-edit times), 14
  had gone stale and 3 were wrong; the verifiers upheld 15 of those 17 and overturned two (both sentences were right
  as written; one got a clearer wording anyway). Descriptions and INDEX line: 107 confirmed, 10 could not be checked, 4
  stale and 8 wrong; the verifiers upheld 11 of those 12 (five on #3436's description, five on #3483's and one on the
  INDEX line) and overturned one (a start-up budget figure that was right). What they upheld: present-tense sentences
  about `main`, the queue and #3436's head that later landings had made false; "ready to queue" for a PR that is still
  a draft (it is ready once Jo takes it out of draft); the list of landed PRs in #3483's description, which left out
  #3435 and #3423; "each landing" for #3436's refreshes (11 of the 18 landings from #3435 on needed one, pushed 21 to 266
  seconds after them, and #3423's was pushed while its node bucket was still running); the "first round" label in
  #3483's description (its first commit already carried the corrections of an earlier fact-check); the scope of the
  03:28 trial-merge list (the nine other PRs that change the loader number, not every open PR); #3436's file count (12
  since #3473 landed, 13 before); and a parenthetical of the third round's bullet that looked ahead of the readings it
  describes. Every upheld item is corrected in place: the notes and the INDEX line in the commit that adds this bullet,
  the two descriptions on their PRs (#3436's at 04:44 UTC, #3483's right after this commit's push).
- **The night hold has less support than it had.** The rule (no queue run between 23:30 and 00:10 UTC) came from
  `inbox-layout` (@shard2) failing every run that reached the window on 10 Dec. On 14 Dec `Authed E2E (@shard2)` passed on
  `3f62021eb` (23:42:13 to 23:53:46, entirely inside the window), on #3461's `5e3d73a46` (pushed 23:49) and on `3cbe4053b`
  while crossing the window's start (23:11:12 to 23:32:32); #3444's queue run (a queue run has no @shard2) also had all its
  required checks green. The window has closed by the clock (00:10 UTC); none of this proves that a run crossing midnight
  is safe.
- **A slip of this session, found at 00:23 UTC.** Bare `@shard3` and `@gauntlet` (CI job labels) in #3436's description
  were taken for mentions of two GitHub accounts with those names: the timeline shows `mentioned` and `subscribed` for them at
  22:59:46 and 23:57:34 UTC. The labels were wrapped in backticks at 00:23:58 UTC and both accounts show `unsubscribed`; the
  notifications already sent cannot be recalled. Write such labels in backticks in every PR or issue text.
- **Still true:** the "Still true" bullet of the 23:53 section below, and the open offer to Jo about the runner's `die()`
  calls, which has not been answered.

Where this section and the 23:53 one disagree, this one wins.

## Update 2026-12-14 (about 23:53 UTC): #3442, #3443 and #3444 are on `main`, and #3436 was refreshed onto each of them

Landed through the merge queue since the 21:55 update below, all three opened by other sessions: **#3442** at 22:37:34
UTC (squash `93b77ccec`, loader tag 297), **#3443** at 23:09:59 (`6c71192ee`, loader tag 298) and **#3444** at
23:41:07 (`f3228425d`, loader tag 299). Left: **#3436**, a draft, refreshed onto each landing and then at head
`3f62021eb` (loader 311, pushed 23:41:41 UTC, 34 seconds after #3444 landed; the head has been `7778433e1` since 00:33
UTC, `51897dcf4` since 02:21:34, `7755382f8` since 02:47:38 and `b87b21338` since 03:12:49, with loader 317, see the
15 Dec section above); the CI run on it (49421896653, 23:41:47 to 23:55:39 UTC) finished 26 of 27 green: all 16
required checks were green by 23:51:51 and the only red was the non-required Pro demo walk, at #3425's step. This
session queued, merged and approved nothing, wrote no production data and ran no script with `--apply` or `--yes`.
**Read at 23:50 UTC:** `main` was `f3228425d` and nothing was queued (the queue was not empty from 00:04:20 to
00:35:58, from 01:16:09 to 01:27:40, from 01:41:44 to 01:53:05, from 02:08:40 to 02:21:13, from 02:36:42 to 02:45:56
and from 03:01:50 to 03:12:26, and `main` changed at 00:28:41, 00:35:58, 01:27:40, 01:53:05, 02:21:13, 02:45:56 and
03:12:26: see the 15 Dec section above), and #3436 was not queued then (it was first queued at 17:00:28 UTC on 15 Dec). Re-read `main` and the queue
before relying on the numbers in this section.

| PR | Queue (14 Dec, UTC) | Landed | Squash on `main` | Loader tag |
|---|---|---|---|---|
| #3442 | added 22:17 | 22:37:34 | `93b77ccec` | 297 |
| #3443 | added 22:18, dropped 22:37, added 22:51 | 23:09:59 | `6c71192ee` | 298 |
| #3444 | added 22:20, dropped 22:37, added 23:02, dropped 23:09, added 23:30 | 23:41:07 | `f3228425d` | 299 |
| #3436 (draft) | not queued | not yet | not yet | 311 (head `3f62021eb` at 23:50; `7778433e1` from 00:33; `51897dcf4` from 02:21:34; `7755382f8` from 02:47:38; 317 with `b87b21338` from 03:12:49) |

- **The drops came at the moment the entry ahead landed, as in the 21:55 update.** #3443 and #3444 were added at 22:18:56
  and 22:20:38, behind #3442, and both were dropped at 22:37:34, the second #3442 landed; #3444, added again at 23:02:09
  behind #3443, was dropped again at 23:09:59, when #3443 landed. The three PRs each rewrite the same two loader tag lines
  (297, 298, 299), so none can share a group with the one ahead; the public timeline shows the drops but not their reasons,
  which were not read. The last attempts took 18 minutes 25 seconds (#3443, added 22:51:34) and 10 minutes 30 seconds
  (#3444, added 23:30:37) from adding to landing; #3442 took 20 minutes 18 seconds.
- **Each landing was pre-staged against, and `main` was exactly the commit that had been staged against, all three
  times.** #3436's refresh was merged in advance against the queue's commit (`gh-readonly-queue/main/pr-<n>-<main
  sha>`), gated (the quick gates, smoke 4450, the whole node bucket: 1362, 1364 and 1369 of the same number of suites)
  and pushed by full SHA as a fast-forward 61, 36 and 34 seconds after each landing: `dea6e5dc3` at 22:38:35 (after
  #3442), `3cbe4053b` at 23:10:35 (after #3443) and `3f62021eb` at 23:41:41 (after #3444). Only the loader tag lines
  conflicted each time (311 kept); `script-loader.js`, `documentation/INDEX.md` and `tests/ci-manifest.json` merged on
  their own. #3436 was not queued at any of the three pushes.
- **CI on the refreshed heads.** `dea6e5dc3` (run 49410850684, 22:38 to 22:58): 25 of 27 checks green. The required Authed
  E2E (@gauntlet) job failed at its step "Install test deps" (`npm install` exited 254 after 10 seconds, before any test
  ran, while the other six Authed E2E jobs, four of them required, passed that step in the same run), which looks like a
  runner fault; it was not re-run,
  because the next refresh restarted every check. The non-required Pro demo zero-network walk failed at #3425's step "Run
  the record button on Catch up check". `3cbe4053b` (run 49416586017, 23:10 to 23:32): 26 of 27 green; all 16 required
  checks were green by 23:24, and the only red was the walk at the same step. Authed E2E (@shard2), not required, ran 23:11
  to 23:32 and passed.
- **Queue runs, and the night hold.** #3442's queue run (49406891944, 22:17:34 to 22:37:01) and #3443's (49413237845,
  22:51:52 to 23:14:22) each ended red only in the walk (23 of 24 jobs green, the walk failing at the step #3425 added), and
  both PRs landed (#3443 while its walk was still running; the walk ended 23:14:21). #3444's run (49420091769) started at 23:30:56, inside the 23:30 to 00:10 UTC hold of the evening-runs
  paragraph below: its required checks were all green when it landed at 23:41:07, and its walk, still running at the landing, was red at the same step
  (the walk ended 23:43:58, the run 23:43:59). That is one thin data point: a queue run builds 24 jobs, without Authed E2E (@shard2) and (@shard3),
  and the walk did not cross midnight, so the hold stayed until a run had covered more of the window. #3436's run on
  `3f62021eb` included @shard2 from 23:42 and it passed (23:42:13 to 23:53:46); see the 15 Dec section above.
- **Open-PR loader numbers, read 23:41 UTC** (`main` was 299 then; restamped at 00:32 UTC in the 15 Dec section above; most have not moved for hours, but one can
  move within minutes): 296 #3422 (373 by 00:17), 300 #3461 and #3480 (#3480 read 306 at 00:17), 307 #3473, 311 #3436,
  316 #3472, 322 #3474, 324 #3476, 325 #3477. #3464 writes 289, #3467 writes 291 and #3422 wrote 296, all below `main`'s,
  so each needed a free number above 299 when it lands. **#3480 (then head `29d8d22af`) does not carry the D2D cache-bust
  pin fix** (`tests/d2d-door-import-2026-10-16.test.js` accepts 208 to 299 only), so above 299 it fails "Unit suites
  (manifest)" the way #3436's earlier head did; #3436, #3472, #3473, #3474, #3476 and #3477 carry the open-ended fix.
  **Correction (found by the fact-check): #3461 carries a pin fix of its own** (three digits, 208 to 999, commit
  `fd91ebfe9` of 22:02 UTC), so this bullet's first version, which said #3461 fails at 300, was wrong for its head
  `aad7dcc53`.
- **A second session's heads-up (second-hand; its branch was not pushed at 23:50 UTC; it became #3481 at 00:03 UTC,
  see the 15 Dec section above):** at 23:17 UTC the estimate-customer-link session said it will open a draft PR a
  little after 00:00 UTC that sets `script-loader.js` to 372 on both CRM pages and `estimate-crm-ops.js` to 9 inside
  the loader (#3436 writes 311 and 4). `main`'s D2D pin accepted 208 to 299 only then (since #3461 landed at 00:28:41
  it accepted 208 to 999, and since #3473 landed at 02:45:56 it accepts any number from 208 up), so that PR's "Unit
  suites (manifest)" failed unless #3436 landed first or it carried the pin fix (it does carry one, of three digits,
  so it passes at 372); if it lands first, #3436 takes a number above 372 (373 is #3422's), and above 9 for
  `estimate-crm-ops.js`. Nothing was sent back (a message to another session needs Jo's approval).
- **Still true:** the last bullet of the 21:55 update (the cost import is a dry run only, no phone check has been reported
  back as walked, a credit cannot be typed in #3427 on an iPhone's decimal keypad, and #3436's estimate-hub "⎘ Copy" button
  is not guarded) and, from that update's earlier bullet on why the failing file's output is not in the log, the runner's
  `die()` change, which is still only an offer.

Where this section and the 21:55 one disagree about these PRs, this one wins.

## Update 2026-12-14 (about 21:55 UTC): #3427, #3432 and four other PRs are on `main`, and #3436 is the last PR of this lane

Landed through the merge queue since the 17:50 update below: **#3427** at 18:40:40 UTC (squash `e6d4984a9`, loader tag 294)
and **#3432** at 19:53:15 UTC (squash `4b0d2f464`, loader tag 295), then four PRs that other sessions opened: **#3438** at
20:48:58 (`5d2c4acf6`), **#3434** at 20:54:51 (`f2d37c8c0`), **#3431** at 21:01:21 (`bdfccc8b0`) and **#3425** at 21:15:55
(`31a45a5ff`); none of the four changed the loader tag. Left: **#3436**, a draft, refreshed onto #3438's `5d2c4acf6` as
`67ec1369b` at 20:50:02 UTC, 64 seconds after #3438 landed (loader 311); CI on that head: all 27 checks green (run
49389547067, finished 21:45 UTC), and its merge with `31a45a5ff` is clean and its merged tree passed the quick gates, smoke and the whole node bucket (1360 of 1360 suites). This session queued, merged and
approved nothing, wrote no production data and ran no script with `--apply` or `--yes`. **Read as of about 21:55 UTC:**
`main` is `31a45a5ff`, nothing is queued, and #3436 is not queued. Re-read `main` and the queue before relying on the
numbers in this section.

| PR | Queue (14 Dec, UTC) | Landed | Squash on `main` | Loader tag |
|---|---|---|---|---|
| #3427 | added 16:37, dropped 16:55 (`MERGE_CONFLICT`), added 17:21, dropped 17:45 (`MERGE_CONFLICT`), added 18:04 | 18:40:40 | `e6d4984a9` | 294 |
| #3432 | added 17:23, dropped 17:45 (`MERGE_CONFLICT`), added 18:10, dropped 18:40 (`MERGE_CONFLICT`), added 19:01, dropped 19:20 (`CI_FAILURE`), added 19:29 | 19:53:15 | `4b0d2f464` | 295 |
| #3438 | added 19:08, dropped 19:20, added 19:30, dropped 19:53, added 20:21 | 20:48:58 | `5d2c4acf6` | 295 (unchanged) |
| #3434 | added 19:10, dropped 19:20, added 19:37, dropped 19:53, added 20:22 | 20:54:51 | `f2d37c8c0` | 295 (unchanged) |
| #3431 | added 20:24 | 21:01:21 | `bdfccc8b0` | 295 (unchanged) |
| #3425 | added 20:56 | 21:15:55 | `31a45a5ff` | 295 (unchanged) |
| #3436 (draft) | not queued | not yet | not yet | 311 (head `67ec1369b`) |

The drop reasons of #3427 and #3432 come from GitHub's dequeue notices; the public timeline shows the drop but not the
reason. Each of those drops came at the moment the entry ahead landed (16:55, 17:45, 18:40) or the PR's own group failed
(19:20). #3438 and #3434 were dropped at 19:20:22 and 19:53:15, the same two moments as #3432 (its group failing, then its
landing); their reasons were not read.

- **The group commit is what lands, and `main` was exactly the commit that had been staged against, all three times.** For each
  landing the next PR's refresh was merged in advance against the queue's commit (fetch
  `gh-readonly-queue/main/pr-<n>-<main sha>`), gated (the quick gates, smoke 4450, the whole node bucket) and pushed by full
  SHA as a fast-forward 13 to 64 seconds after `main` moved (#3432 at 18:40:53 after #3427, #3436 at 19:53:38 after #3432,
  #3436 again at 20:50:02 after #3438). The gated commits (`81ea660cd`, `916ba385d`) are not the pushed ones (`88c74394f`,
  `c66c73040`): each push redid the merge against the commit that actually landed, on an identical tree, so the gate
  results carried over; the third push (`67ec1369b`) is the very commit that was gated (that run finished at 20:40 UTC), because #3438's group commit was the commit that landed. When nothing is queued
  ahead of a PR and its head already contains `main`, its group commit has the same tree as the PR head, so a re-queue of an
  unchanged PR gets a commit with the same tree. A merge staged against an old group commit is re-merged against the new
  one: the tree is the same, but the merge commit itself is redone, because its second parent names the old commit.
- **Of the checks, only the ruleset's 16 required ones decide a merge, and a merge conflict with the entry ahead also drops
  a PR** (ruleset "main merge queue (2026-10-04)": squash, groups of 1 to 3 entries built and merged together (ALLGREEN),
  360 minutes for the checks): Smoke tests, Unit suites (manifest), Site integrity, Node syntax
  check, Secret scan, Firestore rules tests, Functions parse + dep install, the five Authed E2E shards (@shard1, @engines,
  @audit, @gauntlet, @stranger), Public-surface E2E (hosting emulator), Visual regression (public pro pages), E-sign suites
  (Chromium) and Referral trigger tests. The Pro demo walk, mobile WebKit, mobile realtime, brand-token, rendered QC,
  dependency audit and the Auth/Firestore emulator suites job are not required: #3427 landed at 18:40:40 while its queue run went
  on until 18:50:47, and its Firebase deploy finished at 18:48.
- **Three entries added within 2 minutes 13 seconds of each other were built stacked and landed one at a time, and so was a
  fourth.** #3438, #3434 and #3431 were added at 20:21:54, 20:22:27 and 20:24:07 UTC. Each got its own group commit on
  top of the one ahead (`5d2c4acf6`, then `f2d37c8c0`, then `bdfccc8b0`; `main`'s first-parent history is that chain, and
  #3425's `31a45a5ff`, added 20:56:19, sits on `bdfccc8b0`) and its own "CI" run (49383919513, 49384030724, 49384353995,
  and 49390839574 for #3425). They landed at 20:48:58, 20:54:51, 21:01:21 and 21:15:55, about 20 to 37 minutes after being
  added (the shortest, #3425, 19 minutes 36 seconds), and each landed while its own run was still going (the runs ended at 21:06:05, 21:06:09, 21:13:04 and 21:23:00).
  These four do not show whether an entry waits for the one ahead to land or only for its own required checks; they
  landed in queue order.
- **Two of those four queue runs ended red, both only in the Pro demo zero-network walk (not a required check), and both
  PRs landed.** On #3434's group (`f2d37c8c0`, run 49384030724) the walk's second pass, the one on the minified build, ended 125 passed,
  2 failed (the plain pass had passed 126 of 126): on the AI Usage page the "30 Days" range button took no click because
  `div#nbd-loader` was on top of it, and "it shows the sample month" failed with it. This is probably a timing race: the
  same job passed on #3431's group run, which contains #3434, and on #3436's head run. On #3425's group (`31a45a5ff`, run 49390839574) the job failed at the step
  #3425 added, "Run the record button on Catch up check" (`tests/record-tab-catchup-2026-12-10.test.js`, 11 passed, 2
  failed: "390 px: its last control ends above the bottom nav and takes a tap" and "390 px: in the sample account the
  last control is still clear of the nav and the strip", both with `reachable: false` and a negative `gapToNav`, -752 and -628). The same
  two failed with the same numbers in #3425's own pull-request run (49382888171), so it landed with that step red and
  **`main` now carries it**: the walk is expected to be red on every later PR's queue run, #3436's included, until the
  check or the layout is fixed. It blocks nothing and is not part of this lane's change; the PR's owner is the first
  session.
  **Fixed on 15 Dec:** #3479 (4 lines in the test helper) landed at 16:45:11 UTC, and the job has passed on the five
  queue runs that ran it since (the 17:45 section at the top).
- **#3436 and #3438 together failed a suite that neither fails alone, so #3436's head was changed before it moved.** The
  rehearsed merge of #3436's `c66c73040` with #3438's group commit `5d2c4acf6` ran the whole node bucket at 1359 of 1360:
  `portal-preview-not-a-view-2026-12-10.test.js` (new in #3438) loads `portal-link-helpers.js` in a vm with a fake
  `document` that has no `head`, and #3436's share bar (`_loadShareBanner`, called from `_openPreviewModal`) appends its
  script to `document.head`. The fix is in #3436's head `67ec1369b`: the call is wrapped in `try { ... } catch (_) { }`
  because the share bar is an extra and the preview opens without it, and
  `portal-preview-unshared-estimate-2026-12-10.test.js` gained three checks (no `document.head`; a head whose
  `appendChild` throws; the normal path asks for exactly one `portal-preview-share.js?v=<n>` script), the first two red
  before the fix. The whole node bucket then passed 1360 of 1360 on three rehearsed trees (#3438's group commit, #3434's,
  and the stack tip `bdfccc8b0`) and, with #3425 landed, on a fourth (`31a45a5ff` with `67ec1369b` merged in, tree `a56aea57b`); CI on the pushed head: 27 of 27
  (run 49389547067). A clean textual merge of two PRs does not show that their tests agree; only running the node bucket
  on the merged tree did.
- **#3432's first queue attempt failed on a test file that is not its own, and the same files then passed.** At 19:19:52 UTC
  "Unit suites (manifest)" failed and the queue dropped the PR with `CI_FAILURE` 30 seconds later (19:20:22). Nine of the 16
  required checks had finished by then; the other six passed between 19:20 and 19:27. The failing file was
  `opp-shortlist-callable-2026-11-04.test.js` only (the Thumbtack opportunities callable; #3432 changes none of the functions
  code or rules it tests, and the one file they share is `tests/ci-manifest.json`, where #3432 adds six unrelated test names).
  The group commit `8fd73b5bb` had exactly the PR head's tree, and that head had passed the same check in CI (27 of 27
  checks, run 49363170085). The file passes locally on that tree (70 of 70 checks, 150 runs in a row, plus one run with
  `CI=true GITHUB_ACTIONS=true`, and under 607 fake wall-clock times: every minute from 19:00 to 19:30 UTC, then every 10
  minutes over four days), and the whole node bucket passed there (1356 of 1356). The PR was queued again at 19:29; the new
  group commit `4b0d2f464` had the same tree, its "Unit suites (manifest)" job took 7 minutes and passed, and the PR
  landed at 19:53:15. **The cause of the first red result was not found.** Nothing was changed in the PR between the two
  attempts. The lesson for a red queue result on a file the PR does not touch: compare the group commit's tree with the PR
  head's (`git diff` between them is empty), see which required check failed, and re-queue; a second red result on the same
  file should be treated as real (the first one was never explained).
- **Why the failing file's own output is not in the log (most likely).** A red "Unit suites (manifest)" job log keeps only
  the first 442 of the 1,356 suite blocks. `scripts/run-test-manifest.js` prints one `::group::` block per suite to stdout
  and then `die()` calls `process.exit(1)`, which drops whatever is still queued on the pipe, the `::error::` annotations
  included. The failing file was number 581 in that bucket. Reproduced with a stand-alone script and a slow pipe reader (not
  with the runner itself): `process.exit(1)` kept 770 of 300,000 lines, `process.exitCode = 1` kept all of them. The
  `FAILED: <files>` line at the end of the log is complete and names every failed file; only the reason is lost. `die()` has
  eight callers and six of them are guards that rely on stopping at once, so the change would be to the last two (the
  `die()` calls on the final lines, which run after all output is printed): set `process.exitCode = 1` there and let the
  script end. That change is **not made** (the runner is outside this lane; it was offered to Jo as a separate small PR and
  has not been answered).
- **Open-PR loader numbers, read 21:53 UTC** (`main` is 295, and the four landings above left it there): 296 #3422, 297 to
  299 #3442 to #3444, 300 #3461, 307 #3473, 311 #3436, 316 #3472, 322 #3474, 324 #3476, 325 #3477. #3464 writes 289 and
  #3467 writes 291, both below `main`'s 295, so each needs a free number above it when it lands. **#3461 (300, head
  `76f1ecf8d`) does not carry the D2D cache-bust pin fix** (true of that head only: its commit `fd91ebfe9` widened the pin at
  22:02 UTC; see the 15 Dec section)
  (`tests/d2d-door-import-2026-10-16.test.js` accepts 208 to 299 only), so it will fail "Unit suites (manifest)" the way
  #3436's earlier head did; #3436, #3472, #3473, #3474, #3476 and #3477 carry the fix.
- **Still true:** #3436's cost import is a dry run only (a real run needs the complete 94-entry book, and the ten new items
  need figures from Jo); none of the phone checks in the descriptions of #3427, #3432 or #3436 has been reported back as
  walked (this session has no phone; two minutes each); by how iOS lays out its decimal keypad a credit cannot be typed in
  #3427 (not tried on a phone), and #3436's estimate-hub "⎘ Copy" button is not guarded.

Where this section and the 17:50 one disagree about these three PRs, this one wins.

## Update 2026-12-14 (about 17:50 UTC): `main` is `44f0d489a`, three PRs are left, and they go through the queue one at a time

Landed since the 14:40 update below: #3435 at 16:55 UTC (squash `236562c64`, loader tag 292) and #3423, the first session's,
at 17:45 UTC (`44f0d489a`, loader tag 293). Three PRs of this lane are left, each refreshed onto `44f0d489a` with its own
loader number kept (the heads in the 14:40 table are superseded):

| PR | Head | `script-loader.js?v=` | CI on that head |
|---|---|---|---|
| #3427 | `648c61260` | **294** | all 27 checks green (run 49351716874) |
| #3432 | `72d9bbd4b` | **295** | all 27 checks green (run 49351742474) |
| #3436 (draft) | `48ce600c7` | **311** | all 27 checks green (run 49351759479) |

- **A PR that rewrites the same lines as the entry ahead gets no group of its own, and is dropped when that entry lands.**
  (The queue can build several groups at once when they merge cleanly onto each other; see the 21:55 section.) The queue
  made a branch `gh-readonly-queue/main/pr-<n>-<main sha>` for #3423 (17:21 to 17:45 UTC); #3427 and #3432 had none. The
  moment #3423 landed the queue removed both (17:45:15 UTC; GitHub's dequeue notice says `MERGE_CONFLICT`), as it had
  removed #3427 at 16:55 when #3435 landed. A trial merge of each old head onto the new `main` conflicts on the same two
  lines both times, the loader's `?v=` in `dashboard.html` and `customer.html`: these three PRs (and #3423) each rewrite
  them to a different number. Queueing all of them at once therefore means one landing and a refresh and a re-queue for
  each of the others. **Queue PRs that rewrite the same lines one at a time: wait for the one ahead to land, then queue the
  next** (#3427, #3432, #3436).
- **What makes each refresh quick.** While an entry builds, its group commit is exactly what will land (here
  `44f0d489a`, built at 17:21 and `main`'s tip at 17:45). Merging that commit into each later PR in advance leaves only
  the two tag lines to resolve (keep the PR's own number); the quick gates and smoke can run before the landing, and the
  push, by full SHA as a fast-forward, takes a minute after it. If the entry fails in the queue instead, the pre-staged
  merge is discarded.
- **A red check that was a loader-number problem, not a flake (#3436, found by CI).** The run on `b0840818c` had 25 checks
  green, one cancelled by the next push, and one red: `tests/d2d-door-import-2026-10-16.test.js` (`script-loader and the D2D
  stylesheet were cache-busted`) accepted `script-loader.js?v=` 208 to 299 only, and #3436's number is 311 (293 to 299 were
  all taken by open PRs when it moved). The check is a floor, so the fix is one line: `[3-9]\d\d|\d{4,}` added to both
  patterns. #3472, #3473, #3474 and #3476 already carry that line byte for byte, so the PRs merge with no conflict on it
  whichever lands first (true among themselves; against `main` it stopped when #3461 landed at 00:28:41, see the 15 Dec
  section), and #3436 has it from `48ce600c7`. **#3461 (loader 300) does not, and will meet the same test** (true of its head then, `8b0be6a4e`; it widened its own pin
  at 22:02 UTC, see the 15 Dec section). It
  is a cache-busting pin, not a start-up or test-count ceiling; no ceiling was raised. The lesson for the next renumber: the
  full node bucket has to run on the tree **with the new number**, not only the quick gates.
- **The three PRs together were rehearsed in the order #3427, #3436, #3432** (squash merges onto `236562c64`, before #3423;
  #3432's own 295 restored after the resolver picked 311): the pre-push gates, smoke and the whole node bucket pass (1356 of
  1356 suites). Start-up: dashboard 2,648,997 B of 2,657,280 (8,283 B of room), dashboard blocking 89,670 of 90,112, customer
  page 1,367,787 of 1,420,288. No ceiling is raised. #3423 adds no start-up script, so those figures hold on `44f0d489a`.
- **Numbers, read 17:44 UTC.** `script-loader.js?v=`: 294 #3427, 295 #3432, 296 #3422, 297 to 299 #3442 to #3444, 300 #3461,
  307 #3473, 311 #3436, 316 #3472, 317 #3474, 320 #3476; #3467 writes 291, below `main`'s 293, so it needs a free number
  above it when it lands. Each PR that lands makes the later ones that rewrite those two lines take `main` in again.
- **#3436's cost import is still a dry run only.** `main` has 108 templates and 94 custom items since #3466, so the old
  84-entry book I used no longer validates; a real run needs a complete book, and the ten new items (`jt-jtgrreseal-4` to
  `-7`, `jt-jtgrguardreset-1` to `-6`) need figures from Jo. Nothing was written; the PR's description has the details.
- Still **not tried on a phone**: the checks in the descriptions of #3427, #3432 and #3436 (two minutes each).

Where this section and the 14:40 one disagree about these three PRs, this one wins. Nothing was merged or approved by the
agent, no production data was written, and no script was run with `--apply` or `--yes`.

## Update 2026-12-14 (about 14:40 UTC): `main` is `36b072fba`, and four PRs are left in this lane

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
    14:15; 55 to 57 and 60 up are free, #3422 holds 59; the first session's message says it reserved 58, which nothing on GitHub shows). #3461 also changes `crm-leads.js` and `numbers-logic.js` and leaves
    their tags at `main`'s 10 and 5.
  - `workout-coach.js?v=65` is `main`'s (#3429) and is also written by #3405 on different bytes (#3425 carries
    `main`'s copy of the file; #3428 has landed); #3412 and #3413 both write 66.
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
  not `main`'s 60, because 60 would already be serving #3452's bytes alone. Its other numbers (eight more assets at 60, nine with `crm-pipeline.js`) match no
  open PR. (As landed on 13 Dec, #3452's squash `1b8262b56` set six assets to 60 and `crm-pipeline.js` to 61.)
- **Conflicts** where #3452 meets the combined tree: the two pages' tag lines (mechanical) and the `localBytes` line of the
  boot-budget test (#3435 lowers it to 2595, #3452 raises it to 2625).

Its owner session was sent the first version of these numbers as information only.

## Update 2026-12-11 (03:10 UTC): `main` took 282, so #3435 is 283 and #3432 is 289

What the update below warned about happened. #3445 (02:18 UTC), #3446 (02:18) and #3447 (02:25) reached `main` while #3435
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
  there) and took 45. **#3448** (opened 01:52 UTC) set `script-loader.js?v=282` on a loader file that differed from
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

*Heads and numbers in this table are the 10 to 11 Dec ones. #3429, #3433, #3424 and #3440 have since merged, and so have #3435, #3427, #3432 and #3436 (the last on 15 Dec at
17:29:47 UTC; the 14 Dec 14:40 update has their heads and numbers as of that morning, and the 15 Dec 17:45 update at
the top has the landings).*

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

*Superseded for #3435, #3436, #3427 and #3432 by the 14 Dec 14:40 update (numbers 292 to 295, and a new conflict list
for #3432) and the later updates above it; all four are on `main` now. What follows is the record of the 11 Dec
rehearsal.*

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
