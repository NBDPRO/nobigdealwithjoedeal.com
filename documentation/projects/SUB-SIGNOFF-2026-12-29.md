# Job sheet link for a sub (flag `subSignoff`), 2026-12-29

ADD-07: a link the office hands to one sub, no login, to read one job's sheet and say they read it. Ships off.

| Piece | Where |
| --- | --- |
| Make, copy, turn off, see who confirmed | Customer page, under Production: `docs/pro/js/sub-signoff.js` |
| The page the sub opens | `/pro/job-sheet#<token>`: `docs/pro/job-sheet.html`, `js/pages/job-sheet.js`, `css/job-sheet.css` |
| Server | `functions/sub-signoff.js` (`subSignoffLink` callable, `subSignoffPage` via `/api/job-sheet`), rules in `sub-signoff-logic.js` |
| The link's record | `sub_signoff_links/{sha256 of the token}`, closed to every browser |
| Tests | `tests/sub-signoff-2026-12-29.test.js` |

- The sheet is the same no-price text as "Send the job sheet" (`NBDProduction.jobSheetText`). The server keeps it as it read
  when the link was made, and refuses one with a dollar amount in it.
- Confirming stores the typed name, the time and the SHA-256 of the sheet plus the line under it ("I read this job sheet.").
  The first name stands. Turning the link off keeps it. The panel says when today's sheet reads differently.
- Works for 1, 3, 7 (default) or 14 days. One link per sub per job: a new one turns the old one off. It also stops when the
  job closes or the customer is in the trash.
- Copy only. The app sends nothing. Missing sub paperwork is a warning in the panel; nothing is blocked.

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
