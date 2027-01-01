/**
 * deposit-draft.js — the draft deposit invoice made when a contract is signed
 * (2026-10-03). The decision is functions/deposit-draft-logic.js; this file
 * does the Firestore I/O in ONE transaction:
 *
 *   reads   leads/{leadId}
 *           deal_rooms/{dealId}                (deal_accepted only)
 *           estimates/{estimateId}             (the deal's, else the primary)
 *           leads/{leadId}/documents/{docId}   (the signed contract: a typed deposit)
 *           invoices where leadId == leadId    (an invoice already made?)
 *           invoices/{depdraft_<lead>_<job>}   (the deterministic draft id)
 *           leads/{leadId}/tasks/…             (Collect Deposit / review task)
 *   writes  invoices/{depdraft_…}              tx.create — status 'draft'
 *           leads/{leadId}/tasks/review-deposit-…   only when no Collect
 *                                              Deposit task exists already
 *
 * NEVER sends: no email, no text, no Stripe call, no payment link. The draft
 * waits for the rep's Send tap (invoice-pipeline.js sendInvoiceUI).
 *
 * Never throws — the caller is the job spine, whose event already counted.
 * Not a Cloud Function; never export it from index.js.
 */
'use strict';

const D = require('./deposit-draft-logic');
const TenantOps = require('./tenant-ops-logic');

function _deps(deps) {
  deps = deps || {};
  let FieldValue = deps.FieldValue;
  if (!FieldValue) FieldValue = require('firebase-admin/firestore').FieldValue;
  let logger = deps.logger;
  if (!logger) {
    try { logger = require('firebase-functions/v2').logger; } catch (_) { logger = console; }
  }
  return { FieldValue, logger, now: deps.now || (() => Date.now()) };
}

// Today in Eastern time — the spine's day (job-spine-logic.js todayYmdEt).
function _todayEt(nowMs) {
  try { return require('./job-spine-logic').todayYmdEt(nowMs); } catch (_) { return new Date(nowMs).toISOString().slice(0, 10); }
}

/**
 * @param db Firestore (admin)
 * @param args { leadId, event, sourceId, meta }
 * @returns {Promise<{ created: boolean, invoiceId?: string, taskId?: string|null,
 *   reason?: string, depositCents?: number, error?: string }>}
 */
async function draftDepositAfterSign(db, args, deps) {
  const { FieldValue, logger, now } = _deps(deps);
  args = args || {};
  const leadId = typeof args.leadId === 'string' ? args.leadId.trim() : '';
  const event = String(args.event || '');
  const sourceId = args.sourceId != null ? String(args.sourceId) : '';
  const meta = (args.meta && typeof args.meta === 'object') ? args.meta : {};
  if (D.DRAFT_EVENTS.indexOf(event) === -1) return { created: false, reason: 'not_a_signing_event' };
  if (!db || !/^[A-Za-z0-9_-]{1,128}$/.test(leadId)) return { created: false, reason: 'bad_lead_id' };

  const dealId = event === 'deal_accepted'
    ? String(meta.dealId || (sourceId.startsWith('deal_') ? sourceId.slice(5) : '') || '')
    : '';
  const nowMs = now();
  // A deal accepted after a customer merge (job-spine.js spineAfterDealAccept), as signed-price.js reads it.
  const estimateOwnerUid = typeof meta.estimateOwnerUid === 'string' ? meta.estimateOwnerUid : '';
  if (meta.packageNotPlaced === true) return { created: false, reason: 'acceptance_not_applied' };

  try {
    const leadRef = db.collection('leads').doc(leadId);
    const out = await db.runTransaction(async (tx) => {
      const ls = await tx.get(leadRef);
      const lead = ls.exists ? (ls.data() || {}) : null;
      if (!lead) return { created: false, reason: 'no_lead' };

      let deal = null;
      if (dealId && /^[A-Za-z0-9_-]{1,128}$/.test(dealId)) {
        const ds = await tx.get(db.collection('deal_rooms').doc(dealId));
        deal = ds.exists ? (ds.data() || {}) : null;
        if (meta.merged !== true && deal && deal.leadId && deal.leadId !== leadId) deal = null;
      }

      const { estimateId } = D.estimateIdFor(lead, deal);
      let est = null;
      if (estimateId) {
        const es = await tx.get(db.collection('estimates').doc(estimateId));
        est = es.exists ? (es.data() || {}) : null;
      }

      // The company's own cash deposit rule (2026-10-04, tenant-ready).
      // NBD: undefined → deposit-rule.js's rule, unchanged.
      const tenantKey = String(lead.companyId || lead.userId || '');
      let depositConfig;
      if (tenantKey && tenantKey !== TenantOps.NBD_OWNER_UID) {
        const ps = await tx.get(db.collection('companyProfile').doc(tenantKey));
        depositConfig = TenantOps.depositConfigFor(tenantKey, ps.exists ? (ps.data() || {}) : {});
      }
      // The contract that was signed: the deposit the rep typed on it, if any.
      let typedDeposit = null;
      const docId = (event === 'contract_signed' && sourceId.startsWith('doc_')) ? sourceId.slice(4) : '';
      if (/^[A-Za-z0-9_-]{1,128}$/.test(docId)) {
        const cs = await tx.get(leadRef.collection('documents').doc(docId));
        typedDeposit = (cs.exists && (cs.data() || {}).typedDeposit) || null;
      }
      const ctx = { leadId, event, sourceId, lead, deal, est, estimateId, nowMs, depositConfig, typedDeposit, estimateOwnerUid };
      // Decide once without the invoice read: a skip (no estimate, cash under
      // $2k, KY hold…) needs no query.
      let decision = D.decideDepositDraft(ctx);
      if (decision.action === 'create') {
        const invSnap = await tx.get(db.collection('invoices').where('leadId', '==', leadId).limit(50));
        const existingInvoices = (invSnap.docs || []).map((d) => Object.assign({ id: d.id }, d.data() || {}));
        const plan = estimateId ? await tx.get(leadRef.collection('progress_plans').doc(estimateId)) : null;
        const billingStages = !!(plan && plan.exists && ((plan.data() || {}).stages || []).length);
        decision = D.decideDepositDraft(Object.assign({}, ctx, { existingInvoices, billingStages }));
      }
      // The homeowner accepted another tier on a line-item estimate and the
      // rep hasn't applied it yet (review R6-2-3, Jo 2026-10-07): no draft —
      // "Homeowner picked X — apply it" goes on the customer instead (once;
      // a task the rep closed is never reopened). The chip's "Use it" runs
      // this event again once the estimate carries the pick.
      if (decision.action === 'skip' && decision.reason === 'accepted_tier_pending' && estimateId && decision.pick) {
        const t = D.applyTierTask(estimateId, decision.pick, _todayEt(nowMs));
        const tRef = leadRef.collection('tasks').doc(t.id);
        const ts = await tx.get(tRef);
        if (!ts.exists) tx.set(tRef, Object.assign({}, t.doc, { createdAt: FieldValue.serverTimestamp(), createdBy: 'system: deposit draft' }));
        return { created: false, reason: decision.reason, taskId: t.id, taskCreated: !ts.exists };
      }
      if (decision.action !== 'create') {
        return { created: false, reason: decision.reason, depositCents: decision.plan ? decision.plan.depositCents : undefined, rule: decision.plan ? decision.plan.rule : undefined };
      }

      const invRef = db.collection('invoices').doc(decision.invoiceId);
      const already = await tx.get(invRef);
      if (already.exists) return { created: false, reason: 'duplicate', invoiceId: decision.invoiceId };

      // The review task — unless a Collect Deposit task is already on the
      // lead (stage-checklist's Contract Signed action), or ours already is.
      const tasks = leadRef.collection('tasks');
      const collectRef = tasks.doc(D.COLLECT_DEPOSIT_TASK_ID);
      const t = D.reviewTask(decision.invoiceId, decision.invoice.depositAmount, _todayEt(nowMs), decision.plan);
      const reviewRef = tasks.doc(t.id);
      const [cs, rs] = [await tx.get(collectRef), await tx.get(reviewRef)];

      tx.create(invRef, Object.assign({}, decision.invoice, {
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }));
      let taskId = null;
      if (!cs.exists && !rs.exists) {
        tx.set(reviewRef, Object.assign({}, t.doc, { createdAt: FieldValue.serverTimestamp(), createdBy: 'system: deposit draft' }));
        taskId = t.id;
      } else if (cs.exists) {
        taskId = D.COLLECT_DEPOSIT_TASK_ID;
      }
      return { created: true, invoiceId: decision.invoiceId, taskId, depositCents: decision.plan.depositCents, rule: decision.plan.rule };
    });

    if (out.created) {
      logger.info('[depositDraft] draft deposit invoice created (not sent)', { leadId, event, sourceId, invoiceId: out.invoiceId, depositCents: out.depositCents, rule: out.rule, taskId: out.taskId });
    } else {
      // "Create nothing and log the reason" — cash under $2k, KY insurance,
      // no deductible, no estimate, an invoice already made…
      logger.info('[depositDraft] no draft', { leadId, event, sourceId, reason: out.reason, rule: out.rule || null });
    }
    return out;
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) {
      return { created: false, reason: 'duplicate' };
    }
    logger.warn('[depositDraft] failed', { leadId, event, sourceId, err: e && e.message });
    return { created: false, reason: 'error', error: String((e && e.message) || e) };
  }
}


/**
 * The FINAL invoice when the install is complete (2026-10-03) — a DRAFT,
 * never sent, plus the "Send final invoice" task, in ONE transaction:
 *
 *   reads   leads/{leadId}, estimates/{primaryEstimateId},
 *           invoices where leadId == leadId, leads/{leadId}/jobs,
 *           supplements of that estimate (only with a signed change order),
 *           invoices/{finaldraft_…},
 *           leads/{leadId}/tasks/send-final-invoice-…
 *   writes  invoices/{finaldraft_<lead>_<job>}   tx.create (only when needed)
 *           leads/{leadId}/tasks/send-final-invoice-<job>   only if absent
 *
 * Idempotent per job: the invoice id and the task id are deterministic, so
 * a re-entered stage, a retried trigger and the spine's own 'installed' move
 * all land on the same two documents. Never throws.
 * @returns {Promise<{ created: boolean, invoiceId?: string|null, taskId?: string|null, reason?: string, error?: string }>}
 */
async function draftFinalAtInstall(db, args, deps) {
  const { FieldValue, logger, now } = _deps(deps);
  args = args || {};
  const leadId = typeof args.leadId === 'string' ? args.leadId.trim() : '';
  const sourceId = args.sourceId != null ? String(args.sourceId) : '';
  if (!db || !/^[A-Za-z0-9_-]{1,128}$/.test(leadId)) return { created: false, reason: 'bad_lead_id' };
  const nowMs = now();
  try {
    const leadRef = db.collection('leads').doc(leadId);
    const out = await db.runTransaction(async (tx) => {
      const ls = await tx.get(leadRef);
      const lead = ls.exists ? (ls.data() || {}) : null;
      if (!lead) return { created: false, reason: 'no_lead' };
      const estimateId = (typeof lead.primaryEstimateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(lead.primaryEstimateId)) ? lead.primaryEstimateId : null;
      let est = null;
      if (estimateId) {
        const es = await tx.get(db.collection('estimates').doc(estimateId));
        est = es.exists ? (es.data() || {}) : null;
      }
      const invSnap = await tx.get(db.collection('invoices').where('leadId', '==', leadId).limit(50));
      const invoices = (invSnap.docs || []).map((d) => Object.assign({ id: d.id }, d.data() || {}));
      // The customer's jobs: with exactly one, an un-stamped paid deposit
      // (mirrored from the Stripe dashboard) is credited (soleJobOf).
      const jobSnap = await tx.get(leadRef.collection('jobs').limit(5));
      const jobs = (jobSnap.docs || []).map((d) => Object.assign({ id: d.id }, d.data() || {}));
      // A change order may be the same extra an insurance supplement already
      // carries: read those only when one is up for billing (2026-12-28).
      let supplementCents = [];
      if (estimateId && (Array.isArray(lead.changeOrders) ? lead.changeOrders : []).some((c) => c && c.signed === true)) {
        const sq = await tx.get(db.collection('supplements').where('parentEstimateId', '==', estimateId));
        supplementCents = (sq.docs || []).map((d) => d.data() || {}).filter((s) => s.deleted !== true)
          .map((s) => Math.round((Number(s.status === 'partial' ? (s.submission && s.submission.approvedAmount) : s.status === 'approved' ? s.supplementTotal : 0) || 0) * 100)).filter(Boolean);
      }
      const decision = D.decideFinalDraft({ leadId, lead, est, estimateId, invoices, jobs, supplementCents, nowMs, sourceId });
      if (decision.action === 'skip' && decision.reason !== 'no_estimate') {
        return { created: false, reason: decision.reason, invoiceId: null, taskId: null };
      }
      let invRef = null;
      if (decision.action === 'create') {
        invRef = db.collection('invoices').doc(decision.invoiceId);
        const already = await tx.get(invRef);
        if (already.exists) { invRef = null; decision.action = 'use_existing'; decision.reason = 'duplicate'; }
      }
      const t = D.finalTask(decision.jobId, decision, _todayEt(nowMs));
      const taskRef = leadRef.collection('tasks').doc(t.id);
      const ts = await tx.get(taskRef);
      // Another open final-invoice task for this job under the other id
      // (no job stamped then, stamped now)? Don't stack a second (CRM-007).
      const openFinalSnap = ts.exists ? null : await tx.get(leadRef.collection('tasks').where('actionId', '==', 'send_final_invoice').limit(20));
      const openFinal = openFinalSnap
        ? D.openFinalTaskFor((openFinalSnap.docs || []).map((d) => Object.assign({ id: d.id }, d.data() || {})), decision.jobId)
        : null;
      const writeTask = !ts.exists && !openFinal;
      if (invRef) {
        tx.create(invRef, Object.assign({}, decision.invoice, {
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }));
      }
      if (writeTask) {
        tx.set(taskRef, Object.assign({}, t.doc, { createdAt: FieldValue.serverTimestamp(), createdBy: 'system: final invoice' }));
      }
      return {
        created: !!invRef,
        invoiceId: decision.invoiceId || null,
        taskId: openFinal ? openFinal.id : t.id,
        taskCreated: writeTask,
        reason: decision.action === 'create' ? 'drafted' : (decision.reason || decision.action),
      };
    });
    logger.info('[finalDraft] install-complete billing', { leadId, sourceId, created: out.created, invoiceId: out.invoiceId || null, reason: out.reason, taskId: out.taskId || null });
    return out;
  } catch (e) {
    if (e && (e.code === 6 || /already exists/i.test(e.message || ''))) {
      return { created: false, reason: 'duplicate' };
    }
    logger.warn('[finalDraft] failed', { leadId, sourceId, err: e && e.message });
    return { created: false, reason: 'error', error: String((e && e.message) || e) };
  }
}
module.exports = { draftDepositAfterSign, draftFinalAtInstall };
