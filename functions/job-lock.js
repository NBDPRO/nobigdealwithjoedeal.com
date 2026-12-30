/**
 * job-lock.js — lock a finished job's record (2026-12-29, owner's decision;
 * rules of thumb in job-lock-logic.js, enforcement in firestore.rules and
 * storage.rules).
 *
 *   jobLockOnJobWrite   leads/{leadId}/jobs/{jobId} written. The moment a job
 *                       becomes closed AND paid (stage Closed, and every bill
 *                       and approved supplement collected) its photos, reports,
 *                       checklists, estimate, invoices and papers lock.
 *   setJobLock (onCall) { leadId, jobId, locked } — an owner or a manager
 *                       unlocks in one tap, or locks again. Asks for no reason;
 *                       who and when go on the customer's timeline and in
 *                       audit_log.
 *
 * SWITCH: Firestore flag `jobLock` (feature_flags/_default or the company
 * owner's own doc), OFF. Off = no job is ever locked, so no record carries the
 * stamp and the rules read exactly as before. Unlocking works with the switch
 * off too, so nothing can be stuck.
 *
 * Marks, all server-written:
 *   leads/{id}/jobs/{jobId}.recordLock   { at, by, byName }   (by 'auto' = the trigger)
 *   leads/{id}/jobs/{jobId}.recordUnlock { at, by, byName }   the last unlock
 *   leads/{id}/jobs/{jobId}.recordLockWaiting                 closed and paid, but a supplement or change order is not
 *   leads/{id}.lockedJobs [jobId]                             read by the lead rules (checklists, delete)
 *   <record>.jobLock = jobId                                  read by each record's rules
 *   Storage object customMetadata jobLocked 'true'            read by storage.rules
 *
 * Server code writes with the Admin SDK, which skips the rules, so payments,
 * refunds, reminders, review asks and the rest are untouched by a lock.
 */
'use strict';

const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const L = require('./job-lock-logic');
const { flagForUid } = require('./doc-evidence');

const FLAG = 'jobLock';
const TOP = ['photos', 'reports', 'estimates', 'invoices'];
const BATCH = 400;
const FILES_AT_ONCE = 15;
const LEAD_ID_RE = /^[^/]{1,300}$/;

const rows = (snap) => snap.docs.map((d) => Object.assign({}, d.data(), { id: d.id, _ref: d.ref }));

/** Everything filed under the customer that a lock could cover. */
async function readRecord(db, leadId) {
  const leadRef = db.collection('leads').doc(leadId);
  const [docs, ...top] = await Promise.all([
    leadRef.collection('documents').get(),
    ...TOP.map((c) => db.collection(c).where('leadId', '==', leadId).get()),
  ]);
  const out = { documents: rows(docs) };
  TOP.forEach((c, i) => { out[c] = rows(top[i]); });
  return out;
}

async function readJobs(db, leadId) {
  return rows(await db.collection('leads').doc(leadId).collection('jobs').get());
}

async function writeAll(db, refs, patch) {
  for (let i = 0; i < refs.length; i += BATCH) {
    const batch = db.batch();
    refs.slice(i, i + BATCH).forEach((r) => batch.update(r, patch));
    await batch.commit();
  }
}

/** Mark (or clear) the Storage objects. A file that is gone is skipped; any other failure throws, so the caller retries. */
async function markFiles(bucket, paths, locked) {
  const list = [...new Set(paths)];
  let failed = 0;
  for (let i = 0; i < list.length; i += FILES_AT_ONCE) {
    await Promise.all(list.slice(i, i + FILES_AT_ONCE).map(async (p) => {
      try { await bucket.file(p).setMetadata({ metadata: { jobLocked: locked ? 'true' : null } }); }
      catch (e) {
        if (e && (e.code === 404 || e.code === '404')) return;
        failed++;
        logger.warn('[jobLock] file mark failed', { path: p, locked, err: e && e.message });
      }
    }));
  }
  if (failed) throw new Error('job lock: ' + failed + ' of ' + list.length + ' files could not be marked');
  return list.length;
}

function filesIn(kindRows, leadId) {
  const out = [];
  Object.keys(kindRows).forEach((k) => kindRows[k].forEach((r) => out.push(...L.filesOf(k, r, leadId))));
  return out;
}

async function note(db, leadId, lead, jobId, who, text) {
  await Promise.all([
    db.collection('leads').doc(leadId).collection('activity').add({
      userId: lead.userId || null, type: 'job_lock', source: 'job-lock', label: text, message: text,
      jobId, byUid: who.uid, createdAt: FieldValue.serverTimestamp(),
    }),
    db.collection('audit_log').add({
      kind: who.locked ? 'job.locked' : 'job.unlocked', path: 'leads/' + leadId + '/jobs/' + jobId, docId: jobId,
      companyId: lead.companyId || null, byUid: who.uid, ts: FieldValue.serverTimestamp(), createdAt: FieldValue.serverTimestamp(),
    }),
  ]);
}

/** Lock: the records and files first, the job's own mark last (it is what the screen shows). Safe to run twice. */
async function lockJob(deps, leadId, lead, job, jobs, record, who) {
  const { db, bucket } = deps;
  const picked = L.recordRows(record, lead, job, jobs);
  const refs = Object.keys(picked).reduce((a, k) => a.concat(picked[k].map((r) => r._ref)), []);
  await writeAll(db, refs, { jobLock: job.id });
  const files = await markFiles(bucket(), filesIn(picked, leadId), true);
  const leadRef = db.collection('leads').doc(leadId);
  const batch = db.batch();
  batch.update(leadRef, { lockedJobs: FieldValue.arrayUnion(job.id) });
  batch.update(leadRef.collection('jobs').doc(job.id), {
    recordLock: { at: FieldValue.serverTimestamp(), by: who.uid, byName: who.name || null },
    recordLockWaiting: FieldValue.delete(),
  });
  await batch.commit();
  await note(db, leadId, lead, job.id, { uid: who.uid, locked: true }, who.uid === 'auto'
    ? 'Job locked: it is closed and paid. New photos can still be added.'
    : 'Job locked again by ' + (who.name || 'a manager') + '.');
  logger.info('[jobLock] locked', { leadId, jobId: job.id, by: who.uid, records: refs.length, files });
  return { locked: true, records: refs.length };
}

async function unlockJob(deps, leadId, lead, job, jobs, record, who) {
  const { db, bucket } = deps;
  const others = jobs.filter((j) => j.id !== job.id && j.recordLock).map((j) => j.id);
  const picked = {};
  Object.keys(record).forEach((k) => { picked[k] = L.rowsToRelease(record[k], job.id, others); });
  const refs = Object.keys(picked).reduce((a, k) => a.concat(picked[k].map((r) => r._ref)), []);
  await markFiles(bucket(), filesIn(picked, leadId), false);
  await writeAll(db, refs, { jobLock: FieldValue.delete() });
  const leadRef = db.collection('leads').doc(leadId);
  const batch = db.batch();
  batch.update(leadRef, { lockedJobs: FieldValue.arrayRemove(job.id) });
  batch.update(leadRef.collection('jobs').doc(job.id), {
    recordLock: FieldValue.delete(),
    recordUnlock: { at: FieldValue.serverTimestamp(), by: who.uid, byName: who.name || null },
  });
  await batch.commit();
  await note(db, leadId, lead, job.id, { uid: who.uid, locked: false }, 'Job unlocked by ' + (who.name || 'a manager') + '.');
  logger.info('[jobLock] unlocked', { leadId, jobId: job.id, by: who.uid, records: refs.length });
  return { locked: false, records: refs.length };
}

async function companyOf(db, lead) {
  const cid = String(lead.companyId || lead.userId || '');
  if (!cid || cid.includes('/')) return null;
  const s = await db.collection('companies').doc(cid).get();
  return s.exists ? (s.data() || {}) : null;
}

/** The switch, as set for everyone or for the owner of this customer's company. */
async function switchOn(deps, lead, company, strict) {
  const owner = (company && company.ownerId) || lead.companyId || lead.userId || '';
  return (deps.flag || flagForUid)(deps.db, owner, { flag: FLAG, strict: strict === true });
}

async function supplementsOf(db, leadId) {
  return rows(await db.collection('supplements').where('leadId', '==', leadId).get());
}

/** One job write → locked, waiting, or nothing. eventMs: when the write happened. */
async function onJobWritten(deps, leadId, jobId, before, after, eventMs) {
  if (!L.wantsLock(before, after)) return { skipped: 'not_now' };
  const { db } = deps;
  const ls = await db.collection('leads').doc(leadId).get();
  if (!ls.exists || (ls.data() || {}).deleted === true) return { skipped: 'no_lead' };
  const lead = ls.data();
  // strict: a switch that could not be read throws, and the write is tried again (never read as off).
  if (!(await switchOn(deps, lead, await companyOf(db, lead), true))) return { skipped: 'off' };
  const [jobs, record, supplements] = await Promise.all([readJobs(db, leadId), readRecord(db, leadId), supplementsOf(db, leadId)]);
  const job = jobs.find((j) => j.id === jobId);           // read again: the write may be old news by now
  if (!job || job.recordLock) return { skipped: 'already' };
  if (job.recordUnlock && L.msOf(job.recordUnlock.at) >= eventMs) return { skipped: 'unlocked_since' };
  const why = L.notSettledReason(lead, job, jobs, record.invoices, supplements, record.estimates);
  if (why === 'supplement_pending' || why === 'change_order_pending' || why === 'balance_owed') {
    if (job.recordLockWaiting !== true) await job._ref.update({ recordLockWaiting: true });
    return { waiting: why };
  }
  if (why) return { skipped: why };
  return lockJob(deps, leadId, lead, job, jobs, record, { uid: 'auto' });
}

async function handleSetJobLock(request, deps) {
  const auth = request && request.auth;
  if (!auth || !auth.uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const data = (request && request.data) || {};
  const leadId = typeof data.leadId === 'string' ? data.leadId : '';
  const jobId = typeof data.jobId === 'string' ? data.jobId : '';
  if (!LEAD_ID_RE.test(leadId) || !L.JOB_ID_RE.test(jobId) || typeof data.locked !== 'boolean') {
    throw new HttpsError('invalid-argument', 'leadId, jobId and locked are required');
  }
  const { db } = deps;
  const REFUSED = 'Only the owner or a manager can lock or unlock a job.';
  const ls = await db.collection('leads').doc(leadId).get();
  const lead = ls.exists ? (ls.data() || {}) : null;
  const company = lead ? await companyOf(db, lead) : null;
  // The same answer for "no such customer" and "not yours": nothing leaks across companies.
  if (!lead || !L.mayChangeLock(auth, lead, company)) throw new HttpsError('permission-denied', REFUSED);
  const [jobs, record] = await Promise.all([readJobs(db, leadId), readRecord(db, leadId)]);
  const job = jobs.find((j) => j.id === jobId);
  if (!job) throw new HttpsError('not-found', 'That job was not found. Reload the page.');
  const t = auth.token || {};
  const who = { uid: auth.uid, name: String(t.name || t.email || '').slice(0, 80) || null };
  if (data.locked) {
    if (!(await switchOn(deps, lead, company))) throw new HttpsError('failed-precondition', 'Locking finished jobs is switched off.');
    if (!L.isClosedAndPaid(job)) throw new HttpsError('failed-precondition', 'A job locks once it is closed and paid.');
    if (job.recordLock) return { ok: true, locked: true };
  }
  try {
    const out = await (data.locked ? lockJob : unlockJob)(deps, leadId, lead, job, jobs, record, who);
    return Object.assign({ ok: true }, out);
  } catch (e) {
    logger.error('[jobLock] change failed', { leadId, jobId, locked: data.locked, err: e && e.message });
    throw new HttpsError('unavailable', (data.locked ? 'The job could not be locked' : 'The job could not be unlocked') + ' all the way. Tap it again.');
  }
}

const live = () => ({ db: getFirestore(), bucket: () => getStorage().bucket() });

exports.jobLockOnJobWrite = onDocumentWritten(
  { document: 'leads/{leadId}/jobs/{jobId}', region: 'us-central1', memory: '512MiB', timeoutSeconds: 300, retry: true },
  async (event) => {
    const d = event.data || {};
    const before = d.before && d.before.exists ? d.before.data() : null;
    const after = d.after && d.after.exists ? d.after.data() : null;
    const at = Date.parse(event.time) || Date.now();
    if (Date.now() - at > 60 * 60 * 1000) return;       // stop retrying after an hour
    // A throw is retried: a half-locked record finishes locking (every step can run twice).
    await onJobWritten(live(), event.params.leadId, event.params.jobId, before, after, at);
  }
);

exports.setJobLock = onCall(
  {
    region: 'us-central1',
    cors: ['https://nobigdealwithjoedeal.com', 'https://nobigdeal-pro.web.app'],
    enforceAppCheck: true,
    timeoutSeconds: 120,
    memory: '512MiB',
  },
  require('./tenant-guard').wrapCallable(async (request) => {
    await require('./shared').callableRateLimit(request, 'setJobLock', 20, 60_000);
    return handleSetJobLock(request, live());
  })
);

exports._internal = { onJobWritten, handleSetJobLock, markFiles, FLAG };
