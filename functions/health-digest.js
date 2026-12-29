/**
 * health-digest.js — daily production health digest, emailed to the
 * platform owner. Closes the audit's "no production health monitoring"
 * gap with the simplest possible aggregator: scan recent collections,
 * summarize, drop in email_queue.
 *
 * Signals captured (per UTC day):
 *   - Total Vision spend (sum of userCostMeter writes in the period)
 *   - Top 5 leads by Vision cost burn
 *   - Anthropic token usage (sum across api_usage_daily uid+co buckets)
 *   - Stripe webhook activity (event count + any handlers we know fail)
 *   - photo upload counts (rough volume proxy)
 *   - customerAuditEvents volume (homeowner engagement proxy)
 *
 * Runs daily at 14:00 UTC (= 9am Eastern) but is QUIET unless it has news
 * (2026-12-10; it used to email every day, healthy or not, with a ~50-row
 * table of cron gates):
 *   - an ALERT when a problem is new or has changed shape (a newly failed
 *     queue row, a PDF renderer that stopped, a spend spike). A standing
 *     problem is not re-sent daily: the problem set is kept in
 *     integrations/healthDigest and compared on the next run;
 *   - a WEEKLY summary on Mondays (UTC): the full report, and the proof the
 *     alert path is alive when a whole week brought no alert.
 * Either one drops a single row into email_queue/ which the existing
 * emailQueueWorker drains, labelled [NBD Pro System] (system-mail.js).
 *
 * Disabled by default. Flip on by:
 *   firebase functions:config:set health.digest_enabled="true"  (legacy)
 *   OR set HEALTH_DIGEST_ENABLED=true env var in the deploy.
 */

'use strict';

const { onSchedule } = require('./integrations/heartbeat'); // heartbeat-wrapped drop-in for firebase-functions/v2/scheduler
const { logger } = require('firebase-functions/v2');
const { Timestamp, getFirestore, FieldPath } = require('firebase-admin/firestore');
const { FieldValue } = require('firebase-admin/firestore');
const AiSpend = require('./ai-spend');
const Scorecard = require('./ops-scorecard');
const SystemMail = require('./system-mail');
const Solar = require('./integrations/solar-measure');

// Destination — single recipient, the platform owner. Could become a
// multi-recipient allowlist if we ever onboard ops staff.
const RECIPIENT = 'jd@nobigdealwithjoedeal.com';

// Aggregate window: previous 24h ending at the function's invocation time.
const WINDOW_MS = 24 * 60 * 60 * 1000;

function fmtUsd(n) {
  return '$' + (Math.round(Number(n || 0) * 100) / 100).toFixed(2);
}
function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US');
}

async function gatherVisionSpend(db, cutoffMs) {
  // userCostMeter is keyed by `${uid}__${YYYY-MM}` — pull all for
  // current + previous month and sum updates whose `updatedAt` falls
  // inside the window.
  const now = new Date();
  const monthKeys = [
    now.toISOString().slice(0, 7),
    new Date(now.getTime() - 32 * 86_400_000).toISOString().slice(0, 7),
  ];
  let userTotal = 0;
  let userCount = 0;
  for (const mk of monthKeys) {
    const snap = await db.collection('userCostMeter')
      .where('monthKey', '==', mk)
      .get();
    snap.forEach(d => {
      const data = d.data();
      const ts = data.updatedAt && data.updatedAt.toMillis ? data.updatedAt.toMillis() : 0;
      if (ts >= cutoffMs) {
        userTotal += Number(data.visionUsd || 0);
        userCount += Number(data.visionCount || 0);
      }
    });
  }

  // Top 5 leads by spend (lifetime — close enough for a daily digest;
  // adding a 24h-window meter is a follow-up).
  const topLeads = [];
  const leadSnap = await db.collection('leadCostMeter')
    .orderBy('visionUsd', 'desc')
    .limit(5)
    .get();
  leadSnap.forEach(d => {
    const data = d.data();
    topLeads.push({
      leadId: d.id,
      usd: Number(data.visionUsd || 0),
      count: Number(data.visionCount || 0),
    });
  });

  return { userTotal, userCount, topLeads };
}

async function gatherStripe(db, cutoffMs) {
  // stripe_events is admin-SDK only — counts as a rough proxy for
  // webhook health. Empty = either no Stripe activity (fine) or webhook
  // not delivering (bad). We just report the count; a separate
  // failed-events read would need Stripe API access.
  //
  // Filter at the Firestore level (like gatherVisionSpend's monthKey where
  // and gatherActivity's uploadedAt/createdAt where clauses do), not with an
  // unbounded, unordered .limit(200) fetched first and filtered in JS after.
  // stripe_events is an append-only, ever-growing collection (one doc per
  // Stripe event ever processed, no orderBy) — a plain .limit(200) has no
  // guarantee of returning the newest 200 once the collection outgrows 200
  // total events, so the old shape could report "0 events in 24h" forever
  // even with webhooks actively arriving.
  let total = 0;
  let recentTypes = {};
  const snap = await db.collection('stripe_events')
    .where('processedAt', '>=', Timestamp.fromMillis(cutoffMs))
    .limit(2000)
    .get();
  snap.forEach(d => {
    const data = d.data();
    total++;
    recentTypes[data.type] = (recentTypes[data.type] || 0) + 1;
  });
  return { total, recentTypes };
}

async function gatherApiUsage(db) {
  // api_usage_daily/{dayKey}__uid__{uid} and __co__{companyId} —
  // reserved Claude tokens for today. Sum the uid rows (the co rows
  // double-count).
  //
  // `tokens` is the field the claudeProxy budget counter actually writes
  // (functions/handlers/_shared.js reserveClaudeBudget/adjustClaudeBudget,
  // via FieldValue.increment) — there is no `tokensUsed` field anywhere in
  // this codebase, so reading it always summed to 0. `voice_analysisTokens`
  // is the sibling field the voice-intelligence integration writes on the
  // same doc (functions/integrations/voice-intelligence.js
  // incrementVoiceUsage) — also real Claude/Anthropic spend (callClaudeJson
  // hits api.anthropic.com), just under a different key because it shares
  // the counter doc with a non-Claude voice_audioSec field.
  const dayKey = new Date().toISOString().slice(0, 10);
  let total = 0;
  let topUsers = [];
  // Read ONLY today's uid rows: a document-id range on the
  // "{YYYY-MM-DD}__uid__" prefix (2026-10-03). This used to .get() the whole
  // collection — every day's uid AND co rows since launch, growing forever —
  // and filter to today in memory. The id format is the writers' own
  // (handlers/ai.js, integrations/voice-intelligence.js: UTC
  // toISOString().slice(0, 10) + '__uid__' + uid). A __name__ range needs no
  // composite index. The in-loop checks below stay as a belt-and-braces guard.
  const idPrefix = dayKey + '__uid__';
  const snap = await db.collection('api_usage_daily')
    .where(FieldPath.documentId(), '>=', idPrefix)
    .where(FieldPath.documentId(), '<', idPrefix + '')
    .get();
  snap.forEach(d => {
    if (!d.id.includes('__uid__')) return;
    if (!d.id.startsWith(dayKey)) return;
    const data = d.data() || {};
    const tokens = Number(data.tokens || 0) + Number(data.voice_analysisTokens || 0);
    total += tokens;
    topUsers.push({ uid: d.id.split('__uid__')[1], tokens });
  });
  topUsers.sort((a, b) => b.tokens - a.tokens);
  return { total, topUsers: topUsers.slice(0, 5) };
}

async function gatherActivity(db, cutoffMs) {
  // Rough activity proxies. We deliberately use `count()` aggregation
  // where supported but fall through to a bounded fetch elsewhere.
  let photos = 0;
  let portalEvents = 0;
  try {
    const photosSnap = await db.collection('photos')
      .where('uploadedAt', '>=', Timestamp.fromMillis(cutoffMs))
      .limit(2000)
      .get();
    photos = photosSnap.size;
  } catch (_) { /* missing index → skip */ }
  try {
    const eventsSnap = await db.collection('customerAuditEvents')
      .where('createdAt', '>=', Timestamp.fromMillis(cutoffMs))
      .limit(2000)
      .get();
    portalEvents = eventsSnap.size;
  } catch (_) { /* missing index → skip */ }
  return { photos, portalEvents };
}

async function gatherImagePipeline(db, cutoffMs) {
  // metrics/imagePipeline holds LIFETIME counters (FieldValue.increment,
  // never reset) written by functions/image-pipeline.js when a variant
  // set has no doc to land on. `noDocMatched` + `lastGenuineNoMatchAt/
  // Path` are the genuine-orphan signal; `noDocMatchedD2d` is
  // docless-by-design noise (pre-photoPaths knocks) shown for context
  // only. Because the counters never reset, "is it climbing" is judged
  // by lastGenuineNoMatchAt falling inside the digest window — no
  // baseline snapshot needed. The doc does not exist until the first
  // no-match ever fires; absence is healthy zeros, not an error.
  const snap = await db.doc('metrics/imagePipeline').get();
  const empty = { noDocMatched: 0, noDocMatchedD2d: 0, genuineRecent: false, lastGenuinePath: '', lastGenuineAtIso: '' };
  if (!snap.exists) return empty;
  const m = snap.data() || {};
  const at = m.lastGenuineNoMatchAt && typeof m.lastGenuineNoMatchAt.toDate === 'function'
    ? m.lastGenuineNoMatchAt.toDate() : null;
  return {
    noDocMatched: m.noDocMatched || 0,
    noDocMatchedD2d: m.noDocMatchedD2d || 0,
    genuineRecent: !!(at && at.getTime() >= cutoffMs),
    lastGenuinePath: m.lastGenuineNoMatchPath || '',
    lastGenuineAtIso: at ? at.toISOString() : '',
  };
}

// metrics/renderPdf holds LIFETIME ok/fail counters plus the last success and
// failure timestamps, written by functions/render-pdf.js on both outcomes.
//
// The verdict deliberately hangs on a MISSING SUCCESS rather than a rising
// failure count. @sparticuz/chromium 149 dropped its CommonJS build in June;
// require() started returning the ESM namespace, `chromium.executablePath`
// read undefined, and every server-rendered document — warranty, estimate,
// invoice, contract, change order, receipt, inspection, photo report — failed
// at stage:launch and fell back to client-side html2canvas. That ran for
// eleven weeks and nobody noticed, because a silent fallback looks like
// working software from the outside. A failure-count threshold would have been
// slow to trip on this path's low volume (22 calls in three weeks); "renders
// were attempted and not one succeeded" trips on the first digest.
//
// The doc does not exist until the first render is ever attempted; absence is
// healthy silence, not an error.
async function gatherRenderPdf(db, cutoffMs) {
  const idle = {
    attempted: false, okCount: 0, failCount: 0,
    failRecent: false, okRecent: false, neverOk: false,
    lastFailStage: '', lastFailErr: '', lastFailAtIso: '', lastOkAtIso: '',
  };
  const snap = await db.doc('metrics/renderPdf').get();
  if (!snap.exists) return idle;
  const m = snap.data() || {};
  const toDate = (v) => (v && typeof v.toDate === 'function' ? v.toDate() : null);
  const lastFail = toDate(m.lastFailAt);
  const lastOk = toDate(m.lastOkAt);
  const okCount = m.okCount || 0;
  const failCount = m.failCount || 0;
  return {
    attempted: !!(okCount || failCount),
    okCount,
    failCount,
    failRecent: !!(lastFail && lastFail.getTime() >= cutoffMs),
    okRecent: !!(lastOk && lastOk.getTime() >= cutoffMs),
    // The strongest form of the signal: renders have been attempted and not
    // one has ever succeeded. That was true for the whole eleven weeks.
    neverOk: failCount > 0 && okCount === 0,
    lastFailStage: m.lastFailStage || '',
    lastFailErr: m.lastFailErr || '',
    lastFailAtIso: lastFail ? lastFail.toISOString() : '',
    lastOkAtIso: lastOk ? lastOk.toISOString() : '',
  };
}

// True when the PDF renderer needs looking at: something tried to render and
// nothing succeeded in the window. Shared by the subject line and the body so
// they can never disagree about whether today is a bad day.
function renderPdfBroken(r) {
  return !!(r && r.failRecent && !r.okRecent);
}

// Minimal HTML escaper for values that reach the email body. Storage
// object names are client-influenced (the filename segment), so they
// must not be interpolated raw into HTML.
function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// The renderPdf block. Loud when renders are failing, because the failure is
// invisible to everyone else: the client silently falls back to html2canvas,
// so customers still get *a* document and nothing looks broken.
function renderPdfSection(r) {
  const rp = r || {};
  if (!rp.attempted) {
    return '<div style="font-size:13px;margin-bottom:8px;color:#888;">No PDF renders attempted yet — nothing to report.</div>';
  }
  const lifetime = 'Lifetime: <strong>' + fmtNum(rp.okCount) + '</strong> ok · <strong>' + fmtNum(rp.failCount) + '</strong> failed.';
  if (renderPdfBroken(rp)) {
    return '<div style="font-size:13px;margin-bottom:8px;color:#c0392b;">'
      + '<strong>⚠ Every PDF render failed in the last 24h</strong> — no success recorded in the window'
      + (rp.neverOk ? ', and <strong>none on record at all</strong>' : '')
      + '. Failing at stage <code style="font-size:11px;">' + escHtml(rp.lastFailStage) + '</code>'
      + (rp.lastFailErr ? ': <code style="font-size:11px;">' + escHtml(rp.lastFailErr) + '</code>' : '')
      + ' (last ' + escHtml(rp.lastFailAtIso) + '). '
      + 'Documents are silently falling back to the client-side html2canvas path, so this does <em>not</em> surface as a customer-visible error. '
      + lifetime + '</div>';
  }
  if (rp.failRecent) {
    return '<div style="font-size:13px;margin-bottom:8px;color:#b8860b;">'
      + '<strong>Some PDF renders failed in the last 24h</strong>, but renders are still succeeding. '
      + 'Last failure at stage <code style="font-size:11px;">' + escHtml(rp.lastFailStage) + '</code> (' + escHtml(rp.lastFailAtIso) + '). '
      + lifetime + '</div>';
  }
  return '<div style="font-size:13px;margin-bottom:8px;">No PDF render failures in the last 24h.'
    + (rp.lastOkAtIso ? ' Last success ' + escHtml(rp.lastOkAtIso) + '.' : '')
    + ' ' + lifetime + '</div>';
}

// R4-7-5 (2026-10-06): the email queue carries dunning, dispute alerts,
// erasure confirmations and the backup alarm, and it used to go quiet with a
// green heartbeat. Count what is waiting and what failed for good. (This
// digest itself rides the queue, so a queue that is fully down shows up as
// the digest NOT arriving; the worker now throws when unconfigured, which the
// heartbeat records.) null = the counts could not be read, and it says so.
const EMAIL_QUEUE_BACKLOG_WARN = 25; // one worker tick's batch
async function gatherEmailQueue(db) {
  const n = async (status) => {
    const agg = await db.collection('email_queue').where('status', '==', status).count().get();
    return (agg.data() || {}).count || 0;
  };
  const [pending, sending, failed] = await Promise.all([n('pending'), n('sending'), n('failed')]);
  return { pending, sending, failed };
}
function emailQueueBad(q) {
  return !q || q.pending >= EMAIL_QUEUE_BACKLOG_WARN || q.failed > 0;
}

// The digest's failure lines also go to owner-notify.js (bell + push + one
// capped text, roadmap step 13): a broken email queue means this very email
// may never arrive. null when nothing is failing.
function digestAlert({ renderPdf, emailQueue, imagePipe }) {
  const lines = [];
  const keys = [];
  if (renderPdfBroken(renderPdf)) { lines.push('Every server PDF render failed in the last 24h (stage ' + (renderPdf.lastFailStage || 'unknown') + ').'); keys.push('render-pdf'); }
  if (emailQueueBad(emailQueue)) {
    lines.push(emailQueue ? 'Email queue: ' + emailQueue.pending + ' pending, ' + emailQueue.failed + ' failed for good.' : 'Email queue counts could not be read.');
    keys.push('email-queue');
  }
  if (imagePipe && imagePipe.genuineRecent) { lines.push('Photo variants were orphaned in the last 24h (no photo doc matched).'); keys.push('image-pipeline'); }
  if (!lines.length) return null;
  return { title: '⚠ Health digest: ' + keys.join(', '), body: lines.join('\n'), severity: 'alert', key: 'health-digest:' + keys.join(','), type: 'health_digest', clickUrl: '/pro/dashboard.html', idPrefix: 'health-digest-' };
}
function renderEmailQueueSection(q) {
  if (!q) return '<div style="font-size:13px;margin-bottom:14px;color:#c0392b;"><strong>⚠ Email queue counts unavailable</strong> (read failed).</div>';
  const line = '<strong>' + fmtNum(q.pending) + '</strong> pending · <strong>' + fmtNum(q.sending) + '</strong> sending · <strong>' + fmtNum(q.failed) + '</strong> failed for good.';
  if (emailQueueBad(q)) {
    return '<div style="font-size:13px;margin-bottom:14px;color:#c0392b;"><strong>⚠ Email queue needs a look</strong> — ' + line
      + ' Failed rows are never retried (status <code>failed</code> in <code>email_queue</code>); a pending backlog means the worker is not draining.</div>';
  }
  return '<div style="font-size:13px;margin-bottom:14px;">' + line + '</div>';
}

// ── Alert-only + weekly (2026-12-10) ─────────────────────────────────────
// What counts as news. Spend today is ~$0.06 a day on average with a busiest
// day of $0.46 (measured 2026-12-10), and ai-gate.js's breaker trips near
// $1.38 a day. A dollar in a day is ~16x normal and warns BEFORE the breaker
// pauses AI; Vision spend uses the same bar. Tune here, not in the env.
const SPIKE_AI_USD = 1.0;
const SPIKE_VISION_USD = 1.0;
const WEEKLY_UTC_DAY = 1; // Monday
const STATE_DOC = 'integrations/healthDigest';

function aiSpendSpike(aiSpend) {
  const usd = aiSpend && aiSpend.yesterday ? Number(aiSpend.yesterday.usdMicros || 0) / 1e6 : 0;
  return usd >= SPIKE_AI_USD ? { usd, dayKey: String(aiSpend.dayKey || '') } : null;
}
function visionSpendSpike(vision, nowMs) {
  const usd = Number((vision && vision.userTotal) || 0);
  return usd >= SPIKE_VISION_USD ? { usd, dayKey: new Date(nowMs).toISOString().slice(0, 10) } : null;
}

// Everything abnormal right now: [{ key, sig, line }]. `key` groups an issue
// for the subject and the alert body; `sig` is what the next run compares, so
// it names the SHAPE of the problem (a new failed email row changes the sig, a
// failed row that was already there does not). emailQueueBad() is the single
// definition of a bad queue, so the subject, the body and this list agree.
function healthIssues({ vision, renderPdf, imagePipe, emailQueue, aiSpend, solar, nowMs }) {
  const out = [];
  if (renderPdfBroken(renderPdf)) {
    out.push({ key: 'render-pdf', sig: 'render-pdf', line: 'Every server PDF render failed in the last 24h (stage ' + (renderPdf.lastFailStage || 'unknown') + ').' });
  }
  if (emailQueueBad(emailQueue)) {
    if (!emailQueue) out.push({ key: 'email-queue', sig: 'email-queue-unreadable', line: 'Email queue counts could not be read.' });
    if (emailQueue && emailQueue.failed > 0) out.push({ key: 'email-queue', sig: 'email-queue-failed:' + emailQueue.failed, line: 'Email queue: ' + emailQueue.failed + ' failed for good (never retried).' });
    if (emailQueue && emailQueue.pending >= EMAIL_QUEUE_BACKLOG_WARN) out.push({ key: 'email-queue', sig: 'email-queue-backlog', line: 'Email queue: ' + emailQueue.pending + ' pending (the worker is not draining).' });
  }
  if (imagePipe && imagePipe.genuineRecent) {
    out.push({ key: 'image-pipeline', sig: 'image-pipeline:' + (imagePipe.lastGenuineAtIso || ''), line: 'Photo variants were orphaned in the last 24h (no photo doc matched).' });
  }
  const ai = aiSpendSpike(aiSpend);
  if (ai) out.push({ key: 'ai-spend', sig: 'ai-spend:' + ai.dayKey, line: 'AI spend spike: ' + fmtUsd(ai.usd) + ' on ' + ai.dayKey + ' (a normal day is cents).' });
  const vis = visionSpendSpike(vision, nowMs);
  if (vis) out.push({ key: 'vision-spend', sig: 'vision-spend:' + vis.dayKey, line: 'Vision spend spike: ' + fmtUsd(vis.usd) + ' in the last 24h.' });
  // Once a month: the sig is the month, so a count that keeps growing is not news.
  if (solar && solar.calls >= Solar.SOLAR_MONTHLY_WARN) {
    out.push({ key: 'solar-calls', sig: 'solar-calls:' + solar.month, line: 'Google roof measures: ' + fmtNum(solar.calls) + ' calls so far in ' + solar.month + '. The warning is set at ' + fmtNum(Solar.SOLAR_MONTHLY_WARN) + ', ahead of the monthly free limit.' });
  }
  return out;
}

// What this run does: 'weekly' (Monday UTC, or 8+ days since the last one so a
// missed Monday catches up), 'alert' (a problem that was not in the last run's
// set), or 'quiet'. state = integrations/healthDigest ({ sigs, weeklyYmd }), or
// null when it has never been written or could not be read: then everything
// bad counts as new, because a repeat beats a lost alert.
function planDigest({ issues, state, nowMs }) {
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const sigs = issues.map((i) => i.sig).sort();
  const seen = new Set(state && Array.isArray(state.sigs) ? state.sigs : []);
  const fresh = sigs.filter((s) => !seen.has(s));
  const lastWeekly = state && typeof state.weeklyYmd === 'string' ? state.weeklyYmd : '';
  const daysSince = lastWeekly ? Math.floor((Date.parse(today + 'T00:00:00Z') - Date.parse(lastWeekly + 'T00:00:00Z')) / 86400000) : null;
  const weekly = lastWeekly !== today && (new Date(nowMs).getUTCDay() === WEEKLY_UTC_DAY || (daysSince !== null && daysSince >= 8));
  const changed = !state || (Array.isArray(state.sigs) ? state.sigs.join('|') : '') !== sigs.join('|') || weekly;
  return { mode: weekly ? 'weekly' : fresh.length ? 'alert' : 'quiet', weekly, fresh, sigs, today, nextState: { sigs, weeklyYmd: weekly ? today : lastWeekly }, changed };
}

// The subject names what is wrong, never the numbers that were fine: the old
// "$0.00 Vision · 0 photos" told Jo nothing on 364 days of the year. The
// warning expressions are the ones the subject has always carried.
function subjectFor({ weekly, issues, imagePipe, renderPdf, emailQueue }) {
  const spike = issues.some((i) => i.key === 'ai-spend' || i.key === 'vision-spend');
  return SystemMail.systemSubject((weekly ? 'Weekly health summary' + (issues.length ? '' : ' · all clear') : 'Health alert')
    + (imagePipe && imagePipe.genuineRecent ? ' · ⚠ pipeline orphan' : '')
    // In the subject because the body went unread for eleven weeks while this
    // path was 100% down; a warning only inside the email is not a warning.
    + (renderPdfBroken(renderPdf) ? ' · ⚠ PDF renders failing' : '')
    + (emailQueueBad(emailQueue) ? ' · ⚠ email queue' : '')
    + (spike ? ' · ⚠ spend spike' : ''));
}

// The Image Pipeline block (shared by the weekly report and the alert).
function renderImagePipelineSection(imagePipe) {
  return imagePipe.genuineRecent
    ? '<div style="font-size:13px;margin-bottom:8px;color:#c0392b;"><strong>⚠ Orphaned variants in the last 24h</strong> — a photo got WebP variants but no /photos doc matched its storagePath (last: <code style="font-size:11px;">' + escHtml(imagePipe.lastGenuinePath) + '</code> at ' + escHtml(imagePipe.lastGenuineAtIso) + '). Lifetime genuine orphans: <strong>' + fmtNum(imagePipe.noDocMatched) + '</strong>. Sweep with <code>scripts/backfill-photos-variants.js</code>.</div>'
    : '<div style="font-size:13px;margin-bottom:8px;">No orphaned variants in the last 24h. Lifetime: <strong>' + fmtNum(imagePipe.noDocMatched) + '</strong> genuine · <strong>' + fmtNum(imagePipe.noDocMatchedD2d) + '</strong> d2d docless-by-design.</div>';
}

// The line at the top of the weekly report: all clear, or what needs a look.
function renderStatusSection(issues) {
  if (!issues.length) return '<div style="font-size:13px;margin-bottom:14px;color:#2e7d32;"><strong>All clear.</strong> Nothing needs attention.</div>';
  return '<div style="font-size:13px;margin-bottom:14px;color:#c0392b;"><strong>Needs a look:</strong><ul style="margin:4px 0 0 18px;padding:0;">'
    + issues.map((i) => '<li>' + escHtml(i.line) + '</li>').join('') + '</ul></div>';
}

const H3 = 'font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;';
const section = (title, html) => '<h3 style="' + H3 + '">' + title + '</h3>' + html;

// The ALERT email: what is wrong, and the one section for each thing that is.
// Healthy sections are left out on purpose; they ride in the Monday summary.
function buildAlertBody({ issues, periodLabel, vision, renderPdf, imagePipe, emailQueue, aiSpend }) {
  const keys = new Set(issues.map((i) => i.key));
  return [
    '<div style="font-family:-apple-system,system-ui,sans-serif;max-width:600px;margin:0 auto;color:#1a1612;">',
    '<h2 style="font-size:18px;margin:0 0 4px;letter-spacing:.04em;text-transform:uppercase;color:#bd5728;">NBD Pro · Health Alert</h2>',
    '<div style="color:#888;font-size:12px;margin-bottom:18px;">' + escHtml(periodLabel) + '</div>',
    renderStatusSection(issues),
    keys.has('email-queue') ? section('Email Queue', renderEmailQueueSection(emailQueue === undefined ? null : emailQueue)) : '',
    keys.has('render-pdf') ? section('Server PDF Renderer', renderPdfSection(renderPdf)) : '',
    keys.has('image-pipeline') ? section('Image Pipeline', renderImagePipelineSection(imagePipe)) : '',
    keys.has('ai-spend') ? section('AI Spend', renderAiSpendSection(aiSpend === undefined ? null : aiSpend)) : '',
    keys.has('vision-spend') ? section('Vision AI Spend', '<div style="font-size:13px;margin-bottom:8px;"><strong>' + fmtUsd(vision.userTotal) + '</strong> across <strong>' + fmtNum(vision.userCount) + '</strong> Vision calls in the last 24h.</div>') : '',
    '<div style="margin-top:24px;padding-top:14px;border-top:1px solid #ddd;font-size:11px;color:#888;">You get this only when a problem is new or has changed, plus a full summary every Monday. A problem that is still there is not re-sent daily. Source: <code>functions/health-digest.js</code>. To pause: unset HEALTH_DIGEST_ENABLED in the function env.</div>',
    '</div>',
  ].join('\n');
}

// "AI spend yesterday / this month" (functions/ai-spend.js counters), with the
// top features for the month. aiSpend null = the read failed → says so.
function renderAiSpendSection(aiSpend) {
  if (!aiSpend) return '<div style="font-size:13px;margin-bottom:14px;color:#999;">AI spend unavailable (counter read failed).</div>';
  const top = (aiSpend.month.features || []).slice(0, 6).map((f) =>
    escHtml(f.feature) + ' ' + AiSpend.fmtUsdMicros(f.usdMicros) + ' (' + fmtNum(f.calls) + ')').join(' · ');
  return '<div style="font-size:13px;margin-bottom:6px;"><strong>' + escHtml(AiSpend.aiSpendLine(aiSpend)) + '</strong></div>'
    + '<div style="font-size:12px;color:#666;margin-bottom:14px;">This month by feature: ' + (top || '—') + '</div>';
}

function buildEmailBody({ vision, stripe, api, activity, imagePipe, renderPdf, periodLabel, aiSpend, scorecard, emailQueue, title, issues, windowLabel }) {
  const win = windowLabel || 'the last 24h';
  const topLeadsRows = vision.topLeads.length
    ? vision.topLeads.map(l =>
        '<tr><td style="padding:6px 12px;border-bottom:1px solid #eee;font-family:monospace;font-size:11px;">' + l.leadId.slice(0, 14) + '…</td>' +
        '<td style="padding:6px 12px;border-bottom:1px solid #eee;text-align:right;">' + fmtUsd(l.usd) + '</td>' +
        '<td style="padding:6px 12px;border-bottom:1px solid #eee;text-align:right;color:#666;">' + fmtNum(l.count) + ' calls</td></tr>'
      ).join('')
    : '<tr><td colspan="3" style="padding:12px;color:#999;font-style:italic;">No Vision spend yet.</td></tr>';

  const stripeTypeRows = Object.keys(stripe.recentTypes).length
    ? Object.entries(stripe.recentTypes).map(([type, count]) =>
        '<tr><td style="padding:4px 12px;font-family:monospace;font-size:11px;">' + type + '</td>' +
        '<td style="padding:4px 12px;text-align:right;">' + fmtNum(count) + '</td></tr>'
      ).join('')
    : '<tr><td colspan="2" style="padding:8px 12px;color:#999;font-style:italic;">No Stripe events in window.</td></tr>';

  const topUserRows = api.topUsers.length
    ? api.topUsers.map(u =>
        '<tr><td style="padding:4px 12px;font-family:monospace;font-size:11px;">' + u.uid.slice(0, 14) + '…</td>' +
        '<td style="padding:4px 12px;text-align:right;">' + fmtNum(u.tokens) + ' tokens</td></tr>'
      ).join('')
    : '<tr><td colspan="2" style="padding:8px 12px;color:#999;font-style:italic;">No Claude usage today.</td></tr>';

  return [
    '<div style="font-family:-apple-system,system-ui,sans-serif;max-width:600px;margin:0 auto;color:#1a1612;">',
    '<h2 style="font-size:18px;margin:0 0 4px;letter-spacing:.04em;text-transform:uppercase;color:#bd5728;">' + escHtml(title || 'NBD Pro · Health Digest') + '</h2>',
    '<div style="color:#888;font-size:12px;margin-bottom:18px;">' + periodLabel + '</div>',
    issues ? renderStatusSection(issues) : '',

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Email Queue</h3>',
    renderEmailQueueSection(emailQueue === undefined ? null : emailQueue),

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">AI Spend</h3>',
    renderAiSpendSection(aiSpend === undefined ? null : aiSpend),

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Weekly Scorecard — Bots &amp; Thursday</h3>',
    Scorecard.scorecardHtml(scorecard || null),

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Vision AI Spend</h3>',
    '<div style="font-size:13px;margin-bottom:8px;"><strong>' + fmtUsd(vision.userTotal) + '</strong> across <strong>' + fmtNum(vision.userCount) + '</strong> Vision calls in ' + win + '.</div>',
    '<table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;"><thead><tr style="text-align:left;color:#888;text-transform:uppercase;letter-spacing:.06em;font-size:10px;"><th style="padding:6px 12px;">Top Leads (lifetime)</th><th style="padding:6px 12px;text-align:right;">Spend</th><th style="padding:6px 12px;text-align:right;">Calls</th></tr></thead><tbody>' + topLeadsRows + '</tbody></table>',

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Stripe Webhook Activity</h3>',
    '<div style="font-size:13px;margin-bottom:8px;"><strong>' + fmtNum(stripe.total) + '</strong> events processed in ' + win + '.</div>',
    '<table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;"><tbody>' + stripeTypeRows + '</tbody></table>',

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Anthropic Token Usage (today)</h3>',
    '<div style="font-size:13px;margin-bottom:8px;"><strong>' + fmtNum(api.total) + '</strong> tokens reserved across all users.</div>',
    '<table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:14px;"><tbody>' + topUserRows + '</tbody></table>',

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Activity</h3>',
    '<div style="font-size:13px;line-height:1.6;">',
    '<strong>' + fmtNum(activity.photos) + '</strong> photo uploads · ',
    '<strong>' + fmtNum(activity.portalEvents) + '</strong> homeowner portal events',
    '</div>',

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Image Pipeline</h3>',
    renderImagePipelineSection(imagePipe),

    '<h3 style="font-size:14px;color:#1a1612;margin:18px 0 8px;border-bottom:2px solid #bd5728;padding-bottom:4px;">Server PDF Renderer</h3>',
    renderPdfSection(renderPdf),

    '<div style="margin-top:24px;padding-top:14px;border-top:1px solid #ddd;font-size:11px;color:#888;">Weekly summary (Mondays); a separate alert goes out when a problem is new or changed. Source: <code>functions/health-digest.js</code>. To pause: unset HEALTH_DIGEST_ENABLED in the function env.</div>',
    '</div>'
  ].join('\n');
}

exports.healthDigestCron = onSchedule(
  {
    // Daily 14:00 UTC = ~9-10am Eastern (whichever side of DST).
    schedule: '0 14 * * *',
    timeZone: 'Etc/UTC',
    maxInstances: 1,
    timeoutSeconds: 540,
    memory: '512MiB',
    secrets: require('./owner-notify').SMS_SECRETS,
  },
  async () => {
    const enabled = process.env.HEALTH_DIGEST_ENABLED === 'true';
    if (!enabled) {
      logger.info('health_digest.skipped', { reason: 'HEALTH_DIGEST_ENABLED not set to true' });
      return;
    }

    const db = getFirestore();
    const now = Date.now();
    const cutoffMs = now - WINDOW_MS;
    const cutoff = new Date(cutoffMs);

    const [vision, stripe, api, activity, imagePipe, renderPdf] = await Promise.all([
      gatherVisionSpend(db, cutoffMs).catch(e => { logger.warn('health_digest.vision_failed', e.message); return { userTotal: 0, userCount: 0, topLeads: [] }; }),
      gatherStripe(db, cutoffMs).catch(e => { logger.warn('health_digest.stripe_failed', e.message); return { total: 0, recentTypes: {} }; }),
      gatherApiUsage(db).catch(e => { logger.warn('health_digest.api_failed', e.message); return { total: 0, topUsers: [] }; }),
      gatherActivity(db, cutoffMs).catch(e => { logger.warn('health_digest.activity_failed', e.message); return { photos: 0, portalEvents: 0 }; }),
      gatherImagePipeline(db, cutoffMs).catch(e => { logger.warn('health_digest.image_pipeline_failed', e.message); return { noDocMatched: 0, noDocMatchedD2d: 0, genuineRecent: false, lastGenuinePath: '', lastGenuineAtIso: '' }; }),
      // Failing closed to "attempted:false" here means a read error reads as
      // silence, not as a false alarm — same convention as the gathers above.
      gatherRenderPdf(db, cutoffMs).catch(e => { logger.warn('health_digest.render_pdf_failed', e.message); return { attempted: false, okCount: 0, failCount: 0, failRecent: false, okRecent: false, neverOk: false, lastFailStage: '', lastFailErr: '', lastFailAtIso: '', lastOkAtIso: '' }; }),
    ]);
    const [aiSpend, emailQueue, solar] = await Promise.all([
      AiSpend.readAiSpend(db, now).catch(e => { logger.warn('health_digest.ai_spend_failed', e.message); return null; }),
      gatherEmailQueue(db).catch(e => { logger.warn('health_digest.email_queue_failed', e.message); return null; }),
      Solar.readMonthlyUsage(db, now).catch(e => { logger.warn('health_digest.solar_failed', e.message); return null; }),
    ]);

    // Is there news? (alert-only + weekly, 2026-12-10). The stored state is the
    // problem set the last run already told Jo about; a failed read is "no
    // state", i.e. say it again rather than lose it.
    const issues = healthIssues({ vision, renderPdf, imagePipe, emailQueue, aiSpend, solar, nowMs: now });
    let state = null;
    try { const s = await db.doc(STATE_DOC).get(); state = s.exists ? s.data() : null; }
    catch (e) { logger.warn('health_digest.state_read_failed', e && e.message); }
    const plan = planDigest({ issues, state, nowMs: now });
    const saveState = async () => {
      try { await db.doc(STATE_DOC).set(Object.assign({}, plan.nextState, { updatedAtMs: now }), { merge: false }); }
      catch (e) { logger.warn('health_digest.state_write_failed', e && e.message); }
    };

    if (plan.mode === 'quiet') {
      // Nothing new and not Monday: no email, no push. Keep the stored set
      // current so a problem that clears and comes back alerts again.
      if (plan.changed) await saveState();
      logger.info('health_digest.quiet', { standingIssues: issues.length });
      return;
    }

    let report = { vision, stripe, api, activity };
    let scorecard = null;
    if (plan.weekly) {
      // The Monday report: volume over the week (the alert-day numbers are
      // 24h), and the scorecard, which only the report needs.
      const weekCutoff = now - 7 * WINDOW_MS;
      const [vision7, stripe7, activity7, sc] = await Promise.all([
        gatherVisionSpend(db, weekCutoff).catch(e => { logger.warn('health_digest.vision_week_failed', e.message); return vision; }),
        gatherStripe(db, weekCutoff).catch(e => { logger.warn('health_digest.stripe_week_failed', e.message); return stripe; }),
        gatherActivity(db, weekCutoff).catch(e => { logger.warn('health_digest.activity_week_failed', e.message); return activity; }),
        Scorecard.gatherScorecard(db, now).catch(e => { logger.warn('health_digest.scorecard_failed', e.message); return null; }),
      ]);
      report = { vision: vision7, stripe: stripe7, api, activity: activity7 };
      scorecard = sc;
    }

    const periodLabel = plan.weekly
      ? 'Week ending ' + new Date(now).toUTCString()
      : cutoff.toUTCString() + ' → ' + new Date(now).toUTCString();
    const subject = subjectFor({ weekly: plan.weekly, issues, imagePipe, renderPdf, emailQueue });
    const bodyHtml = plan.weekly
      ? buildEmailBody(Object.assign({}, report, { imagePipe, renderPdf, periodLabel, aiSpend, scorecard, emailQueue, title: 'NBD Pro · Weekly Health Summary', issues, windowLabel: 'the last 7 days' }))
      : buildAlertBody({ issues, periodLabel, vision, renderPdf, imagePipe, emailQueue, aiSpend });
    const issueText = issues.length ? issues.map((i) => i.line).join(' ') : 'All clear.';
    const bodyPlain = plan.weekly
      ? 'Weekly health summary, ' + periodLabel + ' — ' + issueText + ' Last 7 days: Vision ' + fmtUsd(report.vision.userTotal) + ', ' + fmtNum(report.activity.photos) + ' photo uploads, ' + fmtNum(report.stripe.total) + ' Stripe events.'
        + (aiSpend ? ' ' + AiSpend.aiSpendLine(aiSpend) + '.' : '')
      : 'Health alert, ' + periodLabel + ' — ' + issueText;

    // The push / bell still fires, but only for a problem it has not already
    // told Jo about (the three failures owner-notify has always carried).
    const alert = digestAlert({ renderPdf, emailQueue, imagePipe });
    const pushed = new Set(['render-pdf', 'email-queue', 'image-pipeline']);
    if (alert && issues.some((i) => pushed.has(i.key) && plan.fresh.indexOf(i.sig) !== -1)) {
      try { await require('./owner-notify').notifyOwner(db, alert); }
      catch (e) { logger.warn('health_digest.owner_notify_failed', e && e.message); }
    }

    await db.collection('email_queue').add({
      to: RECIPIENT,
      subject,
      bodyHtml,
      bodyPlain,
      kind: 'health_digest',
      // The emailQueueWorker query filters on status=='pending'; a doc
      // without it is never claimed, so the digest silently never sends.
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
    // After the queue write, so a failed write is retried tomorrow, not forgotten.
    await saveState();

    logger.info('health_digest.queued', {
      mode: plan.mode,
      issues: issues.map((i) => i.sig),
      visionUsd: vision.userTotal,
      stripeEvents: stripe.total,
      photoUploads: activity.photos,
      renderPdfBroken: renderPdfBroken(renderPdf),
      renderPdfOk: renderPdf.okCount,
      renderPdfFail: renderPdf.failCount,
      emailQueuePending: emailQueue ? emailQueue.pending : null,
      emailQueueFailed: emailQueue ? emailQueue.failed : null,
    });
  }
);

exports._test = { buildEmailBody, buildAlertBody, subjectFor, healthIssues, planDigest, aiSpendSpike, visionSpendSpike, SPIKE_AI_USD, SPIKE_VISION_USD, STATE_DOC, fmtUsd, fmtNum, escHtml, gatherImagePipeline, gatherRenderPdf, renderPdfBroken, renderPdfSection, renderAiSpendSection, gatherEmailQueue, emailQueueBad, renderEmailQueueSection, digestAlert };
