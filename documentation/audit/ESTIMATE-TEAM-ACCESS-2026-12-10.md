# Estimate team access: owner and managers can (2026-12-10)

**Result.** A company owner (`company_admin`) and a manager can now edit, assign,
archive and send ANY estimate in their own company. Reps still change only their
own; a viewer changes none. Before this the `/estimates` update rule and every
e-sign handler admitted only the creator, so an owner or manager who opened a
rep's estimate got "Missing or insufficient permissions" on Save, Assign and
Archive, and "Not your estimate" on Send for signature. Nothing ran against
production: see "Not checked".

## The owner's decision, in his words

Chosen from a multiple-choice question on 2026-12-10: **"Owner and managers can"**
— the company owner and managers can edit, assign, archive and send any estimate
in their company. Reps still only change their own. It changes a security rule,
so it has its own tests and its own pull request.

## Who can do what, after

"Company" means the caller's `companyId` claim equals the record's `companyId`,
both non-empty. A record with no `companyId` (legacy) stays creator-only.

| Action on an estimate | Creator (rep) | Other rep | Viewer | Manager | Company owner | Other company's staff | Solo owner | Platform admin |
|---|---|---|---|---|---|---|---|---|
| Read | yes | no | company (read-only) | company | company | no | own | yes |
| Edit, rename, share flag | yes | no | no | company | company | no | own | yes |
| Assign to a customer | yes | no | no | company, onto a customer of the same company only | same | no | own | yes |
| Archive / restore (a soft delete, an update) | yes | no | no | company | company | no | own | yes |
| Duplicate (the copy is the caller's own) | yes | no | no | company | company | no | own | n/a |
| Hard delete | yes | no | no | no | no | no | own | yes |
| Change `userId`, `companyId`, `createdBy`, `createdAt`, view stamps, `signedPrice` | no | no | no | no | no | no | no | yes (as before) |
| Change the signing state the server mirrors (`signatureStatus`, `signatureProvider`, `signatureEnvelopeId`, `signatureUpdatedAt`, `signedAt`) | yes (as before) | no | no | no | no | no | own (as before) | yes (as before) |
| Send for signature (needs the estimate AND its customer) | yes | no | no | company | company | no | own | no (as before) |
| Fill / send / resend / void an uploaded-PDF envelope | its sender | no | no | company | company | no | own | no (as before) |
| Deal-room link (Send to homeowner, Sign on this phone) for the caller's own deal | yes | n/a | no | own estimate only | own estimate only | no | own | as before |
| ... on a same-company teammate's estimate | n/a | refused with a message | no | refused with a message | refused with a message | no | n/a | refused with a message |

## What changed

- **`firestore.rules`, `/estimates` update.** The creator branch is as before. A
  second branch, `estimateStaffEdit()`, admits a `company_admin` / `manager` of the
  estimate's company. The same frozen list (`userId`, `companyId`, `createdBy`,
  `createdAt`, `viewedAt`, `viewCount`, `lastViewedAt`, `lastViewedVia`,
  `signedPrice`) binds every writer, so a manager's edit never takes ownership.
  A staff writer who changes `leadId` may point it only at a customer of the
  estimate's own company (string id, no `/`, the lead's `companyId` equals the
  estimate's; unassigning is free). The signing state the server mirrors onto the
  estimate (`signatureStatus`, `signatureProvider`, `signatureEnvelopeId`,
  `signatureUpdatedAt`, `signedAt`) is read-only for staff: no client writes it
  (Duplicate strips it), and a manager who could set it would fake "signed" or cut
  the real contract off the estimate. The creator branch is not touched, so a
  creator still writes those fields exactly as before. Hard delete, create and
  read are unchanged.
  The helper lives at the end of the estimates `match` block, away from the
  shared helpers at the top of the file. The `allow update` line keeps its place
  and its original shape (`isOwner(...) && notViewer()` first, one `didNotChange`
  list, `|| isAdmin()` last), because existing suites read the block by position
  (`tests/smoke/estimates.test.js`: 2400 characters from `match /estimates/`) and by
  that shape (`tests/smoke/estimates.test.js`, `tests/portal-estimate-share-gate.test.js`:
  a lazy regex from the first `allow update: if (isOwner(`). A first draft that put
  `didNotChange` ahead of the owner test passed the new suite and failed those
  pins; the lesson is to run the whole smoke test and the node bucket after any
  reshaping of a rule block, not only the rules suites. The leads block is not
  touched.
- **`functions/esign-envelope.js`.** Every `est.userId` / `lead.userId` /
  `env.ownerUid` comparison keeps its own `!== uid` test and adds `&&
  !ESL.staffOfRecord(token, record)`: the owner, or a `company_admin` /
  `manager` of the record's company. `staffOfRecord` is defined once in
  `portal-authz.js` and re-exported by `esign-logic.js` (the way `cleanLabel`
  is) so the many test harnesses that load the real `esign-logic` get it. The
  comparisons are spelled out rather than wrapped in a second helper because a
  smoke pin (`tests/smoke/functions.test.js`, "verifies caller owns the estimate
  AND the customer before sending") reads `est.userId !== uid` ... `lead.userId
  !== uid` in the source. `sendEstimateEnvelope`
  judges the estimate and the customer separately. The envelope's `ownerUid` and
  audit `by` name the sender; the estimate keeps its owner. A re-send by anyone
  authorised voids the previous envelope of the same `estimateId`, so one live
  contract per estimate holds across senders. `canManageLead` (portal links) is
  untouched: it stays `company_admin` only, a different decision (it is why
  `staffOfRecord` is a second helper beside it and not a widening of it). The
  three fail-closed pre-send checks in front of a contract
  (`docEvidenceFoundation`, `docClauseSetV1`, `docAtticAckV1`) are feature flags
  read per person; they now apply when EITHER the sender OR the record's owner
  has the flag on (`gateOnFor`), so a manager whose own flags are off cannot send
  what the rep would have been stopped on. The same sender reads once, as before.
- **`functions/deal-acceptance.js`, `createDealAcceptToken`** (found in the review
  round). The builder's other two send buttons go through the Close Board. A
  manager's deal room is the manager's own (deal reads, creates and updates are
  owner-only), and a link is bound only to an estimate the deal's owner made, so
  for a manager on a rep's estimate the handler minted a link with no estimate on
  it: no price check at acceptance, and the accepted package never reaching the
  rep's estimate. It now refuses that one case, `failed-precondition`, with a
  message that names Send for Signature; the client shows it as a toast. Every
  other case is as before (another company's estimate, a deleted one, none, a
  legacy one with no `companyId`, "Not your deal", a viewer, the platform admin).
  Making these two buttons really work for a manager means deciding who owns the
  accepted deal; that is the question for Jo below.
- **Client: no shipped file changed.** Reading every save path (V2 builder,
  classic, job templates, the update branch of `_saveEstimate`, assign, archive,
  duplicate) found nothing that stamps ownership on an edit or gates on "mine".
  Viewers' buttons are already hidden by `role-gate.js`, a manager already loads
  the whole company's estimates, and nothing hard-deletes an estimate. So no
  `?v=` bump and no boot-budget cost. `tests/estimate-team-access-client-2026-12-10.test.js`
  pins it on the real code.
- **`functions/FUNCTIONS_INDEX.md`**: the two entries that said owner-only, and
  the new refusal on `createDealAcceptToken`.

## Rule cost

Measured on the Firestore emulator with a ~130-field estimate, by padding the
update condition with a filler of known cost until the 1000-expression limit hit.
Expressions used by the whole request: creator edit 86 before, 87 after; manager
or owner edit 153 (134 before the signing-state freeze); manager re-assign (reads
the customer) 191 (172 before it). The limit is 1000. The rules file uploads at
144406 of 262144 bytes.

## Tested

- `tests/firestore-rules.estimate-team-access-2026-12-10.test.js` (emulator, 143
  checks, in CI's `firestore-rules` job): every role above on edit, assign (own
  company, other company, missing, legacy, non-string, path-shaped and over-long
  ids), archive, restore, hard delete, read, create (a spoofed `companyId` is
  still refused), each frozen field for manager and owner, legacy estimates,
  empty-string claims, a numeric company claim, an anonymous-provider token with
  manager claims, a 128- and a 129-character customer id, the five server-written
  signing fields, and the cost. Run against the old rule first: 22 red, all of
  them the new staff cases; the signing-state checks were added later and watched
  failing against the unfrozen rule (20 red). Eight single-condition mutants of the
  rule were run and all killed. The path-shaped and non-string `leadId` filters
  stay as defence in depth: the rules engine refuses those values itself, so no
  test can tell the filter from its absence.
- `tests/esign-team-access-2026-12-10.test.js` (233 checks): every e-sign handler
  by every role, the estimate and customer judged separately, legacy records,
  solo owners, supersede across senders, a forged `signatureEnvelopeId`, the
  refusals that must not move for a manager (Kentucky insurance, signer email on
  the customer's record, price, customer, already signed, rate limits, upload
  prefix, viewer guard), the three per-person pre-send flags for a manager and the
  owner (red first: 13), a completed contract is never voided by a re-send, an
  uploaded-PDF envelope is never voided by a forged `signatureEnvelopeId`, a
  platform admin carrying the company's claim is not staff, and a manager-sent
  contract signed end to end. Old handlers first: 58 red, all staff-allow cases.
  Ten mutants of the handler and helper were run and all killed.
- `tests/deal-link-team-estimate-2026-12-10.test.js` (15 checks, in the node
  bucket): the manager's and the owner's deal link on a rep's estimate is refused
  with a message and mints nothing (red first: 4); every other case is unchanged.
  Four mutants killed.
- `tests/estimate-team-access-client-2026-12-10.test.js` (21 checks, mutation
  checked).
- Existing suites re-run green: `firestore-rules.test.js`, `.cross-tenant`,
  `.os-team`, `.supplements-company`, and every test that loads the e-sign
  handlers, `esign-logic` or `portal-authz`.

## Not checked

- **Nothing ran against production**: no deploy, no real Auth tokens, no deployed
  functions, no production data. Custom claims in tests are hand-built; the claim
  names and shapes come from `handlers/provisioning.js` and the existing rules.
- Locally the emulator is firebase-tools 15; CI pins 13. Same rules engine
  semantics for what is used here, but CI is the first run on 13.
- Two Playwright-based tests (`esign-setup-void`, `pro-demo-zero-network`) cannot
  run in this sandbox (no browser); they do not touch this change.
- Other send paths were not audited or changed: `createEstimateReviewLink`
  (`estimate-send.js`, already open to company staff through `canShareLeadDoc`),
  remote and in-person signing. Only the e-sign envelope handlers were asked for.
  The deal-room link is the one exception, and only to refuse plainly (see What
  changed). `createDealAcceptToken` was run against the real handler for a manager
  on a rep's estimate: it did not say "Not your deal" (that needs the rep's own
  deal room, which a manager's client never holds); it minted the half-bound link
  described above.
- The client toast for the new deal-link refusal was not seen in a browser; the
  client path (`getDealAcceptLink`) reads `failed-precondition` and shows the
  server's message, and that is pinned only through the existing code, not run.

## Known and unchanged

- The **creator** branch has never checked `leadId`: a rep can point their own
  estimate at another company's customer. The send paths refuse it ("Not your
  customer"). The rules suite pins this as `KNOWN GAP (unchanged)`; closing it is
  a separate call.
- A manager-sent envelope is owned by the manager (`ownerUid`): the "signed" bell
  goes to the manager, `esign_envelopes` reads and the customer's Documents list
  are owner-scoped, so the estimate's own rep does not see it there (the estimate
  row mirrors its status). The rep cannot void it either, but a re-send voids it.
  The sender owning the envelope is the design the rest of the handler relies on
  (storage prefix, audit, notifications); notifying the estimate's owner as well
  would touch eight notification call sites (signed, declined, needs attention,
  reminders), so it is left as a question.
- **No record of who edited, assigned or archived a rep's estimate.** Staff can
  now reprice, reassign and archive any company estimate, and the write carries no
  actor: the update path writes `{...data, updatedAt}`, archive writes
  `{deleted, deletedAt}`, assign writes `{leadId, addr, owner, updatedAt}`, and
  there is no `estimates` audit trigger (`audit-triggers.js` records a diff with no
  actor, and not for estimates). Only SENDING is traceable (the envelope's
  `ownerUid` and audit `by`). Closing it needs one of two things, neither small:
  a stamp (`updatedBy` / `deletedBy`) at every client write site plus a rule that
  requires it (several sites in files another pull request is rewriting, one of
  them a start-up file with 514 bytes of room, and a rule that demands a stamp
  denies any site that forgets it), or an always-on Firestore trigger with auth
  context that logs a staff write (a new deployed function whose event shape could
  not be checked here). Left for Jo's call.

## Questions for Jo

1. When a manager sends a rep's estimate, should the rep also get the "signed"
   bell and see the envelope in the customer's Documents list? (Today only the
   sender does.)
2. Should the creator branch get the same customer check the staff branch has?
3. Should the other send paths listed under "Not checked" follow the same rule?
4. Should the two deal-room buttons (Send to homeowner, Sign on this phone) work
   for a manager on a rep's estimate? Today they refuse with a message. Making
   them work means the accepted deal, its price check and the package that lands
   on the estimate must follow the estimate's owner or the sender, and the
   homeowner-accept code reads the owner in about six places: a bigger change to
   a money path.
5. Do you want a trail of who changed a rep's estimate (see "Known and unchanged")?
   The cheap form is a stamp on the writes; the other is a logging function.

## Review round (2026-12-10)

Two independent reviews (security; regression and gates) read the first build.
How each finding above "nit" was handled:

| Finding | What I found | Outcome |
|---|---|---|
| Pre-send check flags read the caller's own flags | Real, shown against the real handlers: a manager with flags off sent a blank-address contract the rep was refused | Fixed (`gateOnFor`), 13 red then green, mutants killed |
| No actor on staff edits, assigns, archives | Real; no code path small enough here | Documented, question 5 |
| Supersede guards and "platform admin with a company claim" undefended | Production code was right; tests were missing | Three cases added, mutants killed |
| Rules suite leaves claim conditions undefended | Real gaps in the tests | Checks added, mutants killed; two `leadId` filters are unreachable by test and kept as defence in depth |
| Server-mirrored signing fields not frozen for staff | Real | Fixed for staff only (20 red then green); the creator is unchanged |
| Creator branch has no customer check | Known, pre-existing, pinned `KNOWN GAP` | Not changed: it is a new limit on every rep, and the obvious shape (the staff branch's test, the lead's `companyId` equals the claim) would block a rep whose own customer is a legacy record with no `companyId`; the safe shape is "the lead's owner, or the same company", as `dealLeadOk` does for deal rooms. Its own change and Jo's OK |
| Deal-room links "refuse a manager with Not your deal" | Not as stated (that needs the rep's own deal room); the real result was a half-bound link | Refused plainly instead, 4 red then green, question 4 |
| Manager-owned envelope: the rep gets no bell or Documents copy | Real, by design | Left as a question (1) |
| Two overlapping staff helpers in `portal-authz.js` | The reason is already in the comment above `staffOfRecord` | No change |
| Test counts in this note | 207 should have been 202 | Corrected; the suite now has 233 checks |
