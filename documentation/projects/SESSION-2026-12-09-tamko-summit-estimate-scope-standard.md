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
- **A real PDF look (done 2026-12-09).** Rendered `estimate.hbs` through `buildDocHtml` (NBD tenant, scope and rates filled) and printed it with the same Chromium options as `htmlToPdf`: 6 pages, scope box on the summary page, What Is Included / Not Included / Change Orders on one clean page before Acceptance, no overflow or clipping, sweeps line and the `$99 / $45 / $8` change-order rates correct. Not judged here: logo and badge images (broken only because the sandbox has no network) and the pre-existing white space on the summary page. Still unrun: a call through the deployed `renderPdf` callable, which needs a signed-in session. **Corrected 2026-12-10:** with real fonts and the NBD letterhead the same PDF is 8 pages, and its first page holds only the letterhead; see the last update section.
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

`five-tier-paperwork` and `deposit-rule` fail in this sandbox on a clean tree too (`functions/node_modules/handlebars` is not installed); they were not changed by this work. **Corrected 2026-12-10:** with the `functions/` dependencies installed both pass.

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
page, so it is not stamped. (**Corrected 2026-12-10:** the server PDF has carried the scope block since slice 2a, and no stamp
prints anywhere yet; see the review-fix sections.) Joe asked for a JSON file; it is a small JS module instead so the print path can read it without a
fetch (same single list). Test: `tests/form-numbers-2026-12-09.test.js`. The registry's number for each document type was
assigned by me in a sensible order, not read from an existing library: Joe should confirm the order before it is stamped on more documents.

## Job-template estimates get a scope block (Joe's decision, 2026-12-09)

Recommended from the summit spec ("standard scope lines ... every roof estimate"; "anything not written down can be read as not
included") and approved by Joe: a **roof-replacement template** (id matches `ROOFING_TEMPLATE_ID_RE`) gets the full standard block;
**every other job template** (repairs, gutters, vents, inspections) gets a **short block**: a cover line with the template name and total,
"Subject to confirmation" in job-neutral words, What Is Not Included (3 lines), and a job-neutral change-order promise with no dollar rates.
Wording is in `estimate-scope-standard.js` (`SHORT_*`), readability-tested like the full block. An empty "What Is Included" heading no longer prints.
Mockup renders were reviewed in chat. Open: the same wording is not yet carried into the server PDF path.
**Closed 2026-12-10:** the server PDF prints the same block; a test compares the two for seven roof templates.
Also found by audit: the estimate has no monthly-payment line. Decided: per-tier "estimated payment" line, off until a
financing setting is on, lender rate and term entered in Settings, wording "Estimated payment, subject to credit approval. Not an offer of
credit." **Built:** reuses the existing Settings `financingTiers` (months, APR); a tier with APR 0 means "rate set by the lender", so nothing prints. The line shows only when a tier has a real APR (0 < APR <= 40) and months (1-360): "As low as $X a month for N months at A% APR" on each tier card, plus the disclaimer once under the grid. NBD ships with APR 0, so nothing prints for NBD until real rates are entered. Math: standard amortization in cents (`monthlyPaymentCents`). Open: not yet in the server PDF path.

## Update 2026-12-10: the server PDF now prints the monthly payment

- `EstimateFinalization.financeFor(total)` and `financeNote()` feed `payLine` (per tier) and `financeNote` into the `estimate.hbs` payload; the template prints them under each tier price and the disclaimer once after the grid. Off until the tenant sets a real APR, same as the on-screen cards. Still not on the PDF: form numbers (the NBD-201..238 order is still Jo's to confirm).

## Update 2026-12-10: review fixes (data, math, settings, rules)

A review of PR #3422 at `dd3c1ab` found the items below. Each fix started with a check that failed first. Where this section disagrees with a line above, this section is the current truth.

- **Company Profile save could erase the scope settings.** The lazy `estimate-scope-settings.js` lands about four requests after Settings opens. If the form was filled, or Save pressed, before it landed, Save wrote blanks over the stored sweep count, rates and not-included list. The line above that said "if they have not loaded, saving writes nothing" was not true at that head. It is now. The form glue moved out of `dashboard-bootstrap.module.js` into the lazy file (`_estimateScopeFill`, `_estimateScopeRead`), which also fills its own boxes when it loads and when the server's copy of the profile lands. A blank box clears a stored value only after the boxes have shown the server's copy. Test: `tests/estimate-scope-settings-glue-2026-12-10.test.js`. Boot size: the move took the dashboard from 607 B over the ceiling to 119 B under it (2,686,559 to 2,685,833 against 2,685,952).
- **Form numbers print nothing yet.** The "only the estimate (NBD-201) and the estimate scope page (NBD-202) are stamped" line above is replaced: Jo has not confirmed the NBD-201 to NBD-238 order, so both stamps now sit behind one switch, `ORDER_CONFIRMED` in `form-numbers.js`, and it is off. The registry and its tests stay. The test turns the switch on in a copy of the file to prove the stamps would print for NBD and for nobody else. Turn it on only in the PR that records Jo's confirmation.
- **"Is this NBD" is decided by the signed-in company.** The form-number stamps and the "NBD defaults" button asked the brand, and the brand reads as NBD for any company that has not set a legal name yet. They now ask `window._isNbdPlatformTenant()` (in `company-profile.js`: the company key equals NBD's owner uid). Unknown means not NBD.
- **The companyProfile rule was 3 comparisons short of Firestore's 1000-expression limit.** Past that limit every Save is denied. Measured in the emulator with a full real-shaped profile saved by a solo owner: main had room for 36 more comparisons, this PR's first rule had room for 3, the rewritten rule has room for 44. The `paymentTerms` and `estimateScope` checks now read each value once (`map.get`, absent reads as null) and try the range before the null test. What is allowed and denied did not change. `tests/firestore-rules.estimate-scope-2026-12-09.test.js` now saves a full profile as each kind of writer and again with 25 extra comparisons on the rule. If that check fails, make the new rule cheaper. Do not lower the 25.
- **Settings words.** The hint said a blank box prints no number. True for the two rates. A blank sweeps box prints 2, and the hint now says so. The scope module's header said every line is an editable template; a stored `estimateScope.lines.<key>` does reword a line, but no Settings screen writes one, so the header and the hint now say the other sentences are standard wording. Whether companies get a screen to edit them (the permit sentence is a promise) is an open question for Jo.
- **Sweeps sentence.** With 2 passes the sentence is unchanged. Any other count states the count alone ("1 time", "3 times") and names no occasions. A stored count reads as 1 to 10.
- **Monthly payment line.** "As low as" is now the tier with the lowest monthly payment. It used to be the longest term, which can cost more a month. A real APR is 0.01 to 40 after rounding to two decimals (the section above says "0 < APR <= 40"), and the rounded rate is used for the payment and the print. A rate or term that is not a number is refused.
- **Settings form bounds.** A rate above $9,999.99 (the rule's cap) is stopped at the box with a message. A decimal comma ("85,00") is an error, not $8,500. A not-included line is capped at 300 characters. A stored not-included item that is not text is skipped.
- **Form-number lookup.** `numberFor('constructor')` no longer answers `NBD-undefined`.
- **Not changed here:** `dollarsToCents()` and `formatEstimatePair()` have no caller outside the tests. Left in place.

### Insurance jobs: the claim fields that really exist (recon, 2026-12-10)

The itemized copy's "Repair Estimate" block (`insuranceAdditions` in `estimate-scope-standard.js`) reads `dateOfLoss`, `causeOfLoss`, `claimedAmount`, `roofAge` and `policyNotes`. Only the first exists on the claim object it is given. Rendering was left to the next change; this is the map it needs. **Done 2026-12-10:** see the last update section.

- **The estimate's claim object** (`state.claim` in `estimate-v2-ui.js`, saved on the estimate as `claim`, passed to the formatter as `meta.claim`): `carrier`, `number`, `adjuster`, `dateOfLoss`, `deductible`, `acv`, `recoverableDepreciation`, `policyNumber`. The builder has an input for each except `recoverableDepreciation`.
- **Filled from the lead** by `prefillFromLead` in the same file: `insCarrier` to `carrier`, `claimNumber` to `number`, `policyNumber`, `dateOfLoss`, `adjusterName` to `adjuster`, `deductibleOrOwedByHO` to `deductible`.
- **On the lead** (lead form in `crm-leads.js`, claim panel in `claim-core.js`): `damageType` (the closest thing to a cause of loss: "Roof - Hail", "Roof - Wind", "Fire", "Water" and so on), `claimStatus`, `insCarrier`, `claimNumber`, `claimFiledBy`, `policyNumber`, `policyHolder`, `dateOfLoss`, `dateDiscovered`, `carrierDecisionAt`, `estimateAmount`, `approvedAmount`, `deductibleOrOwedByHO`, `supplementStatus`, `scopeOfWork`, and the adjuster, claim handler and mortgage company contact fields. `roofAge` can be on a lead (the document preflight in `doc-preflight.js` asks for it and can save it there) but no lead form asks for it.
- **Nowhere:** `causeOfLoss`, `claimedAmount`, `policyNotes`. Nothing collects or stores them.

## Update 2026-12-10: review fixes (the rendered customer documents)

The other half of the same review of PR #3422. Each fix started with a check that failed first. Where this section disagrees with a line above, this section is the current truth.

- **The downloaded Customer Total PDF printed a price on every line.** Jo's rule for that copy is scope, total and packages, with no per-line pricing. The on-screen copy obeyed it. The PDF printed code, quantity, unit price and line total for each line, and an "Overhead & Profit (20%)" row. The PDF now lists the work by name, once each, above the same Subtotal, tax, rounding and total. Two locks: `_buildEstimatePayload` sends names only unless the format is the Itemized copy or the Internal View, and `estimate.hbs` prints a price only when the payload says `linePricing`. A per-square estimate sends no lines, as before; its packages carry the price.
- **Insurance additions.** The "Repair Estimate" block printed whenever a date of loss was typed, on a cash job too, and it printed a row of dashes, because four of its five fields exist nowhere in the app. It now follows the job (`estimate.mode === 'insurance'`) and prints only what the app holds: the lead's Damage Type and roof age. No linked lead, or neither field: no block. Cause of loss, claimed amount and policy notes are not printed, because nothing collects them. The recon map above was the input.
- **The Itemized copy of a cash job was still the Insurance Scope.** Title, badge, "Claim Information", "Insured", "RCV", deductible and net claim all printed on a job with no claim. A cash job now prints "Estimate", the badge "Itemized Estimate", "Property & Customer", "Estimate Total" and "Estimate Terms", with no claim words. An insurance job prints as before.
- **The Itemized copy of a per-square estimate did not add up.** It printed line prices built from line costs, with overhead and profit rows, under a total that came from the package price. It now lists each line with its code and quantity, says the price is set by the package, and starts the summary at the package Subtotal.
- **The delivery row did not add up either (older than this PR).** The delivery line is the one catalog line with a fixed customer price: $150 a job with overhead and profit in it, so a $125 row at 10% + 10%. The Itemized copy printed its cost plus the material markup, $343.75, and the line totals missed the Subtotal by $218.75. Every roof-replacement job template carries that line. The row now prints the price the pricing engine set. It reads the figures, not the fixed-price flag, because a reopened estimate replays saved rows that do not carry the flag. Found in the metal and flat roof proofs.
- **The money check.** `tests/estimate-two-copies-2026-12-10.test.js` section D adds up the Itemized copy on 14 pricing paths (insurance and cash, by line and per square, with a pass-through fee, an upgrade, the job minimum, three tiers, the delivery line) and on three reopened roof templates.
- **"Measured quantities" sat above order quantities.** Roof-area lines carry the waste factor: 28.5 measured squares print as 32.78. The copy now says "Measured roof area: 28.5 squares. Quantities figured from roof area include 15% for waste, so they are order quantities." No roof measurement, no sentence. (2026-12-15: "Measured roof area" prints only when a measurement report backs the area; otherwise "Roof area used for this estimate". See "2026-12-15 follow-ups" at the end.)
- **A roof that is not shingles got shingle wording.** Jo's rule gives every roof-replacement template the full block. That includes standing seam, screw-down metal, TPO, modified bitumen and cedar, and three of the lines plus the confirmation box talked about shingles, starter and nailing patterns. When the roof-covering line is metal, low-slope, wood, tile or slate, those lines now read "Underlayment", "Flashings, vents and pipe boots" and "Fastening", in words that fit any roof, and the box says "product color". A shingle roof keeps the shingle wording. So does a roof whose covering line the app cannot tell. A company's own wording for a line still wins. The new wording reads at grade 8.6.
- **The closing band could print alone on a last page.** Reproduced first, on 20 real documents (10 estimate shapes, for NBD and for another company), with real fonts and the same print options as `htmlToPdf`. Before: the band alone on the last page in 7 of 20, and 2 more with only the badge numbers and the band. The same on the renderer's own Chromium build (153) and on Playwright's (158). After: 0 of 20 on both, page counts unchanged. The fix is `functions/print/templates/estimate.css` (new): Acceptance, the badges and the band are kept together. Chromium does not carry "keep with the block before" back into a block that began on an earlier page, so `main` is `display: contents` for the estimate only. The other document types share the layout and were not changed.
- **Stale words in the code.** The comment in `estimate-finalization.js` that said the documents are byte-identical without the scope module was wrong: the Customer Total copy prints Warranty before Payment Terms either way. Corrected, and a test now holds that order.

### What was looked at

Twelve PDFs made by the real builder and printed with Chromium, read page by page: an insurance estimate by line, a cash per-square estimate, a standing seam metal template and a TPO flat roof template, each as the Itemized copy, the downloaded Customer Total PDF and the on-screen Customer Total copy. They sit in the session scratch folder, not in the repo. NBD's downloaded PDF is 8 pages with real fonts and the NBD letterhead.

### Not done, and found on the way (not changed here)

- The closing-band fix was printed on a local copy of the renderer's Chromium, not through the deployed `renderPdf`. No painted CI check was added: it needs a browser job in `ci.yml`.
- Every NBD estimate PDF starts with a page that holds only the letterhead: the cover's fixed height does not fit under it. Older than this PR. Another company's PDF is fine.
- The PDF cover says "three tiers to choose from" and the summary headline says "Three ways to do this" on estimates with five packages, or with none. Older than this PR.
- The PDF summary tile says "Material: GAF Timberline" on every roofing estimate that names no material, metal and flat roofs included. Older than this PR.
- A line with a quantity of zero (the dumpster sizes a template does not use) was listed by name on the Customer Total copy. **Fixed the same day:** see the repair round below.
- A template's default 2,000 square feet printed as "(measured)" (answered 2026-12-15: it no longer does, see "2026-12-15 follow-ups"). An estimate built by hand for work that is not a roof still gets the full roof block. The customer portal's saved-estimate export still prints line prices.
- The Itemized copy can leave a category heading at the foot of a page, and its last page can hold the footer line alone.

## Update 2026-12-10: the repair round (after two re-checks of the fixes)

Two reviewers checked the review fixes again. They found two real faults and nine small notes. Each fix here started with a check that failed first. Where this section disagrees with a line above, this section is the current truth.

- **A line at quantity 0 was named as work included.** The builder and the job templates carry lines at 0 for what a job does not use: the dumpster sizes that do not fit, step flashing with no wall, four lines on the designer shingle template. The Customer Total copy named them, on screen and in the PDF. A line with a quantity of 0 and no money on it is now left off that list (`EstimateFinalization.isZeroLine`). The PDF tile "Line Items in scope" no longer counts those lines on that copy. The Itemized copy and the Internal View still show the 0 rows. A line with a blank quantity is not a zero line.
- **"Named in the package table" printed where there is no package table.** The underlayment line ended with that sentence on every document. It now prints only when the document shows package cards. A company's own wording for the line still wins. (2026-12-15: Joe had the sentence removed everywhere; see "2026-12-15 follow-ups".)
- **The count.** 30 estimates were built with the real builder, four customer documents each: the Customer Total copy and the single-price copy, on screen and as the page the PDF is printed from. Before: 70 of 120 named a zero line, and 70 printed the package sentence with no cards. After: 0 and 0. The sentence is on the 10 documents that have cards. All 150 documents (the Itemized copies too) were then printed with Chromium and read as text: no form number, no "PRO", no cost or margin words, no price columns on a customer copy.
- **The backup title.** When the server PDF fails, the Customer Total copy opens from the on-screen page. That window was still titled "Retail Quote" and the file was named Retail-Quote. Both now say "Project Estimate", the same as the PDF.
- **Two plurals.** "for 1 month" on the payment line and "1 year" for roof age.
- **The hidden "NBD defaults" button.** The button is hidden for every company but NBD, but its label in the page carried NBD's two rates. The page now says "Fill NBD defaults". The lazy file adds the rates to the label only when it shows the button to NBD. The two numbers are still in `estimate-scope-settings.js`, which any browser can fetch. They are prices charged to a customer, not costs.
- **Two tests got stronger.** `estimate-scope-settings-glue` now fills the whole form again over a typed value. `form-numbers` now covers a company that looks like NBD when nothing says whose company it is. Each was a gap that a broken copy of the code got through.
- **A comment.** The comment on `_isInsuranceJob` said it is the same test the deposit rule uses. It is not on one kind of job: see the first question below.

### Open questions for Jo

- **A Kentucky claim lead priced in Cash mode.** The deposit rule counts the linked lead's claim. So the Customer Total copy says "Nothing is due at signing" and names the deductible. The Itemized copy follows the mode, so it prints "Estimate" with no claim words. Which one should both copies follow? **Answered 2026-12-15: both follow the job** (see "2026-12-15 follow-ups").
- **"(measured)".** The first scope line says "(measured)" whenever the estimate has a roof area. A job template starts at 2,000 square feet, and a rep can type an area. Should the word print only when a measurement report is attached? **Answered 2026-12-15: yes, only with a report.**
- **The package sentence.** The on-screen package cards name no underlayment. The PDF cards name one for Preferred, Elite and Beyond, and none for Economy and Standard. Should the sentence stay, or should every card name the product? **Answered 2026-12-15: remove the sentence.** (A fourth answer the same day: keep the NBD-201 to NBD-238 order as it is, nothing about form numbers changed.)

### Seen and not changed

- For a few minutes during a deploy the page and the PDF function can be on different versions. Both mixes were rendered. No price leaks either way. A new page on the old function: the Customer Total PDF shows the old column headings with a dash in each price cell. A tab left open on the old page: the Customer Total PDF lists "Overhead & Profit (20%)" as a line name with no amount, and the Internal View PDF loses its prices. A reload clears both.
- Reset pressed in Settings before the lazy file lands: the scope boxes fill with the stored values when it lands. Nothing is lost.
- Save pressed before the profile has loaded, with a scope box emptied: the stored value stays and the toast still says saved. Left as it is. It is the safe side of the fix that stops the erase.
- A 21st not-included line is dropped on Save with no message. Older than the fixes.
- The homeowner's deal page ("What's included", the first 15 names, `_scopeNames` in `estimate-v2-ui.js`) still names lines at quantity 0. Older than this PR.
- An Ohio per-square estimate with no linked lead: for a package over $25,000 the on-screen card says half is due at signing and the PDF says 10%. With a linked lead that has the address, both say 10%. The on-screen path does not give the deposit rule the job address. Older than this PR.

## 2026-12-15 follow-ups (the owner's answers to the open questions above)

Joe answered all four questions on 2026-12-15 (all "Recommended"). Built red-first on a branch stacked after the
estimate scope standard PR, with a skeptic pass on each change.

### Kentucky claim lead priced in Cash: both copies follow the job

- **Rule.** The Itemized copy is an insurance scope when `estimate.mode === 'insurance'` **or** the quote's deposit plan is
  a Kentucky hold (`kyHold` true or rule `insurance-ky`). The Customer Total copy already followed the deposit rule's plan;
  now both read one source (`_jobDepositPlan(estimate, meta)` in `estimate-finalization.js`), so they agree by construction.
  An Ohio claim lead in Cash stays cash. A claim lead whose state cannot be read is held as Kentucky by the deposit rule
  (it fails closed), so its Itemized copy is an insurance scope too, on purpose.
- **Wording follows the job, price follows the builder.** `estimate.mode` and the builder's job mode do not change, so
  tax, rounding, the job minimum and the per-square price are untouched. The visible consequence: the Itemized insurance
  copy of a Cash-priced Kentucky claim shows an RCV and NET CLAIM that include sales tax and rounding (about $1,450 more
  on a $20,000 job than the same job priced in Insurance mode). Joe was asked and chose to keep it as built (2026-12-15):
  no note on the copy, no change to the price.
- **Not changed.** `deposit-rule.js`, `ky-insurance-law.js`, `functions/`, `firestore.rules` are untouched; there is no server
  twin (the Itemized copy never goes to the PDF function). Claim Information prints from the builder's claim box, so a
  blank box prints dashes and a deductible that exists only on the lead shows on the Customer Total but not on the
  Itemized copy (same as Insurance mode today).
- **Tests.** Section J of `tests/estimate-two-copies-2026-12-10.test.js` (by line and per square, the guards, the stale
  stamp, the stored `insurance-ky` plan, the no-rule fallback), vm pins in `estimate-scope-standard-2026-12-09`, and two pins in
  `deposit-rule.test.js` section 12. `deposit-rule.test.js` already pinned the Customer Total half (a stale non-Kentucky stamp is
  replaced by the held plan); the new pins add the Itemized copy and the stored-plan case.

### "(measured)" only with a measurement report

- **Rule.** The first scope line reads "Measured quantity: N-square roof replacement (measured)." only when the roof area
  came from a measurement report. Otherwise it reads "Quantity: N-square roof replacement." and the Itemized note reads
  "Roof area used for this estimate: N squares." (instead of "Measured roof area"). The label and the note are changed
  too because they make the same claim on the same line; if Joe only meant the parenthetical, restore the label and note
  and keep the rest.
- **How it knows.** `applyMeasurementResult` (the one place a vendor report enters the builder) stamps
  `measurements.reportSqft` with the report's own area; it is saved on the estimate (`reportSqft`) and restored on
  reopen. `isReportMeasured(m)` in `estimate-scope-standard.js` is true only when `rawSqft` and `reportSqft` are both positive
  and equal after rounding, so a typed area, a template default, the draw tool, a repair preset or a hand edit after the
  report all print plain by themselves, and typing the report's own number back prints "(measured)", which is true.
- **Any measure counts (Joe, 2026-12-15).** Instant Roofer AI and Solar results have no document (`passThruHasDocument`
  false), and they still stamp their area like a certified report, so they print "(measured)". The first build held them
  back as the safe default (never overclaim); Joe was asked and answered that any measure counts and that the instant roofer
  does give a real measurement, so the guard was removed and the two pins that held it were flipped in the same change
  (`instantroofer-field-wiring`, section I of `estimate-two-copies-2026-12-10`). `passThruHasDocument` still decides the
  fee line's wording ("Aerial roof measurement" vs "Aerial measurement report"), nothing else.
- **Old estimates.** Estimates and drafts saved before the stamp have no `reportSqft` and print plain even if they were
  measured, until the rep measures again. The area number itself still prints (for example a template default shows
  "20-square roof replacement"); only the word "measured" and the label went.
- **Not fixed, seen.** The `{squares}` token in a tenant's own scope wording is accepted but never supplied (renders
  "Roof is squares."), and the quantity line cannot be overridden by a tenant.

### The package-table sentence is gone

"The product for your package is named in the package table." is removed from the underlayment line on every document
(the `packages` flag and the `tiers: null` workaround that existed only to hide it went with it). The underlayment line is
now the company's own line or the standard one. Three assertions that pinned the old sentence were flipped on purpose.

### Form numbers

Unchanged on purpose (Joe: keep the order as it is). `ORDER_CONFIRMED` stays false, so nothing prints an NBD-2xx number
yet; no new copy contains one or the word PRO.

### Cache numbers on this branch

`script-loader.js` ?v=377 (both pages); in `docs/pro/js/script-loader.js` `estimate-scope-standard.js` ?v=8,
`estimate-finalization.js` ?v=26, `estimate-v2-ui.js` ?v=113.
