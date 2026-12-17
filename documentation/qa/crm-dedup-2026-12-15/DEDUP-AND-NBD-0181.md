# Duplicate customers and the NBD-0181 double payment (2026-12-15)

Joe's two CRM fixes, J-022 on the NBD Jobs & Tasks Board. CRM record IDs
only in this note: no names, phones, emails or addresses (the repo is public).

## 1. One duplicate-customer check

**Before.** Since Oct 3 the Thumbtack copy (lead-bridge) compared only the
10-digit phone, and many stored phones are Thumbtack's 669 relay numbers.
Payment backfill needed the same house number and the same first street word,
Thursday checked street plus name and ignored relay numbers, Add Lead checked
in the browser only and still offered "Create anyway", CSV import checked in
the browser only.

**After.** One rule, `functions/customer-match-logic.js`, used by every path:

| Path | Where | What happens |
| --- | --- | --- |
| Thumbtack and the website forms (every bridged collection) | `functions/lead-bridge.js` | attach / review flag / create, logged |
| Thursday calls | `functions/integrations/thursday.js` | attach (route action `attach`) / review flag / create |
| Cal.com bookings | `functions/integrations/calcom.js` | attach / review flag / create |
| Roof Care Plan sign-ups | `functions/care-plan.js` | after its own email / phone lookup |
| Add Lead | `docs/pro/js/lead-dedup.js` via `checkCustomerMatch` | a confident match hides "Create anyway" |
| CSV import | `docs/pro/js/data-import.js` via `checkCustomerMatch` | whole file checked once; matches skipped, maybes imported flagged |
| Payment backfill | `docs/pro/js/payment-backfill.js` via `checkCustomerMatch` | a customer the row match missed is added to the row's choices |

The upcoming Thumbtack backfill should call `findCustomerMatch` /
`attachToExisting` / `recordDecision` from `functions/customer-match.js`.

Matching: normalized street (house number + street name, St/Street, Ave/Avenue
and the other suffixes, punctuation, units and city dropped, one or two letters
of spelling allowed with the same number), phone including alternate numbers,
email (relay and placeholder mailboxes ignored), and full name + ZIP when either
record has no street. A Thumbtack relay number alone never attaches; with the
same first name it does. Two confident matches are held for review, never
guessed.

Decisions: **attach** (one confident match: the new request is noted on the
existing customer, blank contact fields filled, no second record), **review**
(the record is created with `dupReview.status = 'pending'` and shows in Find
duplicates as "Held for review when added"), **create**. Every decision is
written to `dedup_decisions` with IDs and reason codes only (admin SDK; the
rules' default deny keeps it server-only).

Reading of "hold it for review": created and flagged, not hidden. The other
reading (a queue off the board until someone approves it) would hide a real
new customer from the pipeline if nobody looks, so it was not chosen.

Not wired: the referral form (`functions/referrals.js`, where attaching would
change referral rewards) and the unknown-number text convert
(`handlers/inbound-sms-convert.js`, already phone-checked). Joe's call.

**Update 2026-12-17 (Joe's answers of 2026-12-16).**

- *Archived cards never match.* `profileOf` treats `archived === true` like a
  deleted or merged-away card, and `MATCH_FIELDS` selects `archived`, so the
  production query can see the flag. A returning customer whose only match is an
  archived card gets a fresh card (the archived one is left alone); when a live
  card and an archived card both match, the live card wins. The same holds for
  Add Lead (no "An existing customer" row for an archived customer), CSV import
  (a row that matches only an archived customer is imported as a new lead),
  Cal.com, Thursday's create path and Care Plan sign-ups, because they all call
  this one rule. Two lookups that run BEFORE the shared check skip an archived
  card as well: Cal.com's first lookup of the rep's leads by the attendee's email
  or phone (`matchExistingLead`, which skips a deleted card too) and Care
  Plan's own email / phone lookup (`liveFirst`). One exception keeps a money
  guard whole: an archived card that holds an active or past-due Care Plan
  membership is still handed back to the sign-up (`archivedMemberCard`), so
  `already_member` (409) fires and a customer whose card was archived cannot
  subscribe twice, whether or not a live card exists for them as well. Residual:
  the guard finds that card by the sign-up's email or phone; an archived member
  who signs up again with a different email AND phone (only the name and address
  match) gets a fresh card, because the shared check no longer sees archived
  cards. Not changed: Thursday's own
  first match (`thursday-logic.js` matchLeads) does not read `archived`, so a
  phone call from an archived customer can still attach to the archived card;
  calls are outside Joe's answer (a), which is about web requests, and were
  left alone on purpose. `scripts/dedup-report.js` no longer lists archived
  cards (it reads the same profile). The CSV importer also counts an archived card's Customer # as taken
  (`window._archivedLeads`), so the new lead imported for an archived customer
  gets a fresh number instead of sharing the archived card's (two cards with one
  number make that customer's referral link ambiguous).
- *A different street address is kept in the note.* A matched returning customer
  still attaches to their card, and when the request's street address is not the
  card's, the repeat-request block gets a `Property: <address>` line directly
  under its header. The comparison reads the street (house number and street
  name), the unit (`Apt 2`, `#2`, `Unit 2` are one) and the city wherever they
  sit in the text, with or without commas. Case, spacing, punctuation,
  Street/St, a missing city, state or ZIP, and a unit the request leaves off
  are not a difference; another house number, street, unit, city, ZIP or
  two-letter state (when both sides name one: Franklin, OH against Franklin, KY)
  is, and so is a unit the request names that the card does not have. Known
  limit: a town that is another town plus a leading word (West Chester /
  Chester) with no ZIP on either side reads as one property, the same looseness
  that lets Mt Healthy and Mount Healthy read as one; a ZIP on both sides still
  separates them. A card with no
  address is filled in instead (no Property line), and a request with only a ZIP
  or city (no street) adds nothing. Tests:
  `tests/customer-match-archived-property-2026-12-17.test.js`.

## 2. Job names on job cards

`docs/pro/js/crm-pipeline.js`: when a customer has more than one job, each
card shows its job name under the customer name (`.kc-job`), so one customer
with two jobs does not read as two customers.

## 3. Merge in Find duplicates

`mergeCustomers` (`functions/customer-merge.js`), owner only, dry run by
default. "Keep this one" on a record asks the server what would move, shows the
counts, and merges only after a yes. The other record's jobs become jobs of
their own on the kept record (`m_<otherId>_<jobId>`), its subcollection docs
are copied, its invoices, estimates, photos and other linked docs are
re-pointed (only this company's), blank contact fields are filled (a second
phone becomes altPhone), and it goes to Deleted leads with `mergedInto`.
Nothing is deleted. Each merge is logged to `customer_merges`.

## 4. CSV CRM ID

Already on main: the pipeline "Export CSV" has "Customer #" and "CRM ID"
columns since #3472 (`docs/pro/js/leads-csv-export.js`).

## 5. The 404

No code builds `/pro/dashboard/customer/<id>`; the customer page is
`/pro/customer?id=<id>`. `firebase.json` now 301-redirects
`/pro/dashboard/customer/:id` and `/pro/customer/:id` there.

## 6. NBD-0181

One payment intent was counted on two invoices. The Stripe ledger now checks
every live invoice of the company before booking a payment
(`stripe-ledger-logic.js findCreditedInvoice`), and the invoice webhook skips a
payment already on another invoice. `removeDuplicateStripeEntry` and the
owner-only "⧉ Remove duplicate" button take ONE duplicate CRM copy off without
calling Stripe (a negative entry marked `duplicateOf`, never a delete).

## Commands for Joe or JFK (prod credentials)

```bash
gcloud auth application-default login
# Duplicate report, read-only (never writes):
node scripts/dedup-report.js
node scripts/dedup-report.js --possible
# NBD-0181, dry run first; leaves the $450 check alone, never calls Stripe:
node scripts/fix-duplicate-stripe-entry-nbd-0181.js
# Only after Joe has seen the dry run and said yes:
node scripts/fix-duplicate-stripe-entry-nbd-0181.js --apply
```

Tests: `tests/customer-dedup-2026-12-15.test.js`,
`tests/stripe-duplicate-payment-2026-12-15.test.js`.
