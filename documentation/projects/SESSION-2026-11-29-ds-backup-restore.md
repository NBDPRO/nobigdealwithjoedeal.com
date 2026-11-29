# Session 2026-11-29: Daily Success backup, restore from a file, photos kept safe

Branch `claude/ds-restore` (worktree `nbd-wt-dsr`), the RESTORE lane of the 2026-11-29 Daily Success build. Not pushed; a join step merges the lanes.

Signed out, everything in Daily Success lives in one browser's storage, and the download is the only safety net. Before this session the download left data out, nothing could read it back, and the photo cap deleted the "before" picture first.

## What changed

### 1. The download is the complete backup
- `docs/pro/daily-success/js/export-logic.js` has ONE table, `DATASETS`. Each row is a data set: its field name in the file, its storage key, the label a person reads, its shape, how a restore merges it, and whether it syncs.
- `buildExport` reads every row. `export-ui.js` asks `rawKeys()` for what to read instead of keeping its own list.
- Newly in the file: end-of-day notes, the theme and accent record, the Workout app's theme record, custom themes, layout, font, measurement unit.
- The file is **format 2**: the same field names as format 1, the new data sets, and `stamps` (when each synced data set last changed on the exporting device).
- Keys the tool stores that stay out on purpose are listed in `NOT_EXPORTED`, each with its reason: deleted pages, values worked out from the pages, per-screen switches, account bookkeeping.

**Adding a data set (for the join):** add one row to `DATASETS`, and one sample to the two `SAMPLE` objects in the tests below. `tests/ds-backup-complete-2026-11-29.test.js` scans the tool's scripts and fails, by key name, when a storage key is in neither `DATASETS` nor `NOT_EXPORTED`.

### 2. Restore from a backup file
- `js/restore-logic.js` (pure, `window.NBDRestore`) and `js/restore-ui.js` (fills `#rsPanel` in the Your data card). Styles are in `css/export.css`.
- The flow: pick a file, read the summary of what would change, tap Restore now, read the result, Undo this restore.
- A damaged file, another app's file, one of the CSV files, or a backup from a newer version is refused with a plain reason. Nothing is written.
- Nothing on the device is replaced unless the backup's copy is provably newer, or the person ticks "Use the backup's copy instead" on that row. A tie keeps the device's copy.

| Merge rule | Used by | What a restore does |
|---|---|---|
| `pages` | day pages | by page id: the newer `mt` wins |
| `sessions` | workouts | handed to the Workout Coach's own merge (see below) |
| `byId`, `dateSite` | routines, custom lifts, custom themes, measurements | adds what is missing, keeps what is here |
| `byDay` | end-of-day notes, check-ins | adds missing days; a day on both sides keeps the newer `at` |
| `byLiftDay` | lift notes | adds missing notes |
| `parts` | Sunday reviews | weeks by day; the goal only when the device has none |
| `whole` | floors, money plan, food, coach settings, goal targets, look | added when the device has none; replaced only when both copies carry a sync stamp and the backup's is later |
| `fill` | layout, font, unit | added when the device has none, never replaced |
| `none` | streak, a workout in progress | in the file, never restored |

- **Deleted pages.** A page deleted on this device since the backup comes back, and the summary says how many. Its tombstone is cleared, it is marked in `nbd_dsp_restored`, and it leaves Recently deleted, the same bookkeeping `restoreDeleted` in `app.js` does. Every page a restore adds is marked restored, so a cloud copy that still says deleted cannot remove it at the next sync.
- **The empty "today" page** a fresh device makes gives way to the backup's page for that day, the rule the cloud merge already uses (`isBlankAutoPage`).
- **Workouts go through one function**, `routeSessions` in `restore-logic.js`. It calls `NBDCoach.mergeSessions` when the coach is loaded, with the device's copy as the side that wins a tie. When the coach is not loaded the sessions are left untouched and the summary says so. When the coach lane's "Restore workouts" lands, point this one function at it.
- **Sync stamps.** A setting taken whole from a backup keeps the backup's stamp, so it cannot beat a newer cloud copy at the next sign-in. A merge of both sides, or a copy the person chose, is stamped now. An older-format file has no stamps: its settings are written unstamped, so any copy the cloud holds wins.
- **Writes are all or nothing.** If a write fails (storage full), the ones already made are put back and the panel says nothing changed.
- **No reload hook, no restore.** `app.js` keeps every page in memory and writes that copy back on its next save. `restore-ui.js` therefore refuses to write unless `window.loadPages` exists, and the suite checks that `app.js` still declares `loadPages`, `dsRefreshView`, `flushDirty` and `hideBanner`. If the main lane renames one, that check fails at the join.
- **Undo** is kept in memory until the app is closed or reloaded. It leaves alone any data set that changed after the restore, so it never throws away something newer. The summary also offers "Save a copy of this device first".
- After writing, `restore-ui.js` calls `loadPages()`, fires `nbd-ds-settings-restored`, calls `dsRefreshView()`, then `NBDDsCloud.retry()`. That is the same sequence the cloud sync uses when it restores data.

### 3. Photos
- `photos-logic.js` `prune()`: the oldest still go first, but never the first photo of a pose (per account). "Then and now" keeps its "then".
- The cap is no longer silent. From 55 photos the card says what will happen; when a photo is removed the toast says so.
- **Save all photos** on the Progress photos card: one `.zip` of every photo this account can see, built on the device (stored entries, a short writer in `photos-logic.js`, no library). Where the phone can share files it also offers the share sheet: the zip, and the photos ten at a time. Nothing is uploaded.

## Tests
| Suite | Checks | Covers |
|---|---|---|
| `tests/ds-backup-complete-2026-11-29.test.js` | 47 | every row reaches the file, stamps, empty and broken stores, the storage-key scan |
| `tests/ds-restore-from-file-2026-11-29.test.js` | 175 | refused files, round trip per data set, newer-local-wins, dry-run counts, a literal format 1 file, deleted pages, the session router, stamps, the override, undo, hostile files, the real `restore-ui.js` in a vm, the real `ds-firebase-sync.js` after a restore |
| `tests/ds-photos-save-all-2026-11-29.test.js` | 59 | the prune rule (old rule as a failing control), file names, the zip read back entry by entry, the real `measurements-ui.js` in a vm |

- `tests/tracker-export-2026-10-20.test.js`: the "only tracker stores" pin now also allows `nbd_wk_look`, `nbd-customs` and `nbd-font`.
- Mutation runs: 38 of 39 hand mutations of the restore code turned its suite red (the 39th, rollback order, was equivalent and the code was simplified); 21 of 21 for the photos code.
- Browser check (Playwright, Chromium, the real page served from this worktree): 393x852, 360x740 on the Light skin, 1280x800. 93 checks: 44px targets, no text under 11px, no sideways scroll, the summary counts, nothing written during review, restore, the app's next save, undo, the override, and the zip the browser downloaded. Python's `zipfile.testzip()` read that zip with every checksum good.

## Not verified
- **A real iPhone.** WebKit is not installed for this Playwright version, so nothing ran in Safari's engine. To check on the phone: the file picker opening from the button in the installed app, the share sheet accepting a `.zip`, "Save Images" for a batch of ten, and a download in the installed app.
- **A signed-in restore against the real Firestore.** The sync after a restore was run against `tests/helpers/ds-sync-harness.js` only.
- Photo `.zip` size on a phone with 60 real photos. The test set was small.

## Known limits
- Undo does not survive closing or reloading the app.
- A backup holds no account id. Restoring signed out, then signing in with a different account than the device last used, runs the existing account-switch purge, which clears the restored data from that device. The file is untouched.
- `eod-logic.js` keeps 120 days and `checkin-logic.js` keeps 30. A restore writes every day in the file, and the next save of a note or check-in prunes back to the cap. Raising the caps is the other half of the audit's quick win 4 and belongs to the lane that owns those files.
- Pages and workouts have no "Use the backup's copy" override: their own `mt` decides.
- Food favorites are merged as one value (`whole`). The food lane's item list should get its own row with a per-item rule.

## Decisions for Joe
- Should a restore that brings back deleted pages ask first, instead of telling you in the summary?
- Do you want undo to survive a reload? It would need a second copy of the changed data in storage until you dismiss it.
- Cloud photo sync is still open from the 2026-11-14 note (it needs Storage rules).

## For the join
- **A data set another lane added** (food items, goals, money history, weight imports): one row in `DATASETS` in `js/export-logic.js`, one sample in the `SAMPLE` object of `tests/ds-backup-complete-2026-11-29.test.js` and of `tests/ds-restore-from-file-2026-11-29.test.js`. Until then `ds-backup-complete` fails and names the key.
- **Dashboard registry:** the two cards this lane owns each have one mount call, `NBDExportUI.mountDash()` (Your data, with the restore panel inside it) and `NBDMeasureUI.mountDash()` (Measurements and Progress photos). Both files still wrap `window.renderDash` to call them, and `measurements-ui.js` still redraws the Dashboard once at boot; the registry replaces both.
- **`index.html`:** `restore-logic.js` is the line after `export-logic.js`, `restore-ui.js` the line after `export-ui.js` (the order matters: logic before `export-ui.js`, which draws the button only when the logic is loaded). Version bumps: `export-logic.js` 3, `export-ui.js` 4, `export.css` 3, `photos-logic.js` 2, `measurements-ui.js` 7, `measurements.css` 2.
- **`tests/ci-manifest.json`:** the three new suites sit right after `tracker-export-2026-10-20.test.js` in the node bucket. `scripts/run-test-manifest.js --check` warns that `FLOORS` is stale; that line was left alone on purpose (every lane would edit it). Set it once at the join to what `--check` prints.
- **Workouts:** `routeSessions` in `js/restore-logic.js` is the only place a restore touches workout sessions.
