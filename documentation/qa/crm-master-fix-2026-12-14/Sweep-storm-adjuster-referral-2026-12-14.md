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
- The $100 referral bonus still prints in the referral-code text message (review-engine.js line 482) and the warranty email (email_system.js lines 149 and 659). Joe to say whether those come out too until the $100 offer comes back as its own change.
- Open PR #3458 edits some of the same public lines.
