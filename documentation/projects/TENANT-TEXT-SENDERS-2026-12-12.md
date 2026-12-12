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
  what it was. Door-knock texts, missed-call auto-texts, AI drafts, storm
  and lead alerts and review asks stay NBD-only for now.
- **Texting screen**: `docs/pro/js/text-sender-onboarding.js` shows where
  the company's number stands and, once the platform is open, the form.
- `firestore.rules`: `text_senders` and `text_sender_audit` are
  admin-SDK only.

## Turning it on (Jo's steps, none done)

1. Create the new ISV parent Twilio account and its primary business
   profile; set `TWILIO_ISV_PRIMARY_PROFILE_SID`.
2. Add secrets `TWILIO_ISV_ACCOUNT_SID` and `TWILIO_ISV_AUTH_TOKEN`.
3. Set `TENANT_TEXT_SENDERS_ENABLED=true` (the form opens, the gate can pass).
4. Set `TWILIO_ISV_LIVE_ENABLED=true` only when the first company's steps
   should really call Twilio (three of them cost money).

## Costs (Twilio's published pricing, recon 2025-08; check before step 4)

- Brand: about $46 one time with vetting ($4.50 low volume).
- Campaign: $15 per submission, then about $1.50 to $10 a month.
- Number: about $1.15 a month.

## Open choices for Jo

- Who pays those fees (pass-through to the company, or in the plan price).
- Standard brand with vetting or low-volume brand.
- Sole proprietors without an EIN and public companies are refused for now.
- The per-company consent and opt-in wording (counsel review).
- A START reply to a company's number lifts nothing yet: the shared STOP
  register can't tell which sender it was for, so the team checks.
- The order to convert the other send paths.

## Tests

`tests/tenant-text-sender-2026-12-12.test.js` (gate, sendSMS, model,
callable, inbound webhook, screen). The S0 guard suite and the Texting
rules screen suite still pass unchanged.
