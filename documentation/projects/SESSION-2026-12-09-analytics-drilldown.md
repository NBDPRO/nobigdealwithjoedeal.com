# Session 2026-12-09 — Analytics tiles open their records

## Update 2026-12-14: refreshed onto main

`main` reached `36b072fba` (#3424, #3452, #3433 and the Dec 11 to 13 fixes landed) while this branch sat in draft, and its
loader tag is 290. This branch merged #3435's refreshed head, which carries `main`, and writes these numbers.
`script-loader.js?v=295` on both pages. Where both sides changed an asset, the merged bytes got a number neither side
served: `dashboard-actions.js?v=29` (main 27, #3435 28), `crm-pipeline.js?v=62` (main 61), `profit-tracker.js?v=10` (main's
#3462 and this branch's Avg Margin card both wrote 9 on different bytes, which git cannot see) and `dashboard-main.js?v=9`
(#3435 writes 7 and #3434 writes 8). Where only `main` changed an asset its tag is main's; where only this branch did it
keeps its own (`crm.js` 40, `dashboard-api.js` 14, `money-dashboard.js` 18). `analytics-kpi.js` changed on both sides
(#3462 added the `invoiced` stage and label), so the loader's `analytics` entry keeps this branch's 23, above main's 15;
the file keeps the null-prototype stage-label map and takes main's new `invoiced` label.
No ceiling is raised: the one ceiling edit in this diff is #3435's lowering to 2595 KB.

## Update 2026-12-10, second review round

Independent reviewers checked the branch again. Fixed here, each with a failing check first:

- **Money, Remind.** Since D2 the Collections Queue lists invoices that are not due yet, and each row still had a Remind button. Its text says the invoice "was due" a date and its header says "0d overdue". Remind now shows on overdue rows only, the same rule as "Move to Collections" (`tests/unpaid-invoices-money-2026-12-10.test.js`).
- **D4.** "Open CRM" and "Open Money" from a list now open that page at the top. Before, on a phone, the filtered CRM opened part way down its list with the "N in stage" label off screen (`tests/analytics-crm-filter-2026-12-10.test.js`; checked on the real page at 390 px: scroll 0, was 962).
- **The CRM label** keeps the board's note on what it hides: "2 in stage · 3 hidden (prospects, snoozed, or another pipeline tab)", so a count lower than the list's says why.
- **The sheet.** Changes:
  - A supplier merged from two spellings is named by its newest cost, as on Expenses.
  - An invoice with no customer name shows the customer's name from the book, as on Money: the lead's `name` first, then first and last name, as Money's Collections Queue reads it (a lead holding both used to read "Pat Doe" here and "Pat and Sam Doe" on Money).
  - Revenue is summed in cents, each payment rounded to the cent, as on Money.
  - A source of only spaces is "no source", in Analytics and in the CRM filter together.
  - The phone Back button closes the sheet.
  - The tile chevron no longer sits on the label.
  - New suite: `tests/analytics-sheet-details-2026-12-10.test.js`. It also pins the sheet basics the review found untested.
- **D6.** No role claim counts as the owner only on a solo account: no companyId, or companyId equal to the person's uid (the canvasser rule in `dashboard-bootstrap.module.js`). A team member whose role reads empty or null gets no cost list and no other rep's list. Not covered: a claims read that fails and leaves `{}` still looks like a solo owner.
- **Analytics view while the file loads.** It says "Loading analytics…". If the download fails it says "Could not load Analytics. Check your signal and try again." Before, it was blank.
- **Leaderboard, Back while the list file loads.** A rep-row tap before `analytics-kpi.js` is in loads it first. If the person pressed Back before it arrived, the rep's won-jobs sheet opened over the CRM and locked the scroll. It now opens nothing (and says nothing) once `#view-board` is no longer the active view; coming back to the Leaderboard before the file arrives still opens the list (`tests/leaderboard-rep-tap-lazy-2026-12-10.test.js`).
- **Edges pinned by mutation testing** (each check fails on its mutant): a lead with only `name` names its invoice; the Home row's top source is "Unknown" when the source is only spaces; a sheet of exactly 200 rows has no "Showing the top" note; a cost with no date does not name a merged supplier over a dated cost; Money's queue at exactly 20 unpaid invoices has no empty "Show 0 more".

Versions on this branch now (2026-12-14, after the refresh onto `main` `36b072fba` and #3435's head `d950edc0a`): `analytics-kpi.js?v=23` (ScriptLoader `analytics` bundle), `money-dashboard.js?v=18` (`money` bundle), `crm.js?v=40`, `crm-pipeline.js?v=62`, `dashboard-api.js?v=14`, `dashboard-actions.js?v=29`, `dashboard-main.js?v=9`, `profit-tracker.js?v=10`; `script-loader.js?v=295` on both pages. Dashboard shipped local scripts: 2,648,576 of 2,657,280 B (8,704 B room), blocking 89,670 of 90,112 B (442 B room); customer page: 1,367,366 of 1,420,288 B (52,922 B room); measured 2026-12-14. The template-deferred figure in the table below is unchanged (73,218 B), and the table's other rows are the 2026-12-10 figures.

Left for Jo (asked in the PR):

- **D8, the two margins differ.** The Home Avg Margin card (`profit-tracker.js`) counts the cost fields typed on a customer's cost panel and takes a per-job overhead percentage out of "profit". The Analytics Gross Margin tile counts the Expenses ledger. In a made-up test book the two figures differed widely, and the card's job was missing from the list the tap opens. Should the card count the Expenses ledger like Analytics and Money? Or should it say what it counts and open somewhere else?
- **D8, the card is seldom on screen.** On `dashboard.html`, `profit-tracker.js` loads only with the Expenses bundle, so the Dashboard row has no Avg Margin card until Expenses has been opened. A later repaint of the row (`renderKPIRow`, for example once the invoices load) drops it again. This was already so on main. The tap wiring works when the card is there. It was not made more visible here, because of the question above.
- **A cost row with no costType** (old rows only) is a job cost on Expenses but overhead on Analytics and on Money; the two agree with each other. Making both follow Expenses needs the category list in two more files.
- **A customer's name, three orders.** The Analytics Unpaid and Revenue rows now name an invoice that has no customer name the way Money's Collections Queue does (the lead's `name`, then first and last name). The other Analytics lists, and the customer page the Unpaid row opens, read first and last name first, and the Leaderboard sheet reads `name` first and then `customerName`. They differ only for a record that holds both a combined `name` and first and last names (a comment in `invoice-pipeline.js` says none of 29 leads checked carried `name`). Which order should win everywhere?

## Update 2026-12-10: where this branch stands now

**What it is.** Branch `claude/analytics-deeplink-1781000009` (PR #3432) is now the one Analytics pull request for main. It holds the three earlier Analytics PRs (#3426 tap-through lists, #3430 Leaderboard rep rows, #3432 lists that open the CRM filtered) and the lazy load from #3435 ([SESSION-2026-12-10-analytics-lazy-load](SESSION-2026-12-10-analytics-lazy-load.md)). The parts of the note below that say "not done yet" are out of date: the Leaderboard rows and the filtered CRM links are built. The merge steps in the lazy-load note ("For the open Analytics branches") are done on this branch.

**Start-up cost.** `analytics-kpi.js` has no script tag any more. It is the ScriptLoader `analytics` bundle (`js/analytics-kpi.js?v=21`; v=22 after the second review round, above) and loads when the Analytics & Leaderboard view or the Dashboard view opens. Measured with the pinned esbuild 0.28.2 on this branch's head (`tests/dashboard-boot-budget-2026-10-03.test.js`; every shipped gate ran and passed; no ceiling was raised):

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

- **D1** (Analytics loads on first open, no ceiling raise): done by the lazy load ([SESSION-2026-12-10-analytics-lazy-load](SESSION-2026-12-10-analytics-lazy-load.md)); no ceiling was raised.
- **D4** (phone screens open at the top): the buttons in a list open their page at the top (second review round, above). Not checked on a real phone yet.
- **D2** (Unpaid Invoices): each invoice opens that customer's page, the bottom button reads "Open Money", and Money lists every unpaid invoice. Done in task 3.
- **D3** (costs counted as on Expenses): sales tax included, voided payouts left out, and supplier names that differ only by a suffix such as ", LLC" grouped as one. Done in task 2. A test feeds one ledger to the real `expenses.js` and to Analytics and compares the two.
- **D6** (team-wide and cost lists for the owner and managers only): the cost and profit lists (direct costs, gross margin per job, spend this month, overhead, spend by supplier) are built only for the owner (no role claim on a solo account, the owner claim, the owner or admin role) and managers (company_admin, manager). A sales rep or a viewer keeps the numbers and their own customers' lists, and the cost tiles and supplier bars do not look tappable for them. The door-knock list holds the signed-in person's own knocks, for everyone: Analytics has always read knocks by `userId`, so the owner's Knocks tile and list are their own knocks too, not the team's (the `myKnocks` filter changes nothing today). On the Leaderboard, another rep's row opens their won jobs only for the owner and managers. Done in task 4.
- **D7** (AI Texting and Adjuster Tactics): no list in this PR. A test checks the two cards do not look tappable. Done in task 2.
- **D8** (Avg Margin card): wired: the margin card on the Dashboard view's number row opens Analytics, like the Close Rate card. But the card is seldom on screen, and its margin is counted differently from the Analytics tile it opens; both are questions for Jo (second review round, above).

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
- Tiles and bars carry `data-ak-drill` with `role="button"` and `tabindex="0"`; Enter and Space open them. (Out of date since D6: a sales rep's or viewer's cost tiles and supplier bars are not buttons.) The sheet shows the top 200 rows, sorted by amount, and says when it is cut.

## Not done yet

(As of 2026-12-09. Since built on this branch: the Leaderboard rep rows and the filtered CRM links.)

- Leaderboard rep rows (`dashboard-api.js renderLeaderboard`) are not tappable yet.
- Catch up my numbers (job type, lost / not accepted, insurance vs retail, final price and change orders, rep, source, dates, reviews) is the next build, separate PR.
- Filtered deep links (for example Money opened already on unpaid) need each target page to read a filter; today the button opens the page.

Test: `tests/analytics-drilldown-2026-12-09.test.js`.
