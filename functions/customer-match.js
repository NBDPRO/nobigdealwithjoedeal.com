/**
 * functions/customer-match.js — the one server-side duplicate check every
 * customer-creating path calls (Jo, 2026-12-15). The rule itself is pure, in
 * customer-match-logic.js; this file loads the tenant's customers, logs each
 * decision, and writes an attach.
 *
 *   findCustomerMatch(db, { companyId, probe, ... }) → decide() result
 *   recordDecision(db, result, meta)                  → one dedup_decisions row
 *   attachToExisting(db, leadId, incoming, meta)      → fills blanks, adds the request
 * The callable the browser paths use (Add Lead, CSV import, payment
 * backfill) is checkCustomerMatch in customer-match-fns.js, so no browser path
 * decides on its own.
 *
 * dedup_decisions rows hold IDs and reason codes only, never a name, phone,
 * email or address. They are admin-only (firestore.rules has no client rule
 * for the collection, so the default deny applies).
 *
 * Fail open: a failed lookup returns decision 'create' with error set, so a
 * lead is never lost because the check broke (a duplicate beats a lost lead),
 * and the error is logged with the decision.
 */
'use strict';

const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const M = require('./customer-match-logic');

// Only the fields the rule reads. Keeps a tenant scan small.
const MATCH_FIELDS = [
  'firstName', 'lastName', 'name', 'customerName', 'address', 'street', 'city', 'state', 'zip',
  'phone', 'phoneDigits', 'altPhone', 'altPhoneDigits', 'phone2', 'secondaryPhone', 'mobilePhone',
  'cellPhone', 'homePhone', 'workPhone', 'alternatePhones', 'email', 'altEmail', 'email2',
  'source', 'publicLeadCollection', 'deleted', 'mergedInto', 'archived', 'createdAt', 'customerId', 'companyId', 'userId',
];

/**
 * Every customer of one tenant, as [{ id, ...fields }]. companyId is the
 * tenant key; leads saved before companyId was stamped carry only the solo
 * owner's userId (companyId == owner uid for a solo account), so both are read.
 */
async function loadTenantLeads(db, companyId, opts) {
  const o = opts || {};
  const cid = String(companyId || '');
  if (!cid) return [];
  const col = db.collection('leads');
  const q = (field, value) => {
    let query = col.where(field, '==', value);
    if (typeof query.select === 'function') query = query.select.apply(query, MATCH_FIELDS);
    return query.get();
  };
  const owners = [cid].concat(o.ownerUid && o.ownerUid !== cid ? [String(o.ownerUid)] : []);
  const snaps = await Promise.all([q('companyId', cid)].concat(owners.map((u) => q('userId', u))));
  const byId = new Map();
  for (const s of snaps) {
    for (const d of s.docs || []) {
      const data = d.data() || {};
      // A userId-only row from another tenant (a member's own sandbox) is not
      // this tenant's customer.
      if (data.companyId && String(data.companyId) !== cid) continue;
      if (!byId.has(d.id)) byId.set(d.id, Object.assign({ id: d.id }, data));
    }
  }
  return [...byId.values()];
}

/**
 * The check. args: { companyId, ownerUid?, probe, excludeIds?, leads? }.
 * `leads` lets a caller that already loaded the tenant (Thursday, a batch)
 * skip the read. Never throws.
 */
async function findCustomerMatch(db, args) {
  const a = args || {};
  try {
    const leads = Array.isArray(a.leads) ? a.leads : await loadTenantLeads(db, a.companyId, { ownerUid: a.ownerUid });
    return M.decide(a.probe || {}, leads, { excludeIds: a.excludeIds });
  } catch (e) {
    logger.warn('customerMatch: lookup failed, treating as new', { companyId: a.companyId || null, err: e && e.message });
    return { decision: 'create', leadId: null, candidateIds: [], reasons: [], strong: [], possible: [], error: String((e && e.message) || e) };
  }
}

/** One log row per decision. Never throws. */
async function recordDecision(db, result, meta) {
  try {
    const row = M.decisionLog(result, Object.assign({ error: result && result.error }, meta || {}));
    row.at = FieldValue.serverTimestamp();
    await db.collection('dedup_decisions').add(row);
    logger.info('customerMatch: decision', { source: row.source, decision: row.decision, leadId: row.leadId, newLeadId: row.newLeadId, candidates: row.candidateIds.length, reasons: row.reasons });
  } catch (e) {
    logger.warn('customerMatch: could not log the decision', { err: e && e.message });
  }
}

/** Adds the new request to the matched customer. → { attached:boolean } */
async function attachToExisting(db, leadId, incoming, meta) {
  const ref = db.collection('leads').doc(String(leadId));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error('matched lead is gone');
    const patch = M.attachPatch(snap.data() || {}, incoming, Object.assign({ nowIso: new Date().toISOString() }, meta || {}));
    if (!patch) return { attached: false };
    patch.updatedAt = FieldValue.serverTimestamp();
    tx.update(ref, patch);
    return { attached: true };
  });
}

exports.loadTenantLeads = loadTenantLeads;
exports.findCustomerMatch = findCustomerMatch;
exports.recordDecision = recordDecision;
exports.attachToExisting = attachToExisting;
exports.MATCH_FIELDS = MATCH_FIELDS;
