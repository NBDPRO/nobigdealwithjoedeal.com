# "Roof Check" in contracts, warranties and job stages (J-111, second part)

**Date:** 2026-12-29. Joe: "Draft it." Lincoln checks the wording; no merge is approved.

The free visit is a Free Roof Check on the site, in NBD Pro and in messages (first part, its own
draft). This part carries the name into the paperwork and the pipeline. Words only.

## Changed

| Where | Was | Now |
|---|---|---|
| Elite and Beyond roof packages: contract warranty sentence, estimates, deal page, tier cards, blank forms | annual courtesy inspection included | annual courtesy Roof Check included |
| Elite and Beyond warranty certificates, terms | Annual courtesy inspection included. | Annual courtesy Roof Check (a yearly inspection of the roof) included. |
| NBD's job stage | Inspected | Roof Check Done |
| NBD's next step on a new, contacted or qualified job | Schedule Inspection | Schedule Roof Check |
| First step on an NBD customer's page, and its button | Inspection / Pick your inspection time | Roof Check / Pick your Roof Check time |

The certificate says what a Roof Check is, so one made now for a roof signed with "annual courtesy
inspection" still names the visit the customer was promised.

## How it stays safe

- The stored stage is still `inspected`. Old jobs, reports and automatic steps read it as before, and
  the task ids did not change. `Inspected` and `Roof Check Done` both map to it on import.
- Signed contracts, sent signing links, shared deal pages and issued certificates are saved copies.
  None of them changes.
- Other companies keep "Inspected", "Schedule Inspection" and their own warranty words. A company's
  own label for the stage still wins, NBD's included.
- NBD's saved copy of the old warranty sentence still counts as "the built-in one" and follows it.

## Left alone, for Lincoln and Joe

- **Texting consent.** "about my inspection request" on the form, and the privacy, terms and text
  program pages. Three open drafts (#3822, #3827, #3829) already change those lines, and the text
  carrier's reviewer compares the box with the registered wording. A name change belongs in #3822, as
  a new consent version, or after the approval. Consents already given keep the words they were given with.
- **Attic acknowledgment:** "Not a mold, HVAC or home inspection." It says what the visit is not.
- **Elite siding:** "annual courtesy inspection". There is no roof in it.
- **Building department** inspections and fees, the crew's **final inspection** or walk-around, and
  "could not be seen at the first inspection" on supplements.
- **Paid work:** the Roof Care Plan's yearly inspection, the written inspection report and its date,
  the "Inspection Only" service job.
- **Call list buttons** only the office sees ("Schedule inspection"): five copies pinned to each other
  and to the server's list. Worth its own small change.

## Guard

`tests/roof-check-paperwork-2026-12-29.test.js`.
