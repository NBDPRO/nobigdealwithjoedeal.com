'use strict';
/**
 * carrier-page-read.js: carrierPageRead (flag carrierScopeCheck, 2026-12-29). Copies the line items off ONE page of an
 * insurer's scanned estimate, for the owner's private comparison screen.
 *
 *   { image: 'data:image/jpeg;base64,…' } -> { ok: true, page: { columns, rows, totals } } | { ok: false, reason, message }
 *
 * THE OWNER ONLY, of their own company, as the screen itself is: a company_admin, manager, rep, viewer or platform
 * admin is refused. The owner is read here (companies/{id}.ownerId, else the login the company is keyed by), never
 * taken from the request.
 *
 * Nothing about the paper is stored: no copy of the picture, no text, no cache. The one write is a counter: what this
 * company spent on it this month (companyCostMeter, carrierReadUsd), beside the platform's own AI spend log. The lines
 * go back to the owner's screen, where nothing is saved until they press Save.
 *
 * Same order of gates as the supplier document reader (price-doc-read.js): sign in, not a viewer, rate limit, owner,
 * flag, AI kill switch, paid plan and daily spend breaker, then the file, then a monthly cap reserved before the
 * reader is paid and settled after. Logs hold counts only.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { withSentry } = require('./integrations/sentry');
const L = require('./carrier-page-read-logic');

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];
const FLAG_NAME = 'carrierScopeCheck';
const MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 6000;
// Haiku 4.5: $1/M in, $5/M out (as price-doc-read.js).
const COST_INPUT_PER_TOKEN = 1.00 / 1_000_000;
const COST_OUTPUT_PER_TOKEN = 5.00 / 1_000_000;
const RESERVE_USD = 0.04;        // the most one page can cost
const MONTHLY_CAP_USD = 10;      // one company, one month

const MESSAGES = {
  bad_file: 'That page did not come through as a picture. Try again.',
  too_big: 'That page is too big to read. Paste the text, or add the lines by hand.',
  cap: 'This month’s limit for reading pictures is reached. It starts again next month. Paste the text, or add the lines by hand.',
  reader_unavailable: 'The AI reader is not available just now. Try again in a minute.',
  unreadable: 'That page could not be read.',
  ai_off: 'The AI reader is switched off for now.',
};
const fail = (reason) => ({ ok: false, reason, message: MESSAGES[reason] });

async function carrierPageRead(request, deps) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const claims = request.auth.token || {}, companyId = String(claims.companyId || uid);
  deps.assertNotViewer(claims);
  await deps.rateLimit(request, 'carrierPageRead', 20, 60_000);
  const refuse = () => new HttpsError('permission-denied', 'Only the company owner can do this.');
  // An invited login with a role and no company is nobody's owner.
  if (!claims.companyId && deps.subordinate(claims.role)) throw refuse();
  if ((await deps.ownerUidFor(companyId)) !== uid) throw refuse();
  await deps.assertAccountEnabled(uid);
  const db = deps.db();
  if (!(await deps.flagFor(db, uid, FLAG_NAME))) throw new HttpsError('failed-precondition', 'The AI reader is not turned on yet.');
  if (await deps.isAiDisabled()) return fail('ai_off');
  await deps.assertAiEntitled(db, request.auth);

  const page = L.decodePage((request.data || {}).image);
  if (page.reason) return fail(page.reason);

  // Reserve before paying: the real gate on the cap.
  const monthKey = new Date(deps.nowMs()).toISOString().slice(0, 7);
  const meterRef = db.doc('companyCostMeter/' + companyId + '__' + monthKey);
  const count = (usd, pages) => ({ companyId, monthKey, carrierReadUsd: FieldValue.increment(usd), carrierReadCount: FieldValue.increment(pages), updatedAt: FieldValue.serverTimestamp() });
  const reserved = await db.runTransaction(async (tx) => {
    const s = await tx.get(meterRef), used = (s.exists && Number((s.data() || {}).carrierReadUsd)) || 0;
    if (used + RESERVE_USD > MONTHLY_CAP_USD) return false;
    tx.set(meterRef, count(RESERVE_USD, 1), { merge: true });
    return true;
  });
  if (!reserved) { deps.logger.info('[carrierPageRead] cap', { monthKey }); return fail('cap'); }
  const settle = async (usd, pages) => { try { await meterRef.set(count(usd, pages), { merge: true }); } catch (e) { deps.logger.warn('[carrierPageRead] meter settle failed'); } };

  let response, body;
  try {
    response = await deps.fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': deps.apiKey() },
      body: JSON.stringify(L.buildRequestBody({ model: MODEL, maxTokens: MAX_TOKENS, base64: page.bytes.toString('base64') })),
    });
    body = await response.json();
  } catch (e) {
    // Billing unknown: the reservation is kept, so the cap can only be undershot.
    deps.logger.error('[carrierPageRead] fetch failed');
    return fail('reader_unavailable');
  }
  if (!response.ok) {
    deps.logger.warn('[carrierPageRead] reader refused', { status: response.status });
    await settle(-RESERVE_USD, -1);
    return fail('reader_unavailable');
  }
  const usage = (body && body.usage) || {};
  await settle(((usage.input_tokens || 0) * COST_INPUT_PER_TOKEN) + ((usage.output_tokens || 0) * COST_OUTPUT_PER_TOKEN) - RESERVE_USD, 0);
  try { await deps.recordAiSpend('carrier-page-read', MODEL, body, companyId); } catch (e) { deps.logger.warn('[carrierPageRead] ai spend log failed'); }

  const text = ((Array.isArray(body && body.content) ? body.content : []).find((c) => c && c.type === 'text') || {}).text;
  // A reply cut off at the limit is a page with lines missing off its end: not used.
  const parsed = body.stop_reason === 'max_tokens' ? null : L.parseReply(text);
  deps.logger.info('[carrierPageRead] done', { ok: !!parsed });
  if (!parsed) return fail('unreadable');
  return { ok: true, page: L.sanitizePage(parsed) };
}

const realDeps = () => {
  const shared = require('./shared'), team = require('./handlers/_shared');
  return {
    db: getFirestore,
    fetch: (url, opts) => fetch(url, opts),
    apiKey: () => ANTHROPIC_API_KEY.value(),
    nowMs: () => Date.now(),
    logger,
    assertNotViewer: shared.assertNotViewer,
    rateLimit: shared.callableRateLimit,
    subordinate: (role) => team.SUBORDINATE_ROLES.has(String(role || '').trim().toLowerCase()),
    ownerUidFor: (companyId) => require('./alert-recipients').ownerUidFor(companyId),
    assertAccountEnabled: team.assertCallerAccountEnabled,
    flagFor: (db, uid, flag) => require('./doc-evidence').flagForUid(db, uid, { flag }),
    isAiDisabled: () => require('./integrations/killswitch').isAiDisabled(),
    assertAiEntitled: (db, auth) => require('./ai-gate').assertAiEntitled(db, auth),
    recordAiSpend: (feature, model, body, companyId) => { const s = require('./ai-spend'); return s.recordAiSpend(s.rowFromAnthropic(feature, model, body), { log: logger, companyId }); },
  };
};

const OPTS = { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, secrets: [ANTHROPIC_API_KEY], timeoutSeconds: 120, memory: '512MiB', maxInstances: 5, concurrency: 4 };
exports.carrierPageRead = onCall(OPTS, withSentry('carrierPageRead', require('./tenant-guard').wrapCallable((request) => carrierPageRead(request, realDeps()))));
exports._internal = { carrierPageRead, MESSAGES, RESERVE_USD, MONTHLY_CAP_USD, MODEL, FLAG_NAME };
