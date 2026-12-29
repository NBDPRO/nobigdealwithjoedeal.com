'use strict';
/**
 * functions/estimate-cover-note.js: estimateCoverNote, the callable behind "Write a cover note" on an estimate
 * (switch estimateCoverNote, off; 2026-12-29). The rules are estimate-cover-note-logic.js.
 *
 *   { action: 'draft', facts }        → { text, plain, why? }  a note to read and approve. `plain`: the plain note,
 *                                       because AI is off or capped, or because what it wrote broke a rule.
 *   { action: 'check', facts, text }  → { ok, text? , problem? }  the person's own wording, before it goes on
 *
 * Nothing is saved or sent here: the builder saves an approved note with the estimate. No price or cost is asked
 * for, and cleanFacts keeps none. Gates: signed in, not a viewer, the switch on for this person, 10 a minute, then
 * for a draft the AI kill switch and the one AI gate (ai-gate.js: paid plan, confirmed email, daily spend caps).
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { secretValue } = require('./integrations/_shared');
const L = require('./estimate-cover-note-logic');

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const ROUTE = 'estimate-cover-note';
const FLAG_NAME = 'estimateCoverNote';

/** One raw /v1/messages call (the repo's server pattern for a customer-facing route, as coach-line.js). */
async function anthropicCall(body) {
  const key = secretValue(ANTHROPIC_API_KEY);
  if (!key) throw new Error('anthropic-not-configured');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error('anthropic ' + res.status);
  return data;
}

async function run({ db, request, deps }) {
  const auth = request.auth, data = request.data || {};
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const t = auth.token || {};
  deps.assertNotViewer(t);
  if (!(await deps.flag(db, auth.uid))) throw new HttpsError('failed-precondition', 'Cover notes are not turned on yet.');
  await deps.rateLimit(request, 'estimateCoverNote', 10, 60_000);
  if (String(data.mode || '') === 'insurance') throw new HttpsError('failed-precondition', 'An insurance estimate has no cover note.');
  const facts = L.cleanFacts(data.facts);

  if (data.action === 'check') {
    const problem = L.problem(data.text, facts);
    return problem ? { ok: false, problem } : { ok: true, text: L.tidy(data.text) };
  }
  if (data.action !== 'draft') throw new HttpsError('invalid-argument', 'Unknown action.');

  const plain = (why) => ({ text: L.defaultNote(facts), plain: true, why });
  if (await deps.isAiDisabled()) return plain('off');
  const gate = await deps.aiGate(db, { auth, feature: ROUTE });
  if (!gate.ok) return plain('off');
  const body = L.buildRequest(facts);
  let r;
  try { r = await deps.callModel(body); } catch (e) {
    logger.warn('estimate_cover_note_ai_failed', { uid: auth.uid, err: e && e.message });
    return plain('model');
  }
  await deps.recordSpend(body.model, r, { db, log: logger, companyId: gate.companyId || t.companyId || auth.uid });
  const text = ((r && r.content) || []).map((c) => (c && c.type === 'text' ? c.text : '')).join('').trim();
  const bad = L.checkDraft(text, facts);
  if (bad) {
    logger.info('estimate_cover_note_refused', { uid: auth.uid, bad });
    return plain('checked');
  }
  return { text: L.tidy(text), plain: false };
}

const DEPS = {
  assertNotViewer: (t) => require('./shared').assertNotViewer(t),
  flag: (db, uid) => require('./doc-evidence').flagForUid(db, uid, { flag: FLAG_NAME }),
  rateLimit: (...a) => require('./shared').callableRateLimit(...a),
  isAiDisabled: () => require('./integrations/killswitch').isAiDisabled(),
  aiGate: (db, o) => require('./ai-gate').aiGate(db, o),
  callModel: anthropicCall,
  recordSpend: (model, resp, o) => { const S = require('./ai-spend'); return S.recordAiSpend(S.rowFromAnthropic('estimate-cover-note', model, resp), o); },
};

exports.estimateCoverNote = onCall(
  { region: 'us-central1', enforceAppCheck: true, secrets: [ANTHROPIC_API_KEY], memory: '256MiB', timeoutSeconds: 40, maxInstances: 10 },
  (request) => run({ db: getFirestore(), request, deps: DEPS })
);
exports._test = { run, DEPS, FLAG_NAME, ROUTE };
