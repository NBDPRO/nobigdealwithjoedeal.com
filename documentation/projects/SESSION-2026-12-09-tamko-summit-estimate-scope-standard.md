# Session 2026-12-09: TAMKO summit takeaways, estimate scope standard (slice 1)

Joe attended the TAMKO Stronger Roofer Summit (Phoenix, Dec 6-9). Two build briefs came out of it: the estimate template rebuild and the weekly dashboard. This note logs slice 1 of the first, and the recon that changes the plan for measurement reports.

## Decisions (Jo, 2026-12-09)

- The full itemized copy is generated for **every** estimate; the insurance additions print only on insurance jobs.
- Change-order rates (decking per sheet, extra layer per square, fascia per foot) are **tenant-editable and blank by default**, stored in cents. **Correction (same day):** decking per sheet already exists as `paymentTerms.deckingPerSheetCents` (Settings > Payment Terms, `payment-terms-settings.js`; the contract's CO-2 clause and the attic acknowledgement read it, and `firestore.rules` bounds it). The estimate now reads that one setting, so a decking rate is entered once. Only extra layer and fascia live under `estimateScope.changeOrderRates`; `firestore.rules` does not validate that map yet (the client treats anything but a positive integer as unset). A blank rate is never invented: the clause then promises a written change order first.
- The weekly dashboard will be a **new module that reuses** the existing source helpers (`analytics-kpi.js`, `lead-source-fixer.js` stay untouched).
- Delivery: the estimate rebuild first as its own draft PR, then the branch is restarted from main for dashboard Phase 1.

## What shipped in slice 1

- `docs/pro/js/estimate-scope-standard.js` (new, pure, no DOM): the standard scope lines (preparation, tear-off, underlayment, flashings, nailing, magnetic sweeps with a stated number, ventilation, permit, cleanup, gutters, measured quantity), the not-included list, the change-order clause, the "subject to confirmation" box, and the insurance additions. Defaults are tenant-neutral. Squares come from `rawSqft / 100` (measured, not the waste-padded order quantity).
- `estimate-finalization.js`: the retail quote now opens with one line of scope and the Customer Total, then property, packages, scope, included / not included, photos, warranty, payment terms, change orders, and the signature. The itemized insurance scope gains a "Repair Estimate" block. `formatEstimatePair()` returns both copies from one estimate.
- `estimate-v2-ui.js` passes `state.measurements` through; `script-loader.js` loads the new file (asset versions bumped).
- `tests/estimate-scope-standard-2026-12-09.test.js` (53 checks), including that another tenant never inherits NBD's rates or wording.
- **Slice 2a (the server PDF), same PR.** `EstimateFinalization.scopeData()` is the one source of the scope content; the client HTML and `_buildEstimatePayload` (new `scope` field) both read it. `estimate.hbs` prints the scope box (one-line scope, Customer Total, subject to confirmation), What Is Included / Not Included, and Change Orders; `design-system.css` gains the `.scope-*` classes. A payload without `scope` renders exactly as before. Not yet seen as a real rendered PDF: the checks run the template through Handlebars, not Chromium.

## Not done yet (slice 2)

- **Slice 2b (Settings fields).** Company Profile > Estimate scope: magnetic-sweep passes, extra-layer rate, fascia rate and the not-included list, saved to `companyProfile.estimateScope` in cents. Helpers live in `estimate-scope-settings.js`, lazy-loaded from `tenant-account-ui.js` (the `dashboard.html` script-tag cap is 200 and was already full); if they have not loaded, saving writes nothing for these fields. Decking stays under Payment Terms.
- **A real PDF look (done 2026-12-09).** Rendered `estimate.hbs` through `buildDocHtml` (NBD tenant, scope and rates filled) and printed it with the same Chromium options as `htmlToPdf`: 6 pages, scope box on the summary page, What Is Included / Not Included / Change Orders on one clean page before Acceptance, no overflow or clipping, sweeps line and the `$99 / $45 / $8` change-order rates correct. Not judged here: logo and badge images (broken only because the sandbox has no network) and the pre-existing white space on the summary page. Still unrun: a call through the deployed `renderPdf` callable, which needs a signed-in session.
- Company Profile settings fields for the scope lines, sweep count, rates and not-included list (the data model reads `companyProfile.estimateScope`; nothing writes it from the UI yet). The Settings form follows a diff-against-defaults save in `dashboard-bootstrap.module.js` (`_cpReadFormToProfile`).
- The form number in the NBD-2xx band is not stamped yet; the numbering decision is not written in the repo.
- Magnetic sweep default of 2 passes is an assumption: confirm with Jo.
- The AI-readability check from the spec (give a sample to ChatGPT, Claude and Gemini) is not run.

## Measurement reports: what the recon found

- **Roofr has no unlimited-reports plan and no documented public API.** Third-party reviews (2026) say reports are pay-per-report on every plan (about $13 on paid plans, about $19 on the free one; paid plans add unlimited users, not reports), and Zapier is the only programmatic access. Confirm both against Roofr's own pricing page or with their sales team before relying on this.
- **The repo has no Roofr code, secret or CSP entry.** It already has a measurement adapter: `functions/integrations/measurement.js` (providers Instant Roofer and Google Solar, picked by `NBD_MEASUREMENT_PROVIDER`), `public-measure.js`, `measure-auto-order.js`, and the callable `requestMeasurement` writing `measurements/{jobId}`. Hover, EagleView and Nearmap secrets were removed on 2026-10-04 (`documentation/audit/VENDOR-COST-LOCKIN-2026-10-04.md`).
- **One client entry point takes any vendor's measurements:** `applyMeasurementResult` in `estimate-v2-ui.js` (rawSqft, ridge, eave, hip, valley, rake, pitch, stories). A new provider is a new branch in `selectProvider()` plus the same doc shape; no CSP change is needed because vendor calls are server-side.
- **Stale items found:** `functions/FUNCTIONS_INDEX.md` line 112 still describes Hover/EagleView HMAC webhooks, and `scripts/deploy-runbook.sh` lines 287-288 still print `?provider=hover` and `?provider=eagleview` webhook URLs, which the server rejects with 401. Not fixed here.
- No third-party integration stores per-tenant vendor credentials today; every key is one account-wide secret.

## Test notes

`five-tier-paperwork` and `deposit-rule` fail in this sandbox on a clean tree too (`functions/node_modules/handlebars` is not installed); they were not changed by this work.

## Decisions from Jo's question waves (2026-12-09)

- Change-order rates for NBD: extra layer $85 per square, fascia $14 per foot (research-based, mid-range). Entered through a one-click "NBD defaults" button in Settings that only fills the fields (NBD owner/admin only); no production write by an agent. Blank rates print the process with no dollar figures. Sweep passes default 2.
- `estimateScope` gets a `firestore.rules` whitelist with bounds (rates $0.01 to $9,999.99, sweeps 1 to 10, at most 20 not-included lines). Readability is an automated CI test. Job-template estimates: Jo reviews a mockup before they get the scope block. Form number: next free NBD-2xx in the document library.
- Weekly dashboard (Task 2): new "Weekly" tab beside analytics; Monday to Sunday, Eastern; "booked" = an inspection appointment scheduled in the CRM; alerts on cost per booked inspection, spend with zero leads, and volume drop, each with its own blank-until-set threshold; runs beside the Drive P&L for a month; Monday-morning text digest; spend stays a monthly per-platform entry (existing owner-only spend) split by week, with "Not connected" plus a manual box where none exists.
- Sources to add to the existing `lead-source-fixer.js` list (today: Yelp, Thumbtack paid/direct, Referral, Repeat, Door knock, Google, Manufacturer locator, Other): Angi/HomeAdvisor, Facebook/Instagram, Nextdoor, Google Local Services vs Business Profile, yard sign/truck, storm canvassing, insurance/adjuster referral partner, direct mail; Door-to-door and Referral carry a referrer name.
- Measurement: research unlimited-report plans first (SquaresForSales, RoofV, Google Solar) before building.
- Hover colour `#ff8420` becomes palette `#A14A22` in its own commit.

## Task 2 plan: weekly dashboard, Phase 1 (audit of what exists, 2026-12-09)

Reused, not rebuilt (all in `docs/pro/js/lead-source-fixer.js` unless noted; `analytics-kpi.js` stays untouched):

- **Source of truth for "where money came from":** `leads/{id}.confirmedSource` (owner-answered, never inferred), with `collectedCents` (invoice payments minus refunds, dated by arrival, `NBDRevenue.paymentsOf`) and `buildReport`. The Weekly tab reads the same confirmed source and falls back to the intake `source` only to label an unconfirmed row, never to copy it into the answer.
- **Funnel stage rules:** `wpStageKey`, `wpInspectedStage`, `wpReachedInspection` (stage, stage history, or an inspection date in the past). "Booked" for the weekly numbers is Jo's rule: an inspection appointment scheduled in the CRM.
- **Spend:** `lead_spend` owner doc, `{ months: { 'YYYY-MM': { spendKey: cents } } }`, read with `NBDNumbersData.loadSpend` (owner only). Only `yelp` and `thumbtack` have spend keys today. The Weekly tab splits a month across its Monday-to-Sunday weeks by days in the month, in integer cents with the remainder on the last week; a source with nothing entered shows "Not connected" and a manual box, never 0.
- **Windows:** the existing helpers are month-based (`wpWindows`, `rangeFor`); weeks are new (Monday to Sunday, Eastern, via the company time zone the way `wpDay` does).

New work (own module, loaded lazily so the dashboard script-tag cap of 200 holds):

1. `weekly-logic.js` (pure, UMD, node-testable): week windows, funnel by source, spend split by week, cost per lead / per booked inspection, alerts (zero-lead spend, cost ceiling, 30% volume drop against the prior four-week average; thresholds blank until the owner sets them).
2. Sources: add Angi/HomeAdvisor, Facebook/Instagram, Nextdoor, Google Local Services, Google Business Profile, yard sign/truck, storm canvassing, insurance/adjuster partner, direct mail to `SOURCES`, to the `confirmedSourceShapeOk` list in `firestore.rules` (today a fixed nine-value whitelist, so a new key is refused until the rule changes), and a referrer name for door-to-door and referral.
3. Spend keys for the new paid sources in `lead_spend` and the manual weekly entry box.
4. A "Weekly" tab beside the existing analytics; tenant-isolation test (another company's leads, spend and alerts never appear); a dated note and INDEX link.

Branch note: Task 2 gets its own branch and draft PR after #3422; the session's push branch is `claude/ecstatic-planck-6a0adl`, so a second branch needs Jo's say-so.

- **Pair (Jo chose option 1, 2026-12-09):** the two existing export buttons are renamed "Customer Total copy" (was Retail Quote) and "Itemized copy" (was Insurance Scope), each with a one-line tooltip. They already produce the pair from one estimate, so the total cannot differ. A one-tap "both" needs a viewer change and stays a later option.

## Form-number registry (Joe's answers, later in the same session)

`docs/pro/js/form-numbers.js` is the numbered list of every customer document type: NBD-201 upward, assigned in sequence,
never reused (a new type adds one line at the bottom). Joe's rules: format NBD-2xx; printed small in the footer area; **NBD's own
documents only** (another tenant prints no number); registry covers every type now, but only the **estimate (NBD-201)** and the
**estimate scope page (NBD-202)** are stamped. The rest are stamped in a later PR once the attorney has reviewed the lien waiver,
change order and cancellation notice. Only the browser estimate prints the stamp; the server PDF path does not carry the scope
page, so it is not stamped. Joe asked for a JSON file; it is a small JS module instead so the print path can read it without a
fetch (same single list). Test: `tests/form-numbers-2026-12-09.test.js`. The registry's number for each document type was
assigned by me in a sensible order, not read from an existing library: Joe should confirm the order before it is stamped on more documents.

## Job-template estimates get a scope block (Joe's decision, 2026-12-09)

Recommended from the summit spec ("standard scope lines ... every roof estimate"; "anything not written down can be read as not
included") and approved by Joe: a **roof-replacement template** (id matches `ROOFING_TEMPLATE_ID_RE`) gets the full standard block;
**every other job template** (repairs, gutters, vents, inspections) gets a **short block**: a cover line with the template name and total,
"Subject to confirmation" in job-neutral words, What Is Not Included (3 lines), and a job-neutral change-order promise with no dollar rates.
Wording is in `estimate-scope-standard.js` (`SHORT_*`), readability-tested like the full block. An empty "What Is Included" heading no longer prints.
Mockup renders were reviewed in chat. Open: the same wording is not yet carried into the server PDF path.
Also found by audit: the estimate has no monthly-payment line. Decided: per-tier "estimated payment" line, off until a
financing setting is on, lender rate and term entered in Settings, wording "Estimated payment, subject to credit approval. Not an offer of
credit." **Built:** reuses the existing Settings `financingTiers` (months, APR); a tier with APR 0 means "rate set by the lender", so nothing prints. The line shows only when a tier has a real APR (0 < APR <= 40) and months (1-360): "As low as $X a month for N months at A% APR" on each tier card, plus the disclaimer once under the grid. NBD ships with APR 0, so nothing prints for NBD until real rates are entered. Math: standard amortization in cents (`monthlyPaymentCents`). Open: not yet in the server PDF path.

## Update 2026-12-10: the server PDF now prints the monthly payment

- `EstimateFinalization.financeFor(total)` and `financeNote()` feed `payLine` (per tier) and `financeNote` into the `estimate.hbs` payload; the template prints them under each tier price and the disclaimer once after the grid. Off until the tenant sets a real APR, same as the on-screen cards. Still not on the PDF: form numbers (the NBD-201..238 order is still Jo's to confirm).
