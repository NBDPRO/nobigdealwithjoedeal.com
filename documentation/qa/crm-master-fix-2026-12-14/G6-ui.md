# CRM master fix, group 6: P2 UI glitches and friction (CRM-036 to CRM-047)

*2026-12-14. Branch `claude/project-thread-1f9ib8-g6`. Draft PR, not merged.*

Back to the knowledge base: [INDEX](../../INDEX.md). The modal sweep
follows up the "same pattern elsewhere" note in
[crm-gutter-review-2026-12-13](../crm-gutter-review-2026-12-13/BUG-LOG.md).

## Status

| ID | Status | Where | Test |
|---|---|---|---|
| CRM-036 | already fixed (#3462, #3466) | crm-pipeline.js "Loading…", crm-list-view.js "Loading leads…" | existing |
| CRM-037 | fixed (rest of the sweep) | email_system.js, yard-signs.js, document-generator.js | crm-ui-g6 |
| CRM-038 | already fixed (#3462) | "Total job price" / "What this lead cost you" placeholders | existing |
| CRM-039 | already fixed (#3462) | crm-list-sort-newest-first, followups-collapsed suites | existing |
| CRM-040 | fixed | dashboard.html Tools button, kanban-force.css | crm-ui-g6 |
| CRM-041 | fixed (partly: see "not in the export") | leads-csv-export.js (lazy; was tools.js) `_leadsCsvTable` | crm-ui-g6, hygiene-guards |
| CRM-042 | already fixed (#3466) | "All estimates, every trade" | existing |
| CRM-043 | already fixed (#3466) | | existing |
| CRM-044 | already fixed (#3452) | customer-checklist.js "Closed ✓", shared JobChecklist | existing |
| CRM-045 | fixed (tour); reminders prompt already fixed (#3462) | onboarding-tour.js | crm-ui-g6, lazy-onboarding-tour |
| CRM-046 | fixed (V2 builder) | estimate-v2-ui.js, estimate-v3-wizard.js, customer-record-flags.js (lazy) | crm-ui-g6 |
| CRM-047 | fixed | customer-record-flags.js (lazy) | crm-ui-g6 |

## What changed

- **CRM-037.** The three modals still built on every open, each with a fixed id,
  now remove every copy on close and clear old copies before they open: the
  email compose window (`closeEmailModal`, which `openEmailModal` now calls first), the yard-sign placement sheet
  (`removePlaceSheets`) and the document fill form (`_removeFillModals`, also
  the `closeFillModal` action). Checked and left alone: invoice-pipeline.js
  (its `destroyExisting` runs before every append), mobile-nav-customizer.js
  (reuses one modal), job-templates-ui.js (built once), product-library.js
  (#3466).
- **CRM-040.** The pipeline's "⋯" menu that holds Bulk select and Export CSV
  now has a visible "Tools" label and the accessible name "Tools: Bulk select,
  Export CSV, deleted leads and more", with `aria-haspopup` / `aria-controls`.
  The label hides with the other header labels below 1200 px, in compact
  density and while scrolling.
- **CRM-041.** The CSV keeps its first 14 columns in order and adds: Customer #,
  CRM ID, Last Activity, Estimates, Latest Estimate (name, date, total,
  status), Estimate Valid Through, Invoices, Latest Invoice Status and Total,
  Open Tasks, Next Event, Photos, Scheduled Start, Scheduled End. It reads only
  what the dashboard already holds (`window._estimates`, `_taskCache`,
  `_photoCache`) plus one cached invoice list (`NBDRevenue.cached()` or one
  `loadInvoices()`, 4 s timeout). A blank count means "not loaded", never 0.
  Void invoices and deleted estimates are skipped.
- **CRM-045.** The first-run tour no longer fires on the 8 s timeout or a failed
  lead read (that is how a returning rep saw it). It keeps a per-account flag
  (`nbd-onboarding-complete:<uid>`) and never starts for an account more than
  3 days old. The boot guard in dashboard-actions.js is unchanged (still
  localStorage-only, as tests/lazy-onboarding-tour pins).
- **CRM-046.** The V2 builder has "Estimate valid through" (a native date input,
  blank = 30 days from the estimate date) on the Review step. One helper,
  `_v2ValidThrough`, feeds the saved `validThrough` (YYYY-MM-DD), the PDF's
  `terms.validityDays` / `terms.validUntil` and the "Valid For" tile. A
  customer document whose date has passed is not printed (toast, field
  focused). The customer record's estimate rows show "Valid through <date>"
  and "(expired)". No legal wording changed: the PDF sentence still reads
  "Estimate valid for N days from the date above.", N now from the date.
- **CRM-047.** The customer header flags a placeholder address ("Address to
  confirm", TBD, unknown, N/A, a region with no street, or no house number) and
  an estimate whose saved address (`addr` / `address` / `customerAddress` /
  `customer.address`) names a different street. Street suffixes are
  normalised (Street = St, Avenue = Ave …) so the same address written two
  ways is not a mismatch.

## Not done, and why

- **Not in the export (CRM-041):** document counts (documents live in each
  lead's own subcollection; the dashboard does not load them, and the brief
  rules out per-row reads); photo counts for leads whose photo bag was never
  opened (blank). The estimate columns read the live listener's newest 500
  estimates, so a lead whose estimates are all older than that shows 0.
- **Uploaded PDFs (CRM-047):** an address printed inside an uploaded or Drive
  PDF is not read. Only estimate docs' saved address fields are compared.
- **Other estimate paths (CRM-046):** the legacy client formatter
  (estimate-finalization.js L807, L1080), the job-templates text (L2503) and
  the company-profile default terms still print a fixed "valid for 30 days".
  The deal room (close-board.js L1171) prints its link expiry as "valid
  until". Both are wording, left for Joe and Lincoln (Quinn).
- A blank date saves as save-day + 30, while an unsaved print the next day
  prints print-day + 30. Reopening an estimate restores the saved date, so the
  record and a reprint agree.

## Tests

- New: `tests/crm-ui-g6-2026-12-14.test.js` (100 checks, one source-text pin),
  in the node bucket.
- Changed: `tests/hygiene-guards-2026-11-06.test.js` (slices the whole export
  block, awaits the async export), `tests/lazy-onboarding-tour-2026-11-08.test.js`
  (tour bundle `?v=10`).
- Results are in the PR's Test plan.

2026-12-14 (boot budget follow-up): CI's boot-budget gate failed because the CSV export (tools.js) and the CRM-046/047 helpers (customer-bootstrap.module.js) grew boot scripts. The export moved to the lazy `docs/pro/js/leads-csv-export.js` (tools.js keeps a loader that fetches it on the first Export CSV), the record flags to the lazy `docs/pro/js/customer-record-flags.js` (fetched when the record header paints, repainted after each estimate-list render), and the email fix now reuses `closeEmailModal`. Boot script bytes vs main: dashboard -1443 B, customer +243 B; pinned in crm-ui-g6 "Boot budget" checks. No installs.
**2026-12-14 (#3476, Lincoln second look):** the proposal states its valid-through date on the Documents path too (no estimate UI loaded; `document-generator.js _validThroughLabel` reads YYYY-MM-DD and long-form dates), uses the estimate's saved `validThrough` (bridged by `doc-preflight.js`) over date + 30, and the homeowner estimate link footer (`estimate-view.js`, fed by `getEstimateForView`) says "valid through <date>", falling back to the old line without a saved date; proposal goldens re-recorded (only the validity sentence moved).

**2026-12-14 (#3476, Lincoln third look, CRM-046 follow-up):** one base date on both surfaces. The proposal and the homeowner estimate page now state the same date: the estimate's saved `validThrough` first; else 30 days from the estimate's own created day (`createdAt` read as a local calendar day: `doc-preflight.js estimateIssuedYmd` passes it to `document-generator.js _validThroughLabel` as `estimateIssuedYmd`, and `estimate-view.js` reads the `createdAt` that `getEstimateForView` already sends); only with no estimate date does the proposal count from its own date. The estimate page says "This estimate is valid through <date>." whenever a date exists, and "This estimate is valid for 30 days from the date issued." only when none does (the old "good for 30 days" line is gone). Still 30 days; no setting changed. Proposal HTML goldens unchanged by this step (`html-goldens.js`: all same); the `esignPdf` hashes were not recomputed (needs pdf-lib, not installed). `?v=`: document-generator 64, doc-preflight 43, estimate-view 11, script-loader 321. Merge notes: #3474 and #3476 were cleared by Lincoln's third look and must merge together.
