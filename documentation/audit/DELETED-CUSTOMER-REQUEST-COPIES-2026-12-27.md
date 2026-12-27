# Deleting a customer left their original request behind (J-058, 2026-12-27)

## What was wrong

A website, Thumbtack or Yelp lead is stored twice: the request as it arrived, in a server-only
collection, and the CRM card made from it. Removing a customer for good from the Deleted bin
deleted the card and everything keyed to it (`onLeadDeleted`), but not the request. Name, phone,
email, address, message and, for Thumbtack, the whole payload stayed. The privacy page says we
delete or anonymize on request.

## Where the copies are

| Copy | How it is tied to the customer |
|---|---|
| The eight bridged request collections (`BRIDGE_KINDS` in `lead-bridge-logic.js`) | card id `<collection>__<requestId>`, or `attachedLeadId` on the request when it joined an existing customer |
| Requests of duplicates merged into the customer | `customer_merges`, once the duplicate itself is gone |
| `/estimate` follow-up events in `estimate_leads` (result, click, "email my estimate") | nothing but the same email or phone |
| `funnel_abandoned` (saved `/estimate` progress) | nothing but the same email or phone |

## The fix

`functions/lead-request-erase.js`, called by `onLeadDeleted`. The request is **erased, not
deleted**: a tombstone keeps the id, dates, source and campaign tags. A missing doc would let a
redelivered Thumbtack or Yelp lead rebuild the customer, and past monthly counts would drop.
What is kept is a fixed list, so a field added to a form later is erased by default.

- The visit docs in the last two rows go only when no other live request in the company has that
  email or phone.
- A storm signup made with the request stops (`active: false`), since its number is gone.
- Photo and answer links for the request are removed, so a late answer cannot write details back.
- The request stays when the card was merged into a customer who still exists, when it belongs to
  another customer or company, or when the card came back.
- The Deleted bin itself is unchanged: a card there is restorable and keeps its request.

## Open points

- **Texting consent.** The tick on the form is stored only on the request and the card, so
  erasing both also erases that proof. Decision for Joe, with Lincoln: accept, or keep a
  minimal consent record.
- **Not covered:** Thumbtack messages and reviews (stored with no link to a card), the audit log
  (short notes are kept in it as written), and copies outside NBD Pro such as Zapier's history.
- **Backlog.** The fix covers deletes from its deploy on. `scripts/audit-orphaned-lead-requests.js`
  counts what is already there (read only, prints counts only). Clearing it is a separate step
  and needs Joe's OK.
