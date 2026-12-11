# Email digest noise: alert-only health, new-or-due calls, one daily digest, one label (2026-12-10)

Jo's ask, in four parts: the daily 9:01 AM **Health Digest** says nothing useful
("$0.00 Vision · 0 photos" plus a 40-row settings table); the afternoon **"Calls:
NN things you said you'd do"** email re-lists the same ~40 open items every day;
the **6:45 morning brief** and **"Still open: N people waiting on you"** are two
emails for one job; and nothing marks which mail is the system talking, so an
iCloud Mail rule cannot file it without catching real customer mail. This note
is the record of what changed, what was assumed, and what to do on deploy.
Related: [NOTIFICATION-POLICY-2026-10-18](NOTIFICATION-POLICY-2026-10-18.md)
(the policy this finishes), [MORNING-BRIEF-DELTA-2026-10-18](MORNING-BRIEF-DELTA-2026-10-18.md).

## What changed

| # | Before | Now |
|---|---|---|
| 1 | Health digest every day at 14:00 UTC (9 AM ET): spend numbers, a ~50-row table of cron gates, subject `NBD Pro · Health Digest · $0.00 Vision · 0 photos` | **Alert-only, plus one Monday summary.** Mails only when a problem is new or changed shape; a standing problem is not re-sent daily. The cron-gates table is gone from the email. |
| 2 | The 15:15 calls email listed every open item, every day (the 07:15 slot already stands down for the brief) | **Only what is new since the last digest, or due today.** Each call carries one-tap **Done / Tomorrow / 3 days / 1 week** links. |
| 3 | 06:45 brief, plus the "Still open: N people waiting on you" ladder email | **One digest.** The ladder email is retired while the brief carries the open list; push, bell and Home stay the real-time tell. |
| 4 | Every digest from the same name with its own subject style | **`[NBD Pro System]` subject prefix and `NBD Pro System` From name** on every system digest. |

### 1. Health digest (`functions/health-digest.js`)

- **What counts as news** (`healthIssues`): every server PDF render failed; the
  email queue has rows that failed for good, is unreadable, or is backed up;
  photo variants were orphaned; AI spend yesterday is at least **$1.00**
  (`SPIKE_AI_USD`); Vision spend in the last 24 h is at least **$1.00**
  (`SPIKE_VISION_USD`). A normal AI day is cents, so a dollar is about 16 times
  normal and warns before the breaker pauses AI.
- **Dedupe:** the set of issue signatures from the last run lives in
  `integrations/healthDigest` (server-only under the existing `integrations/*`
  rule). A new signature sends an alert; the same set tomorrow sends nothing. A
  failed or missing read counts everything bad as new (a repeat beats a lost
  alert).
- **Weekly:** Mondays (UTC), or 8+ days since the last one so a missed Monday
  catches up. It is the full report (Vision spend, Stripe webhooks, Anthropic
  tokens, portal engagement, AI spend, the Bots + Thursday scorecard) and the
  proof the alert path is alive when a whole week brought no alert.
- **Subject** names what is wrong, never the numbers that were fine: `Health
  alert · ⚠ spend spike`, `Weekly health summary · all clear`.
- **The cron-gates table** (the "40-row static settings table") is removed from
  the email. The gate list itself (`functions/cron-gates.js`) is untouched.
- Still goes through `email_queue` (`kind: 'health_digest'`) to
  `jd@nobigdealwithjoedeal.com`; `emailQueueWorker` labels it.

### 2. Calls email (`functions/call-center.js`, `call-center-logic.js`, `ping-volume-logic.js`)

- **Fresh items only** (`PV.sweepFresh`): an item is fresh when its key is not in
  the key set the last digest stamped, or when it is **due today** (a dated
  promise or follow-up). Urgent and "no customer on file" items are not
  re-listed just because their stand-in date is today. A promise that changed
  (different promise text) is new again.
- **State:** `integrations/digestSig` now also holds `keys` (call id + kind +
  hash of the promise texts: ids and hashes, never text; capped at 500). The
  06:45 brief stamps the same doc after a live send, so the afternoon email
  never repeats what the brief already listed.
- **No baseline** (a legacy stamp without keys, or a failed read): last 24 hours
  of calls plus due today, never the whole standing list.
- **Subject:** `Calls: 3 new or due today (afternoon check)`; the body says how
  many more are still open and links "Open all N in the Call Center". Nothing
  fresh means no email.
- The 07:15 slot is unchanged (it lists everything) but stands down while the
  brief absorbs it, which is the production setting.
- **One tap, no new public endpoint.** Each call carries `Done`, `Tomorrow`,
  `3 days`, `1 week`. The links open
  `/pro/dashboard.html?open=promises&item=<callId>&do=done|snooze1|snooze3|snooze7#calls`.
  A bare GET changes nothing (a mail scanner has no session). The signed-in CRM
  page (`docs/pro/js/call-center-view.js`, `deepLink`/`runEmailAction`) runs the
  deck's own Done or snooze for that call through the existing authenticated
  `callCenterAction` callable and shows the usual **Undo** toast. A tokenized
  link that changes data from a mail click would be a new public write
  surface, a new secret and a prefetch hazard; this adds none of those. Cost: a
  browser that is signed out is sent to the sign-in page and the dashboard drops
  the link's query on the way (as it already does for the existing "Open in the
  Call Center" deck links), so sign in and tap the email link again.
- Promise **task** rows (`callId: promise:<leadId>`) have no links; they are
  handled in the CRM.

### 3. One daily digest (`functions/call-watch.js`)

- The 06:45 brief is the one daily digest. It already absorbs the 07:00 lead
  digest, the 07:15 calls email and the 08:15 owner review nudge
  (`MORNING_BRIEF_ABSORB_ENABLED`) and runs in delta mode (standing lists
  collapse to counts, only new items are named).
- **New:** the "Still open: N people waiting on you" email (the ladder's third
  tell) is skipped while the brief absorbs, using the same `briefAbsorbs(db)`
  switch. The ladder still climbs and the push, bell and Home screen are
  unchanged. No new flag: unset `MORNING_BRIEF_ABSORB_ENABLED` and the email is
  back on its next run.
- **It stays when the brief is not carrying the list:** the brief itself off,
  the absorb flag unset, the owner's `morningBriefEnabled: false`, no owner
  email, or an unreadable setting (a duplicate beats a lost reminder). In that
  case the ladder email is also left unlabelled: it is then the only reminder.
- **Real-time email, after this change:** new-lead alerts and the Thursday call
  summaries (untouched), plus the alarms below. Storm alerts and the other
  interrupts are untouched. Thursday's filing-failure and no-transcript alerts,
  which landed on `main` on 2026-12-11 after this branch was cut, are alarms of
  the same kind: real-time and unlabelled.

### 4. Routing (`functions/system-mail.js`)

- `systemSubject` prefixes `[NBD Pro System] ` once; `systemFrom` swaps the
  display name to `NBD Pro System` on the **same verified address**. A new
  local-part would need its own Resend verification and could hurt
  deliverability, so it is opt-in: set the non-secret `SYSTEM_EMAIL_FROM` in
  `functions/.env.nobigdeal-pro` to an address already verified in Resend.
- **Labelled:** the health digest (alert and weekly), the afternoon calls email,
  the 06:45 morning brief, the daily lead digest (dormant while the brief
  absorbs it), the monthly marketing report.
- **Not labelled, on purpose:** new-lead alerts and the Thursday call summaries
  (real-time), anything to a customer or tenant (weekly digest, dormant-lead
  nudges, anniversary touches, review requests), and the alarms: backup did not
  run, AI paused, **"Your phone did not get the alert"**, and Thursday's
  filing-failure and no-transcript alerts. An alarm filed into a folder is an
  alarm nobody sees.
- `buildBrief` and its flag-off goldens are unchanged: the label is added at the
  send site only.

## iCloud Mail rule

Mail → Settings → Rules → add: **If** *Subject* **contains** `[NBD Pro System]`
→ **Move to mailbox** (Jo's CRM folder). The From-name route also works:
*From* contains `NBD Pro System`. Neither touches customer mail or the
real-time lead and Thursday emails.

## Assumptions (change any of these)

- A spend spike is **$1 or more in a day**, for AI and for Vision.
- The weekly health summary lands on **Monday**, UTC.
- One tap goes through the **signed-in CRM page**, not a tokenized public link.
- The ladder email is retired by **reusing the brief's absorb switch**, not by a
  new flag.
- The dead-phone alarm stays a real-time email even though the ask said "strictly
  New Leads and Thursday": it is the second channel when the push reaches no
  phone, and with the ladder email retired it now also covers a third-tell
  person, once.
- The labels go on digests only; alarms and real-time mail stay unlabelled.

## Deploy checklist

1. Merge to `main` (the merge queue deploys: `firebase-deploy.yml`). Functions
   that change: `healthDigestCron`, `emailQueueWorker`, `callCenterSweep`,
   `callWatch`, `morningBrief`, `dailyLeadDigest`, `monthlyMarketingReport`.
   Hosting: `docs/pro/js/call-center-view.js` (the one-tap links).
2. Nothing else: no new function, flag, secret, collection, rules change or
   index. New state docs (`integrations/healthDigest`, `keys` on
   `integrations/digestSig`) sit under the existing server-only rule.
3. First morning after deploy: expect no 9 AM health email (a Monday brings the
   weekly one), and at 15:15 only the new or due-today calls.
4. Create the iCloud rule above. Optional: `SYSTEM_EMAIL_FROM`.

## Not done / watch

- **Not verifiable from the sandbox:** the production `EMAIL_FROM` value and
  Resend sender settings, how iCloud files the labelled mail, and whether the
  CRM keeps the session on a phone long enough for the one-tap deep link.
- `PV.digestUnchanged` (the old whole-list "same as yesterday" check) is no
  longer called in production code; it is kept and still pinned by
  `ping-volume-2026-10-13`. Delete it in a follow-up if wanted.
- The ladder's "insurance line, no customer on file" reason is not one of the
  brief's sections; that person is covered by the push, bell and the calls list.
- `scripts/run-test-manifest.js` `FLOORS` is stale by 33 (it was 30 before this
  work); left alone because the merge queue rule is never to edit it per PR.
- `coach-4-screens-2026-11-30` is red on `main`; not part of this change.

## Verification

New suites: `system-mail-2026-12-10` (24),
`health-digest-alert-only-2026-12-10` (68),
`calls-email-new-or-due-2026-12-10` (55),
`call-center-email-one-tap-2026-12-10` (41),
`one-daily-digest-2026-12-10` (26). Reworked on purpose:
`ping-volume-2026-10-13` ("yesterday's signature never suppresses today" is now
its opposite plus a control), `morning-brief-2026-10-01` (subject carries the
label), `cron-gate-drift`, `r4-silent-jobs-2026-10-06`. The node bucket, the
smoke test and the pre-push gates are recorded in the pull request.
