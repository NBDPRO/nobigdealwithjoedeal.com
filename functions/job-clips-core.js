/**
 * functions/job-clips-core.js: walkthrough videos on a job, the server half (flag jobClips, off; 2026-12-29).
 * No firebase import: the caller passes db, bucket, ffmpeg and the clock, so the test runs exactly this code.
 *
 * leads/{leadId}/clips/{clipId} is written by the server only. status: uploading → queued → processing → ready, or
 * failed with a plain `error`. Nothing re-queues itself: a second conversion happens only when a person taps Try
 * again, and never more than MAX_ATTEMPTS times.
 *
 * d (deps) = { db, bucket, ff, FV, HttpsError, staffOfRecord, flagFor(uid), killed(), logger, now() }
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./job-clips-logic');

const now = (d) => (d.now ? d.now() : Date.now());
const clipRef = (d, leadId, clipId) => d.db.doc('leads/' + leadId + '/clips/' + clipId);
const isOn = async (d, uid) => !(await d.killed()) && (await d.flagFor(uid)) === true;

/** The caller, the job and the switch, checked once for every action. */
async function context(d, auth, data) {
  const E = d.HttpsError, x = data || {};
  if (!(await isOn(d, auth.uid))) throw new E('failed-precondition', L.OFF);
  if (!L.ID_RE.test(String(x.leadId || ''))) throw new E('invalid-argument', 'Pick a job.');
  const s = await d.db.doc('leads/' + x.leadId).get();
  const lead = s.exists ? s.data() || {} : null;
  if (!lead || lead.deleted === true || !L.mayUse(auth, lead, d.staffOfRecord)) throw new E('not-found', 'That job was not found.');
  return { lead, leadId: x.leadId };
}
async function loadClip(d, leadId, clipId) {
  if (!L.ID_RE.test(String(clipId || ''))) throw new d.HttpsError('invalid-argument', 'Bad video id.');
  const ref = clipRef(d, leadId, clipId), s = await ref.get();
  if (!s.exists) throw new d.HttpsError('not-found', 'That video is gone.');
  return { ref, clip: s.data() || {} };
}

/**
 * A place to upload to. The phone makes the clip id, so asking again for the same video (a reload, a lost answer)
 * gives the same place back, or says the video already arrived.
 */
async function start(d, auth, data) {
  const E = d.HttpsError;
  const bad = L.startProblem(data);
  if (bad) throw new E('invalid-argument', bad);
  const { lead, leadId } = await context(d, auth, data);
  const uid = auth.uid, ref = clipRef(d, leadId, data.clipId), uploadPath = L.originalPath(uid, leadId, data.clipId);
  const s = await ref.get();
  if (s.exists) {
    const c = s.data() || {};
    if (c.uploadPath !== uploadPath) throw new E('already-exists', 'That video id is taken.');
    if (c.status === 'uploading' && (await d.bucket.file(uploadPath).exists())[0]) {
      await ref.update({ status: 'queued', sweepAtMs: null });   // it arrived and the notice did not
      return { path: uploadPath, status: 'queued' };
    }
    return { path: uploadPath, status: c.status };
  }
  const all = await d.db.collection('leads/' + leadId + '/clips').limit(L.MAX_PER_JOB + 1).get();
  if (all.docs.length >= L.MAX_PER_JOB) throw new E('resource-exhausted', 'This job already has ' + L.MAX_PER_JOB + ' videos. Delete one for good first.');
  if (d.dayLimit) await d.dayLimit();
  const t = now(d);
  await ref.create({
    leadId, companyId: lead.companyId || null, userId: uid, status: 'uploading', uploadPath,
    contentType: String(data.contentType), bytes: Number(data.bytes), durationSec: Number(data.seconds) > 0 ? Math.round(Number(data.seconds) * 10) / 10 : null,
    customerVisible: false, attempts: 0, error: null, deletedAtMs: null,
    createdAtMs: Number(data.takenAtMs) > 0 && Number(data.takenAtMs) <= t ? Number(data.takenAtMs) : t,
    createdAt: d.FV.serverTimestamp(), sweepAtMs: t + L.UPLOAD_DAYS * L.DAY,
  });
  return { path: uploadPath, status: 'uploading' };
}

/** The upload landed (image-pipeline.js onPhotoUploaded calls this for .../original). Only an open slot is queued. */
async function landed(d, name, size) {
  const at = L.parseOriginal(name);
  if (!at) return { skipped: true };
  const ref = clipRef(d, at.leadId, at.clipId);
  return d.db.runTransaction(async (tx) => {
    const s = await tx.get(ref), c = s.exists ? s.data() || {} : null;
    if (!c || c.status !== 'uploading' || c.uploadPath !== name) return { ignored: true };
    if (Number(size) > L.MAX_BYTES) { tx.update(ref, { status: 'failed', attempts: L.MAX_ATTEMPTS, error: 'Videos can be up to 300 MB.', sweepAtMs: null }); return { refused: 'size' }; }
    tx.update(ref, { status: 'queued', bytes: Number(size) || c.bytes || null, sweepAtMs: null });
    return { queued: true };
  });
}

/** Make the copies. One run per claim; a run whose claim was lost, or whose clip was deleted, leaves nothing behind. */
async function convert(d, leadId, clipId) {
  const ref = clipRef(d, leadId, clipId), run = crypto.randomBytes(8).toString('hex');
  const first = (await ref.get());
  if (!first.exists || first.data().status !== 'queued') return { skipped: true };
  if (!(await isOn(d, first.data().userId))) { await ref.update({ status: 'failed', error: L.OFF }); return { refused: 'off' }; }
  const clip = await d.db.runTransaction(async (tx) => {
    const s = await tx.get(ref), c = s.exists ? s.data() || {} : null;
    if (!c || c.status !== 'queued') return null;
    if ((Number(c.attempts) || 0) >= L.MAX_ATTEMPTS) { tx.update(ref, { status: 'failed', error: 'This video could not be converted.' }); return null; }
    tx.update(ref, { status: 'processing', run, attempts: (Number(c.attempts) || 0) + 1, startedAtMs: now(d), error: null });
    return c;
  });
  if (!clip) return { skipped: true };
  const mine = (s) => s.exists && s.data().run === run && s.data().status === 'processing';
  try {
    const dir = L.folderOf(clip);
    if (!dir) throw new Error('This video has no file.');
    if (!d.ff.ffmpegPath()) throw new Error('The video converter is not available right now.');
    const original = d.bucket.file(clip.uploadPath);
    // The browser's upload puts a permanent link token on the file. Nothing here uses it, so it goes.
    await original.setMetadata({ metadata: { firebaseStorageDownloadTokens: null } });
    const patch = await d.ff.withWorkDir(async (tmp) => {
      const at = (n) => path.join(tmp, n), go = (args, ms) => d.ff.run(args, { cwd: tmp, timeoutMs: ms });
      await original.download({ destination: at('raw') });
      const raw = await d.ff.probe(at('raw'), { cwd: tmp });
      if (!raw.hasVideo) throw new Error('That file has no video in it.');
      if (raw.durationSec > L.MAX_SECONDS + L.GRACE_SECONDS) throw new Error(L.TOO_LONG);
      await go(L.playArgs('raw', 'play.mp4'), 420000);
      fs.rmSync(at('raw'), { force: true });              // /tmp is memory here
      const out = await d.ff.probe(at('play.mp4'), { cwd: tmp });
      if (!out.hasVideo || !(out.durationSec > 0)) throw new Error('That file has no video in it.');
      await go(L.silentArgs('play.mp4', 'silent.mp4'), 60000);
      await go(L.posterArgs('play.mp4', out.durationSec, 'poster.jpg'), 30000);
      if (out.hasAudio) await go(L.voiceArgs('play.mp4', 'voice.m4a'), 60000);
      // Checked on the real files, not assumed: no sound on the silent copy, no place on any copy.
      const quiet = await d.ff.run(['-hide_banner', '-nostdin', '-i', 'silent.mp4'], { cwd: tmp, allowFail: true });
      const loud = await d.ff.run(['-hide_banner', '-nostdin', '-i', 'play.mp4'], { cwd: tmp, allowFail: true });
      if ((await d.ff.probe(at('silent.mp4'), { cwd: tmp })).hasAudio || L.namesAPlace(quiet.stderr) || L.namesAPlace(loud.stderr)) {
        throw new Error('The sound or the location could not be taken out of this video.');
      }
      if (!mine(await ref.get())) return null;            // deleted, or another run took over
      const files = [['playPath', 'play.mp4', 'video/mp4'], ['silentPath', 'silent.mp4', 'video/mp4'], ['posterPath', 'poster.jpg', 'image/jpeg']]
        .concat(out.hasAudio ? [['voicePath', 'voice.m4a', 'audio/mp4']] : []);
      const p = { status: 'ready', error: null, durationSec: Math.round(out.durationSec * 10) / 10, width: out.width, height: out.height, hasAudio: out.hasAudio, readyAtMs: now(d) };
      for (const [field, file, type] of files) {
        // The admin upload adds no link token, so none of these can be opened without a signed link.
        await d.bucket.upload(at(file), { destination: dir + file, resumable: false, metadata: { contentType: type, cacheControl: 'private, max-age=0' } });
        p[field] = dir + file;
      }
      return p;
    });
    const saved = patch && await d.db.runTransaction(async (tx) => { const s = await tx.get(ref); if (!mine(s)) return false; tx.update(ref, patch); return true; });
    if (saved) return { ok: true };
    // Deleted for good while this ran: take back what was just written.
    if (!(await ref.get()).exists) await wipe(d, dir);
    return { lost: true };
  } catch (e) {
    const raw = String((e && e.message) || e);
    if (d.logger) d.logger.warn('job clip conversion failed', { leadId, clipId, detail: raw.slice(0, 600) });
    const said = /^ffmpeg|ENO|spawn/i.test(raw) ? 'This video could not be converted. The file may be damaged.' : raw.slice(0, 200);
    await d.db.runTransaction(async (tx) => { const s = await tx.get(ref); if (mine(s)) tx.update(ref, { status: 'failed', error: said }); }).catch(() => {});
    return { error: said };
  }
}

const sign = async (d, p, ms) => (await d.bucket.file(p).getSignedUrl({ action: 'read', expires: now(d) + ms }))[0];

/** Links for the office, good for an hour. `original` is the phone's own file, for a clip that would not convert. */
async function link(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { clip } = await loadClip(d, leadId, data.clipId);
  const file = data.which === 'original' ? L.fileOf(clip, 'uploadPath') : L.fileOf(clip, 'playPath');
  if (!file || clip.status === 'uploading' || (data.which !== 'original' && clip.status !== 'ready')) throw new d.HttpsError('failed-precondition', 'This video is not ready yet.');
  const poster = L.fileOf(clip, 'posterPath');
  return { url: await sign(d, file, L.OFFICE_LINK_MS), posterUrl: poster ? await sign(d, poster, L.OFFICE_LINK_MS) : null };
}

/** The homeowner's files, gone from Storage: every link that was ever handed out stops working with them. */
async function dropCustomerCopy(d, clip) {
  const x = (clip && clip.customer) || {};
  for (const f of ['videoPath', 'posterPath']) {
    const p = L.fileOf({ uploadPath: clip.uploadPath, p: x[f] }, 'p');
    if (p) await d.bucket.file(p).delete({ ignoreNotFound: true });
  }
}
/** leads/{id}.clipsShared lets the portal skip the clips read on every job without one. */
async function stampLead(d, leadId) {
  const s = await d.db.collection('leads/' + leadId + '/clips').where('customerVisible', '==', true).limit(1).get();
  await d.db.doc('leads/' + leadId).update({ clipsShared: s.docs.length ? true : d.FV.delete() });
}

/** "Show the customer". On makes a fresh copy of the SILENT file for them; off deletes it. */
async function share(d, auth, data) {
  const E = d.HttpsError, { leadId } = await context(d, auth, data);
  const { ref, clip } = await loadClip(d, leadId, data.clipId);
  if (data.on === true) {
    if (clip.status !== 'ready' || clip.deletedAtMs) throw new E('failed-precondition', 'This video is not ready yet.');
    if (clip.customerVisible === true) return { on: true };
    const silent = L.fileOf(clip, 'silentPath'), poster = L.fileOf(clip, 'posterPath'), dir = L.folderOf(clip);
    if (!silent || !poster) throw new E('failed-precondition', 'This video has no copy without sound.');
    const key = crypto.randomBytes(12).toString('hex');
    const customer = { videoPath: dir + 'customer-' + key + '.mp4', posterPath: dir + 'customer-' + key + '.jpg' };
    let kept = false;
    try {
      await d.bucket.file(silent).copy(d.bucket.file(customer.videoPath));
      await d.bucket.file(poster).copy(d.bucket.file(customer.posterPath));
      Object.assign(customer, await customerLinks(d, customer));
      kept = await d.db.runTransaction(async (tx) => {
        const s = await tx.get(ref), c = s.exists ? s.data() || {} : null;
        if (!c || c.customerVisible === true || c.deletedAtMs) return false;
        tx.update(ref, { customerVisible: true, customer, sharedBy: auth.uid, sharedAtMs: now(d) });
        return true;
      });
    } finally {
      if (!kept) await dropCustomerCopy(d, { uploadPath: clip.uploadPath, customer }).catch(() => {});
    }
    await stampLead(d, leadId);
    return { on: true };
  }
  await dropCustomerCopy(d, clip);     // first: if it fails, the clip still says it is showing
  await ref.update({ customerVisible: false, customer: null });
  await stampLead(d, leadId);
  return { on: false };
}
async function customerLinks(d, x) {
  return { url: await sign(d, x.videoPath, L.CUSTOMER_LINK_MS), posterUrl: await sign(d, x.posterPath, L.CUSTOMER_LINK_MS), expiresAtMs: now(d) + L.CUSTOMER_LINK_MS };
}

/** Delete puts a clip in the job's video Trash for 30 days, and takes it away from the customer at once. */
async function trash(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { ref, clip } = await loadClip(d, leadId, data.clipId);
  await dropCustomerCopy(d, clip);
  const t = now(d);
  await ref.update({ customerVisible: false, customer: null, deletedAtMs: t, deletedBy: auth.uid, sweepAtMs: t + L.TRASH_DAYS * L.DAY });
  if (clip.customerVisible === true) await stampLead(d, leadId);
  return { ok: true };
}
async function restore(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { ref, clip } = await loadClip(d, leadId, data.clipId);
  await ref.update({ deletedAtMs: null, deletedBy: null, sweepAtMs: clip.status === 'uploading' ? now(d) + L.UPLOAD_DAYS * L.DAY : null });
  return { ok: true };
}
/** Every object in the clip's folder. Throws when one stays, so the record that points at it stays too. */
async function wipe(d, dir) {
  if (!dir) return;
  const [files] = await d.bucket.getFiles({ prefix: dir });
  for (const f of files) await f.delete({ ignoreNotFound: true });
}
async function remove(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { ref, clip } = await loadClip(d, leadId, data.clipId);
  if (!clip.deletedAtMs) throw new d.HttpsError('failed-precondition', 'Delete the video first, then remove it for good.');
  await wipe(d, L.folderOf(clip));
  await ref.delete();
  return { ok: true };
}

async function retry(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { ref, clip } = await loadClip(d, leadId, data.clipId);
  if (!L.canRetry(clip, now(d))) throw new d.HttpsError('failed-precondition', 'This video cannot be tried again. Record it again, or save the phone\'s own file.');
  await ref.update({ status: 'queued', error: null });
  return { ok: true };
}

/** The sound alone, for the note draft. It goes to the same transcribeVoiceMemo callable, with that one's limits. */
async function voice(d, auth, data) {
  const { leadId } = await context(d, auth, data);
  const { clip } = await loadClip(d, leadId, data.clipId);
  const p = L.fileOf(clip, 'voicePath');
  if (clip.status !== 'ready' || !p) throw new d.HttpsError('failed-precondition', 'This video has no sound to write down.');
  const [buf] = await d.bucket.file(p).download();
  if (buf.length > L.MAX_VOICE_BYTES) throw new d.HttpsError('failed-precondition', 'The sound on this video is too long to write down.');
  return { audioBase64: buf.toString('base64'), mimeType: 'audio/mp4' };
}

const ACTIONS = { start, link, share, trash, restore, remove, retry, voice };

/**
 * The clips on the homeowner's page: marked by a person, the silent copy, a signed link. Read only when the lead says
 * there is one, and only while the switch is on for the person who marked it. A failure shows no video, never an error.
 */
async function forCustomer(d, leadId, lead, inTenant) {
  if (!lead || lead.clipsShared !== true || await d.killed()) return [];
  const snap = await d.db.collection('leads/' + leadId + '/clips').where('customerVisible', '==', true).limit(L.MAX_PER_JOB).get();
  const flags = new Map(), out = [];
  for (const s of snap.docs) {
    const c = s.data() || {};
    if (!inTenant(c)) continue;
    const by = c.sharedBy || c.userId;
    if (!flags.has(by)) flags.set(by, await d.flagFor(by));
    if (flags.get(by) !== true) continue;
    const x = c.customer || {};
    // A link near its end, or one to where the file used to be (a removed member's files move to the owner), is made again.
    const good = Number(x.expiresAtMs) > now(d) + L.DAY && String(x.url || '').includes(String(x.videoPath));
    if (!good && x.videoPath && L.fileOf({ uploadPath: c.uploadPath, p: x.videoPath }, 'p')) {
      try {
        const customer = Object.assign({}, x, await customerLinks(d, x));
        await d.db.runTransaction(async (tx) => { const f = await tx.get(s.ref); if (f.exists && f.data().customerVisible === true) tx.update(s.ref, { customer }); });
        c.customer = customer;
      } catch (e) { if (d.logger) d.logger.warn('job clip link refresh failed', { leadId, detail: String(e && e.message) }); }
    }
    const v = L.customerView(s.id, c);
    if (v) out.push(v);
  }
  return out.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
}

/** Daily (reelCleanup): 30 days in the Trash, and slots nobody finished uploading to. */
async function sweep(d) {
  const snap = await d.db.collectionGroup('clips').where('sweepAtMs', '<=', now(d)).limit(200).get();
  const counts = { removed: 0, queued: 0, failed: 0 };
  for (const s of snap.docs) {
    const c = s.data() || {};
    try {
      if (!/^leads\/[^/]+\/clips\/[^/]+$/.test(s.ref.path)) continue;
      if (!c.deletedAtMs && c.status !== 'uploading') { await s.ref.update({ sweepAtMs: null }); continue; }
      if (!c.deletedAtMs && (await d.bucket.file(c.uploadPath).exists())[0]) { await s.ref.update({ status: 'queued', sweepAtMs: null }); counts.queued++; continue; }
      await wipe(d, L.folderOf(c));
      await s.ref.delete();
      counts.removed++;
    } catch (e) { counts.failed++; if (d.logger) d.logger.warn('job clip sweep', { detail: String(e && e.message) }); }
  }
  return counts;
}

module.exports = { ACTIONS, start, landed, convert, link, share, trash, restore, remove, retry, voice, forCustomer, sweep };
