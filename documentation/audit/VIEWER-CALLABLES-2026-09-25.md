# Cloud Functions refuse a viewer's writes, sends, mints and orders (2026-09-25)

**Result.** Every exported callable and HTTP function (124) now has a recorded
verdict for the `viewer` role, and the 29 that create, update or delete tenant
data, send to a homeowner or third party, mint a token or link, place a paid
order, or bill a vendor for a call whose only use is a write a viewer cannot
finish refuse a viewer first, through one shared guard. Branch
`fix/viewer-callables` (#1780). This closes the first "Left open" item of
[ROLE-TIGHTENING-2026-09-25](ROLE-TIGHTENING-2026-09-25.md) (#1776).

> **Update 2026-09-25 (review fixup of #1780).** The review approved the
> first push and raised five minor points; each was reproduced first.
> (1) Three of the seven "paid reads" left open had no read use a viewer is
> offered: `previewAiPersona`, `extractReceiptData` and `resolveAddress`.
> They now refuse a viewer (26 → 29 refused, 7 → 4 paid reads open). The
> transcript-only branch of `transcribeVoiceMemo` was missing from the
> paid-reads list and is now named there.
> (2) Account erasure is the one path left by which a viewer deletes rows.
> Left open is now explicit about that. It stays Jo's call (see Left open).
> (3) `getConnectStatus` writes a server-derived Stripe mirror, so the "Read"
> group is now described as "writes nothing the caller supplies". The
> verdict is unchanged.
> (4) Merge-order conflicts with the other open PRs are expected. No other
> open PR adds an export.
> (5) Section B only proves "past the guard" for other roles, so the new
> section B3 runs seven Firestore-only handlers to completion for a
> sales_rep and a solo operator (121 checks, was 91). Details are in the
> sections below.

> **Update 2026-09-27 (landing #1780 on a moved main).** Thursday (#1783,
> #1787) added four exports while this PR waited, so the section C sweep went
> red with them unclassified (128 exports now). Verdicts, read from
> `functions/integrations/thursday.js`: `thursdayWebhook` and
> `thursdayCallerLookup` are **public** (Bland's signed webhook; Bland's
> bearer-token lookup, no signed-in user); `getThursdayRecording` is **read**
> (streams a saved recording, writes nothing); `thursdayCallAction` is
> **already** refused: its `loadCallForCaller({ write: true })` throws
> `permission-denied` 'Your role is view-only.' for a viewer before any write,
> and `tests/thursday-pipeline.integration.test.js` asserts it. #1801 (KY
> contracts) changed `createStripePaymentLink`; its view-only refusal still
> runs before the new Kentucky pay-link hold and before any Stripe call.

> **Update 2026-12-16 (plan checkout is for the owner, a company_admin and a
> platform admin only).** The "Left open" line below that said
> `createCheckoutSession`, `createCustomerPortalSession` and
> `createStripePaymentLink` "admit any non-viewer member of the tenant" is out
> of date for two of the three. The portal was tightened on 2026-10-06 (R3
> review, Jo) and refuses everyone but the owner, a company_admin and a
> platform admin (`billingPortalRefusal`, `functions/shared.js`). Jo decided on
> 2026-12-16 that plan checkout follows the portal, so `createCheckoutSession`
> now runs the same `billingPortalRefusal` right after the viewer refusal,
> reading `companies/{companyId}.ownerId` the way the portal does. A
> sales_rep, manager or member gets the portal's own 403
> (`billing-owner-only`, "Only the company owner or an admin can manage
> billing") and no Stripe call is made. The Billing tab no longer shows them an
> Upgrade button; it says "Ask the owner or an admin to change the plan."
> instead (`docs/pro/js/dashboard-billing-tab.js`). The viewer refusal, the 409
> live-subscription guard, and the owner, company_admin, platform admin and
> solo-owner paths are unchanged. `createStripePaymentLink` was not part of
> this change. Pinned by
> `tests/checkout-owner-admin-only-2026-12-16.test.js`. (Update 2026-12-20,
> below: the portal buttons on that tab and the other Upgrade prompts are now
> hidden from a rep too.)

> **Update 2026-12-20 (the other Upgrade prompts and the billing-portal
> buttons are hidden from anyone who cannot change the plan).** Joe's answer
> to the "Still open" question that stood here ("Yes, hide them from reps").
> One predicate, `NBDAuth.canChangePlan()` in `docs/pro/js/nbd-auth.js`, is the
> claims half of the server's `billingPortalRefusal`: role `admin` or
> `company_admin`, or a user with no company claim (or, since the 2026-12-23
> update below, a company claim equal to their own uid, any role) whose role
> is not `member`, `manager`, `sales_rep` or
> `viewer`. The Billing tab used to carry its own copy of that rule; it now
> uses the shared one, so the role list lives in one browser file (pinned).
> The server stays the authority (it also reads `companies/{id}.ownerId`).
> `NBDAuth.askOwner(verb)` is the one line every site shows instead: "Ask your
> owner to upgrade." ("... to resubscribe." on the lapsed-subscription strip),
> and an empty string for anyone who may change the plan, so a site reads
> `window.NBDAuth?.askOwner?.() || '<the prompt>'`. Unknown or missing role,
> a solo owner, claims not loaded yet, and a page where `NBDAuth` never
> loaded (or a cached older `nbd-auth.js` without `askOwner`, which the
> `?.()` tolerates) all still get the prompt, byte for byte as before.
> Sites changed: the upgrade wall (`showUpgradeWall`, `nbd-auth.js`: the
> sentence and the Upgrade button); the trial banners
> (`dashboard-auth-gate.module.js`; the two copies of the link now share
> one, which also saved bytes); the Free-plan strip, the lapsed-subscription
> strip and the lead-limit toast (`dashboard-bootstrap.module.js`); the 80%
> usage toast and the plan-limit modal (`billing-gate.js`: the pitch and the
> "View Plans" button, "Maybe Later" stays); the locked-feature toast (`goTo`
> in `dashboard-actions.js`); the CSV import's two "Upgrade your plan to
> import ..." lines (`data-import.js`); and the Billing tab: View All Plans,
> Manage Subscription and the pricing-page link are hidden, and the plan
> cards lose Upgrade, Contact sales, Change plan and Downgrade (the "Ask the
> owner or an admin to change the plan." note stays). The hide runs at the
> top of `renderBillingTab`, before its "plan unknown" return, so a failed
> plan read hides them too. Not done: hiding them in the moment between
> opening the tab and the plan read finishing (the billing gate is primed at
> login, so that is normally instant); a hook-level hide cost 147 B of the
> shared boot headroom. The footer line in the plan-limit modal ("New leads
> pause until you upgrade or your cycle resets") is a status, not a prompt,
> and stays.
> Pinned by `tests/upgrade-prompts-owner-admin-only-2026-12-20.test.js` (the
> real shipped code in a fake DOM, every site against rep, manager, member,
> viewer, owner, company_admin, platform admin and unknown role, and the
> browser predicate against `billingPortalRefusal` on 17 claim sets, 23 since 2026-12-23) and
> section B of `tests/checkout-owner-admin-only-2026-12-16.test.js`.
> Left alone on purpose: the public pricing page; the team-tab seat
> purchase (already owner/admin only); the Agent Bots "See plans" button
> (already behind `canManage`); the Stripe Connect settings link in
> `invoice-pipeline.js` (not plan checkout). Known edge: a user with a
> company claim, no role claim, and a company id that is not their own uid is
> treated as unable to change the plan, as on the Billing tab and on the
> server when `ownerId` is unknown; the server would admit them if
> `companies/{id}.ownerId` names them. Byte note: the boot ceiling counts
> `<script src>` tags in `dashboard.html`, not files a module imports, so
> the +405 B shipped in `nbd-auth.js` (the predicate and `askOwner`) is not
> in that number; the counted growth is +55 B (dashboard) and 0 (customer).

> **Update 2026-12-23 (review of the 2026-12-20 change; one rule fixed, the
> rest recorded).** An adversarial review compared the browser predicate with
> the real `billingPortalRefusal`. (1) Fixed: `validateAccessCode`
> (`functions/handlers/portal.js`) MERGES role `member` or `manager` over an
> existing claim set, and its own comment expects a code configured with an
> existing owner's email, so that owner ends up as `{companyId: their own uid,
> role: member}`. The server still admits them (clause 2: `companies/{uid}.ownerId`
> is their uid) while the browser hid every Upgrade prompt and portal button and
> said "Ask your owner to upgrade." to the owner. `canChangePlan()` now allows
> ANY role on a company keyed by the user's own uid (only an owner or a solo
> tenant has one); a former owner demoted on their own uid-keyed company is
> shown the prompt and the server refuses them, the safe direction (Joe:
> wrongly hiding Upgrade from an owner is worse than showing it to a rep). The
> suite now feeds the server the owner a uid-keyed company really has (its own
> uid) instead of always `null`, on 23 claim sets, and asserts the browser never
> hides what the server admits on any uid-keyed claim set. (2) Pinned, no code
> change: the role read trims and lower-cases like the server (`' Company_Admin '`
> on a company and `'ADMIN'` allowed, `' Member '` with no company withheld), and
> a rep on an Enterprise plan gets no note and no card actions.
> **Still true, shapes the browser cannot tell apart from a rep** (the server
> decides them from `companies/{id}.ownerId`, which the browser has no claim
> for): a company claim that is not the user's uid with no role claim; an owner
> by hand-off (`transferCompanyOwnership` keeps the company id, so
> `companyId` is the former owner's uid) whose role claim an access code later
> overwrote; and a user with NO company claim and a subordinate role, who is
> either an access-code login (no company doc, the server refuses) or a legacy
> solo owner whose claims an access code overwrote and who has
> `companies/{uid}.ownerId` set (the server admits). Open question for Joe: an
> access-code member or manager with no company (a trial login,
> `trialEndsAt` has no other writer) now reads "Ask your owner to upgrade." when
> no owner exists; should they be able to buy a plan? If yes, change
> `billingPortalRefusal` and `canChangePlan` together; if no, give them a
> different line.
> **Left on purpose: three plan-prompt sentences with no control.** The
> read-only-grace toast in `enforceGate` (`billing-gate.js`: "Export your data
> in Settings, or pick a plan to keep working."), the same notice in
> `role-gate.js` (`PLAN_READ_ONLY`, shown to every member while a cancelled
> plan's grace runs), and the trial banners' own sentences ("upgrade now to keep
> all features", "Upgrade — plans start at $99/mo — to keep full access.",
> "Upgrade to unlock everything.") still read as before for a rep, next to
> "Ask your owner to upgrade." They do not fit the shared boot headroom:
> measured on the minified build, rewording them costs +88 B (`billing-gate.js`),
> +182 B (`role-gate.js`, which `customer.html` also loads) and +66 B (the auth
> gate module), against 72 B left on the dashboard and 49 B on the customer
> page. Doing it needs a ceiling raise, which is Joe's call. The server refuses
> a rep's checkout either way.
> **Joe, 2026-12-25 ("Go with all your recommended answers"): leave all of this as built.**
> An access-code trial member or manager with no company keeps reading "Ask your owner to
> upgrade." (the server refuses them too), the three plan-prompt sentences above are not
> reworded, and no boot ceiling is raised for them.

Prod today (read-only counts, 2026-09-25): 10 Auth users, **0** with a `viewer`
role claim (admin 1, company_admin 2, member 1, demo 1, no role 5); 0
`users/{uid}` docs with `role == 'viewer'`; 0 `companies/*/members` docs. The
change affects no live account yet; it lands before the first viewer is
invited.

## The decision being enforced

> **B.** The 'viewer' role is READ-ONLY everywhere: a viewer can read what
> their company role allows but cannot create, update or delete any tenant
> data — including rows under leads they own. (Jo, 2026-09-25, final.)

#1776 enforced it in `firestore.rules` / `storage.rules` and the client. A
Cloud Function writes with the Admin SDK, which bypasses the rules, and most
callables checked ownership only (the lead's `userId`, the envelope's
`ownerUid`, the deal's `userId`), which a viewer can hold. Two checked less
than that: `attachStormProof` and `requestMeasurement` admit any member of the
lead's company, on any lead. Before this change only `sendEmail` and
`markEmailUnsubscribed` refused a viewer.

## The guard

`functions/shared.js`:

- `assertNotViewer(claims)` for onCall: throws
  `HttpsError('permission-denied', 'Your role is view-only')`.
- `viewOnlyRefusal(decoded)` for onRequest: returns `null` or
  `{ status: 403, body: { error: 'Your role is view-only', code: 'view-only' } }`
  for the handler to write (the file's rule: never throw `HttpsError` at an
  HTTP handler; same shape as `requireAuth`).
- `isViewOnlyRole(claims)`: `claims.role === 'viewer'`, exactly the rules'
  `notViewer()` expression. A solo operator has **no** role claim and passes;
  every other role passes. No other role's rights changed.

Each refused handler calls it right after its sign-in check, before its rate
limiter, any Firestore read, any vendor call. `grep` for an existing role
helper found none that fit: `handlers/_shared.js requireTeamAdmin` is an
owner/admin allowlist, and the two existing viewer checks were inline.

## Refused (29)

| Function | File | Why a viewer is refused |
|---|---|---|
| `attachStormProof` | handlers/storm-proof.js | writes `leads/{id}/storm_proofs` + a lead stamp; paid hail lookup; admitted any company member |
| `requestMeasurement` | integrations/measurement.js | paid provider order, result written onto the lead; admitted any company member |
| `createPortalToken` | portal.js | mints a homeowner portal link |
| `revokePortalToken` | portal.js | updates token docs, purges legacy portal fields/objects on the lead |
| `replyToPortalMessage` | portal.js | messages the homeowner, writes the thread |
| `createEsignEnvelope` / `saveEsignFields` / `sendEsignEnvelope` / `voidEsignEnvelope` | esign-envelope.js | envelope writes; send mints a signer link and emails it |
| `createSignRequest` | remote-signing.js | mints a sign link, emails the signer |
| `sendEstimateForSignature` | integrations/esign.js | paid BoldSign envelope to a homeowner |
| `createDealAcceptToken` | deal-acceptance.js | mints a deal-room accept link |
| `createReportShareToken` | report-sharing.js | mints a public share link (and can email it) |
| `transcribeVoiceMemo` | integrations/voice-memo.js | **only with a `leadId`**: writes a voice-memo activity row |
| `analyzePhotoVision` | photo-vision.js | AI spend, writes the classification onto the photo |
| `analyzeRoofPhoto` (HTTP) | handlers/photo.js | AI spend, writes `aiAnalysis` onto the photo |
| `backfillAnalytics` | handlers/migrations.js | rewrites fields on the caller's knocks and leads; paid geocoding |
| `trackUsage` | billing.js | increments the company's usage meter |
| `renderPdf` | render-pdf.js | saves a PDF of tenant data under `pdf-renders/` and returns a link |
| `createCalendarFeedToken` | calendar-feed.js | **mint only**: an unauthenticated feed URL with lead names and addresses; `revokeOnly` stays open (it only turns off the caller's own links) |
| `sendSMS` / `sendQueuedSMS` (HTTP) | sms-functions.js | texts a homeowner (one shared handler; ahead of the queued-send peek too) |
| `sendD2DSMS` (HTTP) | sms-functions.js | texts a homeowner |
| `createCheckoutSession` (HTTP) | stripe.js | buys a plan for the company |
| `createCustomerPortalSession` (HTTP) | stripe.js | opens the company's Stripe billing portal, where its subscription and payment method are managed |
| `createStripePaymentLink` (HTTP) | stripe.js | mints a payment link (and deactivates the prior one); admitted any member of the invoice's tenant |
| `previewAiPersona` | handlers/ai-texting-preview.js | *(review fixup)* bills a Claude call to preview the persona for AI drafts of homeowner texts, which a viewer can neither approve (the `ai_drafts` update is `notViewer()`) nor send |
| `extractReceiptData` | receipt-vision.js | *(review fixup)* bills a Claude vision read whose only use is filling in a new expense. A viewer cannot open Log Expense (role-gate), create an expense, or upload to `receipts/{uid}/` (both rules-refused) |
| `resolveAddress` | handlers/geocode.js | *(review fixup)* bills Google + Regrid for door verification. Every client call is inside a knock write: the quick-knock sheet (`NBDRole.guard()`) and the single or batch re-verify, which update the knock (rules-refused). The client bridge falls back to its free Nominatim-only path when the call fails |

The two conditional guards are deliberate. A transcript-only voice memo
(`nbd-whisper.js`, the "dictate everywhere" mic that fills whatever input is
focused, search included) writes nothing; revoking your own calendar links
leaves less tenant data reachable, not more.

`renderPdf` has two read-shaped callers, the customer page's blank-template
preview (which #1776 kept for a viewer) and a format preview in the estimate
builder opened to read. Both already catch a failed server render and open
their client render, so a viewer's preview still works.

## Everything else (95), with its verdict

**Already refused a viewer before this change (2).** `sendEmail` (2026-06-24,
also `member`) and `markEmailUnsubscribed` (2026-09-22, also `member`). Left
as they are; their message differs ("Your account role cannot …").

**Role-gated: an allowlist that excludes a viewer (26).** Read from the code,
not re-tested here.
`requireTeamAdmin` (owner / company_admin / platform admin; a subordinate role
without a `companyId` is refused first): `createTeamMember`, `updateUserRole`,
`deactivateUser`, `removeMember`, `createTeamInvite`, `assignSeats`,
`setSiteSlug`, `reverifyCompanyKnocks`, `createConnectAccount`,
`createConnectOnboardingLink`, `createConnectDashboardLink`;
`setCompanySeatCount` (owner only). admin / company_admin: `getAdminAnalytics`,
`integrationStatus`, `getSwathReport`, `getSwathUsage`. admin / company_admin /
manager: `adminAI`. owner / company_admin (same company) / manager / platform admin:
`listTeamMembers` (2026-12-16: company_admin and the former owner after a hand-off
added; before that only owner, manager and platform admin passed). Platform admin:
`getAiUsageAnalytics`, `rotateAccessCodes`, `runMigrations`, `setStorageCors`.
Owner claim / platform admin: `convertUnmatchedSms`, `provisionE2ETestUser`.
Owner emails only: `mintOwnerClaims`. The E2E test account only:
`cleanupE2ETestData`.

**Read (8).** Return data and write nothing the caller supplies: `getAdjusterTacticBoard`,
`getAiTextingStats`, `getDocumentHtml`, `getEsignEnvelopeForOwner`,
`integrationAvailability`, `getSubscriptionStatus`, `signImageUrl` (a
15-minute read URL for an image the caller may already read),
`getConnectStatus`. Strictly, `getConnectStatus` does write: it re-reads the
company's Stripe account and saves the derived status to
`connectAccounts/{companyId}` (`handlers/stripe-connect.js`), for any tenant
member, a viewer included. That is a cache refresh of Stripe's own state with
no caller input, so it stays open (review point 3).

**Read, paid per call (4).** These return data to the caller only and write no
tenant data, but each call bills a vendor. Each is rate-limited per uid. They
stay open because decision B is about data, and each one backs a read control
a viewer is offered:

- `claudeProxy`: AI answers (paid-plan gated).
- `dictate`: the command palette's voice search (`ui.js`).
- `lookupParcel`: "Load owner & roof intel" in the knock detail, which a
  viewer can open.
- `getHailHistory`: the D2D map's hail overlay.

One refused function also has a paid branch that stays open.
`transcribeVoiceMemo` **without** a `leadId` bills Deepgram and returns only
a transcript. That is `nbd-whisper.js`'s "dictate everywhere" mic, which also
fills a search box.

The first push listed three more here: `previewAiPersona`,
`extractReceiptData` and `resolveAddress`. The review found none of them has
a read use a viewer is offered, so they now refuse a viewer (see Refused).
See Left open.

**The caller's own account (8).** Sign-in and boot, the caller's own tenant,
their own data rights: `claimInvite`, `activateInvitedRep`,
`registerDeviceFingerprint`, `revokeMySessions`, `exportMyData`,
`requestAccountErasure` (see Left open), `createCompany` and
`reserveCompanyPrefix` (both refuse an account that already belongs to another
company, which every invited viewer does).

**No signed-in caller (47).** A homeowner token, a webhook, or the public
site, so there is no role to check: `getHomeownerPortalView`,
`getPortalDocumentHtml`, `getPortalMessages`, `sendPortalMessage`,
`uploadHomeownerPhoto`, `requestCallback`, `reportWarrantyClaim`,
`submitCustomerRating`, `getEstimateForView`, `recordCustomerEvent`,
`getSharedReport`, `getSignDocument`, `submitSignature`, `getEsignEnvelope`,
`submitEsignEnvelope`, `getDealRoom`, `submitDealAcceptance`,
`getCalendarFeed`, `emailUnsubscribe`, `confirmAccountErasure`,
`validateAccessCode`, `sendVerificationCode`, `verifyCode`, `notifyNewLead`,
`submitPublicLead`, `submitReferral`, `saveFunnelProgress`, `publicFunnelAI`,
`publicVisualizerAI`, `publicRoofMeasure`, `visualizerImageGen`,
`stormReport`, `getGoogleReviews`, `getPublicSiteConfig`, `shareSSR`,
`cspReport`, `imageProxy` (retired, answers 410), and the webhooks
`stripeWebhook`, `invoiceWebhook`, `stripeConnectWebhook`, `calcomWebhook`,
`esignWebhook`, `measurementWebhook`, `resendWebhook`, `swathWebhook`,
`thumbtackWebhook`, `incomingSMS`.

Firestore / Storage / scheduled triggers have no caller role. The client
writes that fire them are already refused to a viewer by the rules.

## Client

`docs/pro/js/role-gate.js` (`?v=3` on both pages) hides, and its capture guard
explains, the visible controls that reach a newly refused function:
card-detail 🛡️ Storm Proof, Share / Revoke portal link, Reports ✨ Enrich
Data, the estimate builder's 📐 Auto-measure, the close board's Text / Email /
Copy (each mints an accept link and used to fail as "Could not create the
accept link — try again"), the D2D knock's 📐 Order precise roof report (failed
as "Could not order the report"), the photo lightbox's ✨ Analyze damage
with AI, and (review fixup) the D2D address-quality panel's 🔁 re-verify, for
one knock or the batch. Each re-verify bills `resolveAddress` and then
rewrites the knock. "Load owner & roof intel" (`lookupParcel`) stays, because
it only reads.

The other two review-fixup refusals need no client change.
`extractReceiptData` is reached only from inside the Log Expense form, which
is already hidden. `previewAiPersona` backs Settings → AI Texting's "Preview
draft". That panel edits the viewer's own settings, which they may save, so it
stays. A click now prints "Couldn't generate a preview. Your role is
view-only".

Everywhere else the server's text reaches the page's existing error toast,
which already prints the error message: every SMS send goes through
`NBDComms.sendSMS`, which treats a 403 as final (no hand-off to Messages) and
toasts its `error`; the portal-link helpers ("Couldn't copy link: Your role is
view-only"); the calendar feed ("Could not create your calendar link: …");
Send for signature; document share links.

## Tests

- `tests/viewer-callables.test.js` (new, node bucket): **121 checks** (91 in
  the first push).
  - A (6): the helper. Only an exact `'viewer'` is refused; sales_rep,
    manager, company_admin, admin, member, a no-role solo operator and no
    claims pass; exact code, text and HTTP body.
  - B (87): each of the 29 refused handlers is driven for real against
    stubbed firebase modules and vendor SDKs (nothing reaches a network). With
    the same input, a viewer gets the view-only refusal with **zero** side
    effects recorded (no Firestore op, no per-uid limiter, no vendor call); a
    sales_rep and a solo operator get past the guard (not refused, and the
    handler body ran: at least one side effect recorded). That is all B
    proves for the other roles. Most of those runs stop at a missing lead,
    envelope or secret right after the guard (review point 5).
  - B3 (21, review fixup): the whole workflow, for seven Firestore-only
    handlers: `createPortalToken`, `replyToPortalMessage`,
    `revokePortalToken`, `createDealAcceptToken`,
    `createReportShareToken`, `createCalendarFeedToken` and `trackUsage`.
    The caller's own lead, deal, report or token is seeded. A sales_rep and a
    solo operator then run the handler to completion: its result comes back
    and its terminal write is recorded (`portal_tokens/…`,
    `portal_messages`, `deal_accept_tokens/…` and so on). A viewer who owns
    the very same data is still refused with zero side effects. The handlers
    that end in a vendor call (SMS, e-sign, Stripe, AI, measurement) stay at
    "past the guard" here. Their bodies are unchanged apart from the inserted
    guard, and their own suites and CI's authenticated E2E cover them.
  - B2 (2): a viewer's transcript-only voice memo and `revokeOnly` calendar
    call are not refused.
  - C (5): `functions/index.js` is loaded in a child process and every
    exported callable / HTTP function must have a verdict in the suite's
    `VERDICTS` table (124 today). A new function fails the suite until
    someone decides whether a viewer may call it. Every `refused` verdict must
    have a section-B case and every case a `refused` verdict.
- `tests/role-gate.test.js`: 141 (was 139; 140 in the first push). The review
  fixup added the D2D re-verify controls as a separate gated check, and
  "Load owner & roof intel" to the not-gated list. The new controls are in the gated
  selector; close-board Preview and card-detail Photos / Docs are not.
- `sms-send-optout-order`, `sms-outbox-server`, `esign-envelope-guards`: their
  `./shared` stubs gained the new export (no caller there is a viewer).

**Break-tests** (fix reverted, suite run, restored byte-for-byte). Rows
without *(fixup)* ran on the first push, against 91 / 140 checks. Two of them
were re-run on the fixup suite, and their second count is out of 121:

| Break | Reddened (and nothing else) |
|---|---|
| guard removed from `attachStormProof` | "attachStormProof: viewer → view-only refusal, zero side effects" (90/91; re-run 120/121) |
| guard removed from `sendD2DSMS` | "sendD2DSMS: viewer → …" (90/91) |
| both conditional guards made unconditional | the two B2 lines (89/91) |
| `dictate` dropped from `VERDICTS` | "every exported callable / HTTP function has a verdict" (90/91) |
| helper compares against `'Viewer'` | all 26 viewer lines + 3 helper lines (62/91); re-run: 29 B + 7 B3 viewer lines + 3 helper lines (82/121) |
| `enrichReportData` dropped from role-gate's list | role-gate "gated: storm proof, …" (139/140) |
| *(fixup)* guard removed from `previewAiPersona` | "previewAiPersona: viewer → …" (120/121) |
| *(fixup)* guard removed from `extractReceiptData` | "extractReceiptData: viewer → …" (120/121) |
| *(fixup)* guard removed from `resolveAddress` | "resolveAddress: viewer → …" (120/121) |
| *(fixup)* `createPortalToken` refuses a sales_rep after the lead read (a role regression section B cannot see) | only "createPortalToken (seeded): sales_rep → completes" (120/121); B's "past the guard" line stays green |
| *(fixup)* D2D re-verify selectors dropped from role-gate | role-gate "gated: D2D address re-verify, …" (140/141) |

Also green: `node tests/smoke.test.js` (4421), the node bucket (192 suites),
`scripts/check-js-syntax.js`, `run-test-manifest.js --check` (floors
192/68/281). Not done: a browser run as a viewer account (no emulator E2E
spec provisions one); the capture guard itself is covered by role-gate.test.js.

## Left open

- **For Jo: may a viewer spend money on reads?** Four paid reads stay open to a
  viewer: `claudeProxy`, `dictate`, `lookupParcel` and `getHailHistory`.
  So does `transcribeVoiceMemo` without a `leadId`. None writes tenant data,
  but each bills a vendor per call. Each is rate-limited per uid, and
  `claudeProxy` also counts against the company AI budget. Each backs a read
  control a viewer is offered, so refusing one takes that feature away from
  viewers. The three with no such control now refuse a viewer (review
  fixup). If a viewer should spend nothing at all, each remaining one is a
  one-line `assertNotViewer`. Its `VERDICTS` entry then flips to
  `refused`, with a section-B case.
- **For Jo: account erasure deletes team data, for every role.**
  `requestAccountErasure` → `confirmAccountErasure` removes the account's
  uid-owned rows ("your leads, estimates, photos …"). For any team member, not
  just a viewer, that includes company leads assigned to them. Whose data that
  is (the member's or the company's) is a product call, unchanged here.
  The review raised one more point, and it holds. This is the **one path left**
  by which a viewer deletes tenant rows, including rows under leads they own,
  which decision B otherwise forbids. It is behind an emailed confirmation
  link and rate-limited to 3 requests a day. It was not refused here, because
  refusing it would also refuse a person's request to erase their own
  account. That makes it a data-rights question, not a role question.
  Scoping erasure to the person's own data would settle it for every role.
- **Broader than the lead rules, for non-viewers (unchanged by decision).**
  `attachStormProof` and `requestMeasurement` still admit any member of the
  lead's company on any lead, a sales_rep included, though the rules let a rep
  read only their own leads. `createCheckoutSession`,
  `createCustomerPortalSession` and `createStripePaymentLink` admit any
  non-viewer member of the tenant. "Do not change any other role's rights"
  kept these as they were. (Update 2026-12-16: no longer true of the first two.
  The portal has refused reps and managers since 2026-10-06, and checkout
  follows it now; see the update at the top.)
- **`member`** (the access-code login; 1 in prod) is not refused by the new
  guard. Only `sendEmail` and `markEmailUnsubscribed` refuse it.
- **Links minted before someone became a viewer keep working** (portal, share,
  sign, deal-accept, calendar feed). The guard stops new ones; the owner or a
  company_admin revokes portal links, and the viewer can turn off their own
  calendar links.
- The portal-link helpers' entry points (kanban "Text portal link", activity
  feed, almost-there widget, the customer page's portal buttons) and the
  calendar feed's Create my link stay visible to a viewer; the click ends in
  the view-only message from the server, not a hidden control.
