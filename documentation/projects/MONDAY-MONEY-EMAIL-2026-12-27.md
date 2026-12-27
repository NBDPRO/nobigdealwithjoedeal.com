# Monday money email (2026-12-27, J-058)

**Why:** Joe's PC is often off, so the weekly money check should not depend on it. This runs on the server. Joe asked for it on 2026-12-27, saw a made-up sample and said to merge it and switch it on the same day.

**What it is:** `mondayMoneyEmail`, Mondays 07:45 Eastern, one email to the platform owner's own address (`users/{NBD_OWNER_UID}.email`) and nobody else. It covers the Monday to Sunday that just ended, in the company's time zone. It reads the owner's company only and writes nothing.

**Switch:** `MONDAY_MONEY_ENABLED=true` in `functions/.env.nobigdeal-pro`. Anything else = the run works out the numbers and logs counts only (no names, no amounts). To turn it off, set it to `false` and deploy.

**Why not the Agent inbox:** every `company_admin` can read it, and spend, cost and margin are owner-only.

## Where each figure comes from

| In the email | The rule it uses |
|---|---|
| Spend and leads by source | `weekly-logic.js` `weekReport`, the Weekly tab: the monthly spend the owner typed, split by day, and the source the owner confirmed |
| Spend with no month typed | The prices on that week's own leads (Thumbtack sends one with each lead), as `numbers-logic.js` `spendBySource` does. Labelled "from lead prices" |
| Jobs won by source | `stage-roles.js` `isSale` on `jobs-logic.js` `jobRecords`, dated by `leaderboard-aggregate-logic.js` `saleDateMs` |
| Margins | `job-cost-audit-logic.js` `jobProfit`, the profit scoreboard. `functions/` cannot load `docs/`, so there is a byte-identical copy, pinned by the test |
| Unpaid balances | `invoice-owed.js` and `ky-insurance-law.js` `invoiceOverdue`; a linked copy of an invoice counts once (`external-invoice.js` rule) |

## What it never does

- Show $0 for something it could not read. It says "could not read". If the customers themselves cannot be read, the run fails and nothing is mailed (the heartbeat reports it).
- Give a margin to a finished job with its crew / sub or material cost missing. Those jobs are listed by name instead, all of them, not only last week's.
- Tell Joe to chase a Kentucky insurance job that is on the KRS 367.626 hold.

## What the owner has to put in

- Yelp's spend for each month (and any other source with a bill): "Where customers came from", Weekly tab. That screen is behind the `leadSourceFixer` flag.
- The confirmed source on each lead, in the same place.
- Crew / sub and material costs on each job (Expenses; the Job cost auditor lists what is missing).

## Known limits

- Margins are per customer, as on the scoreboard: a repeat customer's jobs share one set of payments and costs.
- A margin uses money collected so far. A job that still owes money says so next to its margin.
- Lead prices do not take off Thumbtack refunds.

**Test:** `tests/monday-money-2026-12-27.test.js` (made-up company in `tests/lib/monday-money-world.js`).
