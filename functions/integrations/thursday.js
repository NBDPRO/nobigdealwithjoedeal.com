/**
 * integrations/thursday.js — Thursday (Bland AI receptionist) → NBD Pro.
 *
 * Thursday answers (513) 940-5589; Jo's cell forwards busy/unanswered calls to
 * her. Before this module nothing she heard reached the CRM.
 *
 *   thursdayWebhook       onRequest  Bland post-call webhook. Verifies the
 *                                    X-Webhook-Signature HMAC, then .create()s
 *                                    thursday_calls/bland_calls__{call_id}
 *                                    (status 'pending') and answers 200 fast.
 *                                    A redelivery hits "already exists" → 200.
 *   thursdayCallProcess   onDocumentWritten thursday_calls/{id} — runs only
 *                                    for status 'pending' | 'reprocess'
 *                                    (claimed in a transaction). Hydrates the
 *                                    call from GET /v1/calls/{id}, copies the
 *                                    recording into Storage, extracts JSON
 *                                    with Claude, matches NBD leads, routes
 *                                    (create lead / attach / possible match /
 *                                    inbox / log only), notifies Jo.
 *   thursdayCallerLookup  onRequest  Live lookup from Thursday's pathway so she
 *                                    greets a known caller by first name.
 *                                    Bearer THURSDAY_LOOKUP_TOKEN; returns
 *                                    first name + stage hint only.
 *   getThursdayRecording  onCall     Streams a saved recording to an
 *                                    authorised CRM user as base64 (no bearer
 *                                    URL ever leaves the server).
 *   thursdayCallAction    onCall     Thursday-inbox actions: mark reviewed,
 *                                    confirm a possible match, create a lead,
 *                                    attach to a lead, reprocess.
 *
 * The backfill (scripts/thursday-backfill.js) writes the SAME pending docs with
 * source 'backfill' and notify 'suppress', so history runs through this exact
 * pipeline without texting Jo thirty times.
 *
 * All decisions live in thursday-logic.js (pure, unit-tested). Setup and the
 * runbook: documentation/architecture/THURSDAY-BLAND-2026-09-26.md.
 */

'use strict';

const { onRequest, onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('./heartbeat'); // heartbeat-wrapped drop-in for the v2 scheduler
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { SECRETS, getSecret, hasSecret, secretValue, secretOr } = require('./_shared');
const { enforceRateLimit, clientIp } = require('./upstash-ratelimit');
const { resendRejected, resendErrorMessage } = require('../resend-guard');
const T = require('./thursday-logic');
const PB = require('./thursday-playbooks');
const PV = require('../ping-volume-logic'); // quiet-hours hold for her own channels (audit F8)
const AWAY = require('../away-mode-logic');
const MessagingControls = require('../messaging-controls'); // owner contact (config) + internal-alert switch
const OneRule = require('../missed-call-one-rule'); // one missed-call rule for both numbers (dark)
const { createLeadWithCustomerId, isAlreadyExists } = require('../customer-id-mint');
const CM = require('../customer-match');
const CMLogic = require('../customer-match-logic');

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const RESEND_API_KEY = defineSecret('RESEND_API_KEY');
const EMAIL_FROM = defineSecret('EMAIL_FROM');

const REGION = 'us-central1';
const BLAND_API = 'https://api.bland.ai/v1';
const MAX_WEBHOOK_BYTES = 1024 * 1024;
const MAX_RECORDING_BYTES = 25 * 1024 * 1024;
// Callable responses cap at 10 MB after base64 (×4/3), so recordings stream
// in 5 MB parts. Bland records WAV (~1 MB/min) and the agent allows 10-minute
// calls, so one part was never enough.
const RECORDING_PART_BYTES = 5 * 1024 * 1024;
const STALE_PROCESSING_MS = 10 * 60 * 1000;
const COMPANY_STAFF = ['company_admin', 'manager'];

// Jo's defaults; thursday_config/{companyId} overrides without a deploy.
// (scripts/thursday-config.js writes that doc.)
const DEFAULT_CONFIG = {
  enabled: true,
  agentNumber: T.THURSDAY_NUMBER,
  smsEnabled: false,           // Bland SMS needs the Agent Phone Plan
  smsTo: '',                   // owner phone: thursday_config.smsTo, else messaging_controls/internal.ownerPhone
  emailTo: ['jd@nobigdealwithjoedeal.com', 'jonathandeal459@gmail.com'],
  pushEnabled: true,
  ownerNumbers: T.OWNER_NUMBERS_DEFAULT,   // Jo's phones — calls from them are tests
};

function db() { return getFirestore(); }

async function loadConfig(companyId) {
  try {
    const snap = await db().doc('thursday_config/' + companyId).get();
    const c = snap.exists ? snap.data() || {} : {};
    const owner = await MessagingControls.readOwnerContact(db());
    return {
      enabled: c.enabled !== false,               // the CRM inbox widget switch only
      thursdayDisabled: c.thursdayDisabled === true,   // the server off switch (T.thursdayHoldReason)
      agentNumber: T.toE164(c.agentNumber) || DEFAULT_CONFIG.agentNumber,
      smsEnabled: c.smsEnabled === true,
      smsTo: T.toE164(c.smsTo) || owner.phone || DEFAULT_CONFIG.smsTo,
      emailTo: Array.isArray(c.emailTo) && c.emailTo.length ? c.emailTo.map(String) : DEFAULT_CONFIG.emailTo,
      pushEnabled: c.pushEnabled !== false,
      pushUid: String(c.pushUid || companyId),
      // Tenant-scoped: the messaging_controls owner phone counts for NBD only.
      ownerNumbers: T.ownerNumbersFor(companyId, c, owner.phone),
    };
  } catch (e) {
    logger.warn('thursday: config read failed, using defaults', { err: e && e.message });
    return Object.assign({}, DEFAULT_CONFIG, { pushUid: companyId });
  }
}

// A trimmed copy of the raw payload for debugging. The transcript already
// lives on the doc; pathway_logs can be huge, so only small scalars and the
// variables map are kept (capped), never the whole body.
function trimRaw(body) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) {
    if (v == null) continue;
    if (['string', 'number', 'boolean'].indexOf(typeof v) !== -1) {
      out[k] = typeof v === 'string' ? v.slice(0, 500) : v;
    }
  }
  if (body && body.variables && typeof body.variables === 'object') {
    try { out.variablesJson = JSON.stringify(body.variables).slice(0, 8000); } catch (e) { /* ignore */ }
  }
  delete out.concatenated_transcript;
  return out;
}

// ── Webhook ─────────────────────────────────────────────────────────────────

exports.thursdayWebhook = onRequest(
  {
    region: REGION,
    maxInstances: 10,
    timeoutSeconds: 30,
    memory: '256MiB',
    secrets: [SECRETS.BLAND_WEBHOOK_SECRET],
  },
  async (req, res) => {
    if (req.method !== 'POST') { res.status(405).end(); return; }

    // Fail closed: without the signing secret anyone who learns the URL could
    // create CRM leads in NBD's pipeline.
    if (!hasSecret('BLAND_WEBHOOK_SECRET')) {
      logger.error('thursdayWebhook: BLAND_WEBHOOK_SECRET not set — rejecting');
      res.status(503).json({ error: 'Webhook not configured' });
      return;
    }
    if (!req.rawBody || !Buffer.isBuffer(req.rawBody)) {
      res.status(400).json({ error: 'Missing body' });
      return;
    }
    if (req.rawBody.length > MAX_WEBHOOK_BYTES) {
      res.status(413).json({ error: 'Payload too large' });
      return;
    }
    const sig = req.headers['x-webhook-signature'];
    if (!T.verifyBlandSignature(req.rawBody, sig, getSecret('BLAND_WEBHOOK_SECRET'))) {
      logger.warn('thursdayWebhook: bad signature', { hasSig: !!sig, bytes: req.rawBody.length });
      res.status(401).json({ error: 'Bad signature' });
      return;
    }

    let body;
    try { body = JSON.parse(req.rawBody.toString('utf8')); } catch (e) {
      res.status(400).json({ error: 'Bad JSON' });
      return;
    }
    const call = T.normalizeCall(body);
    // SMS-conversation webhooks and other non-call events carry no call_id.
    // 200 so Bland does not retry-storm something we deliberately ignore.
    if (!T.isValidCallId(call.callId)) {
      logger.info('thursdayWebhook: ignored payload without a call id', { keys: Object.keys(body || {}).slice(0, 20) });
      res.status(200).json({ ok: true, ignored: 'no-call-id' });
      return;
    }
    const cfg = await loadConfig(T.NBD_OWNER_UID);
    if (!T.isThursdayCall(call, cfg.agentNumber)) {
      logger.info('thursdayWebhook: not a Thursday inbound call — ignored', { callId: call.callId, toLast4: String(call.to || '').replace(/\D/g, '').slice(-4), inbound: call.inbound });
      res.status(200).json({ ok: true, ignored: 'not-thursday' });
      return;
    }

    // Switched off (thursday_config / feature_flags/global, audit §3.3): still a
    // 200 so Bland does not retry, and the call is kept, as 'held' — the
    // processor only claims 'pending' / 'reprocess', so nothing runs on it.
    // The owner can reprocess it from the Thursday inbox once she is back on.
    const held = T.thursdayHoldReason(cfg, await require('./killswitch').getFlags());
    const ref = db().doc('thursday_calls/' + T.callDocId(call.callId));
    try {
      await ref.create(Object.assign(T.buildPendingCallDoc(call, 'webhook', Object.assign({ raw: trimRaw(body) }, held ? { status: 'held', heldReason: held } : {})),
        { createdAt: FieldValue.serverTimestamp() }));
    } catch (e) {
      if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) {
        logger.info('thursdayWebhook: duplicate delivery', { callId: call.callId });
        res.status(200).json({ ok: true, duplicate: true });
        return;
      }
      logger.error('thursdayWebhook: write failed', { callId: call.callId, err: e && e.message });
      res.status(500).json({ error: 'Write failed' });   // Bland retries on 5xx
      return;
    }
    if (held) {
      logger.info('thursdayWebhook: Thursday is switched off — call held', { callId: call.callId, reason: held });
      res.status(200).json({ ok: true, held: true });
      return;
    }
    logger.info('thursdayWebhook: call queued', { callId: call.callId, durationSec: call.durationSec });
    res.status(200).json({ ok: true });
  }
);

// ── Bland API helpers ───────────────────────────────────────────────────────

function blandKey() {
  return hasSecret('BLAND_API_KEY') ? getSecret('BLAND_API_KEY') : null;
}

async function fetchBlandCall(callId, key) {
  const r = await fetch(BLAND_API + '/calls/' + encodeURIComponent(callId), {
    headers: { authorization: key },
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error('bland GET call ' + r.status);
  return r.json();
}

function extForContentType(ct) {
  const c = String(ct || '').toLowerCase();
  if (c.indexOf('wav') !== -1) return 'wav';
  if (c.indexOf('ogg') !== -1) return 'ogg';
  if (c.indexOf('mp4') !== -1 || c.indexOf('m4a') !== -1) return 'm4a';
  return 'mp3';
}

// Bland's recording_url needs the API key, so the browser can never play it.
// Copy it once into Storage (server-only path, read through the callable).
async function saveRecording(call, key, ownerUid) {
  const tries = [];
  if (call.recordingUrl) tries.push({ url: call.recordingUrl, headers: { authorization: key } });
  tries.push({ url: BLAND_API + '/calls/' + encodeURIComponent(call.callId) + '/recording', headers: { authorization: key } });
  let lastErr = null;
  for (const t of tries) {
    try {
      const r = await fetch(t.url, { headers: t.headers, signal: AbortSignal.timeout(60000) });
      if (!r.ok) { lastErr = new Error('recording ' + r.status); continue; }
      const ct = r.headers.get('content-type') || 'audio/mpeg';
      if (/json|html|text/i.test(ct)) { lastErr = new Error('recording not audio: ' + ct); continue; }
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length) { lastErr = new Error('recording empty'); continue; }
      if (buf.length > MAX_RECORDING_BYTES) { lastErr = new Error('recording too large: ' + buf.length); continue; }
      const ext = extForContentType(ct);
      const path = 'calls/' + ownerUid + '/' + call.callId + '.' + ext;
      await getStorage().bucket().file(path).save(buf, {
        resumable: false,
        metadata: {
          contentType: ct.split(';')[0].trim(),
          cacheControl: 'private, max-age=0',
          metadata: { callId: call.callId, source: 'thursday' },
        },
      });
      return { path, bytes: buf.length, contentType: ct.split(';')[0].trim() };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('recording unavailable');
}

async function extract(call) {
  if (T.isEffectivelySilent(call)) {
    return { extraction: T.silentExtraction(call), meta: { skipped: 'silent' } };
  }
  // Spend kill switches (sweep #11, 2026-11-17): feature_flags/global
  // aiDisabled, or thursdayExtractDisabled for this call alone. Throwing takes
  // the failed-extraction path, so the call still reaches Jo with Bland's summary.
  const flags = await require('./killswitch').getFlags();
  if (flags.aiDisabled === true || flags.thursdayExtractDisabled === true) throw new T.ExtractionError('ai-disabled');
  // The one AI gate (functions/ai-gate.js aiGate, 2026-11-25): the line
  // owner's plan and the daily spend breaker. A refusal takes the same
  // failed-extraction path, so the call still reaches Jo.
  const gate = await require('../ai-gate').aiGate(db(), { companyId: T.NBD_OWNER_UID, feature: 'thursday' });
  if (!gate.ok) throw new T.ExtractionError('ai-gate-' + gate.reason);
  const key = secretValue(ANTHROPIC_API_KEY);
  if (!key) throw new T.ExtractionError('anthropic-not-configured');
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: T.extractionHeaders(key),
      body: JSON.stringify(T.buildExtractionRequest(call)),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    throw new T.ExtractionError('network', String(e && e.message).slice(0, 200));
  }
  const json = await r.json().catch(() => null);
  if (!r.ok) {
    throw new T.ExtractionError('api-' + r.status, String((json && json.error && json.error.message) || '').slice(0, 300));
  }
  // AI spend in one place — counted even when the parse below fails.
  await require('../ai-spend').recordAiSpend(require('../ai-spend').rowFromAnthropic('thursday', T.EXTRACTION_MODEL, json), { log: logger, companyId: T.NBD_OWNER_UID });
  const p = T.parseExtractionResponse(json);
  return {
    extraction: T.sanitizeExtraction(p.parsed),
    meta: { model: p.model, inputTokens: p.usage.inputTokens, outputTokens: p.usage.outputTokens, costUsd: p.costUsd },
  };
}

const LEAD_MATCH_FIELDS = [
  'companyId', 'firstName', 'lastName', 'name', 'address', 'street', 'city', 'town', 'state', 'zip',
  'phone', 'phoneDigits', 'altPhone', 'altPhoneDigits', 'phone2', 'source', 'stage', 'claimNumber', 'deleted', 'isDeleted', 'deletedAt', 'archived',
];

// Tenant guard #1: the query itself is scoped to the company.
async function loadCompanyLeads(companyId) {
  const snap = await db().collection('leads').where('companyId', '==', companyId).select(...LEAD_MATCH_FIELDS).get();
  return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
}

// Tenant guard #3: re-read a lead before writing under it.
async function assertCompanyLead(leadId, companyId) {
  if (!leadId || typeof leadId !== 'string' || leadId.indexOf('/') !== -1) throw new Error('bad lead id');
  const snap = await db().doc('leads/' + leadId).get();
  if (!snap.exists) throw new Error('lead not found: ' + leadId);
  const d = snap.data() || {};
  if (String(d.companyId || '') !== String(companyId)) throw new Error('lead outside tenant: ' + leadId);
  return d;
}

async function createIfAbsent(ref, data) {
  try { await ref.create(data); return true; } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(String(e.message)))) return false;
    throw e;
  }
}

// Writes the route's CRM effects. Returns { leadId, taskId }.
async function applyRoute(args) {
  const { route, extraction, call, companyId, ownerUid } = args;
  let leadId = route.leadId || null;

  if (route.action === 'create_lead') {
    leadId = T.leadDocIdForCall(call.callId);
    const doc = T.buildLeadDoc({ extraction, call, ownerUid, companyId });
    // The shared customer check (customer-match.js, Jo 2026-12-15) runs before
    // a call creates a customer: matchLeads above ignores 669 proxy numbers and
    // needs street + name, so the same homeowner could still get a second
    // record. One strong match → file the call on that customer instead. A
    // possible match → create, held for review. A failed check creates as before.
    const cm = await CM.findCustomerMatch(db(), { companyId, ownerUid, probe: Object.assign({ id: leadId }, doc) });
    const logMeta = { companyId, source: 'thursday', sourceRef: 'thursday_calls/' + T.callDocId(call.callId) };
    if (cm.decision === 'attach') {
      leadId = cm.leadId;
      route.action = 'attach';
      route.leadId = cm.leadId;
      await CM.recordDecision(db(), cm, logMeta);
    } else {
      if (cm.decision === 'review') Object.assign(doc, CMLogic.reviewFlag(cm, { source: 'thursday', nowIso: new Date().toISOString() }));
      // Create-if-absent, with the customerId minted in the same transaction.
      try {
        await createLeadWithCustomerId(db(), db().doc('leads/' + leadId), Object.assign(doc, {
          createdAt: FieldValue.serverTimestamp(),
          stageStartedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }));
        await CM.recordDecision(db(), cm, Object.assign({ newLeadId: leadId }, logMeta));
      } catch (e) {
        if (!isAlreadyExists(e)) throw e;
      }
    }
  }
  if (!leadId || route.action === 'inbox' || route.action === 'log_only') return { leadId: null, taskId: null };

  const lead = await assertCompanyLead(leadId, companyId);

  // Strong attach: fill blanks only — never overwrite what Jo typed, never
  // touch stage/source. A Thumbtack lead's proxy number stays; the caller's
  // real number goes in altPhone so the next call (and inbound SMS) matches.
  if (route.action === 'attach') {
    const patch = Object.assign({ thursdayLastCallAt: FieldValue.serverTimestamp() },
      T.secondNumberPatch(lead, call, extraction));
    if (extraction.email && !lead.email) patch.email = extraction.email;
    await db().doc('leads/' + leadId).set(patch, { merge: true });
  }

  const activity = T.buildActivity({ extraction, call, route, ownerUid, companyId });
  await db().doc('leads/' + leadId + '/activity/' + T.activityIdForCall(call.callId))
    .set(Object.assign(activity, { createdAt: FieldValue.serverTimestamp() }));

  let taskId = null;
  if (route.createTask) {
    taskId = T.taskIdForCall(call.callId);
    const task = T.buildTask({ extraction, call, route, leadId, ownerUid });
    // create(): a reprocess must never un-tick a task Jo already completed.
    // Its call text (the issue) goes beside it, viewer-closed (Q11, 2026-11-09).
    await require('../task-call-text').createTaskIfAbsent(db(), createIfAbsent, 'leads/' + leadId + '/tasks/' + taskId,
      Object.assign(task, { createdAt: FieldValue.serverTimestamp() }));
  }
  return { leadId, taskId };
}

// ── Notifications ───────────────────────────────────────────────────────────

async function sendEmail(cfg, mail) {
  const key = secretValue(RESEND_API_KEY);
  if (!key) return 'skipped:no-resend-key';
  const { Resend } = require('resend');
  const from = secretOr(EMAIL_FROM, 'noreply@nobigdealwithjoedeal.com');
  // Email category: INTERNAL — Jo's own call alert inbox. Out of scope for the
  // homeowner unsubscribe register (email-suppression.js SEND_PATHS).
  const resp = await new Resend(key).emails.send({
    from, to: cfg.emailTo, subject: mail.subject, html: mail.html, text: mail.text,
  });
  if (resendRejected(resp)) throw new Error(resendErrorMessage(resp));
  return 'sent';
}

async function sendPush(cfg, push, callId, urgent) {
  const { sendCustomNotification } = require('../push-functions');
  const r = await sendCustomNotification(cfg.pushUid, push.title, push.body, {
    type: 'thursday_call',
    clickUrl: push.url,
    notificationId: 'thursday-' + callId,
    requireInteraction: urgent ? 'true' : 'false',
  });
  return r && r.sent > 0 ? 'sent' : 'skipped:no-device';
}

// Bland SMS works only on the Agent Phone Plan. Until Jo is on it the flag
// stays off; when it is on and Bland still refuses, record why, never throw.
async function sendSms(cfg, text) {
  if (!cfg.smsEnabled) return 'skipped:flag-off';
  const key = blandKey();
  if (!key) return 'skipped:no-bland-key';
  // INTERNAL alert to the owner: own switch + hourly cap, never a customer.
  const ia = await MessagingControls.internalAlertStatus(db(), 'sms');
  if (!ia.allowed) return 'skipped:' + ia.reason;
  if (!cfg.smsTo) return 'skipped:owner_phone_not_configured';
  const r = await fetch(BLAND_API + '/sms/send', {
    method: 'POST',
    headers: { authorization: key, 'content-type': 'application/json' },
    body: JSON.stringify({ user_number: cfg.smsTo, agent_number: cfg.agentNumber, agent_message: text }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok || (json && json.errors && json.errors.length)) {
    const msg = JSON.stringify((json && (json.errors || json.message)) || r.status).slice(0, 300);
    const planIssue = /plan|enterprise|not\s*(enabled|available)|upgrade|subscription/i.test(msg);
    logger.warn('thursday: Bland SMS not delivered' + (planIssue ? ' — Agent Phone Plan required?' : ''), { status: r.status, msg });
    return (planIssue ? 'plan_required:' : 'failed:') + msg;
  }
  return 'sent';
}

async function notifyAll(ref, data, ctx) {
  if (data.notify === 'suppress') return;
  const sent = (data.notifyState || {});
  const results = {};
  const jobs = [];
  // Quiet hours (audit F8, 2026-10-13): her own push / email / SMS keep the
  // 21:00-08:00 ET rule callWatch and the urgent push already keep. A call
  // flagged urgent (an active leak, a customer in danger: route.urgent) is
  // never held. A held call is told by callWatch's first run of the morning
  // (Thursday took it - not reviewed), so nothing is dropped.
  // Only while callWatch is live: with it off nothing would tell the held call.
  const hold = process.env.CALL_WATCH_ENABLED === 'true' && PV.holdThursday(ctx.route, ctx.nowMs == null ? Date.now() : ctx.nowMs);
  if (ctx.route.notifyEmail && !(sent.email && sent.email.sentAt)) {
    jobs.push(['email', hold ? async () => 'held:quiet-hours' : () => sendEmail(ctx.cfg, T.buildEmail(ctx.bodyArgs))]);
  }
  if (ctx.route.notifyPush && ctx.cfg.pushEnabled && !(sent.push && sent.push.sentAt)) {
    jobs.push(['push', hold ? async () => 'held:quiet-hours' : () => sendPush(ctx.cfg, T.buildPush(ctx.bodyArgs), ctx.call.callId, ctx.route.urgent)]);
  }
  if (ctx.route.notifySms && !(sent.sms && sent.sms.sentAt)) {
    jobs.push(['sms', hold ? async () => 'held:quiet-hours' : () => sendSms(ctx.cfg, T.buildSmsText(ctx.bodyArgs))]);
  }
  await Promise.all(jobs.map(async ([ch, fn]) => {
    let status;
    try { status = await fn(); } catch (e) { status = 'failed:' + String(e && e.message || e).slice(0, 200); }
    results['notifyState.' + ch] = status === 'sent'
      ? { status, sentAt: FieldValue.serverTimestamp() }
      : { status, attemptedAt: FieldValue.serverTimestamp() };
    if (status !== 'sent') logger.info('thursday: ' + ch + ' not sent', { callId: ctx.call.callId, status });
  }));
  if (Object.keys(results).length) await ref.update(results);
}

// ── Recording copy retries (gap 2026-12-11 #9) ──────────────────────────────
// A first copy that failed (Bland's file not ready yet, a timeout) left the
// call with no audio for good. Every 30 minutes, calls from the last week
// whose copy failed are tried again, at most 5 copies in all
// (thursday-logic recordingRetryDue). Copies to Storage only: it sends
// nothing to anyone. A success re-projects through thursdayCallProcess, so
// the Calls screen's Play appears on its own. Calls that used every try are
// reported by callWatch ("Thursday recording(s) could not be copied").
async function retryRecordings({ db: fdb, nowMs, key, save, log }) {
  const out = { scanned: 0, tried: 0, saved: 0, failed: 0, skipped: 0 };
  if (!key) return Object.assign(out, { state: 'no-key' });
  const since = new Date(nowMs - T.RECORDING_RETRY_WINDOW_MS);
  const snap = await fdb.collection('thursday_calls').where('startedAt', '>=', since).limit(500).get();
  const keepOf = require('../call-retention-logic').thursdayKeep;
  for (const doc of snap.docs) {
    out.scanned++;
    const d = doc.data() || {};
    if (!T.recordingRetryDue(d, nowMs, keepOf(d))) continue;
    if (out.tried >= 20) { out.skipped++; continue; } // one run stays well inside its timeout
    out.tried++;
    const call = Object.assign({}, d.call || {}, { callId: String(d.callId || (d.call && d.call.callId) || '') });
    const ownerUid = String(d.userId || d.companyId || '');
    const attempts = T.recordingAttempts(d) + 1;
    try {
      if (!ownerUid) throw new Error('no owner');
      const rec = await save(call, key, ownerUid);
      // The call may have been reprocessed meanwhile: never overwrite a path it saved.
      const cur = await doc.ref.get();
      if (cur.exists && (cur.data() || {}).recordingPath) { out.skipped++; continue; }
      await doc.ref.update({
        recordingPath: rec.path, recordingBytes: rec.bytes, recordingContentType: rec.contentType,
        recordingError: FieldValue.delete(), recordingAttempts: attempts, recordingTriedAt: new Date(nowMs),
      });
      out.saved++;
    } catch (e) {
      out.failed++;
      await doc.ref.update({ recordingError: String(e && e.message || e).slice(0, 200), recordingAttempts: attempts, recordingTriedAt: new Date(nowMs) })
        .catch((w) => { if (log) log.warn('thursday: recording retry write failed', { doc: doc.id, err: w && w.message }); });
    }
  }
  if (log) log.info('thursday: recording retry', out);
  return Object.assign(out, { state: 'ran' });
}

exports.thursdayRecordingRetry = onSchedule(
  { schedule: '*/30 * * * *', timeZone: 'America/New_York', region: REGION, timeoutSeconds: 300, memory: '512MiB', maxInstances: 1, secrets: [SECRETS.BLAND_API_KEY] },
  async () => {
    await retryRecordings({ db: db(), nowMs: Date.now(), key: blandKey(), save: saveRecording, log: logger });
  }
);

exports._test = { notifyAll, extract, hydrateInto, alertProcessingFailure, retryRecordings }; // test seam (tests/ping-volume-2026-10-13.test.js): the quiet-hours hold
exports._test.processCall = (ref, data) => processCall(ref, data); // tests/thursday-kill-switch-2026-11-25.test.js (processCall is defined below)
exports._test.loadCompanyLeads = (companyId) => loadCompanyLeads(companyId); // tests/archived-hidden-readers-calls-2026-12-20.test.js (the production select list)

// ── Processing trigger ──────────────────────────────────────────────────────

// A 'processing' claim older than STALE_PROCESSING_MS (> the trigger's 300s
// timeout) belongs to a run that was killed mid-flight — a timeout kill never
// reaches the catch below, so nothing else would ever move the doc on.
function isStaleProcessing(d, now) {
  if (!d || d.status !== 'processing') return false;
  const at = d.processingStartedAt;
  const ms = at && typeof at.toMillis === 'function' ? at.toMillis() : null;
  // No usable start stamp on a 'processing' doc: nothing can be running it.
  if (ms == null) return true;
  return (now == null ? Date.now() : now) - ms > STALE_PROCESSING_MS;
}

async function claim(ref) {
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const d = snap.data() || {};
    const stale = isStaleProcessing(d);
    if (d.status !== 'pending' && d.status !== 'reprocess' && !stale) return null;
    tx.update(ref, { status: 'processing', processingStartedAt: FieldValue.serverTimestamp(), attempts: FieldValue.increment(1) });
    return d;
  });
}

/** Fill call's empty fields from Bland's copy; never the recording link once retention removed it. */
function hydrateInto(call, fresh, keep) {
  const out = Object.assign({}, call);
  for (const k of Object.keys(fresh || {})) {
    if (k === 'recordingUrl' && !(keep && keep.relink)) continue;
    const v = fresh[k];
    const empty = out[k] == null || out[k] === '' || (Array.isArray(out[k]) && !out[k].length) || out[k] === 0;
    if (empty && v != null && v !== '') out[k] = v;
  }
  return out;
}

// The route for a call that could not be read or filed: the inbox, with the
// email and push (a call must never vanish).
function fallbackRoute(label) {
  return {
    action: 'inbox', leadId: null, possibleMatches: [], urgent: false, createTask: false,
    notifyPush: true, notifyEmail: true, notifySms: false, label,
  };
}

// Last resort when processCall itself threw (2026-12-11): the call is marked
// failed, and Jo still gets the email and push with what Bland sent, unless
// a reprocess asked for no alerts. Never throws.
async function alertProcessingFailure(ref, data, err) {
  try {
    // Re-read: an alert that already went out before the throw is not sent twice.
    const snap = await ref.get().catch(() => null);
    const cur = snap && snap.exists ? Object.assign({}, data, snap.data() || {}) : data;
    if (!cur || cur.notify === 'suppress') return;
    const companyId = String(data.companyId || T.NBD_OWNER_UID);
    const cfg = await loadConfig(companyId);
    const call = Object.assign({}, data.call || {});
    const route = fallbackRoute('Needs review — processing failed');
    await notifyAll(ref, cur, {
      cfg, route, call,
      bodyArgs: {
        extraction: null, call, route, leadId: null,
        recordingSaved: !!data.recordingPath,
        extractionError: 'processing-failed: ' + String(err && err.message || err).slice(0, 120),
      },
    });
  } catch (e) {
    logger.error('thursday: failure alert not sent', { doc: ref && ref.id, err: e && e.message });
  }
}

async function processCall(ref, data) {
  const companyId = String(data.companyId || T.NBD_OWNER_UID);
  const ownerUid = String(data.userId || companyId);
  const cfg = await loadConfig(companyId);
  // Switched off (audit §3.3): a reprocess or a backfill doc that reaches the
  // processor is parked as 'held' before any Bland fetch, extraction, match,
  // route or alert.
  const held = T.thursdayHoldReason(cfg, await require('./killswitch').getFlags());
  if (held) {
    await ref.update({ status: 'held', heldReason: held, heldAt: FieldValue.serverTimestamp() });
    logger.info('thursday: switched off — call held', { doc: ref.id, reason: held });
    return;
  }
  let call = Object.assign({}, data.call || {});
  const key = blandKey();
  const update = {};
  // Call retention (roadmap step 17C) removed the recording or the text: Bland
  // still has both, so never copy them back (call-retention-logic thursdayKeep).
  const keep = require('../call-retention-logic').thursdayKeep(data);

  // 1. Hydrate — the webhook may arrive before Bland finishes the transcript.
  if (keep.hydrate && key && (!call.transcript || (keep.relink && !call.recordingUrl) || !call.summary)) {
    try {
      call = hydrateInto(call, T.normalizeCall(await fetchBlandCall(call.callId, key)), keep);
      update.call = call;
    } catch (e) {
      logger.warn('thursday: hydrate failed', { callId: call.callId, err: e && e.message });
    }
  }

  // 2. Recording → Storage.
  if (keep.saveRecording && !data.recordingPath && key) {
    try {
      const rec = await saveRecording(call, key, ownerUid);
      update.recordingPath = rec.path;
      update.recordingBytes = rec.bytes;
      update.recordingContentType = rec.contentType;
      update.recordingError = FieldValue.delete();
    } catch (e) {
      update.recordingError = String(e && e.message || e).slice(0, 200);
    }
  }

  // 3. Extraction.
  let extraction = null;
  let extractionError = null;
  try {
    const x = await extract(call);
    extraction = T.applyCallOverrides(x.extraction, call, { ownerNumbers: cfg.ownerNumbers });
    update.extractionMeta = x.meta;
  } catch (e) {
    extractionError = (e && e.code) || 'error';
    update.extractionError = extractionError + (e && e.message && e.message !== e.code ? ': ' + String(e.message).slice(0, 200) : '');
    logger.error('thursday: extraction failed', { callId: call.callId, err: update.extractionError });
  }

  // 4 + 5. Match + route. A failed extraction still reaches Jo (inbox + email
  // + push with Bland's summary) — a call must never vanish.
  let route;
  let match = { confidence: 'none', possible: [] };
  let effects = { leadId: null, taskId: null };
  let routeError = null;
  if (extraction) {
    // 2026-12-11: a throw here (the lead read, a lead / task / activity write)
    // used to skip step 6, so the call was marked failed and Jo got no email
    // or push. Now the call drops to the inbox and still alerts.
    try {
      match = T.matchLeads({ companyId, extraction, call, leads: await loadCompanyLeads(companyId) });
      route = T.decideRoute(extraction, match);
      effects = await applyRoute({ route, extraction, call, companyId, ownerUid });
    } catch (e) {
      routeError = String(e && e.message || e).slice(0, 200);
      logger.error('thursday: filing failed — sent to the inbox', { callId: call.callId, err: routeError });
      route = Object.assign(fallbackRoute('Needs review — could not file it'), { urgent: !!extraction.urgent });
      effects = { leadId: null, taskId: null };
    }
  } else {
    route = fallbackRoute('Needs review');
  }
  if (routeError) update.routeError = routeError;

  Object.assign(update, {
    extraction: extraction || null,
    callerType: extraction ? extraction.caller_type : 'unknown',
    callerName: extraction ? extraction.caller_name : '',
    town: extraction ? extraction.town : '',
    issue: extraction ? extraction.issue : T.str(call.summary, 300),
    // What a lead Thursday creates used to carry in lead.notes (issue, urgent
    // reason, carrier, claim #): kept here, on the call, which a viewer
    // cannot read (Q11, Jo 2026-11-09). The customer page's Thursday row shows it.
    callNotes: extraction ? T.callNotes(extraction, call) : null,
    urgent: !!(extraction && extraction.urgent),
    route: {
      action: route.action, label: route.label,
      leadId: effects.leadId, possibleMatches: route.possibleMatches || [],
    },
    leadId: effects.leadId || null,
    taskId: effects.taskId || null,
    startedAt: call.startedAt ? new Date(call.startedAt) : (data.startedAt || null),
    durationSec: call.durationSec || 0,
    reviewed: route.action === 'log_only' ? true : !!data.reviewed && data.status === 'reprocess',
    status: extraction && !routeError ? 'processed' : 'failed',
    processedAt: FieldValue.serverTimestamp(),
  });
  await ref.update(update);

  // 6. Notify (idempotent per channel).
  await notifyAll(ref, data, {
    cfg, route, call,
    bodyArgs: {
      extraction, call, route: Object.assign({}, route, { possibleMatches: route.possibleMatches }),
      leadId: effects.leadId || route.leadId, recordingSaved: !!(update.recordingPath || data.recordingPath),
      extractionError,
    },
  });
  logger.info('thursday: call processed', { callId: call.callId, action: route.action, leadId: effects.leadId, match: match.confidence });
}

exports.thursdayCallProcess = onDocumentWritten(
  {
    document: 'thursday_calls/{docId}',
    region: REGION,
    timeoutSeconds: 300,
    memory: '512MiB',
    maxInstances: 5,
    secrets: [SECRETS.BLAND_API_KEY, ANTHROPIC_API_KEY, RESEND_API_KEY, EMAIL_FROM, ...OneRule.SECRETS],
  },
  async (event) => {
    const after = event.data && event.data.after;
    if (!after || !after.exists) return;
    // One call record (roadmap step 17C): a finished call is projected into
    // phone_calls/thursday_<id> so Call Brief, the sweep and the Calls screen
    // see it (functions/thursday-projection.js). Never blocks processing.
    try {
      await require('../thursday-projection').projectThursdayCall({ db: db(), docId: after.id || (event.params && event.params.docId), data: after.data() || {}, log: logger });
    } catch (e) {
      logger.warn('thursday: phone_calls projection failed', { doc: after.id, err: e && e.message });
    }
    const status = (after.data() || {}).status;
    if (status !== 'pending' && status !== 'reprocess') return;
    const ref = after.ref;
    const data = await claim(ref);
    if (!data) return;
    try {
      await processCall(ref, data);
    } catch (e) {
      logger.error('thursday: processing failed', { doc: ref.id, err: e && e.stack || e });
      await ref.update({ status: 'failed', processError: String(e && e.message || e).slice(0, 300), processedAt: FieldValue.serverTimestamp() })
        .catch((w) => {
          // Was swallowed silently: the doc then stays 'processing' with no
          // trace of why. It is recoverable (reprocess once the claim is
          // stale) but only if someone can see it happened.
          logger.error('thursday: failure write failed — call left processing', {
            doc: ref.id, err: w && w.message, processErr: String(e && e.message || e).slice(0, 200),
          });
        });
      await alertProcessingFailure(ref, data, e);
      return;
    }
    // One missed-call rule for both numbers (2026-12-29): a caller who hung up
    // on Thursday reached nobody. Dark unless MISSED_CALL_ONE_RULE_ENABLED.
    if (OneRule.enabled()) {
      const done = await ref.get().catch(() => null);
      await OneRule.afterThursday({
        db: db(), original: data, doc: done && done.exists ? done.data() : null,
        leadForNumber: require('../twilio-line').leadForNumber, logger,
      });
    }
  }
);

// ── Live caller lookup ──────────────────────────────────────────────────────

// Per-label playbooks (2026-10-12) are DARK: nothing below runs and the lookup
// response keeps its exact old shape unless THURSDAY_LABEL_PLAYBOOKS_ENABLED is
// the literal string 'true' (registered in cron-gates.js). Design + the prompt
// diff Jo reviews: documentation/projects/THURSDAY-LABEL-PLAYBOOKS-2026-10-12.md.
const playbooksEnabled = () => process.env.THURSDAY_LABEL_PLAYBOOKS_ENABLED === 'true';
const PLAYBOOK_READ_BUDGET_MS = 900;    // the Bland init snippet gives the whole lookup 2.5 s; the reads run beside the lead queries

// Four small reads in parallel (label, handled setting, away config + status),
// started BESIDE the lead queries so the whole lookup costs max(), not the sum
// (security review S1: the Bland snippet aborts at 2.5 s, and a sequential
// 1.2 s here could have cost a caller the "Is this Pat?" greeting). Any failure
// or a slow read = null, and the greeting proceeds exactly as it did before
// playbooks existed. Never rejects.
async function loadPlaybookInputs(companyId, digits) {
  const reads = (async () => {
    const co = 'companies/' + companyId;
    const [lab, hand, priv, st] = await Promise.all([
      db().doc(co + '/contact_labels/' + digits).get(),
      db().doc(co + '/thursday_handled/' + digits).get(),
      db().doc('away_private/' + companyId).get(),
      db().doc('away_mode/' + companyId).get(),
    ]);
    const labelData = lab.exists ? lab.data() || {} : null;
    const cfg = priv.exists ? priv.data() || {} : {};
    const status = st.exists ? st.data() || {} : {};
    const awayContext = AWAY.thursdayAwayContext(cfg, status.away, Date.now());
    const bk = AWAY.normalizeConfig(cfg).backup || {};
    return {
      label: labelData ? { kind: labelData.kind, policy: labelData.policy } : null,
      handled: hand.exists,
      awayContext,
      backup: {
        name: (status.backup && status.backup.name) || (bk.external && bk.external.name) || '',
        email: bk.memberEmail || '',
        phone: (bk.external && bk.external.phone) || '',
      },
    };
  })();
  let timer;
  const budget = new Promise((resolve) => {
    timer = setTimeout(() => {
      logger.warn('thursdayCallerLookup: playbook reads over budget, answering without a playbook', { ms: PLAYBOOK_READ_BUDGET_MS });
      resolve(null);
    }, PLAYBOOK_READ_BUDGET_MS);
  });
  try {
    return await Promise.race([reads, budget]);
  } catch (e) {
    logger.warn('thursdayCallerLookup: playbook context unavailable', { err: e && e.message });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

exports.thursdayCallerLookup = onRequest(
  {
    region: REGION,
    maxInstances: 5,
    timeoutSeconds: 10,
    memory: '256MiB',
    secrets: [SECRETS.THURSDAY_LOOKUP_TOKEN],
  },
  async (req, res) => {
    const unknown = { known: false, first_name: '', job_hint: '' };
    if (req.method !== 'POST') { res.status(405).end(); return; }
    if (!hasSecret('THURSDAY_LOOKUP_TOKEN')) { res.status(503).json(unknown); return; }
    if (!T.bearerMatches(req.headers.authorization, getSecret('THURSDAY_LOOKUP_TOKEN'))) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    try {
      await enforceRateLimit('thursdayLookup:ip', String(clientIp(req) || 'unknown'), 120, 60_000);
    } catch (e) {
      if (e && e.rateLimited) { res.set('Retry-After', '60'); res.status(429).json(unknown); return; }
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const from = T.str(body.from || body.phone_number || body.caller || '', 32);
    const digits = String(from).replace(/\D/g, '').replace(/^1/, '').slice(-10);
    if (digits.length !== 10) { res.status(200).json(unknown); return; }
    // Switched off (thursday_config.thursdayDisabled / feature_flags/global,
    // audit §3.3): the live agent gets the plain unknown reply, no CRM context
    // or playbook. The switch reads (the config doc only, not loadConfig's
    // owner-contact read) run BESIDE the lead queries, since the Bland snippet
    // aborts the whole lookup at 2.5 s; the hold is decided once they are all
    // in, before any CRM context goes back. A failed config read counts as on
    // (as loadConfig's defaults do) and getFlags falls back to its last value,
    // so a Firestore blip never blocks the greeting.
    const switchCfgP = db().doc('thursday_config/' + T.NBD_OWNER_UID).get()
      .then((s) => (s.exists ? s.data() || {} : {}))
      .catch((e) => { logger.warn('thursdayCallerLookup: config read failed, treating Thursday as on', { err: e && e.message }); return {}; });
    const switchFlagsP = require('./killswitch').getFlags().catch(() => ({}));
    // Flag on: the playbook reads start now and run beside the lead queries.
    const inputsP = playbooksEnabled() ? loadPlaybookInputs(T.NBD_OWNER_UID, digits) : null;
    try {
      const col = db().collection('leads').where('companyId', '==', T.NBD_OWNER_UID);
      const [byMain, byAlt, lookupCfg, lookupFlags] = await Promise.all([
        col.where('phoneDigits', '==', digits).select(...LEAD_MATCH_FIELDS).limit(5).get(),
        col.where('altPhoneDigits', '==', digits).select(...LEAD_MATCH_FIELDS).limit(5).get(),
        switchCfgP,
        switchFlagsP,
      ]);
      const lookupHeld = T.thursdayHoldReason(lookupCfg, lookupFlags);
      if (lookupHeld) {
        logger.info('thursdayCallerLookup: Thursday is switched off — plain reply', { last4: digits.slice(-4), reason: lookupHeld });
        res.status(200).json(unknown);
        return;
      }
      const leads = byMain.docs.concat(byAlt.docs).map((d) => Object.assign({ id: d.id }, d.data()));
      const base = T.buildLookupResponse({ companyId: T.NBD_OWNER_UID, from: digits, leads });
      let out = base;
      let playbook = null;
      if (inputsP) {
        const inputs = await inputsP;
        if (inputs) {
          const resolved = PB.resolvePlaybook(Object.assign({ enabled: true, from: digits, leadKnown: base.known === true }, inputs));
          if (resolved) { out = PB.widenLookupResponse(base, resolved); playbook = resolved.playbook; }
        }
      }
      logger.info('thursdayCallerLookup', { last4: digits.slice(-4), known: out.known, candidates: leads.length, playbook });
      res.status(200).json(out);
    } catch (e) {
      logger.error('thursdayCallerLookup failed', { err: e && e.message });
      res.status(200).json(unknown);   // never block the greeting
    }
  }
);

// ── CRM callables ───────────────────────────────────────────────────────────

async function loadCallForCaller(request, opts) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  require('../crew-guard').assertNotCrew(request.auth.token);
  const callId = String((request.data && request.data.callId) || '');
  if (!T.isValidCallId(callId)) throw new HttpsError('invalid-argument', 'Bad call id.');
  const ref = db().doc('thursday_calls/' + T.callDocId(callId));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Call not found.');
  const d = snap.data() || {};
  const token = request.auth.token || {};
  const role = String(token.role || '');
  const isAdmin = role === 'admin';
  const isOwner = request.auth.uid === d.userId;
  const sameCompany = !!(token.companyId && d.companyId && token.companyId === d.companyId);
  if (opts.write) {
    if (role === 'viewer') throw new HttpsError('permission-denied', 'Your role is view-only.');
    if (!(isAdmin || isOwner || (sameCompany && COMPANY_STAFF.indexOf(role) !== -1))) {
      throw new HttpsError('permission-denied', 'Not your call.');
    }
  } else if (role === 'viewer' || !(isAdmin || isOwner || (sameCompany && COMPANY_STAFF.indexOf(role) !== -1))) {
    // Same audience as the firestore.rules read on thursday_calls, which keeps
    // a viewer out (Call to Close Q11, 2026-11-09): the recording is call
    // content, and a viewer can learn a callId from its Thursday task.
    throw new HttpsError('permission-denied', 'Not your call.');
  }
  return { ref, data: d, callId };
}

exports.getThursdayRecording = onCall(
  { region: REGION, enforceAppCheck: true, memory: '512MiB', timeoutSeconds: 60, maxInstances: 10 },
  async (request) => {
    const { data } = await loadCallForCaller(request, { write: false });
    if (!data.recordingPath) throw new HttpsError('not-found', 'No recording saved for this call.');
    const file = getStorage().bucket().file(data.recordingPath);
    const [meta] = await file.getMetadata();
    const total = Number(meta.size) || 0;
    const parts = Math.max(1, Math.ceil(total / RECORDING_PART_BYTES));
    const part = Math.floor(Number((request.data && request.data.part) || 0));
    if (!(part >= 0 && part < parts)) throw new HttpsError('invalid-argument', 'Bad part.');
    const start = part * RECORDING_PART_BYTES;
    const end = Math.min(total, start + RECORDING_PART_BYTES) - 1;
    const [buf] = await file.download(total ? { start, end } : {});
    return { contentType: meta.contentType || 'audio/mpeg', base64: buf.toString('base64'), part, parts, totalBytes: total };
  }
);

const REPROCESS_COOLDOWN_MS = 10 * 60 * 1000;

exports.thursdayCallAction = onCall(
  { region: REGION, enforceAppCheck: true, memory: '256MiB', timeoutSeconds: 60, maxInstances: 10 },
  async (request) => {
    const { ref, data, callId } = await loadCallForCaller(request, { write: true });
    const action = String((request.data && request.data.action) || '');
    const companyId = String(data.companyId);
    const ownerUid = String(data.userId || companyId);
    const by = { uid: request.auth.uid, at: FieldValue.serverTimestamp() };

    if (action === 'mark_reviewed' || action === 'mark_unreviewed') {
      await ref.update({ reviewed: action === 'mark_reviewed', reviewedBy: by });
      return { ok: true };
    }
    if (action === 'reprocess') {
      // Past call retention's 24 months the transcript is gone: nothing to
      // re-read, and a reprocess would fetch it back from Bland.
      if (!require('../call-retention-logic').thursdayKeep(data).reprocess) {
        throw new HttpsError('failed-precondition', 'This call is past the retention limit; its transcript was removed.');
      }
      // A live run is refused; a STALE claim (killed by the trigger's
      // timeout — the doc would otherwise sit in 'processing' forever) is
      // re-queued. Same staleness rule as claim().
      // One reprocess per call per 10 minutes (2026-11-14, AI audit F11): each
      // re-runs the Bland fetch + Claude extraction, and nothing bounded a loop.
      // Checked and stamped in one transaction, so a burst of simultaneous
      // requests queues one run, not one each.
      await db().runTransaction(async (tx) => {
        const s = await tx.get(ref);
        const cur = s.exists ? (s.data() || {}) : {};
        if (cur.status === 'processing' && !isStaleProcessing(cur)) {
          throw new HttpsError('failed-precondition', 'Already processing.');
        }
        const lastMs = Number(cur.reprocessRequestedAtMs) || 0;
        if (lastMs && Date.now() - lastMs < REPROCESS_COOLDOWN_MS) {
          throw new HttpsError('resource-exhausted', 'This call was just reprocessed. Try again in a few minutes.');
        }
        tx.update(ref, { status: 'reprocess', reprocessRequestedBy: by, reprocessRequestedAtMs: Date.now(), notify: 'suppress' });
      });
      return { ok: true };
    }

    const extraction = data.extraction ? T.sanitizeExtraction(data.extraction) : null;
    const call = data.call || {};
    if (!extraction) throw new HttpsError('failed-precondition', 'This call has no extracted details yet — reprocess it first.');

    let leadId;
    if (action === 'create_lead') {
      const route = { action: 'create_lead', createTask: true, label: 'New lead', urgent: extraction.urgent };
      const fx = await applyRoute({ route, extraction, call, companyId, ownerUid });
      leadId = fx.leadId;
      await ref.update({ leadId, taskId: fx.taskId, reviewed: true, reviewedBy: by,
        route: { action: 'create_lead', label: 'New lead (from inbox)', leadId, possibleMatches: (data.route && data.route.possibleMatches) || [] } });
      return { ok: true, leadId };
    }
    if (action === 'confirm_match' || action === 'attach_to') {
      leadId = String((request.data && request.data.leadId) || (data.route && data.route.leadId) || '');
      if (action === 'confirm_match') {
        const allowed = ((data.route && data.route.possibleMatches) || []).map((p) => p.leadId);
        if (allowed.indexOf(leadId) === -1) throw new HttpsError('invalid-argument', 'Not one of the possible matches.');
      }
      try { await assertCompanyLead(leadId, companyId); } catch (e) {
        throw new HttpsError('permission-denied', 'That lead is not in your company.');
      }
      const route = { action: 'attach', leadId, createTask: true, label: 'Attached from inbox', urgent: extraction.urgent };
      const fx = await applyRoute({ route, extraction, call, companyId, ownerUid });
      await ref.update({ leadId, taskId: fx.taskId, reviewed: true, reviewedBy: by,
        route: { action: 'attach', label: 'Attached from inbox', leadId, possibleMatches: (data.route && data.route.possibleMatches) || [] } });
      return { ok: true, leadId };
    }
    throw new HttpsError('invalid-argument', 'Unknown action.');
  }
);

module.exports = exports;
