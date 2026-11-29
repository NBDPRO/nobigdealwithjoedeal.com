# Flags still off: what each needs, in turn-on order (2026-11-29)

Read-only sweep of every production flag in `functions/flags-registry.js` that is
still off, against origin/main `1438043c7` and read-only reads of production
(no values of secrets were read or printed; counts only, no customer data).
Five readers each covered one flag group, and a skeptic re-checked each group's
riskiest claims; their corrections are folded in below. Kill switches
(`*_DISABLED`, unset = feature on) are left out.

Related: [CUSTOMER-SEND-MAP-2026-11-27](CUSTOMER-SEND-MAP-2026-11-27.md),
[BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22](BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22.md),
[REVIEW-ASK-V2-2026-11-26](../projects/REVIEW-ASK-V2-2026-11-26.md),
[REVIEW-ASK-S3-HEALTH-2026-11-26](../projects/REVIEW-ASK-S3-HEALTH-2026-11-26.md).

## What we found first

1. **The automatic review-ask text that #3281 turned on cannot send yet.**
   Three gates are still closed:
   - `REVIEW_ASK_HEALTH_ENABLED` is off, and every automatic review text needs
     the health pre-flight first (`functions/review-ask-health.js:107` returns
     `health_dark`; checked at `review-ask-auto.js:226-227` and
     `review-ask-v2.js:79-80`).
   - `messaging_controls/automations` has no `reviewAskAutoText` key, so
     `automationStatus` returns `automation_off`
     (`functions/messaging-controls.js:318`).
   - The A2P campaign's description and samples
     ([TWILIO-A2P-REGISTRATION](../runbooks/TWILIO-A2P-REGISTRATION.md)) do not
     mention review requests. REVIEW-ASK-V2 open question 2 says to update the
     campaign before any review text goes on.
2. **The automatic review EMAIL is not going out either.** The automations doc
   has no `reviewAskAutoEmail` key, so `reviewAskAutoSweep` returns early
   (`review-ask-auto.js:301`). Production has 0 `review_requests` rows from the
   automatic ask, ever. The 10:00 ET runs on 11-27, 11-28 and 11-29 logged
   `review_auto_disabled`, `email=automation_off`. The env comment that calls it
   live is wrong. Restarting it is one console field: `reviewAskAutoEmail: true`,
   ideally with `maxPerRun: 1` for the first runs (the default is 5).
3. **Consent-gated texts have nobody to send to today.** 0 of 391 CRM leads carry
   `tcpaConsent === true`; `inspect_leads` (9) and `estimate_leads` (3) hold 0
   stored consents; `storm_alert_subscribers` is empty. So the missed-call
   auto-text (fully on: env + automations key) also reaches 0 people until a
   consented customer calls. Only manual texts from the CRM go out.
4. **Turnstile is still the outage risk.** The only `TURNSTILE_SECRET` version is
   the `__unset__` stub. `TURNSTILE_REQUIRED=true` today would 403 every lead form,
   the referral form and Care Plan checkout. Emergency undo: set the flag false
   and add a NEW `__unset__` version; never disable or destroy the only version
   (functions bound to it then fail to start). A real turn-on also flips the pin
   in `tests/turnstile-contract.test.js` in the same PR.

## Turn-on order

### A. Safe now (send nothing to customers on their own)

| # | Flag | How | Undo |
|---|---|---|---|
| A1 | `REVIEW_ASK_HEALTH_ENABLED` | env line 66 → `true` (PR; the merge deploys). Infra is deployed (`reviewAskTextStatus` answers its own 405), secrets exist, all its collections are empty. Thresholds use the proposals Joe OK'd ("OK all seven"); D2 stays open. | env → `false` |
| A2 | `REVIEW_LINK_APPROVED_ENABLED` | env line 59 → `true`. Closes the R12 Medium finding (other companies' portals using a team member's link) before any company onboards; carries out Joe's 11-27 decision. Other tenants have 0 leads, so no customer sees a change. | env → `false` |
| A3 | `FUNNEL_RECOVERY_ENABLED` + automations `funnelRecoveryEmail` | Email only, NBD visitors, every guard in place; 0 abandoned forms in the last 30 days, so it would send almost nothing. | key → `false` |

### B. One decision or console step from Joe

| # | Item | Needs |
|---|---|---|
| B1 | Restart the review **email** | automations `reviewAskAutoEmail: true` (+ `maxPerRun: 1` at first). No env change. |
| B2 | Review **text** (v1 or v2) | A1 deployed; the A2P campaign updated with a review-request sample (or Twilio confirms it is covered); counsel's answers on REVIEW-ASK-V2 questions 1, 3, 4; then automations `reviewAskAutoText: true`. For text-first, also `REVIEW_ASK_V2_ENABLED=true`. |
| B3 | `STORM_CONFIRM_TEXT_ENABLED` + `stormConfirmText` | Joe (and counsel, per `storm-confirm.js:39`) OKs the confirm wording. First link of the storm chain; 0 subscribers today. |
| B4 | `STORM_TEXT_ENABLED` + `stormText` | After B3, and `integrations/stormAlerts` created with `enabled: true` (missing today). |
| B5 | `LEAD_ACK_SMS_ENABLED` + `leadAckSms` | Held by Joe 2026-11-27 until Twilio answers about editing the sample ([AFTER-BOOKING-CONFIRMATION-2026-11-27](AFTER-BOOKING-CONFIRMATION-2026-11-27.md)). |
| B6 | `CALL_RETENTION_ENABLED` + `CALL_RETENTION_THURSDAY_ENABLED` | Joe's answers to retention questions 1 and 6. Turning on removes nothing today: the oldest call is 2026-01-14, so the first audio goes about 2027-01 (count from the call) or 2027-10 (count from the import, current code). |
| B7 | `VISUALIZER_IMAGEGEN_ENABLED` | Joe's go-ahead on cost (worst case about $4.80/day at the default 60-image cap) and Replicate billing funded. Quality looks already confirmed in launch tuning. |

### C. Waiting on setup only Joe can do

| Flag | Waits on |
|---|---|
| `TEXT_INBOX_ENABLED`, then `TEXT_NOTES_ENABLED` | SMS Backup & Restore on the phone, hourly Drive backup, folder shared with the functions service account, one dry run with counts. Turning on earlier opens a CRITICAL cronDeadman outage (alert at any hour, then every ~12 h). |
| `MAIL_FEED_ENABLED` | The five mail secrets are still deploy stubs (each only v1, created in the 11-25 deploy window); `MAIL_FEED_INBOXES` unset; nothing reads `mail_feed` yet. See [MAIL-FEED-SETUP](../runbooks/MAIL-FEED-SETUP.md). |
| `TURNSTILE_REQUIRED` | The real secret copied from Cloudflare by Joe, a deploy, a real phone submit returning 200, then the flag and the CI pin. |
| `SOCIAL_GBP_ENABLED` | Google's Business Profile API approval (case 8-9748000042165); the five `GBP_*` secrets are stubs; Social Studio unused. |
| `AWAY_MODE_ENABLED` | A non-viewer team member to be the backup (0 members today). |
| `SUB_PAPERWORK_WATCH_ENABLED` | Client flag `subPaperwork` on and sub dates entered (0 subs today); W-9 file gate open. |
| `DOC_LINK_FOLLOWUP_ENABLED` | Joe's phone test of a secure link (none ever sent). |

### D. Leave off

| Flag | Why |
|---|---|
| `NBD_CRM_STRIPE_INVOICES` (`off`) | `off` is Joe's 11-27 "terms before money" setting; "on" removes the required I-agree box. |
| `NBD_CONNECT_ALLOW_TEST_MODE` | QA bypass; must stay absent in production. |
| `CALL_CENTER_MULTI_TENANT_ENABLED` | Lawyer review of recording/consent not done; 0 tenant configs; retention scale fix needed first. |
| `REVIEW_ASK_TENANTS_ENABLED` | No pilot company; counsel items C5-C7 and decision D4 open. |
| `STORM_NWS_TEXT_ENABLED` | Not a registered A2P sample; can break the "2-4 per season" disclosure. |
| `WEEKLY_DIGEST_ENABLED` | Duplicates `OWNER_WEEKLY_DIGEST` (on since 11-26); footer hard-codes NBD's details for other tenants. |
| `DORMANT_NUDGE_ENABLED`, `ANNIVERSARY_TOUCH_ENABLED` | The office planner owns these lanes since 11-26; these would add duplicate staff emails, NBD-branded for other tenants. |

## Corrections to older notes

- `functions/.env.nobigdeal-pro`: the comment that the review email ask is live
  is wrong while `reviewAskAutoEmail` is absent (finding 2).
- `functions/flags-registry.js`: the `REVIEW_ASK_HEALTH_ENABLED` meaning ("no
  review TEXT is sent at all") is too broad. Off blocks automatic review texts
  only; a rep's manual "Send review request" (`docs/pro/js/review-engine.js:216`)
  is unaffected.
- [SESSION-2026-11-09-call-to-close-p2-retention](../projects/SESSION-2026-11-09-call-to-close-p2-retention.md)
  assumes a 2023 Cube backfill; production's oldest call is 2026-01-14.
- The Twilio re-apply packet lists "anniversary" among automatic customer
  texts to hold; `anniversary-touch.js` only emails staff.
