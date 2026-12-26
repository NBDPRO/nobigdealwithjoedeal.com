# Customer portal sweep, 2026-12-22 (J-057)

Joe's ask: sweep everything a customer can open from NBD Pro, "even more
extensively" than the template sweep of the same day. Read the code end to end,
then opened every page with made-up data at 320, 375, 412 and 1280 px.

## Result

No page or link shows one customer another customer's or company's data. Four
money and signing problems and about 45 smaller ones were found. PRs, in merge
order:

| PR | What it fixes | Merges after |
|---|---|---|
| #3622 | A pay link is switched off once its invoice no longer needs it; the owner hears about an overpayment | |
| #3623 | Quick Quote payment terms follow the price | #3622 |
| #3621 | A signing link fills only the customer's boxes; closed links say why | |
| #3624 | One live contract per estimate | #3621 |
| #3633 | The rep's phone buzzes when a customer acts | |
| #3634 | Portal: shared documents, every unpaid invoice, refunds, teammate photos, today's rep, Trash | |
| #3635 | Invoices: true labels and messages, numbers and PDFs again | #3622 |
| #3636 | Shared quote page: a requested date is a request, Accept is safe on a bad connection | #3623 |
| #3638 | Page polish: typed messages survive a refresh, readable notices, company colours | #3634, #3621 |
| #3646 | Upgrade: ask a question or request a change on a quote or estimate | #3636, #3633 |
| #3647 | Upgrade: what happens next after signing, and a signed-copy draft (switched off) | #3624, #3621 |
| #3648 | Upgrade: a pay link from the CRM on any unpaid invoice | #3635 |
| #3649 | Upgrade: Sign, Pay, Photos, Message bar on the project page | #3638 |
| #3625 | `scripts/audit-customer-page-bugs-2026-12-22.js`, read-only: did a real record meet the first four | |

Merged together locally, the first eight conflicted only in
`tests/ci-manifest.json`. Several bump the same `?v=` number (`portal.js`,
`script-loader.js`, `estimate-view.js`, `customer.html` and `dashboard.html`
tags): whoever lands second bumps again, or
`asset-version-consistency-2026-11-14.test.js` fails.

## Worth knowing next time

- `docs/pro/js/customer-documents.js` decides which rows get a Share button;
  `functions/portal-doc-policy.js` (#3634) is the authority for what may be
  shared. A new document type stays private until it is listed there.
- NBD invoices are billed by pay link since 2026-11-27, so anything hanging on
  a Stripe invoice (numbers, filed PDFs) silently stopped. #3635 moves those to
  the invoice trigger. Invoices sent in between have no number or PDF; a
  backfill needs its own approved script.
- The amount due now has one rule, `chargeDueNow` in the `deposit-rule.js`
  twins (#3635).
- A visual run needs no live site: serve `docs/`, answer every request from the
  real handlers on a fake database, apply the CSP from `firebase.json`.

## Open

- Needs Joe: may a customer get a lien waiver or an insurance damage report;
  typed signatures; what a lapsed estimate should say.
- Not built: a countersign step after a signing link, reissuing expired links,
  a signed-copy draft for in-person signings and quote-page acceptances.
  They are in Joe's upgrade plan.
- Still to do: access hardening items kept out of this public note, the
  report "Copy link" action, and stated expiry dates on report links.
- Not checked: real iPhone Safari, VoiceOver, live Stripe pages.

## Live records check (2026-12-25)

The read-only script from #3625 ran twice on NBD's live records (405 customers, 103 invoices, 10 e-sign
envelopes, 2 signing links, 8 estimates). Overpaid invoices 0, closed invoices with a pay link possibly
open 0, two contracts for one estimate 0, contractor box filled from the customer's link 0, Quick Quotes
with terms for another price 0. One signed document could not be read; the script now names such
documents, and a second run showed it is our own end-to-end test record. No real customer is affected.
