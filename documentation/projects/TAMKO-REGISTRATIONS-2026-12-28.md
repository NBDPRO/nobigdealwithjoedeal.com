# TAMKO registration tracker (flag `tamkoRegistrations`), 2026-12-28 (J-090)

Counts down the 90 days to register each TAMKO warranty, says "ready" only once the customer
has paid in full, and counts the year's registrations. Ships dark, and only the platform company's
owner and admins can ever see it. Joe registers each roof himself on TAMKO's site; nothing here
contacts TAMKO or a customer.

## The rules, and where each comes from

| Rule | Source |
|---|---|
| Register within 90 days after the installation is complete | TAMKO's public Shield warranty (tamko.com, products sold on or after 2026-11-01) |
| It takes effect only once the contractor is paid in full | same |
| At least 3 kinds of TAMKO parts: ice and water, synthetic underlayment, starter, hip and ridge | same |
| Heritage, Titan XT and StormFighter FLEX are listed; HailGuard has its own version | same, and TAMKO's public warranty chart (2026-10) |
| How many a year, and which papers to have ready | the company's own TAMKO agreement: typed into the screen, never in this public repo |

TAMKO's document does not define "complete". The tracker uses the day the roof was finished.

## What it reads

- **Finished:** the Finished-job check's own rule (`JobCloseout.isFinishedJob`).
- **The finish day**, first one found: the day the owner typed on the tracker; the day typed for a job that
  skipped scheduling (`completedBackfill`); the first move to Install Done (`installCompletedAt`, then
  `stageHistory`). A sale, close or payment date is never used. With none, the roof asks for a date.
- **Paid in full:** `ReviewEngine.paidInFullFor`, the rule the review ask uses. It counts a closed job with no
  invoice on file as paid. Until payments load, nothing is called ready.
- **The shingle:** the estimate the job was sold on (`roof-systems.js` codes, else the line's words). Economy
  is left out. A finished roof (Work Type or package says so) with nothing to go on is listed apart and
  asks. Any other finished job with no shingle on file can be added by hand: most older jobs have no estimate.
- **Heritage** is shown as an extra while it can still count, and never as late: the quote does not promise it.

## What it writes

- `warrantyReg` on the job: `{ maker, status, registeredOn, finishedOn, by, at }`. It is in `JOB_FIELDS`, so each of a
  customer's jobs keeps its own. `installCompletedAt` is not touched: customer follow-ups read it.
- `companyProfile.tamkoRegistrations`: `{ goal, startMonth, papers }`.

## Where the code is

`docs/pro/js/tamko-registrations-logic.js` (rules, pure), `tamko-registrations.js` (screen), and its css. `dark-features.js`
loads them on the dashboard, `job-closeout.js` on the customer page through
`tamko-registrations-card.js` (its own file, so the customer page's boot scripts stay under budget), both only with
the flag on.

## The two price lines

- **Manufacturer Warranty Registration (`WAR MFG`)** is off the platform company's pickers. Saved estimates keep it, and so
  does the Warranty Compliance check, whose total includes it.
- **Jobsite Protection & Warranty Registration (`LAB JSP-SYS`)** on a TAMKO roof sold as one package now reads
  "Jobsite Protection (Tarps/Ground Cover)". It has no price there and no total moves.
- **On a new TAMKO insurance scope** the same line was priced, and the price held the cost of registering a GAF System
  Plus warranty the roof never gets. Joe, 2026-12-27: "Take it out". `insuranceLineCode` in `roof-systems.js` now quotes plain
  `LAB JSP` there, in the preview, the saved quote and the builder insert, so those totals come down. GAF, cash, Economy (it names no maker),
  other companies and every saved estimate keep the old line. This is not behind the flag.
- Not covered: a saved GAF insurance estimate whose shingle is changed to TAMKO inside the estimate builder keeps its
  line, because a saved estimate's own lines are never swapped.

## To turn on

Set `tamkoRegistrations: true` on the owner's `feature_flags/{uid}`, then type the goal, the year's first month
and the papers under **Set your goal**. `functions/jobs-logic.js` changed too, so functions deploy with it.
