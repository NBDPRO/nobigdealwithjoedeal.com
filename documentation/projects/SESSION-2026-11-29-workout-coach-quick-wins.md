# Workout Coach: safety and quick wins (2026-11-29)

Branch `claude/small-apps-upgrade`. Joe asked for the small apps to be drastically improved in look, speed, usability and
capability. This batch is the nine quick wins from the 2026-11-29 Workout Coach audit, one commit each. Nothing was deployed.

Earlier context: [SESSION-2026-11-16-ds-workout-installable](SESSION-2026-11-16-ds-workout-installable.md) (how the Workout app and
Daily Success share one coach and one set of workout data).

## What changed

| # | Change | Where |
|---|--------|-------|
| 1 | The Workout app draws its card as its script runs. It used to wait for `DOMContentLoaded`, which waits for the two module scripts and all of Firebase. | `docs/pro/workout/js/workout-app.js` |
| 2 | `sessions()` keeps the parsed history while the stored string is unchanged (it re-parsed about 50 times per logger render). Live PR and Previous sets once per lift; the history list once per stored history. | `docs/pro/daily-success/js/workout-coach.js` |
| 3 | Rest Skip / OK, Avoid, Swap, readiness Undo / Change, Switch it up, swap options and stall buttons are 44px. Toasts sit above the rest bar. The Workout app loads its page stylesheet before the coach's. | `workout-coach.css`, `docs/pro/workout/index.html` |
| 4 | Inside the dark logger `--muted`, `--ac-text`, `--rule` and `--ph` resolve to on-dark colours. Chips and bar tracks are tinted from `--ink`. Ghost buttons on a card are outlined in `--rule`. | `workout-coach.css` |
| 5 | Finish with sets still open takes a second tap and says how many are not done. | `workout-coach.js` |
| 6 | Set rows have a Set / Weight / Reps / RPE / Done header. A weight or reps box selects its number on focus. Next on weight goes to reps, Done on reps closes the keyboard. | `workout-coach.js`, `workout-coach.css` |
| 7 | The "How are you today?" check-in can be switched off: under the gear, or "Don't ask again" on the card. Setting `nbd_ds_coach.readyCheck`, default on. | `workout-coach.js` |
| 8 | A routine rename saves when the box is left, not per keystroke. A page merge put off because a field has focus waits locally and backs off instead of re-reading the cloud every 3 s. The Workout app never puts it off. | `workout-coach.js`, `docs/pro/daily-success/ds-firebase-sync.js` |
| 9 | The Workout app has "Export workouts" (CSV and a full backup JSON, built by the Daily Success export rules). Signed out, the header says "Not backed up · this phone only". | `docs/pro/workout/js/workout-export.js` (new), `workout-app.js`, `workout-app.css`, `index.html` |

Tests: `tests/coach-quick-wins-2026-11-29.test.js` (node bucket, 86 checks, no source-text assertions). It runs the real coach
screen (`tests/helpers/coach-ui-harness.js`), the real sync module (`tests/helpers/ds-sync-harness.js`) and the real export rules.

## Things found on the way

- **Start, Avoid and Swap were 32px in the Workout app, not 44 / 36.** `workout-app.css` (`.btn { height: 32px }`) loaded after
  `workout-coach.css`, and at equal specificity the later rule wins. Daily Success loads its page styles first, so it was only
  wrong in the standalone app. Found by measuring in Chromium at 375px, not by reading the CSS. The page base now loads first.
- **The 3-second retry was real.** In the sync harness a field left in focus cost 40 day-page reads in two minutes.
- **iPhone's number pad has no return key.** `enterkeyhint` only shows a Next key on Android and hardware keyboards. On iPhone the
  gain from item 6 is select-on-focus; moving between boxes there is still a tap (or the arrows over the keyboard).
- **12 suites finished a workout with sets open in one tap.** They now call `h.finish()` on the harness (Finish plus the confirming
  tap). The 27-step golden digest (`tests/helpers/coach-golden-script.js`) did not change.

## Measured

One logger render in the test harness (vm, a busy desktop; a phone differs), synthetic history from the real session builder:

| Sessions | Before | After |
|----------|--------|-------|
| 50 | 153 ms | 9 ms |
| 150 | 592 ms | 47 ms |
| 400 | 1124 ms | 159 ms |

Outside the vm one history lookup costs about 0.5 ms at 400 sessions and one parse about 30 ms, so what is left is the lookups
(about 30 per render). They were not cached: a cache keyed on the array would go stale if anything changed a session in place.

## Review fixes (same day)

A review of the nine items found four problems; each is fixed in its own commit with tests in the same suite.

| Problem | Fix |
|---------|-----|
| The Workout app's "Full backup" was the whole Daily Success export (journal pages, money plan, reviews, food, measurements) under a workout name. | The backup is built from the seven workout stores only, and Export no longer reads the other keys. Same field names and `format: 1`. |
| A save made while a put-off merge was waiting cancelled the wait (shared timer, cleared by "synced"), so the other device's edit only arrived on the next return to the app. | The wait has its own timer, ended only by a pull that merges or by signing out. |
| Found while testing that one: the put-off pull had already seeded the push ledger with the cloud's stamps, so that same save pushed the phone's older copy of a page over the newer cloud copy. | On a put-off, a page the cloud wins keeps the phone's own stamp in the ledger; only a page edited on the phone is sent before the merge lands. |
| Arming Finish (or Discard) re-rendered the logger and dropped focus to the page. | Focus goes to the new button after the arming render. Checked in Chromium. |
| In the Log Book layout the set column labels sat up to 10px off their boxes. | The header shares the Log Book row grid. Left edges measured identical at 375px and 320px. |

Versions: `workout-export.js` v2, `ds-firebase-sync.js` v15, `workout-coach.js` v34, `layouts.css` v15.

## Not verified

- Nothing was run on a real iPhone. Select-on-focus, the share sheet's "Save to Files" from the installed app, and the toast
  position over the rest bar were checked in desktop Chromium with phone emulation only.
- `tests/ds-flow-batch-3-2026-11-09.test.js` times out on `page.goto` (5 s) on this machine, before and after these changes.

## Left for later (from the same audit)

Settings reachable from the home card, the logger layout pass, patching one row instead of redrawing the overlay, the sync diet
for the Workout app, first-launch offline assets, a token sheet for the coach, and the expansions (edit / delete a finished
workout, add or remove a lift mid-workout, Progress in the Workout app, adjustable rest, restore from a backup file).

The "Offline mode" pill that `ds-firebase-sync.js` shows when signed out overlaps the top-right corner of the home card in the
Workout app for a moment. Not changed here.
