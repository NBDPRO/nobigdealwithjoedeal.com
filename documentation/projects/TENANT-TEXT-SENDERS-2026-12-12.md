# Each company's own texting sender (2026-12-12)

Built dark, on branch `claude/project-thread-rykqhr`, as a draft PR for Jo's
review. Follows the Twilio route in
[REVIEW-ASK-MULTITENANT-GUARDRAIL-PLAN-2026-11-26](REVIEW-ASK-MULTITENANT-GUARDRAIL-PLAN-2026-11-26.md):
one Twilio subaccount per company under a new ISV parent account, NBD's own
account and number untouched.

## Where it started: what S0 (#3291) does

Since 2026-11-26 every company but NBD is refused texting at the shared gate
(`functions/sms-texting-gate.js`, reason `no_own_sender`), registered or not,
and the Texting screen shows "Texting needs registration — coming soon". One
number and one A2P campaign (NBD's) served the whole platform, so another
company's texts would have gone out under NBD's brand.

## What this adds

- **`functions/tenant-text-sender-logic.js`** (pure): the company's answers
  (legal name, EIN, business type, website, address, contact, opt-in /
  privacy / terms pages), their checks, the seven setup steps in order, the
  status the company sees (EIN masked), and the two flags.
- **`functions/tenant-text-sender.js`**: the Twilio calls for each step
  (subaccount, Trust Hub business profile, A2P trust product, brand,
  Messaging Service, campaign, number). Each call's SID is saved as it
  returns, so a step that stops halfway resumes without making a second
  profile or brand. Trust Hub and Messaging calls sign with the
  subaccount's own credentials, read from the parent. Without
  `TWILIO_ISV_LIVE_ENABLED` a step is a dry run: it returns the request it
  would make (method, URL, parameter NAMES only) and calls nothing.
- **`functions/tenant-text-sender-fns.js`**: callable `textSender`
  (getStatus for any member; submitApplication for the owner / company
  admin, never NBD, only while `TENANT_TEXT_SENDERS_ENABLED` is on; every
  admin step platform-admin only, audited to `text_sender_audit`, run in
  order; the three paid steps (brand, campaign, number) refuse unless the
  step is named back as `confirmCost`). Webhook `tenantSmsInbound`: texts
  to a company's own number, signature checked with that subaccount's
  token, filed to that company's lead only, STOP recorded on the shared
  register. It never sends.
- **The gate**: `textingStatus(..., { perCompanySender: true })` lets a
  company text only when the flag is on and its `text_senders` record is
  complete, approved by a person, brand APPROVED, campaign VERIFIED, number
  attached and not NBD's. Every caller that does not pass the option is
  unchanged (still `no_own_sender`).
- **`sendSMS`** (a rep's own text) is the one path converted: it sends
  through the ISV parent acting on the company's subaccount, from the
  company's number and Messaging Service. NBD's own call is byte-for-byte
  what it was. Door-knock texts, AI drafts, storm and lead alerts and
  review asks stay NBD-only for now. (2026-12-15: missed-call auto-texts
  moved too; see the update at the end.)
- **Texting screen**: `docs/pro/js/text-sender-onboarding.js` shows where
  the company's number stands and, once the platform is open, the form.
- `firestore.rules`: `text_senders`, `text_sender_audit` and
  `text_sender_fees` are admin-SDK only.

## Turning it on (Jo's steps, none done)

1. Create the new ISV parent Twilio account and its primary business
   profile; set `TWILIO_ISV_PRIMARY_PROFILE_SID`.
2. Add secrets `TWILIO_ISV_ACCOUNT_SID` and `TWILIO_ISV_AUTH_TOKEN`.
3. Set `TENANT_TEXT_SENDERS_ENABLED=true` (the form opens, the gate can pass).
4. Set `TWILIO_ISV_LIVE_ENABLED=true` only when the first company's steps
   should really call Twilio (three of them cost money).

## Who pays: the company does (Joe, 2026-12-12: "Roofer pays")

Twilio bills the ISV parent; each company is billed back exactly its own
fees, at Twilio's list price, no markup, on its own NBD Pro plan (Stripe
invoice items on `subscriptions/{companyId}`, so they land on its next bill).

| Fee | One time | Monthly | Billed when |
|---|---|---|---|
| Brand (standard, with vetting) | $46.00 | | the brand step runs for real |
| Campaign | $15.00 | $10.00 | review fee when submitted; monthly from the 1st after the carriers VERIFY it |
| Number | | $1.15 | first month when bought, then each 1st |

Figures are `FEES` in `functions/tenant-text-sender-logic.js`, from the plan's
Aug 2025 table: check Twilio's live price page before step 4 and bump
`FEES_VERSION` if any figure changes (every company then accepts the new
figures before anything more is billed).

- **Agreeing**: the form shows the fees and a "My company pays these fees on
  its NBD Pro bill" box; the answers are refused without it, and the record
  keeps the fee table version, when and by whom.
- **Before any paid step runs for real**: the company must have accepted the
  current fee table and have a card-billed NBD Pro plan that is active or
  trialing. Otherwise the step is refused before Twilio is called: nothing is
  bought or filed that the company can't be billed for.
- **Once only**: each fee is a `text_sender_fees/{companyId}__{fee}` row
  (`__setup` or `__YYYY-MM`), created before the Stripe call, with the same
  id as Stripe's idempotency key. A line Stripe refuses stays `bill_failed`;
  `adminRetryFees` re-bills it. A re-filed brand or campaign would need a new
  fee key (re-filing isn't in this version).
- **Monthly**: `textSenderMonthlyFees`, the 1st at 09:00 ET, bills that
  month's campaign (once VERIFIED) and number (once bought). It does nothing
  unless both switches are on. A suspended sender still pays: Twilio keeps
  charging until the number and campaign are released.
- **Dry run**: a paid step's dry run lists what it would bill and bills
  nothing. NBD has no sender record here, so it is never billed.

## Open choices for Jo

- Standard brand with vetting or low-volume brand ($4.50; the fee table is
  standard only today).
- Whether per-message Twilio and carrier fees are passed on too (not billed
  today), and whether to add any markup (none today).
- A company on an access code or the free plan can't get its own number yet:
  there's no card plan to bill.
- Sole proprietors without an EIN and public companies are refused for now.
- The per-company consent and opt-in wording (counsel review).
- A START reply to a company's number lifts nothing yet: the shared STOP
  register can't tell which sender it was for, so the team checks.
- The order to convert the other send paths. (Joe, 2026-12-15: missed-call
  texts first, then review asks, door-knock texts and AI drafts, each only
  when he asks.)

## Tests

`tests/tenant-text-sender-2026-12-12.test.js` (gate, sendSMS, model,
callable, inbound webhook, screen, and section G: the company pays its own
fees, billed once, never while the switches are off). The S0 guard suite and the Texting
rules screen suite still pass unchanged.

## 2026-12-15 update: missed-call texts on the company's own number

Joe's calls (2026-12-15): he sets up the ISV parent Twilio account himself
(NBD Pro, his EIN); the missed-call text-back moves first; fees stay as
built; the low-volume brand stays an open choice (not built).

- **`functions/missed-call-autotext.js`**: a non-NBD `tenantKey` (passed by
  the caller, never guessed from the lead) takes the company path: the lead
  must be that company's; the company's own switch
  `sms_settings/{companyId}.missedCallAutotext === true` (off unless the
  owner or a company admin turns it on); its registered legal name from
  `text_senders/{companyId}`; the gate asked with `perCompanySender`; and
  `send()` is handed that company's own sender. NBD's path is unchanged.
- **`functions/missed-call-reply-logic.js`**: `tenantAutoBody(name)`, "Hi,
  this is {legal name}. Sorry we missed your call. What can we help with?
  Reply STOP to opt out." One GSM-7 segment; a name that would not fit is
  refused, never cut. `planAutoText({ tenant })` needs the company's own
  consent.
- **`functions/tcpa-consent.js`**: `hasCompanyConsent(lead, companyId)` and
  the registry `COMPANY_CONSENT_TEXTS`, **which ships empty**. Every NBD
  consent version names No Big Deal Home Solutions, so none covers another
  company's text. Until counsel approves a company wording and that
  company's own form stamps it (with `tcpaConsentCompanyId`), no company's
  missed call can be texted.
- **`functions/call-center.js`**: a tenant feed's missed call goes to the
  company path only with `MISSED_CALL_AUTOTEXT_ENABLED` and
  `TENANT_TEXT_SENDERS_ENABLED` both on, under the same platform automation
  switch and per-run cap. `sendTenantAutoText` sends through the ISV parent
  acting on the company's subaccount, from its Messaging Service and number,
  never NBD's account or number. The ISV secrets bind to `callCenterIngest`
  only when the platform flag is on at deploy time.
- **`functions/tenant-text-sender-logic.js` `campaignFor`**: the campaign
  description and samples now cover the one automatic missed-call text (no
  campaign has been filed yet).
- **Texting screen**: `manageSmsCompliance setMissedCallAutotext` and a "Text
  back missed calls" toggle, shown only once the company's own sender is
  approved.
- **Tests**: `tests/missed-call-own-sender-2026-12-15.test.js`.

Still open: the per-company consent wording (counsel) and a way for a
company's own web form to stamp it; until both exist the feature sends
nothing even with every switch on.
