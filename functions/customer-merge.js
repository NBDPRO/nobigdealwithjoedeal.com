/**
 * functions/customer-merge.js — mergeCustomers, the "Merge" choice in Find
 * duplicates (Jo, 2026-12-15).
 *
 * The owner picks the record to keep. The other one is never deleted: its
 * jobs are copied onto the kept record as jobs of their own (so the board
 * shows one customer with two job cards), its notes, tasks, documents and the
 * rest are copied over, its invoices, estimates, photos and other linked docs
 * are re-pointed to the kept record, blank contact fields are filled in, and
 * the record goes to the trash marked mergedInto. Every merge is written to
 * customer_merges (IDs and counts only) so it can be traced and undone.
 *
 * The files of a copied document, a re-pointed review or signing link and an
 * e-sign envelope stay under the other record's folder. Each such row is
 * stamped pathLeadId (path-owner.js, Joe 2026-12-16) so it keeps working on
 * the kept record.
 *
 * Owner of the company only. dryRun defaults to TRUE: the caller is shown
 * what would move before anything is written.
 */
'use strict';

const { onCall } = require('firebase-functions/v2/https');
const M = require('./customer-merge-logic');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const READ_CAP = 500;          // docs read per collection (a customer never has more)
const BATCH_MAX = 400;         // writes per batch (Firestore's cap is 500)

async function readCompany(db, companyId) {
  const snap = await db.collection('companies').doc(companyId).get();
  return snap.exists ? (snap.data() || {}) : null;
}

/** Everything the merge would touch, read once, no writes. */
async function loadPlan(db, keep, dup, companyId) {
  const jobsSnap = await db.collection('leads').doc(dup.id).collection('jobs').limit(READ_CAP).get();
  const dupJobs = jobsSnap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
  const jobs = M.jobsToCopy(dup, dupJobs);
  const jobMap = {};
  jobs.forEach((j) => { jobMap[j.from] = j.id; });

  const subs = {};
  for (const name of M.SUB_COLLECTIONS) {
    const [fromSnap, keepSnap] = await Promise.all([
      db.collection('leads').doc(dup.id).collection(name).limit(READ_CAP).get(),
      db.collection('leads').doc(keep.id).collection(name).select().limit(READ_CAP).get(),
    ]);
    if (!fromSnap.size) continue;
    const taken = {};
    keepSnap.docs.forEach((d) => { taken[d.id] = true; });
    subs[name] = fromSnap.docs.map((d) => {
      const data = Object.assign({}, d.data(), M.copyPatch(name, d.data(), dup.id));
      if (typeof data.jobId === 'string' && jobMap[data.jobId]) data.jobId = jobMap[data.jobId];
      return { id: M.copiedDocId(dup.id, d.id, taken, name, jobMap), data };
    });
  }

  const repoint = {};
  for (const name of M.REPOINT_COLLECTIONS) {
    const snap = await db.collection(name).where('leadId', '==', dup.id).limit(READ_CAP).get();
    const docs = snap.docs.filter((d) => M.docInTenant(d.data(), companyId));
    if (docs.length) repoint[name] = docs.map((d) => ({ ref: d.ref, patch: M.repointPatch(d.data(), keep.id, dup.id, jobMap, name) }));
  }

  const crew = await db.collection('companies/' + companyId + '/jobCrewPay').where('leadId', '==', dup.id).limit(READ_CAP).get();
  const crewPay = M.crewPayToCopy(crew.docs.map((d) => Object.assign({}, d.data(), { id: d.id })), jobs, keep.id, dup.id);

  return { jobs, subs, repoint, crewPay, fill: M.fillPatch(keep, dup) };
}

function summary(plan) {
  const count = (o) => Object.keys(o).reduce((acc, k) => { acc[k] = o[k].length; return acc; }, {});
  return { jobs: plan.jobs.length, copied: count(plan.subs), repointed: count(plan.repoint), filled: Object.keys(plan.fill).sort() };
}

async function commit(db, writes) {
  for (let i = 0; i < writes.length; i += BATCH_MAX) {
    const batch = db.batch();
    writes.slice(i, i + BATCH_MAX).forEach((w) => {
      if (w.op === 'set') batch.set(w.ref, w.data, { merge: true });
      else batch.update(w.ref, w.data);
    });
    await batch.commit();
  }
}

async function handleMergeCustomers(request, deps) {
  const { HttpsError } = require('firebase-functions/v2/https');
  const { assertNotViewer } = require('./shared');
  const { isCompanyOwner } = require('./payment-reversal');
  const d = deps || {};
  const auth = request && request.auth;
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(auth.token || {});
  const data = (request && request.data) || {};
  const keepId = typeof data.keepId === 'string' ? data.keepId : '';
  const dupId = typeof data.dupId === 'string' ? data.dupId : '';
  const dryRun = data.dryRun !== false;
  if (!ID_RE.test(keepId) || !ID_RE.test(dupId)) throw new HttpsError('invalid-argument', 'keepId and dupId are required');
  const db = d.db || require('firebase-admin/firestore').getFirestore();
  const { FieldValue } = d.FieldValue ? { FieldValue: d.FieldValue } : require('firebase-admin/firestore');
  const companyId = String((auth.token && auth.token.companyId) || auth.uid);
  const denied = () => new HttpsError('permission-denied', 'Only the company owner can merge customers.');

  const company = ID_RE.test(companyId) ? await readCompany(db, companyId) : null;
  if (!isCompanyOwner(auth, { companyId }, company)) throw denied();

  const [ks, ds] = await Promise.all([db.collection('leads').doc(keepId).get(), db.collection('leads').doc(dupId).get()]);
  const keep = ks.exists ? Object.assign({ id: keepId }, ks.data()) : null;
  const dup = ds.exists ? Object.assign({ id: dupId }, ds.data()) : null;
  const blocked = M.mergeBlockedReason(keep, dup, companyId);
  if (blocked) throw new HttpsError('failed-precondition', blocked);

  const plan = await loadPlan(db, keep, dup, companyId);
  const out = summary(plan);
  if (dryRun) return Object.assign({ ok: true, dryRun: true, keepId, dupId }, out);

  const now = FieldValue.serverTimestamp();
  const keepRef = db.collection('leads').doc(keepId);
  const dupRef = db.collection('leads').doc(dupId);
  const writes = [];
  plan.jobs.forEach((j) => writes.push({ op: 'set', ref: keepRef.collection('jobs').doc(j.id), data: Object.assign({}, j.data, { mergedAt: now }) }));
  Object.keys(plan.subs).forEach((name) => plan.subs[name].forEach((s) => writes.push({ op: 'set', ref: keepRef.collection(name).doc(s.id), data: s.data })));
  plan.crewPay.forEach((r) => writes.push({ op: 'set', ref: db.collection('companies/' + companyId + '/jobCrewPay').doc(r.id), data: r.data }));
  Object.keys(plan.repoint).forEach((name) => plan.repoint[name].forEach((r) => writes.push({ op: 'update', ref: r.ref, data: r.patch })));
  await commit(db, writes);

  // Last, so a failure part-way leaves the other record live and the merge can be run again.
  await db.runTransaction(async (tx) => {
    const again = await tx.get(dupRef);
    if (!again.exists || (again.data() || {}).mergedInto) throw new HttpsError('failed-precondition', 'That customer was already merged.');
    tx.update(keepRef, Object.assign({}, plan.fill, {
      mergedLeadIds: FieldValue.arrayUnion(dupId),
      updatedAt: now,
    }));
    tx.update(dupRef, { deleted: true, deletedAt: now, mergedInto: keepId, mergedAt: now, mergedBy: auth.uid, updatedAt: now });
    // dupUserId: whose uid the duplicate's own files sit under (documents/<uid>/<dupId>/ ...). Removing the kept
    // customer from Trash later reaps those folders, and this trail row (server-only) is the one place that names the uid.
    tx.set(db.collection('customer_merges').doc(), Object.assign({ companyId, keepId, dupId, by: auth.uid, at: now },
      typeof dup.userId === 'string' && dup.userId ? { dupUserId: dup.userId } : {}, out));
  });
  return Object.assign({ ok: true, dryRun: false, keepId, dupId }, out);
}

exports.mergeCustomers = onCall(
  {
    region: 'us-central1',
    cors: ['https://nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'],
    enforceAppCheck: true,
    timeoutSeconds: 120,
    memory: '512MiB',
  },
  require('./tenant-guard').wrapCallable(async (request) => {
    await require('./shared').callableRateLimit(request, 'mergeCustomers', 10, 60_000);
    return handleMergeCustomers(request);
  })
);

exports.handleMergeCustomers = handleMergeCustomers;
exports.loadPlan = loadPlan;
exports.summary = summary;
