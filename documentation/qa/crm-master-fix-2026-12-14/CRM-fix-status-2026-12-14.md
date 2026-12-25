# CRM master fix list (CRM-001 to 069): status, Dec 14 2026

All work is in draft PRs on nbdpro/nobigdealwithjoedeal.com. Nothing is merged, deployed or applied to live data. Joe merges.

| Group | Draft PR | Items |
|---|---|---|
| 1 P0 data and money | #3473 | CRM-001 to 015 |
| 2 Cost exposure | #3468 | CRM-016 |
| 3 Reliability and navigation | #3470 | CRM-017 to 022 |
| 4 Workflow | #3471 | CRM-023 to 034 |
| 5 Connectors | merged #3460 (Dec 12) | CRM-035 |
| 6 UI | #3472 | CRM-036 to 047 |
| 7 Documents and wording | #3474 (cleared by Lincoln's third look Dec 14 at 40a709b2e; Joe merges it together with #3476. Later commits need his check: GAF Certified kept, claim-section labels) | CRM-048 to 069 |
| Section 4 data corrections | #3469 (dry run, not applied) | 22 records |

## Per item

| ID | Sev | Status | PR | Test added | Notes |
|---|---|---|---|---|---|
| CRM-001 | P0 | fixed | #3473 | yes | Not a write on view: board moves saved stage history without a time or user, so the timeline showed "System" at the viewing time. Moves now save both; timeline never invents a time. Read-only audit script lists old entries. |
| CRM-002 | P0 | fixed | #3473 | yes | $3,500 partial with $3,000 paid now shows $500 owed. |
| CRM-003 | P0 | already fixed (#3452), verified | #3473 | yes | Void and draft not owed; sent owed. |
| CRM-004 | P0 | fixed | #3473 | yes | Estimates section always shows; an outside or PDF estimate can be logged. Back-fill is in #3469. |
| CRM-005 | P0 | fixed | #3473 | yes | Outside invoices listed and counted; "Loading invoices" times out after 20 s with Try again. |
| CRM-006 | P0 | fixed | #3473 | yes | Paid in full asks to close, never closes by itself; closing asks about open reminders. |
| CRM-007 | P0 | fixed | #3473 | yes | One open copy per reminder. Still unguarded: ask-joe add_reminder, tasks.js, voicemail.js, tools.js. |
| CRM-008 | P0 | already fixed (#3462) | - | existing | |
| CRM-009 | P0 | fixed (finished #3462) | #3473 | yes | Add job sheet keeps the stage on a type change. |
| CRM-010 | P0 | already fixed (#3462) | - | existing | |
| CRM-011 | P0 | already fixed (#3462) | - | existing | |
| CRM-012 | P0 | fixed | #3473 | yes | Export has one row per pipeline card plus a Job column; read-only duplicate report script. |
| CRM-013 | P0 | already fixed (#3466) | - | existing | |
| CRM-014 | P0 | flagged for Joe | - | - | estimate-supplement.js 170, 234, 319-320, 336-346, 535, 824-829; supplement-ui.js 118, 296. |
| CRM-015 | P0 | fixed | #3473 | yes | AI fallback removed; nothing is labelled an auditor record unless it came from one. |
| CRM-016 | P0 | partially fixed | #3468 | yes | Real contractor cost ships in the deploy-time estimates bundle. CI now catches it and pins today's count. Stripping waits on NBD's cost book being filled (a prod import Joe runs), or prices go to $0. |
| CRM-017 | P1 | fixed | #3470 | yes | "Still loading…" with Retry; "Data not loaded" only on a real error. |
| CRM-018 | P1 | partially fixed | #3470 | yes | Login jump traced to per-tab sign-in (CRM-020). 400s and slow loads need a browser check. |
| CRM-019 | P1 | already fixed (#3452) | - | existing | |
| CRM-020 | P1 | fixed | #3470 | yes | "Remember me" ticked by default so tabs share the sign-in. |
| CRM-021 | P1 | not reproduced (Job Templates part fixed in #3466) | - | - | Needs a manual check near 800 px and on the phone. |
| CRM-022 | P1 | fixed | #3470 | yes | One count helper; All matches the header; snoozed shown as hidden. |
| CRM-023 | P1 | partially fixed (#3462) | - | existing | Stage badge opens Edit Info's stage; milestone strip read-only. |
| CRM-024 to 027 | P1 | already fixed (#3462) | - | existing | |
| CRM-028 | P1 | fixed | #3471 | yes | Portal-link text and email now show name, number or address and the message, and send only on OK. |
| CRM-029 | P1 | already fixed (#3462) | - | existing | |
| CRM-030 to 034 | P1 | already fixed (#3452) | - | existing, re-run | |
| CRM-035 | P1 | already fixed (#3460) | - | existing | Six connectors need new active keys from Joe (Board J-008). |
| CRM-036 | P2 | already fixed (#3462, #3466) | - | existing | |
| CRM-037 | P2 | fixed | #3472 | yes | Email compose, yard sign and document form modals close in one click. |
| CRM-038, 039 | P2 | already fixed (#3462) | - | existing | |
| CRM-040 | P2 | fixed | #3472 | yes | Adds one visible "Tools" label (and an accessible name) to the existing menu button. The menu itself is not renamed. |
| CRM-041 | P2 | partially fixed | #3472 | yes | 17 new columns; document counts not available without new reads. |
| CRM-042, 043 | P2 | already fixed (#3466) | - | existing | |
| CRM-044 | P2 | already fixed (#3452) | - | existing | |
| CRM-045 | P2 | fixed | #3472 | yes | Tour only for new accounts, flag per account. |
| CRM-046 | P2 | fixed (V2 builder) | #3472 | yes | One valid-through date feeds the record and the PDF. Other "valid for 30 days" spots listed for Joe. |
| CRM-047 | P2 | fixed | #3472 | yes | Placeholder address and estimate address mismatch flagged on the record. |
| CRM-048 to 050 | P3 | fixed | #3474 | yes | Only picked photos print, numbered with date and the rep's caption; no AI captions or helper text. |
| CRM-051 | P3 | partially fixed | #3474 | yes | Page X of Y on most print paths; templates-file documents pinned by attic-gate. |
| CRM-052, 053 | P3 | fixed | #3474 | yes | |
| CRM-054 | P3 | not changed, flagged for Joe | - | - | GPS printing was turned off on purpose earlier. |
| CRM-055 | P3 | partially fixed | #3474 | yes | Photos dated on claim leads; no baseline section. |
| CRM-056 | P3 | fixed | #3474 | yes | Unit and Code columns. |
| CRM-057 | P3 | partially fixed / NEEDS ATTORNEY | #3474 | yes | Empty optional claim sections only (spec v2): neutral labels, no placeholders, no policy, statement or justification text. What goes in them is for counsel. |
| CRM-058 | P3 | partially fixed | #3474 | yes | Facet and pitch table plus page numbers; image not embedded. |
| CRM-059 | P3 | fixed | #3474 | yes | |
| CRM-060 | P3 | fixed | #3474 | yes | Invoices, receipts, supplements, lien waivers and estimate footers print the tenant legal name, with brand fallback. |
| CRM-061 | P3 | NEEDS ATTORNEY | - | - | d/b/a and "a Kentucky limited liability company" party text. |
| CRM-062, 063 | P3 | fixed | #3474 | yes | No assessment or matching wording in the documents the G7 test renders; prices byte-identical. Dec 14 (Lincoln): engine disclaimer now "This roof condition report" / "those of the preparer"; certificate of completion "I have walked through the finished project". "Inspection" still prints in some places outside those documents (listed in #3474). |
| CRM-064 | P3 | NEEDS ATTORNEY / flagged for Joe | #3474 | yes | Every warranty-year location listed in #3474. Dec 14 (Lincoln): the company-intro value prop no longer says "NBD Pledge" or "up to 20 years"; it uses Joe's sentence. Second look: the cash-estimate email (estimate_sent_cash) uses the same sentence, no "up to 20 years" or NBD Pledge. |
| CRM-065 | P3 | fixed | #3474 | yes | "Certified NBD" signer labels now "Authorized NBD Representative"; GAF and TAMKO badges left for Joe. Dec 14 (Lincoln): catalog System Plus line changed to "GAF-registered contractor", then put back to "GAF Certified contractor" per Joe and spec v2 Rule 10 (protected badges); job-template rep notes ("GAF Certified", "TAMKO Team certified") confirmed rep-only, with a test. |
| CRM-066 | P3 | already correct | - | existing | Stored 3% note conflicts with stored fee 0: Joe picks. |
| CRM-067 | P3 | fixed | #3474 | yes | Storm and claim wording out of the intro fallback, door hanger and mailer. Dec 14 (Lincoln): claim guide says "If you ask us to, we can be at the home to point out the damage we documented." and "timelines vary by insurer"; "Earn rewards" lines and "5-Star Service" removed; estimate export badge "Roofing & Exteriors". Second look: Company Profile copy reworded (value prop "Photo-Documented Roof Checks"; Storm Damage service "Roof check, photo documentation and a detailed repair estimate"; Roofing service drops "storm damage restoration"); referral card drops "Get rewarded…" and "Referral reward is paid…". |
| CRM-068 | P3 | NEEDS ATTORNEY | - | - | Right-to-cancel capture text. |
| CRM-069 | P3 | already fixed (#3393) | - | existing | |

## Joe's Dec 14 15:19 decisions (#3474)
- Insurance report certification: Lincoln's wording as written, pending attorney review.
- Claim guide: "If you ask us to, we can be at the home to point out the damage we documented."
- Referral line deleted for now; a $100 referral offer comes later as its own change.

## Lincoln's second look, Dec 14 (#3474)
- Cash-estimate email: "This includes all materials and labor. Written labor warranty by package, plus the shingle manufacturer's limited warranty for the package you choose. Terms are on your estimate. We offer Standard, Preferred, and Elite options to fit your budget." Another company still gets its neutral sentence.
- Company Profile: Roofing "Full replacements and repairs"; Storm Damage "Roof check, photo documentation and a detailed repair estimate"; value prop "Photo-Documented Roof Checks / We check your roof, photograph what we find and give you a detailed written repair estimate."
- Referral card: "Get rewarded…" step and "Referral reward is paid…" line removed; a rep's own terms still print.
- Zelle stays on jd@ (registered there).
- Intro tagline: "We handle the roofing work from the first roof check to the final nail."
- info@ is NBD's contact on customer documents, server PDFs, CRM email templates and customer email footers, and the reply-to on customer and lead email. Left on jd@ for Joe: Zelle (must match the bank's Zelle registration), From: senders, internal alerts, the SMS HELP reply, NBD Pro platform support lines, and the public site and marketing pages.

## Decisions for Joe
1. Cost data (CRM-016): does the Dec 14 "never ship cost" rule replace the Aug 18 starter-baseline decision? Fill the rotation worksheets and run the cost import for NBD; then a strip PR.
2. Data corrections (#3469): read the dry run and list the row numbers you OK; run the script on your PC with ADC for live values.
3. Duplicates (M., B., T.J., T.W.): which record to keep, one by one.
4. Export shape: one row per job with a Job column, or one row per customer.
5. "Remember me" on by default: fine for your devices; untick on shared computers.
6. Legal name: NBD's default entity name already reads "No Big Deal Solutions LLC" and now prints on invoices and checks payable. Add a settings field for it?
7. CRM-014: should supplement lines and the letter show marked-up figures?
8. Valid-through default 30 days, "returning account" after 3 days, and blocking a reopened estimate with a passed date.
9. GPS on adjuster reports; GAF Certified and TAMKO Pro Gold badges; card fee 3% vs 0. (The estimate export badge now reads "Roofing & Exteriors", per Lincoln.)
10. Guard the remaining reminder creators; keep minting a customer ID on first open (the only write on load).
11. Six connector keys (J-008).

## NEEDS ATTORNEY (not changed)
- CRM-061 d/b/a and "a Kentucky limited liability company" party text.
- CRM-068 right-to-cancel capture text.
- CRM-057: questions for counsel (R.C. 3951.01(B), 3951.02): what a homeowner statement, a policy-duties section and a compatibility / availability / repairability note may say, and who may write them. The sections exist empty; no text is written.
- CRM-061 (spec v2): the d/b/a party line also prints outside the contract clause: the cancel-notice seller name, the signature caption and the Contractor line (document-generator.js, from clause-set.js line 250). Left as is because each sits on a contract or cancellation form; counsel to say whether the display may drop "d/b/a". Public site footers keep "No Big Deal Home Solutions is a d/b/a of No Big Deal Solutions LLC." on purpose: the text-message program pins it on every footer (tests/sms-program-page-2026-10-15.test.js W2, P4) so carriers can match the legal name. Removing it needs Joe and counsel to decide first.
- CRM-064 warranty-year text and the "annual courtesy inspection" warranty text.
- Insurance report certification: replaced Dec 14 with Joe's wording via Lincoln ("I certify that I personally checked the roof…"), pending attorney review. Still for counsel: the homeowner release paragraph, the certificate of completion sentence (now "walked through") and the report disclaimer (now "roof condition report" / "preparer").
- "Fully Insured" and "qualified, insured roofer"; "Insurance Restoration" on the insurance scope and supplement headers (KRS 367.628); "Dear Adjuster" supplement letter; "NBD Pledge" wording outside the value props.

## New findings (logged in documentation/qa/crm-master-fix-2026-12-14/)
- Claim status check uses "Filed" while the dropdown stores "Claim Filed" (crm-stages.js and its server mirror).
- sendStageNow delegate in nbd-comms.js is dead code.
- estimate-v2-ui.js hard-codes NBD's name, phone and email in the PDF "prepared by" block (multi-tenant rule).
- Before/after report default "Work Performed" names GAF Timberline HDZ when the rep typed nothing.
- Measurement report prints the typed address and line names unescaped.
- Customer page Firestore has no read timeout while the dashboard forces long polling.

## Merge notes
- All seven PRs add a line to documentation/INDEX.md and tests/ci-manifest.json; whichever merges second needs a small rebase.
- #3473 and #3472 both change the CSV export and customer-bootstrap.module.js; #3473 and #3470 both touch crm-pipeline.js. ?v= values were picked above each other so they don't collide.
- Customer-facing wording in #3472, #3473 and #3474 needs Lincoln's (Quinn's) check before Joe merges. Lincoln, Dec 14: #3472 CLEAR, #3473 CLEAR; third look: #3474 (40a709b2e) and #3476 (a839a9b0b) CLEAR, merge the two together (job-templates-ui.js L2559 is only fixed by #3476). Commits after those heads need another Lincoln check. #3473 has no deposit, AI prompt or photo report text. #3472 adds one "Tools" label rather than renaming the menu.
