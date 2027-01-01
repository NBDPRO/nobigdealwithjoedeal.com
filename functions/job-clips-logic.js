/**
 * functions/job-clips-logic.js: the rules for walkthrough videos on a job (flag jobClips, off; 2026-12-29).
 * Pure: paths, limits, ffmpeg arguments, what a homeowner may see. The Firebase half is job-clips-core.js.
 *
 * Every file of a clip sits in one folder, photos/{uploader}/{leadId}/clips/{clipId}/, on purpose: that prefix is
 * already what a lead's permanent delete, account erasure, the removed-member move and the storage export cover
 * (lead-artifact-cleanup.js, integrations/user-owned.js, member-storage-move.js), so a clip and every copy of it go
 * with the photos.
 *   original          the phone's own file, with its location. Never shown to a homeowner, no token link.
 *   play.mp4          with sound, no metadata: what the office plays
 *   silent.mp4        no sound track at all, no metadata: the only one a homeowner's copy is made from
 *   voice.m4a         the sound alone, for "Draft a note from the voice"
 *   poster.jpg        one frame
 *   customer-*.mp4/jpg  made when a person shows the clip to the customer, deleted when they stop
 */
'use strict';

const RL = require('./reel-logic');

const FLAG = 'jobClips';
const KILL_FLAG = 'jobClipsDisabled'; // feature_flags/global: stops uploads, conversion and the homeowner's view
const MAX_SECONDS = 180;
const GRACE_SECONDS = 5;              // a phone's stop button is never exact
const MAX_BYTES = 300 * 1024 * 1024;  // 3 minutes of 1080p from an Android camera fits
const MAX_VOICE_BYTES = 1400000;      // integrations/voice-memo.js takes 1.5 MB
const MAX_ATTEMPTS = 3;               // conversions per clip, first one included
const MAX_PER_JOB = 30;
const MAX_PER_DAY = 40;               // per person
const TRASH_DAYS = 30;
const UPLOAD_DAYS = 7;                // a slot nobody finished uploading to
const STALE_MS = 20 * 60000;          // a conversion that died without saying so (the worker has 9 minutes)
const DAY = 86400000;
const OFFICE_LINK_MS = 60 * 60000;

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CLIP_ID_RE = /^[A-Za-z0-9]{16,32}$/;
const ORIGINAL_RE = /^photos\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/clips\/([A-Za-z0-9]{16,32})\/original$/;
const CLIP_FILE_RE = /^photos\/[^/]+\/[^/]+\/clips\//;

const OFF = 'Walkthrough videos are switched off.';
const TOO_LONG = 'This video is longer than 3 minutes. Record a shorter one.';

/** Is this object a clip's file? The photo pipeline leaves these alone. */
const isClipFile = (name) => CLIP_FILE_RE.test(String(name || ''));

/** photos/{uid}/{lead}/clips/{clip}/original → its parts, or null. */
function parseOriginal(name) {
  const m = ORIGINAL_RE.exec(String(name || ''));
  return m ? { uid: m[1], leadId: m[2], clipId: m[3] } : null;
}
const originalPath = (uid, leadId, clipId) => 'photos/' + uid + '/' + leadId + '/clips/' + clipId + '/original';

/** The clip's folder with its slash, from the path the server minted. '' when that path is not one of ours. */
function folderOf(clip) {
  const p = clip && clip.uploadPath;
  return parseOriginal(p) ? p.slice(0, -'original'.length) : '';
}
/** A stored path only counts when it is in the clip's own folder. */
function fileOf(clip, field) {
  const dir = folderOf(clip), p = clip && clip[field];
  return dir && typeof p === 'string' && p.startsWith(dir) && !p.slice(dir.length).includes('/') ? p : '';
}

/** Why this upload cannot start, or ''. */
function startProblem(d) {
  const x = d || {}, bytes = Number(x.bytes), sec = Number(x.seconds);
  if (!ID_RE.test(String(x.leadId || ''))) return 'Pick a job.';
  if (!CLIP_ID_RE.test(String(x.clipId || ''))) return 'Bad video id.';
  if (!RL.VIDEO_TYPES.test(String(x.contentType || ''))) return 'That file is not a video this can use (MP4, MOV or WebM).';
  if (!(bytes > 0) || bytes > MAX_BYTES) return 'Videos can be up to 300 MB.';
  if (sec > MAX_SECONDS + GRACE_SECONDS) return TOO_LONG;
  return '';
}

/**
 * Who may work with a job's clips: the person whose customer it is, the platform admin, and the company's admin or
 * manager on their own company's customers (firestore.rules leadReachable). The caller refuses viewers first.
 */
function mayUse(auth, lead, staffOfRecord) {
  if (!auth || !auth.uid || !lead) return false;
  return lead.userId === auth.uid || (auth.token || {}).role === 'admin' || staffOfRecord(auth.token, lead);
}

const canRetry = (c, nowMs) => !!c && (Number(c.attempts) || 0) < MAX_ATTEMPTS
  && (c.status === 'failed' || (c.status === 'processing' && (Number(c.startedAtMs) || 0) < nowMs - STALE_MS));

// ── ffmpeg ──────────────────────────────────────────────────────────────
// All relative to a private work folder. RL.STRIP takes the place, the time, the phone's name, chapters and data
// tracks out of every output, per stream as well as for the file.
const MP4 = ['-movflags', '+faststart', '-f', 'mp4'];
const HEAD = ['-hide_banner', '-nostdin', '-y'];
/** 720p on the long edge side, H.264 with sound: small, and it plays on every phone. */
function playArgs(input, output) {
  const vf = "scale='if(gt(iw,ih),trunc(min(1280,iw)/2)*2,-2)':'if(gt(iw,ih),-2,trunc(min(1280,ih)/2)*2)',fps=30,format=yuv420p";
  return HEAD.concat(['-i', input, '-t', String(MAX_SECONDS + GRACE_SECONDS), '-map', '0:v:0', '-map', '0:a:0?', '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-maxrate', '2500k', '-bufsize', '5000k', '-g', '60',
    '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-ac', '2'], RL.STRIP, MP4, [output]);
}
/** The picture track only, copied: no second encode, and no sound track to turn back up. */
const silentArgs = (input, output) => HEAD.concat(['-i', input, '-map', '0:v:0', '-c', 'copy', '-an'], RL.STRIP, MP4, [output]);
const voiceArgs = (input, output) => HEAD.concat(['-i', input, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '32k'], RL.STRIP, ['-f', 'mp4', output]);
const posterArgs = (input, seconds, output) => RL.frameArgs(input, Math.min(1, Math.max(0, (Number(seconds) || 0) / 2)), output, 640);

/** Does what ffmpeg says of a file still name a place? */
const namesAPlace = (stderr) => /location|©xyz|gps/i.test(String(stderr || ''));

/** The two files a homeowner may open for one clip, or null when it is not showing right now. */
function customerFiles(clip) {
  const c = clip || {}, x = c.customer || {};
  if (c.status !== 'ready' || c.customerVisible !== true || c.deletedAtMs) return null;
  const at = (p) => fileOf({ uploadPath: c.uploadPath, p }, 'p');
  return at(x.videoPath) ? { video: at(x.videoPath), poster: at(x.posterPath) || null } : null;
}

/** What the homeowner's page gets for one clip: our own two addresses (portal-files.js) and nothing about the job or the person. */
function customerView(id, clip, urls) {
  const c = clip || {}, files = customerFiles(c);
  if (!files) return null;
  const u = urls(id);
  return { id, url: u.video, posterUrl: files.poster ? u.poster : null, seconds: Math.round(Number(c.durationSec) || 0), atMs: Number(c.createdAtMs) || null };
}

module.exports = {
  FLAG, KILL_FLAG, MAX_SECONDS, GRACE_SECONDS, MAX_BYTES, MAX_VOICE_BYTES, MAX_ATTEMPTS, MAX_PER_JOB, MAX_PER_DAY, TRASH_DAYS, UPLOAD_DAYS,
  STALE_MS, DAY, OFFICE_LINK_MS, ID_RE, CLIP_ID_RE, OFF, TOO_LONG,
  isClipFile, parseOriginal, originalPath, folderOf, fileOf, startProblem, mayUse, canRetry,
  playArgs, silentArgs, voiceArgs, posterArgs, namesAPlace, customerFiles, customerView,
};
