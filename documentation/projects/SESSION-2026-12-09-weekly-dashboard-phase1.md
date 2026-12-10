# Weekly dashboard, Phase 1 (2026-12-09)

## Update 2026-12-10: what changed today (read this first)

The 2026-12-10 review found the branch not ready to merge. Four passes fixed it, each test first. Steps 4 and 5 below are
out of date on the Monday digest: it no longer shows spend or alerts, and it reads only the owner's bookings (see below).

- **Start-up bytes.** The Weekly tab's reads had gone into `numbers-data.js`, which loads at dashboard start-up, and the
  dashboard went over its shipped boot budget. They now live in `weekly-data.js`, which only the lazy "Where customers came
  from" bundle loads. Measured with the pinned esbuild 0.28.2, shipped local script bytes on the dashboard: this branch before
  the fix 2,686,675 (723 over the 2,685,952 ceiling); now 2,685,536 (416 under); main 2,685,438. No ceiling changed.
- **Weeks in the company's time zone.** A week is Monday 00:00 to Sunday 23:59:59.999 in the company's zone
  (`companyProfile.timezone`, then `timeZone`, else America/New_York), never the phone's or the server's. The tab, the spend box
  and the Monday digest all use it. The two 2026 clock-change weeks come out at 167 and 169 hours.
- **What counts.** A new lead is a customer that entered the pipeline that week: `promotedAt` for a promoted door-knock prospect,
  else `createdAt`, plus a repeat customer's new job (added with "Add job") in the week it was added. CSV imports, prospects,
  deleted and test leads are not new leads; leads with no readable date are reported, not dropped. Booked = a live Cal.com
  booking on the owner's own calendar (a lead whose bookings are all cancelled is not booked; no booking doc falls back to
  `inspectionDate`). Only the 18 real source keys are sources; anything else is "Not confirmed yet". The tab and the digest
  run the same `weekly-logic.js` on the same inputs, and a test compares them on one fixture.
- **Owner only.** The Weekly tab shows only for the owner (`NBDNumbersData.isOwner()`); a company_admin who is not the owner
  gets no tab and no owner-only read. The Monday digest goes to `agent_inbox`, which every company_admin can read, so it now
  carries only last week's new leads and booked inspections, in total and by source, plus "Ad spend and lead alerts: open
  Where customers came from, then Weekly (owner only)." Spend, cost per lead, cost per booked inspection, alert limits and
  alert text are never written there, and the digest no longer reads the owner-only docs at all.
- **Alert rules.** Each alert is off until the owner sets it: cost per booked inspection over a limit (or spend and leads with
  nothing booked), spend with no leads, leads down by a set percent against the four weeks before. Alerts come only from a
  finished week: while a week is running the tab says how many days are counted and shows last week's alerts. Alerts are in
  dollars with the source's name. A week that runs into a month with no spend entered says which month is missing.
- **Digest safety.** A source key such as `__proto__` can no longer pollute anything; the 2000-character inbox cap trims the
  new lead section first, never the older sections; a failure in the weekly math drops only that section, says so, and is logged.
- **Sunday review.** Facebook, Nextdoor, Google LSA and Direct Mail are now default paid sources: four more spend rows, and a
  lead whose source is exactly one of them, with no lead cost and no spend for that month, now shows under "Paid-source leads
  with no cost" (pinned in `tests/owner-weekly-digest-weekly-2026-12-10.test.js`).
- **Still open.**
  - The rules finding: the wider confirmed-source rule pushes the lead update rule over Firestore's 1000-expression limit on
    booked leads. It is handled in a separate pass on `firestore.rules`.
  - Bookings a rep makes on their own Cal.com are not counted as booked on either side. The owner's browser cannot read them,
    so the digest no longer counts them either.
  - If the dashboard's jobs load fails, the tab misses repeat jobs while the digest still counts them.
  - Only 416 bytes of boot room are left: weekly code must stay in the lazy files.
  - The PR description needs rewriting to match the branch.

Task 2 of the TAMKO summit build. Spec: the "NBD Pro Weekly Dashboard: Build Brief" doc. This branch is separate from the estimate-scope work (a draft PR of its own); `analytics-kpi.js` is untouched.

## Decisions (Jo, 2026-12-09)

- New "Weekly" tab beside analytics. Week = Monday to Sunday, Eastern. "Booked" = an inspection appointment scheduled in the CRM.
- Alerts, each with its own blank-until-set threshold: cost per booked inspection above a ceiling, spend with zero leads in the week, lead volume down 30% or more against the prior four-week average.
- Runs beside the Drive P&L for a month before anything replaces it. Monday-morning text digest.
- Lead cost stays a monthly per-platform spend entry (the owner-only `lead_spend` doc), split across weeks in whole cents. A source with nothing entered shows "Not connected" with a manual box, never 0.
- Door-to-door and Referral carry a referrer name.

## Built so far (step 1: sources)

- `lead-source-fixer.js`: nine new confirmed sources (Angi / HomeAdvisor, Facebook / Instagram, Nextdoor, Google Local Services, Google Business Profile, yard sign / truck, storm canvassing, insurance agent / adjuster, direct mail), "Door knock" now reads "Door-to-door", a `confirmedSourceReferrer` field (door-to-door and referral only, 100 characters, dropped for any other source), and spend keys for the paid ones. Angi and HomeAdvisor are two spend lines but one source, so their spend adds.
- `numbers-logic.js`: Facebook, Nextdoor, Google LSA and Direct Mail join the paid sources the owner can enter spend against.
- `firestore.rules`: `confirmedSourceShapeOk` accepts the new values and the referrer (the old list was a fixed nine-value whitelist, so a new key was refused until the rule changed); `confirmedSourceReferrer` is in the server-owned field list for creates.
- Tests: `lead-source-fixer-2026-10-19` (108), `firestore-rules.confirmed-source` (45 in the emulator).

## Next

Pure `weekly-logic.js` (week windows, funnel by source, spend by week, cost per lead and per booked inspection, alerts), then the Weekly tab loaded lazily (the dashboard script-tag cap is 200), the weekly spend box, the tenant-isolation test, and the text digest.

## Step 2: weekly-logic.js (pure math)

`docs/pro/js/weekly-logic.js` (not loaded by any page yet; the tab comes next). Monday–Sunday
Eastern weeks; booked = `inspectionDate` set; monthly spend split by calendar day in whole cents
(remainder on the month's last day, so weeks add back to the month); no spend = `null`
("Not connected"), never 0; three alerts, each off while its threshold is blank. Test:
`tests/weekly-logic-2026-12-09.test.js` (13 checks, in `ci-manifest.json`). Node bucket: only the
two known-red-on-main suites fail.

## Step 3: the Weekly tab (placed inside the "Where customers came from" modal)

Mounted as a fourth tab ("Weekly") in `lead-source-fixer.js` (owner-only, behind the `leadSourceFixer` flag), not as a new
`dashboard.html` script tag (cap is 200). `weekly-logic.js` loads first in the same lazy bundle (`dark-features.js`).
Week navigation (earlier/later), per-source table, "Not connected" + a one-source month-spend box (writes
`lead_spend` through `NBDNumbersData.saveSpendMonth`, owner-only by rules), and the three alerts.
**Known limits:** alert thresholds are saved per device (localStorage), not per company; the tab sits inside the
modal rather than beside the Analytics view, because the modal is already flag-gated and owner-only. Both are
Joe's call to move later. The Monday text digest is not built.

## Step 4 (Joe's answers): alert settings on the company, and Weekly leads in the Monday digest

- Alert settings now live in the owner-only `owner_numbers/weekly_alerts` doc (cents / whole percent / flag; no rules change,
  the existing owner_numbers rule already limits it to the owner). The old per-device note above no longer applies.
- The existing Monday 07:30 `ownerWeeklyDigest` (Agent inbox report + bell, no text by design) gets a "Leads last week"
  section: new leads, booked, spend and cost per lead / per booked when spend was entered, a by-source list, and lead alerts only
  for thresholds the owner set. No text message is sent. `functions/weekly-logic.js` is a byte copy of the browser file (pinned by
  test); `SPEND_KEY` is mirrored and pinned against `lead-source-fixer.js`.
- `field-wrap-review-velocity` pinned `numbers-data.js?v=2` exactly; loosened to "v=2 or later" since this change bumped it to v=3.

## Step 5: "booked" corrected to the Cal.com booking (found by reading the code, Joe's answer)

`lead.inspectionDate` is barely used as a lead field, so "date is set" was a weak test for "inspection booked". Real bookings are
`appointments/{id}` (written by `integrations/calcom.js`: `leadId`, `userId` = the rep, `status` booked | rescheduled | cancelled;
rules: readable by that `userId`, never client-written). **Booked** is now: the lead has a booking that is not cancelled; a lead whose
bookings are all cancelled is not booked; a lead with no booking doc falls back to `inspectionDate` being set. The browser reads
the signed-in owner's own bookings; the Monday digest reads the owner's plus each rep's. Limit: a team owner's browser tab only
sees bookings under their own uid (rules), so rep bookings show in the digest, not the tab.
**Form number:** no NBD-2xx registry exists in the repo; Joe asked to build the system now (not done yet).

## Update 2026-12-10: the Weekly tab's data reads are off the start-up path

The alert settings (clean / load / save) and the bookings read had been added to `numbers-data.js`, an eager dashboard tag, and
the dashboard's shipped boot bytes went over the ceiling. They moved to `docs/pro/js/weekly-data.js` (`window.NBDWeeklyData`:
`cleanAlerts`, `loadWeeklyAlerts`, `saveWeeklyAlerts`, `loadAppointments`), which only the lazy `leadsourcefixer` bundle fetches,
before `lead-source-fixer.js`. The owner test and the tenant key still come from `NBDNumbersData`. `numbers-data.js` is back to
main's bytes and `?v=2`, so the `field-wrap-review-velocity` pin from Step 4 is back to main's too.
Guard: `tests/weekly-data-2026-12-10.test.js`.

## Update 2026-12-10: Weekly tab review fixes

- **Week and month in the company's zone.** The tab reads `companyProfile.timezone`, then `timeZone` (the house order), and
  falls back to America/New_York, never the device's zone; the spend box picks its month the same way. The Website pages tab
  still uses its old `companyTz()` (unchanged).
- **Owner only.** The Weekly tab shows only when `NBDNumbersData.isOwner()` is true (the owner-only numbers test). A
  company_admin who is not the owner can still use Review / Report / Website pages but sees no Weekly tab and reads nothing
  owner-only. Alert settings and bookings are read when the Weekly tab opens, not on every open of the fixer.
- **Failed reads look failed.** A failed alert-settings read shows "Could not load your alert settings. Try again." and
  nothing can be saved until a good read; a change saves only that one field (`saveWeeklyAlerts` writes only the fields it is
  given). A failed bookings read leaves Booked blank with a Try again button, never 0. The bookings read starts at the first
  week shown (`appointments` where `userId` and `startTime >=`, the existing index).
- **Partial numbers say so.** The running week says how many days are counted and shows last week's alerts; a week that runs
  into a month with no spend names the missing month and its box saves that month; undated leads and imported customers are
  reported.
- **The Review flow is back to main's behaviour.** "Door knock" keeps its label (the 2026-12-09 rename to "Door-to-door" is
  undone), and an answer without a referrer writes the same four fields as before; `confirmedSourceReferrer` is written only
  with a name, or as null to clear one the lead already has. The nine new sources and the referrer box stay (they are what the
  wider source list and the referrer decision need).
- Tests: `tests/weekly-tab-2026-12-10.test.js` (the real file in a vm, re-run under TZ=America/Los_Angeles and Asia/Tokyo),
  `tests/weekly-data-2026-12-10.test.js`, `tests/lead-source-fixer-2026-10-19.test.js`.
