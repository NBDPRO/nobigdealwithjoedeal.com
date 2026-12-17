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

`functions/path-owner.js` (pure; its only require is `./lead-artifact-paths`, itself pure, so a test that stubs or allow-lists modules must keep that one loadable). The merge stamps `pathLeadId`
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

(Round 4 adds one gate to four of these, see "Whose files these are" below.)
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

## Review round 4 (2026-12-17): whose folder, call audio, the duplicate's rep

A fresh reviewer raised four minor findings against the round 3b head. All four are
server-side; no file under `docs/` changed (no cache bump), so the functions deploy
carries them and a deploy ahead of or behind hosting is harmless.

1. **Whose files these are.** The merge-kept path check compared only the lead id
   segment of `documents/<uid>/<lead>/...`. A removed duplicate's files linger while its
   keeper lives, so another company could re-create the freed lead id, plant a
   `documents` row naming it, and read the old files. `path-owner.js`
   `pathUidInTenant(db, uid, lead, callerUid)` now also asks that the uid segment belongs
   to the lead's company: the same rule as `uidInLeadTenant` (the lead's `userId`, its
   `companyId`, or a `users/<uid>` whose server-only `companyId` is the lead's), one
   `users/<uid>` read, and any read error refuses. The caller's own uid also passes (the
   folder was made by the person asking; `storage.rules` agrees). It guards the four
   readers that hand file bytes or a link to someone: `getDocumentHtml` and
   `getDocumentPdfUrl` (`document-view.js`), minting a review link for a filed
   `documents/` PDF (`estimate-send.js` `resolveReviewPdf`), and the portal document view
   (`portal.js`). `signableHtmlPathOk` (`remote-signing.js`) already did this for the
   signing link. The pure classifiers in `estimate-send-logic.js` are untouched: the check
   is at the one async place that mints. Known limit, the same one `signableHtmlPathOk`
   has: a lead with no `companyId` admits only its owner's uid (and the caller's own
   folder), not teammates. Not changed: the in-person signing evidence read
   (`in-person-signing-logic.js`) has the same shape but never returns the bytes to the
   caller (it computes the signed copy's SHA-256 and keeps the evidence on the lead), so
   it is left as it was.
2. **Call audio retention.** `retentionAudioPathFor` needs the audio's lead id to equal
   the recording row's lead id, so it refused the kept customer's copied recording row
   (the audio stays under the duplicate's id) and the audio outlived the retention
   promise. `recordings` joined `PATH_STAMPED_SUB` (the merge stamps `pathLeadId` on the
   copied row; `recordings` rows are `allow write: if false`, the stamp is the server's
   own word). The retention cron's hard-delete phase falls back to
   `voice-intelligence.js` `mergedRetentionAudioPathFor` only when the old test says no:
   the row sits at `leads/<kept>/recordings/<id>`, its id is the recording's id or the
   merge's copied id, its claim (`pathLeadId`, else `mergedFromLeadId`) names the audio's
   lead, `customer_merges` shows that lead merged into this one in the same company
   (`mergedInto`, up to 8 hops), and the uid segment is in the kept lead's company.
   Rows merged before this change carry only the one-hop `mergedFromLeadId`, so a chain
   merged earlier keeps the earlier customers' audio until the last customer is removed.
3. **A rep only the duplicate's lead document named.** When the kept customer is removed,
   `onLeadDeleted` reaps the removed duplicates' folders under every uid it can verify.
   It found uids from the keeper's own data, so a rep whose uid appeared only on the
   duplicate's lead document (a lead created by rep B, rep B's folders only) was missed.
   The merge's final transaction now writes the duplicate's `userId` to its trail row as
   `dupUserId` (nothing about `mergedInto` or `mergedLeadIds` changed: PR #3508 reads the
   back-link); `removedMergedDups` returns it with the ids, and the reap adds it to the
   duplicates' uids after the same company check every uid gets (users read cap, a
   reserved-name guard, a foreign or unknown uid is dropped). The kept customer's own
   folders still use only its own uids. A trail row written before this change has no
   `dupUserId` (a hand look: the sweep script lists those folders under MERGED AWAY).
4. **Accuracy.** (a) The sentence above about an unreadable trail now says what the code
   does: `removedMergedDups` hands back the ids it had already verified when a deeper
   hop fails, so a trail that fails part-way reaps only those; a test fails the trail read
   after the first hop of a three-customer chain to pin it (section 21). (b) The `/photos`
   step of `onLeadDeleted` is not held back by the merge guard, on purpose: see "Open for
   Joe", item 1.

## Review round 5 (2026-12-17): two pins, one report line, two stale sentences

A fresh reviewer found nothing wrong in the shipped behaviour and five minor items. No file
under `docs/` changed (no cache bump); the functions deploy carries it and a deploy ahead of or
behind hosting is harmless.

1. **Two behaviours with no test.** (a) `mergedAwayState` counts a keeper only when its lead
   document is in the trail row's own company, so another company that creates the kept
   customer's freed id again cannot pin the duplicate's files for as long as that customer lives
   (section 22). (b) A review or secure link the merge moved is judged on its path as well as its
   folder: an encoded dot or separator in the file name (`Roof%2e%2ev2.pdf`) passes the reader's
   own check, and `ownerForServerRow` refuses it for a stamped owner; a stamp that is not a lead
   id (an envelope stamped `dupL/sub` naming a nested folder) is refused too (section 23). Both
   were mutation-checked: dropping the tenant compare, the path gate or the lead-id filter now
   fails the suite. The one surviving mutant of the review (the `audio.leadId` guard in the
   retention fallback) is equivalent: `claimsOf` never lists a row's own lead id, so the claim
   check right after it refuses the same case.
2. **The sweep script lists what nothing holds any more.** A lead id that is a `dupId` in
   `customer_merges` is still never offered as an orphan and never deleted. But folders left from
   before `onLeadDeleted` reaped them (the kept customer was removed too, nothing was merged on
   from it) were never visible. `path-owner.js` `keeperHeldState` is the walk `mergedAwayState`
   ends in, now callable on its own (same 8-hop cap, same company rule, an unreadable lead or
   trail throws); the script runs it for each trail row of a removed duplicate and, only when
   **every** row says no customer of its company holds the files, adds the folder to a separate
   "no surviving keeper" list in the dry-run report and the summary (`keeper gone`). A row with no
   company, no usable keeper id, a chain past 8 hops, or a read that fails does not list it (a
   failed read aborts the run). Still a report: nothing here deletes (section 24, on fakes; the
   script was also run end to end on an in-memory Firestore and bucket to read the text, never
   against anything real).
3. **Two stale sentences** in this note and in `INDEX.md` (the "pure, no requires" claim above, and
   the INDEX line that still listed hard-deleting the trashed duplicate as open).
4. **Bisecting.** `e0af49e6075` (the retention-cron commit) fails the smoke C5 source pin on its
   own; `1e944ddf930`, the head before this round, fixes it and all suites passed there. Squash or
   merge-queue merges are unaffected; only a `git bisect` across that one commit would notice.

## Review round 6 (2026-12-17): one more fix, one pin, two honest sentences

The last review found no important defect, only these four. One is fixed, one is pinned, two
are written down here.

1. **A new contract link now retires a link another rep's duplicate left behind.**
   `remote-signing.js` `supersedeContractTokens` / `supersedeDocTokens` only retired pending
   links whose `ownerUid` was the lead owner's, so a signing link the merge moved over from
   rep B's duplicate (same customer, `ownerUid` still rep B) stayed live next to the new one.
   Both now go through `linkIsThisCustomers`: the owner's own link, or a link carrying
   `mergedFromLeadId`. `doc_sign_tokens` is admin-SDK-only in `firestore.rules`, so only the
   merge writes that stamp, after its own tenant check; a link of another rep that no merge
   moved is left alone, as before (section 25 pins both; dropping the stamp test makes it fail).
2. **The `nextKeeper` company filter is pinned** (section 25): a trail row of ANOTHER company
   that says the gone middle customer went into a live one does not carry the walk on; the
   same row in the duplicate's own company does. Dropping the company compare fails the suite.
3. **A residual, stated plainly:** a user of the same company can create `leads/<dupId>` again
   after the duplicate is removed and plant a `documents` row whose path names the duplicate's
   kept file, but only with the file's exact auto-id name, and the reader still needs the uid
   segment to be in that company. The merge trail, not the row, is what holds the files.
4. **A behaviour the review noticed, left as built:** `pathUidInTenant` also gates ordinary
   own-lead documents. A legacy lead with no `companyId` whose document was generated under a
   uid other than the lead's `userId` is refused where it used to open (a platform admin who
   opens such a document is affected too). It fails closed, none of the merged flows depend on
   it, and Joe's decision (keep documents, links and envelopes working) does not ask for it. It
   is named in the PR so Joe can say whether to restrict the check to stamped rows.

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
     exists (everything then waits for that one). A trail that cannot be read reaps only the
     duplicates it had already verified (a failure part-way down a chain keeps the ones behind
     it; the kept customer's own folders still go).
   Round 4 closed two of the leftovers this list used to carry (both below, "Review round 4"):
   the call audio and the recordings retention cron, and a rep's folders only the duplicate's own
   lead document named. What is still left:
   - **A trail row written before round 4** has no `dupUserId` (the duplicate's owner uid), so
     for a duplicate merged earlier a rep's folders only its own lead document named are still
     not found when the kept customer is removed. The sweep script lists those folders as merged
     away (below), never as orphans: a hand look. Likewise a chain merged before the stamp keeps
     the audio of its earlier customers until the last customer is removed (the retention cron
     can only follow one hop on a row with no `pathLeadId`).
   - **The `/photos` step of `onLeadDeleted` is not held back by the merge guard, on purpose.** It
     reaps the objects of `photos` documents still naming the removed duplicate. A merge
     re-points every `photos` document it reads (500 at most), and a re-pointed document is the
     kept customer's, so only a photo the merge did not re-point (a duplicate with more than 500
     photo documents) reaches that step, and nothing of the kept customer names those objects.
     Reaping them is right; holding them would only leave them behind.
   - **`scripts/sweep-orphan-lead-artifacts.js`** (admin, run by hand, dry run by default) now
     skips a lead id that appears as `dupId` in `customer_merges`: its folders print under
     MERGED AWAY and are never deleted by it. A trail it cannot read aborts the run (never read
     as "no trail"). Folders of a removed duplicate whose keeper is gone too are reaped by
     `onLeadDeleted` going forward, not by this script; the ones left from before are listed
     (round 5, below) under MERGED AWAY as having no surviving keeper, for a hand look.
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
script's classifier on fakes; section 18 a freed lead id re-created by another company
(the four readers refuse the old folder, the owner and a teammate still open it, a legacy
lead without `companyId`, a users read that fails closed); section 19 the retention cron
over merged recordings (one hop, a chain, a copy renamed by the merge, a row with no
stamp, a foreign uid); section 20 the duplicate's rep: `dupUserId` reaped, and five kinds
of forged value refused; section 21 a trail that fails part-way; section 22 the kept customer's id created again by another
company (and a trail that loops); section 23 a moved link's path judged as well as its folder (encoded
separators, a stamp that is not a lead id); section 24 the sweep script's "no surviving keeper" list.
