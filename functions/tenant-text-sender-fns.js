/**
 * functions/tenant-text-sender-fns.js — the endpoints for each company's own
 * texting sender. 2026-12-12. Model: tenant-text-sender-logic.js; Twilio side:
 * tenant-text-sender.js.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *   textSender (onCall, App Check enforced) — { action, ... }
 *
 *     getStatus                      any member of the company
 *         → publicView (status, steps, the number once active; EIN masked)
 *     submitApplication { application }   owner / company_admin
 *         The company's answers for its brand. Validated; stored; status
 *         'applied'. Refused for NBD (NBD keeps its own sender exactly as is)
 *         and once a platform admin has approved (answers are then frozen).
 *
 *   Platform admin only (role 'admin', or NBD's owner):
 *     adminList                      every company's status (no EIN)
 *     adminApprove { companyId, note? }  answers checked by a person
 *     adminRunStep { companyId, step, confirmCost? }
 *         Runs the next step only. A step that costs money needs
 *         confirmCost === step. Dry run (the planned request, names only)
 *         unless TWILIO_ISV_LIVE_ENABLED is 'true' and the ISV secrets exist.
 *         A paid step runs for real only when the company accepted the
 *         current fees and has a card-billed NBD Pro plan; once it has run,
 *         its fees are billed to that company (tenant-text-sender-fees.js).
 *     adminRetryFees { companyId }   re-bill the fee lines Stripe refused
 *     adminRefresh { companyId }     read-only: brand / campaign status
 *     adminSuspend / adminResume { companyId, note? }
 *     adminNote { companyId, note }  the plain-words note the company sees
 *     Every admin action is written to text_sender_audit.
 *
 *   tenantSmsInbound (onRequest) — Twilio's webhook for the companies' own
 *     numbers (their Messaging Service's inbound URL). The signature is
 *     checked with the token of the subaccount that owns the To number; the
 *     text is filed for THAT company only. Nothing is ever sent from here:
 *     STOP / HELP / START replies come from Twilio's own opt-out handling
 *     on the Messaging Service.
 *
 *   textSenderMonthlyFees (onSchedule, the 1st of each month) — bills each
 *     company that month's campaign and number fees. Does nothing unless
 *     both TENANT_TEXT_SENDERS_ENABLED and TWILIO_ISV_LIVE_ENABLED are 'true'.
 *
 * Nothing here texts a customer or buys anything on its own.
 */
'use strict';

const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('./integrations/heartbeat');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { requireTeamAdmin } = require('./handlers/_shared');
const { callableRateLimit } = require('./shared');
const { secretValue } = require('./integrations/_shared');
const TextingGate = require('./sms-texting-gate');
const OptOut = require('./sms-optout');
const L = require('./tenant-text-sender-logic');
const T = require('./tenant-text-sender');
const Fees = require('./tenant-text-sender-fees');
const Line = require('./twilio-line-logic');
const { phoneDigits10 } = require('./phone-utils');

const CORS_ORIGINS = ['https://nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'];

// The ISV parent's secrets are bound only when the platform flag is on at
// deploy time, so a deploy before the parent account exists does not fail
// for a missing secret.
const TWILIO_ISV_ACCOUNT_SID = defineSecret('TWILIO_ISV_ACCOUNT_SID');
const TWILIO_ISV_AUTH_TOKEN = defineSecret('TWILIO_ISV_AUTH_TOKEN');
const ISV_SECRETS = L.flagOn(process.env) ? [TWILIO_ISV_ACCOUNT_SID, TWILIO_ISV_AUTH_TOKEN] : [];
// The platform's own Stripe key: each company's texting fees go on its NBD
// Pro subscription. Bound under the same switch.
const STRIPE_SECRET_KEY = defineSecret('STRIPE_SECRET_KEY');
const FEE_SECRETS = L.flagOn(process.env) ? [STRIPE_SECRET_KEY] : [];

let _stripe = null;
function stripeClient() {
  if (_stripe) return _stripe;
  const key = secretValue(STRIPE_SECRET_KEY);
  if (!key) throw new Error('STRIPE_SECRET_KEY is empty/unset');
  const Stripe = require('stripe');
  _stripe = new Stripe(key, { maxNetworkRetries: 2, timeout: 20000 });
  return _stripe;
}

async function subscriptionOf(db, companyId) {
  const snap = await db.doc('subscriptions/' + companyId).get();
  return snap.exists ? (snap.data() || {}) : {};
}

function feeDeps(db, deps, nowMs, billing) {
  return { db, stripe: deps.stripe || { invoiceItems: { create: (...a) => stripeClient().invoiceItems.create(...a) } }, serverTimestamp: () => FieldValue.serverTimestamp(), nowMs, billing, logger };
}

const DEFAULT_INBOUND_URL = 'https://us-central1-nobigdeal-pro.cloudfunctions.net/tenantSmsInbound';
const inboundUrl = () => process.env.TENANT_SMS_INBOUND_URL || DEFAULT_INBOUND_URL;

function parentCreds() {
  const accountSid = secretValue(TWILIO_ISV_ACCOUNT_SID);
  const authToken = secretValue(TWILIO_ISV_AUTH_TOKEN);
  if (!accountSid || !authToken || !L.SID.account.test(accountSid)) return null;
  return { accountSid, authToken };
}

function callerOf(request) {
  const auth = request.auth;
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const token = auth.token || {};
  return { uid: auth.uid, role: typeof token.role === 'string' ? token.role.trim().toLowerCase() : '', companyId: TextingGate.tenantKeyOf({ companyId: token.companyId, uid: auth.uid }), token };
}

function isPlatformAdmin(caller) {
  return caller.role === 'admin' || caller.uid === TextingGate.NBD_OWNER_UID;
}

const COMPANY_RE = /^[A-Za-z0-9_-]{6,128}$/;
function companyArg(data) {
  const c = data && typeof data.companyId === 'string' ? data.companyId : '';
  if (!COMPANY_RE.test(c)) throw new HttpsError('invalid-argument', 'companyId is required');
  if (c === TextingGate.NBD_OWNER_UID) throw new HttpsError('failed-precondition', 'NBD texts from its own number; nothing here touches it.');
  return c;
}

function noteArg(data, max) {
  const n = data && typeof data.note === 'string' ? data.note.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : '';
  return n.slice(0, max || 300);
}

async function audit(db, caller, companyId, action, extra) {
  await db.collection(L.AUDIT_COLLECTION).add(Object.assign({
    companyId, action, byUid: caller.uid, at: FieldValue.serverTimestamp(),
  }, extra || {}));
}

/** Dotted patch keys → nested merge for set(merge). */
function nestPatch(patch) {
  const out = {};
  for (const k of Object.keys(patch)) {
    const parts = k.split('.');
    let o = out;
    for (let i = 0; i < parts.length - 1; i++) o = (o[parts[i]] = o[parts[i]] && typeof o[parts[i]] === 'object' ? o[parts[i]] : {});
    o[parts[parts.length - 1]] = patch[k];
  }
  return out;
}

async function readSender(db, companyId) {
  const snap = await db.doc(L.COLLECTION + '/' + companyId).get();
  return snap.exists ? (snap.data() || {}) : {};
}

async function handleTextSender(request, deps) {
  deps = deps || {};
  const caller = callerOf(request);
  await callableRateLimit(request, 'textSender', 30, 60_000);
  const data = request.data || {};
  const action = typeof data.action === 'string' ? data.action : '';
  const db = deps.db || getFirestore();
  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();

  if (action === 'getStatus') {
    if (caller.companyId === TextingGate.NBD_OWNER_UID) return { status: 'nbd', nbd: true };
    const doc = await readSender(db, caller.companyId);
    return Object.assign(L.publicView(doc), { enabledOnPlatform: L.flagOn(process.env) });
  }

  if (action === 'submitApplication') {
    await requireTeamAdmin(request);
    if (caller.companyId === TextingGate.NBD_OWNER_UID) throw new HttpsError('failed-precondition', 'NBD texts from its own number already.');
    // No answers (an EIN among them) are taken until the platform is open.
    if (!L.flagOn(process.env)) throw new HttpsError('failed-precondition', 'Your own texting number is not open yet.');
    const doc = await readSender(db, caller.companyId);
    if (doc.approvedAtMs && !(doc.steps && Object.keys(doc.steps).some((k) => doc.steps[k] && doc.steps[k].failed))) {
      throw new HttpsError('failed-precondition', 'Your answers were already checked and sent on. Ask NBD Pro support to change them.');
    }
    if (doc.suspended === true) throw new HttpsError('failed-precondition', 'Texting for your company is on hold. Ask NBD Pro support.');
    const v = L.validateApplication(data.application);
    if (!v.ok) throw new HttpsError('invalid-argument', 'Some answers need fixing', { fields: v.errors });
    // The fee figures the company agreed to pay (the version it was shown).
    const application = Object.assign({}, v.value, { feesVersion: L.FEES_VERSION, feesAcceptedAtMs: nowMs, feesAcceptedBy: caller.uid });
    await db.doc(L.COLLECTION + '/' + caller.companyId).set({
      companyId: caller.companyId,
      application,
      appliedAtMs: nowMs,
      appliedBy: caller.uid,
      // A re-submission after a refusal starts the review again.
      approvedAtMs: null,
      companyNote: null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    logger.info('text_sender_applied', { companyId: caller.companyId });
    return L.publicView(await readSender(db, caller.companyId));
  }

  // ── Platform admin ──
  if (!/^admin[A-Z]/.test(action)) throw new HttpsError('invalid-argument', 'Unknown action');
  if (!isPlatformAdmin(caller)) throw new HttpsError('permission-denied', 'Platform admin only');

  if (action === 'adminList') {
    const snap = await db.collection(L.COLLECTION).limit(300).get();
    return {
      live: L.liveOn(process.env), enabledOnPlatform: L.flagOn(process.env),
      senders: snap.docs.map((d) => {
        const x = d.data() || {};
        const v = L.publicView(x);
        const next = L.nextStep(x);
        return { companyId: d.id, legalName: x.application ? x.application.legalName : null, status: v.status, steps: v.steps, fromE164: x.fromE164 || null, next: next ? next.key : null, blocked: next ? next.blocked : null };
      }),
    };
  }

  const companyId = companyArg(data);
  const ref = db.doc(L.COLLECTION + '/' + companyId);
  const doc = await readSender(db, companyId);
  if (!doc.application) throw new HttpsError('failed-precondition', 'This company has not sent its answers yet.');

  if (action === 'adminApprove') {
    const note = noteArg(data);
    await ref.set({ approvedAtMs: nowMs, approvedBy: caller.uid, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await audit(db, caller, companyId, 'approve', note ? { note } : null);
    return L.publicView(await readSender(db, companyId));
  }

  if (action === 'adminNote') {
    const note = noteArg(data);
    await ref.set({ companyNote: note || null, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await audit(db, caller, companyId, 'note');
    return L.publicView(await readSender(db, companyId));
  }

  if (action === 'adminSuspend' || action === 'adminResume') {
    const suspend = action === 'adminSuspend';
    await ref.set({ suspended: suspend, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await audit(db, caller, companyId, suspend ? 'suspend' : 'resume', noteArg(data) ? { note: noteArg(data) } : null);
    return L.publicView(await readSender(db, companyId));
  }

  const live = L.liveOn(process.env) && !!(deps.parent || parentCreds());
  const parent = deps.parent || parentCreds();

  if (action === 'adminRetryFees') {
    const billing = L.billingReady(doc, await subscriptionOf(db, companyId));
    if (!billing.ok) throw new HttpsError('failed-precondition', 'This company cannot be billed yet: ' + billing.reason);
    const r = await Fees.retryFailed(companyId, feeDeps(db, deps, nowMs, billing));
    await audit(db, caller, companyId, 'retry_fees', { billed: r.billed, failed: r.failed });
    return { billed: r.billed, failed: r.failed };
  }

  if (action === 'adminRefresh') {
    const r = await T.refreshStatus({ doc, live, parent, transport: deps.transport, nowMs });
    if (Object.keys(r.patch).length) await ref.set(Object.assign(nestPatch(r.patch), { updatedAt: FieldValue.serverTimestamp() }), { merge: true });
    await audit(db, caller, companyId, 'refresh', { dryRun: !!r.dryRun });
    return Object.assign(L.publicView(await readSender(db, companyId)), { dryRun: !!r.dryRun });
  }

  if (action === 'adminRunStep') {
    if (!doc.approvedAtMs) throw new HttpsError('failed-precondition', 'Approve the company\'s answers first.');
    if (doc.suspended === true) throw new HttpsError('failed-precondition', 'This sender is suspended.');
    const step = typeof data.step === 'string' ? data.step : '';
    const next = L.nextStep(doc);
    if (!next) throw new HttpsError('failed-precondition', 'Every step is already submitted. Refresh to see the carriers\' answer.');
    if (step !== next.key) throw new HttpsError('failed-precondition', 'The next step is ' + next.key + '.');
    if (next.blocked) throw new HttpsError('failed-precondition', 'Waiting: ' + next.blocked);
    const paid = L.PAID_STEPS.has(step);
    if (paid && data.confirmCost !== step) {
      const s = L.STEPS.find((x) => x.key === step);
      throw new HttpsError('failed-precondition', 'This step costs money (' + s.cost + '). Confirm the step by name to run it.', { cost: s.cost, step });
    }
    // The company pays its own fees: nothing is bought or filed for real that
    // it has not agreed to and cannot be billed for.
    let billing = null;
    if (paid && live) {
      billing = L.billingReady(doc, await subscriptionOf(db, companyId));
      if (!billing.ok) throw new HttpsError('failed-precondition', 'This company cannot be billed for this step yet: ' + billing.reason + '. Nothing was bought or filed.', { reason: billing.reason });
    }
    let result;
    try {
      result = await T.runStep({
        doc, companyId, step, live, parent, env: process.env, transport: deps.transport, nowMs,
        inboundUrl: inboundUrl(), statusUrl: undefined,
        save: async (patch) => { await ref.set(Object.assign(nestPatch(patch), { updatedAt: FieldValue.serverTimestamp() }), { merge: true }); },
      });
    } catch (e) {
      // Kept for the platform admin; the company sees only a note a person writes.
      const reason = String((e && e.message) || 'failed').slice(0, 300);
      await ref.set(nestPatch({ ['steps.' + step + '.lastError']: reason, ['steps.' + step + '.failed']: !!(e && (e.evaluationFailed || (e.status >= 400 && e.status < 500))) }), { merge: true });
      await audit(db, caller, companyId, 'run_step_failed', { step, reason });
      logger.warn('text_sender_step_failed', { companyId, step, status: e && e.status });
      throw new HttpsError('aborted', 'Twilio refused the ' + step + ' step: ' + reason);
    }
    const lines = paid ? L.feeLinesForStep(step, nowMs) : [];
    if (result.dryRun) {
      await audit(db, caller, companyId, 'run_step', { step, dryRun: true, paid: false });
      return Object.assign(L.publicView(await readSender(db, companyId)), { dryRun: true, plan: result.plan, wouldBill: lines.map((x) => ({ feeKey: x.feeKey, amountCents: x.amountCents, description: x.description })) });
    }
    // The step ran for real: bill its fees to this company, once.
    const bill = lines.length ? await Fees.billLines(companyId, lines, feeDeps(db, deps, nowMs, billing)) : { billed: [], skipped: [], failed: [] };
    await audit(db, caller, companyId, 'run_step', { step, dryRun: false, paid, billed: bill.billed, billFailed: bill.failed });
    return Object.assign(L.publicView(await readSender(db, companyId)), { ran: step, billed: bill.billed, billFailed: bill.failed });
  }

  throw new HttpsError('invalid-argument', 'Unknown action');
}

exports.textSender = onCall({
  region: 'us-central1',
  cors: CORS_ORIGINS,
  enforceAppCheck: true,
  secrets: ISV_SECRETS.concat(FEE_SECRETS),
  timeoutSeconds: 60,
  memory: '256MiB', // never below 256MiB: a 128MiB gen2 fails its startup healthcheck
}, (request) => handleTextSender(request));

// ── Inbound texts to a company's own number ─────────────────────────────────

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';
function sendXml(res, code, xml) { res.status(code); res.set('Content-Type', 'text/xml'); res.send(xml); }

function noteText(kind, body, legalName) {
  const line = (legalName || 'your') + ' text line';
  const text = String(body == null ? '' : body).slice(0, 1000);
  if (kind === 'stop') return '💬 Asked to stop texting (to ' + line + ') — texting is OFF for this number (opt-out recorded).';
  if (kind === 'help') return '💬 Replied HELP to ' + line + ' (Twilio sent the standard help reply).';
  if (kind === 'start') return '💬 Replied START to ' + line + '. Texting stays off until someone on your team checks it.';
  if (kind === 'possible_stop') return '⚠️ May be asking to stop texting — read this before anyone texts back. Text from customer: ' + text;
  return '💬 Text from customer: ' + text;
}

async function handleTenantInbound(req, res, deps) {
  deps = deps || {};
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }
  if (!L.flagOn(process.env)) { sendXml(res, 200, EMPTY_TWIML); return; }
  const body = req.body || {};
  const sid = String(body.MessageSid || body.SmsSid || '');
  const accountSid = String(body.AccountSid || '');
  const to = String(body.To || '');
  const from = String(body.From || '');
  if (!Line.isSid(sid, ['SM', 'MM']) || !L.SID.account.test(accountSid) || !L.e164(to)) { res.status(400).json({ error: 'bad request' }); return; }

  const db = deps.db || getFirestore();
  // Whose number? Exactly one active sender, in that same subaccount.
  const snap = await db.collection(L.COLLECTION).where('fromE164', '==', L.e164(to)).limit(2).get();
  if (snap.docs.length !== 1) { res.status(403).json({ error: 'unknown number' }); return; }
  const sd = snap.docs[0].data() || {};
  const companyId = snap.docs[0].id;
  if (sd.companyId !== companyId || sd.subaccountSid !== accountSid || companyId === TextingGate.NBD_OWNER_UID) { res.status(403).json({ error: 'unknown number' }); return; }

  const parent = deps.parent || parentCreds();
  let token = '';
  try { token = parent ? await T.subaccountToken(parent, accountSid, { transport: deps.transport }) : ''; } catch (e) { token = ''; }
  const v = Line.verifySignature(token, req.get ? req.get('X-Twilio-Signature') : (req.headers || {})['x-twilio-signature'],
    [inboundUrl()].concat(Line.candidateUrls(req.headers, req.originalUrl)), body);
  if (!v.ok) { logger.warn('tenant_sms_bad_signature', { companyId, reason: v.reason }); res.status(403).json({ error: 'bad signature' }); return; }

  const digits = phoneDigits10(from);
  if (!digits) { sendXml(res, 200, EMPTY_TWIML); return; }
  const claimPath = 'sms_inbound_seen/' + sid;
  const seen = await db.doc(claimPath).get();
  if (seen.exists) { sendXml(res, 200, EMPTY_TWIML); return; }

  const text = String(body.Body == null ? '' : body.Body);
  const intent = Line.inboundIntent(text);
  const kind = intent.intent;
  const ts = FieldValue.serverTimestamp();

  if (kind === 'stop') {
    // The register is shared by every sender: a STOP to any company's number
    // blocks every text to that phone (over-blocking is the safe side).
    await OptOut.recordOptOut(db, from, { optedOutAt: ts, keyword: intent.keyword, match: intent.match, twilioSid: sid, source: 'tenant_line', lineCompanyId: companyId });
    await OptOut.copyStopToTenantLists(db, from, {
      serverTimestamp: () => FieldValue.serverTimestamp(),
      onError: (e) => logger.error('tenant_sms_dnc_copy_failed', { sid, err: e && e.message }),
    });
  }
  // START lifts nothing here yet: the shared register cannot tell which
  // number a STOP was sent to, and lifting another sender's STOP is the one
  // wrong answer. The note says so; a person on the team decides.

  // Only THIS company's leads for the number.
  const leads = await db.collection('leads').where('phoneDigits', '==', digits).limit(10).get();
  const mine = leads.docs.filter((d) => TextingGate.tenantKeyOfRecord(d.data() || {}) === companyId);
  // Jo, 2026-12-20: the first card that is not archived (a card no rep sees never takes the text).
  // `mine` still holds every card, so a STOP below flags the archived ones too.
  const lead = mine.find((d) => (d.data() || {}).archived !== true) || null;
  const uid = lead ? ((lead.data() || {}).userId || companyId) : companyId;

  await db.doc(claimPath).create({ fromLast4: digits.slice(-4), source: 'tenant_line', companyId, kind: kind || 'text', at: ts });
  await db.doc('sms_log/in_' + sid).create(Object.assign(Line.inboundSmsLogRow({ from, body: text, uid, leadId: lead ? lead.id : null, companyId, messageSid: sid, ts }), { source: 'tenant_line' }));
  if (lead) {
    await db.doc('notes/tnsms_' + sid).create({
      leadId: lead.id, userId: uid, companyId, text: noteText(kind, text, sd.application && sd.application.legalName),
      type: 'sms', direction: 'incoming', keyword: kind || null, twilioSid: sid, source: 'tenant_line', createdBy: 'Company text line', createdAt: ts,
    });
    const patch = { lastContactedAt: ts };
    if (kind === 'stop') Object.assign(patch, { smsOptedOut: true, smsOptOutAt: ts, smsOptOutSource: 'inbound_keyword' });
    await lead.ref.update(patch);
  }
  if (kind === 'stop') {
    // The opt-out belongs to the phone: every lead of this company holding it (archived ones too).
    for (const d of mine) if (!lead || d.id !== lead.id) await d.ref.update({ smsOptedOut: true, smsOptOutAt: ts, smsOptOutSource: 'inbound_keyword' });
  }
  logger.info('tenant_sms_inbound', { companyId, kind: kind || 'text', matched: !!lead });
  sendXml(res, 200, EMPTY_TWIML);
}

exports.tenantSmsInbound = onRequest({
  cors: false, secrets: ISV_SECRETS, maxInstances: 5, timeoutSeconds: 15, memory: '256MiB',
}, (req, res) => handleTenantInbound(req, res));

// ── The monthly fees ────────────────────────────────────────────────────────

async function handleMonthlyFees(deps) {
  deps = deps || {};
  const db = deps.db || getFirestore();
  const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
  const base = feeDeps(db, deps, nowMs, null);
  const summary = await Fees.runMonthly(Object.assign(base, {
    // Both switches must be 'true' (cron-gates.js lists them).
    env: deps.env || { TENANT_TEXT_SENDERS_ENABLED: process.env.TENANT_TEXT_SENDERS_ENABLED, TWILIO_ISV_LIVE_ENABLED: process.env.TWILIO_ISV_LIVE_ENABLED },
    subscriptionOf: (companyId) => subscriptionOf(db, companyId),
  }));
  logger.info('text_sender_monthly_fees', summary);
  return summary;
}

exports.textSenderMonthlyFees = onSchedule({
  schedule: '0 9 1 * *',
  timeZone: 'America/New_York',
  region: 'us-central1',
  secrets: FEE_SECRETS,
  timeoutSeconds: 300,
  memory: '256MiB',
}, () => handleMonthlyFees());

exports._test = { handleTextSender, handleTenantInbound, handleMonthlyFees, nestPatch, ISV_SECRETS, FEE_SECRETS };
