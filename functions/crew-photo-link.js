'use strict';
/**
 * crew-photo-link.js: a link the office hands to a crew, no login, to add photos to ONE job and nothing else
 * (plan item 4.3b, 2026-12-29). Rules: crew-photo-link-logic.js. Page: docs/pro/crew-photos.html.
 *
 *   crewPhotoLink    onCall (App Check). { action: 'status' | 'create' | 'revoke', leadId, jobId?, crewName?, days? }
 *                    The customer's own rep, their company_admin or a platform admin, never a viewer. 'create' turns
 *                    off the job's older links in the same transaction and returns the token, once.
 *   crewPhotoUpload  onRequest, public, via /api/crew-photos. { action: 'open' | 'upload', token, ... }
 *                    'open' answers with the company's name, the job's street line, when the link runs out and how many
 *                    photos it can still take. 'upload' adds one photo. Neither answer holds anything else of the job.
 *
 * Built from the homeowner upload (portal.js uploadHomeownerPhoto): the same token alphabet, body limits, image types,
 * per-IP limiter, reservation transaction and re-encode (photo-reencode.js: every photo is decoded and written again, so
 * no location data and nothing that is not a picture is kept). A browser cannot send App Check to it, as there. What
 * differs: only the SHA-256 of the token is stored, the photo is NOT shared with the homeowner, and it goes to the job's
 * own photo folder (photos/{rep}/{lead}/) so the image pipeline, delete and export treat it like any job photo.
 *
 * Switch: feature_flags crewPhotoLink, per login, read here too. Off for the person who made a link = that link refuses.
 * Nothing is sent to anyone.
 */
const crypto = require('crypto');
const { onCall, onRequest, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue, Timestamp } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { httpRateLimit } = require('./integrations/upstash-ratelimit');
const { callableRateLimit, assertNotViewer } = require('./shared');
const { canManageLead, leadIsGone } = require('./portal-authz');
const { mintPortalToken } = require('./portal-token-mint');
const { reencodePhoto } = require('./photo-reencode');
const { flagForUid } = require('./doc-evidence');
const { firstFileFields } = require('./photo-original');
const { NBD_OWNER_UID } = require('./tenant-ops-logic');
const L = require('./crew-photo-link-logic');

const CORS_ORIGINS = [
  'https://nobigdealwithjoedeal.com',
  'https://www.nobigdealwithjoedeal.com',
  'https://nobigdeal-pro.web.app',
];
const MAX_B64 = 8 * 1024 * 1024; // the homeowner upload's cap

/** Is the switch on for this login? A flag that cannot be read throws: the caller answers "try again", never yes. */
const switchedOn = (db, uid) => flagForUid(db, uid, { strict: true, flag: L.FLAG });
const dataOf = (s) => (s && s.exists ? s.data() || {} : null);
const linkRef = (db, hash) => db.doc(`${L.COLLECTION}/${hash}`);
const jobRef = (db, leadId, jobId) => db.doc(`leads/${leadId}/jobs/${jobId}`);

// ── The office side ─────────────────────────────────────────────────────

async function handleCall(db, request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  assertNotViewer(request.auth.token);
  await callableRateLimit(request, 'crewPhotoLink', 30, 60_000);
  const d = request.data || {};
  const leadId = typeof d.leadId === 'string' && d.leadId && !d.leadId.includes('/') ? d.leadId : null;
  if (!leadId) throw new HttpsError('invalid-argument', 'leadId required');
  if (!['status', 'create', 'revoke'].includes(d.action)) throw new HttpsError('invalid-argument', 'Unknown action');

  const lead = dataOf(await db.doc(`leads/${leadId}`).get());
  if (!lead) throw new HttpsError('not-found', 'Customer not found');
  if (!canManageLead(request.auth.token, uid, lead)) throw new HttpsError('permission-denied', 'Not your customer');
  // Turning a link off always works, switch or no switch.
  if (d.action !== 'revoke' && !(await switchedOn(db, uid))) throw new HttpsError('failed-precondition', 'Crew photo links are switched off for your login.');

  const jobId = [d.jobId, lead.activeJobId, 'j1'].find((v) => typeof v === 'string' && L.JOB_RE.test(v));
  const companyId = L.tenantOf(lead);
  const mine = (snap) => snap.docs.filter((s) => s.data().jobId === jobId && s.data().companyId === companyId);
  const all = db.collection(L.COLLECTION).where('leadId', '==', leadId);
  const nowMs = Date.now();

  if (d.action === 'status') {
    const newest = mine(await all.get()).map((s) => s.data()).sort((a, b) => L.ms(b.createdAt) - L.ms(a.createdAt))[0];
    return { jobId, link: newest ? L.linkView(newest, nowMs) : null };
  }

  const turnOff = { revokedAt: Timestamp.fromMillis(nowMs), revokedBy: uid };
  if (d.action === 'revoke') {
    const off = await db.runTransaction(async (tx) => {
      const live = mine(await tx.get(all)).filter((s) => !s.data().revokedAt);
      live.forEach((s) => tx.update(s.ref, turnOff));
      return live.length;
    });
    return { jobId, revoked: off };
  }

  const crewName = L.cleanCrewName(d.crewName);
  if (!crewName) throw new HttpsError('invalid-argument', 'Name the crew first.');
  const days = L.DAY_CHOICES.includes(d.days) ? d.days : L.DEFAULT_DAYS;
  const job = dataOf(await jobRef(db, leadId, jobId).get());
  if (leadIsGone(lead) || !lead.userId || L.jobClosed(L.jobRecord(lead, jobId, job))) {
    throw new HttpsError('failed-precondition', 'This job is closed. A crew link needs an open job.');
  }
  const token = mintPortalToken();
  const link = {
    companyId, leadId, jobId, crewName, createdBy: uid,
    createdAt: Timestamp.fromMillis(nowMs), expiresAt: Timestamp.fromMillis(nowMs + days * L.DAY_MS),
    photoCount: 0, day: L.dayOf(nowMs), dayCount: 0,
  };
  await db.runTransaction(async (tx) => {
    const older = mine(await tx.get(all)).filter((s) => !s.data().revokedAt);
    older.forEach((s) => tx.update(s.ref, turnOff));
    tx.set(linkRef(db, L.sha256(token)), link);
  });
  logger.info('[crewPhotoLink] made', { leadId, jobId, days });
  return { jobId, token, link: L.linkView(link, nowMs) };
}

exports.crewPhotoLink = onCall(
  { region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 15, memory: '256MiB' },
  (request) => handleCall(getFirestore(), request)
);

// ── The crew's side ─────────────────────────────────────────────────────

/** A refusal thrown out of a transaction, as { status, code, error }. */
function refuse(r) { const e = new Error(r.code); e.refusal = r; return e; }

/**
 * The link, checked whole: its own state, then the switch, then the customer and job as they are now.
 * `get` is a plain read, or a transaction's. Throws a refusal; returns { link, lead, job }.
 */
async function readLink(db, get, hash) {
  const link = dataOf(await get(linkRef(db, hash)));
  const bad = L.linkRefusal(link, Date.now());
  if (bad) throw refuse(bad);
  if (!(await switchedOn(db, link.createdBy))) throw refuse(L.REFUSE.ended);
  const lead = dataOf(await get(db.doc(`leads/${link.leadId}`)));
  const job = dataOf(await get(jobRef(db, link.leadId, link.jobId)));
  const over = L.jobRefusal(link, lead, job);
  if (over) throw refuse(over);
  return { link, lead, job };
}

/** The company's name for the top of the page; '' when it has not set one. */
async function companyName(db, companyId) {
  const prof = dataOf(await db.doc(`companyProfile/${companyId}`).get().catch(() => null)) || {};
  const b = prof.brand || {};
  const co = b.displayName || b.legalName ? {} : dataOf(await db.doc(`companies/${companyId}`).get().catch(() => null)) || {};
  return String(b.displayName || b.legalName || (companyId === NBD_OWNER_UID ? 'No Big Deal Home Solutions' : '') || co.name || '').trim().slice(0, 80);
}

async function handleOpen(db, hash) {
  const { link, lead, job } = await readLink(db, (r) => r.get(), hash);
  const room = L.room(link, Date.now());
  return {
    ok: true, company: await companyName(db, link.companyId), street: L.streetOf(lead, link.jobId, job),
    expiresAt: L.ms(link.expiresAt), left: room.left, notice: room.refusal ? room.refusal.error : null,
  };
}

/** The picture in the body, decoded and written again as a JPEG. Same limits as the homeowner upload. */
async function readPicture(dataUrl) {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_B64 + 40) {
    throw refuse(typeof dataUrl === 'string' ? { status: 413, code: 'too_big', error: 'That photo is too large.' } : { status: 400, code: 'not_photo', error: 'That file is not a photo.' });
  }
  const m = dataUrl.slice(0, 40).includes(';base64,') && /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  try {
    if (!m) throw new Error('not a jpeg, png or webp');
    return await reencodePhoto(Buffer.from(m[1], 'base64'), 'jpeg');
  } catch (e) {
    throw refuse({ status: 400, code: 'not_photo', error: 'That file is not a photo we can read.' });
  }
}

async function handleUpload(db, hash, body) {
  const phase = Object.prototype.hasOwnProperty.call(L.PHASES, body.phase) ? L.PHASES[body.phase] : null;
  if (!phase || !L.UPLOAD_ID_RE.test(body.uploadId || '')) throw refuse({ status: 400, code: 'bad_request', error: 'Something is missing. Reload the page and try again.' });
  await readLink(db, (r) => r.get(), hash);            // a dead link never costs a decode
  const picture = await readPicture(body.dataUrl);

  // One id for one photo, so a retry after a lost answer never adds it twice.
  const photoId = 'crew_' + L.sha256(hash + ':' + body.uploadId).slice(0, 32);
  const photoRef = db.doc(`photos/${photoId}`);
  const spot = await db.runTransaction(async (tx) => {
    const { link, lead } = await readLink(db, (r) => tx.get(r), hash);
    const room = L.room(link, Date.now());
    if ((await tx.get(photoRef)).exists) return { have: true, left: room.left };
    if (room.refusal) throw refuse(room.refusal);
    const day = L.dayOf(Date.now());
    tx.update(linkRef(db, hash), {
      photoCount: (Number(link.photoCount) || 0) + 1, day,
      dayCount: (link.day === day ? Number(link.dayCount) || 0 : 0) + 1,
      lastUploadAt: FieldValue.serverTimestamp(),
    });
    return { link, ownerUid: lead.userId, left: room.left - 1 };
  });
  if (spot.have) return { ok: true, left: spot.left };

  const { link, ownerUid } = spot;
  const bucket = getStorage().bucket();
  const filename = `${photoId}_${crypto.randomBytes(4).toString('hex')}.jpg`;
  const storagePath = `photos/${ownerUid}/${link.leadId}/${filename}`;
  const file = bucket.file(storagePath);
  // A download token like every other job photo's (image-pipeline.js). It is stored on the record, never answered.
  const downloadToken = crypto.randomUUID();
  const giveBack = async () => {
    await file.delete({ ignoreNotFound: true }).catch(() => {});
    await linkRef(db, hash).update({ photoCount: FieldValue.increment(-1), dayCount: FieldValue.increment(-1) }).catch(() => {});
  };
  try {
    await file.save(picture, { contentType: 'image/jpeg', resumable: false, metadata: { metadata: { firebaseStorageDownloadTokens: downloadToken } } });
    const now = FieldValue.serverTimestamp();
    await photoRef.create(Object.assign({
      leadId: link.leadId, jobId: link.jobId, userId: ownerUid, companyId: link.companyId,
      source: L.SOURCE, crewName: link.crewName, crewLinkId: hash.slice(0, 12),
      url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${downloadToken}`,
      storagePath, filename, size: picture.length, type: 'image/jpeg',
      phase, tags: [body.phase], category: 'Property', damageType: '', severity: '', location: '',
      createdAt: now, date: now, uploadedAt: now,
      sharedWithHomeowner: false,
    }, firstFileFields({ storagePath }, storagePath, { sha256: crypto.createHash('sha256').update(picture).digest('hex'), bytes: picture.length })));
  } catch (e) {
    await giveBack();
    // The same photo sent twice at once: the other one is filed, this copy is gone.
    if (e && (e.code === 6 || e.code === 'already-exists')) return { ok: true, left: spot.left + 1 };
    throw e;
  }
  return { ok: true, left: spot.left };
}

async function handleHttp(db, req, res) {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).end(); return; }
  if (!(await httpRateLimit(req, res, 'crew-photo:ip', 60, 60_000))) return;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    if (typeof body.token !== 'string' || !L.TOKEN_RE.test(body.token)) throw refuse(L.REFUSE.unknown);
    const hash = L.sha256(body.token);
    if (body.action === 'open') res.status(200).json(await handleOpen(db, hash));
    else if (body.action === 'upload') res.status(200).json(await handleUpload(db, hash, body));
    else throw refuse({ status: 400, code: 'bad_request', error: 'Something is missing. Reload the page and try again.' });
  } catch (e) {
    if (e && e.refusal) { res.status(e.refusal.status).json({ error: e.refusal.error, code: e.refusal.code }); return; }
    logger.error('[crewPhotoUpload] failed', { action: body.action === 'open' ? 'open' : 'upload', msg: e && e.message });
    res.status(500).json({ error: 'That did not go through. Try again.', code: 'retry' });
  }
}

exports.crewPhotoUpload = onRequest(
  // Sized like uploadHomeownerPhoto: a full decode and re-encode per photo.
  { region: 'us-central1', cors: CORS_ORIGINS, invoker: 'public', maxInstances: 20, concurrency: 10, timeoutSeconds: 60, memory: '1GiB' },
  (req, res) => handleHttp(getFirestore(), req, res)
);

exports._test = { handleCall, handleHttp };
