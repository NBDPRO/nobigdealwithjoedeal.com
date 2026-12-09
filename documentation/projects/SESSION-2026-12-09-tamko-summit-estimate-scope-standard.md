# Session 2026-12-09: TAMKO summit takeaways, estimate scope standard (slice 1)

Joe attended the TAMKO Stronger Roofer Summit (Phoenix, Dec 6-9). Two build briefs came out of it: the estimate template rebuild and the weekly dashboard. This note logs slice 1 of the first, and the recon that changes the plan for measurement reports.

## Decisions (Jo, 2026-12-09)

- The full itemized copy is generated for **every** estimate; the insurance additions print only on insurance jobs.
- Change-order rates (decking per sheet, extra layer per square, fascia per foot) are **tenant-editable and blank by default**, stored in cents. A blank rate is never invented: the clause then promises a written change order first.
- The weekly dashboard will be a **new module that reuses** the existing source helpers (`analytics-kpi.js`, `lead-source-fixer.js` stay untouched).
- Delivery: the estimate rebuild first as its own draft PR, then the branch is restarted from main for dashboard Phase 1.

## What shipped in slice 1

- `docs/pro/js/estimate-scope-standard.js` (new, pure, no DOM): the standard scope lines (preparation, tear-off, underlayment, flashings, nailing, magnetic sweeps with a stated number, ventilation, permit, cleanup, gutters, measured quantity), the not-included list, the change-order clause, the "subject to confirmation" box, and the insurance additions. Defaults are tenant-neutral. Squares come from `rawSqft / 100` (measured, not the waste-padded order quantity).
- `estimate-finalization.js`: the retail quote now opens with one line of scope and the Customer Total, then property, packages, scope, included / not included, photos, warranty, payment terms, change orders, and the signature. The itemized insurance scope gains a "Repair Estimate" block. `formatEstimatePair()` returns both copies from one estimate.
- `estimate-v2-ui.js` passes `state.measurements` through; `script-loader.js` loads the new file (asset versions bumped).
- `tests/estimate-scope-standard-2026-12-09.test.js` (43 checks), including that another tenant never inherits NBD's rates or wording.

## Not done yet (slice 2)

- **The server PDF.** The primary customer estimate PDF is `functions/print/templates/estimate.hbs`, fed by `_buildEstimatePayload` in `estimate-v2-ui.js` and rendered by `functions/render-pdf.js`. The client formatters above drive the preview and the fallback only, so the downloaded PDF does not yet show the new blocks. Do not call the rebuild shipped until the template matches.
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
