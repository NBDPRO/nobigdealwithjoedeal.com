/**
 * functions/change-order-signed.js: a change order signed by link is approved on the job by itself
 * (flag estimateRecord, ADD-01, 2026-12-29). Before, someone had to mark it on the Catch up screen, so one could go
 * unbilled.
 *
 * Called once the paper is in effect. The paper says it takes effect "only when you and {company} have both signed", so
 * remote-signing.js calls this from submitSignature when no company box is left open, else from countersignDocument.
 * The amount is read from the stored page itself, never from the call or a client's row. Anything unclear is left for a
 * person: the Catch up screen and the job's approved list show every signed paper that is not on the job.
 *
 * Also here: the "signed" line of an estimate's change log (signed-price.js calls it when a signature locks a price).
 *
 * Never throws: the signature is already recorded. Database and logger are injected; no npm package at load.
 */
'use strict';
const P = require('./change-order-paper');
const FLAG_NAME = 'estimateRecord';
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const flagOn = (db, uid, deps) => ((deps && deps.flagForUid) || require('./doc-evidence').flagForUid)(db, uid, { flag: FLAG_NAME });

/** a = { leadId, docId, html, atMs }. Resolves { action, reason?, cents? }. */
async function fileSignedChangeOrder(db, a, deps) {
  const logger = (deps && deps.logger) || console;
  try {
    if (!a || !ID_RE.test(String(a.leadId || '')) || !ID_RE.test(String(a.docId || ''))) return { action: 'none', reason: 'bad_id' };
    const ref = db.doc('leads/' + a.leadId);
    const first = await ref.get();
    const owner = first.exists ? (first.data() || {}).userId : null;
    if (!owner || !(await flagOn(db, owner, deps))) return { action: 'none', reason: 'off' };
    const f = P.figuresOf(a.html);
    if (!f) return { action: 'none', reason: 'figures' };
    const out = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const lead = s.exists ? (s.data() || {}) : null;
      if (!lead || lead.deleted === true) return { action: 'none', reason: 'no_lead' };
      const r = P.fileSigned(lead, Object.assign({ docId: a.docId, atMs: Number(a.atMs) || Date.now() }, f));
      if (r.patch) tx.update(ref, r.patch);
      return { action: r.action, reason: r.reason || null, cents: f.cents };
    });
    logger.info('[changeOrderSigned]', { leadId: a.leadId, docId: a.docId, action: out.action, reason: out.reason || null });
    return out;
  } catch (e) {
    logger.warn('[changeOrderSigned] not filed; the Catch up screen lists it', { leadId: a && a.leadId, docId: a && a.docId, err: e && e.message });
    return { action: 'none', reason: 'error' };
  }
}

/** What the rep's bell adds. '' when there is nothing to say. */
function bellText(out) {
  if (!out || out.action === 'none') return out && ['off', 'already', 'bad_id'].indexOf(out.reason) === -1 ? ' It is not on the job yet: check it on Catch up my numbers.' : '';
  return ' It is on the job as an approved change order.';
}

/** The change log's "signed" line: one per lock, at a fixed id, so a replay writes nothing new. */
async function logEstimateSigned(db, a, deps) {
  try {
    const sp = a && a.signedPrice, leadId = a && a.leadId, lead = (a && a.lead) || {};
    if (!sp || !ID_RE.test(String(leadId || '')) || !lead.userId || !(await flagOn(db, lead.userId, deps))) return false;
    await db.doc('leads/' + leadId + '/activity/est-signed-' + a.estimateId + '-' + sp.at).set({
      userId: lead.userId, companyId: lead.companyId || null, source: 'server', type: 'estimate_change', event: 'signed', label: 'Estimate signed',
      estimateId: a.estimateId, newCents: sp.totalCents, createdAt: new Date(sp.at),
    });
    return true;
  } catch (e) {
    ((deps && deps.logger) || console).warn('[estimateRecord] signed line not written', { err: e && e.message });
    return false;
  }
}

module.exports = { FLAG_NAME, fileSignedChangeOrder, bellText, logEstimateSigned };
