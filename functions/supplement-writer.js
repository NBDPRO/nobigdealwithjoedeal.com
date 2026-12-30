/**
 * functions/supplement-writer.js: supplementDraft, a first draft of the supplement letter's own words
 * (plan item 4.18c, 2026-12-29).
 *
 * onCall { leadId, estimateId?, reason?, lines: [the supplement's lines as they stand] }
 *   → { source: 'ai', opening, lines: [text, one per line sent, '' = nothing to say], dropped }
 *   | { source: 'rules', why: 'unavailable' | 'nothing' }
 * The words go into the edit boxes of the supplement window. Nothing is saved here, filed or sent. With no AI (the kill
 * switch, no plan, over the daily limit, an error) the answer is 'rules': the letter prints the reasons the person picked,
 * as it always has.
 *
 * WHO: the customer's own rep, a manager or admin of the customer's company, its owner (job-paper-pdf.js openCustomer).
 * Never a viewer. Switch: supplementWriter, per login, off. The model, the gate, the limit and the spend row are
 * ai-client.js, ai-gate.js and ai-spend.js; the prompt and every check are supplement-writer-logic.js.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { secretValue } = require('./integrations/_shared');
const { callableRateLimit, assertNotViewer } = require('./shared');
const L = require('./supplement-writer-logic');
const Paper = require('./job-paper-pdf');
const Ev = require('./supplement-evidence');

const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
const FLAG = 'supplementWriter';
const MAX_PHOTOS = 60;

/** ctx: { db, auth, apiKey, mayOpen, flagOn, aiOff, ask(opts) → { text }, HttpsError } */
async function draft(data, ctx) {
  const d = data && typeof data === 'object' ? data : {}, { db, auth } = ctx, token = auth.token || {}, companyId = token.companyId || auth.uid;
  const no = (code, message) => { throw new ctx.HttpsError(code, message); };
  if (!(await ctx.flagOn(FLAG))) no('failed-precondition', 'The writer is switched off.');
  const { lead, leadId, read } = await Paper.openCustomer(d.leadId, { db, uid: auth.uid, token, companyId, mayOpen: ctx.mayOpen, HttpsError: ctx.HttpsError });
  const sent = (Array.isArray(d.lines) ? d.lines : []).filter((x) => x && typeof x === 'object');
  if (!sent.length) no('failed-precondition', 'Add a line to the supplement first.');
  if (sent.length > L.MAX_LINES) no('invalid-argument', 'The writer takes up to ' + L.MAX_LINES + ' lines at a time.');
  if (await ctx.aiOff()) return { source: 'rules', why: 'unavailable' };

  // The state decides which code section is cited, so the address is the saved one, as on the letter. It is not sent on.
  const est = /^[A-Za-z0-9_-]{1,128}$/.test(String(d.estimateId || '')) ? await read('estimates/' + d.estimateId) : null;
  const own = est && est.leadId === leadId && Paper.sameTenant(est, lead, companyId) ? est : {};
  const address = String(own.customerAddress || own.address || own.addr || lead.address || '');
  // What a photo shows is read from its own record: the place saved with it, on this customer only.
  const idsOf = (x) => [...new Set((Array.isArray(x.photoIds) ? x.photoIds : []).map(String))];
  const photos = new Map();
  await Promise.all([...new Set([].concat(...sent.map(idsOf)))].slice(0, MAX_PHOTOS).map(async (id) => {
    const p = await Paper.photoOf(id, db, lead, leadId, companyId).catch(() => null);
    if (p) photos.set(id, Ev.placeOf(p));
  }));
  const lines = sent.map((x, i) => { const mine = idsOf(x).filter((id) => photos.has(id)); return L.cleanLine(x, i + 1, address, mine.map((id) => photos.get(id)), mine.length); });
  const reason = L.safe(d.reason, 400);

  let answer = null;
  try {
    const r = await ctx.ask(Object.assign({ route: L.ROUTE, gate: { auth }, db, companyId, apiKey: ctx.apiKey, log: ctx.log }, L.buildRequest(lines, reason)));
    answer = L.readAnswer(r && r.text, lines, reason);
  } catch (e) {
    ctx.log.warn('supplement_draft_failed', { uid: auth.uid, code: e && e.code, reason: e && e.reason });
    return { source: 'rules', why: 'unavailable' };
  }
  if (answer && answer.dropped.length) ctx.log.info('supplement_draft_dropped', { uid: auth.uid, why: answer.dropped.slice(0, 20) });
  if (!answer || !(answer.opening || answer.lines.some((l) => l.text))) return { source: 'rules', why: 'nothing' };
  return { source: 'ai', opening: answer.opening, lines: answer.lines.map((l) => l.text), dropped: answer.dropped.length };
}

exports.supplementDraft = onCall(
  { region: 'us-central1', enforceAppCheck: true, secrets: [ANTHROPIC_API_KEY], memory: '256MiB', timeoutSeconds: 90, maxInstances: 10 },
  async (request) => {
    if (!request.auth || !request.auth.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
    assertNotViewer(request.auth.token);
    await callableRateLimit(request, 'supplementDraft', 20, 60 * 60_000);
    const db = getFirestore(), { uid, token } = request.auth;
    return draft(request.data, {
      db, auth: { uid, token: token || {} }, HttpsError, log: logger, apiKey: secretValue(ANTHROPIC_API_KEY),
      mayOpen: require('./document-view')._isAuthorized,
      flagOn: (flag) => require('./doc-evidence').flagForUid(db, uid, { flag }),
      aiOff: () => require('./integrations/killswitch').isAiDisabled().catch(() => false),
      ask: require('./ai-client').createMessage,
    });
  }
);
exports._test = { draft, FLAG };
