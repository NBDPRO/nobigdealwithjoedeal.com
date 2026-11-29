# Daily Success: Dashboard registry and trustworthy streaks (2026-11-29, MAIN lane, batch 2)

Branch `claude/ds-upgrade`. Audit 2026-11-29 `roadmap.bigUpgrades` items 4 and 6.

## 1. One ordered Dashboard (`js/dash-registry.js`)

- `NBDDash.register(id, order, mount, opt)` is the one-line call. `mount()` returns an HTML string (wrapped in a div with `opt.className` / `opt.id`), an Element, or `''` for nothing.
- app.js `renderDash` clears `#main` and calls `NBDDash.render(main)`: every card in order, each in its own try / catch. A card that throws shows "X could not load ... Error log" in its place and goes to the on-device error log; the rest still draw.
- `NBDDash.refresh(id)` redraws one card. A card registered after the Dashboard drew appears at once, in place.
- Order: Today 10, week strip 20, floors 30, streaks 32, stats 40, review 50, North Star 60, progress 70, weight 72, measurements 74, program header 80, habits 82, all pages 86, money 90, data 92, Apple Health 94.
- Registered: the six core cards (app.js), week strip, stats, progress + heatmap, Apple Health, Today (Next up).
- **Adopted (for the join):** review (`review-ui.js`), weight (`tracker-history-ui.js`), measurements (`measurements-ui.js`), money (`money-ui.js`) and export (`export-ui.js`) still wrap `renderDash` and insert themselves. Those files belong to other lanes. `NBDDash.adopt(id, order, '.rv-dash')` in app.js moves their boxes into place with a MutationObserver on `#main`. At the join, each one turns into a `register()` line in its own file, its wrapper is deleted, and the matching `adopt` line in app.js goes.
- New cards from the FOOD, INSIGHTS, PLAN and RESTORE lanes: pick a free order number and call `NBDDash.register` once.
- Desktop: the core cards now stack one per row. They used to pair in a two-column grid.

## 2. Streaks (`js/streaks-logic.js`)

- Workout Streak counts Monday-to-Sunday weeks that hit the coach's weekly goal, using finished coach sessions. It matches the Stats tile's Week streak. The old card counted the Monday habit tick in row 1.
- Win Streak counts days at 67% of the floors, Monday to Saturday (Joe, 2026-11-09). A Sunday that is not a win is skipped, neither a break nor a count; a met Sunday counts. A missing workday breaks it. Today can't break it before midnight.
- The day page brief's old "TRAINING STREAK" tile (pages in a row with exercise rows) keeps its name (Q13, 2026-11-09) and now counts the same Workout Streak, with a line saying what it counts, through `dsWorkoutStreak(dk)` in app.js.
- The card shows both rules, plus "best" and "this week".
- **Left for SYNC / the join:** `ds-firebase-sync.js computeStreaks` still uses the old page-sequence rules for the cloud doc.
- **Left for Joe:** the habit list. Habits are stored per page as `habit-<row>-<day>` by position, so making the list editable would shift every stored tick. Doing it cleanly needs habit ids and, as the audit suggests, one tick per day. That is a data-model decision.

## Review fixes (same day)

- Win Streak skips Sundays (above). streaks-logic.js?v=2.
- dash-registry `place()`: two cards at one order number (two adopt ids, a box inserted twice, two register ids) used to swap forever and crash the tab. An equal order now counts as in place, and the observer drops the records of its own moves.
- app.js no longer needs dash-registry.js to draw: without `NBDDash`, `dashFallback` mounts the core cards in order, each in its own try / catch. The register / adopt block is behind `if (window.NBDDash)`.
- The day-page streak tile (above).
- Still open: `ds-firebase-sync.js computeStreaks` (SYNC lane) has its own rules for the cloud doc and can call `NBDStreaks`; register / adopt do not warn on a duplicate order number.

## Tests

- `tests/ds-dash-registry-2026-11-29.test.js`: Chromium, 47 checks (sections 5-7 from the review fixes), has its own CI step.
- `tests/ds-streaks-logic-2026-11-29.test.js`: node bucket, 30 checks.
