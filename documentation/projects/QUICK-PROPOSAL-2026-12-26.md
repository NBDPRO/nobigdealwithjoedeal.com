# Quick Proposal (J-075), 2026-12-26

Status: live, **on for Joe's login only** since 2026-12-27 (`quickProposal` flag).

Joe wants to stand with a customer, say or tap what they need, turn the phone
around with a real proposal in 60 to 90 seconds, and have it in their email
right after. His direction: "just the filter system to pull up a template
instead of rebuilding how it shows everything visually."

## How it works

| Step | File | Owns |
|---|---|---|
| Find the jobs | `docs/pro/js/quick-proposal-logic.js` | plain-word matching, at most a few questions per job, sizes. No AI call |
| Screens | `docs/pro/js/quick-proposal.js`, `docs/pro/css/quick-proposal.css` | jobs, customer, proposal, sent |
| Prices | `JobTemplatesUI.quickPaper` in `job-templates-ui.js` | the same picks, prices and floor as the build screen; puts that screen's own job back after |
| Paper | `renderPaper` in `quick-quote-logic.js` (both copies) | the phone screen and the emailed PDF are this one page |
| Save, PDF, email | `estimates/{id}` type `quick_quote`, then `functions/quick-quote.js` | unchanged send rules: only to the address on the customer's record |

- **Jobs and one total** (Joe, 2026-12-26). One quote line per job, so the paper,
  the email and the customer's page agree. Jobs in one visit share its trip
  charge: `splitTotal` spreads the combined total by what each job costs alone
  and always adds up to the cent.
- **The company's own lines** are saved as `quickQuote.breakdown` and shown only in
  the picker ("Line prices, only you see these") and in the Quick Quote editor.
- **Edited later:** if the lines or the note change, `paperKey` no longer matches
  and the plain Quick Quote layout prints.
- **Duplicate customers** are asked about before the phone is turned around,
  because that box names other customers. `_saveLead` takes `dedupDone`.
- **Gutters** use the company's per-foot price from Settings when there is one;
  the other gutter lines then read Included.
- **Company floor:** a price under it shows one quiet line under the jobs, on Joe's side
  only (2026-12-27; it was a box to answer). It never reaches the proposal, the email or the
  saved quote, and someone who may not go under the floor is still refused.
- **Roof size:** a roof proposal says the size its price is based on, "about" when it was
  picked rather than typed (2026-12-27).

## Wording check (Lincoln, 2026-12-26)

His fixes are in: what happens to the price after measuring (Joe, 2026-12-26: it can
change, and the customer approves the new price in writing), the final-contract
sentence under the acceptance box, "when the job meets GAF's requirements" on the
System Plus line, and no payment link on a Kentucky insurance job. The second and
fourth also cover the plain Quick Quote, in their own PR.

2026-12-27, with him again: the roof size line, and "annual courtesy Roof Check" in place of
"annual courtesy inspection" in the Elite and Beyond warranty line. That word is on the
customer-paper stop list, so until then neither package could be shown at all.

## Measured on a test copy

Phone size, made-up customers, email sent to a stand-in mailer:

| Job | Taps besides typing | Proposal up after the last tap | Email handed off |
|---|---|---|---|
| Pipe boot | 4 | 0.1 s | 1.4 s |
| Two repairs | 4 | 0.1 s | 1.4 s |
| Full roof | 5 | 0.1 s | 1.4 s |
| Siding | 5 | 0.1 s | 1.4 s |
| Gutters | 5 | 0.1 s | 1.3 s |

Today's path for one job and an existing customer: 7 taps after the template
list is open, 3.3 s of waiting. A new customer has to be added first.

Not measured: typing on a real phone, a real inbox, and the live server's first
PDF after a quiet spell, which can take 10 to 20 seconds to start (`render-pdf.js`).

## Guard

`tests/quick-proposal-2026-12-26.test.js`
