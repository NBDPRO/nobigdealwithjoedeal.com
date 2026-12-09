# Session 2026-12-09 — Analytics tiles open their records

Jo asked (phone, 2026-12-09) that the buttons on Analytics & Leaderboard open the thing behind them, "everything of value … a full breakdown if not its own page".

## Decided (multiple choice with Jo)

- A tap opens a sheet listing the records behind the number, with one button to the existing page that owns them (Money, CRM, Estimates, D2D, Photos, Expenses). No new pages to maintain.
- Scope: all twelve number tiles plus the stage, source and supplier bars.

## Built (`docs/pro/js/analytics-kpi.js`)

- `computeFullAnalytics` now returns `drill`: row lists built from the same sets each tile counts (invoices owed, payments collected, active job records, won/lost, estimates, direct/overhead/month expenses, per stage, per source, per supplier). Test pins each list's total to its tile.
- Tiles and bars carry `data-ak-drill` with `role="button"` and `tabindex="0"`; Enter and Space open them. The sheet shows the top 200 rows, sorted by amount, and says when it is cut.

## Not done yet

- Leaderboard rep rows (`dashboard-api.js renderLeaderboard`) are not tappable yet.
- Catch up my numbers (job type, lost / not accepted, insurance vs retail, final price and change orders, rep, source, dates, reviews) is the next build, separate PR.
- Filtered deep links (for example Money opened already on unpaid) need each target page to read a filter; today the button opens the page.

Test: `tests/analytics-drilldown-2026-12-09.test.js`.
