# Merging customers keeps documents, links and e-sign envelopes working (2026-12-17)

Sweep finding 13, decided by Joe on 2026-12-16: when two customers are merged,
the generated documents, outstanding review links, signing links and in-flight
e-sign envelopes of the duplicate must keep working on the kept customer. CRM
record ids only in this note: no names, phones, emails or addresses.

## What broke

A stored file's path embeds the lead id of the customer it was made for:
`documents/<uid>/<leadId>/…`, `esign/<uid>/<leadId>/<envelope>/source.pdf`,
`docs/<uid>/<leadId>_…`. Every reader checks that segment against the row's
**current** lead id, so a row cannot be aimed at another customer's folder.

The merge (`functions/customer-merge.js`) copies the duplicate's `documents`
rows onto the kept customer and re-points its `report_share_tokens`,
`doc_sign_tokens` and `esign_envelopes` rows. The files stay where they were,
under the duplicate's id. After the merge every check said "not this lead":
"Document path is not readable", a dead signing link, a 404 review link, an
e-sign page that could not load.

## The fix

`functions/path-owner.js` (pure, no requires). The merge stamps `pathLeadId`
(the lead whose folder holds the file) on each `documents` row it copies and
each token or envelope it re-points. An earlier stamp is never overwritten, so a
chain A, then B, then C still points at A. Each path check runs its own existing
test a second time with the stamped owner in place of the lead id, so the uid or
tenant segment, the `..` rejection and the folder-prefix rule are exactly what
they were.

| Row | Who can write it | What the readers believe |
| --- | --- | --- |
| `report_share_tokens`, `doc_sign_tokens`, `esign_envelopes` | nobody but the server (`allow write: if false`) | the stamp, or `mergedFromLeadId` from a merge made before the stamp existed |
| `leads/{id}/documents/*` | the lead's owner and company staff (any field) | a claim only; believed when `customer_merges` (written in the merge transaction, no client rule) shows that lead merged into this one in the same company, through up to 8 hops |

`mergedFromLeadId` on the three server-only collections is written only by
`customer-merge-logic.js` and `customer-merge.js` (grepped across `functions/`),
and the rules forbid every other writer, so the one-hop fallback rescues rows
merged since 2026-12-15 that have no stamp. On a `documents` row it is only a
claim, so it goes through the same trail check.

A same-tenant client could never aim a row at another lead's files before
(the segment had to equal the row's own lead id) and still cannot: a claim names
a lead that must have been merged into this one, and a forged claim about a
third lead or another company is ignored.

## Checks changed

`getDocumentHtml`, `getDocumentPdfUrl` (`document-view.js`); the e-sign owner
view, signer page and submit (`esign-envelope.js`, the signed copy is written
beside the source); the review-link and sign-link guards (`estimate-send-logic.js`
`isServableTokenPath`, used by `doc-link-serve.js` and `report-sharing.js`);
minting a review link (`estimate-send.js`) and a signing link, opening it and
submitting it (`remote-signing.js`); the portal document view (`portal.js`);
paper-copy certification (`paper-cert-logic.js`); in-person signing evidence
(`in-person-signing-logic.js`).

## Checks left on purpose

- `createEsignEnvelope`: a fresh envelope for the lead it is created on.
- `handlers/photo.js` `signImageUrl`: checks the uid segment only, so the merge
  never broke it.
- `lead-artifact-paths` reaping, `member-storage-move`, `deal_rooms` and
  `pdf-renders/` paths: keyed by something other than the lead id, or a clean-up
  rule, not a readability check.
- `classifyLeadPdfPath` for `docs/<uid>/<lead>_…`: still requires the uid segment
  to equal the kept lead's `userId`, as before.

## Open for Joe

1. **Hard-deleting the trashed duplicate reaps its folders.** The merge only
   trashes the duplicate (`mergedInto`). When it is hard-deleted, the lead-delete
   clean-up (`lead-artifact-cleanup`, `lead-subtree-sweep`) removes
   `documents/<uid>/<dup>/` and `esign/<uid>/<dup>/`, which would break the kept
   customer's merged documents, links and envelopes. A merged duplicate needs
   protection, or its files need moving, before anyone deletes it.
2. **Homeowner photos still degrade.** `photos` rows are re-pointed, but
   `homeowner-uploads/<uid>/<dup>/` stays compared with the kept id in the portal
   photo refresh and the review-ask photo pick: stale 7-day links are not
   refreshed and that photo is skipped. Not part of this decision.
3. **Chains merged before the stamp.** A row moved twice before 2026-12-17 had its
   `mergedFromLeadId` overwritten by the second merge, so only the last hop is
   known. A backfill from `customer_merges` could restore those; not run.
4. **Optional rules hardening.** `firestore.rules` could refuse a client write of
   `pathLeadId` / `mergedFromLeadId` on `documents` rows. Nothing depends on it:
   the server-side trail check holds with or without it.

Tests: `tests/customer-merge-keeps-paths-2026-12-17.test.js`, real handlers over
an in-memory Firestore and Storage; no source-text assertions.
