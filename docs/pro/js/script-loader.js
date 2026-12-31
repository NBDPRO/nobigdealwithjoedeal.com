/**
 * script-loader.js — lazy-load view-specific bundles
 *
 * The dashboard historically eager-loaded ~65 deferred scripts on every
 * page open. Most of those (academy, storm, close-board, rep-os, etc.)
 * are only relevant to one specific view, yet they still cost parse +
 * execution time at first paint.
 *
 * This loader lets us keep the critical boot path lean (crm, home,
 * widgets, auth, maps, ui, ai) while deferring view-only modules until
 * the user actually navigates to that view. Scripts are cached after
 * first load so subsequent visits to a view are instant.
 *
 * The loader is a DROP-IN addition — it does not take over the <script
 * defer> tags. Dashboard.html hooks it into goTo() so each view
 * preload runs before its init callback.
 *
 * Public API:
 *   ScriptLoader.load(src)            → Promise<void> — load one file
 *   ScriptLoader.loadBundle(name)     → Promise<void> — load a named group
 *   ScriptLoader.preloadForView(name) → Promise<void> — load all bundles for a view
 *   ScriptLoader.isLoaded(name)       → boolean
 *
 * Script identity is the RESOLVED PATH (see cacheKey), so a file already on
 * the page as an eager <script> tag is never re-injected, whatever path form
 * or ?v= cache-buster either reference happens to use.
 */
// CSP fix: the Google Fonts preload->stylesheet swap lived in an inline
// onload attribute, which script-src-attr 'none' blocks — so the 14 theme
// font families NEVER applied in prod (every themed surface fell back to
// system fonts). Flip rel from JS instead; load-listener plus a short
// failsafe covers the already-loaded race.
(function () {
  var l = document.querySelector('link[data-nbd-font-swap]');
  if (!l) return;
  var done = false;
  var flip = function () { if (done) return; done = true; l.rel = 'stylesheet'; };
  l.addEventListener('load', flip, { once: true });
  setTimeout(flip, 3000);
})();

(function () {
  'use strict';

  if (window.ScriptLoader?.__sentinel === 'nbd-script-loader-v2') return;

  const loaded = new Set();
  const pending = new Map();

  // Identity of a script = its resolved path, NOT the src string as written.
  // Two things used to defeat the old raw-string comparison:
  //   1. path form   — '/pro/js/x.js' (customer.html) vs 'js/x.js' (bundles)
  //   2. cache-buster — 'js/x.js?v=7' vs 'js/x.js?v=10' (same bytes on disk)
  // Both resolve to the same pathname, so both dedupe correctly now.
  function cacheKey(src) {
    if (!src) return '';
    try {
      const u = new URL(src, document.baseURI);
      return u.origin + u.pathname;
    } catch (e) {
      return String(src).split(/[?#]/)[0];
    }
  }

  // Files we ship on-demand. Anything NOT listed here stays in the
  // eager <script defer> list in dashboard.html. Each bundle is a
  // list of files that load together (parallel fetch).
  const BUNDLES = {
    // Academy / training — never loaded unless the user enters an
    // academy or training tab. Biggest single lazy win (~150KB).
    academy: [
      'js/academy-insurance-tree-data.js?v=5',
      'js/academy-insurance-tree.js?v=2',
      'js/academy-retail-tree.js?v=1',
      'js/academy-courses.js?v=1',
      'js/academy-admin.js?v=3',
      'js/real-deal-academy-lab.js?v=2',
      'js/real-deal-academy.js?v=4'
    ],
    training: [
      // Step 4f (2026-05-17): sales-training.js split into engine +
      // ui modules + thin shim. Load order: engine → ui → shim.
      'js/sales-training-engine.js?v=6',
      'js/sales-training-ui.js?v=4',
      'js/sales-training.js?v=2'
    ],
    storm: [
      'js/storm-center.js?v=10',
      'js/storm-outreach-ui.js?v=3',
      'js/storm-integration.js?v=5',
      // SPC Day-1 outlook overlay (2026-09-05). Independent of the other two;
      // storm-center calls window.StormOutlook defensively if it is present.
      'js/storm-outlook.js?v=1'
    ],
    closeboard: [
      // The shared financing APR band (public estimator + deal page, 2026-10-03)
      // — close-board.js prints payments only from it.
      '/assets/js/financing-band.js?v=1',
      // Full packet / Paperwork only (2026-10-04) — also in the estimates
      // bundle; the loader runs it once.
      'js/deal-packet.js?v=1',
      'js/close-board.js?v=52'
    ],
    // Expenses & supplier-spend view — only loaded on the Expenses tab.
    // expense-config.js (the shared category/money source of truth) MUST load
    // before expenses.js, which reads window.ExpenseConfig at render time.
    // profit-tracker.js is NOT loaded anywhere else on dashboard.html (only
    // customer.html loads it), and expenses.js's per-job margin calls
    // window.ProfitTracker.computeJobPLWithExpenses at render — so it must ride
    // this bundle or the margin silently degrades to "set Job Value".
    expenses: [
      'js/expense-config.js?v=6',
      // Same ?v as customer.html, which keeps this file EAGER: its
      // renderCostPanel('profitPanel') runs during the customer render, so it
      // cannot be lazy there. Same cache key on both pages.
      'css/profit-tracker-view.css?v=1',
      'js/profit-tracker.js?v=10',
      'js/expenses.js?v=24',
      // Cash paid out to crew / subs (2026-10-19): inert until the cashPayoutsLog flag is on.
      'css/cash-payouts.css?v=1', 'js/cash-payouts.js?v=1',
      // Job cost auditor (2026-10-19): inert until the jobCostAuditor flag is on.
      'css/job-cost-audit.css?v=1', 'js/job-cost-audit-logic.js?v=4', 'js/job-cost-audit.js?v=5',
      // Sub payments sorter (2026-10-19): inert until the subPaymentsSorter flag is on.
      'css/proof-photos.css?v=1', 'js/proof-photos.js?v=1',
      'css/sub-payments.css?v=2', 'js/sub-payments-logic.js?v=2', 'js/sub-payments.js?v=2',
      // Month close (2026-10-19): inert until the monthClose flag is on.
      'css/month-close.css?v=1', 'js/month-close-logic.js?v=3', 'js/month-close.js?v=2',
      // Customer payment backfill (2026-10-19): inert until the paymentBackfill flag is on (owner only).
      'css/payment-backfill.css?v=1', 'js/payment-backfill-logic.js?v=2', 'js/payment-backfill.js?v=3',
      // Sub paperwork tracker (2026-10-19): inert until the subPaperwork flag is on (owner / company_admin write).
      'css/sub-paperwork.css?v=2', 'js/sub-paperwork-logic.js?v=4', 'js/sub-paperwork.js?v=5',
      // "Are the receipts all in?" panel (2026-10-18): read-only, read at render time.
      'css/receipt-health.css?v=1', 'js/receipt-health.js?v=4',
      // Home Depot Pro Xtra CSV import (2026-09-29) — the header button only
      // renders when this has loaded.
      'js/hd-import.js?v=7',
      'css/lowes-import.css?v=1', 'js/lowes-import.js?v=2', // Lowe's (flag lowesImport)
      // The company price book (2026-10-02) — hd-import.js records each
      // receipt's SKU prices into it; loads after, read at call time.
      'js/price-book.js?v=2',
      // Supplier price history (2026-11-17, flag supplierPricing): hd-import.js
      // sends each receipt line to it as well. Same files and keys as the
      // estimates bundle; they do nothing while the flag is off.
      'js/price-logic.js?v=13',
      'js/price-ledger.js?v=14',
      // Receipt import search / filter + type-ahead job picker (2026-10-19): inert until the receiptSorterQueue flag is on.
      'css/receipt-review.css?v=2', 'js/receipt-filter-logic.js?v=1', 'js/receipt-review-ui.js?v=1',
      // Receipt sorter queue (2026-10-18): inert until the receiptSorterQueue flag is on.
      'css/receipt-sorter.css?v=1', 'js/receipt-sorter-logic.js?v=1', 'js/receipt-sorter.js?v=1',
      // Receipt inbox (2026-11-04): inert until the receiptInbox flag is on. Loads after the sorter (it ranks jobs with it).
      'css/receipt-inbox.css?v=1', 'js/receipt-inbox-logic.js?v=1', 'js/receipt-inbox.js?v=2'
    ],
    // Money / P&L capstone — self-contained (reads doc fields directly, no
    // ExpenseConfig dependency), so it's a single-module bundle.
    money: [
      'js/stripe-ledger-ui-logic.js?v=1',
      'js/stripe-ledger-panel.js?v=5',
      // Invoices made outside the CRM (2026-12-16): A/R dedupe + aging rules money-dashboard.js reads.
      'js/external-invoice.js?v=1',
      // One-tap overdue reminder (2026-10-01): the Collections queue's "Remind".
      'js/invoice-reminder.js?v=11',
      'js/money-dashboard.js?v=21'
    ],
    repos: [
      'js/rep-os.js?v=4'
    ],
    // Yard-sign tracker (2026-09-29): placements, photos, pickup dates +
    // reminders. Pure rules first so the view can use them at init.
    signs: [
      'js/yard-signs-logic.js?v=3',
      'js/yard-signs.js?v=11'
    ],
    // Past Customers win-back list (2026-10-01): pure rules + drafts first,
    // then the view. Nothing is sent without the rep tapping Send.
    winback: [
      'js/winback-logic.js?v=2',
      'css/winback-view.css?v=2',
      'js/winback.js?v=3'
    ],
    // Roof Care Plan members view (#/careplan, 2026-10-05). Its stylesheet
    // (care-plan.css) is eager on dashboard.html — the badge needs it too.
    careplan: [
      'js/care-plan-members.js?v=1'
    ],
    // Sunday business review (2026-10-04): the rules (numbers-logic.js) and
    // the owner-only data reads (numbers-data.js) are eager on the page; this
    // is just the view.
    weekreview: [
      'js/week-review.js?v=5'
    ],
    // Catch up my numbers (2026-10-04, #/catchup): the deck rules, then the
    // view. numbers-logic / numbers-data / the lost-reason picker and
    // invoice-pipeline.js (Record payment) are eager on the dashboard.
    catchup: [
      'js/catchup-logic.js?v=9',
      'css/catchup.css?v=2',
      'js/catchup.js?v=8'
    ],
    decision: [
      'css/decision-engine-view.css?v=2',
      'js/decision-engine.js?v=7'
    ],
    reports: [
      // ApexCharts must load BEFORE rep-report-generator.js, which calls
      // `new ApexCharts(...)` when the Rep Report view renders its charts.
      // It was eager in dashboard.html (~150 KB gzipped on every boot);
      // PR 2a moved it here so it loads only when the reports view opens.
      // loadBundle() runs entries sequentially (async=false), so the
      // ApexCharts global is defined before the generator executes. If the
      // CDN fetch fails, load() resolves anyway and the generator's existing
      // `typeof ApexCharts === 'undefined'` guard degrades gracefully.
      '/assets/vendor/apexcharts/apexcharts.min.js',
      'js/rep-report-generator.js?v=8',
      // Seven basics (2026-12-17): owner only, dark (sevenBasicsReport).
      'js/seven-basics-logic.js?v=1',
      'js/reports-basics.js?v=1'
    ],
    // Analytics & Leaderboard (2026-12-10, boot budget): analytics-kpi.js was a
    // start-up <script> tag (39 KB shipped). goTo('board') loads it and renders
    // once it is in. The same file paints the Dashboard view's KPI row
    // (renderKPIRow), so goTo('dash') asks for it too, and loadLeads() in
    // dashboard-bootstrap.module.js waits for it before it paints that row
    // (#kpiRow), only while the row is mounted.
    analytics: [
      'js/analytics-kpi.js?v=25'
    ],
    // Doc-generation cluster (PR 2b). Only needed when the rep generates a
    // document — from a lead-card doc chip (_generateDocWithPreflight) or
    // inside the Docs view. ~420 KB off the boot path. Order matters:
    // nbd-logo-asset + document-generator define the globals that
    // document-generator-templates augments and doc-preflight consumes.
    // Version strings match customer.html's retired eager tags (v=10 / v=8).
    // They were v=7 here, so a rep who opened both pages fetched the same two
    // files twice under two cache keys. One key per file, repo-wide.
    docgen: [
      'js/nbd-logo-asset.js?v=3',
      'js/nbd-badge-assets.js?v=1',
      'js/claim-wording-filter.js?v=1', // before the generator: claim papers use it
      'js/document-generator.js?v=84',
      'js/document-generator-templates.js?v=48',
      'js/document-generator-library.js?v=32', // 2026-10-04 template library; needs -templates' _tpl
      'js/doc-preflight.js?v=59',
      // Mobile job-detail Documents tab (dashboard-actions.js
      // _mountDocumentsHub) reads leads/{id}/documents through this same
      // store customer.html uses — one reader, not a second copy of the
      // fetch/normalize logic. Version matches customer.html's own tag.
      'js/customer-documents.js?v=31',
      // Same tab's "scan/upload a signed document" rows (2026-09-17) —
      // uploadSignedDoc/handleSignedDocUpload are the exact functions
      // customer.html's Documents tab uses; no second upload path.
      'js/customer-signed-doc-upload.js?v=9',
      // 2026-11-18: the fail-closed contract check (flag docEvidenceFoundation); the generator
      // reads window.NBDDocSendChecks at call time, so load order does not matter.
      'js/doc-send-checks.js?v=11',
      // 2026-11-18 clause set v1 (flag docClauseSetV1): the wording, then the registry (reads window.NBDClauseText and
      // window.NBDJurisdiction, loaded eagerly by the page). Last in the group (the smoke test reads the head of it for
      // customer-documents.js); the generator reads window.NBDClauseSet at call time. Same group, so both always load together.
      'js/clause-set-text.js?v=5',
      'js/clause-set.js?v=16',
      // 2026-11-18 attic acknowledgment (flag docAtticAckV1): wording, then logic. Same group, loaded together.
      'js/attic-ack-text.js?v=1',
      'js/attic-ack.js?v=5',
      'js/attic-panel.js?v=7',
      // 2026-11-18 card fee v1 (flag docCardFeeV1): pure fee rules, read by the invoice and receipt at call time. No fee is charged.
      'js/card-fee.js?v=2',
      // 2026-11-19 phase 5 forms (flag docClauseSetV1): wording + specs shared with the server. Read at render time.
      'js/p5-forms.js?v=2'
    ],
    // Estimate engine (PR 2c). The revenue-critical builder + its product/
    // catalog data. Only needed when the rep builds an estimate, opens the
    // Estimates/Products view, or the estimate-defaults settings tab. ~530 KB
    // off the boot path. ORDER IS load-bearing and verified by
    // tests/e2e/estimate-engine.spec.js (snapshot: 222 products / 298 merged
    // catalog keys / 270 xactimate):
    //   product-data → roofivent-catalog (merges into NBD_PRODUCTS) →
    //   catalog-costs (merges the private cost/labor half back in) →
    //   product-library (reads NBD_* + defines _productLib, before estimates.js) →
    //   estimate-builder-v2 (defines EstimateBuilderV2.CATALOG) BEFORE
    //   estimate-catalog-xactimate (merges 277 items into that CATALOG at load) →
    //   estimates (window.R, startNewEstimate) → finalization → v2-ui (last).
    // estimate-config, review-engine, property-intel stay EAGER.
    //
    // catalog-costs MUST sit between the catalogs and product-library: the
    // catalog files no longer carry cost/labor (they are public files on a
    // public repo), and product-library seeds localStorage synchronously at
    // load. Its cache-first pass patches window.NBD_PRODUCTS in time on any
    // device that has hydrated before; the async fetch behind it calls
    // _productLib.applyCostSeed for the cold-device case.
    //
    // catalog-costs ALSO feeds the job-template custom-item bridge
    // (2026-08-18). job-templates-data.js no longer carries the 84 custom
    // items' materialCost/laborCost either; job-templates.js reads them from
    // NBDCatalogCosts.jobItem() at its own load time. It sits fourteen entries
    // BELOW catalog-costs here, so on a warm device the book is already in
    // memory when registerAllCustomItems() runs; on a cold device
    // catalog-costs calls JobTemplates.applyJtCostSeed() once Firestore
    // answers, which re-registers every item and drops the UI band cache.
    // 'job-templates': ['estimates'] below is the ONLY entry point, so there
    // is no page where job templates load without the cost book.
    estimates: [
      // The full brand mark for the V2 Retail Quote / Insurance Scope exports.
      // Without it _brandLogoSrc() fell back to nbd-logo.png, which renders
      // only "DEAL / Home Solutions" — a different letterhead from every
      // Templates document. Same cache key as the docgen bundle.
      'js/nbd-logo-asset.js?v=3',
      'js/product-data.js?v=8',
      'js/roofivent-catalog.js?v=2',
      'js/catalog-costs.js?v=10',
      'js/product-library.js?v=28',
      // Price book viewer (2026-10-02): the Product Library's "Price book"
      // button. Same file the expenses bundle loads for the HD import.
      'css/price-book.css?v=1',
      'js/price-book.js?v=2',
      // Supplier price ledger (2026-11-17, flag supplierPricing): the
      // "Stores & prices" sheet on each product card. Dark unless the flag is on.
      'js/price-logic.js?v=13',
      'css/price-ledger.css?v=6',
      'js/price-ledger.js?v=14',
      'js/price-offers-ui.js?v=12',
      // Slice 3: Import prices and Compare suppliers (owner / company admins).
      'js/price-import.js?v=5',
      // A file of several suppliers' prices (2026-12-26): what it means, and its preview.
      'js/price-sweep.js?v=2',
      'js/price-sweep-ui.js?v=1',
      'js/price-compare-ui.js?v=2',
      'js/estimate-labor-catalog.js?v=3',
      'js/estimate-builder-v2.js?v=23',
      // The one GAF / TAMKO lineup (2026-12-22): read by the catalog search,
      // the job templates, the builder and its PDFs.
      'js/roof-systems.js?v=3',
      'js/estimate-catalog-xactimate.js?v=17',
      'js/estimate-logic-engine.js?v=20',
      // Roof Care Plan member discount (2026-10-05): pure rules the V2/V3
      // builder and the Job Templates engine call at price time — before both.
      'js/care-plan-discount.js?v=1',
      // Estimate margin floor (2026-11-17): the tax-free job margin and the
      // company's floor / target bands. Pure; off unless the company sets a floor.
      'js/margin-floor.js?v=8',
      // An estimate and its customer (2026-12-10): the small dialog the
      // builder and the New Estimate chooser ask with. Called at event time.
      'js/estimate-customer-link.js?v=35',
      // Classic review step's layout (reskin 2026-10-03), before the script.
      'css/estimates-review.css?v=1',
      'js/estimates.js?v=19',
      // Rock 2 PR 6: the New-Estimate front door (chooser) split out of
      // estimates.js. Loads after it — showNewEstimateChooser falls back to
      // estimates.js's showEstimateTypeSelector when V2 is missing.
      'js/estimate-entry.js?v=3',
      // Rock 2 PR 6: the estimates-list row actions (Firestore CRM ops, no
      // pricing math) split out of estimates.js.
      'js/estimate-crm-ops.js?v=9',
      // Scope standard (Dec 9, 2026): pure helpers the finalizer's blocks read.
      'js/estimate-scope-standard.js?v=14',
      // Form-number registry (Dec 9, 2026): NBD-2xx numbers, printed on NBD documents only.
      'js/form-numbers.js?v=6',
      // What the homeowner sees on each line (2026-12-29), before the finalizer and the builder.
      'js/estimate-line-view.js?v=1',
      'js/estimate-finalization.js?v=49',
      // The send-time packet choice (2026-10-04), before the builder uses it.
      'js/deal-packet.js?v=1',
      'js/estimate-v2-ui.js?v=171',
      // V3 (2026-10-02): the one-thumb step-by-step layer over the V2 modal.
      // V2's open()/render() call it if present, so it may load after.
      'js/estimate-v3-wizard.js?v=20',
      // KY claim wording (2026-10-18): the supplement letter runs its free text
      // through window.NBDClaimWording and refuses to build without it.
      'js/claim-wording-filter.js?v=1',
      'js/estimate-supplement.js?v=12',
      'js/supplement-ui.js?v=13',
      // Job templates ride the estimates bundle: data is inert, the engine
      // resolves through EstimateLogic + registers custom items into
      // EstimateBuilderV2.CATALOG (so it must load after both), and the UI
      // inserts into the V2 builder — end-of-bundle satisfies all three.
      // entity-resolver.js (the lead search/quick-create picker) must load
      // before job-templates-ui.js, which calls it from paintModal.
      'js/gutter-sub-plus.js?v=1', // full gutter jobs (J-133): job-templates.js asks it while its flag is on
      'js/job-templates-data.js?v=30',
      'js/job-templates-shared.js?v=2',
      'js/repair-prices.js?v=1', // repairs at one price for the whole job (J-136): job-templates.js asks it while its flag is on
      'js/job-templates.js?v=33',
      'js/entity-resolver.js?v=2',
      'js/job-templates-ui.js?v=61',
      // Flat footprint or roof surface? (2026-12-29): both builders above ask it when they paint.
      // The slope factor is the Draw tool's own file (also in drawtool), kept last of this run so it splits nothing.
      'js/roof-area-basis.js?v=1',
      // Upgrades & Add-ons (2026-09-25): the retail upgrade library, then the
      // pure pricing core that reads it, then Settings → Upgrade prices,
      // which needs both. The Estimates settings tab loads this bundle
      // before _loadEstimateDefaultsV2 renders the panel. Its stylesheet
      // rides here too: nothing outside that panel uses it. The Job Templates
      // Upgrades card (job-templates.js applyUpgrades) and V2's reopen of an
      // upgraded estimate (estimate-v2-ui.js) read NBDUpgrades at CALL time
      // only, so their place after both in this list is safe (stage 2 card).
      // 2026-09-25 (PR #1774, company-profile boot retry): the settings
      // panel repaints on its tenant's landing and checks its save's key —
      // v1 -> 3 (#1776 had already shipped its own edit as v2), and this
      // file's own ?v 11 -> 12 in dashboard.html + customer.html.
      'js/draw-geom.js?v=2',
      'css/upgrade-price-settings.css?v=1',
      'js/upgrade-library.js?v=3',
      'js/upgrade-pricing.js?v=3',
      'js/upgrade-price-settings.js?v=3'
    ],
    // Tap the roof (2026-12-29, flag tapRoofLines): estimate-v2-ui.js asks for it when the builder is open.
    taproof: ['css/tap-roof.css?v=1', 'js/tap-roof.js?v=1'],
    // Photo + inspection engine (PR 2d). Camera capture / gallery / lightbox /
    // bulk-analyze (photo-engine), the photo-report doc (photo-report), and the
    // inspection report builder (inspection-report-engine). ~200 KB off boot.
    // Only needed on the Photos view or the card-detail photo/camera/inspection
    // buttons. Every consumer guards on the global, and the entry points have
    // load-then-run stubs in dashboard-actions.js, so a click before the bundle
    // loads still works.
    photos: [
      'js/photo-engine.js?v=16',
      // photo-queue-store.js + photo-queue-recovery.js were static-tagged
      // only on dashboard.html until 2026-09-14 — customer.html's own
      // uploadSinglePhoto never enqueued a photo into the durable IndexedDB
      // queue before attempting the network upload, so a no-signal shot from
      // this page was lost outright (not merely delayed) on a failed upload
      // or a reload mid-upload. Bundled here, NOT static-tagged, per the
      // existing dedupe trap this file documents elsewhere: ScriptLoader
      // dedupes on resolved path, so an eager tag for either file would make
      // loadBundle('photos') a no-op for it and nothing would load lazily.
      'js/photo-queue-store.js?v=4',
      'js/photo-queue-recovery.js?v=4',
      // KY claim-wording filter (2026-10-04) — BEFORE the two report
      // builders, which run every caption / report string through it.
      'js/claim-wording-filter.js?v=1',
      'js/inspection-report-engine.js?v=15',
      'js/photo-report.js?v=11'
    ],
    // D2D tracker (PR 2e). The door-to-door knock tracker — only the D2D
    // view uses it. ~180 KB off boot. Load order locked: core publishes
    // window._D2DState, ui extends it, the shim composes window.D2D from both.
    // goTo('d2d')'s existing waitForD2D() poller handles the late load; the one
    // other consumer (crm-pipeline.js) guards on window.D2D. The maps engine
    // stays eager — maps.js doubles as the theme/font appearance engine.
    d2d: [
      // Pure knock→lead rules + the lead event writer the core's convert uses (2026-10-03).
      'js/d2d-knock-lead-logic.js?v=1',
      'js/lead-events.js?v=3',
      // Door-list CSV import (2026-10-16), read by the Routes tab and the shim.
      'js/d2d-door-import.js?v=1',
      'js/d2d-tracker-core-2026b.js?v=23',
      'js/d2d-tracker-ui-2026b.js?v=13',
      'js/d2d-tracker-2026b.js?v=6'
    ],
    // PDF export libs (PR 2b2). Consumers: the doc-viewer's "Download PDF"
    // (nbd-doc-viewer-export.js -> window.html2pdf) and customer.html's
    // estimate export (window.jspdf). 2026-10-16: jsPDF 4.2.1 + html2pdf 0.14.0
    // (security advisories). html2pdf is built by scripts/vendor-pdf-libs.js
    // WITHOUT its own jsPDF copy and uses window.jspdf, so jsPDF downloads once
    // (it used to load twice: standalone + inside html2pdf). Order matters:
    // jsPDF first (loadBundle runs these in order). ~670 KB, was ~1.2 MB.
    pdfexport: [
      '/assets/vendor/jspdf/4.2.1/jspdf.umd.min.js',
      '/assets/vendor/html2pdf/0.14.0/html2pdf.nbd.min.js'
    ],
    // The document viewer's PDF buttons (2026-12-10): Download PDF, or Share
    // PDF / Preview PDF in the installed iPhone app. nbd-doc-viewer.js fetches
    // this a few seconds after start-up and when a document opens, ahead of
    // the first tap (loadPdfTools). The engine above is loaded from the
    // export file only when a PDF has to be built. file-handoff.js is not
    // here: only the installed iPhone app uses it. It is a start-up tag there
    // (standalone-compat.js) and the export file asks for it again if that
    // tag failed, so no other platform downloads it for a Download PDF.
    docexport: [
      'js/nbd-doc-viewer-export.js?v=2'
    ],
    // Warranty cert wizard — opened from the Docs view only.
    warranty: [
      'js/warranty-cert.js?v=14'
    ],
    // Theme engine cluster (2026-08-07). The 189-theme engine (162 KB) + its
    // four cosmetic companions were eager on every boot; they are a Settings/
    // picker concern. dashboard-state.js kicks this bundle at boot for users
    // with a saved theme (fetch off the parse path); default-theme users load
    // it with the Settings view or the theme picker. Order: engine first —
    // companions read window.ThemeEngine at init. After this bundle resolves,
    // loadBundle() calls window._nbdInitThemeStack (dashboard-ui.js owns the
    // init sequence; the hook is idempotent).
    theme: [
      'js/theme-engine.js?v=10',
      'js/theme-preview.js?v=1',
      'js/surface-style.js?v=1',
      'js/theme-overlays.js?v=4',
      'js/theme-sounds.js?v=1',
      'js/theme-achievements.js?v=3',
      'js/trophy-case.js?v=1',
      'js/theme-gx.js?v=2',
      // Auto theme rules (roadmap C1). Last: reads window.ThemeEngine at call time.
      'js/auto-theme.js?v=1',
      // Storm Mode (roadmap C2, opt-in). After auto-theme.js: it holds that scheduler.
      'js/storm-mode.js?v=1',
      // Sunlight mode in every layout (idea #12). Device pref; dashboard-state.js kicks
      // this bundle at boot when nbd_sunlight is on/auto, Settings loads it otherwise.
      'js/field-sunlight.js?v=1'
    ],
    // Leaflet vendor stack (~225 KB, 2026-08-07) — was eager on every boot for
    // a Maps view most sessions never open. Order is load-bearing: plugins
    // extend window.L. Consumers already tolerate late arrival: goTo('map'/
    // 'draw') sits behind waitForLeaflet(), storm-center's initMap self-polls,
    // d2d retries with a friendly failure state, and the two home widgets
    // (weather-radar, territory-mini) load-then-run via widgets.js
    // _withLeaflet. maps-core.js → maps-overlays.js → maps.js stay eager —
    // maps.js doubles as the theme/font appearance engine and neither of the
    // other two references anything drawing-tool-specific. maps-routing.js
    // (the fourth sibling in that split — see its own header) moved to the
    // `drawtool` bundle below (2026-09-14, boot-weight containment): it's
    // 172 KiB, the #2 static file on the page, and nothing but the draw view
    // touches it. Safe because dashboard-actions.js's goTo('draw') already
    // polls window.initDrawMap via the same waitForMapFn() used for Leaflet
    // itself, and `drawMap` (its one bare sibling-scope global, per that
    // file's header) has exactly one unguarded external read — fixed
    // alongside this move at dashboard-ui.js's drawSearch autocomplete
    // callback.
    // The four Leaflet stylesheets (21.8 KiB) were render-blocking <link>s in
    // dashboard.html's <head> even though the JS below them has been lazy
    // since 2026-08-07 — CSS for a map most sessions never open, on the
    // critical path of every boot. They ride the bundle now, and lead it, so
    // the panes are styled before leaflet.js constructs a map.
    mapvendor: [
      '/assets/vendor/leaflet/leaflet.css',
      '/assets/vendor/leaflet-draw/leaflet.draw.css',
      '/assets/vendor/leaflet-markercluster/MarkerCluster.css',
      '/assets/vendor/leaflet-markercluster/MarkerCluster.Default.css',
      '/assets/vendor/leaflet/leaflet.js',
      '/assets/vendor/leaflet-draw/leaflet.draw.js',
      '/assets/vendor/leaflet-heat/leaflet-heat.js',
      '/assets/vendor/leaflet-markercluster/leaflet.markercluster.js'
    ],
    // Drawing-tool surface (172 KiB) — see the mapvendor comment above.
    // Requires mapvendor (Leaflet) to already be present; VIEW_BUNDLES lists
    // both for the 'draw' route so ScriptLoader resolves them in order.
    // draw-geom.js (2026-09-25, draw lane L1) is the pure geometry/totals
    // module the phone Draw rebuild moves maps-routing.js onto. It rides
    // FIRST so window.NBDDrawGeom exists before maps-routing.js runs; in
    // L1 nothing calls it yet. This registry edit re-bumps script-loader.js's
    // own ?v in dashboard.html + customer.html (the #1712 sweep convention).
    // 2026-09-25 (draw lane L2): maps-routing.js now calls it (totals,
    // restore, estimate import) — both re-versioned together, and this file's
    // own ?v re-bumped 7 -> 8 (after #1762's registry edit took 7).
    // 2026-09-25 (draw lane L3): maps-routing.js gains the crosshair-ready
    // engine seam (drawMap.nbdDraw) — v5 -> v6; this file's own ?v 8 -> 9.
    // draw-reticle.css + draw-reticle.js (2026-09-25, draw lane L4) are the
    // phone crosshair screen. They ride AFTER maps-routing.js (the smoke pin
    // only needs draw-geom -> maps-routing first) and stay lazy with it; the
    // JS returns at once unless (pointer: coarse), so desktop gets nothing
    // but the two small fetches. On a phone it ships OFF (Jo's release gate):
    // it adds only a "Crosshair drawing (beta)" switch to ☰ Tools until the
    // rep turns that on. Stylesheet first, so the bar is styled the moment
    // the JS builds it. This file's own ?v re-bumped 9 -> 10.
    drawtool: [
      'css/maps-routing-view.css?v=3',
      'js/draw-geom.js?v=2',
      'js/maps-routing.js?v=26',
      'css/draw-reticle.css?v=1',
      'js/draw-reticle.js?v=1',
      // Instant Roofer cross-check card + the V3 wizard's "Draw it" hand-off
      // (2026-10-04). Last: it binds to the engine seam like draw-reticle.
      'css/draw-measure-check.css?v=1',
      'js/draw-measure-check.js?v=2'
    ],
    // Talk Tank inbox (2026-09-14, boot-weight containment) — a single-view
    // module with zero callers outside goTo('talk-tank'); was two static
    // <script> tags away from the same treatment already given to
    // storm/closeboard/expenses/money/repos below.
    talktank: [
      'js/talk-tank.js?v=1'
    ],
    // Call Center (2026-10-01): one view, goTo('calls') only.
    callcenter: [
      'js/call-center-filters-logic.js?v=5',
      'js/call-center-loop-logic.js?v=1',
      'js/call-center-view.js?v=54'
    ],
    // Tenant-ready settings (2026-10-05, #2152 boot budget): the Business
    // Rules editor (Settings → Estimates) and the logo upload / company export
    // buttons (Company Profile, Access). Their markup only exists inside the
    // Settings view, and goTo('settings') loads this bundle. Both files paint
    // on arrival, so a tab opened before they land still renders.
    // tenant-rules.js itself stays EAGER: estimate-config.js and
    // deposit-rule.js read it synchronously.
    // + Texting rules (2026-10-05): the texting switch and Do Not Text list
    // under Settings → AI Texting. Hooks the tab, and paints a tab already open.
    tenantsettings: [
      'js/tenant-rules-settings.js?v=7',
      'js/tenant-account-ui.js?v=37',
      'js/sms-compliance-settings.js?v=4',
      'js/away-mode-settings.js?v=1',
      'js/prod-flags-panel.js?v=2'
    ],
    // New-owner setup checklist on Home (2026-10-05, #2152 boot budget).
    // Never needed by NBD's own company: dashboard-bootstrap.module.js loads
    // it once the company profile lands, only for a non-platform tenant.
    setup: [
      'js/setup-checklist.js?v=2'
    ],
    // Away mode (never-forget lane, 2026-10-12): the Home status line, the
    // "While you were away" card and the backup person's cover list. Kicked by
    // today-home.js at Home boot, so it costs no boot <script> tag (the
    // dashboard-boot-budget ratchet is at its ceiling).
    away: [
      'js/away-mode.js?v=1'
    ],
    // What closes this week (2026-10-15): the Home card in every layout. Kicked
    // by today-home.js at Home boot like 'away' (no boot <script> tag).
    // closes-week-logic.js is byte-identical to functions/closes-week-logic.js.
    // Canvasser mode (2026-10-16): the rep's pre-knock checklist and Door-to-Door-only
    // menu, and the owner's Canvassers panel (Settings → Team). Kicked by
    // dashboard-bootstrap.module.js once the claims are known (no boot <script> tag).
    canvasser: [
      'css/canvasser.css?v=2',
      'js/canvasser-logic.js?v=3',
      'js/canvasser-ui.js?v=1'
    ],
    closesweek: [
      'css/closes-week.css?v=3',
      'js/closes-week-logic.js?v=2',
      'js/closes-week.js?v=4'
    ],
    // Next stop (2026-10-15): the next appointment, drive time, Navigate and a
    // checked "On my way", in every layout. Kicked by today-home.js at Home boot
    // like 'closesweek'. routeplan.js is the drive-time estimate and the one
    // gated On my way path (Mission Control loads the same file).
    nextstop: [
      'css/next-stop.css?v=1',
      'js/layouts/routeplan.js?v=3',
      // Real road times (2026-10-16): routeDrive callable; the estimate stays the fallback.
      'js/route-drive.js?v=2',
      'js/next-stop.js?v=3'
    ],
    // Cash collected (2026-10-15): this week / this month against the monthly
    // goal, open invoices and a Collect button, in the five layouts that showed
    // no money (Field, Crew, Focus, Inbox, Mission) and the goal in Settings.
    // Kicked by today-home.js at Home boot. Reads NBDRevenue only.
    cashcard: [
      'css/cash-card.css?v=2',
      'js/cash-card.js?v=2'
    ],
    // Customize this screen (2026-10-15): hide / reorder each layout's cards,
    // saved on this device. Kicked by today-home.js at Home boot.
    cardprefs: [
      'css/card-prefs.css?v=1',
      'js/card-prefs.js?v=6'
    ],
    // Day and night layouts (2026-10-15): offers Field on a phone by day and
    // Mission Control on a computer at night (never switches by itself), plus
    // its Settings > Appearance panel. Kicked by today-home.js at Home boot.
    layoutoffer: [
      'css/layout-offer.css?v=2',
      'js/layout-offer.js?v=3'
    ],
    // Call back now + Needs you (2026-10-16): the speed-to-lead strip in Field
    // and Focus and the money-and-momentum chips in Field and Mission. Kicked by
    // today-home.js at Home boot. Reads what Home already holds.
    // Company documents (2026-10-18): the Settings -> Company Profile card and the
    // Home expiry warning (js/company-docs-ui.js). Kicked by today-home.js boot.
    companydocs: [
      'css/company-docs.css?v=1',
      'js/company-docs-logic.js?v=1',
      'js/company-docs-ui.js?v=1'
    ],
    // Messaging Control Center (2026-10-19): read-only owner/admin view, dark behind the messagingControlCenter flag.
    messaging: [
      'css/messaging-center.css?v=1',
      'js/messaging-center.js?v=2'
    ],
    homestrips: [
      'css/home-strips.css?v=1',
      'js/home-strips.js?v=3'
    ],
    // Storm strip (2026-10-16): Home (Classic, Bento, Island) and Field, only
    // when a warning or hail touches the territory or a customer. Kicked by
    // today-home.js at Home boot; it loads storm-mode.js like Mission Control.
    stormstrip: [
      'css/storm-strip.css?v=1',
      'js/storm-strip.js?v=2'
    ],
    // Layout usage (2026-10-16): an anonymous, company-scoped "this layout was
    // used today" count, one per device per day. Kicked by today-home.js.
    layoutusage: [
      'js/layout-usage.js?v=1'
    ]
  };

  // View → bundle mapping. Routes hit by goTo(name) trigger these.
  const VIEW_BUNDLES = {
    docs:        ['warranty', 'docgen'],
    documents:   ['warranty', 'docgen'],
    est:         ['estimates'],
    products:    ['estimates'],
    'job-templates': ['estimates'],
    photos:      ['photos'],
    d2d:         ['mapvendor', 'd2d'],
    academy:     ['academy'],
    training:    ['training'],
    storm:       ['mapvendor', 'storm'],
    closeboard:  ['closeboard'],
    expenses:    ['expenses'],
    money:       ['money'],
    signs:       ['mapvendor', 'signs'],
    winback:     ['winback'],
    careplan:    ['careplan'],
    weekreview:  ['weekreview'],
    catchup:     ['catchup'],
    repos:       ['repos'],
    'talk-tank': ['talktank'],
    calls:       ['callcenter'],
    messaging:   ['messaging'],
    aitree:      ['decision'],
    understand:  ['decision'],
    reports:     ['reports'],
    board:       ['analytics'],
    dash:        ['analytics'],
    map:         ['mapvendor'],
    draw:        ['mapvendor', 'drawtool'],
    settings:    ['theme', 'tenantsettings', 'companydocs']
  };

  // A bundle entry ending in .css is injected as a stylesheet instead of a
  // script. Same dedupe key, same sequential ordering inside loadBundle, so a
  // vendor's CSS can sit directly above the JS that needs it.
  function loadCss(href) {
    const key = cacheKey(href);
    if (loaded.has(key)) return Promise.resolve();
    if (pending.has(key)) return pending.get(key);
    try {
      const links = document.querySelectorAll('link[rel="stylesheet"][href]');
      for (let i = 0; i < links.length; i++) {
        if (cacheKey(links[i].getAttribute('href')) === key) {
          loaded.add(key);
          return Promise.resolve();
        }
      }
    } catch (e) {}
    const p = new Promise((resolve) => {
      const el = document.createElement('link');
      el.rel = 'stylesheet';
      el.href = href;
      const done = () => { loaded.add(key); pending.delete(key); resolve(); };
      el.onload = done;
      // Never reject — a missing stylesheet must not stall the JS behind it.
      el.onerror = () => { console.warn('[ScriptLoader] failed to load:', href); pending.delete(key); resolve(); };
      document.head.appendChild(el);
    });
    pending.set(key, p);
    return p;
  }

  function load(src) {
    if (/\.css(\?|#|$)/i.test(src)) return loadCss(src);
    const key = cacheKey(src);
    if (loaded.has(key)) return Promise.resolve();
    if (pending.has(key)) return pending.get(key);
    // A page may already ship this file as an eager <script> tag
    // (the legacy twin, retired 2026-09-02, kept Leaflet + the theme cluster eager) —
    // never double-inject. If the eager tag is still queued (defer), the
    // consumer's own guard/poll covers the gap, same as a slow fetch.
    //
    // Compare RESOLVED keys, not raw src strings. customer.html writes its
    // tags absolute (`/pro/js/supplement-ui.js?v=12`) while the bundles here
    // are page-relative (`js/supplement-ui.js?v=12`); a raw-string match sees
    // two different files and re-injects, leaving a second supplement-ui.js
    // tag in the DOM and re-parsing the file. (Corrected 2026-09-07: an
    // earlier version of this comment said that left TWO document.body
    // MutationObservers. It did not — supplement-ui.js:34 returns on its own
    // __NBD_LOADED sentinel before _bootstrap() registers one. The cost is the
    // duplicate tag and parse, which is what the e2e gate asserts.) Same trap
    // for a `?v=` bump.
    try {
      const tags = document.querySelectorAll('script[src]');
      for (let i = 0; i < tags.length; i++) {
        if (cacheKey(tags[i].getAttribute('src')) === key) {
          loaded.add(key);
          return Promise.resolve();
        }
      }
    } catch (e) {}

    const p = new Promise((resolve) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = false; // preserve execution order within a bundle
      el.onload = () => {
        loaded.add(key);
        pending.delete(key);
        resolve();
      };
      el.onerror = () => {
        // Never reject — a missing lazy module shouldn't break the app.
        // Individual views already tolerate missing modules (they log
        // and render an empty state).
        console.warn('[ScriptLoader] load failed:', src);
        pending.delete(key);
        // Drop the dead tag (2026-11-08): the tag scan above would find it on
        // the next ask and mark the key loaded, so a failed lazy fetch never
        // ran again before a reload. ?. : test doubles may lack remove().
        el.remove?.();
        resolve();
      };
      document.head.appendChild(el);
    });
    pending.set(key, p);
    return p;
  }

  // Start every file's DOWNLOAD at once with <link rel="preload"> (CRM speed-up plan Phase 1.1, 2026-11-04). The
  // chain in loadBundle still inserts and RUNS the files one by one in bundle order, exactly as before (a CSS entry
  // still finishes before the JS after it runs); it just finds each file already downloaded instead of waiting a
  // round trip per file. Measured at 150 ms RTT: expenses (35 files) 9.1 s, estimates (31) 15.0 s, one after another.
  // Skipped: anything loaded, pending, already warmed, or already on the page as a tag (load() dedupes those too).
  const warmed = new Set();
  function warm(src) {
    const isCss = /\.css(\?|#|$)/i.test(src);
    const key = cacheKey(src);
    if (loaded.has(key) || pending.has(key) || warmed.has(key)) return;
    try {
      const tags = document.querySelectorAll(isCss ? 'link[rel="stylesheet"][href]' : 'script[src]');
      for (let i = 0; i < tags.length; i++) {
        if (cacheKey(tags[i].getAttribute(isCss ? 'href' : 'src')) === key) return;
      }
      const l = document.createElement('link');
      l.rel = 'preload';
      l.as = isCss ? 'style' : 'script';
      l.href = src;
      document.head.appendChild(l);
      warmed.add(key);
    } catch (e) {}
  }

  // Deploy-time joined bundles (CRM speed-up Phase 2b; scripts/concat-shipped.js --bundles). When the deploy joined a
  // bundle, window.__NBD_JOINED_BUNDLES[name] = { steps: [...], parts: { joinedFile: [src, ...] } }: `steps` is the
  // bundle's own order with each run of joinable JS replaced by one joined file. A plan is used only when NONE of its
  // joined parts is already loaded, pending or on the page (otherwise a part would run twice); a part is marked loaded
  // once its joined file runs, so a later load(part) or isLoaded() sees it. No map (source tree, other pages) = the
  // per-file path below, unchanged.
  function joinedSteps(name) {
    const map = window.__NBD_JOINED_BUNDLES;
    const plan = map && map[name];
    if (!plan || !Array.isArray(plan.steps) || !plan.parts) return null;
    let tags = [];
    try { tags = Array.prototype.map.call(document.querySelectorAll('script[src]'), (t) => cacheKey(t.getAttribute('src'))); } catch (e) {}
    for (const file of Object.keys(plan.parts)) {
      for (const part of plan.parts[file]) {
        const k = cacheKey(part);
        if (loaded.has(k) || pending.has(k) || tags.indexOf(k) !== -1) return null;
      }
    }
    return plan;
  }

  function loadBundle(name) {
    const bundle = BUNDLES[name];
    if (!bundle) return Promise.resolve();
    const joined = joinedSteps(name);
    // Theme and order below are the same either way; only the steps and how one is run differ.
    const steps = joined ? joined.steps : bundle;
    steps.forEach(warm);
    let run = load;
    if (joined) {
      // While a joined file is on its way, its parts count as pending, so a direct load(part) waits for it instead of
      // injecting the part a second time.
      const gates = {};
      Object.keys(joined.parts).forEach((file) => {
        let open;
        const gate = new Promise((r) => { open = r; });
        gates[file] = open;
        joined.parts[file].forEach((s) => pending.set(cacheKey(s), gate));
      });
      run = (src) => {
        const parts = joined.parts[src];
        if (!parts) return load(src);
        return load(src).then(() => {
          parts.forEach((s) => pending.delete(cacheKey(s)));
          if (loaded.has(cacheKey(src))) {
            parts.forEach((s) => loaded.add(cacheKey(s)));
            gates[src]();
            return undefined;
          }
          // The joined file failed (load() never rejects): fall back to its parts, one by one, in order.
          return parts.reduce((prev, s) => prev.then(() => load(s)), Promise.resolve()).then(() => gates[src]());
        });
      };
    }
    // Sequential load to preserve dependency order (engine before UI).
    const p = steps.reduce((prev, src) => prev.then(() => run(src)), Promise.resolve());
    // Theme cluster needs a one-shot init after arrival, whichever path
    // loaded it (boot kick, Settings view, picker). dashboard-ui.js owns
    // the sequence and the hook is idempotent.
    if (name === 'theme') {
      return p.then(() => {
        try { if (window._nbdInitThemeStack) window._nbdInitThemeStack(); } catch (e) {}
      });
    }
    return p;
  }

  function preloadForView(name) {
    const bundleNames = VIEW_BUNDLES[name];
    if (!bundleNames || !bundleNames.length) return Promise.resolve();
    return Promise.all(bundleNames.map(loadBundle));
  }

  function isLoaded(name) {
    if (loaded.has(cacheKey(name))) return true; // a src
    const bundle = BUNDLES[name];
    if (!bundle) return false;
    return bundle.every(src => loaded.has(cacheKey(src)));
  }

  // markLoaded() was removed on 2026-09-06. It existed so a page could tell
  // the loader "this file is already in my <script defer> list, don't fetch
  // it again" — but nothing ever called it in the four months it shipped, and
  // the only reference was a smoke test asserting it was exported. The
  // cacheKey() scan of live <script src> tags in load() now does that job
  // automatically, for every page, with no hand-maintained list to drift.

  function debug() {
    console.group('[ScriptLoader]');
    console.log('loaded:', Array.from(loaded));
    console.log('pending:', Array.from(pending.keys()));
    console.log('bundles:', Object.keys(BUNDLES));
    console.log('views:', Object.keys(VIEW_BUNDLES));
    console.groupEnd();
  }

  window.ScriptLoader = {
    __sentinel: 'nbd-script-loader-v2',
    load,
    loadBundle,
    preloadForView,
    isLoaded,
    debug,
    bundles: BUNDLES,
    views: VIEW_BUNDLES
  };
})();
