# J-041 job classification: Funding, Work Type, Trades, Loss Cause (2026-12-20)

Board job J-041. Jo locked the five decisions on 2026-12-20 (spec written by
Grok in Drive > AI > Handoffs, "NBD CRM Job Classification Restructure Spec").
This note records what the first PR builds, what it leaves for later, and how
the migration dry run is run. Nothing here writes customer records.

## What changed

- **One field became four.** `jobType` used to say both how a job is paid and
  what work is done. The job now carries `fundingType` (Insurance Claim,
  Retail, Financed, Insurance + Upgrade, Warranty / No-Charge), `workType`
  (Full Replacement, Partial Replacement, Repair, Maintenance, Emergency /
  Tarp, Roof Check, Warranty Callback, New Construction), `trades[]` and an
  optional `lossCause`, plus an optional `propertyClass` (default Residential)
  and `lenderKind` for finance jobs.
- **`jobType` stays, as the pipeline track.** It is derived from Funding +
  Work Type (`deriveTrack` in [job-classification.js](../../docs/pro/js/job-classification.js),
  copied as `trackFromClassification` in `crm-stages.js`, pinned equal by the
  test). Every stage gate, board, document and server reader of `jobType`
  keeps working. Both fields blank leaves `jobType` as it is.
- **Insurance + Upgrade is insurance** wherever that is decided: the derived
  track, `ky-insurance-law.js` `isInsurance` and `claimPanelMode` (both copies,
  still byte-identical) and the deposit rule's lead check.
- **"Cash" reads "Retail"** in the board tab, the job-type selects and the
  customer page. The stored value is still `cash`.
- **Trades:** the offered list is Roofing, Siding, Gutters, Fascia / Soffit,
  Windows / Doors, Fire & Water Restoration, Other. Old `roof`, `fascia` and
  `windows` read as the new values; `paint` and `skylights` stay readable and
  keep a chip on the job that has them, but are not offered on new jobs. The
  Trades chips now show before a job type is picked.
- **Required fields:** Funding before Contract Signed (Service Approved on the
  service track); Work Type and at least one Trade before an estimate stage
  (Estimate Submitted, Estimate Sent, Service Quoted). The stage-gate sheet
  offers them as picks; picking Funding / Work Type there sets the track too.
- **Warranty applies defaults** (`effectiveWarrantyApplies`): a replacement or
  new-construction Work Type counts as ticked until a person changes the box
  (that person's choice is then marked `warrantyAppliesManual`); repair-like
  work and no Work Type read the stored box exactly as #3562 did. A stored
  tick always counts, so nothing is looser than #3562. A warranty callback
  still never needs a new certificate.
- **Writers:** the lead modal (new Funding / Work Type / Loss Cause / Property
  selects, built by job-classification.js), the stage-gate sheet, door-knock
  leads (an insurance disposition sets Funding "Insurance Claim"; a "Storm
  Damage" cause stays blank) and the call brief (a job type heard on a call
  fills Funding when blank).
- **Exports:** the leads CSV adds Job Type, Funding, Work Type, Trades, Loss
  Cause, Property as labels; the full export adds the stored values plus
  Legacy Job Type. Job Type and Damage Type columns are kept.
- `jobs-store.js` / `functions/jobs-logic.js` JOB_FIELDS carry the new fields,
  so each job under a customer has its own.

## Migration (dry run only)

[scripts/job-classification-dry-run.js](../../scripts/job-classification-dry-run.js)
reads every lead and every job under it, and maps them with
[scripts/job-classification-map.js](../../scripts/job-classification-map.js)
(spec section 6). It has no write path at all: `--apply`, `--write` and
`--yes` are refused. The write step gets built only after Jo approves the
report. The map is additive: `jobType`, `subType` and `damageType` are never
proposed, the original `jobType` would be kept as `legacyJobType`, a field a
person already set is never proposed again (a disagreement is listed as a
conflict), trades are only added, and anything that can't be mapped with
confidence is left blank and listed for review.

**Update 2026-12-20 (after the live dry run):** the read-only run against
production found that most leads have no job type and no claim or loan
details. Jo chose to migrate those as Funding = Retail rather than leave them
blank for review, so the map now proposes `retail` when the old type is blank
and nothing on the record points to a claim or a loan. Work Type, storm-damage
Loss Cause and unknown damage types are still left blank and listed for review.
The private report (first name + last initial, never phone or email) stays
off the repo.

Run read-only against production (needs the admin credentials the other
scripts use; this sandbox has none):

    node scripts/job-classification-dry-run.js --out j041-dry-run.md
    node scripts/job-classification-dry-run.js --company <companyId> --names --out j041-private.md

The default report names records by id only, because this repo is public.
`--names` adds first name and last initial for a private copy. No phone or
email is ever printed. `--from-json export.json` runs it on an export file.

## Left for later (not in this PR)

- The other readers that only show the job type label (pipeline cards, list
  view, command palette, review deck, schedule planner, field layout) read the
  derived track, so they keep working; adding Funding / Work Type filters to
  the board is a later change.
- `sort-customers.js` still suggests an old job type; it should suggest
  Funding + Work Type instead.
- `data-import.js` does not read Funding / Work Type columns yet.
- The customer page's Edit Info modal and Add job sheet still pick the old
  Job Type; the lead modal on the dashboard is the editor for the new fields.
- `how-to.html` "Job Types & Stages" help text.
- Customer-facing labels that need Lincoln's wording check before merge:
  "Retail" (replaces "Cash" on the board and the customer page), the Funding,
  Work Type, Trades, Loss Cause and Property labels in the lead modal, and the
  CSV column labels.
