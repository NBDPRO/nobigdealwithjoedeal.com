'use strict';

/**
 * functions/cron-gates.js — the canonical list of feature-gate env vars
 * that scheduled functions check before doing real work. flags-registry.js
 * (the prod-flags panel) and tests/cron-gate-drift.test.js both read this ONE
 * list (health-digest.js's gate table left the email 2026-12-10), rather than
 * each keeping its own hand-copied copy that can drift
 * out of sync with what a function actually checks (add a gate to a new
 * cron and forget to register it here, or rename one and leave a stale
 * entry behind — either way this is the single place that would catch it).
 *
 * Two polarities exist:
 *   - 'enabled'  — the gate defaults OFF; the cron only runs when the env
 *                  var is the literal string 'true'.
 *   - 'disabled' — the gate defaults ON; the cron skips only when the env
 *                  var is the literal string 'true'.
 *   - 'default-on' — the gate defaults ON; the function skips / goes dry-run
 *                  only when the env var is the literal string 'false'
 *                  (estimate-email.js, lead-followup.js).
 */
const CRON_GATES = [
  { name: 'ANNIVERSARY_TOUCH_ENABLED', polarity: 'enabled', file: 'anniversary-touch.js' },
  { name: 'DORMANT_NUDGE_ENABLED', polarity: 'enabled', file: 'dormant-leads.js' },
  { name: 'ESTIMATE_EMAIL_ENABLED', polarity: 'default-on', file: 'estimate-email.js' },
  { name: 'FUNNEL_RECOVERY_ENABLED', polarity: 'enabled', file: 'funnel-recovery.js' },
  { name: 'HEALTH_DIGEST_ENABLED', polarity: 'enabled', file: 'health-digest.js' },
  { name: 'LEAD_ACK_SMS_ENABLED', polarity: 'enabled', file: 'lead-alert.js' },
  { name: 'LEAD_FOLLOWUP_ENABLED', polarity: 'default-on', file: 'lead-followup.js' },
  { name: 'MORNING_BRIEF_ENABLED', polarity: 'enabled', file: 'morning-brief.js' },
  // One morning email (2026-10-04): the 6:45 brief absorbs the 07:00 lead
  // digest, the 07:15 "said you'd do" sweep and the owner's 08:15 review asks.
  { name: 'MORNING_BRIEF_ABSORB_ENABLED', polarity: 'enabled', file: 'morning-brief-absorb.js' },
  // Brief delta mode (2026-10-18, notification policy step 1): new-since-yesterday only. Off = today's full brief.
  { name: 'MORNING_BRIEF_DELTA_ENABLED', polarity: 'enabled', file: 'morning-brief.js' },
  // Nightly promise cleanup (2026-10-04): Haiku marks a call promise kept only
  // on explicit later evidence; every change logged to promise_cleanup_log.
  { name: 'PROMISE_CLEANUP_ENABLED', polarity: 'enabled', file: 'promise-cleanup.js' },
  // Call Center ingest: dry-run (list + count) until Jo says go.
  { name: 'CALL_CENTER_INGEST_ENABLED', polarity: 'enabled', file: 'call-center.js' },
  // Call Center transcripts + AI notes: OFF until Jo OKs a one-call test.
  { name: 'CALL_CENTER_TRANSCRIBE_ENABLED', polarity: 'enabled', file: 'call-center.js' },
  // Call Center "you said you'd" reminder email: dry-run until Jo says go.
  { name: 'CALL_CENTER_SWEEP_ENABLED', polarity: 'enabled', file: 'call-center.js' },
  // Every-2-hours call check (8 AM-8 PM ET): new calls needing Jo + slow updates (bell + push).
  { name: 'CALL_WATCH_ENABLED', polarity: 'enabled', file: 'call-watch.js' },
  // Daily own-document expiry watch (2026-10-18): Agent-inbox reports to the owner at 30/14/7 days and on expiry. Dark until Jo says go.
  { name: 'COMPANY_DOC_EXPIRY_ENABLED', polarity: 'enabled', file: 'company-doc-expiry.js' },
  // Supplier price ledger slice 6 (2026-12-20): real provider calls from the callable, and the weekly refresh.
  { name: 'RETAIL_PRICE_CHECK_ENABLED', polarity: 'enabled', file: 'price-retail-check.js' },
  { name: 'PRICE_REFRESH_ENABLED', polarity: 'enabled', file: 'price-retail-check.js' },
  // Daily independent-sub paperwork watch (2026-10-19): Agent-inbox reports to the owner when a sub's insurance certificate or license is near its end. Never a sub or customer. Dark until Jo says go.
  { name: 'SUB_PAPERWORK_WATCH_ENABLED', polarity: 'enabled', file: 'sub-paperwork-watch.js' },
  // Monday owner digest (2026-10-22): ONE Agent-inbox report to the owner (collected last week, estimates awaiting signature, calls to return, jobs this week). Never a customer or rep. Dark until Jo says go.
  { name: 'OWNER_WEEKLY_DIGEST_ENABLED', polarity: 'enabled', file: 'owner-weekly-digest.js' },
  // Monday money email (2026-12-27, J-058): ONE email to the platform owner (lead spend, jobs won by source, margins, unpaid balances). Never a customer or rep. On since 2026-12-27 (Joe).
  { name: 'MONDAY_MONEY_ENABLED', polarity: 'enabled', file: 'monday-money.js' },
  // Team leaderboard rows (2026-11-09, NBD OS P2): leaderboard/{uid} per member every 30 min. Counts only, never a message. On since 2026-11-09 (Jo).
  { name: 'LEADERBOARD_AGGREGATE_ENABLED', polarity: 'enabled', file: 'leaderboard-aggregate.js' },
  // Call retention (2026-11-09, Call to Close Q7): daily 03:20 ET, transcripts + briefs 24 months, CRM audio copies 12 months, Drive untouched. Dry-run (counts only) until Jo says go.
  { name: 'CALL_RETENTION_ENABLED', polarity: 'enabled', file: 'call-retention.js' },
  // ...and its Thursday phases (2026-11-25, roadmap step 17C): thursday_calls recordings 12 months, transcripts 24. Act only with CALL_RETENTION_ENABLED too; otherwise dry (logs what they would delete).
  { name: 'CALL_RETENTION_THURSDAY_ENABLED', polarity: 'enabled', file: 'call-retention.js' },
  // Away mode: the 15-min tick that tells the backup person (dry-run until Jo
  // says go). Ending an expired window is NOT behind this gate.
  { name: 'AWAY_MODE_ENABLED', polarity: 'enabled', file: 'away-mode.js' },
  // Thursday per-label caller playbooks (2026-10-12): the caller lookup adds the
  // playbook / label kind / handled / away wording. Not a cron. DARK until Jo says go.
  { name: 'THURSDAY_LABEL_PLAYBOOKS_ENABLED', polarity: 'enabled', file: 'integrations/thursday.js' },
  // Missed-lead-alert re-send (every 10 min, email + push to Jo): ON unless killed.
  { name: 'LEAD_ALERT_WATCHDOG_DISABLED', polarity: 'disabled', file: 'lead-alert-watchdog.js' },
  // Per-job cron watcher (every 30 min, bell + push to Jo; daytime except call/text ingest): ON unless killed.
  { name: 'CRON_DEADMAN_DISABLED', polarity: 'disabled', file: 'cron-deadman.js' },
  // Office planner (2026-11-25, roadmap step 17B): 08/12/17 ET, the CRM lanes into the Agent inbox for opted-in companies. A no-op until Jo says go.
  { name: 'OFFICE_PLANNER_ENABLED', polarity: 'enabled', file: 'office-planner.js' },
  // Text Inbox ingest (SMS Backup & Restore → phone_texts): dry-run until Jo says go.
  { name: 'TEXT_INBOX_ENABLED', polarity: 'enabled', file: 'text-inbox.js' },
  // Receipt inbox reader (2026-11-04): submitInboxReceipt is a dry run (reads and spends nothing) until Jo says go. Not a cron.
  { name: 'RECEIPT_INBOX_ENABLED', polarity: 'enabled', file: 'receipt-inbox.js' },
  // Text notes (AI per conversation-day): dry-run until texts flow and Jo says go.
  { name: 'TEXT_NOTES_ENABLED', polarity: 'enabled', file: 'text-inbox.js' },
  { name: 'REVIEW_NUDGE_ENABLED', polarity: 'enabled', file: 'review-request-nudge.js' },
  { name: 'STORM_TEXT_ENABLED', polarity: 'enabled', file: 'storm-watch.js' },
  { name: 'STORM_NWS_TEXT_ENABLED', polarity: 'enabled', file: 'sms-functions.js' },
  { name: 'STORM_CONFIRM_TEXT_ENABLED', polarity: 'enabled', file: 'storm-poller.js' },
  // Social Studio publisher kill switch (per-company on/off lives in
  // companies/{id}/social_settings/config, default OFF).
  { name: 'SOCIAL_PUBLISHER_DISABLED', polarity: 'disabled', file: 'social-studio.js' },
  // Social Studio's Google Business posting stub: OFF until API access lands.
  { name: 'SOCIAL_GBP_ENABLED', polarity: 'enabled', file: 'social-studio.js' },
  { name: 'VISUALIZER_IMAGEGEN_ENABLED', polarity: 'enabled', file: 'visualizer-image-gen.js' },
  { name: 'WEEKLY_DIGEST_ENABLED', polarity: 'enabled', file: 'weekly-digest.js' },
  // Not a cron: a lead trigger that writes jobs/j1 + activeJobId onto live
  // leads (multi-job phase 1). OFF until Jo says go (2026-09-30).
  { name: 'JOBS_MIRROR_ENABLED', polarity: 'enabled', file: 'jobs-mirror.js' },
  { name: 'MONTHLY_OVERHEAD_ALERT_DISABLED', polarity: 'disabled', file: 'monthly-overhead-alert.js' },
  { name: 'STRIPE_LEDGER_DISABLED', polarity: 'disabled', file: 'stripe-ledger.js' },
  { name: 'GOOGLE_CALENDAR_SYNC_DISABLED', polarity: 'disabled', file: 'google-calendar.js' },
  // Not a cron: the Grok Bot team's CRM connection (crmMcp). ON unless set.
  { name: 'AGENT_MCP_DISABLED', polarity: 'disabled', file: 'agent-mcp.js' },
  // E-sign reminders + link expiry (2026-10-04, replaced BoldSign's). ON unless set.
  { name: 'ESIGN_REMINDERS_DISABLED', polarity: 'disabled', file: 'esign-reminders.js' },
  // Not a cron: NBD's Twilio line webhooks (/api/twilio/*, 2026-10-06). DARK
  // until A2P is approved and Jo flips it (fixed TwiML, nothing written).
  { name: 'TWILIO_INBOUND_ENABLED', polarity: 'enabled', file: 'twilio-line.js' },
  // Speed-to-lead (2026-10-15): the Call Center ingest auto-texts a missed
  // caller with stored web-form consent (missed-call-autotext.js). DARK until
  // the A2P campaign is approved; the one-tap reply DRAFT is not behind it.
  { name: 'MISSED_CALL_AUTOTEXT_ENABLED', polarity: 'enabled', file: 'call-center.js' },
  // Not a cron: one missed-call rule for Joe's cell and the Twilio line
  // (2026-12-29, needs the flag above too). DARK until Joe turns it on.
  { name: 'MISSED_CALL_ONE_RULE_ENABLED', polarity: 'enabled', file: 'missed-call-one-rule.js' },
  // Automatic homeowner review ask (2026-10-15, reviewAskAutoSweep 10:00 ET):
  // the email is live on nobigdeal-pro; the text is DARK until A2P approval.
  { name: 'REVIEW_ASK_AUTO_EMAIL_ENABLED', polarity: 'enabled', file: 'review-ask-auto.js' },
  { name: 'REVIEW_ASK_AUTO_TEXT_ENABLED', polarity: 'enabled', file: 'review-ask-auto.js' },
  // The review ask for OTHER companies, email only (2026-11-26, reviewAskTenantSweep 11:00 ET): DARK.
  { name: 'REVIEW_ASK_TENANTS_ENABLED', polarity: 'enabled', file: 'review-ask-tenant.js' },
  // Not a cron: the Apple Health weight Shortcut endpoint (2026-10-20). Its real
  // on-switch is the Firestore doc system/healthShortcut {enabled:true} (dark
  // until Jo flips it in the console); this env var is the emergency kill switch.
  { name: 'HEALTH_SHORTCUT_DISABLED', polarity: 'disabled', file: 'health-shortcut.js' },
  // Not a cron: the Secure Document Link master switch (2026-11-04). Off = /report/<token> behaves exactly as before and a secure link is unavailable. DARK until Jo says go.
  { name: 'SECURE_DOC_LINK_ENABLED', polarity: 'enabled', file: 'doc-link-logic.js' },
  // Not a cron: the customer view log (2026-12-30, J-129): what a customer opened, when and how long it was on screen, on their record. Logs only. DARK until Joe says go.
  { name: 'VIEW_LOG_ENABLED', polarity: 'enabled', file: 'view-log-logic.js' },
  // Hourly secure-link follow-up sweep (2026-11-04): ONE Agent-inbox reminder to the owner 24h after a first open. Never the customer. Dry-run until Jo says go.
  { name: 'DOC_LINK_FOLLOWUP_ENABLED', polarity: 'enabled', file: 'doc-link-followup.js' },
  // Not a cron: the two Firestore triggers that send the portal key-moment emails (2026-11-04). DARK until Jo says go; also needs messaging_controls/automations portalMomentEmail.
  { name: 'PORTAL_MOMENT_EMAILS_ENABLED', polarity: 'enabled', file: 'portal-moments.js' },
  // Server mail feed (2026-11-25, roadmap step 17 part A): every 15 min, a READ-ONLY redacted copy of new iCloud + Gmail inbox mail. Needs the mail secrets too. Dark until Joe says go.
  { name: 'MAIL_FEED_ENABLED', polarity: 'enabled', file: 'mail-feed.js' },
  // Storm-tips email (2026-11-26): Joe's manual send AND the daily schedule need it; the schedule also needs automations.stormTipsEmail. Dark until Joe says go.
  { name: 'STORM_TIPS_EMAIL_ENABLED', polarity: 'enabled', file: 'storm-tips-email.js' },
  // Each company's own texting sender (2026-12-12): the monthly run that bills each company its
  // own Twilio campaign and number fees (textSenderMonthlyFees, 1st of the month 09:00 ET) needs
  // BOTH: the platform switch and real Twilio calls. Dark until Joe says go.
  { name: 'TENANT_TEXT_SENDERS_ENABLED', polarity: 'enabled', file: 'tenant-text-sender-fns.js' },
  { name: 'TWILIO_ISV_LIVE_ENABLED', polarity: 'enabled', file: 'tenant-text-sender-fns.js' },
];

/**
 * Reads `env` (normally process.env) and returns each gate's live on/off
 * state, respecting its polarity.
 */
function gateStatus(env) {
  return CRON_GATES.map((g) => {
    const raw = env[g.name];
    const on = g.polarity === 'enabled' ? raw === 'true'
      : g.polarity === 'default-on' ? raw !== 'false'
      : raw !== 'true';
    return { name: g.name, file: g.file, polarity: g.polarity, raw: raw || '(unset)', on };
  });
}

module.exports = { CRON_GATES, gateStatus };
