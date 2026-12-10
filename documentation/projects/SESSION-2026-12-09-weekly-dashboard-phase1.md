# Weekly dashboard, Phase 1 (2026-12-09)

## Update 2026-12-10, review round 5 (tests only)

- Round 4's recheck found more spend-Save mutants no suite caught. Closed in `tests/weekly-review-round2-2026-12-10.test.js`
  (now 83 checks): section 9 checks the row shows the whole week right after the Save and repeats the two-month week with a
  box that has no month attribute; section 10 checks the Report tab after a refused save; sections 11 and 14 start with
  another source's spend in the same month and also save Facebook / Instagram (spend key `facebook`, not `meta_ads`);
  section 12 refuses `-5`; new section 15 closes and reopens the modal; new section 16 saves Angi / HomeAdvisor under `angi`.
  All 21 named mutants now fail the suite. No product change, no `?v=` change. Round 3's open question for Jo still stands.

## Update 2026-12-10, review round 4 (tests only)

- Round 3's mutation recheck found spend-Save mutants no suite caught. Closed with new sections 9 to 14 of
  `tests/weekly-review-round2-2026-12-10.test.js`: a week across two months saves the box's month; a refused save says so and
  keeps the typed figure; the box is gone right after a Save; empty or zero saves nothing; 19.99 is 1999 cents; the Report tab
  shows the saved ad spend. The fakes now act like production: the two spend reads return separate objects, and the
  weekly-tab spend box reads its attributes as drawn. No product change, no `?v=` change. Round 3's open question for Jo
  (below) still stands.

## Update 2026-12-10, review round 3

- **A spend Save saves the month its box shows.** Save took the month from the clock again, so a December box drawn late on
  Sunday and saved after midnight stored the figure as January's. It now reads the box's own `data-lsf-spendmo` (failing test
  first: section 8 of `tests/weekly-review-round2-2026-12-10.test.js`). Only `?v=` tags moved: lead-source-fixer 11 to 12,
  dark-features 17 to 18.
- **Open, for Jo:** should a job added for a just-imported customer in the import week count as a new lead? Today it does
  (back-entering past work with "Add job" right after an import inflates that week). If not, restore the same-week skip for
  imported customers (one condition in `entries()`, both weekly-logic copies, and round 2's section 7).

## Update 2026-12-10, review round 2

Each fix has a failing test first: `tests/weekly-review-round2-2026-12-10.test.js` (new). No ceiling changed; the
changed code is in the lazy bundle (dark-features.js keeps its size: only its `?v=` tags moved, 5 to 6 and 10 to 11).

- **Alerts follow a saved setting at once.** A threshold save redraws only the alerts list (its own region), so a new limit
  shows its alert, and turning the zero-lead flag off removes it, without pressing Earlier or Later. The boxes are not redrawn.
- **A typed spend figure belongs to its month.** The unsaved figure is kept per source AND month (`data-lsf-spendmo` on the
  box), so a December figure is never pre-filled into the November box for the same source (one tap would have saved it as
  November's).
- **The Weekly tab's spend is its own.** It is kept apart from the Report tab's (`st.wkSpend`), so the modal's start-up read
  (numbers-data answers a failed read with "nothing entered" and keeps that for 60 s) can no longer bring back "Not connected"
  boxes over spend the Weekly read found.
- **Repeat jobs of imported customers.** A new job for an imported customer in the week of the import is a new lead (both
  weekly-logic copies, so the tab and the Monday digest): the import itself is never counted, so nothing counted it twice.
- **Jobs not loaded.** The tab now says repeat-customer jobs are "still loading or could not be read ... the new-lead count may
  be low". It cannot tell the two apart: jobs-store.js records only a successful load (outside this branch; question below).
- **Tests.** The weekly-tab suite counts the Weekly spend read on its own (the old check passed before Try again was tapped);
  new cases hold reads open (spend still loading, Earlier twice during the first bookings read), refuse "0" and "$0.004" as
  limits, put the saved value back in the box after a failed save, show no referrer message after a failed save, and pin the
  promoted-prospect same-week job and the bookings look-back for a Pacific company.
- **Open, for Jo:** should jobs-store.js record a failed jobs load, so the tab can say "could not be read" alone?

## Update 2026-12-10, review round 1

Each fix has a failing test first: `tests/weekly-review-round1-2026-12-10.test.js` (new) and new cases in the weekly-tab,
weekly-data, digest and lead-source-fixer suites. No ceiling changed; the weekly code stays in the lazy bundle.

- **Rules finding closed.** The confirmed-source rule is now one `matches()` pattern and one `split()` key list with the
  platform-admin test last (commits 3ec53c08b, c3fd4d657); `firestore-rules.confirmed-source` has 142 checks, 21 mutants killed.
  The lead-source-fixer suite now compares the rule's pattern with the app's 18 keys both ways (a236ffba8).
- **Same bookings window everywhere.** A week counts bookings that start on or after its look-back, 8 weeks before its Monday in
  the company zone (`bookingsFromMs` in weekly-logic.js). The tab and the Monday digest both read from there, and a week ignores
  older bookings however far back the tab has read, so going back and forth never changes Booked and the tab matches the digest.
  A door-knock prospect booked before it was promoted now counts as booked.
- **Zero-lead alert.** While a week has leads not confirmed yet it says "no confirmed leads that week (N leads not confirmed
  yet)", never "no leads".
- **Repeat jobs.** A job added the same week the customer came in is not a second new lead.
- **Failed reads said.** The Weekly tab reads spend itself (`NBDWeeklyData.loadMonthlySpend`, null on a failed read): a failed
  read says so, with no "Not connected" and no box. The tab says when repeat-customer jobs are still loading and redraws when
  they arrive. The digest says "New-lead numbers unavailable this week (could not read bookings)." and, when the jobs read
  failed, "Repeat-customer jobs could not be read, so the count may be low." The bell now names the new leads.
- **Alert settings form.** A save no longer redraws the tab (focus and the phone keyboard stay, other boxes keep what is
  typed); a value out of range (over 100%, over $1,000,000, negative, 1e400) is refused with a message instead of being saved
  as "off"; an empty box still turns that alert off.
- **Spend box.** It says on screen which month it saves ("Enter the December 2026 total"), each Save button names its
  source for screen readers, and a typed figure survives a redraw.
- **Review tab.** The referrer box reads "Door knock and Referral only"; a name typed before tapping another source is not
  saved and the owner is told.
- **Open, for Jo** (not changed here):
  - New leads can only be confirmed once they have paid (the Review queue lists paying customers), so most recent weeks show
    paid sources with 0 confirmed leads. Confirm new leads too, or show the intake source as a hint on the Weekly tab?
  - A saved 0 means "cleared" today (`saveSpendMonth`: "0 clears it"; the Sunday review shows it blank), so a paused source
    leaves the week across the month boundary "not entered" and the All sources spend blank. Should 0 mean "no spend this month"?
  - Should every paid source always have a row (and a spend box) on the Weekly tab, even in a week with no confirmed leads?
  - The bots' `lead_sources` tool (`functions/agent-mcp-logic.js` CONFIRMED_SOURCES) still knows only the first nine
    sources; it is outside this branch.
  - The referrer name is saved but no screen shows it yet.
- **Superseded below:** Step 1's "Door knock now reads Door-to-door" (undone); Step 2's Eastern weeks and "booked =
  inspectionDate set"; Step 3's per-device thresholds and "the digest is not built"; the Decisions line "Monday to Sunday,
  Eastern" (it is the company's zone); the "Still open" rules item.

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
