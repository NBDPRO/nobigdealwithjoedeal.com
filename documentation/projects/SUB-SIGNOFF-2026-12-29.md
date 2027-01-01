# Job sheet link for a sub (flag `subSignoff`), 2026-12-29

ADD-07: a link the office hands to one sub, no login, to read one job's sheet and say they read it. Ships off.

| Piece | Where |
| --- | --- |
| Make, copy, turn off, see who confirmed | Customer page, under Production: `docs/pro/js/sub-signoff.js` |
| The page the sub opens | `/pro/job-sheet#<token>`: `docs/pro/job-sheet.html`, `js/pages/job-sheet.js`, `css/job-sheet.css` |
| Server | `functions/sub-signoff.js` (`subSignoffLink` callable, `subSignoffPage` via `/api/job-sheet`), rules in `sub-signoff-logic.js` |
| The link's record | `sub_signoff_links/{sha256 of the token}`, closed to every browser |
| Tests | `tests/sub-signoff-2026-12-29.test.js` |

- The sheet is the same text as "Send the job sheet" (`NBDProduction.jobSheetText`): saved prices stay out, but typed scope and
  access notes can hold anything. The server keeps it as it read when the link was made, and refuses one with money in any
  form, or the customer's own phone or email, in it. The panel shows the saved sheet above the button and warns when access
  notes are in it. Since 2027-01-01 it also refuses a gate, door, lockbox or alarm code of three digits or more, in English or
  Spanish. A code typed with no such word beside it, or in words, still gets through, so the sheet still has to be read.
- Only for the job on the customer's card, with that job's own sub, an address and a company name to show. A second job open on
  the page gets a message instead of a button, and a job id the server cannot read is refused.
- The status is asked for again whenever Production redraws. A sheet that cannot be compared says so.
- Confirming stores the typed name, the time and the SHA-256 of the sheet plus the line under it ("I read this job sheet.").
  The first name stands. Turning the link off keeps it. The panel says when today's sheet reads differently.
- Works for 1, 3, 7 (default) or 14 days. One link per sub per job: a new one turns the old one off. It also stops when the
  job closes, another sub is put on the customer or the customer is in the trash. Since 2027-01-01 that holds whichever job is
  on the card: a job's own record does not say who its sub is, so putting another sub on a second job also ends the first
  job's link. Open the first job with its sub and make a new one.
- Copy only. The app sends nothing. Missing sub paperwork is a warning in the panel. The warning says
  what is missing and to check with the insurance agent, never that the sub can be used (Lincoln, 2026-12-31).
- One paper does stop it: a liability or workers' comp certificate that has ended. No link is made and one already out stops
  working until a current certificate is on file (Joe's rule as Lincoln relayed it, 2026-12-31). A certificate that was never
  entered only warns. Picking that sub for a job and "Send the job sheet" from the phone stop too since #3971 (2026-12-31).
- Material orders that did not load: the panel says so and offers no link.

## The files half of ADD-07 was already built

The private gate for W-9s and certificates shipped with `SUB-PAPERWORK-2026-10-19.md`: `sub-papers/{companyId}/{subId}/` in
Storage, read by the owner and `company_admin` only, opened through the signed-in SDK into a `blob:` address. No server
link was added: a signed link works for anyone holding it until it runs out, and a `blob:` address works for nobody else.
One change here: the list no longer draws a thumbnail, because a W-9 photo shows a tax number. It opens on a tap.

## Not here

The company's own sub agreement. No text of one is saved in the CRM (`companyDocs` holds references to the company's own
papers; Template Builder stops contract pages), so the page shows the job sheet and the receipt line only.

## Turning it on

`subSignoff: true` on one login's `feature_flags/{uid}`. The missing-papers line also needs `subPaperwork`.
