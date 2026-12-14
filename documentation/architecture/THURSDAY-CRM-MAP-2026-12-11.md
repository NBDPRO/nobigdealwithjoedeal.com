# Thursday → NBD Pro: the whole path of a call, and what was still loose (2026-12-11)

Jo asked to "perfect Thursday and how she connects to the CRM, the call center,
call recordings, transcripts, actions, automations and more". This note maps the
path end to end as the code stands on `main` (535a6ae), ranks the gaps, and says
which ones the PR that adds this note closes. Older design notes:
[THURSDAY-BLAND-2026-09-26](THURSDAY-BLAND-2026-09-26.md) (the original wiring) and
[CALL-CENTER-2026-10-01](CALL-CENTER-2026-10-01.md) (the Cube ACR lane).

## 1. The path of one Thursday call

| Step | Where | What happens |
|---|---|---|
| Call ends | Bland AI | Bland posts the call to `thursdayWebhook` with an `X-Webhook-Signature` (HMAC-SHA256, `BLAND_WEBHOOK_SECRET`). |
| Webhook | `functions/integrations/thursday.js` | Signature checked, rate-limited, the call normalised (`thursday-logic.js normalizeCall`) and stored as `thursday_calls/bland_calls__{callId}`, status `pending` (`held` when Thursday's own off switch is on). Always answers Bland 200. |
| Claim | `thursdayCallProcess` (Firestore trigger) | Transaction moves `pending`/`reprocess`/stale `processing` → `processing`. |
| Hydrate | `processCall` | Empty fields filled from Bland's own copy of the call (transcript, recording link, length). |
| Recording | `saveRecording` | Audio copied to Storage `calls/{uid}/{callId}.{ext}` (25 MB cap). Played back through the `getThursdayRecording` callable in 5 MB parts. |
| Extraction | `extract` | Claude reads the transcript against a JSON schema: who, callback, address, issue, urgency, insurance, how they heard about NBD, language, promises. Behind `aiDisabled` / `thursdayExtractDisabled` and the AI gate. No words → `silentExtraction`. |
| Match | `matchLeads` | NBD-scoped lead lookup by number / name / address: one sure match attaches, several are "possible", none is new. |
| Route | `decideRoute` (pure) | One action per call: attach to the lead, create a lead, task, or inbox only; plus which alerts (email / push / SMS) and the label Jo sees. |
| File | `applyRoute` | Lead created or updated, a follow-up task (`createTaskIfAbsent`), an activity row. |
| Alerts | `notifyAll` | Email (Resend), push, and Bland SMS only when `smsEnabled` (needs Bland's Agent Phone Plan). Quiet hours 21:00–08:00 ET hold non-urgent alerts while `CALL_WATCH_ENABLED` is on; callWatch tells the held ones in the morning. |
| CRM copy | `thursday-projection.js` | `phone_calls/thursday_<id>` so the call shows in the Call Center and on the customer card next to Cube ACR recordings; `linkCubeRow` ties Jo's own Cube recording of the same call to it (90 s before / 60 s after). |
| Screens | `docs/pro/js/call-center-view.js`, `customer-calls.js`, Home inbox | Call Center list and cards, the lead's call list, the Home inbox widget. |
| Cube lane | `functions/call-center.js` (every 30 min) | Jo's Cube ACR recordings: transcription, AI notes (promises, follow-up date, next step), and the missed-call auto-text. |

## 2. Gaps, most harmful first

1. **A throw while filing a call left it `failed` with no alert.** The extraction
   was done, then a lead read or write threw; the call sat failed and Jo heard
   nothing. *Fixed:* routing is wrapped; on a throw the call goes to the inbox as
   "Needs review — could not file it", `routeError` is stored, status `failed`,
   and the email + push still go out. A throw anywhere else in `processCall` now
   sends one "Needs review — processing failed" alert (`alertProcessingFailure`,
   re-reads first so nothing is sent twice; a reprocess that asked for no
   alerts stays quiet).
2. **A long call whose transcript never arrived was filed as a quiet hang-up.**
   If Bland's copy could not be fetched, a two-minute call with zero words got
   "Hung up — call back?" and no alert. *Fixed:* a call of 45 s or more with no
   caller words is `long_silent` and goes to the inbox with email + push,
   labelled "No transcript — listen to the recording". Short silent calls are
   unchanged.
3. **The missed-call auto-text could fire after Thursday had answered.** Jo's
   phone logs a short inbound ring; Cube files it as missed; the auto-text went
   out though Thursday had just talked to the caller. *Fixed:* the auto-text
   skips a ring linked to Thursday's copy, and checks `thursday_calls` for the
   same number from 2 min before to 10 min after the ring (fails closed).
4. **Thursday cards in the Call Center had no Play button and hid her notes.**
   *Fixed:* Play streams her recording through `getThursdayRecording` (viewers
   excluded, as before), and the card lists the extra note lines under the first.
5. **Several possible matches, unmatched adjusters / suppliers, job seekers and
   failed extractions get no task and no lead** — inbox only. Open; needs Jo's
   call on which of these should make a task.
6. **Emergency transfer, booking and the caller's confirmation text live only in
   Bland's agent script**, so nothing in this repo proves they work. Open; verify
   with a test call on the Bland side.
7. **SMS alerts are off** until Bland's Agent Phone Plan is on. Open; a plan and
   a setting, not code.
8. **No Spanish handling** beyond the extracted `language` field. Open.
9. **A failed recording save is never retried**, and calls over 25 MB are not
   copied. Open.
10. **Thursday's promises never reach the promise sweep**: the CRM copy has no
    `promises`, and the Promise button and server action are blocked for Thursday
    calls. Open.
11. **Lead card misses Thursday calls with no lead id that match by number**
    (`customer-calls.js` reads `thursday_calls` by lead id only), and Thursday rows
    there can't be marked handled and still use inline styles. Open.
12. **"Draft from this call" is mostly unavailable on Thursday calls** (the brief
    gate wants `attachedBy`). Open.
13. **company_admin and manager can't play Cube audio** (`storage.rules`). Open;
    a rules change.
14. **No Thursday source filter** in the Call Center. Open.
15. **Single tenant**: `NBD_OWNER_UID` is hard-coded through the pipeline. Open;
    part of the multi-tenant work.

## 3. Yelp

Jo's rule is to drop Yelp everywhere. The PR stops Thursday's "heard about us"
mapping from turning "Yelp" into a Yelp lead source (it now maps to Other). Still left, each its own step:

- `CANONICAL_SOURCES` in `thursday-logic.js` mirrors the CRM-wide lead-source
  dropdown (a test pins them equal), so Yelp comes out of both in one CRM-wide pass.
- `firestore.rules` lists Yelp in three places over existing data; a rules
  deploy, so it waits for Jo.
- Thursday's Bland script still asks whether callers found NBD on Yelp. That is
  a live agent edit, after the staging agent's 0.7.1 is promoted, and waits for
  Jo's yes.

## 4. What still needs Jo (production)

- Merging the PR deploys it (a push to `main` deploys).
- Removing the Yelp question from Thursday's live Bland agent.
- A test call to confirm the emergency transfer and the caller's confirmation text.
- Bland's Agent Phone Plan if he wants SMS alerts.
- The `firestore.rules` Yelp entries.

Tests: `tests/thursday-crm-tighten-2026-12-11.test.js`.
