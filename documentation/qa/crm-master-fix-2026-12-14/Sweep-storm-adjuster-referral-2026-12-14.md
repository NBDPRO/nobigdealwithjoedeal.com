# Wording sweep: storm, adjuster, referral and "up to 20 years" (2026-12-14)

Follow-up to the CRM master fix list (see [CRM-fix-status-2026-12-14](CRM-fix-status-2026-12-14.md)).
Joe asked for it on 2026-12-14 after Lincoln's third look on #3474 and #3476.
One draft PR, stacked on the group 7 branch (`claude/project-thread-1f9ib8-g7`).

Customer-facing wording: needs Lincoln's (Quinn's) fact & compliance check before Joe merges.

## CRM

| Where | Before | After |
|---|---|---|
| company-profile.js, Windows & Doors | "Energy-efficient upgrades and storm damage replacement" | "Energy-efficient upgrades and replacements" |
| company-profile.js, service name | "Storm Damage" (⛈️) | "Roof Checks" (📸), same description |
| Referral card | "Referral Reward / Ask Us For Details!" box when no amount is set | no reward box; a rep-entered amount and code still print |
| Referral email (functions/email-functions.js) | "Your Referral Code — Earn $100!", "Refer & Earn", "Share No Big Deal & Get Rewarded", "$100 bonus" | "Know someone who needs a roofer?", "Refer a Neighbor", no reward lines; the code line stays |
| storm-integration.js flyer and post | "we can meet your adjuster after you file" | "If you ask us to, we can be at the home to point out the damage we documented." |
| storm-center.js talking point | "once you have filed we can meet your adjuster" | same approved sentence |
| document-generator-library.js | "meet your adjuster at your home after you have filed" | "If you ask us to, be at the home to point out the damage we documented." |
| email_system.js claim email | "I can meet with your adjuster" | "If you ask me to, I can be at the home to point out the damage I documented." |

## Public site

111 files: 39 generated town pages (from `scripts/build-town-pages.mjs`), the storm claim guide source, and 68 hand-written pages (about, index, services, blog, llms.txt, roof-check.js).

- "storm damage restoration" becomes "roofing, siding and gutter replacements and repairs".
- "meet(s) your/the adjuster" lines become Joe's approved sentence; headings become "I Can Point Out the Damage".
- "up to 20 years" becomes "by package" (about.html and the other spots).

GAF Certified, TAMKO Pro Gold and NBD Pledge wording is not changed (spec v2 Rule 10; the Pledge waits on the attorney).

## Left alone, for Joe or counsel

- Footer "No Big Deal Home Solutions is a d/b/a of No Big Deal Solutions LLC." stays: the text-message program pins it on every footer so carriers can match the legal name (tests/sms-program-page-2026-10-15.test.js W2, P4).
- NEEDS ATTORNEY: terms.html line 478, the-pledge/index.html line 625, the-nbd-guarantee/index.html lines 43, 546, 616 and 916, roof-warranty-explained.html line 751.
- Near-misses not changed: AI prompts in functions/public-funnel-ai-logic.js (lines 227, 229) and functions/agent-mcp-logic.js say_instead (lines 695, 1724) and messages (1386, 1387) still say "meet the adjuster"; booking-events.js blurb; sandbox-story.js; sales-training-engine.js rep scripts; about 96 "adjuster meeting" mentions in CRM labels; "free inspections" and "fully insured" in the storm flyer and post.
- ~~The $100 referral bonus still prints in the referral-code text message and the warranty email.~~ Removed in the Lincoln gate round below (Joe: "Drop the $100 referral everywhere and leave the reward blank for now").
- Open PR #3458 edits some of the same public lines.

## Lincoln gate fixes (2026-12-14, evening)

Joe's answers: he is GAF Certified, so "GAF Certified contractor" stays; drop the $100 referral everywhere and leave the reward blank for now.

- Referral: doc-preflight referral card bonus and terms start blank (`literal:`), bonus not required, so a blank card still passes preflight; the card prints no reward line. The $100 lines are gone from the referral-code text (review-engine.js), the closed-job and warranty emails (email_system.js), the Home Care and Warranty Card guide (source md, page, meta and llms.txt) and the sales coach's referral playbook line (decision-engine.js). The stored `REFERRAL_BONUS_USD` value in functions/referral-rewards.js is not changed. The Kentucky "$100 in value" law lines stay.
- document-generator-library.js: "If you ask us to, we can be at the home to point out the damage we documented."
- Grammar on the 13 public lines: where a sentence already had a verb, the line uses Joe's approved sentence on its own ("If you ask me to, I can be at the home to point out the damage I documented."); Lincoln's "and, if you ask me to, be at the home…" form is used where it reads as English (Florence, Maineville, the how-long blog post).
- Warranty years become "by package" on about, roof-replacement, hail-damage-insurance-claim, roof-warranty-explained and the four roof-replacement town pages. The Pledge and Guarantee pages keep "up to 20 years, by package" for the attorney (tests/homeowner-claims-honesty-2026-10-05.test.js pins that).
- docs/llms-full.txt regenerated from the pages (`node scripts/build-llms.mjs --write-full`); the committed copy was stale, so Lincoln's line numbers there no longer match.

Still open, for Joe:

- docs/guides/pdf/home-care-warranty-card.pdf still says "$100 referral credit"; it is built outside this repo (Docs Studio, Typst) and needs a rebuild from the updated guide source.
- ~~Warranty years still printed: the Home Care card's warranty table, the siding, gutter and Preferred-package lines that llms-full.txt copies from siding-replacement, gutter-replacement and roof-replacement, roof-price-factors, roof-warranty-explained's "5, 10 or 20" lines, the vinyl-vs-LP-SmartSide blog post, and the Pledge and Guarantee pages (attorney).~~ Swept 2026-12-14 evening, see below; only the Pledge and Guarantee pages (attorney) keep their years.
- hail-damage-insurance-claim.html "Joe attends your adjuster appointment" (Lincoln: next sweep).

## Warranty-years sweep (2026-12-14, evening, Joe: "Sweep warranty years")

NBD's own labor-warranty years are gone from the public site and the guide sources. Each page now says the warranty is written, by package or by job, and that the term is on the contract or invoice.

- Repairs, "1-year" dropped: roof-leak-repair (3), soffit-fascia-repair (3), roof-leaking-around-chimney, roof-repair, siding-repair, the shingle-vs-workmanship blog post.
- Roof packages: roof-price-factors ("depends on the tier"), roof-warranty-explained (both FAQ copies of "How long", the Pledge FAQ, the comparison table cell, the "Not a full roof?" note), the shingle-vs-workmanship blog list (now transfer terms only), llms.txt L61.
- Siding: siding-replacement (2 lines), the vinyl-vs-LP-SmartSide post.
- Gutters: gutter-replacement (2 lines), gutter-guards (schema, 2 FAQ copies, intro, the "2 Years" stat now "In Writing").
- Guides (Markdown, rebuilt): tier tables read Yes / Yes / Yes; job tables read "In writing, on your contract"; repairs "When it's written on your invoice"; the siding guide's "warranty years" heading, subtitle and blurbs now say "warranties" (also on siding-replacement, gutter-replacement, the free-guides post and llms.txt).
- Town pages clarksville, indian-hill, monroe, wilmington: "(30–50 yr warranty)" on shingles became "with the manufacturer's warranty".
- llms-full.txt regenerated.

Left alone on purpose:
- The Pledge and Guarantee pages and their llms-full copies (attorney).
- Manufacturer program terms: GAF WindProven 15 years, StainGuard algae years, GAF Pivot boot 50 years, TAMKO HailGuard 10 + 7 and ProShield 20 + 10, Polaris 50 years, the 3-tab "25-year" and OC "30-year / 20-year material coverage" lines in comparison posts.
- The Oaks Roofing site under docs/sites/oaks (another company's copy).
- CRM contracts, warranty certificates and estimates under docs/pro (legal text).

## J-019 final pass (2026-12-14, evening, Joe's list)

- Referral draft (`docs/pro/js/post-job-drafts-logic.js`, `?v=2` on customer.html) now ends at the customer's link; no reward, no amount. `REFERRAL_BONUS_USD` stays as the server-credit mirror. Tests in `tests/post-job-drafts-2026-10-23.test.js` flipped to "no dollar amount".
- `services/roof-warranty-explained.html`: the four "Written labor warranty" table cells read "Yes".
- `services/hail-damage-insurance-claim.html`: badge drops "plus the NBD Pledge"; Step 3 now reads "If you ask us to, we can be at the home to point out the damage we documented."
- "inspect" → "check" / "free Roof Check": how-much-does-roof-cost post, storm-damage-fort-mitchell-ky (schema + FAQ), roof-replacement-covington-ky, storm-damage.html hero.
- #3458 vs #3477 conflicts: #3458's wording kept at every spot (homepage hero line, storm FAQ and its JSON-LD, hail trust tile "Every Hit Documented"). Both branches now carry the same storm-damage.html h1 ("Storm Damage Repair. Free Roof Check. Straight answer."), so they merge in either order.
- Not done here: the two guide PDFs. They are built by Docs Studio (Typst) in another repo; Typst is not installed in this sandbox.
- Left for Joe/Lincoln: hail page "Adjuster meeting — Joe attends personally" (list item) and Step 4 "The NBD Pledge in writing" were not on the list.
