# CPA year-end package (flag `cpaYearEndPackage`), 2026-12-27 (J-086)

One spreadsheet for the company's CPA, from a button on Money. Ships dark. Costs nothing to
run each month: no new service, no new package. Every number in this repo's tests and sample is made up.

## What is in the file

| Sheet | What it holds |
|---|---|
| Start here | the year at a glance, what is still missing, money by month, how it ties to Money's Spent |
| Costs by tax line | totals by suggested Schedule C line, then by NBD Pro category with sales tax apart |
| Job profit | one row per customer with money in or out that year |
| Subs and 1099s | paid to each sub or crew, W-9 on file or not, card kept apart from cash, check and Zelle |
| Stripe | charged, refunded, disputes lost, fees and payouts by month |
| Still missing | every item to fix, one row each, and the cost files that were loaded |
| For the CPA | what the CPA decides, with a blank column for the answer |
| Every cost | the rows behind the totals |

## Rules that matter

- **The owner only.** `companies/{id}.ownerId`, else the login the company is keyed by. A company admin,
  manager, rep, viewer or platform admin is refused, and so is a request that names another company.
- **It reads and builds.** It writes nothing, keeps no copy, and sends nothing. The owner decides who gets it.
- **Unknown is said, never $0.** If customers, invoices, costs, subs or suppliers can't be read there is no
  file. If Stripe, ad spend or the import list can't be read, the file says so.
- **No profit for a job with a cost missing**, the same rule as Job Profit.
- **No tax ID, card, phone, email, street address or note.** A number like that typed into a name comes out
  as `[number left out]`. A W-9 shows as on file, asked for, or missing.
- **Not tax advice.** Every tax line is a suggestion. Line numbers follow the IRS 2026 draft Schedule C, so
  "Other expenses" is 27b and equipment rental is 20a. The hints in `expense-config.js` (the Expenses CSV) still
  say L27a and L20b, from an older form.

## Where each figure comes from

It adds no second version of a figure. `tests/cpa-year-end-package-2026-12-27.test.js` runs both and compares:

- Collected: `paymentsOf` in `agent-mcp-logic.js`, each payment on its own day, refunds off.
- Costs: amount plus tax, credits off. Costs + mileage + estimates = Money's Spent.
- Job profit: `jobProfit` in `job-cost-audit-logic.js`.
- Subs: the payee matching of `sub-paperwork-logic.js` and Money's yearly 1099 limits, before sales tax. It
  counts `subcontractor` and `direct_labor`, and only what was not paid by card counts toward the limit.
- Stripe: the rules of `monthTotals` in `stripe-ledger-ui-logic.js`. Fees are not in the cost total.

## Where the code is

- `functions/year-end-package.js` (`yearEndPackage` callable: gate and reads), `functions/year-end-package-logic.js`
  (figures and sheets), `functions/xlsx-lite.js` (writes the workbook on top of `zip-lite.js`).
- `docs/pro/js/year-end-package.js` and its CSS: the screen. `money-dashboard.js` loads them on the first press.
- `node tests/lib/year-end-world.js sample.xlsx` writes the made-up sample.

## What it can't tell

NBD Pro can't see the bank, so it can't tell which costs were never loaded. A month with no costs is named.
Loan interest, owner draws, home office and equipment from earlier years are not in it.

## Still open

- The CPA's preferred format is not known. The last sheet row asks.
- Found, not changed here: Money's `computePnL` still counts voided costs (`deleted: true`) in Spent, Top
  Suppliers and the 1099 worklist. This file leaves them out, so the two differ when a cost was voided or a
  cost import was undone.
- 2026-12-28: Money's Collected no longer counts deleted invoices, so it agrees with this file (it was adding
  cleaned-up duplicates back in). A voided invoice nobody paid is no longer listed here as a payment with no
  date; it was only on the missing list, never in the income.
- 2026-12-28: `computeFullAnalytics` in `analytics-kpi.js` (total revenue, this month, the monthly trend and
  their lists) and `pages/leaderboard.js` leave deleted invoices out too, so every revenue figure follows one rule.
  2026-12-29: both pages also count an invoice that has no `createdBy` for the person in its `userId`. They read only
  `createdBy`, so a server- or script-written invoice was in Money and in this file but not there.
