# Session 2026-11-29: Daily Success safety and quick wins (MAIN lane, batch 1)

Branch `claude/ds-upgrade` (worktree `nbd-wt-ds`), from `origin/main` `c6310a5a5`. Nothing was pushed, merged or deployed.
This is the first batch of the MAIN Daily Success lane in a six-lane run (FOOD, INSIGHTS, PLAN, RESTORE, SYNC build beside it,
each on its own branch). Source of the work: the 2026-11-29 Daily Success audit, roadmap quick wins 1, 2, 3 (additive form),
4 (check-in half), 7, 8, 9, 10, 11 and 12.

## What changed, one commit per item

| # | Item | What Joe sees |
|---|---|---|
| 1 | Reset to Quick Start is guarded | The full-width reset button is gone from the Dashboard. It is a quiet link at the bottom of Customize. If there are settings to replace it asks first, then shows an 8-second Undo. |
| 2 | Number pads | Macros, exercise sets and weight, duration, intensity, the 1-10 ratings, PR lifts and body metrics open the number pad on a phone. |
| 3 | "Open on" setting and shortcuts | ⋯ menu → Settings → Open on: Dashboard or Today. Dashboard is still the default. Android and desktop installs get four long-press shortcuts (Today, Log food, Workout, Wrap up the day). |
| 4 | Check-ins are kept | Morning check-ins are no longer cut to the last 30. |
| 7 | One Dashboard draw at startup | Nothing to see; the Dashboard is built once on launch instead of six times. |
| 8 | Dead ends removed | No PDF button on the Dashboard (it could only say "Open a page first"). No "CRM Pipeline Snapshot" card on the day page (it could only say "Connect your CRM"). |
| 9 | Help copy | The welcome guide, the Theme Guide and Customize no longer point at a palette icon, a Settings → Welcome Guide path, retired themes, a paid plan or a 2025 date. |
| 10 | Appearance picker from a keyboard | Theme bubbles and font cards are real buttons. Tab stays inside the picker, Escape closes it, focus goes back to the ⋯ button. |
| 11 | Light skins | Empty states, section chevrons and met floors are readable on NBD Light and Warm Paper (4.5:1 or better in all ten skins). |
| 12 | Error log | ⋯ menu → Error log: the last 50 problems the page ran into, kept on this device, with Copy and Clear. Nothing is sent anywhere. |

## Decisions made in code (each one is reversible)

- **Reset undo re-stamps instead of restoring the old stamp.** A reset stamps the defaults for sync and pushes them. Undo writes
  the earlier settings back and stamps them as the newest copy, so the cloud and other devices take them back. Restoring the
  old stamp would have let the already-pushed defaults win the next sync and silently undo the undo.
- **First run still applies Quick Start in one tap.** With no settings saved there is nothing to lose, so the banner's Quick
  Start does not ask. If a cloud pull has brought settings in the meantime, it asks.
- **Number fields stay `type="text"`.** A number input would blank stored values such as "45 min" or "8/10". Only the keyboard
  changes (`inputmode` + `pattern`); nothing is validated or rewritten.
- **Exercise-log reps keep the full keyboard.** The Workout Coach writes that field as "10/10/8" (`toPageRows`) and the digit
  pad has no slash. A number pad there would stop a hand edit of a row the coach wrote.
- **The monthly scorecard keeps the full keyboard.** Its label says "Rate each month 1-10 or log a key result", so it takes words.
- **Check-ins: keep, do not compact.** One day is about 48 bytes of JSON; a year is under 20 KB. There is no storage reason to
  drop or compact them, so entries keep their shape and every reader works unchanged. `KEEP` is 3660 (ten years of days) only
  as a far backstop so the synced settings document can never grow without limit.
- **"Open on" is kept on the device, not synced.** The key is `nbd_ds_open_to`. `DS_OPEN_TO='dash'` in `app.js` is still the
  built-in default and the line the flow-batch-3 note names, so that note's flip instruction still works.
- **The error log starts before app.js and is not deferred.** A deferred logger starts after the page's own scripts have run
  and misses the startup failure it is there to show. It is two small plain scripts at the top of the end-of-body list.
  The three scripts above that point (`demo-mode.js`, `dashboard-appcheck-config.js`, `welcome-gate.js`) are not covered.
- **Startup guard instead of editing two files that belong to other lanes.** Weight (`tracker-history-ui.js`, PLAN lane) and
  measurements (`measurements-ui.js`, RESTORE lane) still call `renderDash()` at startup. `app.js` now keeps the Dashboard on
  screen for such a call while the page is loading, when it arrives through a newly added wrapper and nothing has been saved
  or refreshed since the last draw. The wrappers still run and mount their own cards. After `DOMContentLoaded` every call is
  a full redraw again.

## Found on the way

- **A sheet opened over another sheet could not take focus.** `a11y-ui.js` marked every other top-level element inert when the
  first sheet opened, including the closed second sheet, then tried to focus the second sheet before lifting that mark. Focus
  fell to `<body>`. Fixed in `syncDialogs`; it affected the Theme Guide over Appearance and the new reset question over
  Customize, and would have affected any future stacked pair.
- **Theme names and colours went into the picker's markup unescaped.** They come from stored custom themes. They are escaped now.
- **The header menu could not scroll.** It was already taller than a phone held sideways (11 rows of 44 px against about 390 px);
  with Settings and Error log it is 13 rows. It now stops above the bottom edge and scrolls inside itself.

## Left for other lanes or for Joe

- **The Workout Coach still trims check-ins to 30.** `js/workout-coach.js` `saveReady()` writes the same store
  (`nbd_ds_coach_ready`) and cuts it to the newest 30 on every readiness answer given inside the coach. That file belongs to
  the COACH lane, so it was not edited. Until that one line changes, answering readiness in the coach still drops older
  check-ins. The fix is to use `NBDCheckin.KEEP` there or to drop the cut.
- **Two startup `renderDash()` calls remain in other lanes' files** (above). The guard makes them cheap; converting them to the
  `mountDash()` pattern is a one-line change each for the join step.
- **Export does not include the error log** (the audit suggested it). `export-logic.js` belongs to the RESTORE lane.
- **The default landing view is still Joe's call.** Nothing here changes it.
- **Manifest `theme_color`** (orange meta tag, navy manifest, near-black header) was not aligned; the task did not ask for it.
- **`FLOORS` in `scripts/run-test-manifest.js`** is stale by the two suites added here. It only warns, and the line collides
  between parallel branches, so it is left for the join step.

## Tests

New suites:

- `tests/ds-safety-quick-wins-2026-11-29.test.js`: Chromium, on the hosting server the other Chromium suites use. Registered in
  the manifest (`wired-individually`) with its own step in `ci.yml`.
- `tests/ds-safety-logic-2026-11-29.test.js`: node, in the manifest's `node` bucket.

Pins updated because the product behaviour they pinned changed (each in the commit that changed it):

| Suite | Pin | Why |
|---|---|---|
| `ds-flow-batch-3-2026-11-09` | exact order of the header menu | Settings and Error log were added before Delete |
| `daily-success-phone-readability-2026-10-21` | nine menu buttons | eleven now |
| `tracker-readiness-checkin-2026-10-23` | "only the last 30 days are kept" | check-ins are kept |
| `ds-dash-week-strip-2026-11-04` | "boot draws the dashboard once" | the strip mounts without a redraw |
| `daily-success-sync-2026-09-29` | first line of `renderDash` | the guard line sits ahead of it |
| `daily-success-day-layout-2026-10-21` | section table with `pipeline`, eight collapsed on a phone | the card is gone: nine sections, seven collapsed |
| `daily-success-theme-sweep-2026-10-22` | the `#4caf82` literal beside the accent token | it is `var(--grn)` now |

The Chromium suite takes `DS_DOCS_ROOT=<a docs folder from another commit>` and then answers every `/pro/daily-success/`
request from that folder. Run once against the tree at `c6310a5a5` (the code before this batch): **44 passed, 43 failed**, with
failures in every section. On this branch: **130 passed, 0 failed**. What the old tree measured:

| Check | Before | After |
|---|---|---|
| Full Dashboard draws during startup | 6 | 1 |
| Empty state on NBD Light (contrast, size) | 2.64:1, 11 px | 4.5:1 or better, 12 px |
| Met floor text on NBD Light / Warm Paper | 2.71:1 / 2.53:1 | 4.5:1 or better |
| Section chevron (default / NBD Light) | 2.48:1 / 2.0:1 at 45% opacity | 4.5:1 or better, opaque |
| Tab presses that left the Appearance picker (of 82) | 55 | 0 |
| Theme bubble height on a 393 px phone | 24 px | 44 px |
| Header menu on a 390 px tall screen | bottom edge at 552 px, no scroll | inside the screen, scrolls |

## Not verified

- Nothing was checked on a real iPhone. The number pads, the 16 px no-zoom rule and the 44 px targets were measured in desktop
  Chromium at 393 px wide. Which keyboard iOS actually shows for `inputmode` is an iOS behaviour Chromium does not emulate.
- Manifest shortcuts were checked as data (inside scope, a `?go=` id the router accepts, icon file present). No install was
  made, and iOS ignores manifest shortcuts.
- The undo's cloud round trip was checked up to the push call and the newer stamp. No real second device or Firestore was used.
- The error log's "nothing is sent" is checked two ways (no network API in either file; no request observed in Chromium). It
  was not checked on a signed-in session with the sync module active.
