/**
 * integrations/heartbeat-plan.js — which Healthchecks.io check each cron pings.
 *
 * WHY (2026-10-04)
 * ────────────────
 * 35 scheduled functions, and Healthchecks' free tier holds 20 checks. With
 * one slug per cron (the wrapper's old default), 15 crons pinged slugs that
 * could never have a check behind them — invisible by construction, and
 * nothing said which. This file is the explicit plan: every cron is listed,
 * high-stakes crons keep a dedicated check (slug = kebab-case export name, the
 * same slug they always sent, so checks Jo already created keep working), and
 * low-stakes crons on a similar cadence SHARE one check.
 *
 * What a shared check does and does not catch: any member's throw pings
 * `<slug>/fail` and turns the check red (so failures are never hidden); but a
 * member that silently STOPS while a sibling keeps pinging is not caught.
 * That is the deliberate trade for staying inside 20 — only crons where a
 * silent stop is low-stakes (cleanup, nudges, syncs with their own visible
 * output) are grouped.
 *
 * `exempt: '<YYYY-MM-DD> reason'` opts a cron out of pinging entirely (none
 * today). tests/cron-heartbeat.test.js fails CI when a cron is missing here,
 * an entry names no cron, a slug lacks period/grace, or the plan needs more
 * than MAX_CHECKS checks. Jo's checks to create:
 * documentation/runbooks/HEALTHCHECKS-SETUP.md (the table there is pinned to
 * this file by the same test).
 *
 * period / grace are what to type into the check (Simple schedule), or a cron
 * expression + timezone where the cadence is not a fixed interval.
 */
'use strict';

const MAX_CHECKS = 20; // Healthchecks.io free "Hobbyist" tier

/** Shared / dedicated checks: slug → schedule to configure. */
const CHECKS = {
  // ── dedicated: a silent stop here costs money, data, or a missed customer
  'email-queue-worker':      { period: '1 minute',  grace: '10 minutes', why: 'every outbound email rides this queue' },
  'on-appointment-reminder': { period: '15 minutes', grace: '30 minutes', why: 'appointment reminders' },
  'daily-firestore-backup':  { period: '1 day',     grace: '6 hours',    why: 'the nightly backup' },
  'backup-freshness-cron':   { period: '1 day',     grace: '3 hours',    why: 'the alarm on the backup' },
  'migrations-tick':         { period: '1 day',     grace: '12 hours',   why: 'went silent 2026-08-31 with nothing watching' },
  'stripe-ledger-reconcile': { period: '1 day',     grace: '6 hours',    why: 'money ledger' },
  'enforce-lapsed-seats':    { period: '1 day',     grace: '6 hours',    why: 'billing / seat access' },
  'health-digest-cron':      { period: '1 day',     grace: '6 hours',    why: 'daily health digest' },
  'lead-follow-up-sweep':    { period: '3 hours',   grace: '4 hours',    why: 'follow-up to untouched new leads' },
  'storm-poller':            { period: '30 minutes', grace: '1 hour',    why: 'the one storm poller (#2148) — storm alert texts + NWS watch' },
  'social-publisher':        { period: '5 minutes', grace: '30 minutes', why: 'scheduled Social Studio posts go out (#2162); removed-member storage-move resume (#2271)' },
  'mail-feed':               { period: '15 minutes', grace: '1 hour',    why: 'read-only iCloud + Gmail inbox copy (2026-11-25); its own check so a mailbox that stays broken cannot flap a shared one' },
  // ── shared: same cadence, failures still surface via /fail
  'calls-texts-ingest':      { period: '30 minutes', grace: '1 hour',    why: 'call recordings, transcripts, texts in' },
  'hourly-crons':            { period: '1 hour',    grace: '2 hours',    why: 'abandoned-estimate recovery + text notes' },
  'call-followups':          { period: '12 hours',  grace: '1 hour',     why: 'call watch (2h, 08-20 ET) + promise sweep (07:15/15:15 ET)' },
  'daily-retention':         { period: '1 day',     grace: '6 hours',    why: 'cleanup / retention jobs (incl. promise cleanup, Reel cleanup)' },
  'daily-customer-touches':  { period: '1 day',     grace: '6 hours',    why: 'morning digests + nudges to Jo; e-sign reminders to signers (10:00 ET); invoice overdue sweep (08:15 ET)' },
  'daily-syncs':             { period: '1 day',     grace: '6 hours',    why: 'GBP reviews, Google Calendar reconcile, hail match, website lead-gateway probe' },
  'weekly-crons':            { period: '1 week',    grace: '12 hours',   why: 'weekly digest (Mon) + dormant-lead nudge (Wed) + vendor-config export (Sun)' },
  'monthly-crons':           { period: 'cron 0 7 1 * * (America/New_York)', grace: '12 hours', why: 'marketing report + overhead alert + texting fees, 1st of month' },
};

/** Every scheduled export → { slug } | { exempt: 'YYYY-MM-DD reason' }. */
const PLAN = {
  emailQueueWorker:          { slug: 'email-queue-worker' },
  onAppointmentReminder:     { slug: 'on-appointment-reminder' },
  dailyFirestoreBackup:      { slug: 'daily-firestore-backup' },
  backupFreshnessCron:       { slug: 'backup-freshness-cron' },
  migrationsTick:            { slug: 'migrations-tick' },
  stripeLedgerReconcile:     { slug: 'stripe-ledger-reconcile' },
  enforceLapsedSeats:        { slug: 'enforce-lapsed-seats' },
  healthDigestCron:          { slug: 'health-digest-cron' },
  leadFollowUpSweep:         { slug: 'lead-follow-up-sweep' },
  stormPoller:               { slug: 'storm-poller' },      // #2148: replaced checkStormAlerts + stormWatch
  socialPublisher:           { slug: 'social-publisher' },  // #2162: every 5 min
  resumeMemberStorageMoves:  { slug: 'social-publisher' },  // #2271: every 5 min; shares the 5-min check (a stall leaves a removed member's folder locked, no data loss)

  callCenterIngest:          { slug: 'calls-texts-ingest' },
  callCenterTranscribe:      { slug: 'calls-texts-ingest' },
  textInboxIngest:           { slug: 'calls-texts-ingest' },
  leadAlertWatchdog:         { slug: 'calls-texts-ingest' }, // 2026-10-07: every 10 min; a /fail = a lead reached nobody even on the re-send
  mailFeed:                  { slug: 'mail-feed' }, // 2026-11-25: every 15 min, read-only iCloud + Gmail inbox copy; a /fail = a mailbox sign-in or read failed. Own check: a revoked password fails every run, which would flap calls-texts-ingest against its 10-min siblings
  thursdayRecordingRetry:    { slug: 'calls-texts-ingest' }, // 2026-12-11: every 30 min, re-copies Thursday recordings whose first copy failed (Storage only, sends nothing)
  cronDeadman:               { slug: 'calls-texts-ingest' }, // 2026-11-22: every 30 min, per-job ledger watcher; a /fail = it alerted Joe; pipeline-deadman watches it

  runAbandonRecovery:        { slug: 'hourly-crons' },
  textInboxNotes:            { slug: 'hourly-crons' },
  docLinkFollowupSweep:      { slug: 'hourly-crons' }, // 2026-11-04: :17 past each hour, secure-link 24h reminder to the owner (never a customer)
  leaderboardAggregate:      { slug: 'hourly-crons' }, // 2026-11-09: every 30 min, team leaderboard rows (counts only, never a message)
  messagingWatch:            { slug: 'hourly-crons' }, // 2026-10-19: :05 past each hour, alert thresholds over the send ledgers (owner only, never a customer)

  callWatch:                 { slug: 'call-followups' },
  callCenterSweep:           { slug: 'call-followups' },
  visitCaptureSweep:         { slug: 'calls-texts-ingest' }, // 2026-10-13: visit recordings, same 30-minute cadence
  awayModeTick:              { slug: 'call-followups' }, // away-mode lane: every 15 min; give it its own check for an independent dead-man

  firestoreBackupRetention:  { slug: 'daily-retention' },
  auditLogRetentionCron:     { slug: 'daily-retention' },
  recordingRetentionCron:    { slug: 'daily-retention' },
  pdfRenderRetention:        { slug: 'daily-retention' },
  promiseCleanup:            { slug: 'daily-retention' }, // #2148: 02:30 ET
  reelCleanup:               { slug: 'daily-retention' }, // #2162: 04:15 ET
  callRetention:             { slug: 'daily-retention' }, // 2026-11-09: 03:20 ET, call transcripts/briefs 24 mo, CRM audio 12 mo
  visitBinSweep:             { slug: 'daily-retention' }, // 2026-11-20: 03:40 ET, recordings Bin items past 30 days (never a Held one)

  dailyLeadDigest:           { slug: 'daily-customer-touches' },
  morningBrief:              { slug: 'daily-customer-touches' },
  onFollowUpDue:             { slug: 'daily-customer-touches' },
  onYardSignPickupDue:       { slug: 'daily-customer-touches' },
  anniversaryAutoTouch:      { slug: 'daily-customer-touches' },
  reviewRequestNudge:        { slug: 'daily-customer-touches' },
  subPaperworkWatch:         { slug: 'daily-customer-touches' }, // 2026-10-19: 09:15 ET, sub insurance / license expiry reports to the owner (no sub or customer is touched; shares the daily-to-Jo check)
  companyDocExpiryWatch:     { slug: 'daily-customer-touches' }, // 2026-10-18: 09:00 ET, own-document expiry reports to the owner (no customer is touched; shares the daily-to-Jo check)
  onAfterInstallDay:         { slug: 'daily-customer-touches' }, // #2147: 07:15 ET push to Jo
  esignReminderSweep:        { slug: 'daily-customer-touches' }, // #2166: 10:00 ET signer reminders
  reviewAskAutoSweep:        { slug: 'daily-customer-touches' }, // 2026-10-15: 10:00 ET automatic review ask
  reviewAskTenantSweep:      { slug: 'daily-customer-touches' }, // 2026-11-26: 11:00 ET review ask for other companies (email, dark)
  stormTipsSweep:            { slug: 'daily-customer-touches' }, // 2026-11-26: 11:00 ET storm-tips email schedule (dark)
  invoiceOverdueSweep:       { slug: 'daily-customer-touches' }, // R4 dates: 08:15 ET overdue flags
  officePlanner:             { slug: 'daily-customer-touches' }, // 2026-11-25: 08/12/17 ET, CRM lanes into the Agent inbox (reminders + drafts for the owner; nothing is sent)

  syncGbpReviews:            { slug: 'daily-syncs' },
  googleCalendarReconcile:   { slug: 'daily-syncs' },
  hailMatchCron:             { slug: 'daily-syncs' },
  meshHailCron:              { slug: 'daily-syncs' },
  leadGatewayProbe:          { slug: 'daily-syncs' },   // 2026-11-26: daily 09:00 ET; a /fail = a website lead submit would fail right now (Joe is also texted)

  weeklyDigest:              { slug: 'weekly-crons' },
  dormantLeadNudge:          { slug: 'weekly-crons' },
  weeklyVendorConfigExport:  { slug: 'weekly-crons' }, // Sun 04:30 ET config snapshot
  ownerWeeklyDigest:         { slug: 'weekly-crons' }, // Mon 07:30 ET owner digest into the Agent inbox
  mondayMoneyEmail:          { slug: 'weekly-crons' }, // Mon 07:45 ET money email to the owner
  priceRetailRefresh:        { slug: 'weekly-crons' }, // Mon 05:00 ET live shelf prices for watched retail offers (dark)

  monthlyMarketingReport:    { slug: 'monthly-crons' },
  monthlyOverheadAlertCron:  { slug: 'monthly-crons' },
  textSenderMonthlyFees:     { slug: 'monthly-crons' }, // 2026-12-12: 09:00 ET on the 1st, each company's own texting fees (dark)
};

/**
 * The slug a cron pings, or null when exempt. Unknown names return undefined
 * so the wrapper can fall back to the kebab-case default (a cron added without
 * a plan entry still pings — and CI fails until the plan says where).
 */
function planFor(name) {
  if (!name || !Object.prototype.hasOwnProperty.call(PLAN, name)) return undefined;
  const e = PLAN[name];
  return e.exempt ? null : e.slug;
}

module.exports = { PLAN, CHECKS, MAX_CHECKS, planFor };
