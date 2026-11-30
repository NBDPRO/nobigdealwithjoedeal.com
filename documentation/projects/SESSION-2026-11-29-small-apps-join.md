# Session 2026-11-29: joining the six Daily Success lanes and the Workout Coach

Branch `claude/ds-upgrade` (worktree `nbd-wt-ds`, the MAIN lane), from `b11b1ad29`. This is the join step of the 2026-11-29
Daily Success run for Joe: the five other Daily Success lanes and the Workout Coach branch were merged here, one at a time,
then connected. No new features and no visual pass. Nothing was pushed, deployed or opened as a pull request.

The lane notes this builds on:
[restore](SESSION-2026-11-29-ds-backup-restore.md), [sync](SESSION-2026-11-29-ds-sync-merge.md),
[food](SESSION-2026-11-29-ds-food-item-list.md), [insights](SESSION-2026-11-29-ds-insights.md),
[plan](SESSION-2026-11-29-ds-plan-goals-money-weights.md), [coach](SESSION-2026-11-29-workout-coach-quick-wins.md) (with its
update in [the installable-app note](SESSION-2026-11-16-ds-workout-installable.md)), and the MAIN lane's own
[safety](SESSION-2026-11-29-ds-safety-quick-wins.md), [Dashboard registry](SESSION-2026-11-29-ds-dash-registry-streaks.md) and
[Focus](SESSION-2026-11-29-ds-focus-startup.md) notes.

## 1. The merges, in order, and every conflict

| # | Branch | Merge commit | Conflicts and how each was resolved |
|---|---|---|---|
| 1 | `claude/ds-restore` | `0605640ca` | `documentation/INDEX.md`: both sides added note lines at the same spot. Kept every line. |
| 2 | `claude/ds-sync` | `e60dfdaf2` | None. |
| 3 | `claude/ds-food` | `ccb633679` | `index.html` stylesheet list: MAIN added `settings.css`, `dashboard.css`, `focus.css`; FOOD added `food-log.css` at the same spot. Kept all four, MAIN's first. `INDEX.md`: kept every line. |
| 4 | `claude/ds-insights` | `abef7be95` | `index.html` script list, three hunks of neighbouring lines. Each file had changed on one side only; kept each file once at the higher `?v=` (adaptive-calories-ui 3, review-ui 13, stats-ui 3, a11y-ui 3, quickjump-logic 2, nextup-ui 2, quickjump-ui 2). `INDEX.md`: kept every line. |
| 5 | `claude/ds-plan` | `8a0cfa28b` | `index.html` script list, one hunk: RESTORE's export / restore lines and INSIGHTS' trends lines against PLAN's money, goals and weight-import lines. Kept every file once at the higher `?v=` (money-logic 6, money-ui 7, export-logic 3, export-ui 4); the new goals and weight-import lines follow the restore lines. |
| 6 | `claude/small-apps-upgrade` | `db0283da4` | See below. |

The coach merge (6):

- `index.html` script list: the coach's new `coach-edit-logic`, `coach-progress-logic`, `coach-restore-logic` lines and
  `workout-coach.js?v=48`, in the coach's order (before `workout-coach.js`), next to PLAN's `tracker-history-logic 2` and
  `tracker-history-ui 4`.
- `index.html`, end of body: the coach had bumped the module tag `ds-firebase-sync.js?v=17`. MAIN had removed that tag and moved
  the import into `js/cloud-loader.js`. The tag stays removed; the version moved into the loader (section 3, connection 1).
- `ds-firebase-sync.js`, four hunks, both sides kept in each:
  - the pages push: SYNC's `_seen` update and the coach's `_streaksSent = streaksKey`;
  - the workouts batch and `pushWorkout`: SYNC's `answered()` time limit around the commit and the coach's `_wLedger` update after it;
  - `onAuth`: SYNC split it into `onAuth` (counts `_authRuns`) and `authSync`, with `_paused = false` and `_pulled = false` on an
    account change; the coach added `_authSeen = true` and, at sign-out, clears `_idleT`, `_pullOwed` and `_deferN`. All of it is in.
  - Every hunk in the coach's "Merge notes" list (imports, `retrySync`'s `drawsPages()`, `_streaksSent`, `syncWorkouts`,
    `pushWorkout`, `onAuth`'s Workout-app early return, `settingsState`) was checked present after the merge.
- `tests/helpers/ds-sync-harness.js`, three hunks: SYNC's `commits` counter and its deep `set(merge)` model (`setMerge`), together
  with the coach's `served` log and `o.stamps` server-timestamp stand-in, in one `apply`.

## 2. What the merges broke, and the fixes (one commit each)

| Commit | Broke because | Fix |
|---|---|---|
| `07c50fe6c` | RESTORE's key scan (`ds-backup-complete`) did not know MAIN's `nbd_ds_open_to` and `nbd_ds_errlog`; RESTORE's check-ins row said `keeps: 30` while MAIN's `checkin-logic.js` keeps 3660. | Both keys in `NOT_EXPORTED` with reasons; the row keeps 3660; the restore suite's cap-note check reads `NBDCheckin.KEEP`. The D2 check that pins `'- 60)'` in `review-ui.js` still holds after the INSIGHTS merge (60 weeks are still kept). |
| `1a33f8730` | INSIGHTS' trends test expected the "kept for 30 days" note on the 90-day view; with the 3660 cap the note (correctly) no longer shows. | The check asserts no note with the real cap, plus a control with a 30-day check-in module so the rule stays tested. |
| `f34d7a4c3` | The key scan did not know SYNC's `nbd_dsp_gone` and INSIGHTS' `nbd_ds_trends_range`. | Both in `NOT_EXPORTED` (device-only). |
| `4d0e271a3` | SYNC and the coach lane had each fixed "a save cancels the merge put off while a field has focus". SYNC re-armed a 3 s `retrySync` in `chipOk()`; the coach gave the wait its own timer. Together, every save while typing pulled every day page 3 s later (`coach-quick-wins` section 8: 1 to 2 extra reads). | SYNC's re-arm removed; the coach's timer keeps the wait. All SYNC suites still pass. |
| `feb0e3364` | The coach's service-worker walker stored the static imports of module scripts. MAIN's `cloud-loader.js` is a classic script that `import()`s `auth-init.js` and `ds-firebase-sync.js`, so the Firebase files and `nbd-auth.js` were no longer stored for an offline open (`coach-big-upgrades` section 5). | `sw.js` also follows literal `import('...')` calls in any shell script. |
| `c0ff93c8d` | The coach test pinned the Workout app's Full backup at `format: 1`; RESTORE raised the export format to 2 and the Workout backup takes its format from `buildExport`. | The check follows `NBDExport.FORMAT`. Both restore readers take format 2. |
| `cb327192c` | `tracker-photos-owner-gate` pinned `dropPhotosDb(); showBadge('Sync paused')`; SYNC put `_paused = true;` between them. | The pin allows that one statement; the photo database is still deleted in both branches. |
| `4177e080f` | `source-pin-ratchet`: PLAN's `ds-money-history` counted 11 source pins (cap 5), ten of them because its index.html helper `v` shares a name with the vm harness `v`. | Helper renamed `verOf`; checks unchanged. |
| `026dd17b7` (part) | PLAN's `goals-ui.js` takes the five Goals fields off the day page, so three Focus checks that used `g-why` / `g-fin` failed. | Covered with connection 5 below. |

## 3. Connections made

1. **Sync versions** (`28a97386f`): `ds-sync-logic.js` 4 to 5 on both pages; `ds-firebase-sync.js` 18 (above the coach's 17 and
   MAIN's 13) in `js/cloud-loader.js` and on the Workout page; `cloud-loader.js` 1 to 2. The Workout page also loads
   `export-logic.js` at Daily Success's version. `ds-workout-installable` (both pages load each shared script at one version)
   failed before and passes now.
2. **Backup, restore and sync table** (`f1d3ba56c`, plus `07c50fe6c` above):
   - `export-logic.js` DATASETS: `plannedGoals` (`nbd_ds_goals`, merge `whole`, synced; the id `goals` is already the alias of the
     goal targets) and `importedWeights` (`nbd_ds_weights`, a new `dayValue` rule in `restore-logic.js`: missing days are added,
     a day on both sides keeps the device's number unless "Use the backup's copy" is ticked).
   - `nbd_ds_workouts_tomb` is in `NOT_EXPORTED` ("ids of workouts deleted on this device until the cloud has the delete"), the same
     choice as `nbd_dsp_tomb`.
   - `ds-firebase-sync.js` SETTINGS: `dsGoals`, and `dsWeights` with `firstMerge: 'map'`. Both stores now survive sign-out. The PLAN
     note's goals rule was checked before syncing: `goals-ui.js` leaves its first copy taken from old pages unstamped and stamps only
     hand edits (a later absorb is stamped only once the store already has a stamp), so on a first sync a cloud copy wins over a copy made from pages. A test
     holds that.
   - Tests: a sample for each new row in both backup suites (the round trip), the `dayValue` rule with counts and the override,
     and in `ds-sync-device-data` up, down, the first-sync merge, the goals rule, and a check that every synced backup row has a
     SETTINGS line. Each new check was seen failing with its code removed.
   - Versions: `export-logic.js` 4 (both pages), `restore-logic.js` 2.
3. **Search** (`794e6ee79`): `diet-m\d+-items` is in `quickjump-logic.js`'s SKIP pattern and in `app.js` `doSearch` (`SEARCH_SKIP`),
   so a food item list's raw JSON is never a hit; the meal name is. Tests in `ds-search-sources` (`doSearch` run from `app.js`'s
   own source). `quickjump-logic.js?v=3`.
4. **Dashboard registry** (`eb2e62aa0`): every card the other lanes mounted on their own registers from its own module:
   review (with Past reviews) 50, goals 55, trends ("How I felt") 71, weight 72, measurements 74 (photos filled through
   `opt.after`), money 90, export 92 (restore panel redrawn through `opt.after`). Their `renderDash` wraps, the trends and goals
   Dashboard observers and the two start-up `renderDash()` calls now run only on a page where `dash-registry.js` did not load;
   `app.js`'s five `adopt()` lines are gone. Goals keeps its `#main` observer for the day-page view only. Each module's
   refresh / `mountDash` asks `NBDDash.refresh(id)`. The full order is in `dash-registry.js`'s header.
5. **Focus** (`026dd17b7`): `NBDFocusUI.readPlan` reads `nbd_ds_goals` through `goals-logic.js` (the month's Big 3, "from
   October" when carried, the vision, the why); the pages are read only without `goals-logic.js`. "Edit the plan" opens the
   Goals sheet. `focus-ui.js?v=3`.
6. **Next-Up** (`b8d312206`): the two `nextup-ui.js` lines from the PLAN note, plus one word: `go('due')` does not open today's page
   first (it opens a sheet). A vm test runs the real `nextup-ui.js`. `nextup-ui.js?v=3`.
7. **Number fields** (`3de7d4084`): the food card's number inputs (item numbers, servings, targets, barcode) now carry the same
   `inputmode` + `pattern` + `autocomplete="off"` as the day page's (`numeric-fields-logic.js attrsFor`). Both were 16 px on a phone
   already. `food-log.js?v=5`, `food-search-ui.js?v=3`.
8. **FLOORS** (`97ed9da15`): `const FLOORS = { node: 1280, smoke: 75, disk: 1448 };`, what `--check` printed.

## 4. Test results (final commit)

Run one at a time on this laptop, from the worktree, after the last code commit:

| What | Result |
|---|---|
| Every `coach-*`, `workout-coach-*`, `daily-success-*`, `ds-*`, `tracker-*`, `workout-import-*`, `workout-share-*` and `sw-*` suite (119 suites, Chromium ones included) | 118 green in one sequential run, 5803 checks passed; `tracker-photos-owner-gate` failed 1 check (a source pin the SYNC lane's `_paused = true;` broke). Fixed in `cb327192c`, re-run alone: 23 passed, 0 failed. Total 5804 passed, 0 failed. |
| `ds-flow-batch-3` (the suite earlier notes saw time out on `page.goto` on a busy laptop) | 246 passed, 0 failed in that run |
| `node tests/smoke.test.js` | 4449 passed, 0 failed |
| `node scripts/check-js-syntax.js` | 2849 files parsed cleanly |
| `node scripts/check-inline-html-scripts.js` | passed (0 inline scripts across 345 files) |
| `node scripts/check-vault-index.js` | 750 notes, all reachable; one handoff list |
| `node tests/source-pin-ratchet.test.js` | failed 1 of 6 after the PLAN merge (`ds-money-history` counted 11 pins, ten of them a name clash); fixed in `4177e080f`: 6 passed, 0 failed. It notes `seo-audit-fixes` went down 12 to 10 (not this branch's work); `--lower` was not run. |
| `node scripts/run-test-manifest.js --check` | clean: 1448 suites (node 1280, smoke 75, emulator 10, wired-individually 83), no FLOORS warning |

The suites behind each fix were also run after each merge and each commit (counts are in the commit messages).

## 5. Not checked

- **No real iPhone, no WebKit.** Everything visual or touch-related ran in desktop Chromium only, and most of the join was checked
  by suites, not by looking. On the phone, after the merge: the Dashboard order with all cards (Today down to Your data), the
  number pads in the food card (decimal pad for amounts, digit pad for targets and the barcode box), "Edit the plan" in Focus
  opening the Goals sheet, a payment due today showing in Next-Up and its Go opening Payday & balances, an offline open of the
  installed Daily Success app after one signed-in online visit (the sync now comes through `cloud-loader.js`), and push-on-hide.
- **No screenshots were taken in this join** (no visual pass was asked for). The lanes' own screenshots predate the merge.
- **No signed-in run against the real Firestore.** Sync checks ran against `tests/helpers/ds-sync-harness.js`.
- The Workout app's Full backup is format 2 without `stamps`; Daily Success's restore reads its settings as unstamped (any cloud
  copy wins). Not changed.
- Restoring a backup through Daily Success does not consult the coach's `nbd_ds_workouts_tomb`: a workout deleted on this device
  whose delete has not reached the cloud can come back from a file until the coach's next refresh removes it again (`dropDead`).
  The RESTORE note asked to point `routeSessions` at the coach's own restore once it landed; that was not in this join's list and
  was left for a later batch.
- The weight CSV in the download is still built from day pages only (the PLAN note suggests reading imported weights too).
- After saving goals from Focus's "Edit the plan", the Focus plan line shows the new text on the next page draw, not at once.

## 6. Suggested split for the merge queue

Each group is a pull request; an arrow is "needs".

1. **MAIN lane** (its own commits up to `b11b1ad29`: safety and quick wins, Dashboard registry and streaks, Focus and faster start-up).
2. **Restore** -> 1: merge `0605640ca` and `07c50fe6c`.
3. **Sync** -> 1, 2: merge `e60dfdaf2`, `f34d7a4c3` (its `nbd_dsp_gone` half) and `cb327192c`.
4. **Food** -> 1: merge `ccb633679`.
5. **Insights** -> 1, 2: merge `abef7be95`, `1a33f8730` and the trends half of `f34d7a4c3`.
6. **Plan** -> 1, 2, 5: merge `8a0cfa28b` and `4177e080f` (that merge's `index.html` resolution carries RESTORE's export and
   restore lines and INSIGHTS' trends lines, at their versions).
7. **Workout Coach** -> 1, 2, 3: merge `db0283da4`, then `4d0e271a3`, `feb0e3364`, `c0ff93c8d`, `28a97386f` (`c0ff93c8d` checks
   the Workout backup's `format === 2`, RESTORE's bump; `28a97386f` loads `export-logic.js?v=3`, RESTORE's version, and
   SYNC's `ds-sync-logic.js?v=5` on the Workout page).
8. **Join connections** -> all of the above: `f1d3ba56c`, `794e6ee79`, `eb2e62aa0`, `026dd17b7`, `b8d312206`, `3de7d4084`,
   `97ed9da15`, `26b3e98c5` (the Measurements box keeps its focus through a registry redraw) and this note. They can go as one PR, or as three (data: `f1d3ba56c`; Dashboard and Focus: `eb2e62aa0`,
   `026dd17b7`, `b8d312206`; small fixes: `794e6ee79`, `3de7d4084`, `97ed9da15`).

`f34d7a4c3` touches the backup table for two lanes; if 3 and 5 go separately, split it or land it with whichever goes second.
Because the branch is linear (merge commits on top of each other), the simplest safe route is the whole branch as one PR
after review, or groups 1 to 8 in order as stacked PRs. That stacked order is the only one that was built and tested: each merge's
conflict hunks (mostly the `index.html` script list) were resolved against the merges before it, so the arrows above are a
minimum, and any other order means redoing those hunks and re-running the suites.
