'use strict';
/**
 * crew-login.js: a login for a crew that opens its own jobs and nothing else (plan item 4.3a, 2026-12-29).
 * Rules: crew-login-logic.js. Pages: docs/pro/crew.html (the crew), docs/pro/js/crew-logins.js (the office).
 *
 *   crewLogins    onCall (App Check). The company's owner or a company_admin only (requireTeamAdmin).
 *                 { action: 'list' | 'invite' | 'assign' | 'remove', ... }
 *   crewPortal    onCall (App Check). { action: 'join' | 'jobs' | 'job' | 'photo', key?, photoId? }
 *   crewPhotoAdd  onCall (App Check). { key, uploadId, phase, dataUrl }: one photo onto one of their jobs.
 *
 * How it is kept shut:
 *   - The crew's token is { role: 'crew', crewCompanyId }, with NO companyId, so no "same company" check anywhere
 *     can say yes to it. Every other callable refuses role 'crew' outright (crew-guard.js), and so do the rules.
 *   - A crew login never reads a customer record. These two functions read it for them and hand over the fields
 *     crew-login-logic.js jobView() names. No price, contact detail, estimate, invoice, claim or note is among them.
 *   - The token alone opens nothing: their login's own record, the switch, the job's list of who may open it, and
 *     the job itself are read again on EVERY call. Taking someone off a job, or out, works on their next tap.
 *   - Someone removed keeps role 'crew', with no company. So the old token, and any new one, stays refused elsewhere.
 *
 * Switch: feature_flags crewLogin, read for the COMPANY'S OWNER. Off = no invite, nobody added to a job, and every
 * crew login gets "switched off". Removing a person or taking them off a job always works.
 * Nothing is sent to anyone: the office copies the link and sends it themselves.
 */
const crypto = require('crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { logger } = require('firebase-functions/v2');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const { getStorage } = require('firebase-admin/storage');
const { enforceRateLimit } = require('./integrations/upstash-ratelimit');
const { callableRateLimit } = require('./shared');
const { CORS_ORIGINS, requireTeamAdmin } = require('./handlers/_shared');
const { isCrew } = require('./crew-guard');
const { flagForUid } = require('./doc-evidence');
const { reencodePhoto } = require('./photo-reencode');
const { variantPathsFor } = require('./lead-artifact-paths');
const L = require('./crew-login-logic');

const MAX_B64 = 8 * 1024 * 1024;                       // the homeowner upload's cap
const LINK_MS = 15 * 60000;                            // how long a picture link lasts
const OFF = 'Crew logins are switched off.';
const GONE = 'This job is not open to you. Ask the office.';

const no = (code, msg) => new HttpsError(code, msg);
const dataOf = (s) => (s && s.exists ? s.data() || {} : null);
const idOk = (v) => typeof v === 'string' && v !== '' && v.length <= 200 && !v.includes('/');
const leadRef = (db, id) => db.doc(`leads/${id}`);
const jobRef = (db, leadId, jobId) => db.doc(`leads/${leadId}/jobs/${jobId}`);
const accessRef = (db, leadId, jobId) => db.doc(`${L.ACCESS}/${L.accessId(leadId, jobId)}`);

/** The switch is the company's: read for its owner. A flag that cannot be read is "try again", never yes. */
async function companyOn(db, companyId) {
  try {
    const co = dataOf(await db.doc(`companies/${companyId}`).get());
    return { on: await flagForUid(db, (co && co.ownerId) || companyId, { strict: true, flag: L.FLAG }), co: co || {} };
  } catch (e) { throw no('unavailable', 'Could not check just now. Try again in a moment.'); }
}

// ── The office ──────────────────────────────────────────────────────────

const loginRow = (id, d, nowMs) => ({
  id, name: d.name || '', email: d.email || '', phone: d.phone || '',
  status: d.status === 'invited' && L.inviteExpired(d, nowMs) ? 'expired' : d.status,
});

/** The customer and job named, as this company's own. */
async function officeJob(db, companyId, d) {
  if (!idOk(d.leadId)) throw no('invalid-argument', 'leadId required');
  const lead = dataOf(await leadRef(db, d.leadId).get());
  if (!lead || L.tenantOf(lead) !== companyId) throw no('not-found', 'Customer not found');
  const jobId = [d.jobId, lead.activeJobId, 'j1'].find((v) => typeof v === 'string' && L.JOB_RE.test(v));
  return { lead, leadId: d.leadId, jobId };
}

async function offEveryJob(db, id) {
  const rows = await db.collection(L.ACCESS).where('loginIds', 'array-contains', id).get();
  await Promise.all(rows.docs.map((r) => r.ref.update({ loginIds: FieldValue.arrayRemove(id) })));
}

async function handleOffice(db, request) {
  await callableRateLimit(request, 'crewLogins', 60, 60_000);
  const { uid, companyId } = await requireTeamAdmin(request);
  const d = request.data || {}, now = Date.now();
  const mine = () => db.collection(L.LOGINS).where('companyId', '==', companyId).limit(500).get();

  if (d.action === 'remove') {                          // always works, switch or no switch
    const ref = db.doc(`${L.LOGINS}/${L.ID_RE.test(d.loginId || '') ? d.loginId : 'none'}`);
    const login = dataOf(await ref.get());
    if (!login || login.companyId !== companyId) throw no('not-found', 'That login is not on your list.');
    // The record first: from here on every crew call says no, whatever the steps below do.
    await ref.update({ status: 'removed', removedAt: FieldValue.serverTimestamp(), removedBy: uid });
    await offEveryJob(db, ref.id);
    if (login.uid) {
      try {
        const claims = Object.assign({}, (await getAuth().getUser(login.uid)).customClaims);
        if (isCrew(claims) && claims.crewCompanyId === companyId) {
          delete claims.crewCompanyId;
          await getAuth().setCustomUserClaims(login.uid, claims);
        }
        await getAuth().revokeRefreshTokens(login.uid);
      } catch (e) { logger.warn('[crewLogins] sign-out step failed; the login is off all the same', { loginId: ref.id, msg: e && e.message }); }
    }
    logger.info('[crewLogins] removed', { companyId, loginId: ref.id });
    return { removed: true };
  }

  if (d.action === 'assign') {
    const { lead, leadId, jobId } = await officeJob(db, companyId, d);
    const id = L.ID_RE.test(d.loginId || '') ? d.loginId : 'none', ref = accessRef(db, leadId, jobId);
    if (d.on !== true) {                                // taking someone off always works
      await db.runTransaction(async (tx) => {
        const row = dataOf(await tx.get(ref));
        if (row) tx.update(ref, { loginIds: (row.loginIds || []).filter((x) => x !== id), updatedBy: uid, updatedAt: FieldValue.serverTimestamp() });
      });
      return { jobId, on: false };
    }
    if (!(await companyOn(db, companyId)).on) throw no('failed-precondition', OFF);
    if (!L.jobOpen(lead, jobId, dataOf(await jobRef(db, leadId, jobId).get()), companyId)) throw no('failed-precondition', 'This job is closed. A crew login needs an open job.');
    await db.runTransaction(async (tx) => {
      const login = dataOf(await tx.get(db.doc(`${L.LOGINS}/${id}`)));
      if (!login || login.companyId !== companyId || login.status === 'removed') throw no('not-found', 'That login is not on your list.');
      const row = dataOf(await tx.get(ref)) || {};
      const ids = (row.companyId === companyId && Array.isArray(row.loginIds) ? row.loginIds : []).filter((x) => x !== id).concat(id);
      tx.set(ref, { companyId, leadId, jobId, loginIds: ids, updatedBy: uid, updatedAt: FieldValue.serverTimestamp() });
    });
    return { jobId, on: true };
  }

  if (d.action === 'invite') {
    if (!(await companyOn(db, companyId)).on) throw no('failed-precondition', OFF);
    const c = L.cleanInvite(d);
    if (!c.ok) throw no('invalid-argument', c.message);
    const member = dataOf(await db.doc(`companies/${companyId}/members/${c.email}`).get());
    if ((member && member.status !== 'removed') || c.email === String(request.auth.token.email || '').toLowerCase()) {
      throw no('failed-precondition', 'That email is already on your team. A crew login needs an email of its own.');
    }
    const id = L.loginId(companyId, c.email), ref = db.doc(`${L.LOGINS}/${id}`);
    const live = (await mine()).docs.filter((s) => s.id !== id && s.data().status !== 'removed').length;
    if (live >= L.MAX_LOGINS) throw no('failed-precondition', 'That is all the crew logins you can have. Remove one you no longer use.');
    await ref.get().then((s) => (s.exists && s.data().status === 'removed' ? offEveryJob(db, id) : null));   // back again: no old jobs
    const status = await db.runTransaction(async (tx) => {
      const was = dataOf(await tx.get(ref));
      if (was && was.status === 'active') { tx.update(ref, { name: c.name, phone: c.phone }); return 'active'; }
      tx.set(ref, { companyId, name: c.name, email: c.email, phone: c.phone, status: 'invited', uid: null, invitedBy: uid, invitedAt: FieldValue.serverTimestamp() });
      return 'invited';
    });
    logger.info('[crewLogins] invited', { companyId, loginId: id, status });
    return { login: loginRow(id, { name: c.name, email: c.email, phone: c.phone, status, invitedAt: now }, now) };
  }

  if (d.action !== 'list') throw no('invalid-argument', 'Unknown action');
  const [snap, sw] = await Promise.all([mine(), companyOn(db, companyId)]);
  const out = { on: sw.on, logins: snap.docs.filter((s) => s.data().status !== 'removed').map((s) => loginRow(s.id, s.data(), now)).sort((a, b) => a.name.localeCompare(b.name)) };
  if (d.leadId) {
    const { leadId, jobId } = await officeJob(db, companyId, d);
    const row = dataOf(await accessRef(db, leadId, jobId).get());
    out.jobId = jobId;
    out.onJob = row && row.companyId === companyId && Array.isArray(row.loginIds) ? row.loginIds : [];
  }
  return out;
}

// ── The crew ────────────────────────────────────────────────────────────

/** Per person. Not shared.js callableRateLimit: that one refuses a crew login, on purpose. */
async function limit(uid, name, max, windowMs, msg) {
  try { await enforceRateLimit('callable:' + name + ':uid', uid, max, windowMs); } catch (e) {
    if (e && e.rateLimited) throw no('resource-exhausted', msg || 'Too many tries. Wait a minute and try again.');
    throw e;
  }
}

/** Turn an invited person's account into the crew login. Their email must be confirmed, and theirs alone. */
async function join(db, uid) {
  const rec = await getAuth().getUser(uid);
  const email = String(rec.email || '').toLowerCase().trim(), claims = rec.customClaims || {};
  if (rec.disabled || !email) throw no('permission-denied', 'This account cannot be used.');
  const rows = (await db.collection(L.LOGINS).where('email', '==', email).limit(50).get()).docs
    .filter((s) => (s.data().status === 'invited' && !L.inviteExpired(s.data(), Date.now())) || (s.data().status === 'active' && s.data().uid === uid));
  const pick = rows.find((s) => s.data().status === 'active') || rows[0];
  if (!pick) return { joined: false, reason: 'no_invite' };
  if (pick.data().status !== 'active' && rows.some((s) => s.data().companyId !== pick.data().companyId)) return { joined: false, reason: 'two_invites' };
  if (rec.emailVerified !== true) return { joined: false, reason: 'verify_email' };
  const companyId = pick.data().companyId;
  if (!(await companyOn(db, companyId)).on) return { joined: false, reason: 'off' };
  const [own, lead] = await Promise.all([db.doc(`companies/${uid}`).get(), db.collection('leads').where('userId', '==', uid).limit(1).get()]);
  if (L.accountRefusal(claims, companyId, own.exists || !lead.empty)) return { joined: false, reason: 'other_account' };

  await db.runTransaction(async (tx) => {
    const now = dataOf(await tx.get(pick.ref));
    if (!now || now.status === 'removed' || (now.uid && now.uid !== uid)) throw no('failed-precondition', 'This invite was taken back. Ask the office.');
    if (now.status !== 'active') tx.update(pick.ref, { status: 'active', uid, joinedAt: FieldValue.serverTimestamp() });
  });
  await getAuth().setCustomUserClaims(uid, Object.assign({}, claims, { role: 'crew', crewCompanyId: companyId }));
  logger.info('[crewPortal] joined', { companyId, loginId: pick.id });
  return { joined: true };                              // the page fetches a new token, then asks for the jobs
}

/** Who is calling, from their login's own record as it is now. Throws unless it is live and the switch is on. */
async function whoAmI(db, request) {
  const t = request.auth.token || {};
  if (!isCrew(t)) throw no('permission-denied', 'This page is for crew logins.');
  const rows = (await db.collection(L.LOGINS).where('uid', '==', request.auth.uid).limit(20).get()).docs.filter((s) => s.data().status === 'active');
  if (rows.length !== 1 || rows[0].data().companyId !== t.crewCompanyId) throw no('permission-denied', 'This login was turned off. Ask the office.');
  const me = Object.assign({}, rows[0].data(), { id: rows[0].id });
  const { on, co } = await companyOn(db, me.companyId);
  if (!on) throw no('failed-precondition', OFF + ' Ask the office.');
  return { me, co };
}

/** One of their jobs, checked whole as it stands now, or a refusal that says nothing about the job. */
async function myJob(db, me, row) {
  if (!row || row.companyId !== me.companyId || !Array.isArray(row.loginIds) || !row.loginIds.includes(me.id) || !idOk(row.leadId) || !L.JOB_RE.test(row.jobId || '')) return null;
  const [lead, job] = (await Promise.all([leadRef(db, row.leadId).get(), jobRef(db, row.leadId, row.jobId).get()])).map(dataOf);
  return L.jobOpen(lead, row.jobId, job, me.companyId) ? { lead, job, leadId: row.leadId, jobId: row.jobId } : null;
}
async function jobByKey(db, me, key) {
  const found = idOk(key) ? await myJob(db, me, dataOf(await db.doc(`${L.ACCESS}/${key}`).get())) : null;
  if (!found) throw no('not-found', GONE);
  return found;
}

const signed = async (path) => (await getStorage().bucket().file(path).getSignedUrl({ action: 'read', version: 'v4', expires: Date.now() + LINK_MS }))[0];
/** The smaller copy the image pipeline made (no location data in it); the photo itself until there is one. */
const copyOf = (p, which) => (p.urls && p.urls[which] ? variantPathsFor(p.storagePath).find((x) => x.endsWith('_' + which + '.webp')) : null) || p.storagePath;

async function handleCrew(db, request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw no('unauthenticated', 'Sign in first.');
  const d = request.data || {};
  if (d.action === 'join') {
    await limit(uid, 'crewJoin', 20, 3_600_000);
    return join(db, uid);
  }
  await limit(uid, 'crewPortal', 120, 60_000);
  const { me, co } = await whoAmI(db, request);

  if (d.action === 'jobs') {
    const rows = (await db.collection(L.ACCESS).where('loginIds', 'array-contains', me.id).limit(100).get()).docs;
    const jobs = (await Promise.all(rows.map(async (r) => {
      const j = await myJob(db, me, r.data());
      return j && Object.assign({ key: r.id }, L.jobRow(j.lead, j.jobId, j.job));
    }))).filter(Boolean).sort((a, b) => (a.start || a.week || '9').localeCompare(b.start || b.week || '9'));
    return { name: me.name, company: L.line(co.name, 80), jobs };
  }

  const j = await jobByKey(db, me, d.key);
  const photosOf = async () => (await db.collection('photos').where('leadId', '==', j.leadId).limit(1000).get()).docs
    .filter((s) => L.photoShown(s.data(), j.lead, j.jobId, j.leadId));
  if (d.action === 'photo') {
    const p = idOk(d.photoId) ? dataOf(await db.doc(`photos/${d.photoId}`).get()) : null;
    if (!L.photoShown(p, j.lead, j.jobId, j.leadId)) throw no('not-found', 'That photo is not here any more.');
    return { url: await signed(copyOf(p, 'full')) };
  }
  if (d.action !== 'job') throw no('invalid-argument', 'Unknown action');
  const [orders, photos] = await Promise.all([db.collection(`leads/${j.leadId}/jobs/${j.jobId}/orders`).limit(50).get(), photosOf()]);
  const newest = photos.map((s) => ({ id: s.id, p: s.data() })).sort((a, b) => L.ms(b.p.createdAt) - L.ms(a.p.createdAt));
  const shown = await Promise.all(newest.slice(0, L.PHOTOS_SHOWN).map(async ({ id, p }) => ({
    id, thumb: await signed(copyOf(p, 'thumb')).catch(() => ''), at: L.ms(p.createdAt) || null,
    phase: Object.values(L.PHASES).includes(p.phase) ? p.phase : '', mine: p.source === L.SOURCE && p.crewLoginId === me.id,
  })));
  return { job: Object.assign({ key: d.key }, L.jobView(j.lead, j.jobId, j.job, orders.docs.map((o) => o.data()))), photos: shown.filter((x) => x.thumb), more: Math.max(0, newest.length - L.PHOTOS_SHOWN) };
}

/** The picture in the body, decoded and written again as a JPEG: no location data, nothing that is not a picture. */
async function readPicture(dataUrl) {
  if (typeof dataUrl === 'string' && dataUrl.length > MAX_B64 + 40) throw no('invalid-argument', 'That photo is too large.');
  const m = typeof dataUrl === 'string' && dataUrl.slice(0, 40).includes(';base64,') && /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  try {
    if (!m) throw new Error('not a jpeg, png or webp');
    return await reencodePhoto(Buffer.from(m[1], 'base64'), 'jpeg');
  } catch (e) { throw no('invalid-argument', 'That file is not a photo we can read.'); }
}

async function handlePhoto(db, request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw no('unauthenticated', 'Sign in first.');
  const d = request.data || {};
  const phase = Object.prototype.hasOwnProperty.call(L.PHASES, d.phase) ? L.PHASES[d.phase] : null;
  if (!phase || !L.ID_RE.test(d.uploadId || '')) throw no('invalid-argument', 'Something is missing. Reload the page and try again.');
  await limit(uid, 'crewPhotoAdd', 40, 60_000);
  const { me } = await whoAmI(db, request);
  await jobByKey(db, me, d.key);                         // a job they are off never costs a decode

  // One id for one photo, so a retry after a lost answer never adds it twice.
  const photoId = 'crewlogin_' + L.sha32(me.id + ':' + d.key + ':' + d.uploadId), photoRef = db.doc(`photos/${photoId}`);
  if ((await photoRef.get()).exists) return { ok: true, photoId };
  const picture = await readPicture(d.dataUrl);
  await limit(uid, 'crewPhotoAdd:day', L.MAX_PHOTOS_A_DAY, L.DAY_MS, 'That is all the photos you can add today.');

  const j = await jobByKey(db, me, d.key);               // again: the decode took a while
  const bucket = getStorage().bucket();
  const filename = `${photoId}_${crypto.randomBytes(4).toString('hex')}.jpg`;
  const storagePath = `photos/${j.lead.userId}/${j.leadId}/${filename}`;
  const file = bucket.file(storagePath);
  // A download token like every other job photo's (image-pipeline.js). It is on the record, never answered.
  const token = crypto.randomUUID();
  try {
    await file.save(picture, { contentType: 'image/jpeg', resumable: false, metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
    const now = FieldValue.serverTimestamp();
    await photoRef.create({
      leadId: j.leadId, jobId: j.jobId, userId: j.lead.userId, companyId: me.companyId,
      source: L.SOURCE, crewName: me.name, crewLoginId: me.id,
      url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${token}`,
      storagePath, filename, size: picture.length, type: 'image/jpeg',
      phase, tags: [d.phase], category: 'Property', damageType: '', severity: '', location: '',
      createdAt: now, date: now, uploadedAt: now,
      sharedWithHomeowner: false,
    });
  } catch (e) {
    await file.delete({ ignoreNotFound: true }).catch(() => {});
    if (e && (e.code === 6 || e.code === 'already-exists')) return { ok: true, photoId };   // sent twice at once: one is filed
    logger.error('[crewPhotoAdd] failed', { msg: e && e.message });
    throw no('internal', 'That did not go through. Try again.');
  }
  return { ok: true, photoId };
}

const opts = (o) => Object.assign({ region: 'us-central1', cors: CORS_ORIGINS, enforceAppCheck: true, timeoutSeconds: 30, memory: '256MiB' }, o);
exports.crewLogins = onCall(opts(), (request) => handleOffice(getFirestore(), request));
exports.crewPortal = onCall(opts({ maxInstances: 20 }), (request) => handleCrew(getFirestore(), request));
// Sized like uploadHomeownerPhoto: a full decode and re-encode per photo.
exports.crewPhotoAdd = onCall(opts({ timeoutSeconds: 60, memory: '1GiB', maxInstances: 20, concurrency: 10 }), (request) => handlePhoto(getFirestore(), request));

exports._test = { handleOffice, handleCrew, handlePhoto };
