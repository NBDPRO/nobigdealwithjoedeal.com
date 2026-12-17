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
they were. The one extra gate a claimed owner passes first (`plainPath`) judges `..`
as a whole path segment, so a file called `Roof..v2.pdf` is a plain name after a
merge, while a `..` or `.` segment, an empty segment, a backslash, a NUL or a
percent-encoded dot, slash or backslash is refused (round 3b).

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

## Two reps of one company (review, 2026-12-17)

The path checks above are about the file. A Secure Document Link has a second
check, about the owner: the viewer page, its "opened" beacon and the 24-hour
reminder each ask that the lead's `userId` equals the token's `ownerUid`. The
merge leaves `ownerUid` alone on purpose (it is the uid segment of the token's
files), so when the duplicate belonged to rep B and the customer kept belongs to
the owner, the two disagreed: the homeowner got "This report is no longer
available" from the page while the PDF itself (`/file`) still streamed.

`path-owner.js` `tokenOwnerMatchesLead(tok, lead)` is the one test all three now
use. Same uid passes, as always. A token the merge moved (`mergedFromLeadId`, which
only the merge writes on `report_share_tokens`) also passes when the lead is in the
token's own company (`companyId`, compared to the lead's `companyId || userId`). An
unmoved token with another uid as owner, a moved token pointing at another company's
lead, and a moved token whose company is not the lead's are all still refused. The
beacon's "opened" alert goes to the kept customer's owner (it was always sent to the
lead's owner; the beacon now hands `recordEstimateView` that uid, so its own owner
check passes). The "viewing right now" bell still goes to the token's `ownerUid`, the rep
the link was made under.

## Cross-rep leftovers: three flows that still refuse (Joe's call)

When the duplicate belonged to rep B and the kept customer to the owner, the links and
documents work (the decision is met) but three flows still refuse or stay quiet. All three
fail closed; none is a dead link.

1. **Send for review on a PDF the other rep uploaded** (`classifyLeadPdfPath`,
   `docs/<repB>/<dup>_*.pdf`): "This file cannot be sent as a link" (`not_owner_prefix`).
   A generated `documents/` PDF is fine.
2. **Certifying a paper copy the other rep uploaded** (`paper-cert-logic.js`): the owner cannot,
   rep B can, or the copy can be uploaded again.
3. **"Viewed" alerts for review, signing and portal links** (`recordEstimateView`
   `owner_mismatch`): the stamp and alert are dropped when the link moved to a customer another
   rep owns. The Secure Document Link's own "opened" alert goes to the kept customer's owner, its
   "viewing right now" bell and 24-hour reminder go to the token's `ownerUid` (rep B).

Same-uid merges (one rep, or the owner merging their own customers) are unaffected. Widening
1 and 2 needs a tenant check on the folder's uid; 3 needs each caller to pass the token's
`mergedFromLeadId` and `companyId`. Not done.

## Checks left on purpose

- `createEsignEnvelope`: a fresh envelope for the lead it is created on.
- `handlers/photo.js` `signImageUrl`: checks the uid segment only, so the merge
  never broke it.
- `lead-artifact-paths` reaping, `member-storage-move`, `deal_rooms` and
  `pdf-renders/` paths: keyed by something other than the lead id, or a clean-up
  rule, not a readability check.
- `classifyLeadPdfPath` for `docs/<uid>/<lead>_…`: still requires the uid segment
  to equal the kept lead's `userId`, as before. Across two reps this means Send for
  review on a PDF the OTHER rep uploaded says "This file cannot be sent as a link"
  (a refusal, not a dead link: links already sent keep serving, and a generated
  `documents/` PDF is fine). The same uid rule is why the owner cannot certify a paper
  copy the other rep uploaded (`paper-cert-logic.js` accepts the lead's owner, its
  company id or the caller as the folder's uid); that rep can, or the copy can be
  uploaded again. Widening either needs a tenant check on the folder's uid (the way
  `signableHtmlPathOk` reads `users/<uid>.companyId`); not done here.
- `estimate-view-alert.js` `recordEstimateView`: its `owner_mismatch` still drops the
  "viewed" stamp and alert for the review link, signing link, portal and deal room
  when the link moved to a customer another rep owns (the link itself serves). It
  fails closed and Joe's decision is about the links working; only the secure link's
  own beacon was changed (above). If Joe wants those alerts too, each caller passes
  the token's `mergedFromLeadId` and `companyId` and the check uses
  `tokenOwnerMatchesLead`.
- The e-sign owner view (`Not your envelope`) still admits the envelope's sender or a
  company admin / manager of its company, as before: a merge that hands an envelope to
  a customer another rep owns does not change who may open it.

## Open for Joe

1. **Hard-deleting the trashed duplicate and the kept customer: both orders fixed (round 3b).**
   The merge only trashes the duplicate (`mergedInto`). Removing it from Trash fires
   `onLeadDeleted`, which reaps the lead-keyed folders (`documents/<uid>/<dup>/`,
   `docs/`, `audio/`, `photos/`, `portals/`, `galleries/`; it never touches `esign/`)
   and the Storage objects its subcollection rows name. After
   that the kept customer's merged documents, review and signing links and filed PDFs
   pointed at nothing (an e-sign envelope's source PDF under `esign/` survived, because
   no lead clean-up reaches `esign/`, but generated documents did not).
   The first fix kept every Storage object of a merged duplicate for good, which was wrong
   the other way: remove the kept customer, then the duplicate (or the duplicate, then the
   kept customer) and the duplicate's document, filed PDF and **call audio** stayed forever
   with no row pointing at them (erase-on-delete and the retention promise). Now:
   - **The duplicate is removed while a customer that holds its files still exists** (the
     customer it went into, or, if that one is gone, the one that one went into, up to 8
     hops; a customer in Trash counts, it is restorable): every Firestore row, token and
     subcollection is swept as ever and **no Storage object is touched**
     (`path-owner.js` `mergedAwayState`, trail-confirmed; a lead that only says `mergedInto`
     is reaped as before; a trail that cannot be read keeps the files).
   - **The duplicate is removed and nobody holds its files** (the kept customer was removed
     first, or the chain ended): it is reaped exactly like a plain delete.
   - **The kept customer is removed after its duplicates already were** (`onLeadDeleted`,
     `path-owner.js` `removedMergedDups`): it asks `customer_merges` for rows with
     `keepId ==` this lead (one single-field equality query per customer, no index, no
     composite query), keeps only rows of its own company (filtered in code), walks down
     through duplicates merged into those, and sweeps each already-removed duplicate's
     lead-keyed folders (the same six prefixes a plain delete reaps, flat legacy shapes
     included) under the same uids, the same newer-than-the-delete race rule and the same
     reserved-id guard. Nothing is reaped for a duplicate whose lead document still exists
     (Trash, live, or an id someone re-created, in any company: it reaps itself when it is
     removed), for a trail row of another company, for a folder under a uid outside the
     removed customer's company, or when this customer itself went into a customer that still
     exists (everything then waits for that one). A trail that cannot be read reaps nothing
     of the duplicates' (the kept customer's own folders still go).
   Left over, none done here:
   - **Call audio and the recordings retention cron.** The cron (`retentionAudioPathFor` in
     `functions/integrations/voice-intelligence.js`) deletes an audio object only when the
     audio's lead id equals the lead id of the recordings row. The kept customer's copy of a
     merged recording names `audio/<uid>/<dup>/...`, so for that row it returns null: the
     audio is kept and the row is deleted anyway. While the duplicate is still in Trash its own
     recordings row still expires the audio on schedule; once the duplicate is removed from
     Trash and the kept customer lives, that audio is no longer expired by retention. It is
     reaped when the kept customer is removed (above) or on account erasure. Main reaped it at
     the duplicate's removal, so retention for a merged-then-removed duplicate's calls is the
     one promise this decision still weakens. A fix teaches the cron to follow the merge trail
     (or stamps `pathLeadId` on copied recordings rows).
   - **A uid only the duplicate's own lead document named.** The kept customer's removal looks
     for a duplicate's folders under the uids its own data names (its owner, the uid segment of
     its documents rows' paths, the uids its subcollection rows' files name), each checked to be
     in its company. A rep's uid that only the removed duplicate's lead document knew, with no
     copied row naming it, is not found, and the sweep script lists those folders as merged away
     (below), never as orphans: a hand look.
   - **`scripts/sweep-orphan-lead-artifacts.js`** (admin, run by hand, dry run by default) now
     skips a lead id that appears as `dupId` in `customer_merges`: its folders print under
     MERGED AWAY and are never deleted by it. A trail it cannot read aborts the run (never read
     as "no trail"). Folders of a removed duplicate whose keeper is gone too are reaped by
     `onLeadDeleted` going forward, not by this script.
   - **`esign/` is never reaped by a lead delete** (before or after this change), so
     envelope PDFs of a deleted customer survive. Pre-existing; not touched.
   - **The chain walk stops at 8 hops** (`MAX_HOPS`, the same cap `mergedInto` has). A chain
     longer than that fails closed: a row's claim is not believed, and a removed duplicate whose
     8 nearest keepers are all gone keeps its files. More than 100 duplicates merged into one
     customer: the rest are kept (noted in the clean-up's log line).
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
an in-memory Firestore and Storage; no source-text assertions. Section 11 is the
two-reps case (the page, its beacon, the reminder, and the refusals that must stay);
section 12 runs the real `onLeadDeleted` for a removed merged duplicate and for the
leads it must still reap; section 13 is removing both ends of a merge in both orders
and through chains, with what must never be reaped (another company's trail row, a
customer that still exists, a reserved folder name, another company's uid, a re-created
id, an unreadable trail); section 14 a four-customer chain; section 15 the e-sign
signer completing a merged envelope and the homeowner submitting a merged signing
link; section 16 `..` inside a file name versus as a segment; section 17 the sweep
script's classifier on fakes.
