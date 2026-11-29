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
- Win Streak counts calendar days at 67% of the floors. A missing day breaks it. Today can't break it before midnight.
- The card shows both rules, plus "best" and "this week".
- **Left for SYNC / the join:** `ds-firebase-sync.js computeStreaks` still uses the old page-sequence rules for the cloud doc.
- **Left for Joe:** the habit list. Habits are stored per page as `habit-<row>-<day>` by position, so making the list editable would shift every stored tick. Doing it cleanly needs habit ids and, as the audit suggests, one tick per day. That is a data-model decision.

## Tests

- `tests/ds-dash-registry-2026-11-29.test.js`: Chromium, 32 checks, has its own CI step.
- `tests/ds-streaks-logic-2026-11-29.test.js`: node bucket, 22 checks.
