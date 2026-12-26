# Portal key-moment emails: how to turn them on

> **Update 2026-12-12 (Joe's CRM live test): these are drafts now, not sends.**
> Each moment puts one draft in the customer's "Docs to review" queue
> (`leads/{id}/doc_drafts/pmoment_*`, kinds `portal_booked`, `portal_build_day`,
> `portal_job_done`). Nothing goes to a homeowner until the rep presses Send.
> The send runs through the server's draft send (`functions/doc-draft-send.js`):
> the kill switch, do-not-contact, the unsubscribe register, the footer and the
> List-Unsubscribe headers all run there. The per-recipient cap and the canary
> below no longer apply at draft time; the claim doc now ends `drafted`, and the
> log line is `portal_moment_drafted`. The gates and steps below otherwise still
> decide whether a draft is made. See
> [the bug log](../qa/crm-live-test-2026-12-12/BUG-LOG.md).

2026-11-04. Customer portal plan, Phase 5 (`functions/portal-moments.js`).
**Shipped dark.** Nothing goes to a homeowner until Jo turns on all three switches below.

## What it sends

Each email sends once per job. The build-day email sends once per build date, so a moved date gets one more.
Every email carries the homeowner's project-page link.

| Moment | When | Subject |
|---|---|---|
| Booked | A Cal.com inspection booking lands (`appointments` create, `source: calcom`, `status: booked`, a lead attached, in the future) | Your inspection is booked: here is your project page |
| Build day set | A signed job gets a build date, or the date moves | Your build day: Tuesday, November 10 |
| Job done | The job reaches the final walkthrough step | The work at your home is done |

The wording lives in `MOMENT_COPY` in `functions/portal-moments.js`, the only place it is written. It has no claim, carrier or adjuster words and no "our team".

## The gates (every one fails closed)

1. **Env flag** `PORTAL_MOMENT_EMAILS_ENABLED=true` on the `portalMomentOnLead` and `portalMomentOnBooking` functions. It is checked before any read, so a dark trigger costs nothing.
2. **The automation switch.** `messaging_controls/automations.portalMomentEmail` must be `true`, along with the customer master switch and the email switch. All three are in the Messaging Center, on the row "Portal key-moment email".
3. **NBD jobs only.** The sender is Joe's own address. Tenants need their own sender before this can speak for them.
4. **Unsubscribe.** The address must not be on the suppression register, and NBD's postal address must be set. Every email gets List-Unsubscribe headers and the footer (`email-suppression.js gateCommercialEmail`).
5. **Per-recipient cap.** At most 3 a day.
6. **One-time claim.** `portal_moment_sends/{lead}_{moment}_{key}` is created *before* the send. A redelivered trigger or a second save can never send twice. A failed send stays `failed` for a person to look at; it is never retried into a duplicate.

## Turning it on

1. Set the env flag on the two functions. Claude cannot write production flags, so Jo does this step.
2. In the Messaging Center, turn on "Portal key-moment email". Leaving canary on sends the first ones to Jo instead of the homeowner.
3. Check one with the Cloud Logging query `jsonPayload.message="portal_moment_sent"`, or read `portal_moment_sends` for its `status`.

## The link

An existing live portal link with at least 7 days left is reused. Otherwise a fresh 30-day link is minted through `functions/portal-token-mint.js`, the same writer the CRM's portal button now uses.

## The signed copy draft (2026-12-22)

`functions/signed-copy-draft.js`. Same idea, its own switch: after a customer signs, their signed copy becomes one
**draft** in Docs to review (`leads/{id}/doc_drafts/signedcopy_*`, kind `signed_copy`). Nothing goes out until the rep
presses Send. **Off by default for every company**, and off means nothing is made.

- **On for NBD:** in Firestore, document `messaging_controls/automations`, field `signedCopyEmail` = `true` (boolean).
  The customer master switch and the email switch must be on too. There is no env flag. The Messaging Center shows the
  row "Signed copy email (draft only)" but, like its neighbors, has no on/off button for it.
- **On for another company:** the field above, plus `companyProfile/{companyId}` field `signedCopyDrafts` = `true`.
- **When:** a document signed through an emailed or handed-over signing link. An e-sign envelope already emails its
  signed PDF to each signer, so it makes a draft only for a signer whose PDF did not go out.
- **No draft:** no email for the signer on this customer (the "Document signed" bell says so), do not contact, archived,
  or a kind of paper the project page never shows (`functions/portal-doc-policy.js`).
- **At Send:** the draft send's checks run (kill switch, do not contact, the address is still on the customer). The
  email is transactional, like the e-sign copies, so the marketing unsubscribe list does not block it. Send then shares
  the document on the customer's project page, and the email links to that page.
