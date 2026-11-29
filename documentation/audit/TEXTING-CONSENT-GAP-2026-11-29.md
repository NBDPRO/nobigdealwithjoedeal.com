# Why no lead carries texting consent, and what would fix it (2026-11-29)

Read-only investigation (code at origin/main, production counts only, no customer
data). Three readers (capture path, production data, compliant options), each
re-checked by a skeptic; corrections are folded in. Follows
[FLAGS-STILL-OFF-2026-11-29](FLAGS-STILL-OFF-2026-11-29.md) finding 3. Not legal
advice: the options marked "counsel" need the attorney.

## The numbers

- `leads`: 391; 264 have a phone. `tcpaConsent`: 0 true, 2 false, 389 absent.
- Where leads come from (`source`): Thumbtack 173, door knock 99, Yelp 34,
  Other 31, Direct 13, referral 10, phone call 7, all website sources about 20.
  15 leads are `webLead: true`.
- Public web forms produced 7 documents in the last 90 days; only 2 were on a form
  showing the texting box (both Nov 2026, `/inspect` and `/roof-check`), and both
  left it unticked. Both `false` values reached the CRM lead.
- `estimate_leads` has 3 docs, all April 2026. **No `/estimate` submission has
  landed since April**, including after the step-1 save went live 2026-11-14.
  Worth its own funnel check.
- Empty: `storm_alert_subscribers`, `sms_opt_outs`, `sms_consent_overrides`,
  `sms_log`, `phone_texts`, `missed_call_autotext`. Only 2 of 117 missed inbound
  calls are matched to a lead.

## Why it is zero

1. **The capture path works.** Every NBD form with a phone field shows the v3
   box, unticked (required only on `/storm-alerts`); `submitPublicLead` stamps a
   server consent record; `lead-bridge-logic.js:357-373` copies true or false
   onto the CRM lead; the senders read that lead. No consent is lost in between.
2. **About 95% of leads never touch a form with the box.** Thumbtack, Yelp, door
   knocks, referrals, calls, Cal.com and hand entries carry no consent, and
   `firestore.rules` (lead create ~247, update ~1015) deliberately freezes
   `tcpaConsent*` so a rep cannot backfill it.
3. **The verified A2P campaign says opt-in happens only on the website box**
   ([TWILIO-A2P-REAPPLY-PACKET-2026-10-13](../projects/TWILIO-A2P-REAPPLY-PACKET-2026-10-13.md)
   §5). Verbal consent, "customers text us first" and call-in opt-in were removed
   after two 30909 rejections. Any new opt-in path is outside the registered flow
   until the campaign's message flow is updated. Joe should confirm in the Twilio
   console that the §5 text is the verified one.
4. Consent is not the only block: of the consent-gated automatic texts, only the
   missed-call auto-text is fully switched on. Review-ask text, storm texts and
   lead-ack still need their `messaging_controls/automations` keys.

## Options (Joe decides; ranked by yield for effort)

| # | Option | Yield | Effort | Needs |
|---|---|---|---|---|
| 1 | **A consent-only page** (e.g. `/text-updates`): phone field + the same unticked v3 box, saved through the public-lead path. Customers reach it by a link they choose to open: the Thumbtack/Yelp reply thread (about 207 leads), an email to the 64 leads with both email and phone, a QR on the leave-behind or estimate packet. | Highest | Low-medium | A2P message-flow update, a new `CONSENT_TEXTS` version id, a `/sms-program` screenshot, and (required, per the skeptic) a bridge branch that writes the consent onto the **existing** lead matched by phone, since the missed-call text checks the exact matched lead. |
| 2 | **An optional SMS box at estimate or contract acceptance**, separate from the e-sign consent, never pre-ticked, the deal accepts without it. Reuse the acceptance transaction's server-recorded consent pattern (`functions/deal-acceptance.js`). | High for real customers | Medium | Counsel; campaign update; its own version id. |
| 3 | **A "Get updates by text" card in the customer portal.** | Medium (16 portal tokens today) | Medium | Campaign update; server stamp. |
| 4 | **Clearer box wording/layout** on the existing forms (never pre-ticked, never required on `/inspect` or `/estimate`). | Low (few form visitors) | Low | New version id and screenshots for any label change (`tests/tcpa-consent.test.js` pins labels). |
| 5 | **Keyword opt-in** ("text JOIN to (937) 764-4855"). START/UNSTOP today only undo a STOP and set `smsOptInAt`, never consent. | Medium | Medium | A new CTA in the campaign; counsel. |
| — | Not acceptable | | | A pre-ticked or required box, bought/imported lists, texting first to ask for consent, backfilling consent from notes, or a rep recording verbal consent for marketing texts (weak evidence; removed from the campaign on purpose). |

## Smaller findings

- **Latent:** `contact_leads` (homepage and quick form) is not in
  `CONSENT_COLLECTIONS` (`functions/tcpa-consent.js`), so a consent ticked there
  would never open the lead-ack text, and the refusal reason is not logged
  (`lead-alert.js` ~732). It matters only once `leadAckSms` is on. The comment at
  `tcpa-consent.js:41-58` is stale.
- **By design, not a bug:** a finished `/estimate` sends Joe's alert with
  `ack: false`, so the homeowner never gets the lead-ack text on the normal path.
  The `estimate-funnel.js` header comment ("every alert/ack is an onCreate
  trigger") is stale. Joe may want to revisit it.
- **Dormant:** the door-knock "OK to text" path (`knocks.smsConsent`,
  `sms-functions.js` ~170) is outside the registered flow, but 0 of 167 knocks
  carry it. Retire it or replace it with the QR card.

## For counsel

Which automatic texts are telemarketing (prior express written consent,
47 CFR 64.1200(a)(2), (f)(9)) and which are informational; whether Ohio's
Telephone Solicitation Sales Act or KRS 367.46951+ reach them; the revoke-all
scope under 47 CFR 64.1200(a)(10); and whether options 1, 2 and 5 fit the
campaign once updated.
