# Job Profit layout (L18), 2026-12-27

Third layout of JFK's all-layouts plan (J-078), after [Morning Huddle](CRM-LAYOUT-MORNING-HUDDLE-2026-12-27.md).
Optional, under Settings > Layouts > More layouts. Nobody is moved to it.

## What it shows

- Four numbers: margin on finished jobs, finished jobs with costs missing, margin on jobs being built, jobs over their planned cost.
- Being built: the signed price before tax beside the estimate's own cost and what was really spent. Whatever ran over
  counts at what it cost, the rest at the plan.
- Finished: money collected minus the costs logged in Expenses, by all time, 12 months or 90 days.
- Finished, money still owed: money in minus costs would read as a loss, so these show the margin once paid and stay out
  of the finished margin. Reports counts such a job on what has been collected so far, so the two can differ until it is paid.
- A job opens to planned and spent bars by kind, with Add a cost (the CRM's own expense form) and Open customer.

## Where the figures come from

No new money rule. `profit-logic.js` reads `jobProfit()` (`job-cost-audit-logic.js`, the same as Reports), and
`jobFromEstimate()` / `costBuildup()` (`margin-floor.js`). The planned cost is only as right as the cost saved on the
estimate, so estimates saved before the buy-cost fix (#3743) can carry the old figure.

Unknown is said, never counted: no crew cost or no materials means "costs missing" and no margin; an estimate with an
uncosted line, or changed after signing, gives no planned margin; a list that did not load shows no figure at all.

## Who can see it

The owner's login only: solo, the login the company is keyed by, or role owner / admin (`LayoutRegistry.ownerOf`, the
same test as `numbers-data.js` `isOwner`). `owner: true` in the registry keeps it out of the picker, the Menu and search
for everyone else, and stops it resolving even as a company default or lock. The screen checks again before every read
and paint, clears itself when the login stops being the owner's, and keeps nothing on the device. No customer page loads
the layout engine.

This is a screen rule. `firestore.rules` already lets a company's managers read its expenses and its staff read
estimates with their saved costs; this layout does not change that.

## Left out on purpose

Overhead and net profit, what the lead cost, approved change orders on a job still being built, and the CSV export in JFK's spec. The export would
put costs in a file that leaves the CRM.

Tests: `tests/layout-profit-2026-12-27.test.js`, painted in `tests/layouts-visual-audit/profit.section.js`.

## 2026-12-27, first live check

On the live site it once sat on "Still loading" with a good connection. It asked for payments a single time, and that answer can be dropped: a cold connection, or the company landing on the login while the read is out (collected-revenue.js holds rows per login, company and role). It now asks again every 3 seconds until the payments are held, and reads the costs again when the login's company or role changes. A read that failed still says so and offers Retry.
