# CRM master fix, group 7: document output and wording (CRM-048 to CRM-069)

Date: 2026-12-14. Branch `claude/project-thread-1f9ib8-g7`. Draft PR, not merged.

Customer-facing wording changed here: it needs Lincoln's (Quinn's) fact and
compliance check before Joe merges.

## Update 2026-12-14: Lincoln's second look (#3474, reviewed at 5ce1091)

Joe passed on five wording fixes (Lincoln's words, approved by Joe):

1. `email_system.js` estimate_sent_cash: the sentence with "up to 20 years"
   and the NBD Pledge is now "This includes all materials and labor. Written
   labor warranty by package, plus the shingle manufacturer's limited warranty
   for the package you choose. Terms are on your estimate. We offer Standard,
   Preferred, and Elite options to fit your budget." The `_NBD_ONLY` swap key
   carries the same sentence, so another company still gets "This includes
   all materials and labor. Your estimate lists the warranty and package
   options."
2. `company-profile.js` value prop: "Storm Damage Documentation" is now
   "Photo-Documented Roof Checks / We check your roof, photograph what we find
   and give you a detailed written repair estimate."
3. Storm Damage service: "Roof check, photo documentation and a detailed
   repair estimate".
4. Referral card: the "Get rewarded…" step and the default "Referral reward is
   paid…" line are gone; the card shows steps 1 and 2, and a rep's own terms
   still print.
5. Roofing service: "Full replacements and repairs" (no "storm damage
   restoration").

Zelle stays on jd@ (registered there). Tests: section 10 of
`tests/crm-g7-documents-wording-2026-12-14.test.js`;
`tests/email-tenant-2026-11-06.test.js` pins the new NBD sentence. The
clause-set contract/proposal/work-authorization hashes are unchanged.
`rendered/referral-card.after.html` re-rendered.

## Update 2026-12-14: Lincoln's (Quinn's) review (held then; cleared on his third look)

Lincoln held #3474 at head 1f9a123. Joe passed on 8 fixes and four extra
items. All are on this branch now, as a draft. The replacement texts are
Joe's words and are used verbatim.

1. Engine disclaimer (`inspection-report-engine.js`): "This roof condition
   report…", "…those of the preparer…".
2. Insurance report certification (`document-generator.js`): "I certify that I
   personally checked the roof and documented the conditions in this report,
   and that the measurements and repair estimates are accurate to the best of
   my knowledge and belief." Pending attorney review (wording supplied by Joe
   via Lincoln).
3. Certificate of completion: "I have walked through the finished project".
4. Company intro value prop "Warranty Protection": the NBD Pledge and "labor
   warranty up to 20 years" are replaced with "Written labor warranty by
   package, plus the shingle manufacturer's limited warranty for the package
   you choose. Terms are on your estimate." Changed in both the docgen
   fallback and the Company Profile defaults (`company-profile.js`), which is
   the copy NBD's intro actually prints.
5. Claim guide: "If you ask us to, we can be at the home to point out the
   damage we documented." replaces the meet/walk-the-adjuster lines (the
   "What to Expect" default and step 4); "assess the damage" is now "look at
   the damage". The pre-flight defaults in `doc-preflight.js` match.
6. "Earn rewards for every referral…" removed from the mailer and the
   referral card.
7. Classic estimate export badge (`estimates.js`): "Roofing & Exteriors" (written `&amp;` in the HTML).
8. Catalog GAF System Plus line (desc and reason): changed to "GAF-registered contractor", then put back to "GAF Certified contractor" on Dec 14 per Joe ("Keep GAF Certified") and spec v2 Rule 10, which protects the GAF Certified and TAMKO Pro Gold wording. This overrides Lincoln's fix 8.

Extras: the claim guide's insurer timelines (48-72 hours, 30-60 days, 1–2
weeks) now say "timelines vary by insurer". "5-Star Service" is removed from
both value-prop lists. The job-template rep notes (`scopeNotes`: "we are GAF
Certified", "We are TAMKO Team certified") are read only by the rep build
screen and the template editor in `job-templates-ui.js`. The customer preview
prints `description`, the Show homeowner page and `createEstimate` never read
them, and no other CRM, portal or server file does. Section 8 of
`tests/crm-g7-documents-wording-2026-12-14.test.js` pins all of this, and the
renders in `rendered/` are regenerated (a referral card render is added).

The earlier claim in this note and the PR body, that customer output no longer
says "inspection" or "Certified", was too broad. It is true of the 21
documents the G7 test renders. Still printing elsewhere: the "Warranty
Compliance Inspection" job template's name and description, the Company
Profile "Storm Damage" service ("Damage inspection…") and value prop "Storm
Damage Documentation" (adjuster wording on NBD's intro), the "annual courtesy
inspection" warranty text (NEEDS ATTORNEY), and the GAF Certified / TAMKO Pro
Gold credential badges (Joe's call). "Insurance Restoration" still heads the
insurance scope (`estimate-finalization.js`) and the supplement
(`estimate-supplement.js`).

Status file for the whole fix list:
[CRM-fix-status-2026-12-14](CRM-fix-status-2026-12-14.md).

## Update 2026-12-14: Joe's Dec 14 15:19 decisions

- Item 2: Lincoln's certification wording stays as written, marked "pending
  attorney review".
- Item 5: "If you ask us to, we can be at the home to point out the damage we
  documented." (already on the branch, checked against the text).
- Item 6: the referral line stays deleted. A $100 referral offer will be added
  later as its own change.
- Company intro tagline (`document-generator-templates.js`): "We handle the
  roofing work from the first roof check to the final nail — so you don't have
  to stress." It has no other copy in render-pdf, the `.hbs` templates,
  `document-generator.js` or the site partials. The `we_handle` pin in
  `outbound-template-banned-phrases` keeps its count (the new sentence still
  starts "We handle").
- info@nobigdealwithjoedeal.com is NBD's contact on customer paper. Changed
  (NBD branch only; other tenants keep their own email): the server PDF chrome
  (`functions/render-pdf.js` brandContact, footerContact, email), money paper
  `PREPARED_BY` (`functions/money-paper-logic.js`), the prepared-by and
  letterhead blocks in `document-generator.js`, `warranty-cert.js`,
  `photo-report.js`, `inspection-report-engine.js`, `estimate-v2-ui.js`, the
  CRM email templates' `{companyEmail}` (`email_system.js`), the branded email
  footer (`functions/email-functions.js`), and reply-to on customer and lead
  email (estimate, storm tips, lead follow-up, storm report, review ask,
  funnel recovery, guide copy). Storm report and guide copy print that
  reply-to in their footer too.
- Left on jd@ for Joe: Zelle payment addresses (the bank's Zelle registration
  must match), From: senders, internal alerts and rep digests, the sign-in
  owner lists, weather/NOAA User-Agents, the SMS HELP reply (matches the
  registered text campaign), NBD Pro platform support lines (register, Stripe
  success, billing tab, erasure billing, prospect reply-to), and the public
  site and NBD Pro marketing pages.
- Section 9 of `tests/crm-g7-documents-wording-2026-12-14.test.js` pins the
  tagline and info@; Zelle is not pinned either way. Renders regenerated (only
  `company-intro.after.html` changed).

## What changed

- **Photos (CRM-048, 049, 050, 052).** The supplement request, the before/after
  report, the docgen homeowner and insurance reports, the company intro and the
  certificate of completion print the photos the rep picked as numbered
  figures: "Photo N · Taken <date>" (or "Uploaded <date>" when only the upload
  time is known) and the rep's caption. AI captions are never printed. A
  section with no photos is left out; the "Click to add photo" boxes and the
  rep helper text ("Add captions describing…") are gone. Before/after numbers
  run on from the before photos to the after photos. The supplement request
  pre-flight gained an optional photo picker.
- **Page numbers (CRM-051, 053, 056, 058).** Docgen print CSS, the photo-report
  client fallback, the classic estimate export and the measurement report print
  "Page X of Y" through an `@page` margin box (Chrome 131 and later); the
  inspection engine stamps "Page n of N" on each page itself. The server PDFs
  already printed it. The templates file (`document-generator-templates.js`)
  cannot: its print CSS is pinned by `functions/attic-gate.js`.
- **Photo report fallback (CRM-053, 055).** Adjuster numbers run 1..N across
  sections, each tile prints its date, and the adjuster report ends with a
  Prepared by / Date line. A homeowner report on a lead with a claim number or
  carrier dates every photo unless the rep turned dates off.
- **Unit/Code/claim info (CRM-056, 059).** Engine scope table gains Unit and
  Code columns when the rows carry them, and says "Price" / "Estimated total
  price" (it is the sell price). Engine supplement gains Code and Unit columns
  and a unit input. The classic estimate export gains a Unit column, the linked
  lead's carrier / claim number / date of loss when set, two signature lines
  and page numbers.
- **Optional claim sections (CRM-057).** "Compatibility, Availability and
  Repairability" (was "Why Repair Is Not Enough"; spec v2: empty sections, no
  justification text, so the field placeholders are gone too), "Homeowner Statement" and
  "Policy Duties" on the supplement request and the insurance report. Empty and
  collapsed by default; each prints only what the rep typed. No policy text is
  written.
- **Measurement report (CRM-058).** Facet table (facet, pitch, base and pitched
  area) and page numbers. The diagram / aerial image is not embedded (see Left).
- **Legal name (CRM-060).** Invoices, receipts, supplement requests, lien
  waivers, the proposal footer, the insurance report footer, the estimate
  export footer and the server PDF footer of estimates, invoices and receipts
  print the tenant's `brand.entityName` when it is set, else the brand name as
  before. The letterhead and sign-off stay the brand.
- **Wording (CRM-062, 063, 065, 067).** Inspection / assessment wording becomes
  Roof Condition Report, Roof Damage Report, Storm Damage Report, Report Date,
  Prepared by, Checked by, roof check, adjuster's visit, available on request.
  Catalog reasons and job-template customer descriptions say compatible /
  closest available instead of matching (reason and description strings only;
  every price, cost and code is byte-identical). The made-up "Certified NBD
  Inspector" / "Certified NBD Damage Assessor" signer labels become
  "Authorized NBD Representative". Storm and claim wording is out of the
  company intro, door hanger and mailer (the storm checklist, storm history and
  claim guide are education content and keep it).

## Item status

| ID | Status | Notes |
|---|---|---|
| CRM-048 | Fixed | supplement request photos |
| CRM-049 | Fixed | before/after: no helper text, continuous numbers |
| CRM-050 | Fixed | docgen grid captioned, dated, numbered; hidden when empty |
| CRM-051 | Fixed (partly) | templates-file documents can't take page counters (attic gate) |
| CRM-052 | Fixed | "Uploaded" label |
| CRM-053 | Fixed | continuous numbers, dates, signature line, page footer |
| CRM-054 | Not changed | GPS: `tests/field-photos-client-2026-10-04.test.js` pins "coordinates are never printed" on purpose. Decision for Joe |
| CRM-055 | Fixed (partly) | claim-job dating; a pre-loss baseline section needs a baseline photo phase first |
| CRM-056 | Fixed | estimate export optional photo page not added |
| CRM-057 | Partially fixed / NEEDS ATTORNEY | empty optional sections only; content for counsel |
| CRM-058 | Fixed (partly) | facet table + page numbers; image not embedded |
| CRM-059 | Fixed | "Price" |
| CRM-060 | Fixed | brand.entityName |
| CRM-061 | Listed | NEEDS ATTORNEY |
| CRM-062 | Fixed | except attestation and disclaimer sentences (NEEDS ATTORNEY) and warranty text |
| CRM-063 | Fixed | custom line names are cost-book keys, left (see Decisions) |
| CRM-064 | Listed | warranty-year text |
| CRM-065 | Fixed | GAF Certified / TAMKO Pro Gold listed |
| CRM-066 | Verified | code already uses one label and one rounding and prints only when on |
| CRM-067 | Fixed | "insured" phrases listed |
| CRM-068 | Listed | NEEDS ATTORNEY |
| CRM-069 | Already fixed (#3393) | `tests/deal-room-no-monthly-payment-2026-12-02.test.js` |

## Decisions for Joe

1. **Entity name.** The legal name prints from Company Profile `brand.entityName`.
   For NBD the code default is already "No Big Deal Solutions LLC", so NBD's
   invoices, receipts, supplement requests, lien waivers and estimates will say
   that once this ships. The Company Profile screen has no input for it yet;
   "Legal / Company Name" there is the brand name and must stay "No Big Deal
   Home Solutions". Say if you want an "Entity name" field added (fill it with
   "No Big Deal Solutions LLC").
2. **GPS on photos (CRM-054).** Printing coordinates was turned off on purpose on
   2026-10-04. Turn it on for adjuster reports only?
3. **"GAF Certified" and "TAMKO Pro Gold" badges** are protected (spec v2 Rule 10): listed, not changed. The "We are TAMKO Team certified" line in the HailGuard job template's rep notes (`job-templates-data.js`) is rep-only and also left as is.
4. **Card fee (CRM-066).** The 3% Payment Methods note lives in your stored
   Company Profile text, not in code. The stored fee stays 0. Which is right?
   The payment agreement still says "A convenience fee may apply." whatever the
   setting (agreement text, so not changed).
5. **Custom line names** such as "Vinyl siding panels (D4, color-matched)" print
   on estimates but are cost-book keys; renaming needs a cost-book move.
6. **Estimate export badge** "Insurance Restoration" (`estimates.js`): the server
   PDF dropped "Insurance Restoration Specialists" on 2026-09-27 (KRS 367.628).
   Drop the badge too?

## NEEDS ATTORNEY (not changed)

- CRM-061: "No Big Deal Solutions LLC, a Kentucky limited liability company,
  doing business as No Big Deal Home Solutions" (`clause-set-text.js` line 21, docs/pro
  and functions copies); the `entity + ' d/b/a ' + dba` party line
  (`clause-set.js` line 250, both copies); `functions/tcpa-consent.js` consent boxes.
  Jo to confirm "a Kentucky limited liability company".
- CRM-068: right-to-cancel capture text in `company-profile.js` lines 96-101
  ("three (3) business days", KRS 367.390, "KY Residential Finance Law") and the
  non-NBD fallback at line 909-911.
- Insurance report attestation: "I certify that I have personally inspected the
  subject property…" and the release paragraph (`document-generator.js`).
- Certificate of completion acceptance: "…and I have inspected the finished
  project…" (`document-generator-templates.js`).
- Engine report disclaimer: "This inspection report is based on visual
  observation only…" and "Opinions expressed are those of the inspector…"
  (`inspection-report-engine.js`).
- Warranty text with "annual courtesy inspection": `document-generator-library.js`
  lines 412-413, `close-board.js` lines 96-97, `estimate-config.js` line 349,
  `warranty-cert.js` line 481, `document-generator-templates.js` line 719,
  `functions/print/templates/warranty.hbs` line 135.
- CRM-064 warranty-year text, listed only: `document-generator.js` lines 2981
  and 3030 ("N-Year Workmanship Warranty"), `document-generator-templates.js`
  lines 739 and 759, `estimate-v2-ui.js` line 4420 ("Labor warranty: …"),
  `estimate-config.js` warranty sentences, `document-generator-library.js`
  lines 412-413, `close-board.js` lines 96-97, `functions/print/templates/estimate.hbs`.
- "Insured" phrases (pending counsel, CRM-067): door hanger "Fully Insured",
  mailer "Fully Insured", storm checklist "a qualified, insured roofer".

## Existing tests changed, and why

- `tests/fixtures/card-fee-v1-golden.json` and `invoice-late-line-golden.json`:
  regenerated with `--print`. The only differences are the footer brand and
  "Check — payable to" now printing "No Big Deal Solutions LLC" (CRM-060).
- `pro-demo-wave2-2026-10-06`: `renderPhotoGrid` no longer draws empty "Photo"
  boxes; a record with no URL is skipped and no photos gives `''` (CRM-050).
- `outbound-template-banned-phrases-2026-10-19`: the "handle everything from the
  first inspection" pin is gone because the intro now says "first roof check";
  the same sentence ("We handle everything…") is still pinned as `we_handle` for Jo.
- `pro-claims-honesty-2026-09-13`: the /pro landing list (`docs/pro/index.html`)
  now names "Roof Condition Report (Detailed)", the renamed document type.
- `roof-report`, `report-claim-wording-2026-10-04`,
  `template-honesty-removals-2026-11-17`, `customer-claim-honesty-2026-10-13`:
  expectations moved to the new roof-check wording.

## Banned-word scan and rendered output

`tests/crm-g7-documents-wording-2026-12-14.test.js` renders 20 documents with
fake data and scans their visible text for inspection / assessment / matching /
Licensed / Certified / d/b/a / $X/mo, plus storm and claim wording in the
marketing templates. The allowlist names each exception above. It also scans
every catalog reason and job-template description, and the committed renders.

Before and after renders (fake data, no customer data):
`node scripts/render-crm-g7-docs.js` writes them to
[rendered/](rendered/supplement-request.after.html), one `.before.html`
(origin/main) and one `.after.html` per document.

## Left undone

- Page counters for the templates-file documents (would change the attic-pinned print CSS).
- Measurement report diagram / aerial image (Leaflet canvas capture client-side).
- Estimate export optional photo page.
- Pre-loss baseline section in the photo report.
- Before/after report default "Work Performed" text names GAF Timberline HDZ
  when the rep typed none (pre-existing, not in this group).
- Measurement report prints the typed address and line names unescaped (pre-existing).
