# Session 2026-12-09 — Analytics tiles open their records

## Update 2026-12-10: where this branch stands now

**What it is.** Branch `claude/analytics-deeplink-1781000009` (PR #3432) is now the one Analytics pull request for main. It holds the three earlier Analytics PRs (#3426 tap-through lists, #3430 Leaderboard rep rows, #3432 lists that open the CRM filtered) and the lazy load from #3435 ([SESSION-2026-12-10-analytics-lazy-load](SESSION-2026-12-10-analytics-lazy-load.md)). The parts of the note below that say "not done yet" are out of date: the Leaderboard rows and the filtered CRM links are built. The merge steps in the lazy-load note ("For the open Analytics branches") are done on this branch.

**Start-up cost.** `analytics-kpi.js` has no script tag any more. It is the ScriptLoader `analytics` bundle (`js/analytics-kpi.js?v=21`) and loads when the Analytics & Leaderboard view or the Dashboard view opens. Measured with the pinned esbuild 0.28.2 on this branch's head (`tests/dashboard-boot-budget-2026-10-03.test.js`; every shipped gate ran and passed; no ceiling was raised):

| Page | Shipped bytes | Ceiling | Room |
| --- | --- | --- | --- |
| Dashboard, all local scripts | 2,648,143 B | 2,657,280 B | 9,137 B |
| Dashboard, blocking scripts | 88,484 B | 90,112 B | 1,628 B |
| Dashboard, template-deferred | 73,218 B | 74,752 B | 1,534 B |
| Customer page, all local scripts | 1,416,467 B | 1,418,240 B | 1,773 B |
| Customer page, blocking scripts | 15,779 B | 16,384 B | 605 B |

**What the four follow-up tasks changed (2026-12-10).**

1. The lazy load is merged in. A Leaderboard rep-row tap before the analytics file is in loads it first and shows the row as busy. If the load fails it says "Could not open the list. Check your signal and try again." (`tests/leaderboard-rep-tap-lazy-2026-12-10.test.js`).
2. Every list matches its tile. Conversion lists exactly the won and lost jobs the rate counts. Avg Deal, Gross Margin, Revenue (a refund stays on its invoice), Knocks and Photos list what the tile counts. The sheet shows exact amounts, and a credit reads -$53. A stage, source or supplier named like `constructor` or `__proto__` no longer breaks the view (`tests/analytics-drilldown-2026-12-09.test.js`).
3. Unpaid Invoices: each invoice in the list is a link to that customer's page, and the bottom button reads "Open Money". The tile counts only invoices with money still due. Money's Collections Queue now lists every unpaid invoice, overdue first, then "Not overdue yet" (`tests/unpaid-invoices-money-2026-12-10.test.js`).
4. The sheet now works like the app's other dialogs (the shared `nbdOverlay` contract in `overlay-a11y.js`): focus moves in, Tab stays inside, Escape and the close button close it and put focus back on the tile or row, and the page behind it does not scroll while it is open. A Leaderboard row with no list (the door-knocks-only row, a rep with no win) is not a button. A screen reader hears a row's name, its figures and "Opens their won jobs." The CRM's "N in stage" and "N from source" label now counts the customers the board shows, not leads it hides (prospects, snoozed leads, another pipeline tab). Tests: `tests/analytics-sheet-access-2026-12-10.test.js`, `tests/analytics-crm-filter-2026-12-10.test.js`.

**The owner's decisions and how each is met.**

- **D2** (Unpaid Invoices): each invoice opens that customer's page, the bottom button reads "Open Money", and Money lists every unpaid invoice. Done in task 3.
- **D3** (costs counted as on Expenses): sales tax included, voided payouts left out, and supplier names that differ only by a suffix such as ", LLC" grouped as one. Done in task 2. A test feeds one ledger to the real `expenses.js` and to Analytics and compares the two.
- **D6** (team-wide and cost lists for the owner and managers only): the cost and profit lists (direct costs, gross margin per job, spend this month, overhead, spend by supplier) are built only for the owner (no role claim, the owner claim, the owner or admin role) and managers (company_admin, manager). A sales rep or a viewer keeps the numbers and their own customers' lists, and the cost tiles and supplier bars do not look tappable for them. The door-knock list holds a rep's own knocks only. On the Leaderboard, another rep's row opens their won jobs only for the owner and managers. Done in task 4.
- **D7** (AI Texting and Adjuster Tactics): no list in this PR. A test checks the two cards do not look tappable. Done in task 2.
- **D8** (Avg Margin card): the margin card on the Dashboard view's number row (it shows when job costs are tracked) now opens Analytics, wired like the Close Rate card. Done in task 4.

**Still open.**

- Analytics reads the invoices the signed-in person created (`createdBy`), while Money reads the whole company's for staff, so an owner or manager can see different unpaid totals on the two pages. This needs a decision on whose invoices each page shows.
- The number cards on the Dashboard view's row (Active Pipeline, Revenue, Close Rate, New Leads, Doors Verified, and now Avg Margin) respond to a tap but have no tab stop, so a keyboard cannot reach them. That was already so before this branch; the Avg Margin card matches the others.
- A viewer still opens the stage, source and pipeline lists for the whole team's customers, the same customers the CRM board already shows a viewer. D6 was read as covering cost detail and other reps' work only.
- Nothing on this branch has been tried on a real phone yet. The checks that need one are listed for the PR description.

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
