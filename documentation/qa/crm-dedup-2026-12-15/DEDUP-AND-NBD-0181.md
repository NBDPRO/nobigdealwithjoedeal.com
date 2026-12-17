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
| CSV import | `docs/pro/js/data-import.js` via `checkCustomerMatch` | checked 300 rows at a time, each slice just before it is saved; the server's answer decides (attach skipped, a strong match on two customers skipped, maybe imported flagged); the local check runs only for a slice the server could not answer (updated 2026-12-16; was: whole file checked once, and the local check overrode the server) |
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
