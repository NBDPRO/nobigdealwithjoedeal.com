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
| Send for signature (needs the estimate AND its customer) | yes | no | no | company | company | no | own | no (as before) |
| Fill / send / resend / void an uploaded-PDF envelope | its sender | no | no | company | company | no | own | no (as before) |

## What changed

- **`firestore.rules`, `/estimates` update.** The creator branch is as before. A
  second branch, `estimateStaffEdit()`, admits a `company_admin` / `manager` of the
  estimate's company. The same frozen list (`userId`, `companyId`, `createdBy`,
  `createdAt`, `viewedAt`, `viewCount`, `lastViewedAt`, `lastViewedVia`,
  `signedPrice`) binds every writer, so a manager's edit never takes ownership.
  A staff writer who changes `leadId` may point it only at a customer of the
  estimate's own company (string id, no `/`, the lead's `companyId` equals the
  estimate's; unassigning is free). Hard delete, create and read are unchanged.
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
  untouched: it stays `company_admin` only, a different decision.
- **Client: no shipped file changed.** Reading every save path (V2 builder,
  classic, job templates, the update branch of `_saveEstimate`, assign, archive,
  duplicate) found nothing that stamps ownership on an edit or gates on "mine".
  Viewers' buttons are already hidden by `role-gate.js`, a manager already loads
  the whole company's estimates, and nothing hard-deletes an estimate. So no
  `?v=` bump and no boot-budget cost. `tests/estimate-team-access-client-2026-12-10.test.js`
  pins it on the real code.
- **`functions/FUNCTIONS_INDEX.md`**: the two entries that said owner-only.

## Rule cost

Measured on the Firestore emulator with a ~130-field estimate, by padding the
update condition with a filler of known cost until the 1000-expression limit hit.
Expressions used by the whole request: creator edit 86 before, 87 after; manager
or owner edit 134; manager re-assign (reads the customer) 172. The limit is 1000.

## Tested

- `tests/firestore-rules.estimate-team-access-2026-12-10.test.js` (emulator, 107
  checks, in CI's `firestore-rules` job): every role above on edit, assign (own
  company, other company, missing, legacy, non-string, path-shaped and over-long
  ids), archive, restore, hard delete, read, create (a spoofed `companyId` is
  still refused), each frozen field for manager and owner, legacy estimates,
  empty-string claims, and the cost. Run against the old rule first: 22 red, all
  of them the new staff cases.
- `tests/esign-team-access-2026-12-10.test.js` (207 checks): every e-sign handler
  by every role, the estimate and customer judged separately, legacy records,
  solo owners, supersede across senders, a forged `signatureEnvelopeId`, the
  refusals that must not move for a manager (Kentucky insurance, signer email on
  the customer's record, price, customer, already signed, rate limits, upload
  prefix, viewer guard), and a manager-sent contract signed end to end. Old
  handlers first: 58 red, all staff-allow cases.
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
  (`estimate-send.js`), `createDealAcceptToken` (deal room, keyed by `userId`),
  remote and in-person signing. Only the e-sign envelope handlers were asked for.

## Known and unchanged

- The **creator** branch has never checked `leadId`: a rep can point their own
  estimate at another company's customer. The send paths refuse it ("Not your
  customer"). The rules suite pins this as `KNOWN GAP (unchanged)`; closing it is
  a separate call.
- A manager-sent envelope is owned by the manager (`ownerUid`): the "signed" bell
  goes to the manager, `esign_envelopes` reads and the customer's Documents list
  are owner-scoped, so the estimate's own rep does not see it there (the estimate
  row mirrors its status). The rep cannot void it either, but a re-send voids it.

## Questions for Jo

1. When a manager sends a rep's estimate, should the rep also get the "signed"
   bell and see the envelope in the customer's Documents list? (Today only the
   sender does.)
2. Should the creator branch get the same customer check the staff branch has?
3. Should the other send paths listed under "Not checked" follow the same rule?
