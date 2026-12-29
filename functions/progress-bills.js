'use strict';
/**
 * progress-bills.js: progressBills (flag progressBills, off; 2026-12-29). Billing stages on a job.
 *
 *   { action: 'get',   leadId, estimateId }                       what the job's stages are and what is left to bill
 *   { action: 'save',  leadId, estimateId, stages, ack }          the owner or the office only
 *   { action: 'clear', leadId, estimateId }                       the owner or the office only; not once a stage is billed
 *   { action: 'bill',  leadId, estimateId, stageId, reached }     one DRAFT invoice for one stage, or the one already made
 *
 * The rules are progress-bills-logic.js. This file reads everything itself, inside one transaction, and takes no
 * price from the browser. The stages live at leads/{leadId}/progress_plans/{estimateId}: no client rule names
 * that path, so no browser can read or write it. Nothing is sent, charged or put on a contract.
 *
 * WHO: whoever may bill the estimate today (supplement-invoice.js billingTenant). Another company gets the same
 * refusal as an estimate that does not exist.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore } = require('firebase-admin/firestore');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { CORS_ORIGINS } = require('./handlers/_shared');
const { wrapCallable } = require('./tenant-guard');
const { billingTenant } = require('./supplement-invoice');
const TenantOps = require('./tenant-ops-logic');
const L = require('./progress-bills-logic');

const FLAG_NAME = 'progressBills';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NO = 'You can\'t bill this job.';
const rows = (s) => (s.docs || []).map((d) => Object.assign({}, d.data(), { id: d.id }));

/** The owner side or a manager of this company: they set the stages. */
function isOffice(auth, companyId) {
  const c = auth.token || {}, role = String(c.role || '');
  return role === 'admin' || ((role === 'company_admin' || role === 'manager') && c.companyId === companyId)
    || (auth.uid === companyId && (!role || role === 'company_admin'));
}

async function read(db, tx, auth, leadId, estimateId, nowMs) {
  const es = await tx.get(db.collection('estimates').doc(estimateId));
  const est = es.exists ? es.data() || {} : null;
  const companyId = est ? billingTenant(auth, est) : '';
  if (!companyId || est.leadId !== leadId) throw new HttpsError('permission-denied', NO);
  const leadRef = db.collection('leads').doc(leadId), planRef = leadRef.collection('progress_plans').doc(estimateId);
  const ls = await tx.get(leadRef), lead = ls.exists ? ls.data() || {} : null;
  if (!lead || lead.deleted === true || !(lead.companyId === companyId || (!lead.companyId && lead.userId === est.userId))) throw new HttpsError('permission-denied', NO);
  const [inv, jobs, docs, sups, plan, prof] = [
    await tx.get(db.collection('invoices').where('leadId', '==', leadId)),
    await tx.get(leadRef.collection('jobs')),
    await tx.get(leadRef.collection('documents')),
    await tx.get(db.collection('supplements').where('parentEstimateId', '==', estimateId)),
    await tx.get(planRef),
    await tx.get(db.collection('companyProfile').doc(companyId)),
  ];
  const p = prof.exists ? prof.data() || {} : {};
  return { companyId, planRef, supplementsOnJob: rows(sups).some((s) => s.deleted !== true && /^(approved|partial)$/.test(String(s.status || ''))),
    ctx: { leadId, lead, estimateId, est, invoices: rows(inv), jobs: rows(jobs), documents: rows(docs), plan: plan.exists ? plan.data() : null, nowMs, tz: p.timezone || p.timeZone || undefined,
      depositConfig: companyId === TenantOps.NBD_OWNER_UID ? undefined : TenantOps.depositConfigFor(companyId, p) } };
}

/** Every dependency is passed in, so the test runs this file itself. */
async function run({ db, auth, data, nowMs = Date.now() }) {
  const d = data || {}, action = String(d.action || ''), leadId = String(d.leadId || ''), estimateId = String(d.estimateId || '');
  if (!['get', 'save', 'clear', 'bill'].includes(action)) throw new HttpsError('invalid-argument', 'Nothing to do.');
  if (!ID_RE.test(leadId) || !ID_RE.test(estimateId)) throw new HttpsError('invalid-argument', 'Open the customer and pick the estimate first.');
  try {
    return await db.runTransaction(async (tx) => {
      const r = await read(db, tx, auth, leadId, estimateId, nowMs), office = isOffice(auth, r.companyId);
      const see = (plan) => Object.assign({ canEdit: office, estimateId }, L.view(Object.assign({}, r.ctx, { plan })));
      if (action === 'get') return see(r.ctx.plan);
      if (action !== 'bill' && !office) throw new HttpsError('permission-denied', 'The owner or the office sets the billing stages.');
      const stamp = { updatedAt: new Date(nowMs), updatedBy: auth.uid, companyId: r.companyId };
      if (action === 'clear') {
        L.decideClear(r.ctx);
        const plan = { v: 1, estimateId, contractCents: 0, stages: [], nextId: (r.ctx.plan && r.ctx.plan.nextId) || 1, contractAck: null };
        tx.set(r.planRef, Object.assign(plan, stamp));
        return see(plan);
      }
      if (action === 'save') {
        const { plan } = L.decideSave(r.ctx, d.stages, d.ack === true);
        tx.set(r.planRef, Object.assign({}, plan, stamp));
        return see(plan);
      }
      const b = L.decideBill(r.ctx, String(d.stageId || ''), { reached: d.reached === true, uid: auth.uid, companyId: r.companyId, supplementsOnJob: r.supplementsOnJob });
      if (b.action === 'open') return { invoiceId: b.invoiceId, reused: true, onFinal: b.onFinal === true };
      if (b.action === 'use_invoice_path') return { useInvoicePath: true };
      const at = new Date(nowMs);
      tx.create(db.collection('invoices').doc(b.invoiceId), Object.assign({}, b.doc, { createdAt: at, updatedAt: at }));
      const stages = r.ctx.plan.stages.map((s) => (s.id === b.stageId ? Object.assign({}, s, { invoiceId: b.invoiceId, billedAt: at, billedBy: auth.uid }, b.tries ? { tries: b.tries } : {}) : s));
      tx.set(r.planRef, Object.assign({}, r.ctx.plan, { stages }, stamp));
      return { invoiceId: b.invoiceId, reused: false, final: b.action === 'create_final' };
    });
  } catch (e) {
    if (e instanceof L.Refusal) {
      if (e.needsAck) return { needsAck: true, message: e.message };
      throw new HttpsError('failed-precondition', e.message);
    }
    throw e;
  }
}

exports.progressBills = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 30, memory: '256MiB' },
  wrapCallable(async (request) => {
    const auth = request.auth;
    if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
    assertNotViewer(auth.token);
    await callableRateLimit(request, 'progressBills', 40, 60_000);
    const db = getFirestore(), action = String((request.data || {}).action || '');
    if (!(await require('./doc-evidence').flagForUid(db, auth.uid, { flag: FLAG_NAME }))) throw new HttpsError('failed-precondition', 'Billing stages are not turned on yet.');
    let out;
    try { out = await run({ db, auth, data: request.data }); } catch (e) {
      if (e instanceof HttpsError) throw e;
      logger.error('progress_bills_failed', { action, err: String((e && e.message) || e).slice(0, 200) });
      throw new HttpsError('unavailable', 'That did not go through. Nothing was changed. Try again in a minute.');
    }
    if (action === 'bill') logger.info('progress_bill', { invoiceId: out.invoiceId || '', reused: !!out.reused, final: !!out.final });
    return out;
  })
);
exports._test = { run, isOffice, FLAG_NAME };
