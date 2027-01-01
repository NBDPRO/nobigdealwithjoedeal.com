# One Reports page, and saved views (2026-12-29)

Switch: `reportsPage` (feature_flags, off). Off = nothing is fetched and Reports is the one long page it was.

**What it is.** Reports gets tabs: Money, Sales, Production, Claims, Photo and rep reports, My views. Panels already on
the page are shown under a tab and keep drawing themselves; a report that lives on another screen gets a card that opens
that screen. `docs/pro/js/reports-page.js` works out no number. A card shows only when that report's own switch and role
rule pass.

**My views.** Pick a list (customers and jobs, estimates, invoices, payments, expenses), columns, filters, one way to
group (count, total or average), see it as a table, download it. `report-views-logic.js` takes every figure from the
module its own screen uses; the test pins each one to that module.

**Saved at** `companies/{companyId}/reportViews/{id}`: the question only, never a customer or a number. Private, or
shared with the company. A view with costs, profit or the expense list is the owner's alone (the Job Profit gate), kept
by `firestore.rules`: the lists of open columns there and in the logic file are the same (tested). No new index.

**Not built: sending a view on a schedule.** The server has no copy of the rules behind these figures
(`numbers-logic.js`, `collected-revenue.js`, the company's own stages), and each person's email would have to be run
with that person's own reach into the records. It needs its own change, with those copied and pinned first.

**Tests:** `tests/report-views-2026-12-29.test.js`, `tests/firestore-rules.report-views.test.js` (emulator, own CI step).
