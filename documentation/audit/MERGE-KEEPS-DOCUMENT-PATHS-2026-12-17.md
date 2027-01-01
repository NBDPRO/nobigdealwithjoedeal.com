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

## Cross-rep leftovers: three flows that refused (Resolved 2026-12-20, Joe: "Fix all three")

When the duplicate belonged to rep B and the kept customer to the owner, the links and
documents worked (Joe's 2026-12-16 decision was met) but three flows failed closed: none was a
dead link. On 2026-12-20 Joe answered open question 1 of the PR with "Fix all three". What each
fix does, and what it still refuses (all pinned in section 26 of the test file, every pin
mutation-checked):

1. **Send for review on a PDF the other rep uploaded** (`docs/<repB>/<dup>_*.pdf`, was
   `not_owner_prefix`: "This file cannot be sent as a link"). `estimate-send.js`
   `resolveReviewPdf` now tries the merged-in owner when the first check says `not_owner_prefix`
   as well as `not_this_lead`. For a **claimed owner only**, `classifyLeadPdfPath(..., {
   claimedFolder: true })` stops comparing the folder's uid with the kept customer's `userId`
   (everything else is still judged: `docs/<uid>/<owner>_<name>.pdf`, three segments, no `..`, a
   `.pdf`, a plain id as the uid) and hands back `folderUid`; the caller then requires
   `pathUidInTenant(db, folderUid, lead, null)`: the kept customer's own owner, its company id, or
   a `users/<uid>` whose server-only `companyId` is the customer's. **No caller exemption** (a
   platform admin's own folder is not "in the company"), and a `users` read that fails refuses.
   The claim itself still has to be one `ownerForClientRow` believes (`customer_merges`, same
   company, up to 8 hops, the row's own `pathLeadId` / `mergedFromLeadId`). The kept customer's
   own id keeps the strict compare, so another rep's folder under the customer's own id (no merge
   behind it) is refused as before. Who may send is unchanged (`canShareLeadDoc`: the owner, a
   manager or company admin of the company, a platform admin). The minted link records
   `pathLeadId`, so the homeowner's link serves the file as every moved link does. A kept
   customer with **no `companyId`** admits only its own owner's folder, so rep B's upload stays
   refused there (fails closed; this is the same limit as open question 2, not a new one).
2. **Certifying a paper copy the other rep uploaded** (`docs/<repB>/<dup>/<file>`,
   `paper-cert-logic.js`). The old check runs first and is untouched (folder uid = the lead's
   owner, its company id or the caller). Only when it refuses is there a second pass: a claimed
   owner (never the customer's own id) with ANY uid in the folder slot, then
   `pathUidInTenant(folder uid, lead, null)`. `canCertify` is unchanged (the owner, a manager or
   company admin of the company): a sales rep on a teammate's customer and a manager of another
   company are still refused. Same limit for a kept customer with no `companyId`.
3. **"Viewed" alerts for a review, signing or portal link** (`recordEstimateView`
   `owner_mismatch`). The three callers (`report-sharing.js` `getSharedReport`, `remote-signing.js`
   `getSignDocument`, `portal.js` `getHomeownerPortalView`) now pass the token's own
   `mergedFromLeadId` and `companyId`, and `estimate-view-alert.js` `ownerAgrees` accepts the
   link when: the uid is the lead's owner (as before); or `tokenOwnerMatchesLead` (a merge stamp
   and the token's company is the lead's company); or, for a token with a stamp and **no company**,
   `customer_merges` says that customer was merged into this one in this lead's own company
   (`mergedInto`, 8 hops, an unreadable trail is a no). A token that names a company which is not
   the lead's is not rescued by the trail, an unmoved link of another rep stays dropped, and a
   link of one company that points at another company's customer never alerts anyone there. The
   alert is still delivered to the kept customer's owner, never to the old rep. Not changed: the
   Secure Document Link's "viewing right now" bell and 24-hour reminder still go to the token's
   `ownerUid` (rep B); the deal room's view alert (its `deal_accept_tokens` row is not re-pointed
   by the merge at all). *Update 2026-12-25: both changed (rounds 7c and 7d); the merge now moves that row.*

**Review of the fix (2026-12-20): one unpinned guard, one more pin, no code change.** A reviewer
found that the path-shape guard of the certify second pass (`id !== leadId && uploadPathOk(path,
id, null)` in `paper-cert-logic.js`) was not covered: replacing `uploadPathOk` there with `true`
left the suite green, so a valid claim (`pathLeadId` = the merged duplicate, rep B in the company)
would have certified any plain file under rep B's folder as this customer's paper copy. The
shipped code is correct, so the fix is tests only (section 26b of the test file): the same claim
on a file under **another customer's** folder of that rep (`docs/<repB>/<other>/<file>`), on a
`documents/` path, and on a path one folder deeper are each refused (`failed-precondition`), next
to a control (a second file in the duplicate's own folder certifies, so the refusals are the path
check and not the fixture). Each file has a real object behind it. Mutation-checked: replacing the
guard with `true` turns all three red; removing each condition of `uploadPathOk` on its own
(the lead segment, the `docs/` prefix, the exact four segments) turns its own pin red; dropping
the `id !== leadId` clause turns the customer's-own-id pin red. A sweep of the Send for review
side found one more guard with no pin, the "a plain id as the uid" check that
`classifyLeadPdfPath(..., { claimedFolder: true })` applies to the folder (a user of the company
whose uid is `rep.dotted` was admitted when it was removed): now pinned in section 26a. One
mutant is equivalent and left alone: passing the caller's uid to `pathUidInTenant` in the certify
second pass changes nothing, because the first pass already admits the caller's own folder (the
caller is in `uploadOwners`). Nothing else in this section changed.

**Found while resolving this: the real signing link was never moved. Resolved 2026-12-20 in the next section.**
It was written down here first as "not part of Joe's decision, left for Joe"; Joe's answer on 2026-12-20 was that it is
this PR's own bug (it is the thing the PR exists to prevent), so it was fixed in the same PR.

## Real signing links, and every row that carries only an owner (Resolved 2026-12-20, Joe)

The gap above, in full: a signing link as `createSignRequest` really mints it carries neither `companyId` nor `userId`, so
the merge's `docInTenant` filter did not re-point it. It stayed on the trashed duplicate, kept serving while the duplicate
sat in Trash, and was swept with the duplicate when it was removed (the homeowner got "Invalid link"). The suite's
`seedLead` fixture wrote a `companyId` on every signing link, which is why none of the earlier rounds saw it. Open
questions 2 and 3 of the PR are unchanged by this.

**What the real mint code writes** (read from the writers, not from the test fixture):

| Collection | Real writer | Tenant fields on a fresh row | Moved before? |
| --- | --- | --- | --- |
| `doc_sign_tokens` | `remote-signing.js` `createSignRequest` | `ownerUid` (the lead's `userId`) and `mintedBy`; **no `companyId`, no `userId`** | never |
| `report_share_tokens` | `estimate-send.js` `mintReviewToken`, `report-sharing.js` | `companyId` (`lead.companyId \|\| lead.userId \|\| uid`), `ownerUid` | yes |
| `portal_tokens` | `portal-token-mint.js` `writePortalToken` | `ownerUid`, `companyId` = `lead.companyId \|\| null` | only for a customer that has a `companyId` |
| `esign_envelopes` | `esign-envelope.js` `createEsignEnvelope`, `sendEstimateEnvelope` | `ownerUid` (the sender), `companyId` = `lead.companyId \|\| null` | only for a customer that has a `companyId` |
| `customerAuditEvents` (the homeowner's portal visits) | `customer-audit.js` | `ownerUid`; no company | never |

**What was built.** `customer-merge-logic.js` `ownerOnlyUid(row)` names the rows `docInTenant` cannot decide: no company
stamp, no `userId`, only an `ownerUid`. `customer-merge.js` `loadPlan` moves such a row when its `leadId` is the duplicate
(the query) AND its `ownerUid` is somebody in the duplicate's company by `path-owner.js` `uidProvenInTenant`: the same test
`pathUidInTenant` runs on the uid segment of a stored path (the lead's own `userId`, the company id, or a `users/<uid>`
whose server-only `companyId` is the lead's). `pathUidInTenant` now calls it, so there is one definition (same answers; it
keeps its caller exemption and its fail-closed read). The moved row gets the patch every re-pointed row gets, nothing more:
**no `companyId` is written onto a row that had none** (a portal link's tenant is read from its lead, and giving a legacy
customer's token a company would change what its portal shows). The proof is made once per uid per merge, and again at
each hop of a chain.

**What it still refuses** (all pinned in section 27, each pin mutation-checked):
- a row that names a company or a user other than this company's: the stamp decides, whoever the owner is;
- a row whose owner is another company's uid, a uid no `users` record vouches for, or a user with no company;
- a stamp written in the row (`mergedFromLeadId` / `pathLeadId`) offered as the proof;
- a lead id another company used before and this company created again: its envelope (an envelope outlives its lead) and any
  link a clean-up missed still name the id, and a bare `leadId` match would have moved them. They stay, untouched.

**An unreadable users record stops the merge**, before anything is written (a retryable `unavailable`; the preview too).
Skipping the row would let the merge report success and leave the link to die with the duplicate. A row whose owner is the
customer's own owner or the company id needs no read, so a failing `users` read does not stop an ordinary merge.

**What the user and the homeowner now see.** After a merge, the homeowner's signing link, the signer's e-sign link, the
review link and the portal link all keep opening on the kept customer, and keep opening after the duplicate is removed from
Trash; the owner's view of the envelope works. The kept customer's owner (never the old rep) is told when the moved signing
link is opened: it carries the merge stamp and no company, so the trail rescue written for section 26 is now the live path
(pinned through the real handlers, and through a two-hop chain), and the same owner is told when the homeowner SIGNS it and has
the cancel-by date stamped on their lead (second review, below). New contract links retire a moved-in link of the old rep
(round 6, item 1) for real rows too. Both delete orders: duplicate first, all five still open; kept customer first, the
moved links go with their customer (nothing outlives it, nothing is left on the trashed duplicate) and the duplicate's files
are reaped with the duplicate.

**Limits, said plainly (the one thing to flag back).**
- **A link whose owner cannot be proven stays on the duplicate**: a rep who has since LEFT the company (his `users` record no
  longer names it) when the customer was reassigned to somebody else after the link was made, so neither the lead's `userId`
  nor the company id nor a `users` record names him. Pinned (section 27f). The merge still completes and its preview does not
  count that link.
- **Collections whose rows carry no provable tenant at all, left as they were:** `job_events` marker rows (idempotency
  records: `leadId`, `companyId` null for a customer with no company, no owner field). `sms_log` and `email_log` rows carry
  `uid` (the sender) and a `companyId` only when the sender had one, so an older row, or one of a customer with no company,
  is skipped as before and stays in the duplicate's Communication Log. Their `uid` is provable by the same test, but they are
  communication-log rows with no stored path, outside this decision, so they were not widened here. The client-written
  collections in the merge's list are created under rules that name an owner field; they were not re-read row by row.
  **Updated 2026-12-23 (Joe, round 7b): `sms_log` and `email_log` rows now move on that same proof of `uid`, with the other rep's
  photos, communications, estimates and top-level tasks; `job_events` markers still stay (they have no owner to prove).
  See "Round 7b: leftovers move" below.**
- Not changed: `esign_tokens` rows (a signer's link) keep the duplicate's `leadId` and owner; no reader looks at them.

**Fixtures flipped, on purpose.** `seedLead` and the two signing-link rows of section 15b now write the signing link as the
real mint does (an owner and `mintedBy`, no `companyId`). With them, sections 2, 6, 12, 14, 15 and 26 go red on the code
before this change, which is how the earlier fixture hid it. Nothing was loosened or removed.

**Review of the fix (2026-12-20, second review): two things the homeowner's signature did with a moved link.** A reviewer
signed a moved real signing link through the real handlers after a cross-rep merge (rep B's customer into the owner's) and
found that the link itself worked and the two things that follow a signature did not:

1. **The kept lead never got its cancel-by date** (high). `submitSignature` stamps `lead.cancelBy` through
   `cancel-window.js` `stampLeadCancelBy`, which writes only to a lead the owner passed in owns (the lead's `userId`, or a
   `companyId` on both sides). It was handed `{ ownerUid: <the token's owner> }`, and a signing link has no company: the
   kept lead's `userId` is the other rep, so the stamp was refused (a log line, no error). The document row got its
   `cancelBy`, the lead did not, and for a Kentucky insurance job `ky-insurance-law.js` `payLinkHold` reads `lead.cancelBy`
   as the only record of the signing: the pay link could release inside the homeowner's three-business-day right to cancel.
   The same refusal also dropped the lead-level `cancelPacketStale` flag that rides on that stamp.
2. **The wrong rep was told** (medium). The "Document signed" bell (and the "signed copy NOT saved" and "document record
   incomplete" bells, which are the same note) and the two fallback timeline rows went to the token's `ownerUid`, rep B, who
   no longer owns the customer; the kept customer's owner was never told that the contract was signed. Only the "viewed" alert
   had been routed to the lead's owner in the previous round.

Both reproduced on the real handlers before any change (ten pins of section 28 failed on the old code: the bell to rep B, a null
`cancelBy` on the kept lead, `payLinkHold` reporting no cancel-by date, and the kept customer's own contract link left pending).
**What was built:** `remote-signing.js` `signedCustomerOwner(db, info)`, called once after the link is burned, names whose
customer this is NOW. A link without the merge's stamp (`mergedFromLeadId`) keeps the token's own owner, exactly as before. A
stamped link is re-pointed to the kept lead's `userId` only when `path-owner.js` `tokenAgreesWithLead` believes it: that is the
rule `estimate-view-alert.js` `ownerAgrees` already used for the viewed alert (the token's company is the lead's, or, for a token
with no company like a signing link, the server's merge trail says that customer was merged into this one in this lead's own
company), moved into `path-owner.js` so there is one definition; `ownerAgrees` now calls it, same answers. That uid is then used
for the bell, both timeline rows, the `stampLeadCancelBy` owner (so its guard is satisfied by the proof, not bypassed) and the
owner whose pending contract links a signed contract retires (the kept customer's own link was left live next to the signed one
before, because the retire step looked for links under rep B's uid). Nothing is told to rep B. A trail with no row, a row of
another company, a trail that cannot be read, or a kept lead that cannot be read after the link is burned all fall back to the
old behaviour (the token's owner is told, no lead is stamped); the signing itself is never held back by this step.

**Tests** (section 28, real `createSignRequest` and `submitSignature` on a contract that carries a Notice of Right to Cancel;
each pin mutation-checked): the control with no merge (rep B is told, his lead is stamped); the merge both ways (rep B's
customer into the owner's, and the owner's into rep B's); a chain A (rep B) -> B (owner) -> C (a third rep); the duplicate
removed from Trash before the homeowner signs; the unsaved signature and the unstamped record (the storage save, the batch
and the row write made to fail) for the bell and both timeline rows; the five fail-closed cases above. Mutants killed: never
re-pointing, re-pointing without the proof, the bell, each timeline row, the stamp owner, the retire step and the `info` fields
each reverting alone; the trail's company compare, the "token names a company" rule and the trail rescue itself in
`tokenAgreesWithLead`; and dropping the `catch` (a read that throws after the burn would have answered the homeowner 500 on an
already-recorded signature). Two equivalent mutants were left: the early return for a link with no stamp (it only saves a lead
read; `tokenAgreesWithLead` answers no for such a link anyway) and the `validId` guard on the stamp (`mergedInto` validates it).
**One existing pin was flipped on purpose:** `tests/tenant-ownership-checks-2026-10-05.test.js` "remote signing passes the owner"
matched the old call shape `{ ownerUid: info.ownerUid }` as source text; it now matches `{ ownerUid: customerUid }` (still one
assertion, so the source-pin ratchet is unchanged; the stamp-with-no-owner mutant turns it red). Where `customerUid` comes from is
pinned by behaviour in section 28, not by text. No other test changed.

**Still the token's owner, on purpose, pre-existing and not widened here** (the same class, found while checking this; **updated
2026-12-20: the homeowner's actions on a moved portal link are no longer in this list, see "Round 7b: portal alerts follow the kept
owner" below**): the homeowner's actions on a moved **portal** link (messages, callback requests, photos, ratings, an approval and the other twelve
notifications in `portal.js`, each addressed to `tok.ownerUid`), the Secure Document Link's "viewing right now" bell
(`doc-link-serve.js`) and the portal visit log (`customer-audit.js` writes `ownerUid: tok.ownerUid`, so the owner-scoped
activity queries do not show a moved link's visits to the kept owner). They already behaved this way for a portal or review link
of a customer with a company (those moved before this PR), so this is not a regression of the signing-link fix. They are one
helper away (route the alert through `tokenAgreesWithLead` the way `signedCustomerOwner` does), which is a change to a dozen
call sites in the portal, so it is left for Joe to ask for. (Updated 2026-12-20, third review below: the **e-sign envelope's** bells and
cancel-by stamp are no longer in this list, they follow the kept customer's owner; the portal page's photo gallery now includes the kept
customer's own photos. The portal's rep card and actions stay as listed.)

## Third review (2026-12-20): the e-sign envelope's bells, and the moved portal link's gallery

Two independent reviewers re-read the signing-link repair on the real handlers and each found a medium. Both reproduced before any
change; each has its own section in the suite (29 and 30), written first and watched fail.

**1. The e-sign envelope still told the wrong rep (real, fixed).** The signing link was repaired in the second review; the envelope
is the same class and was neither fixed nor in the list of what stays with the token's owner. An envelope the merge moved keeps its
first rep's uid as `ownerUid` (its files sit under it), and `esign-io.js` `notifyRep` addressed **every** envelope bell to it. After
rep B's customer was merged into the owner's, the signer completing the envelope produced `esign_completed` for rep B on the kept
customer and nothing for the owner; before the fix section 29 had eight pins red (the completed bell, the declined bell, the
expired-link bell, a legacy envelope's bell and stamp, the merge in the other direction, and a chain A -> B -> C). The same function
carries every other envelope bell, so they were wrong in the same way: signature received (next signer), needs attention (two
sites), copy not emailed, declined, link expired, reminders stopped. The lead's cancel-by date was only stamped because a new
envelope carries the lead's `companyId`; an envelope made before its lead had one (`companyId: null`) was refused by
`stampLeadCancelBy`'s guard exactly as the signing link was, so a Kentucky insurance job's pay link had no record of the signing.

**Built.** One definition of "whose customer is this row now": `path-owner.js` `keptCustomerOwner(db, row, leadId, knownLead)`. A row
with no merge stamp returns its own `ownerUid` with no read. A stamped row reads the lead (or takes the one the caller already has)
and returns the lead's `userId` only when `tokenAgreesWithLead` believes the stamp: the row's own company is the lead's, or, for a
row with no company, the server's merge trail says that customer was merged into this one inside the lead's company. Anything else
(no trail row, another company's row, an unreadable trail, a lead with no owner) answers the row's own owner. It throws only when
the lead cannot be read. `remote-signing.js` `signedCustomerOwner` now delegates to it (same answers, its own `catch` and log line
kept), and `esign-io.js` `customerOwnerOf` wraps it for the envelope (never throws; a read error keeps the envelope's own owner).
`notifyRep` addresses the bell to it, and `esign-envelope.js` hands the same uid to `stampLeadCancelBy`, so the guard is satisfied
by the proof and not bypassed. An envelope nobody merged costs no extra read.

**Tests (section 29, 22 pins, envelopes made by the real `createEsignEnvelope` / `saveEsignFields` / `sendEsignEnvelope`).** The
control with no merge (rep B is told); the moved envelope completed (the bell goes to the owner on the kept lead, nothing is
addressed to rep B, the kept lead gets the same cancel-by date the control got, the trashed duplicate none); declined; the link
expiring (`esign-reminders` `_runSweep`); an envelope with `companyId: null` (bell and stamp rest on the trail); the other
direction; a chain A (rep B) -> B (owner) -> C (a third rep); and the fail-closed set: no trail row, a trail row of another
company, an unreadable trail, the kept lead id now another company's (its owner is never addressed, nothing is stamped), and a kept
lead that cannot be read once the envelope is completed (the signing still answers 200, the bell follows the envelope's own owner).
Mutants killed: the old `env.ownerUid` in `notifyRep`; the old stamp owner; believing the stamp without the proof; never
re-pointing (the last two also fail the signing-link pins of section 28, so the shared helper is covered from both callers).
**One existing pin was flipped on purpose:** `tests/tenant-ownership-checks-2026-10-05.test.js` "e-sign envelope passes the owner"
matched `{ ownerUid: env.ownerUid, companyId: env.companyId }` as source text; it now matches `{ ownerUid: customerUid, companyId:
env.companyId }` (still one assertion, so the source-pin ratchet is unchanged).

**2. A moved portal link showed an incomplete gallery (real, fixed for the moved link; the rep card is deliberately unchanged).**
`getHomeownerPortalView` reads the photos with `userId == tok.ownerUid`, a tenant guard (a lead id another company re-creates must
not lend its photos). After a cross-rep merge both reps' photos sit on the kept customer, and the page built from rep B's link
showed rep B's and dropped the kept customer's own shared photos. Reproduced on the real handler. The gallery query is not new: this
branch's earlier commits touched one line of `portal.js` (the viewed-alert arguments), so the same page was built on the merge before
it for a customer with a company; this branch extended it to a legacy link with no company (those links move now).
**Built:** when `keptCustomerOwner` believes the link's stamp and the kept owner is another uid, the same query runs for the kept
owner's uid (same three equality filters, so the same index) and its photos join the gallery and the before/after pairs; a failed
read keeps the link owner's photos. Nothing else on the page changed. Section 30 (13 pins): control, the moved link with both
photos and nothing else (not an unshared photo, another rep's, another company's), the homeowner's own upload through the kept
customer's link, a legacy link, the three fail-closed cases for a link with no company, and a link that carries no stamp (never
widened). Mutants killed: never adding the photos, dropping the `userId` filter, dropping the shared filter.

**Not changed on purpose: the "your rep" card, the booking link, the review link, and every homeowner action on a moved portal link.**
They read `users/<tok.ownerUid>` and address the callback request, message, upload and rating to `tok.ownerUid` (listed above as
the token's owner). Naming the kept customer's owner on the card while the callback still goes to rep B would send the homeowner
to one rep and the request to another; the card names the rep who receives what the page sends, which is consistent. Re-pointing
the card and the twelve portal notifications together is the one-helper-away change listed above, and is still Joe's to ask for.
**(2026-12-20, Round 7b below: the actions and their alerts were re-pointed at Joe's word; the card, booking link and review link
were not, and the card now names a different rep than the one who receives what the page sends. That is the open question there.)**

**Left, found while building this (neither is in the reviewers' list; both pre-existing, both reproduced):**

- The **kept customer's own** portal link shows only the kept owner's photos: rep B's photos moved onto the kept customer carry
  `userId` = rep B, which that link's query excludes. It is the mirror of finding 2 and has the same cause; fixing it needs the
  duplicate's rep (the `customer_merges` row records it) or a tenant proof on each photo's uid, which widens the gallery for
  customers nobody merged, so it is left for Joe.
- A photo that names its rep but **no company** is not moved by the merge at all: `docInTenant` compares `userId` with the company
  id, which is only true for a solo owner. `dashboard-bootstrap.module.js` (quick upload, `addDoc(collection(db,'photos'), {...,
  userId:uid, ...})`) writes such rows, so rep B's quick-uploaded photos stay on the trashed duplicate and go with it. The same
  owner proof the real signing link needed (`uidProvenInTenant` on `userId`) would move them.
  **Updated 2026-12-23: fixed, see "Round 7b: leftovers move" below** (Joe: "Move everything that rep created, same owner proof").
  The merge now moves such a photo when its `userId` is somebody in the kept customer's company.
- The kept owner's own **homeowner uploads** (the ones the homeowner sent through the portal) show on a moved link with their
  stored URL; the 7-day re-sign (`_refreshHomeownerPhotoUrls`) only covers the link owner's own uploads, and it still runs for the
  kept customer's own link, which writes the fresh URL back to the photo. Two older suites pin that call as the only one, so a second
  call for the kept owner was left out.

## Round 7b: portal alerts follow the kept owner (2026-12-20, Joe)

Joe's answer to the open item above: what the homeowner does on a portal link a merge moved is told to the rep who owns the customer
NOW. A moved link keeps its first rep's uid as `ownerUid` (the files and uploads sit under it), so after rep B's customer was merged
into the owner's, the callback, message, photo, rating, warranty-claim and estimate-view bells and timeline rows, the owner field of the
photo and message rows, and the portal visit log all went to rep B, and the customer's own owner heard nothing. The bell reads
`notifications` by `userId` (nothing in `functions/` sends an SMS, push or email from these rows), so the fix is the uid each row carries.

**Every use of the link's owner, classified** (`portal.js` unless a file is named; the classes are the ones the task set: alert
recipient, row owner, storage path, tenant key, rep display, other):

| Site | What it uses `ownerUid` for | Class | Round 7b |
| --- | --- | --- | --- |
| `getHomeownerPortalView`, `EVA.recordEstimateView` | the viewed alert | alert recipient | already the kept owner (`estimate-view-alert.js` `ownerAgrees`, Round 7); unchanged |
| `getHomeownerPortalView`, `users/<ownerUid>` | the "your rep" card, booking link, review link | rep display | **unchanged, on purpose** (open question below). *Update 2026-12-25: re-pointed in round 7c, see "Round 7c: kept rep on moved links".* |
| `getHomeownerPortalView`, photos `userId ==` the link owner (+ the kept owner's, third review) | the gallery's tenant guard | tenant guard | unchanged |
| `getHomeownerPortalView`, `recordInPortalTenant(e, ['ownerUid'], tenant)` (two), `portal-authz.js` `portalTenant` | which uids may own a lead-keyed record | tenant check | unchanged |
| `reviewTenantKey`, `getEstimateForView` `_evTenantKey` / `tenantKey`, `sendPortalMessage` fallback to `tok.ownerUid`, `share-ssr.js` `tenantKey`, `customer-audit.js` `metricTarget` | `lead.companyId \|\| tok.ownerUid` | tenant key | unchanged |
| `_isHomeownerUploadPath`, `_refreshHomeownerPhotoUrls`, the upload's `homeowner-uploads/<ownerUid>/<lead>/` path, the lead-delete clean-up's `portals/` paths | where the files sit | storage path | unchanged |
| `uploadHomeownerPhoto`, `getUser(tok.ownerUid)` | the photo's `companyId` (claims.companyId or the uid) | tenant key | unchanged (read from the link owner's claims, as before) |
| `uploadHomeownerPhoto`, `photos.userId` | the row the rep's gallery reads by uid | row owner | **re-pointed** |
| `uploadHomeownerPhoto`, notification `homeowner_upload` | the bell | alert recipient | **re-pointed** |
| `requestCallback`, activity `callback_request` | timeline row | row owner | **re-pointed** |
| `requestCallback`, notification `homeowner_callback` | the bell | alert recipient | **re-pointed** |
| `reportWarrantyClaim`, activity `warranty_claim_reported` and notification `homeowner_warranty_claim` | timeline row, the bell | row owner, alert recipient | **re-pointed** |
| `submitCustomerRating`, activity and notification `customer_rating` | timeline row, the bell | row owner, alert recipient | **re-pointed** |
| `submitCustomerRating`, `users/<ownerUid>` `googleReviewUrl` | the public review link, the same one the page shows | rep display | unchanged (stays consistent with the card). *Update 2026-12-25: re-pointed with the card in round 7c.* |
| `sendPortalMessage`, `portal_messages.ownerUid`, activity `portal_message_in` and notification `portal_message` | thread owner field, timeline row, the bell | row owner, alert recipient | **re-pointed** |
| `sendPortalMessage`, `companyId` on the thread and the activity row | the thread's tenant key | tenant key | unchanged (`tok.companyId` still means what it did: the new `link` field rides beside `tok`) |
| `getEstimateForView`, activity `estimate_viewed` | timeline row | row owner | **re-pointed** |
| `customer-audit.js` `recordCustomerEvent`, `customerAuditEvents.ownerUid` | who may read the visit (`firestore.rules`) and who `onEstimateViewedStrike` pushes the "customer is viewing" card to | row owner, alert recipient | **re-pointed** |
| `createPortalToken` revoke path (`tokenData.ownerUid !== uid`) | a rep revoking his own link | rep authorization | unchanged |
| `deal-acceptance.js`, `portal-moments.js` (`portalUrlFor`) | reuse a live link only when its owner is the lead's owner | link reuse | unchanged: a moved link is not reused for the kept owner, a fresh one is minted |
| `share-ssr.js`, `users/<ownerUid>` | the share preview's rep line | rep display | unchanged. *Update 2026-12-25: re-pointed with the card in round 7c.* |

Not a portal link, so not in scope: the Secure Document Link's "viewing right now" bell and 24-hour reminder (`doc-link-serve.js`,
`doc-link-ping.js`, `doc-link-followup.js`, on `report_share_tokens`) and the deal room (`deal-acceptance.js`, `deal_accept_tokens`, which the
merge does not move). Both still go to the token's `ownerUid`, as listed above.

> **Update 2026-12-25 (round 7c):** no longer true. The lock bell, the 24-hour reminder's bell and the "viewing right now" bell
> follow the kept customer's rep, and so does the deal room's view alert (which used to be dropped after a merge). See "Round 7c: kept
> rep on moved links" below. Since round 7d the merge moves `deal_accept_tokens` too: "Round 7d: the deal link follows a merge".

**What was built.** `path-owner.js` `keptOwnerForRequest(db, req, row, leadId, knownLead)`, one helper, wraps `keptCustomerOwner`
(the same proof the signing link and the e-sign envelope use: the link's company is the lead's, or, for a link with no company, the
server's `customer_merges` trail says the stamped lead was merged into this one inside the lead's company):

- a link with no merge stamp answers its own `ownerUid` with **no read at all** (the ordinary path costs nothing, pinned by counting
  merge-trail queries for an unmerged link, the kept customer's own link and a link a rep made on a customer another rep owns);
- a moved link costs one lead read (none when the handler already holds the lead: the warranty claim, the rating and the estimate
  view pass it) and, for a link with no company, the trail walk;
- the answer is memoized on the request object (a `WeakMap`), so a handler that asks twice asks once;
- it never rejects: an unreadable lead or trail, a stamp nothing the server wrote vouches for, a kept lead with no owner, all answer
  the link's own `ownerUid`, exactly as before. A homeowner's action never fails because a rep's alert could not be addressed.

`portal.js` carries the three fields the helper needs (`ownerUid`, `mergedFromLeadId`, `companyId`) as a separate `link` on what the
quota transactions return (`_linkOf`), so `tok.companyId` keeps its old meaning in `sendPortalMessage`. Each handler asks once,
before its first rep-addressed write, and uses the answer for the activity row, the row's owner field and the bell.

**Tests** (section 31 of `tests/customer-merge-keeps-paths-2026-12-17.test.js`, 94 pins, real handlers, the real portal-token writer
and the real merge; written first, 32 pins failed on the old code with every alert addressed to rep B):

- the seven actions (photo upload, callback, warranty claim, rating, message, estimate view, the visit log) on an unmerged link, the
  kept customer's own link and a link with no stamp: unchanged, and no trail read;
- the same seven on a moved link that names the company, a moved link that names none (the trail is the proof), and a two-hop chain
  A (rep B) to B (the owner) to C (a third rep), with and without a company: the kept customer's owner is told, never rep B;
- unproven stamps (a stamp with no trail row, with forged `mergedInto` / `mergedLeadIds` on the leads; a trail row of another
  company; the kept lead id created again by another company; a merge trail that cannot be read): every rep-addressed field stays
  with the link's own owner and nothing names the stranger;
- what must not move: the photo's storage path and claim-derived `companyId`, the thread's `companyId`, the rep card;
- the strike push of an `estimate_view` audit row lands on the kept owner;
- the helper alone: no read without a stamp, one read per request, a lead already in hand is not read again, an unreadable lead, a
  lead with no owner and a stamp that is not a lead id all answer the link's own owner.

Mutants killed: never re-pointing, believing the stamp without the proof, no `catch` on the lookup, no per-request memo, the portal
dropping the stamp from its `link`, `customer-audit.js` and the message and estimate-view rows each reverting alone, and the photo's
tenant key following the new uid.

**Left, said plainly.**
- **The card names a different rep than the one who receives what the page sends.** After a cross-rep merge the "your rep" card, the
  booking link and the public review link still read the link owner (rep B), while the callback, message, photo and rating now go to the
  kept customer's owner. Re-pointing the card is a separate display decision and was left for Joe (it changes what a homeowner sees,
  and whose phone number and review link the page shows). *Update 2026-12-25: Joe decided, and round 7c re-points the card, the booking
  link and the review link to the kept customer's rep ("Round 7c" below).*
- **A homeowner upload through a moved link is stored under rep B's uid** (`homeowner-uploads/<repB>/<kept>/`, a storage path, unchanged)
  but its `photos` row now carries the kept owner's `userId`. The moved link's gallery shows it (the kept owner's photos are read, third
  review) and re-signs its URL (the path check uses the link owner's uid); the **kept customer's own link** shows it with the URL stored
  at upload, which is not re-signed after seven days because that refresh only trusts paths under the viewing link's own uid. The same
  limit the third review wrote down for the kept owner's homeowner uploads; before this change that upload would not have shown on the
  kept owner's link at all.
- Not changed: the Secure Document Link's bell and reminder, and the deal room (not portal links, see above); the portal view's
  `recordEstimateView` (already routes to the kept owner). *Update 2026-12-25: the bell, the reminder and the deal room's view alert
  were re-pointed in round 7c; the portal view's alert is still the kept owner's, as here.*

## Round 7b: leftovers move (2026-12-23, Joe: "Move everything that rep created, same owner proof")

Rep B's customer is merged into the owner's. The merge moved every row that names the company, but a row rep B wrote **under his
own uid with no company stamp** stayed on the trashed duplicate. When the duplicate left Trash, `onLeadDeleted` swept the photos
that still named it (row **and** Storage object), so rep B's quick-upload photos were lost; the other collections were just
orphaned (invisible on the kept customer). Now they move too, by the same owner proof the signing links and file paths use. IDs
and counts only in this note.

**What keys each collection to the duplicate, who wrote it, and who reads it** (production shapes, read from the writers and rules):

| Collection | Keyed by | Creator field | Written by | Kept customer's page reads it by |
|---|---|---|---|---|
| `photos` | `leadId` | `userId` (rep B's uid; `companyId` only on rows made since quick upload stamped it; also `jobId`, `storagePath`) | dashboard quick upload (client; rules need `userId == auth.uid`) | company readers: `leadId` alone (rule reads the lead's company); a rep: `leadId` + own `userId` |
| `communications` | `leadId` | `userId` (no `companyId`) | call/text taps, notes, primary-switch rows (client) | `leadId` + `userId == viewer` |
| `notes` (top-level) | `leadId` | `userId` (the author: the create rule pins it to the signed-in user; no `companyId`) | stage changes, payment timeline, job spine, photo reports, Agent inbox (client and admin) | the kept customer's timeline, read by `leadId` (the rule reads the lead's owner or company) |
| `tasks` (top-level) | `leadId` | `userId` | the **retired** pre-unify task store (no live writer; 1 doc seen in 2026-09) | no live reader found (retired store) |
| `estimates` | `leadId` (+ `jobId`) | `userId` (older rows have no `companyId`; current ones stamp it) | estimate builder (client) | `leadId` (+ company or owner by rules) |
| `sms_log` / `email_log` | `leadId` | `uid` (the sender) and `companyId` only when the sender had one | `sendSms` / `sendEmail` (admin write only) | the team thread: `leadId` + `companyId`; everyone else `leadId` + `uid` |
| `job_events` | doc id `<lead>__<event>__<source>` and `leadId` | **none** (`companyId`, or null for a customer with no company, `actor`, `at`) | `job-spine.js` (admin only, `allow read, write: if false`) | `stripe.js hasSignEvent` (`leadId` + event) |

**The mover** (`functions/customer-merge-leftovers.js`, rules in `customer-merge-logic.js` `leftoverVerdict`): for each of the seven
collections above except `job_events` (`notes` was missing until the review of 2026-12-23, below), read the rows that name the duplicate (`where('leadId','==',dup)`, pages of 400 with a
`startAfter` cursor), and move a row only when **all three** hold:
1. its `leadId` is the duplicate (the query) and the duplicate and the kept customer are in the caller's company (the merge's own check);
2. it names **no other company** (a `companyId` that is not this company means the stamp decides, whoever made it; the existing mover
   already took rows that name this company). *Update 2026-12-25: the maker's own uid there is not another company, see "Third review" in round 7d;*
3. its creator uid (`userId`, or `uid` for the two logs) is proven in the **kept** customer's company by
   `path-owner.js uidProvenInTenant`: the kept lead's own owner, the company id, or a `users` record whose server-only `companyId`
   is the kept lead's. (Review, 2026-12-23: a kept customer with no `companyId` of its own, the older card of an owner whose uid is
   the company id, is judged on the company the merge already checked it against, so a `users` record of that company proves rep B's
   rows. Before, it admitted only its own owner and every other rep's rows stayed.)

A stamp written in the row (`mergedFromLeadId`, `pathLeadId`) is never read: those fields are client-writable on these collections.
The write is `repointPatch` and nothing else: `leadId` becomes the kept customer, `mergedFromLeadId` the duplicate, and `jobId`
follows the job the merge copied (`m_<dup>_<job>`) when the row had one. **No `companyId` or `userId` is stamped and no Storage
object is touched**, so who can read a row does not change.

**It reads before it writes, and it cannot undo the merge.** The scan is read-only and never throws. Review, 2026-12-23: a `users`
record or a collection the scan could not read now **stops the merge with `unavailable` before any write** (preview included), the
same as an owner-only link's unreadable owner: going on reported success and left rep B's rows on the duplicate, and removing the
duplicate from Trash deletes them. Then the merge transaction (the move, the trash mark, the trail row) commits, and the moves run
in batches of at most 400 (Firestore allows 500). A batch that fails is retried row by row; a row that still cannot be written, a
cap and the rows nothing proves end as counts in the answer and on the `customer_merges` row (`leftovers: { repointed, left, failed,
capped }`, collection names and numbers only), plus a log line, and the repair finishes them. Rerunning is idempotent: a moved row
no longer names the duplicate.

**Bounded:** at most 5 pages (2,000 rows) per collection per merge (a bigger collection reports `capped`; see the review below for
what is still looked up by name), at most 50 distinct creator uids looked up per merge (each uid once, not once per row; the rest are
counted `left`).

**Rows that stay, counted (never guessed):** another company's user, a uid nobody knows, a user who left the company, a row with no
creator uid, a row that names another company, a row in another customer or another company's customer (the query never reads it),
and every `job_events` marker. The kept customer's rows are never touched.

**The repair for merges already made, and for a failure** (`scripts/repair-merge-leftovers.js`; `repairCompany` in the same module).
There was no Firestore repair for merged customers (`sweep-orphan-lead-artifacts.js` is Storage-only, `dedup-report.js` read-only), so
this is a new small script, not an extension. It reads the company's `customer_merges` rows (admin-SDK only, the server's own record
that a merge happened; a lead that only says `mergedInto` is never believed, a trail row of another company is not read, and a kept
customer in another company is refused), oldest first so a chain A -> B -> C settles in one run, reads the jobs the merge copied
from the kept customer's own jobs (`mergedFromLeadId`), and runs the same scan and move. **Dry run by default**; `--company` is
required; `--apply` needs `--yes`; output is lead ids and counts only; the trail is read 500 rows at a time, at most 20,000 merges per run
(it was the same first 1,000 ids every run until 2026-12-23). A trail that cannot be read stops
the run before any write. **Nobody has run it with `--apply`: Joe's OK first (standing rule f).**

**Pinned** (section 32 of `tests/customer-merge-keeps-paths-2026-12-17.test.js`, 53 new checks when it was written; the whole suite passed 630, and passes 648 after the review of 2026-12-23, below): the
production-shaped rows above, the preview writing nothing, the moved rows' other fields byte-identical, the foreign-company /
outsider / ghost / left-company / no-creator / forged-stamp / other-customer rows unchanged, the photo and its Storage object
surviving the duplicate leaving Trash, a write failure not failing the merge (and the repair finishing it; an unreadable `users` record
stops the merge before any write since 2026-12-23), 1,000 and 2,100 extra photos (batches of at most 400, the 2,000 cap, the 50-uid cap), a chain, a solo account, both directions,
and the repair and its script (dry run, `--yes`, `--company`, idempotent, forged `mergedInto` ignored, another company's trail row,
trail rows read out of order, unreadable trail). Mutations that were run and killed: proof always true, unreadable counted as proven,
foreign company not refused, no paging cursor, no per-row fallback, jobs not remapped, the 50-uid and 2,000-row caps removed, the
repair's keeper-company check removed, the repair's order removed, a creator guessed for `job_events`, the script's `--yes` and
`--company` guards. One survives on purpose: the repair's in-memory `companyId` filter on trail rows duplicates the query's own
`where('companyId','==',...)`, so it is defence in depth that no fake can reach.

**Limits, said plainly:**
- **Visibility is unchanged.** The row keeps its own `userId` / `uid` and gets no `companyId`, so the kept owner and managers can
  read the moved photos (company readers query by `leadId` alone) but still **cannot** see rep B's older `communications`, estimates
  and `sms_log` / `email_log` rows in their own views (those are read by owner or by `companyId`). They are no longer lost when the
  duplicate leaves Trash, and they follow the customer for rep B.
- `job_events` markers with no company are not moved: they carry no owner, so no uid can be proven. They are idempotency records, so
  the cost of leaving one is that a "contract signed" step could be recorded again on the kept customer.
- The retired top-level `tasks` collection is covered because the merge list names it, not because anything writes it today.
- The existing movers read at most 500 rows per collection of the rows that already name the company; rows past that were left
  before and still are (a pre-existing limit, not widened here).
- No emulator suite: the existing merge suites are in-memory node suites (an emulator one would also need the `tests/package.json`
  script, the `ci.yml` step and an emulator manifest entry), so the new checks run in that pattern. The fake gained a `startAfter`
  cursor, per-path write failures and a batch-size record to pin paging and batching; a real Firestore `startAfter` on an equality
  query is the documented behaviour.

## Review of the leftovers (2026-12-23): one gate, one collection, three repair holes

Adversarial review of the round 7b leftovers (PR #3550). Each finding was reproduced on the suite's in-memory fakes (or the emulator)
before it was fixed; the tests below failed first for the stated reason. IDs and counts only.

**Fixed**
- **An unreadable `users` record no longer lets the merge succeed (medium).** `scan()` ran before any write but its `unreadable` /
  `unscanned` answer was never looked at: the merge committed, rep B's rows stayed on the duplicate (counted, with a log line nobody
  reads), and removing the duplicate from Trash deleted them, photo rows and Storage objects. `handleMergeCustomers` now throws
  `unavailable` ("Nothing was merged. Try again in a moment.") right after the scan, before the preview returns or anything is
  written, exactly as `ownerInDupCompany` does for a link's owner. The never-fail behaviour is kept only for the write stage. Section 32c
  now pins the refusal (merge and preview, nothing written, same merge works once the record reads), plus a collection whose query
  fails. The old 32c pinned the opposite.
- **Top-level `notes` rows move (medium).** The real note is `{ leadId, userId: <author>, text, type, createdAt, createdBy }` with no
  `companyId`, so the existing mover (`docInTenant`) skipped it and the leftovers pass did not list the collection. After the merge the
  notes still named the trashed duplicate, and `onLeadDeleted` sweeps top-level `notes` by `leadId` when it leaves Trash, so rep B's
  stage-change, payment-timeline, job-spine and photo-report notes vanished from the customer. `notes: 'userId'` is now in
  `LEFTOVER_CREATOR` (the create rule pins `userId` to the signed-in user). Section 32's fixtures gained the real note shape, an
  unknown author, another customer's note and a company-stamped control, and the post-Trash check keeps rep B's notes.
- **A kept customer with no `companyId` proves rep B's rows (low).** The older card of an owner whose uid is the company id carries no
  `companyId`, and `uidInLeadTenant` returns false for every uid but the owner's when the lead has none, so in the main cross-rep case
  (owner's older card kept, rep's newer duplicate merged away) all of rep B's leftovers stayed, in the merge and in the repair. The
  scan now proves against the kept customer with the company the merge (and the repair) already checked it belongs to
  (`tenantOf(keep) === companyId`), so a `users` record of that company counts. `path-owner.js` and the file-path readers are
  untouched. The solo-account pins moved with it: a stranger's uid now takes one `users` read (it used to take none), and 32g now
  pins that rep B's photo, call tap and note move while another company's user, a ghost uid and a row naming another company stay.
- **The repair no longer moves rows onto a restored duplicate's keeper (low).** The Trash drawer's restore clears `deleted` /
  `deletedAt` and keeps `mergedInto`. A trail row proves the merge happened, not that the duplicate is still merged away, so a
  restored duplicate rep B kept working had its new photos, call taps and estimates moved. `repairCompany` now reads the duplicate and
  reports "duplicate was restored or merged into another customer, not touched" when it is live again or its own `mergedInto` names
  another customer; a duplicate that no longer exists is still repaired from the trail (section 32k, with both controls).
- **The repair reads the whole trail (low).** `limit(1001)` re-read the same first 1,000 ids on every run, so a company with more
  merges could never reach the rest. It now reads pages of 500 by id (an equality query lists by id and needs no index), at most 40
  pages (20,000 merges), and says so when that is exceeded (section 32m: 1,205 older merges ahead of the real one).
- **A window of rows that can never move no longer hides the ones that can (low).** Rules let any signed-in non-viewer create
  `communications` / `tasks` / `estimates` rows with their own `userId`, any `leadId` and (communications, tasks) a client-chosen id, so
  2,000 unprovable rows can fill the first 2,000 ids and every run saw the same ones. A collection that overflows the window is now also
  asked, by name, for the rows of the creators the proof accepts with no search: the kept customer's owner, the company id and the
  duplicate's owner (one equality query each on `leadId` + the creator field, no index, same verdict and same proof). Section 32l: 2,100
  outsider rows ahead of rep B's one, in the merge and in the repair. **Not covered:** a row by anybody else (a third rep) past the first
  2,000 is still not seen. `capped` says so, and the script now says "needs a manual look (running again reads the same 2,000)"
  instead of "run again".
- **Two stale spots.** The `portal.js` comment that said the homeowner actions stay with the link's owner is corrected (the rep card,
  the tenant key and storage paths do; the alerts follow the kept owner). `dup-review.js` totals `leftovers.repointed` too, so the
  preview and the confirmation count the photos, texts and notes the merge will move (`dashboard.html` loads it as `?v=3`; test in
  `tests/dup-review.test.js`).

**Left on purpose (owner decisions, listed under "Open for Joe" 5 and 6):** `job_events` markers whose `companyId` is null, and the
secure-document-link alerts (`doc_link_lock` bell, `doc-link-followup` reminder, `doc-link-ping` "viewing now" bell), which still go to
the token's `ownerUid`. *Update 2026-12-25: the secure-document-link alerts were decided and built in round 7c; the `job_events`
markers stay as they are.*

**Not surveyed in this pass:** the other collections on the merge's list (`invoices`, `expenses`, `phone_texts`, `phone_calls`,
`yardSigns`, `attic_overrides`, `deal_rooms` ...) for rows written under a rep's own uid with no `companyId`. `appointments` is
server-written and `allow write: if false`; `notes` was the one the review found.

## Round 7c: kept rep on moved links (2026-12-25, Joe: "Go with all your recommended answers")

Joe's answers to the two things 7b left open. A portal link or Secure Document Link a customer merge moved keeps the first rep's uid
as `ownerUid` (the files sit under it), so after rep B's customer went into the owner's, the page still showed rep B and three
secure-link alerts still went to rep B. Now, **on a moved link**:

- the "your rep" card (name, phone, booking slugs), the booking link and the Google review link, on the page, in the rating answer and
  in the share preview (`/share/<token>`), are the **kept customer's rep's**; the `{rep}` first name in the progress copy and on the
  Today card is the same rep, so one page never carries two names. The same fields as before, no new one;
- the Secure Document Link's **password-lock bell**, the **24-hour reminder's bell** and the **"viewing right now" bell and push**
  go to that rep, and so does the first name in the sentence its viewer page shows the homeowner ("<name> can see when it's opened",
  added by the review of the same day, below);
- the **deal room's view alert** goes to that rep, on the kept customer. Before this it was **dropped**: the deal link is not moved by
  the merge and still names the trashed duplicate, and `recordEstimateView` refuses a deleted lead, so after a merge the rep never heard
  the homeowner opened the proposal.

Anything unproven, unreadable or missing keeps what it did: the link's own `ownerUid`, the page opens, nothing fails.

**The proof, one helper (`path-owner.js`).** `keptOwnerForRequest` (7b) answers "who owns this customer now" for an alert. A rep a
homeowner is SHOWN, or whom a secure-link alert is FOR, needs one more fact, so `keptRepForRequest(db, req, row, leadId, knownLead)`
returns the kept owner only when that uid is also **somebody in the lead's company** (`repInCompany`: the company's own id, or a
`users/<uid>` whose server-written `companyId` is the lead's), and the link's own `ownerUid` otherwise. `repInCompany` is asked
**without the lead's `userId`** (`uidProvenInTenant` believes a lead's owner on the lead's own word, which is client-writable), and a
lead with no `companyId` never proves a rep. It never rejects, makes **no read** for a link with no merge stamp, and answers once per
request (a `WeakMap`; a null `req`, the sweep and the beacon, is not memoized). A solo owner (uid = company id) costs no `users` read.
`shownRepDoc(db, shownUid, ownUid, ownDoc)` is the display half: the kept rep's `users` record, or the link owner's when it is missing
or cannot be read (a company owner is in the company by being its id, so only this read can fail).

| Site | Round 7c |
| --- | --- |
| `getHomeownerPortalView`: card, `bookingUrl`, `googleReviewUrl`, `repName` for the progress copy and the Today card | the kept rep (`shownRep`) |
| `getHomeownerPortalView`: gallery's kept-owner read | now through the same per-request memo as the card: a legacy link asks the trail once for both (twice with the "portal opened" alert, which asks its own) |
| `submitCustomerRating`: the review link in the answer | the kept rep's, the same link the page shows |
| `share-ssr.js`: the preview's rep line | the kept rep; the company name stays the link's own record's |
| `doc-link-serve.js` `bellLocked` | the kept rep |
| `doc-link-followup.js`: the reminder's bell (the `agent_inbox` row carries only the company) | the kept rep |
| `doc-link-ping.js` `readingNow`: bell id (`fv_<uid>_<lead>`) and push | the kept rep |
| `doc-link-serve.js` viewer page: the tracking sentence's first name (`noticeRep`, frozen on another company's links at mint) | the kept rep's first name (`noticeRepFor`; added by the review, below). NBD's links carry none and say Joe: never asked |
| `deal-acceptance.js` `notifyDealView` | the kept customer and its owner, **only** with the proof below |

> **Update 2026-12-25 (round 7d):** the merge moves `deal_accept_tokens` now. The proof below is still the one for a link an older merge
> left on the duplicate; a moved link is proven by its own server-written stamp and its company. See "Round 7d" below.

**The deal room needs its own proof (`keptDealTarget`).** `deal_accept_tokens` is not re-pointed (`leadId` = the trashed duplicate,
`ownerUid` = rep B, `companyId` = the minting claim's company), but `deal_rooms/<id>` is (`leadId` = the keeper). A client can write
both `deal_rooms.leadId` and a lead's `mergedInto`, so neither is believed. The alert is redirected to `room.leadId` only when **all**
hold: the two ids are valid and differ; the link has a company; `leads/<room.leadId>` exists, is not deleted and is in that company;
the server's `customer_merges` trail says the link's customer went into it, in that company (`mergedInto`, at most 8 hops, trail
only: no company-stamp shortcut and no `mergedFromLeadId`); and its owner is somebody in the company (`repInCompany`). Otherwise it is
null and the alert behaves as today (dropped for a trashed duplicate, the live duplicate's owner's otherwise). It never throws. A chain
of 8 merges is followed and 9 are not. A portal or review link is re-pointed on every merge, so its proof is one hop at any chain length.

**Every remaining `ownerUid` on a homeowner path, and why it stays** (item 3; line numbers are this branch's):

| Site | Use | Decision |
| --- | --- | --- |
| `portal.js` `reviewTenantKey` 141, `getEstimateForView` 2956 / 2962, `sendPortalMessage` 2500, `share-ssr.js` 349, `customer-audit.js` 66, `deal-acceptance.js` 585, `deal-prequal.js` 59 | `lead.companyId \|\| tok.ownerUid` (tenant key: NBD vs approved tenant vs the rep's own review link, thread `companyId`, Thursday gate) | **Leave.** A tenant is the link's, not a rep's. The review-link rule is judged on the rep actually shown, in the link's tenant. |
| `portal.js` 710 (`users/<ownerUid>` → `rep`), `company.name` fallback | the company name when no tenant name is on file | **Leave.** The company block is the link's (pinned byte for byte against the unmoved link). |
| `portal.js` 717, 764-772 (photos `userId ==`) | the gallery's tenant guard | **Leave** (7b / third review, unchanged). |
| `portal.js` 1015, 1697, 1730-1732 | storage paths (`homeowner-uploads/<ownerUid>/…`), the photo's claim-derived `companyId` | **Leave.** The files sit under that uid; moving the key breaks the paths. |
| `portal.js` 336 | a rep revoking his own link | **Leave.** Authorization, not display. |
| `portal.js` 1445, `doc-link-ping.js` 178 | the "opened" alert: `recordEstimateView` / `r.lead.userId \|\| r.tok.ownerUid` | **Leave.** Already the kept owner (Round 7 / 7b). Not asked for the in-company proof; see the questions. |
| `doc-link-serve.js` 54, 83, 149, `doc-link-ping.js` 54, 63 | the view row's own `ownerUid`, and the beacon's view/token agreement check that reads it | **Leave.** It is the token's identity, not a recipient. |
| `remote-signing.js` 258, 274, 911 | link reuse, signed-link owner (7b), the minter's consent flag | **Leave.** Not display, not these alerts. |
| `deal-acceptance.js` 782, 821, 867, 897, 935, 944, 982, 1028, 1097 | acceptance, estimate ownership checks, packet photos, install date, cancel-by stamp, `info.ownerUid` for the acceptance bell | **Leave.** The deal link is not moved by the merge; each is a check against the deal's own rep or a write on the deal's own estimate. Whether acceptance should follow the kept rep is a separate owner decision (Open for Joe 1). *Update 2026-12-25 (round 7d): decided and built. The estimate and photo checks still use the link's own rep; the bell, install date, cancel-by, package, stage and current-price deposit follow the kept customer.* |
| `deal-prequal.js` `recordPrequalStarted` 50-76 (`leadId = tok.leadId \|\| room.leadId`, the "Check my rate" tap) | the timeline row `prequal_started` (`userId`: the lead's owner) and the Pre-Qual stage move, on the link's customer | **Leave, recorded by the review.** Same reason and same question as acceptance: the deal link still names the trashed duplicate, so after a merge the tap's row lands on the duplicate (the stage move is refused there because it is deleted) and the kept customer gets nothing. Not an alert and not in Joe's three decisions. `keptDealTarget` is the proof a re-point would use. *Update 2026-12-25 (round 7d): built, the tap lands on the kept customer.* |
| `alert-recipients-fns.js` 379, `handlers/admin.js` 156 | not homeowner links | out of scope |

**Tests** (`tests/customer-merge-keeps-paths-2026-12-17.test.js`, section 33, 137 new checks, 648 to 785 (814 after the review below); real handlers over the
in-memory Firestore and Storage; rows seeded the way production writes them: `report_share_tokens` with `ownerUid` + `companyId`,
`doc_sign_tokens` with `ownerUid` + `mintedBy`, `portal_tokens` with `ownerUid`, `mintedBy`, `companyId` or null; no source-text pins).
**Written first: 39 checks failed on the unchanged functions.** Covered: controls (an unmerged link, the kept customer's own link, a
link with no merge stamp on a customer another rep owns) with read counts; a moved link by company and by trail, a chain, the same card
keys, the link itself untouched, the company block unchanged; the unproven cases (forged `mergedInto`, a trail of another company, an
unreadable trail, a rep of another company, no company on record, no `users` record, an unreadable record, the kept lead id created
again by another company, a link whose company is not the lead's); the review-link rule (NBD, an approved tenant, a non-Google URL);
the share preview; each secure-link alert across 13 situations; the deal-room alert on the kept customer, a client-forged re-point
that stays as it was, a deal row naming an unreadable customer that still sends the link's own alert, and chains of 8 and 9; and the
helpers on their own.
**Mutants** (31, each applied alone, the suite run, the file restored): the in-company proof removed or given the lead's `userId`, the
no-stamp short-circuit, the memo, the `catch`, the display fallbacks, each call site reverted alone, every card field
reverted alone (name, phone, slugs, booking, review link, `{rep}`, Today card, company name), the gallery's unmemoized read, and for the
deal room the trail, the tenant check, the deleted check and the in-company proof each removed. Four survived the first set (the deal
helper throwing instead of answering null, the preview taking the kept rep's company name, the `{rep}` first name, the unmemoized
gallery read) and each has a test now; all 31 are killed.

**Left on purpose, as Joe said** (unchanged by this round): moved rows keep their own owner field and get no `companyId`; `job_events`
markers with no company stay on the duplicate; the Care Plan's name+street matching; `scripts/repair-merge-leftovers.js` was not run.

**Open for Joe** (the safer answer is what is built; each is a one-line change if Joe says otherwise):
1. **Should a merge re-point `deal_accept_tokens`?** It would make the trail walk unnecessary for the deal room and let deal acceptance
   follow the kept rep. Left: the deal token is not touched, and acceptance (`info.ownerUid`, the install date, the job spine) still goes
   to the link's rep. *The review below lists everything that still rides on that one row: the high-priority "Deal accepted" bell (rep B,
   not the kept rep), the install-date and cancel-by writes and `applyAcceptedTier` (on the trashed duplicate's `leadId`), and the
   "Check my rate" tap (`deal-prequal.js`, a timeline row on the duplicate). One re-point of `deal_accept_tokens` in the merge would fix
   all of them together; none of them is an alert Joe named.*
   **Resolved 2026-12-25 (Joe: "Go with all your recommended answers"): yes, built in round 7d, below.**
2. **Should 7b's homeowner-action bells (callback, message, photo, rating, warranty) and the "opened" alert also require the kept owner
   to be in the company?** The card and the three secure-link alerts do now; 7b's bells believe the lead's owner on the stamp's proof
   alone, as before.
3. **A legacy portal link with no company whose kept lead has no `companyId`** never switches rep (a lead with no company proves
   nobody). Left.
4. **The viewer page's tracking sentence now names the kept rep** (review below). Built because Joe's decision was that what the
   homeowner is shown and the secure-link alerts follow the kept rep, and a page that says one rep is watching while another is told
   is untrue. Only the first name changes, never the wording; the safer reading is to leave the stored name, which is the one line
   in `doc-link-serve.js` (`rep: await noticeRepFor(...)` back to `rep: tok.noticeRep`).
   **Resolved 2026-12-25 (Joe: "Go with all your recommended answers"): the page keeps naming the kept rep. No code change.**

### Review of the round 7c alerts, 2026-12-25: what was found, what changed

Six findings from an adversarial read of this branch, each reproduced against the real handlers before anything was changed.

| Finding | Verdict | What changed |
| --- | --- | --- |
| The Secure Document Link's viewer page still told the homeowner the minting rep (`noticeRep`, frozen at mint, another company's links only) "can see when it's opened", while the three bells now go to the kept rep. Missing from the `ownerUid` table above (it is a homeowner-facing name, not a uid). | **Right, fixed.** | `doc-link-serve.js` `noticeRepFor`: on a moved link whose kept rep is proven (`keptRepForRequest`) the sentence names that rep's first name ("your contractor", the mint's own wording, when the record has no name; cut at 40 like the mint). Link nobody merged, rep unproven, record missing or unreadable: the stored name. NBD's links carry no stored name and say Joe: never asked. The token is not rewritten. Test 33m. |
| The same sentence, found a second time by another reviewer, with the suggestion to list it as a conscious leave instead. | Same as above. | Not left: Joe's decision covers it (see "Open for Joe" 4 for the one-line revert). |
| The deal room is half moved: the "Proposal opened" alert follows the kept rep, the "Deal accepted" bell and the install-date, cancel-by and `applyAcceptedTier` writes on the same link do not. | **Right, not changed.** | Already the "Open for Joe" 1 question, and not one of Joe's three decisions. Re-pointing the bell alone would leave the writes on the trashed duplicate, a worse half state: they move together with `deal_accept_tokens` or not at all. Listed in the remaining-`ownerUid` table. *Update 2026-12-25: moved together in round 7d.* |
| `keptDealTarget`'s `isDeleted` half had no test: removing it left all 785 checks green. | **Right, fixed, and the suggested test would not have caught it.** | `estimate-view-alert.js` `recordEstimateView` refuses a deleted lead on its own, so a page-level test ("nobody told, keeper not stamped") stays green with the helper's check gone. 33j asks the helper directly: a keeper soft-deleted by either marker answers null, the same pair answers the kept customer and its owner once live. Both halves of the check now fail a test when removed; the page-level case is kept as the end-to-end pin. |
| The "Check my rate" tap on a moved deal link (`deal-prequal.js`) writes its timeline row onto the trashed duplicate, and the note listed that file only as a tenant key. | **Right, recorded.** | Added to the remaining-`ownerUid` table with the same reason and question as acceptance. No code change (not an alert, not in Joe's decisions). |
| Integration cost: the sibling lane's branch (`claude/merge-round7c-careplan-…`) inserts its own "Round 7c" section at the same place in this note, so merging both gives one content conflict here; the code files merge cleanly. | **Right, nothing to change on this branch.** | Resolve by keeping both sections (this lane's first). |

**Tests after the review:** 785 to 814 (29 new checks: 6 in 33j, 23 in 33m). 33m runs the real mint as rep B (name claim, company
legal name) and reads the real viewer page in the same 13 situations as the alerts (the sentence names the rep the 24-hour reminder
goes to; a refused link has no sentence), then the neutral wording, the missing and the unreadable record of the company's own
owner, leading blanks, the 40-character cap, NBD's untouched wording and the no-read control. The 12 mutants of the review (each guard
of `noticeRepFor` removed alone, and `keptDealTarget`'s `deleted` and `isDeleted` halves removed alone and together) each fail a check;
the isDeleted half only fails the direct helper check, as the table says.

## Round 7c: the Care Plan follows a merge (2026-12-25, Joe: "go with all your recommended answers")

**What was wrong.** `careplans` was not on the merge's re-point list. A duplicate's Roof Care Plan membership
(`careplans/{id}.leadId`), its `leads/{id}.carePlan` mirror (the badge, the 10% member discount on repair estimates and
their pay links, storm priority, the portal "your plan" card) and its inspection reminders stayed on the card that went to
Trash. The kept customer's page showed no plan, an invite link Jo had sent for the duplicate answered "no longer valid"
(`handleCheckout` refuses a deleted lead), and the Care Plan members list linked the plan to a trashed card. Nothing in
the lead-delete sweep touches `careplans` (it sweeps by `leadId` only the collections it lists), so removing the duplicate
from Trash did not delete the plan either: it left a row that names a lead that no longer exists.

**What changed** (`functions/customer-merge-logic.js`, `customer-merge.js`, `care-plan.js`, `path-owner.js`):

1. **`careplans` is re-pointed with the other linked rows** (`leadId` to the kept customer, `mergedFromLeadId` the stamp, like the
   rest). It is the one collection that does NOT use `docInTenant`'s fallbacks: `carePlanMoves(row, keep, companyId)` moves a plan
   only when **the row names the company the merge runs in** (a plan is the platform company's own product, `care-plan.js`
   stamps `companyId = NBD_OWNER_UID`; read from the row, never hard-coded) **and the kept card names that company itself**.
   Another company's row that happens to carry the same lead id, a row with no company stamp, and a kept card that is in the tenant
   only by its `userId` never move. The last one is counted: the merge answer says `carePlan.left`, because the webhook refuses a
   customer with no `companyId` (`lead.companyId !== OWNER`), so a plan moved there would show a stale badge for good.
   **The plan rows move inside the closing transaction** (`carePlanAtCommit` returns the moves, the re-point batch skips `careplans`),
   together with the mirror, the trash mark and the trail row: one transaction, so a merge that fails part-way leaves the plan where it
   was and the re-run settles everything (an earlier cut re-pointed the plan in the batch, so a failed closing transaction left the plan on
   the kept customer with no mirror, and the re-run found nothing to settle). The commit re-reads each plan row and skips one another merge
   moved, one that is gone, or one whose kept card lost its company stamp meanwhile; the answer then counts what really moved.
2. **The mirror.** `carePlanFill(keep, moved, own)` (beside `fillPatch`) rebuilds the mirror from the moved plan's own row with
   `leadMirror` (what the webhook would write), never from the duplicate's lead document, and settles it in the merge
   **transaction** from the plan rows and the kept customer read again at commit, so a webhook that landed after the merge read
   them is seen. Whether the kept customer already holds a live plan is judged on its own plan **rows** (`own`, read in the transaction
   and in the preview), not on the mirror alone: a mirror that names an ended plan (a lost mirror write) is not believed, and a live
   row with no mirror counts (mirror `'rebuilt'` from its newest live row). A live plan (active or past_due) gives the kept customer the badge (`mirror: 'filled'`, the newest activation when
   several moved); the kept customer's own live mirror always wins (`'kept'`); a moved plan that is ended or pending writes nothing
   (`'none'`: it gives no badge, so there is nothing to carry). **Two live plans** (the kept customer already holds one and a live
   one moved): both rows stay on the kept customer, nothing is deleted or merged, the kept mirror is left as it was, and
   `carePlan.twoLive: true` is in the dry-run answer, the real answer and the `customer_merges` trail row, where a person can find
   it (`careplans` where `leadId` is the kept customer lists both). A merge with no Care Plan anywhere answers byte for byte as before
   (no `carePlan` key, no `careplans` count).
3. **The Stripe webhook** (`care-plan.js` `handleEvent`). Stripe's subscription metadata is written at checkout and keeps naming the card
   the plan was sold on, while the row now names the kept customer, so the old "row and metadata name the same lead" check would
   have skipped every later event of a merged plan as `plan_mismatch`, and the event marker stays, so the event is lost for good (a
   cancellation lost that way would keep the discount on). The check now also passes when a merge moved the plan
   (`planFollowedMerge`): the **plan row's own `mergedFromLeadId` stamp** for one hop (`careplans` is `allow write: if false`, so only
   the merge writes it; no read, and it is written in the same transaction as the trail row, so there is no gap between them), the **merge trail** for a
   chain A to B to C (the second merge overwrites the stamp; `mergedInto`, platform company only). An unreadable trail **throws**
   (`mergedInto(..., strict)`), so the webhook answers 500 and Stripe retries; it never drops the event as a mismatch. An ordinary
   plan costs no extra read, and a plan whose metadata names a card it was never on is still skipped. The mirror, the first-visit and
   renewal reminders and the "member joined" alert all go to `prior.leadId`, which is now the kept customer (a customer who pays
   AFTER the merge, on a checkout session opened before it, becomes a member on the kept card).
4. **Two live plans keep a live mirror** (`care-plan.js` `settledMirror`, added in the review below). The merge keeps both rows and reports
   `twoLive`, but the webhook wrote whichever plan's event arrived into the one mirror: a cancellation of one plan took the badge, the
   discount and storm priority from a member still paying for the other, and a renewal flipped the billing-link target. Now, for a customer a
   merge was made into (`lead.mergedLeadIds`, written by the merge), a mirror that already names another plan whose row is live stays on it
   (refreshed from that row), and a plan that is no longer a member hands the mirror to another live plan if one exists. Any other customer's
   event writes its own mirror with no extra read (pinned by a query count).
5. **A webhook that read the plan just before the merge moved it** wrote its mirror to the trashed duplicate (a cancellation then left the
   kept customer a member badge for good: the event marker is spent). After its writes the webhook now looks at the plan row again when
   the card it read is a trashed, merged-away one, and writes the mirror to the customer the plan is on now. No extra read otherwise.
6. **An invite never opens a second subscription** (`handleCheckout`, invite branch). It only refused when the INVITED row itself was live;
   a card that holds another live plan (a plan a merge moved there, or a public sign-up under another email, which needs no merge at all)
   could still redeem the old invite. It now answers 409 `already_member` when the card holds a live plan (one extra read on invite
   redemption only; every other answer is unchanged).

**What keeps working** (each has a test, section numbers below): the yearly reminders `leads/{id}/tasks/careplan_{planId}_y{n}` are
copied by the merge's existing `tasks` copy under the SAME id (no `m_<dup>_` rename, no duplicate; a merge run again after a failure does not
copy it a second time either: a Care Plan reminder the kept customer already holds is skipped by its id), a renewal later adds only the next
year's, on the kept customer and for the kept customer's rep; the "billing link" button (`carePlanAdmin` `portal`, keyed by the plan
id in the kept mirror); the member discount (`care-plan-discount.js` reads the kept mirror), the customer-page badge, storm priority,
the portal plan card on a moved portal link; the one-membership guard (a second sign-up with the kept card's email, or at its
address, answers 409 `already_member`); an invite Jo sent for the duplicate now opens checkout for the kept customer (and is refused 409 when the kept customer already holds a live plan); and removing
the trashed duplicate from Trash (`onLeadDeleted`) leaves the plan row, the kept mirror and the kept reminders alone (the
duplicate's own copy of the reminder goes with its subtree, as every copied row does).

**Left exactly as it was, on purpose:**

- The moved plan row keeps its own `userId` and `companyId` (no new owner, no new company: who can read it is unchanged). Visibility
  of `careplans` is the rule's `isOwner(userId)`, or a company reader of the same `companyId`.
- The duplicate's own `carePlan` mirror is not touched. It is on a trashed card (`hail-cron` skips deleted leads, the portal and the
  customer page read the kept card), and the plan's later events write the kept card only.
- A copied reminder keeps the `leadId` field it was created with (the duplicate's), as every copied task does; the copy stamps
  `mergedFromLeadId`. The next year's reminder the webhook creates carries the kept customer's id.
- The Stripe ledger row of a plan's payment names the card Stripe's metadata names (`stripe-ledger.js`, audit text only: the payment
  is keyed by the plan id and is never matched to a customer or booked).
- Plans on duplicates merged BEFORE this change stay on those duplicates. No repair script was written or run.
- The Care Plan name + street matching rules (PR #3650) and the Upgrade prompts (PR #3651) are not touched.

**Review of this round (2026-12-25).** An adversarial review found the following; each was reproduced with a failing test first.

| Finding | What was done |
|---|---|
| High: with PR #3650 the returning member is no longer refused (its lookup asks about the merged-away card, the plan now sits on the card it was merged into) | **Not fixable inside this lane**: `memberCardByNameStreet` exists only on `claude/care-plan-archived-match-179777742216594`, which this lane must not touch. Reproduced in a throwaway merge of both branches (plan moved, same sign-up: 200 and a second pending plan, where the plan left on the duplicate answers 409). Pinned for whichever PR lands second: section 14 of this round's suite runs the merge-then-re-sign-up case, and when `NAME_STREET_MAX_CARDS` (that PR's export) is in the tree it expects 409 for a one-hop and a two-hop merge, so the second PR's CI goes red until the lookup follows the trail. The fix (about ten lines: after the plan on `x.id`, follow `x.mergedInto` one trail-proven hop at a time, through trashed intermediate cards, and hand back the card that holds the plan, given under Open for Joe) and five new assertions for that PR's own suite were proven in the throwaway tree (its suite 191 to 196 passed, this suite 150 passed and 2 failed without the fix, 152 passed and 0 failed with it). |
| Medium (x2): a merge that failed after the re-point batch left the plan on the kept customer with no mirror; the re-run found nothing to settle, and copied the reminder a second time | The plan rows now move in the closing transaction (what changed, 1). A Care Plan reminder the kept customer already holds is not copied again (suite section 9). The generic re-run behaviour for every other copied subcollection doc (a prefixed `m_<dup>_` copy) is unchanged. |
| Medium (x2): a second live plan's event overwrote the single mirror (a cancellation took the badge away; a renewal flipped the billing link) | `settledMirror` (what changed, 4; suite section 10). |
| Medium (x2): an invite redeemed on a card that already holds a live plan opened a second subscription | The invite branch refuses (what changed, 6; section 11, which also covers the no-merge variant and flips the old "still redeemable" pin in section 7). |
| Low: a webhook that read the plan just before the merge moved it wrote the stale card's mirror | Followed to where the plan is now (what changed, 5; section 12, both orderings). |
| Low: "two live plans" judged on the kept mirror alone (a stale mirror hid a live plan, a live row with no mirror was one plan) | Judged on the kept customer's plan rows (what changed, 2; section 13). |
| Low (x2): the two flags a person must see (`twoLive`, `left`) reach only the callable's answer and the `customer_merges` trail row, not Find duplicates | **Left as it is** (a `docs/pro/js/dup-review.js` change needs the `?v=` bump and the boot-budget measure, and this round touches no `docs/` file). The trail row is the one place until Joe decides (Open for Joe). |

**Open for Joe** (one sentence each, nothing is blocked on them):

- Which PR carries the ten-line change in PR #3650's `memberCardByNameStreet` (so a returning member who signs up again as a merged-away card still answers 409 once both land)? The safer default: #3650, before it lands (this suite's section 14 turns red on whichever PR lands second without it). The change, which goes right after `if ((await memberPlanFor(db, x.id)).member) return x;` inside the `for (const x of cards)` loop:

  ```js
  // A customer merge moves the plan onto the card it kept (customer-merge.js, 2026-12-25): follow this card's trail, one proven hop at a time
  // (a plan merged twice sits on the last card), and hand back the card that holds the plan.
  let at = x;
  for (let hops = 0; hops < 8 && at && at.mergedInto; hops++) {
    const next = String(at.mergedInto);
    if (!(await PO.mergedInto(db, at.id, next, OWNER))) break;
    at = tenant.find((c) => c.id === next) || null;
    if (at && (await memberPlanFor(db, at.id)).member) return at;
  }
  ```

  Its suite gets four cases beside `3c`: the plan on a kept card with another name and street (409, no second plan, plan untouched), a plan merged twice (409), `mergedInto` with no trail row (not believed, 200), and a trail that sends the card to a card that holds no plan (200). The sign-up's `NAME_STREET_MAX_CARDS` export is what switches this suite's section 14 to expect them.
- Should Find duplicates say "two live Care Plans" or "a Care Plan stayed on the removed record" in its confirm and result (a `dup-review.js` change, with the `?v=` bump and boot measure), or is the `customer_merges` trail row enough?
  **Answered 2026-12-25 (Joe: "Go with all your recommended answers"): no extra note for now. No code change.**
- Should the plans on duplicates merged before this change be moved by a dry-run-first repair script (it would read `customer_merges`, as `repair-merge-leftovers.js` does), or left?
  **Answered 2026-12-25 (Joe, the same answer): no repair script yet. Left. No code change.**

**Tests.** `tests/customer-merge-careplan-2026-12-25.test.js` (node bucket), the real `handleCheckout` (the `careplans__<id>` card a
new member's sign-up creates), `handleEvent` (the webhook), `handleAdmin` (invite, billing link), `handleMergeCustomers`, the portal
view and `onLeadDeleted` over an in-memory Firestore, invented people only, no source-text assertions; 151 assertions (152 in the throwaway merge with #3650's lookup). Section 1 is the
pure rules (`carePlanMoves`, `carePlanFill`); 2 the move, the preview count, the trail row and the byte-for-byte mirror; 3 who holds a
live plan (the kept mirror wins, two live plans, an ended kept plan, an ended or pending moved plan, and two commit-time races: a
cancellation and a kept plan going live between the merge's read and its commit); 4 what never moves (another company's row, a row
with no company stamp, a kept card with no `companyId`, another company's merge, a merge with no plan); 5 the webhook after a merge
(one hop with no trail read, a plan paid after the merge, a chain, an unreadable trail, no trail, another company's trail, a forged
metadata lead); 6 the reminders; 7 the billing link, discount, badge, portal card, second sign-up and an invite; 8 removing the
duplicate from Trash; 9 a merge whose closing transaction fails and is run again (plan unmoved, then settled once, no second reminder), a plan
that is gone or changed hands or whose kept card lost its company at commit; 10 two live plans (renewal, cancellation of either plan, a stale
mirror, another customer's or company's plan in the mirror, the ordinary plan's read count); 11 the invite on a card that holds a live plan (three
ways, and the control); 12 a webhook racing the merge (both orderings); 13 the fill judged on the plan rows (pure and through the merge);
14 the contract with PR #3650's lookup. Twenty mutants of the original guards, and 25 more of the review's (the transaction move, the commit's
re-checks, the own-rows read, the reminder skip, the settle rules, the read gates, the race re-read, the invite refusal), were run against it and
every one fails it. The ordinary path was compared against the base commit: an ordinary plan's webhook events and an ordinary merge give the
same answers and the same stored documents; the one difference is a merge-trail read when a plan's Stripe metadata names a card the plan was
never on (an error path that used to be skipped without a read).

## Round 7d: the deal link follows a merge (2026-12-25, Joe: "Go with all your recommended answers")

A merge now also moves the Close Board accept link's row (`deal_accept_tokens`), so the "Deal accepted" bell, the install date, the
cancel-by date, the accepted package, the stage move and the "Check my rate" tap land on the **kept customer** and reach **his rep**.

**A live bug this closes: a second signature on a signed estimate.** Suspected from reading, then proven with the real merge, mint and
submit: `alreadySignedRefusal` answered "not signed" when `estimate.leadId !== link.leadId`. The merge moved the estimate and not the
link, so after ANY merge the homeowner of an already signed estimate could open the old link and sign again (200, a new acceptance over
the signed job). The same answer came for both kinds of link (the rep's own and the "fresh link"), and links left by merges made before
this change are still in that state, so the refusal itself had to change, not only the merge.

**What the merge moves.** `deal_accept_tokens` is in `REPOINT_COLLECTIONS`: same tenant rule as the rest (`docInTenant` on the link's
`companyId`), counted in the preview, the answer and the trail row. It writes `leadId`, `mergedFromLeadId` and `pathLeadId` (here: the
customer the link was made for; the page itself is at `deal_rooms/<uid>/<dealId>.html`, keyed by no lead). **Every status moves**: live,
accepted, expired and revoked, like portal, review and signing links. Nothing about status, expiry, prices or signing evidence is touched,
so a used or lapsed link is not revived, and the kept customer's history stays whole. `ownerUid` stays.

**One proof, one helper** (`path-owner.js` `keptDealTarget`, now `{ leadId, ownerUid, companyId }` or null):

- a link the merge moved: the server-written stamp, the kept customer live and in the link's company, his owner somebody in that company
  (a card with no `companyId` is in the company by its owner's uid, which is the company id);
- a link an older merge left on the duplicate: `room.leadId` is client-written, so the `customer_merges` trail must also say it (8 hops);
- a link with no stamp whose deal room names the same customer: null **with no read**, so a customer nobody merged has the same reads,
  writes and answers in the same order (pinned against the base commit). Unproven or unreadable is null too, never an error: the link's
  own customer and rep, as before.

| Use on the acceptance path | Whose |
| --- | --- |
| `alreadySignedRefusal` (page and submit) | the estimate check stays the link's own rep's. When the two lead ids differ and the estimate IS signed, `dealLinkSameCustomer` asks whether a merge explains it (the link's stamps, else the trail, either way round, in the company of the link, of the estimate or of either customer). Asked only then. **A trail that cannot be read, or a chain longer than 8 hops, stops the signature** (500, "try again", link still live) instead of allowing it |
| `acceptanceEstimate`, `tierOffered` | the link's own rep's estimate. With no estimate named: the primary of the customer the link was **made for**, never the kept customer's (another job) |
| `staleDealPrice` | refused as before; the money due at signing is quoted by the kept customer |
| packet photos | the link's own rep (unchanged) |
| `portalUrlForLead` | the kept customer's links: the link's own rep's first, then the kept rep's |
| "Deal accepted" bell, `fillLeadInstallDate` (still only when no date is set), cancel-by, clause refs, `spineAfterDealAccept` | kept customer, kept rep |
| `applyAcceptedTier` / `planAcceptedTier` | the lead check is the kept rep's, the estimate check the link's own rep's (`estimateOwnerUid`) |
| `recordPrequalStarted`, `notifyDealView` | kept customer, kept rep |

On a merged deal the acceptance also writes, in the same transaction, what the deal room is missing: the kept customer (a room with no
company stays on the duplicate; a room the rep has since put on a third customer stays there) and the estimate used. If nobody can name the estimate (none on the deal, the first customer has none or
is gone from a merge that never noted it), `noEstimateAfterMerge` stops the price lock and the deposit draft from falling back to the kept customer's own primary estimate:
the package is recorded on the customer only and the rep is told the price was not locked.

A link made **after** a merge on a deal the merge moved (`createDealAcceptToken`, `estimate-send.js` fresh link) carries
`mergedFromLeadId` when the trail confirms it; without that every new link would send everything to the old rep again. It also carries
`pathLeadId`, the customer the deal was made for (the merge stamps it on `deal_rooms` too; the trail has to agree), or `originUnproven`
when nobody can say, and then no estimate is guessed. The packages offered are filtered by that same estimate.

**Lead clean-up.** `onLeadDeleted` never touched deal links. Removing the duplicate from Trash leaves the moved link working on the kept
customer; deleting the kept customer gives a moved link the same fate as a customer's own link. Pinned through the real trigger.

**Tests.** `tests/customer-merge-deal-link-2026-12-25.test.js` (node bucket), 137 checks, real handlers, no source-text assertions; 74 of
them fail on the code before this change. 41 mutants, 40 killed; the survivor is equivalent (the first of two strict trail reads made
lenient: the second reads the same collection and still throws). In `customer-merge-keeps-paths-2026-12-17.test.js` section 33 the
deal-room cases now run twice, on a link an older merge left (every old answer kept) and on a moved link (three unreadable-trail cases go
to the kept rep, by the company stamp, like the other links; a chain of 9 is followed).

**Second review (same day).** Each reproduced with a failing test first, then fixed:

- *An older estimate with no `companyId`, kept customer owned by another rep:* the package reached it but the price lock and the deposit
  draft still answered `estimate_other_tenant`, so the price was not locked, no deposit was drafted and a second link could sign it again.
  The link's proven `estimateOwnerUid` now travels in the spine's meta to `signed-price.js` and `deposit-draft.js`. The later "Use it" tap
  on a line-item estimate has no link, so there the maker is proven by his `users` record.
- *The second signature, still open* when the link names the rep's own uid and the estimate names no company (or the rep has left), and past
  8 hops. The company of either customer is asked too, and a chain too long to follow is "could not check", not "not merged".
- *A kept card with no `companyId`* got nothing at all: no date, cancel-by, package or stage, and the bell went to the old rep.
- *A deal with no estimate:* the mint filtered packages by the kept customer's estimate while the acceptance used the first customer's
  (offered, then refused); a link sent again after two merges landed on the MIDDLE customer's estimate, re-priced and locked it; and once the
  duplicate left Trash the estimate was lost. The mint and the acceptance now share `dealFirstEstimateId`, and the merge notes the
  duplicate's primary on the trail (`customer_merges.dupPrimaryEstimateId`).
- *A deal room on a third customer* was pulled back and stamped with a merge that never happened. It now stays, and the acceptance still
  bills the deal's own estimate.
- *Found while fixing:* when the kept rep cannot be proven, or the kept customer is in Trash, the package is not applied, yet the estimate's
  OLD price was locked as signed and billed ($12,000 for an accepted $16,000). Now nothing is locked or drafted and the bell says so. And
  the "price not locked" flag was put on the kept customer's own primary estimate; it goes only on the estimate the signature is about.

The suite is now 231 checks (sections 12 to 17 are new); 37 mutants of the new guards, all killed.

**Third review (same day): the rep's OWN uid as the company.** The CRM's normal writers save `companyId: claims.companyId || uid`, so a row a
rep saved before his claims had loaded carries his own uid as its company. The merge read that as another company and left the row on the
duplicate, on merges made today, same rep or not: the package never reached the estimate ($12,000 stayed for an accepted $16,000), nothing
was locked or drafted, and a second link took a second signature. The merge now treats such a row like one with no company: it moves only when the maker's
`users` record (or the kept customer himself) puts him in this company (`leftoverVerdict`, so his photos, notes, call taps and texts move too),
an unreadable record stops the merge, and the price lock, the deposit draft and "Use it" accept that shape for the same proven maker. Nothing
is restamped. A row in a third uid's or another company's name still stays. The suite is now 266 checks; 9 mutants, 8 killed, the survivor
equivalent (the "Use it" company test, repeated by the price lock and the deposit draft).

**Fourth review (same day): the rep's own deal rooms.** Once the estimate moved and a deal room with no company, or in the rep's own uid, did
not, two links made after the merge on two such rooms for one estimate were **both accepted** (200 and 200): the first landed on the trashed
duplicate and never reached the estimate, so nothing refused the second. Fixed twice over. `deal_rooms` is in `LEFTOVER_CREATOR`, so the merge
moves the rep's rooms on the same maker's proof as his estimates (Joe, 2026-12-20: "Move everything that rep created"). For a room an older merge
left behind, `keptDealTarget` takes the customer the deal's estimate names (the acceptance has read it already) and believes it on the server's
merge trail only. No read is added for a customer nobody merged (section 11 still pins it). Section 18 runs every mix of room company, estimate company,
kept rep and old or new merge: the first link lands on the kept customer at $16,000, the second answers 410.

**Merging main in (2026-12-25/26).** #3624 (one live contract per estimate) and #3633 (phone pushes when a customer acts) landed on the same
code. Section 19 shows an acceptance on a merged customer closes that estimate's other open contracts only. #3633's pushes were called with the
link's first rep, so once that rep had left the company nobody's phone was told, although the bell reached the kept rep; and its three new
"they opened it" alerts (estimate page, e-sign page, HTML report) did not pass the merge stamp, so a moved link's open was not recorded at all.
Each now passes the kept rep, or the stamp. `tests/customer-action-push-2026-12-22.test.js` section 9: 10 of 11 checks failed before.

**Merging main in (2026-12-29).** Main now names the customer's current rep on the portal and in the share preview (`portal-rep.js`) and shows
the whole company's shared photos, so this branch's own versions of both were taken out; sections 30 and 33 of
`tests/customer-merge-keeps-paths-2026-12-17.test.js` state main's rule. An accepted install date is now a request on the kept customer, never
his scheduled date. A fresh link is now made by the same function as the first one, so it names the customer's company. Three things broke only
on a merged customer and are fixed (section 20 of `tests/customer-merge-deal-link-2026-12-25.test.js`, each failing before):
- Accepting with an add-on was refused as "your rep changed this estimate". The estimate is checked against the link's rep, the customer
  against the kept rep.
- A question or change request rang the kept rep's bell, but nobody's phone once the link's first rep had left the company.
- The owner could not send a teammate's moved deal again when that deal named only the teammate, or no company.

The price floor main checks when a quote is sent (#3820, `quote-floor.js`) is judged on the estimate the deal was made for, never on the kept
customer's own (section 20).

Limit: a link made *after* a merge between two reps offers no add-ons (`addOnsBlocked` at mint), as for any customer held by somebody else.
A question sent from a link an older merge left behind is refused with "not available on this link"; accepting on it still works.

**Limits.**
- **Cross-rep merges from before 2026-12-20** left the other rep's unstamped estimate on the duplicate. The deal lands on the kept customer,
  but that estimate is not priced, locked or billed, and the kept rep gets the "price was not locked" bell (pinned). It is not reached across
  on purpose: the row would then be the kept customer's bill while it still sits on a trashed card. `scripts/repair-merge-leftovers.js`
  is what moves such rows; it is **not** to be run without Joe's word. *Update 2026-12-25 (third review): the same holds for an estimate saved
  with the rep's own uid as its company, on any merge made before this ships.*
- **The final invoice.** When the job is finished, `decideFinalDraft` (`deposit-draft-logic.js`) still answers `no_estimate` for another rep's estimate with
  no company, or with his own uid, on a kept customer: it is not told who the proven maker is. Nothing wrong is billed; no final draft is
  made and the rep makes the invoice by hand. True since the 2026-12-20 merges for rows with no company.
- **Other linked rows in the rep's own uid** (an invoice, appointment or expense saved before his claims had loaded) still stay on the
  duplicate: only the collections in `LEFTOVER_CREATOR` have the maker's proof (deal rooms joined it in the fourth review).
- A deal with no estimate, moved twice before this shipped and sent again: nobody can say whose estimate it was, so the package is recorded
  on the customer only. If it is moved a third time first, the stamp names the second customer, the earliest one known. The same holds for
  a duplicate merged before the trail noted its estimate and since removed from Trash.
- A deal room an **older** merge left on the duplicate stays there until somebody accepts it: the acceptance then follows the deal's own
  estimate to the kept customer. A "Check my rate" tap or a view of that page before then still goes to the first rep, and a deal there that names no
  estimate has nothing to follow.
- A merge that commits between the homeowner's read and his submit is settled by the trail, like an older link.

## Checks left on purpose

- `createEsignEnvelope`: a fresh envelope for the lead it is created on.
- `handlers/photo.js` `signImageUrl`: checks the uid segment only, so the merge
  never broke it.
- `lead-artifact-paths` reaping, `member-storage-move`, `deal_rooms` and
  `pdf-renders/` paths: keyed by something other than the lead id, or a clean-up
  rule, not a readability check.
- `classifyLeadPdfPath` for `docs/<uid>/<lead>_…`: still requires the uid segment to equal the
  kept lead's `userId` for the customer's OWN id, as before. For a merged-in owner the compare
  moved to a tenant check on the folder's uid, so Send for review on a PDF the OTHER rep uploaded
  and the owner certifying a paper copy that rep uploaded now work (Resolved 2026-12-20, above).
- `estimate-view-alert.js` `recordEstimateView`: its owner check now also admits a link a merge
  moved to a customer another rep of the company owns (Resolved 2026-12-20, above); the review
  link, signing link and portal pass their token's `mergedFromLeadId` and `companyId`. The deal
  room is not one of them. *Update 2026-12-25: still true of that owner check; the deal room's view alert now asks the merge trail
  itself (`path-owner.js` `keptDealTarget`, round 7c) and hands this module the kept customer and its owner. Since round 7d a deal link the merge moved is proven by its stamp and company.*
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
5. **`job_events` markers with a null `companyId` (review, 2026-12-23).** A customer with no `companyId` writes its markers
   (`contract_signed`, `deal_accepted`) with `companyId: null` and no owner field, so nothing proves them and the merge leaves them on
   the duplicate. The kept customer then has no such marker, and the pay-agreement gate (`stripe.js` `hasSignEvent`) refuses a payment
   link until an estimate fallback applies. Moving them would rest on the leadId alone (a lead id freed and created again by another
   company would carry the old company's markers), the same fail-closed reason the owner-only links need a proven owner. **Left as is.**
   Option: move a null-company marker when both customers have no `companyId`, accepting that risk.
6. **Secure-document-link alerts after a cross-rep merge (review, 2026-12-23).** Round 7b pointed the portal link's alerts (and the
   estimate "viewed" alert) at the kept customer's owner. Three alerts about a moved `report_share_tokens` link still go to the token's
   `ownerUid`, the rep who no longer owns the customer: the `doc_link_lock` bell (`doc-link-serve.js` `bellLocked`), the follow-up
   reminder and bell (`doc-link-followup.js`) and the "viewing now" bell (`doc-link-ping.js` `readingNow`; the first-open alert already
   uses the lead's owner). The fix is `PO.keptOwnerForRequest` at those three sites. **Left as is** because they are not portal links
   and the decision named the portal, send-for-review, certify and viewed alerts. Say if the three should follow the kept owner too.
   **Resolved 2026-12-25 (Joe: "Go with all your recommended answers"): yes, built in round 7c** (with the deal room's view alert and
   the proof it needs, below).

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
separators, a stamp that is not a lead id); section 24 the sweep script's "no surviving keeper" list; section 26 the three cross-rep flows (2026-12-20): Send for review and certify on rep B's files (both delete orders, a two-hop chain, the refusals that must stay: a uid nobody in the company, a uid outside the id alphabet, another company's uid or user, an unreadable users document, a forged claim, a foreign trail row, the customer's own id, a rep or another company's manager, a kept customer with no companyId, and for a certified paper copy a claimed file under another customer's folder, a documents/ path or a path one folder deeper), and the viewed alerts through the real review, signing and portal handlers plus the alert module on its own (company stamp, no company with and without a trail, another company's customer). Section 27 (2026-12-20) makes every row with the real code (`createSignRequest`, `createEstimateReviewLink`, `createEsignEnvelope` / `saveEsignFields` / `sendEsignEnvelope`, `writePortalToken`): a team company and an older solo account, the preview, both delete orders, a two-hop chain, the viewed alert, who proves a row (the lead's owner, the company id, a user of the company), twelve rows that must stay put, a lead id freed and created again by another company, a rep who left, and an unreadable users record that stops the merge before any write. Section 28 (2026-12-20, second review) signs a moved real signing link through the real `createSignRequest` and `submitSignature`: who is told and whose lead is stamped, both directions, a chain, the duplicate removed first, the failed-save and failed-stamp fallbacks, and five cases that keep the old behaviour. Sections 29 and 30 (third review) are the moved e-sign envelope's bells and the moved portal link's gallery. Section 31 (Round 7b, 2026-12-20) is the homeowner's seven actions on a moved portal link, through the real handlers: who is told on a moved link, a chain, an unmerged link, the kept customer's own link and four kinds of unproven stamp, plus the helper on its own.

## 2026-12-31: photos the customer sent themselves, after a merge

Since #3905 every photo on the customer's page opens through `/portal-file/`, which believed a photo the customer sent only when its
file sat in `homeowner-uploads/<the photo's rep>/<this customer>/`. A merge re-points the record and leaves the file where it is, so
those photos were "not found" on the kept customer's page. The same happened to a new photo sent on a link the merge had moved to
another rep's customer: it is filed under the kept rep and stored under the link's own.

`portal-files.js` `uploadIsOurs` now also accepts the folder of a customer the server's merge trail (`customer_merges`) says went into
this one, under the photo's rep, the link's rep or somebody in this company. The folder is read from `path`, which only the server
writes on these photos. Everything else is still a 404. Tests: `tests/portal-files-2026-12-30.test.js` section 4b.

## 2026-12-31: one signature for one piece of work, after a merge

Main's #3906 (`functions/signed-work.js`) refuses a second signature for the same kind of work on the same customer. It asks about the
customer the deal link names. A link left by a merge made before 2026-12-25 still names the duplicate, where nothing is signed, so it
could take a second signature that lands on the kept customer.

- `deal-acceptance.js` `dealRefusal` now asks about the customer the acceptance lands on (`path-owner.js` `keptDealTarget`: proven by
  `customer_merges`, else the link's own customer as before).
- After an acceptance, the clean-up that closes other open signing requests for the same work reads both reps' records, not only the
  kept rep's, so papers the other rep saved with no company close too.
- If the kept customer cannot be read, nothing is signed and the link stays live to try again. Before #3906 the acceptance went through.

Gutters after a roof, work marked as separate and another company's records still refuse nobody.
Tests: `tests/customer-merge-deal-link-2026-12-25.test.js` section 3b.
