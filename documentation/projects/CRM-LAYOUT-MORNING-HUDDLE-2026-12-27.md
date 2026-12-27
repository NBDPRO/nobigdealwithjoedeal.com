# Morning Huddle layout (2026-12-27, J-078)

The first of the ten new layouts in the all-layouts audit (spec §6.1), picked first in the phased plan. Pick it in Settings > Appearance > Layouts, or from any layout's Menu > Switch layout. Nobody is moved to it.

**What it answers at the start of the day:** where am I going, what is the weather doing, who needs an answer, which jobs are not ready, and what cash is late. "Close out the day" turns the same screen into the evening list.

| Part | Where the number comes from |
|---|---|
| Next stop, Navigate, drive time | `js/next-stop.js` in `[data-ns-slot="huddle"]` |
| Stops, route, Needs a decision, overdue cash | `NBDToday.compute()`, the same plan Today and Focus read |
| Hot closes | `NBDClosesWeek.rows()`: not stale, 50% likely or better |
| Crew readiness, Jobs at risk | `NBDProductionLogic` + `NBDProduction.loadTenantOrders()`: jobs from today through six days out |
| Weather | `js/roof-weather.js` `outlook()`: weather.gov hourly at the first stop with a map pin |
| Cash, What closes this week | the shared cards in their slots |

Rules it holds:

- A list that could not load says so with Retry, never a zero. `production.js` now says when the material orders read failed (`tenantOrdersFailed()`); it used to look the same as "nothing ordered".
- Overdue cash, the Cash card and invoice rows are drawn for the owner and a company admin only.
- Nothing sends and nothing is written to the CRM. Draft is the estimate follow-up's own share sheet; Remind opens the phone's messages with the words typed, after the "ok to text?" check.
- "Save today's stops offline" keeps today's list on the device (`nbd_huddle_day`), cleared at sign-out, ignored the next day and for another account.
- Sunlight mode is the device's own setting, shared with Field App.

What a job can be missing: a crew, a permit answer, a material order, a delivery date, or a delivery that lands after the start day. A job already under way, a warranty visit, and a job whose stage already says materials are ordered (with no order logged) are not flagged for materials.

Left out on purpose: the anonymous layout usage count (`firestore.rules` lists the layout ids, so that is its own change) and an AI summary.

Tests: `tests/layout-huddle-2026-12-27.test.js`; painted checks in `tests/layouts-visual-audit/huddle.section.js`.
