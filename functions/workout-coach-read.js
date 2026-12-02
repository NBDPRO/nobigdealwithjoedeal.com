'use strict';

/**
 * functions/workout-coach-read.js — workoutCoachRead, the Workout Coach's AI read (2026-12-02, coach-9).
 *
 * onCall { workouts, thisWeek, goal, streak, idle, lifts:[{ name, sessions, best, latest, flat }], muscles:[{ id, now, prev }] }
 *   → { read: string|null, reason? }
 * Two or three short sentences from Claude Haiku 4.5 on the lifter's own counted history, written when he taps "Ask the
 * coach" (never on a timer). The prompt is built here (workout-coach-read-logic.js); lift names are fenced as data; the
 * answer is post-checked and any number the facts do not hold means no read, never a made-up figure.
 *
 * Gates, in order: signed in (not a ghost, App Check enforced), facts to talk about, AI allowed (the AI kill switch, then
 * the one gate, functions/ai-gate.js aiGate: verified email, paid plan, daily spend breaker), then the caps: 5 reads a user
 * and 40 a company per ET day (workout_coach_read_quota, one transaction). Every no is { read: null, reason }, never an
 * error page. Spend is recorded as feature 'workout-coach-read'. workout_coach_read_quota is Admin-SDK only (firestore.rules).
 */

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { secretValue } = require('./integrations/_shared');
const L = require('./workout-coach-read-logic');
const AiSpend = require('./ai-spend');

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const USER_DAILY_CAP = 5;
const COMPANY_DAILY_CAP = 40;
const QUOTA_TTL_MS = 7 * 86400000;

async function anthropicCall(req) {
  const key = secretValue(ANTHROPIC_API_KEY);
  if (!key) throw new Error('anthropic-not-configured');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': key },
    body: JSON.stringify(req),
    signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error('anthropic ' + res.status);
  return data;
}

function companyOf(auth) { return String((auth.token && auth.token.companyId) || auth.uid); }

/** May this caller spend AI on a read right now? (the kill switch, then the one AI gate) */
async function aiAllowed(db, auth) {
  try {
    if (await require('./integrations/killswitch').isAiDisabled()) return false;
  } catch (_) { /* fail open to the caps, as the other AI callables do */ }
  const g = await require('./ai-gate').aiGate(db, { auth: auth || {}, feature: 'workout-coach-read' });
  return g.ok === true;
}

/** Per-user and per-company daily caps on reads, in one transaction (false = over a cap). */
async function takeQuota(db, uid, companyId, nowMs) {
  const ymd = AiSpend.etYmd(nowMs);
  const uRef = db.collection('workout_coach_read_quota').doc(ymd + '__u__' + uid);
  const cRef = db.collection('workout_coach_read_quota').doc(ymd + '__c__' + companyId);
  return db.runTransaction(async (tx) => {
    const [u, c] = [await tx.get(uRef), await tx.get(cRef)];
    const nu = (u.exists && Number(u.data().n)) || 0;
    const nc = (c.exists && Number(c.data().n)) || 0;
    if (nu >= USER_DAILY_CAP || nc >= COMPANY_DAILY_CAP) return false;
    const expireAt = new Date(Number(nowMs) + QUOTA_TTL_MS);
    tx.set(uRef, { n: nu + 1, uid, day: ymd, updatedAt: FieldValue.serverTimestamp(), expireAt }, { merge: true });
    tx.set(cRef, { n: nc + 1, companyId, day: ymd, updatedAt: FieldValue.serverTimestamp(), expireAt }, { merge: true });
    return true;
  });
}

async function workoutCoachReadCallable({ db, auth, data, nowMs, callModel, log = logger }) {
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const cf = L.cleanFacts(data);
  if (!cf) return { read: null, reason: 'no-facts' };
  if (!(await aiAllowed(db, auth))) return { read: null, reason: 'unavailable' };
  const companyId = companyOf(auth);
  if (!(await takeQuota(db, auth.uid, companyId, nowMs).catch(() => false))) return { read: null, reason: 'cap' };
  const req = L.buildRequest(cf);
  let resp;
  try {
    resp = await (callModel || anthropicCall)(req);
  } catch (e) {
    log.warn('workout_coach_read_failed', { uid: auth.uid, err: e && e.message });
    return { read: null, reason: 'model' };
  }
  await AiSpend.recordAiSpend(AiSpend.rowFromAnthropic('workout-coach-read', req.model, resp), { db, nowMs, log, companyId });
  const read = L.parseRead(resp);
  const check = read ? L.checkRead(read, cf) : { ok: false, bad: ['unparsed'] };
  if (!read || !check.ok) {
    log.info('workout_coach_read_rejected', { uid: auth.uid, parsed: !!read, bad: check.bad.map(String).slice(0, 5) });
    return { read: null, reason: 'checked' };
  }
  return { read };
}

exports.workoutCoachRead = onCall(
  { region: 'us-central1', enforceAppCheck: true, secrets: [ANTHROPIC_API_KEY], memory: '256MiB', timeoutSeconds: 30, maxInstances: 10 },
  async (request) => {
    await require('./tenant-guard').assertNotGhost(request);
    return workoutCoachReadCallable({ db: getFirestore(), auth: request.auth, data: request.data, nowMs: Date.now() });
  }
);

exports._test = { workoutCoachReadCallable, aiAllowed, takeQuota, USER_DAILY_CAP, COMPANY_DAILY_CAP };
