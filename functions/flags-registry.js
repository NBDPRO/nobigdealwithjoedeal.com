'use strict';

/**
 * functions/flags-registry.js — the ONE registry of every feature flag the
 * functions read from their runtime env, with a plain-English meaning and the
 * owner decision doc. Zero deps (tests/flags-registry-drift.test.js requires it
 * without functions/node_modules).
 *
 * Feeds the owner/admin-only `flagStatus` callable (handlers/integrations.js)
 * and the CRM panel at Settings -> Access -> "Live feature flags"
 * (docs/pro/js/prod-flags-panel.js). READ-ONLY: nothing here writes an env var.
 *
 * Kinds (how the code reads the value — mirrored from the code, not guessed):
 *   enabled     runs only when the value is the literal 'true'; unset = OFF
 *   default-on  runs unless the value is the literal 'false' ('false' = PAUSED)
 *   disabled    kill switch: runs unless the value is the literal 'true'
 *               ('true' = PAUSED); the polarity comes from cron-gates.js
 *   off-switch  runs unless the value is the literal 'off' ('off' = PAUSED)
 *   required    a hard requirement: 'true' (any case) = REQUIRED, else OFF
 *   one-on      ON only when the value is the literal '1' (QA-only switches)
 *   mode        a three-way switch: off | test | live (anything else = off)
 *
 * The 32 scheduled/trigger gates are NOT re-listed with their polarity here:
 * their kind is read from cron-gates.js (CRON_GATES), so the polarity has one
 * source. This file adds the meaning, group, doc and "dark" hint for each.
 *
 * `dark: true` = shipped dark and waiting for Jo's go-ahead; the panel shows
 * "dark - needs Jo's go" while the flag is OFF.
 *
 * SECRETS: this registry never holds a secret and the callable never returns
 * one. isSafeName() denies any name containing KEY/SECRET/TOKEN/PASSWORD, and
 * safeValue() only passes short plain tokens through.
 */

const { CRON_GATES } = require('./cron-gates');

const GROUPS = [
  'Calls & texts',
  'Alerts & away',
  'Customer follow-ups',
  'Money',
  'Public forms',
  'Experiments',
];

const ENV_DOC = 'functions/.env.nobigdeal-pro';

// name -> { group, meaning, doc, dark?, kind? (non-gate flags only), file? }
const ROWS = {
  // ── Calls & texts ───────────────────────────────────────────────────────
  CALL_CENTER_INGEST_ENABLED: { group: 'Calls & texts', doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Copies your Cube call recordings from Drive into the CRM every 30 minutes. Off = it only counts them.' },
  CALL_CENTER_TRANSCRIBE_ENABLED: { group: 'Calls & texts', doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Turns recent customer calls into a transcript, summary and follow-up task. Off = recordings only.' },
  CALL_CENTER_MULTI_TENANT_ENABLED: { group: 'Calls & texts', kind: 'enabled', file: 'call-center-logic.js', doc: 'documentation/projects/SESSION-2026-11-09-call-to-close-p2-tenantfeed.md',
    meaning: 'Lets another company\'s call recordings run through the call pipeline, only for a company whose own feed config is also switched on. Off = NBD only. Not before the lawyer review of recording and consent.' },
  CALL_CENTER_SWEEP_ENABLED: { group: 'Calls & texts', doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Emails you the "you said you would" list of open call promises, morning and afternoon.' },
  CALL_WATCH_ENABLED: { group: 'Calls & texts', doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Every 2 hours, 8 AM to 8 PM: a bell and push to you when a new call needs you or an update is slow.' },
  TENANT_TEXT_SENDERS_ENABLED: { group: 'Calls & texts', kind: 'enabled', file: 'tenant-text-sender-logic.js', dark: true, doc: 'documentation/projects/TENANT-TEXT-SENDERS-2026-12-12.md',
    meaning: 'Lets a company other than NBD text from its own approved number (its own Twilio subaccount, brand and campaign). Off = only NBD texts.' },
  TWILIO_ISV_LIVE_ENABLED: { group: 'Calls & texts', kind: 'enabled', file: 'tenant-text-sender-logic.js', dark: true, doc: 'documentation/projects/TENANT-TEXT-SENDERS-2026-12-12.md',
    meaning: 'Lets the platform admin\'s setup steps really call Twilio (some cost money). Off = each step only shows what it would send.' },
  TEXT_INBOX_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Takes in texts exported from your phone (SMS Backup and Restore) into the CRM. Off = dry run, nothing stored.' },
  TEXT_NOTES_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/architecture/CALL-CENTER-2026-10-01.md',
    meaning: 'Writes an AI note per customer text conversation each day. Off = dry run, no notes.' },
  TWILIO_INBOUND_ENABLED: { group: 'Calls & texts', doc: 'documentation/runbooks/TWILIO-LINE-GO-LIVE.md',
    meaning: 'Lets the Twilio line read inbound texts and forward inbound calls. Off = fixed message, nothing read or written. Also needs messaging_controls/automations.twilioInbound.' },
  THURSDAY_LABEL_PLAYBOOKS_ENABLED: { group: 'Calls & texts', doc: 'documentation/projects/THURSDAY-LABEL-PLAYBOOKS-2026-10-12.md',
    meaning: 'Thursday (the AI receptionist) gets per-label caller playbooks and away wording on a caller lookup.' },
  MISSED_CALL_AUTOTEXT_ENABLED: { group: 'Calls & texts', doc: 'documentation/runbooks/TWILIO-LINE-GO-LIVE.md',
    meaning: 'Auto-texts a missed caller who gave texting consent on a web form (8am-8pm, once a day). Off = Jo gets the one-tap reply draft only. Also needs messaging_controls/automations.missedCallAutotext.' },
  MISSED_CALL_ONE_RULE_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/runbooks/TWILIO-LINE-GO-LIVE.md',
    meaning: 'A customer who agreed to texts for that number and got nobody, or hung up on Thursday, gets one text, Mon-Sat 8am-6pm. Others: a draft. Also needs MISSED_CALL_AUTOTEXT_ENABLED and both console switches.' },
  LEAD_ACK_SMS_ENABLED: { group: 'Calls & texts', doc: ENV_DOC,
    meaning: 'Texts the homeowner a quick acknowledgement when a new lead arrives. Off = no acknowledgement text.' },
  MAIL_FEED_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/runbooks/MAIL-FEED-SETUP.md',
    meaning: 'Every 15 minutes: a read-only, masked copy of new iCloud (jd@, info@) and Gmail inbox mail for the office team. Never marks, moves or answers mail. Also needs the mail secrets. Off = nothing is read.' },
  STORM_TIPS_EMAIL_ENABLED: { group: 'Calls & texts', doc: 'documentation/projects/STORM-TIPS-EMAIL-2026-11-26.md',
    meaning: 'Storm-season tips email to guide subscribers who ticked the box (Joe presses send on /pro/storm-tips; the schedule also needs messaging_controls/automations stormTipsEmail). Off = nothing is sent.' },
  STORM_TEXT_ENABLED: { group: 'Calls & texts', doc: 'documentation/projects/AI-AUTOMATIONS-2026-10-04.md',
    meaning: 'Storm-watch texts to Storm Alert subscribers after hail. Also needs messaging_controls/automations stormText and a confirmed (replied YES) subscriber. Off = the watch runs but sends nothing.' },
  STORM_NWS_TEXT_ENABLED: { group: 'Calls & texts', doc: 'documentation/audit/MESSAGING-HARDENING-2026-10-19.md',
    meaning: 'NWS weather-alert texts to confirmed Storm Alert subscribers. Also needs messaging_controls/automations stormNwsText and integrations/stormAlerts.enabled=true. Off = the NWS half does not even fetch.' },
  STORM_CONFIRM_TEXT_ENABLED: { group: 'Calls & texts', doc: 'documentation/audit/MESSAGING-HARDENING-2026-10-19.md',
    meaning: 'Sends the one "reply YES to confirm" text to a new Storm Alert subscriber (double opt-in). Also needs messaging_controls/automations stormConfirmText. Off = nobody can become confirmed.' },

  // ── Alerts & away ───────────────────────────────────────────────────────
  AWAY_MODE_ENABLED: { group: 'Alerts & away', dark: true, doc: 'documentation/projects/AWAY-MODE-BACKUP-2026-10-12.md',
    meaning: 'The 15-minute tick that actually tells your backup person while you are away. Off = dry run, nobody is notified.' },
  LEAD_ALERT_WATCHDOG_DISABLED: { group: 'Alerts & away', doc: ENV_DOC,
    meaning: 'Re-sends the new-lead alert (email + push) every 10 minutes when nobody has opened it. PAUSED = no re-sends.' },
  CRON_DEADMAN_DISABLED: { group: 'Alerts & away', doc: 'documentation/runbooks/HEALTHCHECKS-SETUP.md',
    meaning: 'Every 30 minutes, checks each scheduled job on its own run record and tells you (bell + push) when one stopped or keeps failing: daytime only, except a dead call or text pipeline. PAUSED = dry run, nothing is sent.' },
  HEALTH_DIGEST_ENABLED: { group: 'Alerts & away', doc: 'documentation/runbooks/SPEND_KILLSWITCH.md',
    meaning: 'The daily ops health email to jd@. Off = the cron skips itself.' },
  MORNING_BRIEF_ENABLED: { group: 'Alerts & away', doc: ENV_DOC,
    meaning: 'The 6:45 AM appointment email to you. Off = no brief.' },
  MORNING_BRIEF_ABSORB_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/AI-AUTOMATIONS-2026-10-04.md',
    meaning: 'Folds the lead digest, call promises and review asks into the 6:45 brief. Off = three separate emails.' },
  MORNING_BRIEF_DELTA_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/MORNING-BRIEF-DELTA-2026-10-18.md',
    meaning: 'The 6:45 brief shows only what is new since yesterday and collapses the standing lists (signed jobs needing a week, open promises, review asks) to a count plus a link. Off = the brief repeats the full lists, as today.' },
  COMPANY_DOC_EXPIRY_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/COMPANY-DOC-EXPIRY-2026-10-18.md',
    meaning: 'Daily 9 AM: a note in your Agent inbox when your own insurance certificate, license or certification is 30, 14 or 7 days from expiring, or has expired. Never goes to a customer. Off = dry run, logs only.' },
  RETAIL_PRICE_CHECK_ENABLED: { group: 'Money', dark: true, doc: 'documentation/projects/LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md',
    meaning: 'Live store prices from SerpApi (Home Depot) and Apify (Menards, Lowe\'s) at your ZIPs, within your caps, filed as dated store prices. Never changes a cost or sell price. Off = dry run, nothing spent.' },
  PRICE_REFRESH_ENABLED: { group: 'Money', dark: true, doc: 'documentation/projects/LIVE-SUPPLIER-PRICING-DESIGN-2026-11-17.md',
    meaning: 'Mondays 5 AM: re-checks the store prices of the items you watch, within your request caps. Never changes a cost or a sell price. Off = dry run, logs counts only.' },
  SUB_PAPERWORK_WATCH_ENABLED: { group: 'Alerts & away', dark: true, doc: 'documentation/projects/SUB-PAPERWORK-2026-10-19.md',
    meaning: 'Daily 9:15 AM: a note in your Agent inbox when a sub insurance certificate or license is 30, 14 or 7 days from ending, or has ended. Never goes to a sub or customer. Off = dry run, logs only.' },
  OWNER_WEEKLY_DIGEST_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/WAVE3-ADDONS-RECON-2026-10-22.md',
    meaning: 'Monday 7:30 AM: one note in your Agent inbox with last week collected money, estimates awaiting signature (projected), calls to return and the jobs this week. Never goes to a customer or a rep. Off = dry run, logs only.' },
  MONDAY_MONEY_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/MONDAY-MONEY-EMAIL-2026-12-27.md',
    meaning: 'Monday 7:45 AM: one email to you only, with last week lead spend, jobs won by source, margins on finished jobs and unpaid balances. Never goes to a customer or a rep. Off = dry run, logs counts only.' },
  SEARCH_NUMBERS_ENABLED: { group: 'Alerts & away', kind: 'enabled', file: 'search-numbers.js', dark: true, doc: 'documentation/projects/SEARCH-NUMBERS-MONTHLY-EMAIL-2026-12-29.md',
    meaning: 'Adds Google search clicks, top searches and top pages to your monthly marketing email. Also needs your Search Console property saved and read access given. Off = the email reads as before.' },
  OFFICE_PLANNER_ENABLED: { group: 'Alerts & away', doc: 'documentation/audit/BOTS-AGENTS-SCHEDULES-REVIEW-2026-11-22.md',
    meaning: '8 AM, noon, 5 PM: new-lead, quiet-proposal and overdue reminders plus 30-day / one-year check-in drafts in your Agent inbox, for companies that turned it on. Nothing is sent. Off = does nothing.' },
  LEADERBOARD_AGGREGATE_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/NBD-OS-HOME-DESIGN-2026-11-09.md',
    meaning: 'Every 30 minutes: each member\'s counted doors, appointments, estimates sent and deals, today and this week, for the Team widget and the Leaderboard page. Counts only. Off = dry run, logs only.' },
  CALL_RETENTION_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/projects/SESSION-2026-11-09-call-to-close-p2-retention.md',
    meaning: 'Daily 3:20 AM: removes call transcripts and briefs after 24 months and the CRM audio copy after 12. Drive originals and held calls stay. Off = dry run, counts only.' },
  CALL_RETENTION_THURSDAY_ENABLED: { group: 'Calls & texts', dark: true, doc: 'documentation/projects/SESSION-2026-11-09-call-to-close-p2-retention.md',
    meaning: 'With call retention on: the same rules for Thursday calls: recordings after 12 months, transcripts and notes after 24. Held calls stay. Off = dry run, logs what it would remove.' },
  SECURE_DOC_LINK_ENABLED: { group: 'Customer follow-ups', doc: 'documentation/projects/DOC-TRACKER-2026-11-04.md',
    meaning: 'Master switch for Secure Document Link: password, tracked viewer page, open count and time with the page open. Off = links behave as before.' },
  VIEW_LOG_ENABLED: { group: 'Customer follow-ups', dark: true, doc: 'documentation/projects/VIEW-LOG-2026-12-30.md',
    meaning: 'Logs what each customer opened from your links, when, and how long it was on screen, in their Customer Activity. Alerts nobody, sends nothing, kept 180 days. Off = nothing new is logged.' },
  DOC_LINK_FOLLOWUP_ENABLED: { group: 'Customer follow-ups', dark: true, doc: 'documentation/projects/DOC-TRACKER-2026-11-04.md',
    meaning: 'Hourly: a note in your Agent inbox 24 hours after a customer first opens a secure link. Never goes to a customer. Off = dry run, logs only.' },
  WEEKLY_DIGEST_ENABLED: { group: 'Alerts & away', doc: 'documentation/runbooks/SPEND_KILLSWITCH.md',
    meaning: 'The weekly roll-up email. Off = dry run, not sent.' },
  MONTHLY_OVERHEAD_ALERT_DISABLED: { group: 'Alerts & away', doc: 'documentation/projects/WEEKLY_CADENCE.md',
    meaning: 'Monthly reminder that overhead is due to be reviewed. PAUSED = no reminder.' },
  PROMISE_CLEANUP_ENABLED: { group: 'Alerts & away', doc: 'documentation/projects/AI-AUTOMATIONS-2026-10-04.md',
    meaning: 'Nightly: marks a call promise kept only on explicit later evidence. Off = dry run, logs only.' },

  // ── Customer follow-ups ─────────────────────────────────────────────────
  ESTIMATE_EMAIL_ENABLED: { group: 'Customer follow-ups', doc: ENV_DOC,
    meaning: 'Estimate follow-up emails to homeowners. Live unless set to false (false = dry run, logs only).' },
  LEAD_FOLLOWUP_ENABLED: { group: 'Customer follow-ups', doc: ENV_DOC,
    meaning: 'Automatic follow-up to new leads that went quiet. Live unless set to false (false = skipped).' },
  PORTAL_MOMENT_EMAILS_ENABLED: { group: 'Customer follow-ups', doc: 'documentation/runbooks/PORTAL-MOMENT-EMAILS.md',
    meaning: 'Drafts the homeowner\'s project-page link email in Docs to review at inspection booked, build day set and job done. A person sends it. Also needs automations portalMomentEmail. NBD only. Off = no drafts.' },
  PORTAL_LINK_JOB_LIFE_ENABLED: { group: 'Customer follow-ups', kind: 'enabled', file: 'portal-link-life.js', dark: true, doc: 'documentation/runbooks/PORTAL-LINK-LIFE.md',
    meaning: 'One project page link per customer, good until 90 days after the job closes (two years at most). Off = still one link, good for 30 days from the last time it was shared.' },
  DORMANT_NUDGE_ENABLED: { group: 'Customer follow-ups', doc: 'documentation/runbooks/SPEND_KILLSWITCH.md',
    meaning: 'Nudges dormant leads to wake them up. Off = dry run, logs only.' },
  ANNIVERSARY_TOUCH_ENABLED: { group: 'Customer follow-ups', doc: 'documentation/runbooks/SPEND_KILLSWITCH.md',
    meaning: 'Job-anniversary note to past customers. Off = dry run, logs only.' },
  REVIEW_ASK_AUTO_EMAIL_ENABLED: { group: 'Customer follow-ups', doc: ENV_DOC,
    meaning: 'Emails each paid-in-full customer one Google review ask from jd@, 3-21 days after the money came in. Off = the rep nudge only.' },
  REVIEW_ASK_EMAIL_PHOTO_ENABLED: { group: 'Customer follow-ups', kind: 'enabled', file: 'review-ask-photo.js', doc: ENV_DOC,
    meaning: 'Puts the customer\'s own before/after photo (from their job in the CRM) in the review ask email. Off = the email without a photo.' },
  REVIEW_ASK_AUTO_TEXT_ENABLED: { group: 'Customer follow-ups', doc: 'documentation/runbooks/TWILIO-LINE-GO-LIVE.md',
    meaning: 'Texts the review ask to a customer with no email who gave texting consent on a web form (8am-9pm). Waits on A2P.' },
  REVIEW_ASK_V2_ENABLED: { group: 'Customer follow-ups', kind: 'enabled', file: 'review-ask-auto-logic.js', dark: true, doc: 'documentation/projects/REVIEW-ASK-V2-2026-11-26.md',
    meaning: 'Review ask v2: texts first (consented NBD customers, one ask per number per 180 days), email otherwise, plus one reminder 7 days later. Off = the v1 email-first ask.' },
  REVIEW_ASK_TENANTS_ENABLED: { group: 'Customer follow-ups', dark: true, doc: ENV_DOC,
    meaning: 'Emails one Google review ask to OTHER companies\' paid-in-full, completed customers, only for companies a platform admin approved and turned on. Also needs automations reviewAskTenantEmail. Off = nothing sent.' },
  REVIEW_LINK_APPROVED_ENABLED: { group: 'Customer follow-ups', kind: 'enabled', file: 'review-ask-tenant-logic.js', doc: 'documentation/projects/REVIEW-LINK-COMPANY-APPROVED-2026-11-27.md',
    meaning: 'Other companies\' portal review button and review sprint use only the review link a platform admin approved from the company profile; none = no link. Off = a team member\'s Google link.' },
  REVIEW_ASK_HEALTH_ENABLED: { group: 'Customer follow-ups', kind: 'enabled', file: 'review-ask-health-logic.js', doc: 'documentation/projects/REVIEW-ASK-S3-HEALTH-2026-11-26.md',
    meaning: 'Tracks carrier errors, STOP replies and email complaints for review asks, per company, and pauses a company that passes a limit (only a platform admin unpauses). Off = no review TEXT is sent at all; the email still goes.' },
  REVIEW_NUDGE_ENABLED: { group: 'Customer follow-ups', doc: ENV_DOC,
    meaning: 'Emails your reps the list of won jobs not yet asked for a review. Off = the bell row only.' },
  ESIGN_REMINDERS_DISABLED: { group: 'Customer follow-ups', doc: ENV_DOC,
    meaning: 'E-sign reminders and link expiry for unsigned documents. PAUSED = no reminders, links never expire.' },

  // ── Money ───────────────────────────────────────────────────────────────
  STRIPE_LEDGER_DISABLED: { group: 'Money', doc: 'documentation/projects/STRIPE-FULL-INTEGRATION-2026-09-29.md',
    meaning: 'Books Stripe payments onto CRM invoices. PAUSED = payments are not booked automatically.' },
  CARE_PLAN_MODE: { group: 'Money', kind: 'mode', file: 'care-plan-logic.js', doc: 'documentation/projects/ROOF-CARE-PLAN-2026-10-05.md',
    meaning: 'Roof Care Plan sales. off = nothing sells; test = only your invite links and ?preview=careplan; live = sells to everyone.' },
  NBD_MONEY_PAPER: { group: 'Money', kind: 'off-switch', file: 'money-paper.js', doc: ENV_DOC,
    meaning: 'Paper trail on invoice changes (money spine). "off" = the kill switch is on and it stops writing.' },
  RECEIPT_INBOX_ENABLED: { group: 'Money', doc: 'documentation/projects/RECEIPT-INBOX-PHASE1-2026-11-04.md',
    meaning: 'Receipt inbox reader: reads an uploaded receipt into a draft you approve. Off = dry run, reads and spends nothing.' },
  NBD_INVOICE_OVERDUE: { group: 'Money', kind: 'off-switch', file: 'invoice-overdue.js', doc: ENV_DOC,
    meaning: 'Daily overdue-invoice sweep. "off" = the sweep is skipped.' },
  NBD_CRM_STRIPE_INVOICES: { group: 'Money', kind: 'off-switch', file: 'stripe.js', doc: ENV_DOC,
    meaning: 'Pay Online mints a Stripe invoice for CRM invoices. "off" = falls back to the plain link.' },

  // ── Public forms ────────────────────────────────────────────────────────
  NBD_CONNECT_ALLOW_TEST_MODE: { group: 'Money', kind: 'one-on', file: 'stripe-connect-logic.js', doc: 'documentation/audit/INVOICE-PIPELINE-CORS-FIX-2026-09-08.md',
    meaning: 'QA only: lets Stripe Connect accept test-mode keys. Should always read OFF in production.' },
  TURNSTILE_REQUIRED: { group: 'Public forms', kind: 'required', file: 'integrations/turnstile.js', doc: 'documentation/runbooks/TURNSTILE-SETUP.md',
    meaning: 'If the Turnstile secret ever goes missing, public forms fail closed instead of letting everything through.' },
  FUNNEL_RECOVERY_ENABLED: { group: 'Public forms', doc: 'documentation/runbooks/SPEND_KILLSWITCH.md',
    meaning: 'Follows up people who started a public form but did not finish. Off = none sent.' },

  // ── Experiments ─────────────────────────────────────────────────────────
  JOBS_MIRROR_ENABLED: { group: 'Experiments', doc: ENV_DOC,
    meaning: 'Multi-job phase 1: keeps each lead\'s jobs/j1 copy in step with the lead. Off = leads are not mirrored.' },
  VISUALIZER_IMAGEGEN_ENABLED: { group: 'Experiments', doc: 'documentation/runbooks/VISUALIZER-KIE-PROVIDER.md',
    meaning: 'The roof visualizer\'s paid image generation. Off = no image spend.' },
  SOCIAL_PUBLISHER_DISABLED: { group: 'Experiments', doc: 'documentation/runbooks/SOCIAL-PUBLISHER-SETUP.md',
    meaning: 'Social Studio publisher global kill switch (each company still has its own on/off). PAUSED = nothing posts.' },
  SOCIAL_GBP_ENABLED: { group: 'Experiments', dark: true, doc: 'documentation/runbooks/SOCIAL-PUBLISHER-SETUP.md',
    meaning: 'Social Studio posting to Google Business. Off until Google API access is granted.' },
  GOOGLE_CALENDAR_SYNC_DISABLED: { group: 'Experiments', doc: ENV_DOC,
    meaning: 'Two-way Google Calendar sync. PAUSED = no sync.' },
  HEALTH_SHORTCUT_DISABLED: { group: 'Experiments', doc: 'documentation/runbooks/HEALTH-SHORTCUT.md',
    meaning: 'Kill switch for the Apple Health weight Shortcut. PAUSED = the endpoint answers 404 to everyone.' },
  AGENT_MCP_DISABLED: { group: 'Experiments', doc: 'documentation/projects/AI-AUTOMATIONS-2026-10-04.md',
    meaning: 'The Grok Bot team\'s read/notes connection to the CRM. PAUSED = bots are locked out.' },
};

// Non-gate flags need a `kind`; gates take their polarity from CRON_GATES.
const GATE_BY_NAME = {};
for (const g of CRON_GATES) GATE_BY_NAME[g.name] = g;

const FLAGS = Object.keys(ROWS).map((name) => {
  const r = ROWS[name];
  const gate = GATE_BY_NAME[name];
  return {
    name,
    kind: gate ? gate.polarity : r.kind,
    group: r.group,
    file: gate ? gate.file : r.file,
    meaning: r.meaning,
    doc: r.doc,
    dark: !!r.dark,
  };
});

// ── safety ────────────────────────────────────────────────────────────────
const SECRET_NAME_RE = /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL)/i;
function isSafeName(name) {
  return typeof name === 'string' && /^[A-Z][A-Z0-9_]{2,63}$/.test(name) && !SECRET_NAME_RE.test(name);
}
// A flag value is a short plain word ('true', 'off', 'live'). Anything else —
// a long string, a URL, something with punctuation or whitespace — is never
// echoed back. The case is kept EXACTLY: the code compares literals
// (=== 'true'), so 'TRUE' is OFF at runtime and must read as 'TRUE' here, not
// be folded to a flattering 'true'.
function safeValue(v) {
  if (v === undefined || v === null || v === '') return 'unset';
  const s = String(v);
  if (/^[A-Za-z0-9_-]{1,16}$/.test(s)) return s;
  return 'other';
}

function stateFor(kind, raw) {
  const v = raw === 'unset' ? '' : raw;
  switch (kind) {
    case 'enabled': return v === 'true' ? 'ON' : 'OFF';
    case 'disabled': return v === 'true' ? 'PAUSED' : 'ON';
    case 'default-on': return v === 'false' ? 'PAUSED' : 'ON';
    case 'off-switch': return v === 'off' ? 'PAUSED' : 'ON';
    case 'required': return v.toLowerCase() === 'true' ? 'ON' : 'OFF';   // turnstile.js lower-cases first
    case 'one-on': return v === '1' ? 'ON' : 'OFF';
    case 'mode': { const m = v.toLowerCase(); return m === 'live' ? 'ON' : (m === 'test' ? 'TEST' : 'OFF'); }   // carePlanMode() lower-cases
    default: return 'OFF';
  }
}

// Minimal dotenv parse limited to registry names (never returns anything else).
function parseCommitted(text) {
  const out = {};
  if (typeof text !== 'string') return out;
  const names = new Set(FLAGS.map((f) => f.name));
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && names.has(m[1])) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * env: the running env (process.env). committed: null (file unavailable) or the
 * parseCommitted() map. Returns one row per registered flag.
 */
function flagStatus(env, committed) {
  const e = env || {};
  return FLAGS.filter((f) => isSafeName(f.name)).map((f) => {
    const effective = safeValue(e[f.name]);
    const state = stateFor(f.kind, effective);
    let committedVal = null;
    let drift = null;
    if (committed) {
      committedVal = safeValue(committed[f.name]);
      drift = committedVal !== effective;
    }
    return {
      name: f.name, group: f.group, kind: f.kind, file: f.file, meaning: f.meaning,
      doc: f.doc, dark: f.dark, effective, state, committed: committedVal, drift,
    };
  });
}

/**
 * The whole `flagStatus` payload, as one pure function so a test can plant
 * secrets in `env` and scan what actually comes out (handlers/integrations.js
 * only reads the env file and calls this).
 */
function buildResponse(env, committedText, extra) {
  const committed = typeof committedText === 'string' ? parseCommitted(committedText) : null;
  const x = extra || {};
  return {
    flags: flagStatus(env, committed),
    groups: GROUPS.slice(),
    committedAvailable: committed !== null,
    revision: safeValue(x.revision) === 'other' ? null : (x.revision || null),
    generatedAtMs: Number(x.nowMs) || Date.now(),
  };
}

// ── Firestore feature flags (feature_flags/_default merged with feature_flags/{uid}) ──
// A DIFFERENT kind of flag from the env flags above: no process.env, nothing here is read by
// flagStatus, and FLAGS (and its pin in tests/flags-registry-drift.test.js) is unchanged. These are
// listed so every new dark flag has one registered name and an explicit default. Absent = the default.
// `default` must stay false for anything that ships dark. tests/flags-registry-drift.test.js checks
// the rows (name shape, default false, doc exists, the code that reads the name).
const FIRESTORE_FLAGS = [
  { name: 'thumbtackOpportunities', default: false, dark: true, file: 'opp-rules.js', doc: 'documentation/projects/THUMBTACK-OPPORTUNITIES-2026-11-04.md',
    meaning: 'Thumbtack Opportunities watcher: scoring, storage and draft filing. Off = every watcher callable refuses and files nothing. Reads and sends nothing on Thumbtack either way.' },
  { name: 'thumbtackOppSend', default: false, dark: true, file: 'opp-rules.js', doc: 'documentation/projects/THUMBTACK-OPPORTUNITIES-2026-11-04.md',
    meaning: 'RESERVED for the Thumbtack Opportunities sender (a later PR). Nothing reads it yet and no sender exists.' },
  { name: 'supplierPricing', default: false, dark: true, file: 'price-logic.js', doc: 'documentation/projects/LIVE-SUPPLIER-PRICING-2026-11-17.md',
    meaning: 'Supplier price ledger: the Stores & prices sheet and the two ledger callables. Off = the callables refuse and the screen is hidden. Per person. Never changes a cost book or an estimate.' },
  { name: 'docEvidenceFoundation', default: false, dark: true, file: 'doc-evidence.js', doc: 'documentation/projects/CLAUSE-EVIDENCE-FOUNDATION-2026-11-18.md',
    meaning: 'Contract send checks (blank price, address, names, placeholders refuse the send), the in-person signing evidence write and the remote-link consent box. Off = none run. Per person. New contracts only.' },
  { name: 'docClauseSetV1', default: false, dark: true, file: 'doc-evidence.js', doc: 'documentation/projects/CLAUSE-SET-V1-2026-11-18.md',
    meaning: 'Prints the clause set v1 (payment, late, change-order, lien, warranty, dispute and party text) on new contracts and refuses a send that lacks a Company Profile payment term. Off = every document is byte-identical. Per person.' },
  { name: 'docAtticAckV1', default: false, dark: true, file: 'doc-evidence.js', doc: 'documentation/projects/ATTIC-ACK-V1-2026-11-18.md',
    meaning: 'Attic, Ventilation & Moisture Acknowledgment: the rep attic panel, the signed form or not-inspected page, and the gate that stops a re-roof contract being sent or signed without one. Off = nothing changes. Per person. New contracts only.' },
  { name: 'docSignPanelV1', default: false, dark: true, file: 'doc-evidence.js', doc: 'documentation/projects/SIGN-LINK-PANEL-2026-11-18.md',
    meaning: 'Sign-link panel: Send for Signature shows a QR, Text link, Copy link, Email it and Make a new link; a link can be made with no email and lasts 14 days, or 30 for a contract. Off = the old prompt and 7-day email link. Per person.' },
  { name: 'docCardFeeV1', default: false, dark: true, file: 'card-fee.js', doc: 'documentation/projects/CARD-FEE-V1-2026-11-18.md',
    meaning: 'Credit-card fee rules (3% credit only, never debit or prepaid, none on Kentucky insurance), the fee line on receipt and invoice, the pay-page sentence. Off = nothing changes. No fee is charged yet: no funding-aware charge path exists.' },
  { name: 'quickQuoteFeeCap', default: false, dark: true, file: 'quick-quote-logic.js', doc: 'documentation/qa/QUICK-QUOTE-LIVE-TEST-2026-12-14.md',
    meaning: 'Quick Quote credit card fee held to what the card costs, never above 3% (needs the private cost setting cardFeeConfig). NBD invoices and receipts say the same. Off = a flat 3%, and live card links are refused. Set it on the NBD owner, or for everyone.' },
  { name: 'quickQuoteTwoOptions', default: false, dark: true, file: 'two-option-logic.js', doc: 'documentation/projects/TWO-OPTION-QUOTES-2026-12-30.md',
    meaning: 'Quick Quote with two whole choices: the customer picks one, and its price becomes the quote and the job value. Cash jobs only. Off = the choice is hidden, and the server refuses to send one or record a pick. Per person.' },
  { name: 'jobLock', default: false, dark: true, file: 'job-lock.js', doc: 'documentation/projects/JOB-LOCK-2026-12-29.md',
    meaning: 'Finished-job lock: a job that becomes closed and paid has its photos, reports, checklists, estimate, invoices and papers locked; an owner or manager unlocks in one logged tap. Off = no job locks. Jobs finished before it is on stay as they are.' },
  { name: 'photoNumbers', default: false, dark: true, file: 'photo-set.js', doc: 'documentation/projects/PHOTO-NUMBERS-2026-12-30.md',
    meaning: 'Photo numbers and one shared set per job: the customer page, photo reports, paid-job packets and supplement packets show only that job\'s shared photos, by shared number. Off = nothing is numbered. Run scripts/backfill-photo-numbers.js before turning it on.' },
  { name: 'crewSupplementPdfs', default: false, dark: true, file: 'job-paper-pdf.js', doc: 'documentation/projects/CREW-AND-SUPPLEMENT-PDFS-2026-12-29.md',
    meaning: 'Job PDFs on the customer page: the crew sheet (no prices or contacts) and a packet for each saved supplement (photos by place, photo log, storm record), saved in Documents. Off = no panel, and the server refuses. Per person. Nothing is sent.' },
  { name: 'supplementWriter', default: false, dark: true, file: 'supplement-writer.js', doc: 'documentation/projects/CREW-AND-SUPPLEMENT-PDFS-2026-12-29.md',
    meaning: 'Supplement window: a box for the words on each line and an opening, and "Draft the words" (AI on the server, every sentence checked). Off = no boxes, and the server refuses. Per person. Nothing is saved or sent by itself.' },
  { name: 'jobClips', default: false, dark: true, file: 'job-clips-logic.js', doc: 'documentation/projects/WALKTHROUGH-VIDEO-2026-12-29.md',
    meaning: 'Walkthrough videos on a job: upload, conversion, the silent copy a customer sees when a person marks it. Off = no card, every call refused, nothing converted or shown. Per person.' },
  { name: 'savedSignature', default: false, dark: true, file: 'signer-stamp.js', doc: 'documentation/projects/SAVED-SIGNATURE-2026-12-30.md',
    meaning: 'A person saves their own signature and initials in Settings and stamps one paper at a time, after their own face, fingerprint or PIN check; a drawn company signature on a paper sent by link asks for the same check. Off = drawn, no check. Per person.' },
  { name: 'contractPacket', default: false, dark: true, file: 'sign-packet.js', doc: 'documentation/projects/CONTRACT-PACKET-2026-12-29.md',
    meaning: 'Several papers behind one signing link, each signed on its own. Off = createSignPacket refuses and the customer page has no button; a link already sent keeps working. Per person.' },
];

module.exports = { buildResponse, FLAGS, GROUPS, ENV_DOC, FIRESTORE_FLAGS, flagStatus, parseCommitted, isSafeName, safeValue, stateFor, SECRET_NAME_RE };
