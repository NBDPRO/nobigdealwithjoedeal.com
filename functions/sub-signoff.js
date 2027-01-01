'use strict';
/**
 * sub-signoff.js: a link the office hands to a sub, no login, to read ONE job sheet and say they read it
 * (ADD-07, 2026-12-29). Rules: sub-signoff-logic.js. Page: docs/pro/job-sheet.html.
 *
 *   subSignoffLink  onCall (App Check). { action: 'status' | 'create' | 'revoke', leadId, jobId?, subId, sheet?, days? }
 *                   The customer's own rep, their company_admin or a platform admin, never a viewer. 'create' keeps the
 *                   sheet as it reads now, turns off this sub's older links on the job, and returns the token, once. Only for
 *                   the job on the customer's card, with that job's own sub, an address and a company name to show.
 *   subSignoffPage  onRequest, public, via /api/job-sheet. { action: 'open' | 'confirm', token, name?, textHash? }
 *                   'open' answers with the company's name, the sheet and the line under it. 'confirm' stores who, when
 *                   and the hash of exactly that text, once; a second tap changes nothing.
 *
 * Only the SHA-256 of the token is stored. A browser cannot send App Check to the page's door, as on the homeowner
 * upload (portal.js): the token, the per-IP limit and the link's own state are the gate.
 * Switch: feature_flags subSignoff, per login, read here too. Off for the person who made a link = that link refuses.
 * Nothing is sent to anyone. A sub whose liability or workers' comp certificate has ended gets no link, and one already out
 * stops, until a current certificate is on file. Nothing here changes who is on the job.
 */
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { canManageLead, leadIsGone } = require('./portal-authz');
const { mintPortalToken } = require('./portal-token-mint');
const { flagForUid } = require('./doc-evidence');
const { NBD_OWNER_UID } = require('./tenant-ops-logic');
const L = require('./sub-signoff-logic');

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];

/** Is the switch on for this login? A flag that cannot be read throws: the caller answers "try again", never yes. */
const switchedOn = (db, uid) => flagForUid(db, uid, { strict: true, flag: L.FLAG });
const dataOf = (s) => (s && s.exists ? s.data() || {} : null);
const linkRef = (db, hash) => db.doc(`${L.COLLECTION}/${hash}`);
const jobRef = (db, leadId, jobId) => db.doc(`leads/${leadId}/jobs/${jobId}`);

async function handleCall(db, request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'subSignoffLink', 30, 60_000);
  const d = request.data || {};
  if (!L.ID_RE.test(typeof d.leadId === 'string' ? d.leadId : '') || !L.ID_RE.test(typeof d.subId === 'string' ? d.subId : '')) throw new HttpsError('invalid-argument', 'Pick a sub for this job first.');
  if (!['status', 'create', 'revoke'].includes(d.action)) throw new HttpsError('invalid-argument', 'Unknown action');
  const { leadId, subId } = d;

  const lead = dataOf(await db.doc(`leads/${leadId}`).get());
  if (!lead) throw new HttpsError('not-found', 'Customer not found');
  if (!canManageLead(request.auth.token, uid, lead)) throw new HttpsError('permission-denied', 'Not your customer');
  // Turning a link off always works, switch or no switch.
  if (d.action !== 'revoke' && !(await switchedOn(db, uid))) throw new HttpsError('failed-precondition', 'Job sheet links are switched off for your login.');

  const current = L.currentJob(lead), jobId = d.jobId == null || d.jobId === '' ? current : d.jobId;
  // A job id that cannot be read is refused: answering for another job would hand out the wrong sheet.
  if (typeof jobId !== 'string' || !L.JOB_RE.test(jobId)) throw new HttpsError('invalid-argument', 'That job could not be read. Reload the page and try again.');
  const companyId = L.tenantOf(lead);
  const all = db.collection(L.COLLECTION).where('leadId', '==', leadId);
  const mine = (snap) => snap.docs.filter((s) => { const r = s.data(); return r.jobId === jobId && r.subId === subId && r.companyId === companyId; });
  const nowMs = Date.now();

  const subDoc = () => db.doc(`companies/${companyId}/subs/${subId}`).get().then(dataOf);

  if (d.action === 'status') return Object.assign({ jobId, lapsed: L.insuranceEnded(await subDoc(), nowMs) }, L.officeView(mine(await all.get()).map((s) => s.data()), jobId === current ? d.sheet : '', nowMs, lead));

  // A confirmation already given stays on the record when its link is turned off.
  const turnOff = { revokedAt: Timestamp.fromMillis(nowMs), revokedBy: uid };
  if (d.action === 'revoke') {
    const revoked = await db.runTransaction(async (tx) => {
      const live = mine(await tx.get(all)).filter((s) => !s.data().revokedAt);
      live.forEach((s) => tx.update(s.ref, turnOff));
      return live.length;
    });
    return { jobId, revoked };
  }

  if (jobId !== current) throw new HttpsError('failed-precondition', 'This job sheet is for the job on the customer\'s card. Open that job to make a link.');
  if (lead.subId !== subId) throw new HttpsError('failed-precondition', 'Pick a sub for this job first.');
  if (!String(lead.address || '').trim()) throw new HttpsError('failed-precondition', 'This job has no address yet. Add it before you make a link.');
  const c = L.cleanSheet(d.sheet, lead);
  if (!c.ok) throw new HttpsError('invalid-argument', c.error);
  const sub = await subDoc();
  const subName = L.cleanName(sub && sub.name);
  if (!subName) throw new HttpsError('failed-precondition', 'That sub is not on your roster.');
  if (L.insuranceEnded(sub, nowMs)) throw new HttpsError('failed-precondition', L.LAPSED);
  const job = dataOf(await jobRef(db, leadId, jobId).get());
  if (leadIsGone(lead) || !lead.userId || L.jobClosed(L.jobRecord(lead, jobId, job))) throw new HttpsError('failed-precondition', 'This job is closed. A job sheet link needs an open job.');
  const company = await companyName(db, companyId);
  if (!company) throw new HttpsError('failed-precondition', 'Your company name could not be read. Check it in Settings, then try again.');
  const days = L.DAY_CHOICES.includes(d.days) ? d.days : L.DEFAULT_DAYS;
  const token = mintPortalToken();
  const link = {
    companyId, company, leadId, jobId, subId, subName, sheet: c.sheet, line: L.LINE, textHash: L.textHash(c.sheet, L.LINE), createdBy: uid,
    createdAt: Timestamp.fromMillis(nowMs), expiresAt: Timestamp.fromMillis(nowMs + days * L.DAY_MS),
  };
  await db.runTransaction(async (tx) => {
    mine(await tx.get(all)).filter((s) => !s.data().revokedAt).forEach((s) => tx.update(s.ref, turnOff));
    tx.set(linkRef(db, L.sha256(token)), link);
  });
  logger.info('[subSignoffLink] made', { leadId, jobId, days });
  return { jobId, token, link: L.officeView([link], null, nowMs).link };
}

exports.subSignoffLink = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 15, memory: '256MiB' },
  (request) => handleCall(getFirestore(), request)
);

// ── The sub's side ──────────────────────────────────────────────────────

/** A refusal thrown out of a transaction, as { status, code, error }. */
function refuse(r) { const e = new Error(r.code); e.refusal = r; return e; }

/** The link, checked whole: its own state, then the switch, then the customer, job and sub as they are now. */
async function readLink(db, get, hash) {
  const link = dataOf(await get(linkRef(db, hash)));
  const bad = L.linkRefusal(link, Date.now());
  if (bad) throw refuse(bad);
  if (!(await switchedOn(db, link.createdBy))) throw refuse(L.REFUSE.ended);
  const over = L.jobRefusal(link, dataOf(await get(db.doc(`leads/${link.leadId}`))), dataOf(await get(jobRef(db, link.leadId, link.jobId))));
  if (over) throw refuse(over);
  const sub = dataOf(await get(db.doc(`companies/${link.companyId}/subs/${link.subId}`)));
  if (!sub || L.insuranceEnded(sub, Date.now())) throw refuse(L.REFUSE.ended);
  return link;
}

/** The company's name for the top of the page; '' when none can be read, and then no link is made. */
async function companyName(db, companyId) {
  const prof = dataOf(await db.doc(`companyProfile/${companyId}`).get().catch(() => null)) || {};
  const b = prof.brand || {};
  const own = b.displayName || (companyId === NBD_OWNER_UID ? 'No Big Deal Home Solutions' : '') || b.legalName;
  const co = own ? {} : dataOf(await db.doc(`companies/${companyId}`).get().catch(() => null)) || {};
  return String(own || co.name || '').trim().slice(0, 80);
}

const doneOf = (link) => { const s = L.signedView(link); return s ? { name: s.name, at: s.at } : null; };

async function handleOpen(db, hash) {
  const link = await readLink(db, (r) => r.get(), hash);
  return { ok: true, company: (await companyName(db, link.companyId)) || link.company || '', sub: link.subName, sheet: link.sheet, line: link.line, textHash: link.textHash, expiresAt: L.ms(link.expiresAt), signed: doneOf(link) };
}

async function handleConfirm(db, hash, body) {
  const name = L.cleanName(body.name);
  if (name.length < 2) throw refuse(L.REFUSE.name);
  return db.runTransaction(async (tx) => {
    const link = await readLink(db, (r) => tx.get(r), hash);
    if (link.signed) return { ok: true, signed: doneOf(link) };           // the first name stands
    if (body.textHash !== link.textHash) throw refuse(L.REFUSE.reload);   // the page did not show this text
    const at = Date.now();
    tx.update(linkRef(db, hash), { signed: { name, at: Timestamp.fromMillis(at), textHash: link.textHash } });
    return { ok: true, signed: { name, at } };
  });
}

async function handleHttp(db, req, res) {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).end(); return; }
  if (!(await httpRateLimit(req, res, 'job-sheet:ip', 30, 60_000))) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (typeof body.token !== 'string' || !L.TOKEN_RE.test(body.token)) throw refuse(L.REFUSE.unknown);
    const hash = L.sha256(body.token);
    if (body.action === 'open') res.status(200).json(await handleOpen(db, hash));
    else if (body.action === 'confirm') res.status(200).json(await handleConfirm(db, hash, body));
    else throw refuse(L.REFUSE.reload);
  } catch (e) {
    if (e && e.refusal) { res.status(e.refusal.status).json({ error: e.refusal.error, code: e.refusal.code }); return; }
    logger.error('[subSignoffPage] failed', { action: body.action === 'open' ? 'open' : 'confirm', msg: e && e.message });
    res.status(500).json({ error: 'That did not go through. Try again.', code: 'retry' });
  }
}

exports.subSignoffPage = onRequest(
  { region: 'us-central1', cors: CORS_ORIGINS, invoker: 'public', maxInstances: 10, timeoutSeconds: 15, memory: '256MiB' },
  (req, res) => handleHttp(getFirestore(), req, res)
);

exports._test = { handleCall, handleHttp };
