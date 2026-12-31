# The free inspection is a "Free Roof Check" (J-111, 2026-12-29)

NBD's free first visit has one name, **Free Roof Check**, on the website, in NBD Pro and in email, text and PDF wording. Joe asked for one name and, on the Google titles, said "Leave titles for now".

## How to write it

- The visit, when it is free: "Free Roof Check". Where the text does not say free: "Roof Check".
- Siding and gutter visits: "Free Siding Check", "Free Gutter Check". Leaks: "Free Roof Check for leaks".
- "Inspect" as a verb and "inspector" are ordinary words and stay.
- Another company on NBD Pro keeps its own words. Shared templates pick by tenant (`_isNbdPlatformTenant()`, `isNbdDoc()`), and door-knock texts are swapped back for a tenant in `functions/sms-functions.js`.

## What stays "inspection", on purpose

- **Google titles** (`<title>`, `og:title`, `twitter:title`), the structured-data names that repeat them, and the main headline on the 15 roof inspection search pages. J-049 kept that headline too.
- **Addresses and codes**: page addresses, redirects, booking links, stored values, tag and stage keys.
- **Someone else's inspection**: adjuster, home, buyer, city, permit, lender, an independent contractor's.
- **A step of the work**: decking, flashing, fascia and final walk-around inspections.

## Held for a decision

- Paid yearly visits (Roof Care Plan, Elite and Beyond "annual courtesy inspection").
- The call list buttons in NBD Pro still say "Schedule inspection": five copies of that list are pinned by tests.
- Contracts, warranties, the attic acknowledgment, and PDF report names: draft #3862, held for the Ohio attorney.
- Privacy, terms, texting consent lines (J-097) and the Free Roof giveaway rules.
- Training lessons in NBD Pro.
- The storm lookup at `/roof-check` is also labelled "Roof Check" in about ten places, so one name covers two things.

## Already done elsewhere

The job stage name, "Roof Check Done", went in with #3855: [Roof Check stages](ROOF-CHECK-STAGES-2026-12-29.md).

## If the Cal.com event is renamed

`functions/portal-moments.js` reads the event title to tell a roof visit from a call. It now accepts "inspection" or "roof check".

Guard: `tests/free-roof-check-name-2026-12-29.test.js`.
