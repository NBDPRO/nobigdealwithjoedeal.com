/**
 * functions/customer-match-fns.js — checkCustomerMatch, the callable the
 * browser paths that add a customer ask before they save (Add Lead, CSV
 * import, payment backfill). Same rule as the server paths
 * (customer-match-logic.js decide), so no browser path decides on its own.
 *
 * Returns IDs and reason codes only: the browser already holds the tenant's
 * customers and shows them by id. A viewer cannot call it (viewers cannot add
 * customers). Decisions that found a match are logged to dedup_decisions.
 */
'use strict';

const { onCall } = require('firebase-functions/v2/https');
const { getFirestore } = require('firebase-admin/firestore');
const M = require('./customer-match-logic');
const { loadTenantLeads, recordDecision } = require('./customer-match');

const PROBE_KEYS = ['firstName', 'lastName', 'name', 'address', 'street', 'city', 'state', 'zip', 'phone', 'altPhone', 'email', 'source'];
const MAX_BATCH = 300;

function cleanProbe(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const k of PROBE_KEYS) {
    if (typeof p[k] === 'string' || typeof p[k] === 'number') out[k] = String(p[k]).slice(0, 200);
  }
  return out;
}

/** What the browser gets back: IDs and reason codes, no other customer's data. */
function publicResult(r) {
  return { decision: r.decision, leadId: r.leadId || null, candidateIds: r.candidateIds || [], reasons: r.reasons || [] };
}

async function handleCheckCustomerMatch(request, deps) {
  const { HttpsError } = require('firebase-functions/v2/https');
  const d = deps || {};
  const auth = request && request.auth;
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const claims = auth.token || {};
  if (claims.role === 'viewer') throw new HttpsError('permission-denied', 'View-only accounts cannot add customers.');
  const companyId = String(claims.companyId || auth.uid);
  const data = (request && request.data) || {};
  const source = typeof data.source === 'string' ? data.source.slice(0, 40) : 'browser';
  const excludeId = typeof data.excludeId === 'string' ? data.excludeId.slice(0, 128) : '';
  const list = Array.isArray(data.probes) ? data.probes : (data.probe ? [data.probe] : []);
  if (!list.length) throw new HttpsError('invalid-argument', 'Nothing to check.');
  if (list.length > MAX_BATCH) throw new HttpsError('invalid-argument', 'At most ' + MAX_BATCH + ' records per check.');
  const db = d.db || getFirestore();
  const leads = await (d.loadTenantLeads || loadTenantLeads)(db, companyId);
  // A batch (CSV import) also checks each row against the rows before it, so
  // a file that lists one customer twice is caught too. A row answered
  // 'attach' is not saved (the caller skips it) but it stays a candidate for
  // the rows below: it may carry a phone or email its target lacks, and a
  // later row can match only that. It is an alias of the customer it repeats
  // ('__rowN' -> that customer), so a third listing that matches the first
  // row and its repeat (two strong rows, one customer) is 'attach', not
  // 'review' (which the caller imports).
  const pending = [];
  const alias = Object.create(null);
  const root = (id) => { while (alias[id]) id = alias[id]; return id; };
  const results = list.map((raw, i) => {
    const probe = cleanProbe(raw);
    let r = M.decide(probe, leads.concat(pending), { excludeIds: excludeId ? [excludeId] : [] });
    const ids = r.strong.map((s) => root(s.id)).filter((id, k, a) => a.indexOf(id) === k);
    if (ids.length === 1) r = Object.assign({}, r, { decision: 'attach', leadId: ids[0], candidateIds: ids, reasons: r.strong[0].reasons });
    pending.push(Object.assign({ id: '__row' + i }, probe));
    if (r.decision === 'attach') alias['__row' + i] = r.leadId;
    return publicResult(r);
  });
  if (!data.dryRun) {
    const log = d.recordDecision || recordDecision;
    // One row per decision that found something, so Jo can audit what the
    // browser was told; 'create' rows from a big import are summarised.
    const found = results.filter((r) => r.decision !== 'create');
    await Promise.all(found.slice(0, 50).map((r) => log(db, r, { companyId, source, sourceRef: 'callable:' + auth.uid })));
    if (results.length > found.length) {
      await log(db, { decision: 'create', candidateIds: [], reasons: ['count:' + (results.length - found.length)] }, { companyId, source, sourceRef: 'callable:' + auth.uid });
    }
  }
  return { ok: true, results };
}

exports.checkCustomerMatch = onCall(
  {
    region: 'us-central1',
    cors: ['https://nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'],
    enforceAppCheck: true,
    timeoutSeconds: 60,
    memory: '512MiB',
  },
  require('./tenant-guard').wrapCallable(async (request) => {
    await require('./shared').callableRateLimit(request, 'checkCustomerMatch', 60, 60_000);
    return handleCheckCustomerMatch(request);
  })
);

exports.handleCheckCustomerMatch = handleCheckCustomerMatch;
exports.cleanProbe = cleanProbe;
