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
 * The rows a teammate made under his own uid with no company stamp (older photos,
 * call and text taps, notes, estimates, texts and emails) move last, after the merge is
 * written, by customer-merge-leftovers.js (Joe 2026-12-20): they are read and judged
 * BEFORE any write (an unreadable users record stops the merge), a write that fails
 * after it never fails the merge, and scripts/repair-merge-leftovers.js finishes it.
 *
 * The Roof Care Plan follows the customer (Joe, 2026-12-25): the duplicate's careplans rows are re-pointed like the other linked
 * rows (customer-merge-logic.js carePlanMoves says which: the platform company's own, onto a kept card that names it), but INSIDE the
 * closing transaction, with the kept customer's leads/{id}.carePlan mirror and the trash mark (carePlanAtCommit: a live plan gives the
 * badge, the kept customer's own live plan wins, two live plans are both kept and reported). One transaction, so a merge that fails
 * part-way leaves the plan where it was and can be run again. The Stripe webhook finds the plan on the kept customer through the
 * plan row (care-plan.js handleEvent), and the yearly reminders ride the 'tasks' copy.
 *
 * Owner of the company only. dryRun defaults to TRUE: the caller is shown
 * what would move before anything is written.
 */
'use strict';

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const M = require('./customer-merge-logic');
const PO = require('./path-owner');
const LEFT = require('./customer-merge-leftovers');

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const READ_CAP = 500;          // docs read per collection (a customer never has more)
const BATCH_MAX = 400;         // writes per batch (Firestore's cap is 500)

async function readCompany(db, companyId) {
  const snap = await db.collection('companies').doc(companyId).get();
  return snap.exists ? (snap.data() || {}) : null;
}

/**
 * A row that names neither a company nor a user (a signing link, a portal link or e-sign envelope of a customer with no
 * companyId) is the duplicate's own when its leadId is the duplicate (the query) AND its ownerUid is somebody in the
 * duplicate's company, by the proof the file-path readers use for the uid in a stored path (path-owner.js
 * uidProvenInTenant: the lead's owner, the company id, or a users record whose companyId is the lead's). Never a bare
 * leadId match: a lead id freed and created again by another company still has the old company's rows naming it.
 * No owner, or one the proof does not name: the row stays where it is. A users record that cannot be read stops the
 * merge (nothing is written yet): skipping the row would let the merge report success and leave a link to die.
 */
async function ownerInDupCompany(db, uid, dup, cache) {
  if (!uid) return false;
  if (!cache.has(uid)) {
    try { cache.set(uid, await PO.uidProvenInTenant(db, uid, dup)); }
    catch (e) { throw new HttpsError('unavailable', 'Could not check who made one of this customer\'s links just now. Nothing was merged. Try again in a moment.'); }
  }
  return cache.get(uid);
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
    // A merge run again after a failure finds the reminders its first run copied: the same id is the same reminder (a Care Plan's, named by plan and year), not a new one.
    const rows = fromSnap.docs.filter((d) => !(name === 'tasks' && taken[d.id] && M.isCarePlanReminderId(d.id)));
    if (!rows.length) continue;
    subs[name] = rows.map((d) => {
      const data = Object.assign({}, d.data(), M.copyPatch(name, d.data(), dup.id));
      if (typeof data.jobId === 'string' && jobMap[data.jobId]) data.jobId = jobMap[data.jobId];
      return { id: M.copiedDocId(dup.id, d.id, taken, name, jobMap), data };
    });
  }

  const repoint = {};
  const ownerProofs = new Map();   // uid -> is it somebody in the duplicate's company (one users read per uid)
  const carePlans = { moved: [], left: 0 };   // the Roof Care Plan rows that move ({ id, data }), and this company's rows that stay
  for (const name of M.REPOINT_COLLECTIONS) {
    const snap = await db.collection(name).where('leadId', '==', dup.id).limit(READ_CAP).get();
    const docs = [];
    for (const d of snap.docs) {
      const row = d.data();
      if (name === 'careplans') {
        // A membership is the platform company's own: it moves by its own company stamp onto a kept card that names that company (carePlanMoves),
        // never by the owner-only proof the links use. This company's row that cannot move is counted, so a person can see it stayed.
        if (M.carePlanMoves(row, keep, companyId)) { docs.push(d); carePlans.moved.push({ id: d.id, data: row }); }
        else if (row.companyId === companyId) carePlans.left++;
        continue;
      }
      if (M.docInTenant(row, companyId) || await ownerInDupCompany(db, M.ownerOnlyUid(row), dup, ownerProofs)) docs.push(d);
    }
    if (docs.length) repoint[name] = docs.map((d) => ({ ref: d.ref, patch: M.repointPatch(d.data(), keep.id, dup.id, jobMap, name) }));
  }
  // The plans the kept customer already holds decide whether it has a live plan of its own (carePlanFill), as they do at commit.
  if (carePlans.moved.length) carePlans.own = await keptPlanRows(db, keep.id, companyId);

  return { jobs, subs, repoint, fill: M.fillPatch(keep, dup), jobMap, carePlans, carePlanFill: M.carePlanFill(keep, carePlans.moved, carePlans.own) };
}

/** The Care Plan rows that name this customer and this company: [{ id, data }]. Read inside a transaction when `tx` is given. */
async function keptPlanRows(db, leadId, companyId, tx) {
  const q = db.collection('careplans').where('leadId', '==', leadId).limit(READ_CAP);
  const snap = tx ? await tx.get(q) : await q.get();
  return snap.docs.map((d) => ({ id: d.id, data: d.data() || {} })).filter((p) => p.data.companyId === companyId);
}

function summary(plan) {
  const count = (o) => Object.keys(o).reduce((acc, k) => { acc[k] = o[k].length; return acc; }, {});
  const out = { jobs: plan.jobs.length, copied: count(plan.subs), repointed: count(plan.repoint), filled: Object.keys(plan.fill).sort() };
  // Only a merge that has a Care Plan to settle says anything about it: every other merge answers exactly as it did.
  if (plan.carePlans && (plan.carePlans.moved.length || plan.carePlans.left)) out.carePlan = M.carePlanSummary(plan.carePlans.moved.length, plan.carePlans.left, plan.carePlanFill);
  return out;
}

/**
 * The Care Plan side of the commit, read INSIDE the merge transaction so it is settled on what is stored now: a webhook that landed
 * after the plans were read (a cancellation) is seen, and so is a plan another merge moved or a row that is gone (it is skipped).
 * Reads only, and the writes it asks for are returned for the caller to make after ITS reads:
 *   moves   the plan rows that go onto the kept customer, with the patch each gets (the same patch as every re-pointed row)
 *   patch   what the kept customer's document gains (the mirror, carePlanFill)
 *   summary the plan counts for the answer and the trail row, or null when no plan was involved
 */
async function carePlanAtCommit(tx, db, keepRef, keep, dup, plan, companyId) {
  const cp = plan.carePlans;
  if (!cp || (!cp.moved.length && !cp.left)) return { patch: {}, summary: null, moves: [] };
  const ks = await tx.get(keepRef);
  const keepNow = ks.exists ? Object.assign({ id: keep.id }, ks.data() || {}) : keep;
  const rows = [], moves = [];
  for (const p of cp.moved) {
    const ref = db.collection('careplans').doc(p.id);
    const s = await tx.get(ref);
    const row = s.exists ? (s.data() || {}) : null;
    if (!row || row.leadId !== dup.id || !M.carePlanMoves(row, keepNow, companyId)) continue;
    rows.push({ id: p.id, data: row });
    moves.push({ ref, patch: M.repointPatch(row, keep.id, dup.id, plan.jobMap, 'careplans') });
  }
  const own = rows.length ? await keptPlanRows(db, keep.id, companyId, tx) : [];
  const fill = M.carePlanFill(keepNow, rows, own);
  const summary = rows.length || cp.left ? M.carePlanSummary(rows.length, cp.left, fill) : null;
  return { patch: fill.patch, summary, moves };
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
  // Read-only, never throws: the rows a teammate made under his own uid, judged now so the preview can say what would move.
  const left = await LEFT.scan(db, { keep, dup, dupId, companyId, jobMap: plan.jobMap });
  // A users record or a collection that could not be read stops the merge here, before any write (as ownerInDupCompany does for a link's
  // owner): going on would report success and leave those rows on the duplicate, and removing the duplicate from Trash deletes them.
  if (Object.keys(left.unreadable).length || left.unscanned.length) {
    throw new HttpsError('unavailable', 'Could not check who made some of this customer\'s rows just now. Nothing was merged. Try again in a moment.');
  }
  if (dryRun) return Object.assign({ ok: true, dryRun: true, keepId, dupId }, out, { leftovers: LEFT.summarize(left) });

  const now = FieldValue.serverTimestamp();
  const keepRef = db.collection('leads').doc(keepId);
  const dupRef = db.collection('leads').doc(dupId);
  const trailRef = db.collection('customer_merges').doc();
  const writes = [];
  plan.jobs.forEach((j) => writes.push({ op: 'set', ref: keepRef.collection('jobs').doc(j.id), data: Object.assign({}, j.data, { mergedAt: now }) }));
  Object.keys(plan.subs).forEach((name) => plan.subs[name].forEach((s) => writes.push({ op: 'set', ref: keepRef.collection(name).doc(s.id), data: s.data })));
  // The Care Plan rows move in the closing transaction below, not here (carePlanAtCommit).
  Object.keys(plan.repoint).filter((name) => name !== 'careplans').forEach((name) => plan.repoint[name].forEach((r) => writes.push({ op: 'update', ref: r.ref, data: r.patch })));
  await commit(db, writes);

  // Last, so a failure part-way leaves the other record live and the merge can be run again.
  let final = out;   // what the trail row and the answer say: the preview, with the Care Plan settled on what is stored at commit
  await db.runTransaction(async (tx) => {
    const again = await tx.get(dupRef);
    if (!again.exists || (again.data() || {}).mergedInto) throw new HttpsError('failed-precondition', 'That customer was already merged.');
    const care = await carePlanAtCommit(tx, db, keepRef, keep, dup, plan, companyId);
    final = out;
    if (plan.carePlans.moved.length || plan.carePlans.left) {
      // What the transaction really moved, which can differ from the preview only if a plan changed hands in between.
      const repointed = Object.assign({}, out.repointed);
      if (care.moves.length) repointed.careplans = care.moves.length; else delete repointed.careplans;
      final = Object.assign({}, out, { repointed });
      if (care.summary) final.carePlan = care.summary; else delete final.carePlan;
    }
    tx.update(keepRef, Object.assign({}, plan.fill, care.patch, {
      mergedLeadIds: FieldValue.arrayUnion(dupId),
      updatedAt: now,
    }));
    care.moves.forEach((m) => tx.update(m.ref, m.patch));
    tx.update(dupRef, { deleted: true, deletedAt: now, mergedInto: keepId, mergedAt: now, mergedBy: auth.uid, updatedAt: now });
    // dupUserId: whose uid the duplicate's own files sit under (documents/<uid>/<dupId>/ ...). Removing the kept
    // customer from Trash later reaps those folders, and this trail row (server-only) is the one place that names the uid.
    // dupPrimaryEstimateId: the estimate a deal of his that names none is about, for after his own card is gone (path-owner.js mergedPrimaryEstimate).
    tx.set(trailRef, Object.assign({ companyId, keepId, dupId, by: auth.uid, at: now },
      typeof dup.userId === 'string' && dup.userId ? { dupUserId: dup.userId } : {},
      ID_RE.test(String(dup.primaryEstimateId || '')) ? { dupPrimaryEstimateId: String(dup.primaryEstimateId) } : {}, final));
  });

  // The merge is done and on the trail. Now the teammate's rows, which must never undo it: a failure is logged and counted, the rows
  // stay on the duplicate, and scripts/repair-merge-leftovers.js moves them later (it finds the merge through the trail row above).
  let leftovers;
  try {
    leftovers = LEFT.summarize(left, await LEFT.apply(db, left));
    await trailRef.set({ leftovers }, { merge: true }).catch(() => {});
    if (LEFT.needsRepair(leftovers)) logger.warn('[customerMerge] some teammate rows were not moved; the repair script will', { keepId, dupId, leftovers });
  } catch (e) {
    leftovers = { repointed: {}, left: {}, failed: { all: 1 } };
    logger.warn('[customerMerge] teammate rows were not moved; the repair script will', { keepId, dupId, err: String((e && e.message) || e).slice(0, 200) });
  }
  return Object.assign({ ok: true, dryRun: false, keepId, dupId }, final, { leftovers });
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
