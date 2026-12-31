/**
 * tests/cron-gate-drift.test.js — the cron-gate registry can't fall out of
 * sync with the code it describes.
 *
 * functions/cron-gates.js is the one place that lists every feature-gate env
 * var a scheduled function checks before it does real work (the prod-flags
 * panel reads it through flags-registry.js; the health digest's "Cron Gates"
 * table that used to read it was removed 2026-12-10). A hand-copied second list
 * anywhere else is exactly how one of these silently drifts: a new cron ships
 * with its own gate and never gets added here, or a rename leaves a stale entry
 * that no code reads any more — either way the list quietly stops telling the
 * truth. This scans the real
 * functions/ tree for every `process.env.X_ENABLED` / `process.env.X_DISABLED`
 * read and asserts the set matches the registry exactly, in both directions.
 *
 * The last block requires health-digest.js, which needs functions/node_modules
 * (CI installs them for the node bucket). Run: node tests/cron-gate-drift.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FN_DIR = path.join(ROOT, 'functions');

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const { CRON_GATES, gateStatus } = require(path.join(FN_DIR, 'cron-gates.js'));

// ── Walk functions/ for every process.env.X_ENABLED / X_DISABLED read ──────
function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (entry.name.endsWith('.js')) out.push(p);
  }
}
const files = [];
walk(FN_DIR, files);

const foundNames = new Set();
const foundInFile = new Map(); // name -> Set<relative file path>
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const re = /process\.env\.([A-Z_]+_(?:ENABLED|DISABLED))/g;
  let m;
  while ((m = re.exec(src))) {
    foundNames.add(m[1]);
    const rel = path.relative(FN_DIR, f).split(path.sep).join('/');   // gates in functions/<dir>/ register as 'dir/file.js' on every OS
    if (!foundInFile.has(m[1])) foundInFile.set(m[1], new Set());
    foundInFile.get(m[1]).add(rel);
  }
}

console.log('\nCRON GATE REGISTRY — functions/cron-gates.js vs. the real code\n');

const registryNames = new Set(CRON_GATES.map((g) => g.name));

const missingFromRegistry = [...foundNames].filter((n) => !registryNames.has(n));
ok('every gate the code actually checks is registered in cron-gates.js',
  missingFromRegistry.length === 0, JSON.stringify(missingFromRegistry));

const staleInRegistry = [...registryNames].filter((n) => !foundNames.has(n));
ok('every registered gate is actually checked by some function (no stale entries)',
  staleInRegistry.length === 0, JSON.stringify(staleInRegistry));

// 14 → 15 on 2026-09-30: JOBS_MIRROR_ENABLED (multi-job phase 1, ships off).
// 15 → 16 on 2026-10-01: MORNING_BRIEF_ENABLED (06:45 owner brief, ships off).
// 22 (2026-10-02): + AGENT_MCP_DISABLED, the Grok Bot team's CRM connection.
// 23 (2026-10-02): + CALL_WATCH_ENABLED, the every-2-hours call check.
// 24 since 2026-10-04: ESIGN_REMINDERS_DISABLED (esign-reminders.js).
// 29 (2026-10-06): + TWILIO_INBOUND_ENABLED, the Twilio line's dark switch.
// 30 (2026-10-07): + LEAD_ALERT_WATCHDOG_DISABLED, the missed-lead-alert re-send's kill switch.
// 31 (2026-10-12): + AWAY_MODE_ENABLED, the away-mode backup tick's notify switch.
// 32 (2026-10-12): + THURSDAY_LABEL_PLAYBOOKS_ENABLED, Thursday's per-label playbooks (dark).
// 33 (2026-10-15): + MISSED_CALL_AUTOTEXT_ENABLED, the missed-call auto-text (dark until A2P).
// 35 (2026-10-15): + REVIEW_ASK_AUTO_EMAIL_ENABLED / REVIEW_ASK_AUTO_TEXT_ENABLED, the automatic review ask.
// 36 (2026-10-18): + COMPANY_DOC_EXPIRY_ENABLED, the own-document expiry watch (dark).
// 37 (2026-10-18): + MORNING_BRIEF_DELTA_ENABLED, the brief's delta mode (dark).
ok('the registry has exactly 61 gates (update this pin deliberately if that changes; +1 on 2026-12-30: VIEW_LOG_ENABLED (the customer view log, dark); +1 on 2026-12-29: MISSED_CALL_ONE_RULE_ENABLED; +1 on 2026-12-27: MONDAY_MONEY_ENABLED; +2 on 2026-12-20: RETAIL_PRICE_CHECK_ENABLED, PRICE_REFRESH_ENABLED (supplier price ledger slice 6); +2 on 2026-12-12: TENANT_TEXT_SENDERS_ENABLED, TWILIO_ISV_LIVE_ENABLED (the monthly texting-fee run); +1 on 2026-11-26: STORM_TIPS_EMAIL_ENABLED; +1 on 2026-11-26: REVIEW_ASK_TENANTS_ENABLED; +1 on 2026-11-25: OFFICE_PLANNER_ENABLED; +1 on 2026-11-25: CALL_RETENTION_THURSDAY_ENABLED; +1 on 2026-11-25: MAIL_FEED_ENABLED; +1 on 2026-11-22: CRON_DEADMAN_DISABLED; +1 on 2026-11-04: PORTAL_MOMENT_EMAILS_ENABLED; +1 on 2026-11-04: RECEIPT_INBOX_ENABLED; +2 on 2026-11-04: SECURE_DOC_LINK_ENABLED, DOC_LINK_FOLLOWUP_ENABLED; +2 on 2026-10-19: STORM_NWS_TEXT_ENABLED, STORM_CONFIRM_TEXT_ENABLED; +1 SUB_PAPERWORK_WATCH_ENABLED; +1 on 2026-10-20: HEALTH_SHORTCUT_DISABLED; +1 on 2026-10-22: OWNER_WEEKLY_DIGEST_ENABLED; +1 on 2026-11-09: LEADERBOARD_AGGREGATE_ENABLED; +1 on 2026-11-09: CALL_RETENTION_ENABLED)',
  CRON_GATES.length === 61, String(CRON_GATES.length));

for (const g of CRON_GATES) {
  const files2 = foundInFile.get(g.name);
  ok(`${g.name} is actually read in ${g.file}`,
    !!files2 && files2.has(g.file), files2 ? JSON.stringify([...files2]) : '(not found anywhere)');
}

// ── gateStatus() polarity handling ──────────────────────────────────────
console.log('\ngateStatus() — polarity');
{
  const enabledOff = gateStatus({}).find((g) => g.name === 'HEALTH_DIGEST_ENABLED');
  ok('an "enabled"-polarity gate defaults OFF when unset', enabledOff.on === false);
  const enabledOn = gateStatus({ HEALTH_DIGEST_ENABLED: 'true' }).find((g) => g.name === 'HEALTH_DIGEST_ENABLED');
  ok('...and ON when set to the literal string "true"', enabledOn.on === true);
  const enabledJunk = gateStatus({ HEALTH_DIGEST_ENABLED: 'yes' }).find((g) => g.name === 'HEALTH_DIGEST_ENABLED');
  ok('...but NOT on any other truthy-looking value (no silent typo-enable)', enabledJunk.on === false);

  // 'default-on' (estimate-email.js / lead-followup.js): runs unless the literal 'false'.
  const defOn = gateStatus({}).find((g) => g.name === 'ESTIMATE_EMAIL_ENABLED');
  ok('a "default-on" gate defaults ON when unset (the code runs unless "false")', defOn.on === true && defOn.polarity === 'default-on');
  const defOff = gateStatus({ ESTIMATE_EMAIL_ENABLED: 'false' }).find((g) => g.name === 'ESTIMATE_EMAIL_ENABLED');
  ok('...and OFF only for the literal string "false"', defOff.on === false);
  const defJunk = gateStatus({ LEAD_FOLLOWUP_ENABLED: 'no' }).find((g) => g.name === 'LEAD_FOLLOWUP_ENABLED');
  ok('...a typo like "no" does not silently pause it (matches the code)', defJunk.on === true);

  const disabledOn = gateStatus({}).find((g) => g.name === 'MONTHLY_OVERHEAD_ALERT_DISABLED');
  ok('a "disabled"-polarity gate defaults ON (runs) when unset', disabledOn.on === true);
  const disabledOff = gateStatus({ MONTHLY_OVERHEAD_ALERT_DISABLED: 'true' }).find((g) => g.name === 'MONTHLY_OVERHEAD_ALERT_DISABLED');
  ok('...and OFF (skips) when set to the literal string "true"', disabledOff.on === false);
}

// ── the health digest email no longer carries the table (2026-12-10) ─────
// It was a ~50-row static settings table in a daily email (Jo: noise). The
// registry above is still read by flags-registry.js / the prod-flags panel; the
// email just does not repeat it.
console.log('\nhealth digest email — the Cron Gates table is gone from both emails');
{
  const HD = require(path.join(FN_DIR, 'health-digest.js'))._test;
  const base = {
    vision: { userTotal: 0, userCount: 0, topLeads: [] }, stripe: { total: 0, recentTypes: {} }, api: { total: 0, topUsers: [] },
    activity: { photos: 0, portalEvents: 0 }, imagePipe: { genuineRecent: false, noDocMatched: 0, noDocMatchedD2d: 0 },
    renderPdf: { attempted: false }, periodLabel: 'p', aiSpend: null, scorecard: null, emailQueue: { pending: 0, sending: 0, failed: 0 },
  };
  const gateNamesIn = (html) => CRON_GATES.filter((g) => html.includes(g.name)).length;
  const weekly = HD.buildEmailBody(Object.assign({}, base, { issues: [], title: 'NBD Pro · Weekly Health Summary', windowLabel: 'the last 7 days' }));
  ok('the weekly report has no Cron Gates heading or Gate/Function/State table', !/Cron Gates/.test(weekly) && !/>Gate<\/th>/.test(weekly) && !/>State<\/th>/.test(weekly));
  ok('...and does not list the gates (at most the one footer mention of its own flag)', gateNamesIn(weekly) <= 1, String(gateNamesIn(weekly)));
  const alertHtml = HD.buildAlertBody(Object.assign({}, base, { issues: HD.healthIssues({ vision: base.vision, renderPdf: base.renderPdf, imagePipe: base.imagePipe, emailQueue: { pending: 0, sending: 0, failed: 2 }, aiSpend: null, nowMs: Date.now() }) }));
  ok('the alert email has none either', !/Cron Gates/.test(alertHtml) && !/>Gate<\/th>/.test(alertHtml) && gateNamesIn(alertHtml) <= 1);
  ok('the registry itself is untouched: gateStatus still reports every gate', gateStatus({}).length === CRON_GATES.length && CRON_GATES.length > 12);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) { console.log('\nFAILED:'); for (const f of fails) console.log('  - ' + f); process.exit(1); }
